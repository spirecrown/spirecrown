// Makes the updater's signing key, once: `pnpm app:updater-key`. The key, protected by a password,
// goes to ~/.tauri/spirecrown.key, outside every repository; the password to
// ~/.tauri/spirecrown.key.password, readable only by its owner; and the public half into
// tauri.conf.json, where the app checks every update's signature against it. Neither secret is
// printed. The README's Releasing section says where they go next.
import { run as tauri } from "@tauri-apps/cli";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { steps } from "../../../scripts/steps.ts";

/** The configuration's text with this public key in `plugins.updater.pubkey`, the rest as it was. */
export function withPubkey(config: string, pubkey: string): string {
  const field = /("pubkey":\s*)"[^"]*"/;
  if (!field.test(config)) throw new Error("tauri.conf.json has no plugins.updater.pubkey.");
  return config.replace(field, (_whole, name: string) => `${name}${JSON.stringify(pubkey)}`);
}

/**
 * Makes the key at this path, protected by this password, and its public half in `<key>.pub`. The
 * CLI runs in this process, so the password is on no command line, which other users can read.
 */
export async function makeKey(key: string, password: string): Promise<void> {
  // The CLI prints the key's paths and advice; neither secret is in them.
  await tauri(["signer", "generate", "--ci", "-w", key, "-p", password], "tauri");
}

if (import.meta.main) {
  const app = fileURLToPath(new URL("../", import.meta.url));
  const config = join(app, "tauri.conf.json");
  const folder = join(homedir(), ".tauri");
  const key = join(folder, "spirecrown.key");
  const passwordFile = `${key}.password`;
  const { say, run } = steps("updater-key");

  if (existsSync(key)) {
    console.error(
      "updater-key: ~/.tauri/spirecrown.key exists; the key is made once. Restore it from 1Password instead.",
    );
    process.exit(1);
  }
  say("writing a password of 32 random bytes to ~/.tauri/spirecrown.key.password (mode 600)");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const password = randomBytes(32).toString("base64");
  writeFileSync(passwordFile, password, { mode: 0o600 });

  say("making the key with tauri signer generate");
  await makeKey(key, password);

  say("writing the public key into crates/spirecrown-app/tauri.conf.json");
  const pubkey = readFileSync(`${key}.pub`, "utf8").trim();
  writeFileSync(config, withPubkey(readFileSync(config, "utf8"), pubkey));
  run("pnpm", ["exec", "prettier", "--write", config], { cwd: app });

  say(
    "The public key is in crates/spirecrown-app/tauri.conf.json: commit it. Move the key and its password into 1Password and the repository's secrets, then delete the password file (README, Releasing).",
  );
}
