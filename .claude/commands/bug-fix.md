---
description: Attempt the high-confidence bugs from the bug-squash plan docs, as commits on the standing bug-squash PR.
allowed-tools: Bash, Read, Write, Edit, Glob, Grep
---

# Bug fixer — plan docs → commits on the standing bug-squash PR

Take the `/bug-triage` plan documents and fix the bugs they mark safe to attempt. Each fix
is **one commit on the standing bug-squash PR**, the one open PR labelled `bug-squash`.
Never open a PR per bug. The owner reviews one round of bug squashing as one PR. You never
merge anything and you never tick a smoke box: the owner smokes the PR, and `/pr-closeout`
closes each ticked bug after the merge.

Your output is an honest, reviewable artifact. A PR that says exactly which gates ran and
what they returned is worth more than one that implies a green it never saw.

## Step 1 — Find the standing PR and its plans

```bash
gh pr list --state open --label bug-squash \
  --json number,title,headRefName,body,createdAt --jq 'sort_by(.createdAt)'
```

Use the oldest if there is more than one, and name the others in your report. If **none**
is open, **stop and report that**. `/bug-triage` opens the standing PR. Do not open one
yourself, and do not triage the issues yourself. Planning is `/bug-triage`'s job, and doing
it here would skip the liveness gate and the ranking policy.

Check out its branch and bring it up to date with `main`, so each fix is built and gated
against current code:

```bash
git fetch origin main <headRefName>
git checkout -B <headRefName> origin/<headRefName>
git merge --no-edit origin/main
```

If the merge conflicts, run `git merge --abort`, stop, and report. Do not resolve conflicts
in code you did not write.

The candidates are the bugs planned in `docs/notes-feature/work-tracking/bug-squash/` on
this branch whose issue is **still open** (`gh issue view <n> --json state`) and that have
**no `Smoke #<n>` line in the PR body yet**. Take the newest week's doc first. Go to older
docs only when the newer ones leave fewer than three eligible bugs.

## Step 2 — Decide what you are competent to attempt

A bug is eligible only when **every** condition holds:

- its At-a-glance row says **Confidence: high** or **medium**;
- its estimate is **S** or **S–M**;
- its **Blocked on** heading, if present, survives the re-check below;
- the fix touches none of the exclusions below.

**Medium confidence is in scope on purpose.** The point of the run is to squash bugs,
and the owner would rather receive a reviewable attempt that turns out wrong than an
empty week. A medium-confidence attempt is still a real attempt: diagnose it properly,
gate it properly, and say plainly in the PR body which part you are least sure of so
the smoke test targets that. If the diagnosis collapses while you work, abandon the bug
and report why — do not ship a guess dressed as a fix.

**Re-check every "Blocked on" before you honour it.** That heading records what *one
prior headless run* could not do, not a permanent property of the bug. It disqualifies
the bug only when it names **a specific runtime observation** *and* reading the code
cannot supply it. Spend a few minutes trying first: read the handler, the call sites on
both sides of the boundary, and any sibling component doing the same job correctly. A
blocker that dissolves on inspection was never a blocker — clear it, note in the PR body
that you did, and proceed. (This is not hypothetical: #80 sat blocked on "which mismatch
fired" while the answer was two `if` statements in the components it names.)

**Hard exclusions — abandon the bug, do not attempt a partial fix:**

| Area | Why |
|---|---|
| `prisma/**`, any schema change or migration | human-owned; migrations are the owner's to write |
| `lib/domain/collaboration/**`, the Y.Doc write path | the plausible fix is the forbidden one here — see `CONTENT-LOAD-CASCADE.md` §9.4 |
| A new TipTap `Node.create` / `Mark.create` | needs a `Server*` variant in three extension sets plus a schema-version bump |
| `extensions/publishing/blocks/**` | five required surfaces and a post-merge Hocuspocus redeploy |
| A new extension module | the templates → block → extension ladder is a design decision, not a bug fix |

**Attempt at most three bugs per run.** Three reviewable fixes beat six you will not read,
and the run has to finish. Report every bug you skipped and the specific condition that
disqualified it — a silent cap reads as "nothing else was fixable", which is a lie.

If your work on a bug reveals that it *does* reach an excluded area — you discover the
real fix is in the collab path — **stop that bug immediately**, discard its work (Step 4),
and report it. Do not push a partial fix, and do not route around the exclusion.

## Step 3 — Prepare the environment once

The committed Prisma client on `main` is stale, so `typecheck` fails confusingly without
a regenerate:

```bash
pnpm install --frozen-lockfile
npx prisma generate
```

Do this once, before the first bug, not per bug.

## Step 4 — One commit per bug, on the standing branch

Before starting a bug, note the commit you are on (`git rev-parse HEAD`). If you abandon
the bug, `git reset --hard <that sha>`. This discards only your own unpushed work for that
bug. Never reset past it, and never rewrite a commit that is already on the remote.

Follow the plan's **Approach**, but the plan is a starting point, not an instruction you
must obey — if the code contradicts it, trust the code and say so in the PR. Read the
surrounding code and match its conventions: this repo has a house style, and a fix that
reads as foreign is a worse fix.

Keep each change **minimal and on-topic**. Do not opportunistically refactor, reformat, or
fix unrelated things you notice; note them for the owner instead. A fix commit that also
rewrites a neighbouring component is not reviewable.

Commit each bug's fix as one commit, titled `fix(<area>): <what changed>`. Describe the
change, not the issue number, and name the issue in the commit body.

## Step 5 — Gates, reported honestly

Run them for each bug before you commit it, in this order. Each step must pass before the
next one runs:

```bash
pnpm typecheck
pnpm lint
NODE_OPTIONS='--max-old-space-size=8192' pnpm build
```

- **typecheck must pass.** If it fails and you cannot fix it cleanly, abandon the bug.
- **lint must pass with no new warnings.** The `--max-warnings` ratchet only goes down —
  never raise the number in `package.json` to get a fix through.
- **build is best-effort.** It is expensive and may run out of memory or time out in this
  environment. If it does not complete, that is an acceptable outcome — record exactly
  what happened. Run it once after the last bug rather than once per bug if time is short,
  and say which you did.

**Never state that a gate passed unless you ran it and saw it pass.** "build: not run —
OOM at the compilation phase after 6 min" is a useful sentence. "Gates green" when the
build never finished is a false report, and the owner merges on the strength of these
lines.

## Step 6 — Push and update the standing PR

```bash
git push origin HEAD:<headRefName>
```

Then edit the PR's **live** body. Fetch it with `gh pr view <n> --json body`, change only
what is listed below, and write it back with `gh pr edit <n> --body-file`. Never rebuild
it from scratch. The owner may already have ticked boxes in it, and a rewrite can erase a
tick.

Under `## Fixes` (replacing `None yet.` the first time), add one entry per bug:

```markdown
### #<n> — fix(<area>): <what changed>

<One sentence on the defect and the change.>

- <specific change>

Diagnosis: <why it broke, citing `path/to/file.ts:123`>
Least sure of: <for a medium-confidence fix, the part the smoke test should target>

**Gates:** typecheck ✅ · lint ✅ (no new warnings) · build ⚠️ not completed — OOM after 6 min
```

Under `## Pre-merge checklist`, append the bug's smoke line **verbatim from the plan doc,
unchecked**:

```markdown
- [ ] **Smoke #<n>:** <the exact line from the plan doc>
```

That smoke line is load-bearing: ticking it is what authorizes `/pr-closeout` to close the
issue once the PR merges. Copy it exactly. Do not reword it, and do not tick it. Leave
every existing line exactly as it is, ticked or not, and leave the title and draft state
alone.

**Never merge.** Never push to `main`. Never tick a checkbox. Never close an issue — this
command does not touch the issue tracker at all.

## Step 7 — Report

Finish with a plain summary: the standing PR's number, a line per bug attempted with its
commit SHA and real gate results, a line per bug skipped with the disqualifying condition,
and anything you abandoned mid-way with the reason. If nothing was eligible, say exactly
that and push nothing. An honest empty run is a fine outcome and much better than a
speculative fix.
