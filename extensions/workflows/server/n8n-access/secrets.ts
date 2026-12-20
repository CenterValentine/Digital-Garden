/**
 * Encryption for each user's garden-held n8n secrets (their n8n password and
 * API key), stored in `N8nAccount.secretsEnc`.
 *
 * Deliberately separate from `lib/infrastructure/crypto/encryption.ts`
 * (STORAGE_ENCRYPTION_KEY): a leak of one key must not open the other's data.
 *
 * Keyring: `N8N_SECRETS_KEYS="v2:<64 hex>,v1:<64 hex>"`. The FIRST entry encrypts;
 * every entry decrypts. Rotation = put a new key first, run
 * `reencryptIfStale` over the rows (account.ts does it on each use), then drop
 * the old key once no row names it.
 *
 * Each ciphertext is bound to its owner with AES-GCM additional data
 * (`n8n-account:<userId>`), so a row's secrets copied onto another user's row
 * fail to decrypt instead of signing that user into the wrong n8n account.
 */
import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // GCM's native nonce size
const KEY_BYTES = 32;
const KEY_ID = /^v[0-9]{1,4}$/;

export interface N8nAccountSecrets {
  password: string;
  apiKey: string;
}

export interface SealedSecrets {
  /** `<keyId>.<iv>.<tag>.<ciphertext>`, base64url parts. */
  sealed: string;
  keyId: string;
}

interface Keyring {
  currentId: string;
  keys: Map<string, Buffer>;
}

let cached: { raw: string; ring: Keyring } | null = null;

function keyring(): Keyring {
  const raw = process.env.N8N_SECRETS_KEYS ?? "";
  if (cached && cached.raw === raw) return cached.ring;
  if (!raw.trim()) throw new Error("N8N_SECRETS_KEYS is not set");

  const keys = new Map<string, Buffer>();
  let currentId = "";
  for (const entry of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const sep = entry.indexOf(":");
    const id = entry.slice(0, sep);
    const key = Buffer.from(entry.slice(sep + 1), "hex");
    if (sep < 1 || !KEY_ID.test(id)) throw new Error("N8N_SECRETS_KEYS: each entry must be v<N>:<hex>");
    if (key.length !== KEY_BYTES) throw new Error(`N8N_SECRETS_KEYS: key ${id} must be ${KEY_BYTES} bytes of hex`);
    if (keys.has(id)) throw new Error(`N8N_SECRETS_KEYS: key id ${id} appears twice`);
    keys.set(id, key);
    if (!currentId) currentId = id;
  }
  const ring = { currentId, keys };
  cached = { raw, ring };
  return ring;
}

function aad(userId: string): Buffer {
  return Buffer.from(`n8n-account:${userId}`, "utf8");
}

export function sealN8nSecrets(userId: string, secrets: N8nAccountSecrets): SealedSecrets {
  if (!userId) throw new Error("sealN8nSecrets: userId required");
  const ring = keyring();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, ring.keys.get(ring.currentId), iv);
  cipher.setAAD(aad(userId));
  const plaintext = JSON.stringify({ password: secrets.password, apiKey: secrets.apiKey });
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const sealed = [ring.currentId, iv, tag, ct]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
  return { sealed, keyId: ring.currentId };
}

export function openN8nSecrets(userId: string, sealed: string): N8nAccountSecrets {
  const parts = sealed.split(".");
  if (parts.length !== 4) throw new Error("n8n secrets: malformed ciphertext");
  const [keyId, ivB64, tagB64, ctB64] = parts;
  const key = keyring().keys.get(keyId);
  if (!key) throw new Error(`n8n secrets: key ${keyId} is not in N8N_SECRETS_KEYS`);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, "base64url"));
  decipher.setAAD(aad(userId));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const json = Buffer.concat([
    decipher.update(Buffer.from(ctB64, "base64url")),
    decipher.final(), // throws on a wrong key, a tampered byte or a different userId
  ]).toString("utf8");
  const parsed = JSON.parse(json) as Partial<N8nAccountSecrets>;
  if (typeof parsed.password !== "string" || typeof parsed.apiKey !== "string") {
    throw new Error("n8n secrets: unexpected payload");
  }
  return { password: parsed.password, apiKey: parsed.apiKey };
}

/** The key id a sealed value names, without decrypting it. */
export function sealedKeyId(sealed: string): string {
  return sealed.split(".")[0] ?? "";
}

/** True when the value was sealed under an older key than the current one. */
export function needsReseal(sealed: string): boolean {
  return sealedKeyId(sealed) !== keyring().currentId;
}

/** A random password n8n accepts: 8–64 chars with a digit and an uppercase letter. */
export function generateN8nPassword(): string {
  // 32 base64url chars ≈ 192 bits; the suffix guarantees n8n's character rules.
  return `${crypto.randomBytes(24).toString("base64url")}A7`;
}
