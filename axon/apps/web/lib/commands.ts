// The command line: `GOLD 4H`, `BTC BUY 0.01`, `ALERT EUR 1.08`, `GRID 4`, `RISK`, `HELP` …
// Nothing here sends an order: BUY/SELL fills in the order ticket and leaves the send to the operator.
import { baseOf, display, parseAssetId, parseNum, type AssetId, SCREEN_TAGS } from '@axon/core';
import { live } from './live';
import { LAYOUTS, useStore, type ConsoleTab, type Layout } from './store';

export interface CmdResult { ok: boolean; message: string }
export interface Suggestion { text: string; hint: string }

const TABS: Record<string, [ConsoleTab, string]> = {
    POS: ['positions', 'Open positions'], ORD: ['orders', 'Active orders'], HIST: ['trades', 'Trade history'], PNL: ['pnl', 'P&L analytics'], LAT: ['latency', 'Execution latency'],
    AGT: ['agents', 'Agent logs'], AUD: ['audit', 'System audit events'], RES: ['research', 'Strategy research'], RISK: ['risk', 'Risk limits and circuit breaker'], MEM: ['memory', 'Agent memory'], ALERTS: ['alerts', 'Price alerts'],
};
const FUNCTIONS: [string, string][] = [
    ...Object.entries(TABS).map(([k, v]) => [k, v[1]] as [string, string]),
    ['OVW', 'Market overview: movers, sessions, correlations'], ['GRID', 'GRID 1|2|4|6: number of charts'], ['THEME', 'THEME BLACK|AXON: colour scheme'],
    ['ALERT', 'ALERT <symbol> <price>: price alert'], ['SCAN', 'SCAN [OVERSOLD|BREAKOUT|UPTREND…]: scanner'], ['BRIEF', 'BRIEF [symbol]: plain-English briefing'], ['REPLAY', 'Practice mode: replay the active chart bar by bar'], ['HELP', 'Commands and keys'],
];
/** Other names people type for a futures root or a metal. */
const ALIASES: Record<string, string[]> = {
    GC: ['GOLD', 'GOLDFUT'], SI: ['SILVER'], CL: ['OIL', 'WTI', 'CRUDE', 'CRUDEOIL'], ES: ['SPX', 'SP500', 'SP', 'SANDP'], NQ: ['NDX', 'NAS100', 'NASDAQ', 'NASDAQ100'],
    XAU: ['XAUUSD', 'GOLDSPOT', 'SPOTGOLD'], XAG: ['XAGUSD', 'SILVERSPOT'],
};
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

function keysOf(id: AssetId): string[] {
    const a = parseAssetId(id), base = baseOf(id);
    const keys = [norm(display(id)), base, a ? `${a.base}${a.quote}` : base];
    if (a && a.cls !== 'CRYPTO') keys.push(...(ALIASES[base] ?? []));
    return [...new Set(keys)];
}
/** Exact name first (crypto wins a tie, then list order), then a unique-enough prefix. */
export function resolveSymbol(token: string, universe: AssetId[]): AssetId | null {
    const t = norm(token);
    if (!t) return null;
    const exact = universe.filter((id) => keysOf(id).includes(t));
    if (exact.length) return exact.find((id) => id.startsWith('CRYPTO:')) ?? exact[0];
    return universe.find((id) => keysOf(id).some((k) => k.startsWith(t))) ?? null;
}
export function resolveTf(token: string): string | null {
    const ids = useStore.getState().boot?.timeframes.map((t) => t.id) ?? [];
    if (ids.includes(token)) return token;
    const u = token.toUpperCase();
    if (u === '1MO' || u === 'MO' || u === 'MN') return ids.includes('1M') ? '1M' : null;
    const lower = token.toLowerCase(), hit = ids.filter((id) => id.toLowerCase() === lower);
    // "1m"/"1M" differ only by case; anything else (4H, 1d, 15M) has one meaning.
    return hit.length === 1 ? hit[0] : hit.find((id) => id === lower) ?? null;
}

export function suggest(input: string): Suggestion[] {
    const s = useStore.getState(), parts = input.trim().split(/\s+/), first = norm(parts[0] ?? '');
    if (!first) return [];
    if (parts.length > 1) {
        const sym = resolveSymbol(parts[0], s.universe);
        if (sym && parts.length === 2) return [`${parts[0]} 1h`, `${parts[0]} 4h`, `${parts[0]} 1D`, `${parts[0]} BUY `, `${parts[0]} SELL `, `ALERT ${parts[0]} `].map((text) => ({ text, hint: display(sym) })).filter((x) => x.text.toUpperCase().startsWith(input.trim().toUpperCase()));
        return [];
    }
    const out: Suggestion[] = FUNCTIONS.filter(([k]) => k.startsWith(first)).map(([k, hint]) => ({ text: k, hint }));
    for (const id of s.universe) {
        if (out.length >= 9) break;
        if (keysOf(id).some((k) => k.startsWith(first))) out.push({ text: display(id), hint: id.split(':')[0] === 'CRYPTO' ? 'crypto' : id.startsWith('FX:') ? 'forex / metal' : 'future' });
    }
    return out.slice(0, 9);
}

const focusQty = () => setTimeout(() => (document.querySelector('[aria-label="Quantity"]') as HTMLInputElement | null)?.focus(), 0);

export function addAlert(assetId: AssetId, raw: string): CmdResult {
    const price = parseNum(raw.replace(/[$,]/g, '')), last = parseNum(live.tickers.get(assetId)?.last);
    if (!price || price.lte(0)) return { ok: false, message: `"${raw}" is not a price.` };
    if (!last) return { ok: false, message: `No live price for ${display(assetId)} yet, so the alert direction cannot be set.` };
    if (price.eq(last)) return { ok: false, message: `${display(assetId)} is already at ${price.toFixed()}.` };
    const dir = price.gt(last) ? 'above' : 'below';
    useStore.getState().addPriceAlert({ assetId, price: price.toFixed(), dir });
    return { ok: true, message: `Alert set: ${display(assetId)} ${dir === 'above' ? 'rises to' : 'falls to'} ${price.toFixed()}. It is checked in this browser while the terminal is open.` };
}

export function runCommand(input: string): CmdResult {
    const s = useStore.getState(), parts = input.trim().replace(/^\/+/, '').split(/\s+/).filter(Boolean);
    if (!parts.length) return { ok: false, message: '' };
    const head = parts[0].toUpperCase(), rest = parts.slice(1);

    if (/^[1-6]$/.test(head) && !rest.length) {
        const i = Number(head) - 1;
        if (i >= s.layout) return { ok: false, message: `There is no chart ${head} in this layout. GRID ${LAYOUTS.find((l) => l > i) ?? 6} shows it.` };
        s.setActive(i);
        return { ok: true, message: `Chart ${head} active.` };
    }
    if (TABS[head] && !rest.length) { s.setTab(TABS[head][0]); return { ok: true, message: TABS[head][1] }; }
    if (head === 'OVW' || head === 'MKT' || head === 'OVERVIEW') { s.setOverlay('overview'); return { ok: true, message: 'Market overview' }; }
    if (head === 'HELP' || head === '?') { s.setOverlay('help'); return { ok: true, message: 'Help' }; }
    if (head === 'SCAN' || head === 'SCANNER') {
        const want = rest.join(' ').toUpperCase(), hit = want ? SCREEN_TAGS.find((t) => t.tag === want || t.tag.replace(/ /g, '') === want.replace(/ /g, '') || t.tag.startsWith(want)) : null;
        if (want && want !== 'ALL' && !hit) return { ok: false, message: `SCAN takes ${SCREEN_TAGS.map((t) => t.tag).join(', ')} or nothing.` };
        s.setScanFilter(hit ? hit.tag : 'ALL'); s.setOverlay(null); s.setTab('scan');
        return { ok: true, message: hit ? `Scanner: ${hit.tag} (${hit.means}).` : 'Scanner: all instruments.' };
    }
    if (head === 'BRIEF' || head === 'WHY' || head === 'B') {
        const sym = rest.length ? resolveSymbol(rest[0], s.universe) : s.asset;
        if (!sym) return { ok: false, message: rest.length ? `"${rest[0]}" is not an instrument.` : 'No instrument selected.' };
        if (sym !== s.asset) s.select(sym);
        s.setOverlay('brief');
        return { ok: true, message: `Briefing: ${display(sym)}` };
    }
    if (head === 'REPLAY' || head === 'PRACTICE') { window.dispatchEvent(new Event('axon:replay')); return { ok: true, message: 'Replay toggled on the active chart: step with the right arrow, play with space.' }; }
    if (head === 'GRID') {
        const n = Number(rest[0]);
        if (!(LAYOUTS as number[]).includes(n)) return { ok: false, message: 'GRID takes 1, 2, 4 or 6.' };
        s.setLayout(n as Layout);
        return { ok: true, message: `${n} chart${n > 1 ? 's' : ''}.` };
    }
    if (head === 'THEME') {
        const want = (rest[0] ?? '').toUpperCase();
        const next = want === 'AXON' ? 'axon' : want === 'BLACK' || want === 'BBG' ? 'bbg' : s.theme === 'axon' ? 'bbg' : 'axon';
        s.setTheme(next);
        return { ok: true, message: `Theme: ${next === 'bbg' ? 'BLACK' : 'AXON'}.` };
    }
    if (head === 'ALERT') {
        const sym = rest.length >= 2 ? resolveSymbol(rest[0], s.universe) : s.asset;
        const price = rest.length >= 2 ? rest[1] : rest[0];
        if (!sym || !price) return { ok: false, message: 'Use ALERT <symbol> <price>, for example ALERT GOLD 3700.' };
        const r = addAlert(sym, price);
        if (r.ok) s.setTab('alerts');
        return r;
    }
    const lone = !rest.length ? resolveTf(parts[0]) : null;
    if (lone) { s.setTf(lone); return { ok: true, message: `Timeframe ${lone}.` }; }

    const sym = resolveSymbol(parts[0], s.universe);
    if (!sym) return { ok: false, message: `"${parts[0]}" is not an instrument or a command. HELP lists them.` };
    if (!rest.length) { s.select(sym); return { ok: true, message: display(sym) }; }
    const verb = rest[0].toUpperCase();
    if (verb === 'BUY' || verb === 'SELL' || verb === 'LONG' || verb === 'SHORT') {
        const qty = rest[1] ? parseNum(rest[1].replace(/,/g, '')) : null;
        if (rest[1] && (!qty || qty.lte(0))) return { ok: false, message: `"${rest[1]}" is not a quantity.` };
        s.select(sym);
        s.prefillTicket({ side: verb === 'BUY' || verb === 'LONG' ? 'buy' : 'sell', ...(qty ? { qty: qty.toFixed() } : {}) });
        focusQty();
        return { ok: true, message: `Order ticket filled in for ${display(sym)}. Check the risk preview, then send it from the ticket.` };
    }
    if (verb === 'BRIEF' || verb === 'WHY') { s.select(sym); s.setOverlay('brief'); return { ok: true, message: `Briefing: ${display(sym)}` }; }
    if (verb === 'ALERT' && rest[1]) { const r = addAlert(sym, rest[1]); if (r.ok) s.setTab('alerts'); return r; }
    const t = resolveTf(rest[0]);
    if (t) { s.setSlot(s.active, { asset: sym, tf: t }); return { ok: true, message: `${display(sym)} ${t}` }; }
    return { ok: false, message: `After ${display(sym)} use a timeframe (4h), BUY/SELL <qty> or ALERT <price>.` };
}
