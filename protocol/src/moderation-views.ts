// Reports and the moderators' actions as plain values and the types of what the server answers,
// with no schema, so the moderators' page imports it on its own
// (`@spirecrown/protocol/moderation-views`) and loads no engine. Their bodies' schemas are in
// moderation.ts.
import type { GameState, Side } from "@spirecrown/engine";
import type { Played, RoomOptions, Setup } from "./messages";
import type { RatingView } from "./ratings";

/** What a player may report an opponent for. */
export const REPORT_REASONS = ["name", "cheating", "conduct", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** The sections of the terms an action rests on. */
export const TERMS = ["fair-play", "conduct", "accounts"] as const;
export type Term = (typeof TERMS)[number];

/** Each section's heading on the terms page, whose id is the section's name. */
export const TERM_NAMES: Record<Term, string> = {
  "fair-play": "Fair play",
  conduct: "Conduct",
  accounts: "Accounts",
};

/** What a moderator may do to an account. */
export const ACTIONS = [
  "rename",
  "mute",
  "unmute",
  "close",
  "reopen",
  "dismiss",
  "reset-rating",
] as const;
export type Action = (typeof ACTIONS)[number];

/** What the log holds: the actions, and the role's grants and revokes made in the database. */
export type Logged = Action | "grant" | "revoke";

/** How long a mute may last, in days. */
export const MUTE_DAYS = [1, 7, 30] as const;

/** The most a report's note and a moderator's reason may hold. */
export const NOTE_MAX = 500;
export const REASON_MAX = 500;

/** The actions that rest on a rule of the terms. */
export const RULED: readonly Action[] = ["rename", "mute", "close", "reset-rating"];

/** The game a report names, copied when it is sent, so that it outlives the room. */
export interface GameSnapshot {
  options: RoomOptions;
  setup: Setup;
  record: Played[];
  result: GameState["result"];
  names: Record<Side, string | null>;
  reporter: Side;
}

/** An action on the player's own account, as their account page tells them. */
export interface Notice {
  at: number;
  action: "rename" | "mute" | "unmute" | "close" | "reopen" | "reset-rating";
  term: Term | null;
  /** The moderator's words. */
  reason: string;
  /** A mute's end. */
  endsAt: number | null;
  /** The name the account had before the action. */
  oldName: string;
  /** A rename's placeholder. */
  newName: string | null;
}

/** How the moderators have left the account, and whether it is a moderator's. */
export interface Standing {
  closed: boolean;
  mutedUntil: number | null;
  renameDue: boolean;
  moderator: boolean;
  /** The last ten, newest first. */
  notices: Notice[];
}

/** A report the player sent: whether a moderator acted on it, and never what was done. */
export interface SentReport {
  at: number;
  reportedName: string;
  reason: ReportReason;
  outcome: "acted" | "dismissed" | null;
}

/** A report as a moderator reads it. */
export interface ReportView {
  id: string;
  at: number;
  /** Null once the reporter deleted their account. */
  reporterName: string | null;
  reason: ReportReason;
  note: string;
  /** Null for a report sent from a profile, which names no game. */
  room: string | null;
  outcome: "acted" | "dismissed" | null;
  resolvedAt: number | null;
}

/** A row of the moderation log. */
export interface LogEntry {
  id: number;
  at: number;
  /** Null for a change made in the database itself. */
  moderatorName: string | null;
  /** The account's name before the action. */
  accountName: string;
  action: Logged;
  term: Term | null;
  reason: string;
  endsAt: number | null;
  newName: string | null;
  /** How many open reports it resolved. */
  reports: number;
}

/** One account as a moderator sees it: its state, its last 50 reports, and its last 50 log rows. */
export interface CaseView {
  account: {
    id: string;
    name: string;
    createdAt: number;
    closed: boolean;
    mutedUntil: number | null;
    renameDue: boolean;
    /** Null while it has never been rated, or since a reset. */
    rating: RatingView | null;
  };
  reports: ReportView[];
  /** How many of its reports are open, those past the 50 shown included. */
  open: number;
  log: LogEntry[];
}

/** An account with open reports, in the moderators' queue. */
export interface QueueEntry {
  id: string;
  name: string;
  reports: number;
  /** Distinct reporters, by which the queue is sorted. */
  reporters: number;
  reasons: ReportReason[];
  oldest: number;
}
