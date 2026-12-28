// The service worker, /sw.js, which scripts/offline.ts builds with this build's files compiled in.
// It keeps the site on the device for offline play, shows the game's notifications, and reports
// its own errors as the pages do.
import { serveOffline } from "./precache";
import type { Scope } from "./precache";
import { receivePush } from "./push-worker";
import type { PushScope } from "./push-worker";
import { reportErrors } from "./reports";
import type { Reporter } from "./reports";

const scope = globalThis as unknown as Scope & PushScope & Reporter;
reportErrors(scope);
serveOffline(scope, __OFFLINE__);
receivePush(scope);
