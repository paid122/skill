import React, { useEffect, useRef, useState } from "react";
import { Backtest, fmt, toneOf } from "../api";
import { useStore } from "../store";

export function Panel({ title, actions, children, className = "", pad = true, sub }: {
  title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; pad?: boolean; sub?: React.ReactNode;
}) {
  return (
    <section className={`bg-panel border border-line rounded-md min-w-0 ${className}`}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-3.5 py-2 border-b border-line">
          <div className="min-w-0">
            <h3 className="font-medium text-[13px] truncate">{title}</h3>
            {sub && <div className="text-2xs text-mute">{sub}</div>}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">{actions}</div>
        </header>
      )}
      <div className={pad ? "p-3.5" : ""}>{children}</div>
    </section>
  );
}

export function Button({ children, onClick, kind = "default", disabled, small, type = "button", title, className = "" }: {
  children: React.ReactNode; onClick?: () => void; kind?: "default" | "primary" | "ghost" | "danger"; disabled?: boolean; small?: boolean;
  type?: "button" | "submit"; title?: string; className?: string;
}) {
  const base = "inline-flex items-center justify-center gap-1.5 rounded border font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap";
  const size = small ? "px-2 py-0.5 text-[11.5px]" : "px-3 py-1.5 text-[12.5px]";
  const k = {
    default: "bg-white border-line hover:border-ink",
    primary: "bg-ink text-white border-ink hover:bg-zinc-800",
    ghost: "bg-transparent border-transparent hover:bg-hair text-sub",
    danger: "bg-white border-line text-bear hover:border-bear",
  }[kind];
  return <button type={type} title={title} className={`${base} ${size} ${k} ${className}`} onClick={onClick} disabled={disabled}>{children}</button>;
}

export function Field({ label, children, hint, className = "" }: { label: string; children: React.ReactNode; hint?: string; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 min-w-0 ${className}`}>
      <span className="text-[11.5px] text-sub">{label}</span>
      {children}
      {hint && <span className="text-2xs text-mute">{hint}</span>}
    </label>
  );
}

export function Num({ value, onChange, step = "any", min, max, className = "", placeholder }: {
  value: any; onChange: (v: number | null) => void; step?: number | string; min?: number; max?: number; className?: string; placeholder?: string;
}) {
  const [s, setS] = useState(value ?? "");
  useEffect(() => setS(value ?? ""), [value]);
  return (
    <input className={`num w-full ${className}`} type="number" value={s} step={step} min={min} max={max} placeholder={placeholder}
      onChange={(e) => { setS(e.target.value); onChange(e.target.value === "" ? null : Number(e.target.value)); }} />
  );
}

export function Select<T extends string>({ value, onChange, options, className = "" }: {
  value: T | null | undefined; onChange: (v: T) => void; options: (T | { value: T; label: string })[]; className?: string;
}) {
  return (
    <select className={`w-full ${className}`} value={value ?? ""} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex gap-0.5 border-b border-line overflow-x-auto scroll-thin">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)}
          className={`px-3 py-1.5 text-[12.5px] -mb-px border-b-2 whitespace-nowrap ${value === t.id ? "border-ink text-ink font-medium" : "border-transparent text-sub hover:text-ink"}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sub text-[12px]">
      <span className="inline-block w-3.5 h-3.5 border-2 border-line border-t-bull rounded-full animate-spin" />
      {label}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="border border-dashed border-line rounded-md p-8 text-center bg-white/60">
      <div className="font-medium">{title}</div>
      {children && <div className="text-sub mt-1 max-w-lg mx-auto">{children}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return <div className="h-1.5 bg-hair rounded overflow-hidden"><div className="h-full bg-bull transition-all" style={{ width: `${Math.round(value * 100)}%` }} /></div>;
}

/** Metric tile. Clicking opens the formula + explanation from the backend metric docs. */
export function Metric({ k, label, value, d = 2, suffix = "", tone, sub }: {
  k?: string; label?: string; value: any; d?: number; suffix?: string; tone?: boolean; sub?: React.ReactNode;
}) {
  const { meta } = useStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const doc = k ? meta?.metric_docs?.[k] : undefined;
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button className={`w-full text-left px-3 py-2 rounded border border-transparent ${doc ? "hover:border-line" : ""}`} onClick={() => doc && setOpen(!open)} disabled={!doc}>
        <div className="text-[11.5px] text-sub truncate">{label || doc?.label || k}</div>
        <div className={`num text-[17px] leading-6 ${tone ? toneOf(value) : ""}`}>{typeof value === "number" || value === "inf" || value === null || value === undefined ? fmt(value, d, suffix) : value}</div>
        {sub && <div className="text-2xs text-mute truncate">{sub}</div>}
      </button>
      {open && doc && (
        <div className="absolute z-30 top-full left-0 mt-1 w-80 bg-white border border-ink rounded-md shadow-lg p-3 text-[12px]">
          <div className="font-medium">{doc.label}</div>
          <div className="num bg-canvas border border-line rounded px-2 py-1.5 my-2 text-[11.5px]">{doc.formula}</div>
          <div className="text-sub leading-snug">{doc.explain}</div>
        </div>
      )}
    </div>
  );
}

export function ClassBadge({ cls }: { cls?: string }) {
  if (!cls) return null;
  const m: Record<string, [string, string]> = {
    strong: ["Strong evidence", "bg-bull text-white"],
    promising: ["Promising", "bg-bull-soft text-bull-deep"],
    inconclusive: ["Inconclusive", "bg-hair text-sub"],
    negative: ["Negative expectancy", "bg-bear text-white"],
  };
  const [t, c] = m[cls] || [cls, "bg-hair"];
  return <span className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-medium ${c}`}>{t}</span>;
}

export function BacktestPicker({ value, onChange, className = "" }: { value: string | null; onChange: (id: string) => void; className?: string }) {
  const { backtests } = useStore();
  return (
    <select className={className} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
      {!backtests.length && <option value="">No backtests yet</option>}
      {backtests.map((b: Backtest) => (
        <option key={b.id} value={b.id}>{b.strategy_name} · {b.dataset_name} · {b.created_at.slice(5, 16).replace("T", " ")} · {b.id.slice(3, 9)}</option>
      ))}
    </select>
  );
}

export function DatasetPicker({ value, onChange, className = "" }: { value: string | null; onChange: (id: string) => void; className?: string }) {
  const { datasets } = useStore();
  return (
    <select className={className} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
      {!datasets.length && <option value="">No datasets — import one in Data Management</option>}
      {datasets.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.rows.toLocaleString()} bars</option>)}
    </select>
  );
}

export function KV({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-[12px]">
      {rows.map(([k, v]) => (
        <React.Fragment key={k}><dt className="text-sub">{k}</dt><dd className="num text-right truncate">{v}</dd></React.Fragment>
      ))}
    </dl>
  );
}

export function SimulatedNote({ children }: { children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-[12px] border border-bull/40 bg-bull-soft/40 rounded px-3 py-2">
      <span className="mt-0.5 inline-block w-2 h-2 rounded-full bg-bull shrink-0" />
      <span><b className="font-medium">Simulated outcomes.</b> {children || "Every path below is a resampling of the historical trade results; these are not historical results and not forecasts."}</span>
    </div>
  );
}

export function downloadUrl(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function downloadText(name: string, text: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
