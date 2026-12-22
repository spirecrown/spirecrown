// Builds a crate's WebAssembly into a package's folder: compiled by cargo, bound by wasm-bindgen,
// then shrunk by wasm-opt. `node scripts/build-wasm.ts spirecrown-wasm engine/wasm` builds the
// rules for @spirecrown/engine, and `pnpm wasm` runs it for every module, as every dev, test,
// typecheck, and build run does, so no package loads WebAssembly older than the Rust.
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { steps } from "./steps.ts";

const [crate, folder] = process.argv.slice(2);
if (!crate || !folder) {
  console.error(
    "build-wasm: give the crate and the output folder, as in spirecrown-wasm engine/wasm",
  );
  process.exit(1);
}
const root = fileURLToPath(new URL("../", import.meta.url));
const out = `${root}${folder}/`;
const name = crate.replaceAll("-", "_");
const compiled = `${root}target/wasm32-unknown-unknown/wasm/${name}.wasm`;
const bound = `${out}${name}_bg.wasm`;
/** wasm-opt from the npm package binaryen, which pnpm-lock.yaml pins. */
const wasmOpt = createRequire(import.meta.url).resolve("binaryen/bin/wasm-opt");

const { say, run } = steps("build-wasm");

/**
 * The module is served to everyone, and the panic messages compiled into it name the source files
 * of dependencies by their full paths, the developer's home folder among them. This flag writes
 * Cargo's folder as /cargo instead. (The workspace's own files are named from its root already.)
 */
function neutralPaths(): NodeJS.ProcessEnv {
  const cargoHome = process.env["CARGO_HOME"] ?? `${homedir()}/.cargo`;
  return { ...process.env, CARGO_ENCODED_RUSTFLAGS: `--remap-path-prefix=${cargoHome}=/cargo` };
}

/** The wasm-bindgen crate's version in Cargo.lock, which the CLI must match exactly. */
function lockedVersion(): string {
  const lock = readFileSync(`${root}Cargo.lock`, "utf8");
  const found = /name = "wasm-bindgen"\nversion = "([^"]+)"/.exec(lock)?.[1];
  if (!found) throw new Error("Cargo.lock has no wasm-bindgen.");
  return found;
}

/** The installed CLI's version, or null when there is none. */
function cliVersion(): string | null {
  try {
    const line = execFileSync("wasm-bindgen", ["--version"], { encoding: "utf8" });
    return line.trim().split(" ")[1] ?? null;
  } catch {
    return null;
  }
}

function modified(file: string): number {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

const locked = lockedVersion();
const installed = cliVersion();
say(`checking the wasm-bindgen CLI against Cargo.lock (${locked})`);
if (installed !== locked) {
  console.error(
    `build-wasm: this build needs the wasm-bindgen CLI ${locked}, and ${installed ? `${installed} is installed` : "none is installed"}. Install it with:\n` +
      `  cargo install wasm-bindgen-cli --version ${locked} --locked`,
  );
  process.exit(1);
}

say(`compiling crates/${crate} with cargo`);
run(
  "cargo",
  ["build", "-p", crate, "--profile", "wasm", "--target", "wasm32-unknown-unknown", "--locked"],
  { cwd: root, env: neutralPaths() },
);

if (modified(bound) > modified(compiled)) {
  say(`${folder}/ is newer than the compiled module, so it is kept`);
} else {
  try {
    say(`binding it with wasm-bindgen into ${folder}/`);
    run("wasm-bindgen", ["--target", "web", "--out-dir", out, compiled]);
    say("shrinking it with wasm-opt -Oz");
    run(process.execPath, [
      wasmOpt,
      "-Oz",
      "--strip-debug",
      "--strip-producers",
      bound,
      "-o",
      bound,
    ]);
  } catch (error) {
    // Half-built output would look up to date next time.
    rmSync(out, { recursive: true, force: true });
    throw error;
  }
  say("done");
}
