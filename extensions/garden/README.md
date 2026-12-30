# Garden lab

A screen that drops over the workspace, where several ways of showing folders as plants are
grown side by side. Plan: `docs/notes-feature/work-tracking/GARDEN-CANVAS-PLAN.md`.

**Who sees it:** the platform setting `garden.access` (`owner` by default, or `everyone`).

## Layout

- `types.ts`: the contract between the shell and a concept.
- `components/`: the shell (the bar's click area, the host that loads folders, the lab panel).
- `openings/`: how the garden arrives and leaves. Finished and self-contained; see its README.
- `settings/`: the Settings → Garden Canvas page. `server/access.ts` decides who sees any of it.
- `concepts/<id>/`: one idea each, with a `journal.md`.
- `concepts/index.ts`: the list the lab panel shows.

## Rules

1. A concept gets a plain element, a snapshot and two callbacks. It may use any engine.
2. Concepts never import each other. Shared code moves into the shell on purpose.
3. Vary one thing at a time: engine, look, or species rule.
4. Write the verdict in `journal.md`, including for ideas that lose. Quick notes and status
   can also be saved from the lab panel.
