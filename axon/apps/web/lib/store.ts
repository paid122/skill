// Low-frequency UI state (zustand). Ticks, book and tape are in lib/live.ts.
import { create } from 'zustand';
import type {
    AccountSnapshot, AgentSignal, Alert, AssetId, AuditEvent, Bootstrap, CircuitState, ClosedTrade, DerivStat, FeedStatus, Fill, LargeTrade, LatencyStats,
    Liquidation, OnChainStats, Order, ResearchReport, RiskLimits, ScoredNews, StateSnapshot, TradeHypothesis,
} from '@axon/core';
import type { ConnState } from './gateway';
import { applyTheme, savedTheme, type ThemeId } from './theme';

export interface Toast { id: string; level: 'info' | 'warn' | 'critical' | 'ok'; title: string; message: string; ts: number }
export type ConsoleTab = 'positions' | 'orders' | 'trades' | 'pnl' | 'latency' | 'agents' | 'audit' | 'research' | 'risk' | 'memory' | 'alerts' | 'scan';
export type Layout = 1 | 2 | 4 | 6;
export const LAYOUTS: Layout[] = [1, 2, 4, 6];
export const SLOTS = 6;
export interface ChartSlot { asset: AssetId | null; tf: string }
/** A price level the operator wants to hear about. Checked in this browser against live prices. */
export interface PriceAlert { id: string; assetId: AssetId; price: string; dir: 'above' | 'below'; createdAt: number; firedAt: number | null; firedPrice: string | null }
export type Overlay = null | 'overview' | 'help' | 'brief';

const CAP = { signalsLog: 300, hypotheses: 60, largeTrades: 200, liquidations: 500, alerts: 100, fills: 300, trades: 500, audit: 500, orders: 300 };
const cap = <T,>(xs: T[], n: number) => (xs.length > n ? xs.slice(0, n) : xs);
const sigKey = (s: AgentSignal) => `${s.agentId}|${s.assetId ?? '*'}`;

interface S {
    boot: Bootstrap | null; bootError: string | null; loaded: boolean; stateAt: number | null;
    conn: ConnState; connInfo: { attempts: number; lastMsgAt: number | null; rttMs: number | null; clockSkewMs: number | null };
    /** The active chart's asset and timeframe; the watchlist, ticket and intelligence panel follow them. */
    asset: AssetId | null; tf: string; universe: AssetId[];
    slots: ChartSlot[]; active: number; layout: Layout;
    theme: ThemeId; overlay: Overlay; priceAlerts: PriceAlert[];
    feeds: FeedStatus[]; deriv: DerivStat[]; onchain: OnChainStats | null;
    /** Latest signal per agent and asset. */
    signals: Record<string, AgentSignal>; signalLog: AgentSignal[];
    hypotheses: TradeHypothesis[]; news: ScoredNews[]; newsLive: boolean;
    largeTrades: LargeTrade[]; liquidations: Liquidation[]; alerts: Alert[]; research: ResearchReport[];
    account: AccountSnapshot | null; orders: Order[]; fills: Fill[]; trades: ClosedTrade[]; audit: AuditEvent[];
    latency: LatencyStats | null; circuit: CircuitState | null; limits: RiskLimits | null; autoTrade: boolean; automationFrozen: boolean;
    toasts: Toast[]; tab: ConsoleTab; scanFilter: string;
    /** Prices pushed from the chart into the order ticket. */
    ticketPrefill: { stopLoss?: string; takeProfit?: string; limitPrice?: string; side?: 'buy' | 'sell'; qty?: string; n: number } | null;

    setBoot(b: Bootstrap): void; setBootError(e: string | null): void; applyState(s: StateSnapshot): void;
    setConn(c: ConnState, info: S['connInfo']): void; select(a: AssetId): void; setTf(tf: string): void; setTab(t: ConsoleTab): void;
    setFeeds(f: FeedStatus[]): void; setDeriv(d: DerivStat[]): void; setOnchain(o: OnChainStats | null): void;
    addSignal(s: AgentSignal): void; addHypothesis(h: TradeHypothesis): void; setNews(n: ScoredNews[], live: boolean): void;
    addLargeTrade(t: LargeTrade): void; addLiquidation(l: Liquidation): void; addAlert(a: Alert): void; addResearch(r: ResearchReport): void;
    setAccount(a: AccountSnapshot): void; upsertOrder(o: Order): void; addFill(f: Fill): void; addTrade(t: ClosedTrade): void; addAudit(e: AuditEvent): void;
    setLatency(l: LatencyStats): void; setCircuit(c: CircuitState, frozen: boolean): void; setLimits(l: RiskLimits): void; setAutoTrade(a: boolean): void;
    setActive(i: number): void; setLayout(l: Layout): void; setSlot(i: number, p: Partial<ChartSlot>): void;
    setTheme(t: ThemeId): void; setOverlay(o: Overlay): void; setScanFilter(f: string): void;
    addPriceAlert(a: Omit<PriceAlert, 'id' | 'createdAt' | 'firedAt' | 'firedPrice'>): void; removePriceAlert(id: string): void; firePriceAlert(id: string, price: string): void; loadClientState(): void;
    toast(t: Omit<Toast, 'id' | 'ts'>): void; dismissToast(id: string): void; prefillTicket(p: Omit<NonNullable<S['ticketPrefill']>, 'n'>): void;
}

let toastSeq = 0;
const savedAsset = (): AssetId | null => { try { return (localStorage.getItem('axon:asset') as AssetId | null) ?? null; } catch { return null; } };
const savedTf = (): string => { try { return localStorage.getItem('axon:tf') ?? '1m'; } catch { return '1m'; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const read = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null; } catch { return null; } };
const emptySlots = (): ChartSlot[] => Array.from({ length: SLOTS }, () => ({ asset: null, tf: '1m' }));
/** A varied first grid: the first of each kind of instrument the server lists. */
const DEFAULT_GRID = ['CRYPTO:BTC-USDT', 'FUT:GC-USD', 'CRYPTO:ETH-USDT', 'FUT:ES-USD', 'FX:EUR-USD', 'CRYPTO:SOL-USDT'];
let alertSeq = 0;

export const useStore = create<S>((set, get) => ({
    boot: null, bootError: null, loaded: false, stateAt: null,
    conn: 'CONNECTING', connInfo: { attempts: 0, lastMsgAt: null, rttMs: null, clockSkewMs: null },
    asset: null, tf: '1m', universe: [],
    slots: emptySlots(), active: 0, layout: 1, theme: 'axon', overlay: null, priceAlerts: [],
    feeds: [], deriv: [], onchain: null, signals: {}, signalLog: [], hypotheses: [], news: [], newsLive: false,
    largeTrades: [], liquidations: [], alerts: [], research: [],
    account: null, orders: [], fills: [], trades: [], audit: [], latency: null, circuit: null, limits: null, autoTrade: false, automationFrozen: false,
    toasts: [], tab: 'positions', scanFilter: 'ALL', ticketPrefill: null,

    setBoot: (b) => {
        const cur = get().asset, saved = savedAsset();
        const asset = cur && b.universe.includes(cur) ? cur : saved && b.universe.includes(saved) ? saved : b.universe[0] ?? null;
        const tf = b.timeframes.some((t) => t.id === savedTf()) ? savedTf() : '1m';
        // Chart slots: saved ones that still exist, the rest filled from a varied default list.
        const ok = (a: unknown): a is AssetId => typeof a === 'string' && b.universe.includes(a as AssetId);
        const okTf = (t: unknown): t is string => typeof t === 'string' && b.timeframes.some((x) => x.id === t);
        const saved2 = read<ChartSlot[]>('axon:slots') ?? [], { active } = get();
        const others = [...new Set([...DEFAULT_GRID.filter(ok), ...b.universe])].filter((a) => a !== asset);
        const slots = emptySlots().map((_, i) => ({ asset: ok(saved2[i]?.asset) ? saved2[i].asset : i > 0 && others.length ? others[(i - 1) % others.length] : asset, tf: okTf(saved2[i]?.tf) ? saved2[i].tf : i === 0 ? tf : '15m' }));
        slots[active] = { asset, tf };
        set({ boot: b, bootError: null, universe: b.universe, asset, tf, slots, limits: get().limits ?? b.limits, autoTrade: b.autoTrade });
    },
    setBootError: (e) => set({ bootError: e }),
    applyState: (s) => {
        const signals: Record<string, AgentSignal> = {};
        for (const x of s.signals) { const k = sigKey(x), p = signals[k]; if (!p || x.ts >= p.ts) signals[k] = x; }
        set({
            loaded: true, stateAt: Date.now(), feeds: s.feeds, deriv: s.deriv, onchain: s.onchain, signals,
            signalLog: cap([...s.signals].sort((a, b) => b.ts - a.ts), CAP.signalsLog),
            hypotheses: cap([...s.hypotheses].sort((a, b) => b.ts - a.ts), CAP.hypotheses), news: s.news, newsLive: s.newsLive,
            largeTrades: cap([...s.largeTrades].sort((a, b) => b.ts - a.ts), CAP.largeTrades), liquidations: cap([...s.liquidations].sort((a, b) => b.ts - a.ts), CAP.liquidations),
            alerts: cap([...s.alerts].sort((a, b) => b.ts - a.ts), CAP.alerts), research: s.research,
            account: s.account, orders: cap([...s.orders].sort((a, b) => b.createdAt - a.createdAt), CAP.orders), fills: cap([...s.fills].sort((a, b) => b.ts - a.ts), CAP.fills),
            trades: cap([...s.trades].sort((a, b) => b.closedAt - a.closedAt), CAP.trades), audit: cap([...s.audit].sort((a, b) => b.ts - a.ts), CAP.audit),
            latency: s.latency, circuit: s.circuit, limits: s.limits, autoTrade: s.autoTrade, automationFrozen: s.automationFrozen,
        });
    },
    setConn: (conn, connInfo) => set({ conn, connInfo }),
    select: (asset) => get().setSlot(get().active, { asset }),
    setTf: (tf) => get().setSlot(get().active, { tf }),
    setSlot: (i, p) => {
        const st = get(), slots = st.slots.map((s, j) => (j === i ? { ...s, ...p } : s));
        save('axon:slots', JSON.stringify(slots));
        if (i !== st.active) { set({ slots }); return; }
        if (slots[i].asset) save('axon:asset', slots[i].asset!); save('axon:tf', slots[i].tf);
        set({ slots, asset: slots[i].asset, tf: slots[i].tf });
    },
    setActive: (i) => { const st = get(); if (i < 0 || i >= st.layout || i === st.active) return; const s = st.slots[i]; set({ active: i, asset: s.asset, tf: s.tf }); },
    setLayout: (layout) => { const st = get(); save('axon:layout', String(layout)); if (st.active >= layout) { const s = st.slots[0]; set({ layout, active: 0, asset: s.asset, tf: s.tf }); } else set({ layout }); },
    setTheme: (theme) => { applyTheme(theme); set({ theme }); },
    setOverlay: (overlay) => set({ overlay }),
    setScanFilter: (scanFilter) => set({ scanFilter }),
    addPriceAlert: (a) => { const priceAlerts = [{ ...a, id: `a${Date.now()}_${alertSeq++}`, createdAt: Date.now(), firedAt: null, firedPrice: null }, ...get().priceAlerts].slice(0, 100); save('axon:alerts', JSON.stringify(priceAlerts)); set({ priceAlerts }); },
    removePriceAlert: (id) => { const priceAlerts = get().priceAlerts.filter((x) => x.id !== id); save('axon:alerts', JSON.stringify(priceAlerts)); set({ priceAlerts }); },
    firePriceAlert: (id, price) => { const priceAlerts = get().priceAlerts.map((x) => (x.id === id ? { ...x, firedAt: Date.now(), firedPrice: price } : x)); save('axon:alerts', JSON.stringify(priceAlerts)); set({ priceAlerts }); },
    /** Browser-only preferences, read once after hydration. */
    loadClientState: () => {
        const l = Number(read<number>('axon:layout')), theme = savedTheme();
        applyTheme(theme);
        const alerts = (read<PriceAlert[]>('axon:alerts') ?? []).filter((a) => a && typeof a.id === 'string' && typeof a.price === 'string');
        set({ theme, layout: (LAYOUTS as number[]).includes(l) ? (l as Layout) : 1, priceAlerts: alerts });
    },
    setTab: (tab) => set({ tab }),
    setFeeds: (feeds) => set({ feeds }),
    setDeriv: (d) => {
        // Merge by asset+venue so a partial update does not drop other venues.
        const m = new Map(get().deriv.map((x) => [`${x.assetId}|${x.venue}`, x]));
        for (const x of d) m.set(`${x.assetId}|${x.venue}`, x);
        set({ deriv: [...m.values()] });
    },
    setOnchain: (onchain) => set({ onchain }),
    addSignal: (s) => set((st) => ({ signals: { ...st.signals, [sigKey(s)]: s }, signalLog: cap([s, ...st.signalLog], CAP.signalsLog) })),
    addHypothesis: (h) => set((st) => ({ hypotheses: cap([h, ...st.hypotheses.filter((x) => x.id !== h.id)].sort((a, b) => b.ts - a.ts), CAP.hypotheses) })),
    setNews: (news, newsLive) => set({ news, newsLive }),
    addLargeTrade: (t) => set((st) => ({ largeTrades: cap([t, ...st.largeTrades], CAP.largeTrades) })),
    addLiquidation: (l) => set((st) => ({ liquidations: cap([l, ...st.liquidations], CAP.liquidations) })),
    addAlert: (a) => set((st) => (st.alerts.some((x) => x.id === a.id) ? st : { alerts: cap([a, ...st.alerts], CAP.alerts) })),
    addResearch: (r) => set((st) => ({ research: [r, ...st.research.filter((x) => x.assetId !== r.assetId)] })),
    setAccount: (account) => set({ account }),
    upsertOrder: (o) => set((st) => ({ orders: cap([o, ...st.orders.filter((x) => x.id !== o.id)].sort((a, b) => b.createdAt - a.createdAt), CAP.orders) })),
    addFill: (f) => set((st) => (st.fills.some((x) => x.id === f.id) ? st : { fills: cap([f, ...st.fills], CAP.fills) })),
    addTrade: (t) => set((st) => (st.trades.some((x) => x.id === t.id) ? st : { trades: cap([t, ...st.trades], CAP.trades) })),
    addAudit: (e) => set((st) => (st.audit.some((x) => x.id === e.id) ? st : { audit: cap([e, ...st.audit], CAP.audit) })),
    setLatency: (latency) => set({ latency }),
    setCircuit: (circuit, automationFrozen) => set({ circuit, automationFrozen }),
    setLimits: (limits) => set({ limits }),
    setAutoTrade: (autoTrade) => set({ autoTrade }),
    toast: (t) => set((st) => ({ toasts: [...st.toasts.slice(-4), { ...t, id: `t${toastSeq++}`, ts: Date.now() }] })),
    dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((x) => x.id !== id) })),
    prefillTicket: (p) => set((st) => ({ ticketPrefill: { ...p, n: (st.ticketPrefill?.n ?? 0) + 1 } })),
}));
