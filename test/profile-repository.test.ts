import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { getProfile, isSafeHttpsUrl } from "../src/repositories/profile-repository";

describe("isSafeHttpsUrl", () => {
  it.each([
    ["https://github.com/someone", true],
    ["http://example.com", false],
    ["javascript:alert(1)", false],
    ["not a url", false],
  ])("%s -> %s", (url, expected) => {
    expect(isSafeHttpsUrl(url)).toBe(expected);
  });
});

describe("getProfile", () => {
  it("orders links by sort_order", async () => {
    await env.DB.prepare("INSERT INTO profile_link (label, url, sort_order) VALUES (?1, ?2, ?3)")
      .bind("Blog", "https://example.com/blog", 1)
      .run();
    const profile = await getProfile(env.DB);
    expect(profile?.links.map((l) => l.label)).toEqual(["Blog", "GitHub"]);
  });

  it("is protected by the database https constraint", async () => {
    await expect(
      env.DB.prepare("INSERT INTO profile_link (label, url) VALUES (?1, ?2)")
        .bind("Bad", "http://insecure.example.com")
        .run(),
    ).rejects.toThrow();
  });
});
