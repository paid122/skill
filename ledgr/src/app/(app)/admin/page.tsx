"use client";
import { RefreshCw, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageIntro } from "@/components/blocks";
import { CountBars } from "@/components/charts";
import { Badge, Button, Card, Field, Input, SectionTitle, Select, Textarea } from "@/components/ui";
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { cx, fmtDate } from "@/lib/util";

interface Stats {
  you: { email: string; role: string };
  owners: { email: string; role: string }[];
  users: {
    total: number; new1d: number; new7d: number; new30d: number; active1d: number; active7d: number; active30d: number;
    google: number; email: number; unconfirmed: number;
    perDay: { day: string; count: number }[];
    recent: { email: string; created_at: string; last_sign_in_at: string | null; provider: string; confirmed: boolean }[];
  };
  journals: { journals: number; trades: number | null; journals_with_trades: number | null; synced_7d: number | null; synced_30d: number | null };
  reviews: { pending: number; recent: { id: string; display_name: string; rating: number; title: string; status: string; created_at: string }[] };
  signups: { kind: string; name: string; email: string; created_at: string }[];
}

type Load = { kind: "loading" } | { kind: "ok"; stats: Stats } | { kind: "error"; code: string; text: string; missing?: string[] };

const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("en-US"));
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 60 ? `${Math.max(m, 1)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export default function OwnerDashboard() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [busy, setBusy] = useState(false);

  const fetchStats = useCallback(async () => {
    setBusy(true);
    const sb = supabase();
    const token = sb ? (await sb.auth.getSession()).data.session?.access_token : undefined;
    if (!token) { setLoad({ kind: "error", code: "signed_out", text: "Log in with an owner account to see this page." }); setBusy(false); return; }
    const res = await fetch("/api/admin/stats", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }).catch(() => null);
    const j = res ? await res.json().catch(() => ({})) : {};
    if (res?.ok) setLoad({ kind: "ok", stats: j as Stats });
    else if (j.error === "not_owner") setLoad({ kind: "error", code: "not_owner", text: "This page is only for the LEDGR owners." });
    else if (j.error === "signed_out") setLoad({ kind: "error", code: "signed_out", text: "Log in with an owner account to see this page." });
    else if (j.error === "not_configured") setLoad({ kind: "error", code: "not_configured", text: "The owner dashboard isn't set up on this server yet.", missing: j.missing });
    else setLoad({ kind: "error", code: "error", text: j.error ?? "Couldn't load the numbers. Try again." });
    setBusy(false);
  }, []);

  useEffect(() => { void fetchStats(); }, [fetchStats]);

  if (load.kind === "loading") return <p className="py-20 text-center text-sm text-muted">Loading the owner dashboard…</p>;
  if (load.kind === "error") {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <ShieldCheck size={28} className="mx-auto text-muted" />
        <h1 className="mt-4 text-xl font-semibold text-text">Owner dashboard</h1>
        <p className="mt-2 text-sm text-text-2">{load.text}</p>
        {load.code === "not_configured" && <p className="mt-3 text-[13px] text-muted">Missing on the server: {load.missing?.join(", ")}.</p>}
        {load.code === "signed_out" && (supabaseConfigured ? <Link href="/login" className="mt-5 inline-block text-sm font-medium text-text underline underline-offset-4">Log in</Link> : null)}
      </div>
    );
  }

  const { stats: s } = load;
  const u = s.users;
  const pct = (a: number) => (u.total ? `${Math.round((a / u.total) * 100)}%` : "—");
  return (
    <div className="flex flex-col gap-6">
      <PageIntro
        title="Owner dashboard"
        sub={<>Signed in as {s.you.email} · <Badge tone="accent">{s.you.role}</Badge></>}
        actions={<Button size="sm" icon={<RefreshCw size={14} className={cx(busy && "animate-spin")} />} onClick={() => void fetchStats()} disabled={busy}>Refresh</Button>}
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Tile label="Total users" value={n(u.total)} hint={`+${n(u.new30d)} in 30 days`} big />
        <Tile label="New today" value={n(u.new1d)} hint={`${n(u.new7d)} this week`} />
        <Tile label="Active this week" value={n(u.active7d)} hint={`${n(u.active1d)} today · ${n(u.active30d)} in 30 days`} />
        <Tile label="Synced journals" value={n(s.journals.journals)} hint={s.journals.synced_7d === null ? "Accounts with a cloud journal" : `${n(s.journals.synced_7d)} updated this week`} />
        <Tile label="Trades logged" value={n(s.journals.trades)} hint={s.journals.trades === null ? "Run migration 0003 to see this" : `${n(s.journals.journals_with_trades)} journals with trades`} />
        <Tile label="Google sign-ups" value={n(u.google)} hint={pct(u.google)} />
        <Tile label="Email sign-ups" value={n(u.email)} hint={pct(u.email)} />
        <Tile label="Unconfirmed emails" value={n(u.unconfirmed)} hint="Signed up, didn't click the link" />
      </div>

      <Card>
        <SectionTitle title="Sign-ups per day" sub="Last 30 days" />
        <CountBars data={u.perDay.map((d) => ({ label: d.day.slice(5), value: d.count }))} xLabel="Day" height={220} />
      </Card>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card pad={false}>
          <div className="px-6 pt-5"><SectionTitle title="Newest users" sub="The 15 most recent accounts" /></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead><tr className="border-y border-line-soft text-left text-xs text-muted"><th className="px-6 py-2.5 font-medium">Email</th><th className="py-2.5 font-medium">Joined</th><th className="py-2.5 font-medium">Last seen</th><th className="px-6 py-2.5 text-right font-medium">Via</th></tr></thead>
              <tbody>
                {u.recent.map((r) => (
                  <tr key={r.email + r.created_at} className="border-b border-line-soft last:border-0">
                    <td className="max-w-[240px] truncate px-6 py-2.5 text-text">{r.email || "—"}{!r.confirmed && <span className="ml-2 text-[11px] text-muted">unconfirmed</span>}</td>
                    <td className="py-2.5 text-text-2">{fmtDate(r.created_at)}</td>
                    <td className="py-2.5 text-text-2">{ago(r.last_sign_in_at)}</td>
                    <td className="px-6 py-2.5 text-right capitalize text-text-2">{r.provider || "—"}</td>
                  </tr>
                ))}
                {!u.recent.length && <tr><td colSpan={4} className="px-6 py-8 text-center text-muted">No accounts yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <SectionTitle title="Reviews" sub={`${n(s.reviews.pending)} waiting for approval`} />
            {s.reviews.recent.length ? (
              <ul className="flex flex-col gap-3">
                {s.reviews.recent.slice(0, 6).map((r) => (
                  <li key={r.id} className="text-[13px]">
                    <div className="flex items-center gap-2"><span className="font-medium text-text">{r.display_name}</span><span className="text-muted">{"★".repeat(r.rating)}</span><Badge tone={r.status === "approved" ? "pos" : r.status === "rejected" ? "neg" : "muted"}>{r.status}</Badge></div>
                    {r.title && <p className="text-text-2">{r.title}</p>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-[13px] text-muted">No reviews yet.</p>}
            <p className="mt-4 text-[11.5px] text-muted">Approve reviews in Supabase: Table Editor → reviews → set status to approved.</p>
          </Card>
          <Card>
            <SectionTitle title="Website sign-ups" sub="Community and affiliate forms" />
            {s.signups.length ? (
              <ul className="flex max-h-[280px] flex-col gap-2 overflow-y-auto pr-1 scroll-thin">
                {s.signups.map((x) => (
                  <li key={x.kind + x.email} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="min-w-0 truncate"><span className="text-text">{x.name}</span> <span className="text-muted">{x.email}</span></span>
                    <Badge tone="muted">{x.kind}</Badge>
                  </li>
                ))}
              </ul>
            ) : <p className="text-[13px] text-muted">No sign-ups yet.</p>}
          </Card>
          <DiscordCard />
          <Card>
            <SectionTitle title="Who can see this page" />
            <ul className="flex flex-col gap-1.5 text-[13px]">{s.owners.map((o) => <li key={o.email} className="flex justify-between gap-3"><span className="truncate text-text-2">{o.email}</span><span className="text-muted">{o.role}</span></li>)}</ul>
            <p className="mt-3 text-[11.5px] text-muted">Change it with LEDGR_OWNER_EMAILS in Vercel (owner first, then co-owners).</p>
          </Card>
        </div>
      </div>
      <EmailCard />
      <p className="text-center text-[11.5px] text-muted">People who use LEDGR without an account aren&apos;t counted: their journal stays in their browser.</p>
    </div>
  );
}

type MailPreview = { count: number; optedOut: number; unconfirmed: number; withName: number; mailReady: boolean; from: string; sample: { to: string; subject: string; text: string } };

/** Write one message, see it filled in for a real person, send it to yourself, then send it to everyone it matches. */
function EmailCard() {
  const [audience, setAudience] = useState("all");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("Hi {name},\n\n");
  const [preview, setPreview] = useState<MailPreview | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // any edit makes the last preview stale, and sending needs a fresh one
  const edit = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPreview(null); setMsg(null); };

  const call = async (mode: "preview" | "test" | "send") => {
    if (mode === "send" && (!preview || !window.confirm(`Send this email to ${preview.count} ${preview.count === 1 ? "person" : "people"} now? It can't be undone.`))) return;
    setBusy(mode); setMsg(null);
    const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
    const res = await fetch("/api/admin/email", { method: "POST", headers: { Authorization: `Bearer ${token ?? ""}`, "Content-Type": "application/json" }, body: JSON.stringify({ mode, audience, subject, body, confirm: preview?.count }) }).catch(() => null);
    const j = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) setMsg({ ok: false, text: j.error ?? "Couldn't reach the server." });
    else if (mode === "preview") setPreview(j as MailPreview);
    else if (mode === "test") setMsg({ ok: true, text: `Test sent to ${j.to}. Check that inbox (and Spam) before sending to everyone.` });
    else { setMsg({ ok: !j.failed?.length, text: `Sent to ${j.sent} ${j.sent === 1 ? "person" : "people"}.${j.failed?.length ? ` ${j.failed.length} failed: ${j.failed.join(", ")}` : ""}` }); setPreview(null); }
    setBusy("");
  };

  return (
    <Card>
      <SectionTitle title="Email users" sub="One separate email per person, from LEDGR's address. Each one carries a link to stop these emails." />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          <Field label="Who gets it">
            <Select value={audience} onChange={(e) => edit(setAudience)(e.target.value)}>
              <option value="all">Everyone with a confirmed email</option>
              <option value="no_trades">People who haven&apos;t logged a trade yet</option>
              <option value="has_trades">People who have logged at least one trade</option>
            </Select>
          </Field>
          <Field label="Subject"><Input value={subject} maxLength={150} onChange={(e) => edit(setSubject)(e.target.value)} placeholder="A quick note from LEDGR" /></Field>
          <Field label="Message" hint="{name} becomes their first name (or &quot;there&quot;), {trades} the number of trades they've logged. Leave a blank line between paragraphs.">
            <Textarea rows={10} value={body} maxLength={5000} onChange={(e) => edit(setBody)(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => void call("preview")} disabled={!!busy || !subject.trim() || !body.trim()}>{busy === "preview" ? "Checking…" : "Preview"}</Button>
            <Button size="sm" variant="secondary" onClick={() => void call("test")} disabled={!!busy || !preview?.mailReady}>{busy === "test" ? "Sending…" : "Send test to me"}</Button>
            <Button size="sm" variant="primary" onClick={() => void call("send")} disabled={!!busy || !preview?.mailReady || !preview.count}>{busy === "send" ? "Sending…" : preview ? `Send to ${preview.count} ${preview.count === 1 ? "person" : "people"}` : "Send"}</Button>
          </div>
          {msg && <p className={cx("text-[12.5px]", msg.ok ? "text-pos" : "text-neg")}>{msg.text}</p>}
        </div>
        <div className="rounded-xl border border-border-soft bg-card-2 p-4 text-[13px]">
          {preview ? (
            <>
              <p className="text-muted">Goes to <span className="font-medium text-text">{n(preview.count)}</span> {preview.count === 1 ? "person" : "people"} from {preview.from}. {n(preview.withName)} have a name on file. Left out: {n(preview.optedOut)} who stopped these emails, {n(preview.unconfirmed)} with an unconfirmed address.</p>
              {!preview.mailReady && <p className="mt-2 text-neg">Sending isn&apos;t set up yet. Add GMAIL_APP_PASSWORD in Vercel (Sensitive on), then redeploy.</p>}
              <p className="mt-4 text-[11.5px] uppercase tracking-wide text-muted">What {preview.sample.to} would get</p>
              <p className="mt-1.5 font-semibold text-text">{preview.sample.subject}</p>
              <p className="mt-2 whitespace-pre-wrap leading-relaxed text-text-2">{preview.sample.text}</p>
            </>
          ) : <p className="text-muted">Press Preview to see how many people this reaches and exactly what one of them would get. Preview again after any change before you send.</p>}
        </div>
      </div>
    </Card>
  );
}

/** Registers the /ledgr slash commands with Discord, and shows the bot's invite link. */
function DiscordCard() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string; invite?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const register = async () => {
    setBusy(true);
    const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
    const res = await fetch("/api/discord/register", { method: "POST", headers: { Authorization: `Bearer ${token ?? ""}` } }).catch(() => null);
    const j = res ? await res.json().catch(() => ({})) : {};
    setMsg(res?.ok ? { ok: true, text: "Commands registered. They can take a minute to show in Discord.", invite: j.invite } : { ok: false, text: j.error ?? "Couldn't reach the server." });
    setBusy(false);
  };
  return (
    <Card>
      <SectionTitle title="Discord bot" sub="/ledgr commands in your server" />
      <Button size="sm" onClick={() => void register()} disabled={busy}>{busy ? "Registering…" : "Register commands"}</Button>
      {msg && <p className={cx("mt-3 text-[12.5px]", msg.ok ? "text-pos" : "text-neg")}>{msg.text}</p>}
      {msg?.invite && <a href={msg.invite} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[12.5px] font-medium text-text underline">Add the bot to a server →</a>}
    </Card>
  );
}

function Tile({ label, value, hint, big }: { label: string; value: string; hint?: string; big?: boolean }) {
  return (
    <Card className={cx(big && "border-text-2/30")}>
      <p className="text-[12.5px] text-muted">{label}</p>
      <p className="num mt-2 text-[30px] font-semibold leading-none text-text">{value}</p>
      {hint && <p className="mt-2 text-[12px] text-text-2">{hint}</p>}
    </Card>
  );
}
