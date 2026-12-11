import { describe, expect, it } from "vitest";
import { envText } from "../../../../scripts/github-env.ts";

describe("passing variables to a workflow's later steps", () => {
  // Review: release.yml wrote each secret as one `NAME=value` line, so a value with line breaks
  // was cut at the first, and its next line could set another variable.
  it("writes each value whole between two copies of a random delimiter", () => {
    const certificate = "line one\nAPPLE_SIGNING_IDENTITY=-\nline three";
    const text = envText({ APPLE_CERTIFICATE: certificate, APPLE_API_KEY: "KEY123" });
    const [, delimiter, value, rest] =
      /^APPLE_CERTIFICATE<<(END_[0-9a-f-]{36})\n([^]*?)\n\1\n([^]*)$/.exec(text) ?? [];
    expect(value).toBe(certificate);
    expect(rest).toMatch(/^APPLE_API_KEY<<(END_[0-9a-f-]{36})\nKEY123\n\1\n$/);
    expect(rest).not.toContain(delimiter);
  });
});
