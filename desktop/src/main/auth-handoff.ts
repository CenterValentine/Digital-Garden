/**
 * "Link this Mac" — sign in through the default browser (DESKTOP-APP-PLAN
 * §Auth, D6). The server half and the full flow are in
 * lib/domain/desktop/link.ts in the web app.
 *
 *   1. Generate a PKCE verifier/challenge and a state value.
 *   2. Listen once on http://127.0.0.1:<ephemeral port>/callback (RFC 8252 §7.3).
 *   3. Open <origin>/desktop/link?challenge&state&port&device in the default
 *      browser, where passkeys work. The owner confirms there.
 *   4. The browser lands on our listener with ?code&state. We redeem
 *      code + verifier at /api/auth/desktop/exchange and receive a web session
 *      plus a `garden:sync` token.
 *   5. Session → `session_token` cookie in persist:garden; sync token →
 *      `garden-fp --configure <origin>` on STDIN (never argv). Then reload
 *      the app window.
 *
 * The verifier never leaves this process, so a code intercepted on the way
 * (another local process on the port, a browser extension) can't be redeemed.
 */

import { BrowserWindow, app, net, session, shell } from "electron";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { SESSION_PARTITION, getAppOrigin, getAppUrl } from "../shared/config";

/** How long the browser has to come back before the listener gives up. */
const CALLBACK_TIMEOUT_MS = 10 * 60 * 1000;
const SESSION_COOKIE_NAME = "session_token";

interface PendingSignIn {
  server: Server;
  port: number;
  state: string;
  verifier: string;
  timeout: NodeJS.Timeout;
}

let pending: PendingSignIn | null = null;

interface ExchangeResult {
  session: { token: string; expiresAt: string };
  syncToken: string;
  user: { id: string; email: string | null };
}

/** Start (or restart) a browser sign-in. Safe to call repeatedly: the newest attempt wins. */
export async function startBrowserSignIn(): Promise<void> {
  cancelPendingSignIn();

  const verifier = randomBytes(32).toString("base64url"); // 43 chars (RFC 7636 §4.1)
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  const state = randomBytes(24).toString("base64url");

  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("loopback listener has no port");
  }
  const port = address.port;

  const attempt: PendingSignIn = {
    server,
    port,
    state,
    verifier,
    timeout: setTimeout(() => {
      if (pending === attempt) cancelPendingSignIn();
    }, CALLBACK_TIMEOUT_MS),
  };
  pending = attempt;

  server.on("request", (req, res) => {
    void handleCallback(attempt, req.url ?? "", req.headers.host).then(({ status, html }) => {
      res.writeHead(status, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      });
      res.end(html);
    });
  });

  const link = new URL("/desktop/link", getAppOrigin());
  link.searchParams.set("challenge", challenge);
  link.searchParams.set("state", state);
  link.searchParams.set("port", String(port));
  link.searchParams.set("device", deviceName());
  // Dev-only test hook: print the link instead of opening a browser, so the
  // browser leg can be scripted. Ignored in packaged builds.
  if (!app.isPackaged && process.env.DG_DESKTOP_NO_BROWSER === "1") {
    console.info(`[auth-handoff] DG_DESKTOP_NO_BROWSER link: ${link.toString()}`);
    return;
  }
  await shell.openExternal(link.toString());
}

function cancelPendingSignIn(): void {
  if (!pending) return;
  clearTimeout(pending.timeout);
  pending.server.close();
  pending = null;
}

async function handleCallback(
  attempt: PendingSignIn,
  rawUrl: string,
  host: string | undefined,
): Promise<{ status: number; html: string }> {
  // DNS-rebinding guard: a page that resolves its own hostname to 127.0.0.1 would
  // reach this listener with ITS host header. Only accept our literal address.
  if (host !== `127.0.0.1:${attempt.port}`) return page(400, "Wrong host", "This address only answers Digital Garden's sign-in.");

  const url = new URL(rawUrl, `http://127.0.0.1:${attempt.port}`);
  if (url.pathname !== "/callback") return page(404, "Not found", "");
  if (pending !== attempt) return page(410, "Sign-in expired", "Start again from the Digital Garden app.");

  const code = url.searchParams.get("code");
  if (url.searchParams.get("state") !== attempt.state || !code) {
    return page(400, "Sign-in didn't match", "This sign-in wasn't started by this app. Start again from Digital Garden.");
  }

  // One shot: whatever happens next, this listener is done.
  cancelPendingSignIn();

  try {
    const result = await redeem(code, attempt.verifier);
    await installSession(result.session);
    // Finder sync is a bonus on top of signing in, so a helper failure must not
    // fail the sign-in. The minted token stays listed (and revocable) in
    // Settings → MCP; the next successful link writes a fresh one.
    await configureFinderSync(result.syncToken).catch((error: unknown) =>
      console.warn("[auth-handoff] Finder sync not configured:", error),
    );
    reloadAppWindows();
    return page(200, "You're signed in", "Digital Garden is signed in. You can close this tab and go back to the app.");
  } catch (error) {
    console.error("[auth-handoff] sign-in failed:", error);
    return page(502, "Sign-in didn't finish", "Digital Garden couldn't complete the sign-in. Close this tab and try again from the app.");
  }
}

async function redeem(code: string, verifier: string): Promise<ExchangeResult> {
  const response = await net.fetch(new URL("/api/auth/desktop/exchange", getAppOrigin()).toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });
  if (!response.ok) throw new Error(`exchange failed: HTTP ${response.status}`);
  const data = (await response.json()) as Partial<ExchangeResult>;
  if (!data.session?.token || !data.session.expiresAt || !data.syncToken) {
    throw new Error("exchange returned an incomplete result");
  }
  return data as ExchangeResult;
}

/** Same attributes the server sets (lib/infrastructure/auth/session.ts), host-only. */
async function installSession(sessionResult: ExchangeResult["session"]): Promise<void> {
  const origin = getAppOrigin();
  await session.fromPartition(SESSION_PARTITION).cookies.set({
    url: origin,
    name: SESSION_COOKIE_NAME,
    value: sessionResult.token,
    path: "/",
    httpOnly: true,
    secure: origin.startsWith("https:"),
    sameSite: "lax",
    expirationDate: Math.floor(new Date(sessionResult.expiresAt).getTime() / 1000),
  });
}

/**
 * Hand the sync token to the File Provider helper (FILE-PROVIDER-PLAN; exec
 * contract from the File Provider session, 2026-12-04): `garden-fp --configure
 * <url>` reads the token from STDIN and writes the App Group config (mode 0600).
 * Packaged builds ship it at Contents/MacOS/garden-fp. In dev, set DG_GARDEN_FP
 * to a built helper, or Finder sync is skipped (the window still signs in).
 */
async function configureFinderSync(syncToken: string): Promise<void> {
  const helper = process.env.DG_GARDEN_FP?.trim() || join(dirname(process.execPath), "garden-fp");
  if (process.platform !== "darwin" || !existsSync(helper)) {
    console.warn(`[auth-handoff] garden-fp not found at ${helper}; Finder sync not configured.`);
    return;
  }
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(helper, ["--configure", getAppOrigin()], { stdio: ["pipe", "pipe", "inherit"] });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.once("error", reject);
    child.once("close", (status) =>
      status === 0 ? resolve(stdout) : reject(new Error(`garden-fp --configure exited ${status}: ${stdout.trim()}`)),
    );
    child.stdin.end(syncToken);
  });
  const result = JSON.parse(output) as { ok?: boolean; error?: string };
  if (!result.ok) throw new Error(`garden-fp --configure: ${result.error ?? "failed"}`);
}

function reloadAppWindows(): void {
  const windows = BrowserWindow.getAllWindows();
  for (const win of windows) void win.loadURL(getAppUrl());
  const first = windows[0];
  if (first) {
    if (first.isMinimized()) first.restore();
    first.focus();
  }
  app.focus({ steal: true });
}

/** "Davids-MacBook-Pro.local" → "Davids-MacBook-Pro". Display only; the server sanitizes it again. */
function deviceName(): string {
  return hostname().replace(/\.local$/i, "") || "this Mac";
}

function page(status: number, title: string, body: string): { status: number; html: string } {
  const escape = (s: string) =>
    s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)} — Digital Garden</title>
<style>:root{color-scheme:light dark;font-family:-apple-system,system-ui,sans-serif}
body{display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:28rem;padding:2rem;line-height:1.5;text-align:center}</style>
</head><body><main><h1>${escape(title)}</h1><p>${escape(body)}</p></main></body></html>`;
  return { status, html };
}
