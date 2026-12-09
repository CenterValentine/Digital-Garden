/**
 * `.env` items — THE server module that decrypts or writes secret values.
 *
 * Nothing else in the garden selects `EnvPayload.ciphertext` or calls
 * `decrypt` on it; `pnpm env:secrets:check` pins the importers of this file to
 * the gateway runners and the `.env` editor's own routes. Every other reader
 * gets names through `loadEnvNames` + `describeEnvForReader`.
 */

import "server-only";
import { prisma } from "@/lib/database/client";
import { decrypt, encrypt } from "@/lib/infrastructure/crypto/encryption";
import { envSearchText, type EnvAccountPin, type EnvSecrets } from "../entries";

/** Names only — safe for any reader. */
export async function loadEnvNames(contentId: string): Promise<string[]> {
  const row = await prisma.envPayload.findUnique({ where: { contentId }, select: { names: true } });
  return row?.names ?? [];
}

/** The decrypted entries of an owner's `.env`, or null (missing, trashed, not theirs). */
export async function openEnvSecrets(contentId: string, ownerId: string): Promise<EnvSecrets | null> {
  const row = await prisma.envPayload.findFirst({
    where: { contentId, content: { ownerId, deletedAt: null, contentType: "env" } },
    select: { ciphertext: true },
  });
  if (!row) return null;
  if (!row.ciphertext) return {};
  const opened = decrypt(row.ciphertext) as { entries?: EnvSecrets };
  return opened.entries ?? {};
}

/** Encrypt and store the entries; the names column and the item's search text (names only) follow. */
export async function sealEnvSecrets(contentId: string, secrets: EnvSecrets): Promise<void> {
  const names = Object.keys(secrets).sort();
  await prisma.$transaction([
    prisma.envPayload.update({ where: { contentId }, data: { ciphertext: encrypt({ entries: secrets }), names } }),
    prisma.contentNode.update({ where: { id: contentId }, data: { searchText: envSearchText(names) } }),
  ]);
}

/** A new, empty `.env` payload (create path). */
export function emptyEnvPayloadCreate(): { ciphertext: string; names: string[] } {
  return { ciphertext: encrypt({ entries: {} }), names: [] };
}

/** Write a probe's result onto one entry, only if the value is still the one probed. */
export async function pinEnvEntry(contentId: string, ownerId: string, name: string, probedValue: string, pin: EnvAccountPin | null): Promise<void> {
  const secrets = await openEnvSecrets(contentId, ownerId);
  const entry = secrets?.[name];
  if (!secrets || !entry || entry.value !== probedValue) return;
  const next = { ...entry };
  if (pin) next.pin = pin;
  else delete next.pin;
  await sealEnvSecrets(contentId, { ...secrets, [name]: next });
}

/** A copy of an owner's `.env` payload for Duplicate: the ciphertext as stored, never decrypted. */
export async function duplicateEnvPayloadCreate(contentId: string, ownerId: string): Promise<{ ciphertext: string; names: string[] }> {
  const row = await prisma.envPayload.findFirst({
    where: { contentId, content: { ownerId } },
    select: { ciphertext: true, names: true },
  });
  return row ? { ciphertext: row.ciphertext, names: row.names } : emptyEnvPayloadCreate();
}
