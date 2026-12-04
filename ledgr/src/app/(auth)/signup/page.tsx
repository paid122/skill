"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthButton, AuthError, AuthField, Divider, GoogleButton, NotConfigured } from "@/components/site/AuthBits";
import { authMessage, supabase, supabaseConfigured } from "@/lib/supabase";

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // After sign-up, keep trying to log in here (password stays in this tab's memory only), so confirming
  // the email on another device, e.g. a phone, logs this device in too. Checks every 15s and the moment
  // the person comes back to this tab; stops after 30 minutes.
  useEffect(() => {
    if (!sent) return;
    const sb = supabase();
    if (!sb) return;
    let stop = false, busyTry = false;
    const started = Date.now();
    const attempt = async () => {
      if (stop || busyTry || Date.now() - started > 30 * 60_000) return;
      busyTry = true;
      const { data } = await sb.auth.signInWithPassword({ email: email.trim(), password }).catch(() => ({ data: { session: null } }));
      busyTry = false;
      if (data.session && !stop) { stop = true; router.replace("/dashboard"); }
    };
    const timer = setInterval(attempt, 15_000);
    const onBack = () => { if (document.visibilityState === "visible") attempt(); };
    window.addEventListener("focus", onBack);
    document.addEventListener("visibilitychange", onBack);
    return () => { stop = true; clearInterval(timer); window.removeEventListener("focus", onBack); document.removeEventListener("visibilitychange", onBack); };
  }, [sent, email, password, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!supabaseConfigured) return setError("Accounts aren't connected yet — see the note above.");
    if (password.length < 8) return setError("Use a password of at least 8 characters.");
    if (!agree) return setError("Please accept the terms and privacy policy to continue.");
    setBusy(true);
    const { data, error: err } = await supabase()!.auth.signUp({ email: email.trim(), password, options: { data: { display_name: name.trim().slice(0, 40) }, emailRedirectTo: `${window.location.origin}/auth/callback` } });
    setBusy(false);
    if (err) return setError(authMessage(err));
    if (data.session) router.push("/dashboard");
    else setSent(true);
  };

  if (sent) {
    return (
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight">Check your inbox</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-ink/60">We sent a confirmation link to <span className="text-ink">{email}</span>. Open it on any device, like your phone. Keep this page open and it will log you in here automatically.</p>
        <p className="mt-3 rounded-xl border border-ink/15 bg-ink/[0.03] px-3.5 py-2.5 text-[13.5px] text-ink/70">Not there after a minute? Check your <span className="font-medium text-ink">Spam</span> or <span className="font-medium text-ink">Promotions</span> folder, and mark it “Not spam” so future emails arrive normally.</p>
        <Link href="/login" className="mt-8 inline-block text-[14px] text-ink underline-offset-4 hover:underline">Back to log in</Link>
      </div>
    );
  }

  return (
    <div>
      <NotConfigured />
      <h1 className="text-[32px] font-semibold tracking-[-0.03em]">Create your account</h1>
      <p className="mt-2 text-[15px] text-ink/55">Free. Back up your journal and use it anywhere.</p>
      <div className="mt-8"><GoogleButton label="Continue with Google" /></div>
      <Divider />
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <AuthField label="Name" name="name" autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="What should Ledgr call you?" />
        <AuthField label="Email" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <AuthField label="Password" name="password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} hint="At least 8 characters." />
        <label className="flex items-start gap-3 text-[13px] text-ink/60">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4 accent-ink" />
          <span>I agree to the <Link href="/terms" className="text-ink underline-offset-2 hover:underline">terms</Link> and <Link href="/privacy" className="text-ink underline-offset-2 hover:underline">privacy policy</Link>.</span>
        </label>
        <AuthError message={error} />
        <AuthButton type="submit" busy={busy}>Create account</AuthButton>
      </form>
      <p className="mt-8 text-[14px] text-ink/55">Already have an account? <Link href="/login" className="text-ink underline-offset-4 hover:underline">Log in</Link></p>
      <p className="mt-3 text-[13px] text-ink/40"><Link href="/dashboard" className="hover:text-ink/70">Continue without an account</Link></p>
    </div>
  );
}
