/**
 * `pnpm census` — the whole color census in one command, in a SEALED
 * environment so a local run and a CI run see exactly the same app:
 *
 *   1. a throwaway `census` database, migrated from scratch (never the shared
 *      dev DB: its platform settings and data would change what renders);
 *   2. this checkout's own Next dev server (port 3026) and Hocuspocus (1236),
 *      started with every `.env.local` key BLANKED and only the census values
 *      below set. API keys, Google sign-in, storage and platform settings
 *      change what pages show, and CI has none of them;
 *   3. a fresh census user + fixture (scripts/census-fixture.ts);
 *   4. every state in light and dark (Playwright);
 *   5. the judge (scripts/census-diff.ts; extra args pass through, e.g.
 *      --expect=identical).
 * Servers it started are stopped when it ends.
 *
 * `pnpm census:update` does the same and writes the result as the baseline.
 * Run it under memguard: ~/.claude/hooks/memguard/memguard --max-gb 8 -- pnpm census
 *
 * Env: CENSUS_DATABASE_URL (CI sets it; locally it is derived from
 * .env.local's DATABASE_URL with the database renamed to `census`, and must
 * be local), CENSUS_WORKERS (default 3).
 *
 * Sharding (CI): `CENSUS_SHARD=2/4 pnpm census --measure` runs steps 1-4 for a
 * quarter of the states and stops; every shard's test-results/census/parts is
 * then merged and judged by `pnpm census:judge` (step 5 on its own, no servers).
 * `CENSUS_GREP=<regex>` measures only the matching states (debugging).
 *
 * Another look: `pnpm census --palette=thinketh` (or CENSUS_PALETTE=thinketh)
 * measures every state under that palette and judges it with --expect=audit,
 * on its own. `CENSUS_SHOTS=<dir>` also keeps a screenshot of every state. An
 * audit never becomes a baseline, so `--update` is refused with a palette.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { Client } from "pg";
import { CENSUS_OUTPUT_DIR, CENSUS_SESSION_FILE, type CensusFixture } from "../tests/e2e/census/shared";
import { shardedStates } from "../tests/e2e/census/states";

const APP_PORT = 3026;
const COLLAB_PORT = 1236;
const BASE_URL = `http://localhost:${APP_PORT}`;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
// `--measure` stops after the captures (no judging): the CI shards use it, then
// one `census:judge` job merges every shard's part files and judges them.
const measureOnly = process.argv.includes("--measure");
const paletteArg = process.argv.slice(2).find((a) => a.startsWith("--palette="))?.slice("--palette=".length);
if (paletteArg) process.env.CENSUS_PALETTE = paletteArg;
const passthrough = process.argv.slice(2).filter((a) => a !== "--measure" && !a.startsWith("--palette="));
// Under another look the judge can only audit; say so unless the caller chose a mode.
if (process.env.CENSUS_PALETTE && !passthrough.some((a) => a.startsWith("--expect="))) passthrough.push("--expect=audit");

function readLocalEnv(): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(".env.local")) return out;
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out.set(m[1], m[2].replace(/^["']|["']$/g, ""));
  }
  return out;
}

function censusDatabaseUrl(local: Map<string, string>): string {
  const explicit = process.env.CENSUS_DATABASE_URL;
  const url = new URL(explicit ?? local.get("DATABASE_URL") ?? "postgresql://postgres:postgres@localhost:5432/census");
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(`census refuses non-local database host "${url.hostname}"`);
  }
  if (!explicit) url.pathname = "/census";
  return url.toString();
}

/** The app's whole environment during a census: blank every local key, then set ours. */
function sealedEnv(local: Map<string, string>, databaseUrl: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of local.keys()) env[key] = "";
  Object.assign(env, {
    DATABASE_URL: databaseUrl,
    LOCAL_POSTGRES: "1",
    // Throwaway values: the census database is disposable and local.
    STORAGE_ENCRYPTION_KEY: "0".repeat(64),
    COLLABORATION_TOKEN_SECRET: "census-collab-token-secret",
    COLLABORATION_WRITE_SECRET: "census-collab-write-secret",
    NEXT_PUBLIC_COLLABORATION_ENABLED: "true",
    NEXT_PUBLIC_HOCUSPOCUS_URL: `ws://localhost:${COLLAB_PORT}`,
    PLAYWRIGHT_BASE_URL: BASE_URL,
    NEXT_TELEMETRY_DISABLED: "1",
  });
  return env;
}

async function ensureDatabase(databaseUrl: string) {
  const admin = new URL(databaseUrl);
  const name = admin.pathname.slice(1);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (!rowCount) await client.query(`CREATE DATABASE "${name.replace(/"/g, "")}"`);
  } finally {
    await client.end();
  }
}

async function waitFor(url: string, child: ChildProcess, label: string, timeoutMs = 180_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (child.exitCode !== null) throw new Error(`${label} exited early (code ${child.exitCode}); see .local/census/${label}.log`);
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status < 500) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${label} not ready after ${timeoutMs / 1000}s; see .local/census/${label}.log`);
}

const started: ChildProcess[] = [];
function startServer(label: string, cmd: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  mkdirSync(".local/census", { recursive: true });
  const log = openSync(`.local/census/${label}.log`, "w");
  const child = spawn(cmd, args, { env, stdio: ["ignore", log, log], detached: true });
  started.push(child);
  return child;
}
function stopServers() {
  for (const child of started) {
    if (child.pid && child.exitCode === null) {
      try {
        process.kill(-child.pid, "SIGTERM"); // the whole process group
      } catch {
        /* already gone */
      }
    }
  }
}
process.on("SIGINT", () => {
  stopServers();
  process.exit(130);
});

/**
 * `next dev` compiles a page on its first request, and each API route on ITS
 * first request, which only happens once the page runs in a browser (opening
 * a note first compiled /api/content/content/[id] for 35 s). Measuring while
 * that happens races the compile and its hot reload, so load every distinct
 * page once in a real browser, as the warm-up user, before Playwright starts.
 */
async function warmRoutes() {
  const session = (JSON.parse(readFileSync(CENSUS_SESSION_FILE, "utf8")) as CensusFixture).users["warm-up"];
  const paths = [...new Set(shardedStates().map((s) => s.path(session).split("#")[0]))];
  const started = Date.now();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([{ name: "session_token", value: session.token, url: BASE_URL }]);
    const queue = [...paths];
    const worker = async () => {
      const page = await context.newPage();
      for (let path = queue.shift(); path; path = queue.shift()) {
        try {
          await page.goto(`${BASE_URL}${path}`, { waitUntil: "load", timeout: 180_000 });
          // The page's own API calls compile here; idle means they are done.
          await page.waitForLoadState("networkidle", { timeout: 45_000 }).catch(() => {});
        } catch (err) {
          console.warn(`  warm-up ${path}: ${err instanceof Error ? err.message.split("\n")[0] : err}`);
        }
      }
      await page.close();
    };
    await Promise.all([worker(), worker()]);
  } finally {
    await browser.close();
  }
  console.log(`✓ census: warmed ${paths.length} pages in a browser in ${Math.round((Date.now() - started) / 1000)}s`);
}

async function main(): Promise<number> {
  if (process.env.CENSUS_PALETTE && passthrough.includes("--update")) {
    // Fail now, not after a 20-minute run: a baseline records Classic only.
    throw new Error("--update writes the baseline, which records Classic. A run under CENSUS_PALETTE is an audit and can't be one.");
  }
  const local = readLocalEnv();
  const databaseUrl = censusDatabaseUrl(local);
  const env = sealedEnv(local, databaseUrl);
  const run = (cmd: string, args: string[], extra: Record<string, string> = {}) =>
    spawnSync(cmd, args, { stdio: "inherit", env: { ...env, ...extra } }).status ?? 1;

  for (const port of [APP_PORT, COLLAB_PORT]) {
    const busy = await fetch(`http://localhost:${port}`).then(() => true, () => false);
    if (busy) throw new Error(`port ${port} is already in use; stop that server first (it is reserved for the census)`);
  }

  await ensureDatabase(databaseUrl);
  if (run("npx", ["prisma", "migrate", "deploy"]) !== 0) throw new Error("prisma migrate deploy failed on the census database");

  const collab = startServer("collab", "npx", ["tsx", "server/hocuspocus/bootstrap.ts"], { ...env, HOCUSPOCUS_PORT: String(COLLAB_PORT) });
  const app = startServer("app", "./node_modules/.bin/next", ["dev", "--port", String(APP_PORT)], env);
  await waitFor(`${BASE_URL}/sign-in`, app, "app");
  await waitFor(`http://localhost:${COLLAB_PORT}`, collab, "collab", 60_000);

  rmSync(join(CENSUS_OUTPUT_DIR, "parts"), { recursive: true, force: true });
  if (run("npx", ["tsx", "scripts/census-fixture.ts"]) !== 0) throw new Error("census fixture failed");
  await warmRoutes();

  // Capture problems are recorded per state and judged by the diff, so the
  // Playwright exit code is informational.
  run(
    "npx",
    [
      "playwright",
      "test",
      "tests/e2e/census",
      `--workers=${process.env.CENSUS_WORKERS ?? "3"}`,
      "--reporter=line",
    ],
    { CENSUS: "1" },
  );
  if (measureOnly) return 0;
  return run("npx", ["tsx", "scripts/census-diff.ts", ...passthrough]);
}

main()
  .then((code) => {
    stopServers();
    process.exit(code);
  })
  .catch((err) => {
    console.error(`✗ census: ${err instanceof Error ? err.message : err}`);
    stopServers();
    process.exit(1);
  });
