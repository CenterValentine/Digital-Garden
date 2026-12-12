---
status: backlog — design not settled; revisit around 2026-12-19
created: 2026-12-12
owner_decisions_pending: hosting model, settings UX, OAuth handoff
---

# n8n for users — plan (backlog)

**Goal:** let people other than the owner build and run **n8n Flows** from DG, without them needing to understand API keys, webhooks or callback tokens. Getting real users onto n8n is what would justify paying for an n8n license, so the owner would rather talk to n8n early than restrict usage early (owner, 2026-12-12).

**Not building yet.** Three things are undecided: where users' flows run, what the settings look like, and how n8n gets a DG credential (§4). Build only after those are settled.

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
