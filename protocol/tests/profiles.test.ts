import { describe, expect, it } from "vitest";
import { profileName, profilePath } from "../src/index";

// A profile's address, which the server's pages and the web's share. Each test names the test of
// the profiles plan it is.

describe("a profile's address", () => {
  // Plan, test 1. The names a path carries are `[A-Za-z0-9_-]` only, so none needs encoding.
  it("profilePath: /@/ and the name as given", () => {
    expect(profilePath("keltz")).toBe("/@/keltz");
    expect(profilePath("Keltz_new")).toBe("/@/Keltz_new");
  });

  // The Worker routes by it and the page reads it, so the two parse the address profilePath makes.
  it("profileName: the name profilePath put in the address, and nothing from another path", () => {
    expect(profileName(profilePath("Keltz_new"))).toBe("Keltz_new");
    for (const path of ["/@/", "/@/a/b", "/@/keltz/", "/g/keltz", "/profile.html", "/x/@/keltz"]) {
      expect(profileName(path), path).toBeUndefined();
    }
  });
});
