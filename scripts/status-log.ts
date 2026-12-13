/**
 * The completion logs — one file per entry — and the gate that keeps them honest.
 *
 *   pnpm status                 recent completions, newest first (last 30 days)
 *   pnpm status --days 90       a longer window        (--all: everything)
 *   pnpm status --log sprint    the sprint log instead of the status log
 *   pnpm status:check           the gate (wired into `pnpm build`, so CI runs it too)
 *
 * WHY THIS EXISTS: STATUS.md and CURRENT-SPRINT.md used to be written by every PR,
 * always at the same line (the top of the entry list) plus a `last_updated` line, so
 * any two open PRs conflicted in both files. A merge-tree test of the open PRs on
 * 2026-12-12 showed every pair colliding in the same two places. Each entry now
 * lives in its own file (different path, so git never conflicts) and this script
 * builds the newest-first view on demand. The view is deliberately NOT committed:
 * a generated section inside STATUS.md would be rewritten by every PR and bring the
 * same conflict straight back.
 *
 * The files are the source of truth. `ls -r` already sorts them newest first and `cat`
 * reads them, so nothing here is needed to read the log — it is a convenience.
 *
 * Frontmatter is flat `key: value`, so this parses it by hand rather than adding a
 * dependency (gray-matter / yaml) for six lines of logic.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

interface LogDef {
  name: "status" | "sprint";
  /** Directory holding one file per entry. */
  dir: string;
  /** The shared doc that used to hold the log inline; it must stay free of entries. */
  host: string;
  /** Which line shape opens an entry's body. Capture groups: month, day, year. */
  lead: RegExp;
  /** What the body's first line must look like, for the error message. */
  leadExample: string;
}

const LOGS: LogDef[] = [
  {
    name: "status",
    dir: "docs/notes-feature/completions",
    host: "docs/notes-feature/STATUS.md",
    lead: /^\*\*([A-Za-z]+) (\d{1,2}), (\d{4})/,
    leadExample: "**December 12, 2026** *(branch `feat/x`; …)* — what shipped",
  },
  {
    name: "sprint",
    dir: "docs/notes-feature/work-tracking/sprint-log",
    host: "docs/notes-feature/work-tracking/CURRENT-SPRINT.md",
    lead: /^## ([A-Za-z]+) (\d{1,2}), (\d{4})/,
    leadExample: "## December 12, 2026 — Title (branch `feat/x`)",
  },
];

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const ALLOWED_KEYS = new Set(["date", "order", "branch", "pr"]);
const FILENAME = /^(\d{4}-\d{2}-\d{2})-[a-z0-9][a-z0-9-]*\.md$/;

/** "December"/"Dec"/"Sept" → 1–12, or 0 when the token is not a month. */
function monthNumber(token: string): number {
  const t = token.toLowerCase();
  const i = MONTHS.findIndex((m) => m === t || m.slice(0, 3) === t || (m === "september" && t === "sept"));
  return i + 1;
}

/** ISO date for a matched `Month D, YYYY` heading, or null if it is not a real date. */
function headingToIso(match: RegExpMatchArray | null): string | null {
  if (!match) return null;
  const month = monthNumber(match[1]);
  const day = Number(match[2]);
  if (!month) return null;
  return isoOrNull(Number(match[3]), month, day);
}

function isoOrNull(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

interface Fragment {
  file: string;
  date: string;
  order: number;
  body: string;
}

interface Parsed {
  fragment?: Fragment;
  errors: string[];
}

function parseFragment(def: LogDef, file: string): Parsed {
  const errors: string[] = [];
  const where = `${def.dir}/${file}`;
  let text = readFileSync(join(def.dir, file), "utf8").replace(/\r\n/g, "\n");
  if (!text.endsWith("\n")) text += "\n"; // a file may end right after its closing ---

  const nameMatch = FILENAME.exec(file);
  if (!nameMatch) {
    errors.push(`${where}: name must be <YYYY-MM-DD>-<lowercase-slug>.md`);
  }

  if (!text.startsWith("---\n")) {
    return { errors: [...errors, `${where}: must start with a --- frontmatter block holding \`date: YYYY-MM-DD\``] };
  }
  // Search from the newline that ends the opening fence, so an EMPTY block (`---` then `---`)
  // is read as "no fields" and reported as a missing date, not as an unclosed fence.
  const end = text.indexOf("\n---\n", 3);
  if (end === -1) {
    return { errors: [...errors, `${where}: frontmatter is never closed with ---`] };
  }

  const fields: Record<string, string> = {};
  for (const line of text.slice(4, end).split("\n")) {
    if (!line.trim()) continue;
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!kv) {
      errors.push(`${where}: frontmatter line is not \`key: value\`: ${line}`);
      continue;
    }
    if (!ALLOWED_KEYS.has(kv[1])) {
      errors.push(`${where}: unknown frontmatter key \`${kv[1]}\` (allowed: ${[...ALLOWED_KEYS].join(", ")})`);
    }
    fields[kv[1]] = kv[2].trim();
  }

  const date = fields.date;
  const dateMatch = date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  if (!dateMatch || isoOrNull(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3])) !== date) {
    errors.push(`${where}: \`date\` must be a real YYYY-MM-DD date (got ${JSON.stringify(date)})`);
  } else if (nameMatch && nameMatch[1] !== date) {
    errors.push(`${where}: file name starts ${nameMatch[1]} but \`date\` is ${date}`);
  }

  if (fields.order !== undefined && !/^\d+$/.test(fields.order)) {
    errors.push(`${where}: \`order\` must be a whole number (got ${JSON.stringify(fields.order)})`);
  }
  if (fields.pr !== undefined && !/^\d+$/.test(fields.pr)) {
    errors.push(`${where}: \`pr\` must be a PR number (got ${JSON.stringify(fields.pr)})`);
  }

  const body = text.slice(end + 5).replace(/^\n+/, "").trimEnd();
  const firstLine = body.split("\n", 1)[0] ?? "";
  const headingIso = headingToIso(def.lead.exec(firstLine));
  if (!body) {
    errors.push(`${where}: the entry has no body`);
  } else if (!headingIso) {
    errors.push(`${where}: the body must open with the entry heading, e.g. ${def.leadExample}`);
  } else if (date && headingIso !== date) {
    errors.push(`${where}: heading says ${headingIso} but \`date\` is ${date}`);
  }

  if (errors.length) return { errors };
  return { errors, fragment: { file, date, order: Number(fields.order ?? 0), body } };
}

function listFiles(def: LogDef): string[] {
  if (!existsSync(def.dir)) return [];
  return readdirSync(def.dir)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .sort();
}

/** Newest date first; within a day lower `order` first (new entries default to 0, so they land on top). */
function byNewest(a: Fragment, b: Fragment): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.order !== b.order) return a.order - b.order;
  return a.file < b.file ? -1 : 1;
}

/** Lines of the shared doc that open a log entry again — i.e. a completion written inline. */
function inlineEntries(def: LogDef): string[] {
  if (!existsSync(def.host)) return [];
  const found: string[] = [];
  let fenced = false;
  readFileSync(def.host, "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (!fenced && headingToIso(def.lead.exec(line))) {
        found.push(
          `${def.host}:${i + 1}: an entry written inline. Move it to ${def.dir}/<YYYY-MM-DD>-<slug>.md ` +
            `(the log is one file per entry so concurrent PRs never conflict)`,
        );
      }
    });
  return found;
}

function check(): number {
  const errors: string[] = [];
  let entries = 0;
  for (const def of LOGS) {
    if (!existsSync(def.dir)) {
      errors.push(`${def.dir}: missing`);
      continue;
    }
    for (const file of listFiles(def)) {
      const { fragment, errors: e } = parseFragment(def, file);
      errors.push(...e);
      if (fragment) entries += 1;
    }
    errors.push(...inlineEntries(def));
  }
  if (errors.length) {
    console.error(`status:check — ${errors.length} problem(s):\n`);
    for (const e of errors) console.error(`  ✗ ${e}`);
    return 1;
  }
  console.log(`status:check — ${entries} entries across ${LOGS.length} logs, no inline entries in the shared docs`);
  return 0;
}

function view(args: string[]): number {
  const logName = args.includes("--log") ? args[args.indexOf("--log") + 1] : "status";
  const def = LOGS.find((l) => l.name === logName);
  if (!def) {
    console.error(`status: unknown --log ${JSON.stringify(logName)} (use ${LOGS.map((l) => l.name).join(" or ")})`);
    return 2;
  }

  const days = args.includes("--days") ? Number(args[args.indexOf("--days") + 1]) : 30;
  if (!args.includes("--all") && !(days > 0)) {
    console.error("status: --days needs a positive number");
    return 2;
  }
  const since = args.includes("--all")
    ? "0000-00-00"
    : new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

  const fragments: Fragment[] = [];
  for (const file of listFiles(def)) {
    const { fragment, errors } = parseFragment(def, file);
    if (fragment) fragments.push(fragment);
    else for (const e of errors) console.error(`status: skipped — ${e}`);
  }

  const shown = fragments.filter((f) => f.date >= since).sort(byNewest);
  if (!shown.length) {
    console.log(`(no ${def.name} entries since ${since}; try --all)`);
    return 0;
  }
  console.log(shown.map((f) => f.body).join("\n\n"));
  return 0;
}

const args = process.argv.slice(2);
process.exit(args.includes("--check") ? check() : view(args));
