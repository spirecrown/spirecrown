import { describe, expect, it, vi } from "vitest";
import type { PushTarget } from "@spirecrown/protocol";
import {
  apnsRequest,
  appleJwt,
  fcmRequest,
  googleAccessToken,
  nudgeText,
  pushServices,
  sendNudge,
} from "../src/push";
import type { Nudge, PushEnv } from "../src/push";

const NOW = 1_700_000_000_000;
const MINUTE = 60_000;
const ROOM = "k7m2q9xr4t";
/** A turn with 1:45.4 left. */
const NUDGE: Nudge = { kind: "turn", room: ROOM, deadline: NOW + 105_400 };
const APNS: PushTarget = { service: "apns", token: "a1b2c3" };
const FCM: PushTarget = { service: "fcm", token: "abc:DEF_1-2" };

async function pem(key: CryptoKey): Promise<string> {
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", key)).toString("base64");
  return `-----BEGIN PRIVATE KEY-----\n${der.replace(/.{64}/g, "$&\n")}\n-----END PRIVATE KEY-----\n`;
}

/** A JWT's header and claims, and whether its signature verifies with this public key. */
async function readJwt(jwt: string, key: CryptoKey, algorithm: AlgorithmIdentifier | EcdsaParams) {
  const [header = "", claims = "", signature = ""] = jwt.split(".");
  const part = (text: string) => JSON.parse(Buffer.from(text, "base64url").toString()) as unknown;
  const verified = await crypto.subtle.verify(
    algorithm,
    key,
    Buffer.from(signature, "base64url"),
    new TextEncoder().encode(`${header}.${claims}`),
  );
  return { header: part(header), claims: part(claims), verified };
}

async function appleKey() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  return { pair, pem: await pem(pair.privateKey) };
}

async function googleKey() {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  return { pair, pem: await pem(pair.privateKey) };
}

let accounts = 0;

/** A Worker's push settings with test keys; each call's account and key id are its own. */
async function pushEnv(): Promise<PushEnv> {
  accounts += 1;
  const account = {
    project_id: "spirecrown-test",
    client_email: `push-${accounts}@spirecrown-test.iam.gserviceaccount.com`,
    private_key: (await googleKey()).pem,
  };
  return {
    APPLE_TEAM_ID: "ABCDE12345",
    APNS_KEY_ID: `KEY${String(accounts).padStart(7, "0")}`,
    APNS_KEY: (await appleKey()).pem,
    FCM_SERVICE_ACCOUNT: JSON.stringify(account),
  };
}

/** A fetch that answers Google's token endpoint, and the push service with this status and body. */
function fakeFetch(status: number, body = "") {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "ya29.test", expires_in: 3600 });
    }
    return new Response(body || null, { status });
  });
}

describe("push", () => {
  it("turn and hurry texts", () => {
    expect(nudgeText("turn", 105_400)).toEqual({
      title: "Your turn",
      body: "Your online game of Spirecrown: 1:45 left to move.",
    });
    expect(nudgeText("turn", 120_000).body).toBe(
      "Your online game of Spirecrown: 2:00 left to move.",
    );
    expect(nudgeText("hurry", 30_000)).toEqual({
      title: "30 seconds left",
      body: "Make a move in your online game of Spirecrown, or you lose it.",
    });
  });

  it("the APNs request", async () => {
    const request = apnsRequest(APNS, NUDGE, "the.jwt", NOW);
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://api.push.apple.com/3/device/a1b2c3");
    expect(
      Object.fromEntries([...request.headers].filter(([name]) => name !== "content-type")),
    ).toEqual({
      authorization: "bearer the.jwt",
      "apns-topic": "com.spirecrown.game",
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(NUDGE.deadline / 1000)),
      "apns-collapse-id": ROOM,
    });
    expect(await request.json()).toEqual({
      aps: {
        alert: { title: "Your turn", body: "Your online game of Spirecrown: 1:45 left to move." },
        sound: "default",
        "thread-id": ROOM,
      },
      room: ROOM,
    });
    const sandbox = apnsRequest({ ...APNS, service: "apns-sandbox" }, NUDGE, "the.jwt", NOW);
    expect(sandbox.url).toBe("https://api.sandbox.push.apple.com/3/device/a1b2c3");
  });

  it("the FCM request", async () => {
    const request = fcmRequest("spirecrown-test", FCM, NUDGE, "ya29.test", NOW);
    expect(request.method).toBe("POST");
    expect(request.url).toBe(
      "https://fcm.googleapis.com/v1/projects/spirecrown-test/messages:send",
    );
    expect(request.headers.get("authorization")).toBe("Bearer ya29.test");
    expect(await request.json()).toEqual({
      message: {
        token: FCM.token,
        notification: {
          title: "Your turn",
          body: "Your online game of Spirecrown: 1:45 left to move.",
        },
        data: { room: ROOM },
        android: {
          priority: "HIGH",
          ttl: "105s",
          collapse_key: ROOM,
          notification: { channel_id: "turns", tag: ROOM, icon: "ic_stat_spirecrown" },
        },
      },
    });
  });

  it("the Apple token is an ES256 JWT, reused for 50 minutes", async () => {
    const key = await appleKey();
    const env = { ...(await pushEnv()), APNS_KEY: key.pem };
    const jwt = await appleJwt(env, NOW);
    const read = await readJwt(jwt, key.pair.publicKey, { name: "ECDSA", hash: "SHA-256" });
    expect(read).toEqual({
      header: { alg: "ES256", kid: env.APNS_KEY_ID },
      claims: { iss: "ABCDE12345", iat: NOW / 1000 },
      verified: true,
    });
    expect(await appleJwt(env, NOW + 50 * MINUTE - 1)).toBe(jwt);
    expect(await appleJwt(env, NOW + 50 * MINUTE)).not.toBe(jwt);
  });

  it("the Google token is fetched once and reused", async () => {
    const key = await googleKey();
    const env = await pushEnv();
    const account = { ...JSON.parse(env.FCM_SERVICE_ACCOUNT ?? ""), private_key: key.pem };
    const fetcher = fakeFetch(200);
    expect(await googleAccessToken(account, NOW, fetcher)).toBe("ya29.test");
    expect(fetcher).toHaveBeenCalledTimes(1);

    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(String(init.body));
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const read = await readJwt(form.get("assertion") ?? "", key.pair.publicKey, {
      name: "RSASSA-PKCS1-v1_5",
    });
    expect(read.verified).toBe(true);
    expect(read.claims).toEqual({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: NOW / 1000,
      exp: NOW / 1000 + 3600,
    });

    const sent = await sendNudge(
      { ...env, FCM_SERVICE_ACCOUNT: JSON.stringify(account) },
      FCM,
      NUDGE,
      fetcher,
      NOW + 30 * MINUTE,
    );
    expect(sent).toBe("sent");
    expect(fetcher).toHaveBeenCalledTimes(2);
    await googleAccessToken(account, NOW + 55 * MINUTE, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(String(fetcher.mock.calls[2]?.[0])).toBe("https://oauth2.googleapis.com/token");
  });

  it("sendNudge reports each outcome", async () => {
    const env = await pushEnv();
    const bad = JSON.stringify({ reason: "BadDeviceToken" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const [status, body, outcome] of [
      [200, "", "sent"],
      [410, "", "gone"],
      [400, bad, "gone"],
      [500, "", "failed"],
    ] as const) {
      expect(await sendNudge(env, APNS, NUDGE, fakeFetch(status, body), NOW), `${status}`).toBe(
        outcome,
      );
    }
    expect(warn).toHaveBeenCalledWith("push: apns answered 500");
    expect(await sendNudge(env, FCM, NUDGE, fakeFetch(404), NOW)).toBe("gone");
    const offline = vi.fn(() => Promise.reject(new TypeError("fetch failed")));
    expect(await sendNudge(env, APNS, NUDGE, offline, NOW)).toBe("failed");
    expect(warn).toHaveBeenLastCalledWith("push: apns failed: fetch failed");
    // A new account, whose token isn't kept yet.
    const refused = vi.fn(async () => new Response(null, { status: 401 }));
    expect(await sendNudge(await pushEnv(), FCM, NUDGE, refused, NOW)).toBe("failed");
    expect(warn).toHaveBeenLastCalledWith("push: fcm failed: Google's token endpoint answered 401");
    warn.mockRestore();

    const fetcher = fakeFetch(200);
    for (const [service, unset] of [
      ["apns", { APNS_KEY: "" }],
      ["fcm", { FCM_SERVICE_ACCOUNT: "{}" }],
    ] as const) {
      const target: PushTarget = service === "fcm" ? FCM : APNS;
      expect(await sendNudge({ ...env, ...unset }, target, NUDGE, fetcher, NOW)).toBe("off");
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("the services are those with every credential", async () => {
    const env = await pushEnv();
    expect(pushServices(env)).toEqual(["apns", "fcm"]);
    expect(pushServices({ ...env, APNS_KEY_ID: "", FCM_SERVICE_ACCOUNT: "not JSON" })).toEqual([]);
    expect(pushServices({ ...env, APPLE_TEAM_ID: "" })).toEqual(["fcm"]);
    const partial = { ...JSON.parse(env.FCM_SERVICE_ACCOUNT ?? ""), private_key: undefined };
    expect(pushServices({ ...env, FCM_SERVICE_ACCOUNT: JSON.stringify(partial) })).toEqual([
      "apns",
    ]);
    expect(pushServices({ ...env, FCM_SERVICE_ACCOUNT: "null" })).toEqual(["apns"]);
  });
});
