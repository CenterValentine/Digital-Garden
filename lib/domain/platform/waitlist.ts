import "server-only";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { PLANTING_FOR, type PlantingFor } from "./forms";

/**
 * The thinketh.is early-access waitlist (THINKETH-REBRAND-PLAN.md D3).
 *
 * Stored as one PlatformSetting row (no migration) and appended under a row
 * lock, the same way live-demos keeps its request list. Billing's phase
 * promotes this to a real table and sends the invitations.
 */
export const WAITLIST_KEY = "thinketh.waitlist";
/** A JSON row is not a database; past this, Stripe's real table is overdue. */
export const WAITLIST_MAX_ENTRIES = 5000;

export interface WaitlistEntry {
  email: string;
  name: string;
  plantingFor: PlantingFor;
  note: string;
  /** First request (ISO). */
  at: string;
  /** Latest request, when the same address asked again. */
  updatedAt?: string;
}

export interface WaitlistOutcome {
  /** false when the address was already on the list (its entry was refreshed). */
  isNew: boolean;
  /** false when the list is full and nothing was stored. */
  stored: boolean;
  total: number;
}

export function normalizePlantingFor(value: string): PlantingFor {
  return (PLANTING_FOR as readonly string[]).includes(value) ? (value as PlantingFor) : PLANTING_FOR[0];
}

function readEntries(value: unknown): WaitlistEntry[] {
  if (!value || typeof value !== "object" || !("entries" in value)) return [];
  const entries = (value as { entries: unknown }).entries;
  return Array.isArray(entries) ? (entries as WaitlistEntry[]) : [];
}

/**
 * Merge a request into the list. A repeat address keeps its place in line
 * (the original `at`) and takes the newer details — someone re-submitting is
 * usually correcting their name or adding a note, not asking to queue twice.
 */
export function mergeWaitlistEntry(entries: readonly WaitlistEntry[], incoming: WaitlistEntry): { next: WaitlistEntry[]; isNew: boolean } {
  const index = entries.findIndex((e) => e.email === incoming.email);
  if (index === -1) return { next: [...entries, incoming], isNew: true };
  const existing = entries[index];
  const merged: WaitlistEntry = {
    ...existing,
    name: incoming.name || existing.name,
    plantingFor: incoming.plantingFor,
    note: incoming.note || existing.note,
    updatedAt: incoming.at,
  };
  const next = [...entries];
  next[index] = merged;
  return { next, isNew: false };
}

export async function addToWaitlist(entry: WaitlistEntry): Promise<WaitlistOutcome> {
  return prisma.$transaction(async (tx) => {
    await tx.platformSetting.upsert({
      where: { key: WAITLIST_KEY },
      update: {},
      create: { key: WAITLIST_KEY, value: { entries: [] } as unknown as Prisma.InputJsonValue },
    });
    await tx.$queryRaw`SELECT key FROM "PlatformSetting" WHERE key = ${WAITLIST_KEY} FOR UPDATE`;
    const row = await tx.platformSetting.findUnique({ where: { key: WAITLIST_KEY } });
    const entries = readEntries(row?.value);
    const { next, isNew } = mergeWaitlistEntry(entries, entry);
    if (isNew && next.length > WAITLIST_MAX_ENTRIES) {
      return { isNew, stored: false, total: entries.length };
    }
    await tx.platformSetting.update({
      where: { key: WAITLIST_KEY },
      data: { value: { entries: next } as unknown as Prisma.InputJsonValue },
    });
    return { isNew, stored: true, total: next.length };
  });
}

export async function readWaitlist(): Promise<WaitlistEntry[]> {
  const row = await prisma.platformSetting.findUnique({ where: { key: WAITLIST_KEY } }).catch(() => null);
  return readEntries(row?.value);
}
