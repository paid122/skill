// Agent 05: on-chain and flow. Stablecoin issuance, Bitcoin mempool, and large exchange prints (≥ $100k).
import { D, ZERO } from '../decimal';
import { biasOf, signal, type AgentInputs, type AgentSignal } from './types';

export function onChainIntelligence(inp: AgentInputs): AgentSignal {
    const ev: AgentSignal['evidence'] = {};
    const votes: number[] = [];
    const notes: string[] = [];
    const oc = inp.onchain;
    if (oc?.stablecoinChange7dPct != null) {
        const ch = D(oc.stablecoinChange7dPct);
        ev.stablecoin_supply_usd = oc.stablecoinSupplyUsd; ev.stablecoin_7d_change_pct = ch.toFixed(3);
        // Net issuance is new buying power arriving; redemptions are capital leaving.
        votes.push(ch.gt('0.5') ? 0.6 : ch.gt('0.1') ? 0.3 : ch.lt('-0.5') ? -0.6 : ch.lt('-0.1') ? -0.3 : 0);
        notes.push(`stablecoin supply ${ch.gte(0) ? '+' : ''}${ch.toFixed(2)}% over 7d`);
    }
    if (oc?.btcMempoolTxs != null) { ev.btc_mempool_txs = oc.btcMempoolTxs; ev.btc_fast_fee_sat_vb = oc.btcFastFeeSatVb; }
    const recent = inp.largeTrades.filter((t) => t.assetId === inp.assetId && inp.now - t.ts < 3600e3);
    if (recent.length) {
        let buy = ZERO, sell = ZERO;
        for (const t of recent) { if (t.side === 'buy') buy = buy.plus(t.usd); else sell = sell.plus(t.usd); }
        const total = buy.plus(sell), imb = total.isZero() ? 0 : buy.minus(sell).div(total).toNumber();
        ev.large_trades_1h = recent.length; ev.large_buy_usd = buy.toFixed(0); ev.large_sell_usd = sell.toFixed(0); ev.large_flow_imbalance = imb.toFixed(3);
        // Needs a handful of prints before it means anything.
        if (recent.length >= 5) { votes.push(imb); notes.push(`large-trade flow ${imb >= 0 ? 'buy' : 'sell'}-skewed ${(Math.abs(imb) * 100).toFixed(0)}%`); }
    } else ev.large_trades_1h = 0;
    if (!votes.length) return signal('05', inp.assetId, inp.now, 'NEUTRAL', 0, oc ? 'No significant flow.' : 'On-chain providers are disconnected and there is no large-trade flow yet.', ev, oc ? undefined : 'on-chain providers disconnected');
    const score = votes.reduce((a, b) => a + b, 0) / votes.length;
    return signal('05', inp.assetId, inp.now, biasOf(score, 0.2), Math.abs(score), notes.join('; ') + '.', ev, oc ? undefined : 'on-chain providers disconnected; exchange flow only');
}
