import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          // Handed to test/apply-migrations.ts so every test file starts with
          // the real schema.
          bindings: {
            TEST_MIGRATIONS: migrations,
            // Tests run without Cloudflare Access in front of them, so they use
            // the local-development bypass in src/worker/auth.ts. It only works
            // while both Access settings are empty. test/auth.test.ts covers
            // real token verification by passing its own settings.
            ACCESS_TEAM_DOMAIN: "",
            ACCESS_AUD: "",
            ACCESS_DEV_BYPASS: "insecure-local-dev",
          },
        },
      }),
    ],
    test: {
      include: ["test/**/*.test.ts"],
      setupFiles: ["./test/apply-migrations.ts"],
    },
  };
});
