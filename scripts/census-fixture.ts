/**
 * Color census fixture — a fresh, identical signed-in world on every run.
 *
 * The census compares this run's colors with a committed baseline, so the
 * screens it visits must be the same every time. Leftover tabs, workspaces or
 * notes from an earlier run would change what renders. So the census user is
 * DELETED and recreated each run, then given the same fixture content.
 *
 * Safety: refuses any DATABASE_URL whose host is not local. `.env.local` also
 * holds the production Neon URL; this script must never write there.
 *
 * Needs the dev server running (content is created through the API, the same
 * path the app uses). Writes `.local/census/session.json` (gitignored), which
 * the census spec reads.
 *
 * Usage: DATABASE_URL=<local url> npx tsx scripts/census-fixture.ts
 *        (pnpm census runs this for you)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { config as loadEnv } from "dotenv";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/database/generated/prisma";
import {
  CENSUS_SESSION_FILE,
  FIXTURE_VERSION,
  type CensusSession,
} from "../tests/e2e/census/shared";

const CENSUS_EMAIL = "census@test.local";
const CENSUS_USERNAME = "census_user";

// .env.local also holds the production URL under other names; only
// DATABASE_URL is read, and assertLocalDatabase refuses anything not local.
loadEnv({ path: ".env.local", quiet: true });

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "postgres"]);

function assertLocalDatabase(url: string | undefined): string {
  if (!url) throw new Error("DATABASE_URL is not set");
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error("DATABASE_URL is not a valid URL");
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `census-fixture refuses non-local database host "${host}". ` +
        "It deletes and recreates a user; point DATABASE_URL at local Postgres.",
    );
  }
  return url;
}

const BASE_URL =
  process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${process.env.PORT ?? "3015"}`;

// ── Fixture content: the blocks people actually read ───────────────────────
// Change this and the baseline must be regenerated (census:update), so bump
// FIXTURE_VERSION in tests/e2e/census/shared.ts: the diff refuses to compare
// across versions.

type Json = Record<string, unknown>;
const text = (t: string, marks?: Json[]): Json => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const p = (t: string): Json => ({ type: "paragraph", content: [text(t)] });
const callout = (type: string): Json => ({
  type: "callout",
  attrs: { type, title: `${type} callout` },
  content: [p(`Body text inside a ${type} callout.`)],
});

const FIXTURE_DOC: Json = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [text("Contrast fixture")] },
    { type: "heading", attrs: { level: 2 }, content: [text("Prose")] },
    {
      type: "paragraph",
      content: [
        text("Plain body text, "),
        text("bold", [{ type: "bold" }]),
        text(", "),
        text("italic", [{ type: "italic" }]),
        text(", "),
        text("inline code", [{ type: "code" }]),
        text(", and "),
        text("a link", [{ type: "link", attrs: { href: "https://example.com" } }]),
        text("."),
      ],
    },
    { type: "heading", attrs: { level: 3 }, content: [text("Third-level heading")] },
    { type: "blockquote", content: [p("A blockquote, which has its own color rules.")] },
    ...["note", "tip", "warning", "danger", "info", "success"].map(callout),
    {
      type: "bulletList",
      content: [
        { type: "listItem", content: [p("Bullet one")] },
        { type: "listItem", content: [p("Bullet two")] },
      ],
    },
    {
      type: "taskList",
      content: [
        { type: "taskItem", attrs: { checked: false }, content: [p("Open task")] },
        { type: "taskItem", attrs: { checked: true }, content: [p("Done task")] },
      ],
    },
    { type: "codeBlock", attrs: { language: "ts" }, content: [text("const answer: number = 42; // comment")] },
    {
      type: "table",
      content: [
        { type: "tableRow", content: ["Column A", "Column B"].map((t) => ({ type: "tableHeader", content: [p(t)] })) },
        { type: "tableRow", content: ["one", "two"].map((t) => ({ type: "tableCell", content: [p(t)] })) },
      ],
    },
    { type: "horizontalRule" },
    p("Closing paragraph."),
  ],
};

async function api(token: string, path: string, body: Json): Promise<Json> {
  const res = await fetch(BASE_URL + path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `session_token=${token}` },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok) throw new Error(`${path} → ${res.status} ${JSON.stringify(json).slice(0, 200)}`);
  return ((json.data as Json) ?? json) as Json;
}

async function main() {
  const pool = new Pool({ connectionString: assertLocalDatabase(process.env.DATABASE_URL) });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    // Fresh user every run. ContentHistory.changedBy has no cascade, so it
    // goes first; everything else the user owns cascades with the user.
    const old = await prisma.user.findUnique({ where: { email: CENSUS_EMAIL } });
    if (old) {
      await prisma.contentHistory.deleteMany({ where: { changedBy: old.id } });
      await prisma.user.delete({ where: { id: old.id } });
    }
    const user = await prisma.user.create({
      data: { username: CENSUS_USERNAME, email: CENSUS_EMAIL, role: "member" },
    });
    const token = randomUUID();
    await prisma.session.create({
      data: { userId: user.id, token, expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000) },
    });

    // Create the Main workspace now. Left to the first page load, several
    // parallel census tabs race its find-then-create and some get a 500, so
    // the IDE would render a different state from run to run.
    const ws = await fetch(BASE_URL + "/api/content/workspaces", { headers: { cookie: `session_token=${token}` } });
    if (!ws.ok) throw new Error(`/api/content/workspaces → ${ws.status}`);

    const folder = await api(token, "/api/content/content", {
      title: "Census Fixture",
      parentId: null,
      isFolder: true,
    });
    const note = await api(token, "/api/content/content", {
      title: "Contrast Fixture",
      parentId: folder.id,
      tiptapJson: FIXTURE_DOC,
    });
    const second = await api(token, "/api/content/content", {
      title: "Second note",
      parentId: folder.id,
      tiptapJson: { type: "doc", content: [p("Second note")] },
    });

    const session: CensusSession = {
      fixtureVersion: FIXTURE_VERSION,
      token,
      userId: user.id,
      folderId: String(folder.id),
      noteId: String(note.id),
      secondNoteId: String(second.id),
    };
    mkdirSync(dirname(CENSUS_SESSION_FILE), { recursive: true });
    writeFileSync(CENSUS_SESSION_FILE, JSON.stringify(session, null, 2));
    console.log(`census fixture ready (v${FIXTURE_VERSION}) → ${CENSUS_SESSION_FILE}`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
