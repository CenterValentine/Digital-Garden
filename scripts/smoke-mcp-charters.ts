/**
 * End-to-end smoke: charters are impossible to overlook over MCP
 * (MCP-CHARTERS-AND-SCHEMA-PLAN §A1–§A3), through a real MCP client.
 *
 *   GARDEN_ORIGIN=http://localhost:3016 GARDEN_MCP_TOKEN=dgmcp_… \
 *   GARDEN_SESSION=<session_token of the SAME user> pnpm mcp:charters:smoke
 *
 * What it proves (each line is an expectation):
 *   read — the default garden_read of a charter OPENS with the banner, says
 *     kind "charter" and carries the compiled charter in BOTH channels:
 *     phases in order, a manifest in MCP's own tools (database with its id
 *     and INGEST mark, a MISSING link), the missing column named with
 *     garden_change_columns, and the MCP preflight; parts ["source"] gives
 *     the raw note under the same banner.
 *   find — search hits and tree entries are flagged and labelled CHARTER ·,
 *     and types ["charter"] lists only charters.
 *   loop — adding the missing column through garden_change_columns makes
 *     the next compiled read resolve it.
 *   sittings — a new quest needs Write files; a rows-only token continues
 *     an existing one by label; counters add on the server, and three
 *     concurrent sittings lose nothing; a token rooted at the charter
 *     reaches the charter's own ledgers (D3) and nothing else beside them.
 *   prompt — the charter prompt renders the same compiled text.
 *
 * Creates its own folder, charter note and database, and deletes them.
 */

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const origin = process.env.GARDEN_ORIGIN ?? "http://localhost:3015";
const url = `${origin}/api/mcp`;
const token = process.env.GARDEN_MCP_TOKEN;
const session = process.env.GARDEN_SESSION;

let failures = 0;
function expect(ok: boolean, message: string): void {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
}
type ToolResult = { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean };
const text = (r: ToolResult) => (r.content ?? []).map((c) => (c.type === "text" ? c.text ?? "" : "")).join("\n");
const structured = (r: ToolResult) => (r.structuredContent ?? {}) as Record<string, unknown>;
const trim = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n)}…` : s);

async function api<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ status: number; json: { success?: boolean; data?: T; error?: { message?: string } } }> {
  const res = await fetch(`${origin}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: `session_token=${session}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as never };
}

type Charter = {
  banner: string;
  phases: Array<{ title: string }>;
  manifest: Array<{ title: string; kind: string; id?: string; inReach: boolean; ingest: boolean }>;
  linkedColumns: string;
  preflight: string;
};

async function main() {
  if (!token || !session) {
    console.error("GARDEN_MCP_TOKEN and GARDEN_SESSION are required");
    process.exit(2);
  }
  const client = new Client({ name: "garden-charters-smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "");
  const dbTitle = `Smoke charter jobs ${stamp}`;
  const charterTitle = `Smoke charter ${stamp}`;
  const created: string[] = [];
  let narrowTokenId: string | null = null;

  try {
    const folder = await api<{ id: string }>("POST", "/api/content/content", { title: `Smoke charter folder ${stamp}`, parentId: null, isFolder: true });
    const folderId = folder.json.data?.id ?? "";
    if (folderId) created.push(folderId);
    const db = await api<{ id: string }>("POST", "/api/content/data", { title: dbTitle, parentId: folderId, columns: [{ name: "Name", type: "text", primary: true }, { name: "Stage", type: "text" }] });
    const dbId = db.json.data?.id ?? "";
    if (dbId) created.unshift(dbId);
    const markdown = [
      "Always cite the listing. Never apply twice to the same company.",
      "",
      `Ingest in full: [[${dbTitle}]]`,
      "",
      `Track each job's stage in [[${dbTitle}#Stage]] and its pay in [[${dbTitle}#Salary]]. See also [[Nowhere at all ${stamp}]].`,
      "",
      "## Gather",
      "",
      "Find new listings since the last sitting.",
      "",
      "## Record",
      "",
      "Write one row per listing.",
    ].join("\n");
    const note = await api<{ id: string }>("POST", "/api/content/content", { title: charterTitle, parentId: folderId, markdown });
    const noteId = note.json.data?.id ?? "";
    if (noteId) created.unshift(noteId);
    const mark = await api("POST", "/api/content/charters/mark", { contentId: noteId, description: "Find and record job listings." });
    expect(!!folderId && !!dbId && !!noteId && mark.status === 200, `set up a folder, a database and a charter (${folder.status}, ${db.status}, ${note.status}, mark ${mark.status})`);

    // ── read ───────────────────────────────────────────────────────────
    const r = await call("garden_read", { id: noteId });
    const t = text(r);
    const c = structured(r).charter as Charter | undefined;
    expect(t.startsWith(`CHARTER — "${charterTitle}"`), `the text OPENS with the banner (${trim(t, 90)})`);
    expect(structured(r).kind === "charter" && !!c && c.banner.startsWith("CHARTER — "), "kind and the compiled charter are in the structured channel");
    expect(typeof structured(r).body === "string" && (structured(r).body as string).includes("## Phase 2 of 2: Record"), "the compiled body is in the structured channel too, phases numbered in order");
    expect(c?.phases.map((p) => p.title).join(",") === "Gather,Record", `phases in order (${c?.phases.map((p) => p.title).join(",")})`);
    const dbEntry = c?.manifest.find((m) => m.title === dbTitle);
    expect(dbEntry?.kind === "database" && dbEntry.id === dbId && dbEntry.ingest === true, "the manifest gives the database's id and marks it INGEST IN FULL");
    expect(c?.manifest.some((m) => m.kind === "missing" && m.title.startsWith("Nowhere at all")) === true, "a link to nothing is marked MISSING");
    expect(/NO column named "Salary"/.test(c?.linkedColumns ?? "") && /garden_change_columns/.test(c?.linkedColumns ?? ""), "the missing column is named, with garden_change_columns as the remedy");
    expect(/column "Stage" \(text\)/.test(c?.linkedColumns ?? "") && /garden_query_rows database:/.test(c?.linkedColumns ?? ""), "the present column is described in MCP's tool names");
    expect(!/query_database|read_content|read_folder_context/.test(t), "no chat-only tool names leak into the MCP read");
    // The compiled BODY ends with it; the read then appends the item's AI-context section.
    const body = String(structured(r).body ?? "");
    expect(t.includes("If no user is present (a scheduled or unattended run)") && !!c?.preflight && body.endsWith(c.preflight), "the MCP preflight closes the compiled charter");

    const src = await call("garden_read", { id: noteId, parts: ["source"] });
    expect(text(src).startsWith(`CHARTER — "${charterTitle}"`) && /SOURCE/.test(text(src)), "parts [source] keeps the banner and says this is the raw note");
    expect(!structured(src).charter && /Find new listings/.test(text(src)) && !/Phase 1 of 2/.test(text(src)), "parts [source] returns the raw note, not the compiled charter");

    // ── find ───────────────────────────────────────────────────────────
    const s = await call("garden_search", { query: charterTitle });
    const hit = ((structured(s).hits as Array<{ id: string; charter?: boolean }>) ?? []).find((h) => h.id === noteId);
    expect(hit?.charter === true && text(s).includes(`CHARTER · "${charterTitle}"`), "the search hit is flagged and labelled CHARTER ·");
    const only = await call("garden_search", { query: "", types: ["charter"], limit: 50 });
    const onlyHits = (structured(only).hits as Array<{ id: string; charter?: boolean }>) ?? [];
    expect(onlyHits.some((h) => h.id === noteId) && onlyHits.every((h) => h.charter === true), `types ["charter"] lists only charters (${onlyHits.length})`);
    const tree = await call("garden_list_tree", { rootId: folderId });
    const entry = ((structured(tree).entries as Array<{ id: string; charter?: boolean }>) ?? []).find((e) => e.id === noteId);
    expect(entry?.charter === true && text(tree).includes(`CHARTER · ${charterTitle}`), "the tree entry is flagged and labelled CHARTER ·");

    // ── loop: fix the missing column, re-read ──────────────────────────
    const add = { database: dbId, add: [{ name: "Salary", type: "number", description: "Advertised yearly pay, from the listing." }] };
    const plan = await call("garden_change_columns", add);
    await call("garden_change_columns", { ...add, mode: "apply", expectSchema: structured(plan).schema });
    const again = structured(await call("garden_read", { id: noteId, parts: ["charter"] })).charter as Charter | undefined;
    expect(!/NO column named "Salary"/.test(again?.linkedColumns ?? "") && /column "Salary" \(number\)/.test(again?.linkedColumns ?? ""), "after the column is added, the compiled charter resolves it");

    // ── sittings (§A4) ─────────────────────────────────────────────────
    // A token ROOTED AT THE CHARTER NOTE, rows only: its ledgers live in the
    // folder beside it, so reaching them proves D3. Minted in memory, never
    // printed, purged below.
    const minted = await api<{ token: string; record: { id: string } }>("POST", "/api/mcp/tokens", {
      name: `smoke sittings ${stamp}`,
      capabilities: ["garden:read", "garden:write-rows"],
      rootIds: [noteId],
    });
    narrowTokenId = minted.json.data?.record.id ?? null;
    const narrow = new Client({ name: "garden-sittings-smoke", version: "1.0.0" });
    await narrow.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${minted.json.data?.token ?? ""}` } } }));
    const ncall = (name: string, args: Record<string, unknown>) => narrow.callTool({ name, arguments: args }) as Promise<ToolResult>;
    try {
      const quest = `Job hunt ${stamp}`;
      const noFiles = await ncall("garden_record_sitting", { charter: noteId, quest, items: 1 });
      expect(noFiles.isError === true && structured(noFiles).missingCapability === "garden:write-files", `a NEW quest without Write files is refused, naming the grant (${trim(text(noFiles), 140)})`);

      const s1 = await call("garden_record_sitting", { charter: charterTitle, quest, items: 3, tokens: 100, objective: "Find and record new listings." });
      const t1 = structured(s1).totals as Record<string, number> | undefined;
      expect(!s1.isError && structured(s1).continued === false && t1?.Sittings === 1 && t1?.Items === 3 && t1?.Tokens === 100, `the first sitting starts the quest (${trim(text(s1), 160)})`);
      const ledgerId = String(structured(s1).questLedgerId ?? "");

      const s2 = await ncall("garden_record_sitting", { charter: noteId, quest: quest.toUpperCase(), items: 2 });
      const t2 = structured(s2).totals as Record<string, number> | undefined;
      expect(!s2.isError && structured(s2).continued === true && t2?.Sittings === 2 && t2?.Items === 5 && t2?.Tokens === 100, `a rows-only token CONTINUES the quest by label, case-insensitively (${trim(text(s2), 160)})`);

      // Counters are added under compare-and-set: three runs closing at once lose nothing.
      await Promise.all([1, 2, 3].map(() => ncall("garden_record_sitting", { charter: noteId, quest, items: 1 })));
      const s3 = await ncall("garden_record_sitting", { charter: noteId, quest, items: 0 });
      const t3 = structured(s3).totals as Record<string, number> | undefined;
      expect(t3?.Items === 8 && t3?.Sittings === 6, `three concurrent sittings lose nothing (Items ${t3?.Items}/8, Sittings ${t3?.Sittings}/6)`);

      // The new-quest race: three runs START the same never-seen quest at once.
      const race = `Race ${stamp}`;
      const starts = await Promise.all([1, 2, 3].map(() => call("garden_record_sitting", { charter: noteId, quest: race, items: 1 })));
      const ledgers = new Set(starts.map((r) => String(structured(r).questLedgerId ?? "")));
      const createdCount = starts.filter((r) => structured(r).continued === false).length;
      const after = await call("garden_record_sitting", { charter: noteId, quest: race, items: 0 });
      const ta = structured(after).totals as Record<string, number> | undefined;
      expect(
        starts.every((r) => !r.isError) && ledgers.size === 1 && createdCount === 1 && ta?.Sittings === 4 && ta?.Items === 3,
        `three simultaneous first sittings make ONE quest and ONE ledger (ledgers ${ledgers.size}, started ${createdCount}, Sittings ${ta?.Sittings}/4, Items ${ta?.Items}/3)`
      );

      // D3: the quest ledger lives outside the token's root (the charter note), yet it is in reach.
      const ins = await ncall("garden_insert_rows", { database: ledgerId, rows: [{}] });
      const read = await ncall("garden_read", { id: ledgerId, parts: [] });
      expect(!read.isError && !/outside this token's reach/.test(text(ins)), `a charter-rooted token reaches the charter's own quest ledger (${trim(text(ins), 120)})`);
      const outside = await ncall("garden_read", { id: dbId, parts: [] });
      expect(outside.isError === true, "…but not the user's other database beside it");
    } finally {
      await narrow.close();
    }

    // ── prompt ─────────────────────────────────────────────────────────
    const prompt = await client.getPrompt({ name: "charter", arguments: { charter: noteId } });
    const promptText = (prompt.messages[0]?.content as { text?: string }).text ?? "";
    expect(promptText.startsWith(`CHARTER — "${charterTitle}"`) && promptText.includes("## Phase 1 of 2: Gather"), "the charter prompt renders the same compiled text");
  } finally {
    if (narrowTokenId) {
      const revoked = await api("DELETE", `/api/mcp/tokens/${narrowTokenId}?purge=true`);
      console.log(`cleanup: purged the rooted smoke token (${revoked.status})`);
    }
    // The master and quest ledgers live in the smoke folder, deleted last below.
    for (const id of created) {
      const del = await api("DELETE", `/api/content/content/${id}`);
      console.log(`cleanup: deleted ${id} (${del.status})`);
    }
    await client.close();
  }

  if (failures > 0) {
    console.error(`\nmcp charters smoke: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("mcp charters smoke: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
