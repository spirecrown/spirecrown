// wrangler.jsonc, read once: for the tests that check the Worker's config, and for those that run
// the server with its vars as deployed, whatever a developer's .dev.vars says.
import { readFileSync } from "node:fs";
import stripJsonComments from "strip-json-comments";

const text = readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8");
const config = JSON.parse(stripJsonComments(text, { trailingCommas: true })) as {
  vars: Record<string, string>;
};

export const WRANGLER_CONFIG: unknown = config;

export const DEPLOYED_VARS = config.vars;
