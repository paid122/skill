"use client";
import { ArrowRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { CtaLink } from "@/components/site/CtaLink";
import { display } from "@/components/site/displayFont";

const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const FRAMES = 179;
const PUSH = 121; // first frame of the push into the page
const src = (i: number) => `/site/fly/f${String(i).padStart(3, "0")}.webp`;

/**
 * The hero. A filmed product shot is played by scrolling: a closed black journal opens,
 * its blank page fills the screen, and the page becomes the dashboard. The film is stored
 * as still frames and the frame for the current scroll position is painted on a canvas.
 * Scroll sets a target and an animation loop eases toward it.
 */
export function FlyThrough() {
  const ref = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const l1 = useRef<HTMLSpanElement>(null);
  const l2 = useRef<HTMLSpanElement>(null);
  const intro = useRef<HTMLParagraphElement>(null);
  const mid = useRef<HTMLParagraphElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const shot = useRef<HTMLDivElement>(null);
  const t1 = useRef<HTMLParagraphElement>(null);
  const note = useRef<HTMLParagraphElement>(null);
  const cta = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current, cv = canvas.current;
    if (!el || !cv) return;
    const ctx = cv.getContext("2d");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let target = 0, current = -1, raf = 0, drawn = -1, alive = true;

    // Load the frames in four interleaved runs; until one arrives the nearest earlier frame is shown.
    const imgs: (HTMLImageElement | null)[] = Array(FRAMES).fill(null);
    const load = (i: number) => {
      if (!alive || i >= FRAMES) return;
      const im = new Image();
      im.decoding = "async";
      im.onload = () => { imgs[i] = im; if (drawn < 0 || i === wanted()) { drawn = -1; draw(wanted()); } load(i + 4); };
      im.onerror = () => load(i + 4);
      im.src = src(i);
    };
    const wanted = () => Math.round(clamp01((Math.max(current, 0) - 0.03) / 0.6) * (FRAMES - 1));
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
      const cover = Math.max(cv.width / im.naturalWidth, cv.height / im.naturalHeight);
      // On a tall screen the whole journal is kept in view on black, then the push grows to fill the screen.
      const fit = Math.min(cover, (cv.width * 1.6) / im.naturalWidth);
      const g = smooth(clamp01((k - PUSH) / (FRAMES - 1 - PUSH - 8)));
      const s = fit * Math.pow(cover / fit, g);
      const w = im.naturalWidth * s, h = im.naturalHeight * s;
      ctx.fillStyle = "#000"; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(im, (cv.width - w) * 0.5, (cv.height - h) * 0.5, w, h);
      drawn = k;
    };

    const read = () => {
      const r = el.getBoundingClientRect();
      target = clamp01(-r.top / Math.max(1, r.height - window.innerHeight));
      // the menu bar reads this: white text over the black scene, dark text once the page is white
      const dark = target < 0.61;
      if (dark !== el.hasAttribute("data-dark-scene")) { el.toggleAttribute("data-dark-scene", dark); window.dispatchEvent(new Event("ledgr:scene")); }
    };
    const paint = (p: number) => {
      draw(wanted());
      const out = smooth(clamp01((p - 0.03) / 0.1));
      if (l1.current) { l1.current.style.opacity = (1 - out).toFixed(3); l1.current.style.transform = `translate3d(0, ${(-out * 7).toFixed(2)}vh, 0)`; }
      if (l2.current) { l2.current.style.opacity = (1 - out).toFixed(3); l2.current.style.transform = `translate3d(0, ${(out * 7).toFixed(2)}vh, 0)`; }
      if (intro.current) intro.current.style.opacity = (1 - out).toFixed(3);

      // one line while the journal opens
      const m = smooth(clamp01((p - 0.17) / 0.05)) * (1 - smooth(clamp01((p - 0.28) / 0.05)));
      if (mid.current) mid.current.style.opacity = m.toFixed(3);

      // the page fills the screen, then the dashboard is on it
      const w = smooth(clamp01((p - 0.6) / 0.05));
      if (page.current) page.current.style.opacity = w.toFixed(3);
      const d = smooth(clamp01((p - 0.66) / 0.16));
      if (shot.current) { shot.current.style.opacity = d.toFixed(3); shot.current.style.transform = `translate3d(0, ${((1 - d) * 7).toFixed(2)}vh, 0) scale(${(0.94 + 0.06 * d).toFixed(4)})`; }
      const a = smooth(clamp01((p - 0.7) / 0.1));
      if (t1.current) { t1.current.style.opacity = a.toFixed(3); t1.current.style.transform = `translate3d(0, ${((1 - a) * 22).toFixed(1)}px, 0)`; }
      if (note.current) note.current.style.opacity = smooth(clamp01((p - 0.8) / 0.06)).toFixed(3);
      if (cta.current) {
        // out while the page turns white, back in dark on white
        const o = p < 0.6 ? 1 - smooth(clamp01((p - 0.5) / 0.08)) : smooth(clamp01((p - 0.74) / 0.08));
        cta.current.style.opacity = o.toFixed(3);
        cta.current.style.pointerEvents = o > 0.5 ? "auto" : "none";
        cta.current.style.setProperty("--cb", p < 0.6 ? "#ffffff" : "#0a0a0a");
        cta.current.style.setProperty("--cf", p < 0.6 ? "#0a0a0a" : "#ffffff");
      }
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

  const caps = `${display.className} block font-normal leading-[0.95] tracking-[-0.025em] will-change-transform`;
  return (
    <section ref={ref} data-dark-scene className="relative h-[520vh] bg-black">
      <div className="sticky top-0 h-[100svh] overflow-hidden bg-black text-white">
        {/* the film: first frame as a plain image so there is something before the script runs */}
        <img src={src(0)} alt="" width={1600} height={900} className="absolute inset-0 h-full w-full object-contain sm:object-cover" />
        <canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />

        {/* headline, one word either side of the closed journal */}
        <h1 className="pointer-events-none absolute inset-0 text-center">
          <span ref={l1} className={`${caps} absolute inset-x-0 bottom-[57svh] text-[15vw] sm:bottom-[62svh] sm:text-[9vw]`}>Discipline</span>
          <span ref={l2} className={`${caps} absolute inset-x-0 top-[57svh] text-[15vw] sm:top-[61svh] sm:text-[9vw]`}>over <em>impulse.</em></span>
        </h1>
        <p ref={intro} className="pointer-events-none absolute inset-x-6 bottom-[14svh] mx-auto max-w-[27rem] text-center text-[14px] leading-relaxed text-white/65 sm:text-[14.5px]">The free trading journal for the decisions, habits and discipline behind your results.</p>
        <p ref={mid} aria-hidden className={`${display.className} pointer-events-none absolute inset-x-[6vw] bottom-[15svh] text-center text-[7vw] font-normal italic tracking-[-0.01em] text-white/85 sm:inset-x-auto sm:bottom-auto sm:left-[6vw] sm:top-[44svh] sm:max-w-[18vw] sm:text-left sm:text-[3vw] sm:leading-[1.05]`} style={{ opacity: 0 }}>Open the record.</p>

        {/* the blank page, now the whole screen, with the dashboard on it */}
        <div ref={page} aria-hidden className="pointer-events-none absolute inset-0 bg-[#f7f8fa]" style={{ opacity: 0 }} />
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-[3svh] px-4 pb-[12svh] pt-[calc(64px+3svh)] text-[#0a0a0a]">
          <p ref={t1} aria-hidden className={`${caps} text-center text-[11.5vw] sm:text-[4.3vw]`} style={{ opacity: 0 }}>Every trade, <br className="sm:hidden" />on the <em>record.</em></p>
          <div ref={shot} className="w-full max-w-[min(1040px,92svh)] origin-[50%_60%] will-change-transform sm:w-[66vw]" style={{ opacity: 0 }}>
            <div className="overflow-hidden rounded-[14px] border border-black/10 bg-[#0b0b0b] shadow-[0_40px_90px_-30px_rgba(10,14,24,0.55),0_8px_24px_-12px_rgba(10,14,24,0.35)]">
              <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="mx-auto rounded-md bg-white/[0.06] px-8 py-0.5 text-[11px] text-white/45">ledgrjournal.app/dashboard</span>
              </div>
              <img src="/site/dashboard.png" alt="The LEDGR dashboard with simulated sample records" width={1440} height={900} className="block h-auto w-full" />
            </div>
          </div>
        </div>
        <p ref={note} className="pointer-events-none absolute inset-x-0 bottom-[1.6svh] text-center text-[11.5px] text-black/55" style={{ opacity: 0 }}>The real dashboard, shown with simulated sample records</p>

        <div ref={cta} className="absolute inset-x-0 bottom-[4.5svh] flex justify-center" style={{ "--cb": "#ffffff", "--cf": "#0a0a0a" } as React.CSSProperties}>
          <CtaLink className="group inline-flex h-[46px] items-center gap-2 rounded-full bg-[var(--cb)] px-6 text-[12px] font-medium uppercase tracking-[0.2em] text-[var(--cf)] shadow-[0_14px_30px_-12px_rgba(0,0,0,0.5)] transition-transform hover:scale-[1.03]">Start your journal<ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /></CtaLink>
        </div>
      </div>
    </section>
  );
}
