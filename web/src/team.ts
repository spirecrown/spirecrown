import { nextTask } from "./dom";
import { siteStorage } from "./storage";
import { createTeamPage } from "./team-page";

// The modules above run in one task once the rules' WebAssembly arrives, and the page is built in
// the next, so that on a slow phone neither holds up input as long as both would.
await nextTask();
createTeamPage(window, siteStorage());
