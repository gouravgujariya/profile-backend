import type { D1Migration } from "cloudflare:test";

// Test-only bindings injected by vitest.config.ts.
declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      /** wrangler.jsonc as JSON. */
      TEST_WRANGLER_CONFIG: string;
    }
  }
}
