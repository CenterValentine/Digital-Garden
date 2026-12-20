"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import { CHAPTERS, RSVP_WORDS } from "./data";
import { usePrefersReducedMotion } from "../use-reduced-motion";
import { LIFE_PAUSE_EVENT } from "./Thread";

const FILL_MS = 6200;
const HOLD_MS = 350;
const RSVP_MS = 160;

type RsvpPart = "pre" | "pivot" | "post" | "bar";

/**
 * "How Thinketh turns knowledge into intelligence": five chapters on the
 * left, a mock app window on the right. Each chapter fills a coral bar and
 * hands on to the next; hovering one (180ms intent) switches to it and holds
 * it. The frame loop writes the bars and the speed-reader word straight to the
 * DOM through refs, so the section re-renders only when the chapter changes.
 * Paused off-screen; reduced motion turns the auto-advance off entirely.
 */
export function Lifecycle() {
  const reduced = usePrefersReducedMotion();
  const [step, setStep] = useState(0);
  const [half, setHalf] = useState(false);

  const root = useRef<HTMLDivElement>(null);
  const bars = useRef<Array<HTMLSpanElement | null>>([]);
  const rsvp = useRef<Record<RsvpPart, HTMLElement | null>>({
    pre: null,
    pivot: null,
    post: null,
    bar: null,
  });
  const stepRef = useRef(0);
  const halfRef = useRef(false);
  const elapsed = useRef(0);
  const hovering = useRef(false);
  const visible = useRef(false);
  // Held by the coral thread while it darts into the first bar (Thread.tsx).
  const paused = useRef(false);
  const intent = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const goStep = useCallback((i: number) => {
    elapsed.current = 0;
    stepRef.current = i;
    halfRef.current = false;
    setStep(i);
    setHalf(false);
  }, []);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      visible.current = true;
      return;
    }
    const io = new IntersectionObserver(([entry]) => {
      visible.current = entry.isIntersecting;
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onPause = (e: Event) => {
      const on = (e as CustomEvent<boolean>).detail === true;
      if (on && !paused.current) goStep(0);
      if (!on) elapsed.current = 0;
      paused.current = on;
    };
    window.addEventListener(LIFE_PAUSE_EVENT, onPause);
    return () => window.removeEventListener(LIFE_PAUSE_EVENT, onPause);
  }, [goStep]);

  useEffect(() => {
    if (reduced) {
      bars.current.forEach((b) => b && (b.style.width = "0%"));
      return;
    }
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const dt = last ? Math.min(100, t - last) : 0;
      last = t;
      if (!visible.current) return;
      if (paused.current) {
        elapsed.current = 0;
        bars.current.forEach((b) => b && (b.style.width = "0%"));
        return;
      }
      elapsed.current += dt;
      if (hovering.current) elapsed.current = Math.min(elapsed.current, FILL_MS);
      const s = stepRef.current;
      const p = Math.min(1, elapsed.current / FILL_MS);
      bars.current.forEach((b, i) => b && (b.style.width = i === s ? `${p * 100}%` : "0%"));

      const nurture = CHAPTERS[s]?.screen === "nurture";
      const nowHalf = nurture && elapsed.current >= FILL_MS / 2;
      if (nowHalf !== halfRef.current) {
        halfRef.current = nowHalf;
        setHalf(nowHalf);
      }
      if (nowHalf) {
        const wi = Math.min(RSVP_WORDS.length - 1, Math.floor((elapsed.current - FILL_MS / 2) / RSVP_MS));
        const w = RSVP_WORDS[wi];
        const k = Math.max(0, Math.min(w.length - 1, Math.floor((w.length - 1) / 3)));
        const r = rsvp.current;
        if (r.pre && r.pivot && r.post) {
          r.pre.textContent = w.slice(0, k);
          r.pivot.textContent = w[k] ?? "";
          r.post.textContent = w.slice(k + 1);
        }
        if (r.bar) r.bar.style.width = `${Math.min(100, 38 + (wi / RSVP_WORDS.length) * 30)}%`;
      }
      if (elapsed.current >= FILL_MS + HOLD_MS) goStep((s + 1) % CHAPTERS.length);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduced, goStep]);

  useEffect(() => () => clearTimeout(intent.current), []);

  const enter = (i: number) => {
    clearTimeout(intent.current);
    intent.current = setTimeout(() => {
      hovering.current = true;
      if (stepRef.current !== i) goStep(i);
    }, 180);
  };
  const leave = () => {
    clearTimeout(intent.current);
    hovering.current = false;
  };

  const chapter = CHAPTERS[step];
  const crumb = chapter.screen === "nurture" && half ? "speed reader · hbr.org/small-teams" : chapter.crumb;

  return (
    <div className="tl-life" ref={root}>
      <div className="tl-life-label">How Thinketh turns knowledge into intelligence</div>
      <div className="tl-life-row">
        <div className="tl-chapters" role="group" aria-label="The lifecycle of a note" data-thread-e="">
          {CHAPTERS.map((c, i) => {
            const on = i === step;
            return (
              <button
                key={c.title}
                type="button"
                aria-pressed={on}
                aria-controls="tl-life-screen"
                className="tl-chapter"
                data-on={on ? "true" : "false"}
                onClick={() => goStep(i)}
                onMouseEnter={() => enter(i)}
                onMouseLeave={leave}
                onFocus={() => goStep(i)}
              >
                <span className="tl-chapter-n">0{i + 1}</span>
                <span className="tl-chapter-title">{c.title}</span>
                <span />
                <span className="tl-chapter-line">
                  <span>{c.line}</span>
                </span>
                <span className="tl-chapter-track" aria-hidden="true">
                  <span
                    className="tl-chapter-bar"
                    data-lbar=""
                    ref={(el) => {
                      bars.current[i] = el;
                    }}
                  />
                </span>
              </button>
            );
          })}
        </div>

        <div className="tl-window tl-life-window">
          <div className="tl-window-bar">
            <span className="tl-dot" />
            <span className="tl-dot" />
            <span className="tl-dot" />
            <span className="tl-window-crumb">{crumb}</span>
            <span className="tl-window-step">
              0{step + 1} / 0{CHAPTERS.length}
            </span>
          </div>
          <div className="tl-life-screen" id="tl-life-screen">
            {chapter.screen === "capture" ? <CaptureScreen key={`c${step}`} /> : null}
            {chapter.screen === "organize" ? <OrganizeScreen key={`o${step}`} /> : null}
            {chapter.screen === "nurture" && !half ? <ReviewScreen key={`r${step}`} /> : null}
            {chapter.screen === "nurture" && half ? (
              <SpeedReaderScreen
                key={`s${step}`}
                bind={(part, el) => {
                  rsvp.current[part] = el;
                }}
              />
            ) : null}
            {chapter.screen === "grow" ? <GrowScreen key={`g${step}`} /> : null}
            {chapter.screen === "share" ? <ShareScreen key={`h${step}`} /> : null}
          </div>
        </div>
      </div>
      <div className="tl-footnote">Stored where you choose · Exports to Markdown · Open source</div>
    </div>
  );
}

const Avatar = ({ size = 24, className }: { size?: number; className?: string }) => (
  <Image src={tree} alt="" aria-hidden="true" width={size} height={size} className={className} style={{ objectFit: "contain" }} />
);

function CaptureScreen() {
  return (
    <div className="tl-scr tl-scr-capture">
      <div className="tl-scr-meta">
        <span className="tl-pill">Thinketh cobrowser</span>
        <span>hbr.org · 6 min read</span>
      </div>
      <div className="tl-scr-title" style={{ animationDelay: ".1s" }}>
        Why small teams win
      </div>
      <p className="tl-scr-body">
        Most companies split growth into slices: one team for ads, one for onboarding, one for retention.{" "}
        <span className="tl-hl">Small teams that own the whole funnel learn faster than large teams that own a slice.</span> They see the whole
        loop, so they fix the right thing first.
      </p>
      <div className="tl-toast">
        <Avatar />
        <div>
          <span className="tl-green tl-mono-sm">✓ Saved to today&apos;s page</span>
          <span className="tl-mono-xs">highlight, source and link kept</span>
        </div>
      </div>
    </div>
  );
}

function OrganizeScreen() {
  const backlinks: Array<[string, string]> = [
    ["What I want next", "today"],
    ["Weekly review · Jul 24", "3d"],
    ["case study — churn", "2w"],
    ["Maya Chen", "person"],
  ];
  return (
    <div className="tl-scr tl-scr-organize">
      <div className="tl-scr-col">
        <div className="tl-scr-title">Monday, July 27</div>
        <p className="tl-scr-text">
          That&apos;s exactly what happened at <span className="tl-coral">[[Harbor</span>
          <span className="tl-caret" />
        </p>
        <div className="tl-menu" style={{ animationDelay: ".6s" }}>
          <div className="tl-menu-item tl-menu-on">Harbor — retention project</div>
          <div className="tl-menu-item">case study — churn</div>
          <div className="tl-menu-item tl-mono-sm">+ new note “Harbor”</div>
        </div>
        <p className="tl-scr-text tl-muted tl-ink" style={{ animationDelay: "2.6s" }}>
          Ask <span className="tl-mention">@Maya Chen</span> about it before <span className="tl-date">Aug 3</span>
        </p>
      </div>
      <div className="tl-backlinks">
        <div className="tl-mono-label">What points here · 4</div>
        {backlinks.map(([title, when], i) => (
          <div key={title} className="tl-backlink" style={{ animationDelay: `${1.5 + i * 0.2}s` }}>
            <span>{title}</span>
            <span className="tl-mono-xs">{when}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReviewScreen() {
  const grades: Array<[string, string]> = [
    ["Again", "1m"],
    ["Hard", "2d"],
    ["Good", "4d"],
    ["Easy", "9d"],
  ];
  return (
    <div className="tl-scr tl-scr-center">
      <div className="tl-mono-label">Review · 12 due today</div>
      <div className="tl-card">
        <p className="tl-card-q">
          Small teams that own the <span className="tl-blank" /> learn faster than large teams that own a slice.
        </p>
        <div className="tl-card-rule" />
        <div className="tl-card-a">whole funnel</div>
        <div className="tl-mono-xs" style={{ marginTop: 12 }}>
          from [[Jul 27]]
        </div>
      </div>
      <div className="tl-grades">
        {grades.map(([label, interval]) => (
          <span key={label} className="tl-grade" data-good={label === "Good" ? "true" : undefined}>
            {label}
            <span>{interval}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function SpeedReaderScreen({ bind }: { bind: (part: RsvpPart, el: HTMLElement | null) => void }) {
  return (
    <div className="tl-scr tl-scr-center">
      <div className="tl-mono-label">Speed reader · Why small teams win</div>
      <div className="tl-card tl-rsvp">
        <div className="tl-rsvp-stage">
          <span className="tl-rsvp-tick" style={{ top: 0 }} aria-hidden="true" />
          <span className="tl-rsvp-tick" style={{ bottom: 0 }} aria-hidden="true" />
          <span className="tl-rsvp-word">
            <span ref={(el) => bind("pre", el)} />
            <span ref={(el) => bind("pivot", el)} className="tl-red">
              M
            </span>
            <span ref={(el) => bind("post", el)}>ost</span>
          </span>
        </div>
        <div className="tl-rsvp-track">
          <div ref={(el) => bind("bar", el)} />
        </div>
        <div className="tl-rsvp-meta">
          <span>from cobrowser · hbr.org</span>
          <span>420 wpm</span>
        </div>
      </div>
      <div className="tl-grades">
        <span className="tl-grade">− 50</span>
        <span className="tl-grade" data-good="true">
          Pause
        </span>
        <span className="tl-grade">+ 50</span>
        <span className="tl-grade">Save highlight</span>
      </div>
    </div>
  );
}

function GrowScreen() {
  return (
    <div className="tl-scr tl-scr-grow">
      <div className="tl-models">
        <span className="tl-mono-label">Model</span>
        <span className="tl-chip tl-chip-on">Claude</span>
        <span className="tl-chip">ChatGPT</span>
        <span className="tl-chip">Gemini</span>
        <span className="tl-chip">Local</span>
      </div>
      <div className="tl-bubble">What do I actually believe about team size?</div>
      <div className="tl-reply">
        <Avatar size={26} className="tl-bob" />
        <div className="tl-reply-body">
          <div className="tl-typing" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <p className="tl-wipe">
            You keep coming back to ownership. In nine notes since March you argue that small teams owning the whole funnel learn faster. You wrote it
            again today, after the Harbor project.
          </p>
          <div className="tl-sources">
            <span className="tl-mono-label">From your notes</span>
            <span className="tl-link-chip">[[Jul 27]]</span>
            <span className="tl-link-chip">[[Harbor — retention project]]</span>
            <span className="tl-link-chip">[[What I want next]]</span>
            <span className="tl-mono-xs">+6</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ShareScreen() {
  const people: Array<[string, string, string, string]> = [
    ["Y", "You", "Owner", "var(--th-cream)"],
    ["MC", "Maya Chen", "Can edit", "var(--th-green)"],
    ["SO", "Sam Ortiz", "Can comment", "var(--th-coral)"],
  ];
  return (
    <div className="tl-scr">
      <div className="tl-share-head">
        <span className="tl-share-title">Small teams, whole funnels</span>
        <span className="tl-live">
          <span className="tl-live-dot" />2 editing now
        </span>
      </div>
      <div className="tl-share-grid">
        <div className="tl-doc">
          <p>
            At Harbor, the team that fixed retention was the same team that ran acquisition. <span className="tl-hl-green">They saw the whole loop</span>
            <span className="tl-cursor">
              <span>Maya</span>
            </span>
            , so they fixed the right thing first.
          </p>
          <div className="tl-comment">
            <span className="tl-green tl-mono-xs">Maya Chen · comment</span>
            <span>Worth adding the churn numbers from Q2 here?</span>
            <span className="tl-mono-xs">Reply · Resolve</span>
          </div>
        </div>
        <div className="tl-share-panel">
          <div className="tl-share-row" style={{ animationDelay: ".5s" }}>
            <span className="tl-mono-label">People</span>
            {people.map(([initials, name, role, bg]) => (
              <div key={name} className="tl-person">
                <span className="tl-avatar" style={{ background: bg }}>
                  {initials}
                </span>
                <span className="tl-person-name">{name}</span>
                <span className="tl-mono-xs">{role}</span>
              </div>
            ))}
            <span className="tl-mono-xs tl-coral">+ Invite by email or link</span>
          </div>
          <div className="tl-share-row" style={{ animationDelay: ".75s" }}>
            <span className="tl-mono-label">Publish</span>
            <div className="tl-publish">
              <span className="tl-mono-sm">yourname.thinketh.is/next</span>
              <span className="tl-toggle">
                <span />
              </span>
            </div>
          </div>
          <div className="tl-share-row" style={{ animationDelay: "1s" }}>
            <span className="tl-mono-label">Charter</span>
            <span className="tl-person-name">Share “Weekly job review” as a template</span>
          </div>
          <div className="tl-share-row" style={{ animationDelay: "1.25s" }}>
            <span className="tl-mono-label">Export</span>
            <div className="tl-exports">
              <span className="tl-export tl-export-on">Markdown</span>
              <span className="tl-export">PDF</span>
              <span className="tl-export">Word</span>
              <span className="tl-export">Google Docs</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
