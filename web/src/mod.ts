// The script mod.html loads: it reports the page's errors to the server and runs the page.
import { showModeration } from "./mod-page";
import { reportErrors } from "./reports";
import { siteStorage } from "./storage";

reportErrors(window);
await showModeration(document, siteStorage());
