// The bindings vitest.config.ts adds for the tests: the migrations to apply to the test database,
// and an empty database to apply some of them to.
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    MIGRATION_DB: D1Database;
  }
}

// A page of the site as text, for the tests of the pages the Worker serves.
declare module "*.html?raw" {
  const page: string;
  export default page;
}
