import { unstable_cache } from "next/cache";
import { adminClient } from "@/lib/ownerServer";

export type SiteStats = { users: number; joined30: number; journals: number; trades: number | null };

/**
 * The public homepage's totals. Only these four counts leave the server: no emails, names or rows.
 * Read with the server's own key and kept for an hour, so the homepage never waits on the database.
 * Returns null when the server has no key or the database can't be reached; the page then shows its last typed figures.
 */
export const siteStats = unstable_cache(async (): Promise<SiteStats | null> => {
  try {
    const sb = adminClient();
    if (!sb) return null;
    let users = 0, joined30 = 0;
    const since = Date.now() - 30 * 86_400_000;
    for (let page = 1; page <= 50; page++) {
      const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) return null;
      users += data.users.length;
      joined30 += data.users.filter((u) => Date.parse(u.created_at) >= since).length;
      if (data.users.length < 1000) break;
    }
    // trades need migration 0003; without it only journals are counted
    const rpc = await sb.rpc("ledgr_owner_stats");
    if (!rpc.error && rpc.data) {
      const j = rpc.data as { journals: number; trades: number | null };
      return { users, joined30, journals: Number(j.journals) || 0, trades: j.trades == null ? null : Number(j.trades) };
    }
    const { count } = await sb.from("user_snapshots").select("user_id", { count: "exact", head: true });
    return { users, joined30, journals: count ?? 0, trades: null };
  } catch {
    return null;
  }
}, ["site-stats-v1"], { revalidate: 3600 });
