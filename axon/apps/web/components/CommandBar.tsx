'use client';
import { useEffect, useRef, useState } from 'react';
import { runCommand, suggest, type CmdResult, type Suggestion } from '@/lib/commands';
import { LAYOUTS, useStore } from '@/lib/store';
import { THEME_NAMES } from '@/lib/theme';

/** The command line. `/` or Ctrl+K focuses it from anywhere; Enter runs; Tab takes the highlighted suggestion. */
export function CommandBar() {
    const layout = useStore((s) => s.layout), setLayout = useStore((s) => s.setLayout), theme = useStore((s) => s.theme), setTheme = useStore((s) => s.setTheme), setOverlay = useStore((s) => s.setOverlay);
    const input = useRef<HTMLInputElement>(null);
    const [text, setText] = useState(''), [focus, setFocus] = useState(false), [sel, setSel] = useState(0), [result, setResult] = useState<CmdResult | null>(null);
    const [history, setHistory] = useState<string[]>([]), [hist, setHist] = useState(-1);
    const sug: Suggestion[] = focus ? suggest(text) : [];
    useEffect(() => { setSel(0); }, [text]);
    useEffect(() => {
        const onFocus = () => { input.current?.focus(); input.current?.select(); };
        window.addEventListener('axon:command', onFocus);
        return () => window.removeEventListener('axon:command', onFocus);
    }, []);
    const run = (cmd: string) => {
        const r = runCommand(cmd);
        setResult(r.message ? r : null);
        if (cmd.trim()) setHistory((h) => [cmd.trim(), ...h.filter((x) => x !== cmd.trim())].slice(0, 30));
        setHist(-1);
        // A rejected command stays, selected, so the next keystroke replaces it.
        if (r.ok) { setText(''); input.current?.blur(); } else input.current?.select();
    };
    const key = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') { e.preventDefault(); run(text); }
        else if (e.key === 'Tab' && sug.length) { e.preventDefault(); const s = sug[Math.min(sel, sug.length - 1)].text; setText(/\s$/.test(s) ? s : `${s} `); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); if (sug.length) setSel((i) => (i + 1) % sug.length); }
        else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (sug.length && text) setSel((i) => (i - 1 + sug.length) % sug.length);
            else if (history.length) { const n = Math.min(history.length - 1, hist + 1); setHist(n); setText(history[n]); }
        } else if (e.key === 'Escape') { setText(''); input.current?.blur(); }
    };
    return (
        <div className="relative flex items-center gap-2 h-[22px] shrink-0 px-2 bg-bg border-b border-line">
            <span className="amber font-bold">&gt;</span>
            <input ref={input} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 120)}
                spellCheck={false} autoComplete="off" aria-label="Command line" placeholder="GOLD 4H   ·   BTC BUY 0.01   ·   ALERT EUR 1.08   ·   GRID 4   ·   HELP        ( / to focus )"
                className="w-[520px] uppercase placeholder:normal-case" style={{ height: 18, border: 'none', background: 'transparent', color: 'var(--color-amber)' }} />
            <span className={`min-w-0 flex-1 whitespace-nowrap overflow-hidden text-ellipsis ${result ? (result.ok ? 'dim' : 'down') : 'dim'}`} role="status">{result?.message ?? ''}</span>
            <span className="flex items-center gap-1 shrink-0">
                <span className="dim">GRID</span>
                {LAYOUTS.map((l) => <button key={l} className={`btn ${layout === l ? 'on' : ''}`} style={{ padding: '1px 5px' }} title={`${l} chart${l > 1 ? 's' : ''}`} onClick={() => setLayout(l)}>{l}</button>)}
                <button className="btn" style={{ padding: '1px 5px' }} title="Switch colour scheme" onClick={() => setTheme(theme === 'axon' ? 'bbg' : 'axon')}>THEME {THEME_NAMES[theme]}</button>
                <button className="btn" style={{ padding: '1px 5px' }} onClick={() => useStore.getState().setTab('scan')}>SCAN</button>
                <button className="btn" style={{ padding: '1px 5px' }} onClick={() => setOverlay('brief')}>BRIEF</button>
                <button className="btn" style={{ padding: '1px 5px' }} onClick={() => setOverlay('overview')}>F2 OVERVIEW</button>
                <button className="btn" style={{ padding: '1px 5px' }} onClick={() => setOverlay('help')}>F1 HELP</button>
            </span>
            {sug.length > 0 && (
                <div className="absolute left-5 top-[21px] z-40 w-[520px] bg-panel2 border border-line shadow-lg" role="listbox">
                    {sug.map((s, i) => (
                        <div key={s.text} role="option" aria-selected={i === sel} className={`flex gap-3 px-2 h-[18px] items-center cursor-pointer ${i === sel ? 'bg-line' : ''}`} onMouseDown={(e) => { e.preventDefault(); if (/\s$/.test(s.text)) setText(s.text); else run(s.text); }}>
                            <span className="amber w-[150px] whitespace-nowrap overflow-hidden text-ellipsis">{s.text}</span><span className="dim whitespace-nowrap overflow-hidden text-ellipsis">{s.hint}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
