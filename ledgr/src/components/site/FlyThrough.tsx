"use client";
import { ArrowRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { CtaLink } from "@/components/site/CtaLink";
import { display } from "@/components/site/displayFont";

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
  const mid = useRef<HTMLParagraphElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const fade = useRef<HTMLDivElement>(null);
  const cta = useRef<HTMLDivElement>(null);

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

      // one line while you are in the air
      const m = smooth(clamp01((p - 0.2) / 0.07)) * (1 - smooth(clamp01((p - 0.4) / 0.07)));
      if (mid.current) { mid.current.style.opacity = m.toFixed(3); mid.current.style.transform = `translate3d(0, ${((0.31 - p) * 90).toFixed(1)}px, 0)`; }

      // the dashboard lifts off the snow and stands up
      const c = smooth(clamp01((p - 0.62) / 0.26));
      if (craft.current) {
        craft.current.style.opacity = clamp01(c * 5).toFixed(3);
        craft.current.style.transform = `perspective(1500px) translate3d(0, ${((1 - c) * 38).toFixed(2)}vh, 0) rotateX(${(64 - c * 62).toFixed(2)}deg) rotateY(${(-c * 4).toFixed(2)}deg) scale(${(0.72 + 0.28 * c).toFixed(4)})`;
      }
      if (ground.current) { ground.current.style.opacity = (c * 0.55).toFixed(3); ground.current.style.transform = `scale(${(1.25 - 0.25 * c).toFixed(3)}, 1)`; }
      const a1 = smooth(clamp01((p - 0.56) / 0.1)), a2 = smooth(clamp01((p - 0.7) / 0.1));
      if (t1.current) { t1.current.style.opacity = a1.toFixed(3); t1.current.style.transform = `translate3d(0, ${((1 - a1) * 28).toFixed(1)}px, 0)`; }
      if (t2.current) { t2.current.style.opacity = a2.toFixed(3); t2.current.style.transform = `translate3d(0, ${((1 - a2) * 28).toFixed(1)}px, 0)`; }

      // the last stretch melts into the page
      const e = smooth(clamp01((p - 0.92) / 0.08));
      if (note.current) note.current.style.opacity = (smooth(clamp01((p - 0.84) / 0.06)) * (1 - e)).toFixed(3);
      if (fade.current) fade.current.style.opacity = e.toFixed(3);
      if (cta.current) { cta.current.style.opacity = (1 - e).toFixed(3); cta.current.style.pointerEvents = e > 0.5 ? "none" : "auto"; }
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

  const caps = `${display.className} block font-medium uppercase leading-[1] tracking-[-0.045em] will-change-transform`;
  return (
    <section ref={ref} data-dark-scene className="relative h-[440vh] bg-[#05070c]">
      <div className="sticky top-0 h-[100svh] bg-[#05070c]">
        <div className="absolute inset-0 overflow-hidden bg-[#05070c] text-white">
          {/* the flight: first frame as a plain image so there is something before the script runs */}
          <img src={src(0)} alt="" width={1274} height={722} className="absolute inset-0 h-full w-full object-cover object-[52%_50%]" />
          <canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />
          {/* fine grain and a soft vignette, so the footage reads as film */}
          <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.16] mix-blend-overlay" style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0.55 0'/%3E%3C/filter%3E%3Crect width='220' height='220' filter='url(%23n)'/%3E%3C/svg%3E\")" }} />
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_45%,rgba(0,0,0,0)_55%,rgba(2,3,6,0.6)_100%)]" />
          <div ref={shade} aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(4,5,8,0.7)_0%,rgba(4,5,8,0.1)_30%,rgba(4,5,8,0)_52%,rgba(4,5,8,0.82)_100%)]" />

          {/* the dashboard lifts off the snow once you are outside */}
          <div className="pointer-events-none absolute inset-0 grid place-items-center px-4 pt-[14svh] sm:justify-items-end sm:px-[4vw] sm:pt-[10svh]">
            <div className="relative w-full max-w-[min(940px,118svh)] sm:w-[58vw]">
              <div ref={craft} className="origin-[50%_100%] will-change-transform" style={{ opacity: 0 }}>
                <div className="relative overflow-hidden rounded-[16px] border border-white/30 bg-[#0b0b0b] shadow-[0_0_0_1px_rgba(255,255,255,0.06),0_0_140px_-10px_rgba(150,185,240,0.38),0_60px_120px_-30px_rgba(0,0,0,0.85)]">
                  <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                    <span className="mx-auto rounded-md bg-white/[0.06] px-8 py-0.5 text-[11px] text-white/45">ledgrjournal.app/dashboard</span>
                  </div>
                  <img src="/site/dashboard.png" alt="The LEDGR dashboard with simulated sample records" width={1440} height={900} className="block h-auto w-full" />
                  {/* cold light from the scene falling across the glass */}
                  <div aria-hidden className="absolute inset-0 bg-[linear-gradient(160deg,rgba(170,195,230,0.12)_0%,rgba(170,195,230,0)_34%)]" />
                </div>
              </div>
              {/* its shadow on the snow */}
              <div ref={ground} aria-hidden className="absolute inset-x-[4%] top-[calc(100%+6px)] h-[7%] rounded-[50%] bg-[radial-gradient(closest-side,rgba(2,4,8,0.9),rgba(2,4,8,0))]" style={{ opacity: 0 }} />
            </div>
          </div>
          <p ref={t1} aria-hidden className={`scene-text ${caps} pointer-events-none absolute left-[5vw] top-[calc(64px+3svh)] text-[8.2vw] sm:top-[calc(64px+7svh)] sm:text-[3.3vw]`} style={{ opacity: 0 }}>Every trade,</p>
          <p ref={t2} aria-hidden className={`scene-text ${caps} pointer-events-none absolute left-[5vw] top-[calc(64px+3svh+9.4vw)] text-[8.2vw] sm:top-[calc(64px+7svh+3.8vw)] sm:text-[3.3vw]`} style={{ opacity: 0 }}>on the record.</p>
          <p ref={mid} aria-hidden className={`scene-text ${display.className} pointer-events-none absolute inset-x-[6vw] bottom-[17svh] text-center text-[4.4vw] font-normal uppercase tracking-[-0.03em] text-white/90 sm:text-[1.7vw]`} style={{ opacity: 0 }}>Step outside the noise.</p>
          <p ref={note} className="pointer-events-none absolute inset-x-0 bottom-[3svh] text-center text-[11.5px] text-white/70" style={{ opacity: 0 }}>The real dashboard, shown with simulated sample records</p>

          {/* headline, split across the room */}
          <h1 className="pointer-events-none absolute inset-0">
            <span ref={l1} className={`scene-text ${caps} absolute left-[5vw] top-[calc(64px+3svh)] text-[9.6vw] sm:top-[calc(64px+4svh)] sm:text-[6.1vw]`}>Discipline</span>
            <span ref={l2} className={`scene-text ${caps} absolute right-[5vw] top-[calc(64px+3svh+10.8vw)] text-right text-[9.6vw] sm:top-[64svh] sm:text-[6.1vw]`}>over impulse.</span>
          </h1>
          <div ref={intro} className="absolute inset-x-[5vw] bottom-[15svh] sm:bottom-[5svh] sm:right-auto sm:max-w-[21rem]">
            <p className="text-[14.5px] leading-relaxed text-white/80">LEDGR is the free trading journal for the decisions, habits and discipline behind your results, with an AI coach that reads it.</p>
          </div>

          {/* melts into the page at the end */}
          <div ref={fade} aria-hidden className="pointer-events-none absolute inset-0 bg-[#05070c]" style={{ opacity: 0 }} />

          <div ref={cta} className="absolute inset-x-0 bottom-[4.5svh] flex justify-center">
            <CtaLink className="group inline-flex h-[46px] items-center gap-2 rounded-full bg-white px-6 text-[12px] font-medium uppercase tracking-[0.2em] text-black shadow-[0_14px_30px_-12px_rgba(0,0,0,0.5)] transition-transform hover:scale-[1.03]">Start your journal<ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /></CtaLink>
          </div>
        </div>
      </div>
    </section>
  );
}
