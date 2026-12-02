// Thin typed client for the Quant Lab API.
export type Dict = Record<string, any>;

export interface Dataset {
  id: string; name: string; symbol: string; instrument: string; timeframe: string; source: string;
  rows: number; start: string; end: string; data_hash: string; quality: Dict; parent_id?: string; created_at: string;
}
export interface Strategy { id: string; name: string; description: string; spec: Spec; version: number; created_at: string; updated_at: string }
export interface Backtest {
  id: string; created_at: string; strategy_id?: string; strategy_name: string; strategy_version?: number; spec: Spec;
  dataset_id: string; dataset_name: string; data_hash: string; timeframe: string; execution: Dict;
  range_start: string; range_end: string; seed: number; summary: Dict; classification: string; notes?: string; engine_version: string;
}
export interface Operand { ref?: string; value?: number; expr?: string; shift?: number }
export interface Condition {
  type: "group" | "compare" | "flag" | "expr"; logic?: "AND" | "OR"; conditions?: Condition[]; negate?: boolean; enabled?: boolean;
  left?: Operand; op?: string; right?: Operand; ref?: string; expr?: string; within?: number; shift?: number;
}
export interface IndicatorInst { id: string; type: string; params: Dict; timeframe?: string | null }
export interface Spec {
  name: string; description?: string; mode: "rules" | "code"; direction: "long" | "short" | "both"; timeframe?: string | null;
  indicators: IndicatorInst[]; long_entry: Condition; short_entry: Condition; long_exit: Condition; short_exit: Condition;
  risk: Dict; sizing: Dict; code?: string;
}
export interface Meta {
  instruments: Record<string, Dict>; timeframes: string[]; indicators: IndicatorDef[]; expression_functions: string[];
  providers: Dict[]; objectives: Record<string, string>; metric_docs: Record<string, { label: string; formula: string; explain: string }>;
  sandbox: Dict; regime_defaults: Dict; engine_version: string;
}
export interface IndicatorDef {
  type: string; label: string; category: string; description: string; overlay: boolean; outputs: string[]; boolean_outputs: string[];
  params: { name: string; default: any; kind: string; choices?: string[]; min?: number; max?: number }[];
}

async function req<T = any>(method: string, url: string, body?: any): Promise<T> {
  const init: RequestInit = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as Dict)["Content-Type"] = "application/json"; }
  const r = await fetch(url, init);
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new Error((data && data.detail) || `${r.status} ${r.statusText}`);
  return data as T;
}

export const api = {
  meta: () => req<Meta>("GET", "/api/meta"),
  datasets: () => req<Dataset[]>("GET", "/api/datasets"),
  upload: (fd: FormData) => req<Dataset>("POST", "/api/datasets/upload", fd),
  fetchData: (b: Dict) => req<Dataset>("POST", "/api/datasets/fetch", b),
  resample: (id: string, timeframe: string) => req<Dataset>("POST", `/api/datasets/${id}/resample`, { timeframe }),
  deleteDataset: (id: string) => req("DELETE", `/api/datasets/${id}`),
  patchDataset: (id: string, b: Dict) => req("PATCH", `/api/datasets/${id}`, b),
  datasetSummary: (id: string) => req("GET", `/api/datasets/${id}/summary`),
  candles: (id: string, p: Dict) => req("GET", `/api/datasets/${id}/candles?` + new URLSearchParams(clean(p))),
  templates: () => req<Spec[]>("GET", "/api/templates"),
  strategies: () => req<Strategy[]>("GET", "/api/strategies"),
  createStrategy: (spec: Spec) => req<Strategy>("POST", "/api/strategies", { spec }),
  updateStrategy: (id: string, spec: Spec) => req<Strategy>("PUT", `/api/strategies/${id}`, { spec }),
  deleteStrategy: (id: string) => req("DELETE", `/api/strategies/${id}`),
  validate: (spec: Spec, dataset_id?: string) => req("POST", "/api/strategies/validate", { spec, dataset_id }),
  runBacktest: (b: Dict) => req("POST", "/api/backtests", b),
  backtests: () => req<Backtest[]>("GET", "/api/backtests"),
  backtest: (id: string) => req("GET", `/api/backtests/${id}`),
  patchBacktest: (id: string, b: Dict) => req("PATCH", `/api/backtests/${id}`, b),
  deleteBacktest: (id: string) => req("DELETE", `/api/backtests/${id}`),
  chart: (id: string, p: Dict) => req("GET", `/api/backtests/${id}/chart?` + new URLSearchParams(clean(p))),
  regimes: (id: string, config: Dict) => req("POST", `/api/backtests/${id}/regimes`, { config }),
  replay: (b: Dict) => req("POST", "/api/replay", b),
  montecarlo: (b: Dict) => req("POST", "/api/montecarlo", b),
  simulations: (backtest_id?: string) => req<Dict[]>("GET", "/api/simulations" + (backtest_id ? `?backtest_id=${backtest_id}` : "")),
  simulation: (id: string) => req("GET", `/api/simulations/${id}`),
  compare: (b: Dict) => req("POST", "/api/compare", b),
  optimize: (b: Dict) => req<{ job_id: string }>("POST", "/api/optimize", b),
  walkforward: (b: Dict) => req<{ job_id: string }>("POST", "/api/walkforward", b),
  job: (id: string) => req("GET", `/api/jobs/${id}`),
  optimizations: () => req<Dict[]>("GET", "/api/optimizations"),
  optimization: (id: string) => req("GET", `/api/optimizations/${id}`),
  portfolio: (b: Dict) => req("POST", "/api/portfolio", b),
  preview: (b: Dict) => req("POST", "/api/chart/preview", b),
  forwardTests: () => req<Dict[]>("GET", "/api/forwardtests"),
  forwardTest: (id: string) => req("GET", `/api/forwardtests/${id}`),
  createForward: (b: Dict) => req("POST", "/api/forwardtests", b),
  updateForward: (id: string) => req("POST", `/api/forwardtests/${id}/update`),
  forwardStatus: (id: string, status: string) => req("POST", `/api/forwardtests/${id}/status`, { status }),
  deleteForward: (id: string) => req("DELETE", `/api/forwardtests/${id}`),
};

function clean(p: Dict): Record<string, string> {
  const o: Record<string, string> = {};
  Object.entries(p).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") o[k] = String(v); });
  return o;
}

export async function pollJob(id: string, onProgress: (p: number) => void): Promise<Dict> {
  for (;;) {
    const j = await api.job(id);
    onProgress(j.progress ?? 0);
    if (j.status === "done") return j;
    if (j.status === "error") throw new Error(j.error || "Job failed");
    await new Promise((r) => setTimeout(r, 600));
  }
}

// ---------- formatting
export const fmt = (v: any, d = 2, suffix = "") => {
  if (v === null || v === undefined || v === "") return "—";
  if (v === "inf") return "∞";
  if (v === "-inf") return "−∞";
  if (typeof v !== "number" || !isFinite(v)) return String(v);
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) + suffix;
};
export const fmtInt = (v: any) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-US"));
export const signed = (v: any, d = 2, suffix = "") => (typeof v === "number" && v > 0 ? "+" : "") + fmt(v, d, suffix);
export const toneOf = (v: any) => (typeof v === "number" ? (v > 0 ? "text-bull" : v < 0 ? "text-bear" : "text-ink") : "text-ink");
export const shortTime = (s?: string) => (s ? s.replace("T", " ").slice(0, 16) : "—");
