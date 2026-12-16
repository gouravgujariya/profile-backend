import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

// Runs before each test file: brings the local test database up to date.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Every test starts from the same data: wipe the tables and re-apply the seed
// migration, so tests never depend on each other's writes (also with --no-isolate).
const seed = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0002"))?.queries ?? [];

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM profile_link"),
    env.DB.prepare("DELETE FROM profile"),
    ...seed.map((query) => env.DB.prepare(query)),
  ]);
});
