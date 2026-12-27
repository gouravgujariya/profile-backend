import { AppError } from "./errors";

const invalid = (): AppError =>
  new AppError(400, "invalid_website", "Enter a public website address, for example company.com");

/** Names that never belong to a public company website. */
const PRIVATE_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home", ".test"];

/**
 * True for an address we are willing to fetch: https, default port, no
 * credentials, and a real public hostname (not an IP address or local name).
 * Applied to the visitor's input AND to every redirect.
 */
export function isPublicHttpsUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const lastLabel = host.slice(host.lastIndexOf(".") + 1);
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    host.includes(".") &&
    host.length <= 253 &&
    // The last label of an IP address is a number, so this also rejects IPs.
    /^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(lastLabel) &&
    !PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}

/** "Acme.com/about?x=1" → https://acme.com/ (the site's home page). */
export function normalizeWebsite(input: string): URL {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 300) throw invalid();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw invalid();
  }
  if (url.protocol === "http:" && url.port === "") url.protocol = "https:";
  if (!isPublicHttpsUrl(url)) throw invalid();
  return new URL(`https://${url.hostname}/`);
}

const bareHost = (host: string): string => host.toLowerCase().replace(/^www\./, "");

/** Same company site, ignoring a leading "www.". */
export function isSameSite(a: URL, b: URL): boolean {
  return bareHost(a.hostname) === bareHost(b.hostname);
}
