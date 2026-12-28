// The Worker's bindings and exports, as wrangler.jsonc declares them.
declare namespace Cloudflare {
  interface Env {
    ROOMS: DurableObjectNamespace<import("./room-object").RoomObject>;
    LOBBY: DurableObjectNamespace<import("./lobby-object").LobbyObject>;
    PICTURES: DurableObjectNamespace<import("./picture-object").PictureObject>;
    CREATE_LIMIT: RateLimit;
    LOBBY_LIMIT: RateLimit;
    DOWNLOADS: R2Bucket;
    REPORT_LIMIT: RateLimit;
    COUNT_LIMIT: RateLimit;
    WATCH_LIMIT: RateLimit;
    GAMES: AnalyticsEngineDataset;
    AUTH_LIMIT: RateLimit;
    SYNC_LIMIT: RateLimit;
    ARCHIVE_LIMIT: RateLimit;
    DB: D1Database;
    ASSETS: Fetcher;
    ORIGINS: string;
    TIME_SCALE: string;
    LOG_COUNTS: string;
    APPLE_TEAM_ID: string;
    APNS_KEY_ID: string;
    ANDROID_CERT_SHA256: string;
    /** Secrets, set with `wrangler secret put`: the APNs key (.p8) and FCM's service account. */
    APNS_KEY?: string;
    FCM_SERVICE_ACCOUNT?: string;
  }
  interface GlobalProps {
    mainModule: typeof import("./worker");
    durableNamespaces: "RoomObject" | "LobbyObject" | "PictureObject";
  }
}

type Env = Cloudflare.Env;
