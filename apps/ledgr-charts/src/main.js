import './styles.css';
import { createTheme } from '@luxalgo/vela';
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import { BinanceProvider } from '@luxalgo/vela/providers/binance';
import { CoinbaseProvider } from '@luxalgo/vela/providers/coinbase';
import { DemoProvider, demoTrades } from './demo-provider.js';
import { loadTrades, saveTrades, newId, isClosed, pnl, pnlPct, stats, toCsv } from './journal.js';

// ---------------------------------------------------------------------------
// Brand theme: LEDGR is monochrome. White for up, graphite for down.
// ---------------------------------------------------------------------------
const UP = '#f5f5f5';
const DOWN = '#6b6b6b';

const ledgrTheme = createTheme({
  base: 'dark',
  accent: '#f5f5f5',
  radius: 'sm',
  font: "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif",
  colors: { background: '#000000' },
});

// ---------------------------------------------------------------------------
// Data: live crypto from Binance and Coinbase; ?demo=1 uses offline data.
// ---------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
const providers = DEMO
  ? { demo: new DemoProvider() }
  : { binance: new BinanceProvider(), coinbase: new CoinbaseProvider() };

const ws = new VelaWorkspace('#chart', {
  layout: false,
  symbol: params.get('symbol') || 'BTCUSDT',
  timeframe: params.get('tf') || '60',
  live: true,
  theme: ledgrTheme,
  upColor: UP,
  downColor: DOWN,
  providers: Object.fromEntries(Object.entries(providers).map(([k, p]) => [k, () => p])),
  persist: DEMO ? false : 'ledgr.workspace',
});
const chart = () => ws.chart;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let trades = loadTrades();
if (DEMO && !trades.length) trades = demoTrades();
let scope = 'all';
const lastPrice = {}; // bare symbol -> last close
let dayOpen = null;

const $ = (id) => document.getElementById(id);
const form = $('trade-form');

const currentSymbol = () => bare(chart()?.market?.symbol ?? '');
function bare(sym) {
  const s = String(sym);
  const i = s.indexOf(':');
  return (i >= 0 ? s.slice(i + 1) : s).toUpperCase();
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------
const fmtPrice = (v) => {
  if (!Number.isFinite(v)) return '—';
  const d = Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 2 : 6;
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
};
const fmtMoney = (v) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${s}`;
};
const fmtPct = (v) => (v == null || !Number.isFinite(v) ? '' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`);
const fmtTime = (ms) =>
  new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const toLocalInput = (ms) => {
  const d = new Date(ms);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
const roundPx = (v) => Number(v.toFixed(Math.abs(v) >= 1 ? 2 : 6));
const tone = (el, v) => {
  el.classList.toggle('is-down', v != null && v < 0);
};

// ---------------------------------------------------------------------------
// Header price
// ---------------------------------------------------------------------------
async function primeHeader() {
  const sym = chart()?.market?.symbol;
  if (!sym) return;
  $('hdr-symbol').textContent = bare(sym);
  dayOpen = null;
  const route = chart().data.resolve(sym);
  const provider = route && providers[route.provider];
  if (!provider) return renderHeader();
  try {
    const bars = await provider.getBars(route.ticker, '1D', { limit: 2 });
    const last = bars.at(-1);
    if (last) {
      dayOpen = last.open;
      lastPrice[bare(sym)] ??= last.close;
    }
  } catch {
    /* the header waits for the next live bar */
  }
  renderHeader();
}

function renderHeader() {
  const sym = currentSymbol();
  const px = lastPrice[sym];
  $('hdr-price').textContent = fmtPrice(px);
  const ch = $('hdr-change');
  if (Number.isFinite(px) && Number.isFinite(dayOpen) && dayOpen) {
    const pct = ((px - dayOpen) / dayOpen) * 100;
    ch.textContent = `${fmtPct(pct)} today`;
    ch.classList.toggle('is-up', pct >= 0);
    ch.classList.toggle('is-down', pct < 0);
  } else {
    ch.textContent = '';
  }
}

// ---------------------------------------------------------------------------
// Chart marks: every trade on the current symbol shows its entry and exit.
// ---------------------------------------------------------------------------
let marksReady = false;
function syncMarks() {
  const c = chart();
  if (!c?.marks?.supported) return;
  if (!marksReady) {
    c.marks.defineGroup({ id: 'ledgr-entries', label: 'LEDGR entries' });
    c.marks.defineGroup({ id: 'ledgr-exits', label: 'LEDGR exits' });
    marksReady = true;
  }
  const sym = currentSymbol();
  const marks = [];
  for (const t of trades) {
    if (t.symbol !== sym) continue;
    const side = t.side === 'short' ? 'Short' : 'Long';
    const fields = [
      { type: 'field', label: 'Side', value: side },
      { type: 'field', label: 'Quantity', value: String(t.qty) },
      { type: 'field', label: 'Entry', value: `${fmtPrice(t.entryPrice)} · ${fmtTime(t.entryTime)}` },
    ];
    if (isClosed(t)) {
      fields.push(
        { type: 'field', label: 'Exit', value: `${fmtPrice(t.exitPrice)} · ${fmtTime(t.exitTime)}` },
        { type: 'field', label: 'P&L', value: `${fmtMoney(pnl(t))} (${fmtPct(pnlPct(t))})` },
      );
    } else {
      const p = pnl(t, lastPrice[sym]);
      fields.push({ type: 'field', label: 'Open P&L', value: p == null ? '—' : `${fmtMoney(p)} (${fmtPct(pnlPct(t, lastPrice[sym]))})` });
    }
    if (t.notes) fields.push({ type: 'field', label: 'Notes', value: t.notes });

    marks.push({
      id: `${t.id}:in`,
      time: t.entryTime,
      group: 'ledgr-entries',
      title: `${side} entry · ${t.symbol}`,
      tooltip: `${side} ${t.qty} @ ${fmtPrice(t.entryPrice)}`,
      glyph: { shape: 'pin', color: t.side === 'short' ? '#9a9a9a' : '#f5f5f5', letter: t.side === 'short' ? 'S' : 'L' },
      content: { panel: { items: fields } },
    });
    if (isClosed(t)) {
      const r = pnl(t);
      marks.push({
        id: `${t.id}:out`,
        time: t.exitTime,
        group: 'ledgr-exits',
        title: `Exit · ${t.symbol}`,
        tooltip: `Exit @ ${fmtPrice(t.exitPrice)} · ${fmtMoney(r)}`,
        glyph: { shape: 'circle', color: r >= 0 ? '#f5f5f5' : '#6b6b6b', letter: 'X' },
        content: { panel: { items: fields } },
      });
    }
  }
  c.marks.set(marks);
}

// ---------------------------------------------------------------------------
// Journal panel
// ---------------------------------------------------------------------------
function scopedTrades() {
  return scope === 'symbol' ? trades.filter((t) => t.symbol === currentSymbol()) : trades;
}

function renderStats() {
  const s = stats(scopedTrades(), lastPrice);
  const net = $('kpi-net');
  net.textContent = fmtMoney(s.net) === '—' ? '0.00' : fmtMoney(s.net);
  tone(net, s.net);
  $('kpi-win').textContent = s.winRate == null ? '—' : `${s.winRate.toFixed(0)}%`;
  $('kpi-pf').textContent = s.profitFactor == null ? '—' : s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2);
  $('kpi-count').textContent = String(s.count);
  $('kpi-avgw').textContent = fmtMoney(s.avgWin);
  const avgl = $('kpi-avgl');
  avgl.textContent = fmtMoney(s.avgLoss);
  tone(avgl, s.avgLoss);
  const open = $('kpi-open');
  open.textContent = fmtMoney(s.open);
  tone(open, s.open);
  drawEquity(s.equity);
}

function drawEquity(points) {
  const svg = $('equity');
  const W = 300, H = 64, pad = 4;
  if (points.length < 2) {
    svg.innerHTML = `<line class="zero" x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}"/>`;
    return;
  }
  const min = Math.min(0, ...points), max = Math.max(0, ...points);
  const span = max - min || 1;
  const x = (i) => (i / (points.length - 1)) * W;
  const y = (v) => pad + (1 - (v - min) / span) * (H - pad * 2);
  const line = points.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  svg.innerHTML = `
    <defs><linearGradient id="eq-fill" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stop-color="#f5f5f5" stop-opacity="0.18"/><stop offset="1" stop-color="#f5f5f5" stop-opacity="0"/>
    </linearGradient></defs>
    <line class="zero" x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>
    <path class="area" d="${line}L${W},${H}L0,${H}Z"/>
    <path class="line" d="${line}"/>`;
}

function renderTrades() {
  const list = $('trade-list');
  const sym = currentSymbol();
  const sorted = [...scopedTrades()].sort((a, b) => (b.exitTime ?? b.entryTime) - (a.exitTime ?? a.entryTime));
  $('trades-empty').hidden = sorted.length > 0;
  list.replaceChildren(
    ...sorted.map((t) => {
      const li = document.createElement('li');
      li.className = 'trade' + (t.symbol === sym ? ' is-current' : '');
      li.tabIndex = 0;
      li.dataset.id = t.id;
      const closed = isClosed(t);
      const r = closed ? pnl(t) : pnl(t, lastPrice[t.symbol]);
      const pct = closed ? pnlPct(t) : pnlPct(t, lastPrice[t.symbol]);

      const top = el('div', 'trade-top');
      top.append(
        el('span', 'trade-sym', t.symbol),
        el('span', `pill ${t.side}`, t.side),
        ...(closed ? [] : [el('span', 'pill open', 'open')]),
      );
      const p = el('div', 'trade-pnl num', r == null ? '—' : fmtMoney(r));
      tone(p, r);
      const meta = el(
        'div',
        'trade-meta',
        `${t.qty} @ ${fmtPrice(t.entryPrice)} → ${closed ? fmtPrice(t.exitPrice) : 'open'}` +
          `  ·  ${fmtTime(t.entryTime)}${pct != null ? `  ·  ${fmtPct(pct)}` : ''}`,
      );
      li.append(top, p, meta);
      if (t.notes) li.append(el('div', 'trade-notes', t.notes));

      const actions = el('div', 'trade-actions');
      if (!closed) actions.append(btn('Close at last price', 'close', t.id));
      actions.append(btn('Delete', 'delete', t.id));
      li.append(actions);
      return li;
    }),
  );
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function btn(label, action, id) {
  const b = el('button', 'btn btn-ghost btn-sm', label);
  b.type = 'button';
  b.dataset.action = action;
  b.dataset.id = id;
  return b;
}

function renderAll() {
  renderStats();
  renderTrades();
  syncMarks();
}

function commit() {
  if (!DEMO) saveTrades(trades);
  renderAll();
}

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------
function resetForm() {
  form.reset();
  form.symbol.value = currentSymbol();
  form.entryTime.value = toLocalInput(Date.now());
  const px = lastPrice[currentSymbol()];
  if (Number.isFinite(px)) form.entryPrice.value = roundPx(px);
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(form);
  const num = (k) => (f.get(k) === '' || f.get(k) == null ? NaN : Number(f.get(k)));
  const time = (k) => (f.get(k) ? new Date(String(f.get(k))).getTime() : NaN);
  const trade = {
    id: newId(),
    symbol: bare(String(f.get('symbol')).trim()),
    side: f.get('side') === 'short' ? 'short' : 'long',
    qty: num('qty'),
    entryPrice: num('entryPrice'),
    entryTime: time('entryTime'),
    notes: String(f.get('notes') || '').trim(),
  };
  const exitPrice = num('exitPrice');
  const exitTime = time('exitTime');
  if (Number.isFinite(exitPrice) && Number.isFinite(exitTime)) Object.assign(trade, { exitPrice, exitTime });
  if (!trade.symbol || !(trade.qty > 0) || !(trade.entryPrice > 0) || !Number.isFinite(trade.entryTime)) return;
  trades.push(trade);
  commit();
  resetForm();
});

$('use-price').addEventListener('click', () => {
  const px = lastPrice[currentSymbol()];
  form.symbol.value = currentSymbol();
  if (Number.isFinite(px)) form.entryPrice.value = roundPx(px);
  form.entryTime.value = toLocalInput(Date.now());
});

$('trade-list').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-action]');
  if (b) {
    const t = trades.find((x) => x.id === b.dataset.id);
    if (!t) return;
    if (b.dataset.action === 'delete') {
      if (!confirm(`Delete this ${t.symbol} ${t.side}?`)) return;
      trades = trades.filter((x) => x !== t);
    } else if (b.dataset.action === 'close') {
      const px = lastPrice[t.symbol];
      if (!Number.isFinite(px)) return alert(`No live price for ${t.symbol} yet. Open its chart first.`);
      t.exitPrice = px;
      t.exitTime = Date.now();
    }
    return commit();
  }
  const li = e.target.closest('.trade');
  if (li) focusTrade(li.dataset.id);
});
$('trade-list').addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('trade')) {
    e.preventDefault();
    focusTrade(e.target.dataset.id);
  }
});

/** Show a trade on the chart: switch symbol if needed, then frame entry → exit. */
async function focusTrade(id) {
  const t = trades.find((x) => x.id === id);
  const c = chart();
  if (!t || !c) return;
  const end = t.exitTime ?? Date.now();
  const span = Math.max(end - t.entryTime, 3_600_000);
  const visibleRange = { from: t.entryTime - span * 1.5, to: end + span * 1.5 };
  if (t.symbol !== currentSymbol()) await c.setMarket({ symbol: t.symbol, visibleRange });
  else c.setVisibleRange(visibleRange);
}

document.querySelectorAll('.seg-btn[data-scope]').forEach((b) =>
  b.addEventListener('click', () => {
    scope = b.dataset.scope;
    document.querySelectorAll('.seg-btn[data-scope]').forEach((x) => {
      x.classList.toggle('is-on', x === b);
      x.setAttribute('aria-pressed', String(x === b));
    });
    renderStats();
    renderTrades();
  }),
);

$('export-csv').addEventListener('click', () => {
  const blob = new Blob([toCsv(trades)], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(blob),
    download: `ledgr-trades-${new Date().toISOString().slice(0, 10)}.csv`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('toggle-journal').addEventListener('click', (e) => {
  const layout = document.querySelector('.layout');
  const hidden = layout.classList.toggle('journal-hidden');
  e.currentTarget.setAttribute('aria-expanded', String(!hidden));
  requestAnimationFrame(() => chart()?.resize());
});

// ---------------------------------------------------------------------------
// Wire to the chart
// ---------------------------------------------------------------------------
$('demo-badge').hidden = !DEMO;

let throttle = 0;
function onBar(bar) {
  lastPrice[currentSymbol()] = bar.close;
  renderHeader();
  const now = performance.now();
  if (now - throttle > 1000) {
    throttle = now;
    renderStats();
    renderTrades();
  }
}

// Volume in brand greys instead of the default green/red.
const VOLUME_COLORS = { upColor: 'rgba(245,245,245,0.28)', downColor: 'rgba(107,107,107,0.45)' };
const styled = new WeakSet();
function styleVolume() {
  for (const h of chart()?.indicators?.() ?? []) {
    if (h.nativeType !== 'volume' || styled.has(h)) continue;
    styled.add(h);
    h.setInputs(VOLUME_COLORS);
  }
}

let subs = [];
function bindChart() {
  subs.forEach((off) => off?.());
  const c = chart();
  if (!c) return;
  marksReady = false;
  subs = [
    c.on('bar', onBar),
    c.on('indicator:added', styleVolume),
    c.on('market:changed', async () => {
      await primeHeader();
      if (!form.symbol.value || form.symbol.value !== currentSymbol()) resetForm();
      renderAll();
    }),
  ];
}

(async () => {
  bindChart();
  resetForm();
  renderAll();
  await chart().ready();
  styleVolume();
  await primeHeader();
  resetForm();
  renderAll();
})();
