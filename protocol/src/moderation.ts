// Players' reports and the moderators' actions: the bodies of their routes, checked like every
// other. Their plain values and the types of what the server answers are in moderation-views.ts.
import * as z from "zod";
import { idPattern, ROOM_ID, SEAT_TOKEN } from "./ids";
import { parseWith } from "./messages";
import {
  ACTIONS,
  MUTE_DAYS,
  NOTE_MAX,
  REASON_MAX,
  REPORT_REASONS,
  RULED,
  TERMS,
} from "./moderation-views";
import { NAME_MAX } from "./sign-up";

// A report of an opponent in a game. "Something else" says nothing on its own, so it needs a note.
const gameReport = z
  .strictObject({
    room: z.string().regex(ROOM_ID),
    // None from a device that holds a daily seat by its account alone.
    token: z.string().regex(SEAT_TOKEN).nullable(),
    reason: z.enum(REPORT_REASONS),
    note: z.string().max(NOTE_MAX),
  })
  .refine(({ reason, note }) => reason !== "other" || note.trim() !== "");
// A report sent from a profile names an account and no game, and only its name is on show there.
const nameReport = z.strictObject({
  name: z.string().max(NAME_MAX),
  reason: z.literal("name"),
  note: z.string().max(NOTE_MAX),
});
const report = z.union([gameReport, nameReport]);
export type ReportBody = z.infer<typeof report>;

// Rename, mute, close, and reset-rating rest on a rule; a mute has its days; the others take
// neither.
const action = z
  .strictObject({
    account: z.string().regex(idPattern(26)),
    action: z.enum(ACTIONS),
    term: z.enum(TERMS).optional(),
    reason: z.string().trim().min(1).max(REASON_MAX),
    days: z.literal(MUTE_DAYS).optional(),
  })
  .refine(
    ({ action, term, days }) =>
      RULED.includes(action) === (term !== undefined) &&
      (action === "mute") === (days !== undefined),
  );
export type ActionBody = z.infer<typeof action>;

/** The body of `POST /api/reports`: a game's report or a name's. */
export function parseReport(text: string): ReportBody | null {
  return parseWith(report, text);
}

/** The body of `POST /api/mod/actions`. */
export function parseAction(text: string): ActionBody | null {
  return parseWith(action, text);
}
