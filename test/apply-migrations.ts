import { applyD1Migrations, env } from "cloudflare:test";

// Runs before every test file. Applying is idempotent, and storage is isolated
// per test file, so each file starts from the real, empty schema.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
