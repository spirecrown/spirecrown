import { describe, expect, it } from "vitest";
import { base64url, fromBase64url } from "../src/index";

describe("base64url", () => {
  // Replays plan, test 5: "for lengths 0 to 40 of random bytes, `fromBase64url(base64url(b))`
  // equals `b`, and the text matches `/^[\w-]*$/`."
  it("base64url: bytes go out and come back, with no padding, plus, or slash", () => {
    for (let length = 0; length <= 40; length += 1) {
      const bytes = crypto.getRandomValues(new Uint8Array(length));
      const text = base64url(bytes);
      expect(text, `${length} bytes`).toMatch(/^[\w-]*$/);
      expect(fromBase64url(text), `${length} bytes`).toEqual(bytes);
    }
    // Every byte of 0xff is all "/" in base64, and 0xfb 0xef is all "+": "_" and "-" here.
    expect(base64url(new Uint8Array(3).fill(0xff))).toBe("____");
    expect(base64url(Uint8Array.of(0xfb, 0xef))).toBe("--8");
    expect(fromBase64url("--8")).toEqual(Uint8Array.of(0xfb, 0xef));
  });

  // Replays plan, test 6: "`"ab+c"`, `"ab/c"`, `"a"`, `"ab=="` → null." The interface line:
  // "null for any other character or an impossible length".
  it("base64url: other characters and impossible lengths read as null", () => {
    for (const text of ["ab+c", "ab/c", "a", "ab=="]) {
      expect(fromBase64url(text), text).toBeNull();
    }
  });
});
