import { defineConfig } from "vitest/config";

// The scripts' tests; the app itself is tested in Rust (tests/) and end to end (e2e/).
export default defineConfig({
  test: { include: ["scripts/tests/*.test.ts"] },
});
