import type { Metadata } from "next";
import Link from "next/link";
import { display } from "@/components/site/displayFont";

export const metadata: Metadata = { title: "Stop LEDGR emails", robots: { index: false, follow: false } };

/** Where the "Stop these emails" link in LEDGR's announcement emails lands. The button posts to /api/unsubscribe. */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ u?: string; t?: string; done?: string; failed?: string }> }) {
  const q = await searchParams;
  const ready = !!q.u && !!q.t && !q.done && !q.failed;
  return (
    <section className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center px-6 pb-24 pt-40 text-center">
      <h1 className={`${display.className} text-[44px] font-black leading-[1] sm:text-[60px]`}>{q.done ? "You're off the list." : q.failed ? "That link didn't work." : "Stop LEDGR emails?"}</h1>
      <p className="mt-6 text-[16px] leading-relaxed text-ink/60">
        {q.done ? "You won't get announcement emails from LEDGR any more. Emails you ask for, like a password reset, still arrive."
          : q.failed ? "The link may be incomplete. Open it again from the email, or write to us and we'll take you off by hand."
          : "You'll stop getting announcement emails from LEDGR. Your account and your journal stay exactly as they are."}
      </p>
      {ready && (
        <form method="post" action={`/api/unsubscribe?u=${encodeURIComponent(q.u!)}&t=${encodeURIComponent(q.t!)}`} className="mt-9">
          <button type="submit" className="inline-flex h-[50px] items-center rounded-full bg-ink px-8 text-[15px] font-medium text-paper transition-transform hover:scale-[1.03]">Stop these emails</button>
        </form>
      )}
      <Link href="/" className="mt-8 text-[14px] text-ink/50 underline underline-offset-4">Back to LEDGR</Link>
    </section>
  );
}
