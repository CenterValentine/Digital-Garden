/**
 * Finder sync trigger smoke (FILE-PROVIDER-SYNC-API.md D1, D2; layout B gap 9).
 *
 * Runs scripts/sync-triggers/*.sql against the LOCAL database, each inside a transaction
 * that is rolled back, so nothing persists. Every file is a DO block of ASSERTs that print
 * "PASS …" notices: what must move the sync cursor (edits, payload-only collab saves,
 * renames, trash, membership changes, row links) and what must NOT (reorders, views,
 * content edits for the parent, subtree moves for descendants).
 *
 * Needs a database that has migrations applied and at least one ContentNode (seeded).
 * Refuses anything but localhost: it writes (then rolls back) real rows.
 *
 * Run: pnpm sync:triggers:smoke
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";
import { Client } from "pg";

config({ path: ".env.local" });
config();

const url = process.env.DATABASE_URL ?? "";
const host = (() => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
})();
if (!["localhost", "127.0.0.1"].includes(host)) {
  console.error(`sync:triggers:smoke — refusing: DATABASE_URL host is "${host || "unset"}", not localhost`);
  process.exit(1);
}

async function main() {
  const dir = join(process.cwd(), "scripts/sync-triggers");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const client = new Client({ connectionString: url });
  const passes: string[] = [];
  client.on("notice", (msg) => {
    if (msg.message?.startsWith("PASS")) passes.push(msg.message);
  });
  await client.connect();
  let failed = false;
  try {
    for (const file of files) {
      const before = passes.length;
      await client.query("BEGIN");
      try {
        await client.query(readFileSync(join(dir, file), "utf8"));
        console.log(`  ✓ ${file}: ${passes.length - before} cases`);
      } catch (error) {
        failed = true;
        console.error(`  ✗ ${file}: ${(error as Error).message}`);
      } finally {
        await client.query("ROLLBACK");
      }
    }
  } finally {
    await client.end();
  }
  if (failed) process.exit(1);
  console.log(`sync:triggers:smoke — OK (${passes.length} cases, all rolled back)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
