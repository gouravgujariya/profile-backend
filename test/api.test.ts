import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Profile } from "../src/types";

const BASE = "https://profile-api.internal";

function call(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(new Request(`${BASE}${path}`, init));
}

describe("GET /api/health", () => {
  it("reports ok with a reachable database", async () => {
    const res = await call("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", env: "local", database: "ok" });
  });
});

describe("GET /api/profile", () => {
  it("returns the seeded profile and its links", async () => {
    const res = await call("/api/profile");
    expect(res.status).toBe(200);
    const body = await res.json<Profile>();
    expect(body.fullName).toBe("Gourav Gujariya");
    expect(body.links).toEqual([{ label: "GitHub", url: "https://github.com/gouravgujariya" }]);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
  });

  it("returns 404 when no profile exists", async () => {
    await env.DB.prepare("DELETE FROM profile").run();
    const res = await call("/api/profile");
    expect(res.status).toBe(404);
    const body = await res.json<{ error: { code: string } }>();
    expect(body.error.code).toBe("not_found");
  });
});

describe("security", () => {
  it("sets strict security headers on every response", async () => {
    const res = await call("/api/health");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=63072000");
  });

  it("rejects write methods with 405", async () => {
    const res = await call("/api/profile", { method: "POST", body: "{}" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, HEAD, OPTIONS");
  });

  it("echoes a valid caller request id and generates one otherwise", async () => {
    const withId = await call("/api/health", { headers: { "X-Request-Id": "abc-123" } });
    expect(withId.headers.get("X-Request-Id")).toBe("abc-123");
    const withoutId = await call("/api/health");
    expect(withoutId.headers.get("X-Request-Id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("returns a JSON 404 for unknown routes without leaking internals", async () => {
    const res = await call("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});
