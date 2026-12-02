import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, Backtest, Dataset, Dict, Meta, Spec, Strategy } from "./api";

export type Page =
  | "overview" | "builder" | "backtester" | "chart" | "replay" | "montecarlo" | "stats"
  | "compare" | "optimize" | "regimes" | "portfolio" | "forward" | "data" | "reports";

interface Toast { id: number; text: string; tone: "ok" | "err" }

interface Store {
  meta: Meta | null;
  datasets: Dataset[]; strategies: Strategy[]; backtests: Backtest[];
  refresh: (what?: ("datasets" | "strategies" | "backtests")[]) => Promise<void>;
  page: Page; go: (p: Page, params?: Dict) => void; params: Dict;
  activeDataset: string | null; setActiveDataset: (id: string | null) => void;
  activeBacktest: string | null; setActiveBacktest: (id: string | null) => void;
  bundle: Dict | null; bundleLoading: boolean; reloadBundle: () => void;
  draft: { strategyId: string | null; spec: Spec } | null; setDraft: (d: { strategyId: string | null; spec: Spec } | null) => void;
  toast: (text: string, tone?: "ok" | "err") => void; toasts: Toast[];
}

const Ctx = createContext<Store>(null as any);
export const useStore = () => useContext(Ctx);

const readHash = (): { page: Page; params: Dict } => {
  const h = window.location.hash.replace(/^#\/?/, "");
  const [p, q] = h.split("?");
  const params: Dict = {};
  new URLSearchParams(q || "").forEach((v, k) => (params[k] = v));
  return { page: ((p || "overview") as Page), params };
};

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [backtests, setBacktests] = useState<Backtest[]>([]);
  const [{ page, params }, setRoute] = useState(readHash());
  const [activeDataset, setActiveDatasetS] = useState<string | null>(localStorage.getItem("ql.ds"));
  const [activeBacktest, setActiveBacktestS] = useState<string | null>(localStorage.getItem("ql.bt"));
  const [bundle, setBundle] = useState<Dict | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);
  const [bundleNonce, setNonce] = useState(0);
  const [draft, setDraft] = useState<{ strategyId: string | null; spec: Spec } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toast = useCallback((text: string, tone: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "err" ? 7000 : 3500);
  }, []);

  const refresh = useCallback(async (what?: ("datasets" | "strategies" | "backtests")[]) => {
    const w = what || ["datasets", "strategies", "backtests"];
    await Promise.all([
      w.includes("datasets") && api.datasets().then(setDatasets),
      w.includes("strategies") && api.strategies().then(setStrategies),
      w.includes("backtests") && api.backtests().then(setBacktests),
    ]);
  }, []);

  useEffect(() => {
    api.meta().then(setMeta).catch((e) => toast(`Backend unreachable: ${e.message}`, "err"));
    refresh().catch(() => {});
    const onHash = () => setRoute(readHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [refresh, toast]);

  const go = useCallback((p: Page, prm?: Dict) => {
    const q = prm ? "?" + new URLSearchParams(prm as Record<string, string>).toString() : "";
    window.location.hash = `/${p}${q}`;
  }, []);

  const setActiveDataset = (id: string | null) => { setActiveDatasetS(id); id ? localStorage.setItem("ql.ds", id) : localStorage.removeItem("ql.ds"); };
  const setActiveBacktest = (id: string | null) => { setActiveBacktestS(id); id ? localStorage.setItem("ql.bt", id) : localStorage.removeItem("ql.bt"); };

  // keep active selections valid
  useEffect(() => {
    if (activeBacktest && backtests.length && !backtests.find((b) => b.id === activeBacktest)) setActiveBacktest(backtests[0]?.id ?? null);
    if (!activeBacktest && backtests.length) setActiveBacktest(backtests[0].id);
  }, [backtests]); // eslint-disable-line
  useEffect(() => {
    if (activeDataset && datasets.length && !datasets.find((d) => d.id === activeDataset)) setActiveDataset(datasets[0]?.id ?? null);
    if (!activeDataset && datasets.length) setActiveDataset(datasets[0].id);
  }, [datasets]); // eslint-disable-line

  useEffect(() => {
    if (!activeBacktest) { setBundle(null); return; }
    let live = true;
    setBundleLoading(true);
    api.backtest(activeBacktest).then((b) => live && setBundle(b)).catch(() => live && setBundle(null)).finally(() => live && setBundleLoading(false));
    return () => { live = false; };
  }, [activeBacktest, bundleNonce]);

  const value = useMemo<Store>(() => ({
    meta, datasets, strategies, backtests, refresh, page, go, params, activeDataset, setActiveDataset, activeBacktest, setActiveBacktest,
    bundle, bundleLoading, reloadBundle: () => setNonce((n) => n + 1), draft, setDraft, toast, toasts,
  }), [meta, datasets, strategies, backtests, refresh, page, go, params, activeDataset, activeBacktest, bundle, bundleLoading, draft, toast, toasts]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
