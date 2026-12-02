import { useCallback, useEffect, useRef, useState } from "react";
import { api, Dict, fmt, shortTime, signed, toneOf } from "../api";
import Candles from "../components/Candles";
import { Button, Empty, Field, KV, Panel, Select } from "../components/ui";
import { useStore } from "../store";

export default function Replay() {
  const { activeBacktest, bundle, go } = useStore();
  if (!activeBacktest || !bundle) return <Empty title="Choose a backtest to replay" action={<Button onClick={() => go("backtester")}>Open the backtester</Button>}>Replay recomputes the strategy candle by candle on data truncated at the replay cursor.</Empty>;
  return <ReplayInner key={activeBacktest} bundle={bundle} />;
}

function ReplayInner({ bundle }: { bundle: Dict }) {
  const bt = bundle.backtest;
  // open on the day of the first trade so indicators are warmed up and there is context on screen
  const [startDate, setStartDate] = useState((bundle.trades?.[0]?.signal_time || bundle.range.start).slice(0, 10));
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<Dict | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState("4");
  const [windowSize, setWindowSize] = useState("200");
  const [log, setLog] = useState<{ t: string; text: string; tone: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const busy = useRef(false);
  const prev = useRef<Dict | null>(null);

  const load = useCallback(async (c: string) => {
    if (busy.current) return null;
    busy.current = true;
    try {
      const s = await api.replay({ backtest_id: bt.id, cursor: c, window: Number(windowSize) });
      const p = prev.current;
      const events: { t: string; text: string; tone: string }[] = [];
      if (p && s.cursor > p.cursor) {
        if (s.stats.trades > p.stats.trades) {
          s.trades.slice(-(s.stats.trades - p.stats.trades)).forEach((tr: Dict) => events.push({ t: s.cursor, tone: tr.r_multiple > 0 ? "bull" : "bear",
            text: `Closed ${tr.direction} #${tr.id}: ${tr.exit_reason.replace(/_/g, " ")} at ${fmt(tr.exit_price, 2)} → ${signed(tr.r_multiple, 2)}R` }));
        }
        if (s.position && (!p.position || p.position.entry_time !== s.position.entry_time))
          events.push({ t: s.cursor, tone: "ink", text: `Opened ${s.position.direction} at ${fmt(s.position.entry_price, 2)} · stop ${fmt(s.position.stop, 2)}${s.position.target ? ` · target ${fmt(s.position.target, 2)}` : ""}` });
        if (s.position && p.position && s.position.stop !== p.position.stop && s.position.entry_time === p.position.entry_time)
          events.push({ t: s.cursor, tone: "ink", text: `Stop moved to ${fmt(s.position.stop, 2)}` });
        ["long_entry", "short_entry"].forEach((k) => {
          if (s.conditions?.[k]?.result) events.push({ t: s.cursor, tone: k === "long_entry" ? "bull" : "bear", text: `${k.replace("_", " ")} conditions met at close → order for next open` });
        });
      }
      if (events.length) setLog((l) => [...events.reverse(), ...l].slice(0, 200));
      prev.current = s;
      setState(s);
      setCursor(s.cursor);
      setErr(null);
      return s;
    } catch (e: any) { setErr(e.message); setPlaying(false); return null; } finally { busy.current = false; }
  }, [bt.id, windowSize]);

  useEffect(() => { prev.current = null; setLog([]); load(startDate + " 00:00:00"); }, [startDate]); // eslint-disable-line

  useEffect(() => {
    if (!playing) return;
    let live = true;
    const tick = async () => {
      if (!live) return;
      const nxt = prev.current?.next_time;
      if (!nxt) { setPlaying(false); return; }
      const t0 = performance.now();
      await load(nxt);
      const wait = Math.max(0, 1000 / Number(speed) - (performance.now() - t0));
      if (live) setTimeout(tick, wait);
    };
    tick();
    return () => { live = false; };
  }, [playing, speed, load]);

  const step = (dir: 1 | -1) => {
    const t = dir === 1 ? state?.next_time : state?.prev_time;
    if (t) load(t);
  };

  return (
    <div className="grid gap-3 2xl:grid-cols-[1fr,360px]">
      <Panel pad={false} title={<div className="flex flex-wrap items-center gap-2">
        <Button kind={playing ? "default" : "primary"} small onClick={() => setPlaying(!playing)} disabled={!state?.next_time}>{playing ? "Pause" : "Play"}</Button>
        <Button small onClick={() => step(-1)} disabled={playing || !state?.prev_time}>◀ 1 bar</Button>
        <Button small onClick={() => step(1)} disabled={playing || !state?.next_time}>1 bar ▶</Button>
        <span className="text-[11.5px] text-sub ml-2">Speed</span>
        <select value={speed} onChange={(e) => setSpeed(e.target.value)} className="py-0.5 text-[12px]">{["1", "2", "4", "8", "15"].map((s) => <option key={s} value={s}>{s} bars/s</option>)}</select>
        <span className="num text-[12px] ml-2">{shortTime(cursor || undefined)} UTC</span>
      </div>} actions={<>
        <span className="text-[11.5px] text-sub">Window</span>
        <select value={windowSize} onChange={(e) => setWindowSize(e.target.value)} className="py-0.5 text-[12px]">{["100", "200", "400", "800"].map((s) => <option key={s}>{s}</option>)}</select>
      </>}>
        {err && <div className="p-3 text-[12px] text-bear">{err}</div>}
        {state ? <Candles candles={state.candles} time={state.time} plots={state.plots} signals={state.signals} trades={state.trades} position={state.position}
          height={560} autoScrollEnd /> : <div className="p-6 text-sub">Loading…</div>}
        <div className="px-3 py-1.5 border-t border-line text-2xs text-mute">
          Every step reruns indicators, signals and the execution engine on data that ENDS at the cursor bar. Future candles are never sent to the strategy.
        </div>
      </Panel>
      <div className="space-y-3">
        <Panel title="Session">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Start replay at"><input type="date" value={startDate} min={bundle.range.start.slice(0, 10)} max={bundle.range.end.slice(0, 10)} onChange={(e) => { setPlaying(false); setStartDate(e.target.value); }} /></Field>
            <Field label="Jump to trade"><Select value="" onChange={(v) => { setPlaying(false); prev.current = null; const tr = bundle.trades.find((x: Dict) => String(x.id) === v); if (tr) { const d = new Date(tr.signal_time.replace(" ", "T") + "Z"); d.setUTCHours(d.getUTCHours() - 6); load(d.toISOString().slice(0, 19).replace("T", " ")); } }}
              options={[{ value: "", label: "select…" }, ...bundle.trades.slice(0, 500).map((t: Dict) => ({ value: String(t.id), label: `#${t.id} ${t.entry_time.slice(0, 16)} ${signed(t.r_multiple, 1)}R` }))]} /></Field>
          </div>
          {state && <div className="mt-3"><KV rows={[["Closed trades so far", state.stats.trades], ["Net R so far", signed(state.stats.net_r, 2)], ["Win rate so far", fmt(state.stats.win_rate, 1, "%")], ["Equity", fmt(state.stats.equity, 0)]]} /></div>}
        </Panel>
        <Panel title="Open position">
          {!state?.position ? <div className="text-sub text-[12px]">Flat.{state?.pending_entry_next_bar && <span className="text-bull"> Entry order pending for next bar's open.</span>}</div> : (
            <>
              <div className={`num text-[22px] ${toneOf(state.position.unrealized_r)}`}>{signed(state.position.unrealized_r, 2)} R <span className="text-[12px] text-sub">unrealised</span></div>
              <KV rows={[["Side", state.position.direction], ["Entry", `${shortTime(state.position.entry_time)} @ ${fmt(state.position.entry_price, 2)}`],
                ["Stop", fmt(state.position.stop, 2)], ["Target", fmt(state.position.target, 2)], ["Size", fmt(state.position.units, 3)], ["Bars held", state.position.bars_held]]} />
            </>
          )}
        </Panel>
        {state?.conditions && Object.keys(state.conditions).length > 0 && (
          <Panel title="Rule state at this bar's close">
            {Object.entries(state.conditions).map(([k, v]: [string, any]) => (
              <div key={k} className="mb-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium">{k.replace("_", " ")} <span className="text-mute font-normal">({v.logic === "AND" ? "all" : "any"})</span></span>
                  <span className={`num text-[11px] px-1.5 rounded ${v.result ? "bg-bull text-white" : "bg-hair text-sub"}`}>{v.result ? "TRUE" : "false"}</span>
                </div>
                {v.items.map((it: Dict, i: number) => (
                  <div key={i} className="flex items-center gap-2 text-[11.5px] num pl-2">
                    <span className={`w-1.5 h-1.5 rounded-full ${it.value ? "bg-bull" : "bg-line"}`} />
                    <span className={it.value ? "text-ink" : "text-mute"}>{it.label}</span>
                  </div>
                ))}
              </div>
            ))}
          </Panel>
        )}
        <Panel title="Event log" pad={false}>
          <div className="max-h-[260px] overflow-y-auto scroll-thin text-[11.5px]">
            {!log.length && <div className="p-3 text-sub">Press play or step forward.</div>}
            {log.map((e, i) => (
              <div key={i} className="px-3 py-1 border-b border-hair">
                <span className="num text-mute mr-2">{e.t.slice(5, 16)}</span>
                <span className={e.tone === "bull" ? "text-bull" : e.tone === "bear" ? "text-bear" : ""}>{e.text}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
