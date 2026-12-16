// Two colour schemes. CSS reads them through custom properties (see app/globals.css); canvases cannot,
// so they read the same values from here. Green and red are the same in both.
export type ThemeId = 'axon' | 'bbg';
export interface Palette { bg: string; panel: string; panel2: string; line: string; text: string; dim: string; hover: string; grid: string; cross: string; amber: string }
export const PALETTES: Record<ThemeId, Palette> = {
    axon: { bg: '#0A0D12', panel: '#141822', panel2: '#10141c', line: '#1E2638', text: '#C9D1E0', dim: '#6B7689', hover: '#1a2030', grid: '#141A26', cross: '#3A4763', amber: '#FF9F1C' },
    // Black terminal: amber labels, near-white values, grey rules.
    bbg: { bg: '#000000', panel: '#000000', panel2: '#0c0c0c', line: '#2e2e2e', text: '#F2F2F2', dim: '#C28A2E', hover: '#1c1c1c', grid: '#161616', cross: '#5a5a5a', amber: '#FFA028' },
};
export const THEME_NAMES: Record<ThemeId, string> = { axon: 'AXON', bbg: 'BLACK' };

let current: ThemeId = 'axon';
const subs = new Set<(t: ThemeId) => void>();
export const palette = () => PALETTES[current];
export const themeId = () => current;
export function applyTheme(t: ThemeId) {
    current = t;
    if (typeof document !== 'undefined') document.documentElement.dataset.theme = t;
    try { localStorage.setItem('axon:theme', t); } catch { /* private mode */ }
    for (const fn of [...subs]) fn(t);
}
export const savedTheme = (): ThemeId => { try { return localStorage.getItem('axon:theme') === 'bbg' ? 'bbg' : 'axon'; } catch { return 'axon'; } };
export const onTheme = (fn: (t: ThemeId) => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
