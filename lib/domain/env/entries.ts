/**
 * `.env` items (ContentType "env", LIVE-DEMOS-PLAN L4 §15.3) — the client-safe half.
 *
 * A `.env` holds secrets a Live Demo's gateway uses server-side (a HubSpot
 * token, a Stripe test key, a webhook signing secret). Values are encrypted at
 * rest and NEVER leave the server: every reader — search, AI reads, MCP, the
 * tree, export, share — sees entry NAMES only, through `describeEnvForReader`.
 * Decrypting happens in exactly one module, `server/secrets.ts`, and
 * `pnpm env:secrets:check` pins who may import it.
 */

/** A name a page or an action may refer to: shell-style, ≤ 64 chars. */
export const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const ENV_MAX_ENTRIES = 100;
export const ENV_MAX_VALUE_CHARS = 8_192;

/** What a vendor probe learned about the account a key belongs to (§15.8). */
export interface EnvAccountPin {
  vendor: string;
  accountId: string;
  kind: "test" | "sandbox" | "production" | "unknown";
  /** A human label from the probe (portal name, workspace name), if any. */
  label?: string;
  checkedAt: string;
}

/** One entry. `type` leaves room for L4b's `oauth` entries. */
export interface EnvEntry {
  type: "value";
  value: string;
  pin?: EnvAccountPin;
  updatedAt: string;
}

export type EnvSecrets = Record<string, EnvEntry>;

/** What the editor and the Live Demo tab may see of an entry: never the value. */
export interface EnvEntryView {
  name: string;
  type: EnvEntry["type"];
  /** A masked hint ("••••1a2b") so the owner can tell keys apart; never more than 4 chars. */
  hint: string;
  pin?: EnvAccountPin;
  updatedAt: string;
}

export function isEnvName(name: string): boolean {
  return ENV_NAME_PATTERN.test(name);
}

/** The last four characters, masked — enough to tell two keys apart, never enough to use one. */
export function envValueHint(value: string): string {
  if (value.length <= 8) return "••••";
  return `••••${value.slice(-4)}`;
}

export function viewEnvEntries(secrets: EnvSecrets): EnvEntryView[] {
  return Object.keys(secrets)
    .sort()
    .map((name) => {
      const entry = secrets[name];
      return { name, type: entry.type, hint: envValueHint(entry.value), pin: entry.pin, updatedAt: entry.updatedAt };
    });
}

/**
 * THE reader-facing text of a `.env` (AI reads, MCP, search previews): names
 * only. Every egress seam calls this; none of them ever sees a value.
 */
export function describeEnvForReader(names: readonly string[]): string {
  const list = [...names].sort();
  return [
    `This is an environment file (.env) with ${list.length} ${list.length === 1 ? "entry" : "entries"}${list.length ? `: ${list.join(", ")}` : ""}.`,
    "Values never leave the garden: they are used server-side by a Live Demo's actions, and only the owner can see or change them, in the .env editor.",
  ].join("\n");
}

/** The searchable text of a `.env`: its names. */
export function envSearchText(names: readonly string[]): string {
  return [...names].sort().join(" ");
}

export interface EnvEdit {
  name: string;
  /** New value; omitted = keep the stored one (the editor never has it). */
  value?: string;
  /** Rename from this name (value kept). */
  renameFrom?: string;
  remove?: boolean;
}

/**
 * Apply editor edits to the stored entries. Pure, so the gate can pin it.
 * A value is only ever written, never read back to the client.
 */
export function applyEnvEdits(current: EnvSecrets, edits: EnvEdit[], now: Date = new Date()): { secrets?: EnvSecrets; error?: string } {
  const next: EnvSecrets = { ...current };
  for (const edit of edits) {
    const name = edit.name?.trim() ?? "";
    if (edit.remove) {
      delete next[name];
      continue;
    }
    if (!isEnvName(name)) return { error: `"${name}" isn't a valid name: letters, digits and _, starting with a letter or _, at most 64 characters.` };
    if (edit.renameFrom && edit.renameFrom !== name) {
      const from = next[edit.renameFrom];
      if (!from) return { error: `There is no entry called ${edit.renameFrom} to rename.` };
      if (next[name]) return { error: `There is already an entry called ${name}.` };
      delete next[edit.renameFrom];
      next[name] = from;
    }
    if (edit.value !== undefined) {
      if (typeof edit.value !== "string") return { error: `${name}: the value must be text.` };
      if (edit.value.length > ENV_MAX_VALUE_CHARS) return { error: `${name} is longer than ${ENV_MAX_VALUE_CHARS} characters.` };
      const prior = next[name];
      // A changed value loses its account pin: the probe must see the new key (§15.8).
      next[name] = { type: "value", value: edit.value, updatedAt: now.toISOString(), ...(prior && prior.value === edit.value && prior.pin ? { pin: prior.pin } : {}) };
    } else if (!next[name]) {
      return { error: `${name} needs a value.` };
    }
  }
  if (Object.keys(next).length > ENV_MAX_ENTRIES) return { error: `A .env holds at most ${ENV_MAX_ENTRIES} entries.` };
  return { secrets: next };
}
