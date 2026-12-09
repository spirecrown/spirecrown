/** A `.wasm` file, which the Workers' bundlers import as a compiled module. */
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
