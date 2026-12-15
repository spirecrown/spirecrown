// The names no account may take. The method is lichess's (lila's `LameName.scala`): the name is
// lowercased with its separators removed, and each listed word is matched anywhere in it, each
// letter standing for its lookalike digits and for itself repeated. The list is this project's
// own. It lives on the server only: the page learns of a refusal from the server's answer.
import { nameKeys } from "@spirecrown/protocol";

/**
 * Offensive words, matched anywhere in a name: slurs for race, ethnicity, religion, sexuality,
 * gender, and disability; sexual and excretory words; common insults; hate numerals; and the
 * names of genocidal regimes and their leaders. Spirecrown's own reserved words sit beside them.
 * Words that are everyday parts of innocent names (as `cock` is of `Peacock`) are left out or
 * listed in a longer form.
 */
export const WORDS = [
  // Race, ethnicity, and religion.
  "nigger",
  "nigga",
  "chink",
  "gook",
  "wetback",
  "beaner",
  "kike",
  "hymie",
  "raghead",
  "towelhead",
  "honky",
  "redskin",
  "zipperhead",
  "porchmonkey",
  "junglebunny",
  "golliwog",
  "darkie",
  "dothead",
  "cameljockey",
  "slanteye",
  "muzzie",
  "christkiller",
  // Sexuality and gender.
  "faggot",
  "dyke",
  "lesbo",
  "poofter",
  "battyboy",
  "shemale",
  "tranny",
  "cunt",
  "twat",
  "slut",
  "whore",
  "skank",
  "bitch",
  // Disability.
  "retard",
  "spastic",
  "spaz",
  "mongoloid",
  // Sexual and excretory words.
  "fuck",
  "shit",
  "piss",
  "cocksucker",
  "dickhead",
  "penis",
  "vagina",
  "pussy",
  "porn",
  "dildo",
  "jizz",
  "blowjob",
  "handjob",
  "rimjob",
  "rapist",
  "molest",
  "pedophile",
  "paedophile",
  "wanker",
  "jerkoff",
  "masturbat",
  "orgasm",
  "milf",
  "hentai",
  "nutsack",
  "ballsack",
  "scrotum",
  "testicle",
  "clitoris",
  "sperm",
  "bukkake",
  "fellatio",
  "cunnilingus",
  "bestiality",
  "incest",
  "necrophil",
  "bollocks",
  // Insults.
  "asshole",
  "arsehole",
  "jackass",
  "dumbass",
  "bastard",
  "douche",
  "scumbag",
  "moron",
  "idiot",
  "imbecile",
  "tosser",
  // Hate numerals, regimes, and their leaders.
  "1488",
  "8814",
  "nazi",
  "hitler",
  "himmler",
  "goebbels",
  "heydrich",
  "eichmann",
  "mengele",
  "polpot",
  "khmerrouge",
  "interahamwe",
  "kukluxklan",
  "siegheil",
  "whitepower",
  // Spirecrown's reserved words.
  "spirecrown",
  "moderator",
  "administrator",
  "official",
];

/**
 * Names refused only as the whole name, so that `admin` is refused and `Admiral` is not. A
 * moderator's placeholder, `Player-` and six characters, is an ordinary name, free once its
 * player chooses another.
 */
export const RESERVED_NAMES = [
  "admin",
  "mod",
  "staff",
  "support",
  "system",
  "guest",
  "anonymous",
  "deleted",
  "computer",
  "north",
  "south",
  "null",
  "undefined",
];

/** Each letter's lookalikes, as lila's classes give them: `[aA4]+` for `a`, and so on. */
const LOOKALIKES: Record<string, string> = {
  a: "4",
  e: "38",
  g: "q9",
  i: "l1",
  l: "i1",
  o: "08",
  s: "5",
  u: "v",
  z: "2",
};

/** One pattern for every word: each character a class of itself and its lookalikes, repeated. */
const LISTED = new RegExp(
  WORDS.map((word) =>
    Array.from(word, (character) => `[${character}${LOOKALIKES[character] ?? ""}]+`).join(""),
  ).join("|"),
);

const RESERVED = new Set(RESERVED_NAMES.flatMap(nameKeys));

/** Whether the name holds an offensive or reserved word, or is a reserved name. */
export function unacceptable(name: string): boolean {
  return (
    LISTED.test(name.toLowerCase().replace(/[_-]/g, "")) ||
    nameKeys(name).some((key) => RESERVED.has(key))
  );
}
