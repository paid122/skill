// The Binance live adapter against a local mock of the documented REST shapes. This proves request signing
// and response parsing only; it has never talked to the real exchange.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { LIVE_CONFIRM_PHRASE, DEFAULT_LIMITS, resolveExecutionMode, type Order } from '@axon/core';
import { BinanceLiveAdapter, signQuery } from '../src/live/binance';
import { HttpClient } from '../src/net/http';

const SECRET = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';

describe('BinanceLiveAdapter', () => {
    let server: Server | null = null;
    afterEach(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); server = null; });
    const mock = (account: Record<string, unknown>) => new Promise<{ base: string; seen: { method: string; path: string; query: URLSearchParams; key: string | undefined; signedOk: boolean }[] }>((resolve) => {
        const seen: { method: string; path: string; query: URLSearchParams; key: string | undefined; signedOk: boolean }[] = [];
        server = createServer((req, res) => {
            const u = new URL(req.url!, 'http://x'), raw = u.search.slice(1), i = raw.lastIndexOf('&signature=');
            seen.push({ method: req.method!, path: u.pathname, query: u.searchParams, key: req.headers['x-mbx-apikey'] as string | undefined, signedOk: createHmac('sha256', SECRET).update(raw.slice(0, i)).digest('hex') === raw.slice(i + 11) });
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(u.pathname === '/api/v3/account' ? account : { symbol: 'BTCUSDT', status: 'FILLED', fills: [{ price: '43700.10', qty: '0.004', commission: '0.01748004', commissionAsset: 'USDT' }, { price: '43700.20', qty: '0.006', commission: '0.000006', commissionAsset: 'BTC' }, { price: '43700.30', qty: '0.001', commission: '0.00001', commissionAsset: 'BNB' }] }));
        });
        server.listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, seen }));
    });
    const order = (o: Partial<Order>): Order => ({ id: 'ord_test1', assetId: 'CRYPTO:BTC-USDT', side: 'buy', type: 'market', qty: '0.011', source: 'operator', mode: 'LIVE_TRADING', status: 'OPEN', filledQty: '0', avgFillPrice: null, createdAt: 1, updatedAt: 1, ...o });

    it('signs queries exactly as the exchange documents', () => {
        expect(signQuery('symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559', SECRET)).toBe('c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71');
    });

    it('reads permissions and balance, and turns reported fills into exact decimals', async () => {
        const { base, seen } = await mock({ canTrade: true, canWithdraw: false, accountType: 'SPOT', balances: [{ asset: 'USDT', free: '2500.12345678', locked: '0' }] });
        const a = new BinanceLiveAdapter(new HttpClient(null, 100, 100), 'key-1', SECRET, base, () => 1_700_000_000_000);
        expect(await a.validatePermissions()).toEqual({ canTrade: true, canWithdraw: false, accountType: 'SPOT' });
        expect((await a.confirmedBalance('USDT')).toFixed()).toBe('2500.12345678');
        expect((await a.confirmedBalance('EUR')).toFixed()).toBe('0');

        const fills = await a.placeOrder(order({}));
        expect(fills.map((f) => [f.price.toFixed(), f.qty.toFixed(), f.feeRate.toFixed(), f.liquidity])).toEqual([['43700.1', '0.004', '0.0001', 'taker'], ['43700.2', '0.006', '0.001', 'taker'], ['43700.3', '0.001', '0.001', 'taker']]);
        await a.placeOrder(order({ type: 'limit', limitPrice: '43000', side: 'sell' }));

        expect(seen.every((s) => s.key === 'key-1' && s.signedOk)).toBe(true);
        const [mkt, lim] = seen.slice(-2);
        expect(mkt.method).toBe('POST');
        expect(Object.fromEntries(mkt.query)).toMatchObject({ symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.011', newOrderRespType: 'FULL', timestamp: '1700000000000' });
        // Limit orders go immediate-or-cancel so nothing rests on the exchange unknown to the local ledger.
        expect(Object.fromEntries(lim.query)).toMatchObject({ side: 'SELL', type: 'LIMIT', timeInForce: 'IOC', price: '43000' });
        await expect(a.placeOrder(order({ type: 'limit', limitPrice: null }))).rejects.toThrow(/without a price/);
    });

    it('live mode is refused unless every precondition holds, even with working credentials', async () => {
        const { base } = await mock({ canTrade: true, canWithdraw: true, accountType: 'SPOT', balances: [{ asset: 'USDT', free: '100' }] });
        const adapter = new BinanceLiveAdapter(new HttpClient(null, 100, 100), 'key-1', SECRET, base);
        expect((await resolveExecutionMode({ requestedMode: null, liveConfirm: null, limits: DEFAULT_LIMITS, adapter })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ requestedMode: 'LIVE_TRADING', liveConfirm: 'yes', limits: DEFAULT_LIMITS, adapter })).mode).toBe('PAPER_TRADING');
        // Key can withdraw → refused.
        const r = await resolveExecutionMode({ requestedMode: 'LIVE_TRADING', liveConfirm: LIVE_CONFIRM_PHRASE, limits: DEFAULT_LIMITS, adapter });
        expect(r.mode).toBe('PAPER_TRADING');
        expect(r.reasons.join(' ')).toMatch(/withdrawal permission/);
        // Exchange unreachable → refused.
        const dead = new BinanceLiveAdapter(new HttpClient(null, 100, 100), 'key-1', SECRET, 'http://127.0.0.1:9');
        expect((await resolveExecutionMode({ requestedMode: 'LIVE_TRADING', liveConfirm: LIVE_CONFIRM_PHRASE, limits: DEFAULT_LIMITS, adapter: dead })).mode).toBe('PAPER_TRADING');
    });
});
