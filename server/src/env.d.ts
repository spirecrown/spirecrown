// The Worker's bindings and exports, as wrangler.jsonc declares them.
declare namespace Cloudflare {
  interface Env {
    ROOMS: DurableObjectNamespace<import("./room-object").RoomObject>;
    LOBBY: DurableObjectNamespace<import("./lobby-object").LobbyObject>;
    PICTURES: DurableObjectNamespace<import("./picture-object").PictureObject>;
    TOURNAMENTS: DurableObjectNamespace<import("./tournament-object").TournamentObject>;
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
    TOURNAMENT_LIMIT: RateLimit;
    DB: D1Database;
    ASSETS: Fetcher;
    ORIGINS: string;
    TIME_SCALE: string;
    LOG_COUNTS: string;
    APPLE_TEAM_ID: string;
    APNS_KEY_ID: string;
    ANDROID_CERT_SHA256: string;
    VAPID_SUBJECT: string;
    /**
     * Secrets, set with `wrangler secret put`: the APNs key (.p8), FCM's service account, and the
     * VAPID key pair as a private JWK. Unset, nothing is sent through that service.
     */
    APNS_KEY?: string;
    FCM_SERVICE_ACCOUNT?: string;
    VAPID_KEY?: string;
  }
  interface GlobalProps {
    mainModule: typeof import("./worker");
    durableNamespaces: "RoomObject" | "LobbyObject" | "PictureObject" | "TournamentObject";
  }
}

type Env = Cloudflare.Env;
