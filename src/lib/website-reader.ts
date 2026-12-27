import type { Research, ResearchPage } from "../types";
import { AppError } from "./errors";
import { extractPage, readHtml, type ExtractedPage } from "./page-extractor";
import { isPublicHttpsUrl, isSameSite } from "./website-url";

const PAGE_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 4;
/** Less text than this means the site renders in the browser or is a parked page. */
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

const unreachable = (detail: string): AppError =>
  new AppError(422, "website_unreachable", `We could not read that website: ${detail}`);

/** Fetches one HTML page, checking every redirect target before following it. */
async function fetchHtml(start: URL): Promise<{ url: URL; response: Response }> {
  const signal = AbortSignal.timeout(PAGE_TIMEOUT_MS);
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response: Response;
    try {
      response = await fetch(url, { headers: REQUEST_HEADERS, redirect: "manual", signal });
    } catch {
      throw unreachable("it did not respond. Check the address and try again.");
    }
    const location = response.headers.get("Location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      const next = URL.parse(location, url);
      if (!next || !isPublicHttpsUrl(next)) throw unreachable("it redirects to an unsafe address.");
      url = next;
      continue;
    }
    if (response.ok && response.headers.get("Content-Type")?.includes("html")) {
      return { url, response };
    }
    await response.body?.cancel();
    throw unreachable(
      response.ok
        ? "it did not return a web page."
        : `it refused the request (HTTP ${response.status}).`,
    );
  }
  throw unreachable("it redirects too many times.");
}

async function readPage(url: URL): Promise<{ url: URL; page: ExtractedPage }> {
  const result = await fetchHtml(url);
  return { url: result.url, page: extractPage(await readHtml(result.response)) };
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

/** Reads the home page plus up to five pages that explain the company. */
export async function readWebsite(website: URL, companyName: string): Promise<Research> {
  const home = await readPage(website);
  // A page that fails is skipped: the home page alone is still useful.
  const others = await Promise.allSettled(
    pickPages(home.url, home.page.links).map((url) => readPage(url)),
  );

  const pages = [toResearchPage(home.url, home.page)];
  for (const result of others) {
    if (result.status !== "fulfilled" || result.value.page.text.length === 0) continue;
    const page = toResearchPage(result.value.url, result.value.page);
    if (!pages.some((known) => known.url === page.url)) pages.push(page);
  }

  const allText = pages.map((page) => page.text).join("\n");
  if (allText.length < MIN_TEXT_CHARS) {
    throw new AppError(
      422,
      "website_no_text",
      "That website has almost no readable text. It may load its content with JavaScript, which this reader does not run.",
    );
  }

  const searchable = lettersOnly(
    [website.hostname, home.page.siteName, ...pages.map((p) => p.title), allText].join(" "),
  );
  return {
    siteName: home.page.siteName || home.page.title,
    description: home.page.description,
    nameFound: searchable.includes(lettersOnly(companyName)),
    pages,
  };
}
