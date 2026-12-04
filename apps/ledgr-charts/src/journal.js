// LEDGR trade journal: storage, P&L maths and CSV export. No DOM here.

const KEY = 'ledgr.journal.v1';

export function loadTrades() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw.filter(isTrade) : [];
  } catch {
    return [];
  }
}

export function saveTrades(trades) {
  localStorage.setItem(KEY, JSON.stringify(trades));
}

function isTrade(t) {
  return t && typeof t.id === 'string' && typeof t.symbol === 'string' &&
    Number.isFinite(t.entryPrice) && Number.isFinite(t.qty) && Number.isFinite(t.entryTime);
}

export function newId() {
  return (crypto.randomUUID?.() ?? `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
}

export const isClosed = (t) => Number.isFinite(t.exitPrice) && Number.isFinite(t.exitTime);

/** Realised P&L of a closed trade, or the unrealised P&L at `mark` for an open one. */
export function pnl(t, mark) {
  const exit = isClosed(t) ? t.exitPrice : mark;
  if (!Number.isFinite(exit)) return null;
  const dir = t.side === 'short' ? -1 : 1;
  return (exit - t.entryPrice) * t.qty * dir;
}

export function pnlPct(t, mark) {
  const p = pnl(t, mark);
  if (p == null || !t.entryPrice || !t.qty) return null;
  return (p / (t.entryPrice * t.qty)) * 100;
}

/** Summary statistics over closed trades, plus open P&L marked at `marks[symbol]`. */
export function stats(trades, marks = {}) {
  const closed = trades.filter(isClosed).sort((a, b) => a.exitTime - b.exitTime);
  const results = closed.map((t) => pnl(t));
  const wins = results.filter((r) => r > 0);
  const losses = results.filter((r) => r < 0);
  const grossWin = wins.reduce((s, r) => s + r, 0);
  const grossLoss = -losses.reduce((s, r) => s + r, 0);
  let run = 0;
  const equity = [0, ...results.map((r) => (run += r))];

  let open = null;
  for (const t of trades) {
    if (isClosed(t)) continue;
    const p = pnl(t, marks[t.symbol]);
    if (p != null) open = (open ?? 0) + p;
  }

  return {
    count: closed.length,
    net: run,
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : null,
    avgWin: wins.length ? grossWin / wins.length : null,
    avgLoss: losses.length ? -grossLoss / losses.length : null,
    open,
    equity,
  };
}

export function toCsv(trades) {
  const cols = ['id', 'symbol', 'side', 'qty', 'entryTime', 'entryPrice', 'exitTime', 'exitPrice', 'pnl', 'notes'];
  const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : '');
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = trades.map((t) => [
    t.id, t.symbol, t.side, t.qty, iso(t.entryTime), t.entryPrice,
    iso(t.exitTime), t.exitPrice ?? '', isClosed(t) ? pnl(t).toFixed(2) : '', t.notes ?? '',
  ].map(esc).join(','));
  return [cols.join(','), ...rows].join('\n');
}
