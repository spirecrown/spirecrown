// The script account.html loads: it reports the page's errors to the server and runs the page.
import { showAccount } from "./account-page";
import { reportErrors } from "./reports";
import { siteStorage } from "./storage";

reportErrors(window);
await showAccount(document, siteStorage(), location);
