import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

/**
 * Fingerprints of migrations that already ran on a deployed database. Editing
 * such a file changes nothing there, so new databases would silently differ
 * from uat and release. To change the schema, add a new numbered file and then
 * its fingerprint here (the failing test prints it).
 */
const APPLIED: Record<string, string> = {
  "0001_create_profile_tables.sql": "33c9c1bd0bd4248f",
  "0002_seed_profile.sql": "39a0567eb7f556aa",
  "0003_create_campaign_tables.sql": "d66e18c93c4fb6dd",
  "0004_create_waitlist_table.sql": "2f4e08563820743d",
};

async function fingerprint(queries: string[]): Promise<string> {
  const bytes = new TextEncoder().encode(queries.map((q) => q.trim()).join("\n"));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("migrations", () => {
  it("never change after they were applied", async () => {
    const actual: Record<string, string> = {};
    for (const { name, queries } of env.TEST_MIGRATIONS) actual[name] = await fingerprint(queries);
    expect(actual).toEqual(APPLIED);
  });

  it("are numbered without gaps or duplicates", () => {
    const numbers = env.TEST_MIGRATIONS.map((migration) => Number(migration.name.slice(0, 4)));
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
  });

  it("keep the existing profile when an older database is upgraded", async () => {
    // Back to the first release: only the profile tables, with edited content.
    const tables = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
    ).all<{ name: string }>();
    await env.DB.batch([
      env.DB.prepare("PRAGMA defer_foreign_keys = true"),
      ...tables.results.map(({ name }) => env.DB.prepare(`DROP TABLE "${name}"`)),
    ]);
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, 2));
    await env.DB.prepare("UPDATE profile SET headline = 'Edited on the live site'").run();
    const dump = async () => ({
      profile: (await env.DB.prepare("SELECT * FROM profile").all()).results,
      links: (await env.DB.prepare("SELECT * FROM profile_link").all()).results,
    });
    const before = await dump();
    expect(before.profile).toHaveLength(1);

    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    expect(await dump()).toEqual(before);
    // Applying them again (a re-run deploy) must be harmless.
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    expect(await dump()).toEqual(before);
  });
});
