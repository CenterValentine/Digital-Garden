---
date: 2027-01-02
branch: ci/build-gates-file
---
**January 2, 2027** *(branch `ci/build-gates-file`; no migration)* — Build gates live one per line in `scripts/build-gates.txt`

`pnpm build` and CI now read their gates from one file, where two branches can
each add a gate without a merge conflict. The gates used to be steps on the
one-line `build` script, which was in 32 of the 33 `package.json` conflicts since
October 1. `pnpm ci:gates` also checks the list before running it: a listed gate
with no script, or a `*:check` script that nothing runs, now fails. The same gates
run in the same order as before. The one change is in local builds, where the two
workspace smokes now run before lint instead of after it.
