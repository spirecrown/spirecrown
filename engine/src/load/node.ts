// Node, which runs the tests: the module is read from disk and compiled at once. The path is
// built from the folder, not with `new URL(…, import.meta.url)`, which Vitest's jsdom setting
// rewrites into a page's address.
import { readFileSync } from "node:fs";
import { initSync } from "../../wasm/spirecrown_wasm.js";

initSync({ module: readFileSync(`${import.meta.dirname}/../../wasm/spirecrown_wasm_bg.wasm`) });

export * from "../../wasm/spirecrown_wasm.js";
