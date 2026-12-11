/** Server only: who may open the owner dashboard, and a Supabase client with the secret key. */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']+|["']+$/g, "").trim();

/** LEDGR_OWNER_EMAILS: the owner first, then co-owners, separated by commas. */
export function ownerEmails(): string[] {
  return clean(process.env.LEDGR_OWNER_EMAILS).split(/[,\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@"));
}

/** The secret (service role) key: never NEXT_PUBLIC_, only in the host's server settings. */
export function adminClient(): SupabaseClient | null {
  const url = clean(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, "");
  const key = clean(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY);
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** The signed-in person behind the request's Bearer token, if they're an owner. */
export async function ownerFor(req: Request, sb: SupabaseClient): Promise<{ email: string; role: "Owner" | "Co-owner" } | "signed-out" | "not-owner"> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return "signed-out";
  const { data, error } = await sb.auth.getUser(token);
  const email = data?.user?.email?.toLowerCase();
  if (error || !email) return "signed-out";
  const list = ownerEmails();
  const i = list.indexOf(email);
  if (i < 0 || !data.user!.email_confirmed_at) return "not-owner";
  return { email, role: i === 0 ? "Owner" : "Co-owner" };
}

/**
 * LEDGR_GIFT_PLANS: plans the owner gives away by email, without MatrixX or a payment. Entries are separated by
 * commas or new lines, each `email`, `email:pro` or `email:plus:2027-01-31` (plan defaults to plus; the date is the
 * last day it's on, and without one it stays on until the entry is removed). Read on the server only.
 */
export function giftedPlan(email: string | null | undefined, now = Date.now()): { plan: "plus" | "pro"; until: string | null } | null {
  const me = (email ?? "").trim().toLowerCase();
  if (!me) return null;
  for (const raw of clean(process.env.LEDGR_GIFT_PLANS).split(/[,\s]+/)) {
    const [e, p, d] = raw.trim().toLowerCase().split(":");
    if (e !== me) continue;
    const plan = p === "pro" ? "pro" : "plus";
    const until = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
    if (until && Date.parse(`${until}T23:59:59Z`) < now) return null;
    return { plan, until };
  }
  return null;
}
