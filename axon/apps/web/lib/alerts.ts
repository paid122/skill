// Price alerts are checked here, in the browser, against the live ticker stream. They fire once.
import { display, parseNum } from '@axon/core';
import { live } from './live';
import { useStore } from './store';
import type { TickerRow } from '@axon/core';

let started = false;
function beep() {
    try {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        const ac = new Ctx(), now = ac.currentTime;
        for (const [i, f] of [880, 1320].entries()) {
            const o = ac.createOscillator(), g = ac.createGain();
            o.frequency.value = f; o.connect(g); g.connect(ac.destination);
            g.gain.setValueAtTime(0.0001, now + i * 0.18); g.gain.exponentialRampToValueAtTime(0.2, now + i * 0.18 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.16);
            o.start(now + i * 0.18); o.stop(now + i * 0.18 + 0.17);
        }
        setTimeout(() => void ac.close(), 800);
    } catch { /* the browser blocks sound until the page has been clicked */ }
}
export function startAlerts() {
    if (started) return;
    started = true;
    live.on<TickerRow[]>('tickers', (rows) => {
        const s = useStore.getState();
        if (!s.priceAlerts.some((a) => !a.firedAt)) return;
        for (const r of rows) {
            const last = parseNum(r.last);
            if (!last) continue;
            for (const a of s.priceAlerts) {
                if (a.firedAt || a.assetId !== r.assetId) continue;
                if (a.dir === 'above' ? last.gte(a.price) : last.lte(a.price)) {
                    s.firePriceAlert(a.id, r.last);
                    s.toast({ level: 'critical', title: 'PRICE ALERT', message: `${display(a.assetId)} ${a.dir === 'above' ? 'rose to' : 'fell to'} ${r.last} (alert level ${a.price}).` });
                    beep();
                }
            }
        }
    });
}
