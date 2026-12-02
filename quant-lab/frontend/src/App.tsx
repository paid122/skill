import { useState } from "react";
import { Page, useStore } from "./store";
import { BacktestPicker } from "./components/ui";
import Overview from "./pages/Overview";
import Builder from "./pages/Builder";
import Backtester from "./pages/Backtester";
import ChartPage from "./pages/ChartPage";
import Replay from "./pages/Replay";
import MonteCarlo from "./pages/MonteCarlo";
import Stats from "./pages/Stats";
import Compare from "./pages/Compare";
import Optimize from "./pages/Optimize";
import Regimes from "./pages/Regimes";
import Portfolio from "./pages/Portfolio";
import Data from "./pages/Data";
import Reports from "./pages/Reports";
import Forward from "./pages/Forward";

const ICON: Record<string, string> = {
  overview: "M3 3h7v7H3zM14 3h7v4h-7zM14 11h7v10h-7zM3 14h7v7H3z",
  builder: "M4 6h10M4 12h16M4 18h7M17 4v4M14 10v4M14 16v4",
  backtester: "M5 3l14 9-14 9V3z",
  chart: "M7 4v16M7 8h-2v8h2M17 2v18M17 6h-2v6h2M12 7v10M12 10h-2v4h2",
  replay: "M4 12a8 8 0 1 0 3-6.2M4 4v4h4M11 9l5 3-5 3z",
  montecarlo: "M3 20c3-1 4-9 6-9s3 6 5 6 3-10 7-13M3 20c4-3 6-4 9-4s5 2 9 0",
  stats: "M4 20V10M9 20V4M14 20v-7M19 20v-11",
  compare: "M4 7h11l-3-3M20 17H9l3 3",
  optimize: "M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z",
  regimes: "M3 17l5-6 4 3 4-7 5 6M3 21h18",
  portfolio: "M12 3a9 9 0 1 0 9 9h-9z M14 2v8h8a8 8 0 0 0-8-8z",
  data: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  reports: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7",
  forward: "M12 3a9 9 0 1 0 9 9M12 7v5l3 2M17 3h4v4M21 3l-6 6",
};

const NAV: { id: Page; label: string; group: string }[] = [
  { id: "overview", label: "Overview", group: "Research" },
  { id: "builder", label: "Strategy Builder", group: "Research" },
  { id: "backtester", label: "Historical Backtester", group: "Research" },
  { id: "chart", label: "Interactive Chart", group: "Inspect" },
  { id: "replay", label: "Trade Replay", group: "Inspect" },
  { id: "stats", label: "Statistical Analysis", group: "Inspect" },
  { id: "montecarlo", label: "Monte Carlo", group: "Robustness" },
  { id: "compare", label: "Strategy Comparison", group: "Robustness" },
  { id: "optimize", label: "Parameter Optimization", group: "Robustness" },
  { id: "regimes", label: "Market Regimes", group: "Robustness" },
  { id: "portfolio", label: "Portfolio Analysis", group: "Robustness" },
  { id: "forward", label: "Forward Test", group: "Robustness" },
  { id: "data", label: "Data Management", group: "Workspace" },
  { id: "reports", label: "Research Reports", group: "Workspace" },
];

const PAGES: Record<Page, () => JSX.Element> = {
  overview: Overview, builder: Builder, backtester: Backtester, chart: ChartPage, replay: Replay, montecarlo: MonteCarlo,
  stats: Stats, compare: Compare, optimize: Optimize, regimes: Regimes, portfolio: Portfolio, forward: Forward, data: Data, reports: Reports,
};

export default function App() {
  const { page, go, activeBacktest, setActiveBacktest, toasts, meta, backtests } = useStore();
  const [collapsed, setCollapsed] = useState(localStorage.getItem("ql.collapsed") === "1");
  const [mobileOpen, setMobileOpen] = useState(false);
  const Cur = PAGES[page] || Overview;
  const groups = Array.from(new Set(NAV.map((n) => n.group)));
  const toggle = () => { setCollapsed(!collapsed); localStorage.setItem("ql.collapsed", collapsed ? "0" : "1"); };
  const current = NAV.find((n) => n.id === page);
  const showBtPicker = !["builder", "data", "compare", "portfolio", "overview", "forward"].includes(page);

  return (
    <div className="h-full flex">
      <aside className={`${collapsed ? "w-[52px]" : "w-[216px]"} ${mobileOpen ? "fixed inset-y-0 left-0 z-50 w-[216px]" : "hidden md:flex"} shrink-0 bg-white border-r border-line flex-col transition-[width]`}>
        <div className="h-11 flex items-center gap-2 px-3 border-b border-line">
          <svg width="22" height="22" viewBox="0 0 16 16" className="shrink-0"><rect width="16" height="16" rx="3" fill="black" /><path d="M3 11 L6 7 L9 9 L13 4" stroke="#DB2777" strokeWidth="2" fill="none" /></svg>
          {(!collapsed || mobileOpen) && <div className="font-semibold tracking-tight text-[14px]">Quant Lab</div>}
        </div>
        <nav className="flex-1 overflow-y-auto scroll-thin py-2">
          {groups.map((g) => (
            <div key={g} className="mb-2">
              {(!collapsed || mobileOpen) && <div className="px-3.5 pt-1 pb-1 text-2xs text-mute">{g}</div>}
              {NAV.filter((n) => n.group === g).map((n) => (
                <button key={n.id} title={n.label} onClick={() => { go(n.id); setMobileOpen(false); }}
                  className={`w-full flex items-center gap-2.5 px-3.5 py-[7px] text-left text-[12.5px] border-l-2 ${page === n.id ? "border-bull bg-bull-soft/50 text-ink font-medium" : "border-transparent text-sub hover:text-ink hover:bg-hair"}`}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" className="shrink-0"><path d={ICON[n.id]} /></svg>
                  {(!collapsed || mobileOpen) && <span className="truncate">{n.label}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="border-t border-line p-2 flex items-center justify-between">
          {(!collapsed || mobileOpen) && <span className="text-2xs text-mute num pl-1">engine {meta?.engine_version ?? "…"}</span>}
          <button className="p-1 rounded hover:bg-hair text-sub hidden md:block" onClick={toggle} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d={collapsed ? "M9 6l6 6-6 6" : "M15 6l-6 6 6 6"} /></svg>
          </button>
          {mobileOpen && <button className="p-1 text-sub md:hidden" onClick={() => setMobileOpen(false)}>Close</button>}
        </div>
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-11 shrink-0 bg-white border-b border-line flex items-center gap-3 px-4">
          <button className="md:hidden p-1 -ml-1" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
          <h1 className="font-semibold text-[14px] truncate">{current?.label}</h1>
          {showBtPicker && backtests.length > 0 && (
            <div className="ml-auto flex items-center gap-2 min-w-0">
              <span className="text-[11.5px] text-sub hidden lg:inline">Backtest</span>
              <BacktestPicker value={activeBacktest} onChange={setActiveBacktest} className="max-w-[min(520px,60vw)] text-[12px]" />
            </div>
          )}
        </header>
        <main className="flex-1 overflow-y-auto scroll-thin p-4">
          <Cur />
        </main>
      </div>
      <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm">
        {toasts.map((t) => (
          <div key={t.id} className={`px-3 py-2 rounded border shadow-sm text-[12.5px] bg-white ${t.tone === "err" ? "border-bear" : "border-ink"}`}>
            {t.tone === "err" && <b className="font-medium">Error · </b>}{t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
