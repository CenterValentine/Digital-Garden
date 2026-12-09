/**
 * `.env` items for Live Demos (LIVE-DEMOS-PLAN L4, §15.3, V10, V11).
 *
 * A demo's secrets come from `.env` items INSIDE the demo, then from `.env`
 * items the owner linked in the Live Demo tab (V11). An action names an entry;
 * the value is read here, server-side, at call time, and never returned to a
 * page, a model or an MCP client. The editor sees masked hints only; the one
 * way to see a value is the owner's logged reveal.
 */

import { prisma } from "@/lib/database/client";
import { collectSubtree } from "@/lib/features/trash/subtree";
import { findEnclosingDemo } from "@/lib/domain/content/demo-nesting.server";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { applyEnvEdits, viewEnvEntries, type EnvAccountPin, type EnvEdit, type EnvEntryView } from "@/lib/domain/env/entries";
import { emptyEnvPayloadCreate, openEnvSecrets, pinEnvEntry, sealEnvSecrets } from "@/lib/domain/env/server/secrets";
import { liveKeyVendor, vendorForKey, VENDOR_PROFILES, type VendorId } from "../lib/vendors";
import { probeVendorKey } from "./vendor-probe";
import type { DemoRecord } from "./service";

export interface EnvSource {
  id: string;
  title: string;
  /** Inside the demo, or linked in from outside (V11). */
  linked: boolean;
  names: string[];
}

/** The `.env` items a demo can use: inside first, then the owner's links. */
export async function demoEnvSources(demo: Pick<DemoRecord, "contentId" | "ownerId" | "settings">): Promise<EnvSource[]> {
  const subtree = await collectSubtree(demo.contentId);
  const insideIds = subtree.filter((r) => r.deletedAt === null && r.ownerId === demo.ownerId).map((r) => r.id);
  const linkedIds = demo.settings.linkedEnvIds.filter((id) => !insideIds.includes(id));
  const rows = await prisma.contentNode.findMany({
    where: { id: { in: [...insideIds, ...linkedIds] }, contentType: "env", deletedAt: null, ownerId: demo.ownerId },
    select: { id: true, title: true, envPayload: { select: { names: true } } },
  });
  return rows
    .map((r) => ({ id: r.id, title: r.title, linked: !insideIds.includes(r.id), names: r.envPayload?.names ?? [] }))
    .sort((a, b) => Number(a.linked) - Number(b.linked) || a.title.localeCompare(b.title));
}

/** Which `.env` holds `name`. Two inside the demo with the same name is ambiguous; an inside entry beats a linked one. */
export function findSecretSource(sources: EnvSource[], name: string): { source?: EnvSource; error?: string } {
  const inside = sources.filter((s) => !s.linked && s.names.includes(name));
  if (inside.length > 1) return { error: `${name} is in more than one .env inside the demo (${inside.map((s) => s.title).join(", ")}); keep it in one.` };
  if (inside.length === 1) return { source: inside[0] };
  const linked = sources.find((s) => s.linked && s.names.includes(name));
  if (linked) return { source: linked };
  return {
    error: sources.length
      ? `no entry called ${name} in the demo's .env${sources.some((s) => s.linked) ? " or its linked .env files" : ""}. Ask the owner to add it in the .env editor.`
      : `this demo has no .env yet. Ask the owner to add one (+ New → Code → Environment inside the demo) with ${name}.`,
  };
}

export interface DemoSecret {
  value?: string;
  pin?: EnvAccountPin;
  envId?: string;
  error?: string;
}

/** The value behind `name`, server-side only. */
export async function readDemoSecret(demo: Pick<DemoRecord, "contentId" | "ownerId" | "settings">, name: string): Promise<DemoSecret> {
  const found = findSecretSource(await demoEnvSources(demo), name);
  if (!found.source) return { error: found.error };
  // A linked .env must still be the owner's and must not have moved INTO another demo.
  if (found.source.linked) {
    const enclosing = await findEnclosingDemo(found.source.id);
    if (enclosing && enclosing.id !== demo.contentId) return { error: `the linked .env "${found.source.title}" is now inside another demo; link it again or move it out.` };
  }
  const secrets = await openEnvSecrets(found.source.id, demo.ownerId);
  const entry = secrets?.[name];
  if (!entry) return { error: `${name} has no value yet.` };
  return { value: entry.value, pin: entry.pin, envId: found.source.id };
}

// ── The editor (owner only) ────────────────────────────────────────────────

export async function createEnvItem(userId: string, parentId: string | null, title = ".env"): Promise<{ id: string }> {
  if (parentId) {
    const parent = await prisma.contentNode.findFirst({ where: { id: parentId, ownerId: userId, deletedAt: null }, select: { id: true } });
    if (!parent) throw new Error("Parent folder not found.");
  }
  const clean = title.trim().slice(0, 120) || ".env";
  const node = await prisma.contentNode.create({
    data: {
      ownerId: userId,
      title: clean,
      slug: await generateUniqueSlug(clean.replace(/^\./, "env-"), userId),
      contentType: "env",
      parentId,
      envPayload: { create: emptyEnvPayloadCreate() },
    },
    select: { id: true },
  });
  return node;
}

export interface EnvEditorState {
  id: string;
  title: string;
  entries: EnvEntryView[];
  /** Demos this .env serves: the one it sits in, and demos that link it. */
  usedBy: Array<{ id: string; title: string; linked: boolean }>;
}

export async function envEditorState(userId: string, envId: string): Promise<EnvEditorState | null> {
  const node = await prisma.contentNode.findFirst({ where: { id: envId, ownerId: userId, deletedAt: null, contentType: "env" }, select: { id: true, title: true } });
  if (!node) return null;
  const secrets = (await openEnvSecrets(envId, userId)) ?? {};
  const enclosing = await findEnclosingDemo(envId);
  const linking = await prisma.demoPayload.findMany({
    where: { content: { ownerId: userId, deletedAt: null }, settings: { path: ["linkedEnvIds"], array_contains: [envId] } },
    select: { contentId: true, content: { select: { title: true } } },
  });
  const usedBy = [
    ...(enclosing ? [{ id: enclosing.id, title: enclosing.title ?? "Live Demo", linked: false }] : []),
    ...linking.map((d) => ({ id: d.contentId, title: d.content.title, linked: true })),
  ];
  return { id: node.id, title: node.title, entries: viewEnvEntries(secrets), usedBy };
}

export interface EnvSaveOutcome {
  ok: boolean;
  error?: string;
  /** Per-entry probe results, so the editor can say "test account 1234 (DEVELOPER_TEST)". */
  probes: Array<{ name: string; vendor: VendorId; pin?: EnvAccountPin; error?: string }>;
  state?: EnvEditorState;
}

export async function saveEnvEdits(userId: string, envId: string, edits: EnvEdit[]): Promise<EnvSaveOutcome> {
  const current = await openEnvSecrets(envId, userId);
  if (!current) return { ok: false, error: "This .env wasn't found.", probes: [] };
  // §15.8 layer 1: a live key is refused on save, for every vendor that documents its shapes.
  for (const edit of edits) {
    if (typeof edit.value === "string") {
      const live = liveKeyVendor(edit.value);
      if (live) return { ok: false, error: `${edit.name} is a live ${VENDOR_PROFILES[live].label} key. Live Demos use test keys only.`, probes: [] };
    }
  }
  const applied = applyEnvEdits(current, edits);
  if (!applied.secrets) return { ok: false, error: applied.error, probes: [] };
  await sealEnvSecrets(envId, applied.secrets);

  // Probe the keys we can recognise now; the rest are probed when an action first uses them.
  const probes: EnvSaveOutcome["probes"] = [];
  for (const edit of edits) {
    if (typeof edit.value !== "string" || edit.remove) continue;
    const vendor = vendorForKey(edit.value);
    if (!vendor) continue;
    const result = await probeVendorKey(vendor, edit.value);
    if (result.pin) await pinEnvEntry(envId, userId, edit.name, edit.value, result.pin);
    probes.push({ name: edit.name, vendor, pin: result.pin, error: result.error });
  }
  return { ok: true, probes, state: (await envEditorState(userId, envId)) ?? undefined };
}

/** The owner sees one value, and the reveal is written to the audit log (the name, never the value). */
export async function revealEnvValue(userId: string, envId: string, name: string, request?: Request): Promise<{ value?: string; error?: string }> {
  const secrets = await openEnvSecrets(envId, userId);
  const entry = secrets?.[name];
  if (!entry) return { error: "No such entry." };
  await prisma.auditLog.create({
    data: {
      userId,
      action: "env.reveal",
      targetContentId: envId,
      details: { name },
      ipAddress: request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 45) ?? null,
      userAgent: request?.headers.get("user-agent")?.slice(0, 512) ?? null,
    },
  });
  return { value: entry.value };
}

/** Probe one entry for a vendor (an action switched on, a stale pin). Writes the pin. */
export async function probeEnvEntry(ownerId: string, envId: string, name: string, vendor: VendorId): Promise<{ pin?: EnvAccountPin; error?: string }> {
  const secrets = await openEnvSecrets(envId, ownerId);
  const entry = secrets?.[name];
  if (!entry) return { error: `${name} has no value.` };
  const result = await probeVendorKey(vendor, entry.value);
  if (result.pin) await pinEnvEntry(envId, ownerId, name, entry.value, result.pin);
  return result;
}
