// LEDGR Charts: live crypto charts, plus every LEDGR trade replayed on the real candles.
// Built on Vela (Apache-2.0, LuxAlgo). The in-chart Vela mark is off; the footer carries the
// equivalent visible "Charts by Vela" credit with a link, which Vela's NOTICE requires instead.
import { registerRendererDefaults } from '../src/plugin';
import { VelaWorkspace } from '../src/workspace';
import { BinanceProvider } from '../src/data/providers/binance';
import { CoinbaseProvider } from '../src/data/providers/coinbase';
import { avgEntry, candlesFor, duration, entries, exits, money, netPnl, readBackup, rMultiple, SAMPLE, span, type Trade } from './ledgr';

// No in-chart Vela mark; the footer shows the equivalent credit (name + link), as Vela's NOTICE allows.
registerRendererDefaults({ attribution: false });

export function startApp(): void {

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const STORE = 'ledgr-charts:trades';
const store = {
    get(): Trade[] { try { return JSON.parse(localStorage.getItem(STORE) ?? '[]'); } catch { return []; } },
    set(t: Trade[]) { try { localStorage.setItem(STORE, JSON.stringify(t)); } catch { /* private mode or full: memory only */ } },
    clear() { try { localStorage.removeItem(STORE); } catch { /* ignore */ } },
};

const ws = new VelaWorkspace('#chart', {
    layout: false,
    symbol: 'BTCUSDT',
    timeframe: '60',
    live: true,
    theme: 'dark',
    providers: { binance: () => new BinanceProvider(), coinbase: () => new CoinbaseProvider() },
    persist: true,
});

let trades: Trade[] = store.get();
let mode: 'live' | 'trades' = 'live';
let current: Trade | null = null;
let filter: 'all' | 'win' | 'loss' = 'all';
let query = '';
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

const visible = () => trades.filter((t) => {
    const n = netPnl(t);
    if (filter === 'win' && !(n !== null && n > 0)) return false;
    if (filter === 'loss' && !(n !== null && n < 0)) return false;
    return !query || `${t.symbol} ${t.setup ?? ''}`.toLowerCase().includes(query);
});

function renderSummary() {
    const nets = trades.map(netPnl).filter((n): n is number => n !== null);
    const wins = nets.filter((n) => n > 0).length;
    const rs = trades.map(rMultiple).filter((r): r is number => r !== null);
    const total = nets.reduce((a, b) => a + b, 0);
    const cell = (label: string, value: string, cls = '') => `<div><small>${label}</small><strong class="${cls}">${value}</strong></div>`;
    $('summary').innerHTML = trades.length
        ? cell('Trades', String(trades.length)) + cell('Win rate', nets.length ? `${Math.round((wins / nets.length) * 100)}%` : '—') +
          cell('Net P&L', money(total), total >= 0 ? 'up' : 'down') + cell('Avg R', rs.length ? `${(rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(2)}R` : '—')
        : '';
}

function renderList() {
    $('count').textContent = trades.length ? String(trades.length) : '';
    renderSummary();
    const list = $('list');
    list.innerHTML = '';
    const rows = visible();
    if (trades.length && !rows.length) list.innerHTML = '<p class="empty-list">No trades match.</p>';
    for (const t of rows) {
        const net = netPnl(t), li = document.createElement('li'), b = document.createElement('button');
        if (t.id === current?.id) b.className = 'on';
        const tone = net === null ? '' : net >= 0 ? 'up' : 'down';
        const r = rMultiple(t);
        b.innerHTML = `<span class="tick ${tone}"></span><span><span class="sym">${esc(t.symbol || 'Trade')}</span>${t.direction ? `<span class="dir">${t.direction === 'long' ? 'LONG' : 'SHORT'}</span>` : ''}</span><span class="pnl ${tone}">${money(net)}</span><span class="meta">#${t.number} · ${esc(t.date)}${r !== null ? ` · ${r.toFixed(1)}R` : ''}${t.setup ? ' · ' + esc(t.setup) : ''}</span>`;
        b.onclick = () => void showTrade(t);
        li.append(b); list.append(li);
    }
}

function renderBar(t: Trade, source: string) {
    const net = netPnl(t), r = rMultiple(t), en = avgEntry(t), ex = exits(t), dur = duration(t);
    const exitAvg = ex.length ? ex.reduce((s, e) => s + e.price * e.quantity, 0) / ex.reduce((s, e) => s + e.quantity, 0) : null;
    const rows = visible(), i = rows.findIndex((x) => x.id === t.id);
    const stat = (label: string, value: string, cls = '') => `<div class="stat"><small>${label}</small><strong class="${cls}">${value}</strong></div>`;
    const fmt = (v: number | null) => v === null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 5 });
    const bar = $('bar');
    bar.hidden = false;
    bar.innerHTML = `<div class="title">${esc(t.symbol)}${t.direction ? `<span class="pill ${t.direction}">${t.direction.toUpperCase()}</span>` : ''}${t.id === SAMPLE.id ? '<span class="pill sample">SAMPLE</span>' : ''}</div>` +
        stat('Net P&L', money(net), net === null ? '' : net >= 0 ? 'up' : 'down') + stat('R', r === null ? '—' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`, r === null ? '' : r >= 0 ? 'up' : 'down') +
        stat('Entry → Exit', `${fmt(en)} → ${fmt(exitAvg)}`) + stat('Stop / Target', `${fmt(t.stopPrice)} / ${fmt(t.targetPrice)}`) +
        (dur ? stat('Held', dur) : '') + (t.setup ? stat('Setup', esc(t.setup)) : '') + (t.grade ? stat('Grade', esc(t.grade)) : '') + stat('Candles', esc(source)) +
        (t.id === SAMPLE.id ? '' : `<div class="nav"><button id="prev" title="Previous trade (↑)" ${i <= 0 ? 'disabled' : ''}>↑</button><button id="next" title="Next trade (↓)" ${i < 0 || i >= rows.length - 1 ? 'disabled' : ''}>↓</button></div>`);
    $('prev')?.addEventListener('click', () => step(-1));
    $('next')?.addEventListener('click', () => step(1));
}

function step(d: number) {
    const rows = visible(), i = rows.findIndex((x) => x.id === current?.id);
    const n = rows[Math.min(rows.length - 1, Math.max(0, i + d))];
    if (n && n.id !== current?.id) void showTrade(n);
}

function emptyState() {
    note(`<h2>Replay every trade you've taken</h2>See each LEDGR trade on the real candles: where you got in, where you got out, and where the stop and target were.
      <ol><li>In LEDGR, open <b>Settings → Download backup</b>.</li><li>Tap <b>Import LEDGR backup</b> here, or drop the file on this page.</li></ol>
      <div class="row"><label class="btn">Import backup<input type="file" accept="application/json,.json" hidden id="file2"></label><button class="btn ghost" id="try">Try a sample trade</button></div>`);
    $<HTMLInputElement>('file2').onchange = (e) => importFile((e.target as HTMLInputElement).files?.[0]);
    $('try').onclick = () => void showTrade(SAMPLE);
}

async function goLive() {
    mode = 'live'; current = null;
    $('tab-live').classList.add('on'); $('tab-trades').classList.remove('on');
    $('side').hidden = true; $('bar').hidden = true; note(null);
    clearTradeMarks();
    await ws.chart.setMarket({ symbol: 'BTCUSDT', timeframe: '60' });
}

function goTrades() {
    mode = 'trades';
    $('tab-trades').classList.add('on'); $('tab-live').classList.remove('on');
    $('side').hidden = !trades.length;
    renderList();
    if (!trades.length) { $('bar').hidden = true; emptyState(); }
    else if (!current || current.id === SAMPLE.id) void showTrade(visible()[0] ?? trades[0]);
}

async function showTrade(t: Trade) {
    current = t; renderList();
    note('<h2>Loading candles…</h2>');
    const res = await candlesFor(t);
    if (current !== t) return;
    if ('error' in res) { clearTradeMarks(); renderBar(t, 'none'); note(`<h2>${esc(t.symbol)} #${t.number}</h2>${esc(res.error)}`); return; }
    note(null);
    clearTradeMarks();
    const chart = ws.chart, s = span(t);
    const pad = s ? Math.max(90 * 60e3, s.to - s.from) : 0;
    await chart.setMarket({ symbol: t.symbol || 'TRADE', timeframe: res.timeframe, data: res.bars, ...(s ? { visibleRange: { from: s.from - pad, to: s.to + pad } } : {}) });
    if (current !== t) return;
    renderBar(t, res.source);

    const long = t.direction !== 'short', net = netPnl(t);
    chart.marks.defineGroup({ id: 'ledgr', label: 'LEDGR trades' });
    const field = (label: string, value: string) => ({ type: 'field' as const, label, value });
    chart.marks.set([
        ...entries(t).map((e, i) => ({ id: `en${i}`, time: Date.parse(e.time), group: 'ledgr', title: long ? 'Buy (entry)' : 'Sell (entry)', glyph: { shape: 'circle' as const, color: long ? '#089981' : '#f23645', letter: long ? 'B' : 'S' }, tooltip: `Entry ${e.quantity} @ ${e.price}`, content: { panel: { items: [field('Price', String(e.price)), field('Size', String(e.quantity)), field('Time', new Date(e.time).toLocaleString())] } } })),
        ...exits(t).map((e, i) => ({ id: `ex${i}`, time: Date.parse(e.time), group: 'ledgr', title: long ? 'Sell (exit)' : 'Buy (exit)', glyph: { shape: 'circle' as const, color: '#d1d4dc', letter: long ? 'S' : 'B' }, tooltip: `Exit ${e.quantity} @ ${e.price}`, content: { panel: { items: [field('Price', String(e.price)), field('Size', String(e.quantity)), field('Net P&L', money(net))] } } })),
    ].filter((m) => Number.isFinite(m.time)));

    const entry = avgEntry(t);
    if (s && entry !== null && t.stopPrice !== null && t.targetPrice !== null) {
        const end = Math.max(s.to, s.from + 30 * 60e3);
        const d = chart.drawings.add('position', { paneId: 'price', props: { showLossSize: false }, anchors: [{ time: s.from, price: entry }, { time: end, price: t.stopPrice }, { time: end, price: t.targetPrice }] });
        if (d) { drawn.push(d.id); chart.drawings.lock(d.id); }
    } else if (s && entry !== null) {
        const last = exits(t).at(-1);
        if (last) {
            const d = chart.drawings.add('trendline', { paneId: 'price', anchors: [{ time: s.from, price: entry }, { time: Date.parse(last.time), price: last.price }] });
            if (d) { drawn.push(d.id); chart.drawings.update(d.id, { style: { lineColor: (net ?? 0) >= 0 ? '#089981' : '#f23645', lineWidth: 2, lineStyle: 'solid' } }); chart.drawings.lock(d.id); }
        }
    }
}

async function importFile(f: File | undefined) {
    if (!f) return;
    try {
        trades = readBackup(await f.text());
        store.set(trades);
        current = null;
        if (!trades.length) { goTrades(); note('<h2>No trades in that backup</h2>Log a trade in LEDGR, then download a new backup.'); return; }
        goTrades();
    } catch (err) {
        mode = 'trades'; $('tab-trades').classList.add('on'); $('tab-live').classList.remove('on');
        note(`<h2>Couldn’t read that file</h2>${esc((err as Error).message)}`);
    }
}

$('tab-live').onclick = () => { if (mode !== 'live') void goLive(); };
$('tab-trades').onclick = () => goTrades();
$('clear').onclick = () => { trades = []; store.clear(); current = null; clearTradeMarks(); goTrades(); };
$<HTMLInputElement>('file').onchange = (e) => { void importFile((e.target as HTMLInputElement).files?.[0]); (e.target as HTMLInputElement).value = ''; };
$<HTMLInputElement>('search').oninput = (e) => { query = (e.target as HTMLInputElement).value.trim().toLowerCase(); renderList(); };
for (const b of document.querySelectorAll<HTMLButtonElement>('#chips button')) b.onclick = () => {
    filter = b.dataset.f as typeof filter;
    document.querySelectorAll('#chips button').forEach((x) => x.classList.toggle('on', x === b));
    renderList();
};
$('list').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } });

// Drop a backup anywhere on the page.
let depth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; $('drop').hidden = false; } });
addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); depth = 0; $('drop').hidden = true; void importFile(e.dataTransfer?.files[0]); });

renderList();
}
