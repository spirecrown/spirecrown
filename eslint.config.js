import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  {
    ignores: [
      "**/dist/",
      "**/coverage/",
      "**/.wrangler/",
      "brand/",
      "engine/wasm/",
      "target/",
      "web/test-results/",
      "web/playwright-report/",
      "web/.lighthouseci/",
      "web/dist-maps/",
    ],
  },
  js.configs.recommended,
  tseslint.configs.strict,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
);
