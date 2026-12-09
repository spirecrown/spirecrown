// Pages and Workers in the browser: the module is fetched and compiled, streaming, before
// anything that imports this runs.
import init from "../../wasm/spirecrown_wasm.js";

await init();

export * from "../../wasm/spirecrown_wasm.js";
