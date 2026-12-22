// Before any test runs, beside only the idle preview server, measures the slowdown that makes this machine
// the budgets' phone (scripts/phone-cpu.ts), and leaves it where every test worker reads it.
import { measureSlowdown } from "../scripts/phone-cpu.ts";

/** The environment variable that holds the slowdown, which the workers inherit. */
export const SLOWDOWN_VARIABLE = "SPIRECROWN_PHONE_SLOWDOWN";

export default async function measureSpeed(): Promise<void> {
  process.env[SLOWDOWN_VARIABLE] = String(await measureSlowdown());
}
