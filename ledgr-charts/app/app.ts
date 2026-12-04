// LEDGR Charts: live crypto charts, plus every LEDGR trade replayed on the real candles.
// Drawn by LEDGR's own chart engine (./chart/LedgrChart.ts).
import { type Bar, type ChartType, type DrawKind, type Drawing, type Indicator, LedgrChart, type Marker } from './chart/LedgrChart';
import { FOREX, FOREX_NAMES, history, isForex, stream, SYMBOLS, TIMEFRAMES } from './market';
import { mountPaper } from './paperUi';
import { avgEntry, candlesFor, duration, entries, exits, money, netPnl, readBackup, rMultiple, SAMPLE, span, type Trade } from './ledgr';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const STORE = 'ledgr-charts:trades', PREFS = 'ledgr-charts:prefs', DRAW = 'ledgr-charts:draw:';
const pretty = (s: string) => (s.includes('/') ? s : s.replace('USDT', '/USDT'));
const fmtP = (p: number) => p.toLocaleString('en-US', { maximumFractionDigits: p < 10 ? 5 : 2 });
const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;

export function startApp(): void {
    const css = getComputedStyle(document.documentElement), v = (n: string) => css.getPropertyValue(n).trim();
    const chart = new LedgrChart($('chart'), {
        bg: v('--bg'), grid: 'rgba(255,255,255,0.04)', text: v('--mute'), axis: v('--line'), up: v('--green'), down: v('--red'),
        cross: 'rgba(255,255,255,0.28)', accent: v('--blue'), font: getComputedStyle(document.body).fontFamily,
    });

    const prefs = { symbol: 'BTCUSDT', tf: '1h', inds: ['ema21'] as Indicator[], type: 'candles' as ChartType, right: 'paper', ...load<Record<string, unknown>>(PREFS, {}) } as
        { symbol: string; tf: string; inds: Indicator[]; type: ChartType; right: string };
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
    const indBoxes = [...$('inds').querySelectorAll<HTMLInputElement>('input[data-i]')];
    const markInds = () => { const on = chart.indicators(); indBoxes.forEach((b) => (b.checked = on.includes(b.dataset.i as Indicator))); $('indcount').textContent = on.length ? String(on.length) : ''; };
    indBoxes.forEach((b) => (b.onchange = () => { chart.setIndicator(b.dataset.i as Indicator, b.checked); prefs.inds = chart.indicators(); save(PREFS, prefs); markInds(); }));
    markInds();
    const menu = $<HTMLDetailsElement>('indmenu');
    menu.addEventListener('toggle', () => {
        if (!menu.open) return;
        const r = menu.querySelector('summary')!.getBoundingClientRect();
        Object.assign($('inds').style, { left: `${Math.max(8, Math.min(r.left, innerWidth - 216))}px`, top: `${r.bottom}px` });
    });
    document.addEventListener('pointerdown', (e) => { if (menu.open && !menu.contains(e.target as Node)) menu.open = false; });
    const ctype = $<HTMLSelectElement>('ctype');
    ctype.value = prefs.type; chart.setType(prefs.type);
    ctype.onchange = () => { prefs.type = ctype.value as ChartType; save(PREFS, prefs); chart.setType(prefs.type); };
    const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.querySelector('main')!.requestFullscreen?.(); };
    $('full').onclick = toggleFull;
    $('shot').onclick = async () => {
        const blob = await chart.png();
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = `ledgr-chart-${Date.now()}.png`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const liveTools = (on: boolean) => {
        sym.hidden = !on; $('tfs').hidden = !on; $('replaybtn').hidden = !on; $('rail').hidden = !on;
        $('right').hidden = !on || (prefs.right === 'none' && !matchMedia('(max-width:760px)').matches);
    };

    // ── toasts + sound ─────────────────────────────────────────────────────
    function toast(html: string) {
        const n = document.createElement('div');
        n.className = 'toast'; n.innerHTML = html; document.body.append(n);
        setTimeout(() => n.remove(), 4500);
    }
    function beep() {
        try {
            const a = new AudioContext(), o = a.createOscillator(), g = a.createGain();
            o.frequency.value = 880; o.connect(g); g.connect(a.destination);
            g.gain.setValueAtTime(0.15, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.7);
            o.start(); o.stop(a.currentTime + 0.7);
        } catch { /* no audio */ }
    }

    // ── drawings (saved per chart in this browser) ─────────────────────────
    let drawKey = '';
    const useDrawings = (key: string) => { drawKey = key; chart.setDrawings(key ? load<Drawing[]>(DRAW + key, []) : []); renderAlerts(); };
    chart.onDrawingsChange((d) => { if (drawKey) save(DRAW + drawKey, d); renderAlerts(); if (d.some((x) => x.kind === 'alert')) askNotify(); });
    const toolBtns = [...$('dtools').querySelectorAll<HTMLButtonElement>('button[data-tool]')];
    const markTool = (t: DrawKind | null) => toolBtns.forEach((b) => b.classList.toggle('on', b.dataset.tool === (t ?? 'cursor')));
    chart.onToolChange(markTool); markTool(null);
    toolBtns.forEach((b) => (b.onclick = () => { const t = b.dataset.tool === 'cursor' ? null : (b.dataset.tool as DrawKind); chart.setTool(chart.currentTool() === t ? null : t); }));
    chart.onSelect((id) => { $<HTMLButtonElement>('del').disabled = !id; });
    $('del').onclick = () => chart.deleteSelected();
    $('delall').onclick = () => {
        const n = chart.drawingList().length;
        if (!n || !confirm(`Remove all ${n} drawing${n > 1 ? 's' : ''} on this chart?`)) return;
        chart.setDrawings([]); if (drawKey) save(DRAW + drawKey, []); renderAlerts();
    };
    const magnet = $('magnet');
    magnet.onclick = () => { const on = !magnet.classList.contains('on'); magnet.classList.toggle('on', on); chart.setMagnet(on); };

    // ── price alerts ───────────────────────────────────────────────────────
    let asked = false, lastSeen: number | null = null;
    function askNotify() { if (asked || !('Notification' in window) || Notification.permission !== 'default') return; asked = true; void Notification.requestPermission(); }
    function checkAlerts(price: number) {
        const prev = lastSeen; lastSeen = price;
        if (prev === null || mode !== 'live' || rp) return;
        for (const d of chart.drawingList().filter((x) => x.kind === 'alert')) {
            const lv = d.pts[0].p;
            if (!((prev < lv && price >= lv) || (prev > lv && price <= lv))) continue;
            chart.removeDrawing(d.id);
            const text = `${pretty(prefs.symbol)} ${price >= prev ? 'rose to' : 'fell to'} ${fmtP(lv)}`;
            toast(`<b>Alert</b> · ${esc(text)}`); beep();
            if ('Notification' in window && Notification.permission === 'granted') try { new Notification('LEDGR Charts alert', { body: text, icon: '/icon-192.png' }); } catch { /* ignore */ }
        }
    }
    function renderAlerts() {
        const al = chart.drawingList().filter((x) => x.kind === 'alert');
        $('alerts').innerHTML = al.length
            ? al.map((a) => `<div class="pp-row"><div><b>${fmtP(a.pts[0].p)}</b><small>Rings when price crosses it</small></div><div class="pp-r"><button data-rm="${a.id}">Remove</button></div></div>`).join('')
            : '<p class="pp-empty">Pick the bell tool on the left, then click the chart. You get a sound and a notification when price crosses it, while this page is open.</p>';
        $('alerts').querySelectorAll<HTMLButtonElement>('[data-rm]').forEach((b) => (b.onclick = () => chart.removeDrawing(b.dataset.rm!)));
    }

    // ── right panel: watchlist / paper ─────────────────────────────────────
    const wl: Record<string, { p: number; ch: number | null }> = {};
    function renderWatch() {
        const row = (s: string, name: string) => {
            const q = wl[s], ch = q?.ch ?? null;
            return `<button class="wl-row${s === prefs.symbol ? ' on' : ''}" data-s="${s}"><span><b>${esc(name)}</b><small>${isForex(s) ? 'Forex · every 20s' : 'Crypto · live'}</small></span><span>${q ? fmtP(q.p) : '—'}</span><span class="ch ${ch === null ? '' : ch >= 0 ? 'up' : 'down'}">${ch === null ? '' : `${signed(ch)}%`}</span></button>`;
        };
        $('watch').innerHTML = `<div class="wl-head">Crypto · 24h change</div>${SYMBOLS.map((s) => row(s, pretty(s))).join('')}<div class="wl-head">Forex & metals</div>${FOREX.map((s) => row(s, FOREX_NAMES[s] ?? s)).join('')}`;
        $('watch').querySelectorAll<HTMLButtonElement>('.wl-row').forEach((b) => (b.onclick = () => { if (rp) return; sym.value = b.dataset.s!; sym.dispatchEvent(new Event('change')); }));
    }
    async function pollWatch() {
        if (document.hidden || $('r-watch').hidden || $('right').hidden) return;
        try {
            const r = await fetch(`https://data-api.binance.vision/api/v3/ticker/24hr?type=MINI&symbols=${encodeURIComponent(JSON.stringify(SYMBOLS))}`);
            if (r.ok) for (const x of (await r.json()) as { symbol: string; lastPrice: string; openPrice: string }[]) wl[x.symbol] = { p: +x.lastPrice, ch: (+x.lastPrice / +x.openPrice - 1) * 100 };
        } catch { /* offline */ }
        renderWatch();
    }
    setInterval(() => void pollWatch(), 5000);
    type Panel = 'watch' | 'alerts' | 'paper' | 'none';
    const rtab = (r: Panel) => {
        prefs.right = r; save(PREFS, prefs);
        $('r-watch').hidden = r !== 'watch'; $('r-alerts').hidden = r !== 'alerts'; $('r-paper').hidden = r !== 'paper';
        if (!$('rail').hidden) $('right').hidden = r === 'none';
        document.querySelectorAll<HTMLButtonElement>('.rtabs button, .rail button').forEach((b) => b.classList.toggle('on', b.dataset.r === r));
        if (r === 'watch') { renderWatch(); void pollWatch(); }
    };
    // Rail: click a panel to open it, click it again to close the side panel (more room for the chart).
    document.querySelectorAll<HTMLButtonElement>('.rail button').forEach((b) => (b.onclick = () => rtab(prefs.right === b.dataset.r ? 'none' : (b.dataset.r as Panel))));
    document.querySelectorAll<HTMLButtonElement>('.rtabs button').forEach((b) => (b.onclick = () => rtab(b.dataset.r as Panel)));
    rtab((['watch', 'alerts', 'paper', 'none'] as Panel[]).includes(prefs.right as Panel) ? (prefs.right as Panel) : 'paper');

    // ── bar replay: pick a past candle, then play the market forward and practise ──
    let rp: { all: Bar[]; k: number; timer: number | null; speed: number; pos: { long: boolean; entry: number } | null; done: number[]; marks: Marker[] } | null = null;
    let picking = false;
    const tfNow = () => TIMEFRAMES.find((t) => t.id === prefs.tf) ?? TIMEFRAMES[3];
    $('replaybtn').onclick = () => {
        if (rp) { void goLive(); return; }
        if (picking) { picking = false; chart.pick(null); $('replaybtn').classList.remove('on'); return; }
        if (chart.data().length < 60) { toast('Wait for the chart to load first.'); return; }
        picking = true; $('replaybtn').classList.add('on');
        toast('Click the candle you want to start from. Everything after it gets hidden.');
        chart.pick((t) => { picking = false; beginReplay(t); });
    };
    function beginReplay(t: number) {
        const all = chart.data().slice(), k = all.findIndex((b) => b.t > t);
        if (k === -1 || k < 30) { $('replaybtn').classList.remove('on'); toast(k === -1 ? 'Pick an older candle so there is something to play.' : 'Pick a later candle so there is some history before it.'); return; }
        stopLive?.(); stopLive = null; liveToken++;
        paper.show(false);
        rp = { all, k, timer: null, speed: 1, pos: null, done: [], marks: [] };
        chart.setData(all.slice(0, k), tfNow().ms);
        label = `${pretty(prefs.symbol)} · ${tfNow().label} · replay`;
        $('rbar').hidden = false; sym.hidden = true; $('tfs').hidden = true;
        document.querySelectorAll('#r-speed button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-s') === '1'));
        renderReplay();
    }
    function endReplay() {
        if (rp?.timer) clearInterval(rp.timer);
        rp = null; picking = false; chart.pick(null);
        $('rbar').hidden = true; $('replaybtn').classList.remove('on');
    }
    function rStep() {
        if (!rp) return;
        if (rp.k >= rp.all.length) { rPause(); toast('Replay reached the present.'); return; }
        chart.update(rp.all[rp.k++]); chart.follow(); renderReplay();
    }
    function rPause() { if (rp?.timer) { clearInterval(rp.timer); rp.timer = null; } renderReplay(); }
    function rPlay() { if (!rp) return; if (rp.timer) { rPause(); return; } rp.timer = window.setInterval(rStep, 1000 / rp.speed); renderReplay(); }
    const rNow = () => rp!.all[rp!.k - 1];
    function rOpen(long: boolean) {
        if (!rp || rp.pos) return;
        const b = rNow(); rp.pos = { long, entry: b.c };
        rp.marks.push({ t: b.t, price: b.c, side: long ? 'buy' : 'sell', label: long ? 'Buy' : 'Sell' });
        chart.setMarkers(rp.marks); renderReplay();
    }
    function rClose() {
        if (!rp?.pos) return;
        const b = rNow(), pct = ((b.c - rp.pos.entry) / rp.pos.entry) * 100 * (rp.pos.long ? 1 : -1);
        rp.done.push(pct);
        rp.marks.push({ t: b.t, price: b.c, side: rp.pos.long ? 'sell' : 'buy', label: `${signed(pct)}%`, color: '#5d606b' });
        rp.pos = null; chart.setMarkers(rp.marks); renderReplay();
    }
    function renderReplay() {
        if (!rp) return;
        $('r-play').textContent = rp.timer ? '⏸ Pause' : '▶ Play';
        $<HTMLButtonElement>('r-buy').disabled = $<HTMLButtonElement>('r-sell').disabled = !!rp.pos;
        $<HTMLButtonElement>('r-close').disabled = !rp.pos;
        const b = rNow(), cls = (v: number) => (v >= 0 ? 'up' : 'down');
        const open = rp.pos ? ((b.c - rp.pos.entry) / rp.pos.entry) * 100 * (rp.pos.long ? 1 : -1) : null;
        const tot = rp.done.reduce((x, y) => x + y, 0), wins = rp.done.filter((x) => x > 0).length;
        $('r-stats').innerHTML = `<b>${new Date(b.t).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</b> · ${rp.all.length - rp.k} candles left` +
            (open !== null ? ` · Open <b class="${cls(open)}">${signed(open)}%</b>` : '') +
            (rp.done.length ? ` · Session <b class="${cls(tot)}">${signed(tot)}%</b> over ${rp.done.length} trade${rp.done.length > 1 ? 's' : ''} (${Math.round((wins / rp.done.length) * 100)}% wins)` : ' · Practice: Buy or Sell, then Close');
    }
    $('r-exit').onclick = () => void goLive();
    $('r-play').onclick = rPlay;
    $('r-step').onclick = () => { rPause(); rStep(); };
    $('r-buy').onclick = () => rOpen(true);
    $('r-sell').onclick = () => rOpen(false);
    $('r-close').onclick = rClose;
    document.querySelectorAll<HTMLButtonElement>('#r-speed button').forEach((b) => (b.onclick = () => {
        if (!rp) return;
        rp.speed = +b.dataset.s!;
        document.querySelectorAll('#r-speed button').forEach((x) => x.classList.toggle('on', x === b));
        if (rp.timer) { clearInterval(rp.timer); rp.timer = window.setInterval(rStep, 1000 / rp.speed); }
    }));

    // ── keyboard ───────────────────────────────────────────────────────────
    const KEYS: Record<string, DrawKind> = { KeyT: 'trend', KeyR: 'ray', KeyH: 'hline', KeyB: 'rect', KeyF: 'fib', KeyM: 'measure', KeyL: 'long', KeyS: 'short', KeyA: 'alert' };
    addEventListener('keydown', (e) => {
        const tag = (e.target as HTMLElement).tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || $('app').hidden) return;
        if (e.key === 'Escape') { if (chart.cancel()) return; if (picking) { $('replaybtn').click(); return; } if (rp) void goLive(); return; }
        if ((e.key === 'Delete' || e.key === 'Backspace') && chart.deleteSelected()) { e.preventDefault(); return; }
        if (rp && e.key === ' ') { e.preventDefault(); rPlay(); return; }
        if (rp && e.key === 'ArrowRight') { e.preventDefault(); rPause(); rStep(); return; }
        if (e.altKey && KEYS[e.code]) { e.preventDefault(); chart.setTool(KEYS[e.code]); return; }
        if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey) toggleFull();
    });

    // ── legend ─────────────────────────────────────────────────────────────
    chart.onLegend((b: Bar | null, prev: Bar | null) => {
        if (!b) { $('legend').innerHTML = `<b>${esc(label)}</b>`; return; }
        const ch = prev ? ((b.c - prev.c) / prev.c) * 100 : 0, col = b.c >= b.o ? 'up' : 'down', f = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 6 });
        $('legend').innerHTML = `<b>${esc(label)}</b><span>O <i class="${col}">${f(b.o)}</i></span><span>H <i class="${col}">${f(b.h)}</i></span><span>L <i class="${col}">${f(b.l)}</i></span><span>C <i class="${col}">${f(b.c)}</i></span><span class="${ch >= 0 ? 'up' : 'down'}">${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%</span>`;
    });

    function note(html: string | null) { const n = $('note'); n.hidden = !html; n.innerHTML = html ? `<div>${html}</div>` : ''; }
    function clearTrade() { chart.setMarkers([]); chart.setPosition(null); chart.setPath(null); }

    async function goLive() {
        endReplay();
        mode = 'live'; current = null; lastSeen = null;
        $('tab-live').classList.add('on'); $('tab-trades').classList.remove('on');
        $('side').hidden = true; $('bar').hidden = true; liveTools(true); paper.show(true); void pollWatch();
        clearTrade(); stopLive?.(); stopLive = null;
        const token = ++liveToken, tf = tfNow();
        label = `${pretty(prefs.symbol)} · ${tf.label}`;
        useDrawings('sym:' + prefs.symbol);
        if (!$('r-watch').hidden) renderWatch();
        note('<h2>Loading…</h2>');
        try {
            const bars = await history(prefs.symbol, tf.id);
            if (token !== liveToken) return;
            chart.setData(bars, tf.ms);
            chart.setLastPriceLine(true);
            note(null);
            const s0 = prefs.symbol;
            const seen = (c: number) => { paper.onPrice(s0, c); checkAlerts(c); if (isForex(s0)) wl[s0] = { p: c, ch: null }; };
            seen(bars[bars.length - 1].c);
            stopLive = stream(s0, tf.id, (b) => { if (token === liveToken) { chart.update(b); seen(b.c); } });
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
        mode = 'trades'; endReplay();
        stopLive?.(); stopLive = null; liveToken++;
        $('tab-trades').classList.add('on'); $('tab-live').classList.remove('on');
        $('side').hidden = !trades.length; liveTools(false); paper.show(false);
        renderList();
        if (!trades.length) { $('bar').hidden = true; useDrawings(''); emptyState(); }
        else if (!current || current.id === SAMPLE.id) void showTrade(visible()[0] ?? trades[0]);
    }

    async function showTrade(t: Trade) {
        stopLive?.(); stopLive = null; liveToken++; liveTools(false); paper.show(false);
        current = t; renderList(); useDrawings('trade:' + t.id);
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
