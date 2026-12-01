/** Server only: the Discord bot's database work (service role) and replies. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { journalFor } from "./apiServer";
import { type BoardRow, type Summary, summarize } from "./discord";

export interface DiscordLink { discord_user_id: string; user_id: string; username: string; leaderboard: boolean; show_pnl: boolean }

export const SITE = "https://www.ledgrjournal.app";
export const EPHEMERAL = 64;
export const reply = (data: Record<string, unknown>, ephemeral = true) =>
  Response.json({ type: 4, data: { allowed_mentions: { parse: [] }, ...data, ...(ephemeral ? { flags: EPHEMERAL } : {}) } });
export const say = (content: string, ephemeral = true) => reply({ content }, ephemeral);
export const linkButton = (label: string, url: string) => [{ type: 1, components: [{ type: 2, style: 5, label, url }] }];

export async function linkFor(sb: SupabaseClient, discordId: string) {
  const { data } = await sb.from("discord_links").select("discord_user_id, user_id, username, leaderboard, show_pnl").eq("discord_user_id", discordId).maybeSingle<DiscordLink>();
  return data ?? null;
}

export async function summaryFor(sb: SupabaseClient, userId: string, period: Parameters<typeof summarize>[1]): Promise<Summary | null> {
  const j = await journalFor(sb, userId);
  return j ? summarize(j.state, period) : null;
}

/** Opted-in linked members of a server (or every opted-in member when guildId is null), with this week's stats. */
export async function boardRows(sb: SupabaseClient, guildId: string | null, limit = 40): Promise<BoardRow[]> {
  let ids: string[] | null = null;
  if (guildId) {
    const { data } = await sb.from("discord_guild_members").select("discord_user_id").eq("guild_id", guildId).limit(500);
    ids = (data ?? []).map((r: { discord_user_id: string }) => r.discord_user_id);
    if (!ids.length) return [];
  }
  let q = sb.from("discord_links").select("discord_user_id, user_id, username, leaderboard, show_pnl").eq("leaderboard", true).limit(limit);
  if (ids) q = q.in("discord_user_id", ids);
  const { data } = await q;
  const links = (data ?? []) as DiscordLink[];
  const rows = await Promise.all(links.map(async (l) => {
    const s = await summaryFor(sb, l.user_id, "week").catch(() => null);
    return s ? { name: l.username || "Trader", s, showPnl: l.show_pnl } : null;
  }));
  return rows.filter((r): r is BoardRow => !!r);
}
