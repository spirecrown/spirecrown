// Makes the Android upload key, once: `pnpm app:android-key`. The keystore goes to
// ~/.android/spirecrown-upload.jks, outside every repository; its password to
// ~/.android/spirecrown-upload.jks.password, readable only by its owner; and both into
// gen/android/keystore.properties, which git ignores, where the release build finds them. keytool
// asks for the name on the certificate. Neither secret is printed; the certificate's SHA-256
// fingerprint is, for ANDROID_CERT_SHA256. The README's "The phone apps" says where they go next.
// release.yml writes keystore.properties for the keystore it restores from the secrets, with the
// password in ANDROID_KEY_PASSWORD:
//   node crates/spirecrown-app/scripts/android-key.ts --properties <keystore>
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { steps } from "../../../scripts/steps.ts";
import { newPassword, writeSecret } from "./secrets.ts";

/** The key's alias in the keystore. */
export const ALIAS = "upload";

/** gen/android/keystore.properties, as Tauri's Android signing guide reads it. */
export function keystoreProperties(password: string, storeFile: string): string {
  return `password=${password}\nkeyAlias=${ALIAS}\nstoreFile=${storeFile}\n`;
}

/** The SHA-256 fingerprint in what `keytool -list -v` prints. */
export function fingerprint(listing: string): string {
  const found = /SHA256:\s*([0-9A-F:]{95})/.exec(listing);
  if (!found?.[1]) throw new Error("keytool printed no SHA-256 fingerprint.");
  return found[1];
}

/**
 * keytool's arguments for the keystore at this path. The password comes from the environment
 * variable it names, so it is on no command line, which other users can read.
 */
export function keytoolArgs(action: "-genkeypair" | "-list", keystore: string): string[] {
  const shared = [
    "-keystore",
    keystore,
    "-alias",
    ALIAS,
    "-storepass:env",
    "SPIRECROWN_KEY_PASSWORD",
  ];
  return action === "-genkeypair"
    ? [
        action,
        "-v",
        ...shared,
        "-keypass:env",
        "SPIRECROWN_KEY_PASSWORD",
        "-keyalg",
        "RSA",
        "-keysize",
        "2048",
        "-validity",
        "10000",
      ]
    : [action, "-v", ...shared];
}

if (import.meta.main) {
  const properties = fileURLToPath(new URL("../gen/android/keystore.properties", import.meta.url));
  const { say, run, read } = steps("android-key");
  const [flag, restored] = process.argv.slice(2);
  const fromRelease = flag === "--properties";

  let keystore: string;
  let password: string;
  if (fromRelease) {
    const fromSecrets = process.env.ANDROID_KEY_PASSWORD;
    if (!restored || !fromSecrets) {
      console.error(
        "Usage, with the password in ANDROID_KEY_PASSWORD: node crates/spirecrown-app/scripts/android-key.ts --properties <keystore>",
      );
      process.exit(1);
    }
    keystore = resolve(restored);
    password = fromSecrets;
  } else {
    keystore = join(homedir(), ".android", "spirecrown-upload.jks");
    if (existsSync(keystore)) {
      console.error(
        "android-key: ~/.android/spirecrown-upload.jks exists; the key is made once. Restore it from 1Password instead.",
      );
      process.exit(1);
    }
    say(
      "writing a password of 32 random bytes to ~/.android/spirecrown-upload.jks.password (mode 600)",
    );
    password = newPassword();
    writeSecret(`${keystore}.password`, password);
    const env = { ...process.env, SPIRECROWN_KEY_PASSWORD: password };

    say("making the upload key with keytool, which asks for the name on its certificate");
    run("keytool", keytoolArgs("-genkeypair", keystore), { env });
    const listing = read("keytool", keytoolArgs("-list", keystore), { env });
    say(
      `the upload certificate's SHA-256 fingerprint, for ANDROID_CERT_SHA256: ${fingerprint(listing)}`,
    );
  }

  say("writing crates/spirecrown-app/gen/android/keystore.properties, which git ignores");
  writeSecret(properties, keystoreProperties(password, keystore));
  if (!fromRelease) {
    say(
      "Put the keystore and its password in 1Password and the release environment's secrets, then delete the password file (README, The phone apps).",
    );
  }
}
