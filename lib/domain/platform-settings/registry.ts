/**
 * Instance-wide switches the owner sets in the admin panel.
 *
 * Every setting is declared here once, with its code default and its schema.
 * A missing PlatformSetting row means the default, so a new setting needs no
 * migration and no backfill. Values that fail the schema also read as the
 * default (a bad row can never switch a paid feature ON).
 *
 * Client-safe: no Prisma. The server reads/writes in ./service.ts.
 */

import { z } from "zod";
import { EMPTY_GARDEN_JOURNAL, gardenJournalSchema, type GardenJournal } from "@/extensions/garden/journal";

interface PlatformSettingSpec<T> {
  label: string;
  description: string;
  /** Admin panel section the setting appears in. */
  section: "live-demos" | "thinketh" | "chat-provenance" | "garden";
  schema: z.ZodType<T>;
  defaultValue: T;
}

function spec<T>(s: PlatformSettingSpec<T>): PlatformSettingSpec<T> {
  return s;
}

export const PLATFORM_SETTINGS = {
  "liveDemos.sandboxRender": spec({
    label: "Render demo screenshots in Vercel Sandbox",
    description:
      "garden_demo_render opens the draft in a short-lived Vercel Sandbox browser when no render service (DEMO_RENDER_URL) answers. Paid per use, inside the monthly sandbox wall.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: false,
  }),
  "liveDemos.sandboxWorkspace": spec({
    label: "Cloud workspaces for Live Demos (Vercel Sandbox)",
    description:
      "garden_demo_run runs a toolchain demo's commands (npm install, build, dev server) in a per-demo Vercel Sandbox when the AI has no desktop to work on — a phone chat. Paid per use, inside the same monthly sandbox wall; sessions pause after 5 idle minutes.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: false,
  }),
  // Kill switches for Live Demo outbound calls (LIVE-DEMOS-PLAN §15.8). ON by
  // default: these spend the owner's own TEST accounts, not DG money, and the
  // per-demo / per-account caps still apply. Off = every demo's calls to that
  // vendor answer 503 on the next request.
  "liveDemos.vendor.stripe": spec({
    label: "Live Demos may call Stripe (test mode)",
    description: "Demo actions with \"profile\": \"stripe\". Test-mode keys only; live keys are refused on save and on every call.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: true,
  }),
  "liveDemos.vendor.hubspot": spec({
    label: "Live Demos may call HubSpot (test accounts)",
    description: "Demo actions with \"profile\": \"hubspot\". Developer test accounts and sandboxes only, or accounts you list under Test accounts.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: true,
  }),
  "liveDemos.vendor.intercom": spec({
    label: "Live Demos may call Intercom (listed workspaces)",
    description: "Demo actions with \"profile\": \"intercom\". Intercom can't tell a test workspace from a real one, so only workspaces you list under Test accounts are called.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: true,
  }),
  "liveDemos.emailActions": spec({
    label: "Live Demos may send email",
    description: "Demo actions with \"kind\": \"email\" send through Resend from the notifications domain, within each demo's daily cap. Off = they answer 503.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: true,
  }),
  // Live Demos L5 (§7). OFF by default like the other paid switches: a demo
  // assistant spends the owner's own AI connection on strangers' messages.
  "liveDemos.assistant": spec({
    label: "Demo assistants may answer visitors (AI)",
    description:
      "Demo actions with \"kind\": \"ai\" answer through your Live Demo Assistant model (Settings → AI → Feature Routing). Each demo has its own daily budget; the global one below caps them all. Off = assistants answer that they're resting.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: false,
  }),
  "liveDemos.assistantDailyUsd": spec({
    label: "Daily budget for all demo assistants (USD)",
    description: "Every demo assistant together stops answering for the rest of the UTC day once this much is spent.",
    section: "live-demos",
    schema: z.number().min(0).max(50),
    defaultValue: 2,
  }),
  // thinketh.is (THINKETH-REBRAND-PLAN.md D2): OFF = the early-access waitlist
  // until Stripe billing ships; that phase turns it on.
  "thinketh.livePricing": spec({
    label: "Live pricing on thinketh.is",
    description:
      "On: the Pricing page shows the plans and the nav says Pricing / Sign up. Off: it collects early-access requests (listed below) and the nav says Early access / Request access.",
    section: "thinketh",
    schema: z.boolean(),
    defaultValue: false,
  }),
  // Chat provenance (CHAT-PROVENANCE-PLAN D28): the chip and toolbar mark that lead
  // back to the chat that wrote a note. OFF at launch. This hides only what the owner
  // SEES: the server keeps recording which chat wrote each note while it is off, so
  // notes written before launch already have their link the day it is turned on.
  "chatProvenance.show": spec({
    label: "Show where an AI-written note came from",
    description:
      "A small chip under the note title returns to the chat that wrote it, or to the last chat that had it open. Every chat is listed under Links. Only you see it. It never appears in shared, published or exported content. The garden keeps recording which chat wrote each note while this is off, so notes written before you turn it on already have their link.",
    section: "chat-provenance",
    schema: z.boolean(),
    defaultValue: false,
  }),
  // Garden lab (GARDEN-CANVAS-PLAN.md §5): an unfinished prototype behind the top bar.
  // "owner" (default) = nobody else gets the click area, the screen or its code.
  "garden.access": spec<"owner" | "everyone">({
    label: "Who can open the garden",
    description: "The garden lab drops down from the top bar of the workspace. Only you until you say otherwise.",
    section: "garden",
    schema: z.enum(["owner", "everyone"]),
    defaultValue: "owner",
  }),
  // Written from the lab panel. A value that fails its schema reads as EMPTY and the
  // next save would overwrite it, so only ever add optional fields (see journal.ts).
  "garden.journal": spec<GardenJournal>({
    label: "Garden lab journal",
    description: "Your status and notes for each garden idea.",
    section: "garden",
    schema: gardenJournalSchema,
    defaultValue: EMPTY_GARDEN_JOURNAL,
  }),
} as const;

export type PlatformSettingKey = keyof typeof PLATFORM_SETTINGS;
export type PlatformSettingValue<K extends PlatformSettingKey> =
  (typeof PLATFORM_SETTINGS)[K]["defaultValue"];

export function isPlatformSettingKey(key: string): key is PlatformSettingKey {
  return Object.prototype.hasOwnProperty.call(PLATFORM_SETTINGS, key);
}

/** The stored value if it passes the schema, else the default. */
export function resolvePlatformSetting<K extends PlatformSettingKey>(
  key: K,
  stored: unknown,
): PlatformSettingValue<K> {
  const s = PLATFORM_SETTINGS[key];
  if (stored === undefined || stored === null) return s.defaultValue as PlatformSettingValue<K>;
  const parsed = (s.schema as z.ZodType<unknown>).safeParse(stored);
  return (parsed.success ? parsed.data : s.defaultValue) as PlatformSettingValue<K>;
}
