import { timingSafeEqual } from "node:crypto";
import { discordEnv, leaderboardEmbed } from "@/lib/discord";
import { boardRows } from "@/lib/discordServer";
import { adminClient } from "@/lib/ownerServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily recap (Vercel Cron, see vercel.json): posts the week's discipline leaderboard of opted-in members to
 * DISCORD_RECAP_CHANNEL_ID. Vercel sends "Authorization: Bearer $CRON_SECRET".
 */
export async function GET(req: Request) {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  const got = Buffer.from(req.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${secret}`);
  if (!secret || got.length !== want.length || !timingSafeEqual(got, want)) return new Response("unauthorized", { status: 401 });
  const { token, recapChannel } = discordEnv();
  const sb = adminClient();
  if (!sb || !token || !recapChannel) return Response.json({ ok: false, skipped: "Discord recap isn't set up." });
  const rows = await boardRows(sb, null, 60);
  const day = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const res = await fetch(`https://discord.com/api/v10/channels/${recapChannel}/messages`, {
    method: "POST", headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ allowed_mentions: { parse: [] }, content: `📒 **Daily recap · ${day}**`, embeds: [leaderboardEmbed(rows, "Discipline leaderboard · this week so far")] }),
  });
  return Response.json({ ok: res.ok, status: res.status, members: rows.length });
}
