import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

/**
 * Guards wrangler.jsonc. These mistakes pass every other check and only show up
 * after a deploy: dev writing to the release database, or a public backend.
 */

interface EnvironmentConfig {
  name?: string;
  workers_dev?: boolean;
  preview_urls?: boolean;
  routes?: unknown;
  route?: unknown;
  vars?: Record<string, unknown>;
  browser?: { binding: string };
  d1_databases?: { binding: string; database_name: string; database_id: string }[];
}

const config = JSON.parse(env.TEST_WRANGLER_CONFIG) as EnvironmentConfig & {
  env: Record<string, EnvironmentConfig>;
};
const deployed = Object.entries(config.env);

describe("wrangler.jsonc", () => {
  it("has exactly the three environments", () => {
    expect(Object.keys(config.env).sort()).toEqual(["dev", "release", "uat"]);
  });

  it.each(deployed)("%s is never publicly reachable", (_name, environment) => {
    expect(environment.workers_dev ?? config.workers_dev).toBe(false);
    expect(environment.preview_urls ?? config.preview_urls).toBe(false);
    expect(environment.routes ?? config.routes).toBeUndefined();
    expect(environment.route ?? config.route).toBeUndefined();
  });

  it.each(deployed)("%s uses its own name and database", (name, environment) => {
    expect(environment.vars?.APP_ENV).toBe(name);
    expect(environment.d1_databases).toHaveLength(1);
    expect(environment.d1_databases?.[0]).toMatchObject({
      binding: "DB",
      database_name: `profile-db-${name}`,
    });
  });

  it("never shares a database between environments", () => {
    const ids = deployed.map(([, environment]) => environment.d1_databases?.[0]?.database_id);
    expect(new Set(ids).size).toBe(deployed.length);
  });

  it.each(deployed)("%s has the daily campaign caps that limit the AI bill", (_name, { vars }) => {
    for (const cap of ["CAMPAIGN_DAILY_RESEARCH", "CAMPAIGN_DAILY_WRITES"]) {
      expect(vars?.[cap], cap).toBeGreaterThan(0);
      expect(vars?.[cap], cap).toBeLessThanOrEqual(500);
    }
    expect(vars?.CAMPAIGN_MODEL).toMatch(/^claude-/);
  });

  it.each(deployed)("%s can open websites that need JavaScript", (_name, environment) => {
    expect(environment.browser?.binding).toBe("BROWSER");
  });

  it("keeps secrets out of the plain-text variables", () => {
    for (const [name, { vars = {} }] of [["local", config] as const, ...deployed]) {
      const suspicious = Object.keys(vars).filter((key) => /KEY|TOKEN|SECRET|PASSWORD/i.test(key));
      expect(suspicious, name).toEqual([]);
    }
  });
});
