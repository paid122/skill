import { Bot, Brain, ChartNoAxesCombined, FileText, LayoutDashboard, NotebookPen, type LucideIcon } from "lucide-react";
import { computeStats, enrich, groupStats } from "@/lib/calc";
import { buildSampleState } from "@/lib/sample";
import { fmtMoney, fmtPct } from "@/lib/util";
import { Parallax } from "./SiteChrome";

/**
 * Two answers a journal gives you, shown straight under the hero.
 * Both are calculated from the simulated sample journal, and labelled as such.
 */
export function HeroInsights() {
  const list = enrich(buildSampleState().trades);
  const all = computeStats(list);
  const setups = groupStats(list, (x) => x.trade.setup).filter((g) => g.stats.closed >= 5);
  const best = [...setups].sort((a, b) => b.stats.net - a.stats.net)[0];
  const habits = groupStats(list, (x) => x.trade.mistakes).filter((g) => g.stats.closed >= 3);
  const worst = [...habits].sort((a, b) => a.stats.net - b.stats.net)[0];
  if (!best || !worst) return null;

  const card = "site-shadow rounded-[26px] border border-ink/10 bg-paper p-6 text-left sm:p-7";
  const row = (label: string, s: typeof best.stats, tone: string, icons: LucideIcon[]) => (
    <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-3">
      <span className="num rounded-full border border-ink/10 bg-paper-2 px-3 py-1 text-[15px] font-medium" style={{ color: tone }}>{fmtMoney(s.net, "USD", { sign: true })}</span>
      <span className="mr-auto text-[13.5px] text-ink/55">{label}</span>
      <span className="flex gap-2" aria-hidden>
        {icons.map((Icon, i) => (
          <span key={i} className="grid h-10 w-10 place-items-center rounded-[13px] bg-ink text-paper shadow-[inset_0_1px_0_rgba(255,255,255,.28),0_8px_14px_-8px_rgba(0,0,0,.7)]"><Icon size={18} strokeWidth={1.8} /></span>
        ))}
      </span>
    </div>
  );
  return (
    <div className="relative mx-auto mt-14 max-w-[980px] sm:mt-16">
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-0">
        <Parallax speed={0.06} className="relative sm:-mr-4 sm:z-10">
          <div className={card}>
            <p className="text-[13px] text-ink/50">Your best setup</p>
            <p className="mt-1.5 text-[22px] font-semibold tracking-tight">{best.key}</p>
            {row(`${fmtPct(best.stats.winRate, 0)} won over ${best.stats.closed} trades`, best.stats, "#1f8a57", [NotebookPen, LayoutDashboard, FileText])}
          </div>
          <span aria-hidden className="absolute left-[38%] top-full hidden h-20 w-px bg-ink/15 sm:block"><span className="absolute -left-[4px] -top-[5px] h-[9px] w-[9px] rounded-full border border-ink/30 bg-paper" /></span>
        </Parallax>
        <Parallax speed={-0.05} className="sm:-ml-4 sm:mt-14">
          <div className={card + " sm:pl-14"}>
            <p className="text-[13px] text-ink/50">Your costliest habit</p>
            <p className="mt-1.5 text-[22px] font-semibold tracking-tight">{worst.key}</p>
            {row(`${fmtPct(worst.stats.winRate, 0)} won over ${worst.stats.closed} trades`, worst.stats, "#c0392b", [ChartNoAxesCombined, Brain, Bot])}
          </div>
        </Parallax>
      </div>
      <p className="mt-5 text-center text-[12px] text-ink/40">From the simulated sample journal ({all.closed} closed trades). Yours will show your own.</p>
    </div>
  );
}
