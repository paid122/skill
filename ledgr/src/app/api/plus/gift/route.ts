import { adminClient, giftedPlan } from "@/lib/ownerServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The plan the owner gave this signed-in person through LEDGR_GIFT_PLANS, if any. Confirmed emails only. */
export async function GET(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const sb = adminClient();
  if (!token || !sb) return Response.json({ plan: null });
  const { data, error } = await sb.auth.getUser(token);
  const user = data?.user;
  if (error || !user?.email || !user.email_confirmed_at) return Response.json({ plan: null });
  return Response.json({ plan: giftedPlan(user.email) }, { headers: { "Cache-Control": "no-store" } });
}
