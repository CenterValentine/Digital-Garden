"use client";

/**
 * OrchardPage — "/hobby", the "My Garden" page: the half-moon orchard out
 * back. The home carousel's "See my garden" CTA (public/garden/m44-home.js)
 * lands here, so the intro picks up that slide's line about why.
 *
 * Built on the About page's design language (hero, drop-cap intro, `.sec`
 * chapters with hand-written margin notes, vine dividers). Every plant, count
 * and harvest window comes from orchard/orchard-data.ts, which is transcribed
 * from the planting chart. Photo slots show their shot brief until a photo is
 * added there (see the PHOTOS note at the top of that file).
 *
 * Client component for the same reason as AboutPage, and because the map is
 * interactive.
 */

import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import { PersonalHeader } from "./PersonalHeader";
import { VineDivider } from "./VineDivider";
import { HalfMoonDiagram } from "./orchard/HalfMoonDiagram";
import { HarvestCalendar } from "./orchard/HarvestCalendar";
import { OrchardMap } from "./orchard/OrchardMap";
import { OrchardPhoto } from "./orchard/OrchardPhoto";
import {
  BERM_FACING,
  FEATURED_TREES,
  FIELD_GUIDE,
  ORCHARD_STATS,
  ROLE_INFO,
  basinsWith,
  roleTally,
} from "./orchard/orchard-data";
import "./personal-pages.css";
import "./orchard/orchard.css";

const ROLES = roleTally();
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

function Chapter({
  kicker,
  title,
  note,
  children,
}: {
  kicker: string;
  title: ReactNode;
  note?: string;
  children: ReactNode;
}) {
  return (
    <div className="sec">
      <div className="sec-content">
        <span className="sec-kicker">{kicker}</span>
        <h2>{title}</h2>
        {children}
      </div>
      {note && (
        <aside className="sec-note" aria-hidden="true">
          <span className="note-text">
            {note.split("\n").map((line, i) => (
              <Fragment key={i}>
                {i > 0 && <br />}
                {line}
              </Fragment>
            ))}
          </span>
        </aside>
      )}
    </div>
  );
}

export function OrchardPage() {
  return (
    <div className="personal-home public-route personal-page orchard-page">
      <PersonalHeader crumb="my garden" />

      <header className="hero">
        <span className="hero-tag">davidvalentine.org / my garden</span>
        <h1 className="hero-name">
          The Half-Moon
          <br />
          Orchard<span className="dot">.</span>
        </h1>
        <p className="hero-sub">
          <span>{ORCHARD_STATS.basins} basins</span>
          <span className="sep">·</span>
          <span>{ORCHARD_STATS.companions} companion species</span>
          <span className="sep">·</span>
          <span>Mostly native</span>
          <span className="sep">·</span>
          <span>Desert Southwest</span>
        </p>
      </header>

      <div className="prose-wrap">
        <OrchardPhoto id="hero" className="orc-hero-photo" />

        <p className="intro-p">
          Out back, the orchard is a grid of round, sunken basins, each with a
          crescent of soil heaped along one side. Every basin holds a tree
          and <b>the plants that look after it.</b>
        </p>
        <p className="intro-body">
          Most of those plants are native: bunchgrasses, penstemons, milkweeds
          and buckwheats that already know how to live on very little rain. The
          fruit trees are the guests. The natives are the infrastructure.
        </p>
        <p className="intro-body">
          It started as a resolve to eat healthier, cheaper food. It turned
          into the challenge itself: gardening in a harsh desert, where water
          is scarce and the heat is intense.
        </p>

        {/* ── 01 Earthworks ── */}
        <VineDivider marginTop={52} />
        <section className="orc-chapter">
          <Chapter
            kicker="01 · Earthworks"
            title={<>Half-moons that <em>hold the rain.</em></>}
            note={"dig low,\npile it west,\nmulch once a year"}
          >
            <p>
              Each tree sits in a <b>half-moon</b>, also called a demi-lune: a
              round basin dug a little below grade, with the soil that came out
              heaped into a crescent berm along one side. Desert rain lands hard
              and runs off fast. The basin stops it and gives it time to soak in
              where the roots are.
            </p>
            <p>{BERM_FACING}</p>
            <p>
              Once a year every basin gets a fresh layer of <b>mulch</b>. The
              bowl keeps it from blowing away, and the soil under it stays cool
              and damp longer between waterings. That makes two habitats per
              basin: a richer, wetter bowl for the guild, and a dry, lean berm
              crown for the natives.
            </p>
          </Chapter>
          <figure className="orc-figure">
            <HalfMoonDiagram />
            <figcaption>
              One basin, from above and in section. Drip lines water the trees;
              the half-moon catches the rain, and the berm throws the
              afternoon shade.
            </figcaption>
          </figure>
          <div className="orc-photo-pair">
            <OrchardPhoto id="basin-rain" />
            <OrchardPhoto id="berm-crown" />
          </div>
        </section>

        {/* ── 02 Guilds ── */}
        <VineDivider />
        <section className="orc-chapter">
          <Chapter
            kicker="02 · Guilds"
            title={<>Every tree gets a <em>crew.</em></>}
            note={"the tree is the anchor —\nthe crew does the work"}
          >
            <p>
              We plant in <b>guilds</b>: the permaculture idea (Toby
              Hemenway&apos;s <em>Gaia&apos;s Garden</em> is the standard
              text) that a fruit tree does better with neighbors that each do a
              job. One makes mulch, one fixes nitrogen, one feeds the beneficial
              insects, one confuses the pests.
            </p>
            <p>
              Our planting chart records a role for the guild plants in every
              basin. Here is how those roles add up across the orchard.
            </p>
          </Chapter>
          <ul className="orc-roles">
            {ROLES.map((r) => (
              <li key={r.role} className="orc-role">
                <span className="orc-role-n">{r.count}</span>
                <span className="orc-role-label">{ROLE_INFO[r.role].label}</span>
                <p>{ROLE_INFO[r.role].blurb}</p>
                <span className="orc-role-eg">{r.examples.join(" · ")}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* ── 03 The map ── */}
        <VineDivider />
        <section className="orc-chapter">
          <Chapter
            kicker="03 · The map"
            title={<>Fruit rows, <em>mesquite</em> rows.</>}
            note={"tap a basin ↓"}
          >
            <p>
              The chart is a staggered grid. From row 2 down, fruit rows and
              mesquite rows alternate, offset so that each fruit tree sits on a
              diagonal from a mesquite. The mesquites are the support trees:
              desert legumes that fix nitrogen, cast a light, filtered shade and
              root deep.
            </p>
            <p>
              {ORCHARD_STATS.mesquites} basins were planted with mesquite:
              Maverick (a thornless honey mesquite), western honey, velvet and
              screwbean. Botanists split up the old genus <em>Prosopis</em> in
              2022, so the honey and velvet mesquites are now{" "}
              <em>Neltuma</em> and the screwbeans <em>Strombocarpa</em>.
            </p>
          </Chapter>
          <OrchardMap />
          <OrchardPhoto id="mesquite-row" className="orc-after-map" />
        </section>

        {/* ── 04 The trees ── */}
        <VineDivider />
        <section className="orc-chapter">
          <Chapter
            kicker="04 · The trees"
            title={<>The ones people <em>ask about.</em></>}
            note={"built for long,\ndry summers"}
          >
            <p>
              Goji, figs, mulberries, Asian pears, pistachios, grapes,
              cottonwoods and wild sunflowers. Several of these come from
              Central Asia and the Mediterranean, places with long, hot, dry
              summers, and so far they&apos;ve done better here than most of the
              stone fruit.
            </p>
          </Chapter>
          <div className="orc-plates">
            {FEATURED_TREES.map((t, i) => (
              <article key={t.common} className={`orc-plate${i % 2 ? " is-flip" : ""}`}>
                <OrchardPhoto id={t.photo} />
                <div className="orc-plate-body">
                  <span className="orc-plate-no">Plate {ROMAN[i]}</span>
                  <h3>{t.common}</h3>
                  <span className="orc-binomial">{t.binomial}</span>
                  <span className="orc-family">{t.family}</span>
                  <p className="orc-plate-where">{t.inOrchard}</p>
                  <p className="orc-plate-note">{t.note}</p>
                  <span className="orc-plate-season">{t.season}</span>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* ── 05 The understory ── */}
        <VineDivider />
        <section className="orc-chapter">
          <Chapter
            kicker="05 · The understory"
            title={<>The plants that do <em>the work.</em></>}
            note={"evergreens carry\nthe winter"}
          >
            <p>
              A field guide to the companions that turn up again and again on
              the chart. The count on each card is how many basins it grows in.
            </p>
          </Chapter>
          {FIELD_GUIDE.map((group) => (
            <div key={group.key} className="orc-guide-group">
              <div className="cv-sec-head">
                <span className="csh-k">{group.label}</span>
                <span className="csh-ct">{group.plants.length} plants</span>
              </div>
              <p className="orc-guide-intro">{group.intro}</p>
              <ul className="orc-guide">
                {group.plants.map((p) => (
                  <li key={p.common} className="orc-specimen">
                    <OrchardPhoto id={p.photo} />
                    <h4>{p.common}</h4>
                    <span className="orc-binomial">{p.binomial}</span>
                    <span className="orc-family">
                      {p.family}
                      {p.evergreen && " · evergreen"}
                    </span>
                    <p>{p.note}</p>
                    <span className="orc-specimen-foot">
                      <span>{p.where ?? `In ${basinsWith(p.matches)} basins`}</span>
                      {p.role && <span className="orc-chip">{ROLE_INFO[p.role].short}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        {/* ── 06 The year ── */}
        <VineDivider />
        <section className="orc-chapter">
          <Chapter
            kicker="06 · The year"
            title={<>What ripens <em>when.</em></>}
            note={"straight off\nthe planting chart"}
          >
            <p>
              Harvest windows from the chart&apos;s seasonal calendar, in
              half-month steps. The highlighted rows are the trees above. And
              once a year, whatever else is happening, every basin gets its
              mulch.
            </p>
          </Chapter>
          <HarvestCalendar />
          <OrchardPhoto id="mulching" className="orc-after-cal" />
        </section>

        <div className="ab-ctas">
          <Link className="ab-cta pri" href="/blog">
            Browse field notes →
          </Link>
          <Link className="ab-cta sec" href="/about">
            About me
          </Link>
        </div>
      </div>

      <footer className="ab-foot">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- intentional full page load: the garden home is a global vanilla-JS engine (see PersonalHeader). */}
        <a href="/">Back to the garden</a>
        <span className="sep">·</span>
        <Link href="/blog">Field notes</Link>
        <span className="sep">·</span>
        <Link href="/about">About</Link>
      </footer>
    </div>
  );
}
