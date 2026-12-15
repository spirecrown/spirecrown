import { describe, expect, it } from "vitest";
import { androidAssetLinks, appleAssociation } from "../src/app-links";

const UPLOAD = Array.from({ length: 32 }, () => "AB").join(":");
const SIGNING = Array.from({ length: 32 }, (_v, index) => (index % 16).toString(16).repeat(2))
  .join(":")
  .toUpperCase();

describe("app links", () => {
  it("the Apple association names the app and its two pages", () => {
    expect(appleAssociation("ABCDE12345")).toEqual({
      applinks: {
        details: [
          {
            appIDs: ["ABCDE12345.com.spirecrown.game"],
            components: [
              { "/": "/play" },
              { "/": "/team" },
              { "/": "/play.html" },
              { "/": "/team.html" },
            ],
          },
        ],
      },
    });
  });

  it("the asset links name the package and each fingerprint", () => {
    expect(androidAssetLinks([UPLOAD, SIGNING])).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.spirecrown.game",
          sha256_cert_fingerprints: [UPLOAD, SIGNING],
        },
      },
    ]);
  });
});
