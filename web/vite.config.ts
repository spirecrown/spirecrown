import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vitest/config";
import { buildId } from "./scripts/build-id.ts";
import { withPartials } from "./scripts/partials.ts";
import { sourceMapsAside } from "./scripts/source-maps.ts";

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const build = buildId();

/**
 * Chunks of modules that load together. Left to the bundler, shared modules split by which pages
 * and lazy-loaded modules import each, and every split costs a page a request and its headers.
 */
const GROUPS = [
  // What every page loads: its style sheet, header, footer, storage, and error reports.
  {
    name: "site",
    test: /web[\\/]src[\\/]style\.css$|(web[\\/]src[\\/](account-link|address|dom|post|reports|site|storage|year)|protocol[\\/]src[\\/](downloads|report|version))\.ts$|modulepreload-polyfill/,
  },
  // What the account, moderators', and play pages call the server's routes with.
  { name: "api", test: /(web[\\/]src[\\/](api|seats)|protocol[\\/]src[\\/]sign-up)\.ts$/ },
];

export default defineConfig(({ command, isPreview }) => ({
  // The commit, which every error report names.
  define: { __BUILD__: JSON.stringify(build) },
  // ES modules, which can import the engine when a request comes and load its WebAssembly; the
  // default format can't.
  worker: { format: "es" },
  // The site and the online server together: Vite serves the pages and runs the Worker in
  // workerd on the same port, in `vite` and `vite preview` alike, and the build writes the Worker
  // beside the pages. The Worker lets pages on its own origin open rooms, whatever the port.
  plugins: [
    cloudflare({
      configPath: "../server/wrangler.jsonc",
      // Under `vite`, the Worker prints each game count: Analytics Engine keeps nothing locally.
      config:
        command === "serve" && !isPreview
          ? (worker) => ({ vars: { ...worker.vars, LOG_COUNTS: "1" } })
          : {},
    }),
    // Puts the shared head, the header and its Pages nav, the footer, the contact address, and the
    // home page's picture of the board into each page. Before Vite reads the page, so that it
    // bundles the head's stylesheet.
    {
      name: "spirecrown-partials",
      transformIndexHtml: { order: "pre", handler: (html) => withPartials(html) },
    },
    // Keeps the source maps out of the site, for reading error reports.
    sourceMapsAside(build),
  ],
  // Under `tauri dev` the app's window loads port 5173, so Vite fails rather than move to another
  // port, where another worktree's server could be answering. Tauri's CLI sets TAURI_ENV_PLATFORM
  // for the commands it runs first.
  server: { strictPort: process.env["TAURI_ENV_PLATFORM"] !== undefined },
  environments: {
    // The pages, in web/dist, where server/wrangler.jsonc serves them from.
    client: {
      build: {
        outDir: "dist",
        emptyOutDir: true,
        // Maps with no comment pointing a browser to them, which sourceMapsAside moves aside.
        sourcemap: "hidden",
        // No asset becomes a `data:` URL, which the CSP refuses.
        assetsInlineLimit: 0,
        rolldownOptions: {
          input: {
            account: page("account.html"),
            index: page("index.html"),
            learn: page("learn.html"),
            mod: page("mod.html"),
            play: page("play.html"),
            privacy: page("privacy.html"),
            rules: page("rules.html"),
            team: page("team.html"),
            terms: page("terms.html"),
            units: page("units.html"),
          },
          output: { codeSplitting: { groups: GROUPS } },
        },
      },
    },
    // The Worker, beside the server's code it is built from.
    spirecrown: { build: { outDir: "../server/dist", emptyOutDir: true } },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
}));
