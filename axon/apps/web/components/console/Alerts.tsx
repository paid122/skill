'use client';
import { useState } from 'react';
import { display } from '@axon/core';
import { addAlert } from '@/lib/commands';
import { fDateTime, fPrice } from '@/lib/format';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';
import { Empty, LiveText } from '../ui';

export function Alerts() {
    const alerts = useStore((s) => s.priceAlerts), remove = useStore((s) => s.removePriceAlert), asset = useStore((s) => s.asset), select = useStore((s) => s.select);
    const [price, setPrice] = useState(''), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const add = () => { if (!asset) return; const r = addAlert(asset, price); setMsg({ ok: r.ok, text: r.message }); if (r.ok) setPrice(''); };
    return (
        <div>
            <div className="flex items-center gap-2 px-2 h-[24px] border-b border-line">
                <span className="dim">New alert on</span><span className="amber">{asset ? display(asset) : '—'}</span>
                <span className="dim">last</span>{asset ? <LiveText ev={`ticker:${asset}`} get={() => ({ text: fPrice(live.tickers.get(asset)?.last) })} /> : <span>—</span>}
                <input value={price} onChange={(e) => setPrice(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} placeholder="price" inputMode="decimal" aria-label="Alert price" className="w-[110px] text-right" style={{ height: 18 }} />
                <button className="btn" disabled={!asset || !price.trim()} onClick={add}>ADD ALERT</button>
                <span className={msg ? (msg.ok ? 'dim' : 'down') : 'dim'}>{msg?.text ?? 'Alerts are checked in this browser while the terminal is open, and fire once.'}</span>
            </div>
            {alerts.length === 0 ? <Empty>No alerts. Add one here, or type ALERT GOLD 3700 in the command line.</Empty> : (
                <table>
                    <thead><tr><th className="l" style={{ width: 130 }}>INSTRUMENT</th><th className="l" style={{ width: 150 }}>CONDITION</th><th style={{ width: 110 }}>LAST</th><th className="l" style={{ width: 90 }}>STATE</th><th className="l" style={{ width: 200 }}>FIRED</th><th className="l" style={{ width: 170 }}>CREATED UTC</th><th className="l">ACTIONS</th></tr></thead>
                    <tbody>{alerts.map((a) => (
                        <tr key={a.id}>
                            <td className="l"><button className="amber" onClick={() => select(a.assetId)}>{display(a.assetId)}</button></td>
                            <td className="l">{a.dir === 'above' ? 'rises to' : 'falls to'} {fPrice(a.price)}</td>
                            <td><LiveText ev={`ticker:${a.assetId}`} get={() => ({ text: fPrice(live.tickers.get(a.assetId)?.last) })} /></td>
                            <td className="l"><span className={`badge ${a.firedAt ? 'warn' : 'up'}`}>{a.firedAt ? 'FIRED' : 'ARMED'}</span></td>
                            <td className="l">{a.firedAt ? `${fPrice(a.firedPrice)} at ${fDateTime(a.firedAt)}` : <span className="dim">—</span>}</td>
                            <td className="l dim">{fDateTime(a.createdAt)}</td>
                            <td className="l"><button className="btn" onClick={() => remove(a.id)}>DELETE</button></td>
                        </tr>
                    ))}</tbody>
                </table>
            )}
        </div>
    );
}
