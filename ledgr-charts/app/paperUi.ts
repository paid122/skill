// The paper-trading panel beside the live chart, and its lines on the chart.
import type { LedgrChart, Marker, PriceLine } from './chart/LedgrChart';
import { checkLevels, checkTriggers, close, equity, FEE, loadAccount, open, openPnl, prices, rOf, saveAccount, START, toCsv, type PaperTrade } from './paper';

const UP = '#089981', DOWN = '#f23645', GREY = '#5d606b';
const usd = (v: number, sign = false) => `${sign ? (v < 0 ? '-' : '+') : v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dp = (p: number) => (p >= 1000 ? 2 : p >= 1 ? 4 : 6);
const round = (v: number, p: number) => +v.toFixed(dp(p));
const pretty = (s: string) => s.replace('USDT', '/USDT');

export function mountPaper(el: HTMLElement, chart: LedgrChart, symbol: () => string) {
    const acct = loadAccount();
    const last: Record<string, number> = {};
    const t = { side: 'long' as 'long' | 'short', amount: 1000, stopOn: true, targetOn: true, stop: null as number | null, target: null as number | null };
    let visible = false;

    el.innerHTML = `
      <div class="pp-head"><span>Paper trading</span><button id="pp-reset" title="Start again with $${START.toLocaleString()}">Reset</button></div>
      <div class="pp-stats" id="pp-stats"></div>
      <div class="pp-ticket">
        <div class="pp-side"><button data-s="long">Buy</button><button data-s="short">Sell</button></div>
        <label class="pp-f">Amount (USD)<input id="pp-amt" type="number" min="1" step="any" inputmode="decimal"></label>
        <div class="pp-pct"><button data-p="0.1">10%</button><button data-p="0.25">25%</button><button data-p="0.5">50%</button><button data-p="1">Max</button></div>
        <div class="pp-lv"><label><input type="checkbox" id="pp-son"> Stop</label><input id="pp-stop" type="number" step="any" inputmode="decimal"></div>
        <div class="pp-lv"><label><input type="checkbox" id="pp-ton"> Target</label><input id="pp-tgt" type="number" step="any" inputmode="decimal"></div>
        <div class="pp-info" id="pp-info"></div>
        <p class="pp-err" id="pp-err" hidden></p>
        <button class="pp-go" id="pp-go"></button>
      </div>
      <div class="pp-sec"><span>Open positions</span><b id="pp-on"></b></div>
      <div id="pp-pos"></div>
      <div class="pp-sec"><span>History</span><button id="pp-csv" title="Download a CSV you can import in LEDGR (Import trades)">Export for LEDGR</button></div>
      <div id="pp-hist"></div>
      <p class="pp-note">Practice money only. Orders fill at the live price with a ${FEE * 100}% fee each side. Not financial advice.</p>`;
    const q = <T extends HTMLElement = HTMLElement>(id: string) => el.querySelector<T>('#' + id)!;

    const price = () => last[symbol()] ?? chart.lastPrice();
    function defaults(force = false) {
        const p = price(); if (!p) return;
        if (force || t.stop === null) t.stop = round(p * (t.side === 'long' ? 0.99 : 1.01), p);
        if (force || t.target === null) t.target = round(p * (t.side === 'long' ? 1.02 : 0.98), p);
        q<HTMLInputElement>('pp-stop').value = String(t.stop); q<HTMLInputElement>('pp-tgt').value = String(t.target);
    }

    function ticketInfo() {
        const p = price();
        el.querySelectorAll<HTMLButtonElement>('.pp-side button').forEach((b) => b.classList.toggle('on', b.dataset.s === t.side));
        q('pp-go').textContent = `${t.side === 'long' ? 'Buy' : 'Sell'} ${pretty(symbol())}`;
        q('pp-go').className = `pp-go ${t.side}`;
        q<HTMLInputElement>('pp-stop').disabled = !t.stopOn; q<HTMLInputElement>('pp-tgt').disabled = !t.targetOn;
        if (!p) { q('pp-info').textContent = 'Waiting for price…'; return; }
        const qty = t.amount / p, stop = t.stopOn ? t.stop : null, tgt = t.targetOn ? t.target : null;
        const risk = stop !== null ? Math.abs(p - stop) * qty : null, reward = tgt !== null ? Math.abs(tgt - p) * qty : null;
        q('pp-info').innerHTML = `<span>Price <b>${p.toLocaleString('en-US', { maximumFractionDigits: dp(p) })}</b></span><span>Qty <b>${+qty.toFixed(6)}</b></span>` +
            (risk !== null ? `<span>Risk <b class="down">${usd(risk)}</b></span>` : '') + (reward !== null ? `<span>Reward <b class="up">${usd(reward)}</b></span>` : '') +
            (risk && reward ? `<span>R:R <b>${(reward / risk).toFixed(2)}</b></span>` : '') + `<span>Fee <b>${usd(t.amount * FEE)}</b></span>`;
    }

    function err(m: string | null) { const e = q('pp-err'); e.hidden = !m; e.textContent = m ?? ''; }

    function render() {
        const sym = symbol(), eq = equity(acct, { ...last }), openP = acct.positions.reduce((s, p) => s + openPnl(p, last[p.symbol] ?? p.entry), 0), ret = ((eq - acct.start) / acct.start) * 100;
        q('pp-stats').innerHTML = `<div><small>Equity</small><strong>${usd(eq)}</strong></div><div><small>Return</small><strong class="${ret >= 0 ? 'up' : 'down'}">${ret >= 0 ? '+' : ''}${ret.toFixed(2)}%</strong></div>` +
            `<div><small>Cash</small><strong>${usd(acct.cash)}</strong></div><div><small>Open P&L</small><strong class="${openP >= 0 ? 'up' : 'down'}">${usd(openP, true)}</strong></div>`;
        q('pp-on').textContent = acct.positions.length ? String(acct.positions.length) : '';
        q('pp-pos').innerHTML = acct.positions.length ? acct.positions.map((p) => {
            const lp = last[p.symbol] ?? p.entry, pnl = openPnl(p, lp);
            return `<div class="pp-row"><div><b>${pretty(p.symbol)}</b> <span class="pill ${p.side}">${p.side === 'long' ? 'LONG' : 'SHORT'}</span><small>${+p.qty.toFixed(6)} @ ${p.entry.toLocaleString('en-US', { maximumFractionDigits: dp(p.entry) })}${p.stop !== null ? ` · SL ${p.stop}` : ''}${p.target !== null ? ` · TP ${p.target}` : ''}</small></div><div class="pp-r"><b class="${pnl >= 0 ? 'up' : 'down'}">${usd(pnl, true)}</b><button data-close="${p.id}">Close</button></div></div>`;
        }).join('') : '<p class="pp-empty">No open positions.</p>';
        q('pp-hist').innerHTML = acct.history.length ? acct.history.slice(0, 30).map((h) => {
            const r = rOf(h);
            return `<div class="pp-row"><div><b>${pretty(h.symbol)}</b> <span class="pill ${h.side}">${h.side === 'long' ? 'LONG' : 'SHORT'}</span><small>${h.entry} → ${h.exit} · ${h.reason === 'manual' ? 'closed' : h.reason === 'stop' ? 'stopped' : 'target hit'}</small></div><div class="pp-r"><b class="${h.pnl >= 0 ? 'up' : 'down'}">${usd(h.pnl, true)}</b><small>${r !== null ? `${r.toFixed(2)}R` : ''}</small></div></div>`;
        }).join('') : '<p class="pp-empty">Closed trades show here.</p>';
        el.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((b) => (b.onclick = () => {
            const p = acct.positions.find((x) => x.id === b.dataset.close); if (!p) return;
            const t2 = close(acct, p.id, last[p.symbol] ?? p.entry, 'manual'); if (t2) notify(t2);
            render();
        }));
        ticketInfo();
        drawOnChart(sym);
    }

    function drawOnChart(sym: string) {
        if (!visible) { chart.setLines([]); chart.setMarkers([]); return; }
        const lines: PriceLine[] = [];
        for (const p of acct.positions.filter((x) => x.symbol === sym)) {
            const pnl = openPnl(p, last[sym] ?? p.entry);
            lines.push({ id: `e:${p.id}`, price: p.entry, color: GREY, label: `${p.side === 'long' ? 'Long' : 'Short'} ${usd(pnl, true)}` });
            if (p.stop !== null) lines.push({ id: `s:${p.id}`, price: p.stop, color: DOWN, label: 'SL', draggable: true });
            if (p.target !== null) lines.push({ id: `t:${p.id}`, price: p.target, color: UP, label: 'TP', draggable: true });
        }
        if (t.stopOn && t.stop !== null) lines.push({ id: 'ticket:stop', price: t.stop, color: DOWN, label: 'New stop', draggable: true, dashed: true });
        if (t.targetOn && t.target !== null) lines.push({ id: 'ticket:target', price: t.target, color: UP, label: 'New target', draggable: true, dashed: true });
        chart.setLines(lines);
        const marks: Marker[] = [];
        for (const p of acct.positions.filter((x) => x.symbol === sym)) marks.push({ t: p.openedAt, price: p.entry, side: p.side === 'long' ? 'buy' : 'sell', label: p.side === 'long' ? 'Buy' : 'Sell' });
        for (const h of acct.history.filter((x) => x.symbol === sym).slice(0, 20)) {
            marks.push({ t: h.openedAt, price: h.entry, side: h.side === 'long' ? 'buy' : 'sell', label: h.side === 'long' ? 'Buy' : 'Sell' });
            marks.push({ t: h.closedAt, price: h.exit, side: h.side === 'long' ? 'sell' : 'buy', label: usd(h.pnl, true), color: h.pnl >= 0 ? UP : DOWN });
        }
        chart.setMarkers(marks);
    }

    function notify(tr: PaperTrade) {
        const n = document.createElement('div');
        n.className = 'toast';
        n.innerHTML = `${pretty(tr.symbol)} ${tr.reason === 'stop' ? 'stopped out' : tr.reason === 'target' ? 'hit target' : 'closed'}: <b class="${tr.pnl >= 0 ? 'up' : 'down'}">${usd(tr.pnl, true)}</b>`;
        document.body.append(n);
        setTimeout(() => n.remove(), 4000);
    }

    // Dragging lines on the chart.
    chart.onLineDrag((id, raw, done) => {
        const p0 = price() ?? raw, v = round(raw, p0);
        if (id === 'ticket:stop') { t.stop = v; q<HTMLInputElement>('pp-stop').value = String(v); }
        else if (id === 'ticket:target') { t.target = v; q<HTMLInputElement>('pp-tgt').value = String(v); }
        else {
            const [kind, pid] = id.split(':'), pos = acct.positions.find((x) => x.id === pid);
            if (pos) {
                const lp = last[pos.symbol] ?? pos.entry;
                const bad = kind === 's' ? checkLevels(pos.side, lp, v, null) : checkLevels(pos.side, lp, null, v);
                if (!bad) { if (kind === 's') pos.stop = v; else pos.target = v; if (done) saveAccount(acct); err(null); }
                else if (done) err(bad);
            }
        }
        render();
    });

    // Ticket controls.
    el.querySelectorAll<HTMLButtonElement>('.pp-side button').forEach((b) => (b.onclick = () => { t.side = b.dataset.s as typeof t.side; defaults(true); err(null); render(); }));
    const amt = q<HTMLInputElement>('pp-amt');
    amt.value = String(t.amount);
    amt.oninput = () => { t.amount = +amt.value || 0; ticketInfo(); };
    el.querySelectorAll<HTMLButtonElement>('.pp-pct button').forEach((b) => (b.onclick = () => { t.amount = Math.floor((acct.cash / (1 + FEE)) * +b.dataset.p! * 100) / 100; amt.value = String(t.amount); ticketInfo(); }));
    q<HTMLInputElement>('pp-son').checked = t.stopOn; q<HTMLInputElement>('pp-ton').checked = t.targetOn;
    q<HTMLInputElement>('pp-son').onchange = (e) => { t.stopOn = (e.target as HTMLInputElement).checked; render(); };
    q<HTMLInputElement>('pp-ton').onchange = (e) => { t.targetOn = (e.target as HTMLInputElement).checked; render(); };
    q<HTMLInputElement>('pp-stop').oninput = (e) => { const v = parseFloat((e.target as HTMLInputElement).value); t.stop = Number.isFinite(v) ? v : null; render(); };
    q<HTMLInputElement>('pp-tgt').oninput = (e) => { const v = parseFloat((e.target as HTMLInputElement).value); t.target = Number.isFinite(v) ? v : null; render(); };
    q('pp-go').onclick = () => {
        const p = price();
        if (!p) return err('No live price yet. Wait a second.');
        const e = open(acct, symbol(), t.side, t.amount, p, t.stopOn ? t.stop : null, t.targetOn ? t.target : null);
        err(e);
        if (!e) { defaults(true); render(); }
    };
    q('pp-reset').onclick = () => {
        if (!confirm(`Reset paper trading? Open positions and history are cleared and you start again with $${START.toLocaleString()}.`)) return;
        acct.cash = START; acct.start = START; acct.positions = []; acct.history = [];
        saveAccount(acct); render();
    };
    q('pp-csv').onclick = () => {
        if (!acct.history.length) return err('No closed trades to export yet.');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([toCsv(acct.history)], { type: 'text/csv' }));
        a.download = `ledgr-paper-trades-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };

    // Prices for positions on other symbols (the chart's own stream covers the shown one).
    let fxTick = 0;
    setInterval(async () => {
        const others = [...new Set(acct.positions.map((p) => p.symbol))].filter((s) => s !== symbol());
        if (!others.length) return;
        // Forex prices use the shared free quota, so refresh off-screen pairs every 30s instead of 5s.
        const due = others.filter((s) => !s.includes('/') || ++fxTick % 6 === 0);
        const got = await prices(due).catch(() => ({} as Record<string, number>));
        let hit = false;
        for (const [s, p] of Object.entries(got)) { last[s] = p; for (const tr of checkTriggers(acct, s, p)) { notify(tr); hit = true; } }
        if (visible || hit) render();
    }, 5000);

    render();
    return {
        onPrice(sym: string, p: number) {
            last[sym] = p;
            for (const tr of checkTriggers(acct, sym, p)) notify(tr);
            if (t.stop === null || t.target === null) defaults();
            if (visible) render();
        },
        show(on: boolean) { visible = on; el.hidden = !on; render(); },
        symbolChanged() { t.stop = null; t.target = null; defaults(true); render(); },
    };
}
