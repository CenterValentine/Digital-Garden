# File Provider spike (Phase 0)

The spike is a standalone Swift host app plus a replicated File Provider extension, backed by
a fake server in the App Group container. It shows whether a free Personal Team can sign and
load the extension, and how placeholders, eviction, offline retry, and conflicts behave. It has
no server, no Electron, and no web code. The plan and checklist are in
[FILE-PROVIDER-PLAN.md](../../../docs/notes-feature/work-tracking/FILE-PROVIDER-PLAN.md).

## Build and install

```bash
cd desktop/native/file-provider
xcodegen
xcodebuild -project GardenFileProviderSpike.xcodeproj -scheme GardenSpike -configuration Debug -derivedDataPath build -allowProvisioningUpdates build
rm -rf "/Applications/Garden FP Spike.app"
cp -R "build/Build/Products/Debug/GardenSpike.app" "/Applications/Garden FP Spike.app"
open "/Applications/Garden FP Spike.app"
```

Run it from `/Applications`. Hidden folders such as `.claude/` trip sandbox denials for
File Provider extensions.

**Enable it once.** After the first **Seed + register**, open System Settings → General →
Login Items & Extensions → Extensions → **File Providers** (ⓘ) and switch on **Garden FP
Spike**. Until you do, the Finder folder hangs and logs show `-2011 "Sync is not enabled"`.
The setting survives reinstalls.

## Drive it from a terminal

```bash
open -n -a "/Applications/Garden FP Spike.app" --args --offline on      # or off (signals on reconnect)
open -n -a "/Applications/Garden FP Spike.app" --args --remote-edit Readme.txt
```

Scripted launches do their work and quit, with no window or Dock icon.

## Watch it work

```bash
log stream --level debug --predicate 'subsystem == "org.davidvalentine.garden.fpspike"'
```

The host window's **Seed + register** button adds "Digital Garden" under Locations in Finder.
**Server unreachable** makes every client call fail, which is how offline edits and retries
are tested. **Remote edit Readme.txt** simulates a change made somewhere else.

## Remove

Click **Remove domain** in the host window, then delete `/Applications/Garden FP Spike.app`.
