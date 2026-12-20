/**
 * Orchard data — the single source for /hobby ("My Garden").
 *
 * Transcribed from the "Current Orchard" tab of the planting chart
 * (Orchard Chart.xlsx). Each station is one half-moon basin: a tree in the
 * bowl, guild plants around it, and drought-hardy natives on the berm. The
 * "Role" column of the chart is the guild function (Hemenway's vocabulary:
 * mulch maker, nitrogen fixer, insectary, pest repellent, spike root, …).
 *
 * Transcription rules: dead or unidentified companions are left out, spelling
 * is normalised ("Sigeoats gramma" → "Sideoats grama"), and a tree that died
 * keeps its station with `kind: "lost"`, because its guild is still growing.
 *
 * Every count on the page (basins, guild species, "in N basins") is COMPUTED
 * from this file — edit the data, never the copy.
 *
 * PHOTOS: each slot below renders a placeholder showing its shot brief until
 * `src` is set. To fill one: drop the file in `public/orchard/` and set
 * `src: "/orchard/<file>.jpg"` on its entry in ORCHARD_PHOTOS.
 */

// ── Guild roles ─────────────────────────────────────────────────────────────

export type GuildRole =
  | "mulch"
  | "nitrogen"
  | "insectary"
  | "repellent"
  | "spike"
  | "food"
  | "wildlife"
  | "medicinal";

export const ROLE_INFO: Record<
  GuildRole,
  { label: string; short: string; blurb: string }
> = {
  mulch: {
    label: "Mulch makers",
    short: "Mulch",
    blurb:
      "Big-leaved plants we cut and drop where they stand, so the basin feeds itself.",
  },
  nitrogen: {
    label: "Nitrogen fixers",
    short: "N-fix",
    blurb:
      "Legumes whose root nodules host bacteria that pull nitrogen out of the air and into the soil.",
  },
  insectary: {
    label: "Insectary plants",
    short: "Insectary",
    blurb:
      "Flowers that feed pollinators and the predatory insects that keep pests in check.",
  },
  repellent: {
    label: "Pest confusers",
    short: "Repellent",
    blurb:
      "Alliums, salvias and other strong-scented plants that help hide the tree from pests.",
  },
  spike: {
    label: "Spike roots",
    short: "Spike root",
    blurb:
      "Deep taproots that punch through compacted ground and bring minerals up from below.",
  },
  food: {
    label: "Food & forage",
    short: "Edible",
    blurb: "Berries and fruit, for us and for the birds.",
  },
  wildlife: {
    label: "Wildlife plants",
    short: "Wildlife",
    blurb: "Cover, nectar and fruit for birds, hummingbirds and pollinators.",
  },
  medicinal: {
    label: "Medicinal herbs",
    short: "Medicinal",
    blurb: "Aromatic herbs we cut for the kitchen and the medicine cabinet.",
  },
};

// ── Stations (the map) ──────────────────────────────────────────────────────

export type StationKind =
  | "fruit" // living fruit or nut tree in a basin
  | "mesquite" // support row: nitrogen-fixing mesquite in a basin
  | "lost" // the tree died; the basin and its guild remain
  | "garden" // a basin given over to vegetables
  | "edge"; // trees around the orchard: windbreak, hedge, cottonwoods, grapes

export interface Companion {
  name: string;
  roles?: GuildRole[];
}

export interface Station {
  /** Chart id: row number + column letter ("6I"); edge plantings use a prefix. */
  id: string;
  /** Map placement. row: -2..9; col: 0 = grape line, 1..11 = A..K, 12 = L. */
  row: number;
  col: number;
  kind: StationKind;
  tree: string;
  binomial?: string;
  /** Short field note shown in the detail card. */
  note?: string;
  guild: Companion[];
  berm: string[];
}

const C = (name: string, ...roles: GuildRole[]): Companion =>
  roles.length ? { name, roles } : { name };

/** Column letter → map column index (A = 1 … K = 11, L = 12). */
const col = (letter: string) => letter.charCodeAt(0) - 64;

const HONEY = "Neltuma glandulosa";
const VELVET = "Neltuma velutina";
const SCREWBEAN = "Strombocarpa pubescens";

const basin = (
  id: string,
  kind: StationKind,
  tree: string,
  binomial: string | undefined,
  guild: Companion[] = [],
  berm: string[] = [],
  note?: string,
): Station => ({
  id,
  row: Number(id.slice(0, -1)),
  col: col(id.slice(-1)),
  kind,
  tree,
  binomial,
  guild,
  berm,
  note,
});

export const STATIONS: Station[] = [
  // ── Row 1 ──
  basin("1A", "fruit", "Almond", "Prunus dulcis"),
  basin("1C", "fruit", "Celestial fig", "Ficus carica", [], [],
    "Planted where a cherry was lost."),
  basin("1E", "fruit", "Violette de Bordeaux fig", "Ficus carica", [], [],
    "Planted where an apricot was lost."),
  basin("1G", "garden", "Vegetable garden", undefined),
  basin("1I", "fruit", "Granny Smith apple", "Malus domestica"),
  basin("1K", "lost", "Open basin", undefined, [C("Virginia creeper")]),

  // ── Row 2 ──
  basin("2A", "fruit", "Almond", "Prunus dulcis"),
  basin("2C", "fruit", "Cherry", "Prunus"),
  basin("2E", "fruit", "Black Beauty mulberry", "Morus nigra",
    [C("Cardoon"), C("Globe artichoke", "spike", "mulch")], [],
    "Persian black mulberry. Self-fertile, so it fruits alone."),
  basin("2G", "fruit", "Li jujube", "Ziziphus jujuba", [C("Rhubarb", "mulch")]),
  basin("2I", "fruit", "Olympian fig", "Ficus carica", [C("Asparagus", "mulch")]),
  basin("2K", "fruit", "Li jujube", "Ziziphus jujuba",
    [C("Goji"), C("Globe artichoke", "spike", "mulch")]),

  // ── Row 3 · mesquite row ──
  basin("3B", "mesquite", "Maverick honey mesquite", HONEY, [],
    ["Blanketflower", "Firecracker penstemon", "Utah sweetvetch"]),
  basin("3D", "mesquite", "Maverick honey mesquite", HONEY,
    [C("York elderberry", "food", "wildlife"), C("Blanketflower"),
      C("Field sedge"), C("Alkali sacaton")],
    ["Bigelow's tansyaster", "Wheatgrass", "Penstemon", "Showy milkweed",
      "Sideoats grama"]),
  basin("3F", "mesquite", "Screwbean mesquite", SCREWBEAN,
    [C("Arizona milkweed", "insectary"), C("Anderson wolfberry", "food"),
      C("Spider lily", "mulch")],
    ["Louisiana sage", "Showy milkweed", "Penstemon", "Buckwheat",
      "Wheatgrass", "Little bluestem", "Sideoats grama"]),
  basin("3H", "mesquite", "Velvet mesquite", VELVET,
    [C("Orange sneezeweed", "insectary"), C("Many-flowered puccoon"),
      C("Crandall currant", "food", "wildlife"),
      C("Blue victory sage", "repellent"), C("Field sedge"),
      C("Alkali sacaton"), C("California milkweed")],
    ["Sideoats grama", "Showy milkweed", "Penstemon", "Wheatgrass"]),
  basin("3J", "mesquite", "Maverick honey mesquite", HONEY,
    [C("Crandall currant", "food", "wildlife"),
      C("Mexican bush sage", "repellent"), C("Switchgrass"), C("Self-heal"),
      C("Field sedge"), C("Streambank wild hollyhock")],
    ["Wheatgrass", "Desert four o'clock", "Milkweed", "Firecracker penstemon",
      "Sulfur-flower buckwheat"]),

  // ── Row 4 ──
  basin("4A", "fruit", "Apricot", "Prunus armeniaca",
    [C("Goji"), C("Lavender"), C("Globe artichoke", "spike", "mulch"),
      C("Alkali sacaton"), C("Field sedge")]),
  basin("4C", "lost", "Fuyu persimmon", "Diospyros kaki",
    [C("Sierra Negra dalea", "nitrogen"),
      C("Triple Crown blackberry", "food", "wildlife"),
      C("Rhubarb", "mulch"), C("Society garlic", "repellent")],
    ["Penstemon", "Desert four o'clock"]),
  basin("4E", "lost", "Persimmon", "Diospyros",
    [C("Black Knight asparagus", "food"),
      C("Viking aronia", "food", "wildlife"),
      C("Butterfly milkweed", "insectary")],
    ["Penstemon"]),
  basin("4G", "fruit", "Pink Lady apple", "Malus domestica",
    [C("Black Knight asparagus", "food"), C("Rosemary", "medicinal"),
      C("Chilcotin raspberry", "food", "wildlife"), C("Globe artichoke")],
    ["Showy milkweed", "Dusty penstemon", "Little bluestem"]),
  basin("4I", "fruit", "Black Mission fig", "Ficus carica",
    [C("Strawberry", "mulch", "food")]),
  basin("4K", "lost", "Honeycrisp apple", "Malus domestica",
    [C("Black Knight asparagus", "food"),
      C("Canby raspberry", "food", "wildlife"),
      C("Sierra Negra dalea", "nitrogen")],
    ["Milkweed", "Globemallow", "Firecracker penstemon"],
    "Died above the graft."),

  // ── Row 5 · mesquite row ──
  basin("5B", "mesquite", "Velvet mesquite", VELVET,
    [C("Saskatoon serviceberry", "food", "wildlife", "insectary"),
      C("Spider lily", "mulch"), C("Showy milkweed"), C("Hackberry"),
      C("Liatris", "insectary"), C("Field sedge")],
    ["Firecracker penstemon", "Sideoats grama", "Blanketflower"]),
  basin("5D", "lost", "Screwbean mesquite", SCREWBEAN,
    [C("White bursage", "insectary"), C("Torrey wolfberry", "food"),
      C("Bells of Fire esperanza", "wildlife")],
    ["Showy milkweed", "Bluebunch wheatgrass", "Penstemon", "Utah sweetvetch"]),
  basin("5F", "mesquite", "Western honey mesquite", HONEY,
    [C("Black elderberry", "food", "wildlife"), C("Sneezeweed", "insectary"),
      C("Golden columbine"), C("Engelmann daisy")],
    ["Smooth white aster", "Showy milkweed", "Utah sweetvetch",
      "Dusty penstemon", "Prince's plume", "Sulfur-flower buckwheat"]),
  basin("5H", "mesquite", "Maverick honey mesquite", HONEY,
    [C("Engelmann daisy"), C("Horsetail milkweed"),
      C("Prairie onion", "repellent"), C("Alkali sacaton"),
      C("Crandall currant", "food", "wildlife")],
    ["Sulfur-flower buckwheat", "Milkweed", "Sideoats grama"]),
  basin("5J", "mesquite", "Screwbean mesquite", SCREWBEAN,
    [C("Mexican honeysuckle", "wildlife"), C("Monarda"),
      C("Tropical milkweed", "insectary")],
    ["Milkweed", "Globemallow", "Little bluestem", "Penstemon"]),

  // ── Row 6 ──
  basin("6A", "lost", "Elephant Heart plum", "Prunus salicina",
    [C("Red Lake currant", "food", "wildlife"), C("Lupine", "nitrogen"),
      C("Strawberry", "mulch", "food")],
    [], "Died above the graft."),
  basin("6C", "lost", "Tilton apricot", "Prunus armeniaca",
    [C("Viking aronia", "food", "wildlife"),
      C("Butterfly milkweed", "insectary"), C("Virginia creeper")],
    ["Little bluestem", "Penstemon", "Milkweed"], "Died above the graft."),
  basin("6E", "lost", "Apricot", "Prunus armeniaca"),
  basin("6G", "fruit", "Harko nectarine", "Prunus persica var. nucipersica"),
  basin("6I", "fruit", "Shinseiki Asian pear", "Pyrus pyrifolia",
    [C("Black Knight asparagus", "food"), C("Rosemary", "medicinal"),
      C("Caroline raspberry", "food", "wildlife")],
    ["Penstemon", "Milkweed"]),
  basin("6K", "fruit", "Strawberry Verte fig", "Ficus carica", [C("Jojoba")]),

  // ── Row 7 · mesquite row ──
  basin("7B", "mesquite", "Western honey mesquite", HONEY,
    [C("Saskatoon serviceberry", "food", "wildlife", "insectary"),
      C("Liatris"), C("Butterfly milkweed"), C("Field sedge"),
      C("Alkali sacaton"), C("Alkali heliotrope"), C("Globemallow")],
    ["Pale evening primrose", "Aster", "Little bluestem", "Palmer's penstemon"]),
  basin("7D", "mesquite", "Maverick honey mesquite", HONEY,
    [C("Pale purple coneflower"), C("Winecup", "food", "wildlife"),
      C("Butterfly milkweed"), C("Foothills golden banner", "insectary"),
      C("Rocky Mountain fescue"), C("Field sedge"), C("Alkali sacaton"),
      C("Currant"), C("Liatris")],
    ["Snow Flurry heath aster", "Mountain muhly", "Fringed sage",
      "Upright blue penstemon", "Firecracker penstemon", "Showy goldeneye",
      "Blue grama", "Gooseberry-leaf globemallow", "Little bluestem"]),
  basin("7F", "mesquite", "Velvet mesquite", VELVET,
    [C("Sand cherry", "food", "wildlife", "insectary"),
      C("White bursage", "insectary"), C("Jojoba"), C("Gregg's mistflower")],
    ["Rocky Mountain penstemon", "Utah sweetvetch", "Thickleaf penstemon",
      "Showy milkweed", "Little bluestem", "Buckwheat",
      "Gooseberry-leaf globemallow"]),
  basin("7H", "mesquite", "Maverick honey mesquite", HONEY,
    [C("Butterfly milkweed", "insectary"),
      C("Autumn sage", "insectary", "repellent"), C("Switchgrass"),
      C("Prairie onion", "repellent"), C("Field sedge"), C("Alkali sacaton"),
      C("Wolfberry")],
    ["Blanketflower", "Palmer's penstemon", "Dusty penstemon", "Century plant",
      "Sideoats grama", "Showy goldeneye"]),
  basin("7J", "mesquite", "Western honey mesquite", HONEY,
    [C("Crandall currant", "food", "wildlife"),
      C("Prairie onion", "repellent"), C("Field sedge")],
    ["Wheatgrass", "Thickleaf penstemon", "Showy milkweed"]),

  // ── Row 8 ──
  basin("8A", "fruit", "Pecan", "Carya illinoinensis"),
  basin("8C", "fruit", "Santa Rosa plum", "Prunus salicina",
    [C("Black Knight asparagus", "food")],
    ["Firecracker penstemon", "Showy milkweed", "Blanketflower",
      "Gooseberry-leaf globemallow"]),
  basin("8E", "fruit", "Shinko Asian pear", "Pyrus pyrifolia",
    [C("Strawberry"), C("Society garlic"),
      C("Globe artichoke", "spike", "mulch")],
    ["Thickleaf penstemon", "Globemallow", "Little bluestem"]),
  basin("8G", "fruit", "Kerman pistachio", "Pistacia vera",
    [C("Heritage raspberry", "food", "wildlife"),
      C("Globe artichoke", "spike", "mulch"), C("Garlic")],
    ["Showy milkweed", "California poppy", "Desert four o'clock", "Lavender"],
    "A female tree. Her pollinator, a Peters male, stands just behind her in the hedge."),
  basin("8I", "fruit", "Black Mission fig", "Ficus carica",
    [C("Garlic chives", "repellent"),
      C("Triple Crown blackberry", "food", "wildlife"),
      C("Lavender", "repellent"), C("Buckwheat")],
    ["Showy milkweed", "Palmer's penstemon", "Desert four o'clock"]),
  basin("8K", "lost", "Avalon Pride peach", "Prunus persica",
    [C("Rhubarb", "mulch")],
    ["Showy milkweed", "Palmer's penstemon", "Penstemon", "Showy goldeneye"]),

  // ── Edge plantings ──
  // Head of the chart: the trees beside the windbreak.
  { id: "Mulberry", row: -2, col: 1, kind: "edge", tree: "Pakistan mulberry",
    binomial: "Morus macroura", guild: [], berm: [],
    note: "Fast-growing, with fruit as long as a finger." },
  { id: "Wild pear", row: -2, col: 2, kind: "edge", tree: "Wild pear",
    binomial: "Pyrus", guild: [], berm: [] },
  // TODO(owner): confirm species. The chart just says "Pistache"; it is not
  // one of the two pistachios in the inventory, so likely Chinese pistache.
  { id: "Pistache", row: -1, col: 1, kind: "edge", tree: "Pistache",
    binomial: "Pistacia", guild: [], berm: [] },
  { id: "Wild apple 1", row: -1, col: 3, kind: "edge", tree: "Wild apple",
    binomial: "Malus", guild: [], berm: [] },
  { id: "Wild apple 2", row: -1, col: 5, kind: "edge", tree: "Wild apple",
    binomial: "Malus", guild: [], berm: [] },

  // Column L: the cottonwood line.
  // TODO(owner): species? Fremont (Populus fremontii) is the desert default.
  ...[1, 2, 4, 7].map((row): Station => ({
    id: `L${row}`, row, col: 12, kind: "edge", tree: "Cottonwood",
    binomial: "Populus", guild: [], berm: [],
    note: "Part of the cottonwood line along one side of the orchard.",
  })),

  // The grape line along the opposite side, numbered as on the chart.
  ...[
    [1, 6], [2, 5], [3, 4], [5, 3], [7, 2], [8, 1],
  ].map(([row, n]): Station => ({
    id: `Grape ${n}`, row, col: 0, kind: "edge", tree: `Grape vine ${n}`,
    binomial: "Vitis vinifera", guild: [], berm: [],
  })),

  // Row 9: the hedge at the foot of the chart.
  ...(
    [
      ["9A", "Pineapple guava", "Acca sellowiana", [], undefined],
      ["9B", "Pineapple guava", "Acca sellowiana", [], undefined],
      ["9C", "Pineapple guava", "Acca sellowiana", [], undefined],
      ["9D", "Nanking cherry", "Prunus tomentosa", ["Al-Siri-Nar pomegranate"], undefined],
      ["9E", "Sagebrush", "Artemisia", ["Salavatski pomegranate"], undefined],
      ["9F", "Sand cherry", "Prunus besseyi", ["Al-Siri-Nar pomegranate"], undefined],
      ["9G", "Peters pistachio (male)", "Pistacia vera", [],
        "Wind carries his pollen to the Kerman pistachio in basin 8G."],
      ["9H", "Skunkbush sumac", "Rhus trilobata",
        ["Parfianka pomegranate", "A second skunkbush"], undefined],
      ["9I", "Parfianka pomegranate", "Punica granatum",
        ["Utah Sweet or Wonderful pomegranate"], undefined],
      ["9J", "Utah Sweet or Wonderful pomegranate", "Punica granatum", [],
        "The pomegranate hedge runs on past the edge of the orchard."],
    ] as const
  ).map(([id, tree, binomial, also, note]): Station => ({
    id, row: 9, col: col(id.slice(-1)), kind: "edge", tree, binomial,
    guild: also.map((name) => ({ name })), berm: [], note,
  })),
];

/** What the windbreak at the head of the chart is made of. */
export const WINDBREAK = ["Juniper", "Italian cypress", "New Mexico privet"];

export const MAP_COLUMNS = ["", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];

// ── Derived counts (never hardcode these in copy) ──────────────────────────

const inBasins = STATIONS.filter((s) => s.kind !== "edge");

/** Chart entries that name a genus or group, not a species of their own. */
const GENERIC = new Set([
  "Penstemon", "Milkweed", "Buckwheat", "Aster", "Currant", "Wolfberry", "Asparagus",
]);

export const ORCHARD_STATS = {
  basins: inBasins.length,
  fruitTrees: inBasins.filter((s) => s.kind === "fruit").length,
  /** Every basin planted with a mesquite, including one that was lost. */
  mesquites: inBasins.filter((s) => s.tree.toLowerCase().includes("mesquite")).length,
  /** Distinct companion species across all guilds and berms. */
  companions: new Set(
    inBasins
      .flatMap((s) => [...s.guild.map((g) => g.name), ...s.berm])
      .filter((name) => !GENERIC.has(name)),
  ).size,
};

/** Number of basins in which any of `names` grows (guild or berm). */
export function basinsWith(names: readonly string[]): number {
  const want = new Set(names);
  return inBasins.filter(
    (s) => s.guild.some((g) => want.has(g.name)) || s.berm.some((b) => want.has(b)),
  ).length;
}

/** Role → number of guild placements and a few example plants. */
export function roleTally(): { role: GuildRole; count: number; examples: string[] }[] {
  const order = Object.keys(ROLE_INFO) as GuildRole[];
  return order
    .map((role) => {
      const names = inBasins.flatMap((s) =>
        s.guild.filter((g) => g.roles?.includes(role)).map((g) => g.name),
      );
      return { role, count: names.length, examples: [...new Set(names)].slice(0, 3) };
    })
    .filter((r) => r.count > 0);
}

// ── Photos ──────────────────────────────────────────────────────────────────

export interface OrchardPhoto {
  /** What to shoot. Shown on the placeholder until `src` is set. */
  brief: string;
  /** When to shoot it. */
  when: string;
  aspect: "wide" | "square" | "tall";
  alt: string;
  /** "/orchard/<file>.jpg" once the photo is in public/orchard/. */
  src?: string;
}

export const ORCHARD_PHOTOS = {
  hero: {
    brief:
      "Down a fruit row in low evening light, so the half-moon berms stack into the distance.",
    when: "Late afternoon, Apr–Oct while the trees are in leaf",
    aspect: "wide",
    alt: "A row of fruit trees, each in a half-moon basin",
  },
  "basin-rain": {
    brief: "One half-moon right after a storm, with water standing in the bowl.",
    when: "Within an hour of a good rain",
    aspect: "wide",
    alt: "Rainwater pooled in a half-moon basin around a young tree",
  },
  "berm-crown": {
    brief:
      "Low, from the berm: grasses and penstemons on the dry ridge, the tree in the bowl behind.",
    when: "Any season. Winter grasses read well.",
    aspect: "tall",
    alt: "Native grasses on the crown of a berm, with a fruit tree in the basin beyond",
  },
  mulching: {
    brief: "The annual mulch going down: a wheelbarrow, a fork, a fresh layer in a basin.",
    when: "Mulching day",
    aspect: "wide",
    alt: "Fresh mulch being spread in a basin",
  },
  "mesquite-row": {
    brief: "Along a mesquite row: the feathery canopy and the dappled shade it throws on the guild.",
    when: "May–Sep, in leaf",
    aspect: "wide",
    alt: "A row of mesquite trees with dappled shade beneath",
  },
  // Featured trees
  "tree-goji": {
    brief: "A goji branch with purple flowers and red berries on the same stem.",
    when: "Aug–Oct",
    aspect: "square",
    alt: "Goji branch with flowers and ripe red berries",
  },
  "tree-fig": {
    brief: "A ripe Black Mission fig on the branch, big lobed leaves behind it.",
    when: "July (or bare silver branches in winter)",
    aspect: "square",
    alt: "Ripe Black Mission fig on the tree",
  },
  "tree-mulberry": {
    brief: "Black Beauty mulberries, ripe and unripe on the same twig.",
    when: "Late June–July",
    aspect: "square",
    alt: "Black mulberries ripening on a twig",
  },
  "tree-asian-pear": {
    brief: "A Shinseiki pear, round and gold, still on the branch.",
    when: "Aug (or white blossom in April)",
    aspect: "square",
    alt: "Asian pear on the branch",
  },
  "tree-pistachio": {
    brief: "Kerman nut clusters blushing red, ideally with the Peters male in the frame behind.",
    when: "September",
    aspect: "square",
    alt: "Pistachio clusters on the Kerman tree",
  },
  "tree-grape": {
    brief: "A cluster hanging on the vine, or the pruned cordons along the line in winter.",
    when: "August (or winter pruning)",
    aspect: "square",
    alt: "Grape cluster on the vine",
  },
  "tree-cottonwood": {
    brief: "The cottonwood line in fall gold, or cotton drifting in late spring.",
    when: "Oct–Nov",
    aspect: "square",
    alt: "Cottonwoods in fall color along the orchard edge",
  },
  "tree-sunflower": {
    brief: "Wild sunflowers branching into many small heads. Bonus if a finch is on one.",
    when: "Aug–Oct",
    aspect: "square",
    alt: "Wild sunflowers in bloom",
  },
  // Field guide (companion plants)
  "plant-showy-milkweed": {
    brief: "Pink star-shaped flower clusters up close. A monarch caterpillar is the dream shot.",
    when: "Jun–Jul, or split pods Sep–Oct",
    aspect: "square",
    alt: "Showy milkweed in flower",
  },
  "plant-firecracker-penstemon": {
    brief: "Scarlet tubular flowers on upright stems.",
    when: "Apr–May; the winter rosette works too",
    aspect: "square",
    alt: "Firecracker penstemon in bloom",
  },
  "plant-palmers-penstemon": {
    brief: "The puffy pale-pink flowers, close enough to see the bearded tongue.",
    when: "May–Jun; winter rosette works too",
    aspect: "square",
    alt: "Palmer's penstemon flowers",
  },
  "plant-little-bluestem": {
    brief: "A clump in its copper winter color, backlit if you can.",
    when: "Now: Nov–Feb is its best season",
    aspect: "square",
    alt: "Little bluestem in copper winter color",
  },
  "plant-sideoats-grama": {
    brief: "A seed stalk close up, showing every spikelet hanging off one side.",
    when: "Jul–Oct; dry stalks hold into winter",
    aspect: "square",
    alt: "Sideoats grama seed stalk",
  },
  "plant-alkali-sacaton": {
    brief: "A full clump with its airy seed heads.",
    when: "Aug–Oct, or tan fountains in winter",
    aspect: "square",
    alt: "Alkali sacaton bunchgrass",
  },
  "plant-sulfur-buckwheat": {
    brief: "The low mat: yellow umbels in summer, or red-tinged leaves in winter.",
    when: "Jun–Jul, or winter",
    aspect: "square",
    alt: "Sulfur-flower buckwheat",
  },
  "plant-globemallow": {
    brief: "Apricot-orange cups on gray, felted stems.",
    when: "Apr–May, and again after summer rain",
    aspect: "square",
    alt: "Globemallow in bloom",
  },
  "plant-utah-sweetvetch": {
    brief: "Magenta pea-flower spikes, or the jointed seed pods.",
    when: "May–Jun",
    aspect: "square",
    alt: "Utah sweetvetch in flower",
  },
  "plant-four-oclock": {
    brief: "Magenta trumpets open in the late-afternoon light.",
    when: "Jun–Sep, after 4 pm",
    aspect: "square",
    alt: "Desert four o'clock flowers open in the evening",
  },
  "plant-field-sedge": {
    brief: "A low patch of sedge in a basin, close enough to see the triangular stems.",
    when: "Spring green-up",
    aspect: "square",
    alt: "Clustered field sedge in a basin",
  },
  "plant-artichoke": {
    brief: "A big silver artichoke or cardoon rosette in a basin, or one gone to purple flower.",
    when: "Spring buds, Jun–Jul flowers",
    aspect: "square",
    alt: "Artichoke plant in a basin",
  },
  "plant-asparagus": {
    brief: "Spears coming up, or the fronds gone gold.",
    when: "Mar–Apr spears, Oct gold",
    aspect: "square",
    alt: "Asparagus in a guild",
  },
  "plant-crandall-currant": {
    brief: "Yellow clove-scented flowers, or a hand of glossy black currants.",
    when: "Mar–Apr flowers, Jun–Jul fruit",
    aspect: "square",
    alt: "Crandall currant",
  },
  "plant-rosemary": {
    brief: "Rosemary in winter bloom beside a bare fruit tree.",
    when: "Now: Dec–Mar",
    aspect: "square",
    alt: "Rosemary blooming in winter",
  },
  "plant-lavender": {
    brief: "Lavender in flower with bees working it.",
    when: "Jun–Jul",
    aspect: "square",
    alt: "Lavender in bloom",
  },
  "plant-jojoba": {
    brief: "Jojoba's leathery, upright gray-green leaves. Seeds if a female has set them.",
    when: "Any season",
    aspect: "square",
    alt: "Jojoba shrub",
  },
  "plant-pineapple-guava": {
    brief: "The red-and-white flowers with their fleshy petals, or the green fruit.",
    when: "May–Jun flowers, Oct–Nov fruit",
    aspect: "square",
    alt: "Pineapple guava flowers",
  },
  "plant-windbreak": {
    brief: "The windbreak: junipers and Italian cypress standing against the sky.",
    when: "Any season. Winter shows it best.",
    aspect: "square",
    alt: "Juniper and Italian cypress windbreak",
  },
} satisfies Record<string, OrchardPhoto>;

export type PhotoId = keyof typeof ORCHARD_PHOTOS;

// ── Featured trees ──────────────────────────────────────────────────────────

export interface FeaturedTree {
  common: string;
  binomial: string;
  family: string;
  inOrchard: string;
  note: string;
  season: string;
  photo: PhotoId;
}

export const FEATURED_TREES: FeaturedTree[] = [
  {
    common: "Goji",
    binomial: "Lycium barbarum",
    family: "Solanaceae",
    inOrchard: "In the guilds at 2K and 4A.",
    note:
      "A nightshade, and in the same genus as the desert wolfberries. Two of those, Anderson and Torrey wolfberry, grow a few basins away in the mesquite rows. Flowers and ripe berries often share a branch.",
    season: "Fruit Aug & Oct",
    photo: "tree-goji",
  },
  {
    common: "Figs",
    binomial: "Ficus carica",
    family: "Moraceae",
    inOrchard:
      "Black Mission (4I, 8I), Olympian (2I), Strawberry Verte (6K), Celestial (1C) and Violette de Bordeaux (1E).",
    note:
      "A fig is a syconium, a cluster of flowers turned inside out, with the flowers lining the inside. Ours are all common figs, which ripen without pollination, so they don't need the fig wasp.",
    season: "Fruit Jul",
    photo: "tree-fig",
  },
  {
    common: "Mulberries",
    binomial: "Morus nigra · M. macroura",
    family: "Moraceae",
    inOrchard: "Black Beauty, a Persian black mulberry (2E), and a Pakistan mulberry by the windbreak.",
    note:
      "The fig's cousin. Black mulberry is slow, self-fertile, and has one of the highest chromosome counts of any flowering plant (2n = 308). Pakistan mulberry grows fast and bears fruit as long as a finger.",
    season: "Fruit Jul",
    photo: "tree-mulberry",
  },
  {
    common: "Asian pears",
    binomial: "Pyrus pyrifolia",
    family: "Rosaceae",
    inOrchard: "Shinseiki (6I) and Shinko (8E).",
    note:
      "Round and crisp like an apple. European pears are picked hard and ripened indoors; Asian pears ripen on the tree. They set better with a second variety nearby, so these two work as a pair.",
    season: "Fruit Aug–Oct",
    photo: "tree-asian-pear",
  },
  {
    common: "Pistachios",
    binomial: "Pistacia vera",
    family: "Anacardiaceae",
    inOrchard: "Kerman (8G), a female, with a Peters male just behind her in the hedge (9G).",
    note:
      "Pistachios are dioecious: females bear the nuts and males supply the pollen, which travels on the wind rather than on bees. Same family as cashew, mango and poison ivy, and the skunkbush in the hedge.",
    season: "Nuts Sep",
    photo: "tree-pistachio",
  },
  {
    common: "Grapes",
    binomial: "Vitis vinifera",
    family: "Vitaceae",
    inOrchard: "Six vines along one edge: a seedless green, a long red and a round red.",
    note:
      "Grapes fruit on this year's shoots from last year's canes, so the winter pruning decides the summer crop. The Virginia creeper in two of the guilds is a native cousin in the same family.",
    season: "Fruit Jul–Aug",
    photo: "tree-grape",
  },
  {
    common: "Cottonwoods",
    binomial: "Populus",
    family: "Salicaceae",
    inOrchard: "Four along the opposite edge, column L on the chart.",
    note:
      "Phreatophytes: trees that send roots down to groundwater, which is why a cottonwood in the desert usually marks water. Only the female trees make the cotton.",
    season: "Gold Oct–Nov",
    photo: "tree-cottonwood",
  },
  {
    common: "Wild sunflowers",
    binomial: "Helianthus annuus",
    family: "Asteraceae",
    inOrchard: "Wild and self-sown.",
    note:
      "The wild form branches into dozens of small heads instead of one big one. Each head packs hundreds of tiny florets into interlocking spirals that follow the Fibonacci numbers.",
    season: "Bloom Aug–Oct",
    photo: "tree-sunflower",
  },
];

// ── Field guide (companion plants) ──────────────────────────────────────────
// Chosen from the chart: plants that grow in more than one basin, plus the
// evergreens (they carry the orchard through winter).

export interface GuidePlant {
  common: string;
  binomial: string;
  family: string;
  /** Station names this entry covers (for the "in N basins" count). */
  matches: string[];
  /** Used instead of a basin count for plants outside the basins. */
  where?: string;
  role?: GuildRole;
  evergreen?: boolean;
  note: string;
  photo: PhotoId;
}

export interface GuideGroup {
  key: string;
  label: string;
  intro: string;
  plants: GuidePlant[];
}

export const FIELD_GUIDE: GuideGroup[] = [
  {
    key: "berm",
    label: "On the berm",
    intro: "The dry crown: warm-season grasses and wildflowers that need nothing once they're rooted.",
    plants: [
      {
        common: "Showy milkweed",
        binomial: "Asclepias speciosa",
        family: "Apocynaceae",
        matches: ["Showy milkweed"],
        role: "insectary",
        note: "The monarch's host plant. Pink star-shaped flowers in early summer, then silky pods that split in fall.",
        photo: "plant-showy-milkweed",
      },
      {
        common: "Firecracker penstemon",
        binomial: "Penstemon eatonii",
        family: "Plantaginaceae",
        matches: ["Firecracker penstemon"],
        role: "wildlife",
        evergreen: true,
        note: "Scarlet tubes built for hummingbirds, among the first natives to bloom. The leaves stay green all winter.",
        photo: "plant-firecracker-penstemon",
      },
      {
        common: "Palmer's penstemon",
        binomial: "Penstemon palmeri",
        family: "Plantaginaceae",
        matches: ["Palmer's penstemon"],
        evergreen: true,
        note: "Puffy pale-pink flowers with a sweet scent, unusual for a penstemon, on stalks up to five feet tall.",
        photo: "plant-palmers-penstemon",
      },
      {
        common: "Little bluestem",
        binomial: "Schizachyrium scoparium",
        family: "Poaceae",
        matches: ["Little bluestem"],
        note: "Blue-green in summer, copper-red from fall right through winter.",
        photo: "plant-little-bluestem",
      },
      {
        common: "Sideoats grama",
        binomial: "Bouteloua curtipendula",
        family: "Poaceae",
        matches: ["Sideoats grama"],
        note: "Its oat-like spikelets all hang off one side of the stem, which is where the name comes from.",
        photo: "plant-sideoats-grama",
      },
      {
        common: "Alkali sacaton",
        binomial: "Sporobolus airoides",
        family: "Poaceae",
        matches: ["Alkali sacaton"],
        note: "Takes the salty, alkaline ground most grasses won't, and roots several feet down.",
        photo: "plant-alkali-sacaton",
      },
      {
        common: "Sulfur-flower buckwheat",
        binomial: "Eriogonum umbellatum",
        family: "Polygonaceae",
        matches: ["Sulfur-flower buckwheat", "Buckwheat"],
        evergreen: true,
        note: "An evergreen mat with umbrellas of yellow flowers that age to rust. Leaves often redden in winter.",
        photo: "plant-sulfur-buckwheat",
      },
      {
        common: "Globemallow",
        binomial: "Sphaeralcea spp.",
        family: "Malvaceae",
        matches: ["Globemallow", "Gooseberry-leaf globemallow"],
        note: "Apricot cups on felted gray stems. The star-shaped hairs irritate eyes, hence the old name 'sore-eye poppy'.",
        photo: "plant-globemallow",
      },
      {
        common: "Utah sweetvetch",
        binomial: "Hedysarum boreale",
        family: "Fabaceae",
        matches: ["Utah sweetvetch"],
        role: "nitrogen",
        note: "A native legume, fixing nitrogen up on the berm. Magenta pea-flowers, then flat pods that snap into round segments.",
        photo: "plant-utah-sweetvetch",
      },
      {
        common: "Desert four o'clock",
        binomial: "Mirabilis multiflora",
        family: "Nyctaginaceae",
        matches: ["Desert four o'clock"],
        note: "Magenta trumpets open in late afternoon for hawkmoths and close by morning. Dies back to a huge taproot each winter.",
        photo: "plant-four-oclock",
      },
    ],
  },
  {
    key: "basin",
    label: "In the basin",
    intro: "The wetter bowl, shared with the tree: the working guild.",
    plants: [
      {
        common: "Field sedge",
        binomial: "Carex praegracilis",
        family: "Cyperaceae",
        matches: ["Field sedge"],
        note: "Not a grass: sedges have edges, triangular stems you can feel. It spreads into a soft low cover where the water sits.",
        photo: "plant-field-sedge",
      },
      {
        common: "Globe artichoke & cardoon",
        binomial: "Cynara cardunculus",
        family: "Asteraceae",
        matches: ["Globe artichoke", "Cardoon"],
        role: "spike",
        note: "One species, two crops: a thistle grown for its buds or its stalks. The taproot breaks hard ground and the big leaves get chopped and dropped.",
        photo: "plant-artichoke",
      },
      {
        common: "Asparagus",
        binomial: "Asparagus officinalis",
        family: "Asparagaceae",
        matches: ["Black Knight asparagus", "Asparagus"],
        role: "food",
        note: "Spears in spring, then feathery fronds that turn gold in fall. Most of ours are 'Black Knight'.",
        photo: "plant-asparagus",
      },
      {
        common: "Crandall currant",
        binomial: "Ribes aureum 'Crandall'",
        family: "Grossulariaceae",
        matches: ["Crandall currant"],
        role: "food",
        note: "A native clove currant. The early yellow flowers smell like cloves, and glossy black fruit follows by midsummer.",
        photo: "plant-crandall-currant",
      },
      {
        common: "Rosemary",
        binomial: "Salvia rosmarinus",
        family: "Lamiaceae",
        matches: ["Rosemary"],
        role: "medicinal",
        evergreen: true,
        note: "Moved into the sage genus in 2017. Evergreen, and often in bloom through winter when little else is.",
        photo: "plant-rosemary",
      },
      {
        common: "Lavender",
        binomial: "Lavandula",
        family: "Lamiaceae",
        matches: ["Lavender"],
        role: "repellent",
        evergreen: true,
        note: "Gray and resinous all year. The scent helps hide the fruit trees from pests, and the bees work it all summer.",
        photo: "plant-lavender",
      },
    ],
  },
  {
    key: "evergreen",
    label: "Evergreen bones",
    intro: "What holds the shape of the orchard through winter.",
    plants: [
      {
        common: "Jojoba",
        binomial: "Simmondsia chinensis",
        family: "Simmondsiaceae",
        matches: ["Jojoba"],
        evergreen: true,
        note: "Sonoran, despite 'chinensis', which came from a botanist misreading a 'Calif.' label. Separate male and female plants; the seeds are full of liquid wax.",
        photo: "plant-jojoba",
      },
      {
        common: "Pineapple guava",
        binomial: "Acca sellowiana",
        family: "Myrtaceae",
        matches: [],
        where: "Three anchor the hedge",
        evergreen: true,
        note: "The thick, sweet flower petals are edible, and the fruit drops when it's ripe.",
        photo: "plant-pineapple-guava",
      },
      {
        common: "Juniper & Italian cypress",
        binomial: "Juniperus · Cupressus sempervirens",
        family: "Cupressaceae",
        matches: [],
        where: "The windbreak, with New Mexico privet",
        evergreen: true,
        note: "Both in the cypress family. They take the wind off the orchard, and the drying wind is what pulls water out of the leaves.",
        photo: "plant-windbreak",
      },
    ],
  },
];

// ── Harvest calendar ────────────────────────────────────────────────────────
// From the chart's "Seasonal Calendar" tab, at its half-month resolution:
// index 0 = early January … 23 = late December. These are the chart's
// planning windows, not measured dates.

export interface HarvestRow {
  crop: string;
  /** Half-month indices in season. */
  halves: number[];
  featured?: boolean;
}

const span = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

export const HARVEST: HarvestRow[] = [
  { crop: "Asparagus", halves: span(4, 11) },
  { crop: "Strawberries", halves: span(7, 15) },
  { crop: "Cherries", halves: span(8, 10) },
  { crop: "Mesquite pods", halves: [...span(8, 14), 16, 17] },
  { crop: "Currants", halves: [9] },
  { crop: "Figs", halves: [12, 13], featured: true },
  { crop: "Raspberries", halves: span(12, 15) },
  { crop: "Black mulberries", halves: [13], featured: true },
  { crop: "Grapes", halves: [13, 14, 15], featured: true },
  { crop: "Almonds", halves: span(13, 17) },
  { crop: "Goji", halves: [14, 15, 18, 19], featured: true },
  // The chart also marks June for "Pears"; Asian pears ripen from August.
  { crop: "Asian pears", halves: span(14, 20), featured: true },
  { crop: "Apples", halves: span(14, 20) },
  { crop: "Pomegranates", halves: span(14, 21) },
  { crop: "Wild sunflowers", halves: span(14, 21), featured: true },
  { crop: "Pistachios", halves: [16, 17], featured: true },
  { crop: "Pecans", halves: [16, 17, 20, 21, 22] },
];

export const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

// ── Earthworks ──────────────────────────────────────────────────────────────

/**
 * Berm orientation (owner, 2026-12-14): the berms sit on the WEST side of
 * each basin, so they face the afternoon sun; the open side faces east.
 */
export const BERM_FACING =
  "Our berms sit on the west side of each basin. The sun that does the damage here is the afternoon sun, coming in low from the west when the air is hottest. The mound shades the root zone and the base of the trunk through those hours, takes some of the drying wind, and leaves the east side open to the gentler morning light.";
