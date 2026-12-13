/**
 * n8n gate: a Cloudflare Worker on n8n.thinketh.is/* and n8n.davidvalentine.org/*.
 * Plan: docs/notes-feature/work-tracking/N8N-FOR-USERS-PLAN.md §0. Runbook:
 * docs/notes-feature/infrastructure/N8N-GATE-SETUP.md.
 *
 * Nobody reaches n8n without the garden saying so:
 *   browser → /__dg/enter#t=<ticket> (garden-signed, 60 s, single-use)
 *           → /__dg/session  verifies it, sets the gate cookie, and for a managed
 *             member signs into n8n with the credential only this Worker can open
 *   garden servers → X-DG-Gate header on /api/v1 and the account endpoints
 *   outside services → webhooks, forms and OAuth returns only
 */
import { DurableObject } from "cloudflare:workers";
import { compactDecrypt, compactVerify, decodeProtectedHeader, importJWK, type JWK } from "jose";

import {
  apexOfN8nHost,
  classifyPath,
  FILTERED_PATHS,
  filterPeopleResponse,
  frameAncestors,
  GATE_COOKIE,
  GATE_TTL_SEC,
  isManaged,
  readCookie,
  REENTER_COOKIE,
  safeEqual,
  safeNext,
  signGateCookie,
  stripGateCookies,
  ticketProblem,
  validBrowserId,
  verifyGateCookie,
  withFrameAncestors,
  type GateClaims,
  type TicketClaims,
} from "./policy";

export interface Env {
  /** Garden's public ES256 JWK (JSON) and its kid. */
  TICKET_PUBLIC_JWK: string;
  TICKET_KID: string;
  /** This Worker's private ECDH-ES P-256 JWK (JSON), secret. */
  ENC_PRIVATE_JWK: string;
  /** HMAC key for the gate cookie, secret. */
  GATE_COOKIE_SECRET: string;
  /** Same value as the garden's N8N_GARDEN_GATE_SECRET, secret. */
  GARDEN_GATE_SECRET: string;
  TICKETS: DurableObjectNamespace<TicketLedger>;
}

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}

// ── Single-use tickets ──────────────────────────────────────────────────────

/** One object per ticket id: strongly consistent "used once" with no list to scan. */
export class TicketLedger extends DurableObject<Env> {
  async consume(expSec: number): Promise<boolean> {
    if (await this.ctx.storage.get("used")) return false;
    await this.ctx.storage.put("used", true);
    await this.ctx.storage.setAlarm(Math.max(expSec * 1000, Date.now()) + 5 * 60_000);
    return true;
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

// ── Entry ───────────────────────────────────────────────────────────────────

function enterPage(nonce: string): Response {
  // Reads the ticket from the fragment (never sent to servers), makes sure n8n's
  // browser id exists (n8n binds its session to it), and trades the ticket.
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Opening the workflow editor…</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:14px system-ui,sans-serif;color:#6b7280;display:flex;height:100vh;margin:0;align-items:center;justify-content:center}@media(prefers-color-scheme:dark){body{background:#030712;color:#9ca3af}}</style>
</head><body><p id="m">Opening the workflow editor…</p>
<script nonce="${nonce}">
(function(){
  var h=new URLSearchParams(location.hash.slice(1)),t=h.get('t');
  history.replaceState(null,'',location.pathname);
  var m=document.getElementById('m');
  if(!t){m.textContent='This link has expired. Open the flow from the garden again.';return;}
  var b=null;try{b=localStorage.getItem('n8n-browserId');if(!b){b=crypto.randomUUID();localStorage.setItem('n8n-browserId',b);}}catch(e){}
  fetch('/__dg/session',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({t:t,b:b})})
    .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
    .then(function(r){if(r.ok&&r.j.next){location.replace(r.j.next);}else{m.textContent=(r.j&&r.j.message)||'The editor could not be opened. Open the flow from the garden again.';}})
    .catch(function(){m.textContent='The editor could not be reached.';});
})();
</script></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors ${frameAncestors()}`,
    },
  });
}

async function verifyTicket(env: Env, token: string, origin: string): Promise<TicketClaims | string> {
  try {
    const header = decodeProtectedHeader(token);
    if (header.alg !== "ES256" || header.kid !== env.TICKET_KID || header.typ !== "dg-n8n-ticket+jwt") {
      return "header";
    }
    const key = await importJWK(JSON.parse(env.TICKET_PUBLIC_JWK) as JWK, "ES256");
    const { payload } = await compactVerify(token, key, { algorithms: ["ES256"] });
    const claims = JSON.parse(new TextDecoder().decode(payload)) as TicketClaims;
    return ticketProblem(claims, origin, Math.floor(Date.now() / 1000)) ?? claims;
  } catch {
    return "signature";
  }
}

async function openCredential(env: Env, jwe: string): Promise<{ email: string; password: string }> {
  const key = await importJWK(JSON.parse(env.ENC_PRIVATE_JWK) as JWK, "ECDH-ES");
  const { plaintext } = await compactDecrypt(jwe, key, {
    keyManagementAlgorithms: ["ECDH-ES"],
    contentEncryptionAlgorithms: ["A256GCM"],
  });
  const cred = JSON.parse(new TextDecoder().decode(plaintext)) as { email?: unknown; password?: unknown };
  if (typeof cred.email !== "string" || typeof cred.password !== "string") throw new Error("credential");
  return { email: cred.email, password: cred.password };
}

function setCookies(headers: Headers): string[] {
  const h = headers as Headers & { getSetCookie?: () => string[]; getAll?: (n: string) => string[] };
  return h.getSetCookie?.() ?? h.getAll?.("Set-Cookie") ?? [];
}

async function session(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "POST") return json({ message: "Method not allowed" }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ message: "Cross-site request refused" }, 403);
  const body = (await request.json().catch(() => ({}))) as { t?: unknown; b?: unknown };
  if (typeof body.t !== "string") return json({ message: "Missing ticket" }, 400);

  const claims = await verifyTicket(env, body.t, url.origin);
  if (typeof claims === "string") {
    return json({ message: "This link is no longer valid. Open the flow from the garden again." }, 401);
  }
  const ledger = env.TICKETS.get(env.TICKETS.idFromName(claims.jti));
  if (!(await ledger.consume(claims.exp))) {
    return json({ message: "This link was already used. Open the flow from the garden again." }, 401);
  }

  const headers = new Headers(JSON_HEADERS);
  let em = "";
  let signedIn = false;
  if (claims.cred) {
    const cred = await openCredential(env, claims.cred).catch(() => null);
    if (cred && validBrowserId(body.b)) {
      em = cred.email.toLowerCase();
      // n8n unreachable → no automatic sign-in (the editor then shows the
      // unavailable page through proxy()); never a Worker exception.
      const login = await fetch(`${url.origin}/rest/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "browser-id": body.b },
        body: JSON.stringify({ emailOrLdapLoginId: cred.email, password: cred.password }),
        redirect: "manual",
      }).catch(() => null);
      if (login?.ok) {
        for (const c of setCookies(login.headers)) headers.append("Set-Cookie", c);
        signedIn = true;
      }
    }
  }

  const gate: GateClaims = {
    sub: claims.sub,
    role: claims.role,
    em,
    exp: Math.floor(Date.now() / 1000) + GATE_TTL_SEC,
  };
  headers.append("Set-Cookie", cookie(GATE_COOKIE, await signGateCookie(gate, env.GATE_COOKIE_SECRET), GATE_TTL_SEC));
  if (signedIn) headers.append("Set-Cookie", cookie(REENTER_COOKIE, "0", 0));
  return new Response(JSON.stringify({ next: safeNext(claims.next), signedIn }), { status: 200, headers });
}

/** Managed members whose n8n session ended: get a fresh ticket from the garden. */
function reenter(request: Request, url: URL): Response {
  const apex = apexOfN8nHost(url.host);
  const next = safeNext(url.searchParams.get("next"));
  const tries = Number(readCookie(request.headers.get("Cookie"), REENTER_COOKIE) ?? "0") || 0;
  if (!apex || tries >= 2) {
    // Stop a sign-in loop (e.g. a password out of sync): say so instead.
    return new Response(
      "<!doctype html><meta charset=utf-8><title>Workflow editor</title><p style=\"font:14px system-ui;margin:2rem\">The workflow editor could not sign you in automatically. Close it and open the flow from the garden again; if this keeps happening, ask the owner.</p>",
      { status: 409, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": cookie(REENTER_COOKIE, "0", 0) } }
    );
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: `https://${apex}/n8n/enter?next=${encodeURIComponent(next)}`,
      "Cache-Control": "no-store",
      "Set-Cookie": cookie(REENTER_COOKIE, String(tries + 1), 120),
    },
  });
}

/** Injected into n8n's pages for managed members: a sign-in screen means "re-enter". */
const WATCH_JS = `(function(){var last="";function c(){var p=location.pathname;if(p===last)return;last=p;
if(p==="/signin"||p==="/signup"||p==="/forgot-password"||p==="/setup"){var n="/home/workflows";
try{var r=new URLSearchParams(location.search).get("redirect");if(r)n=decodeURIComponent(r);}catch(e){}
location.replace("/__dg/reenter?next="+encodeURIComponent(n));}}setInterval(c,500);c();})();`;

async function status(request: Request, env: Env, url: URL): Promise<Response> {
  const apex = apexOfN8nHost(url.host);
  const origin = request.headers.get("Origin");
  const cors: Record<string, string> =
    apex && origin === `https://${apex}`
      ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", Vary: "Origin" }
      : {};
  const cookies = request.headers.get("Cookie");
  const gate = await verifyGateCookie(readCookie(cookies, GATE_COOKIE), env.GATE_COOKIE_SECRET);
  return json({ gate: Boolean(gate), n8nSession: Boolean(readCookie(cookies, "n8n-auth")) }, 200, cors);
}

// ── Proxy ───────────────────────────────────────────────────────────────────

function bounce(request: Request, url: URL): Response {
  const apex = apexOfN8nHost(url.host);
  const wantsPage = request.method === "GET" && (request.headers.get("Accept") ?? "").includes("text/html");
  if (apex && wantsPage) {
    const next = safeNext(url.pathname + url.search);
    return Response.redirect(`https://${apex}/n8n/enter?next=${encodeURIComponent(next)}`, 302);
  }
  return json({ message: "Open the workflow editor from the garden." }, 401);
}

const UNAVAILABLE_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Unavailable</title>' +
  '<body style="font:14px system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#555">' +
  "<p>n8n Flows aren't available right now. Contact the garden's admin.</p></body>";

async function proxy(request: Request, url: URL, gate: GateClaims | null): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.delete("X-DG-Gate");
  const cookies = stripGateCookies(request.headers.get("Cookie"));
  if (cookies) headers.set("Cookie", cookies);
  else headers.delete("Cookie");

  // Same-zone subrequest: goes to the origin (the tunnel), not back into this Worker.
  let upstream: Response;
  try {
    upstream = await fetch(new Request(request, { headers }));
  } catch {
    // The origin is unreachable (home server off, tunnel down). A thrown fetch
    // would surface as Cloudflare's generic 500; a 502 is what the garden reads
    // as "unavailable". Deliberately generic text (owner, 2026-12-13).
    return new Response(UNAVAILABLE_HTML, {
      status: 502,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  if (upstream.status === 101) return upstream; // the editor's live (WebSocket) channel

  const path = url.pathname.replace(/\/+$/, "") || "/";
  const type = upstream.headers.get("Content-Type") ?? "";
  const managed = gate !== null && isManaged(gate);

  let response: Response;
  if (managed && gate.em && request.method === "GET" && FILTERED_PATHS.includes(path) && type.includes("json")) {
    const body = await upstream.json().catch(() => null);
    const filtered = body === null ? null : filterPeopleResponse(path, body, gate.em);
    response = new Response(JSON.stringify(filtered ?? body), upstream);
    response.headers.delete("Content-Length");
    response.headers.delete("Content-Encoding");
  } else {
    response = new Response(upstream.body, upstream);
  }

  if (type.includes("text/html")) {
    response.headers.delete("X-Frame-Options");
    response.headers.set("Content-Security-Policy", withFrameAncestors(response.headers.get("Content-Security-Policy")));
    if (managed) {
      response = new HTMLRewriter()
        .on("head", {
          element(el) {
            el.append('<script src="/__dg/watch.js"></script>', { html: true });
          },
        })
        .transform(response);
    }
  }
  return response;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!apexOfN8nHost(url.host)) return json({ message: "Unknown host" }, 404);

    const rule = classifyPath(url.pathname);
    if (rule.access === "dg") {
      switch (url.pathname) {
        case "/__dg/enter":
          return enterPage(crypto.randomUUID().replace(/-/g, ""));
        case "/__dg/session":
          return session(request, env, url);
        case "/__dg/reenter":
          return reenter(request, url);
        case "/__dg/status":
          return status(request, env, url);
        case "/__dg/watch.js":
          return new Response(WATCH_JS, {
            headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" },
          });
        default:
          return json({ message: "Not found" }, 404);
      }
    }

    if (rule.access === "public") return proxy(request, url, null);

    const fromGarden = safeEqual(request.headers.get("X-DG-Gate"), env.GARDEN_GATE_SECRET);
    if (rule.access === "garden") {
      return fromGarden ? proxy(request, url, null) : json({ message: "Not available" }, 403);
    }

    if (fromGarden && rule.gardenToo) return proxy(request, url, null);
    const gate = await verifyGateCookie(
      readCookie(request.headers.get("Cookie"), GATE_COOKIE),
      env.GATE_COOKIE_SECRET
    );
    if (!gate) return bounce(request, url);
    const writes = request.method !== "GET" && request.method !== "HEAD";
    if ((rule.ownerOnly || (rule.ownerOnlyWrites && writes)) && isManaged(gate)) {
      return json({ message: "Managed by the garden for your account." }, 403);
    }
    return proxy(request, url, gate);
  },
} satisfies ExportedHandler<Env>;
