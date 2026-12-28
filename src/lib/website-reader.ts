import type { Research, ResearchPage } from "../types";
import { AppError } from "./errors";
import { log } from "./logger";
import { extractPage, readHtml, type ExtractedPage } from "./page-extractor";
import { isPublicHttpsUrl, isSameSite } from "./website-url";

const PAGE_TIMEOUT_MS = 8_000;
const DNS_TIMEOUT_MS = 3_000;
const BROWSER_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 4;
const MAX_RENDERED_CHARS = 400_000;
/** Less text than this means the page needs JavaScript, or says almost nothing. */
const MIN_TEXT_CHARS = 200;

/** Identifies us honestly, so a site owner can recognise or block the reader. */
const REQUEST_HEADERS = {
  "User-Agent": "CompanyCampaignReader/1.0 (+https://github.com/gouravgujariya/profile-backend)",
  Accept: "text/html,application/xhtml+xml",
};

/** The pages that explain a company best, in reading order: one page per topic. */
const TOPICS: readonly RegExp[] = [
  /about|company|who-we-are/i,
  /product|platform|feature/i,
  /service|solution|what-we-do/i,
  /customer|case-stud|client|portfolio|testimonial/i,
  /pricing|plans/i,
];
const NOT_A_PAGE = /\.(?:pdf|jpe?g|png|gif|svg|webp|zip|mp4|docx?|xlsx?|xml|css|js)$/i;

const failure = (code: string, message: string): AppError => new AppError(422, code, message);

/** The site is there but nothing answers: worth trying "www." before giving up. */
const down = (detail: string): AppError =>
  failure("website_down", `That website is not working right now: ${detail} Try again later.`);

const unreadable = (detail: string): AppError =>
  failure("website_unreachable", `That website exists, but ${detail}`);

/** Turns an HTTP error into something the visitor understands. */
function httpError(status: number): AppError {
  // 52x and 530 come from Cloudflare when the website's own server fails.
  if (status === 525 || status === 526) return down("its security certificate is not valid.");
  if (status >= 500) return down(`its server is not working (HTTP ${String(status)}).`);
  if (status === 404 || status === 410) {
    return unreadable(`it has no page at that address (HTTP ${String(status)}).`);
  }
  return unreadable(
    `it refused the request (HTTP ${String(status)}). Some websites do not allow automated reading.`,
  );
}

/**
 * Asks public DNS whether the domain exists. Only a clear "no such domain"
 * counts: if the lookup itself fails, reading the website decides.
 */
async function domainExists(hostname: string): Promise<boolean> {
  try {
    const response = await fetch(
      `https://cloudflare-dns.com/dns-query?type=A&name=${encodeURIComponent(hostname)}`,
      {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(DNS_TIMEOUT_MS),
      },
    );
    if (!response.ok) return true;
    const answer: unknown = await response.json();
    const NO_SUCH_DOMAIN = 3;
    return !(isRecord(answer) && answer.Status === NO_SUCH_DOMAIN);
  } catch {
    return true;
  }
}

/** Fetches one HTML page, checking every redirect target before following it. */
async function fetchHtml(start: URL): Promise<{ url: URL; response: Response }> {
  const signal = AbortSignal.timeout(PAGE_TIMEOUT_MS);
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response: Response;
    try {
      response = await fetch(url, { headers: REQUEST_HEADERS, redirect: "manual", signal });
    } catch {
      throw down("it did not answer over a secure connection (https).");
    }
    const location = response.headers.get("Location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      const next = URL.parse(location, url);
      if (!next || !isPublicHttpsUrl(next)) throw unreadable("it redirects to an unsafe address.");
      url = next;
      continue;
    }
    if (response.ok && response.headers.get("Content-Type")?.includes("html")) {
      return { url, response };
    }
    await response.body?.cancel();
    throw response.ok ? unreadable("it did not return a web page.") : httpError(response.status);
  }
  throw unreadable("it redirects too many times.");
}

async function readPage(url: URL): Promise<{ url: URL; page: ExtractedPage }> {
  const result = await fetchHtml(url);
  return { url: result.url, page: extractPage(await readHtml(result.response)) };
}

/** Reads the home page, trying the "www." address when the bare one is down. */
async function readHome(website: URL): Promise<{ url: URL; page: ExtractedPage }> {
  try {
    return await readPage(website);
  } catch (error) {
    const isDown = error instanceof AppError && error.code === "website_down";
    if (!isDown || website.hostname.startsWith("www.")) throw error;
    try {
      return await readPage(new URL(`https://www.${website.hostname}/`));
    } catch {
      throw error;
    }
  }
}

export interface ReaderOptions {
  browser: Pick<BrowserRun, "quickAction">;
  requestId: string;
}

/**
 * Opens a page in Cloudflare's hosted Chrome, for websites that build their text
 * with JavaScript. Returns null when that fails or the daily browser time is
 * used up: what was already read is still worth saving.
 */
async function renderPage(url: URL, options: ReaderOptions): Promise<ExtractedPage | null> {
  try {
    const response = await options.browser.quickAction("content", {
      url: url.href,
      userAgent: REQUEST_HEADERS["User-Agent"],
      gotoOptions: { waitUntil: "networkidle2", timeout: BROWSER_TIMEOUT_MS },
      rejectResourceTypes: ["image", "media", "font"],
      bestAttempt: true,
    });
    const data: unknown = await response.json();
    const html = isRecord(data) && typeof data.result === "string" ? data.result : null;
    log(html === null ? "warn" : "info", "browser_page", {
      requestId: options.requestId,
      status: response.status,
      browserMs: Number(response.headers.get("X-Browser-Ms-Used") ?? 0),
    });
    return html === null ? null : extractPage(html.slice(0, MAX_RENDERED_CHARS));
  } catch (error) {
    log("warn", "browser_failed", {
      requestId: options.requestId,
      error: error instanceof Error ? error.name : "unknown",
    });
    return null;
  }
}

/** Picks at most one same-site link per topic; the shortest path is the main page. */
export function pickPages(home: URL, links: readonly string[]): URL[] {
  const candidates = new Map<string, URL>();
  for (const href of links) {
    const url = URL.parse(href, home);
    if (!url || !isPublicHttpsUrl(url) || !isSameSite(url, home)) continue;
    if (url.pathname === "/" || NOT_A_PAGE.test(url.pathname)) continue;
    url.search = "";
    url.hash = "";
    candidates.set(url.pathname.replace(/\/$/, ""), url);
  }
  const byLength = [...candidates.values()].sort((a, b) => a.pathname.length - b.pathname.length);
  const picked = new Set<URL>();
  for (const topic of TOPICS) {
    const match = byLength.find((url) => !picked.has(url) && topic.test(url.pathname));
    if (match) picked.add(match);
  }
  return [...picked];
}

const toResearchPage = (url: URL, page: ExtractedPage): ResearchPage => ({
  url: url.href,
  title: page.title,
  description: page.description,
  headings: page.headings,
  text: page.text,
});

const lettersOnly = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const textLength = (pages: readonly { text: string }[]): number =>
  pages.reduce((total, page) => total + page.text.length, 0);

/** False when a website said too little to write a campaign from. */
export const hasEnoughText = (research: Research): boolean =>
  textLength(research.pages) >= MIN_TEXT_CHARS;

/** The company's name as its own website gives it: "Acme | Home" → "Acme". */
export function nameFromWebsite(website: URL, research: Research): string {
  const [name = ""] = research.siteName.split(/\s+[|–—·-]\s+|:\s+/);
  return name.trim().slice(0, 120) || website.hostname.replace(/^www\./, "").slice(0, 120);
}

/**
 * Checks that the website exists, then reads its home page plus up to five
 * pages that explain the company. A website that says very little is still
 * returned, so there is always something to save when it exists.
 */
export async function readWebsite(
  website: URL,
  companyName: string,
  options: ReaderOptions,
): Promise<Research> {
  if (!(await domainExists(website.hostname))) {
    throw failure(
      "website_not_found",
      `There is no website at ${website.hostname}. Check the spelling.`,
    );
  }

  const home = await readHome(website);
  const pages = [toResearchPage(home.url, home.page)];
  let main = home.page;

  if (textLength(pages) < MIN_TEXT_CHARS) {
    // Its other pages need JavaScript too, and browser time is limited: home only.
    const rendered = await renderPage(home.url, options);
    if (rendered && rendered.text.length > main.text.length) {
      main = { ...rendered, siteName: rendered.siteName || main.siteName };
      pages[0] = toResearchPage(home.url, main);
    }
  } else {
    // A page that fails is skipped: the home page alone is still useful.
    const others = await Promise.allSettled(
      pickPages(home.url, main.links).map((url) => readPage(url)),
    );
    for (const result of others) {
      if (result.status !== "fulfilled" || result.value.page.text.length === 0) continue;
      const page = toResearchPage(result.value.url, result.value.page);
      if (!pages.some((known) => known.url === page.url)) pages.push(page);
    }
  }

  const searchable = lettersOnly(
    [website.hostname, main.siteName, ...pages.flatMap((page) => [page.title, page.text])].join(
      " ",
    ),
  );
  return {
    siteName: main.siteName || main.title,
    description: main.description,
    nameFound: searchable.includes(lettersOnly(companyName)),
    pages,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
