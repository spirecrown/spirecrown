import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { experimental_readRawConfig } from "wrangler";
import { SITE } from "@spirecrown/protocol/downloads";
import { DATASET } from "../src/counts";
import { WRANGLER_CONFIG } from "../wrangler-config";

interface Limit {
  name: string;
  namespace_id: string;
  simple: { limit: number; period: number };
}

/** The bindings and vars that production and each Preview name. */
interface Bindings {
  durable_objects: { bindings: { name: string; class_name: string }[] };
  r2_buckets: { binding: string; bucket_name: string }[];
  d1_databases: { binding: string; database_name: string }[];
  ratelimits: Limit[];
  analytics_engine_datasets: { binding: string; dataset: string }[];
  vars: Record<string, string>;
}

/** The config, with the parts these tests check. */
const CONFIG = WRANGLER_CONFIG as Bindings & {
  routes: { pattern: string; custom_domain: boolean }[];
  workers_dev: boolean;
  preview_urls: boolean;
  previews: Bindings;
};

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** A job of ci.yml, as text. */
function job(name: string): string {
  const jobs = read("../../.github/workflows/ci.yml");
  return new RegExp(`\\n {2}${name}:\\n[\\s\\S]*?(?=\\n {2}\\w)`).exec(jobs)?.[0] ?? "";
}

const PREVIEW_JOB = job("preview");

/** What `.github/newest.sh` writes for the commit `back` commits before the newest on `main`. */
function newest(back: number): { output: string; summary: string } {
  const repo = mkdtempSync(join(tmpdir(), "newest-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=CI", "-c", "user.email=ci@localhost", ...args], {
      cwd: repo,
      encoding: "utf8",
    }).trim();
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "older");
  git("commit", "-q", "--allow-empty", "-m", "newer");
  git("remote", "add", "origin", ".");
  const output = join(repo, "output");
  const summary = join(repo, "summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");
  const script = fileURLToPath(new URL("../../.github/newest.sh", import.meta.url));
  execFileSync(script, ["refs/heads/main", git("rev-parse", `main~${back}`)], {
    cwd: repo,
    env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
  });
  return { output: readFileSync(output, "utf8"), summary: readFileSync(summary, "utf8") };
}

/** The artifact id that `.github/live-assets.jq` picks from these pages of the artifact list. */
function liveAssets(pages: { id: number; expired: boolean; created_at: string }[][]): string {
  const program = fileURLToPath(new URL("../../.github/live-assets.jq", import.meta.url));
  const input = JSON.stringify(pages.map((artifacts) => ({ artifacts })));
  return execFileSync("jq", ["-r", "-f", program], { input, encoding: "utf8" }).trim();
}

function names(bindings: Bindings) {
  return {
    durable_objects: bindings.durable_objects.bindings.map((each) => each.name).sort(),
    r2_buckets: bindings.r2_buckets.map((each) => each.binding).sort(),
    d1_databases: bindings.d1_databases.map((each) => each.binding).sort(),
    ratelimits: bindings.ratelimits.map((each) => each.name).sort(),
    analytics_engine_datasets: bindings.analytics_engine_datasets
      .map((each) => each.binding)
      .sort(),
    vars: Object.keys(bindings.vars).sort(),
  };
}

describe("deploy", () => {
  it("deploy: production is spirecrown.com alone, as a custom domain, with workers.dev off", () => {
    expect(CONFIG.routes).toEqual([{ pattern: "spirecrown.com", custom_domain: true }]);
    expect(CONFIG.workers_dev).toBe(false);
  });

  it("deploy: each Preview has a workers.dev address, though production's workers.dev is off", () => {
    expect(CONFIG.preview_urls).toBe(true);
  });

  it("deploy: the production origin is one value in the route, ORIGINS' first, the workflow, the downloads' SITE, and the home page's canonical link", () => {
    const workflow = /^\s+SITE: (\S+)$/m.exec(read("../../.github/workflows/ci.yml"))?.[1];
    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(
      read("../../web/index.html"),
    )?.[1];
    const origins = [
      `https://${CONFIG.routes[0]?.pattern}`,
      CONFIG.vars["ORIGINS"]?.split(",")[0],
      workflow,
      SITE,
      new URL(canonical ?? "about:blank").origin,
    ];
    expect(origins).toEqual(Array(5).fill("https://spirecrown.com"));
  });

  it("deploy: previews name every binding production has", () => {
    expect(names(CONFIG.previews)).toEqual(names(CONFIG));
  });

  it("deploy: previews limit on their own namespaces, count into their own dataset, keep their own accounts, and serve production's downloads", () => {
    const production = new Map(CONFIG.ratelimits.map((each) => [each.name, each]));
    const namespaces = CONFIG.ratelimits.map((each) => each.namespace_id);
    for (const limit of CONFIG.previews.ratelimits) {
      expect(namespaces).not.toContain(limit.namespace_id);
      expect(limit.simple).toEqual(production.get(limit.name)?.simple);
    }
    const games = CONFIG.previews.analytics_engine_datasets.find(
      (each) => each.binding === "GAMES",
    );
    expect(games?.dataset).toBeDefined();
    expect(games?.dataset).not.toBe(DATASET);
    expect(CONFIG.previews.r2_buckets).toEqual(CONFIG.r2_buckets);
    const databases = CONFIG.d1_databases.map((each) => each.database_name);
    for (const database of CONFIG.previews.d1_databases) {
      expect(databases).not.toContain(database.database_name);
    }
  });

  it("deploy: Going live names every binding, its class or bucket or database or dataset, each namespace, and every var", () => {
    const section = /\n## Going live \(once\)\n[\s\S]*?(?=\n## )/.exec(read("../README.md"))?.[0];
    const named = [
      ...CONFIG.durable_objects.bindings.flatMap((each) => [each.name, each.class_name]),
      ...CONFIG.r2_buckets.flatMap((each) => [each.binding, each.bucket_name]),
      ...[...CONFIG.d1_databases, ...CONFIG.previews.d1_databases].flatMap((each) => [
        each.binding,
        each.database_name,
      ]),
      ...CONFIG.ratelimits.flatMap((each) => [each.name, each.namespace_id]),
      ...[
        ...CONFIG.analytics_engine_datasets,
        ...CONFIG.previews.analytics_engine_datasets,
      ].flatMap((each) => [each.binding, each.dataset]),
      ...Object.keys(CONFIG.vars),
    ];
    for (const name of named) expect(section, name).toContain(name);
  });

  it("deploy: Going live names every D1 migration and every API route", () => {
    const section = /\n## Going live \(once\)\n[\s\S]*?(?=\n## )/.exec(read("../README.md"))?.[0];
    const migrations = readdirSync(new URL("../migrations", import.meta.url));
    const routes = [
      "accounts",
      "reports",
      "moderation",
      "sync",
      "archive",
      "profiles",
      "leaderboard",
      "subscriptions",
      "daily",
      "tournaments",
    ].flatMap((file) =>
      [...read(`../src/${file}.ts`).matchAll(/^ {2}"(?:GET|POST|DELETE) (\/api\/[^"]+)"/gm)].map(
        ([, path]) => path ?? "",
      ),
    );
    expect(routes).toContain("/api/mod/actions");
    for (const name of [...migrations, ...routes]) expect(section, name).toContain(`\`${name}\``);
  });

  it("deploy: previews allow only their own origin, run the timer at full speed, serve no app links, and name the same push contact", () => {
    expect(CONFIG.previews.vars).toEqual({
      ORIGINS: "",
      TIME_SCALE: "1",
      APPLE_TEAM_ID: "",
      APNS_KEY_ID: "",
      ANDROID_CERT_SHA256: "",
      LOG_COUNTS: "0",
      VAPID_SUBJECT: "mailto:contact@spirecrown.com",
    });
  });

  it("deploy: the live build's files come from the newest artifact that hasn't expired, on any page", () => {
    const artifact = (id: number, expired: boolean, day: string) => ({
      id,
      expired,
      created_at: `2026-${day}T00:00:00Z`,
    });
    expect(
      liveAssets([
        [artifact(3, true, "03-01"), artifact(1, false, "01-01")],
        [artifact(2, false, "02-01")],
      ]),
    ).toBe("2");
    expect(liveAssets([[artifact(3, true, "03-01")]])).toBe("");
    expect(liveAssets([[]])).toBe("");
  });

  it("deploy: pushes to main queue as whole runs, so a newer commit's checks finishing first can't let an older commit deploy last", () => {
    const workflow = read("../../.github/workflows/ci.yml");
    expect(workflow).toMatch(
      /^concurrency:\n {2}group: \$\{\{ github\.event_name == 'push' && 'production' \|\| [^\n]*github\.run_id[^\n]*\}\}\n {2}cancel-in-progress: false$/m,
    );
    expect(workflow).not.toMatch(/^ {4}concurrency:\n {6}group: production$/m);
  });

  it("deploy: the live build's files are kept with rsync, since cp -n fails on a file both builds share under the runner's coreutils 9.4", () => {
    expect(job("deploy")).toContain("rsync -a --ignore-existing live/ web/dist/assets/");
    expect(job("deploy")).not.toMatch(/\bcp -\w*n/);
  });

  it("deploy: a commit deploys only while it is the newest on main or its pull request, so a slow run or a re-run can't put an older one over a newer one", () => {
    expect(newest(0)).toEqual({ output: "newest=true\n", summary: "" });
    expect(newest(1)).toEqual({
      output: "",
      summary: expect.stringMatching(
        /^Nothing was deployed: refs\/heads\/main has moved on from \w{12} to \w{12}\.\n$/,
      ),
    });
    for (const name of ["deploy", "preview"]) {
      const steps = job(name).split(/\n {6}- /);
      const at = steps.findIndex((step) => step.includes(".github/newest.sh"));
      expect(at, name).toBeGreaterThan(0);
      for (const step of steps.slice(at + 1)) {
        expect(step).toMatch(
          /if: .*steps\.(newest\.outputs\.newest == 'true'|smoke\.outcome|preview\.outcome)/,
        );
      }
    }
    expect(PREVIEW_JOB).toMatch(/\n {6}cancel-in-progress: false\n/);
  });

  it("deploy: each database gets its new migrations before the Worker that reads them, with the site's and the Previews' kept apart", () => {
    const scripts = JSON.parse(read("../package.json")).scripts;
    expect(scripts["migrate:production"]).toBe("wrangler d1 migrations apply DB --remote");
    expect(scripts["migrate:previews"]).toBe(
      "wrangler d1 migrations apply DB --remote --config previews-d1.jsonc",
    );
    const { rawConfig } = experimental_readRawConfig({ config: "previews-d1.jsonc" });
    expect(rawConfig.d1_databases).toEqual(CONFIG.previews.d1_databases);
    for (const [name, migrate, deploy] of [
      ["deploy", "server migrate:production\n", "wrangler deploy "],
      ["preview", "server migrate:previews\n", "wrangler preview --cwd"],
    ] as const) {
      const at = job(name).indexOf(migrate);
      expect(at, name).toBeGreaterThan(0);
      expect(job(name).indexOf(deploy), name).toBeGreaterThan(at);
    }
  });

  it("deploy: the preview job reads its address from Wrangler's output file, since `wrangler preview` also logs to stdout", () => {
    expect(PREVIEW_JOB).toContain('"$WRANGLER_OUTPUT_FILE_PATH"');
    expect(PREVIEW_JOB).not.toMatch(/wrangler preview .*--json/);
  });

  it("deploy: a Preview made after its pull request closed is deleted by the job that made it, as preview-cleanup.yml deletes", () => {
    expect(PREVIEW_JOB).toMatch(/if \[ "\$state" != open \]; then\s+pnpm [^\n]* preview:delete/);
    expect(read("../../.github/workflows/preview-cleanup.yml")).toMatch(
      /pnpm [^\n]* preview:delete/,
    );
  });
});
