/** apca-w3 ships no types. Only the functions the color census uses. */
declare module "apca-w3" {
  /** Lc contrast; negative for light text on a dark background. */
  export function APCAcontrast(txtY: number, bgY: number, places?: number): number | string;
  /** Screen luminance Y from 8-bit sRGB [r, g, b] (or a hex string / number). */
  export function sRGBtoY(rgb: [number, number, number] | number | string): number;
}
