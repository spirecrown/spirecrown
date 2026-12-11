import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fingerprint, keystoreProperties, keytoolArgs } from "../android-key.ts";
import { newPassword, writeSecret } from "../secrets.ts";

const FINGERPRINT = Array.from({ length: 32 }, (_v, index) =>
  index.toString(16).toUpperCase().padStart(2, "0"),
).join(":");

describe("the Android upload key", () => {
  it("writes the properties Tauri's signing guide reads", () => {
    expect(keystoreProperties("secret", "/home/me/.android/spirecrown-upload.jks")).toBe(
      "password=secret\nkeyAlias=upload\nstoreFile=/home/me/.android/spirecrown-upload.jks\n",
    );
  });

  it("keeps the password off keytool's command line", () => {
    for (const action of ["-genkeypair", "-list"] as const) {
      const args = keytoolArgs(action, "upload.jks");
      expect(args[0]).toBe(action);
      expect(args).toContain("-storepass:env");
      expect(args).not.toContain("-storepass");
    }
    expect(keytoolArgs("-genkeypair", "upload.jks")).toEqual(
      expect.arrayContaining(["-keyalg", "RSA", "-keysize", "2048", "-validity", "10000"]),
    );
  });

  it("reads the certificate's SHA-256 fingerprint", () => {
    const listing = `Alias name: upload\nCertificate fingerprints:\n\t SHA1: AA:BB\n\t SHA256: ${FINGERPRINT}\n`;
    expect(fingerprint(listing)).toBe(FINGERPRINT);
    expect(() => fingerprint("SHA1: AA:BB")).toThrow("keytool printed no SHA-256 fingerprint.");
  });

  it("writes secrets that only their owner reads", () => {
    const path = join(mkdtempSync(join(tmpdir(), "secrets-")), "folder", "key.password");
    const password = newPassword();
    writeSecret(path, password);
    expect(Buffer.from(password, "base64")).toHaveLength(32);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(path, "..")).mode & 0o777).toBe(0o700);
  });
});
