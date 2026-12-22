import { ArrowRight, Check } from "lucide-react";
import type { Metadata } from "next";
import { ScrollScene } from "@/components/site/Cinematic";
import { HomePricing } from "@/components/site/HomeSections";
import { Mark } from "@/components/site/Mark";
import { CtaLink } from "@/components/site/CtaLink";
import { Faq } from "@/components/site/Faq";
import { FlyThrough } from "@/components/site/FlyThrough";
import { display } from "@/components/site/displayFont";
import { MatrixxSection } from "@/components/site/HomeExtras";
import { MobileCta } from "@/components/site/MobileCta";
import { Magnetic, ScrollStory, type StoryStep } from "@/components/site/Interactive";
import { Reveal, SectionHeading } from "@/components/site/SiteChrome";
import { siteStats } from "@/lib/siteStats";

export const metadata: Metadata = {
  title: "Ledgr — Discipline over impulse",
  description: "The free trading journal for disciplined traders: log trades, see your real numbers, and let MatrixX AI review your trades and your week.",
};

/** Platforms whose CSV exports the importer reads (the same list the app's import screen gives). */
const IMPORTS = ["Tradovate", "NinjaTrader", "TradingView", "Interactive Brokers", "MetaTrader"];

const STORY: StoryStep[] = [
  { key: "log", kicker: "Log", title: "Capture the trade before the feeling fades.", body: "Quick Log saves the essentials in seconds. Add executions, partial exits, fees and screenshots when the session ends.", shot: "journal" },
  { key: "review", kicker: "Review", title: "See the whole picture, calmly.", body: "Your key numbers at a glance, a P&L curve, a calendar of every trading day and your LEDGR score — on one quiet screen.", shot: "dashboard" },
  { key: "understand", kicker: "Understand", title: "Patterns, only when they're real.", body: "Fourteen charts and fourteen pattern checks. When the sample is too small, Ledgr says so instead of inventing a story.", shot: "analytics" },
  { key: "reflect", kicker: "Reflect", title: "Measure the process, not just the result.", body: "Emotions, documented mistakes and a discipline score you can read line by line — never calculated from profit.", shot: "psychology" },
  { key: "share", kicker: "Share", title: "Show your work, on your terms.", body: "Recap cards and PDFs that hide amounts and account names unless you choose to include them.", shot: "reports" },
];



// The homepage is rebuilt at most once an hour, so the figures below stay current without a database call per visit.
export const revalidate = 3600;

/** Real totals from LEDGR's own records. If the server can't read them, the last figures typed in by hand are shown with their date. */
async function Proof() {
  const live = await siteStats();
  const s = live ?? { users: 31, joined30: 27, journals: 29, trades: null };
  const fmt = (n: number) => n.toLocaleString("en-US");
  const rows: [string, string][] = [[fmt(s.users), "traders signed up"], [fmt(s.joined30), "joined in the last 30 days"], [fmt(s.journals), "journals backed up to the cloud"]];
  if (s.trades && s.trades > 0) rows.push([fmt(s.trades), "trades logged"]);
  return (
    <section className="mx-auto max-w-[1200px] px-5 pb-20 pt-28 sm:px-8">
      <Reveal>
        <p className="text-center text-[12px] font-semibold uppercase tracking-[0.22em] text-ink/45">New, and growing</p>
        <dl className={`mx-auto mt-8 grid gap-10 text-center ${rows.length === 4 ? "max-w-5xl grid-cols-2 lg:grid-cols-4" : "max-w-4xl sm:grid-cols-3"}`}>
          {rows.map(([n, l]) => (
            <div key={l}>
              <dd className={`${display.className} text-[64px] font-black leading-none sm:text-[92px]`}>{n}</dd>
              <dt className="mt-3 text-[14.5px] text-ink/55">{l}</dt>
            </div>
          ))}
        </dl>
        <p className="mt-9 text-center text-[12.5px] text-ink/40">{live ? "From LEDGR\u2019s own records, refreshed every hour." : "From LEDGR\u2019s own records on 15 December 2026."}</p>
      </Reveal>
    </section>
  );
}

export default function LandingPage() {
  return (
    <>
      {/* ------------------------------------------------------------ Hero */}
      <FlyThrough />

      {/* one dark band from the film down through how it works */}
      <div className="site-dark bg-paper text-ink" data-dark-scene>
      {/* ------------------------------------------------ Cinematic scene */}
      <ScrollScene
        sequence={{ base: "/site/open/f", count: 75, until: 0.55, final: "/site/desk-night.webp" }}
        focus="50% 32%"
        lines={["Discipline is quiet.", "It shows up in the record.", "Write it down. Read it back. Do better."]}
        after={<p className="text-[17px] leading-relaxed text-ink/60">Most trading mistakes repeat because nobody wrote them down. Ledgr keeps the honest record — every entry, every emotion, every lesson — so the next session starts wiser than the last.</p>}
      />

      {/* --------------------------------------------------- Scroll story */}
      <section id="showcase" className="mx-auto max-w-[1200px] scroll-mt-20 px-5 pb-28 pt-28 sm:px-8">
        <Reveal><SectionHeading kicker="How Ledgr works" title={<>Five habits. One <Mark>honest</Mark> record.</>} sub="Scroll through the loop that turns a trading session into a lesson you keep." /></Reveal>
        <div className="mt-6"><ScrollStory steps={STORY} /></div>
      </section>

      {/* ------------------------------------------------------- Imports */}
      <section className="mx-auto max-w-[1200px] px-5 pb-28 sm:px-8">
        <Reveal className="rounded-[28px] border border-ink/10 px-6 py-12 text-center sm:px-12">
          <p className="text-[12px] font-semibold uppercase tracking-[0.22em] text-ink/45">Already trading somewhere?</p>
          <h3 className={`${display.className} lux mx-auto mt-4 max-w-2xl text-[34px] font-black leading-[1.02] sm:text-[48px]`}>Bring your history with you.</h3>
          <ul className="mx-auto mt-9 flex max-w-4xl flex-wrap items-center justify-center gap-x-3 gap-y-3 text-[15px] font-medium text-ink/80 sm:text-[17px]">
            {IMPORTS.map((name) => <li key={name} className="rounded-full border border-ink/12 px-4 py-2">{name}</li>)}
          </ul>
          <p className="mx-auto mt-8 max-w-lg text-[14px] leading-relaxed text-ink/50">Import the trades or fills CSV your platform exports, or any broker&rsquo;s. Ledgr reads the file; it never connects to your broker or places orders.</p>
        </Reveal>
      </section>
      </div>

      {/* ------------------------------------------------------ MatrixX AI */}
      <section id="matrixx" className="scroll-mt-20 px-5 pt-28 sm:px-8">
        <div className="mx-auto max-w-[1240px]"><MatrixxSection /></div>
      </section>


      {/* ---------------------------------------------------------- Proof */}
      <Proof />

      {/* --------------------------------------------------------- Verse */}
      <section className="relative overflow-hidden border-y border-ink/10 px-5 py-32 sm:px-8">
        <div aria-hidden className="dot-grid dot-fade absolute inset-0 -z-10" />
        <Reveal className="mx-auto max-w-3xl text-center">
          <blockquote className="verse-text text-[30px] leading-snug text-ink sm:text-[44px]">Commit thy works unto the LORD, and thy thoughts shall be established.</blockquote>
          <p className="mt-7 text-[12px] font-semibold uppercase tracking-[0.2em] text-ink/50">Proverbs 16:3 · KJV</p>
          <p className="mx-auto mt-8 max-w-lg text-[15px] leading-relaxed text-ink/55">Every page in Ledgr carries a verse chosen for the work it holds — honesty in the journal, wisdom in analytics, patience in psychology. Quietly, never preachy.</p>
        </Reveal>
      </section>

      {/* ------------------------------------------------------- Pricing */}
      <section id="pricing" className="mx-auto max-w-[1200px] scroll-mt-20 px-5 py-28 sm:px-8">
        <Reveal><SectionHeading kicker="Pricing" title={<>Free. <Mark>Actually</Mark> free.</>} sub="Journaling is free: no card, no trial clock. Add creator tools and MatrixX AI with LEDGR+ whenever you want." /></Reveal>
        <Reveal delay={100} className="mt-12"><HomePricing /></Reveal>
      </section>

      {/* ----------------------------------------------------------- FAQ */}
      <section className="mx-auto max-w-3xl px-5 py-28 sm:px-8">
        <Reveal><SectionHeading center title="Questions, answered." /></Reveal>
        <Reveal delay={100} className="mt-12"><Faq /></Reveal>
      </section>

      {/* ----------------------------------------------------------- CTA */}
      <section className="px-5 pb-10 sm:px-8">
        <Reveal className="relative mx-auto max-w-[1200px] overflow-hidden rounded-[36px] bg-black px-8 pb-24 pt-[38%] text-center text-white sm:px-16 sm:pt-[25%]">
          {/* the film ends where it began: the journal, closed */}
          <img aria-hidden alt="" src="/site/fly/f000.webp" loading="lazy" className="absolute inset-x-0 top-0 w-full scale-[1.9] object-contain [mask-image:linear-gradient(to_bottom,black_60%,transparent_100%)] sm:top-[-20%] sm:scale-100" />
          <h2 className={`${display.className} lux relative mx-auto max-w-3xl text-[44px] font-black leading-[0.98] sm:text-[76px]`}>Start keeping an honest record.</h2>
          <p className="relative mx-auto mt-5 max-w-md text-[16px] text-white/60">Free journal. MatrixX AI when you want it. Ready in under a minute.</p>
          <Magnetic><CtaLink className="relative mt-10 inline-flex h-[52px] items-center gap-2 rounded-full bg-white px-8 text-[15px] font-medium text-black transition-transform hover:scale-[1.03]">Start your journal <ArrowRight size={16} /></CtaLink></Magnetic>
          <ul className="relative mt-8 flex flex-wrap justify-center gap-x-6 gap-y-2 text-[13.5px] text-white/60">
            {["No card to start", "Works in your browser", "Imports your Tradovate CSV"].map((x) => <li key={x} className="flex items-center gap-2"><Check size={15} className="text-white" />{x}</li>)}
          </ul>
        </Reveal>
      </section>

      <MobileCta />
    </>
  );
}
