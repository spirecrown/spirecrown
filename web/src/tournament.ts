import { tournamentPage } from "./api";
import { Connection } from "./connection";
import { siteStorage } from "./storage";
import { createTournamentPage } from "./tournament-page";

createTournamentPage(document, {
  // The page is served at /t/<id>.
  id: location.pathname.split("/").at(-1) ?? "",
  read: tournamentPage,
  connect: (options) => new Connection(options),
  now: () => Date.now(),
  storage: siteStorage(),
  go: (url) => location.assign(url),
});
