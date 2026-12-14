/**
 * VineDivider — the sinusoidal vine with leaf/bud nodes drawn between prose
 * sections on the personal pages (About, Orchard). Styled by `.vine-divider`
 * in personal-pages.css.
 */
export function VineDivider({ marginTop }: { marginTop?: number }) {
  return (
    <svg
      className="vine-divider"
      viewBox="0 0 420 32"
      aria-hidden="true"
      style={marginTop ? { marginTop } : undefined}
    >
      <path
        className="vl"
        d="M4 16 C 64 9 110 23 180 16 C 248 9 298 22 380 16 C 394 15 406 17 416 15"
      />
      <path className="vleaf" d="M110 16 C 106 7 113 5 118 9 C 116 14 112 16 110 16Z" />
      <path className="vleaf" d="M218 16 C 214 7 221 5 226 10 C 224 14 220 16 218 16Z" />
      <path className="vleaf" d="M330 16 C 326 8 333 6 338 11 C 336 15 332 16 330 16Z" />
      <circle className="vbud" cx="66" cy="13" r="2" />
      <circle className="vbud" cx="162" cy="18" r="1.7" />
      <circle className="vbud" cx="278" cy="14" r="1.8" />
      <circle className="vbud" cx="392" cy="15" r="1.6" />
    </svg>
  );
}
