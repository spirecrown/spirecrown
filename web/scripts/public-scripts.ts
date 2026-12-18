import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { minify } from "vite";
import type { Plugin } from "vite";

/** The script minified, as the site serves it. */
export async function minified(name: string, code: string): Promise<string> {
  const result = await minify(name, code, {});
  if (result.errors.length > 0) throw new Error(`${name} couldn't be minified.`);
  return result.code;
}

/**
 * Minifies the classic scripts Vite copies from public/ as they are, such as /appearance.js, which
 * every page loads. The copies in public/ stay as they are written.
 */
export function minifyPublicScripts(): Plugin {
  return {
    name: "spirecrown-public-scripts",
    apply: "build",
    async writeBundle(options) {
      if (this.environment.name !== "client" || !options.dir) return;
      for (const name of readdirSync(options.dir).filter((file) => file.endsWith(".js"))) {
        const path = `${options.dir}/${name}`;
        writeFileSync(path, await minified(name, readFileSync(path, "utf8")));
      }
    },
  };
}
