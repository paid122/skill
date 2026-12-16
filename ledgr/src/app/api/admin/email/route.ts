import { clientIp, limited } from "@/lib/aiServer";
import { fill, htmlBody, mailConfigured, mailTransport, mailUser, textBody, unsubUrl, type MailVars } from "@/lib/mailServer";
import { adminClient, ownerEmails, ownerFor } from "@/lib/ownerServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_PER_SEND = 150; // Gmail allows about 500 a day; one request also has to finish inside a minute
type Audience = "all" | "no_trades" | "has_trades";
type Person = MailVars & { id: string };

/**
 * The owner's "Email users" tool. mode "preview" counts who would get it and renders one example; "test" sends it to
 * the owner alone; "send" sends one separate email per person and needs `confirm` to equal the count just previewed.
 * People who haven't confirmed their address, and people who clicked "Stop these emails", are never included.
 */
export async function POST(req: Request) {
  if (limited(`admin-mail:${clientIp(req)}`, 12)) return Response.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  const sb = adminClient();
  if (!sb || !ownerEmails().length) return Response.json({ error: "The owner dashboard isn't set up on this server." }, { status: 503 });
  const who = await ownerFor(req, sb);
  if (who === "signed-out") return Response.json({ error: "Log in with an owner account." }, { status: 401 });
  if (who === "not-owner") return Response.json({ error: "Only the LEDGR owners can send email." }, { status: 403 });

  const b = (await req.json().catch(() => null)) as { mode?: string; subject?: string; body?: string; audience?: string; confirm?: number } | null;
  const subject = (b?.subject ?? "").trim(), body = (b?.body ?? "").trim();
  const mode = b?.mode, audience = (["all", "no_trades", "has_trades"].includes(b?.audience ?? "") ? b!.audience : "all") as Audience;
  if (mode !== "preview" && mode !== "test" && mode !== "send") return Response.json({ error: "Unknown action." }, { status: 400 });
  if (!subject || subject.length > 150) return Response.json({ error: "Write a subject (150 characters at most)." }, { status: 400 });
  if (!body || body.length > 5000) return Response.json({ error: "Write a message (5,000 characters at most)." }, { status: 400 });

  // everyone with a confirmed address who hasn't opted out
  type U = { id: string; email?: string; email_confirmed_at?: string | null; app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> };
  const users: U[] = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return Response.json({ error: `Supabase: ${error.message}` }, { status: 502 });
    users.push(...(data.users as U[]));
    if (data.users.length < 1000) break;
  }
  const optedOut = users.filter((u) => u.app_metadata?.email_opt_out === true).length;
  const unconfirmed = users.filter((u) => !u.email_confirmed_at).length;

  // trades per person, from their cloud journal
  const trades = new Map<string, number>();
  const snaps = await sb.from("user_snapshots").select("user_id, trades:state->trades").limit(5000);
  if (snaps.error) return Response.json({ error: `Supabase: ${snaps.error.message}` }, { status: 502 });
  for (const r of (snaps.data ?? []) as { user_id: string; trades: unknown }[]) trades.set(r.user_id, Array.isArray(r.trades) ? r.trades.length : 0);

  const firstName = (u: U) => {
    const full = String(u.user_metadata?.full_name ?? u.user_metadata?.name ?? "").trim();
    const first = full.split(/\s+/)[0] ?? "";
    return /^[\p{L}][\p{L}'-]{1,24}$/u.test(first) ? first : "there";
  };
  const person = (u: U): Person => ({ id: u.id, email: u.email!, name: firstName(u), trades: trades.get(u.id) ?? 0 });
  const everyone = users.filter((u) => u.email && u.email_confirmed_at && u.app_metadata?.email_opt_out !== true).map(person);
  const list = everyone.filter((p) => (audience === "no_trades" ? p.trades === 0 : audience === "has_trades" ? p.trades > 0 : true));

  const origin = new URL(req.url).origin;
  const message = (p: Person, subjectPrefix = "") => {
    const unsub = unsubUrl(origin, p.id), text = fill(body, p);
    return {
      from: `LEDGR <${mailUser()}>`, to: p.email, subject: subjectPrefix + fill(subject, p), text: textBody(text, unsub), html: htmlBody(text, unsub),
      headers: { "List-Unsubscribe": `<${unsub}>, <mailto:${mailUser()}?subject=unsubscribe>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    };
  };
  const counts = { count: list.length, optedOut, unconfirmed, withName: list.filter((p) => p.name !== "there").length };

  if (mode === "preview") {
    const p = list[0] ?? { id: "example", email: who.email, name: "there", trades: 0 };
    return Response.json({ ...counts, mailReady: mailConfigured(), from: mailUser(), sample: { to: p.email, subject: fill(subject, p), text: fill(body, p) } });
  }
  if (!mailConfigured()) return Response.json({ error: "Email isn't set up yet. Add GMAIL_APP_PASSWORD in Vercel (Sensitive on), then redeploy." }, { status: 503 });

  const tx = mailTransport();
  try {
    if (mode === "test") {
      const me = everyone.find((p) => p.email.toLowerCase() === who.email) ?? list[0] ?? { id: "example", email: who.email, name: "there", trades: 0 };
      await tx.sendMail({ ...message({ ...me, email: who.email }, "[Test] ") });
      return Response.json({ ...counts, sent: 1, to: who.email });
    }
    if (b?.confirm !== list.length) return Response.json({ error: "The list changed since the preview. Preview again, then send.", ...counts }, { status: 409 });
    if (list.length === 0) return Response.json({ error: "Nobody matches that choice." }, { status: 400 });
    if (list.length > MAX_PER_SEND) return Response.json({ error: `That's ${list.length} people. This tool sends ${MAX_PER_SEND} at most in one go, to stay inside Gmail's daily limit.` }, { status: 400 });
    let sent = 0;
    const failed: string[] = [];
    for (const p of list) {
      try { await tx.sendMail(message(p)); sent++; } catch { failed.push(p.email); }
      await new Promise((r) => setTimeout(r, 250));
    }
    return Response.json({ ...counts, sent, failed });
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    return Response.json({ error: /invalid login|username and password|535/i.test(m) ? "Gmail refused the App Password. Make a new one for the sending address and update GMAIL_APP_PASSWORD." : "Couldn't send. Try again in a minute." }, { status: 502 });
  } finally {
    tx.close();
  }
}
