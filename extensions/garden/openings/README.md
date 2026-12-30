# Garden openings

How the garden arrives over the workspace and leaves it. **Finished work: the plant lab
does not need to read anything here.** The boundary is `GardenScreen.tsx`, which takes
`ready` and children and knows nothing about what it shows.

- `choices.ts`: the ids, names and descriptions a user chooses from (Settings → Garden Canvas).
- `presets.ts`: how each one moves. `Record` over the ids, so a choice without a preset fails typecheck.
- `GardenScreen.tsx`: the screen. It draws the parts below according to the preset.
- `GardenLine` (dropping edge), `GardenPage` (page turn), `GardenHaze` + `GardenFog` / `GardenRain` (weather).

## Rules the owner settled on while choosing

- Nothing switches on or off; shadows and light gather and fade, in both directions.
- A glimmer passes once as an edge sets off, each way, and stays on the edge.
- Speed varies so smoothly that no change of gear can be picked out.
- Animate only `transform` and `opacity`. Turning back halfway carries on from where it is.
