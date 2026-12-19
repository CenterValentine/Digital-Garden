import "server-only";

import { logger } from "@/lib/core/logger";
import { PROBE_ENV_FLAG, summarizeProbe } from "./chat-provenance-probe-pure";

/**
 * P4-0 probe, effectful half (CHAT-PROVENANCE-PLAN). OFF unless
 * `CHAT_PROVENANCE_PROBE=1`. When on, every JSON-RPC request to `/api/mcp`
 * emits one `mcp:probe` log line from `summarizeProbe` (key names, value kinds,
 * 6-character hash prefixes — see the pure file for what is never recorded).
 *
 * Reading the output:
 *   - dev:  the dev server's terminal (pretty), and `pnpm trace:view`.
 *   - prod: Vercel runtime logs, one JSON line each — filter on `mcp:probe`.
 *
 * It must never affect the request: it works on a CLONE of the body, runs
 * detached, and swallows its own errors.
 */

/** Bodies larger than this are skipped (a note write can be big; ids are not). */
const MAX_BODY_BYTES = 1_000_000;

export function probeEnabled(): boolean {
  return process.env[PROBE_ENV_FLAG] === "1";
}

export function probeMcpRequest(req: Request): void {
  if (!probeEnabled() || req.method !== "POST") return;
  const length = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return;

  let copy: Request;
  try {
    copy = req.clone();
  } catch {
    return;
  }

  void (async () => {
    try {
      const body: unknown = JSON.parse(await copy.text());
      for (const s of summarizeProbe({ headers: req.headers, body })) {
        logger.info({
          layer: "ai",
          event: "mcp:probe",
          summary: `${s.method}${s.tool ? ` ${s.tool}` : ""}`,
          attrs: {
            method: s.method,
            tool: s.tool,
            client: s.client,
            proto: s.proto,
            ua: s.ua,
            hdrNames: s.hdrNames,
            hdrIds: s.hdrIds,
            metaPaths: s.metaPaths,
            metaIds: s.metaIds,
            truncated: s.truncated,
          },
        });
      }
    } catch {
      /* a spike must never be the reason an MCP call fails */
    }
  })();
}
