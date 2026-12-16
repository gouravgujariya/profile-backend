import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Profile } from "../src/types";

const BASE = "https://profile-api.internal";

function call(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(new Request(`${BASE}${path}`, init));
}

function expectSecurityHeaders(res: Response): void {
  expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=63072000");
  expect(res.headers.get("X-Request-Id")).toBeTruthy();
}

describe("GET /api/health", () => {
  it("reports ok with a reachable database", async () => {
    const res = await call("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", env: "local", database: "ok" });
  });

  it("reports 503 when the schema is missing (e.g. migrations not applied)", async () => {
    await env.DB.prepare("ALTER TABLE profile RENAME TO profile_hidden").run();
    try {
      const res = await call("/api/health");
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        status: "degraded",
        env: "local",
        database: "unavailable",
      });
    } finally {
      await env.DB.prepare("ALTER TABLE profile_hidden RENAME TO profile").run();
    }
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

  it("answers HEAD with headers and an empty body", async () => {
    const res = await call("/api/profile", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(await res.text()).toBe("");
  });

  it("returns 404 when no profile exists", async () => {
    await env.DB.prepare("DELETE FROM profile").run();
    const res = await call("/api/profile");
    expect(res.status).toBe(404);
    const body = await res.json<{ error: { code: string } }>();
    expect(body.error.code).toBe("not_found");
  });

  it("starts every test from the seeded data (isolation)", async () => {
    const row = await env.DB.prepare("SELECT count(*) AS n FROM profile").first<{ n: number }>();
    expect(row?.n).toBe(1);
  });
});

describe("security", () => {
  it.each([
    ["200", "/api/health", "GET"],
    ["404", "/api/does-not-exist", "GET"],
    ["405", "/api/profile", "POST"],
  ])("sets strict security headers on %s responses", async (_status, path, method) => {
    const res = await call(path, { method, ...(method === "POST" ? { body: "{}" } : {}) });
    expectSecurityHeaders(res);
  });

  it("rejects every method except GET and HEAD with 405 and an Allow header", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const res = await call("/api/profile", { method });
      expect(res.status, method).toBe(405);
      expect(res.headers.get("Allow")).toBe("GET, HEAD");
    }
  });

  it("echoes a valid caller request id and replaces invalid ones", async () => {
    const withId = await call("/api/health", { headers: { "X-Request-Id": "abc-123" } });
    expect(withId.headers.get("X-Request-Id")).toBe("abc-123");
    const invalid = await call("/api/health", { headers: { "X-Request-Id": "<script>" } });
    expect(invalid.headers.get("X-Request-Id")).toMatch(/^[0-9a-f-]{36}$/);
    const withoutId = await call("/api/health");
    expect(withoutId.headers.get("X-Request-Id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("returns only the error envelope for unknown routes", async () => {
    const res = await call("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json<Record<string, unknown>>();
    expect(Object.keys(body)).toEqual(["error"]);
    expect(Object.keys(body.error as object).sort()).toEqual(["code", "message", "requestId"]);
  });
});
