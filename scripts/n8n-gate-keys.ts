/**
 * `pnpm n8n:gate:keys [dir]` — makes every key the n8n gate needs, one file per
 * value, so each goes into Vercel / Wrangler with `< file` and never through a
 * terminal, clipboard or chat. Prints file NAMES only. Refuses to overwrite.
 *
 *   <dir>/garden/   → Vercel env (the garden)
 *   <dir>/worker/   → wrangler secret put (the gate Worker)
 *
 * Runbook: docs/notes-feature/infrastructure/N8N-GATE-SETUP.md
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { exportJWK, generateKeyPair } from "jose";

async function main() {
  const dir = resolve(process.argv[2] ?? ".local/n8n-gate-keys");
  if (existsSync(dir)) {
    console.error(`${dir} already exists; move it away first (keys are never overwritten).`);
    process.exit(1);
  }
  const garden = join(dir, "garden");
  const worker = join(dir, "worker");
  mkdirSync(garden, { recursive: true, mode: 0o700 });
  mkdirSync(worker, { recursive: true, mode: 0o700 });

  const kid = `t${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(3).toString("hex")}`;
  const sign = await generateKeyPair("ES256", { extractable: true });
  const enc = await generateKeyPair("ECDH-ES", { crv: "P-256", extractable: true });
  const signPrivate = await exportJWK(sign.privateKey);
  const signPublic = await exportJWK(sign.publicKey);
  const encPrivate = await exportJWK(enc.privateKey);
  const encPublic = await exportJWK(enc.publicKey);
  const gateHeader = randomBytes(32).toString("base64url");

  const files: Array<[string, string]> = [
    [join(garden, "N8N_TICKET_SIGNING_KEY"), JSON.stringify(signPrivate)],
    [join(garden, "N8N_TICKET_KID"), kid],
    [join(garden, "N8N_WORKER_ENC_PUBLIC_KEY"), JSON.stringify(encPublic)],
    [join(garden, "N8N_GARDEN_GATE_SECRET"), gateHeader],
    [join(garden, "N8N_SECRETS_KEYS"), `v1:${randomBytes(32).toString("hex")}`],
    [join(worker, "TICKET_KID"), kid],
    [join(worker, "TICKET_PUBLIC_JWK"), JSON.stringify(signPublic)],
    [join(worker, "ENC_PRIVATE_JWK"), JSON.stringify(encPrivate)],
    [join(worker, "GATE_COOKIE_SECRET"), randomBytes(32).toString("base64url")],
    [join(worker, "GARDEN_GATE_SECRET"), gateHeader],
  ];
  for (const [path, value] of files) writeFileSync(path, value, { mode: 0o600 });

  console.log(`Wrote ${files.length} files under ${dir} (values not shown):`);
  for (const [path] of files) console.log(`  ${path.slice(dir.length + 1)}`);
  console.log("\nNext: docs/notes-feature/infrastructure/N8N-GATE-SETUP.md, deploy-day steps.");
}

void main();
