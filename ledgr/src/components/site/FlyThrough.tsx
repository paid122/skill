"use client";
import { ArrowRight } from "lucide-react";
import { useEffect, useRef, type CSSProperties } from "react";
import { CtaLink } from "@/components/site/CtaLink";
import { display } from "@/components/site/displayFont";

const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const FRAMES = 179;
const PUSH = 121; // first frame of the push into the page
const src = (i: number) => `/site/fly/f${String(i).padStart(3, "0")}.webp`;

/** What the notes around the dashboard point at, as fractions of the screenshot. */
const NOTES = [
  { side: "left", x: 0.2, y: 0.63, title: "Your equity curve", body: "Every closed trade, added up." },
  { side: "right", x: 0.63, y: 0.72, title: "Every day, graded", body: "Green and red days at a glance." },
  { side: "left", x: 0.27, y: 0.425, title: "The numbers that matter", body: "Win rate, average win and loss, profit factor." },
  { side: "right", x: 0.9, y: 0.29, title: "A checklist before you trade", body: "Plan first. Then the session." },
] as const;
const BAR = 37; // height of the window's title bar, px
const STEPS = ["Closed", "Open", "On the record"];
/** Parts of the dashboard screenshot that lift off it once it stands: x, y, width, height in the 1440x900 picture, then the lift in px. */
const POP = [[82, 331, 203, 102, 30], [294, 331, 203, 102, 40], [506, 331, 203, 102, 50], [718, 331, 203, 102, 40], [930, 331, 203, 102, 30], [82, 451, 400, 264, 66]] as const;

/** A line of the headline whose letters rise into place one after another on load. */
function Rise({ text, from = 0, tone = "" }: { text: string; from?: number; tone?: string }) {
  return (
    <span className="inline-block overflow-hidden pb-[0.14em] align-bottom [margin-bottom:-0.14em]" aria-hidden>
      {text.split("").map((ch, i) => (
        <span key={i} className={`hero-rise inline-block whitespace-pre ${tone}`} style={{ animationDelay: `calc(var(--intro, 2200ms) + ${from + i * 38}ms)` }}>{ch}</span>
      ))}
    </span>
  );
}

/**
 * The hero. A filmed product shot is played by scrolling: a closed black journal opens,
 * its blank page fills the screen, and the page becomes the dashboard, which is then
 * annotated. The film is stored as still frames and the frame for the current scroll
 * position is painted on a canvas. Scroll sets a target and an animation loop eases toward it.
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
  const tilt = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const film = useRef<HTMLDivElement>(null);
  const sheen = useRef<HTMLDivElement>(null);
  const dust = useRef<HTMLCanvasElement>(null);
  const t1 = useRef<HTMLParagraphElement>(null);
  const note = useRef<HTMLParagraphElement>(null);
  const cta = useRef<HTMLDivElement>(null);
  const notes = useRef<(HTMLDivElement | null)[]>([]);
  const rail = useRef<HTMLDivElement>(null);
  const steps = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    const el = ref.current, cv = canvas.current;
    if (!el || !cv) return;
    const ctx = cv.getContext("2d");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let target = 0, current = -1, raf = 0, drawn = -1, alive = true;
    const cleanups: (() => void)[] = [];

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
    const wanted = () => Math.round(clamp01((Math.max(current, 0) - 0.03) / 0.5) * (FRAMES - 1));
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
      const dark = target < 0.465;
      if (dark !== el.hasAttribute("data-dark-scene")) { el.toggleAttribute("data-dark-scene", dark); window.dispatchEvent(new Event("ledgr:scene")); }
    };
    const paint = (p: number) => {
      draw(wanted());
      // the two words pull apart and blur away
      const out = smooth(clamp01((p - 0.02) / 0.09));
      const leave = (h: HTMLElement | null, dir: number) => {
        if (!h) return;
        h.style.opacity = (1 - out).toFixed(3);
        h.style.transform = `translate3d(0, ${(dir * out * 9).toFixed(2)}vh, 0) scale(${(1 + out * 0.12).toFixed(4)})`;
        h.style.letterSpacing = `${(0.06 + out * 0.18).toFixed(3)}em`;
        h.style.filter = out > 0.01 ? `blur(${(out * 14).toFixed(1)}px)` : "none";
      };
      leave(l1.current, -1); leave(l2.current, 1);
      if (intro.current) intro.current.style.opacity = (1 - out).toFixed(3);

      // one line while the journal opens
      const m = smooth(clamp01((p - 0.14) / 0.04)) * (1 - smooth(clamp01((p - 0.23) / 0.04)));
      if (mid.current) { mid.current.style.opacity = m.toFixed(3); mid.current.style.transform = `translate3d(${((1 - m) * -24).toFixed(1)}px, 0, 0)`; }

      // the page fills the screen, then the dashboard rises off it
      const w = smooth(clamp01((p - 0.5) / 0.045));
      if (page.current) page.current.style.opacity = w.toFixed(3);
      const d = smooth(clamp01((p - 0.56) / 0.14));
      if (pop.current) pop.current.style.setProperty("--lift", smooth(clamp01((p - 0.7) / 0.08)).toFixed(3));
      if (shot.current) { shot.current.style.opacity = clamp01(d * 2.2).toFixed(3); shot.current.style.transform = `perspective(1600px) translate3d(0, ${((1 - d) * 16).toFixed(2)}vh, 0) rotateX(${((1 - d) * 34).toFixed(2)}deg) scale(${(0.86 + 0.14 * d).toFixed(4)})`; }
      const a = smooth(clamp01((p - 0.6) / 0.08));
      if (t1.current) { t1.current.style.opacity = a.toFixed(3); t1.current.style.transform = `translate3d(0, ${((1 - a) * 26).toFixed(1)}px, 0)`; t1.current.style.letterSpacing = `${((1 - a) * 0.08).toFixed(3)}em`; }

      // notes draw themselves around it, one at a time
      notes.current.forEach((n, i) => {
        if (!n) return;
        const k = smooth(clamp01((p - (0.72 + i * 0.055)) / 0.05));
        n.style.setProperty("--k", k.toFixed(3));
      });
      if (note.current) note.current.style.opacity = smooth(clamp01((p - 0.72) / 0.05)).toFixed(3);

      if (cta.current) {
        // out while the page turns white, back in dark on white
        const o = p < 0.5 ? 1 - smooth(clamp01((p - 0.42) / 0.07)) : smooth(clamp01((p - 0.66) / 0.07));
        cta.current.style.opacity = o.toFixed(3);
        cta.current.style.pointerEvents = o > 0.5 ? "auto" : "none";
        cta.current.style.setProperty("--cb", p < 0.5 ? "#ffffff" : "#0a0a0a");
        cta.current.style.setProperty("--cf", p < 0.5 ? "#0a0a0a" : "#ffffff");
      }

      // chapter marks down the right edge
      if (rail.current) { rail.current.style.setProperty("--p", clamp01(p / 0.66).toFixed(4)); rail.current.style.opacity = (1 - smooth(clamp01((p - 0.66) / 0.05))).toFixed(3); }
      const at = p < 0.13 ? 0 : p < 0.52 ? 1 : 2;
      steps.current.forEach((s, i) => { if (s) s.style.opacity = i === at ? "1" : "0.38"; });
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
    // the journal leans toward the pointer before the scroll starts; later the standing dashboard does
    let mx = 0.5, my = 0.5;
    const onMove = (e: PointerEvent) => {
      if (reduce || e.pointerType !== "mouse") return;
      mx = e.clientX / window.innerWidth; my = e.clientY / window.innerHeight;
      const f = film.current, t = tilt.current;
      if (f) {
        const on = current < 0.1 ? 1 : 0;
        f.style.setProperty("--hx", ((mx - 0.5) * 5 * on).toFixed(2));
        f.style.setProperty("--hy", ((0.5 - my) * 4 * on).toFixed(2));
        if (sheen.current) { sheen.current.style.opacity = String(on); sheen.current.style.setProperty("--sx", `${(mx * 100).toFixed(1)}%`); sheen.current.style.setProperty("--sy", `${(my * 100).toFixed(1)}%`); }
      }
      if (t && current >= 0.68) {
        t.style.setProperty("--tx", ((mx - 0.5) * 11).toFixed(2));
        t.style.setProperty("--ty", ((0.5 - my) * 8).toFixed(2));
      }
    };

    // dust in the dark: specks at three depths that drift and shift against each other with the pointer
    const dc = dust.current, dctx = dc?.getContext("2d");
    let draf = 0;
    if (dc && dctx && !reduce) {
      const n = window.innerWidth < 640 ? 34 : 72;
      const parts = Array.from({ length: n }, () => ({ x: Math.random(), y: Math.random(), z: 0.25 + Math.random() * 0.75, vx: (Math.random() - 0.5) * 0.00012, vy: -0.00006 - Math.random() * 0.00016 }));
      let sx = 0.5, sy = 0.5;
      const fit = () => { const d = Math.min(window.devicePixelRatio || 1, 2); dc.width = Math.round(dc.clientWidth * d); dc.height = Math.round(dc.clientHeight * d); };
      fit(); window.addEventListener("resize", fit);
      const loop = () => {
        draf = requestAnimationFrame(loop);
        const fade = 1 - smooth(clamp01((Math.max(current, 0) - 0.38) / 0.1));
        dctx.clearRect(0, 0, dc.width, dc.height);
        if (fade <= 0) return;
        sx += (mx - sx) * 0.05; sy += (my - sy) * 0.05;
        const d = dc.width / Math.max(1, dc.clientWidth);
        for (const q of parts) {
          q.x += q.vx * q.z; q.y += q.vy * q.z;
          if (q.y < -0.05) { q.y = 1.05; q.x = Math.random(); }
          if (q.x < -0.05) q.x = 1.05; else if (q.x > 1.05) q.x = -0.05;
          const px = (q.x + (0.5 - sx) * q.z * 0.06) * dc.width, py = (q.y + (0.5 - sy) * q.z * 0.06) * dc.height;
          const r = (0.5 + q.z * q.z * 2.6) * d;
          dctx.globalAlpha = fade * (q.z > 0.8 ? 0.16 : 0.1 + q.z * 0.5);
          dctx.beginPath(); dctx.arc(px, py, r, 0, 6.2832); dctx.fillStyle = "#fff"; dctx.fill();
        }
      };
      loop();
      const stop = () => { cancelAnimationFrame(draf); window.removeEventListener("resize", fit); };
      cleanups.push(stop);
    }
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("resize", onResize);
    return () => { alive = false; document.documentElement.dataset.intro = "seen"; cleanups.forEach((f) => f()); window.removeEventListener("pointermove", onMove); window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onResize); cancelAnimationFrame(raf); };
  }, []);

  const caps = `${display.className} block font-black leading-[0.95] tracking-[0] will-change-transform`;
  return (
    <section ref={ref} data-dark-scene data-hero className="relative h-[430vh] bg-black sm:h-[640vh]">
      {/* a question before the lights come up, once per visit: this runs before first paint so a returning tab never sees it */}
      <script dangerouslySetInnerHTML={{ __html: "try{if(sessionStorage.getItem('ledgr-intro'))document.documentElement.dataset.intro='seen';else sessionStorage.setItem('ledgr-intro','1')}catch(e){}" }} />
      <div aria-hidden className="hero-veil pointer-events-none fixed inset-0 z-[80] grid place-items-center bg-black px-6 text-center text-white">
        <div>
          <p className="hero-q1 text-[15px] uppercase tracking-[0.28em] text-white/55 sm:text-[17px]">Why did your last trade lose?</p>
          <p className={`${display.className} hero-q2 lux mt-5 text-[12vw] font-black leading-none sm:text-[5.6vw]`}>The record knows.</p>
        </div>
      </div>
      <div className="sticky top-0 h-[100svh] overflow-hidden bg-black text-white">
        {/* the film: first frame as a plain image so there is something before the script runs */}
        <div className="hero-ignite absolute inset-0">
          <div ref={film} className="absolute inset-0 transition-transform duration-500 ease-out will-change-transform" style={{ transform: "perspective(1400px) rotateY(calc(var(--hx, 0) * 1deg)) rotateX(calc(var(--hy, 0) * 1deg)) scale(1.035)" } as CSSProperties}>
          <img src={src(0)} alt="" width={1600} height={900} className="absolute inset-0 h-full w-full object-contain sm:object-cover" />
          <canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />
          <div ref={sheen} aria-hidden className="absolute inset-0 mix-blend-screen transition-opacity duration-500" style={{ opacity: 0, background: "radial-gradient(26vw 26vw at var(--sx, 50%) var(--sy, 50%), rgba(255,255,255,0.13), transparent 70%)" } as CSSProperties} />
          </div>
          <canvas ref={dust} aria-hidden className="absolute inset-0 h-full w-full" />
        </div>

        {/* headline, one word either side of the closed journal */}
        <h1 className="pointer-events-none absolute inset-0 text-center" aria-label="Discipline over impulse.">
          <span ref={l1} className={`${caps} absolute inset-x-0 bottom-[57svh] text-[10.5vw] uppercase sm:bottom-[62svh] sm:text-[7vw]`}><Rise text="Discipline" from={250} tone="lux" /></span>
          <span ref={l2} className={`${caps} absolute inset-x-0 top-[57svh] text-[10.5vw] uppercase sm:top-[61svh] sm:text-[7vw]`}><Rise text="over impulse." from={640} tone="lux" /></span>
        </h1>
        <p ref={intro} className="pointer-events-none absolute inset-x-6 bottom-[14svh] mx-auto max-w-[27rem] text-center text-[14px] leading-relaxed text-white/65 sm:text-[14.5px]"><span className="hero-late block">The free trading journal for the decisions, habits and discipline behind your results.</span></p>
        <p ref={mid} aria-hidden className={`${display.className} pointer-events-none absolute inset-x-[6vw] bottom-[15svh] text-center text-[7vw] font-black tracking-[0] lux sm:inset-x-auto sm:bottom-auto sm:left-[6vw] sm:top-[44svh] sm:max-w-[18vw] sm:text-left sm:text-[3vw] sm:leading-[1.05]`} style={{ opacity: 0 }}>Open the record.</p>

        {/* the blank page, now the whole screen, with the dashboard on it */}
        <div ref={page} aria-hidden className="pointer-events-none absolute inset-0 bg-[#f7f8fa]" style={{ opacity: 0 }} />
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-[3svh] px-4 pb-[12svh] pt-[calc(64px+3svh)] text-[#0a0a0a]">
          <p ref={t1} aria-hidden className={`${caps} text-center text-[11.5vw] sm:text-[4.3vw]`} style={{ opacity: 0 }}>Every trade, <br className="sm:hidden" />on the record.</p>
          <div ref={shot} className="relative w-full max-w-[min(1040px,92svh)] origin-[50%_100%] will-change-transform sm:w-[58vw]" style={{ opacity: 0 }}>
            <div ref={tilt} className="relative transition-transform duration-300 ease-out [transform-style:preserve-3d]" style={{ transform: "perspective(1600px) rotateY(calc(var(--tx, 0) * 1deg)) rotateX(calc(var(--ty, 0) * 1deg))" } as CSSProperties}>
            <div className="overflow-hidden rounded-[14px] border border-black/10 bg-[#0b0b0b] shadow-[0_40px_90px_-30px_rgba(10,14,24,0.55),0_8px_24px_-12px_rgba(10,14,24,0.35)]">
              <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="mx-auto rounded-md bg-white/[0.06] px-8 py-0.5 text-[11px] text-white/45">ledgrjournal.app/dashboard</span>
              </div>
              <img src="/site/dashboard.png" alt="The LEDGR dashboard with simulated sample records" width={1440} height={900} className="block h-auto w-full" />
            </div>
            {/* the stat cards and the chart lift off the screenshot, so the window has depth when it leans */}
            <div ref={pop} aria-hidden className="pointer-events-none absolute inset-x-px bottom-px [transform-style:preserve-3d]" style={{ top: BAR, "--lift": 0 } as CSSProperties}>
              {POP.map(([x, y, w, h, z], i) => (
                <span key={i} className="absolute block overflow-hidden rounded-[7px]" style={{ left: `${(x / 1440) * 100}%`, top: `${(y / 900) * 100}%`, width: `${(w / 1440) * 100}%`, height: `${(h / 900) * 100}%`, transform: `translateZ(calc(var(--lift) * ${z}px))`, boxShadow: "0 calc(var(--lift) * 22px) calc(var(--lift) * 40px) rgba(0,0,0,calc(var(--lift) * 0.6)), 0 0 0 1px rgba(255,255,255,calc(var(--lift) * 0.14))" }}>
                  <img src="/site/dashboard.png" alt="" className="absolute block max-w-none" style={{ width: `${(1440 / w) * 100}%`, left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%` }} />
                </span>
              ))}
            </div>
            {/* notes around the window: a pin on the screenshot, a hairline, and a label in the margin */}
            {NOTES.map((n, i) => {
              const left = n.side === "left";
              const top = `calc(${BAR}px + (100% - ${BAR}px) * ${n.y})`;
              return (
                <div key={i} ref={(e) => { notes.current[i] = e; }} aria-hidden className="absolute inset-0 hidden lg:block" style={{ "--k": 0, transform: "translateZ(72px)" } as CSSProperties}>
                  <span className="absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-[3px] ring-[#0a0a0a]/85" style={{ top, left: `${n.x * 100}%`, opacity: "var(--k)", transform: "translate(-50%,-50%) scale(calc(0.4 + var(--k) * 0.6))" }} />
                  <span className="absolute h-px bg-[#0a0a0a]/45" style={left
                    ? { top, left: "-3.2vw", width: `calc(3.2vw + ${n.x * 100}%)`, transformOrigin: "100% 50%", transform: "scaleX(var(--k))" }
                    : { top, left: `${n.x * 100}%`, width: `calc(3.2vw + ${(1 - n.x) * 100}%)`, transformOrigin: "0% 50%", transform: "scaleX(var(--k))" }} />
                  <span className={`absolute w-[15vw] max-w-[230px] -translate-y-1/2 ${left ? "text-right" : "text-left"}`} style={{ top, ...(left ? { right: "calc(100% + 3.2vw + 12px)" } : { left: "calc(100% + 3.2vw + 12px)" }), opacity: "var(--k)" }}>
                    <span className="block text-[14px] font-semibold leading-tight text-[#0a0a0a]">{n.title}</span>
                    <span className="mt-1 block text-[12.5px] leading-snug text-[#0a0a0a]/55">{n.body}</span>
                  </span>
                </div>
              );
            })}
            </div>
          </div>
        </div>
        <p ref={note} className="pointer-events-none absolute inset-x-0 bottom-[1.6svh] text-center text-[11.5px] text-black/55" style={{ opacity: 0 }}>The real dashboard, shown with simulated sample records</p>

        {/* chapter marks; the blend flips them to black once the page is white */}
        <div ref={rail} aria-hidden className="pointer-events-none absolute bottom-[4.5svh] right-[2.4vw] hidden items-center gap-4 text-white mix-blend-difference lg:flex" style={{ "--p": 0 } as CSSProperties}>
          <ol className="space-y-3 text-right text-[10.5px] font-medium uppercase tracking-[0.22em]">
            {STEPS.map((s, i) => <li key={s} ref={(e) => { steps.current[i] = e; }} className="transition-opacity duration-300" style={{ opacity: i === 0 ? 1 : 0.38 }}><span className="mr-2 tabular-nums opacity-60">0{i + 1}</span>{s}</li>)}
          </ol>
          <span className="relative block h-[92px] w-px bg-white/25"><span className="absolute inset-x-0 top-0 h-full origin-top bg-white" style={{ transform: "scaleY(var(--p))" }} /></span>
        </div>

        <div ref={cta} className="absolute inset-x-0 bottom-[4.5svh] flex justify-center" style={{ "--cb": "#ffffff", "--cf": "#0a0a0a" } as CSSProperties}>
          <div className="hero-late">
            <CtaLink className="group inline-flex h-[46px] items-center gap-2 rounded-full bg-[var(--cb)] px-6 text-[12px] font-medium uppercase tracking-[0.2em] text-[var(--cf)] shadow-[0_14px_30px_-12px_rgba(0,0,0,0.5)] transition-transform hover:scale-[1.03]">Start your journal<ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /></CtaLink>
          </div>
        </div>
      </div>
    </section>
  );
}
