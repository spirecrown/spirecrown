// The script of the pages that are only words, the privacy policy and the terms: it writes the
// footer's year. They don't load main.ts, which in the apps leaves for the board.
import { writeYears } from "./year";

writeYears(document);
