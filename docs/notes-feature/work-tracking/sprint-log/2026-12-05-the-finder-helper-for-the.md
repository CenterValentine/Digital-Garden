---
date: 2026-12-05
---

## December 5, 2026 — The Finder helper for the Desktop app (on #336)

Three commits on `feat/desktop-m1` (PR #336, Desktop M1). Details: `FILE-PROVIDER-PLAN.md` Phase 3.

### Shipped (on the PR)
- ✅ Shipping IDs `is.thinketh.garden` / `.FileProvider` / App Group `NL5KNKV4FU.is.thinketh.garden`; token in the App Group (Keychain code removed).
- ✅ Helper commands Electron execs: `--configure`, `--register-domain`, `--resolve`, `--status`, `--signal`, `--remove-domain`, pollers.
- ✅ Debug builds = `is.thinketh.garden.dev` dev host; Release (embedded) = shipping IDs at version 0.

### Owner (pending)
- ⚪ #336 smoke: install to /Applications, sign in, switch My Garden on in System Settings, note the sidebar label, open a `.dgnote`, Remove My Garden.
- ⚪ After 2026-12-11: confirm a build with no provisioning profile still loads after a week.
- ⚪ Decide: tag sync between Finder and the garden.
