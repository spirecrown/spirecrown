import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Plugin } from "vite";

export const MAPS = `${import.meta.dirname}/../dist-maps`;

/** Moves `file`, a built file's map, from `dist` to the same place under dist-maps/. */
export function setAside(dist: string, file: string): void {
  mkdirSync(dirname(`${MAPS}/${file}`), { recursive: true });
  renameSync(`${dist}/${file}`, `${MAPS}/${file}`);
}

/** Keeps the pages' source maps out of the served site, beside it in dist-maps/, for scripts/stack.ts. */
export function sourceMapsAside(build: string): Plugin {
  return {
    name: "spirecrown-source-maps",
    apply: "build",
    buildStart() {
      if (this.environment.name === "client") rmSync(MAPS, { recursive: true, force: true });
    },
    writeBundle(options, bundle) {
      if (this.environment.name !== "client" || !options.dir) return;
      for (const file of Object.keys(bundle).filter((name) => name.endsWith(".map"))) {
        setAside(options.dir, file);
      }
      mkdirSync(MAPS, { recursive: true });
      writeFileSync(`${MAPS}/build.txt`, `${build}\n`);
    },
  };
}
