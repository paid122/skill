'use client';
import { display, type AssetId } from '@axon/core';
import { fPct, fPrice, signClass } from '@/lib/format';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';
import { LiveText } from './ui';

function Item({ id }: { id: AssetId }) {
    const select = useStore((s) => s.select);
    return (
        <button className="inline-flex items-center gap-1.5 px-3 border-r border-line h-[18px]" onClick={() => select(id)} tabIndex={-1}>
            <span className="amber">{display(id)}</span>
            <LiveText ev={`ticker:${id}`} get={() => ({ text: fPrice(live.tickers.get(id)?.last) })} />
            <LiveText ev={`ticker:${id}`} get={() => { const c = live.tickers.get(id)?.changePct; return { text: fPct(c), cls: signClass(c) }; }} />
        </button>
    );
}
/** Every instrument, scrolling. The list is rendered twice so the loop has no seam; hover pauses it. */
export function Tape() {
    const universe = useStore((s) => s.universe);
    if (!universe.length) return <div className="h-[18px] shrink-0 border-t border-line bg-panel2" />;
    return (
        <div className="h-[18px] shrink-0 border-t border-line bg-panel2 overflow-hidden" aria-label="Ticker tape">
            <div className="tape" style={{ ['--tape-s' as string]: `${universe.length * 4}s` }}>
                {universe.map((id) => <Item key={id} id={id} />)}
                {universe.map((id) => <Item key={`b:${id}`} id={id} />)}
            </div>
        </div>
    );
}
