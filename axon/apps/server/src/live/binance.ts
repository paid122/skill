// Binance spot adapter for LIVE_TRADING.
//
// NOT VERIFIED AGAINST A LIVE VENUE: this was written from Binance's public REST documentation and has
// never placed a real order. It is only reachable after `resolveExecutionMode` has accepted every live
// precondition (explicit env switch, confirmation phrase, trade-only key, non-zero balance, valid limits).
// Test it on the Binance spot testnet (BINANCE_BASE_URL=https://testnet.binance.vision) before real funds.
import { createHmac } from 'node:crypto';
import { D, parseAssetId, parseNum, toProvider, type Decimal, type LiveExchangeAdapter, type LivePermissions, type Order } from '@axon/core';
import type { HttpClient } from '../net/http';
import { asArr, isObj } from '../providers/util';

const TAKER_FALLBACK = '0.001';

export const signQuery = (query: string, secret: string) => createHmac('sha256', secret).update(query).digest('hex');

export class BinanceLiveAdapter implements LiveExchangeAdapter {
    readonly venue = 'binance';
    constructor(private http: HttpClient, private apiKey: string, private secret: string, private baseUrl: string, private now: () => number = Date.now) {}

    private async signed(method: 'GET' | 'POST', path: string, params: Record<string, string>): Promise<unknown> {
        const query = new URLSearchParams({ ...params, recvWindow: '5000', timestamp: String(this.now()) }).toString();
        const url = `${this.baseUrl}${path}?${query}&signature=${signQuery(query, this.secret)}`;
        return this.http.request(url, { method, headers: { 'X-MBX-APIKEY': this.apiKey }, timeoutMs: 10_000 });
    }

    async validatePermissions(): Promise<LivePermissions> {
        const a = await this.signed('GET', '/api/v3/account', { omitZeroBalances: 'true' });
        if (!isObj(a) || typeof a.canTrade !== 'boolean') throw new Error('unexpected account response');
        return { canTrade: a.canTrade, canWithdraw: a.canWithdraw === true, accountType: typeof a.accountType === 'string' ? a.accountType : 'UNKNOWN' };
    }

    async confirmedBalance(currency: string): Promise<Decimal> {
        const a = await this.signed('GET', '/api/v3/account', { omitZeroBalances: 'true' });
        const row = asArr(isObj(a) ? a.balances : null).find((b) => isObj(b) && b.asset === currency);
        return (isObj(row) ? parseNum(row.free) : null) ?? D(0);
    }

    async placeOrder(order: Order) {
        const symbol = toProvider(order.assetId, 'binance'), parts = parseAssetId(order.assetId);
        if (!symbol || !parts) throw new Error(`${order.assetId} cannot be traded on Binance spot`);
        const params: Record<string, string> = { symbol, side: order.side.toUpperCase(), quantity: order.qty, newClientOrderId: order.id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 36), newOrderRespType: 'FULL' };
        if (order.type === 'limit') {
            if (!order.limitPrice) throw new Error('limit order without a price');
            // Immediate-or-cancel: nothing rests on the exchange that the local ledger does not know about.
            Object.assign(params, { type: 'LIMIT', timeInForce: 'IOC', price: order.limitPrice });
        } else params.type = 'MARKET';
        const res = await this.signed('POST', '/api/v3/order', params);
        if (!isObj(res)) throw new Error('unexpected order response');
        return asArr(res.fills).flatMap((f) => {
            if (!isObj(f)) return [];
            const price = parseNum(f.price), qty = parseNum(f.qty), commission = parseNum(f.commission) ?? D(0);
            if (!price || !qty || qty.lte(0) || price.lte(0)) return [];
            // Fee as a fraction of notional. Commission paid in a third asset (e.g. BNB) cannot be converted
            // here, so the standard taker rate is booked instead.
            const feeRate = f.commissionAsset === parts.quote ? commission.div(price.times(qty)) : f.commissionAsset === parts.base ? commission.div(qty) : D(TAKER_FALLBACK);
            return [{ price, qty, liquidity: 'taker' as const, feeRate }];
        });
    }
}
