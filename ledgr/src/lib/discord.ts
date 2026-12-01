/**
 * LEDGR Discord bot (server only). Runs as Discord "interactions" over HTTPS on LEDGR's own site, so there's no
 * extra server: Discord POSTs each /ledgr command to /api/discord/interactions, signed with the app's key.
 *
 * Needs, in Vercel's environment variables (never in the code):
 *   DISCORD_APPLICATION_ID, DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN
 *   DISCORD_RECAP_CHANNEL_ID (optional: the channel for the daily recap), CRON_SECRET (for the daily job)
 */
import { createPublicKey, randomInt, verify } from "node:crypto";
import { closedOnly, computeStats, enrich, type EnrichedTrade } from "./calc";
import type { LedgrState } from "./types";
import { weekScore } from "./weekly";

const env = (k: string) => (process.env[k] ?? "").trim().replace(/^["']+|["']+$/g, "").trim();
export const discordEnv = () => ({ appId: env("DISCORD_APPLICATION_ID"), publicKey: env("DISCORD_PUBLIC_KEY"), token: env("DISCORD_BOT_TOKEN"), recapChannel: env("DISCORD_RECAP_CHANNEL_ID") });

// ------------------------------------------------------------------ request signatures (Ed25519)

/** True when Discord signed this request with the app's public key (raw 32-byte key, hex). */
export function verifyDiscord(body: string, signature: string, timestamp: string, publicKeyHex: string): boolean {
  try {
    if (!/^[0-9a-f]{64}$/i.test(publicKeyHex) || !/^[0-9a-f]{128}$/i.test(signature)) return false;
    const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKeyHex, "hex")]);
    const key = createPublicKey({ key: spki, format: "der", type: "spki" });
    return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signature, "hex"));
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ link codes

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const newLinkCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
export const cleanLinkCode = (raw: string) => { const s = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""); return /^[A-Z2-9]{8}$/.test(s) ? s : null; };

// ------------------------------------------------------------------ stats from a journal

export type Period = "today" | "week" | "month" | "all";
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
export function periodStart(p: Period, now = new Date()): string | null {
  if (p === "all") return null;
  if (p === "today") return dayOf(now);
  if (p === "month") return dayOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // back to Monday
  return dayOf(d);
}
export const periodLabel: Record<Period, string> = { today: "Today", week: "This week", month: "This month", all: "All time" };

export interface Summary {
  trades: number; wins: number; losses: number; winRate: number | null; net: number; avgR: number | null; profitFactor: number | null;
  bestSetup: string | null; greenDays: number; redDays: number; weekScore: number | null; dayStreak: number; currency: string;
}

/** Stats for a period from someone's journal. Paper accounts and copied trades are left out, as in "All accounts". */
export function summarize(state: LedgrState, period: Period, now = new Date()): Summary {
  const paper = new Set((state.accounts ?? []).filter((a) => a.type === "Paper").map((a) => a.id));
  const all = enrich((state.trades ?? []).filter((t) => !t.copyOf && !paper.has(t.accountId ?? "")), state.settings);
  const from = periodStart(period, now);
  const inP = all.filter((x) => !from || x.trade.date >= from);
  const st = computeStats(inP);
  const closed = closedOnly(inP);
  const bySetup = new Map<string, number>();
  closed.forEach((x) => { const s = x.trade.setup?.trim(); if (s) bySetup.set(s, (bySetup.get(s) ?? 0) + (x.m.net ?? 0)); });
  const best = [...bySetup].sort((a, b) => b[1] - a[1])[0];
  const days = new Map<string, number>();
  closed.forEach((x) => days.set(x.trade.date, (days.get(x.trade.date) ?? 0) + (x.m.net ?? 0)));
  const wk = periodStart("week", now)!;
  const weekTrades = all.filter((x) => x.trade.date >= wk).map((x) => x.trade);
  return {
    trades: st.closed, wins: st.wins, losses: st.losses, winRate: st.winRate, net: st.net, avgR: st.avgR, profitFactor: st.profitFactor,
    bestSetup: best ? best[0] : null, greenDays: [...days.values()].filter((v) => v > 0).length, redDays: [...days.values()].filter((v) => v < 0).length,
    weekScore: weekScore(weekTrades, state.dailyJournals ?? [], (state.weeklyJournals ?? []).find((w) => w.weekStart === wk)).score,
    dayStreak: greenStreak(all), currency: state.settings?.baseCurrency ?? "USD",
  };
}

/** Green trading days in a row, counting back from the latest trading day. */
export function greenStreak(all: EnrichedTrade[]): number {
  const days = new Map<string, number>();
  closedOnly(all).forEach((x) => days.set(x.trade.date, (days.get(x.trade.date) ?? 0) + (x.m.net ?? 0)));
  let n = 0;
  for (const d of [...days.keys()].sort().reverse()) { if ((days.get(d) ?? 0) > 0) n++; else break; }
  return n;
}

// ------------------------------------------------------------------ messages

export const COLOR = 0x111111;
const money = (n: number, cur: string) => { try { return new Intl.NumberFormat("en-US", { style: "currency", currency: cur, signDisplay: "always", maximumFractionDigits: 2 }).format(n); } catch { return n.toFixed(2); } };
const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 1000) / 10}%`);
const r = (n: number | null) => (n === null ? "—" : `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(2)}R`);
const footer = { text: "LEDGR · ledgrjournal.app · not financial advice" };

export function statsEmbed(name: string, period: Period, s: Summary, showPnl: boolean) {
  const fields = [
    ...(showPnl ? [{ name: "Net P&L", value: money(s.net, s.currency), inline: true }] : []),
    { name: "Trades", value: String(s.trades), inline: true },
    { name: "Win rate", value: pct(s.winRate), inline: true },
    { name: "Avg R", value: r(s.avgR), inline: true },
    { name: "Profit factor", value: s.profitFactor === null ? "—" : s.profitFactor.toFixed(2), inline: true },
    { name: "Green / red days", value: `${s.greenDays} / ${s.redDays}`, inline: true },
    { name: "Week score", value: s.weekScore === null ? "—" : `${Math.round(s.weekScore)}/100`, inline: true },
    ...(s.bestSetup ? [{ name: "Best setup", value: s.bestSetup.slice(0, 60), inline: true }] : []),
  ];
  return { title: `${name} · ${periodLabel[period]}`, color: COLOR, fields, footer, url: "https://www.ledgrjournal.app/dashboard" };
}

export interface BoardRow { name: string; s: Summary; showPnl: boolean }
export function leaderboardEmbed(rows: BoardRow[], title = "Discipline leaderboard · this week") {
  const sorted = [...rows].sort((a, b) => (b.s.weekScore ?? -1) - (a.s.weekScore ?? -1) || b.s.trades - a.s.trades).slice(0, 15);
  const medal = ["🥇", "🥈", "🥉"];
  const lines = sorted.map((x, i) => `${medal[i] ?? `**${i + 1}.**`} **${x.name}** · score ${x.s.weekScore === null ? "—" : Math.round(x.s.weekScore)} · ${x.s.trades} trades · win ${pct(x.s.winRate)}${x.showPnl ? ` · ${money(x.s.net, x.s.currency)}` : ""}`);
  return { title, color: COLOR, description: lines.length ? lines.join("\n") : "Nobody on the board yet. Link your journal with `/ledgr link`, then join with `/ledgr privacy leaderboard:True`.", footer: { text: "Ranked by week score: discipline, weekly review and trade ratings, not P&L · LEDGR" } };
}

// ------------------------------------------------------------------ slash commands

const PERIOD_OPT = { type: 3, name: "period", description: "Which trades", required: false, choices: (["today", "week", "month", "all"] as Period[]).map((p) => ({ name: periodLabel[p], value: p })) };
export const COMMANDS = [{
  name: "ledgr", description: "Your LEDGR trading journal", type: 1,
  options: [
    { type: 1, name: "link", description: "Connect your LEDGR journal to Discord" },
    { type: 1, name: "stats", description: "Your stats from LEDGR", options: [PERIOD_OPT, { type: 5, name: "public", description: "Post it in the channel (otherwise only you see it)", required: false }] },
    { type: 1, name: "streak", description: "Your green-day streak and week score" },
    { type: 1, name: "leaderboard", description: "This server's discipline leaderboard (opt-in)" },
    { type: 1, name: "privacy", description: "Choose what others can see", options: [
      { type: 5, name: "leaderboard", description: "Show me on leaderboards and the daily recap", required: false },
      { type: 5, name: "show_pnl", description: "Show my P&L in money there", required: false },
    ] },
    { type: 1, name: "unlink", description: "Disconnect your LEDGR journal" },
    { type: 1, name: "help", description: "What the LEDGR bot can do" },
  ],
}];

export const HELP = [
  "**LEDGR bot**: your trading journal in Discord.",
  "`/ledgr link`: connect your LEDGR account (once).",
  "`/ledgr stats`: your stats for today, this week, this month or all time. Only you see them unless you choose **public**.",
  "`/ledgr streak`: green days in a row and your week score.",
  "`/ledgr leaderboard`: this server's discipline leaderboard (ranked by process, not P&L).",
  "`/ledgr privacy`: join the leaderboard, and choose whether your P&L in money is shown.",
  "`/ledgr unlink`: disconnect.",
  "Not financial advice. ledgrjournal.app",
].join("\n");
