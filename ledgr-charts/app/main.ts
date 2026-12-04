// LEDGR Charts: live crypto charts, plus your LEDGR trades replayed on real candles.
// Built on Vela (Apache-2.0, LuxAlgo). The Vela attribution mark stays on every chart, as its NOTICE requires.
import { DARK_THEME } from '../src';
import { VelaWorkspace } from '../src/workspace';
import { BinanceProvider } from '../src/data/providers/binance';
import { CoinbaseProvider } from '../src/data/providers/coinbase';
import { avgEntry, candlesFor, entries, exits, money, netPnl, readBackup, span, type Trade } from './ledgr';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STORE = 'ledgr-charts:trades';
const store = {
    get(): Trade[] { try { return JSON.parse(localStorage.getItem(STORE) ?? '[]'); } catch { return []; } },
    set(t: Trade[]) { try { localStorage.setItem(STORE, JSON.stringify(t)); } catch { /* private mode or full: keep in memory */ } },
    clear() { try { localStorage.removeItem(STORE); } catch { /* ignore */ } },
};

const ws = new VelaWorkspace('#chart', {
    layout: false,
    symbol: 'BTCUSDT',
    timeframe: '60',
    live: true,
    // LEDGR's look: pure black, quiet grid, green/red candles, Inter.
    theme: { ...DARK_THEME, background: '#000000', gridColor: '#121212', borderColor: '#1f1f1f', textColor: '#a3a3a3', upColor: '#22c55e', downColor: '#ef4444', fontFamily: 'Inter, -apple-system, Segoe UI, Roboto, Arial, sans-serif' },
    providers: { binance: () => new BinanceProvider(), coinbase: () => new CoinbaseProvider() },
    persist: true,
    autofocus: true,
    upColor: '#22c55e',
    downColor: '#ef4444',
});

let trades: Trade[] = store.get();
let mode: 'live' | 'trades' = 'live';
let current: string | null = null;
let drawn: string[] = [];

function note(html: string | null) {
    const n = $('note');
    n.hidden = !html;
    n.innerHTML = html ? `<div>${html}</div>` : '';
}

function clearTradeMarks() {
    const chart = ws.chart;
    chart.marks.clear();
    for (const id of drawn) chart.drawings.remove(id);
    drawn = [];
}

async function goLive() {
    mode = 'live'; current = null;
    $('tab-live').classList.add('on'); $('tab-trades').classList.remove('on');
    $('side').hidden = true; note(null);
    clearTradeMarks();
    await ws.chart.setMarket({ symbol: 'BTCUSDT', timeframe: '60' });
}

function renderList() {
    $('count').textContent = trades.length ? String(trades.length) : '';
    const list = $('list');
    list.innerHTML = '';
    for (const t of trades) {
        const net = netPnl(t), li = document.createElement('li'), b = document.createElement('button');
        if (t.id === current) b.className = 'on';
        const sym = document.createElement('span'); sym.className = 'sym'; sym.textContent = `${t.symbol || 'Trade'} ${t.direction === 'short' ? '↓' : t.direction === 'long' ? '↑' : ''}`;
        const pnl = document.createElement('span'); pnl.className = `pnl ${net === null ? '' : net >= 0 ? 'up' : 'down'}`; pnl.textContent = money(net);
        const meta = document.createElement('span'); meta.className = 'meta'; meta.textContent = `#${t.number} · ${t.date}${t.setup ? ' · ' + t.setup : ''}`;
        b.append(sym, pnl, meta);
        b.onclick = () => showTrade(t);
        li.append(b); list.append(li);
    }
}

function goTrades() {
    mode = 'trades';
    $('tab-trades').classList.add('on'); $('tab-live').classList.remove('on');
    $('side').hidden = false;
    renderList();
    if (!trades.length) note('<b>Replay your trades</b>In LEDGR, go to Settings → Download backup, then tap “Import LEDGR backup” here. Every trade shows on the real candles with its entry, exit, stop and target.');
    else if (!current) { note(null); showTrade(trades[0]); }
}

async function showTrade(t: Trade) {
    current = t.id; renderList();
    note('<b>Loading candles…</b>');
    const res = await candlesFor(t);
    if (current !== t.id) return;
    if ('error' in res) { clearTradeMarks(); note(`<b>${t.symbol} #${t.number}</b>${escape(res.error)}`); return; }
    note(null);
    clearTradeMarks();
    const chart = ws.chart;
    const s = span(t);
    await chart.setMarket({ symbol: t.symbol || 'TRADE', timeframe: res.timeframe, data: res.bars, ...(s ? { visibleRange: { from: s.from - (s.to - s.from + 3600e3), to: s.to + (s.to - s.from + 3600e3) } } : {}) });
    if (current !== t.id) return;

    // Entry and exit markers on the timeline, each with the fill details.
    const long = t.direction !== 'short';
    chart.marks.defineGroup({ id: 'ledgr', label: 'LEDGR trades' });
    chart.marks.set([
        ...entries(t).map((e, i) => ({ id: `en${i}`, time: Date.parse(e.time), group: 'ledgr', title: 'Entry', glyph: { shape: 'circle' as const, color: long ? '#22c55e' : '#ef4444', letter: long ? 'B' : 'S' }, tooltip: `Entry ${e.quantity} @ ${e.price}`, content: { panel: { items: [{ type: 'field' as const, label: 'Price', value: String(e.price) }, { type: 'field' as const, label: 'Size', value: String(e.quantity) }, { type: 'field' as const, label: 'Time', value: new Date(e.time).toLocaleString() }] } } })),
        ...exits(t).map((e, i) => ({ id: `ex${i}`, time: Date.parse(e.time), group: 'ledgr', title: 'Exit', glyph: { shape: 'circle' as const, color: '#ffffff', letter: long ? 'S' : 'B' }, tooltip: `Exit ${e.quantity} @ ${e.price}`, content: { panel: { items: [{ type: 'field' as const, label: 'Price', value: String(e.price) }, { type: 'field' as const, label: 'Size', value: String(e.quantity) }, { type: 'field' as const, label: 'Net P&L', value: money(netPnl(t)) }] } } })),
    ].filter((m) => Number.isFinite(m.time)));

    // The planned trade as a long/short position box when it has a stop and a target.
    const entry = avgEntry(t);
    if (s && entry !== null && t.stopPrice !== null && t.targetPrice !== null) {
        const end = Math.max(s.to, s.from + 30 * 60e3);
        const d = chart.drawings.add('position', { paneId: 'price', props: { showLossSize: false }, anchors: [{ time: s.from, price: entry }, { time: end, price: t.stopPrice }, { time: end, price: t.targetPrice }] });
        if (d) { drawn.push(d.id); chart.drawings.lock(d.id); }
    } else if (s && entry !== null) {
        // No stop/target saved: a line from the entry to the exit.
        const ex = exits(t), last = ex[ex.length - 1];
        if (last) {
            const d = chart.drawings.add('trendline', { paneId: 'price', anchors: [{ time: s.from, price: entry }, { time: Date.parse(last.time), price: last.price }] });
            if (d) { drawn.push(d.id); chart.drawings.update(d.id, { style: { lineColor: (netPnl(t) ?? 0) >= 0 ? '#22c55e' : '#ef4444', lineWidth: 2, lineStyle: 'solid' } }); chart.drawings.lock(d.id); }
        }
    }
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

$('tab-live').onclick = () => { if (mode !== 'live') void goLive(); };
$('tab-trades').onclick = () => goTrades();
$('clear').onclick = () => { trades = []; store.clear(); current = null; clearTradeMarks(); goTrades(); };
$<HTMLInputElement>('file').onchange = async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
        trades = readBackup(await f.text());
        store.set(trades);
        current = null;
        goTrades();
        if (!trades.length) note('<b>No trades in that backup</b>Log a trade in LEDGR, then download a new backup.');
    } catch (err) {
        goTrades();
        note(`<b>Couldn’t read that file</b>${escape((err as Error).message)}`);
    }
    (e.target as HTMLInputElement).value = '';
};

renderList();
