// Cloudflare Workers, which can't compile WebAssembly from bytes at run time: wrangler and the
// Vitest plugin import the file as a compiled module.
import module from "../../wasm/spirecrown_wasm_bg.wasm";
import { initSync } from "../../wasm/spirecrown_wasm.js";

initSync({ module });

export * from "../../wasm/spirecrown_wasm.js";
