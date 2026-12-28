import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vitest/config";
import { buildId } from "./scripts/build-id.ts";
import { serviceWorker } from "./scripts/offline.ts";
import { withoutIndents, withPartials } from "./scripts/partials.ts";
import { minifyPublicScripts } from "./scripts/public-scripts.ts";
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
    test: /web[\\/]src[\\/]style\.css$|(web[\\/]src[\\/](account-link|address|dom|lists|post|reports|site|storage|year)|protocol[\\/]src[\\/](downloads|lazily|report|version))\.ts$/,
  },
  // What the account and moderators' pages, and online play, call the server's routes with.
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
    // Drops the pages' indents from the built site, once Vite has added its tags.
    {
      name: "spirecrown-indents",
      apply: "build",
      transformIndexHtml: { order: "post", handler: (html) => withoutIndents(html) },
    },
    minifyPublicScripts(),
    // Keeps the source maps out of the site, for reading error reports.
    sourceMapsAside(build),
    // Writes /sw.js, which keeps the built site on the device for offline play and shows the
    // game's notifications, after the pages are built.
    serviceWorker(build),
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
        // Every browser the site supports reads <link rel="modulepreload"> itself.
        modulePreload: { polyfill: false },
        rolldownOptions: {
          input: {
            account: page("account.html"),
            game: page("game.html"),
            games: page("games.html"),
            index: page("index.html"),
            leaderboard: page("leaderboard.html"),
            learn: page("learn.html"),
            mod: page("mod.html"),
            play: page("play.html"),
            privacy: page("privacy.html"),
            profile: page("profile.html"),
            rules: page("rules.html"),
            team: page("team.html"),
            terms: page("terms.html"),
            tournament: page("tournament.html"),
            tournaments: page("tournaments.html"),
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
    setupFiles: ["../protocol/tests/patience.ts"],
    // Drawing the whole unit guide takes a CI runner over four seconds, and Vitest allows five.
    testTimeout: 20_000,
  },
}));
