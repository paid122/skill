"use client";
/**
 * /ledgr link in Discord opens LEDGR with ?discord=CODE. This pop-up asks to approve the link (no separate page).
 * Unlinking is /ledgr unlink in Discord.
 */
import { useEffect, useState } from "react";
import { supabase, useSession } from "@/lib/supabase";
import { Button, Modal } from "./ui";

async function call(method: "GET" | "POST", path: string, body?: unknown) {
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

export function DiscordLinkPrompt() {
  const session = useSession();
  const [code, setCode] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("discord");
    if (!c) return;
    setCode(c);
    const u = new URL(window.location.href); u.searchParams.delete("discord"); window.history.replaceState(null, "", u.toString());
  }, []);

  useEffect(() => {
    if (!code || session === undefined) return;
    if (!session) { setMsg("Sign in to LEDGR (Settings → Account) with cloud sync on, then press Connect LEDGR in Discord again."); return; }
    call("GET", `/api/discord/link?code=${encodeURIComponent(code)}`)
      .then((j) => (j.request ? setName(j.request.username) : setMsg("This link expired or was already used. Run /ledgr link in Discord again.")))
      .catch((e) => setMsg((e as Error).message));
  }, [code, session]);

  const act = async (action: "approve" | "deny") => {
    setBusy(true);
    try { await call("POST", "/api/discord/link", { code, action }); if (action === "approve") { setDone(true); setMsg(`Linked. Go back to Discord and try /ledgr stats.`); } else setCode(""); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };

  const close = () => { setCode(""); setName(null); setMsg(""); setDone(false); };
  return (
    <Modal open={!!code && (!!name || !!msg)} onClose={close} size="sm" title={done || !name ? "LEDGR for Discord" : `Link ${name} on Discord?`}
      footer={name && !done && !msg ? <><Button onClick={() => void act("deny")} disabled={busy}>Cancel</Button><Button variant="accent" onClick={() => void act("approve")} disabled={busy}>Link Discord</Button></> : <Button onClick={close}>Done</Button>}>
      {msg ? <p className="text-[14px] text-text-2">{msg}</p> : (
        <ul className="space-y-1.5 text-[13.5px] text-text-2">
          <li>• The bot can read your journal to show <b className="text-text">you</b> your stats.</li>
          <li>• You&apos;re <b className="text-text">not</b> on any leaderboard unless you turn it on with <code>/ledgr privacy</code>.</li>
          <li>• P&amp;L in money stays hidden from others unless you switch it on.</li>
          <li>• Disconnect any time with <code>/ledgr unlink</code>.</li>
        </ul>
      )}
    </Modal>
  );
}
