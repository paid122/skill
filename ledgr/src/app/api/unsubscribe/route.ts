import { clientIp, limited } from "@/lib/aiServer";
import { unsubValid } from "@/lib/mailServer";
import { adminClient } from "@/lib/ownerServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Stops LEDGR's announcement emails for one account. Reached from the button on /unsubscribe, and by mail apps'
 * one-click unsubscribe. Only a POST changes anything, so a link scanner opening the email can't opt someone out.
 * Sign-in emails (confirmations, password resets) are separate and still arrive.
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const u = url.searchParams.get("u") ?? "", t = url.searchParams.get("t") ?? "";
  const fromForm = (req.headers.get("content-type") ?? "").includes("form") && !(await req.clone().text()).includes("List-Unsubscribe");
  const back = (state: string) => (fromForm ? Response.redirect(`${url.origin}/unsubscribe?${state}=1`, 303) : Response.json({ ok: state === "done" }, { status: state === "done" ? 200 : 400 }));
  if (limited(`unsub:${clientIp(req)}`, 20)) return back("failed");
  const sb = adminClient();
  if (!sb || !unsubValid(u, t)) return back("failed");
  const { data, error } = await sb.auth.admin.getUserById(u);
  if (error || !data.user) return back("failed");
  const upd = await sb.auth.admin.updateUserById(u, { app_metadata: { ...(data.user.app_metadata ?? {}), email_opt_out: true } });
  return back(upd.error ? "failed" : "done");
}
