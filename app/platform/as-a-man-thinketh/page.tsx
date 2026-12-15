import { ThinkethShell, PageFinale } from "@/components/platform/ThinkethShell";
import { platformMetadata } from "@/lib/domain/platform/metadata";
import "./book.css";

export const metadata = platformMetadata({
  title: "As a Man Thinketh",
  description: "Thinketh takes its name from James Allen's 1903 essay, which treats the mind as a garden. Its seven chapters, idea by idea.",
  path: "/as-a-man-thinketh",
});

interface Chapter {
  num: string;
  title: string;
  idea: string;
  quotes: readonly string[];
}

const CHAPTERS: readonly Chapter[] = [
  {
    num: "I",
    title: "Thought and Character",
    idea: "Character is the sum of a person’s thoughts. The mind is a garden: cultivated or neglected, it will bring forth something.",
    quotes: [
      "A man is literally what he thinks, his character being the complete sum of all his thoughts.",
      "A man’s mind may be likened to a garden, which may be intelligently cultivated or allowed to run wild.",
      "Mind is the Master-power that moulds and makes.",
    ],
  },
  {
    num: "II",
    title: "Effect of Thought on Circumstances",
    idea: "Outer circumstances grow out of inner thought. Change the thinking and the conditions follow.",
    quotes: [
      "The outer world of circumstance shapes itself to the inner world of thought.",
      "Men do not attract that which they want, but that which they are.",
      "Good thoughts and actions can never produce bad results.",
    ],
  },
  {
    num: "III",
    title: "Effect of Thought on Health and the Body",
    idea: "The body follows the mind. Clean, hopeful thinking supports health; fear and worry wear it down.",
    quotes: ["The body is the servant of the mind.", "Clean thoughts make clean habits."],
  },
  {
    num: "IV",
    title: "Thought and Purpose",
    idea: "Thought without purpose drifts. A clear aim gathers scattered thinking into force.",
    quotes: [
      "Until thought is linked with purpose there is no intelligent accomplishment.",
      "Thought allied fearlessly to purpose becomes creative force.",
    ],
  },
  {
    num: "V",
    title: "The Thought-Factor in Achievement",
    idea: "What a person achieves is the direct result of their own thoughts, and so is what they fail to achieve.",
    quotes: [
      "All that a man achieves and all that he fails to achieve is the direct result of his own thoughts.",
      "He who would accomplish little must sacrifice little; he who would achieve much must sacrifice much.",
    ],
  },
  {
    num: "VI",
    title: "Visions and Ideals",
    idea: "Every achievement begins as a vision held in the mind. Dreams are the first seeds of what is built.",
    quotes: [
      "Dream lofty dreams, and as you dream, so shall you become.",
      "Dreams are the seedlings of realities.",
      "The dreamers are the saviours of the world.",
    ],
  },
  {
    num: "VII",
    title: "Serenity",
    idea: "Calmness of mind is the result of long, patient self-control, and the measure of a person’s strength.",
    quotes: [
      "Calmness of mind is one of the beautiful jewels of wisdom.",
      "Self-control is strength; right thought is mastery; calmness is power.",
    ],
  },
];

export default function BookPage() {
  return (
    <ThinkethShell current="book">
      <section className="th-header th-book-header">
        <div className="th-book-kicker">· James Allen · As a Man Thinketh, 1903 ·</div>
        <h1 className="th-h1 th-book-title">
          “As a man thinketh in his heart, <span className="th-book-red">so is he.</span>”
        </h1>
        <p className="th-lede th-book-lede">
          Thinketh takes its name from James Allen&apos;s 1903 essay. Its seven chapters treat the mind as a garden
          that grows whatever is planted in it. These are its ideas, chapter by chapter.
        </p>
        <div className="th-book-rule" aria-hidden="true" />
      </section>

      <section className="th-section th-book-chapters">
        <div className="th-book-wrap">
          {CHAPTERS.map((ch) => (
            <div key={ch.num} className="th-row th-book-chapter" data-reveal>
              <div className="th-row-label th-red">{ch.num}</div>
              <div className="th-row-body th-book-body">
                <h2 className="th-h2">{ch.title}</h2>
                <p className="th-body">{ch.idea}</p>
                <div className="th-book-quotes">
                  {ch.quotes.map((q) => (
                    <p key={q} className="th-book-quote">
                      “{q}”
                    </p>
                  ))}
                </div>
              </div>
            </div>
          ))}
          <div className="th-book-end" />
        </div>
      </section>

      <PageFinale secondary={{ label: "About Thinketh →", href: "/about" }} />
    </ThinkethShell>
  );
}
