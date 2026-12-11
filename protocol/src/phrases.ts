/** The fixed phrases players may say in a game, by id, in the order the page offers them. */
export const PHRASES = [
  "good-luck",
  "well-played",
  "good-game",
  "thanks",
  "oops",
  "one-moment",
] as const;
export type Phrase = (typeof PHRASES)[number];
