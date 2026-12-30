/**
 * The lab journal's stored shape. Client-safe.
 *
 * ⚠ Stored data that fails this schema reads as the EMPTY journal, and the next
 * save overwrites it. Add only optional fields. A change that can't be optional
 * needs a new `version` and a preprocess step that upgrades version 1.
 *
 * Entries are keyed by concept id, which is therefore permanent.
 */

import { z } from "zod";

export const GARDEN_STATUSES = ["growing", "winner", "composted"] as const;
export type GardenStatus = (typeof GARDEN_STATUSES)[number];

const entrySchema = z.object({
  status: z.enum(GARDEN_STATUSES).optional(),
  notes: z.string().max(8000).optional(),
});

export type GardenJournalEntry = z.infer<typeof entrySchema>;

export const gardenJournalSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), entrySchema),
});

export type GardenJournal = z.infer<typeof gardenJournalSchema>;

export const EMPTY_GARDEN_JOURNAL: GardenJournal = { version: 1, entries: {} };
