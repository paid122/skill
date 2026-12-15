"use client";
import { ArrowRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { CtaLink } from "@/components/site/CtaLink";

const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const FRAMES = 91;
const src = (i: number) => `/site/fly/f${String(i).padStart(3, "0")}.webp`;

/**
 * The hero. A filmed camera move, from a dark study through its window and out onto the
 * snow, is played by scrolling: the clip is stored as still frames and the frame for the
 * current scroll position is painted on a canvas. Then the dashboard glides in.
 * Scroll sets a target and an animation loop eases toward it.
 */
export function FlyThrough() {
  const ref = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const l1 = useRef<HTMLSpanElement>(null);
  const l2 = useRef<HTMLSpanElement>(null);
  const intro = useRef<HTMLDivElement>(null);
  const craft = useRef<HTMLDivElement>(null);
  const t1 = useRef<HTMLParagraphElement>(null);
  const t2 = useRef<HTMLParagraphElement>(null);
  const note = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = ref.current, cv = canvas.current;
    if (!el || !cv) return;
    const ctx = cv.getContext("2d");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let target = 0, current = -1, raf = 0, drawn = -1, alive = true;

    // Load the frames in order; until one arrives the nearest earlier frame is shown.
    const imgs: (HTMLImageElement | null)[] = Array(FRAMES).fill(null);
    const load = (i: number) => {
      if (!alive || i >= FRAMES) return;
      const im = new Image();
      im.decoding = "async";
      im.onload = () => { imgs[i] = im; if (drawn < 0 || i === wanted()) { drawn = -1; draw(wanted()); } };
      im.src = src(i);
      window.setTimeout(() => load(i + 4), 0);
    };
    const wanted = () => Math.round(clamp01((Math.max(current, 0) - 0.02) / 0.56) * (FRAMES - 1));
    const size = () => {
      const r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); drawn = -1;
    };
    const draw = (i: number) => {
      if (!ctx) return;
      let k = i;
      while (k > 0 && !imgs[k]) k--;
      const im = imgs[k];
      if (!im || k === drawn) return;
      // cover the canvas, keeping the window (a little right of centre in the clip) in the middle
      const s = Math.max(cv.width / im.naturalWidth, cv.height / im.naturalHeight);
      const w = im.naturalWidth * s, h = im.naturalHeight * s;
      ctx.drawImage(im, (cv.width - w) * 0.52, (cv.height - h) * 0.5, w, h);
      drawn = k;
    };

    const read = () => {
      const r = el.getBoundingClientRect();
      target = clamp01(-r.top / Math.max(1, r.height - window.innerHeight));
    };
    const paint = (p: number) => {
      draw(wanted());
      const out = smooth(clamp01((p - 0.02) / 0.14));
      if (l1.current) { l1.current.style.opacity = (1 - out).toFixed(3); l1.current.style.transform = `translate3d(${(-out * 9).toFixed(2)}vw, ${(-out * 5).toFixed(2)}vh, 0)`; }
      if (l2.current) { l2.current.style.opacity = (1 - out).toFixed(3); l2.current.style.transform = `translate3d(${(out * 9).toFixed(2)}vw, ${(out * 5).toFixed(2)}vh, 0)`; }
      if (intro.current) { intro.current.style.opacity = (1 - out).toFixed(3); intro.current.style.pointerEvents = out > 0.5 ? "none" : "auto"; }
      if (shade.current) shade.current.style.opacity = (1 - out).toFixed(3);

      const c = smooth(clamp01((p - 0.62) / 0.3));
      if (craft.current) {
        craft.current.style.opacity = clamp01(c * 9).toFixed(3);
        craft.current.style.transform = `perspective(1800px) translate3d(${((1 - c) * 70).toFixed(2)}vw, ${((1 - c) * 18).toFixed(2)}vh, 0) rotateY(${(-30 + c * 16).toFixed(2)}deg) rotateX(${(12 - c * 7).toFixed(2)}deg) rotateZ(${((1 - c) * 5).toFixed(2)}deg) scale(${(0.62 + 0.38 * c).toFixed(4)})`;
      }
      const a1 = smooth(clamp01((p - 0.56) / 0.1)), a2 = smooth(clamp01((p - 0.72) / 0.1));
      if (t1.current) { t1.current.style.opacity = a1.toFixed(3); t1.current.style.transform = `translate3d(0, ${((1 - a1) * 28).toFixed(1)}px, 0)`; }
      if (t2.current) { t2.current.style.opacity = a2.toFixed(3); t2.current.style.transform = `translate3d(0, ${((1 - a2) * 28).toFixed(1)}px, 0)`; }
      if (note.current) note.current.style.opacity = smooth(clamp01((p - 0.86) / 0.1)).toFixed(3);
    };
    const tick = () => {
      const next = reduce ? target : current < 0 ? target : current + (target - current) * 0.1;
      if (Math.abs(next - current) > 0.0002) { current = next; paint(current); raf = requestAnimationFrame(tick); }
      else { current = target; paint(current); raf = 0; }
    };
    const onScroll = () => { read(); if (!raf) raf = requestAnimationFrame(tick); };
    const onResize = () => { size(); onScroll(); };
    size(); read(); current = target; paint(current);
    for (let k = 0; k < 4; k++) load(k);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => { alive = false; window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onResize); cancelAnimationFrame(raf); };
  }, []);

  const caps = "block font-medium uppercase leading-[0.92] tracking-[0.01em] will-change-transform";
  return (
    <section ref={ref} className="relative h-[420vh]">
      <div className="sticky top-0 h-[100svh] bg-paper">
        <div className="absolute inset-x-0 bottom-0 top-16 overflow-hidden bg-[#07080b] text-white">
          {/* the flight: first frame as a plain image so there is something before the script runs */}
          <img src={src(0)} alt="" width={1274} height={722} className="absolute inset-0 h-full w-full object-cover object-[52%_50%]" />
          <canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />
          <div ref={shade} aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(4,5,8,0.55)_0%,rgba(4,5,8,0)_26%,rgba(4,5,8,0)_52%,rgba(4,5,8,0.82)_100%)]" />

          {/* the dashboard glides in once you are outside */}
          <div className="pointer-events-none absolute inset-0 grid place-items-center px-4 pt-10 sm:justify-items-end sm:px-[5vw]">
            <div ref={craft} className="w-full max-w-[min(760px,100svh)] will-change-transform sm:w-[52vw]" style={{ opacity: 0 }}>
              <div className="float-y overflow-hidden rounded-[18px] border border-white/15 bg-[#0b0b0b] shadow-[0_60px_120px_-30px_rgba(0,0,0,0.7)]">
                <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                  <span className="mx-auto rounded-md bg-white/[0.06] px-8 py-0.5 text-[11px] text-white/45">ledgrjournal.app/dashboard</span>
                </div>
                <img src="/site/dashboard.png" alt="The LEDGR dashboard with simulated sample records" width={1440} height={900} className="block h-auto w-full" />
              </div>
            </div>
          </div>
          <p ref={t1} aria-hidden className={`scene-text ${caps} pointer-events-none absolute left-[5vw] top-[7svh] text-[11vw] sm:top-[9svh] sm:text-[5.6vw]`} style={{ opacity: 0 }}>Every trade,</p>
          <p ref={t2} aria-hidden className={`scene-text ${caps} pointer-events-none absolute left-[5vw] top-[15svh] text-[11vw] sm:top-[calc(9svh+5.6vw)] sm:text-[5.6vw]`} style={{ opacity: 0 }}>on the record.</p>
          <p ref={note} className="pointer-events-none absolute inset-x-0 bottom-[3svh] text-center text-[11.5px] text-white/70" style={{ opacity: 0 }}>The real dashboard, shown with simulated sample records</p>

          {/* headline, split across the room */}
          <h1 className="pointer-events-none absolute inset-0">
            <span ref={l1} className={`scene-text ${caps} absolute left-[5vw] top-[4svh] text-[10.5vw] sm:top-[5svh] sm:text-[6.4vw]`}>Discipline</span>
            <span ref={l2} className={`scene-text ${caps} absolute right-[5vw] top-[11svh] text-right text-[10.5vw] sm:top-[64svh] sm:text-[6.4vw]`}>over impulse.</span>
          </h1>
          <div ref={intro} className="absolute inset-x-[5vw] bottom-[15svh] sm:bottom-[9svh] sm:right-auto sm:max-w-[23rem]">
            <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-white/60">Your record, at a glance</p>
            <p className="mt-3 text-[14.5px] leading-relaxed text-white/80">LEDGR is the free trading journal for the decisions, habits and discipline behind your results, with an AI coach that reads it.</p>
          </div>

          <div className="absolute inset-x-0 bottom-[4.5svh] flex justify-center">
            <CtaLink className="group inline-flex h-[46px] items-center gap-2 rounded-full bg-white px-6 text-[12px] font-medium uppercase tracking-[0.2em] text-black shadow-[0_14px_30px_-12px_rgba(0,0,0,0.5)] transition-transform hover:scale-[1.03]">Start your journal<ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /></CtaLink>
          </div>
        </div>
      </div>
    </section>
  );
}
