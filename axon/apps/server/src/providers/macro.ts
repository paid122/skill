// Market-wide inputs: CoinGecko global stats, crypto news RSS, and on-chain statistics.
import { XMLParser } from 'fast-xml-parser';
import { D, parseNum, str, type GlobalStats, type NewsItem, type OnChainStats } from '@axon/core';
import { asArr, isObj, num } from './util';

export const COINGECKO_GLOBAL = 'https://api.coingecko.com/api/v3/global';
/** GET /api/v3/global. JSON numbers are read through their decimal text. */
export function normCoingeckoGlobal(payload: unknown, now: number): GlobalStats | null {
    if (!isObj(payload) || !isObj(payload.data)) return null;
    const d = payload.data;
    const cap = isObj(d.total_market_cap) ? num(d.total_market_cap.usd) : null, vol = isObj(d.total_volume) ? num(d.total_volume.usd) : null;
    const dom = isObj(d.market_cap_percentage) ? num(d.market_cap_percentage.btc) : null;
    if (cap === null || vol === null || dom === null) return null;
    const updated = typeof d.updated_at === 'number' ? d.updated_at * 1000 : now;
    return { marketCapUsd: cap, volume24hUsd: vol, btcDominancePct: dom, ts: updated, source: 'coingecko' };
}

export const NEWS_FEEDS: { source: string; url: string }[] = [
    { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
    { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
    { source: 'Decrypt', url: 'https://decrypt.co/feed' },
    { source: 'The Block', url: 'https://www.theblock.co/rss.xml' },
];
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', trimValues: true, processEntities: true });
const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : isObj(v) && typeof v['#text'] === 'string' ? v['#text'] : isObj(v) && typeof v['#text'] === 'number' ? String(v['#text']) : '');
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Feeds often carry HTML (and HTML entities) inside CDATA; reduce it to plain text. */
const strip = (s: string) => s.replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
        if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
        const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/\s+/g, ' ').trim();
function hash(s: string) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); }

/** Parses an RSS 2.0 or Atom document. Items without a title or a parseable date are dropped. */
export function parseFeed(xmlText: string, source: string): NewsItem[] {
    let doc: unknown;
    try { doc = xml.parse(xmlText); } catch { return []; }
    if (!isObj(doc)) return [];
    const channel = isObj(doc.rss) && isObj(doc.rss.channel) ? doc.rss.channel : null, feed = isObj(doc.feed) ? doc.feed : null;
    const raw = channel ? channel.item : feed ? feed.entry : null;
    const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const out: NewsItem[] = [];
    for (const it of items) {
        if (!isObj(it)) continue;
        const title = strip(text(it.title));
        let link = text(it.link);
        if (!link && Array.isArray(it.link)) { const alt = it.link.find((l) => isObj(l) && (l['@_rel'] === 'alternate' || !l['@_rel'])); if (isObj(alt)) link = text(alt['@_href']); }
        if (!link && isObj(it.link)) link = text(it.link['@_href']);
        const when = Date.parse(text(it.pubDate) || text(it.published) || text(it.updated) || text(it['dc:date']));
        if (!title || !Number.isFinite(when)) continue;
        const summary = strip(text(it.description) || text(it.summary) || '').slice(0, 400);
        out.push({ id: `${source.toLowerCase().replace(/\s+/g, '')}:${hash(text(it.guid) || link || title)}`, source, title, url: /^https?:\/\//.test(link) ? link : '', ts: when, ...(summary ? { summary } : {}) });
    }
    return out;
}

export const STABLECOINS_URL = 'https://stablecoins.llama.fi/stablecoincharts/all';
export const MEMPOOL_URL = 'https://mempool.space/api';
/** DefiLlama daily series [{date, totalCirculatingUSD:{peggedUSD}}] → latest supply and 7-day change. */
export function normStablecoins(payload: unknown): { supply: string; change7dPct: string | null } | null {
    const rows = asArr(payload).map((r) => (isObj(r) && isObj(r.totalCirculatingUSD) ? parseNum(r.totalCirculatingUSD.peggedUSD) : null)).filter((x): x is NonNullable<typeof x> => x !== null);
    if (!rows.length) return null;
    const last = rows[rows.length - 1], prev = rows.length > 7 ? rows[rows.length - 8] : null;
    return { supply: last.toFixed(0), change7dPct: prev && prev.gt(0) ? last.minus(prev).div(prev).times(100).toFixed(4) : null };
}
export function normMempool(mempool: unknown, fees: unknown): { txs: number | null; fastFee: number | null } {
    return { txs: isObj(mempool) && typeof mempool.count === 'number' ? mempool.count : null, fastFee: isObj(fees) && typeof fees.fastestFee === 'number' ? fees.fastestFee : null };
}
export function mergeOnChain(prev: OnChainStats | null, part: Partial<OnChainStats>, source: string, now: number): OnChainStats {
    const base: OnChainStats = prev ?? { stablecoinSupplyUsd: null, stablecoinChange7dPct: null, btcMempoolTxs: null, btcFastFeeSatVb: null, ts: now, sources: [] };
    return { ...base, ...part, ts: now, sources: [...new Set([...base.sources, source])] };
}
export { D, str };
