/**
 * The thinketh.is landing (`/` on PLATFORM_DOMAIN), from
 * docs/design/thinketh-handoff/Thinketh Landing - Cinematic v3.dc.html.
 *
 * Server component: every section's copy renders as HTML, and only the parts
 * that move or respond are client islands (quote, lifecycle, ownership,
 * agent run, charter, catalog). Shipped with the handoff's defaults — the
 * "Ghosted" acronym and the "Lifecycle" product hero — and without the hidden
 * Sites section or the prototype's admin pricing pill (Admin → Thinketh).
 */
import Link from "next/link";
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import { getPricingMode } from "@/lib/domain/platform/pricing-mode";
import { ThinkethShell } from "../ThinkethShell";
import { BrandIcon } from "../BrandIcon";
import { ICON_CLAUDE, ICON_GEMINI, ICON_OLLAMA } from "../brand-icons";
import { GITHUB_URL, gardenCta } from "../links";
import { HeroQuote } from "./HeroQuote";
import { MoreModels } from "./MoreModels";
import { Lifecycle } from "./Lifecycle";
import { Ownership } from "./Ownership";
import { AgentRun, SupervisedDemo } from "./AgentRun";
import { CharterRun } from "./CharterRun";
import { Catalog } from "./Catalog";
import { Thread } from "./Thread";
import { CHARTER_EXAMPLE } from "./data";
import "./landing.css";

/** Deterministic "random" seeds for the finale, so server and client agree. */
const SEEDS = Array.from({ length: 22 }, (_, i) => {
  const r = (n: number) => {
    const v = Math.sin((i + 1) * 12.9898 + n * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const size = 1.5 + r(1) * 2.2;
  return {
    size,
    warm: r(2) < 0.6,
    left: 18 + r(3) * 64,
    bottom: r(4) * 18,
    rise: 260 + r(5) * 420,
    sway: (r(6) - 0.5) * 90,
    duration: 9 + r(7) * 8,
    delay: r(8) * 6,
  };
});

const PLATFORMS: Array<{ title: string; path: React.ReactNode }> = [
  {
    title: "Web app",
    path: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
      </>
    ),
  },
  {
    title: "Mac and Windows",
    path: (
      <>
        <rect x="3" y="4" width="18" height="12" rx="1.5" />
        <path d="M8 20h8M12 16v4" />
      </>
    ),
  },
  {
    title: "iPhone and Android",
    path: (
      <>
        <rect x="7" y="2.5" width="10" height="19" rx="2" />
        <path d="M11 18.5h2" />
      </>
    ),
  },
  {
    title: "Browser extension (web clipper)",
    path: (
      <path d="M9 4.5a2 2 0 1 1 4 0V6h4a1 1 0 0 1 1 1v4h-1.5a2 2 0 1 0 0 4H18v4a1 1 0 0 1-1 1h-4v-1.5a2 2 0 1 0-4 0V20H5a1 1 0 0 1-1-1v-4h1.5a2 2 0 1 0 0-4H4V7a1 1 0 0 1 1-1h4z" />
    ),
  },
];

export async function ThinkethLanding() {
  const mode = await getPricingMode();
  const cta = gardenCta(mode);

  return (
    <ThinkethShell current="home" pricingMode={mode}>
      <Thread />
      <div className="tl">
        {/* ── 1 · Hero ─────────────────────────────────────────────── */}
        <section className="tl-hero">
          <div className="tl-hero-grid">
            <figure className="tl-hero-fig">
              <Image src={tree} alt="The thinketh tree" priority sizes="(max-width: 600px) 72vw, 420px" className="tl-hero-tree" />
              <HeroQuote />
            </figure>
            <div className="tl-hero-copy">
              <h1 data-reveal="" className="tl-acr" aria-label="AI: Any Intelligence.">
                <span className="tl-acr-rule" aria-hidden="true" data-accent-line="" />
                <span className="tl-acr-word" aria-hidden="true">
                  <span className="tl-coral">A</span>
                  <span className="tl-acr-ghost" style={{ animationDelay: ".7s" }}>
                    ny
                  </span>
                </span>
                <span className="tl-acr-word" aria-hidden="true">
                  <span className="tl-coral">I</span>
                  <span className="tl-acr-ghost" style={{ animationDelay: "1s" }}>
                    ntelligence.
                  </span>
                </span>
              </h1>
              <p data-reveal="" className="tl-hero-lede">
                Your thinking still leads. Thinketh helps maintain your mind as a garden, and lets ChatGPT, Claude, Gemini or a local model work from it,
                with you, not instead of you.
              </p>
              <div data-reveal="" className="tl-hero-actions">
                <a href={cta.href} className="th-btn" data-thread-btn="">
                  {cta.label}
                </a>
                <a href="#assistant" className="tl-watch">
                  watch it work<span aria-hidden="true">↓</span>
                </a>
              </div>
              <div data-reveal="" className="tl-platforms">
                <span className="tl-platforms-label">Available on</span>
                {PLATFORMS.map((p) => (
                  <span key={p.title} title={p.title} className="tl-platform">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      {p.path}
                    </svg>
                    <span className="th-sr-only">{p.title}</span>
                  </span>
                ))}
                <span className="tl-platforms-sep" aria-hidden="true" />
                <a href="#connect" className="tl-ais" title="Works inside ChatGPT, Claude, Gemini or a local model, via MCP">
                  <span className="tl-ai-letter" title="ChatGPT" aria-hidden="true">
                    G
                  </span>
                  <BrandIcon icon={ICON_CLAUDE} size={15} />
                  <BrandIcon icon={ICON_GEMINI} size={15} />
                  <BrandIcon icon={ICON_OLLAMA} size={15} />
                  <span className="th-sr-only">Works inside ChatGPT, Claude, Gemini or a local model</span>
                </a>
                <MoreModels />
              </div>
            </div>
          </div>
          <div className="tl-scroll-hint" aria-hidden="true">
            <span>scroll ↓</span>
          </div>
        </section>

        {/* ── 2 · What it is ───────────────────────────────────────── */}
        <section id="what" className="tl-section tl-what">
          <div data-reveal="" className="tl-intro">
            <div className="th-eyebrow">
              <span data-thread-d="">What Thinketh is</span>
            </div>
            <h2 className="tl-h2">
              A notes app where <span className="th-italic">you grow</span>
              <br />
              from what <span className="th-italic">you do.</span>
            </h2>
            <p className="tl-intro-lede">
              You write and gather in one garden of connected notes. Any AI can work from it, and any note can become an answer, a flashcard, an
              automation or a public page. All of it stays yours.
            </p>
          </div>
          <div data-reveal="">
            <Lifecycle />
          </div>
        </section>

        {/* ── 3 · Ownership ────────────────────────────────────────── */}
        <section id="connect" className="tl-section tl-connect">
          <div className="tl-connect-inner">
            <div data-reveal="">
              <div className="th-eyebrow">Ownership</div>
              <h2 className="tl-h3">
                Where your garden lives is <span className="th-italic" data-thread-f="">
                  your call.
                </span>
              </h2>
            </div>
            <div data-reveal="">
              <Ownership />
            </div>
          </div>
        </section>

        {/* ── 3b · The assistant ───────────────────────────────────── */}
        <section id="assistant" className="tl-section tl-assistant">
          <div data-reveal="" className="tl-intro tl-intro-narrow">
            <div className="th-eyebrow">
              <span data-thread-g="">
                <span className="tl-strong">Scribe AI</span> · Your garden&apos;s assistant
              </span>
            </div>
            <h2 className="tl-h2">
              The Thinketh assistant, <span className="th-italic">right in the page.</span>
            </h2>
            <p className="tl-intro-lede">
              Prefer to stay in your notes? The built-in assistant reads your garden, searches the web and writes back to the page, using whichever model
              you choose.
            </p>
          </div>
          <AgentRun />
          <SupervisedDemo />
        </section>

        {/* ── 4 · Charters ─────────────────────────────────────────── */}
        <section id="charters" className="tl-section">
          <div className="tl-charters">
            <div data-reveal="">
              <div className="th-eyebrow">
                <span data-thread-i="">
                  <span className="tl-strong">Charters</span> · Multi-step AI prompts
                </span>
              </div>
              <h2 className="tl-h2 tl-h2-left">
                <span className="th-italic">Prompt</span> the pen.
                <br />
                Pen the prompts.
              </h2>
              <div className="tl-charters-copy">
                <p>A note that holds detailed instructions: plain-language steps, with a different model directed at each one.</p>
                <p>Save the routines you repeat, and share them so others can work the way you do.</p>
              </div>
              <div className="tl-mono-label" style={{ marginBottom: 10 }}>
                For example
              </div>
              <div className="tl-example">
                {CHARTER_EXAMPLE.map((s, i) => (
                  <div key={i} className="tl-example-row">
                    <span className="tl-mono-xs">0{i + 1}</span>
                    <span className="tl-example-step">
                      {s.step[0]}
                      {s.step[1] ? <span className="tl-coral">{s.step[1]}</span> : null}
                    </span>
                    <span className={s.chipQuiet ? "tl-mono-xs" : "tl-chip tl-chip-sm"}>{s.chip}</span>
                  </div>
                ))}
              </div>
              <p className="tl-charters-note">No setup screens or automation language. Just a note that Thinketh carries out.</p>
            </div>
            <CharterRun />
          </div>
        </section>

        {/* ── 7 · Everything inside ────────────────────────────────── */}
        <section id="contents" className="tl-section tl-contents">
          <div className="tl-contents-inner">
            <div data-reveal="" className="tl-intro">
              <div className="th-eyebrow">
                <span data-thread-k="">Everything inside</span>
              </div>
              <h2 className="tl-h2">The whole garden, plainly listed</h2>
              <div className="tl-contents-hint">Contents, in eight principles. Click to see more details.</div>
            </div>
            <Catalog />
          </div>
        </section>

        {/* ── 9 · Start ────────────────────────────────────────────── */}
        <section id="start" className="tl-start">
          <div className="tl-seeds" aria-hidden="true">
            {SEEDS.map((s, i) => (
              <span
                key={i}
                className="tl-seed"
                data-warm={s.warm ? "true" : "false"}
                style={
                  {
                    width: `${s.size}px`,
                    height: `${s.size}px`,
                    left: `${s.left}%`,
                    bottom: `${s.bottom}%`,
                    "--rise": `${-s.rise}px`,
                    "--sway": `${s.sway}px`,
                    animationDuration: `${s.duration}s`,
                    animationDelay: `${s.delay}s`,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
          <Image src={tree} alt="" aria-hidden="true" data-reveal="" className="tl-rise" sizes="(max-width: 780px) 110vw, 860px" />
          <div className="tl-start-inner">
            <div data-reveal="" className="tl-start-quote">
              “As a man thinketh in his heart, so is he.”
            </div>
            <h2 data-reveal="" className="tl-start-h2">
              Tend the garden
              <br />
              of your mind.
            </h2>
            <div data-reveal="" className="tl-start-actions">
              <a href={cta.href} className="th-btn tl-btn-lg" data-thread-btn2="">
                {cta.label}
              </a>
              <Link href="/sign-in" className="tl-quiet-link">
                I have an account →
              </Link>
            </div>
            <p data-reveal="" className="tl-start-note">
              {mode === "waitlist" ? "The garden opens a few plots at a time." : "Free to start, no card needed."} Or{" "}
              <a href={GITHUB_URL}>read the code</a> and run it yourself.
            </p>
          </div>
        </section>
      </div>
    </ThinkethShell>
  );
}
