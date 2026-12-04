// LEDGR Charts: live crypto charts, plus every LEDGR trade replayed on the real candles.
// Drawn by LEDGR's own chart engine (./chart/LedgrChart.ts).
import { type Bar, type Indicator, LedgrChart } from './chart/LedgrChart';
import { FOREX, FOREX_NAMES, history, isForex, stream, SYMBOLS, TIMEFRAMES } from './market';
import { mountPaper } from './paperUi';
import { avgEntry, candlesFor, duration, entries, exits, money, netPnl, readBackup, rMultiple, SAMPLE, span, type Trade } from './ledgr';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const STORE = 'ledgr-charts:trades', PREFS = 'ledgr-charts:prefs';

export function startApp(): void {
    const css = getComputedStyle(document.documentElement), v = (n: string) => css.getPropertyValue(n).trim();
    const chart = new LedgrChart($('chart'), {
        bg: v('--bg'), grid: 'rgba(255,255,255,0.045)', text: v('--mute'), axis: v('--line'), up: v('--green'), down: v('--red'),
        cross: 'rgba(209,212,220,0.35)', accent: v('--accent'), font: getComputedStyle(document.body).fontFamily,
    });

    const prefs = load(PREFS, { symbol: 'BTCUSDT', tf: '1h', inds: ['ema21'] as Indicator[] });
    let trades: Trade[] = load<Trade[]>(STORE, []);
    let mode: 'live' | 'trades' = 'live';
    let current: Trade | null = null;
    let filter: 'all' | 'win' | 'loss' = 'all';
    let query = '';
    let stopLive: (() => void) | null = null;
    let liveToken = 0;
    let label = '';
    const paper = mountPaper($('paper'), chart, () => prefs.symbol);

    // ── toolbar ────────────────────────────────────────────────────────────
    const sym = $<HTMLSelectElement>('sym');
    sym.innerHTML = `<optgroup label="Crypto · live">${SYMBOLS.map((s) => `<option value="${s}">${s.replace('USDT', '/USDT')}</option>`).join('')}</optgroup>` +
        `<optgroup label="Forex & metals · every 20s">${FOREX.map((s) => `<option value="${s}">${FOREX_NAMES[s] ?? s}</option>`).join('')}</optgroup>`;
    sym.value = prefs.symbol;
    sym.onchange = () => { prefs.symbol = sym.value; save(PREFS, prefs); void goLive().then(() => paper.symbolChanged()); };
    $('tfs').innerHTML = TIMEFRAMES.map((t) => `<button data-tf="${t.id}">${t.label}</button>`).join('');
    const markTf = () => $('tfs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tf === prefs.tf));
    $('tfs').querySelectorAll('button').forEach((b) => (b.onclick = () => { prefs.tf = b.dataset.tf!; save(PREFS, prefs); markTf(); void goLive(); }));
    markTf();
    for (const i of prefs.inds) chart.setIndicator(i, true);
    $('inds').querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
        const i = b.dataset.i as Indicator;
        b.classList.toggle('on', prefs.inds.includes(i));
        b.onclick = () => { const on = !b.classList.contains('on'); b.classList.toggle('on', on); chart.setIndicator(i, on); prefs.inds = chart.indicators(); save(PREFS, prefs); };
    });
    $('shot').onclick = async () => {
        const blob = await chart.png();
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = `ledgr-chart-${Date.now()}.png`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const liveTools = (on: boolean) => { sym.hidden = !on; $('tfs').hidden = !on; };

    // ── legend ─────────────────────────────────────────────────────────────
    chart.onLegend((b: Bar | null, prev: Bar | null) => {
        if (!b) { $('legend').innerHTML = `<b>${esc(label)}</b>`; return; }
        const ch = prev ? ((b.c - prev.c) / prev.c) * 100 : 0, col = b.c >= b.o ? 'up' : 'down', f = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 6 });
        $('legend').innerHTML = `<b>${esc(label)}</b><span>O <i class="${col}">${f(b.o)}</i></span><span>H <i class="${col}">${f(b.h)}</i></span><span>L <i class="${col}">${f(b.l)}</i></span><span>C <i class="${col}">${f(b.c)}</i></span><span class="${ch >= 0 ? 'up' : 'down'}">${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%</span>`;
    });

    function note(html: string | null) { const n = $('note'); n.hidden = !html; n.innerHTML = html ? `<div>${html}</div>` : ''; }
    function clearTrade() { chart.setMarkers([]); chart.setPosition(null); chart.setPath(null); }

    async function goLive() {
        mode = 'live'; current = null;
        $('tab-live').classList.add('on'); $('tab-trades').classList.remove('on');
        $('side').hidden = true; $('bar').hidden = true; liveTools(true); paper.show(true);
        clearTrade(); stopLive?.(); stopLive = null;
        const token = ++liveToken, tf = TIMEFRAMES.find((t) => t.id === prefs.tf) ?? TIMEFRAMES[3];
        label = `${prefs.symbol.replace('USDT', '/USDT')} · ${tf.label}`;
        note('<h2>Loading…</h2>');
        try {
            const bars = await history(prefs.symbol, tf.id);
            if (token !== liveToken) return;
            chart.setData(bars, tf.ms);
            chart.setLastPriceLine(true);
            note(null);
            const s0 = prefs.symbol;
            paper.onPrice(s0, bars[bars.length - 1].c);
            stopLive = stream(s0, tf.id, (b) => { if (token === liveToken) { chart.update(b); paper.onPrice(s0, b.c); } });
        } catch (e) {
            if (token === liveToken) note(isForex(prefs.symbol)
                ? `<h2>Couldn’t load ${esc(prefs.symbol)}</h2>${esc(e instanceof Error ? e.message : 'Try again in a moment.')}`
                : '<h2>Couldn’t load live prices</h2>Binance didn’t answer. Check your connection and try again.');
        }
    }

    const visible = () => trades.filter((t) => {
        const n = netPnl(t);
        if (filter === 'win' && !(n !== null && n > 0)) return false;
        if (filter === 'loss' && !(n !== null && n < 0)) return false;
        return !query || `${t.symbol} ${t.setup ?? ''}`.toLowerCase().includes(query);
    });

    function renderSummary() {
        const nets = trades.map(netPnl).filter((n): n is number => n !== null);
        const wins = nets.filter((n) => n > 0).length, rs = trades.map(rMultiple).filter((r): r is number => r !== null), total = nets.reduce((a, b) => a + b, 0);
        const cell = (l: string, val: string, cls = '') => `<div><small>${l}</small><strong class="${cls}">${val}</strong></div>`;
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
            const net = netPnl(t), li = document.createElement('li'), b = document.createElement('button'), r = rMultiple(t);
            if (t.id === current?.id) b.className = 'on';
            const tone = net === null ? '' : net >= 0 ? 'up' : 'down';
            b.innerHTML = `<span class="tick ${tone}"></span><span><span class="sym">${esc(t.symbol || 'Trade')}</span>${t.direction ? `<span class="dir">${t.direction === 'long' ? 'LONG' : 'SHORT'}</span>` : ''}</span><span class="pnl ${tone}">${money(net)}</span><span class="meta">#${t.number} · ${esc(t.date)}${r !== null ? ` · ${r.toFixed(1)}R` : ''}${t.setup ? ' · ' + esc(t.setup) : ''}</span>`;
            b.onclick = () => void showTrade(t);
            li.append(b); list.append(li);
        }
    }

    function renderBar(t: Trade, source: string) {
        const net = netPnl(t), r = rMultiple(t), en = avgEntry(t), ex = exits(t), dur = duration(t);
        const exitAvg = ex.length ? ex.reduce((s, e) => s + e.price * e.quantity, 0) / ex.reduce((s, e) => s + e.quantity, 0) : null;
        const rows = visible(), i = rows.findIndex((x) => x.id === t.id);
        const stat = (l: string, val: string, cls = '') => `<div class="stat"><small>${l}</small><strong class="${cls}">${val}</strong></div>`;
        const fmt = (x: number | null) => x === null ? '—' : x.toLocaleString('en-US', { maximumFractionDigits: 5 });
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
        $<HTMLInputElement>('file2').onchange = (e) => void importFile((e.target as HTMLInputElement).files?.[0]);
        $('try').onclick = () => void showTrade(SAMPLE);
    }

    function goTrades() {
        mode = 'trades';
        stopLive?.(); stopLive = null; liveToken++;
        $('tab-trades').classList.add('on'); $('tab-live').classList.remove('on');
        $('side').hidden = !trades.length; liveTools(false); paper.show(false);
        renderList();
        if (!trades.length) { $('bar').hidden = true; emptyState(); }
        else if (!current || current.id === SAMPLE.id) void showTrade(visible()[0] ?? trades[0]);
    }

    async function showTrade(t: Trade) {
        stopLive?.(); stopLive = null; liveToken++; liveTools(false); paper.show(false);
        current = t; renderList();
        note('<h2>Loading candles…</h2>');
        const res = await candlesFor(t);
        if (current !== t) return;
        clearTrade();
        if ('error' in res) { renderBar(t, 'none'); note(`<h2>${esc(t.symbol)} #${t.number}</h2>${esc(res.error)}`); return; }
        note(null);
        label = t.id === SAMPLE.id ? `${t.symbol} · sample` : `${t.symbol} · trade #${t.number}`;
        chart.setData(res.bars, res.tf);
        chart.setLastPriceLine(false);
        renderBar(t, res.source);
        const long = t.direction !== 'short', s = span(t), entry = avgEntry(t), net = netPnl(t);
        chart.setMarkers([
            ...entries(t).map((e) => ({ t: Date.parse(e.time), price: e.price, side: (long ? 'buy' : 'sell') as 'buy' | 'sell', label: `${long ? 'Buy' : 'Sell'} ${e.quantity}` })),
            ...exits(t).map((e) => ({ t: Date.parse(e.time), price: e.price, side: (long ? 'sell' : 'buy') as 'buy' | 'sell', label: `Exit ${money(net)}`, color: '#5d606b' })),
        ].filter((m) => Number.isFinite(m.t)));
        if (s && entry !== null && t.stopPrice !== null && t.targetPrice !== null) {
            chart.setPosition({ from: s.from, to: Math.max(s.to, s.from + 30 * 60e3), entry, stop: t.stopPrice, target: t.targetPrice, long });
        }
        const last = exits(t).at(-1);
        if (s && entry !== null && last) chart.setPath({ t1: s.from, p1: entry, t2: Date.parse(last.time), p2: last.price, color: (net ?? 0) >= 0 ? '#089981' : '#f23645' });
        if (s) chart.fit(s.from, s.to);
    }

    async function importFile(f: File | undefined) {
        if (!f) return;
        try {
            trades = readBackup(await f.text());
            save(STORE, trades);
            current = null;
            goTrades();
            if (!trades.length) note('<h2>No trades in that backup</h2>Log a trade in LEDGR, then download a new backup.');
        } catch (err) {
            goTrades();
            note(`<h2>Couldn’t read that file</h2>${esc((err as Error).message)}`);
        }
    }

    $('tab-live').onclick = () => { if (mode !== 'live') void goLive(); };
    $('tab-trades').onclick = () => goTrades();
    $('clear').onclick = () => { trades = []; try { localStorage.removeItem(STORE); } catch { /* ignore */ } current = null; clearTrade(); goTrades(); };
    $<HTMLInputElement>('file').onchange = (e) => { void importFile((e.target as HTMLInputElement).files?.[0]); (e.target as HTMLInputElement).value = ''; };
    $<HTMLInputElement>('search').oninput = (e) => { query = (e.target as HTMLInputElement).value.trim().toLowerCase(); renderList(); };
    document.querySelectorAll<HTMLButtonElement>('#chips button').forEach((b) => (b.onclick = () => {
        filter = b.dataset.f as typeof filter;
        document.querySelectorAll('#chips button').forEach((x) => x.classList.toggle('on', x === b));
        renderList();
    }));
    $('list').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } });

    let depth = 0;
    addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; $('drop').hidden = false; } });
    addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').hidden = true; } });
    addEventListener('dragover', (e) => e.preventDefault());
    addEventListener('drop', (e) => { e.preventDefault(); depth = 0; $('drop').hidden = true; void importFile(e.dataTransfer?.files[0]); });

    renderList();
    void goLive();
}
