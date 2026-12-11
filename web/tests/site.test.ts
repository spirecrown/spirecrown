import { describe, expect, it } from "vitest";
import { SITE } from "@spirecrown/protocol/downloads";
import { inApp, siteOrigin } from "../src/site";

const APP = [
  "tauri://localhost/play.html",
  "http://tauri.localhost/play.html",
  "https://tauri.localhost/",
];
const SITES = ["https://spirecrown.com/play.html", "http://localhost:5173/team.html"];

describe("site", () => {
  it.each(APP)("site: %s is in the app, and its online play goes to the site", (address) => {
    expect(inApp(new URL(address))).toBe(true);
    expect(siteOrigin(new URL(address))).toBe(SITE);
  });

  it.each(SITES)(
    "site: %s is not in the app, and its online play stays on its origin",
    (address) => {
      const where = new URL(address);
      expect(inApp(where)).toBe(false);
      expect(siteOrigin(where)).toBe(where.origin);
    },
  );

  it("site: the site is spirecrown.com", () => {
    expect(SITE).toBe("https://spirecrown.com");
  });
});
