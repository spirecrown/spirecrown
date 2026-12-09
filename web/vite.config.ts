import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  // ES modules, which can import the engine when a request comes and load its WebAssembly; the
  // default format can't.
  worker: { format: "es" },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: { index: page("index.html"), play: page("play.html"), team: page("team.html") },
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
