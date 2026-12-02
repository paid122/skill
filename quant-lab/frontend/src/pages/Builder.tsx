import { useEffect, useMemo, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { api, Condition, Dict, IndicatorDef, Operand, Spec } from "../api";
import { Button, DatasetPicker, Field, Num, Panel, Select, Spinner, Tabs } from "../components/ui";
import { useStore } from "../store";

const EMPTY_GROUP: Condition = { type: "group", logic: "AND", conditions: [] };
const blank = (): Spec => ({
  name: "New strategy", description: "", mode: "rules", direction: "both", timeframe: null, indicators: [],
  long_entry: { ...EMPTY_GROUP, conditions: [] }, short_entry: { ...EMPTY_GROUP, conditions: [] },
  long_exit: { ...EMPTY_GROUP, conditions: [] }, short_exit: { ...EMPTY_GROUP, conditions: [] },
  risk: { stop: { type: "atr", value: 1.5, atr_period: 14 }, target: { type: "r_multiple", value: 2 },
    trailing: { enabled: false, type: "atr", value: 3, activate_r: 1, atr_period: 14 }, breakeven: { enabled: false, trigger_r: 1, offset_r: 0 },
    max_bars: null, exit_on_opposite: false },
  sizing: { method: "fixed_fractional", risk_pct: 1, units: 1, vol_pct: 1, formula: "", lot_step: 0, max_units: null },
  code: "",
});

const OPS = [">", "<", ">=", "<=", "==", "!=", "crosses_above", "crosses_below"];
const PRICE = ["open", "high", "low", "close", "volume", "hl2", "hlc3", "bar_index"];

export default function Builder() {
  const { meta, strategies, refresh, draft, setDraft, toast, go, activeDataset, setActiveDataset } = useStore();
  const [spec, setSpec] = useState<Spec>(draft?.spec || blank());
  const [sid, setSid] = useState<string | null>(draft?.strategyId ?? null);
  const [tab, setTab] = useState<"indicators" | "rules" | "risk" | "sizing" | "code" | "json">(spec.mode === "code" ? "code" : "indicators");
  const [templates, setTemplates] = useState<Spec[]>([]);
  const [val, setVal] = useState<Dict | null>(null);
  const [validating, setValidating] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => { api.templates().then(setTemplates); }, []);
  useEffect(() => { setDraft({ strategyId: sid, spec }); }, [spec, sid]); // eslint-disable-line
  useEffect(() => { if (tab === "json") setJsonText(JSON.stringify(spec, null, 2)); }, [tab]); // eslint-disable-line

  const upd = (patch: Partial<Spec>) => { setSpec((s) => ({ ...s, ...patch })); setDirty(true); setVal(null); };
  const load = (s: Spec, id: string | null) => {
    if (dirty && !confirm("Discard unsaved changes?")) return;
    setSpec(JSON.parse(JSON.stringify(s))); setSid(id); setDirty(false); setVal(null);
    setTab(s.mode === "code" ? "code" : "indicators");
  };

  const refs = useMemo(() => {
    const defs: Record<string, IndicatorDef> = Object.fromEntries((meta?.indicators || []).map((d) => [d.type, d]));
    const all: { ref: string; bool: boolean }[] = PRICE.map((p) => ({ ref: p, bool: false }));
    spec.indicators.forEach((i) => {
      const d = defs[i.type];
      if (i.type === "EXPR") { all.push({ ref: i.id, bool: false }); return; }
      if (!d) return;
      if (d.outputs.length === 1 || d.outputs.includes("value")) all.push({ ref: i.id, bool: d.boolean_outputs.includes("value") });
      d.outputs.forEach((o) => all.push({ ref: `${i.id}.${o}`, bool: d.boolean_outputs.includes(o) }));
    });
    return all;
  }, [spec.indicators, meta]);

  const save = async () => {
    try {
      const s = sid ? await api.updateStrategy(sid, spec) : await api.createStrategy(spec);
      setSid(s.id); setDirty(false);
      await refresh(["strategies"]);
      toast(`Saved "${s.name}" (version ${s.version})`);
      return s.id;
    } catch (e: any) { toast(e.message, "err"); return null; }
  };
  const validate = async () => {
    setValidating(true);
    try { setVal(await api.validate(spec, activeDataset || undefined)); } catch (e: any) { setVal({ ok: false, error: e.message }); } finally { setValidating(false); }
  };
  const runIt = async () => { const id = await save(); if (id) go("backtester", { strategy: id }); };

  return (
    <div className="grid gap-4 xl:grid-cols-[250px,1fr]">
      <div className="space-y-4">
        <Panel title="Saved strategies" pad={false} actions={<Button small onClick={() => load(blank(), null)}>New</Button>}>
          <div className="max-h-[300px] overflow-y-auto scroll-thin">
            {!strategies.length && <div className="p-3 text-sub text-[12px]">Nothing saved yet. Start from a template or a blank strategy.</div>}
            {strategies.map((s) => (
              <div key={s.id} className={`group flex items-center gap-1 px-3 py-1.5 border-b border-hair cursor-pointer ${sid === s.id ? "bg-bull-soft/50" : "hover:bg-hair"}`} onClick={() => load(s.spec, s.id)}>
                <div className="min-w-0 flex-1"><div className="truncate text-[12.5px]">{s.name}</div><div className="text-2xs text-mute">v{s.version} · {s.updated_at.slice(0, 10)}</div></div>
                <button className="text-2xs text-mute opacity-0 group-hover:opacity-100 hover:text-bear" onClick={async (e) => {
                  e.stopPropagation(); if (!confirm(`Delete ${s.name}?`)) return; await api.deleteStrategy(s.id); if (sid === s.id) setSid(null); refresh(["strategies"]);
                }}>delete</button>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Templates" pad={false} sub="Rule sets only. Results come from your data.">
          <div className="max-h-[420px] overflow-y-auto scroll-thin">
            {templates.map((t) => (
              <button key={t.name} className="w-full text-left px-3 py-1.5 border-b border-hair hover:bg-hair" onClick={() => load(t, null)} title={t.description}>
                <div className="text-[12.5px] truncate">{t.name}</div>
                <div className="text-2xs text-mute truncate">{t.mode === "code" ? "Python module" : `${t.indicators.length} indicators · ${t.direction}`}</div>
              </button>
            ))}
          </div>
        </Panel>
      </div>

      <div className="space-y-4 min-w-0">
        <Panel title={<span>{spec.name}{dirty && <span className="text-bull"> ●</span>}</span>}
          sub={sid ? `saved as ${sid}` : "unsaved draft"}
          actions={<>
            <Button onClick={validate} disabled={validating}>Validate signals</Button>
            <Button onClick={save}>Save</Button>
            <Button kind="primary" onClick={runIt}>Save &amp; backtest</Button>
          </>}>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5">
            <Field label="Name" className="col-span-2"><input value={spec.name} onChange={(e) => upd({ name: e.target.value })} /></Field>
            <Field label="Logic"><Select value={spec.mode} onChange={(v) => { upd({ mode: v }); setTab(v === "code" ? "code" : "indicators"); }} options={[{ value: "rules", label: "Visual rules" }, { value: "code", label: "Python module" }]} /></Field>
            <Field label="Direction"><Select value={spec.direction} onChange={(v) => upd({ direction: v })} options={[{ value: "both", label: "Long & short" }, { value: "long", label: "Long only" }, { value: "short", label: "Short only" }]} /></Field>
            <Field label="Strategy timeframe" hint="Blank = dataset timeframe"><Select value={spec.timeframe || ""} onChange={(v) => upd({ timeframe: v || null })} options={[{ value: "", label: "dataset" }, ...(meta?.timeframes || []).map((t) => ({ value: t, label: t }))]} /></Field>
            <Field label="Validate on"><DatasetPicker value={activeDataset} onChange={setActiveDataset} /></Field>
            <Field label="Description" className="col-span-2 md:col-span-6"><input value={spec.description || ""} onChange={(e) => upd({ description: e.target.value })} /></Field>
          </div>
          {validating && <div className="mt-3"><Spinner label="Compiling strategy on the selected dataset…" /></div>}
          {val && (
            <div className={`mt-3 text-[12px] border rounded px-3 py-2 ${val.ok ? "border-line bg-canvas" : "border-bear"}`}>
              {val.ok ? (val.bars ? <>Compiled on {val.bars.toLocaleString()} bars: <b className="num text-bull">{val.long_entry}</b> long entry signals, <b className="num">{val.short_entry}</b> short entry signals, {val.long_exit} long exits, {val.short_exit} short exits. Duplicate signals while a position is open are ignored by the engine.</> : val.note)
                : <><b className="font-medium">Error:</b> <span className="num whitespace-pre-wrap">{val.error}</span></>}
            </div>
          )}
        </Panel>

        <Panel pad={false}>
          <Tabs value={tab} onChange={setTab} tabs={[
            ...(spec.mode === "rules" ? [{ id: "indicators" as const, label: `Indicators (${spec.indicators.length})` }, { id: "rules" as const, label: "Entry & exit rules" }] : [{ id: "code" as const, label: "Python module" }]),
            { id: "risk" as const, label: "Stops, targets & exits" }, { id: "sizing" as const, label: "Position sizing" }, { id: "json" as const, label: "Advanced (JSON)" },
          ]} />
          <div className="p-3.5">
            {tab === "indicators" && <IndicatorsEditor spec={spec} upd={upd} />}
            {tab === "rules" && (
              <div className="grid lg:grid-cols-2 gap-4">
                {(["long_entry", "short_entry", "long_exit", "short_exit"] as const).map((k) => {
                  const disabled = (k === "long_entry" && spec.direction === "short") || (k === "short_entry" && spec.direction === "long");
                  return (
                    <div key={k} className={disabled ? "opacity-40 pointer-events-none" : ""}>
                      <div className="flex items-baseline gap-2 mb-1.5">
                        <span className={`inline-block w-2 h-2 rounded-full ${k.startsWith("long") ? "bg-bull" : "bg-bear"}`} />
                        <span className="font-medium">{{ long_entry: "Enter long when", short_entry: "Enter short when", long_exit: "Exit long when", short_exit: "Exit short when" }[k]}</span>
                        <span className="text-2xs text-mute">{k.includes("entry") ? "evaluated at bar close → filled next open" : "optional · in addition to stop/target"}</span>
                      </div>
                      <GroupEditor g={spec[k]} refs={refs} onChange={(g) => upd({ [k]: g } as any)} depth={0} />
                    </div>
                  );
                })}
                <ExprHelp />
              </div>
            )}
            {tab === "code" && <CodeEditor spec={spec} upd={upd} sandbox={meta?.sandbox} />}
            {tab === "risk" && <RiskEditor spec={spec} upd={upd} refs={refs} />}
            {tab === "sizing" && <SizingEditor spec={spec} upd={upd} />}
            {tab === "json" && (
              <div>
                <textarea className="num w-full h-[460px] text-[11.5px]" value={jsonText} onChange={(e) => setJsonText(e.target.value)} spellCheck={false} />
                <div className="flex gap-2 mt-2">
                  <Button onClick={() => { try { upd(JSON.parse(jsonText)); toast("Applied JSON"); } catch (e: any) { toast(`Invalid JSON: ${e.message}`, "err"); } }}>Apply JSON</Button>
                  <span className="text-2xs text-mute self-center">Full specification: every field the visual editor writes, plus anything it does not expose.</span>
                </div>
              </div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

function IndicatorsEditor({ spec, upd }: { spec: Spec; upd: (p: Partial<Spec>) => void }) {
  const { meta } = useStore();
  const defs = meta?.indicators || [];
  const cats = Array.from(new Set(defs.map((d) => d.category)));
  const [adding, setAdding] = useState("EMA");
  const add = () => {
    const d = defs.find((x) => x.type === adding);
    const params: Dict = {};
    d?.params.forEach((p) => (params[p.name] = p.default));
    let base = adding.toLowerCase().replace(/[^a-z]/g, "");
    if (params.period) base += params.period;
    let id = base, k = 2;
    while (spec.indicators.some((i) => i.id === id)) id = `${base}_${k++}`;
    upd({ indicators: [...spec.indicators, { id, type: adding, params: adding === "EXPR" ? { expr: "close - open" } : params, timeframe: null }] });
  };
  const set = (i: number, patch: Dict) => upd({ indicators: spec.indicators.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <div className="space-y-2">
      {spec.indicators.map((ii, i) => {
        const d = defs.find((x) => x.type === ii.type);
        return (
          <div key={i} className="border border-line rounded p-2.5 grid gap-2 md:grid-cols-[150px,1fr,110px,auto] items-start">
            <Field label="Reference id"><input className="num" value={ii.id} onChange={(e) => set(i, { id: e.target.value.replace(/[^A-Za-z0-9_]/g, "") })} /></Field>
            <div className="min-w-0">
              <div className="text-[11.5px] text-sub">{d?.label || (ii.type === "EXPR" ? "Custom expression" : ii.type)} <span className="text-mute">· {d?.category}</span></div>
              <div className="flex flex-wrap gap-2 mt-1">
                {ii.type === "EXPR" ? (
                  <input className="num flex-1 min-w-[260px]" value={ii.params.expr} onChange={(e) => set(i, { params: { expr: e.target.value } })} placeholder="e.g. (close - lowest(low, 20)) / atr14" />
                ) : d?.params.map((p) => (
                  <label key={p.name} className="flex items-center gap-1 text-[11.5px] text-sub">
                    {p.name}
                    {p.kind === "choice" ? (
                      <select value={ii.params[p.name] ?? p.default} onChange={(e) => set(i, { params: { ...ii.params, [p.name]: e.target.value } })}>{p.choices?.map((c) => <option key={c}>{c}</option>)}</select>
                    ) : (
                      <input className="num w-[72px]" type="number" step={p.kind === "float" ? "any" : 1} value={ii.params[p.name] ?? p.default}
                        onChange={(e) => set(i, { params: { ...ii.params, [p.name]: p.kind === "float" ? parseFloat(e.target.value) : parseInt(e.target.value) } })} />
                    )}
                  </label>
                ))}
              </div>
              <div className="text-2xs text-mute mt-1.5 leading-snug">{d?.description}</div>
              {d && <div className="text-2xs mt-1 num text-sub break-all">outputs: {d.outputs.map((o) => (d.outputs.length === 1 ? ii.id : `${ii.id}.${o}`)).join("  ")}</div>}
            </div>
            <Field label="Timeframe" hint="Higher TF = MTF"><Select value={ii.timeframe || ""} onChange={(v) => set(i, { timeframe: v || null })} options={[{ value: "", label: "strategy" }, ...(meta?.timeframes || []).map((t) => ({ value: t, label: t }))]} /></Field>
            <Button small kind="ghost" onClick={() => upd({ indicators: spec.indicators.filter((_, j) => j !== i) })}>Remove</Button>
          </div>
        );
      })}
      <div className="flex gap-2 items-center pt-1">
        <select value={adding} onChange={(e) => setAdding(e.target.value)} className="max-w-xs">
          {cats.map((c) => <optgroup key={c} label={c}>{defs.filter((d) => d.category === c).map((d) => <option key={d.type} value={d.type}>{d.label}</option>)}</optgroup>)}
          <optgroup label="Custom"><option value="EXPR">Custom expression indicator</option></optgroup>
        </select>
        <Button onClick={add}>Add indicator</Button>
        <span className="text-2xs text-mute">Higher-timeframe values only update after that higher-timeframe bar has closed (no look-ahead).</span>
      </div>
    </div>
  );
}

function OperandEditor({ o, refs, onChange }: { o?: Operand; refs: { ref: string }[]; onChange: (o: Operand) => void }) {
  const kind = o?.expr !== undefined ? "expr" : o?.ref !== undefined ? "ref" : "value";
  return (
    <div className="flex items-center gap-1 min-w-0">
      <select className="w-[64px] text-[11.5px] px-1" value={kind} onChange={(e) => {
        const k = e.target.value;
        onChange(k === "ref" ? { ref: "close" } : k === "value" ? { value: 0 } : { expr: "close" });
      }}>
        <option value="ref">series</option><option value="value">value</option><option value="expr">expr</option>
      </select>
      {kind === "ref" && (
        <select className="num min-w-0 flex-1 text-[11.5px]" value={o?.ref} onChange={(e) => onChange({ ...o, ref: e.target.value })}>
          {!refs.find((r) => r.ref === o?.ref) && <option>{o?.ref}</option>}
          {refs.map((r) => <option key={r.ref}>{r.ref}</option>)}
        </select>
      )}
      {kind === "value" && <input className="num w-[80px]" type="number" step="any" value={o?.value ?? 0} onChange={(e) => onChange({ value: parseFloat(e.target.value) })} />}
      {kind === "expr" && <input className="num flex-1 min-w-[120px]" value={o?.expr ?? ""} onChange={(e) => onChange({ ...o, expr: e.target.value })} />}
      {kind !== "value" && (
        <input className="num w-[42px] text-[11.5px]" type="number" min={0} title="bars ago (offset ≥ 0)" placeholder="0" value={o?.shift || ""}
          onChange={(e) => onChange({ ...o, shift: e.target.value ? Math.max(0, parseInt(e.target.value)) : 0 })} />
      )}
    </div>
  );
}

function GroupEditor({ g, refs, onChange, depth }: { g: Condition; refs: { ref: string; bool: boolean }[]; onChange: (g: Condition) => void; depth: number }) {
  const conds = g.conditions || [];
  const setC = (i: number, c: Condition | null) => onChange({ ...g, conditions: c === null ? conds.filter((_, j) => j !== i) : conds.map((x, j) => (j === i ? c : x)) });
  const boolRefs = refs.filter((r) => r.bool);
  return (
    <div className={`rounded border ${depth ? "border-dashed border-line" : "border-line"} p-2 bg-white`}>
      <div className="flex items-center gap-2 mb-1.5 text-[11.5px]">
        <div className="inline-flex border border-line rounded overflow-hidden">
          {(["AND", "OR"] as const).map((l) => (
            <button key={l} className={`px-2 py-0.5 ${g.logic === l ? "bg-ink text-white" : "text-sub"}`} onClick={() => onChange({ ...g, logic: l })}>{l === "AND" ? "All of" : "Any of"}</button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-sub"><input type="checkbox" checked={!!g.negate} onChange={(e) => onChange({ ...g, negate: e.target.checked })} /> NOT</label>
        {!conds.length && <span className="text-mute">no conditions: never true</span>}
      </div>
      <div className="space-y-1.5">
        {conds.map((c, i) => (
          <div key={i} className={`flex flex-wrap items-center gap-1 ${c.enabled === false ? "opacity-40" : ""}`}>
            <input type="checkbox" title="enabled" checked={c.enabled !== false} onChange={(e) => setC(i, { ...c, enabled: e.target.checked })} />
            <select className="w-[78px] text-[11.5px] px-1" value={c.type} onChange={(e) => {
              const t = e.target.value as Condition["type"];
              setC(i, t === "compare" ? { type: t, left: { ref: "close" }, op: ">", right: { value: 0 } } : t === "flag" ? { type: t, ref: boolRefs[0]?.ref || "" }
                : t === "expr" ? { type: t, expr: "close > open" } : { type: "group", logic: "OR", conditions: [] });
            }}>
              <option value="compare">compare</option><option value="flag">event</option><option value="expr">expr</option><option value="group">group</option>
            </select>
            {c.type === "compare" && (<>
              <div className="flex-1 min-w-[180px]"><OperandEditor o={c.left} refs={refs} onChange={(o) => setC(i, { ...c, left: o })} /></div>
              <select className="w-[112px] text-[11.5px]" value={c.op} onChange={(e) => setC(i, { ...c, op: e.target.value })}>{OPS.map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}</select>
              <div className="flex-1 min-w-[180px]"><OperandEditor o={c.right} refs={refs} onChange={(o) => setC(i, { ...c, right: o })} /></div>
            </>)}
            {c.type === "flag" && (<>
              <select className="num flex-1 min-w-[160px] text-[11.5px]" value={c.ref} onChange={(e) => setC(i, { ...c, ref: e.target.value })}>
                {!boolRefs.find((r) => r.ref === c.ref) && <option>{c.ref}</option>}
                {boolRefs.map((r) => <option key={r.ref}>{r.ref}</option>)}
              </select>
              <span className="text-2xs text-sub">within</span>
              <input className="num w-[46px]" type="number" min={0} value={c.within || 0} onChange={(e) => setC(i, { ...c, within: parseInt(e.target.value) || 0 })} />
              <span className="text-2xs text-sub">bars</span>
            </>)}
            {c.type === "expr" && <input className="num flex-1 min-w-[220px]" value={c.expr} onChange={(e) => setC(i, { ...c, expr: e.target.value })} />}
            {c.type === "group" && <div className="w-full pl-5"><GroupEditor g={c} refs={refs} onChange={(x) => setC(i, x)} depth={depth + 1} /></div>}
            {c.type !== "group" && (
              <label className="flex items-center gap-1 text-2xs text-sub" title="negate"><input type="checkbox" checked={!!c.negate} onChange={(e) => setC(i, { ...c, negate: e.target.checked })} />not</label>
            )}
            <button className="text-mute hover:text-bear px-1" onClick={() => setC(i, null)} title="remove">×</button>
          </div>
        ))}
      </div>
      <div className="flex gap-1 mt-2">
        <Button small kind="ghost" onClick={() => onChange({ ...g, conditions: [...conds, { type: "compare", left: { ref: "close" }, op: ">", right: { value: 0 } }] })}>+ condition</Button>
        <Button small kind="ghost" onClick={() => onChange({ ...g, conditions: [...conds, { type: "flag", ref: boolRefs[0]?.ref || "" }] })}>+ event</Button>
        {depth < 3 && <Button small kind="ghost" onClick={() => onChange({ ...g, conditions: [...conds, { type: "group", logic: "OR", conditions: [] }] })}>+ group</Button>}
      </div>
    </div>
  );
}

function ExprHelp() {
  const { meta } = useStore();
  return (
    <div className="lg:col-span-2 text-[12px] text-sub border border-line rounded p-3 bg-canvas leading-relaxed">
      <div className="font-medium text-ink mb-1">Expression language</div>
      Arithmetic <span className="num">+ - * / % **</span>, comparisons, <span className="num">and / or / not</span>, and <span className="num">x[n]</span> for the value n bars ago (n ≥ 0; negative offsets are rejected).
      Example: <span className="num text-ink">crossover(ema20, ema50) and rsi14 &gt; 50 and volume &gt; 1.5 * sma(volume, 20)</span>.
      Functions: <span className="num">{meta?.expression_functions.join(", ")}</span>.
      Events (boolean indicator outputs) can be required "within N bars" to combine setups that do not occur on the same candle.
    </div>
  );
}

function CodeEditor({ spec, upd, sandbox }: { spec: Spec; upd: (p: Partial<Spec>) => void; sandbox?: Dict }) {
  return (
    <div className="space-y-2">
      <div className="text-[12px] text-sub">
        Define <span className="num text-ink">generate(df)</span> returning boolean arrays <span className="num">long_entry, short_entry, long_exit, short_exit</span> and optionally
        <span className="num"> stop</span>/<span className="num">target</span> price levels (set the stop type to “level from code”) and <span className="num">plots</span>.
        Code runs in a separate sandboxed process: {sandbox?.method}{sandbox?.network_isolated ? ", no network access" : ""}; CPU/memory limited; imports limited to math, numpy, pandas. The look-ahead audit re-runs it on truncated data to detect future leaks.
      </div>
      <div className="border border-line rounded overflow-hidden">
        <CodeMirror value={spec.code || ""} height="460px" extensions={[python()]} onChange={(v) => upd({ code: v })} basicSetup={{ foldGutter: false }} />
      </div>
    </div>
  );
}

function RiskEditor({ spec, upd, refs }: { spec: Spec; upd: (p: Partial<Spec>) => void; refs: { ref: string }[] }) {
  const r = spec.risk;
  const set = (k: string, v: any) => upd({ risk: { ...r, [k]: v } });
  const st = r.stop || {}, tg = r.target || {}, tr = r.trailing || {}, be = r.breakeven || {};
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <div className="border border-line rounded p-3 space-y-2">
        <div className="font-medium">Stop-loss <span className="text-2xs text-mute font-normal">required: defines 1R</span></div>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Type"><Select value={st.type} onChange={(v) => set("stop", { ...st, type: v })} options={[{ value: "atr", label: "ATR multiple" }, { value: "percent", label: "% of price" }, { value: "points", label: "Price points" }, { value: "level_expr", label: "Level expression" }, { value: "code", label: "Level from code" }]} /></Field>
          {["atr", "percent", "points"].includes(st.type) && <Field label="Distance"><Num value={st.value} onChange={(v) => set("stop", { ...st, value: v })} /></Field>}
          {st.type === "atr" && <Field label="ATR period"><Num value={st.atr_period ?? 14} onChange={(v) => set("stop", { ...st, atr_period: v })} /></Field>}
          {st.type === "level_expr" && <Field label="Buffer (× ATR)"><Num value={st.buffer_atr ?? 0} onChange={(v) => set("stop", { ...st, buffer_atr: v })} /></Field>}
        </div>
        {st.type === "level_expr" && (
          <div className="grid gap-2">
            <Field label="Long stop level (evaluated at signal bar)"><input className="num" value={st.long_expr || ""} onChange={(e) => set("stop", { ...st, long_expr: e.target.value })} placeholder="swings.last_low" /></Field>
            <Field label="Short stop level"><input className="num" value={st.short_expr || ""} onChange={(e) => set("stop", { ...st, short_expr: e.target.value })} placeholder="swings.last_high" /></Field>
            <div className="text-2xs text-mute">Trades whose level is on the wrong side of the fill price are skipped and counted in diagnostics.</div>
          </div>
        )}
      </div>
      <div className="border border-line rounded p-3 space-y-2">
        <div className="font-medium">Take-profit</div>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Type"><Select value={tg.type} onChange={(v) => set("target", { ...tg, type: v })} options={[{ value: "r_multiple", label: "R multiple" }, { value: "atr", label: "ATR multiple" }, { value: "percent", label: "% of price" }, { value: "points", label: "Price points" }, { value: "level_expr", label: "Level expression" }, { value: "code", label: "Level from code" }, { value: "none", label: "None" }]} /></Field>
          {["r_multiple", "atr", "percent", "points"].includes(tg.type) && <Field label="Distance"><Num value={tg.value} onChange={(v) => set("target", { ...tg, value: v })} /></Field>}
        </div>
        {tg.type === "level_expr" && (
          <div className="grid gap-2">
            <Field label="Long target level"><input className="num" value={tg.long_expr || ""} onChange={(e) => set("target", { ...tg, long_expr: e.target.value })} /></Field>
            <Field label="Short target level"><input className="num" value={tg.short_expr || ""} onChange={(e) => set("target", { ...tg, short_expr: e.target.value })} /></Field>
          </div>
        )}
        <datalist id="refs">{refs.map((x) => <option key={x.ref} value={x.ref} />)}</datalist>
      </div>
      <div className="border border-line rounded p-3 space-y-2">
        <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={!!tr.enabled} onChange={(e) => set("trailing", { ...tr, enabled: e.target.checked })} /> Trailing stop</label>
        <div className={`grid grid-cols-3 gap-2 ${tr.enabled ? "" : "opacity-40"}`}>
          <Field label="Distance type"><Select value={tr.type} onChange={(v) => set("trailing", { ...tr, type: v })} options={[{ value: "atr", label: "ATR" }, { value: "percent", label: "%" }, { value: "r", label: "R (initial risk)" }]} /></Field>
          <Field label="Distance"><Num value={tr.value} onChange={(v) => set("trailing", { ...tr, value: v })} /></Field>
          <Field label="Activate after (R)"><Num value={tr.activate_r} onChange={(v) => set("trailing", { ...tr, activate_r: v })} /></Field>
        </div>
        <div className="text-2xs text-mute">Trails from the best price reached; updated at bar close, effective from the next bar.</div>
      </div>
      <div className="border border-line rounded p-3 space-y-2">
        <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={!!be.enabled} onChange={(e) => set("breakeven", { ...be, enabled: e.target.checked })} /> Break-even rule</label>
        <div className={`grid grid-cols-2 gap-2 ${be.enabled ? "" : "opacity-40"}`}>
          <Field label="Trigger at (R in favour)"><Num value={be.trigger_r} onChange={(v) => set("breakeven", { ...be, trigger_r: v })} /></Field>
          <Field label="Move stop to entry + (R)"><Num value={be.offset_r} onChange={(v) => set("breakeven", { ...be, offset_r: v })} /></Field>
        </div>
      </div>
      <div className="border border-line rounded p-3 grid grid-cols-2 gap-2 lg:col-span-2">
        <Field label="Time exit after N bars (blank = off)"><Num value={r.max_bars} onChange={(v) => set("max_bars", v)} /></Field>
        <label className="flex items-center gap-2 self-end pb-1.5"><input type="checkbox" checked={!!r.exit_on_opposite} onChange={(e) => set("exit_on_opposite", e.target.checked)} /> Exit &amp; reverse on opposite entry signal</label>
      </div>
    </div>
  );
}

function SizingEditor({ spec, upd }: { spec: Spec; upd: (p: Partial<Spec>) => void }) {
  const s = spec.sizing;
  const set = (k: string, v: any) => upd({ sizing: { ...s, [k]: v } });
  return (
    <div className="grid md:grid-cols-4 gap-3 max-w-4xl">
      <Field label="Method" className="md:col-span-2"><Select value={s.method} onChange={(v) => set("method", v)} options={[
        { value: "fixed_fractional", label: "Fixed fractional risk (% of equity per trade)" }, { value: "fixed_units", label: "Fixed position size (units)" },
        { value: "volatility", label: "Volatility-adjusted (% equity per 1 ATR)" }, { value: "custom", label: "Custom formula" }]} /></Field>
      {s.method === "fixed_fractional" && <Field label="Risk per trade (%)"><Num value={s.risk_pct} onChange={(v) => set("risk_pct", v)} /></Field>}
      {s.method === "fixed_units" && <Field label="Units / contracts / lots"><Num value={s.units} onChange={(v) => set("units", v)} /></Field>}
      {s.method === "volatility" && <Field label="% equity per ATR move"><Num value={s.vol_pct} onChange={(v) => set("vol_pct", v)} /></Field>}
      {s.method === "custom" && <Field label="Formula" className="md:col-span-4" hint="Variables: equity, risk_per_unit, atr, price, point_value, initial_capital"><input className="num" value={s.formula} onChange={(e) => set("formula", e.target.value)} placeholder="equity * 0.005 / (risk_per_unit * point_value)" /></Field>}
      <Field label="Lot step (0 = fractional)" hint="1 for futures contracts, 0.01 for FX lots"><Num value={s.lot_step} onChange={(v) => set("lot_step", v)} /></Field>
      <Field label="Max units (blank = none)"><Num value={s.max_units} onChange={(v) => set("max_units", v)} /></Field>
      <div className="md:col-span-4 text-[12px] text-sub">R-multiples do not depend on sizing; sizing only affects the account-currency equity curve, compounding and drawdown percentages. If rounding to the lot step gives zero units, the trade is skipped and reported.</div>
    </div>
  );
}
