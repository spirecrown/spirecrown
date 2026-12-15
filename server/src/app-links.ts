// The two files that let a link to the play or team page open in the phone apps: Apple's
// apple-app-site-association for universal links, and Android's assetlinks.json for verified App
// Links. They name the app and the owner's team and certificates, which are public, so they come
// from vars, and no file is served until its var is set.
import { APP_ID } from "@spirecrown/protocol/downloads";
import { methodNotAllowed, status } from "./status";

const TEAM_ID = /^[A-Z0-9]{10}$/;
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

const APPLE_PATH = "/.well-known/apple-app-site-association";
const ANDROID_PATH = "/.well-known/assetlinks.json";

/** Universal links: the app of this Apple team opens the play and team pages. */
export function appleAssociation(teamId: string) {
  return {
    applinks: {
      details: [
        {
          appIDs: [`${teamId}.${APP_ID}`],
          components: [
            { "/": "/play" },
            { "/": "/team" },
            { "/": "/play.html" },
            { "/": "/team.html" },
          ],
        },
      ],
    },
  };
}

/** App Links: the app signed with any of these certificates opens the site's links. */
export function androidAssetLinks(fingerprints: string[]) {
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: APP_ID,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

/** The file for this path, or null while its var is empty or malformed. */
function appLinks(pathname: string, env: Env): unknown {
  if (pathname === APPLE_PATH) {
    return TEAM_ID.test(env.APPLE_TEAM_ID) ? appleAssociation(env.APPLE_TEAM_ID) : null;
  }
  if (pathname === ANDROID_PATH) {
    const fingerprints = env.ANDROID_CERT_SHA256.split(",").map((each) => each.trim());
    return fingerprints.every((each) => FINGERPRINT.test(each))
      ? androidAssetLinks(fingerprints)
      : null;
  }
  return null;
}

/** `GET` or `HEAD /.well-known/…`: the app links, as JSON, cached for an hour. */
export function serveAppLinks(request: Request, env: Env): Response {
  const refused = methodNotAllowed(request);
  if (refused) return refused;
  const file = appLinks(new URL(request.url).pathname, env);
  if (file === null) return status(404);
  const response = Response.json(file, {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
  return request.method === "HEAD" ? new Response(null, response) : response;
}
