import { afterEach, describe, expect, it, vi } from "vitest";
import { SITE } from "@spirecrown/protocol/downloads";
import { inApp, onPhone, shell, siteOrigin } from "../src/site";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/141.0";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/BP1A; wv) AppleWebKit/537.36 Chrome/141.0 Mobile";

afterEach(() => {
  vi.unstubAllEnvs();
});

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

  it("site: shell tells the site, the desktop app, and the phone apps apart", () => {
    const at = (address: string, userAgent: string, maxTouchPoints: number) =>
      shell(new URL(address), { userAgent, maxTouchPoints });
    expect(at("https://spirecrown.com/play.html", IPHONE, 5)).toBe("site");
    expect(at("tauri://localhost/play.html", MAC, 0)).toBe("desktop");
    expect(at("tauri://localhost/play.html", IPHONE, 5)).toBe("ios");
    expect(at("tauri://localhost/play.html", MAC, 5)).toBe("ios");
    expect(at("http://tauri.localhost/play.html", WINDOWS, 0)).toBe("desktop");
    expect(at("http://tauri.localhost/play.html", WINDOWS, 10)).toBe("desktop");
    expect(at("http://tauri.localhost/play.html", ANDROID, 5)).toBe("android");
    expect(
      inApp(new URL("http://tauri.localhost/"), { userAgent: ANDROID, maxTouchPoints: 5 }),
    ).toBe(true);
  });

  // Review: the Linux app also runs from tauri://localhost, and a touchscreen made it the iOS app,
  // with the phones' screen switch, background socket, and App Store advice.
  it("site: a Linux computer with a touchscreen runs the desktop app", () => {
    const where = shell(new URL("tauri://localhost/play.html"), {
      userAgent: LINUX,
      maxTouchPoints: 10,
    });
    expect(where).toBe("desktop");
    expect(onPhone(where)).toBe(false);
  });

  it("site: only the iOS and Android apps are phones", () => {
    expect(onPhone("ios")).toBe(true);
    expect(onPhone("android")).toBe(true);
    expect(onPhone("desktop")).toBe(false);
    expect(onPhone("site")).toBe(false);
  });

  it("site: the phones' end-to-end builds play online through the local server", () => {
    vi.stubEnv("VITE_SITE", "http://127.0.0.1:8787");
    expect(siteOrigin(new URL("http://tauri.localhost/play.html"))).toBe("http://127.0.0.1:8787");
    expect(siteOrigin(new URL("https://spirecrown.com/play.html"))).toBe("https://spirecrown.com");
  });

  it("site: the site is spirecrown.com", () => {
    expect(SITE).toBe("https://spirecrown.com");
  });
});
