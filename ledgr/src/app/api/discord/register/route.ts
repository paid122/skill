import { COMMANDS, discordEnv } from "@/lib/discord";
import { adminClient, ownerFor } from "@/lib/ownerServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Owner only: (re)registers the /ledgr slash commands with Discord. Run once after setup, and after command changes. */
export async function POST(req: Request) {
  const sb = adminClient();
  if (!sb) return Response.json({ error: "Server isn't set up." }, { status: 503 });
  const owner = await ownerFor(req, sb);
  if (owner === "signed-out") return Response.json({ error: "Sign in first." }, { status: 401 });
  if (owner === "not-owner") return Response.json({ error: "Owners only." }, { status: 403 });
  const { appId, token } = discordEnv();
  if (!appId || !token) return Response.json({ error: "Add DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in Vercel first, then redeploy." }, { status: 400 });
  const res = await fetch(`https://discord.com/api/v10/applications/${appId}/commands`, {
    method: "PUT", headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(COMMANDS),
  });
  if (!res.ok) return Response.json({ error: `Discord said ${res.status}. Check the application ID and bot token.` }, { status: 502 });
  const invite = `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot%20applications.commands&permissions=18432`;
  return Response.json({ ok: true, invite });
}
