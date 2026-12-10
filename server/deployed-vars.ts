// The Worker's vars as deployed, read from wrangler.jsonc, for the tests that run the server as it
// is deployed, whatever a developer's .dev.vars says.
import { readFileSync } from "node:fs";
import stripJsonComments from "strip-json-comments";

const config = readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8");

export const DEPLOYED_VARS: Record<string, string> = JSON.parse(
  stripJsonComments(config, { trailingCommas: true }),
).vars;
