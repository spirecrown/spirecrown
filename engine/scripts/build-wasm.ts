// Builds the rules' WebAssembly into engine/wasm/: crates/spirecrown-wasm compiled by cargo, bound
// by wasm-bindgen, then shrunk by wasm-opt. `pnpm wasm` runs it, and so does every dev, test,
// typecheck, and build run, so the package never loads WebAssembly older than the Rust.
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = fileURLToPath(new URL("../wasm/", import.meta.url));
const compiled = `${root}target/wasm32-unknown-unknown/wasm/spirecrown_wasm.wasm`;
const bound = `${out}spirecrown_wasm_bg.wasm`;
/** wasm-opt from the npm package binaryen, which pnpm-lock.yaml pins. */
const wasmOpt = createRequire(import.meta.url).resolve("binaryen/bin/wasm-opt");

function say(line: string): void {
  console.log(`build-wasm: ${line}`);
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): void {
  execFileSync(command, args, { cwd: root, stdio: "inherit", env });
}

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

say("compiling crates/spirecrown-wasm with cargo");
run(
  "cargo",
  [
    "build",
    "-p",
    "spirecrown-wasm",
    "--profile",
    "wasm",
    "--target",
    "wasm32-unknown-unknown",
    "--locked",
  ],
  neutralPaths(),
);

if (modified(bound) > modified(compiled)) {
  say("engine/wasm/ is newer than the compiled module, so it is kept");
} else {
  try {
    say("binding it with wasm-bindgen into engine/wasm/");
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
