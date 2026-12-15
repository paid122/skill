"use client";
import { ArrowRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { Landscape } from "@/components/site/Cinematic";
import { CtaLink } from "@/components/site/CtaLink";

const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * The hero. The page opens on a wall with an oval window; scrolling flies through the
 * window into the landscape, then the dashboard glides in. Scroll sets a target and an
 * animation loop eases toward it; styles are written straight to the DOM.
 */
export function FlyThrough() {
  const ref = useRef<HTMLElement>(null);
  const wall = useRef<HTMLDivElement>(null);
  const rim = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const l1 = useRef<HTMLSpanElement>(null);
  const l2 = useRef<HTMLSpanElement>(null);
  const intro = useRef<HTMLDivElement>(null);
  const craft = useRef<HTMLDivElement>(null);
  const t1 = useRef<HTMLParagraphElement>(null);
  const t2 = useRef<HTMLParagraphElement>(null);
  const note = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let target = 0, current = -1, raf = 0;

    const read = () => {
      const r = el.getBoundingClientRect();
      target = clamp01(-r.top / Math.max(1, r.height - window.innerHeight));
    };
    const paint = (p: number) => {
      const w = window.innerWidth, h = window.innerHeight, small = w < 640;
      const a = small ? w * 0.4 : Math.min(w * 0.24, 400);
      const b = a * (small ? 0.82 : 0.64);
      const cy = h * (small ? 0.43 : 0.47);
      const full = Math.sqrt((w / 2 / a) ** 2 + (Math.max(cy, h - cy) / b) ** 2) * 1.05;
      const g = smooth(clamp01((p - 0.04) / 0.42));
      const s = 1 + (full - 1) * g * g;
      const rx = a * s, ry = b * s;

      if (wall.current) {
        const m = `radial-gradient(ellipse ${rx.toFixed(1)}px ${ry.toFixed(1)}px at 50% ${cy.toFixed(1)}px, transparent calc(100% - 1.5px), #000 100%)`;
        wall.current.style.maskImage = m;
        wall.current.style.setProperty("-webkit-mask-image", m);
        wall.current.style.visibility = g >= 1 ? "hidden" : "visible";
      }
      if (rim.current) {
        rim.current.style.width = `${(rx * 2).toFixed(1)}px`;
        rim.current.style.height = `${(ry * 2).toFixed(1)}px`;
        rim.current.style.top = `${cy.toFixed(1)}px`;
        rim.current.style.setProperty("--rim", `${(10 * s).toFixed(1)}px`);
        rim.current.style.opacity = (1 - clamp01((g - 0.8) / 0.2)).toFixed(3);
      }
      if (view.current) view.current.style.transform = `scale(${(1.22 - 0.22 * g).toFixed(4)})`;

      const out = smooth(clamp01((p - 0.02) / 0.16));
      if (l1.current) { l1.current.style.opacity = (1 - out).toFixed(3); l1.current.style.transform = `translate3d(${(-out * 9).toFixed(2)}vw, ${(-out * 5).toFixed(2)}vh, 0)`; }
      if (l2.current) { l2.current.style.opacity = (1 - out).toFixed(3); l2.current.style.transform = `translate3d(${(out * 9).toFixed(2)}vw, ${(out * 5).toFixed(2)}vh, 0)`; }
      if (intro.current) { intro.current.style.opacity = (1 - out).toFixed(3); intro.current.style.pointerEvents = out > 0.5 ? "none" : "auto"; }

      const c = smooth(clamp01((p - 0.5) / 0.36));
      el.style.setProperty("--p", c.toFixed(4));
      if (craft.current) {
        craft.current.style.opacity = clamp01(c * 9).toFixed(3);
        craft.current.style.transform = `perspective(1800px) translate3d(${((1 - c) * 78).toFixed(2)}vw, ${((1 - c) * 20).toFixed(2)}vh, 0) rotateY(${(-28 + c * 16).toFixed(2)}deg) rotateX(${(12 - c * 7).toFixed(2)}deg) rotateZ(${((1 - c) * 5).toFixed(2)}deg) scale(${(0.62 + 0.38 * c).toFixed(4)})`;
      }
      const a1 = smooth(clamp01((p - 0.42) / 0.1)), a2 = smooth(clamp01((p - 0.64) / 0.1));
      if (t1.current) { t1.current.style.opacity = a1.toFixed(3); t1.current.style.transform = `translate3d(0, ${((1 - a1) * 28).toFixed(1)}px, 0)`; }
      if (t2.current) { t2.current.style.opacity = a2.toFixed(3); t2.current.style.transform = `translate3d(0, ${((1 - a2) * 28).toFixed(1)}px, 0)`; }
      if (note.current) note.current.style.opacity = smooth(clamp01((p - 0.82) / 0.1)).toFixed(3);
    };
    const tick = () => {
      const next = reduce ? target : current < 0 ? target : current + (target - current) * 0.1;
      if (Math.abs(next - current) > 0.0002) { current = next; paint(current); raf = requestAnimationFrame(tick); }
      else { current = target; paint(current); raf = 0; }
    };
    const onScroll = () => { read(); if (!raf) raf = requestAnimationFrame(tick); };
    read(); current = target; paint(current);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); cancelAnimationFrame(raf); };
  }, []);

  const caps = "block font-medium uppercase leading-[0.92] tracking-[0.01em] will-change-transform";
  return (
    <section ref={ref} className="relative h-[340vh]">
      <div className="sticky top-0 h-[100svh] overflow-hidden bg-paper">
        {/* what is outside the window */}
        <div ref={view} className="absolute inset-0 origin-[50%_47%] will-change-transform" style={{ transform: "scale(1.22)" }}>
          <Landscape walker={false} />
        </div>

        {/* the dashboard glides in once you are through */}
        <div className="pointer-events-none absolute inset-0 grid place-items-center px-4 pt-10 sm:px-10">
          <div ref={craft} className="w-full max-w-[min(840px,112svh)] will-change-transform" style={{ opacity: 0 }}>
            <div className="float-y overflow-hidden rounded-[18px] border border-white/15 bg-[#0b0b0b] shadow-[0_60px_120px_-30px_rgba(0,0,0,0.6)]">
              <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="mx-auto rounded-md bg-white/[0.06] px-8 py-0.5 text-[11px] text-white/45">ledgrjournal.app/dashboard</span>
              </div>
              <img src="/site/dashboard.png" alt="The LEDGR dashboard with simulated sample records" width={1440} height={900} className="block h-auto w-full" />
            </div>
          </div>
        </div>
        <p ref={t1} aria-hidden className={`scene-text ${caps} pointer-events-none absolute left-[5vw] top-[15svh] text-[11vw] text-white sm:top-[14svh] sm:text-[6.6vw]`} style={{ opacity: 0 }}>Every trade,</p>
        <p ref={t2} aria-hidden className={`scene-text ${caps} pointer-events-none absolute bottom-[33svh] right-[5vw] text-right text-[11vw] text-white sm:bottom-[24svh] sm:text-[6.6vw]`} style={{ opacity: 0 }}>on the record.</p>
        <p ref={note} className="pointer-events-none absolute inset-x-0 bottom-[3svh] text-center text-[11.5px] text-white/70" style={{ opacity: 0 }}>The real dashboard, shown with simulated sample records</p>

        {/* the wall, with the window cut out of it */}
        <div ref={wall} aria-hidden className="absolute inset-0 bg-paper">
          <div className="dot-grid dot-fade absolute inset-0 opacity-70" />
        </div>
        <div ref={rim} aria-hidden className="fly-rim pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[50%]" />

        {/* headline, split across the window */}
        <h1 className="pointer-events-none absolute inset-0 text-ink">
          <span ref={l1} className={`${caps} absolute left-[5vw] top-[15svh] text-[10.5vw] sm:top-[17svh] sm:text-[7.4vw]`}>Discipline</span>
          <span ref={l2} className={`${caps} absolute right-[5vw] top-[60svh] text-right text-[10.5vw] sm:top-[55svh] sm:text-[7.4vw]`}>over impulse.</span>
        </h1>
        <div ref={intro} className="absolute inset-x-[5vw] bottom-[15svh] sm:bottom-[9svh] sm:right-auto sm:max-w-[23rem]">
          <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-ink/55">Your record, at a glance</p>
          <p className="mt-3 text-[14.5px] leading-relaxed text-ink/65">LEDGR is the free trading journal for the decisions, habits and discipline behind your results, with an AI coach that reads it.</p>
        </div>

        <div className="absolute inset-x-0 bottom-[4.5svh] flex justify-center">
          <CtaLink className="group inline-flex h-[46px] items-center gap-2 rounded-full bg-ink px-6 text-[12px] font-medium uppercase tracking-[0.2em] text-paper shadow-[0_14px_30px_-12px_rgba(0,0,0,0.5)] transition-transform hover:scale-[1.03]">Start your journal<ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /></CtaLink>
        </div>
      </div>
    </section>
  );
}
