---
status: decided 2026-12-12 — spike done 2026-12-12, building on feat/n8n-gate
created: 2026-12-12
decided: 2026-12-12 (§0)
---

# n8n for users — plan

**Goal:** let people other than the owner build and run **n8n Flows** from DG, without them needing to understand API keys, webhooks or callback tokens. Getting real users onto n8n is what would justify paying for an n8n license, so the owner would rather talk to n8n early than restrict usage early (owner, 2026-12-12).

**Decided 2026-12-12.** §0 is the design being built. §1–§5 are the original survey, kept for the reasoning; where §0 differs, §0 wins.

---

## 0. The decided design (owner, 2026-12-12)

**Aim:** n8n authentication that makes **MCP editing of n8n workflows** possible for every user, with no separate n8n signup or n8n password for anyone except the owner. MCP editing is built straight after, on top of this.

### Decisions

| # | Decision |
|---|---|
| D1 | **One shared n8n: the home server's** (model A). Connecting a user's own or an official n8n account is a later sprint (§2B postponed). No usage limiter or license gate for now: one real user, perhaps two more, nobody pays. |
| D2 | **A Cloudflare Worker gates `n8n.thinketh.is` and `n8n.davidvalentine.org`**, replacing Cloudflare Access on both. The garden issues a **60-second, single-use, ES256-signed ticket**; the Worker verifies it and sets its own short-lived cookie. No login page ever loads inside the frame. The ticket follows n8n's Enterprise embed-login contract (asymmetric, `kid`, `jti`, ≤60 s), so a future license swaps the Worker's target for n8n's `/rest/auth/embed` without redesign. |
| D3 | **Only `member` and above pass the gate or get an n8n account.** Sign-up is open and new accounts are `guest`; an n8n account can run code on the home server, so guests see "Ask the owner for access". The owner promotes people in admin → users. This replaces the old "any signed-in user can create n8n Flows" (BACKLOG ⚠). |
| D4 | **One n8n member account per garden user**, created automatically the first time they open an n8n Flow. Free n8n separates people by account: a member sees only their own workflows, credentials and executions. One shared account with "workspaces" was rejected (team projects are paid, and everyone would see everyone's credentials). |
| D5 | **Automatic sign-in.** Each managed account has a random password, encrypted in the garden and never shown. The Worker signs the user in with n8n's normal login request, using the browser's own n8n browser id, so the editor opens already signed in (at most a brief "Opening editor…"). Hash-syncing the user's garden password was rejected: the garden holds only a hash, so it can't sign in for them. |
| D6 | **The owner's own n8n account keeps a manual login, with n8n two-factor on.** Its password is never stored in the garden. The owner API key (server env) is used only to create accounts; every other call, MCP included, uses the user's own key. |
| D7 | **Both domains, always.** Every host is derived from the page's origin: the frame uses `n8n.<the garden's apex>`; the Worker covers both n8n hostnames; `frame-ancestors`, redirects and checks list both. Server-to-server URLs (run callbacks) may use one host. |
| D8 | **Email stays on Resend.** The garden's email is unchanged. n8n also sends through Resend (`N8N_EMAIL_MODE=smtp`, `smtp.resend.com`, sender = `EMAIL_FROM`), with invite and password-reset templates rendered from the garden's `lib/infrastructure/email/template.tsx`, and a Resend SMTP credential workflows can use. Use a separate, send-only Resend key for n8n. |
| D9 | **Desktop moves to `thinketh.is`** (`DEFAULT_PACKAGED_APP_URL`), and Pop out to an n8n host opens an in-app window that shares `persist:garden`. One desktop rebuild; existing installs sign in once on the new domain. |
| D10 | **Google sign-in reaches n8n only through the garden.** Free n8n has no outside login; Google → garden → ticket → automatic n8n sign-in covers it. |
| D11 | **n8n → garden callbacks keep the per-flow service tokens.** The §4 OAuth consent was not taken up this round. |
| D12 | **Sharing goes through one projection, never the workflow itself** (approved 2026-12-12; built after MCP editing). `projectWorkflowForSharing()` is the ONLY path from a workflow's JSON to anyone but its owner (MCP reads included). It keeps only what's listed as safe. **Structure only** is the default: node types, names, layout, connections, sticky notes, and credentials shown by type only. **Structure + settings** is opt-in per share: it adds settings that pass a cleaner, with trigger addresses replaced and secret-looking values and own-host addresses hidden. The owner reviews "exactly what they'll see"; the share is a snapshot of that review. The garden renders it in its own canvas (never n8n's preview pointed at our n8n, never n8n's hosted preview). Recipients: named garden users, `member` and above; revocable; views logged. Gate: fixture workflows with planted canary secrets in every leak spot (trigger paths, credential refs, inline headers and query keys, URLs with a username or password, Code strings, `pinData`, `staticData`, `meta`, `$env` names); none may survive; mutation-tested. Runs are never shared. |
| D13 | **"Make my own copy": backlog** (about a day: the settings-level projection imported through the viewer's own key, fresh trigger addresses, garden callback steps rebuilt with the viewer's own credential). **"Run it for me": undecided.** Stub it now: the share-mode type includes `run`, the UI shows it disabled ("Coming later"), and its route answers 501. It will run with the sharer's accounts and show only the final step's output, so it needs per-share consent. |

### How "member" can't be spoofed

1. **The garden reads the role from the database on every request.** The session cookie is a random token, HttpOnly, looked up in `Session` with the user's role joined (`validateSession`). Nothing role-related comes from the browser.
2. **Only the owner can change a role**, through one route (`app/api/admin/users/[id]/role`, `requireRole("owner")`, never one's own). The gate pins this: no other code writes `User.role`.
3. **The ticket is issued only after a server-side `requireRole("member")`** and signed with a private key that exists only in the server environment. The Worker verifies it with a pinned public key, ES256 only (no `none`, no HS256), and checks `aud` (that n8n host), `exp` and single-use `jti`. Changing a claim breaks the signature, and nobody can mint one without the key.
4. **The gate cookie is the Worker's own**: signed, HttpOnly, host-only, a few hours long.
5. **Demotion and deletion cut access immediately.** The garden stops issuing tickets, rotates the n8n password (which ends n8n sessions, because n8n's session token embeds the password hash), revokes the API key and deletes the stored secrets.
6. **Nothing reaches n8n except through the Worker.** n8n publishes no ports. Coolify's sslip.io URL is removed, the router forwards nothing, and the container can't be reached from the home network. A probe script checks every hostname. Even past the Worker, managed accounts have unguessable passwords and the owner has two-factor.

**What's left (accepted):**
- A stolen owner garden session can promote anyone. Every promotion sends an owner alert email.
- Server env or database access can mint tickets.
- Cloudflare account access can change the Worker.

### Security hardening (all in scope)

- [ ] **The password travels inside the ticket**, encrypted to the Worker's key. There is no endpoint that hands out "any user's password". After expiry, sign-in goes back through the garden for a fresh ticket.
- [ ] **A separate encryption key for n8n secrets** (not `STORAGE_ENCRYPTION_KEY`), with a rotation path.
- [ ] **Per-user API keys expire and rotate automatically** (spike: expiry works on 2.10.2). Keys have scopes, but `user:list` isn't enforced on `/api/v1/users`, so members never get to mint or hold keys: the garden holds them.
- [ ] **Tickets:** single-use through a Durable Object (strongly consistent; not KV), `Referrer-Policy: no-referrer`, removed from the address after use.
- [ ] **Worker policy:**
  - `/rest/*` needs the gate cookie, so n8n's login can't be brute-forced.
  - `/api/v1` needs a header only the garden sends (replaces the Cloudflare Access service token).
  - These paths bypass the gate and keep their own protection: `/webhook*`, `/form*`, `/rest/oauth2-credential/callback`.
  - These are blocked for managed accounts: n8n "forgot password", password change, and two-factor setup.
  - `/rest/api-keys` is garden-only, like `/api/v1`.
  - **People stay invisible to each other** (spike finding): `GET /rest/users` is filtered to the caller, `GET /rest/projects` returns the caller's own projects, `/rest/projects/count` is rewritten. The smoke script's leak crawl pins it.
- [ ] **Offboarding:** demote → rotate the n8n password (ends every session) and delete the keys; flows are kept. Delete the garden account → delete the n8n user with a transfer target when flows should survive (a plain delete removes them). Delete the secrets. Admin action: "Reset editor account".
- [ ] **Audit:** account setup, sign-ins and failures to the garden's logs; promotions to member, admin or owner trigger an owner alert email.
- [ ] **Privacy line on the setup card:** the owner can see members' workflows and run history.
- [ ] **Home-server hardening** (owner steps in Coolify, instructions with the PR):
  - `NODES_EXCLUDE` for Execute Command, Read/Write Files and Local File Trigger
  - `N8N_BLOCK_ENV_ACCESS_IN_NODE=true`
  - no host mounts, no Docker socket, no home-network access
  - n8n's version pinned
  - `N8N_ENCRYPTION_KEY` backed up separately from the database

### Build order

0. ✅ **Spike: DONE 2026-12-12** against n8n **2.10.2** (Community), 3 test members, all deleted afterwards. Script: Claude's scratchpad `n8n-spike.mjs` (to become the Worker smoke script). Confirmed in n8n's own code as well as by request:

   | What | Result |
   |---|---|
   | Create a member | `POST /api/v1/users` `[{email, role:"global:member"}]` → 201. With no SMTP it returns an invite link in the ids form, on `n8n.thinketh.is` |
   | Accept the invite server-side | `POST /rest/invitations/{inviteeId}/accept` `{inviterId, firstName, lastName, password}` → 200, no email needed. Also signs in, but bound to the caller's browser id, so the user still needs the Worker's sign-in |
   | Sign in | `POST /rest/login` `{emailOrLdapLoginId, password}` + header `browser-id` → `n8n-auth` cookie: 7 days, `HttpOnly; Secure; SameSite=Lax`. Rate limit **5 per minute per email** (never retry in a loop) |
   | Browser-id binding | cookie works only with the same `browser-id` header; a different one or none → 401. The editor reads it from localStorage `n8n-browserId`, so the Worker's sign-in must use that value |
   | Member API keys | `POST /rest/api-keys` `{label, scopes, expiresAt}` (unix seconds) → `rawApiKey`. 37 member scopes. A 60 s key was refused once expired, so **expiry works** |
   | Isolation of flows and credentials | ✅ a member sees 0 of the owner's 24 flows; B gets 403 on A's flow (API and editor) and can't see A's credential |
   | Callback credential | a member creates its own credential with its own key, so **no credential needs moving**: setup creates each user's callback credential in their own space |
   | **Isolation of people** | ❌ **a member sees every user's name and email** (`GET /rest/users`) and every personal project (`GET /rest/projects`, names include emails; `/rest/projects/count` reveals the count). `/api/v1/users` answers 200 to a member key **even without the `user:list` scope**. Fixed in the Worker (below) |
   | Owner visibility | the owner reads any member's flow (200), so the privacy line is needed |
   | Password change | `PATCH /rest/me/password` via the member's session → 200, and **every existing session ends** (n8n hashes email + password into the cookie). **API keys survive it** |
   | Deleting a member | `DELETE /api/v1/users/{id}` → 204: key and session refused afterwards, **and their flows are deleted with them** |

   Consequences, folded into the hardening list and the Worker step below:
   - The Worker filters `GET /rest/users` to the caller alone, answers `GET /rest/projects` with the caller's own projects (`/rest/projects/my-projects`), and rewrites `/rest/projects/count`. A **leak crawl** in the smoke script signs in as one test member and fails if any response it can reach contains another test member's email.
   - Members can't mint their own keys: `/rest/api-keys` is garden-only (garden header), like `/api/v1`. So a member never holds a key that could call `/api/v1/users`.
   - Offboarding **disables, never deletes**: rotate the password (ends sessions) and delete the keys. Deleting is only for a deleted garden account, using n8n's transfer option (`DELETE /rest/users/:id?transferId=`) when flows should be kept.
   - Once SMTP is on, creating a user sends n8n's invite email; setup still accepts by ids, so the invite template must read "your workflow editor is ready" (test after step 5).
0b. **Home-server updates, applied by Claude over `ssh homeserver`** (owner, 2026-12-12), with the owner's go-ahead per batch. Go through **Coolify's API** (`localhost:8000`, an owner-made API token) or its UI, never by editing files on disk, because Coolify regenerates each service's compose file and environment from its own database on every redeploy.
   - ✅ **Safe now: DONE 2026-12-12** (see HOME-SERVER.md "Hardened 2026-12-12"). The image was already pinned and the env block and proxy hops were already set. No workflow used `$env` or the excluded nodes, and the only credential type is header auth, so there were no OAuth redirects to break. Original list:
     - bind the port to `127.0.0.1:5678` (today `0.0.0.0`: reachable from the home network)
     - remove the sslip.io domain
     - pin the image version
     - `N8N_PROXY_HOPS=1`
     - `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` and `NODES_EXCLUDE`, after checking the owner's existing workflows use neither `$env` nor those nodes
     - fix the base URL: `N8N_HOST`, `N8N_EDITOR_BASE_URL` and `WEBHOOK_URL` still point at the old `n8n.notetrellis.com` (seen in `/rest/settings`, 2026-12-12)
     - block the container from the home network
   - **After the spike:** Resend SMTP. Once SMTP is set up, creating a user sends n8n's invite email and the API stops returning the invite link, so automatic setup must accept invites by their ids.
   - **Deploy day:** Access and its path overrides (`/api/v1/*`, `/webhook/*`, `/webhook-waiting/*` on both hosts) come off once the Worker is live.
1. Done: the native-flow overwrite fix (PR #352, `968d4113`).
2. ✅ **Garden side** (branch `feat/n8n-gate`): `extensions/workflows/server/n8n-access/`
   - `ticket.ts`: ES256 ticket, 60 s, `jti`, `aud` = the n8n origin; a managed member's n8n credential rides inside as a JWE only the Worker opens. `GET /api/workflows/n8n/jwks` publishes the verify key
   - `N8nAccount` table (migration `20261212120000_n8n_account`, owner-run)
   - `secrets.ts` (separate keyring `N8N_SECRETS_KEYS`, bound to the user id) and `account.ts` (automatic setup, 90-day keys refreshed with 14 days left, offboarding on demotion, hand-off to the owner when a garden account is deleted)
   - `POST /api/workflows/n8n/ticket` and the `/n8n/enter` bounce
   - the viewer frame (loading veil, fallback card after 15 s, privacy line, owner sign-in hint)
   - `client-for.ts` `n8nAuthFor(userId)`: push, native, error handler and teardown use the flow owner's own key
3. ✅ **Worker** (`workers/n8n-gate/`; rules in `src/policy.ts`, pinned by `pnpm n8n:gate:check`):
   - ticket check (Durable Object spends each `jti` once) and an 8-hour gate cookie
   - automatic sign-in page using the browser's `n8n-browserId`
   - `/__dg/watch.js` added to members' n8n pages: a sign-in screen re-enters through the garden (loop-guarded)
   - path policy: webhooks/forms/OAuth returns public; `/api/v1` and invites garden-only; keys, password, 2FA, resets and profile edits owner-only in a browser; everything else gated. `frame-ancestors` for both garden apexes
   - people filter on `/rest/users`, `/rest/projects`, `/rest/projects/count` (filtered in place)
   - `pnpm n8n:gate:keys` and `pnpm n8n:gate:probe`. **Still owed at deploy:** the leak crawl as a test member, the `/rest/push` origin check on the davidvalentine host, and confirming `DELETE /rest/api-keys/:id`
4. **Desktop:** thinketh default and Pop out in an in-app window.
5. **n8n email:** Resend SMTP and rendered templates.
6. ✅ **MCP editing** through each user's own key (2026-12-13, branch `feat/n8n-mcp-editing`):
   - tools `garden_n8n_read` / `garden_n8n_edit` / `garden_n8n_create` / `garden_n8n_runs` (`lib/domain/mcp/tools/n8n.ts`); editing and creating need the `garden:workflows` grant
   - pure engine `engines/n8n/edit-ops.ts` (ops, version hash over name/nodes/connections/settings, garden wiring guard, n8n's PUT allowlists from its `openapi.yml`); service `engines/n8n/flow-edit.ts`
   - overwrite safety: `expectVersion` + a re-read right before the PUT; n8n 2.10 refuses an editor save over a newer copy (`_detectConflicts`) but doesn't push API edits to open editors, so edits stamp `metadata.n8n.agentEdit` and the viewer polls `GET /api/workflows/n8n/agent-edit` (15 s, only while the editor is on screen) and offers Reload
   - n8n 2.x public-API PUT force-saves and **publishes at once if the flow is active**; a 400 after the save (publish failed) is reported as "saved, but…"
   - only `mode: "native"` flows are editable; the Webhook trigger at the garden's path must stay, `errorWorkflow` / `availableInMCP` / `callerPolicy` / `callerIds` are protected
   - unreachable workflow server (owner, 2026-12-13: the box will be switched off at times): `N8nUnavailableError` from both n8n clients on a network failure, timeout or 502–504 / 520–530; every MCP n8n tool, the ticket route and the create route answer one generic message ("n8n Flows aren't available right now — contact garden support"; nothing about servers or power, per the owner); create pings n8n before minting a callback token; the Worker returns a generic 502 page when its origin fetch throws
   - gate `pnpm n8n:edit:check`
7. 🟡 **Sharing (D12)**: the server core is built (2026-12-14, PR #356); the UI is next:
   - projection `extensions/workflows/server/n8n-share/projection.ts` (pure, allowlist: the output is built field by field and nothing is spread from the input). Structure: types, names, layout, connections, sticky notes, credential TYPES, garden trigger/callback marked. Settings adds cleaned parameters: trigger and resume addresses → `‹trigger address›`, the garden's own hosts (both apexes, notetrellis, the configured n8n/site hosts) with their path → `‹garden address›`, private-network and local names → `‹private address›`, emails, uuids, JWTs, PEM blocks, vendor-prefixed keys, auth schemes, secret-named keys (broad on purpose: `primaryKey` is hidden too), name/value pairs whose name is a secret, `$env`/`$vars`/`$secrets`/`process.env` names, token-shaped strings and URL path/query parts. Code, Execute Command and SQL bodies are withheld whole ("code not shared: N lines")
   - share model `N8nFlowShare` (one row per flow × recipient, `snapshot` = the reviewed projection, emptied on revoke) + `N8nFlowShareView` (recipient reads, `app` or `mcp`); service `n8n-share/service.ts`: recipients are **connections** (never typed emails, so the picker can't reveal who has an account), unblocked, member or above, re-checked on EVERY read (disconnect/block/demotion ends access); a share is created only when the fresh projection hashes the same as the reviewed one (409 otherwise); revoked, deleted and not-yours all read as the same 404
   - routes `app/api/workflows/n8n/shares/` (list/create, `preview`, `received`, `recipients`, `[id]` read/revoke, `[id]/run` = D13 stub answering 501); MCP `garden_n8n_shared` (whole-garden tokens only)
   - gate `pnpm n8n:share:check`: ~70 planted canaries across every D12 leak spot plus own/private hosts, Slack/Discord/Telegram URLs, JWT, PEM, AWS, Stripe, basic auth, emails, uuids; safe content must survive; mutation-tested 24/25 (the miss is two layers covering one leak)
   - **next (Sonnet):** share dialog (level, review, recipients, revoke, views), the read-only canvas for a received share, a `n8n.share` notification kind, the received list in the tree or inbox; real-data dry run against the live workflows (server was off 2026-12-14)

**Owner setup steps** (the spike, then deploy): [`N8N-GATE-SETUP.md`](../infrastructure/N8N-GATE-SETUP.md).

**Backlog:** two-factor or passkeys for garden password accounts. Once this lands, the garden login is the one lock in front of everything.

---

## 1. What exists today (2026-12-12)

- **One n8n for everyone.** `N8N_BASE_URL` + `N8N_API_KEY` (server env) are read by 7 files: `engines/n8n/{client,adapter,native,push,teardown,error-handler}.ts` and `app/api/workflows/content/[id]/graph/route.ts`. Every user's n8n Flow is created on the owner's home-server n8n (`n8n.thinketh.is`, alias `n8n.davidvalentine.org`; both on the `home-coolify` tunnel).
- **No role gate.** `POST /api/workflows/n8n/create` checks only that the caller is signed in.
- **Callbacks use a per-flow service token.** `createNativeN8nFlow` mints a DG service token, stores it in n8n as an `httpHeaderAuth` credential, and the seeded "DG: Running" / "DG: Finish run" nodes call `WORKFLOWS_CALLBACK_BASE_URL/api/workflows/callback/runs/<id>/…`. `requireCallbackRun` scopes the run to the token's owner.
- **The callback URL is baked into each flow** at creation (the seed's HTTP nodes). `N8N_BASE_URL` is read per call; the webhook path is stored per flow.
- **The in-app editor iframe can't load.** `n8n.thinketh.is` is behind Cloudflare Access (its login page refuses framing), and n8n sends `X-Frame-Options: SAMEORIGIN`. Only **Pop out** works. `N8N-EMBED-RUNBOOK.md` has the Cloudflare changes that would allow the embed, written for `n8n.notetrellis.com` and never applied to the thinketh host.
- **Callbacks into DG work from any internet-reachable n8n**, including n8n Cloud.

## 2. Hosting models

### A. Shared n8n on the home server (owner's preference)

Users' flows run on the owner's n8n. Each user gets an n8n account there, and DG keeps one API key.

- **Isolation:** n8n Community has one workspace. Every user's flows, credentials and executions would be visible to every n8n admin and possibly to each other, depending on the role n8n gives them. n8n's Projects (separate workspaces per user) are a paid feature as far as we know. Verify against current n8n plans.
- **Accounts:** today each user would need an n8n account created by hand plus an email on the Cloudflare Access allow list. Signing into n8n with the DG identity (OIDC/SSO) is, as far as we know, an n8n Enterprise feature. Verify.
- **Capacity:** the home server has 16 GB of RAM. Demo-visitor traffic plus several users' executions all share it.
- **Licensing:** the Sustainable Use License covers personal and internal use; letting other people author on it inside a hosted product is what n8n's Embed license covers. The owner plans to talk to n8n first.

### B. Bring your own n8n

A user connects their own n8n (Cloud or self-hosted). Flows are created and run there under their account.

- **Per-user connection table**, modelled on `SearchConnection`: `ownerId`, `baseUrl`, `encryptedApiKey` (existing `encrypt()`), optional Cloudflare service-token fields, `lastVerifiedAt`, the user's error-handler workflow id.
- **Lookup order:** the user's own connection → the shared n8n if they are allowed it → "Connect n8n to use n8n Flows".
- **Remember the instance on each flow.** Store the connection id and base URL in `metadata.n8n` at creation, so switching connections never breaks existing flows.
- **Server-side request forgery guard.** The DG server would fetch a URL the user typed. Require https; resolve the hostname and refuse private, loopback and cloud-metadata addresses; check on every call, not only on save.
- **Their execution quota.** Each run, including every demo visitor's form submission, counts against their n8n plan. n8n Cloud's API may not be available on the free trial. Verify.
- **Editor:** always a new tab. Their n8n is another site with its own login.

A and B are not exclusive: B's lookup order keeps A as the fallback. **Open question:** is B worth building at all, or does A plus a license cover the users we expect?

## 3. Settings UX requirements (owner, 2026-12-12)

The settings must let someone use n8n without getting bogged down. Draft requirements:

- **One "n8n" section** that shows a single state: *not connected* / *using the shared n8n* / *connected to your n8n* (with the host and "verified 2 minutes ago").
- **Connect is one action.** Ideally a button that runs the OAuth flow in §4. A pasted URL + API key is the fallback, with a **Test** button that reports a real result ("Connected — 3 workflows found", or the actual error in plain words).
- **No n8n vocabulary up front.** Webhook paths, callback URLs, service tokens and credential ids stay hidden. Show them only in an "Advanced" disclosure for debugging.
- **Where errors surface:** the n8n Flow viewer, not a toast that vanishes. If the connection is broken, the viewer says so and links to the settings section.
- **The viewer (do this first, it helps today):** a loading state over the editor frame, then after about 8 seconds an **Open in n8n** card that explains the first sign-in. A blocked iframe can't be detected reliably (browsers fire `load` on their own error page), so the timed fallback is the honest design.

## 4. OAuth: DG gives n8n its token (owner: "super important")

**Want:** the user's DG account issues the credential n8n uses to call DG, through a consent screen, instead of DG minting a service token behind the scenes and pushing it into n8n.

**What DG already has:** DG is its own OAuth authorization server for MCP: discovery at `/.well-known/oauth-authorization-server`, `app/api/mcp/oauth/{authorize,token,register}`, consent page `app/oauth/authorize/page.tsx`, logic in `lib/domain/mcp/oauth/`.

**Sketch:**
1. In n8n, the user adds a credential of n8n's generic **OAuth2 API** type (or a future "Digital Garden" node's credential), pointing at DG's authorize and token endpoints. n8n's redirect URI is `<their n8n>/rest/oauth2-credential/callback`, so DG must accept it as a registered client redirect.
2. The user consents in DG. n8n stores the access and refresh tokens and refreshes them itself.
3. The workflow callback routes (`requireCallbackRun`) accept an OAuth access token with a workflows scope, alongside today's service tokens.
4. The seeded flow's DG nodes use that credential instead of a minted one.

**Open questions:**
- **Audience and scope.** MCP tokens are bound to the MCP resource. Workflow callbacks need their own audience or scope (`workflows:callback`?) so an MCP token can't drive runs and the other way round.
- **The other direction.** n8n's public API has no OAuth; it takes API keys only. "Connect your n8n" in one click therefore needs either the user pasting an n8n API key once, or n8n-side support we don't control.
- **Create order.** Today DG creates the flow and its credential in one step. With OAuth the user must consent first. Does creating the first n8n Flow start the consent?
- **A Digital Garden node for n8n** (a community node package) would make the credential and the callbacks first-class in n8n's UI. That is a separate, larger idea.

## 5. Proposed order (when picked up)

1. Viewer: loading state + **Open in n8n** card (small; independent of every decision above).
2. Decide A vs A+B; check n8n's plan and license facts marked "verify"; record answers here.
3. OAuth for workflow callbacks (§4).
4. Settings section (§3), then the per-user connection if B is chosen.
