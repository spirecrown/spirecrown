// The script rules.html loads. The page's words need none of it: it reports the page's errors to
// the server, writes the footer's year, and draws the diagrams, once the rules' WebAssembly has
// arrived.
import { showDiagrams } from "./how-to-play";
import { reportErrors } from "./reports";
import { writeYears } from "./year";

reportErrors(window);
writeYears(document);
void showDiagrams(document);
