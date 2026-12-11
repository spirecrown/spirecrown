// The script rules.html loads. The page's words need none of it: it writes the footer's year and
// draws the diagrams, once the rules' WebAssembly has arrived.
import { showDiagrams } from "./how-to-play";
import { writeYears } from "./year";

writeYears(document);
void showDiagrams(document);
