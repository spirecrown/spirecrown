// Hands variables to a workflow's later steps: each one named is read from this step's
// environment and added to GITHUB_ENV as `NAME<<DELIMITER`, its value, and the delimiter, a new
// random one each time, so a value with line breaks, such as a certificate, arrives whole, and no
// line of it can end it early or set another variable (GitHub's docs, "Multiline strings"):
//   node scripts/github-env.ts NAME...
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { steps } from "./steps.ts";

/** The text for GITHUB_ENV that sets each variable to its value. */
export function envText(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([name, value]) => {
      const delimiter = `END_${randomUUID()}`;
      return `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
    })
    .join("");
}

if (import.meta.main) {
  const file = process.env.GITHUB_ENV;
  const names = process.argv.slice(2);
  if (!file || names.length === 0) {
    console.error("Usage, in a workflow's step: node scripts/github-env.ts NAME...");
    process.exit(1);
  }
  const values = Object.fromEntries(
    names.map((name) => {
      const value = process.env[name];
      if (value === undefined) throw new Error(`${name} isn't set.`);
      return [name, value];
    }),
  );
  steps("github-env").say(`passing ${names.join(", ")} to the later steps`);
  appendFileSync(file, envText(values));
}
