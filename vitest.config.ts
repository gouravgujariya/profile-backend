import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { experimental_readRawConfig } from "wrangler";

// Tests run inside the real Workers runtime (workerd) with a local D1 database.
// The top-level (local) environment from wrangler.jsonc is used.
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  // Tests run in workerd, which has no file system: hand them the config as data.
  const { rawConfig } = experimental_readRawConfig({ config: "./wrangler.jsonc" });
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            TEST_WRANGLER_CONFIG: JSON.stringify(rawConfig),
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup/apply-migrations.ts"],
    },
  };
});
