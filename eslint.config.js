import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

const INLINE =
  "The CSP blocks inline styles and handlers: use element.style.setProperty or addEventListener.";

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
      "server/wasm/",
    ],
  },
  js.configs.recommended,
  tseslint.configs.strict,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  // The site's CSP (web/public/_headers) forbids inline styles and markup built from strings.
  {
    files: ["web/src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^(style$|on)/]",
          message: INLINE,
        },
        {
          selector:
            "CallExpression[callee.name=/^(html|svg)$/] > ObjectExpression > Property[key.name=/^(style$|on)/]",
          message: INLINE,
        },
        {
          selector:
            "AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/], CallExpression[callee.property.name='insertAdjacentHTML']",
          message:
            "Build elements with html() and svg(); markup from strings can carry what the CSP blocks.",
        },
      ],
    },
  },
);
