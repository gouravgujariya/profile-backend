import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeEntities, extractPage, readHtml } from "../src/lib/page-extractor";
import { pickPages, readWebsite } from "../src/lib/website-reader";
import { normalizeWebsite } from "../src/lib/website-url";

const html = (body: string, head = ""): Response =>
  new Response(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });

const LONG = "Acme builds scheduling software for dental clinics across India. ".repeat(6);

/** Serves a fake internet; anything not listed is a 404. */
function fakeSite(pages: Record<string, () => Response>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = input instanceof Request ? input.url : String(input);
    return Promise.resolve(pages[url]?.() ?? new Response("missing", { status: 404 }));
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("normalizeWebsite", () => {
  it.each([
    ["acme.com", "https://acme.com/"],
    ["  HTTP://WWW.Acme.com/about?x=1#y ", "https://www.acme.com/"],
    ["https://shop.acme.co.in", "https://shop.acme.co.in/"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeWebsite(input).href).toBe(expected);
  });

  it.each([
    "",
    "acme",
    "localhost",
    "ftp://acme.com",
    "javascript:alert(1)",
    "127.0.0.1",
    "http://2130706433",
    "https://169.254.169.254/latest",
    "https://[::1]/",
    "https://acme.com:8443",
    "https://user:pw@acme.com",
    "https://db.internal",
    `https://${"a".repeat(300)}.com`,
  ])("rejects %s", (input) => {
    expect(() => normalizeWebsite(input)).toThrow("public website address");
  });
});

describe("extractPage", () => {
  it("keeps the content and drops scripts, menus and footers", () => {
    const page = extractPage(
      `<html><head><title>Acme &#8211; Home</title><meta name="description" content="Clinic software">
       <meta property='og:site_name' content=Acme></head><body><!-- <p>hidden</p> -->
       <nav><a class="x" href="/about?a=1&amp;b=2">About menu</a></nav>
       <h1>Fill every <em>chair</em></h1><div>Dental&nbsp;scheduling &amp; reminders</div>
       <p title="a > b">First point</p><p>Second point, 3 < 4</p><p>First point</p>
       <script>if (a < b) { document.write("<p>secret</p>"); }</script>
       <STYLE>.a{}</STYLE><svg><title>Icon</title></svg><footer>Copyright line</footer></body></html>`,
    );
    expect(page).toEqual({
      title: "Acme – Home",
      description: "Clinic software",
      siteName: "Acme",
      headings: ["Fill every chair"],
      text: "Fill every chair\nDental scheduling & reminders\nFirst point\nSecond point, 3 < 4",
      links: ["/about?a=1&b=2"],
    });
  });

  it("decodes entities once, never twice", () => {
    expect(decodeEntities("&amp;lt;b&amp;gt; &#x41;&#66; &unknown;")).toBe(
      "&lt;b&gt; AB &unknown;",
    );
  });

  it.each(["<p>Unclosed", "<a href=", "<script>never closed", "<!-- open", "<", '<p class="x', ""])(
    "survives broken HTML: %s",
    (broken) => {
      expect(() => extractPage(broken)).not.toThrow();
    },
  );

  it("caps very long pages, in text and in download size", async () => {
    const lines = Array.from({ length: 60_000 }, (_, i) => `<p>Line number ${i}</p>`).join("");
    const read = await readHtml(html(lines));
    expect(read.length).toBeLessThan(lines.length);
    expect(extractPage(read).text.length).toBeLessThanOrEqual(4000);
  });
});

describe("pickPages", () => {
  it("takes the main page of each topic, on the same site only", () => {
    const picked = pickPages(new URL("https://acme.com/"), [
      "/about/team/history",
      "/about?ref=menu",
      "https://www.acme.com/pricing",
      "https://other.com/about",
      "http://acme.com/services",
      "/products/brochure.pdf",
      "/customers#logos",
      "mailto:hi@acme.com",
      "/",
    ]);
    expect(picked.map((url) => url.href)).toEqual([
      "https://acme.com/about",
      "https://acme.com/customers",
      "https://www.acme.com/pricing",
    ]);
  });
});

describe("readWebsite", () => {
  const home = new URL("https://acme.com/");

  it("follows safe redirects, reads the useful pages and skips broken ones", async () => {
    fakeSite({
      "https://acme.com/": () =>
        new Response(null, { status: 301, headers: { Location: "https://www.acme.com/" } }),
      "https://www.acme.com/": () =>
        html(`<p>${LONG}</p><a href="/about">a</a><a href="/pricing">p</a>`, "<title>Acme</title>"),
      "https://www.acme.com/about": () => html("<h2>Our story</h2><p>Founded in Pune.</p>"),
    });
    const research = await readWebsite(home, "ACME");
    expect(research.pages.map((page) => page.url)).toEqual([
      "https://www.acme.com/",
      "https://www.acme.com/about",
    ]);
    expect(research.pages[1]?.headings).toEqual(["Our story"]);
    expect(research.nameFound).toBe(true);
  });

  it("says when the company name is nowhere on the site", async () => {
    fakeSite({ "https://acme.com/": () => html(`<p>${LONG}</p>`) });
    expect((await readWebsite(home, "Globex Corporation")).nameFound).toBe(false);
  });

  it("never follows a redirect to a private address", async () => {
    const fetchSpy = fakeSite({
      "https://acme.com/": () =>
        new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } }),
    });
    await expect(readWebsite(home, "Acme")).rejects.toMatchObject({ code: "website_unreachable" });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it.each([
    ["a site that blocks us", () => new Response("no", { status: 403 }), "website_unreachable"],
    [
      "a file",
      () => new Response("%PDF", { headers: { "Content-Type": "application/pdf" } }),
      "website_unreachable",
    ],
    ["a JavaScript-only site", () => html('<div id="root"></div>'), "website_no_text"],
  ])("explains %s", async (_name, response, code) => {
    fakeSite({ "https://acme.com/": response });
    await expect(readWebsite(home, "Acme")).rejects.toMatchObject({ status: 422, code });
  });

  it("never reads more than 6 pages, and never the same page twice", async () => {
    const links = [
      "/about",
      "/about-us",
      "/product",
      "/platform",
      "/services",
      "/customers",
      "/pricing",
      "/plans",
      "/clients",
    ];
    const page = `<p>${LONG}</p>${links.map((href) => `<a href="${href}">x</a>`).join("")}`;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(html(page)));
    const research = await readWebsite(home, "Acme");
    expect(fetchSpy).toHaveBeenCalledTimes(6);
    expect(new Set(research.pages.map((p) => p.url)).size).toBe(6);
  });

  it("skips a subpage that redirects to a private address", async () => {
    const fetchSpy = fakeSite({
      "https://acme.com/": () => html(`<p>${LONG}</p><a href="/about">a</a>`),
      "https://acme.com/about": () =>
        new Response(null, { status: 302, headers: { Location: "https://10.0.0.1/admin" } }),
    });
    const research = await readWebsite(home, "Acme");
    expect(research.pages.map((p) => p.url)).toEqual(["https://acme.com/"]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("stops a redirect loop", async () => {
    const fetchSpy = fakeSite({
      "https://acme.com/": () =>
        new Response(null, { status: 302, headers: { Location: "https://acme.com/" } }),
    });
    await expect(readWebsite(home, "Acme")).rejects.toMatchObject({ code: "website_unreachable" });
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });
});
