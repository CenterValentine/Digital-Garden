/**
 * The openings a user can choose between, as plain data. The settings schema, the
 * settings page and the screen all read it, so it imports nothing.
 */

export const GARDEN_OPENING_CHOICES = [
  { id: "deep-bow", title: "Deep bow", description: "A curved edge drops and draws almost straight, its sides catching up." },
  { id: "lit-bow", title: "Lit bow", description: "A gentler curve with warm light trailing it and a glow as it lands." },
  { id: "alive", title: "Alive", description: "A straight edge that swells and eases as it falls, trailing warm light." },
  { id: "orbit", title: "Orbit", description: "A deep curve swings down from the bar with a spark riding it." },
  { id: "page", title: "Page turn", description: "The corner curls and your notes turn over like a page." },
  { id: "unfold", title: "Unfold", description: "The garden swings down from the bar on a hinge." },
  { id: "screen", title: "Screen", description: "A projector screen that gathers speed and settles with a small lift." },
  { id: "scroll", title: "Scroll", description: "A canvas screen unrolls from a roll that thins as it goes." },
  { id: "rain", title: "Rain", description: "Drops bead on the glass and your notes blur behind them." },
  { id: "fog", title: "Fog", description: "Your notes soften and pale clouds gather over them in patches." },
  { id: "blur", title: "Blur", description: "Your notes soften and the garden comes through. The quietest one." },
] as const;

export type GardenOpeningId = (typeof GARDEN_OPENING_CHOICES)[number]["id"];

export const GARDEN_OPENING_IDS = GARDEN_OPENING_CHOICES.map((c) => c.id) as [GardenOpeningId, ...GardenOpeningId[]];

export const DEFAULT_GARDEN_OPENING_ID: GardenOpeningId = "deep-bow";
