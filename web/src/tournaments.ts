import { createTournament, tournaments } from "./api";
import { siteStorage } from "./storage";
import { createTournamentsPage } from "./tournaments-page";

createTournamentsPage(document, {
  read: tournaments,
  create: createTournament,
  now: () => Date.now(),
  storage: siteStorage(),
  go: (url) => location.assign(url),
});
