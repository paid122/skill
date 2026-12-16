// Boots the terminal: REST snapshot, then the live gateway. Retries forever; never invents data.
import { barsChannel, bookChannel, tradesChannel, type AccountSnapshot, type ServerMsg } from '@axon/core';
import { api, errText } from './api';
import { Gateway } from './gateway';
import { live } from './live';
import { useStore } from './store';

const BASE_CHANNELS = ['tickers', 'top', 'feeds', 'intel', 'exec'];
let gateway: Gateway | null = null;
let started = false;
let assetChannels: string[] = [];
let barChannels: string[] = [];
let pendingAccount: AccountSnapshot | null = null, accountTimer: ReturnType<typeof setTimeout> | null = null;

function onMessage(m: ServerMsg) {
    const s = useStore.getState(), now = Date.now();
    if (m.ch === 'tickers') { live.setTickers(m.data, now); return; }
    if (m.ch === 'top') { live.setTop(m.data); return; }
    if (m.ch === 'feeds') { s.setFeeds(m.data); return; }
    if (m.ch === 'intel') {
        switch (m.type) {
            case 'signal': s.addSignal(m.data); break;
            case 'hypothesis': s.addHypothesis(m.data); break;
            case 'news': s.setNews(m.data, m.live); break;
            case 'largeTrade': s.addLargeTrade(m.data); break;
            case 'liquidation': s.addLiquidation(m.data); break;
            case 'alert': s.addAlert(m.data); s.toast({ level: m.data.level, title: m.data.title, message: m.data.message }); break;
            case 'research': s.addResearch(m.data); break;
            case 'onchain': s.setOnchain(m.data); break;
            case 'deriv': s.setDeriv(m.data); break;
        }
        return;
    }
    if (m.ch === 'exec') {
        switch (m.type) {
            case 'account':
                // Marks move on every tick; repaint the account at most 4 times a second.
                pendingAccount = m.data;
                if (!accountTimer) accountTimer = setTimeout(() => { accountTimer = null; if (pendingAccount) useStore.getState().setAccount(pendingAccount); pendingAccount = null; }, 250);
                break;
            case 'order': s.upsertOrder(m.data); break;
            case 'fill': s.addFill(m.data); break;
            case 'trade': s.addTrade(m.data); break;
            case 'audit': s.addAudit(m.data); break;
            case 'circuit':
                if (m.data.tripped && !s.circuit?.tripped) s.toast({ level: 'critical', title: 'CIRCUIT BREAKER TRIPPED', message: m.data.reason ?? 'Daily loss limit reached. Automated trading is frozen.' });
                s.setCircuit(m.data, m.automationFrozen); break;
            case 'latency': s.setLatency(m.data); break;
            case 'limits': s.setLimits(m.data); break;
            case 'automation': s.setAutoTrade(m.autoTrade); break;
        }
        return;
    }
    if (m.ch.startsWith('bars:')) { live.bar(m.ch, (m as Extract<ServerMsg, { ch: `bars:${string}` }>).bar); return; }
    if (m.ch.startsWith('book:')) { const b = (m as Extract<ServerMsg, { ch: `book:${string}` }>).book; if (b.assetId === useStore.getState().asset) live.setBook(b, now); return; }
    if (m.ch.startsWith('trades:')) { const t = (m as Extract<ServerMsg, { ch: `trades:${string}` }>).ticks; if (t.length && t[0].assetId === useStore.getState().asset) live.addTicks(t, now); }
}

async function loadSnapshot(): Promise<boolean> {
    const s = useStore.getState();
    try {
        const boot = await api.bootstrap();
        s.setBoot(boot);
        const state = await api.state();
        live.setTickers(state.tickers, Date.now());
        live.setTop(state.top);
        useStore.getState().applyState(state);
        return true;
    } catch (e) {
        s.setBootError(errText(e));
        return false;
    }
}

function syncSubscriptions() {
    if (!gateway) return;
    const { asset } = useStore.getState();
    const want: string[] = asset ? [bookChannel(asset), tradesChannel(asset)] : [];
    const stale = assetChannels.filter((c) => !want.includes(c));
    if (stale.length) { gateway.unsubscribe(stale); live.clearAsset(); }
    gateway.subscribe(want);
    assetChannels = want;
    // One bar stream per visible chart.
    const { slots, layout } = useStore.getState();
    const bars = [...new Set(slots.slice(0, layout).filter((s) => s.asset).map((s) => barsChannel(s.asset!, s.tf)))];
    const gone = barChannels.filter((c) => !(bars as string[]).includes(c));
    if (gone.length) gateway.unsubscribe(gone);
    gateway.subscribe(bars);
    barChannels = bars;
}

export function startSession() {
    if (started) return;
    started = true;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const boot = async () => {
        const ok = await loadSnapshot();
        syncSubscriptions();
        if (!ok) retry = setTimeout(boot, 3000);
    };
    gateway = new Gateway({
        message: onMessage,
        state: (c, info) => useStore.getState().setConn(c, info),
        // After any (re)connect the REST snapshot is refreshed so nothing missed while offline is lost.
        open: (reconnect) => { if (reconnect || !useStore.getState().loaded) { if (retry) { clearTimeout(retry); retry = null; } void boot(); } },
    });
    gateway.subscribe(BASE_CHANNELS);
    gateway.start();
    void boot();
    useStore.subscribe((st, prev) => { if (st.asset !== prev.asset || st.slots !== prev.slots || st.layout !== prev.layout) syncSubscriptions(); });
}
