// The script rules.html loads. The page's words need none of it: it reports the page's errors to
// the server, registers the service worker that keeps the game offline, writes the footer's year
// and the header's account link, and draws the diagrams, once the rules' WebAssembly has arrived.
import { showAccountLink } from "./account-link";
import { showDiagrams } from "./how-to-play";
import { startOffline } from "./offline";
import { reportErrors } from "./reports";
import { writeYears } from "./year";

reportErrors(window);
startOffline(window);
writeYears(document);
showAccountLink(document);
void showDiagrams(document);
