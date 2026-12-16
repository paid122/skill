// Every provider normaliser against a recorded/documented payload shape. Numbers must come out as exact
// decimal strings, symbols as canonical ids, and malformed rows must be dropped rather than patched.
import { describe, expect, it } from 'vitest';
import { normAggTrade, normDepth, normKlineEvent, normKlines, normMiniTickers, normTicker24h, binanceInterval, streamSymbol } from '../src/providers/binance';
import {
    BybitTickerState, normBybitKlines, normBybitLiquidations, normBybitTrades, normCoinbaseCandles, normCoinbaseMatch, normForceOrder, normHyperliquidCtxs, normHyperliquidTrades,
    normOkxCandles, normOkxDeriv, normOkxTrades, normOpenInterest, normPremiumIndex,
} from '../src/providers/derivs';
import { mergeOnChain, normCoingeckoGlobal, normMempool, normStablecoins, parseFeed } from '../src/providers/macro';

const NOW = 1_797_417_700_000;

describe('binance spot', () => {
    it('aggTrade → Tick with taker side and exact decimals', () => {
        // Shape captured from data-stream.binance.vision
        const t = normAggTrade({ e: 'aggTrade', E: 1797417701130, s: 'BTCUSDT', a: 4170020493, p: '43714.43000000', q: '0.01000000', f: 1, l: 2, T: 1797417701122, m: false, M: true }, NOW);
        expect(t).toEqual({ assetId: 'CRYPTO:BTC-USDT', venue: 'binance', price: '43714.43', size: '0.01', side: 'buy', ts: 1797417701122, recvTs: NOW, tradeId: 'binance:4170020493' });
        expect(normAggTrade({ e: 'aggTrade', s: 'BTCUSDT', a: 1, p: '1', q: '2', T: 5, m: true }, NOW)?.side).toBe('sell');
    });
    it('drops malformed trades', () => {
        expect(normAggTrade({ e: 'aggTrade', s: 'BTCUSDT', a: 1, p: 'NaN', q: '1', T: 5, m: false }, NOW)).toBeNull();
        expect(normAggTrade({ e: 'aggTrade', s: 'BTCUSDT', a: 1, p: '0', q: '1', T: 5, m: false }, NOW)).toBeNull();
        expect(normAggTrade({ e: 'trade' }, NOW)).toBeNull();
        expect(normAggTrade(null, NOW)).toBeNull();
    });
    it('REST klines → Bars; the forming candle is not closed; bad rows are dropped', () => {
        const rows = [
            [NOW - 120_000, '43700.10', '43750.00', '43690.00', '43720.55', '12.34500000', NOW - 60_001, '539000.1', 812, '6.10000000', '266000.0', '0'],
            [NOW - 60_000, '43720.55', '43730.00', '43710.00', '43714.43', '5.00650000', NOW + 59_999, '218000.0', 301, '2.81000000', '122000.0', '0'],
            [NOW, 'oops', '1', '1', '1', '1', NOW, '1', 1, '1', '1', '0'],
            'not a row',
        ];
        const bars = normKlines(rows, NOW);
        expect(bars).toHaveLength(2);
        expect(bars[0]).toEqual({ t: NOW - 120_000, o: '43700.1', h: '43750', l: '43690', c: '43720.55', v: '12.345', bv: '6.1', n: 812, closed: true });
        expect(bars[1].closed).toBe(false);
        expect(normKlines({ code: -1121 }, NOW)).toEqual([]);
    });
    it('kline stream event', () => {
        const k = normKlineEvent({ e: 'kline', E: NOW, s: 'ETHUSDT', k: { t: NOW - 1000, T: NOW - 1, s: 'ETHUSDT', i: '1s', o: '2300.01', c: '2300.05', h: '2300.10', l: '2300.00', v: '1.5', n: 7, x: true, q: '3450', V: '0.9', Q: '2070' } });
        expect(k).toEqual({ assetId: 'CRYPTO:ETH-USDT', interval: '1s', bar: { t: NOW - 1000, o: '2300.01', h: '2300.1', l: '2300', c: '2300.05', v: '1.5', bv: '0.9', n: 7, closed: true } });
        expect(normKlineEvent({ e: 'kline', s: 'ETHUSDT', k: { t: 1, i: '1s', o: '0', c: '1', h: '1', l: '1', v: '1' } })).toBeNull();
    });
    it('partial depth → BookSnapshot stamped with the receive time', () => {
        const b = normDepth('btcusdt@depth20@100ms', { lastUpdateId: 1, bids: [['43714.42000000', '0.11603000'], ['43714.41', '0.00061']], asks: [['43714.43', '2.5'], ['bad', '1']] }, NOW);
        expect(b).toEqual({ assetId: 'CRYPTO:BTC-USDT', venue: 'binance', ts: NOW, bids: [['43714.42', '0.11603'], ['43714.41', '0.00061']], asks: [['43714.43', '2.5']] });
        expect(normDepth('btcusdt@depth20@100ms', { bids: [], asks: [] }, NOW)).toBeNull();
    });
    it('mini tickers and REST 24h tickers compute the change from open', () => {
        const [m] = normMiniTickers([{ e: '24hrMiniTicker', E: NOW, s: 'BTCUSDT', c: '43714.42', o: '45360.00', h: '46185.45', l: '43411.00', v: '34000.5', q: '1537443661.76' }, { s: 'BTCUSDT', c: 'x' }], NOW + 5);
        expect(m).toEqual({ assetId: 'CRYPTO:BTC-USDT', venue: 'binance', last: '43714.42', open: '45360', high: '46185.45', low: '43411', changePct: '-3.6278', volumeBase: '34000.5', volumeQuote: '1537443661.76', ts: NOW });
        const [r] = normTicker24h([{ symbol: 'SOLUSDT', lastPrice: '110', openPrice: '100', highPrice: '111', lowPrice: '99', volume: '10', quoteVolume: '1050', closeTime: NOW }], 0);
        expect(r.changePct).toBe('10.0000');
        expect(r.assetId).toBe('CRYPTO:SOL-USDT');
    });
    it('maps timeframes and stream symbols', () => {
        expect(binanceInterval('1D')).toBe('1d'); expect(binanceInterval('5s')).toBeNull();
        expect(streamSymbol('CRYPTO:BTC-USDT')).toBe('btcusdt');
    });
});

describe('binance futures', () => {
    it('premium index → funding and mark', () => {
        expect(normPremiumIndex([{ symbol: 'BTCUSDT', markPrice: '43720.10000000', lastFundingRate: '0.00010000', time: NOW }, { nope: 1 }], 0))
            .toEqual([{ assetId: 'CRYPTO:BTC-USDT-PERP', venue: 'binance-futures', fundingRate: '0.0001', openInterestUsd: null, markPrice: '43720.1', ts: NOW }]);
        expect(normPremiumIndex({ symbol: 'ETHUSDT', markPrice: '2300', lastFundingRate: '-0.00005', time: NOW }, 0)[0].fundingRate).toBe('-0.00005');
    });
    it('open interest and liquidations', () => {
        expect(normOpenInterest({ symbol: 'BTCUSDT', openInterest: '81234.567', time: NOW })).toEqual({ assetId: 'CRYPTO:BTC-USDT-PERP', contracts: '81234.567' });
        expect(normOpenInterest({ symbol: 'BTCUSDT' })).toBeNull();
        // A liquidation SELL closes a long.
        expect(normForceOrder({ e: 'forceOrder', E: NOW, o: { s: 'BTCUSDT', S: 'SELL', o: 'LIMIT', q: '0.500', p: '43000.00', ap: '43010.50', z: '0.500', T: NOW } }))
            .toEqual({ assetId: 'CRYPTO:BTC-USDT-PERP', venue: 'binance-futures', side: 'long', price: '43010.5', size: '0.5', usd: '21505.25', ts: NOW });
        expect(normForceOrder({ e: 'forceOrder', o: { s: 'BTCUSDT', S: 'HOLD' } })).toBeNull();
    });
});

describe('bybit', () => {
    it('public trades', () => {
        const ticks = normBybitTrades({ topic: 'publicTrade.BTCUSDT', type: 'snapshot', ts: NOW, data: [{ T: NOW - 3, s: 'BTCUSDT', S: 'Sell', v: '0.250', p: '43710.50', i: 'abc-1' }, { s: 'BTCUSDT', S: 'Hold', v: '1', p: '1', T: 1 }] }, NOW);
        expect(ticks).toEqual([{ assetId: 'CRYPTO:BTC-USDT-PERP', venue: 'bybit', price: '43710.5', size: '0.25', side: 'sell', ts: NOW - 3, recvTs: NOW, tradeId: 'bybit:abc-1' }]);
        expect(normBybitTrades({ topic: 'tickers.BTCUSDT' }, NOW)).toEqual([]);
    });
    it('ticker snapshot then delta keeps unchanged fields', () => {
        const s = new BybitTickerState();
        expect(s.apply({ topic: 'tickers.BTCUSDT', type: 'snapshot', ts: NOW, data: { symbol: 'BTCUSDT', markPrice: '43700.00', fundingRate: '0.0001', openInterestValue: '5300000000.50' } }, 0))
            .toEqual({ assetId: 'CRYPTO:BTC-USDT-PERP', venue: 'bybit', fundingRate: '0.0001', openInterestUsd: '5300000000.5', markPrice: '43700', ts: NOW });
        const d = s.apply({ topic: 'tickers.BTCUSDT', type: 'delta', ts: NOW + 1, data: { symbol: 'BTCUSDT', markPrice: '43701.00' } }, 0);
        expect(d).toMatchObject({ markPrice: '43701', fundingRate: '0.0001', openInterestUsd: '5300000000.5', ts: NOW + 1 });
    });
    it('liquidations: S is the liquidated position side', () => {
        expect(normBybitLiquidations({ topic: 'allLiquidation.ETHUSDT', data: [{ T: NOW, s: 'ETHUSDT', S: 'Buy', v: '2', p: '2300.5' }] }))
            .toEqual([{ assetId: 'CRYPTO:ETH-USDT-PERP', venue: 'bybit', side: 'long', price: '2300.5', size: '2', usd: '4601.00', ts: NOW }]);
    });
    it('klines are returned oldest first', () => {
        const bars = normBybitKlines({ result: { list: [[String(NOW - 60_000), '2', '3', '1', '2.5', '10', '25'], [String(NOW - 120_000), '1', '2', '1', '2', '5', '9']] } }, 60_000, NOW);
        expect(bars.map((b) => b.t)).toEqual([NOW - 120_000, NOW - 60_000]);
        expect(bars[1]).toEqual({ t: NOW - 60_000, o: '2', h: '3', l: '1', c: '2.5', v: '10', bv: null, n: null, closed: true });
    });
});

describe('okx', () => {
    it('trades', () => {
        expect(normOkxTrades({ arg: { channel: 'trades', instId: 'BTC-USDT' }, data: [{ instId: 'BTC-USDT', tradeId: '77', px: '43712.1', sz: '0.003', side: 'buy', ts: String(NOW) }] }, NOW + 9))
            .toEqual([{ assetId: 'CRYPTO:BTC-USDT', venue: 'okx', price: '43712.1', size: '0.003', side: 'buy', ts: NOW, recvTs: NOW + 9, tradeId: 'okx:77' }]);
        expect(normOkxTrades({ event: 'subscribe', arg: { channel: 'trades' } }, NOW)).toEqual([]);
    });
    it('funding and open interest arrive on separate channels', () => {
        expect(normOkxDeriv({ arg: { channel: 'funding-rate' }, data: [{ instId: 'BTC-USDT-SWAP', fundingRate: '0.000123', ts: String(NOW) }] }, 0)).toEqual([{ assetId: 'CRYPTO:BTC-USDT-PERP', fundingRate: '0.000123', ts: NOW }]);
        expect(normOkxDeriv({ arg: { channel: 'open-interest' }, data: [{ instId: 'BTC-USDT-SWAP', oi: '1', oiUsd: '2100000000.25', ts: String(NOW) }] }, 0)).toEqual([{ assetId: 'CRYPTO:BTC-USDT-PERP', openInterestUsd: '2100000000.25', ts: NOW }]);
        expect(normOkxDeriv({ arg: { channel: 'tickers' }, data: [] }, 0)).toEqual([]);
    });
    it('candles', () => {
        const bars = normOkxCandles({ code: '0', data: [[String(NOW), '10', '12', '9', '11', '100', '1100', '1100', '0'], [String(NOW - 3_600_000), '9', '10.5', '8.5', '10', '80', '800', '800', '1']] }, 3_600_000, NOW);
        expect(bars.map((b) => [b.t, b.closed])).toEqual([[NOW - 3_600_000, true], [NOW, false]]);
    });
});

describe('coinbase', () => {
    it('match reports the maker side, so the taker is the opposite', () => {
        expect(normCoinbaseMatch({ type: 'match', trade_id: 9001, product_id: 'BTC-USD', price: '43720.01', size: '0.015', side: 'sell', time: '2026-12-16T10:41:40.000000Z' }, NOW))
            .toEqual({ assetId: 'CRYPTO:BTC-USD', venue: 'coinbase', price: '43720.01', size: '0.015', side: 'buy', ts: Date.parse('2026-12-16T10:41:40.000Z'), recvTs: NOW, tradeId: 'coinbase:9001' });
        expect(normCoinbaseMatch({ type: 'subscriptions' }, NOW)).toBeNull();
    });
    it('candles are [time, low, high, open, close, volume] in seconds', () => {
        const s = Math.floor(NOW / 1000) - 120;
        expect(normCoinbaseCandles([[s, 43000.1, 43100.2, 43050.3, 43080.4, 12.5]], 60_000, NOW)).toEqual([{ t: s * 1000, o: '43050.3', h: '43100.2', l: '43000.1', c: '43080.4', v: '12.5', bv: null, n: null, closed: true }]);
    });
});

describe('hyperliquid', () => {
    it('trades', () => {
        expect(normHyperliquidTrades({ channel: 'trades', data: [{ coin: 'BTC', side: 'A', px: '43705.0', sz: '0.2', time: NOW, hash: '0x', tid: 55 }] }, NOW))
            .toEqual([{ assetId: 'CRYPTO:BTC-USD-PERP', venue: 'hyperliquid', price: '43705', size: '0.2', side: 'sell', ts: NOW, recvTs: NOW, tradeId: 'hyperliquid:55' }]);
    });
    it('asset contexts are aligned to the universe by index; OI is converted to USD exactly', () => {
        const out = normHyperliquidCtxs([{ universe: [{ name: 'BTC' }, { name: 'ETH' }] }, [{ funding: '0.0000125', openInterest: '1000.5', markPx: '43700.0' }, { funding: '-0.00001', openInterest: '0', markPx: '2300.0' }]], NOW);
        expect(out[0]).toEqual({ assetId: 'CRYPTO:BTC-USD-PERP', venue: 'hyperliquid', fundingRate: '0.0000125', openInterestUsd: '43721850.00', markPrice: '43700', ts: NOW });
        expect(out[1].openInterestUsd).toBeNull();
        expect(normHyperliquidCtxs({ error: 'x' }, NOW)).toEqual([]);
    });
});

describe('coingecko', () => {
    it('global stats', () => {
        expect(normCoingeckoGlobal({ data: { total_market_cap: { usd: 1712345678901.25 }, total_volume: { usd: 81234567890.5 }, market_cap_percentage: { btc: 51.25 }, updated_at: 1797417600 } }, 0))
            .toEqual({ marketCapUsd: '1712345678901.25', volume24hUsd: '81234567890.5', btcDominancePct: '51.25', ts: 1797417600000, source: 'coingecko' });
        expect(normCoingeckoGlobal({ data: { total_market_cap: {} } }, 0)).toBeNull();
        expect(normCoingeckoGlobal('rate limited', 0)).toBeNull();
    });
});

describe('news feeds', () => {
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>
        <item><title><![CDATA[Bitcoin ETF inflows hit a record &amp; rally]]></title><link>https://example.org/a?x=1&amp;y=2</link><guid isPermaLink="false">a-1</guid><pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>Spot <b>BTC</b> funds&nbsp;took in $1bn.</p>]]></description></item>
        <item><title>No date here</title><link>https://example.org/b</link></item>
        <item><title></title><pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate></item>
    </channel></rss>`;
    it('parses RSS 2.0, strips markup, and drops items without a title or date', () => {
        const items = parseFeed(rss, 'CoinDesk');
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({ source: 'CoinDesk', title: 'Bitcoin ETF inflows hit a record & rally', url: 'https://example.org/a?x=1&y=2', ts: Date.parse('2026-12-16T10:00:00Z'), summary: 'Spot BTC funds took in $1bn.' });
        expect(items[0].id).toMatch(/^coindesk:/);
        expect(parseFeed(rss, 'CoinDesk')[0].id).toBe(items[0].id);
    });
    it('parses Atom, including a single entry and link href attributes', () => {
        const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Ethereum upgrade ships</title><link rel="alternate" href="https://example.org/eth"/><id>tag:1</id><updated>2026-12-16T09:30:00Z</updated><summary>Fees fall.</summary></entry></feed>`;
        expect(parseFeed(atom, 'The Block')).toEqual([expect.objectContaining({ source: 'The Block', title: 'Ethereum upgrade ships', url: 'https://example.org/eth', ts: Date.parse('2026-12-16T09:30:00Z'), summary: 'Fees fall.' })]);
    });
    it('returns nothing for HTML error pages or garbage', () => {
        expect(parseFeed('<html><body>403 Forbidden</body></html>', 'X')).toEqual([]);
        expect(parseFeed('', 'X')).toEqual([]);
    });
});

describe('on-chain', () => {
    it('stablecoin supply and 7-day change', () => {
        const rows = [100, 101, 102, 103, 104, 105, 106, 110].map((v, i) => ({ date: String(1797000000 + i * 86400), totalCirculatingUSD: { peggedUSD: v * 1e9 } }));
        expect(normStablecoins(rows)).toEqual({ supply: '110000000000', change7dPct: '10.0000' });
        expect(normStablecoins(rows.slice(0, 3))).toEqual({ supply: '102000000000', change7dPct: null });
        expect(normStablecoins({ error: 1 })).toBeNull();
    });
    it('mempool and merge keep unknown fields null', () => {
        expect(normMempool({ count: 41234, vsize: 1 }, { fastestFee: 12 })).toEqual({ txs: 41234, fastFee: 12 });
        expect(normMempool(null, 'x')).toEqual({ txs: null, fastFee: null });
        const a = mergeOnChain(null, { btcMempoolTxs: 5 }, 'mempool.space', 1);
        expect(a).toEqual({ stablecoinSupplyUsd: null, stablecoinChange7dPct: null, btcMempoolTxs: 5, btcFastFeeSatVb: null, ts: 1, sources: ['mempool.space'] });
        expect(mergeOnChain(a, { stablecoinSupplyUsd: '9' }, 'defillama', 2)).toMatchObject({ stablecoinSupplyUsd: '9', btcMempoolTxs: 5, ts: 2, sources: ['mempool.space', 'defillama'] });
    });
});
