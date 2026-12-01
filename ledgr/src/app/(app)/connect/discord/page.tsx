"use client";
import { Check, MessageSquare, Unlink } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { PageIntro } from "@/components/blocks";
import { Button, Card } from "@/components/ui";
import { supabase, useSession } from "@/lib/supabase";

/** Approves a /ledgr link request from Discord, and shows or removes the current link. */
async function call(method: "GET" | "POST" | "DELETE", path: string, body?: unknown) {
  const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
  const res = await fetch(path, {
    method, cache: "no-store",
    headers: { Authorization: `Bearer ${token ?? ""}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? `Something went wrong (${res.status}).`);
  return j;
}

interface Info { linked: { username: string; leaderboard: boolean; show_pnl: boolean } | null; request: { username: string } | null; codeInvalid: boolean }

function DiscordLink() {
  const session = useSession();
  const code = useSearchParams().get("code") ?? "";
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setInfo(await call("GET", `/api/discord/link${code ? `?code=${encodeURIComponent(code)}` : ""}`)); setErr(""); } catch (e) { setErr((e as Error).message); }
  }, [code]);
  useEffect(() => { if (session) void load(); }, [session, load]);

  const act = async (action: "approve" | "deny") => {
    setBusy(true);
    try { const j = await call("POST", "/api/discord/link", { code, action }); setDone(action === "approve" ? `Linked to ${j.username}. Go back to Discord and try /ledgr stats.` : "Cancelled. Nothing was linked."); await load(); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const unlink = async () => { setBusy(true); try { await call("DELETE", "/api/discord/link"); setDone("Disconnected from Discord."); await load(); } catch (e) { setErr((e as Error).message); } setBusy(false); };

  if (session === undefined) return <p className="py-16 text-center text-sm text-muted">Loading…</p>;
  if (!session) return (
    <Card className="max-w-lg">
      <p className="text-[14px] text-text-2">Sign in to LEDGR with cloud sync on to link Discord, then open the link from Discord again. The bot reads the journal saved to your account.</p>
      <Link href="/login" className="mt-4 inline-flex w-fit rounded-xl bg-accent px-4 py-2.5 text-[14px] font-semibold text-on-accent">Sign in</Link>
    </Card>
  );

  return (
    <div className="flex max-w-lg flex-col gap-4">
      {err && <p className="rounded-xl border border-neg/30 bg-neg/10 px-4 py-3 text-[13.5px] text-neg">{err}</p>}
      {done && <p className="flex items-center gap-2 rounded-xl border border-pos/30 bg-pos/10 px-4 py-3 text-[13.5px] text-text"><Check size={16} className="text-pos" />{done}</p>}
      {info?.request && !done && (
        <Card>
          <p className="text-[15px] font-semibold text-text">Link <span className="text-accent">{info.request.username}</span> on Discord?</p>
          <ul className="mt-3 space-y-1.5 text-[13.5px] text-text-2">
            <li>• The bot can read your journal to show <b className="text-text">you</b> your stats.</li>
            <li>• You&apos;re <b className="text-text">not</b> on any leaderboard unless you turn it on with <code>/ledgr privacy</code>.</li>
            <li>• P&amp;L in money stays hidden from others unless you switch it on.</li>
          </ul>
          <div className="mt-5 flex gap-2">
            <Button variant="accent" onClick={() => void act("approve")} disabled={busy}>Link Discord</Button>
            <Button onClick={() => void act("deny")} disabled={busy}>Cancel</Button>
          </div>
        </Card>
      )}
      {info?.codeInvalid && !done && <p className="text-[13.5px] text-muted">This link expired or was already used. Run <code>/ledgr link</code> in Discord again.</p>}
      {info && (
        <Card>
          <p className="text-[13px] text-muted">Linked Discord account</p>
          {info.linked ? (
            <div className="mt-2 flex items-center justify-between gap-3">
              <div>
                <p className="text-[15px] font-semibold text-text">{info.linked.username}</p>
                <p className="text-[12.5px] text-muted">Leaderboard {info.linked.leaderboard ? "on" : "off"} · P&amp;L shown {info.linked.show_pnl ? "on" : "off"}</p>
              </div>
              <Button size="sm" icon={<Unlink size={14} />} onClick={() => void unlink()} disabled={busy}>Disconnect</Button>
            </div>
          ) : <p className="mt-2 text-[13.5px] text-text-2">None. In a server with the LEDGR bot, type <code>/ledgr link</code>.</p>}
        </Card>
      )}
    </div>
  );
}

export default function DiscordPage() {
  return (
    <div>
      <PageIntro title={<span className="inline-flex items-center gap-2"><MessageSquare size={22} /> LEDGR for Discord</span>} sub="Your stats, streaks and your server's discipline leaderboard, with /ledgr commands." />
      <Suspense><DiscordLink /></Suspense>
    </div>
  );
}
