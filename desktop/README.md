# Digital Garden — Desktop (Electron shell)

A thin **Electron** shell around the existing Next.js Digital Garden web app.
The web app stays the product. This shell adds desktop-only capabilities
(menus, global hotkeys, deep links, notifications, offline, local services)
and exposes them through a typed bridge. **Nothing in the web app is
reimplemented natively.**

Plan, decisions, and milestones:
[`docs/notes-feature/work-tracking/DESKTOP-APP-PLAN.md`](../docs/notes-feature/work-tracking/DESKTOP-APP-PLAN.md).

> Status: **M1.** Browser sign-in ("Link this Mac"), signed packaging
> (`is.thinketh.garden`), Electron fuses, deep links + Finder file opens, the
> native menu, window state, and the File Provider host lifecycle. Owner smoke of
> the installed app is pending (see the PR checklist).

---

## Layout

```
desktop/
  package.json            # isolated npm package (NOT a pnpm workspace member)
  electron.vite.config.ts # main + preload only; the renderer is the deployed web app
  src/
    shared/config.ts      # DG_DESKTOP_URL, session partition, origin helpers
    shared/messages.ts    # WebToNative / NativeToWeb contract + validating parser
    main/index.ts         # lifecycle, single-instance, permissions, navigation hardening
    main/windows.ts       # window creation, webPreferences, load-failure page
    main/navigation.ts    # in-app vs system browser vs new window policy
    main/bridge.ts        # IPC handler (authoritative sender-origin check)
    main/auth-handoff.ts  # "Link this Mac": loopback listener + PKCE + session/token install
    main/deep-links.ts    # digitalgarden:// + Finder open-file → one router
    main/finder.ts        # File Provider lifecycle via garden-fp (configure/register/status/unlink)
    main/menu.ts          # native menu (standard roles + app items)
    main/window-state.ts  # remembered size/position (off-screen safe)
    preload/index.ts      # contextBridge → window.dgNative (origin-gated)
  electron-builder.yml    # signing, entitlements, Info.plist (D6–D8), fuses
  build/                  # entitlements + after-pack.cjs (embeds the File Provider pieces)
```

## Why it's isolated from the main repo

Same arrangement as `mobile/`: own `package.json` and lockfile, excluded from
the root `tsconfig.json` and `eslint.config.mjs`, so Electron code never enters
`pnpm typecheck` / `pnpm lint`. Uses **npm**, because Electron packaging and
pnpm's symlinked `node_modules` don't mix without extra config.

## Install & run

```bash
cd desktop
npm install

npm run dev:prod     # loads https://davidvalentine.org/content
npm run dev          # loads http://localhost:3015/content — start `pnpm dev`
                     # (and `pnpm dev:collab`) from the repo root first
DG_DESKTOP_URL=http://localhost:3017/content npm run dev   # a `pnpm dev -wt` port

npm run typecheck
npm run build        # → out/main, out/preload
```

> **`ELECTRON_RUN_AS_NODE`.** Tools that run inside an Electron host (VS Code's
> extension host, and anything it spawns) set this, and it makes Electron
> behave as plain Node (`require("electron")` returns a path string; `app` is
> undefined). The npm scripts clear it with `env -u`. If you invoke `electron`
> directly, do the same.

## Rebuild and install (one command)

From the repo root:

```bash
pnpm desktop:rebuild                # build everything, check it, install to /Applications, open
pnpm desktop:rebuild --no-install   # build and check only
pnpm desktop:rebuild --no-finder    # skip the Swift side (no Finder integration)
pnpm desktop:rebuild --dmg          # also make a DMG
```

[`scripts/rebuild.mjs`](scripts/rebuild.mjs) runs `xcodegen` (cached), the
Release `xcodebuild` of `native/file-provider`, `npm ci` when the lockfile
changed, and `npm run package` with `DG_FP_PRODUCTS` set. It then checks the
result: the signature verifies, the bundle ID, the extension and `garden-fp` are
embedded, and the extension is still sandboxed. **If a check fails, nothing is
installed.** Otherwise it quits the running app, swaps the bundle (the old one is
kept until the copy succeeds), re-registers it with LaunchServices, restarts the
poller, opens the app and prints `garden-fp --status`, including the System
Settings switch if My Garden is off.

A pinned Dock tile from `npm run dev` points at `node_modules`' Electron.app,
not the installed app. Pin the installed one instead.

## Package by hand (signed .app)

```bash
# With the Finder (File Provider) extension embedded: point at a RELEASE build
# of desktop/native/file-provider (a Debug build is refused: its executable is
# split into a stub + *.debug.dylib).
DG_FP_PRODUCTS=<…>/build/Build/Products/Release npm run package   # → dist/mac-arm64/Digital Garden.app
DG_FP_PRODUCTS=<…>/build/Build/Products/Release npm run dist      # → also a DMG

DG_FP=off npm run package   # without Finder integration, on purpose
```

Packaging **fails** when `DG_FP_PRODUCTS` is unset and `DG_FP=off` isn't given.
It used to build without Finder silently, and installing that build hid My Garden.

- **Signing (D6):** Apple Development, team `NL5KNKV4FU`, no provisioning
  profile, hardened runtime, not notarized. App Group
  `NL5KNKV4FU.is.thinketh.garden` (team-prefixed works without a profile).
- **Identity (D7):** bundle ID `is.thinketh.garden`; the extension is
  `is.thinketh.garden.FileProvider`. `CFBundleVersion` is a UTC timestamp
  (`YYYYMMDDHHmm`), so every build outranks older copies, including Xcode
  build products registered under the same bundle ID.
- **Document types (D8):** `.dgnote` (conforms to Markdown + plain text),
  `.dgchat`, `.dgworkflow`, owned by the app; `digitalgarden://` URL scheme.
- **Electron fuses:** run-as-node, `NODE_OPTIONS` and `--inspect` are off;
  cookie encryption and asar integrity are on. Without them any local process
  could run code *as this app* (its mic grant, its App Group).
- `build/after-pack.cjs` embeds the extension, the helper (`garden-fp`) and
  the poller LaunchAgent, and signs them with their own entitlements before
  the app is signed. Install into `/Applications` for Finder to work: hidden
  folders like `.claude/` trip the extension's sandbox.

## Sign-in ("Link this Mac")

Passkeys can't complete inside Electron, so the app signs in through your
default browser: **Sign in with your browser** on the sign-in page, or
*Digital Garden → Sign In with Browser…*. The browser opens `/desktop/link`,
you confirm, and the browser returns to a one-shot listener on
`127.0.0.1:<port>`. The app redeems the code with its PKCE verifier and gets a
web session (cookie) plus a `garden:sync` token for Finder (listed in
Settings → MCP). Server side: `lib/domain/desktop/link.ts`.

Dev test hook: `DG_DESKTOP_NO_BROWSER=1 npm run dev` logs the link URL instead
of opening a browser (ignored in packaged builds).

Session data (cookies, IndexedDB, Y.js note cache) lives in the
`persist:garden` partition under
`~/Library/Application Support/digital-garden-desktop/`, and survives relaunches.

## Security posture

- `contextIsolation`, `sandbox`, no `nodeIntegration`, no `<webview>`.
- `window.dgNative` is exposed **only** to the top frame of the app origin.
  The main process re-checks the sender frame on every IPC message and drops
  anything that fails `parseWebToNativeMessage`.
- Permissions are allowlisted (`media`, clipboard, notifications, fullscreen)
  and only for the app origin.
- Off-origin navigation goes to the system browser. `accounts.google.com`
  stays in-window so the session cookie lands in the shell's jar (mobile's
  lesson). The `window.open` policy is an open TODO in `main/navigation.ts`.

## Gates

From the repo root (both run in `pnpm build`):
- `pnpm desktop:link:check`: loopback-only redirect, S256 PKCE (RFC 7636 test
  vector), input shapes.
- `pnpm native-shell:contract:check`: the `web:*` messages in
  `lib/native-shell/client.ts` and `src/shared/messages.ts` match, each has a
  parser case, and every capability the web checks for is advertised.

From `desktop/`: `npm run typecheck`, `npm run build`.

## M0 risk checks

| Check | Result |
|---|---|
| Shell loads prod; bridge on app origin only; no Node globals in page | ✅ 2026-11-18 |
| Signed-out launch → `/sign-in?from=/content` → Google OAuth in-window | ⚠️ not UA-blocked, but **passkeys never prompt** (Electron has no WebAuthn authenticator UI). Use "Try another way" for now; M1 adds system-browser sign-in |
| Google sign-in via "Try another way" | ✅ 2026-11-18 |
| Relaunch → still signed in | ✅ 2026-11-18 |
| TipTap: typing, slash menu, `[[` wiki-link autocomplete, IME/emoji, rich paste, spellcheck | ✅ 2026-11-18 |
| AI chat streams; reload mid-stream resumes | ✅ 2026-11-18 |
| Upload: two-phase R2 + drag-in from Finder; stored image/PDF render | ✅ 2026-11-18 |
| Hocuspocus connects; two windows on one note show live presence | ✅ 2026-11-18. Surfaced web bug [#319](https://github.com/CenterValentine/Digital-Garden/issues/319): scroll jumps to top on collab sleep/wake (not desktop-specific) |
| Excalidraw + Mermaid render and edit | ✅ 2026-11-18 |
| Mic permission for speech-to-text | ✅ 2026-11-18 |
| External links → system browser | ✅ 2026-11-18 |
