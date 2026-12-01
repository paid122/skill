import { sessionUser } from "@/lib/apiServer";
import { cleanLinkCode } from "@/lib/discord";
import { adminClient } from "@/lib/ownerServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The approval page for /ledgr link (ledgrjournal.app/connect/discord?code=…). Needs the person's LEDGR session.
 *   GET  ?code=… → the Discord name asking, or whether this LEDGR account is linked already
 *   POST { code, action: "approve" | "deny" }   DELETE → unlink Discord from this LEDGR account
 */
async function who(req: Request) {
  const sb = adminClient();
  if (!sb) return { error: Response.json({ error: "The Discord bot isn't set up on this server yet." }, { status: 503 }) };
  const user = await sessionUser(req, sb);
  if (!user) return { error: Response.json({ error: "Sign in to LEDGR first." }, { status: 401 }) };
  return { sb, user };
}

async function codeRow(sb: NonNullable<ReturnType<typeof adminClient>>, raw: string | null) {
  const code = cleanLinkCode(raw ?? "");
  if (!code) return null;
  const { data } = await sb.from("discord_link_codes").select("code, discord_user_id, username, expires_at").eq("code", code).maybeSingle<{ code: string; discord_user_id: string; username: string; expires_at: string }>();
  return data && Date.parse(data.expires_at) > Date.now() ? data : null;
}

export async function GET(req: Request) {
  const r = await who(req);
  if ("error" in r) return r.error;
  const { data: linked } = await r.sb.from("discord_links").select("username, leaderboard, show_pnl").eq("user_id", r.user.id).maybeSingle();
  const raw = new URL(req.url).searchParams.get("code");
  const row = raw ? await codeRow(r.sb, raw) : null;
  return Response.json({ linked: linked ?? null, request: row ? { username: row.username } : null, codeInvalid: !!raw && !row });
}

export async function POST(req: Request) {
  const r = await who(req);
  if ("error" in r) return r.error;
  const body = (await req.json().catch(() => ({}))) as { code?: string; action?: string };
  const row = await codeRow(r.sb, body.code ?? null);
  if (!row) return Response.json({ error: "This link expired. Run /ledgr link in Discord again." }, { status: 404 });
  await r.sb.from("discord_link_codes").delete().eq("code", row.code);
  if (body.action !== "approve") return Response.json({ ok: true, status: "denied" });
  // One Discord account per LEDGR account: replace any earlier link either way round.
  await r.sb.from("discord_links").delete().or(`user_id.eq.${r.user.id},discord_user_id.eq.${row.discord_user_id}`);
  const { error } = await r.sb.from("discord_links").insert({ discord_user_id: row.discord_user_id, user_id: r.user.id, username: row.username });
  if (error) return Response.json({ error: "Couldn't link. Try again." }, { status: 500 });
  return Response.json({ ok: true, status: "linked", username: row.username });
}

export async function DELETE(req: Request) {
  const r = await who(req);
  if ("error" in r) return r.error;
  await r.sb.from("discord_links").delete().eq("user_id", r.user.id);
  return Response.json({ ok: true });
}
