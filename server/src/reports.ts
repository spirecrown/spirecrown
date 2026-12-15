// Players' reports: a signed-in player reports the opponent of an online game they played, by the
// room's seat token, and the report keeps a copy of the game. Its reporter reads only whether a
// moderator acted on it.
import { newId, parseReport } from "@spirecrown/protocol";
import type { SentReport } from "@spirecrown/protocol";
import { ID_LENGTH } from "./accounts";
import { DAY_MS, REPORTS_PER_DAY } from "./limits";
import { randomBytes } from "./rooms";
import { answer, malformed, problem } from "./routes";
import type { Context, Route } from "./routes";

/** How many of its last reports the reporter's account page lists. */
const SENT_SHOWN = 20;

async function sendReport(context: Context): Promise<Response> {
  const body = parseReport(context.body);
  if (!body) return malformed();
  const { db, env, now, signed } = context;
  const reporterId = signed.account.id;
  const today = await db
    .prepare("SELECT count(*) AS count FROM reports WHERE reporter_id = ? AND created_at > ?")
    .bind(reporterId, now - DAY_MS)
    .first<number>("count");
  if ((today ?? 0) >= REPORTS_PER_DAY) return problem(429, "reports-today");

  const named = await env.ROOMS.getByName(body.room).report(body.token);
  if (named === "gone") return problem(410, "gone");
  if (named === "no-seat") return problem(403, "no-seat");
  if (named === "guest") return problem(422, "guest");
  if (named === "not-over") return problem(409, "state");
  const { reported, game } = named;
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
        body.room,
        JSON.stringify(game),
      )
      .run();
  } catch (error) {
    if (/UNIQUE/.test(String(error))) return problem(409, "reported");
    // The room keeps the seat's account after the player deletes it, and the foreign key refuses it.
    if (/FOREIGN KEY/.test(String(error))) return problem(404, "not-found");
    throw error;
  }
  return answer({ reportedName: reported.name }, 201);
}

async function sentReports({ db, signed }: Context): Promise<Response> {
  const { results } = await db
    .prepare(
      `SELECT created_at AS at, reported_name AS reportedName, reason, outcome FROM reports
       WHERE reporter_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .bind(signed.account.id, SENT_SHOWN)
    .all<SentReport>();
  return answer(results);
}

export const REPORT_ROUTES: Record<string, Route> = {
  "POST /api/reports": { limited: true, needs: "session", handle: sendReport },
  "GET /api/reports": { needs: "session", handle: sentReports },
};
