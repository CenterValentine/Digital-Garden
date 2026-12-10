/**
 * Gate: a database's stored AI summary goes stale when its SCHEMA changes,
 * and only then (`pnpm data:summary-hash:check`).
 *
 * The bug it pins: `computeSourceHash` hashed a database by id / title /
 * bodyHash / updatedAt only, so every column change was marked dirty and
 * then cleared as "over-marked" — the summary never regenerated. Two halves:
 *
 *  1. Semantics (pure): which edits change the hash. Meaningful edits MUST
 *     (a default, an option rename, a group, a description, a delete, a type,
 *     a row-count bucket); display edits MUST NOT (option colour or order,
 *     column order, precision, checkbox display, rows within a bucket) —
 *     each of those would cost a regeneration on the user's own key.
 *  2. Wiring (source): the data branch is in `computeSourceHash`, the sweep
 *     reconciles legacy hashes before comparing, and the digest buckets rows
 *     with the same function the hash uses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stableHash } from "@/lib/core/stable-hash";
import {
  DISPLAY_ONLY_CONFIG_KEYS,
  schemaSemantics,
  type SchemaSemanticsInput,
} from "@/lib/domain/data/schema-semantics";

let failures = 0;
const check = (label: string, fn: () => void) => {
  try {
    fn();
    console.log(`  ✓ ${label}`);
  } catch (error) {
    failures += 1;
    console.log(`  ✗ ${label}\n    ${(error as Error).message.split("\n")[0]}`);
  }
};

const base = (): SchemaSemanticsInput => ({
  mode: "table",
  description: "Open job applications",
  rowCount: 12,
  columns: [
    { id: "c1", name: "Company", type: "text", description: null, isPrimary: true, config: {} },
    {
      id: "c2",
      name: "Stage",
      type: "status",
      description: "Where it stands",
      isPrimary: false,
      config: {
        options: [
          { id: "o1", label: "Applied", color: "neutral", group: "todo" },
          { id: "o2", label: "Interview", color: "primary", group: "active" },
          { id: "o3", label: "Offer", color: "success", group: "done" },
        ],
        defaultValue: "o1",
      },
    },
    { id: "c3", name: "Pay", type: "number", description: null, isPrimary: false, config: { numberFormat: "currency", currencyCode: "USD", precision: 0 } },
    { id: "c4", name: "Applied on", type: "date", description: null, isPrimary: false, config: { defaultToday: true } },
    { id: "c5", name: "Remote", type: "checkbox", description: null, isPrimary: false, config: { checkDisplay: "check" } },
  ],
});
const hash = (input: SchemaSemanticsInput) => stableHash(schemaSemantics(input));
const h0 = hash(base());
const edit = (mutate: (t: SchemaSemanticsInput) => void) => {
  const t = base();
  mutate(t);
  return hash(t);
};
const col = (t: SchemaSemanticsInput, id: string) => t.columns.find((c) => c.id === id)!;
const cfg = (t: SchemaSemanticsInput, id: string) => col(t, id).config as Record<string, unknown>;
type Opt = { id: string; label: string; color?: string; group?: string };
const opts = (t: SchemaSemanticsInput) => cfg(t, "c2").options as Opt[];

console.log("Stale on meaningful edits:");
const mustChange: Array<[string, (t: SchemaSemanticsInput) => void]> = [
  ["a new default", (t) => { cfg(t, "c3").defaultValue = 40; }],
  ["a changed default", (t) => { cfg(t, "c2").defaultValue = "o2"; }],
  ["Today default turned off", (t) => { delete cfg(t, "c4").defaultToday; }],
  ["an option renamed", (t) => { opts(t)[2].label = "Offer received"; }],
  ["an option moved to Canceled", (t) => { opts(t)[2].group = "canceled"; }],
  ["an option added", (t) => { opts(t).push({ id: "o4", label: "Rejected", group: "canceled" }); }],
  ["a column description edited", (t) => { col(t, "c2").description = "Pipeline stage"; }],
  ["a column renamed", (t) => { col(t, "c3").name = "Salary"; }],
  ["a column retyped", (t) => { col(t, "c1").type = "longText"; }],
  ["a column deleted (soft)", (t) => { col(t, "c5").deletedAt = "2026-12-02T00:00:00Z"; }],
  ["a column added", (t) => { t.columns.push({ id: "c6", name: "Notes", type: "longText", description: null, isPrimary: false, config: {} }); }],
  ["the table description edited", (t) => { t.description = "All applications"; }],
  ["rows cross a size bucket (12 → 101)", (t) => { t.rowCount = 101; }],
  ["the currency changed", (t) => { cfg(t, "c3").currencyCode = "EUR"; }],
  ["a config key no one listed (new settings count by default)", (t) => { cfg(t, "c1").someFutureSetting = true; }],
];
for (const [label, mutate] of mustChange) {
  check(label, () => assert.notEqual(edit(mutate), h0, `hash unchanged — this edit would never regenerate the summary`));
}

console.log("Not stale on display edits:");
const mustNotChange: Array<[string, (t: SchemaSemanticsInput) => void]> = [
  ["an option recoloured", (t) => { opts(t)[0].color = "danger"; }],
  ["options reordered", (t) => { opts(t).reverse(); }],
  ["columns reordered", (t) => { t.columns.reverse(); }],
  ["precision changed", (t) => { cfg(t, "c3").precision = 2; }],
  ["checkbox display changed", (t) => { cfg(t, "c5").checkDisplay = "star"; cfg(t, "c5").checkColor = "green"; }],
  ["thousands separators toggled", (t) => { cfg(t, "c3").useGrouping = true; }],
  ["rows added within a bucket (12 → 99)", (t) => { t.rowCount = 99; }],
  ["config keys in another order", (t) => { const c = cfg(t, "c3"); col(t, "c3").config = Object.fromEntries(Object.entries(c).reverse()); }],
  ["an already-deleted column edited", (t) => { t.columns.push({ id: "cX", name: "Old", type: "text", description: null, isPrimary: false, config: {}, deletedAt: "2026-01-01" }); }],
];
for (const [label, mutate] of mustNotChange) {
  check(label, () => assert.equal(edit(mutate), h0, `hash moved — this edit would cost a regeneration for nothing`));
}

console.log("Display-only list stays display-only:");
for (const key of ["options", "defaultValue", "defaultToday", "defaultChecked", "numberFormat", "currencyCode", "includeTime", "relationTableId"]) {
  check(`"${key}" is not display-only`, () => assert.ok(!DISPLAY_ONLY_CONFIG_KEYS.has(key)));
}

console.log("Wiring:");
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const metadata = read("lib/domain/ai-context/metadata.ts");
const hashFn = metadata.slice(
  metadata.indexOf("export async function computeSourceHash"),
  metadata.indexOf("function leafHashBase")
);
check("computeSourceHash has a data branch that hashes the schema", () => {
  // The exact guard and the hashed return — a weakened condition
  // (`false && …`) or a branch that loads but never returns must fail.
  assert.match(
    hashFn,
    /\n  if \(node\.contentType === "data"\) \{\n[\s\S]{0,400}?const schema = await loadDataSchemaSemantics\(node\.id\);\s*if \(schema !== null\) return stableHash\(\{ \.\.\.base, schema \}\);/
  );
});
check("the loader builds its value with schemaSemantics", () =>
  assert.match(metadata, /return schemaSemantics\(\{/));
const refresh = read("lib/domain/ai-context/context-refresh.ts");
check("the sweep reconciles legacy hashes before comparing", () =>
  assert.match(refresh, /reconcileLegacyDataSourceHash\([\s\S]{0,200}persist: true[\s\S]{0,80}\);\s*if \(node\.meta\.exists && currentHash === storedHash\)/));
check("the read path judges legacy hashes without writing", () =>
  assert.match(metadata, /reconcileLegacyDataSourceHash\([\s\S]{0,160}persist: false/));
check("the digest buckets rows with the shared function", () =>
  assert.match(read("lib/domain/data/server/digest.ts"), /import \{ bucketRowCount \} from "@\/lib\/domain\/data\/schema-semantics"/));

if (failures > 0) {
  console.error(`\ndata:summary-hash:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log(`\n✓ data:summary-hash:check — ${mustChange.length} meaningful edits re-stale, ${mustNotChange.length} display edits don't, wiring intact`);
