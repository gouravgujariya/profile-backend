import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The exact JSON the live frontend depends on. The backend is always deployed
 * first, so it must keep working with the frontend that is already live.
 * A failure here means: that frontend would break. Adding a field is fine once
 * it is added here; renaming or removing one needs a frontend change first.
 */

const call = (path: string, init?: RequestInit): Promise<Response> =>
  exports.default.fetch(new Request(`https://profile-api.internal${path}`, init));

const text: unknown = expect.any(String);
const isoDate: unknown = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("response shapes the frontend relies on", () => {
  it("GET /api/health", async () => {
    expect(await (await call("/api/health")).json()).toEqual({
      status: "ok",
      env: text,
      database: "ok",
    });
  });

  it("GET /api/profile", async () => {
    const profile = await (await call("/api/profile")).json<Record<string, unknown>>();
    expect(Object.keys(profile).sort()).toMatchInlineSnapshot(`
      [
        "bio",
        "fullName",
        "headline",
        "links",
        "location",
        "updatedAt",
      ]
    `);
    expect(profile).toMatchObject({ fullName: text, headline: text, bio: text });
    expect(profile.links).toEqual([{ label: text, url: text }]);
  });

  it("POST /api/campaigns", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(`<title>Acme</title><h1>Hello</h1><p>${"Acme makes tools. ".repeat(20)}</p>`, {
          headers: { "Content-Type": "text/html" },
        }),
      ),
    );
    const res = await call("/api/campaigns", {
      method: "POST",
      body: JSON.stringify({ companyName: "Acme", website: "acme.com" }),
    });
    expect(await res.json()).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
      companyName: "Acme",
      website: "https://acme.com/",
      status: "researched",
      research: {
        siteName: text,
        description: text,
        nameFound: true,
        pages: [{ url: text, title: text, description: text, headings: ["Hello"], text }],
      },
      draft: null,
      createdAt: isoDate,
      updatedAt: isoDate,
    });
  });

  it("POST /api/waitlist", async () => {
    const res = await call("/api/waitlist", {
      method: "POST",
      body: JSON.stringify({ email: "asha@acme.com", plan: "starter" }),
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ plan: "starter" });
  });
});

describe("one feature failing does not take the others down", () => {
  it("keeps the profile and health working while campaign storage is broken", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await env.DB.prepare("ALTER TABLE campaign RENAME TO campaign_hidden").run();
    try {
      const broken = await call(`/api/campaigns/${crypto.randomUUID()}`);
      expect(broken.status).toBe(500);
      // The visitor sees a generic message; the reason is only in the logs.
      const body = await broken.text();
      expect(body).toContain('"internal_error"');
      expect(body).not.toMatch(/campaign|SQL|table/i);
      expect(logged).toHaveBeenCalled();

      expect((await call("/api/profile")).status).toBe(200);
      expect((await call("/api/health")).status).toBe(200);
    } finally {
      await env.DB.prepare("ALTER TABLE campaign_hidden RENAME TO campaign").run();
    }
  });
});
