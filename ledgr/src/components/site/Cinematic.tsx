"use client";
/**
 * Full-screen cinematic scenes, drawn in code (no stock photography):
 * layered mountain ridges in fog, drifting mist, light snow and a lone walker.
 * <ScrollScene> pins the scene while the page scrolls and swaps large lines of text.
 */
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { cx } from "@/lib/util";
import { display } from "@/components/site/displayFont";

/** Deterministic ridge line: a few summed sine octaves, sharpened into peaks. */
function ridgePath(seed: number, base: number, amp: number, w = 1600, h = 900, steps = 260) {
  const r = (n: number) => { const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); };
  const ph = [r(1) * 6.28, r(2) * 6.28, r(3) * 6.28, r(4) * 6.28];
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let v = Math.sin(t * 3.1 + ph[0]) * 0.5 + Math.sin(t * 7.3 + ph[1]) * 0.28 + Math.sin(t * 15.7 + ph[2]) * 0.14;
    v = Math.pow(1 - Math.abs(v), 1.6); // sharpen into ridges
    v += (Math.abs(Math.sin(t * 41.3 + ph[3])) * 0.07 + Math.abs(Math.sin(t * 97.1 + ph[0])) * 0.035) * (0.4 + v); // rocky detail
    pts.push(`${(t * w).toFixed(1)},${(base - v * amp).toFixed(1)}`);
  }
  return `M0,${h + 400} L${pts.join(" L")} L${w},${h + 400} Z`; // extends below so parallax never shows a gap
}

const LAYERS = [
  { seed: 1, base: 430, amp: 300, fill: "var(--sc-r1)", speed: 0.04 },
  { seed: 2, base: 520, amp: 240, fill: "var(--sc-r2)", speed: 0.08 },
  { seed: 3, base: 610, amp: 190, fill: "var(--sc-r3)", speed: 0.13 },
  { seed: 4, base: 700, amp: 150, fill: "var(--sc-r4)", speed: 0.2 },
  { seed: 5, base: 800, amp: 90, fill: "var(--sc-snow1)", speed: 0.3 }, // snowfield in front
];

// Ridge paths are computed once, not on every frame.
const PATHS = LAYERS.map((l) => ridgePath(l.seed, l.base, l.amp));

/**
 * The landscape itself. Parallax reads the CSS variable --p (0–1) set by an ancestor,
 * so scrolling never re-renders React — the browser only moves composited layers.
 */
export function Landscape({ walker = true, className }: { walker?: boolean; className?: string }) {
  return (
    <div aria-hidden className={cx("absolute inset-0 overflow-hidden", className)} style={{ background: "linear-gradient(180deg,var(--sc-sky1) 0%,var(--sc-sky2) 45%,var(--sc-sky3) 70%)" }}>
      {/* sun glow (a soft gradient — no blur filter to repaint) */}
      <div className="absolute left-1/2 top-[8%] h-[80vmin] w-[80vmin] -translate-x-1/2 rounded-full" style={{ background: "radial-gradient(closest-side,var(--sc-glow),transparent)" }} />
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full">
        <defs>
          <linearGradient id="fogband" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: "var(--sc-fog)", stopOpacity: 0 }} /><stop offset=".55" style={{ stopColor: "var(--sc-fog)", stopOpacity: "var(--sc-fog-o)" }} /><stop offset="1" style={{ stopColor: "var(--sc-fog)", stopOpacity: 0 }} /></linearGradient>
          <linearGradient id="snowfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: "var(--sc-snow1)" }} /><stop offset="1" style={{ stopColor: "var(--sc-snow2)" }} /></linearGradient>
        </defs>
        {LAYERS.map((l, i) => (
          <g key={l.seed} className="scene-layer" style={{ transform: `translate3d(0, calc(var(--p, 0) * ${(-l.speed * 260).toFixed(1)}px), 0)` }}>
            <path d={PATHS[i]} style={{ fill: i === LAYERS.length - 1 ? "url(#snowfade)" : l.fill }} />
            {i < LAYERS.length - 1 && <rect x="0" y={l.base - 40} width="1600" height="160" fill="url(#fogband)" opacity={0.75 - i * 0.08} />}
          </g>
        ))}
        {walker && (
          <g className="scene-layer" style={{ transform: "translate3d(0, calc(var(--p, 0) * -78px), 0)" }}>
            {/* footprints trailing toward the viewer */}
            {Array.from({ length: 14 }, (_, i) => (
              <ellipse key={i} cx={800 + (i % 2 ? 7 : -7) + i * 1.2} cy={812 + i * 7.5} rx={2.2 + i * 0.35} ry={0.9 + i * 0.15} style={{ fill: "var(--sc-r2)" }} opacity={0.75 - i * 0.03} />
            ))}
            {/* the walker */}
            <g className="walker" transform="translate(800 790)">
              <ellipse cx="0" cy="20" rx="9" ry="2" fill="#000" opacity=".15" />
              <path d="M-4,-14 Q0,-20 4,-14 L5,4 L2,4 L1,19 L-1,19 L-2,4 L-5,4 Z" style={{ fill: "var(--sc-walker)" }} />
              <circle cx="0" cy="-19" r="4.2" style={{ fill: "var(--sc-walker)" }} />
            </g>
          </g>
        )}
      </svg>
      {/* drifting mist (soft gradients, GPU-moved; no blur filters) */}
      <div className="mist absolute -left-1/4 top-[44%] h-[26%] w-[150%]" style={{ background: "radial-gradient(closest-side,var(--sc-mist),transparent)" }} />
      <div className="mist mist-slow absolute -left-1/3 top-[60%] h-[30%] w-[160%]" style={{ background: "radial-gradient(closest-side,var(--sc-mist),transparent)" }} />
      {/* soft bottom fade into the page */}
      <div className="absolute inset-x-0 bottom-0 h-[18%] bg-gradient-to-b from-transparent to-paper" />
    </div>
  );
}

const smooth = (x: number) => x * x * (3 - 2 * x); // smoothstep easing
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Pinned full-screen scene; lines of text replace each other as the page scrolls.
 * Scroll sets a target; an animation loop eases toward it (inertia), and styles are
 * written straight to the DOM — so wheel steps and trackpads both feel smooth.
 */
/**
 * A photograph on black; the camera eases toward it as --p goes 0 to 1.
 * With `mobile`, phones get their own portrait picture, framed edge to edge; without it the wide picture is fitted.
 */
function NightScene({ src, mobile, focus = "50% 55%" }: { src: string; mobile?: string; focus?: string }) {
  const motion = { transform: "translate3d(0, calc(var(--y) - var(--p, 0) * 5%), 0) scale(calc(var(--z) + var(--p, 0) * 0.1))", transformOrigin: focus };
  return (
    <div aria-hidden className={cx("absolute inset-0 overflow-hidden bg-black", mobile ? "[--y:4%] [--z:1] sm:[--y:12%]" : "[--y:14%] [--z:1.75] sm:[--y:17%] sm:[--z:1]")}>
      {mobile ? (
        <picture>
          <source media="(max-width: 639px)" srcSet={mobile} />
          <img src={src} alt="" className="scene-layer h-full w-full object-cover [mask-image:linear-gradient(to_bottom,black_80%,transparent_99%)]" style={motion} />
        </picture>
      ) : (
        <img src={src} alt="" className="scene-layer h-full w-full object-contain [mask-image:linear-gradient(to_bottom,black_72%,transparent_97%)] sm:object-cover" style={motion} />
      )}
      <div className="absolute inset-x-0 top-0 h-[30%] bg-gradient-to-b from-black to-transparent" />
    </div>
  );
}

/**
 * A tall picture. Phones show it full screen with the lines above; wide screens stand it in the
 * right half and set the lines beside it.
 */
function SideScene({ src }: { src: string }) {
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden bg-black">
      <div className="scene-layer absolute inset-0 [--y:4%] sm:left-auto sm:w-[52vw] sm:[--y:0%]"
        style={{ transform: "translate3d(0, calc(var(--y) - var(--p, 0) * 3%), 0) scale(calc(1 + var(--p, 0) * 0.08))", transformOrigin: "50% 55%" }}>
        <img src={src} alt="" className="h-full w-full object-cover object-[50%_32%] [mask-image:linear-gradient(to_bottom,black_80%,transparent_99%)] sm:object-[50%_58%] sm:[mask-image:none]" />
        <div className="absolute inset-y-0 left-0 hidden w-[38%] bg-gradient-to-r from-black to-transparent sm:block" />
        <div className="absolute inset-x-0 bottom-0 hidden h-[22%] bg-gradient-to-t from-black to-transparent sm:block" />
      </div>
      <div className="absolute inset-x-0 top-0 h-[30%] bg-gradient-to-b from-black to-transparent" />
    </div>
  );
}

/** A scroll-scrubbed run of video frames: `${base}000${ext}` … `${base}${count-1}${ext}`. */
export type FrameSequence = {
  base: string;
  count: number;
  ext?: string;
  /** Section progress at which the last frame is reached (the rest of the scroll holds it). */
  until?: number;
  /** A sharper still of the last frame, faded in once the sequence ends. */
  final?: string;
};

/**
 * The desk at night: the laptop opens as the section scrolls, then the sharp still takes over.
 * Wide screens fill the frame; phones zoom in on the laptop. Frames load when the section is near.
 */
function SequenceScene({ seq, subscribe, focus = "50% 32%" }: { seq: FrameSequence; subscribe: (fn: (p: number) => void) => () => void; focus?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { base, count, ext = ".webp", until = 0.5, final: finalSrc } = seq;
  useEffect(() => {
    const cv = canvas.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frames: (HTMLImageElement | null)[] = new Array(count).fill(null);
    let still: HTMLImageElement | null = null;
    let p = 0, raf = 0, started = false;
    const url = (i: number) => `${base}${String(i).padStart(3, "0")}${ext}`;
    const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };

    const load = () => {
      if (started) return;
      started = true;
      if (finalSrc) { const f = new Image(); f.decoding = "async"; f.onload = () => { still = f; schedule(); }; f.src = finalSrc; }
      if (reduce) return;
      // first and last frames, then every 8th, 4th, 2nd and the rest, so scrubbing works before everything arrives
      const order: number[] = [];
      const seen = new Set<number>();
      const add = (i: number) => { if (i >= 0 && i < count && !seen.has(i)) { seen.add(i); order.push(i); } };
      add(0); add(count - 1);
      for (const step of [8, 4, 2, 1]) for (let i = 0; i < count; i += step) add(i);
      let k = 0;
      const next = () => {
        if (k >= order.length) return;
        const i = order[k++];
        const im = new Image();
        im.decoding = "async";
        im.onload = () => { frames[i] = im; schedule(); next(); };
        im.onerror = () => next();
        im.src = url(i);
      };
      for (let j = 0; j < 6; j++) next();
    };

    const nearest = (i: number) => {
      for (let d = 0; d < count; d++) {
        if (frames[i - d]) return frames[i - d];
        if (frames[i + d]) return frames[i + d];
      }
      return null;
    };

    const paintImage = (im: HTMLImageElement) => {
      const cw = cv.width, ch = cv.height, iw = im.naturalWidth, ih = im.naturalHeight;
      let s: number, dx: number, dy: number;
      if (cw / ch < 0.9) {
        // portrait phone: the laptop fills the width, sitting a little below the middle, under the headline
        s = cw / (0.56 * iw);
        dx = cw / 2 - 0.5 * iw * s;
        dy = 0.62 * ch - 0.56 * ih * s;
      } else {
        s = Math.max(cw / iw, ch / ih);
        dx = (cw - iw * s) / 2;
        dy = (ch - ih * s) / 2;
      }
      ctx.drawImage(im, dx, dy, iw * s, ih * s);
    };

    function draw() {
      raf = 0;
      if (!cv || !ctx || !cv.width || !cv.height) return;
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, cv.width, cv.height);
      if (reduce) { if (still) paintImage(still); return; }
      const t = clamp01(p / until);
      const img = nearest(Math.round(t * (count - 1)));
      if (img) paintImage(img);
      if (still && p > until) {
        ctx.globalAlpha = smooth(clamp01((p - until) / 0.06));
        paintImage(still);
        ctx.globalAlpha = 1;
      }
    }

    const size = () => {
      const r = cv.getBoundingClientRect();
      const d = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.max(1, Math.round(r.width * d));
      cv.height = Math.max(1, Math.round(r.height * d));
      schedule();
    };
    const off = subscribe((np) => { p = np; schedule(); });
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { load(); io.disconnect(); } }, { rootMargin: "150% 0px" });
    io.observe(cv);
    size();
    window.addEventListener("resize", size);
    return () => { off(); io.disconnect(); window.removeEventListener("resize", size); cancelAnimationFrame(raf); };
  }, [base, count, ext, until, finalSrc, subscribe]);

  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden bg-black [--y:0%] sm:[--y:6%]">
      <div className="scene-layer absolute inset-0 [mask-image:linear-gradient(to_bottom,black_80%,transparent_99%)]"
        style={{ transform: "translate3d(0, calc(var(--y) - var(--p, 0) * 2%), 0) scale(calc(1 + var(--p, 0) * 0.06))", transformOrigin: focus }}>
        <canvas ref={canvas} className="h-full w-full" />
      </div>
      <div className="absolute inset-x-0 top-0 h-[30%] bg-gradient-to-b from-black to-transparent" />
    </div>
  );
}

export function ScrollScene({ lines, after, photo, photoMobile, focus, sequence, side }: { lines: ReactNode[]; after?: ReactNode; photo?: string; photoMobile?: string; focus?: string; sequence?: FrameSequence; side?: string }) {
  const ref = useRef<HTMLElement>(null);
  const listeners = useRef(new Set<(p: number) => void>());
  const subscribe = useCallback((fn: (p: number) => void) => { listeners.current.add(fn); return () => { listeners.current.delete(fn); }; }, []);
  const dark = !!(photo || sequence || side);
  const lineRefs = useRef<(HTMLHeadingElement | null)[]>([]);
  const n = lines.length;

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
      el.style.setProperty("--p", p.toFixed(4));
      listeners.current.forEach((fn) => fn(p));
      lineRefs.current.forEach((h, i) => {
        if (!h) return;
        const start = i / n, end = (i + 1) / n, mid = (start + end) / 2, half = (end - start) / 2;
        // fully visible for the middle 40% of its slice, easing out toward the edges
        let o = 1 - clamp01((Math.abs(p - mid) / half - 0.4) / 0.6);
        if ((i === 0 && p < mid) || (i === n - 1 && p > mid)) o = 1;
        const e = smooth(o);
        const dir = p > mid ? -1 : 1;
        h.style.opacity = e.toFixed(3);
        h.style.transform = `translate3d(0, ${((1 - e) * 36 * dir).toFixed(1)}px, 0) scale(${(0.96 + e * 0.04).toFixed(4)})`;
        h.setAttribute("aria-hidden", e < 0.5 ? "true" : "false");
      });
    };
    const tick = () => {
      const next = reduce ? target : current < 0 ? target : current + (target - current) * 0.09;
      if (Math.abs(next - current) > 0.0002) { current = next; paint(current); raf = requestAnimationFrame(tick); }
      else { current = target; paint(current); raf = 0; }
    };
    const onScroll = () => { read(); if (!raf) raf = requestAnimationFrame(tick); };
    read(); current = target; paint(current);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); cancelAnimationFrame(raf); };
  }, [n]);

  return (
    <>
      <section ref={ref} data-dark-scene={dark ? "" : undefined} className="relative" style={{ height: `${(n + 1) * 100}vh` }}>
        <div className="sticky top-0 h-[100svh] overflow-hidden">
          {sequence ? <SequenceScene seq={sequence} subscribe={subscribe} focus={focus} /> : side ? <SideScene src={side} /> : photo ? <NightScene src={photo} mobile={photoMobile} focus={focus} /> : <Landscape />}
          <div className={side ? "absolute inset-0 grid items-start justify-items-center px-6 pt-[15svh] sm:items-center sm:justify-items-start sm:pl-[8vw] sm:pr-[50vw] sm:pt-0" : dark ? "absolute inset-0 grid items-start justify-items-center px-6 pt-[15svh] sm:pt-[calc(64px+7svh)]" : "absolute inset-0 grid place-items-center px-6"}>
            {lines.map((line, i) => (
              <h2 key={i} ref={(h) => { lineRefs.current[i] = h; }} aria-hidden={i !== 0}
                className={dark ? `scene-text lux ${display.className} col-start-1 row-start-1 max-w-[14ch] text-balance text-center text-[9.4vw] font-black leading-[0.98] tracking-[0] text-white will-change-transform ${side ? "sm:max-w-[40vw] sm:text-left sm:text-[4.4vw]" : "sm:max-w-[80vw] sm:text-[5.2vw]"}` : "scene-text col-start-1 row-start-1 max-w-[16ch] text-center text-[44px] font-semibold leading-[1.02] tracking-[-0.045em] text-white will-change-transform sm:text-[72px] lg:text-[104px]"}
                style={{ opacity: i === 0 ? 1 : 0 }}>
                {line}
              </h2>
            ))}
          </div>
        </div>
      </section>
      {after && <div className={dark ? "relative mx-auto max-w-xl px-6 pb-10 pt-16 text-center" : "relative mx-auto -mt-[2vh] max-w-xl px-6 pb-10 text-center"}>{after}</div>}
    </>
  );
}
