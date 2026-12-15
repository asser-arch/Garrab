import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// The founding offer is switched off for tests by default (list prices); test/founding.test.ts switches it on.
await env.DB.prepare("UPDATE offers SET active = 0").run();
