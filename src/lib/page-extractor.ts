/**
 * Turns one HTML page into plain text and links.
 *
 * Why not HTMLRewriter: it calls back into JavaScript for every tag, which
 * measured 30+ ms of CPU for a small page. Workers Free allows 10 ms per
 * request, so this is a single pass over the string instead. The result is
 * only ever used as plain text, never as HTML.
 */

export interface ExtractedPage {
  title: string;
  description: string;
  siteName: string;
  headings: string[];
  text: string;
  /** href values, in page order. */
  links: string[];
}

const MAX_HTML_BYTES = 400_000;
const MAX_TEXT_CHARS = 4_000;
/** Raw text collected before tidying; past this only links are still useful. */
const MAX_RAW_TEXT_CHARS = 20_000;
const MAX_HEADINGS = 12;
const MAX_LINKS = 300;
const MAX_TAG_CHARS = 10_000;

/** Elements whose whole content is skipped: jump straight to the closing tag. */
const OPAQUE_TAGS = new Map(
  ["script", "style", "noscript", "template", "svg", "textarea", "iframe"].map((tag) => [
    tag,
    new RegExp(`</${tag}`, "gi"),
  ]),
);
/** Menus and footers: their links are useful, their text is not about the company. */
const MENU_TAGS = new Set(["nav", "footer", "form"]);
const HEADING_TAGS = new Set(["h1", "h2", "h3"]);
/** Inline tags sit inside a sentence; every other tag ends the line. */
const INLINE_TAGS = new Set(
  "a abbr b bdi cite code em font i kbd mark q s small span strong sub sup time u wbr".split(" "),
);

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
};

/** Decodes the common HTML entities in a single pass (never twice). */
export function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi,
    (match, dec, hex, name) => {
      if (typeof name === "string") return NAMED_ENTITIES[name.toLowerCase()] ?? match;
      const code = typeof dec === "string" ? parseInt(dec, 10) : parseInt(String(hex), 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    },
  );
}

const collapse = (value: string): string => value.replace(/\s+/g, " ").trim();
const oneLine = (value: string): string => collapse(decodeEntities(value));

/** One idea per line, without blank, repeated or one-letter lines. */
function tidyText(raw: string): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  let length = 0;
  for (const part of raw.split("\n")) {
    const line = oneLine(part);
    if (line.length < 3 || seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
    length += line.length + 1;
    if (length >= MAX_TEXT_CHARS) break;
  }
  return lines.join("\n").slice(0, MAX_TEXT_CHARS);
}

/** Index of the ">" that ends the tag starting at `start`, ignoring quoted ones. */
function tagEnd(html: string, start: number): number {
  const limit = Math.min(html.length, start + MAX_TAG_CHARS);
  let quote = "";
  for (let i = start; i < limit; i += 1) {
    const char = html.charAt(i);
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return i;
  }
  return html.indexOf(">", start); // unbalanced quotes: take the first ">"
}

const isSpace = (char: string): boolean => char !== "" && char.trim() === "";

/** Value of one attribute from the inside of a tag, e.g. `a href="/x" class=y`. */
function attribute(tag: string, wanted: string): string {
  let i = 0;
  while (i < tag.length) {
    while (i < tag.length && (isSpace(tag.charAt(i)) || tag.charAt(i) === "/")) i += 1;
    const nameStart = i;
    while (i < tag.length && tag.charAt(i) !== "=" && !isSpace(tag.charAt(i))) i += 1;
    const name = tag.slice(nameStart, i).toLowerCase();
    while (isSpace(tag.charAt(i))) i += 1;
    if (tag.charAt(i) !== "=") continue;
    i += 1;
    while (isSpace(tag.charAt(i))) i += 1;
    const quote = tag.charAt(i);
    let value: string;
    if (quote === '"' || quote === "'") {
      const end = tag.indexOf(quote, i + 1);
      const stop = end === -1 ? tag.length : end;
      value = tag.slice(i + 1, stop);
      i = stop + 1;
    } else {
      const valueStart = i;
      while (i < tag.length && !isSpace(tag.charAt(i))) i += 1;
      value = tag.slice(valueStart, i);
    }
    if (name === wanted) return decodeEntities(value);
  }
  return "";
}

export function extractPage(html: string): ExtractedPage {
  let title = "";
  let description = "";
  let siteName = "";
  let text = "";
  let headingStart = -1;
  let menuDepth = 0;
  const headings = new Set<string>();
  const links: string[] = [];

  const addText = (value: string): void => {
    if (menuDepth === 0 && text.length < MAX_RAW_TEXT_CHARS) text += value;
  };

  let position = 0;
  while (position < html.length) {
    const open = html.indexOf("<", position);
    if (open === -1) {
      addText(html.slice(position));
      break;
    }
    addText(html.slice(position, open));

    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      position = end === -1 ? html.length : end + 3;
      continue;
    }
    if (!/[a-z/!?]/i.test(html.charAt(open + 1))) {
      addText("<"); // a plain "less than" sign, not a tag
      position = open + 1;
      continue;
    }
    const end = tagEnd(html, open + 1);
    if (end === -1) break;
    position = end + 1;

    const isClosing = html.charAt(open + 1) === "/";
    const tag = html.slice(open + (isClosing ? 2 : 1), end);
    const name = /^[a-z][a-z0-9]*/i.exec(tag)?.[0].toLowerCase() ?? "";

    const closingTag = isClosing ? undefined : OPAQUE_TAGS.get(name);
    if (closingTag) {
      if (tag.endsWith("/")) continue;
      closingTag.lastIndex = position;
      position = closingTag.exec(html)?.index ?? html.length;
      continue;
    }

    if (MENU_TAGS.has(name)) menuDepth = Math.max(0, menuDepth + (isClosing ? -1 : 1));
    if (!INLINE_TAGS.has(name)) addText("\n");

    if (HEADING_TAGS.has(name)) {
      if (!isClosing) headingStart = text.length;
      else if (headingStart >= 0) {
        const heading =
          headings.size < MAX_HEADINGS ? oneLine(text.slice(headingStart)).slice(0, 200) : "";
        if (heading) headings.add(heading);
        headingStart = -1;
      }
    } else if (isClosing) {
      continue;
    } else if (name === "a") {
      const href = links.length < MAX_LINKS ? attribute(tag, "href") : "";
      if (href) links.push(href);
    } else if (name === "title" && !title) {
      const close = html.indexOf("</", position);
      title = html.slice(position, close === -1 ? html.length : close);
      position = close === -1 ? html.length : close;
    } else if (name === "meta") {
      const key = attribute(tag, "name") || attribute(tag, "property");
      if (key === "description") description = attribute(tag, "content");
      else if (key === "og:description") description ||= attribute(tag, "content");
      else if (key === "og:site_name") siteName = attribute(tag, "content");
    }
  }

  return {
    title: oneLine(title).slice(0, 200),
    description: collapse(description).slice(0, 500),
    siteName: collapse(siteName).slice(0, 120),
    headings: [...headings],
    text: tidyText(text),
    links,
  };
}

/** Reads only as much of the response as we need, then stops the download. */
export async function readHtml(response: Response): Promise<string> {
  const body = response.body as ReadableStream<Uint8Array> | null;
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return html + decoder.decode();
    html += decoder.decode(value, { stream: true });
    bytes += value.byteLength;
    if (bytes >= MAX_HTML_BYTES) {
      await reader.cancel();
      return html;
    }
  }
}
