"use client";
import { ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { CtaLink } from "@/components/site/CtaLink";

/**
 * Phones only: a slim "start free" bar that slides up once the visitor is past the opening film,
 * and steps aside near the end of the page, where the closing sign-up and the footer take over.
 */
export function MobileCta() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => {
      const hero = document.querySelector<HTMLElement>("[data-hero]");
      const heroEnd = hero ? hero.offsetTop + hero.offsetHeight - window.innerHeight * 0.4 : window.innerHeight * 2;
      const y = window.scrollY;
      const nearEnd = y + window.innerHeight * 2.3 > document.documentElement.scrollHeight;
      setOn(y > heroEnd && !nearEnd);
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => { window.removeEventListener("scroll", read); window.removeEventListener("resize", read); };
  }, []);
  return (
    <div inert={!on} className={`fixed inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))] z-[60] transition-[transform,opacity] duration-500 ease-[cubic-bezier(.16,1,.3,1)] sm:hidden ${on ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-[140%] opacity-0"}`}>
      <div className="flex items-center gap-3 rounded-full border border-white/12 bg-black/85 p-1.5 pl-5 text-white shadow-[0_18px_50px_-12px_rgba(0,0,0,.65)] backdrop-blur-xl">
        <p className="min-w-0 flex-1 truncate text-[13.5px] leading-tight"><span className="font-semibold tracking-[0.14em]">LEDGR</span> <span className="text-white/55">· free trading journal</span></p>
        <CtaLink className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-[14px] font-medium text-black active:scale-[0.97]">Start free <ArrowRight size={15} /></CtaLink>
      </div>
    </div>
  );
}
