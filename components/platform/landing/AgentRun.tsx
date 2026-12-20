"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import { usePrefersReducedMotion } from "../use-reduced-motion";
import { useHydrated, useSeenOnce } from "./use-seen";

const PROMPT = "Find growth-marketing roles posted this week that fit [my career objectives]. Best three.";
const ROLL_POOL = ["GPT-6.2", "Gemini 4", "Llama 4", "Mistral Large", "Grok 4.7", "DeepSeek V4", "Qwen 4", "Claude Opus 5.5"];
const ROLL_ORDER = ["GPT-6.2", "Gemini 4", "Llama 4", "Mistral Large", "Claude Opus 5.5"];
const ROLL_DELAYS = [55, 60, 70, 85, 105, 135, 180, 240];

const STEPS: Array<{ verb: string; rest: React.ReactNode; delay: number }> = [
  { verb: "read", rest: <>14 notes in <span className="tl-coral">[[career]]</span></>, delay: 3 },
  { verb: "searched", rest: "the web — 62 postings", delay: 3.4 },
  { verb: "matched", rest: "against your must-haves", delay: 3.8 },
  { verb: "drafted", rest: "3 intros in your voice", delay: 4.2 },
];

const ROLES: Array<{ title: string; fit: number; body: React.ReactNode; delay: number }> = [
  { title: "Growth Lead · Fieldnote", fit: 92, body: <>Remote, small team, owns the whole funnel — matches <span className="tl-coral">[[what I want next]]</span>.</>, delay: 5.8 },
  { title: "Lifecycle Marketing · Harbor", fit: 86, body: <>Wants the retention work from <span className="tl-coral">[[case study — churn]]</span>.</>, delay: 6.05 },
  { title: "Content Strategist · Mabel", fit: 79, body: "Lower pay, better people — flagged for you to judge.", delay: 6.3 },
];

/**
 * The built-in assistant's mock run: the prompt types itself, tool steps tick
 * in, three results land with fit bars, and the model pill "rolls" through
 * models like a slot machine before settling. Starts when 75% scrolled into
 * view; rendered in its finished state on the server and for reduced motion.
 */
export function AgentRun() {
  const reduced = usePrefersReducedMotion();
  const [ref, seen] = useSeenOnce<HTMLDivElement>(0.75);
  const hydrated = useHydrated();
  const [typed, setTyped] = useState(0);
  const [wroteDone, setWroteDone] = useState(false);
  const [model, setModel] = useState("Claude Opus 5.5");
  const [rollKey, setRollKey] = useState(0);

  // Server render, no JS and reduced motion all see the finished run; with
  // motion allowed it hides until seen, then plays.
  const phase: "final" | "idle" | "run" = !hydrated || reduced ? "final" : seen ? "run" : "idle";
  const shownChars = phase === "final" ? PROMPT.length : typed;
  const wrote = phase === "final" || wroteDone;

  useEffect(() => {
    if (reduced || !seen) return;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    let roller: ReturnType<typeof setInterval> | undefined;

    let i = 0;
    const typer = setInterval(() => {
      i += 1;
      setTyped(i);
      if (i >= PROMPT.length) clearInterval(typer);
    }, 26);
    timers.push(setTimeout(() => setWroteDone(true), 5400));

    const roll = (to: string) => {
      let t = 0;
      ROLL_DELAYS.forEach((d, k) => {
        t += d;
        const name = k === ROLL_DELAYS.length - 1 ? to : ROLL_POOL[Math.floor(Math.random() * ROLL_POOL.length)];
        timers.push(
          setTimeout(() => {
            setModel(name);
            setRollKey((n) => n + 1);
          }, t),
        );
      });
    };
    roll("Claude Opus 5.5");
    let mi = 0;
    timers.push(
      setTimeout(() => {
        roller = setInterval(() => roll(ROLL_ORDER[mi++ % ROLL_ORDER.length]), 7000);
      }, 7500),
    );
    return () => {
      clearInterval(typer);
      clearInterval(roller);
      timers.forEach(clearTimeout);
    };
  }, [reduced, seen]);

  const step = (delay: number) => ({ "data-step": "", style: { transitionDelay: `${delay}s` } as React.CSSProperties });

  return (
    <div className="tl-window tl-run" ref={ref} data-run={phase}>
      <div className="tl-window-bar">
        <span className="tl-dot" />
        <span className="tl-dot" />
        <span className="tl-dot" />
        <span className="tl-window-crumb">thinketh — my garden / job search / week of july 27</span>
        <span className="tl-model-pill" title="Model">
          <span className="tl-live-dot" />
          <span key={rollKey} className="tl-model-name">
            {model}
          </span>
        </span>
      </div>
      <div className="tl-scan" aria-hidden="true" />

      <div className="tl-run-body">
        <div className="tl-run-you">
          <div className="tl-mono-label">You</div>
          <div className="tl-bubble tl-bubble-wide">
            <span>{PROMPT.slice(0, shownChars)}</span>
            {shownChars < PROMPT.length ? <span className="tl-block-caret" aria-hidden="true" /> : null}
          </div>
        </div>

        <div className="tl-reply">
          <span {...step(2.8)}>
            <Image src={tree} alt="" aria-hidden="true" width={28} height={28} style={{ objectFit: "contain" }} />
          </span>
          <div className="tl-reply-body">
            <div className="tl-mono-label" {...step(2.8)}>
              Thinketh
            </div>
            <div className="tl-tools">
              {STEPS.map((s) => (
                <div key={s.verb} className="tl-tool" {...step(s.delay)}>
                  <span className="tl-green">✓</span>
                  <span className="tl-strong">{s.verb}</span> {s.rest}
                </div>
              ))}
              <div className="tl-tool" {...step(4.6)}>
                {wrote ? <span className="tl-green">✓</span> : <span className="tl-spin" aria-hidden="true" />}
                <span className="tl-strong">{wrote ? "wrote" : "writing"}</span> {wrote ? "to today's page" : "to today's page…"}
              </div>
            </div>

            <div className="tl-results">
              <div className="tl-results-head">
                <div className="tl-results-title" {...step(5.5)}>
                  Three roles worth a real letter
                </div>
                <div className="tl-mono-label tl-green" {...step(5.6)}>
                  saved · 3 new links
                </div>
              </div>
              {ROLES.map((r) => (
                <div key={r.title} className="tl-role" {...step(r.delay)}>
                  <div className="tl-role-head">
                    <span>{r.title}</span>
                    <span className="tl-green tl-mono-sm">{r.fit}% fit</span>
                  </div>
                  <p>{r.body}</p>
                  <div className="tl-fit" style={{ "--w": `${r.fit}%`, transitionDelay: `${r.delay + 0.3}s` } as React.CSSProperties} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="tl-run-foot" {...step(6.7)}>
        <div className="tl-pills">
          <span className="tl-pill-btn tl-pill-btn-on">↳ send the intros</span>
          <span className="tl-pill-btn">↳ run again monday</span>
        </div>
        <div className="tl-compose">
          <span>Reply, or ask for a follow-up…</span>
          <span className="tl-enter">↵</span>
        </div>
        <div className="tl-mono-xs">Close the tab. Come back tomorrow. The run keeps going and picks up where it left off.</div>
      </div>
    </div>
  );
}

/** "Don't slop" + "Supervise your intelligence.": AI text marks itself; an approval lands. */
export function SupervisedDemo() {
  const reduced = usePrefersReducedMotion();
  const [ref, seen] = useSeenOnce<HTMLDivElement>(0.72);
  const [tick, setTick] = useState(1);

  useEffect(() => {
    if (reduced || !seen) return;
    const timer = setInterval(() => setTick((k) => k + 1), 2600);
    return () => clearInterval(timer);
  }, [reduced, seen]);

  const odd = reduced || tick % 2 === 1;
  return (
    <div className="tl-supervise" ref={ref} data-reveal="">
      <div>
        <div className="tl-supervise-title">Don&apos;t slop</div>
        <p>Quickly see the difference between your own notes and AI&apos;s.</p>
        <div className="tl-supervise-sample">
          Call went well, they want a proposal. <span className="tl-ai" data-on={seen && odd ? "true" : "false"}>Three options drafted in [[proposals]].</span>
        </div>
      </div>
      <div>
        <div className="tl-supervise-title">Supervise your intelligence.</div>
        <p>Trust your own prompting, but verify sensitive outcomes by approving them.</p>
        <div className="tl-approve-row">
          <span>Send 3 intros?</span>
          <span className="tl-approve" data-state={!seen ? "idle" : odd ? "ask" : "done"}>
            {seen && !odd ? "Approved ✓" : "Approve"}
          </span>
        </div>
      </div>
    </div>
  );
}
