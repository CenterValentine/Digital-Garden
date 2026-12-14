/**
 * HalfMoonDiagram — plan and section of one orchard basin (a demi-lune):
 * the sunken bowl with tree, guild ring and mulch, the crescent berm with
 * natives on its crown on the west side, shading the root zone from the
 * afternoon sun. All colours come
 * from the personal-site tokens via orchard.css, so it follows Day/Night.
 */

const TUFTS = [40, 60, 80, 100, 120, 140].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return { x: 150 + 100 * Math.cos(a), y: 88 + 100 * Math.sin(a) };
});

const GUILD = Array.from({ length: 7 }, (_, i) => {
  const a = (i / 7) * Math.PI * 2 - Math.PI / 2;
  return { x: 150 + 34 * Math.cos(a), y: 112 + 34 * Math.sin(a) };
});

/** A bunchgrass seen from above: a small starburst. */
function TuftFromAbove({ x, y }: { x: number; y: number }) {
  return (
    <path
      className="orc-d-tuft"
      d={`M${x - 4.5} ${y} L${x + 4.5} ${y} M${x - 2.3} ${y - 3.9} L${x + 2.3} ${y + 3.9} M${x + 2.3} ${y - 3.9} L${x - 2.3} ${y + 3.9}`}
    />
  );
}

/** A bunchgrass in section: three blades up from the soil line. */
function Tuft({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <path
      className="orc-d-tuft"
      d={`M${x} ${y} l${-3 * s} ${-7 * s} M${x} ${y} l0 ${-9 * s} M${x} ${y} l${3 * s} ${-7 * s}`}
    />
  );
}

export function HalfMoonDiagram() {
  return (
    <div className="orc-diagram">
      {/* ── Plan ── */}
      <svg viewBox="0 0 300 250" role="img" aria-labelledby="orc-plan-t">
        <title id="orc-plan-t">
          Plan of one half-moon basin: a round sunken basin holding the tree,
          its guild and mulch, open to the east; a crescent berm on the west
          side, planted with native grasses, faces the afternoon sun.
        </title>
        <defs>
          <marker id="orc-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path className="orc-d-arrowhead" d="M0 0 L8 4 L0 8 Z" />
          </marker>
          <pattern id="orc-mulch" width="7" height="7" patternUnits="userSpaceOnUse">
            <circle className="orc-d-mulch-dot" cx="2" cy="2" r="0.9" />
            <circle className="orc-d-mulch-dot" cx="5.5" cy="5" r="0.7" />
          </pattern>
        </defs>

        <text className="orc-d-label" x="14" y="16">East</text>
        <text className="orc-d-sub" x="14" y="27">morning sun</text>
        {[112, 150, 188].map((x, i) => (
          <path
            key={x}
            className="orc-d-arrow"
            d={`M${x} 20 Q ${x + (1 - i) * 4} 36 ${x + (1 - i) * 10} 52`}
            markerEnd="url(#orc-arrow)"
          />
        ))}
        <text className="orc-d-label" x="200" y="34">Rain</text>

        <circle className="orc-d-basin" cx="150" cy="112" r="56" />
        <circle className="orc-d-mulch" cx="150" cy="112" r="53" fill="url(#orc-mulch)" />
        <circle className="orc-d-drip" cx="150" cy="112" r="24" />
        {GUILD.map((p, i) => (
          <circle key={i} className="orc-d-guild" cx={p.x} cy={p.y} r="4.2" />
        ))}
        <circle className="orc-d-canopy" cx="150" cy="112" r="15" />
        <circle className="orc-d-trunk" cx="150" cy="112" r="2.6" />

        <path className="orc-d-berm" d="M60 130 A93 93 0 0 0 240 130 A110 110 0 0 1 60 130 Z" />
        {TUFTS.map((t, i) => (
          <TuftFromAbove key={i} x={t.x} y={t.y} />
        ))}

        <path className="orc-d-leader" d="M202 84 L236 66" />
        <text className="orc-d-label" x="238" y="64">Basin</text>
        <text className="orc-d-sub" x="238" y="74">below grade</text>

        <path className="orc-d-leader" d="M117 102 L60 84" />
        <text className="orc-d-label" x="14" y="80">Guild</text>

        <path className="orc-d-leader" d="M137 120 L60 122" />
        <text className="orc-d-label" x="14" y="118">Mulch</text>
        <text className="orc-d-sub" x="14" y="128">yearly</text>

        <path className="orc-d-leader" d="M165 114 L236 104" />
        <text className="orc-d-label" x="238" y="102">Tree</text>
        <text className="orc-d-sub" x="238" y="112">on drip</text>

        <text className="orc-d-label" x="150" y="222" textAnchor="middle">Berm · natives on the crown</text>
        <text className="orc-d-label" x="14" y="242">West</text>
        <text className="orc-d-sub" x="50" y="242">afternoon sun</text>
      </svg>

      {/* ── Section ── */}
      <svg viewBox="0 0 300 250" role="img" aria-labelledby="orc-sec-t">
        <title id="orc-sec-t">
          Cross-section of the same basin: rain runs into the bowl and ponds
          above the mulch around the tree; the berm on the west side holds it
          in and throws shade over the root zone when the afternoon sun is low
          in the west.
        </title>
        <path
          className="orc-d-soil"
          d="M0 140 L60 140 C 80 140 85 166 110 168 L 170 168 C 190 168 195 150 205 140 C 215 128 235 116 250 116 C 265 116 275 132 290 140 L300 140 L300 250 L0 250 Z"
        />
        <path
          className="orc-d-ground"
          d="M0 140 L60 140 C 80 140 85 166 110 168 L 170 168 C 190 168 195 150 205 140 C 215 128 235 116 250 116 C 265 116 275 132 290 140 L300 140"
        />
        {/* roots */}
        <path className="orc-d-root" d="M140 168 C 128 190 112 200 96 214 M140 168 C 146 196 150 212 148 236 M140 168 C 156 186 176 196 196 206" />
        {/* water + mulch */}
        <path className="orc-d-water" d="M84 156 L 194 156" />
        <path className="orc-d-water orc-d-water--soft" d="M92 161 L 188 161" />
        <path className="orc-d-mulch-band" d="M100 166 L 178 166" />
        {/* tree */}
        <path className="orc-d-trunk-line" d="M140 168 L140 118" />
        <ellipse className="orc-d-canopy" cx="140" cy="100" rx="36" ry="24" />
        {/* guild plants in the bowl */}
        <Tuft x={108} y={166} s={0.9} />
        <Tuft x={172} y={166} s={0.9} />
        {/* berm natives */}
        <Tuft x={238} y={119} />
        <Tuft x={252} y={116} s={1.2} />
        <Tuft x={266} y={121} />

        <path className="orc-d-arrow" d="M8 132 L 52 132 C 66 133 74 140 82 148" markerEnd="url(#orc-arrow)" />
        <text className="orc-d-label" x="8" y="122">Runoff</text>

        <path className="orc-d-leader" d="M194 156 L222 176" />
        <text className="orc-d-label" x="224" y="182">Ponds</text>
        <text className="orc-d-sub" x="224" y="192">after rain</text>

        <path className="orc-d-leader" d="M104 166 L70 196" />
        <text className="orc-d-label" x="14" y="204">Mulch</text>

        <text className="orc-d-label" x="226" y="98" textAnchor="middle">Berm</text>

        {/* afternoon sun, low in the west, and the shade line past the berm */}
        <circle className="orc-d-sun" cx="284" cy="84" r="7" />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
          const a = (deg * Math.PI) / 180;
          return (
            <path
              key={deg}
              className="orc-d-sun"
              d={`M${284 + 10 * Math.cos(a)} ${84 + 10 * Math.sin(a)} L${284 + 13.5 * Math.cos(a)} ${84 + 13.5 * Math.sin(a)}`}
            />
          );
        })}
        <path className="orc-d-shade" d="M274 94 L250 116 L210 153" />
        <text className="orc-d-label" x="296" y="54" textAnchor="end">Afternoon sun</text>
        <text className="orc-d-sub" x="296" y="65" textAnchor="end">low in the west</text>

        <text className="orc-d-label" x="14" y="242">East</text>
        <text className="orc-d-label" x="286" y="242" textAnchor="end">West</text>
      </svg>
    </div>
  );
}
