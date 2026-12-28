import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = (body: unknown): Promise<Response> =>
  exports.default.fetch(
    new Request("https://profile-api.internal/api/waitlist", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
const saved = async () =>
  (await env.DB.prepare("SELECT email, plan FROM waitlist ORDER BY email").all()).results;
const errorCode = async (res: Response): Promise<string> =>
  (await res.json<{ error: { code: string } }>()).error.code;

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM waitlist").run();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/waitlist", () => {
  it.each(["free", "starter", "pro"])("saves someone who wants the %s plan", async (plan) => {
    const res = await send({ email: "  Asha.K+news@Acme.co.in ", plan });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await saved()).toEqual([{ email: "asha.k+news@acme.co.in", plan }]);
  });

  it("keeps one row per person, with the last plan, and answers the same both times", async () => {
    const first = await send({ email: "asha@acme.com", plan: "free" });
    const again = await send({ email: "ASHA@acme.com", plan: "pro" });
    expect(again.status).toBe(first.status);
    expect(await again.json()).toEqual({ plan: "pro" });
    expect(await saved()).toEqual([{ email: "asha@acme.com", plan: "pro" }]);
  });

  it.each([
    "",
    "asha",
    "asha@acme",
    "asha@@acme.com",
    "a b@acme.com",
    "asha@acme..com",
    "asha@-acme.com",
    "<asha@acme.com>",
    "asha@acme.com, ben@acme.com",
    `${"a".repeat(65)}@acme.com`,
    `a@${"b.".repeat(130)}com`,
  ])("refuses the address %j", async (email) => {
    const res = await send({ email, plan: "free" });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("invalid_email");
    expect(await saved()).toEqual([]);
  });

  it.each([undefined, "", "gold", 5])("refuses the plan %j", async (plan) => {
    const res = await send({ email: "asha@acme.com", plan });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("invalid_plan");
    expect(await saved()).toEqual([]);
  });

  it.each([null, [], "text", { email: 1, plan: "free" }])("refuses the body %j", async (body) => {
    expect((await send(body)).status).toBe(400);
  });

  it("refuses an oversized request", async () => {
    expect((await send({ email: "a".repeat(5000), plan: "free" })).status).toBe(413);
  });

  it("stops new sign-ups at the daily limit, but starts again the next day", async () => {
    await env.DB.prepare(
      `INSERT INTO waitlist (email, plan)
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
       SELECT 'person' || i || '@acme.com', 'free' FROM n`,
    ).run();
    const res = await send({ email: "late@acme.com", plan: "free" });
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe("daily_limit");
    // Someone who is already on the list can still change their plan.
    expect((await send({ email: "person7@acme.com", plan: "pro" })).status).toBe(201);

    await env.DB.prepare("UPDATE waitlist SET created_at = '2026-01-01T00:00:00.000Z'").run();
    expect((await send({ email: "late@acme.com", plan: "free" })).status).toBe(201);
  });
});

describe("privacy", () => {
  it.each(["GET", "HEAD", "PUT", "DELETE"])("%s can't read or change the list", async (method) => {
    const res = await exports.default.fetch(
      new Request("https://profile-api.internal/api/waitlist", { method }),
    );
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("never writes an address to the logs, not even when saving fails", async () => {
    const logs = (["log", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    await send({ email: "asha@acme.com", plan: "free" });
    await env.DB.prepare("ALTER TABLE waitlist RENAME TO waitlist_hidden").run();
    try {
      const res = await send({ email: "ben@acme.com", plan: "free" });
      expect(res.status).toBe(500);
      expect(await errorCode(res)).toBe("internal_error");
    } finally {
      await env.DB.prepare("ALTER TABLE waitlist_hidden RENAME TO waitlist").run();
    }
    const written = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    expect(written).toContain("unhandled_error");
    expect(written).not.toMatch(/asha|ben@|acme/);
  });
});
