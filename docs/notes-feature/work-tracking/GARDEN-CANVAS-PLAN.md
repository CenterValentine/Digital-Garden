---
status: lab shell and first concept built on feat/garden-lab (2026-12-29); garden design itself not scheduled
created: 2026-12-29
owner_decisions: engraved look; a plant is a top-level folder; name is Garden / garden canvas; arranging by hand vs automatic left open (ideally both)
---

# Garden canvas: engine, performance, plant growth and file formats

The garden canvas shows workspaces, folders and notes as plants. Clicking the empty area of
the top bar lowers it over the current view like a projector screen. Later, clicking a branch
or leaf opens the note.

**Recommendations**

1. **Engine:** three.js, driven through React Three Fiber, with its WebGPU renderer and TSL
   shaders for the engraved look. Babylon.js is the runner-up.
2. **Switching:** keep the notes loaded underneath, and run only one side at a time.
3. **Growth:** grow a branching skeleton from your folders first, then turn it into 3D shapes.
4. **File format:** GLB (`model/gltf-binary`) for finished models, plus a small "plant recipe"
   of our own as the real source.

## 1. Which engine

| Engine | Download* | For | Against |
|---|---|---|---|
| **three.js + React Three Fiber** | 256 kB | Fits our React code and shared state directly. Most plant and tree examples are written for it. Reads and writes GLB. | It's a library, not a full engine: we build camera limits, picking and quality control from parts. |
| **Babylon.js** | 191 kB at start, up to 491 kB | A complete engine with an inspector, picking and cameras built in. Strong WebGPU support. | React bindings are small community projects (react-babylonjs, reactylon). Fewer plant examples. |
| **PlayCanvas** | 564 kB | Fast, game-oriented, has a visual editor. | Heaviest here, and built around games we aren't making. |
| **OGL** | 16 kB | Tiny. | We would write lighting, shadows and model loading ourselves. |

*Compressed, measured 2026-12-29 by bundling one small lit scene in each engine's current
version. React itself is excluded because the app already loads it. Real features add to every
row. Bare three.js without React Three Fiber measured 139 kB.

**Why three.js.** All four can draw this garden smoothly; a garden is a light scene by game
standards. What separates them is the cost of living inside our app, and three.js wins there.
`three`, `@react-three/fiber` and `@react-three/drei` are already in `package.json`, and no
app code imports them, so there is no new dependency and nothing to migrate.

**When Babylon would win:** if the garden became a walk-through world with physics and
characters.

**The engraved look decides the renderer.** WebGPU is the newer, faster way for browsers to
reach the graphics chip, and
[all major browsers now support it](https://web.dev/blog/webgpu-supported-major-browsers),
though not on every platform. Engraving (outlines and hatching) needs custom shading. In
three.js the durable way to write it is TSL, its shading language, which runs on both WebGPU
and the older WebGL. That means three.js's WebGPU renderer, which falls back to WebGL where
WebGPU is missing.

- three.js still calls that renderer
  [experimental](https://github.com/mrdoob/three.js/blob/dev/manual/pages/webgpurenderer.html),
  while saying the older WebGL renderer will get no large new features.
- It adds about 96 kB compressed (235 kB against 139 kB, bare three.js).
- Prototype it first. If it's unstable, the fallback is the WebGL renderer with custom GLSL
  shaders, rewritten later.

**Making it look engraved.** Leaves can be hand-drawn images on flat cards, one instruction for
thousands of them. Only bark hatching and outlines need shading code. three.js ships outline
passes to start from, and [Deussen and Strothotte (2000)](https://graphics.uni-konstanz.de/publikationen/Deussen2000ComputergeneratedPen/index.html)
describe pen-and-ink trees from a skeleton plus simplified foliage.

**Settled: the garden is 3D.** Depth, turning and light are wanted, with calm movement. A 3D
engine can also show flat ideas, but a 2D renderer can't show 3D ones.

**Not measured yet:** rendering speed. The comparison above rests on download size and fit.

## 2. Moving between canvas and notes smoothly

The rule: **the hidden side does no work, and neither side is rebuilt.**

**Lowering the screen**

- Mount the canvas once, beside the notes layout, below the 56px top bar (`NotesNavBar`).
- Slide it with a CSS transform. Never animate its height: every size change makes the
  graphics chip reallocate the picture.
- Load the 3D code on first use, starting when the pointer rests on the bar. People who never
  open the garden never download it.
- On later openings, show a saved picture of the last view at once, then swap in the live scene.

**While the garden is down**

- Leave the notes mounted, so unsaved edits, collaboration, tabs and scroll position survive.
- Once the screen has landed, set the notes to `visibility: hidden` and `inert`. Avoid
  `display: none`: it gives the resizable panels a size of zero and loses scroll positions.
- Hiding them also stops the frosted-glass blur, which is costly to redraw. The app uses blur
  in about 150 places.
- Draw only when something changes ([`frameloop="demand"`](https://r3f.docs.pmnd.rs/advanced/scaling-performance)).
  Gentle wind can run at a reduced rate and stop when idle, using `lib/core/engagement`.

**While the garden is up:** drawing stops completely. After a few minutes, free the graphics
memory and keep only the saved picture.

**Inside the scene**

- Compute growth in a background worker so typing and scrolling never wait for a plant.
- Cache each plant, and regrow only the one whose folder changed.
- Draw all leaves of a kind in one instruction ("instancing"). The React Three Fiber docs advise
  a few hundred draw instructions at most, with 1,000 as the ceiling. One instruction can cover
  hundreds of thousands of leaves.
- Show distant plants with less detail, and lower the resolution if frames start to slip.

**Proposed targets, to be tested in a prototype**

| Measure | Target |
|---|---|
| Frame rate while the screen moves | 60 fps, no dropped frames |
| Reopening the garden | first picture within 100 ms |
| Draw instructions per frame | under 200 |
| Graphics work while the garden is up | none |
| Typing speed in notes after 20 open/close cycles | unchanged, with no memory growth |

The top bar is hidden in full screen and in some phone layouts, so the garden needs a second
way in, such as a command or shortcut.

## What you interact with: the skeleton

The botany rules decide what the plant is. The renderer only draws it.

```
folders and notes  →  growth rules  →  skeleton  →  renderer  →  screen
                      (botany)         (branch = folder,   (three.js)
                                        leaf = note)
click  →  renderer reports which shape was hit  →  skeleton gives the note ID  →  note opens
```

- The **skeleton** is our own data. Every branch knows its folder and every leaf knows its note.
- The **renderer** can report which copy of an instanced leaf was clicked. We look that number
  up in the skeleton.
- **GLB plays no part in clicking.** It is for export, sharing and imported ornaments.
- Small leaves will need a larger invisible click area.

## 3. How plants grow: the science and its names

- **Plant morphology:** the study of plant form.
- **Morphogenesis:** how that form develops. This is the closest single name for what you're
  asking about, and it connects to your knowledge of cell patterns.
- **Phyllotaxis:** how leaves, petals and seeds are arranged around a stem.
- **Plant architecture:** the overall branching plan of a species.
- **Algorithmic botany:** all of this as computer models. Search this term first. The research
  version is "functional-structural plant modelling".

**From cells to a tree.** Cells at the growing tip compete for the hormone auxin. Where it
gathers, a new leaf starts, and each new leaf pushes the next one away. That spacing produces
the spirals, and repeated branching produces the tree.

**Principles for a first version**

| Principle | What it gives us |
|---|---|
| **L-systems:** rules that rewrite a stem into stem plus branches | Ferns, flowers and shrubs; a natural match for nested folders |
| **Space colonization:** branches grow toward free space | Natural tree crowns, and neighbours that don't collide in a small garden |
| **Golden angle, about 137.5°:** the turn between one leaf and the next | Even leaf spirals and flower heads from one line of maths |
| **Leonardo's rule:** a branch's cross-section roughly equals the sum of its children's | Believable thickness, so a folder's limb thickens as notes are added |
| **Architectural models:** 23 basic tree plans | A ready list of distinct species |

Two rules of our own:

- **Same folder, same plant.** Randomness is seeded from the item's ID, so a plant is
  recognisable every time. Adding a note adds a leaf and doesn't reshuffle the tree.
- **Plants are drawn from the existing folders.** Following product principle 1, the garden
  shouldn't become a second place to organise things. A plant's position may be the only new
  thing we store.

**Free to read**

- [The Algorithmic Beauty of Plants](https://algorithmicbotany.org/papers/abop/abop.pdf)
  (Prusinkiewicz and Lindenmayer). Start here.
- [Modeling Trees with a Space Colonization Algorithm](https://algorithmicbotany.org/papers/colonization.egwnp2007.html)
  (2007) and [Self-organizing tree models](https://algorithmicbotany.org/papers/selforg.sig2009.html).
- [The group's full paper list](https://algorithmicbotany.org/papers/), covering leaves, flowers
  and bark.
- [Plant Architecture](https://pmc.ncbi.nlm.nih.gov/articles/PMC2802949/) (Barthélémy and
  Caraglio, 2007), a review of the branching plans.
- [Fibonacci spirals may not need the Golden Angle](https://pmc.ncbi.nlm.nih.gov/articles/PMC10095852/):
  the spiral emerges from growth instead of being built in.
- [Leonardo's rule in trees](https://arxiv.org/abs/1105.2591).
- [On Growth and Form](https://www.gutenberg.org/ebooks/55264) (D'Arcy Thompson), on Project
  Gutenberg.

**Worth buying for a knowledge base**

- *Tropical Trees and Forests: An Architectural Analysis* (Hallé, Oldeman and Tomlinson, 1978):
  the source of the 23 models. I found no free copy.
- *Plant Form: An Illustrated Guide to Flowering Plant Morphology* (Adrian Bell): strong on
  visual vocabulary.

The papers explain the maths well. The gap for books to fill is **per-species numbers**: branch
angles, leaf spacing and proportions. "Free to read" isn't "free to republish": *The Algorithmic
Beauty of Plants* is marked all rights reserved, so keep a knowledge base built from it private.

## 4. File formats, and room for AI-made trees

| Format | MIME type | Use here |
|---|---|---|
| **GLB** (glTF, one file) | `model/gltf-binary` | **The standard for finished models.** Made for the web; Blender and three.js read and write it |
| glTF (JSON plus separate files) | `model/gltf+json` | Same content, readable; useful for debugging |
| USDZ | `model/vnd.usdz+zip` | Apple AR viewing; export only |
| USD (text) | `model/vnd.usda` | Film and studio pipelines; not needed now |
| OBJ, with MTL materials | `model/obj`, `model/mtl` | Old and universal; import only |
| STL, 3MF | `model/stl`, `model/3mf` | 3D printing |
| Collada, X3D | `model/vnd.collada+xml`, `model/x3d+xml` | Older formats; skip |
| KTX2 (textures) | `image/ktx2` | Compressed bark and leaf images inside a GLB |
| FBX, PLY | none registered | FBX: convert to GLB. PLY: scans and point clouds |

All types above are from the [IANA registry](https://www.iana.org/assignments/media-types/media-types.xhtml).
The glTF add-ons we'd want (mesh compression, instancing, KTX2 textures) are
[ratified by Khronos](https://github.com/KhronosGroup/glTF/tree/main/extensions).

**A GLB alone isn't enough.** It is a finished shape that doesn't know which branch is which
folder. So use layers:

```
your folders + species  →  plant recipe  →  skeleton  →  3D shape  →  GLB
                           (JSON, seed)     (branches carry note IDs)
```

- The **recipe** is small, editable and the source of truth.
- The **skeleton** is what makes leaves clickable. Each branch keeps its note's ID, and glTF's
  `extras` field can carry that ID into the GLB.
- **Your future AI should produce recipes or skeletons, not finished shapes.** Its trees would
  then be clickable, able to grow and drawn in the garden's style. Current research points the
  same way: [one 2025 model](https://arxiv.org/abs/2502.04762) generates tree skeletons, including
  growing ones, and [a 2026 one](https://www.cg.tuwien.ac.at/research/publications/2026/grammatikaki-2026-treesformer/)
  writes L-system rules.
- GLBs from anywhere else can still be placed as ornaments, or as a plant that opens one item.

[ez-tree](https://github.com/dgreenheck/ez-tree) (MIT, built on three.js) is good for trying
looks quickly. Don't ship it as is: its package is about 4 MB, and its trees don't know about notes.

## 5. The garden lab: growing several ideas

The first thing to build is not a garden but a place to grow several, side by side.

**The shell** (one, shared by every idea)

- Clicking the empty area of the top bar lowers the screen.
- A panel on the screen switches between ideas ("concepts").
- It reads your folders once and hands every concept the same snapshot: plants (top-level
  folders), branches (subfolders) and leaves (notes).
- It opens notes when a concept reports a click, and measures speed.

**A concept** (one per idea, each in its own folder under `extensions/garden/concepts/`)

```ts
interface GardenConcept {
  id: string;
  title: string;
  engine: "three" | "babylon" | "2d";
  load(): Promise<{ mount(el: HTMLElement, garden: GardenSnapshot, on: GardenEvents): GardenHandle }>;
}
interface GardenHandle { pause(): void; resume(): void; dispose(): void }
```

A concept gets a plain page element, so it can use any engine. Only the selected one is loaded,
and it is fully disposed of when you switch.

**Keeping it tidy**

- Concepts never import each other. Anything shared moves into the shell on purpose.
- Three things vary independently: the **engine** (what draws), the **look** (engraved or
  other) and the **species rule** (which plant a folder becomes). Change one at a time, or you
  can't tell which one won. To compare engines, build the same concept twice.
- Each concept has a journal file: the question it tests, what was tried, measurements, the
  verdict and why. Its status is *growing*, *winner* or *composted*. Losing ideas get a reason
  written down too.

**Proposed scorecard**

| Question | How it's judged |
|---|---|
| Can you find a note quickly? | you |
| Is it beautiful, and calm? | you |
| Does the plant's shape tell you something true about the folder? | you |
| Does it run smoothly? | measured, against section 2 |
| How hard is it to take further? | noted while building |

**Only you see it, including in production**

- One instance setting, `garden.access`: `owner` (default) or `everyone`, declared in
  `lib/domain/platform-settings/registry.ts`. A missing row reads as the default, so there is
  no database migration.
- The server decides. For anyone else there is no click area, and the garden code isn't
  downloaded.

## 6. Plant species (open)

Folders differ in shape, and different plants can say different things about them. Signals
available: depth, number of subfolders, number of notes, age, recent activity and links.

Ideas only: deep nesting as a tree, many shallow subfolders as a shrub, a flat pile of notes as
grasses, long-untouched material as weeds, and vines.

**Vines could mean links.** Branches and leaves show what sits inside what. Links between notes
cross folders, and a vine climbing from one tree to another could show that.

**Open question:** does a folder's species follow its structure (a shrub grows into a tree), or
is it fixed when planted and changed only by you? Following is more truthful; fixed is easier
to recognise.

## 7. Data and migrations

The shell needs no database migration.

- **Computed, never stored:** species, branches and leaves are rebuilt from the folders each
  time. Changing the growth rules costs nothing.
- **Stored:** `garden.access` and `garden.journal`, both rows in the existing settings table.
- **A stored value that fails its schema reads as empty,** and the next save overwrites it. The
  journal has a `version`; only add optional fields, or upgrade old versions on read.
- **Concept ids are permanent:** journal entries are keyed by them.
- **Later data** (hand placement, species you override) should be keyed by folder id, which
  survives renames and moves. Start as JSON; give it a table when a concept wins. That is a
  migration run on production by the owner.
- **The journal is instance-wide.** If others get the garden, their data needs per-user storage.
- **Local and production are separate** databases. `journal.md` in each concept is the record
  that lasts.

## 8. As built (2026-12-29)

Code in `extensions/garden/` (see its README). Clicking the empty middle of the top bar drops
the screen; clicking again or pressing Escape returns. The lab journal is on the right.

**Opening.** The top bar's line drops to the bottom of the screen, uncovering a sheet in the bar's colour while the garden fades in on it; the colour then eases to the garden's own, and closing runs it backwards. The owner wants it to feel cinematic and alive, and is choosing between several versions from the lab panel (Bow, which the owner likes and which has Soft, Deep and Warm versions and draws nearly straight by two thirds of the way down, three Bows at Alive's pace, then Alive, Orbit, Page, Unfold, Slats, Scroll, Dawn, Screen, Sharp, and the first Plain one). Two rules from that trying-out: speed should vary as it travels but so smoothly that no change of gear can be picked out, and nothing (shadow, glow, the line itself) switches on or off, in either direction. The owner liked the glint, a bright point running along the line, so every design carries it: one short pass as it sets off, in each direction, and no more. Versions live in `extensions/garden/motion.ts`.

**Verdicts so far (2026-12-30).** Winners: Deep bow, Lit bow, Alive, Orbit, Page, Unfold, Screen. On trial: Fog, Rain, and Scroll (which might make the cut now its roll is in the canvas's own colours rather than brass). The rest are set aside, still playable. The lists are `GARDEN_WINNERS` and `GARDEN_TRIALS` in `motion.ts`.

**Later, a setting.** The owner expects to keep a few of these and let each user pick their favourite in settings. Today the choice is stored in the browser; a user setting should follow the account. Alive's movement is already separate from its shape (`ALIVE_PACE`).

**Concept 1, Growing species:** seedling (empty), weed (untouched 180 days), tree (two levels
of subfolders), shrub (one level), grass (items only). The rule is `species.ts`. Branch
thickness follows Leonardo's rule. Clicking a plant zooms; clicking a leaf then opens the item.
Every non-folder item is a leaf, not only notes.

Choices that differ from the earlier recommendation:

- Concepts receive a plain page element, so this one uses three.js directly, without React
  Three Fiber. That weakens "fits our React code" as a reason for three.js over Babylon.
- Growth runs on the main thread, not a background worker, and leaves are squashed 3D shapes,
  not hand-drawn cards.

**Checked in a headless browser on a local server:** WebGL 2 and WebGPU both draw; 6 draw
calls for about 50 items; first picture 250 to 1300 ms on a dev build; 120 frames a second
while zooming on WebGPU (on the owner's Mac). Not checked: a phone, a garden with thousands of
items, memory across many openings, typing speed.

**Known gaps:** no way in when the top bar is hidden (full screen, some phone layouts);
neighbouring plants can sit in front of a zoomed one; no automated test.

## 9. Next steps

**Prep that needs no code**

1. Collect 5 to 10 reference images for the look.
2. Read chapters 1, 2 and 4 of *The Algorithmic Beauty of Plants* (L-systems, trees,
   phyllotaxis). Chapter 7 models cell layers, so it may be your easiest way in.
3. Start a species list with angles, leaf spacing and proportions.

**Next:** use the lab on real folders, record a verdict for Growing species, and measure the
targets in section 2 on your Mac and one phone.

## Decided (2026-12-29)

- **Look:** engraved, like the thinketh logo.
- **A plant** is a top-level folder, subfolders are branches and notes are leaves.
- **3D**, with calm movement; clicking a distant tree zooms to it.
- **Several ideas are grown side by side**, visible only to the owner behind a setting.
- **Name:** Garden, or garden canvas. ("Canvas" alone means the Canvas course import.)

**Left open:** whether you arrange plants or the garden does. Ideally both, so the prototype
should keep a plant's position as separate data that either can set.

## Wishlist

- The logo tree's leaves are drawn as brain synapses. A species with synapse leaves would tie
  the garden to the brand.
