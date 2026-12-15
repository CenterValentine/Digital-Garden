import { ThinkethShell, PageFinale } from "@/components/platform/ThinkethShell";
import { CycleWord } from "@/components/platform/CycleWord";
import { GITHUB_URL } from "@/components/platform/links";
import { platformMetadata } from "@/lib/domain/platform/metadata";
import "./about.css";

export const metadata = platformMetadata({
  title: "How it works",
  description:
    "A note isn't a document. It's a living part of you. How Thinketh nurtures ideas in four ways — plan, sow, grow, harvest — and why it exists.",
  path: "/about",
});

const WAYS = [
  {
    label: (
      <>
        I · Plan<span className="th-about-slash">/</span>
        <span className="th-about-t">t</span>
      </>
    ),
    title: "Plan to Plan/t",
    body: ["Weeds grow, unless ideas sow. All life starts with a plan. Thinketh grows with the same intention and direction you plan."],
  },
  {
    label: "II · Sow",
    title: "Plant in good soil.",
    body: [
      "If you like peaches, don't wait for a peach tree to start growing. Seeds are everywhere yet we are all hungry. Thinketh reduces the friction of thought before it's gone. Every line and every precept is one click or command away from capture.",
    ],
  },
  {
    label: "III · Grow/Tend",
    title: "Root and Branch",
    body: [
      "Notes you never revisit aren't knowledge, they're storage. The assistant brings ideas back at the right moment — and turns the ones worth keeping into memory.",
      "Ideas take root with interest (moisture) and stretch and divide with truth (sunlight). Organize your ideas, link them to each other.",
    ],
  },
  {
    label: "IV · Harvest",
    title: "Share what grew",
    body: [
      "A garden is meant to be seen. Publish any note as a finished page on your own domain — and keep every file and key in your own hands.",
    ],
  },
] as const;

const PRINCIPLES = [
  { name: "Your thinking leads", line: "AI works from your notes, with you, not instead of you. Thinketh knows which ideas are yours, so AI helps fill the gaps." },
  { name: "You own it", line: "Open source under the MIT license. Host it yourself, or bring your own database, storage and AI account." },
  { name: "Any intelligence", line: "No lock-in to one model or company. Choose a model per task and switch any time." },
  { name: "Ideas come back", line: "Links, flashcards and the assistant return notes to you when they matter." },
];

export default function AboutPage() {
  return (
    <ThinkethShell current="about">
      <section className="th-header th-about-header">
        <div className="th-eyebrow">About</div>
        <h1 className="th-h1">
          A note isn&apos;t a document.
          <br />
          <span className="th-italic th-about-cycle">
            It&apos;s a living part of <CycleWord words={["you.", "your vision.", "your team."]} />
          </span>
        </h1>
        <p className="th-lede">Every living thing needs nourishment. Thinketh nurtures it in 4 ways:</p>
      </section>

      <section id="garden" className="th-section">
        <div className="th-wrap th-about-ways">
          {WAYS.map((way) => (
            <div key={way.title} className="th-row th-ruled" data-reveal>
              <div className="th-row-label th-red">{way.label}</div>
              <div className="th-row-body">
                <h3 className="th-h2 th-about-way-title">{way.title}</h3>
                {way.body.map((paragraph) => (
                  <p key={paragraph} className="th-body th-about-way-body">
                    {paragraph}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section id="why" className="th-section th-about-why">
        <div className="th-wrap th-row">
          <div className="th-row-label">Why it exists</div>
          <div className="th-row-body th-about-stack">
            <h2 className="th-h2">
              Notes became storage. <span className="th-italic">AI lived in another window.</span>
            </h2>
            <p className="th-body">
              Most notes apps are good at keeping things and poor at giving them back. What you read, wrote and learned
              sat in folders, and the AI you spoke to every day couldn&apos;t see any of it.
            </p>
            <p className="th-body">
              Thinketh began as one person&apos;s working environment. David Valentine built it to keep his notes,
              research and published site in one place, and to let AI work from that material rather than beside it.
              He still uses it every day, including the routines that run his own job search.
            </p>
            <div className="th-about-principles">
              {PRINCIPLES.map((p) => (
                <div key={p.name} className="th-about-principle">
                  <span className="th-about-principle-name">{p.name}</span>
                  <span className="th-about-principle-line">{p.line}</span>
                </div>
              ))}
            </div>
            <p className="th-about-credit">
              Built by <a href="https://davidvalentine.org">David Valentine</a> · <a href={GITHUB_URL}>Source on GitHub</a>
            </p>
          </div>
        </div>
      </section>

      <section className="th-section th-about-name">
        <div className="th-wrap th-row">
          <div className="th-row-label">The name</div>
          <div className="th-row-body">
            <p className="th-about-quote">“As a man thinketh in his heart, so is he.”</p>
            <p className="th-body">
              Thinketh takes its name from James Allen&apos;s 1903 essay <i>As a Man Thinketh</i>, which compares the
              mind to a garden: tended or neglected, it grows either way.
            </p>
          </div>
        </div>
      </section>

      <PageFinale secondary={{ label: "Write to us →", href: "/contact" }} />
    </ThinkethShell>
  );
}
