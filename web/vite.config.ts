import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vitest/config";
import { withShowcase } from "./scripts/showcase.ts";

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  // ES modules, which can import the engine when a request comes and load its WebAssembly; the
  // default format can't.
  worker: { format: "es" },
  // The site and the online server together: Vite serves the pages and runs the Worker in
  // workerd on the same port, in `vite` and `vite preview` alike, and the build writes the Worker
  // beside the pages. The Worker lets pages on its own origin open rooms, whatever the port.
  plugins: [
    cloudflare({ configPath: "../server/wrangler.jsonc" }),
    // Puts the picture of the board, src/showcase.html, into the home page.
    {
      name: "spirecrown-showcase",
      transformIndexHtml: (html, ctx) =>
        basename(ctx.filename) === "index.html" ? withShowcase(html) : html,
    },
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
        rolldownOptions: {
          input: {
            index: page("index.html"),
            play: page("play.html"),
            team: page("team.html"),
            rules: page("rules.html"),
          },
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
});
