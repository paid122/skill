"use client";
import { ArrowRight } from "lucide-react";
import { useEffect, useRef, type CSSProperties } from "react";
import { CtaLink } from "@/components/site/CtaLink";
import { display } from "@/components/site/displayFont";

const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/* The film: a laptop on a dark desk, filmed opening, kept as 75 still frames of 1600x900. */
const FRAMES = 75;
const FW = 1600, FH = 900;
const frameSrc = (i: number) => `/site/open/f${String(i).padStart(3, "0")}.webp`;
/** The last frame again, sharper; drawn while the camera moves in. */
const STILL = "/site/desk-night.webp";
/** What the laptop screen shows. The same picture becomes the dashboard window. */
const SCREEN = "/site/screen.webp";
const SW = 2829, SH = 1800;
/** The lit screen in the still, as fractions of the frame: top left, top right, bottom right, bottom left. */
const QUAD = [[0.32202, 0.30697], [0.67782, 0.30697], [0.67873, 0.70937], [0.32145, 0.70937]] as const;
/** The film is drawn slightly enlarged so its edges never show when it leans toward the pointer. */
const FILM_SCALE = 1.035;

/* Where things happen, as fractions of the section's scroll. */
const OPEN = [0.03, 0.28] as const; // the lid opens
const STEADY = [0.28, 0.31] as const; // the film hands over to the sharp still
const DIVE = [0.31, 0.49] as const; // the camera moves in until the screen fills the view
const LAND = 0.6; // the screen has shrunk into the dashboard window

/** What the notes around the window point at, as fractions of the screen picture. */
const NOTES = [
  { side: "left", x: 0.24, y: 0.833, title: "Your equity curve", body: "Every closed trade, added up." },
  { side: "right", x: 0.59, y: 0.925, title: "Every day, graded", body: "Green and red days at a glance." },
  { side: "left", x: 0.085, y: 0.6, title: "The numbers that matter", body: "Win rate, average win and loss, profit factor." },
  { side: "right", x: 0.9, y: 0.35, title: "A checklist before you trade", body: "Plan first. Then the session." },
] as const;
const BAR = 37; // height of the window's title bar, px
const STEPS = ["Closed", "Open", "On the record"];
/** Parts of the screen picture that lift off it once the window stands: x, y, width, height in the 2829x1800 picture, then the lift in px. */
const POP = [[80, 881, 403, 391, 30], [508, 881, 405, 391, 40], [938, 881, 403, 391, 50], [1366, 881, 405, 391, 40], [1796, 881, 403, 391, 30], [80, 1320, 799, 480, 66]] as const;

type View = { s: number; x: number; y: number };
/** How the film sits in a view of w by h: wide views are filled; tall ones zoom in on the laptop. */
function baseView(w: number, h: number): View {
  if (w / h < 0.9) {
    const s = w / (0.56 * FW);
    return { s, x: w / 2 - 0.5 * FW * s, y: 0.58 * h - 0.56 * FH * s };
  }
  const s = Math.max(w / FW, h / FH);
  return { s, x: (w - FW * s) / 2, y: (h - FH * s) * 0.75 };
}
const QX0 = Math.min(QUAD[0][0], QUAD[3][0]) * FW, QX1 = Math.max(QUAD[1][0], QUAD[2][0]) * FW;
const QY0 = Math.min(QUAD[0][1], QUAD[1][1]) * FH, QY1 = Math.max(QUAD[2][1], QUAD[3][1]) * FH;
const QCX = (QX0 + QX1) / 2, QCY = (QY0 + QY1) / 2;
/** Part of the way (z from 0 to 1) from the base view to the screen filling the whole view. */
function diveView(b: View, z: number, w: number, h: number): View {
  if (z <= 0) return b;
  const k = (Math.max(w / (QX1 - QX0), h / (QY1 - QY0)) * 1.015) / b.s;
  const c0x = b.x + b.s * QCX, c0y = b.y + b.s * QCY;
  // a zoom about the one point that keeps still, chosen so the screen's centre ends in the middle of the view
  const fx = (w / 2 - c0x * k) / (1 - k), fy = (h / 2 - c0y * k) / (1 - k);
  const m = Math.pow(k, z), s = b.s * m;
  return { s, x: fx + (c0x - fx) * m - s * QCX, y: fy + (c0y - fy) * m - s * QCY };
}
/** A CSS transform that lays the box 0,0 to w,h onto four corners: top left, top right, bottom right, bottom left. */
function onto(w: number, h: number, q: number[][]) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, k = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    k = (dx1 * dy3 - dx3 * dy1) / den;
  }
  const a = x1 - x0 + g * x1, b = x3 - x0 + k * x3, d = y1 - y0 + g * y1, e = y3 - y0 + k * y3;
  return `matrix3d(${a / w},${d / w},0,${g / w},${b / h},${e / h},0,${k / h},0,0,1,0,${x0},${y0},0,1)`;
}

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
 * The hero. A filmed laptop on a dark desk is played by scrolling: the lid opens and the
 * screen wakes, the camera moves into the screen until it fills the view, and the screen
 * shrinks into a dashboard window that is then annotated. The film is stored as still frames
 * painted on a canvas; the screen itself is a real picture laid over the canvas, so it stays
 * sharp all the way in. Scroll sets a target and an animation loop eases toward it.
 */
export function FlyThrough() {
  const ref = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const screen = useRef<HTMLImageElement>(null);
  const poster = useRef<HTMLImageElement>(null);
  const l1 = useRef<HTMLSpanElement>(null);
  const l2 = useRef<HTMLSpanElement>(null);
  const intro = useRef<HTMLDivElement>(null);
  const introCta = useRef<HTMLSpanElement>(null);
  const mid = useRef<HTMLParagraphElement>(null);
  const shot = useRef<HTMLDivElement>(null);
  const shotImg = useRef<HTMLImageElement>(null);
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
    const el = ref.current, cv = canvas.current, scr = screen.current;
    if (!el || !cv || !scr) return;
    const ctx = cv.getContext("2d");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let target = 0, current = -1, raf = 0, alive = true, drawnKey = "";
    let W = 0, H = 0, dpr = 1;
    // the window's picture, where the screen lands, in the film's own coordinates
    let box = { x: 0, y: 0, w: 1, h: 1 };
    const cleanups: (() => void)[] = [];

    const frameAt = (p: number) => Math.round(clamp01((p - OPEN[0]) / (OPEN[1] - OPEN[0])) * (FRAMES - 1));
    const viewAt = (p: number) => diveView(baseView(W, H), smooth(clamp01((p - DIVE[0]) / (DIVE[1] - DIVE[0]))), W, H);

    // Frames load in four interleaved runs; until one arrives the nearest earlier frame is shown.
    const imgs: (HTMLImageElement | null)[] = Array(FRAMES).fill(null);
    let still: HTMLImageElement | null = null;
    const load = (i: number) => {
      if (!alive || i >= FRAMES) return;
      const im = new Image();
      im.decoding = "async";
      im.onload = () => { imgs[i] = im; draw(Math.max(current, 0)); load(i + 4); };
      im.onerror = () => load(i + 4);
      im.src = frameSrc(i);
    };
    const loadStill = () => {
      const im = new Image();
      im.decoding = "async";
      im.onload = () => { if (!alive) return; still = im; draw(Math.max(current, 0)); };
      im.src = STILL;
    };

    const size = () => {
      // the canvas's own size, before the film is enlarged, so its drawing and the screen picture share one grid
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      drawnKey = "";
    };
    const measure = () => {
      const s = shot.current, im = shotImg.current;
      if (!s || !im || !W) return;
      const x = s.offsetLeft + im.offsetLeft, y = s.offsetTop + im.offsetTop, cx = W / 2, cy = H / 2;
      box = { x: cx + (x - cx) / FILM_SCALE, y: cy + (y - cy) / FILM_SCALE, w: im.offsetWidth / FILM_SCALE, h: im.offsetHeight / FILM_SCALE };
    };
    const draw = (p: number) => {
      if (!ctx || !W) return;
      let j = frameAt(p);
      while (j > 0 && !imgs[j]) j--;
      const im = imgs[j];
      const v = viewAt(p);
      const sharp = still ? smooth(clamp01((p - STEADY[0]) / (STEADY[1] - STEADY[0]))) : 0;
      const key = `${im ? j : -1}|${sharp.toFixed(3)}|${v.s.toFixed(5)}|${v.x.toFixed(1)}|${v.y.toFixed(1)}`;
      if (key === drawnKey) return;
      drawnKey = key;
      // nothing loaded yet: leave the canvas clear so the plain first frame under it shows
      if (!im && !(still && sharp > 0)) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); return; }
      if (poster.current) poster.current.style.visibility = "hidden";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      const dw = FW * v.s, dh = FH * v.s;
      if (im && sharp < 1) ctx.drawImage(im, v.x, v.y, dw, dh);
      if (still && sharp > 0) { ctx.globalAlpha = sharp; ctx.drawImage(still, v.x, v.y, dw, dh); ctx.globalAlpha = 1; }
      // where the picture ends inside the view, it fades into the black
      const fade = (a: number, b: number, from: string, to: string) => {
        const g = ctx.createLinearGradient(0, a, 0, b);
        g.addColorStop(0, from); g.addColorStop(1, to);
        ctx.fillStyle = g; ctx.fillRect(0, Math.min(a, b) - 1, W, Math.abs(b - a) + 2);
      };
      if (v.y > 0.5) fade(v.y, v.y + dh * 0.14, "#000", "rgba(0,0,0,0)");
      if (v.y + dh < H - 0.5) fade(v.y + dh * 0.8, v.y + dh, "rgba(0,0,0,0)", "#000");
    };

    const read = () => {
      const r = el.getBoundingClientRect();
      target = clamp01(-r.top / Math.max(1, r.height - window.innerHeight));
    };
    const paint = (p: number) => {
      // read layout before anything below writes styles
      if (p > DIVE[0] && p < LAND + 0.05) measure();
      draw(p);

      // the headline pulls apart and blurs away; the line under it and its button go with it
      const out = smooth(clamp01((p - 0.015) / 0.08));
      const leave = (h: HTMLElement | null, dir: number) => {
        if (!h) return;
        h.style.opacity = (1 - out).toFixed(3);
        h.style.transform = `translate3d(0, ${(dir * out * 9).toFixed(2)}vh, 0) scale(${(1 + out * 0.12).toFixed(4)})`;
        h.style.letterSpacing = `${(0.06 + out * 0.18).toFixed(3)}em`;
        h.style.filter = out > 0.01 ? `blur(${(out * 14).toFixed(1)}px)` : "none";
      };
      leave(l1.current, -1); leave(l2.current, 1);
      if (intro.current) intro.current.style.opacity = (1 - out).toFixed(3);
      if (introCta.current) introCta.current.style.pointerEvents = out < 0.5 ? "auto" : "none";

      // one line while the lid comes up
      const m = smooth(clamp01((p - 0.11) / 0.04)) * (1 - smooth(clamp01((p - 0.22) / 0.04)));
      if (mid.current) { mid.current.style.opacity = m.toFixed(3); mid.current.style.transform = `translate3d(${((1 - m) * -24).toFixed(1)}px, 0, 0)`; }

      // the screen: fades in over the lit screen, fills the view, then shrinks into the window
      const shotIn = smooth(clamp01((p - LAND) / 0.025));
      const showScreen = smooth(clamp01((p - 0.305) / 0.025));
      if (showScreen <= 0 || shotIn >= 1) scr.style.visibility = "hidden";
      else {
        const v = viewAt(p);
        let q: number[][];
        if (p <= DIVE[1]) q = QUAD.map(([x, y]) => [v.x + v.s * x * FW, v.y + v.s * y * FH]);
        else {
          // sizes change by ratio and the centre moves straight, so the move reads evenly
          const u = smooth(clamp01((p - DIVE[1]) / (LAND - DIVE[1])));
          const aw = v.s * (QX1 - QX0), ah = v.s * (QY1 - QY0);
          const acx = v.x + v.s * QCX, acy = v.y + v.s * QCY;
          const w = aw * Math.pow(box.w / aw, u), h = ah * Math.pow(box.h / ah, u);
          const cx = acx + (box.x + box.w / 2 - acx) * u, cy = acy + (box.y + box.h / 2 - acy) * u;
          q = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
        }
        scr.style.transform = onto(SW / 2, SH / 2, q);
        scr.style.opacity = showScreen.toFixed(3);
        scr.style.visibility = "visible";
      }
      cv.style.opacity = p > DIVE[1] ? "0" : "1";

      // the window takes over from the screen where it landed, then its parts lift and the notes draw
      if (shot.current) shot.current.style.opacity = shotIn.toFixed(3);
      if (pop.current) pop.current.style.setProperty("--lift", smooth(clamp01((p - 0.68) / 0.08)).toFixed(3));
      if (tilt.current && p < 0.66) { tilt.current.style.setProperty("--tx", "0"); tilt.current.style.setProperty("--ty", "0"); }
      const a = smooth(clamp01((p - 0.57) / 0.07));
      if (t1.current) { t1.current.style.opacity = a.toFixed(3); t1.current.style.transform = `translate3d(0, ${((1 - a) * 26).toFixed(1)}px, 0)`; }
      notes.current.forEach((n, i) => {
        if (!n) return;
        n.style.setProperty("--k", smooth(clamp01((p - (0.7 + i * 0.05)) / 0.05)).toFixed(3));
      });
      if (note.current) note.current.style.opacity = smooth(clamp01((p - 0.7) / 0.05)).toFixed(3);
      if (cta.current) {
        const o = smooth(clamp01((p - 0.63) / 0.07));
        cta.current.style.opacity = o.toFixed(3);
        cta.current.style.pointerEvents = o > 0.5 ? "auto" : "none";
      }

      // chapter marks: they fade before the screen fills the view, so they never sit on the dashboard
      if (rail.current) { rail.current.style.setProperty("--p", clamp01(p / 0.44).toFixed(4)); rail.current.style.opacity = (1 - smooth(clamp01((p - 0.4) / 0.06))).toFixed(3); }
      const at = p < 0.1 ? 0 : p < DIVE[0] ? 1 : 2;
      steps.current.forEach((s, i) => { if (s) s.style.opacity = i === at ? "1" : "0.38"; });

      // the scene only leans toward the pointer before the scroll starts
      if (p >= 0.1 && film.current && film.current.style.getPropertyValue("--hx")) {
        film.current.style.removeProperty("--hx"); film.current.style.removeProperty("--hy");
        if (sheen.current) sheen.current.style.opacity = "0";
      }
    };
    const tick = () => {
      const next = reduce ? target : current < 0 ? target : current + (target - current) * 0.1;
      if (Math.abs(next - current) > 0.0002) { current = next; paint(current); raf = requestAnimationFrame(tick); }
      else { current = target; paint(current); raf = 0; }
    };
    const onScroll = () => { read(); if (!raf) raf = requestAnimationFrame(tick); };
    const onResize = () => { size(); measure(); onScroll(); };
    size(); measure(); read(); current = target; paint(current);
    for (let k = 0; k < 4; k++) load(k);
    loadStill();
    document.fonts?.ready.then(() => { if (alive) { measure(); paint(Math.max(current, 0)); } });
    window.addEventListener("scroll", onScroll, { passive: true });

    // the scene leans toward the pointer before the scroll starts; later the standing window does
    let mx = 0.5, my = 0.5;
    const onMove = (e: PointerEvent) => {
      if (reduce || e.pointerType !== "mouse") return;
      mx = e.clientX / window.innerWidth; my = e.clientY / window.innerHeight;
      const f = film.current, t = tilt.current;
      if (f && current < 0.1) {
        f.style.setProperty("--hx", ((mx - 0.5) * 5).toFixed(2));
        f.style.setProperty("--hy", ((0.5 - my) * 4).toFixed(2));
        if (sheen.current) { sheen.current.style.opacity = "1"; sheen.current.style.setProperty("--sx", `${(mx * 100).toFixed(1)}%`); sheen.current.style.setProperty("--sy", `${(my * 100).toFixed(1)}%`); }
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
        const fade = 1 - smooth(clamp01((Math.max(current, 0) - 0.3) / 0.1));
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
      cleanups.push(() => { cancelAnimationFrame(draf); window.removeEventListener("resize", fit); });
    }
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("resize", onResize);
    return () => { alive = false; document.documentElement.dataset.intro = "seen"; cleanups.forEach((f) => f()); window.removeEventListener("pointermove", onMove); window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onResize); cancelAnimationFrame(raf); };
  }, []);

  const caps = `${display.className} block font-black leading-[0.95] tracking-[0] will-change-transform`;
  const button = "group inline-flex h-[46px] items-center gap-2 rounded-full bg-white px-6 text-[12px] font-medium uppercase tracking-[0.2em] text-[#0a0a0a] shadow-[0_14px_30px_-12px_rgba(0,0,0,0.5)] transition-transform hover:scale-[1.03]";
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
        {/* the film: the first frame as a plain image so there is something before the script runs */}
        <div className="hero-ignite absolute inset-0">
          <div ref={film} className="absolute inset-0 transition-transform duration-500 ease-out will-change-transform" style={{ transform: `perspective(1400px) rotateY(calc(var(--hx, 0) * 1deg)) rotateX(calc(var(--hy, 0) * 1deg)) scale(${FILM_SCALE})` } as CSSProperties}>
            <img ref={poster} src={frameSrc(0)} alt="" width={FW} height={FH} className="hero-still absolute inset-0 h-full w-full object-cover object-[50%_75%]" />
            <canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />
            {/* the screen, laid over the film so it stays sharp as the camera moves in */}
            <img ref={screen} src={SCREEN} alt="" aria-hidden className="pointer-events-none absolute left-0 top-0 max-w-none origin-top-left" style={{ width: SW / 2, height: SH / 2, visibility: "hidden" }} />
            <div ref={sheen} aria-hidden className="absolute inset-0 mix-blend-screen transition-opacity duration-500" style={{ opacity: 0, background: "radial-gradient(26vw 26vw at var(--sx, 50%) var(--sy, 50%), rgba(255,255,255,0.11), transparent 70%)" } as CSSProperties} />
          </div>
          <canvas ref={dust} aria-hidden className="absolute inset-0 h-full w-full" />
        </div>

        {/* headline over the closed laptop, with one line and the button under it */}
        <h1 className="pointer-events-none absolute inset-0 text-center" aria-label="Discipline over impulse.">
          <span ref={l1} className={`${caps} absolute inset-x-0 top-[15svh] text-[10.5vw] uppercase sm:top-[13svh] sm:text-[7vw]`}><Rise text="Discipline" from={250} tone="lux" /></span>
          <span ref={l2} className={`${caps} absolute inset-x-0 top-[calc(15svh+10.5vw)] text-[10.5vw] uppercase sm:top-[calc(13svh+7vw)] sm:text-[7vw]`}><Rise text="over impulse." from={640} tone="lux" /></span>
        </h1>
        <div ref={intro} className="pointer-events-none absolute inset-x-6 top-[calc(15svh+24vw)] text-center sm:top-[calc(13svh+15.5vw)]">
          <div className="hero-late">
            <p className="mx-auto max-w-[27rem] text-[14px] leading-relaxed text-white/65 sm:text-[14.5px]">The free trading journal for the decisions, habits and discipline behind your results.</p>
            <span ref={introCta} className="pointer-events-auto mt-6 inline-block"><CtaLink className={button}>Start your journal<ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /></CtaLink></span>
          </div>
        </div>
        <p ref={mid} aria-hidden className={`${display.className} pointer-events-none absolute inset-x-[6vw] bottom-[15svh] text-center text-[7vw] font-black tracking-[0] lux sm:inset-x-auto sm:bottom-auto sm:left-[6vw] sm:top-[44svh] sm:max-w-[18vw] sm:text-left sm:text-[3vw] sm:leading-[1.05]`} style={{ opacity: 0 }}>Open the record.</p>

        {/* the screen, now a window of its own, with notes around it */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-[3svh] px-4 pb-[12svh] pt-[calc(64px+3svh)] text-white">
          <p ref={t1} aria-hidden className={`${caps} lux text-center text-[11.5vw] sm:text-[4.3vw]`} style={{ opacity: 0 }}>Every trade, <br className="sm:hidden" />on the record.</p>
          <div ref={shot} className="relative w-full max-w-[min(1040px,92svh)] sm:w-[58vw]" style={{ opacity: 0 }}>
            <div ref={tilt} className="relative transition-transform duration-300 ease-out [transform-style:preserve-3d]" style={{ transform: "perspective(1600px) rotateY(calc(var(--tx, 0) * 1deg)) rotateX(calc(var(--ty, 0) * 1deg))" } as CSSProperties}>
            <div className="overflow-hidden rounded-[14px] border border-white/[0.12] bg-[#0b0b0b] shadow-[0_50px_140px_-40px_rgba(236,217,168,0.3)]">
              <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="mx-auto rounded-md bg-white/[0.06] px-8 py-0.5 text-[11px] text-white/45">ledgrjournal.app/dashboard</span>
              </div>
              <img ref={shotImg} src={SCREEN} alt="The LEDGR dashboard with simulated sample records" width={SW} height={SH} className="block h-auto w-full" />
            </div>
            {/* the stat cards and the chart lift off the picture, so the window has depth when it leans */}
            <div ref={pop} aria-hidden className="pointer-events-none absolute inset-x-px bottom-px [transform-style:preserve-3d]" style={{ top: BAR, "--lift": 0 } as CSSProperties}>
              {POP.map(([x, y, w, h, z], i) => (
                <span key={i} className="absolute block overflow-hidden rounded-[7px]" style={{ left: `${(x / SW) * 100}%`, top: `${(y / SH) * 100}%`, width: `${(w / SW) * 100}%`, height: `${(h / SH) * 100}%`, transform: `translateZ(calc(var(--lift) * ${z}px))`, boxShadow: "0 calc(var(--lift) * 22px) calc(var(--lift) * 40px) rgba(0,0,0,calc(var(--lift) * 0.6)), 0 0 0 1px rgba(255,255,255,calc(var(--lift) * 0.14))" }}>
                  <img src={SCREEN} alt="" className="absolute block max-w-none" style={{ width: `${(SW / w) * 100}%`, left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%` }} />
                </span>
              ))}
            </div>
            {/* notes around the window: a pin on the picture, a hairline, and a label in the margin */}
            {NOTES.map((n, i) => {
              const left = n.side === "left";
              const top = `calc(${BAR}px + (100% - ${BAR}px) * ${n.y})`;
              return (
                <div key={i} ref={(e) => { notes.current[i] = e; }} aria-hidden className="absolute inset-0 hidden lg:block" style={{ "--k": 0, transform: "translateZ(72px)" } as CSSProperties}>
                  <span className="absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-[3px] ring-black/70" style={{ top, left: `${n.x * 100}%`, opacity: "var(--k)", transform: "translate(-50%,-50%) scale(calc(0.4 + var(--k) * 0.6))" }} />
                  <span className="absolute h-px bg-white/40" style={left
                    ? { top, left: "-3.2vw", width: `calc(3.2vw + ${n.x * 100}%)`, transformOrigin: "100% 50%", transform: "scaleX(var(--k))" }
                    : { top, left: `${n.x * 100}%`, width: `calc(3.2vw + ${(1 - n.x) * 100}%)`, transformOrigin: "0% 50%", transform: "scaleX(var(--k))" }} />
                  <span className={`absolute w-[15vw] max-w-[230px] -translate-y-1/2 ${left ? "text-right" : "text-left"}`} style={{ top, ...(left ? { right: "calc(100% + 3.2vw + 12px)" } : { left: "calc(100% + 3.2vw + 12px)" }), opacity: "var(--k)" }}>
                    <span className="block text-[14px] font-semibold leading-tight text-white">{n.title}</span>
                    <span className="mt-1 block text-[12.5px] leading-snug text-white/55">{n.body}</span>
                  </span>
                </div>
              );
            })}
            </div>
          </div>
        </div>
        <p ref={note} className="pointer-events-none absolute inset-x-0 bottom-[1.6svh] text-center text-[11.5px] text-white/45" style={{ opacity: 0 }}>The real dashboard, shown with simulated sample records</p>

        {/* chapter marks, top right */}
        <div ref={rail} aria-hidden className="pointer-events-none absolute right-[2.4vw] top-[calc(64px+4svh)] hidden items-center gap-4 text-white mix-blend-difference lg:flex" style={{ "--p": 0 } as CSSProperties}>
          <ol className="space-y-3 text-right text-[10.5px] font-medium uppercase tracking-[0.22em]">
            {STEPS.map((s, i) => <li key={s} ref={(e) => { steps.current[i] = e; }} className="transition-opacity duration-300" style={{ opacity: i === 0 ? 1 : 0.38 }}><span className="mr-2 tabular-nums opacity-60">0{i + 1}</span>{s}</li>)}
          </ol>
          <span className="relative block h-[92px] w-px bg-white/25"><span className="absolute inset-x-0 top-0 h-full origin-top bg-white" style={{ transform: "scaleY(var(--p))" }} /></span>
        </div>

        <div ref={cta} className="absolute inset-x-0 bottom-[4.5svh] flex justify-center" style={{ opacity: 0, pointerEvents: "none" }}>
          <CtaLink className={button}>Start your journal<ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /></CtaLink>
        </div>
      </div>
    </section>
  );
}
