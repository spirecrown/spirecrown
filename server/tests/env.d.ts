// The binding vitest.config.ts adds for the tests: the migrations to apply to the test database.
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
