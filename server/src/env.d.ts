// The Worker's bindings and exports, as wrangler.jsonc declares them.
declare namespace Cloudflare {
  interface Env {
    ROOMS: DurableObjectNamespace<import("./room-object").RoomObject>;
    CREATE_LIMIT: RateLimit;
    DOWNLOADS: R2Bucket;
    ORIGINS: string;
    TIME_SCALE: string;
  }
  interface GlobalProps {
    mainModule: typeof import("./worker");
    durableNamespaces: "RoomObject";
  }
}

type Env = Cloudflare.Env;
