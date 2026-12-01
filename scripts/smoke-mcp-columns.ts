/**
 * End-to-end smoke for `garden_change_columns` (MCP-CHARTERS-AND-SCHEMA-PLAN
 * §B4–§B6), through a real MCP client and the app's own grid routes.
 *
 *   GARDEN_ORIGIN=http://localhost:3016 GARDEN_MCP_TOKEN=dgmcp_… \
 *   GARDEN_MCP_TOKEN_NOSCHEMA=dgmcp_… GARDEN_SESSION=<session_token of the SAME user> \
 *   pnpm mcp:columns:smoke
 *
 * What it proves (each line is an expectation):
 *   grant — a token without garden:write-schema is refused, naming it.
 *   plan — writes nothing; present columns are already_present (a retype
 *     request among them); a refused change makes the plan unapplicable;
 *     its fingerprint is the one garden_read reports.
 *   apply — refused without expectSchema; refused (stale, nothing written,
 *     fresh plan returned) after a grid RENAME; NOT refused after a grid
 *     description edit (descriptions are outside the fingerprint); applies
 *     adds + a move of a just-added column + describe + options, and the
 *     result is the re-read schema; a second identical apply changes nothing.
 *   relations — a relation add mints its backlink on the target, and a
 *     lookup through it in the same call resolves.
 *
 * Creates its own two databases and deletes them at the end.
 */

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const origin = process.env.GARDEN_ORIGIN ?? "http://localhost:3015";
const url = `${origin}/api/mcp`;
const token = process.env.GARDEN_MCP_TOKEN;
const tokenNoSchema = process.env.GARDEN_MCP_TOKEN_NOSCHEMA;
const session = process.env.GARDEN_SESSION;

let failures = 0;
function expect(ok: boolean, message: string): void {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
}
type ToolResult = { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean };
function text(result: ToolResult): string {
  return (result.content ?? []).map((c) => (c.type === "text" ? c.text ?? "" : "")).join("\n");
}
function structured(result: ToolResult): Record<string, unknown> {
  return (result.structuredContent ?? {}) as Record<string, unknown>;
}
function trim(s: string, n = 300): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
type Change = { kind: string; column: string; status?: string; outcome?: string; detail: string };

async function api<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ status: number; json: { success?: boolean; data?: T; error?: { message?: string } } }> {
  const res = await fetch(`${origin}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: `session_token=${session}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as never };
}

async function connect(bearer: string): Promise<Client> {
  const client = new Client({ name: "garden-columns-smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } }));
  return client;
}

type Col = { id: string; name: string; type: string; description: string | null; position: string; deletedAt?: string | null; config?: { options?: Array<{ label: string }> } };

async function main() {
  if (!token || !tokenNoSchema || !session) {
    console.error("GARDEN_MCP_TOKEN, GARDEN_MCP_TOKEN_NOSCHEMA and GARDEN_SESSION are required");
    process.exit(2);
  }
  const client = await connect(token);
  const narrow = await connect(tokenNoSchema);
  const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const stamp = new Date().toISOString().slice(11, 19);

  const jobs = await api<{ id: string }>("POST", "/api/content/data", {
    title: `Smoke jobs ${stamp}`,
    columns: [
      { name: "Name", type: "text", primary: true },
      { name: "Rank", type: "number" },
      { name: "Stage", type: "select" },
    ],
  });
  const companies = await api<{ id: string }>("POST", "/api/content/data", {
    title: `Smoke companies ${stamp}`,
    columns: [
      { name: "Company", type: "text", primary: true },
      { name: "Size", type: "number" },
    ],
  });
  expect(Boolean(jobs.json.data?.id && companies.json.data?.id), `created two smoke databases (${jobs.status}, ${companies.status})`);
  const dbId = jobs.json.data!.id;
  const coId = companies.json.data!.id;
  const cols = async (id: string): Promise<Col[]> => {
    const t = await api<{ table: { columns: Col[] } }>("GET", `/api/content/data/${id}`);
    return (t.json.data?.table.columns ?? []).filter((c) => !c.deletedAt).sort((a, b) => (a.position < b.position ? -1 : 1));
  };

  try {
    // ── grant ──────────────────────────────────────────────────────────
    const denied = (await narrow.callTool({ name: "garden_change_columns", arguments: { database: dbId, add: [{ name: "X", type: "text", description: "Should never be written." }] } })) as ToolResult;
    expect(denied.isError === true && structured(denied).missingCapability === "garden:write-schema", `no write-schema grant → refused naming it (${trim(text(denied), 120)})`);

    // ── fingerprint on read ────────────────────────────────────────────
    const read = await call("garden_read", { id: dbId, parts: ["body"] });
    const readSchema = (structured(read).database as { schema?: string } | undefined)?.schema ?? "";
    expect(/^sch_[0-9a-f]{16}$/.test(readSchema) && text(read).includes(readSchema), `garden_read reports the fingerprint in both channels (${readSchema})`);

    // ── plan ───────────────────────────────────────────────────────────
    const wanted = {
      database: dbId,
      add: [
        { name: "rank", type: "text", description: "A retype request: Rank exists as a number." },
        { name: "Salary", type: "number", description: "Advertised yearly salary, from the listing." },
        { name: "Remote", type: "checkbox", description: "Whether the role is fully remote." },
      ],
      move: [{ column: "Salary", after: "Name" }],
      describe: [{ column: "Name", description: "The job title as listed." }],
      options: [{ column: "Stage", add: [{ label: "Applied", color: "blue" }, { label: "Interview" }] }],
    };
    const before = await cols(dbId);
    const plan = await call("garden_change_columns", wanted);
    const planChanges = (structured(plan).changes as Change[]) ?? [];
    const statusOf = (kind: string, column: string) => planChanges.find((c) => c.kind === kind && c.column.toLowerCase() === column.toLowerCase())?.status;
    expect(!plan.isError && structured(plan).applicable === true, `plan is applicable (${trim(text(plan), 200)})`);
    expect(structured(plan).schema === readSchema, "plan's fingerprint is the one garden_read gave");
    expect(statusOf("add", "rank") === "already_present" && /exists as number/.test(planChanges.find((c) => c.column.toLowerCase() === "rank")?.detail ?? ""), "a retype request is already_present, naming the real type");
    expect(statusOf("add", "Salary") === "will_apply" && statusOf("move", "Salary") === "will_apply", "a new column and its placement both plan as will_apply");
    expect((await cols(dbId)).length === before.length, "plan wrote nothing");

    const bad = await call("garden_change_columns", { database: dbId, add: [{ name: "Priority", type: "select", description: "How urgent the application is." }] });
    expect(structured(bad).applicable === false, "a select with no options makes the plan unapplicable");

    // ── apply guards ───────────────────────────────────────────────────
    const noExpect = await call("garden_change_columns", { ...wanted, mode: "apply" });
    expect(noExpect.isError === true && /expectSchema/.test(text(noExpect)), "apply without expectSchema is refused");

    // A grid DESCRIPTION edit is outside the fingerprint: it must not stale the plan…
    const rank = before.find((c) => c.name === "Rank")!;
    await api("PATCH", `/api/content/data/${dbId}/columns`, { columnId: rank.id, description: "Edited in the grid meanwhile." });
    const replan = await call("garden_change_columns", wanted);
    expect(structured(replan).schema === readSchema, "a grid description edit leaves the fingerprint alone");

    // …a grid RENAME is inside it: apply refuses, writes nothing, returns a fresh plan.
    await api("PATCH", `/api/content/data/${dbId}/columns`, { columnId: rank.id, name: "Ranking" });
    const stale = await call("garden_change_columns", { ...wanted, mode: "apply", expectSchema: readSchema });
    expect(stale.isError === true && structured(stale).stale === true && structured(stale).schema !== readSchema, `apply after a grid rename is refused as stale (${trim(text(stale), 160)})`);
    expect(!(await cols(dbId)).some((c) => c.name === "Salary"), "the stale apply wrote nothing");
    const freshRankStatus = ((structured(stale).changes as Change[]) ?? []).find((c) => c.column.toLowerCase() === "rank")?.status;
    expect(freshRankStatus === "will_apply", "the fresh plan sees Rank is gone (renamed), so a text 'rank' would now be added");

    // ── apply ──────────────────────────────────────────────────────────
    const ask = { ...wanted, add: wanted.add.filter((a) => a.name !== "rank") };
    const plan2 = await call("garden_change_columns", ask);
    const applied = await call("garden_change_columns", { ...ask, mode: "apply", expectSchema: structured(plan2).schema });
    const outcomes = (structured(applied).outcomes as Change[]) ?? [];
    expect(!applied.isError && structured(applied).failed === 0 && Number(structured(applied).applied) === 5, `apply: 5 applied, 0 failed (${trim(text(applied), 400)})`);
    expect(outcomes.every((o) => o.outcome === "applied"), "every outcome is applied, read back from the database");
    const after = await cols(dbId);
    const idx = (n: string) => after.findIndex((c) => c.name === n);
    expect(idx("Salary") === idx("Name") + 1, `Salary was added AND placed after Name in one call (order: ${after.map((c) => c.name).join(", ")})`);
    expect(after.find((c) => c.name === "Name")?.description === "The job title as listed.", "Name's description was overwritten");
    expect((after.find((c) => c.name === "Stage")?.config?.options ?? []).map((o) => o.label).join(",") === "Applied,Interview", "Stage gained its options");
    expect(text(applied).includes("re-read from the database") && structured(applied).schema !== structured(plan2).schema, "the result is the re-read schema with a new fingerprint");

    const again = await call("garden_change_columns", { ...ask, mode: "apply", expectSchema: structured(applied).schema });
    expect(!again.isError && /Nothing to change/.test(text(again)), `a second identical apply changes nothing (${trim(text(again), 120)})`);

    // ── relations ──────────────────────────────────────────────────────
    const rel = {
      database: dbId,
      add: [
        { name: "Employer", type: "relation", target: `Smoke companies ${stamp}`, backlinkName: "Jobs", description: "The company offering this job." },
        { name: "Employer size", type: "lookup", through: "Employer", column: "Size", description: "Headcount, read from the employer." },
      ],
    };
    const relPlan = await call("garden_change_columns", rel);
    const relApply = await call("garden_change_columns", { ...rel, mode: "apply", expectSchema: structured(relPlan).schema });
    expect(!relApply.isError && structured(relApply).applied === 2, `relation + lookup through it applied (${trim(text(relApply), 200)})`);
    expect((await cols(coId)).some((c) => c.name === "Jobs" && c.type === "relation"), "the relation minted its backlink on the target");
  } finally {
    for (const id of [dbId, coId]) {
      const del = await api("DELETE", `/api/content/content/${id}`);
      console.log(`cleanup: deleted ${id} (${del.status})`);
    }
    await client.close();
    await narrow.close();
  }

  if (failures > 0) {
    console.error(`\nmcp columns smoke: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("mcp columns smoke: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
