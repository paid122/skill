'use client';
import { useEffect, useRef } from 'react';
import { D, ZERO, type BookSnapshot } from '@axon/core';
import { fAge, fPrice, fQty } from '@/lib/format';
import { live } from '@/lib/live';
import { palette } from '@/lib/theme';
import { useStore } from '@/lib/store';

/** Cumulative market depth from the live order book. Draws nothing but a notice when there is no book. */
export function DepthChart() {
    const host = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        let raf = 0;
        const draw = () => {
            raf = 0;
            const el = host.current, c = cv.current, ctx = c?.getContext('2d');
            if (!el || !c || !ctx) return;
            const dpr = devicePixelRatio || 1, W = el.clientWidth, H = el.clientHeight;
            if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = palette().bg; ctx.fillRect(0, 0, W, H);
            ctx.font = '11px ui-monospace, Menlo, Consolas, monospace'; ctx.textBaseline = 'middle';
            const b: BookSnapshot | null = live.book;
            if (!b || !b.bids.length || !b.asks.length) {
                const conn = useStore.getState().conn;
                ctx.fillStyle = palette().dim; ctx.textAlign = 'center';
                ctx.fillText(conn === 'LIVE' ? 'No order book received for this asset yet.' : `GATEWAY ${conn}: no order book.`, W / 2, H / 2);
                return;
            }
            // Cumulative size per side, in Decimal; converted only to place pixels.
            let acc = ZERO;
            const bids = b.bids.map(([p, s]) => { acc = acc.plus(s); return { p: Number(p), q: acc.toNumber() }; });
            const bidTotal = acc; acc = ZERO;
            const asks = b.asks.map(([p, s]) => { acc = acc.plus(s); return { p: Number(p), q: acc.toNumber() }; });
            const askTotal = acc;
            const bestBid = D(b.bids[0][0]), bestAsk = D(b.asks[0][0]), mid = bestBid.plus(bestAsk).div(2), spread = bestAsk.minus(bestBid);
            const half = Math.min(mid.toNumber() - bids[bids.length - 1].p, asks[asks.length - 1].p - mid.toNumber());
            const lo = mid.toNumber() - half, hi = mid.toNumber() + half, qmax = Math.max(...bids.filter((x) => x.p >= lo).map((x) => x.q), ...asks.filter((x) => x.p <= hi).map((x) => x.q), 0);
            const padB = 20, padT = 34;
            const X = (p: number) => ((p - lo) / (hi - lo || 1)) * W, Y = (q: number) => H - padB - (q / (qmax || 1)) * (H - padB - padT);
            const side = (pts: { p: number; q: number }[], col: string, from: number) => {
                ctx.beginPath(); ctx.moveTo(X(from), Y(0));
                let prev = 0;
                for (const pt of pts) { if (pt.p < lo || pt.p > hi) break; ctx.lineTo(X(pt.p), Y(prev)); ctx.lineTo(X(pt.p), Y(pt.q)); prev = pt.q; }
                const endX = pts === bids ? 0 : W;
                ctx.lineTo(endX, Y(prev)); ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.stroke();
                ctx.lineTo(endX, Y(0)); ctx.closePath(); ctx.fillStyle = col + '26'; ctx.fill();
            };
            side(bids, '#00E676', bids[0].p); side(asks, '#FF1744', asks[0].p);
            ctx.strokeStyle = palette().line; ctx.beginPath(); ctx.moveTo(0, H - padB + 0.5); ctx.lineTo(W, H - padB + 0.5); ctx.stroke();
            ctx.fillStyle = palette().dim;
            ctx.textAlign = 'left'; ctx.fillText(fPrice(D(lo)), 4, H - padB / 2);
            ctx.textAlign = 'right'; ctx.fillText(fPrice(D(hi)), W - 4, H - padB / 2);
            ctx.textAlign = 'center'; ctx.fillStyle = palette().text;
            ctx.fillText(`mid ${fPrice(mid)}  spread ${fPrice(spread)} (${spread.div(mid).times(10000).toFixed(2)} bps)`, W / 2, H - padB / 2);
            ctx.fillText(`${b.venue} · ${b.bids.length}×${b.asks.length} levels · updated ${fAge(Date.now() - live.lastBookAt)} ago`, W / 2, 12);
            ctx.textAlign = 'left'; ctx.fillStyle = '#00E676'; ctx.fillText(`bids ${fQty(bidTotal)}`, 6, 26);
            ctx.textAlign = 'right'; ctx.fillStyle = '#FF1744'; ctx.fillText(`asks ${fQty(askTotal)}`, W - 6, 26);
        };
        const req = () => { if (!raf) raf = requestAnimationFrame(draw); };
        const off = live.on('book', req);
        const ro = new ResizeObserver(req); if (host.current) ro.observe(host.current);
        const t = setInterval(req, 500); // keeps the "updated … ago" text honest when the book stops
        req();
        return () => { off(); ro.disconnect(); clearInterval(t); cancelAnimationFrame(raf); };
    }, []);
    return <div ref={host} className="absolute inset-0"><canvas ref={cv} style={{ width: '100%', height: '100%', display: 'block' }} /></div>;
}
