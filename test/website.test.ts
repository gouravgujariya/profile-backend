import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeEntities, extractPage, readHtml } from "../src/lib/page-extractor";
import { nameFromWebsite, pickPages, readWebsite } from "../src/lib/website-reader";
import { normalizeWebsite } from "../src/lib/website-url";

const html = (body: string, head = ""): Response =>
  new Response(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });

const LONG = "Acme builds scheduling software for dental clinics across India. ".repeat(6);

const DNS = "https://cloudflare-dns.com/dns-query?type=A&name=";

/** Serves a fake internet; anything not listed is a 404. Returns the pages requested. */
function fakeSite(pages: Record<string, () => Response>): string[] {
  const requested: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(DNS)) requested.push(url);
    try {
      return Promise.resolve(pages[url]?.() ?? new Response("missing", { status: 404 }));
    } catch (error) {
      return Promise.reject(error as Error);
    }
  });
  return requested;
}

/** Stands in for Cloudflare Browser Run; by default it must not be needed. */
function read(company = "Acme", rendered?: () => Response) {
  const quickAction = vi.fn(() =>
    rendered ? Promise.resolve(rendered()) : Promise.reject(new Error("browser not expected")),
  );
  const result = readWebsite(new URL("https://acme.com/"), company, {
    browser: { quickAction },
    requestId: "test",
  });
  return { result, quickAction };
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
  const HOME = "https://acme.com/";

  it("follows safe redirects, reads the useful pages and skips broken ones", async () => {
    fakeSite({
      [HOME]: () =>
        new Response(null, { status: 301, headers: { Location: "https://www.acme.com/" } }),
      "https://www.acme.com/": () =>
        html(`<p>${LONG}</p><a href="/about">a</a><a href="/pricing">p</a>`, "<title>Acme</title>"),
      "https://www.acme.com/about": () => html("<h2>Our story</h2><p>Founded in Pune.</p>"),
    });
    const { result, quickAction } = read("ACME");
    const research = await result;
    expect(research.pages.map((page) => page.url)).toEqual([
      "https://www.acme.com/",
      "https://www.acme.com/about",
    ]);
    expect(research.pages[1]?.headings).toEqual(["Our story"]);
    expect(research.nameFound).toBe(true);
    expect(quickAction).not.toHaveBeenCalled();
  });

  it("says when the company name is nowhere on the site", async () => {
    fakeSite({ [HOME]: () => html(`<p>${LONG}</p>`) });
    expect((await read("Globex Corporation").result).nameFound).toBe(false);
  });

  it("says when the website does not exist, without trying to open it", async () => {
    const requested = fakeSite({ [`${DNS}acme.com`]: () => Response.json({ Status: 3 }) });
    await expect(read().result).rejects.toMatchObject({
      status: 422,
      code: "website_not_found",
      message: "There is no website at acme.com. Check the spelling.",
    });
    expect(requested).toEqual([]);
  });

  it.each([
    ["finds the domain", () => Response.json({ Status: 0, Answer: [{ data: "1.2.3.4" }] })],
    ["answers with an error", () => new Response("oops", { status: 500 })],
    ["answers with nonsense", () => new Response("<html>")],
  ])("reads the website when the DNS lookup %s", async (_name, dns) => {
    fakeSite({ [`${DNS}acme.com`]: dns, [HOME]: () => html(`<p>${LONG}</p>`) });
    expect((await read().result).pages).toHaveLength(1);
  });

  it("tries www. when the bare address is down, but not when it refuses", async () => {
    const page = () => html(`<p>${LONG}</p>`);
    fakeSite({ [HOME]: () => new Response("", { status: 522 }), "https://www.acme.com/": page });
    expect((await read().result).pages[0]?.url).toBe("https://www.acme.com/");
    vi.mocked(fetch).mockRestore();

    const requested = fakeSite({
      [HOME]: () => new Response("", { status: 403 }),
      "https://www.acme.com/": page,
    });
    await expect(read().result).rejects.toMatchObject({ code: "website_unreachable" });
    expect(requested).toEqual([HOME]);
  });

  it.each([
    ["refuses robots", () => new Response("", { status: 403 }), "website_unreachable", "refused"],
    ["has no page", () => new Response("", { status: 404 }), "website_unreachable", "no page"],
    ["is broken", () => new Response("", { status: 500 }), "website_down", "server is not working"],
    [
      "has a bad certificate",
      () => new Response("", { status: 526 }),
      "website_down",
      "certificate",
    ],
    [
      "is a file",
      () => new Response("%PDF", { headers: { "Content-Type": "application/pdf" } }),
      "website_unreachable",
      "not return a web page",
    ],
    [
      "does not answer",
      () => {
        throw new TypeError("connection refused");
      },
      "website_down",
      "did not answer",
    ],
  ])(
    "explains a website that %s, and never opens it in the browser",
    async (_n, response, code, text) => {
      fakeSite({ [HOME]: response });
      const { result, quickAction } = read();
      await expect(result).rejects.toMatchObject({ status: 422, code });
      await expect(result).rejects.toThrow(text);
      expect(quickAction).not.toHaveBeenCalled();
    },
  );

  describe("a website that needs JavaScript", () => {
    const shell = () => html('<div id="root"></div>', "<title>Acme app</title>");

    it("is opened in a real browser", async () => {
      const requested = fakeSite({ [HOME]: shell });
      const { result, quickAction } = read("Acme", () =>
        Response.json({
          success: true,
          result: `<title>Acme app</title><h1>Hello</h1><p>${LONG}</p><a href="/about">a</a>`,
        }),
      );
      const research = await result;
      expect(research.pages).toHaveLength(1);
      expect(research.pages[0]).toMatchObject({
        url: HOME,
        title: "Acme app",
        headings: ["Hello"],
      });
      expect(research.pages[0]?.text).toContain("scheduling software");
      expect(quickAction).toHaveBeenCalledOnce();
      expect(quickAction).toHaveBeenCalledWith("content", expect.objectContaining({ url: HOME }));
      expect(requested).toEqual([HOME]);
    });

    it.each([
      [
        "the daily browser time is used up",
        () => Response.json({ success: false }, { status: 429 }),
      ],
      ["the browser crashes", undefined],
      ["the browser finds nothing either", () => Response.json({ success: true, result: "" })],
    ])("still gives its title when %s", async (_name, rendered) => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      fakeSite({ [HOME]: shell });
      const research = await read("Acme", rendered).result;
      expect(research).toMatchObject({ siteName: "Acme app", nameFound: true });
      expect(research.pages).toEqual([expect.objectContaining({ title: "Acme app", text: "" })]);
    });
  });

  it("never follows a redirect to a private address", async () => {
    const requested = fakeSite({
      [HOME]: () =>
        new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } }),
    });
    await expect(read().result).rejects.toMatchObject({ code: "website_unreachable" });
    expect(requested).toEqual([HOME]);
  });

  it("never reads more than 6 pages, and never the same page twice", async () => {
    const paths = ["/about", "/about-us", "/product", "/platform", "/services", "/customers"];
    const links = [...paths, "/pricing", "/plans", "/clients"];
    const page = `<p>${LONG}</p>${links.map((href) => `<a href="${href}">x</a>`).join("")}`;
    const requested = fakeSite(
      Object.fromEntries(
        ["/", ...links].map((path) => [`https://acme.com${path}`, () => html(page)]),
      ),
    );
    const research = await read().result;
    expect(requested).toHaveLength(6);
    expect(new Set(research.pages.map((p) => p.url)).size).toBe(6);
  });

  it("skips a subpage that redirects to a private address", async () => {
    const requested = fakeSite({
      [HOME]: () => html(`<p>${LONG}</p><a href="/about">a</a>`),
      "https://acme.com/about": () =>
        new Response(null, { status: 302, headers: { Location: "https://10.0.0.1/admin" } }),
    });
    expect((await read().result).pages.map((p) => p.url)).toEqual([HOME]);
    expect(requested).toHaveLength(2);
  });

  it("stops a redirect loop", async () => {
    const requested = fakeSite({
      [HOME]: () => new Response(null, { status: 302, headers: { Location: HOME } }),
    });
    await expect(read().result).rejects.toMatchObject({ code: "website_unreachable" });
    expect(requested).toHaveLength(5);
  });
});

describe("nameFromWebsite", () => {
  it.each([
    ["Acme", "Acme"],
    ["Acme | Home", "Acme"],
    ["Brightchair: scheduling for clinics", "Brightchair"],
    ["Coca-Cola - Official site", "Coca-Cola"],
    ["", "acme.com"],
  ])("%j -> %s", (siteName, expected) => {
    const research = { siteName, description: "", nameFound: true, pages: [] };
    expect(nameFromWebsite(new URL("https://www.acme.com/"), research)).toBe(expected);
  });
});
