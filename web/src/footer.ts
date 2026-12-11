// The script of the pages that are only words, the privacy policy and the terms: it reports the
// page's errors to the server and writes the footer's year. They don't load main.ts, which in the
// apps leaves for the board.
import { reportErrors } from "./reports";
import { writeYears } from "./year";

reportErrors(window);
writeYears(document);
