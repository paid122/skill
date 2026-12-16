// Market data pipeline: provider payload → pure normaliser → caches → bus.
// Everything published here originated at an exchange. When a provider is down its fields are null and
// its feed status says so; nothing is synthesised to fill the gap.
import {
    BarAggregator, D, HEARTBEAT_TIMEOUT_MS, TIMEFRAMES, barsChannel, bookChannel, ind, isCrypto, parseAssetId, perpOf, quant, rollUp, spotOf, str, tf as tfOf, toCanonical, toDBars, toProvider, tradesChannel, uid, ZERO,
    type AssetId, type Bar, type Bias, type BookSnapshot, type Decimal, type DerivStat, type GlobalStats, type HistoryResponse, type LargeTrade, type LatencyStats, type Liquidation, type Tick, type Ticker24h, type TickerRow, type TopBar,
} from '@axon/core';
import type { Bus } from './bus';
import type { Config } from './config';
import { errMsg, log } from './log';
import type { FeedMonitor } from './net/feeds';
import { HttpClient, RateLimitedError, poll, withFallback } from './net/http';
import { ResilientSocket } from './net/socket';
import { BINANCE_REST, BINANCE_WS, BinanceRest, binanceInterval, normAggTrade, normKlineEvent, normMiniTickers, streamSymbol } from './providers/binance';
import {
    BINANCE_F_REST, BINANCE_F_WS, BYBIT_WS, BybitTickerState, COINBASE_WS, FallbackRest, HL_REST, HL_WS, OKX_WS, normBybitLiquidations, normBybitTrades, normCoinbaseMatch, normForceOrder, normHyperliquidCtxs,
    normHyperliquidTrades, normOkxDeriv, normOkxTrades, normOpenInterest, normPremiumIndex,
} from './providers/derivs';
import { COINGECKO_GLOBAL, MEMPOOL_URL, NEWS_FEEDS, STABLECOINS_URL, mergeOnChain, normCoingeckoGlobal, normMempool, normStablecoins, parseFeed } from './providers/macro';
import { LocalBook, normDepthDiff, normDepthSnapshot } from './providers/book';
import { isObj, safeJson } from './providers/util';
import { TWELVE_FEED, TwelveRest, twelveSupports } from './providers/twelvedata';
import { MARKET_OPEN_WINDOW_MS, YAHOO_FEED, YahooRest, yahooSupports, type YahooMeta } from './providers/yahoo';
import { scoreNews } from '@axon/core';
import { AppState, push } from './state';
import type { Store } from './db/store';

const AGG_TFS = ['5s', '15s', '30s'] as const;
const isAgg = (tf: string) => (AGG_TFS as readonly string[]).includes(tf);
const LIQ_WINDOW_MS = 24 * 3600e3;
const YAHOO_POLL_MS = 15_000;
/** One live-bar request per tick, whatever the number of open charts, so the request rate stays flat. */
const YAHOO_BAR_MS = 8000;
const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); });

interface Cache { bars: Bar[]; fetchedAt: number; source: string }
interface Agg { agg: BarAggregator; warm: boolean; lastForming: number }

export interface IngestHooks {
    onTick?: (t: Tick) => void;
    onBook?: (b: BookSnapshot) => void;
    onLargeTrade?: (t: LargeTrade) => void;
    /** Last traded price from the 24h ticker stream; keeps quotes fresh for assets with sparse trade prints. */
    onQuote?: (assetId: AssetId, price: Decimal, recvTs: number) => void;
}

export class Ingest {
    readonly http: HttpClient;
    readonly binance: BinanceRest;
    private fallback: FallbackRest;
    readonly yahoo: YahooRest;
    /** Latest polled quote per gold/forex/futures asset: its price, the market's own time and when it was polled. */
    private tradfiQuotes = new Map<AssetId, { price: Decimal; open: boolean; polledAt: number; freshMs: number }>();
    private twelve: TwelveRest | null = null;
    private twelveState = new Map<AssetId, { quoteAt: number; seriesAt: number; open: boolean }>();
    private twelveBusy = false;
    private twelveBlockedUntil = 0;
    private tradfiBusy = false;
    private tradfiCursor = 0;
    /** Yahoo chart responses, kept briefly so reloads, retries and the overview page do not each cost a request. */
    private yahooCache = new Map<string, { at: number; res: HistoryResponse }>();
    private sockets: ResilientSocket[] = [];
    private stops: (() => void)[] = [];
    private timers: ReturnType<typeof setInterval>[] = [];

    private universe: Set<AssetId>;
    private rows = new Map<AssetId, TickerRow>();
    private changed = new Set<AssetId>();
    readonly last = new Map<AssetId, { price: Decimal; ts: number }>();
    /** Latest synchronised book per asset, top 500 levels a side (for the desk and the agents). */
    readonly books = new Map<AssetId, BookSnapshot>();
    private local = new Map<AssetId, { book: LocalBook; lastEmit: number; nextSyncAt: number; backoffMs: number; queued: boolean; syncs: number; waitingSince: number }>();
    private syncQueue: AssetId[] = [];
    private syncBusy = false;
    private stopped = false;
    private tradeBatch = new Map<AssetId, Tick[]>();
    private aggs = new Map<string, Agg>();
    private cache = new Map<string, Cache>();
    private inflight = new Map<string, Promise<Cache>>();
    private latency: number[] = [];
    private barSent = new Map<string, number>();

    // Dynamic Binance subscriptions with reference counts.
    private demand = new Map<string, number>();
    private bookSock!: ResilientSocket;
    private klineSock!: ResilientSocket;
    private pinnedBooks = new Set<AssetId>();

    private global: GlobalStats | null = null;
    private btcRv30: string | null = null;
    private liqWindowStart: number | null = null;
    private okxDeriv = new Map<AssetId, DerivStat>();
    private futOi = new Map<AssetId, string>();
    private liqFeeds: string[] = [];
    private topJson = '';

    constructor(private cfg: Config, private bus: Bus, private monitor: FeedMonitor, private state: AppState, private store: Store, private hooks: IngestHooks = {}) {
        this.http = new HttpClient(monitor);
        this.binance = new BinanceRest(this.http);
        this.fallback = new FallbackRest(this.http);
        this.yahoo = new YahooRest(this.http);
        if (cfg.twelveKey && cfg.twelveAssets.length) {
            this.twelve = new TwelveRest(this.http, cfg.twelveKey, cfg.twelveBaseUrl);
            for (const a of cfg.twelveAssets) this.twelveState.set(a, { quoteAt: 0, seriesAt: 0, open: false });
        }
        this.universe = new Set(cfg.assets);
        for (const a of cfg.universe) for (const t of AGG_TFS) this.aggs.set(`${a}:${t}`, { agg: new BarAggregator(tfOf(t)!.ms, { latenessMs: 250 }), warm: false, lastForming: 0 });
    }

    // ───────────────────────── lifecycle ─────────────────────────
    async start() {
        const { cfg } = this;
        this.monitor.register('binance:rest', 'binance', null, 'LIVE');
        if (cfg.venues.has('binance')) this.startBinance();
        if (cfg.venues.has('binance-futures')) this.startBinanceFutures();
        if (cfg.venues.has('bybit')) this.startBybit();
        if (cfg.venues.has('okx')) this.startOkx();
        if (cfg.venues.has('coinbase')) this.startCoinbase();
        if (cfg.venues.has('hyperliquid')) this.startHyperliquid();
        if (cfg.venues.has('coingecko')) this.startCoingecko();
        if (cfg.venues.has('news')) this.startNews();
        if (cfg.venues.has('onchain')) this.startOnChain();
        if (cfg.yahooAssets.length) this.startYahoo();
        if (this.twelve) this.startTwelve();
        if (cfg.tradfi.length) this.every(1000, () => this.assertTradfiQuotes());

        this.every(250, () => this.flushTickers());
        this.every(100, () => this.flushTrades());
        this.every(250, () => this.flushAggregators());
        this.every(5000, () => this.publishTop());
        this.every(15_000, () => this.publishDeriv());
        // 24h ticker rows straight away (REST), then history for sparklines and momentum, staggered.
        void this.seedTickers();
        void this.refreshSparks();
        this.every(10 * 60_000, () => void this.refreshSparks());
        void this.refreshVolIndex();
        this.every(30 * 60_000, () => void this.refreshVolIndex());
    }

    stop() {
        this.stopped = true;
        for (const s of this.sockets) s.stop();
        for (const s of this.stops) s();
        for (const t of this.timers) clearInterval(t);
    }
    private every(ms: number, fn: () => void) { const t = setInterval(() => { try { fn(); } catch (e) { log.throttled('error', `timer:${ms}`, 10_000, 'ingest timer failed', { error: errMsg(e) }); } }, ms); t.unref?.(); this.timers.push(t); }
    private sock(o: ConstructorParameters<typeof ResilientSocket>[0]) { const s = new ResilientSocket({ proxy: this.cfg.proxy, ...o }).start(); this.sockets.push(s); return s; }

    // ───────────────────────── Binance spot (primary) ─────────────────────────
    private startBinance() {
        const syms = this.cfg.universe.map((a) => streamSymbol(a)).filter((s): s is string => !!s);
        let id = 1;
        const sub = (send: (m: object) => void, params: string[]) => { for (let i = 0; i < params.length; i += 100) send({ method: 'SUBSCRIBE', params: params.slice(i, i + 100), id: id++ }); };
        const payload = (text: string) => { const m = safeJson(text); return isObj(m) && typeof m.stream === 'string' ? { stream: m.stream, data: m.data } : null; };

        this.sock({
            feed: 'binance:trades', venue: 'binance', url: BINANCE_WS, monitor: this.monitor, heartbeatTimeoutMs: HEARTBEAT_TIMEOUT_MS, ping: { everyMs: 2000, payload: 'frame' },
            onOpen: (send) => sub(send, syms.map((s) => `${s}@aggTrade`)),
            onMessage: (text, recvTs) => { const p = payload(text); if (!p) return; const t = normAggTrade(p.data, recvTs); if (t) this.onTick(t); },
        });
        this.sock({
            feed: 'binance:tickers', venue: 'binance', url: BINANCE_WS, monitor: this.monitor, heartbeatTimeoutMs: HEARTBEAT_TIMEOUT_MS, ping: { everyMs: 2000, payload: 'frame' },
            onOpen: (send) => sub(send, ['!miniTicker@arr']),
            onMessage: (text, recvTs) => { const p = payload(text); if (p) for (const t of normMiniTickers(p.data, recvTs)) this.onTicker(t); },
        });
        // Book and kline streams are subscribed on demand; while nothing is subscribed they are quiet by design.
        this.bookSock = this.sock({
            feed: 'binance:book', venue: 'binance', url: BINANCE_WS, monitor: this.monitor, staleAfterMs: null, ping: { everyMs: 2000, payload: 'frame' },
            // A new connection has missed updates: every book starts again from a fresh snapshot.
            onOpen: (send) => { for (const a of this.local.keys()) this.resyncBook(a, 'reconnect'); sub(send, this.wantedStreams('book')); },
            onMessage: (text, recvTs) => { const p = payload(text); if (p) this.onDepthDiff(p.stream, p.data, recvTs); },
        });
        this.klineSock = this.sock({
            feed: 'binance:klines', venue: 'binance', url: BINANCE_WS, monitor: this.monitor, staleAfterMs: null, ping: { everyMs: 2000, payload: 'frame' },
            onOpen: (send) => sub(send, this.wantedStreams('bars')),
            onMessage: (text) => { const p = payload(text); if (!p) return; const k = normKlineEvent(p.data); if (k) this.onKline(k.assetId, k.interval, k.bar); },
        });
    }

    /** Binance stream name for a client channel, or null when the channel is served another way. */
    private streamFor(channel: string): { kind: 'book' | 'bars'; stream: string } | null {
        const [kind, ...rest] = channel.split(':');
        if (kind === 'book') { const s = streamSymbol(rest.join(':')); return s ? { kind, stream: `${s}@depth@100ms` } : null; }
        if (kind === 'bars') {
            const tf = rest[rest.length - 1], asset = rest.slice(0, -1).join(':'), s = streamSymbol(asset), iv = binanceInterval(tf);
            return s && iv && !isAgg(tf) ? { kind, stream: `${s}@kline_${iv}` } : null;
        }
        return null;
    }
    private wantedStreams(kind: 'book' | 'bars'): string[] {
        const out = new Set<string>();
        for (const [ch, n] of this.demand) { if (n <= 0) continue; const s = this.streamFor(ch); if (s && s.kind === kind) out.add(s.stream); }
        if (kind === 'book') for (const a of this.pinnedBooks) { const s = streamSymbol(a); if (s) out.add(`${s}@depth@100ms`); }
        return [...out];
    }
    private reqId = 1000;
    private syncDynamic(kind: 'book' | 'bars', stream: string, on: boolean) {
        const sock = kind === 'book' ? this.bookSock : this.klineSock;
        if (!sock) return;
        sock.send({ method: on ? 'SUBSCRIBE' : 'UNSUBSCRIBE', params: [stream], id: this.reqId++ });
        if (kind === 'book') {
            const assetId = toCanonical(stream.split('@')[0], 'binance');
            // Before the socket is open there is nothing to buffer yet; its onOpen starts the sync.
            if (assetId && on) { if (sock.isOpen) this.resyncBook(assetId, 'subscribed'); else if (!this.local.has(assetId)) this.local.set(assetId, { book: new LocalBook(), lastEmit: 0, nextSyncAt: 0, backoffMs: 2000, queued: false, syncs: 0, waitingSince: 0 }); }
            else if (assetId) { this.local.delete(assetId); this.books.delete(assetId); }
        }
        const feed = kind === 'book' ? 'binance:book' : 'binance:klines';
        // Depth updates arrive every 100 ms, so a subscribed book feed going quiet is a real fault.
        this.monitor.setStaleAfter(feed, kind === 'book' && this.wantedStreams('book').length ? 3000 : null);
    }
    /** A client subscribed to (delta +1) or left (delta −1) a channel. */
    demandChannel(channel: string, delta: 1 | -1) {
        const s = this.streamFor(channel);
        const was = s ? this.wantedStreams(s.kind).includes(s.stream) : false;
        const after = Math.max(0, (this.demand.get(channel) ?? 0) + delta);
        if (after === 0) this.demand.delete(channel); else this.demand.set(channel, after);
        if (!s) return;
        // Only touch the upstream subscription when the stream as a whole (all clients, pinned books) changes state.
        const now = this.wantedStreams(s.kind).includes(s.stream);
        if (!was && now) this.syncDynamic(s.kind, s.stream, true);
        else if (was && !now) this.syncDynamic(s.kind, s.stream, false);
    }
    /** Keeps an order book flowing for an asset regardless of UI demand (agent assets, open positions). */
    pinBook(assetId: AssetId, on: boolean) {
        if (!this.universe.has(assetId) || this.pinnedBooks.has(assetId) === on) return;
        const s = streamSymbol(assetId);
        if (!s) return;
        const stream = `${s}@depth@100ms`;
        if (on) { const had = this.wantedStreams('book').includes(stream); this.pinnedBooks.add(assetId); if (!had) this.syncDynamic('book', stream, true); }
        else { this.pinnedBooks.delete(assetId); if (!this.wantedStreams('book').includes(stream)) this.syncDynamic('book', stream, false); }
    }
    private wanted(channel: string) { return (this.demand.get(channel) ?? 0) > 0; }

    // ───────────────────────── gold, forex, futures (Yahoo, polled) ─────────────────────────
    private startYahoo() {
        const tradfi = this.cfg.yahooAssets;
        // One batched request for every quote. Yahoo is an unofficial API that answers 429 when asked too
        // often, so the cadence is modest and a rate limit slows it further.
        this.stops.push(poll(this.monitor, { feed: YAHOO_FEED, venue: 'yahoo', intervalMs: YAHOO_POLL_MS }, async () => {
            const now = Date.now();
            for (const q of await this.yahoo.quotes(tradfi)) {
                const price = D(q.last), row = this.rows.get(q.assetId);
                const changePct = q.prevClose ? price.minus(q.prevClose).div(q.prevClose).times(100).toFixed(4) : '0';
                // Volume is left at zero: Yahoo reports contracts for futures and nothing for forex, never quote value.
                if (row) Object.assign(row, { last: q.last, changePct, ts: q.ts });
                else this.rows.set(q.assetId, { assetId: q.assetId, last: q.last, changePct, volumeQuote: '0', high: q.high, low: q.low, ts: q.ts, spark: [], momentum: null, bias: null, biasConfidence: null });
                this.last.set(q.assetId, { price, ts: now });
                this.tradfiQuotes.set(q.assetId, { price, open: now - q.ts < MARKET_OPEN_WINDOW_MS, polledAt: now, freshMs: YAHOO_POLL_MS * 2 + 5000 });
                this.changed.add(q.assetId);
            }
        }));
        this.every(YAHOO_BAR_MS, () => void this.pollTradfiBars());
    }
    /**
     * The desk needs a quote younger than its price-age limit, but these sources are polled. While the market
     * is open and the last poll is recent, the polled price is re-asserted each second; when the market is
     * closed or the feed is down nothing is sent, the quote ages out and the risk engine refuses orders.
     */
    private assertTradfiQuotes() {
        const now = Date.now();
        for (const [assetId, q] of this.tradfiQuotes) if (q.open && now - q.polledAt < q.freshMs) this.hooks.onQuote?.(assetId, q.price, now);
    }

    // ───────────────────────── spot gold and forex (Twelve Data, polled on a credit budget) ─────────────────────────
    private startTwelve() {
        this.monitor.register(TWELVE_FEED, 'twelvedata', null);
        this.every(2000, () => void this.pollTwelve());
        void this.pollTwelve();
    }
    /** The chart timeframe a client is watching for an asset, if any. */
    private watchedTf(assetId: AssetId): string | null {
        const prefix = `bars:${assetId}:`;
        for (const [ch, n] of this.demand) if (n > 0 && ch.startsWith(prefix) && twelveSupports(ch.slice(prefix.length))) return ch.slice(prefix.length);
        return null;
    }
    /**
     * One request per pass at most. A full quote (day range, change, market open or closed) every idle
     * interval; while a chart of the asset is open, its last two bars every poll interval, which also gives
     * the latest price. Nothing is asked for an asset nobody is looking at beyond the idle quote.
     */
    private async pollTwelve() {
        const tw = this.twelve, now = Date.now();
        if (!tw || this.twelveBusy || now < this.twelveBlockedUntil) return;
        this.twelveBusy = true;
        try {
            for (const [assetId, st] of this.twelveState) {
                const tfId = this.watchedTf(assetId);
                if (now - st.quoteAt >= this.cfg.twelveIdleMs) {
                    const q = await tw.quote(assetId);
                    st.quoteAt = Date.now(); st.open = q.open;
                    const row = this.rows.get(assetId);
                    const next = { last: q.last, changePct: q.changePct, ts: q.ts ?? st.quoteAt, ...(q.high && q.low ? { high: q.high, low: q.low } : {}) };
                    if (row) Object.assign(row, next);
                    else this.rows.set(assetId, { assetId, volumeQuote: '0', high: q.high ?? q.last, low: q.low ?? q.last, spark: [], momentum: null, bias: null, biasConfidence: null, ...next });
                    this.setTwelvePrice(assetId, D(q.last), st.open, tfId !== null);
                } else if (tfId && now - st.seriesAt >= this.cfg.twelvePollMs) {
                    const bars = await tw.series(assetId, tfId, 2);
                    st.seriesAt = Date.now();
                    for (const bar of bars.slice(-2)) { if (bar.closed) this.mergeIntoCache(assetId, tfId, bar); this.bus.publish({ ch: barsChannel(assetId, tfId), bar }); }
                    const lastBar = bars[bars.length - 1], row = this.rows.get(assetId);
                    if (lastBar) { if (row) { row.last = lastBar.c; row.ts = st.seriesAt; } this.setTwelvePrice(assetId, D(lastBar.c), st.open, true); }
                } else continue;
                this.monitor.set(TWELVE_FEED, 'LIVE'); this.monitor.touch(TWELVE_FEED);
                break;
            }
        } catch (e) {
            if (e instanceof RateLimitedError) { this.twelveBlockedUntil = Math.max(e.until, Date.now() + 60_000); this.monitor.set(TWELVE_FEED, 'RATE_LIMITED', 'Twelve Data credit limit reached (per minute or per day)'); }
            else { this.twelveBlockedUntil = Date.now() + 30_000; this.monitor.set(TWELVE_FEED, 'DISCONNECTED', errMsg(e)); }
            log.throttled('warn', 'twelvedata', 5 * 60_000, 'twelve data request failed', { error: errMsg(e) });
        } finally { this.twelveBusy = false; }
    }
    private setTwelvePrice(assetId: AssetId, price: Decimal, open: boolean, watched: boolean) {
        const now = Date.now();
        this.last.set(assetId, { price, ts: now });
        // Fresh enough to trade on only while a chart is open and being refreshed; the idle quote is too old.
        this.tradfiQuotes.set(assetId, { price, open: open && watched, polledAt: now, freshMs: this.cfg.twelvePollMs * 2 + 5000 });
        this.changed.add(assetId);
    }
    private async twelveHistory(assetId: AssetId, tfId: string, limit: number): Promise<HistoryResponse> {
        if (!this.twelve || !twelveSupports(tfId)) throw Object.assign(new Error(`No ${tfId} data for this instrument: the source has nothing finer than one minute.`), { statusCode: 400 });
        const bars = await this.twelve.series(assetId, tfId, limit);
        this.store.saveBars(assetId, tfId, bars.filter((b) => b.closed));
        return { assetId, tf: tfId, bars: bars.slice(-limit), source: 'twelvedata' };
    }
    /** Refreshes the forming bar of the gold/forex/futures charts clients are watching, one chart per tick in rotation. */
    private async pollTradfiBars() {
        if (this.tradfiBusy) return;
        const watched = [...this.demand].filter(([ch, n]) => {
            if (n <= 0 || !ch.startsWith('bars:')) return false;
            const i = ch.lastIndexOf(':'), assetId = ch.slice(5, i) as AssetId;
            return !isCrypto(assetId) && this.universe.has(assetId) && !this.twelveState.has(assetId) && yahooSupports(ch.slice(i + 1));
        }).map(([ch]) => ch);
        if (!watched.length) return;
        this.tradfiBusy = true;
        try {
            for (const ch of [watched[this.tradfiCursor++ % watched.length]]) {
                const i = ch.lastIndexOf(':'), assetId = ch.slice(5, i) as AssetId, tfId = ch.slice(i + 1);
                try {
                    const c = await this.yahoo.chart(assetId, tfId, true);
                    this.applyYahooMeta(assetId, c.meta);
                    for (const bar of c.bars.slice(-2)) { if (bar.closed) this.mergeIntoCache(assetId, tfId, bar); this.bus.publish({ ch: barsChannel(assetId, tfId), bar }); }
                } catch (e) { log.throttled('warn', `yahoo:${ch}`, 60_000, 'live bar refresh failed', { channel: ch, error: errMsg(e) }); }
            }
        } finally { this.tradfiBusy = false; }
    }
    /** The session's true high and low arrive with any chart response. */
    private applyYahooMeta(assetId: AssetId, m: YahooMeta) {
        const row = this.rows.get(assetId);
        if (!row || !m.dayHigh || !m.dayLow || (row.high === m.dayHigh && row.low === m.dayLow)) return;
        row.high = m.dayHigh; row.low = m.dayLow; this.changed.add(assetId);
    }
    private async yahooHistory(assetId: AssetId, tfId: string, limit: number): Promise<HistoryResponse> {
        if (!yahooSupports(tfId)) throw Object.assign(new Error(`No ${tfId} data for this instrument: the source has nothing finer than one minute.`), { statusCode: 400 });
        const key = `${assetId}:${tfId}`, hit = this.yahooCache.get(key), ms = tfOf(tfId)?.ms ?? 60_000;
        // Fresh enough: half a bar, between one and ten minutes. Open charts are kept current by the live refresh.
        const ttl = Math.min(10 * 60_000, Math.max(60_000, ms / 2));
        const view = (r: HistoryResponse, note = ''): HistoryResponse => ({ ...r, bars: r.bars.slice(-limit), source: `${r.source}${note}` });
        if (hit && Date.now() - hit.at < ttl) return view(hit.res);
        try {
            const c = await this.yahoo.chart(assetId, tfId);
            this.applyYahooMeta(assetId, c.meta);
            this.store.saveBars(assetId, tfId, c.bars.filter((b) => b.closed));
            const res: HistoryResponse = { assetId, tf: tfId, bars: c.bars, source: parseAssetId(assetId)?.cls === 'FUT' ? 'yahoo (delayed about 10 min)' : 'yahoo' };
            this.yahooCache.set(key, { at: Date.now(), res });
            return view(res);
        } catch (e) {
            // The provider is refusing or unreachable: real bars fetched earlier are better than an empty chart, and are labelled.
            if (hit) return view(hit.res, `, fetched ${Math.round((Date.now() - hit.at) / 60_000)} min ago: provider unavailable`);
            throw e;
        }
    }

    // ───────────────────────── handlers ─────────────────────────
    private onTick(t: Tick) {
        // Secondary venues prove their feed is alive and feed derivatives stats; prices and bars come from the primary venue.
        if (t.venue !== 'binance') return;
        if (!this.universe.has(t.assetId)) return;
        const price = D(t.price);
        this.last.set(t.assetId, { price, ts: t.recvTs });
        this.latency.push(t.recvTs - t.ts); if (this.latency.length > 400) this.latency.shift();
        const row = this.rows.get(t.assetId);
        if (row) { row.last = t.price; row.ts = t.ts; this.changed.add(t.assetId); }
        if (this.wanted(tradesChannel(t.assetId))) { let b = this.tradeBatch.get(t.assetId); if (!b) this.tradeBatch.set(t.assetId, (b = [])); b.push(t); }
        for (const tfId of AGG_TFS) this.emitAgg(t.assetId, tfId, this.aggs.get(`${t.assetId}:${tfId}`)!, (a) => a.agg.add(t));
        const usd = price.times(t.size);
        if (usd.gte(this.cfg.largeTradeUsd)) {
            const lt: LargeTrade = { assetId: t.assetId, venue: t.venue, side: t.side, price: t.price, size: t.size, usd: usd.toFixed(2), ts: t.ts };
            push(this.state.largeTrades, lt, 300);
            this.bus.publish({ ch: 'intel', type: 'largeTrade', data: lt });
            this.hooks.onLargeTrade?.(lt);
        }
        this.hooks.onTick?.(t);
    }

    private emitAgg(assetId: AssetId, tfId: string, a: Agg, run: (a: Agg) => Bar[]) {
        const out = run(a);
        if (!out.length) return;
        const ch = barsChannel(assetId, tfId), wanted = this.wanted(ch), now = Date.now();
        for (const bar of out) {
            if (bar.closed) {
                // The first bar after start-up only saw part of its interval, so it is not published.
                if (!a.warm) { a.warm = true; continue; }
                if (wanted) this.bus.publish({ ch, bar });
            } else if (a.warm && wanted && now - a.lastForming >= 250) { a.lastForming = now; this.bus.publish({ ch, bar }); }
        }
    }
    /** Closes sub-minute bars on the clock, in exchange time, so a quiet market still closes its bar. */
    private flushAggregators() {
        if (!this.latency.length) return;
        // Exchange clock ≈ local clock − the largest recently seen delivery delay (bounded).
        const lag = Math.min(3000, Math.max(0, ...this.latency.slice(-100)));
        const exchangeNow = Date.now() - lag;
        for (const [key, a] of this.aggs) {
            const i = key.lastIndexOf(':');
            this.emitAgg(key.slice(0, i) as AssetId, key.slice(i + 1), a, (x) => x.agg.flush(exchangeNow));
        }
    }

    private onTicker(t: Ticker24h) {
        if (!this.universe.has(t.assetId)) return;
        const row = this.rows.get(t.assetId);
        if (row) Object.assign(row, { last: t.last, changePct: t.changePct, volumeQuote: t.volumeQuote, high: t.high, low: t.low, ts: t.ts });
        else this.rows.set(t.assetId, { assetId: t.assetId, last: t.last, changePct: t.changePct, volumeQuote: t.volumeQuote, high: t.high, low: t.low, ts: t.ts, spark: [], momentum: null, bias: null, biasConfidence: null });
        if (!this.last.has(t.assetId)) this.last.set(t.assetId, { price: D(t.last), ts: Date.now() });
        this.hooks.onQuote?.(t.assetId, D(t.last), Date.now());
        this.changed.add(t.assetId);
    }

    // ───────────────────────── order books ─────────────────────────
    /** (Re)starts synchronisation for one asset: buffer diffs, then load a REST snapshot (rate-limited queue). */
    private resyncBook(assetId: AssetId, why: string) {
        if (!this.universe.has(assetId)) return;
        let e = this.local.get(assetId);
        if (!e) this.local.set(assetId, (e = { book: new LocalBook(), lastEmit: 0, nextSyncAt: 0, backoffMs: 2000, queued: false, syncs: 0, waitingSince: 0 }));
        e.book.reset();
        this.books.delete(assetId);
        e.waitingSince = Date.now();
        if (e.syncs > 0) log.throttled('warn', `book:${assetId}`, 30_000, 'order book resync', { assetId, why });
        this.queueSnapshot(assetId);
    }
    private queueSnapshot(assetId: AssetId) {
        const e = this.local.get(assetId);
        if (!e || e.queued) return;
        e.queued = true; this.syncQueue.push(assetId);
        void this.drainSnapshots();
    }
    /** One snapshot at a time, at least 1.2 s apart (weight 50 each), and never sooner than an asset's own backoff. */
    private async drainSnapshots() {
        if (this.syncBusy) return;
        this.syncBusy = true;
        try {
            while (this.syncQueue.length && !this.stopped) {
                const assetId = this.syncQueue.shift()!, e = this.local.get(assetId);
                if (!e) continue;
                // The snapshot must be newer than the first buffered diff, so wait for the stream to start talking
                // (up to 3 s: a quiet market may have nothing to say).
                const wait = Math.max(e.nextSyncAt - Date.now(), e.book.buffered === 0 && Date.now() - e.waitingSince < 3000 ? 200 : 0);
                if (wait > 0) {
                    // Not due yet: put it back and look again shortly, without spinning.
                    this.syncQueue.push(assetId);
                    await sleep(Math.min(wait, this.syncQueue.length > 1 ? 250 : wait));
                    continue;
                }
                e.queued = false;
                e.nextSyncAt = Date.now() + e.backoffMs;
                e.backoffMs = Math.min(60_000, e.backoffMs * 2);
                let result: string;
                try {
                    const snap = normDepthSnapshot(await this.http.json(`${BINANCE_REST}/api/v3/depth?symbol=${toProvider(assetId, 'binance')}&limit=1000`, { feed: 'binance:rest', timeoutMs: 8000 }));
                    if (this.local.get(assetId) !== e) continue;
                    result = snap ? e.book.onSnapshot(snap) : 'bad snapshot';
                } catch (err) { result = errMsg(err); }
                if (result === 'synced') { e.syncs++; this.emitBook(assetId, e, Date.now(), true); }
                else {
                    log.throttled('warn', `booksync:${assetId}`, 30_000, 'order book snapshot not usable yet; retrying', { assetId, result, retryInMs: Math.max(0, e.nextSyncAt - Date.now()) });
                    this.queueSnapshot(assetId);
                }
                await sleep(1200);
            }
        } finally { this.syncBusy = false; }
    }
    private onDepthDiff(stream: string, data: unknown, recvTs: number) {
        const assetId = toCanonical(stream.split('@')[0], 'binance'), e = assetId ? this.local.get(assetId) : undefined;
        if (!assetId || !e) return;
        const d = normDepthDiff(data);
        if (!d) return;
        const r = e.book.onDiff(d);
        if (r === 'gap') { this.resyncBook(assetId, 'sequence gap'); return; }
        if (r !== 'applied') return;
        if (e.book.crossed) { this.resyncBook(assetId, 'crossed book'); return; }
        // A book that has stayed in sequence for a while earns its short resync backoff back.
        if (e.book.applied === 300) e.backoffMs = 2000;
        this.emitBook(assetId, e, recvTs, false);
    }
    /** Hands the desk/agents the top 500 levels and publishes the top 50, at most 4 times a second per asset. */
    private emitBook(assetId: AssetId, e: { book: LocalBook; lastEmit: number }, ts: number, force: boolean) {
        if (!force && ts - e.lastEmit < 250) return;
        const b = e.book.snapshot(assetId, ts, 500);
        if (!b) return;
        e.lastEmit = ts;
        this.books.set(assetId, b);
        this.hooks.onBook?.(b);
        if (this.wanted(bookChannel(assetId))) this.bus.publish({ ch: bookChannel(assetId), book: this.trimBook(b) });
    }
    private trimBook(b: BookSnapshot): BookSnapshot { return { ...b, bids: b.bids.slice(0, 50), asks: b.asks.slice(0, 50) }; }
    /** Top 50 levels a side, as sent to clients. */
    bookView(assetId: AssetId): BookSnapshot | null { const b = this.books.get(assetId); return b ? this.trimBook(b) : null; }

    private onKline(assetId: AssetId, interval: string, bar: Bar) {
        const tfId = TIMEFRAMES.find((t) => binanceInterval(t.id) === interval)?.id;
        if (!tfId) return;
        const ch = barsChannel(assetId, tfId), now = Date.now();
        if (bar.closed) { this.store.saveBars(assetId, tfId, [bar]); this.mergeIntoCache(assetId, tfId, bar); }
        if (!bar.closed) { const lastSent = this.barSent.get(ch) ?? 0; if (now - lastSent < 250) return; this.barSent.set(ch, now); }
        this.bus.publish({ ch, bar });
    }
    private mergeIntoCache(assetId: AssetId, tfId: string, bar: Bar) {
        const c = this.cache.get(`${assetId}:${tfId}`);
        if (!c || !c.bars.length) return;
        const lastBar = c.bars[c.bars.length - 1];
        if (bar.t === lastBar.t) c.bars[c.bars.length - 1] = bar; else if (bar.t > lastBar.t) { c.bars.push(bar); if (c.bars.length > 1000) c.bars.shift(); }
    }

    private flushTickers() {
        if (!this.changed.size) return;
        const data = [...this.changed].map((a) => this.rows.get(a)).filter((r): r is TickerRow => !!r);
        this.changed.clear();
        if (data.length) this.bus.publish({ ch: 'tickers', data });
    }
    private flushTrades() {
        for (const [assetId, ticks] of this.tradeBatch) { if (ticks.length) this.bus.publish({ ch: tradesChannel(assetId), ticks: ticks.splice(0) }); }
    }

    // ───────────────────────── history ─────────────────────────
    /** Bars for a chart. Sub-minute timeframes are rolled up from Binance 1s candles. */
    async history(assetId: AssetId, tfId: string, limit = 500): Promise<HistoryResponse> {
        const t = tfOf(tfId);
        if (!t) throw new Error(`Unknown timeframe ${tfId}`);
        if (!this.universe.has(assetId)) throw new Error(`${assetId} is not in the configured universe`);
        limit = Math.min(1000, Math.max(1, limit));
        if (this.twelveState.has(assetId)) return this.twelveHistory(assetId, tfId, limit);
        if (!isCrypto(assetId)) return this.yahooHistory(assetId, tfId, limit);
        if (isAgg(tfId)) {
            const base = await this.binance.klines(assetId, '1s', 1000);
            const now = Date.now(), bars = rollUp(base, t.ms).map((b) => ({ ...b, closed: b.closed && b.t + t.ms <= now }));
            // The first rolled bar may have started before the 1s window; drop it rather than show a partial candle.
            if (bars.length > 1 && base.length && base[0].t !== bars[0].t) bars.shift();
            return { assetId, tf: tfId, bars: bars.slice(-limit), source: 'binance (1s candles rolled up)' };
        }
        const { value, source } = await withFallback<Bar[]>([
            { name: 'binance', run: () => this.binance.klines(assetId, tfId, limit) },
            { name: 'okx', run: () => this.fallback.okx(assetId, tfId, t.ms, limit) },
            { name: 'bybit', run: () => this.fallback.bybit(assetId, tfId, t.ms, limit) },
            { name: 'coinbase', run: () => this.fallback.coinbase(assetId, tfId, t.ms) },
        ].filter((p) => this.cfg.venues.has(p.name as 'binance')), (b) => b.length > 0);
        this.store.saveBars(assetId, tfId, value.filter((b) => b.closed));
        return { assetId, tf: tfId, bars: value.slice(-limit), source };
    }

    /** Cached bars for agents and analytics; refreshed when older than `maxAgeMs`. Never throws: stale cache or []. */
    async bars(assetId: AssetId, tfId: string, limit = 500, maxAgeMs?: number): Promise<Bar[]> {
        const key = `${assetId}:${tfId}`, c = this.cache.get(key), t = tfOf(tfId);
        const age = maxAgeMs ?? Math.min(5 * 60_000, (t?.ms ?? 60_000) / 4);
        if (c && Date.now() - c.fetchedAt < age && c.bars.length >= Math.min(limit, 50)) return c.bars;
        let p = this.inflight.get(key);
        if (!p) {
            p = this.history(assetId, tfId, Math.max(limit, 500)).then((h) => { const next = { bars: h.bars, fetchedAt: Date.now(), source: h.source }; this.cache.set(key, next); return next; }).finally(() => this.inflight.delete(key));
            this.inflight.set(key, p);
        }
        try { return (await p).bars; }
        catch (e) { log.throttled('warn', `bars:${key}`, 60_000, 'history fetch failed', { assetId, tf: tfId, error: errMsg(e) }); return c?.bars ?? []; }
    }

    private async seedTickers() {
        try { for (const t of await this.binance.tickers(this.cfg.universe)) this.onTicker(t); }
        catch (e) { log.warn('initial ticker snapshot failed; waiting for the stream', { error: errMsg(e) }); }
    }
    private async refreshSparks() {
        for (const a of this.cfg.assets) {
            // Twelve Data history costs a credit per call, so its sparklines refresh a few times a day.
            const bars = await this.bars(a, '1h', 500, this.twelveState.has(a) ? 6 * 3600e3 : 9 * 60_000);
            const row = this.rows.get(a);
            if (row && bars.length) {
                row.spark = bars.slice(-24).map((b) => b.c);
                const r = ind.rsi(toDBars(bars.slice(-200)).map((b) => b.c), 14);
                const lastR = r[r.length - 1];
                row.momentum = lastR ? lastR.toFixed(2) : null;
                this.changed.add(a);
            }
            // Yahoo and Twelve Data are asked slowly; the exchanges can take a quick sweep.
            await new Promise((r) => setTimeout(r, isCrypto(a) ? 150 : 2000));
        }
    }
    private async refreshVolIndex() {
        const btc = this.cfg.universe.find((a) => parseAssetId(a)?.base === 'BTC');
        if (!btc) return;
        const bars = await this.bars(btc, '1D', 100, 20 * 60_000);
        const closes = bars.filter((b) => b.closed).slice(-31).map((b) => D(b.c));
        const rv = closes.length >= 31 ? quant.realizedVol(closes, 365) : null;
        this.btcRv30 = rv ? rv.times(100).toFixed(2) : null;
        this.publishTop();
    }
    setBias(assetId: AssetId, bias: Bias, confidence: number) {
        const row = this.rows.get(assetId);
        if (row && (row.bias !== bias || row.biasConfidence !== confidence)) { row.bias = bias; row.biasConfidence = confidence; this.changed.add(assetId); }
    }

    // ───────────────────────── derivatives venues ─────────────────────────
    private setDeriv(d: DerivStat) { this.state.deriv.set(`${d.venue}:${d.assetId}`, d); }
    private onLiquidation(l: Liquidation) {
        const spot = spotOf(l.assetId);
        if (this.liqWindowStart === null) this.liqWindowStart = Date.now();
        push(this.state.liquidations, l, 2000);
        if (spot && (this.universe.has(spot) || this.universe.has(l.assetId))) this.bus.publish({ ch: 'intel', type: 'liquidation', data: l });
    }
    private perps(venue: 'bybit' | 'okx' | 'binance-futures' | 'hyperliquid') { return this.cfg.universe.map((a) => perpOf(a)).filter((a): a is AssetId => !!a).map((a) => ({ a, venue })); }

    private startBinanceFutures() {
        const bases = new Set(this.cfg.universe.map((a) => perpOf(a)));
        this.stops.push(poll(this.monitor, { feed: 'binance-futures:funding', venue: 'binance-futures', intervalMs: 30_000 }, async () => {
            const now = Date.now();
            for (const d of normPremiumIndex(await this.http.json(`${BINANCE_F_REST}/fapi/v1/premiumIndex`, { feed: 'binance-futures:funding' }), now)) {
                if (!bases.has(d.assetId)) continue;
                const oi = this.futOi.get(d.assetId);
                this.setDeriv({ ...d, openInterestUsd: oi && d.markPrice ? D(oi).times(d.markPrice).toFixed(2) : null });
            }
        }));
        let i = 0;
        const assets = this.cfg.agentAssets.map((a) => perpOf(a)).filter((a): a is AssetId => !!a);
        this.stops.push(poll(this.monitor, { feed: 'binance-futures:oi', venue: 'binance-futures', intervalMs: Math.max(5000, 60_000 / Math.max(1, assets.length)) }, async () => {
            if (!assets.length) return;
            const a = assets[i++ % assets.length], p = parseAssetId(a)!;
            const oi = normOpenInterest(await this.http.json(`${BINANCE_F_REST}/fapi/v1/openInterest?symbol=${p.base}${p.quote}`, { feed: 'binance-futures:oi' }));
            if (oi) this.futOi.set(oi.assetId, oi.contracts);
        }));
        this.liqFeeds.push('binance-futures:liquidations');
        this.sock({
            feed: 'binance-futures:liquidations', venue: 'binance-futures', url: BINANCE_F_WS, monitor: this.monitor, staleAfterMs: null, ping: { everyMs: 2000, payload: 'frame' },
            onOpen: () => {}, onMessage: (text) => { const l = normForceOrder(safeJson(text)); if (l) this.onLiquidation(l); },
        });
    }

    private startBybit() {
        const syms = this.perps('bybit').map(({ a }) => { const p = parseAssetId(a)!; return `${p.base}${p.quote}`; });
        const tick = new BybitTickerState();
        this.liqFeeds.push('bybit:linear');
        this.sock({
            feed: 'bybit:linear', venue: 'bybit', url: BYBIT_WS, monitor: this.monitor, ping: { everyMs: 2000, payload: () => JSON.stringify({ op: 'ping' }) },
            isHeartbeat: (t) => t.includes('"op":"pong"') || t.includes('"ret_msg":"pong"'),
            onOpen: (send) => { const args = syms.flatMap((s) => [`publicTrade.${s}`, `tickers.${s}`, `allLiquidation.${s}`]); for (let i = 0; i < args.length; i += 10) send({ op: 'subscribe', args: args.slice(i, i + 10) }); },
            onMessage: (text, recvTs) => {
                const m = safeJson(text);
                for (const t of normBybitTrades(m, recvTs)) this.onTick(t);
                const d = tick.apply(m, recvTs); if (d) this.setDeriv(d);
                for (const l of normBybitLiquidations(m)) this.onLiquidation(l);
            },
        });
    }

    private startOkx() {
        const perps = this.perps('okx').map(({ a }) => { const p = parseAssetId(a)!; return `${p.base}-${p.quote}-SWAP`; });
        const spots = this.cfg.universe.map((a) => { const p = parseAssetId(a)!; return `${p.base}-${p.quote}`; });
        this.sock({
            feed: 'okx:public', venue: 'okx', url: OKX_WS, monitor: this.monitor, ping: { everyMs: 2000, payload: 'ping' }, isHeartbeat: (t) => t === 'pong',
            onOpen: (send) => send({ op: 'subscribe', args: [...spots.map((instId) => ({ channel: 'trades', instId })), ...perps.flatMap((instId) => [{ channel: 'funding-rate', instId }, { channel: 'open-interest', instId }])] }),
            onMessage: (text, recvTs) => {
                const m = safeJson(text);
                for (const t of normOkxTrades(m, recvTs)) this.onTick(t);
                for (const part of normOkxDeriv(m, recvTs)) {
                    const prev = this.okxDeriv.get(part.assetId) ?? { assetId: part.assetId, venue: 'okx' as const, fundingRate: null, openInterestUsd: null, markPrice: null, ts: recvTs };
                    const next = { ...prev, ...part, venue: 'okx' as const };
                    this.okxDeriv.set(part.assetId, next); this.setDeriv(next);
                }
            },
        });
    }

    private startCoinbase() {
        const product_ids = this.cfg.universe.map((a) => { const p = parseAssetId(a)!; return `${p.base}-${p.quote === 'USDT' ? 'USD' : p.quote}`; });
        this.sock({
            feed: 'coinbase:matches', venue: 'coinbase', url: COINBASE_WS, monitor: this.monitor, isHeartbeat: (t) => t.includes('"type":"heartbeat"'),
            onOpen: (send) => send({ type: 'subscribe', product_ids, channels: ['matches', 'heartbeat'] }),
            onMessage: (text, recvTs) => { const t = normCoinbaseMatch(safeJson(text), recvTs); if (t) this.onTick(t); },
        });
    }

    private startHyperliquid() {
        const coins = this.cfg.agentAssets.map((a) => parseAssetId(a)!.base);
        const want = new Set(this.cfg.universe.map((a) => `CRYPTO:${parseAssetId(a)!.base}-USD-PERP`));
        this.sock({
            feed: 'hyperliquid:trades', venue: 'hyperliquid', url: HL_WS, monitor: this.monitor, ping: { everyMs: 2000, payload: () => JSON.stringify({ method: 'ping' }) }, isHeartbeat: (t) => t.includes('"channel":"pong"'),
            onOpen: (send) => { for (const coin of coins) send({ method: 'subscribe', subscription: { type: 'trades', coin } }); },
            onMessage: (text, recvTs) => { for (const t of normHyperliquidTrades(safeJson(text), recvTs)) this.onTick(t); },
        });
        this.stops.push(poll(this.monitor, { feed: 'hyperliquid:ctx', venue: 'hyperliquid', intervalMs: 30_000 }, async () => {
            for (const d of normHyperliquidCtxs(await this.http.json(HL_REST, { method: 'POST', body: { type: 'metaAndAssetCtxs' }, feed: 'hyperliquid:ctx' }), Date.now())) if (want.has(d.assetId)) this.setDeriv(d);
        }));
    }

    // ───────────────────────── macro ─────────────────────────
    private startCoingecko() {
        this.stops.push(poll(this.monitor, { feed: 'coingecko:global', venue: 'coingecko', intervalMs: 60_000 }, async () => {
            const g = normCoingeckoGlobal(await this.http.json(COINGECKO_GLOBAL, { feed: 'coingecko:global' }), Date.now());
            if (!g) throw new Error('coingecko: unexpected response shape');
            this.global = g; this.publishTop();
        }));
    }
    private startNews() {
        for (const f of NEWS_FEEDS) {
            const feed = `news:${f.source.toLowerCase().replace(/\s+/g, '')}`;
            this.stops.push(poll(this.monitor, { feed, venue: 'news', intervalMs: 3 * 60_000, initialDelayMs: 500 }, async () => {
                const items = parseFeed(await this.http.text(f.url, { feed }), f.source);
                if (!items.length) throw new Error(`${f.source}: feed had no readable items`);
                const seen = new Set(this.state.newsRaw.map((n) => n.id));
                this.state.newsRaw = [...items.filter((n) => !seen.has(n.id)), ...this.state.newsRaw].sort((a, b) => b.ts - a.ts).slice(0, 300);
                this.publishNews();
            }));
        }
        this.every(30_000, () => this.publishNews());
    }
    private publishNews() {
        const live = NEWS_FEEDS.some((f) => this.monitor.isLive(`news:${f.source.toLowerCase().replace(/\s+/g, '')}`));
        const scored = scoreNews(this.state.newsRaw).slice(0, 80);
        const changed = live !== this.state.newsLive || scored.length !== this.state.news.length || scored[0]?.id !== this.state.news[0]?.id;
        this.state.newsLive = live; this.state.news = scored;
        if (changed) this.bus.publish({ ch: 'intel', type: 'news', data: scored, live });
    }
    private startOnChain() {
        const pub = () => this.bus.publish({ ch: 'intel', type: 'onchain', data: this.state.onchain });
        this.stops.push(poll(this.monitor, { feed: 'onchain:stablecoins', venue: 'onchain', intervalMs: 15 * 60_000 }, async () => {
            const s = normStablecoins(await this.http.json(STABLECOINS_URL, { feed: 'onchain:stablecoins', timeoutMs: 20_000 }));
            if (!s) throw new Error('defillama: unexpected response shape');
            this.state.onchain = mergeOnChain(this.state.onchain, { stablecoinSupplyUsd: s.supply, stablecoinChange7dPct: s.change7dPct }, 'defillama', Date.now()); pub();
        }));
        this.stops.push(poll(this.monitor, { feed: 'onchain:mempool', venue: 'onchain', intervalMs: 60_000 }, async () => {
            const [m, f] = await Promise.all([this.http.json(`${MEMPOOL_URL}/mempool`, { feed: 'onchain:mempool' }), this.http.json(`${MEMPOOL_URL}/v1/fees/recommended`, { feed: 'onchain:mempool' })]);
            const n = normMempool(m, f);
            if (n.txs === null && n.fastFee === null) throw new Error('mempool.space: unexpected response shape');
            this.state.onchain = mergeOnChain(this.state.onchain, { btcMempoolTxs: n.txs, btcFastFeeSatVb: n.fastFee }, 'mempool.space', Date.now()); pub();
        }));
    }

    // ───────────────────────── aggregates for the top bar ─────────────────────────
    topBar(): TopBar {
        const now = Date.now();
        // Open-interest-weighted mean funding over fresh stats (≤ 10 min old) that carry both numbers.
        let num = ZERO, den = ZERO; const venues = new Set<string>();
        let plain = ZERO, plainN = 0;
        for (const d of this.state.deriv.values()) {
            if (now - d.ts > 10 * 60_000 || d.fundingRate === null) continue;
            venues.add(d.venue); plain = plain.plus(d.fundingRate); plainN++;
            if (d.openInterestUsd !== null && D(d.openInterestUsd).gt(0)) { num = num.plus(D(d.fundingRate).times(d.openInterestUsd)); den = den.plus(d.openInterestUsd); }
        }
        const fundingAvg = den.gt(0) ? str(num.div(den).toDecimalPlaces(8)) : plainN ? str(plain.div(plainN).toDecimalPlaces(8)) : null;
        const liqLive = this.liqFeeds.some((f) => this.monitor.isLive(f));
        let liq: string | null = null, start: number | null = null;
        if (liqLive || this.state.liquidations.length) {
            const cutoff = now - LIQ_WINDOW_MS; let sum = ZERO;
            for (const l of this.state.liquidations) if (l.ts >= cutoff) sum = sum.plus(l.usd);
            liq = sum.toFixed(2); start = Math.max(cutoff, this.liqWindowStart ?? now);
        }
        // Global stats older than 15 minutes are withheld rather than shown as current.
        const global = this.global && now - this.global.ts < 15 * 60_000 ? this.global : null;
        return { global, fundingAvg, fundingVenues: venues.size, liquidationsUsd: liq, liqWindowStart: start, btcRv30: this.btcRv30, ts: now };
    }
    private publishTop() {
        const top = this.topBar(), { ts: _t, ...rest } = top, key = JSON.stringify(rest);
        if (key === this.topJson) return;
        this.topJson = key;
        this.bus.publish({ ch: 'top', data: top });
    }
    private derivJson = '';
    private publishDeriv() {
        const data = [...this.state.deriv.values()], key = JSON.stringify(data);
        if (key === this.derivJson) return;
        this.derivJson = key;
        this.bus.publish({ ch: 'intel', type: 'deriv', data });
    }

    tickers(): TickerRow[] { return this.cfg.assets.map((a) => this.rows.get(a)).filter((r): r is TickerRow => !!r); }
    feedLatency(): number | null {
        if (!this.latency.length) return null;
        const s = [...this.latency].sort((a, b) => a - b);
        return s[Math.floor(s.length / 2)];
    }
    latencyStats(exec: number[]): LatencyStats {
        const s = [...exec].sort((a, b) => a - b), pct = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null);
        return { feedMs: this.feedLatency(), execP50Ms: pct(0.5), execP95Ms: pct(0.95), samples: s.length };
    }
}
export { uid };
