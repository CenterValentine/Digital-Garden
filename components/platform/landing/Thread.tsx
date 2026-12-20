"use client";

import { useEffect, useRef } from "react";
import { usePrefersReducedMotion } from "../use-reduced-motion";

/**
 * The coral thread: one thin line that leaves the nav's horizon line as you
 * scroll and travels from section to section. It underlines each eyebrow,
 * wraps the CTA buttons and darts into the lifecycle bar. Ported from the
 * handoff's `threadTick` (Thinketh Landing - Cinematic v3.dc.html), keeping its
 * geometry and timings.
 *
 * It is imperative on purpose: every frame measures anchor rects and rewrites
 * one SVG path, which React state would only slow down. Anchors are plain
 * `data-thread-*` attributes in the landing markup, so the components that
 * own them don't know the thread exists. The one exception is the lifecycle,
 * which holds its first bar while the thread darts in (LIFE_PAUSE_EVENT).
 *
 * Off entirely under prefers-reduced-motion (handoff README, "Motion").
 */

export const LIFE_PAUSE_EVENT = "thinketh:life-pause";

type Pt = [number, number];
type Key = "A" | "BTN" | "D" | "E" | "F" | "G" | "H" | "I" | "J" | "K" | "BTN2";
// The handoff also routes an "L" stop, but its markup never carries the
// anchor, so that stop could never be reached; it is left out here.
const ORDER: Key[] = ["A", "BTN", "D", "E", "F", "G", "H", "I", "J", "K", "BTN2"];
const DURS: Record<Key, number> = { A: 900, BTN: 1150, D: 900, E: 1100, F: 1250, G: 1100, H: 1000, I: 1300, J: 1100, K: 1300, BTN2: 1300 };
const PARKS = new Set<Key>(["F", "G", "H", "I", "J", "K"]);

interface Rect {
  L: number;
  T: number;
  R: number;
  B: number;
  M: number;
}
interface Shape {
  pts: Pt[];
  rect?: Rect;
  bar?: boolean;
}
interface Route {
  d: string;
  rd?: string;
  lenS: number;
  lenT: number;
  T: Shape;
  accIv?: [number, number];
}
interface From {
  key?: Key;
  pts?: Pt[];
}
interface Anchors {
  nl: Element | null;
  acc: HTMLElement | null;
  btn: HTMLElement | null;
  d: Element | null;
  e: Element | null;
  f: Element | null;
  g: Element | null;
  h: HTMLElement | null;
  i: Element | null;
  j: HTMLElement | null;
  k: Element | null;
  btn2: HTMLElement | null;
  home: HTMLElement | null;
}
interface RunMemo {
  border: string;
  shadow: string;
  timer?: ReturnType<typeof setTimeout>;
  hover?: boolean;
  splitting?: boolean;
}

export function Thread() {
  const reduced = usePrefersReducedMotion();
  const svg = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (reduced || !svg.current) return;
    return startThread(svg.current);
  }, [reduced]);

  return (
    <svg ref={svg} className="tl-thread" aria-hidden="true">
      <defs>
        <linearGradient id="tl-thread-grad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#E0A08F" stopOpacity="0" />
          <stop offset=".22" stopColor="#E0A08F" stopOpacity=".75" />
          <stop offset=".62" stopColor="#E0A08F" stopOpacity=".75" />
          <stop offset="1" stopColor="#E0A08F" stopOpacity="0" />
        </linearGradient>
        <mask id="tl-thread-mask" maskUnits="userSpaceOnUse" x="-5000" y="-5000" width="20000" height="20000">
          <rect x="-5000" y="-5000" width="20000" height="20000" fill="#fff" />
          <rect data-thread-hole="" x="0" y="0" width="0" height="0" rx="10" fill="#000" />
        </mask>
      </defs>
      <g mask="url(#tl-thread-mask)">
        <path data-thread-path="" d="M0 0" fill="none" stroke="url(#tl-thread-grad)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        <path data-thread-sheen="" className="tl-thread-sheen" d="M0 0" fill="none" stroke="#FBE3D4" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <circle className="tl-thread-spark" cx="-20" cy="-20" r="2.2" fill="#F6D2BC" />
      </g>
    </svg>
  );
}

const plen = (pts: Pt[]) => {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
};
/** Order a two-point segment so it ends at the point nearer `toward`. */
const orient = (pts: Pt[], toward: Pt): Pt[] => {
  if (pts.length !== 2) return pts;
  const d = (p: Pt) => Math.hypot(p[0] - toward[0], p[1] - toward[1]);
  return d(pts[0]) < d(pts[1]) ? [pts[1], pts[0]] : pts;
};
const mk = (pts: Pt[]) => "M" + pts.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" L");
const rectOf = (el: Element | null) => (el ? el.getBoundingClientRect() : null);
const eo = (t: number) => 1 - Math.pow(1 - t, 3);
const eio = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const ei = (t: number) => t * t * t;

function startThread(svg: SVGSVGElement): () => void {
  const path = svg.querySelector<SVGPathElement>("[data-thread-path]");
  const sheen = svg.querySelector<SVGPathElement>("[data-thread-sheen]");
  const spark = svg.querySelector<SVGCircleElement>("circle");
  const grad = svg.querySelector<SVGLinearGradientElement>("linearGradient");
  const hole = svg.querySelector<SVGRectElement>("[data-thread-hole]");
  if (!path || !sheen || !spark || !grad) return () => {};
  const stops = Array.from(grad.querySelectorAll("stop"));

  const th = {
    cur: "A" as Key,
    settled: true,
    t0: 0,
    dur: 0,
    from: { key: "A" } as From,
    fromIdx: 0,
    lastPts: null as Pt[] | null,
    eY: null as number | null,
    parkT: 0,
  };
  let glowOn: boolean | null = null;
  let btnLit: HTMLElement | null = null;
  let spike = 0;
  let lifePaused = false;
  const runs = new Map<HTMLElement, RunMemo>();
  const disposers: Array<() => void> = [];

  const q = <T extends Element = Element>(s: string) => document.querySelector<T>(s);
  const anchors = (): Anchors => ({
    nl: q("[data-nav-line]"),
    acc: q<HTMLElement>("[data-accent-line]"),
    btn: q<HTMLElement>("[data-thread-btn]"),
    d: q("[data-thread-d]"),
    e: q("[data-thread-e]"),
    f: q("[data-thread-f]"),
    g: q("[data-thread-g]"),
    h: q<HTMLElement>("[data-run]"),
    i: q("[data-thread-i]"),
    j: q<HTMLElement>("[data-charter]"),
    k: q("[data-thread-k]"),
    btn2: q<HTMLElement>("[data-thread-btn2]"),
    home: q<HTMLElement>("[data-thread-home]"),
  });

  const setLifePaused = (paused: boolean) => {
    if (paused === lifePaused) return;
    lifePaused = paused;
    window.dispatchEvent(new CustomEvent(LIFE_PAUSE_EVENT, { detail: paused }));
  };

  // ── Where the thread rests at each stop ──────────────────────────────
  const underline = (el: Element | null, clampLeft = false): Shape | null => {
    const r = rectOf(el);
    if (!r) return null;
    const x0 = clampLeft ? Math.max(r.left - 26, 8) : r.left - 26;
    return { pts: [[x0, r.bottom + 8], [r.right + 18, r.bottom + 8]] };
  };
  const shape = (key: Key, side?: "left" | "right"): Shape | null => {
    const E = anchors();
    const nl = rectOf(E.nl);
    if (!nl) return null;
    switch (key) {
      case "A":
        return { pts: [[nl.left, nl.top], [nl.right, nl.top]] };
      case "BTN":
      case "BTN2": {
        const r = rectOf(key === "BTN" ? E.btn : E.btn2);
        if (!r) return null;
        const o = 0.5;
        const L = r.left - o, T = r.top - o, R = r.right + o, B = r.bottom + o, M = (T + B) / 2;
        const pts: Pt[] =
          side === "right"
            ? [[R, M], [R, B], [L, B], [L, T], [R, T], [R, M]]
            : [[L, M], [L, T], [R, T], [R, B], [L, B], [L, M]];
        return { pts, rect: { L, T, R, B, M } };
      }
      case "D":
        return underline(E.d);
      case "G":
        return underline(E.g);
      case "I":
        return underline(E.i, true);
      case "K":
        return underline(E.k);
      case "H":
      case "J": {
        const r = rectOf(key === "H" ? E.h : E.j);
        if (!r) return null;
        const cx = r.left + r.width / 2;
        return { pts: [[cx - 0.5, r.top + 0.5], [cx + 0.5, r.top + 0.5]] };
      }
      case "F": {
        const r = rectOf(E.f);
        return r && { pts: [[r.left - 6, r.bottom + 4], [r.right + 2, r.bottom + 4]] };
      }
      case "E": {
        const bar = q("[data-lbar]");
        if (bar?.parentElement) {
          const t = bar.parentElement.getBoundingClientRect();
          const y = t.top + t.height / 2;
          return { pts: [[t.left - 28, y], [t.left, y]], bar: true };
        }
        const W = window.innerWidth;
        const y = th.eY ?? window.innerHeight / 2;
        return { pts: [[W + 60, y], [W + 240, y]] };
      }
    }
  };
  /** From the horizon line up into the centre of the nav tree. */
  const home = (): { pts: Pt[]; climb: number } | null => {
    const E = anchors();
    if (!E.nl || !E.home) return null;
    const n = E.nl.getBoundingClientRect();
    const t = E.home.getBoundingClientRect();
    return { pts: [[n.right, n.top], [t.left + t.width / 2, n.top]], climb: 24 };
  };

  // ── Which stop the page is at (forward and back thresholds differ) ───
  const target = (): Key => {
    const sy = window.scrollY, H = window.innerHeight, E = anchors();
    const top = (el: Element | null) => (el ? el.getBoundingClientRect().top : Infinity);
    const dT = top(E.d), eT = top(E.e), fT = top(E.f), gT = top(E.g), hT = top(E.h), iT = top(E.i);
    const jT = top(E.j), kT = top(E.k), mT = top(E.btn2), bT = top(E.btn);
    let f = sy <= 2 ? 0 : 1;
    if (bT < 100) f = 2;
    if (dT < 110 || eT < H * 0.5) f = 3;
    if (fT < H * 0.72) f = 4;
    if (gT < H * 0.72) f = 5;
    if (hT < H * 0.5) f = 6;
    if (iT < H * 0.72) f = 7;
    if (jT < H * 0.3) f = 8;
    if (kT < H * 0.72) f = 9;
    if (mT < H * 0.85) f = 10;
    let b = sy <= 0 ? 0 : 1;
    if (bT < 170) b = 2;
    if (dT < 230 || eT < H * 0.65) b = 3;
    if (fT < H * 0.9) b = 4;
    if (gT < H * 0.9) b = 5;
    if (hT < H * 0.75) b = 6;
    if (iT < H * 0.9) b = 7;
    if (jT < H * 0.55) b = 8;
    if (kT < H * 0.9) b = 9;
    if (mT < H * 0.95) b = 10;
    const cur = ORDER.indexOf(th.cur);
    if (f > cur) return ORDER[f];
    if (b < cur) return ORDER[b];
    return th.cur;
  };

  // ── Routes between stops ─────────────────────────────────────────────
  const reverse = (r: Route): Route | null => {
    if (r.rd) return { d: r.rd, lenS: r.lenT, lenT: r.lenS, T: { pts: [[0, 0], [1, 0]] } };
    if (/[^ML\d\s.-]/.test(r.d)) return null;
    const n = (r.d.match(/-?[\d.]+/g) ?? []).map(Number);
    const pts: Pt[] = [];
    for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]);
    pts.reverse();
    const out: Route = { d: mk(pts), lenS: r.lenT, lenT: r.lenS, T: { pts: pts.slice(-2) } };
    if (r.accIv) {
      const tot = plen(pts);
      out.accIv = [tot - r.accIv[1], tot - r.accIv[0]];
    }
    return out;
  };

  const routeFwd = (from: From, to: Key, fromIdx?: number): Route | null => {
    const E = anchors();
    const ti = ORDER.indexOf(to);
    const fi = from.key ? ORDER.indexOf(from.key) : (fromIdx ?? 0);
    const ar = rectOf(E.acc);
    const accX = ar ? ar.left + ar.width / 2 : null;
    let S: Shape | null = from.key
      ? shape(from.key, from.key === "BTN" ? (ti < 1 ? "left" : "right") : from.key === "BTN2" ? "right" : undefined)
      : from.pts
        ? { pts: from.pts }
        : null;

    // Ownership: a hand-drawn loop in from the left margin.
    if (to === "F" && fi < 4) {
      const T = shape("F");
      if (!T) return null;
      const y = T.pts[0][1], ta = T.pts[0], tb = T.pts[1], lx = Math.max(ta[0] - 70, 32);
      const rn = (k: number) => {
        const v = Math.sin((th.t0 || 1) * 12.9898 + k * 78.233) * 43758.5453;
        return v - Math.floor(v);
      };
      const a = 17 + 4 * rn(1), b = 34 + 5 * rn(2), c = 13 + 5 * rn(3), e = 3 + 4 * rn(4), m = -15 - 3 * rn(5), l = -17 - 4 * rn(6);
      const P = (px: number, py: number) => (lx + px).toFixed(1) + " " + (y + py).toFixed(1);
      const fwd: Pt[][] = [[[10, 1], [a, m + 10], [a, m]], [[a, m - 11], [12, -b], [3, -b]], [[-7, -b], [-c, l - 9], [-c, l]], [[-c, l + 11], [e - 11, 1], [e, 1]]];
      const back: Pt[][] = [[[e - 11, 1], [-c, l + 11], [-c, l]], [[-c, l - 9], [-7, -b], [3, -b]], [[12, -b], [a, m - 11], [a, m]], [[a, m + 10], [10, 1], [0, 0]]];
      const cs = (segs: Pt[][]) => segs.map((s) => " C" + s.map((p) => P(p[0], p[1])).join(" ")).join("");
      const d = "M-220 " + y + " L-70 " + y + " L" + P(0, 0) + cs(fwd) + " L" + ta[0] + " " + ta[1] + " L" + tb[0] + " " + tb[1];
      const rd = "M" + tb[0] + " " + tb[1] + " L" + ta[0] + " " + ta[1] + " L" + P(e, 1) + cs(back) + " L-70 " + y + " L-220 " + y;
      return { d, rd, lenS: 150, lenT: plen(T.pts), T };
    }

    // Leaving a demo window: drop out of its bottom edge.
    const exitEl = to === "I" && from.key === "H" ? E.h : to === "K" && from.key === "J" ? E.j : null;
    if (exitEl) {
      const T = shape(to);
      if (!T) return null;
      const r = exitEl.getBoundingClientRect(), cx = r.left + r.width / 2, by = r.bottom - 0.5;
      const [ta, tb] = T.pts, ty = ta[1], ex = Math.max(cx, tb[0]);
      return { d: mk([[cx, by - 1], [cx, by], [cx, ty], [ex, ty], [tb[0], ty], [ta[0], ty]]), lenS: 1, lenT: plen([tb, ta]), T: { pts: [tb, ta] } };
    }

    // Into a demo window: drop onto the centre of its top edge.
    if ((to === "H" || to === "J") && S) {
      const T = shape(to);
      if (!T) return null;
      const cx = T.pts[0][0] + 0.5, y = T.pts[0][1];
      let Sp = S.pts.length === 2 ? S.pts : S.pts.slice(-2);
      Sp = Sp[0][0] < Sp[1][0] ? Sp : [Sp[1], Sp[0]];
      const gy = Sp[0][1], st: Pt = [Math.min(Sp[0][0], cx - 1), gy];
      return { d: mk([st, [cx, gy], [cx, y]]), lenS: Math.min(Math.abs(cx - st[0]), Sp[1][0] - st[0]), lenT: 0, T };
    }

    // Into a CTA: wrap the button.
    if (to === "BTN" || to === "BTN2") {
      const side = to === "BTN" && fi < 1 ? "left" : "right";
      const T = shape(to, side);
      if (!T || !S || !T.rect) return null;
      const k = T.rect;
      if (side === "left" && accX != null && ar) {
        S = { pts: orient(S.pts, [accX, S.pts[0][1]]) };
        const last = S.pts[S.pts.length - 1];
        const pts: Pt[] = [...S.pts, [accX, last[1]], [accX, k.M], ...T.pts];
        const L0 = plen(S.pts) + Math.abs(last[0] - accX);
        return { d: mk(pts), lenS: plen(S.pts), lenT: plen(T.pts), T, accIv: [L0 + ar.top - last[1], L0 + ar.bottom - last[1]] };
      }
      const xo = k.R + 26;
      S = { pts: orient(S.pts, [xo, k.M]) };
      const last = S.pts[S.pts.length - 1];
      return { d: mk([...S.pts, [xo, last[1]], [xo, k.M], ...T.pts]), lenS: plen(S.pts), lenT: plen(T.pts), T };
    }

    const T0 = shape(to);
    if (!T0 || !S) return null;

    // Into the lifecycle: dart down onto the first chapter's bar.
    if (to === "E" && T0.bar) {
      const x = T0.pts[1][0], y = T0.pts[1][1];
      const Sp = orient(S.pts.length === 2 ? S.pts : S.pts.slice(-2), [x, S.pts[0][1]]), b = Sp[1];
      const T: Shape = { pts: [[x, y - 40], [x, y]], bar: true };
      return { d: mk([Sp[0], b, [x, b[1]], [x, y]]), lenS: plen(Sp), lenT: 40, T };
    }

    // Out of a CTA: unwrap, then run along the button's side.
    if ((from.key === "BTN" || from.key === "BTN2") && S.rect) {
      const k = S.rect;
      if (from.key === "BTN" && ti < 1 && accX != null && ar) {
        const Hm = to === "A" ? home() : null;
        const T: Shape = Hm ? { pts: Hm.pts } : { pts: orient(T0.pts, [accX, T0.pts[0][1]]).slice().reverse() };
        const pts: Pt[] = [...S.pts, [accX, k.M], [accX, T.pts[0][1]], ...T.pts];
        const L0 = plen(S.pts) + Math.abs(k.L - accX);
        return { d: mk(pts), lenS: plen(S.pts), lenT: Hm ? Hm.climb : plen(T.pts), T, accIv: [L0 + k.M - ar.bottom, L0 + k.M - ar.top] };
      }
      const xo = k.R + 26;
      const T: Shape = { pts: orient(T0.pts, [xo, T0.pts[0][1]]).slice().reverse() };
      return { d: mk([...S.pts, [xo, k.M], [xo, T.pts[0][1]], ...T.pts]), lenS: plen(S.pts), lenT: plen(T.pts), T };
    }

    // Everything else: one elbow from the last stop to the next.
    const horizT = Math.abs(T0.pts[0][1] - T0.pts[1][1]) < 1;
    let Sp = S.pts.length === 2 ? S.pts : S.pts.slice(-2);
    const guess: Pt = horizT ? [Sp[1][0], T0.pts[0][1]] : [T0.pts[0][0], Sp[1][1]];
    Sp = orient(Sp, guess);
    const b = Sp[1];
    let el: Pt = horizT ? [b[0], T0.pts[0][1]] : [T0.pts[0][0], b[1]];
    const [ta, tb] = orient(T0.pts, el).slice().reverse();
    const within = (v: number, p: number, w: number) => v > Math.min(p, w) + 1 && v < Math.max(p, w) - 1;
    if (horizT && within(el[0], ta[0], tb[0])) el = [ta[0], b[1]];
    if (!horizT && within(el[1], ta[1], tb[1])) el = [b[0], ta[1]];
    if (to === "A") {
      const Hm = home();
      if (Hm) return { d: mk([Sp[0], b, [b[0], Hm.pts[0][1]], ...Hm.pts]), lenS: plen(Sp), lenT: Hm.climb, T: { pts: Hm.pts } };
    }
    return { d: mk([Sp[0], b, el, ta, tb]), lenS: plen(Sp), lenT: plen([ta, tb]), T: { pts: [ta, tb] } };
  };

  const route = (): Route | null => {
    const to = th.cur, from = th.from;
    if (from.key && ORDER.indexOf(to) < ORDER.indexOf(from.key)) {
      const r = routeFwd({ key: to }, from.key);
      const v = r && reverse(r);
      if (v) return v;
    }
    return routeFwd(from, to, th.fromIdx);
  };

  // ── Glows the thread leaves behind ───────────────────────────────────
  const accentGlow = (acc: HTMLElement | null, on: boolean) => {
    if (!acc || glowOn === on) return;
    glowOn = on;
    acc.style.transition = on ? "box-shadow .18s ease, filter .18s ease" : "box-shadow 1.4s ease, filter 1.4s ease";
    acc.style.boxShadow = on
      ? "0 0 4px 1px rgba(246,210,188,.95), 0 0 14px 4px rgba(224,160,143,.8), 0 0 38px 10px rgba(201,64,47,.5), 0 0 80px 18px rgba(201,64,47,.25)"
      : "";
    acc.style.filter = on ? "brightness(1.7) saturate(1.2)" : "";
  };

  /** Two sparks run round a window's border from where the thread landed. */
  const runSplit = (run: HTMLElement, memo: RunMemo, dur: number) => {
    const host = run.offsetParent as HTMLElement | null;
    if (!host) return;
    memo.splitting = true;
    host.querySelector(":scope > [data-run-split]")?.remove();
    const W = run.offsetWidth, H = run.offsetHeight, x = run.offsetLeft, y = run.offsetTop;
    const r = parseFloat(getComputedStyle(run).borderTopLeftRadius) || 12;
    const a = 0.5, b = W - 0.5, c = H - 0.5, cx = W / 2;
    const ns = "http://www.w3.org/2000/svg";
    const split = document.createElementNS(ns, "svg");
    split.setAttribute("data-run-split", "");
    split.setAttribute("aria-hidden", "true");
    split.setAttribute("width", String(W));
    split.setAttribute("height", String(H));
    split.style.cssText =
      "position:absolute;left:" + x + "px;top:" + y + "px;overflow:visible;pointer-events:none;z-index:3;filter:drop-shadow(0 0 3px rgba(246,210,188,.9)) drop-shadow(0 0 10px rgba(224,160,143,.6));";
    const ds = [
      `M${cx} ${a} H${b - r} A${r} ${r} 0 0 1 ${b} ${a + r} V${c - r} A${r} ${r} 0 0 1 ${b - r} ${c} H${cx}`,
      `M${cx} ${a} H${a + r} A${r} ${r} 0 0 0 ${a} ${a + r} V${c - r} A${r} ${r} 0 0 0 ${a + r} ${c} H${cx}`,
    ];
    host.appendChild(split);
    for (const d of ds) {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", "#F6D2BC");
      p.setAttribute("stroke-width", "1.6");
      p.setAttribute("stroke-linecap", "round");
      split.appendChild(p);
      const L = p.getTotalLength(), dash = 70;
      p.setAttribute("stroke-dasharray", dash + " " + (L + dash));
      p.animate(
        [{ strokeDashoffset: dash, opacity: 1 }, { opacity: 0.9, offset: 0.35 }, { strokeDashoffset: -L * 0.62, opacity: 0 }],
        { duration: dur, easing: "cubic-bezier(.22,.8,.3,1)", fill: "forwards" },
      );
    }
    const t = setTimeout(() => {
      split.remove();
      memo.splitting = false;
    }, dur + 100);
    disposers.push(() => {
      clearTimeout(t);
      split.remove();
    });
  };

  const runGlow = (run: HTMLElement | null, on: boolean, dur = 1500) => {
    if (!run) return;
    let memo = runs.get(run);
    if (!memo) {
      memo = { border: run.style.borderColor, shadow: run.style.boxShadow };
      runs.set(run, memo);
    }
    clearTimeout(memo.timer);
    const base = memo.shadow ? memo.shadow + ", " : "";
    if (!on) {
      run.style.transition = "border-color 1.2s ease, box-shadow 1.2s ease";
      run.style.borderColor = memo.border;
      run.style.boxShadow = memo.shadow;
      return;
    }
    runSplit(run, memo, dur);
    if (dur > 1500 && !memo.hover) {
      memo.hover = true;
      const sec = run.closest("section");
      const m = memo;
      const onEnter = () => {
        if (!m.splitting) runSplit(run, m, dur);
      };
      if (sec) {
        sec.addEventListener("mouseenter", onEnter);
        disposers.push(() => sec.removeEventListener("mouseenter", onEnter));
      }
    }
    const gt = ((dur * 0.73) / 1000).toFixed(2) + "s cubic-bezier(.19,1,.22,1)";
    run.style.transition = "border-color " + gt + ", box-shadow " + gt;
    run.style.borderColor = "rgba(246,210,188,.8)";
    run.style.boxShadow = base + "0 0 0 1px rgba(224,160,143,.35), 0 0 22px rgba(224,160,143,.4), 0 0 70px rgba(201,64,47,.18)";
    const m = memo;
    memo.timer = setTimeout(() => {
      run.style.transition = "border-color 2.6s ease, box-shadow 2.6s ease";
      run.style.borderColor = "rgba(224,160,143,.32)";
      run.style.boxShadow = base + "0 0 18px rgba(224,160,143,.1), 0 0 60px rgba(201,64,47,.06)";
      m.timer = undefined;
    }, dur * 0.87);
  };

  const setStops = (o: number[], a: number[]) =>
    stops.forEach((s, i) => {
      s.setAttribute("offset", String(o[i]));
      s.setAttribute("stop-opacity", String(a[i]));
    });

  // ── The frame loop ───────────────────────────────────────────────────
  let raf = 0;
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const E = anchors();
    if (!E.nl) return;
    if (hole && E.j) {
      const r = E.j.getBoundingClientRect();
      hole.setAttribute("x", String(r.left));
      hole.setAttribute("y", String(r.top));
      hole.setAttribute("width", String(r.width));
      hole.setAttribute("height", String(r.height));
    }

    const want = target();
    if (want !== th.cur) {
      if (!th.settled && th.lastPts) {
        th.from = { pts: th.lastPts };
        th.fromIdx = ORDER.indexOf(th.cur);
      } else th.from = { key: th.cur };
      if (want === "E" && th.lastPts) th.eY = th.lastPts[1][1];
      setLifePaused(want === "E" && !!q("[data-lbar]"));
      if (th.cur === "H") runGlow(E.h, false);
      if (th.cur === "J") runGlow(E.j, false);
      const back = !!th.from.key && ORDER.indexOf(want) < ORDER.indexOf(th.cur);
      th.dur = DURS[back ? th.cur : want];
      th.cur = want;
      th.t0 = now;
      th.settled = false;
      th.parkT = 0;
    }

    const nl = E.nl as HTMLElement;
    const menuOpen = !!q('.th-nav [aria-expanded="true"]');
    if (th.cur === "A" && th.settled) {
      svg.style.opacity = "0";
      nl.style.opacity = "";
      accentGlow(E.acc, false);
      return;
    }
    nl.style.opacity = "0";
    svg.style.opacity = menuOpen || (th.settled && (th.cur === "E" || th.cur === "H" || th.cur === "J")) ? "0" : "1";

    let r: Route | null;
    let u = 1;
    if (th.settled) {
      const T = shape(th.cur, "left");
      if (!T) return;
      r = { d: mk(T.pts), lenS: 0, lenT: plen(T.pts), T };
    } else {
      r = route();
      if (!r) return;
      u = Math.min(1, (now - th.t0) / th.dur);
    }
    path.setAttribute("d", r.d);
    const total = path.getTotalLength();

    let head: number, tail: number;
    if (th.settled) {
      tail = 0;
      head = total;
    } else {
      const dart = th.cur === "E" && !r.T.bar;
      const hp = dart ? ei(Math.min(1, u * 1.15)) : eo(Math.min(1, u * 1.25));
      const tp = dart ? ei(Math.max(0, (u - 0.1) / 0.9)) : eio(Math.max(0, (u - 0.2) / 0.8));
      head = r.lenS + (total - r.lenS) * hp;
      tail = Math.min(head - 1, (total - r.lenT) * tp);
      if (u >= 1) {
        th.settled = true;
        th.lastPts = null;
        if (th.cur === "E") setLifePaused(false);
        if (th.cur === "H") runGlow(E.h, true);
        if (th.cur === "J") runGlow(E.j, true, 3400);
        if (th.cur === "A" && E.home) {
          const img = E.home;
          img.style.transition = "filter .12s ease";
          img.style.filter = "drop-shadow(0 0 6px rgba(246,210,188,.9)) drop-shadow(0 0 18px rgba(224,160,143,.6))";
          const t = setTimeout(() => {
            img.style.transition = "filter 1.4s ease";
            img.style.filter = "";
          }, 160);
          disposers.push(() => clearTimeout(t));
        }
      }
    }
    path.setAttribute("stroke-dasharray", Math.max(0, head - tail) + " " + (total + 10));
    path.setAttribute("stroke-dashoffset", String(-tail));
    let p1: DOMPoint, p2: DOMPoint;
    try {
      p1 = path.getPointAtLength(tail);
      p2 = path.getPointAtLength(head);
    } catch {
      return;
    }
    if (!th.settled) th.lastPts = [[p2.x, p2.y], [p2.x, p2.y]];

    const closedRest = th.settled && (th.cur === "BTN" || th.cur === "BTN2");
    if (th.settled && !closedRest) {
      const a = r.T.pts[0], b = r.T.pts[r.T.pts.length - 1];
      grad.setAttribute("x1", String(a[0]));
      grad.setAttribute("y1", String(a[1]));
      grad.setAttribute("x2", String(b[0]));
      grad.setAttribute("y2", String(b[1] + 0.01));
      setStops([0, 0.22, 0.62, 1], [0, 0.75, 0.75, 0]);
    } else if (closedRest) {
      grad.setAttribute("x1", "0");
      grad.setAttribute("y1", "0");
      grad.setAttribute("x2", "1");
      grad.setAttribute("y2", "0");
      setStops([0, 0.3, 0.7, 1], [0.8, 0.8, 0.8, 0.8]);
    } else {
      grad.setAttribute("x1", String(p1.x));
      grad.setAttribute("y1", String(p1.y));
      grad.setAttribute("x2", String(p2.x + 0.01));
      grad.setAttribute("y2", String(p2.y + 0.01));
      setStops([0, 0.3, 0.8, 1], [0, 0.7, 0.85, 1]);
    }

    // Resting round a CTA, the thread hums like a live wire.
    const btn = th.cur === "BTN2" ? E.btn2 : E.btn;
    if (closedRest) {
      const hum = 0.62 + 0.2 * Math.sin(now / 83) * Math.sin(now / 31);
      if (Math.random() < 0.05) spike = 1;
      spike *= 0.82;
      const k = Math.min(1, Math.max(0.35, hum + spike * 0.5 - (Math.random() < 0.03 ? 0.35 : 0)));
      path.style.filter = `drop-shadow(0 0 2px rgba(246,210,188,${k.toFixed(2)})) drop-shadow(0 0 7px rgba(224,160,143,${(k * 0.9).toFixed(2)}))`;
      setStops([0, 0.3, 0.7, 1], [k, k, k, k]);
      if (btn) {
        btn.style.transition = "box-shadow .05s linear";
        btn.style.boxShadow = `0 0 0 1px rgba(246,210,188,${(k * 0.9).toFixed(2)}), 0 0 10px 2px rgba(224,160,143,${(k * 0.7).toFixed(2)}), 0 0 30px 6px rgba(201,64,47,${(k * 0.45).toFixed(2)}), 0 0 70px 14px rgba(201,64,47,${(k * 0.18).toFixed(2)})`;
        btnLit = btn;
      }
      const ph = (now - th.t0) % 2600;
      if (ph < 360) {
        sheen.setAttribute("d", r.d);
        sheen.setAttribute("stroke-dasharray", "70 " + (total + 80).toFixed(1));
        sheen.setAttribute("stroke-dashoffset", (-(ph / 360) * total + 35).toFixed(1));
        sheen.style.opacity = "1";
      } else sheen.style.opacity = "0";
    } else {
      path.style.filter = "";
      sheen.style.opacity = "0";
      if (btnLit) {
        const lb = btnLit;
        btnLit = null;
        lb.style.transition = "box-shadow 1.2s ease";
        lb.style.boxShadow = "";
      }
    }

    let so = th.settled ? 0 : 1;
    if (!th.settled && (th.cur === "A" || th.cur === "D")) so = Math.max(0, Math.min(1, (total - head) / 90));
    if (PARKS.has(th.cur)) {
      if (!th.parkT && total - head < 1.5) th.parkT = now;
      so = th.parkT ? 0 : Math.max(0, Math.min(1, (total - head) / 140));
    }
    spark.style.opacity = so.toFixed(2);
    spark.setAttribute("cx", String(p2.x));
    spark.setAttribute("cy", String(p2.y));
    const iv = r.accIv;
    accentGlow(E.acc, !th.settled && !!iv && tail < iv[1] && head > iv[0]);
  };
  raf = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(raf);
    disposers.forEach((d) => d());
    setLifePaused(false);
    const E = anchors();
    if (E.nl) (E.nl as HTMLElement).style.opacity = "";
    accentGlow(E.acc, false);
    if (btnLit) btnLit.style.boxShadow = "";
    runs.forEach((m, run) => {
      clearTimeout(m.timer);
      run.style.borderColor = m.border;
      run.style.boxShadow = m.shadow;
    });
  };
}
