# Garden File Provider (helper + extension)

A Swift host and a replicated File Provider extension that put the garden in Finder's
sidebar as **My Garden**. The extension talks to the sync API directly
([FILE-PROVIDER-SYNC-API.md](../../../docs/notes-feature/work-tracking/FILE-PROVIDER-SYNC-API.md)).
The host is the helper that the Desktop app runs. Plan:
[FILE-PROVIDER-PLAN.md](../../../docs/notes-feature/work-tracking/FILE-PROVIDER-PLAN.md).

IDs (owner decision 2026-12-04):

| | |
|---|---|
| App | `is.thinketh.garden` |
| Extension | `is.thinketh.garden.FileProvider` |
| App Group | `NL5KNKV4FU.is.thinketh.garden` |
| Note type | `is.thinketh.garden.note` (`.dgnote`) |

Signing uses Apple Development on the free Personal Team, with no provisioning profile. The
team-prefixed App Group doesn't need one. The sync token is stored in the App Group, not the
Keychain.

Until M1's packaged Electron app exists, the host builds as a standalone app,
`/Applications/Garden FP Spike.app`. In Phase 3, Electron bundles this binary and execs it.

## Build and install

```bash
cd desktop/native/file-provider
xcodegen
xcodebuild -project GardenFileProviderSpike.xcodeproj -scheme GardenSpike -configuration Debug -derivedDataPath build -allowProvisioningUpdates build
rm -rf "/Applications/Garden FP Spike.app"
cp -R "build/Build/Products/Debug/GardenSpike.app" "/Applications/Garden FP Spike.app"
```

Run it from `/Applications`. Hidden folders such as `.claude/` trip sandbox denials for
File Provider extensions.

**Enable it once.** After the first `--register-domain`, open System Settings → General →
Login Items & Extensions → Extensions → **File Providers** (ⓘ) and switch on the app.
Until you do, the Finder folder hangs and logs show `-2011 "Sync is not enabled"`. The
setting survives reinstalls, but a new bundle ID counts as a new app.

## Helper commands

These are what the Desktop app runs. Each prints one JSON object to stdout and exits 0 on
success or 1 on failure (`{"ok":false,"error":"…"}`). Logs never go to stdout.

```bash
H="/Applications/Garden FP Spike.app/Contents/MacOS/GardenSpike"
"$H" --configure https://garden.example < token-file
"$H" --register-domain "My Garden"
"$H" --resolve ~/Library/CloudStorage/…/Notes/Plan.dgnote
"$H" --signal
"$H" --install-poller
"$H" --remove-poller
"$H" --remove-domain
"$H" --status
```

- `--configure <url>` writes the server and token to the App Group with mode 0600. The token
  comes on stdin, never as an argument, so it never shows in a process list.
- `--register-domain [name]` adds the location, or renames it. The name defaults to "My Garden".
- `--resolve <path>` returns `{"kind":"item"|"contents"|"root"|"trash","contentId":…}`. A note's
  contents folder resolves to its note. A path outside the garden fails, including iCloud
  Drive, which is a File Provider domain too.
- `--signal` makes the extension pull changes now.
- `--install-poller` starts the login agent that checks for changes in the background.
  `--remove-poller` stops it.
- `--remove-domain` removes the location and forgets this Mac's copy.
- `--status` returns `registered`, `displayName`, `userEnabled`, `configured` and `poller`. A new
  location is off until the user switches it on in System Settings, and `userEnabled:false` is
  the cue to send them there.

The host is **not sandboxed**, so `--resolve` can read any path Finder hands it. The extension
is sandboxed.

## Fake server (Phase 0)

A separate domain, "Garden (fake server)", is backed by a fake server in the App Group. Use
it to try Finder behaviour without a garden:

```bash
open -n -a "/Applications/Garden FP Spike.app" --args --seed-register      # or --remove
open -n -a "/Applications/Garden FP Spike.app" --args --offline on         # or off (signals on reconnect)
open -n -a "/Applications/Garden FP Spike.app" --args --remote-edit Readme.txt
```

The host window has the same controls.

## Watch it work

```bash
log stream --level debug --predicate 'subsystem == "is.thinketh.garden"'
```
