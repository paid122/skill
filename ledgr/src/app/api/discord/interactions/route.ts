import { after } from "next/server";
import { COMMANDS, discordEnv, HELP, leaderboardEmbed, newLinkCode, type Period, periodLabel, statsEmbed, verifyDiscord } from "@/lib/discord";
import { boardRows, linkButton, linkFor, reply, say, SITE, summaryFor } from "@/lib/discordServer";
import { adminClient } from "@/lib/ownerServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Discord sends every /ledgr command here (the app's "Interactions Endpoint URL"), signed with Ed25519.
 * Replies are only visible to the person who asked, unless they choose to post their stats publicly.
 */
type Opt = { name: string; type: number; value?: string | number | boolean; options?: Opt[] };
interface Interaction {
  type: number; guild_id?: string;
  member?: { user: { id: string; username: string; global_name?: string | null } };
  user?: { id: string; username: string; global_name?: string | null };
  data?: { name: string; options?: Opt[] };
}

export async function POST(req: Request) {
  const { publicKey } = discordEnv();
  const body = await req.text();
  const sig = req.headers.get("x-signature-ed25519") ?? "", ts = req.headers.get("x-signature-timestamp") ?? "";
  if (!publicKey || !verifyDiscord(body, sig, ts, publicKey)) return new Response("invalid request signature", { status: 401 });

  const i = JSON.parse(body) as Interaction;
  if (i.type === 1) return Response.json({ type: 1 }); // PING
  if (i.type !== 2 || i.data?.name !== COMMANDS[0].name) return say("Unknown command.");

  const who = i.member?.user ?? i.user;
  if (!who) return say("Couldn't tell who you are.");
  const name = (who.global_name || who.username || "Trader").slice(0, 64);
  const sub = i.data.options?.[0];
  const opt = (k: string) => sub?.options?.find((o) => o.name === k)?.value;
  if (!sub || sub.name === "help") return say(HELP);

  const sb = adminClient();
  if (!sb) return say("The LEDGR bot isn't set up on the server yet.");
  const link = await linkFor(sb, who.id);
  // Remember which server they use the bot in, for that server's leaderboard.
  if (link && i.guild_id) after(async () => { await sb.from("discord_guild_members").upsert({ guild_id: i.guild_id!, discord_user_id: who.id, seen_at: new Date().toISOString() }); });

  if (sub.name === "link") {
    if (link) return say("Your LEDGR journal is already linked. Use `/ledgr unlink` first to link a different account.");
    const code = newLinkCode();
    await sb.from("discord_link_codes").delete().eq("discord_user_id", who.id);
    const { error } = await sb.from("discord_link_codes").insert({ code, discord_user_id: who.id, username: name });
    if (error) return say("Couldn't start linking. Try again in a minute.");
    return reply({ content: "Open LEDGR to connect your journal. The link works for 15 minutes and only for you.", components: linkButton("Connect LEDGR", `${SITE}/connect/discord?code=${code}`) });
  }

  if (!link) return reply({ content: "Link your LEDGR journal first with `/ledgr link`. New to LEDGR? It's a free trading journal.", components: linkButton("Open LEDGR", SITE) });

  if (sub.name === "unlink") {
    await sb.from("discord_links").delete().eq("discord_user_id", who.id);
    return say("Disconnected. The bot no longer reads your journal, and you're off every leaderboard.");
  }

  if (sub.name === "privacy") {
    const lb = opt("leaderboard"), pnl = opt("show_pnl");
    const patch: Record<string, boolean | string> = { username: name };
    if (typeof lb === "boolean") patch.leaderboard = lb;
    if (typeof pnl === "boolean") patch.show_pnl = pnl;
    await sb.from("discord_links").update(patch).eq("discord_user_id", who.id);
    const now = { leaderboard: typeof lb === "boolean" ? lb : link.leaderboard, show_pnl: typeof pnl === "boolean" ? pnl : link.show_pnl };
    return say(`Leaderboards and daily recap: **${now.leaderboard ? "on" : "off"}**\nP&L in money shown there: **${now.show_pnl ? "on" : "off"}**`);
  }

  if (sub.name === "stats" || sub.name === "streak") {
    const period = (sub.name === "streak" ? "week" : (opt("period") as Period | undefined) ?? "week") as Period;
    if (!periodLabel[period]) return say("Pick today, week, month or all.");
    const s = await summaryFor(sb, link.user_id, period);
    if (!s) return say("No journal in the cloud yet. Open LEDGR with cloud sync on, then try again.");
    if (sub.name === "streak") {
      const score = s.weekScore === null ? "no score yet" : `**${Math.round(s.weekScore)}/100**`;
      return say(`🔥 **${s.dayStreak}** green day${s.dayStreak === 1 ? "" : "s"} in a row · week score ${score}`, true);
    }
    const pub = opt("public") === true;
    // In public, money P&L only appears if they've switched it on; privately they always see it.
    return reply({ embeds: [statsEmbed(name, period, s, pub ? link.show_pnl : true)] }, !pub);
  }

  if (sub.name === "leaderboard") {
    if (!i.guild_id) return say("Leaderboards are per server. Use this inside a server.");
    const rows = await boardRows(sb, i.guild_id);
    return reply({ embeds: [leaderboardEmbed(rows)] }, false);
  }

  return say("Unknown command. Try `/ledgr help`.");
}
