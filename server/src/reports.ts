// Players' reports: a signed-in player reports the opponent of an online game they played, by the
// room's seat token or, in a daily game, by their account, and the report keeps a copy of the
// game; or reports a player's name from their profile, and the report names no game. Its reporter
// reads only whether a moderator acted on it.
import { newId, parseReport } from "@spirecrown/protocol";
import type { GameSnapshot, ReportBody, SentReport } from "@spirecrown/protocol";
import { accountByName, ID_LENGTH } from "./accounts";
import { DAY_MS, REPORTS_PER_DAY } from "./limits";
import { randomBytes } from "./rooms";
import { answer, malformed, problem } from "./routes";
import type { Context, Route } from "./routes";

/** How many of its last reports the reporter's account page lists. */
const SENT_SHOWN = 20;

/** Who a report names, and the room and the copy of the game it names, or neither. */
interface Named {
  reported: { id: string; name: string };
  room: string | null;
  game: GameSnapshot | null;
}

/** The player and game a report names, or the refusal: by its room's seat, or by name. */
async function reportedBy(
  { db, env, signed }: Context,
  body: ReportBody,
): Promise<Named | Response> {
  if ("name" in body) {
    const reported = await accountByName<Named["reported"]>(db, body.name, "id, name");
    return reported ? { reported, room: null, game: null } : problem(404, "not-found");
  }
  const named = await env.ROOMS.getByName(body.room).report(body.token, signed.account);
  if (named === "gone") return problem(410, "gone");
  if (named === "no-seat") return problem(403, "no-seat");
  if (named === "guest") return problem(422, "guest");
  if (named === "not-over") return problem(409, "state");
  return { reported: named.reported, room: body.room, game: named.game };
}

async function sendReport(context: Context): Promise<Response> {
  const body = parseReport(context.body);
  if (!body) return malformed();
  const { db, now, signed } = context;
  const reporterId = signed.account.id;
  const today = await db
    .prepare("SELECT count(*) AS count FROM reports WHERE reporter_id = ? AND created_at > ?")
    .bind(reporterId, now - DAY_MS)
    .first<number>("count");
  if ((today ?? 0) >= REPORTS_PER_DAY) return problem(429, "reports-today");

  const named = await reportedBy(context, body);
  if (named instanceof Response) return named;
  const { reported, room, game } = named;
  if (reported.id === reporterId) return problem(422, "self");
  try {
    await db
      .prepare(
        `INSERT INTO reports (id, created_at, reporter_id, reported_id, reported_name, reason, note, room, game)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        newId(randomBytes, ID_LENGTH),
        now,
        reporterId,
        reported.id,
        reported.name,
        body.reason,
        body.note,
        room,
        game === null ? null : JSON.stringify(game),
      )
      .run();
  } catch (error) {
    // One report per reporter, player, and game, and one open per reporter and player by name.
    if (/UNIQUE/.test(String(error))) return problem(409, "reported");
    // The room keeps the seat's account after the player deletes it, and the foreign key refuses it.
    if (/FOREIGN KEY/.test(String(error))) return problem(404, "not-found");
    throw error;
  }
  return answer({ reportedName: reported.name }, 201);
}

/** A sent report with what the data download adds: the note, the room, and when it was resolved. */
type SentRow = SentReport & { note: string; room: string | null; resolvedAt: number | null };

/** The reports the account sent, newest first: the last `limit`, or every one. */
export async function sentBy(
  db: D1Database,
  accountId: string,
  limit?: number,
): Promise<SentRow[]> {
  // SQLite reads a negative LIMIT as none.
  const { results } = await db
    .prepare(
      `SELECT created_at AS at, reported_name AS reportedName, reason, outcome, note, room,
       resolved_at AS resolvedAt FROM reports
       WHERE reporter_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .bind(accountId, limit ?? -1)
    .all<SentRow>();
  return results;
}

async function sentReports({ db, signed }: Context): Promise<Response> {
  const sent = await sentBy(db, signed.account.id, SENT_SHOWN);
  return answer(
    sent.map(({ at, reportedName, reason, outcome }): SentReport => ({
      at,
      reportedName,
      reason,
      outcome,
    })),
  );
}

export const REPORT_ROUTES: Record<string, Route> = {
  "POST /api/reports": { limited: "AUTH_LIMIT", needs: "session", handle: sendReport },
  "GET /api/reports": { needs: "session", handle: sentReports },
};
