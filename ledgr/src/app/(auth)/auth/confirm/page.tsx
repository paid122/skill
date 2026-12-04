"use client";
import type { EmailOtpType } from "@supabase/supabase-js";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { NotConfigured } from "@/components/site/AuthBits";
import { supabase, supabaseConfigured } from "@/lib/supabase";

const TYPES: EmailOtpType[] = ["email", "signup", "invite", "magiclink", "recovery", "email_change"];

/**
 * Landing point for every LEDGR auth email (the templates link to /auth/confirm?token_hash=…&type=…).
 * Unlike the code flow, this works in any browser or device, e.g. a link opened inside the Gmail or Mail app.
 */
export default function AuthConfirmPage() {
  const router = useRouter();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const p = new URLSearchParams(window.location.search);
    const token_hash = p.get("token_hash") ?? "", type = p.get("type") as EmailOtpType | null;
    const sb = supabase();
    if (!sb) return;
    if (!token_hash || !type || !TYPES.includes(type)) { setError("This link is incomplete. Open the newest email from LEDGR and tap the button again."); return; }
    sb.auth.verifyOtp({ token_hash, type }).then(({ error: err }) => {
      if (err) {
        const m = err.message.toLowerCase();
        setError(m.includes("expired") || m.includes("invalid") ? "This link has already been used or has expired. If you've confirmed your email already, just log in." : err.message);
        return;
      }
      if (type === "recovery") return router.replace("/reset-password");
      if (type === "email_change") { setDone("Your new email is confirmed."); return; }
      router.replace("/dashboard");
    });
  }, [router]);

  if (!supabaseConfigured) return <NotConfigured />;
  if (error) return (
    <div>
      <h1 className="text-[28px] font-semibold">Link didn&apos;t work</h1>
      <p className="mt-3 text-ink/60">{error}</p>
      <Link href="/login" className="mt-6 inline-block text-ink underline">Go to log in</Link>
    </div>
  );
  if (done) return (
    <div>
      <h1 className="text-[28px] font-semibold">{done}</h1>
      <Link href="/dashboard" className="mt-6 inline-block text-ink underline">Open LEDGR</Link>
    </div>
  );
  return <p className="text-ink/60">Confirming…</p>;
}
