"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Original 3D hero: the LEDGR mark (an L built from a ledger spine, baseline and two ruled
 * entry lines) in glossy white, floating in a field of drifting ledger lines.
 * three.js is loaded on demand; reduced-motion users get a single still frame.
 */
export function Hero3D({ className }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      const el = host.current;
      if (!el) return;
      let THREE: typeof import("three");
      let RoomEnvironment: typeof import("three/examples/jsm/environments/RoomEnvironment.js").RoomEnvironment;
      try {
        THREE = await import("three");
        ({ RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js"));
      } catch { setFailed(true); return; }
      if (disposed) return;

      let renderer: import("three").WebGLRenderer;
      try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" }); }
      catch { setFailed(true); return; }
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      el.appendChild(renderer.domElement);
      renderer.domElement.setAttribute("aria-hidden", "true");
      renderer.domElement.style.cssText = "display:block;width:100%;height:100%";

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
      camera.position.set(0, 0.2, 9.5);

      // --- The mark -------------------------------------------------------
      const mark = new THREE.Group();
      // Glossy chrome: black on the light site, bright on the dark site.
      const white = new THREE.MeshPhysicalMaterial({ color: 0x0b0b0b, metalness: 0.85, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.05 });
      const graphite = new THREE.MeshPhysicalMaterial({ color: 0x3a3a3a, metalness: 0.9, roughness: 0.22, clearcoat: 0.8 });
      const bevel = { depth: 0.55, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 6, curveSegments: 8 };
      const lShape = new THREE.Shape();
      // An L: spine 0.62 wide × 3.4 tall, baseline 2.9 long × 0.62 high
      lShape.moveTo(-1.45, -1.7); lShape.lineTo(1.45, -1.7); lShape.lineTo(1.45, -1.08); lShape.lineTo(-0.83, -1.08); lShape.lineTo(-0.83, 1.7); lShape.lineTo(-1.45, 1.7); lShape.closePath();
      const lGeo = new THREE.ExtrudeGeometry(lShape, bevel);
      lGeo.center();
      mark.add(new THREE.Mesh(lGeo, white));
      const ruled = (w: number, y: number) => {
        const g = new THREE.BoxGeometry(w, 0.16, 0.3, 1, 1, 1);
        const m = new THREE.Mesh(g, graphite);
        m.position.set(-0.83 + 0.42 + w / 2 + 0.05, y, 0.05);
        return m;
      };
      mark.add(ruled(1.3, 0.35), ruled(1.85, -0.38));
      mark.rotation.set(-0.12, -0.42, 0.02);
      scene.add(mark);

      // --- Ledger ribbons: flat, twisting strips of tape around the edges -----
      const ribbonGeo = (pts: [number, number, number][], width: number, twists: number) => {
        const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.5);
        const N = 220;
        const frames = curve.computeFrenetFrames(N, false);
        const pos: number[] = [], idx: number[] = [];
        for (let i = 0; i <= N; i++) {
          const u = i / N;
          const p = curve.getPointAt(u);
          const a = u * Math.PI * twists;
          const dir = frames.normals[i].clone().multiplyScalar(Math.cos(a)).add(frames.binormals[i].clone().multiplyScalar(Math.sin(a)));
          const taper = Math.sin(Math.PI * Math.min(1, u * 1.15)) * 0.6 + 0.4;
          const w = (width / 2) * taper;
          pos.push(p.x + dir.x * w, p.y + dir.y * w, p.z + dir.z * w, p.x - dir.x * w, p.y - dir.y * w, p.z - dir.z * w);
          if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        return g;
      };
      const ribbonMat = white.clone();
      ribbonMat.side = THREE.DoubleSide;
      const ribbons = new THREE.Group();
      const rA = new THREE.Mesh(ribbonGeo([[-9, -5.5, -3], [-6.5, -2.2, -1.5], [-7.8, 0.8, -2.2], [-5.2, 3.4, -1], [-6.6, 6, -2.5]], 1.25, 3.2), ribbonMat);
      const rB = new THREE.Mesh(ribbonGeo([[9.5, 6, -3.5], [6.8, 3, -1.8], [8.2, 0.2, -2.6], [5.8, -2.8, -1.2], [7.6, -6, -3]], 1.1, -2.6), ribbonMat);
      ribbons.add(rA, rB);
      scene.add(ribbons);

      // --- Ledger lines field ----------------------------------------------
      const lines = new THREE.Group();
      const lineMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.08 });
      const lineData: { mesh: import("three").Mesh; base: number; phase: number; speed: number }[] = [];
      for (let i = 0; i < 46; i++) {
        const w = 2 + Math.random() * 7;
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.012), lineMat);
        const z = -2 - Math.random() * 10;
        m.position.set((Math.random() - 0.5) * 16, (i / 46 - 0.5) * 12, z);
        lines.add(m);
        lineData.push({ mesh: m, base: m.position.x, phase: Math.random() * Math.PI * 2, speed: 0.15 + Math.random() * 0.35 });
      }
      scene.add(lines);

      // Dust
      const dustGeo = new THREE.BufferGeometry();
      const pts = new Float32Array(600 * 3);
      for (let i = 0; i < pts.length; i += 3) { pts[i] = (Math.random() - 0.5) * 18; pts[i + 1] = (Math.random() - 0.5) * 12; pts[i + 2] = -Math.random() * 12; }
      dustGeo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
      const dustMat = new THREE.PointsMaterial({ color: 0x000000, size: 0.018, transparent: true, opacity: 0.35 });
      const dust = new THREE.Points(dustGeo, dustMat);
      scene.add(dust);

      // --- A candlestick chart built in 3D, standing on a ruled floor behind the mark ---
      const ground = new THREE.Group();
      scene.add(ground);
      const bull = new THREE.MeshPhysicalMaterial({ color: 0x0b0b0b, metalness: 0.75, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08 });
      const bear = new THREE.MeshPhysicalMaterial({ color: 0xb9b9b9, metalness: 0.3, roughness: 0.45, clearcoat: 0.6 });
      const wickMat = new THREE.MeshBasicMaterial({ color: 0x0b0b0b, transparent: true, opacity: 0.55 });
      const N_C = 32, STEP = 0.42;
      const rnd = (n: number) => { const x = Math.sin(n * 127.1 + 11.3) * 43758.5453; return x - Math.floor(x); };
      const ohlc: { o: number; c: number; h: number; l: number }[] = [];
      let px = 1;
      for (let i = 0; i < N_C; i++) {
        const o = px, c = 1 + i * 0.085 + Math.sin(i * 0.55) * 0.38 + (rnd(i) - 0.5) * 0.34; // pullbacks inside a rising trend
        ohlc.push({ o, c, h: Math.max(o, c) + rnd(i + 99) * 0.28, l: Math.min(o, c) - rnd(i + 199) * 0.28 });
        px = c;
      }
      const lo = Math.min(...ohlc.map((k) => k.l)), hi = Math.max(...ohlc.map((k) => k.h));
      const Y = (v: number) => 0.3 + ((v - lo) / (hi - lo)) * 4.3;
      const chart = new THREE.Group();
      const candleData: { g: import("three").Group; delay: number }[] = [];
      const boxGeo = new THREE.BoxGeometry(0.24, 1, 0.24);
      const wickGeo = new THREE.CylinderGeometry(0.014, 0.014, 1, 6);
      let liveBody: import("three").Mesh | null = null, liveBase = 0, liveTop = 0;
      ohlc.forEach((k, i) => {
        const g = new THREE.Group();
        const up = k.c >= k.o;
        const y0 = Y(Math.min(k.o, k.c)), y1 = Math.max(Y(Math.max(k.o, k.c)), y0 + 0.06);
        const body = new THREE.Mesh(boxGeo, up ? bull : bear);
        body.scale.y = y1 - y0; body.position.y = (y0 + y1) / 2; body.castShadow = true;
        const wick = new THREE.Mesh(wickGeo, wickMat);
        wick.scale.y = Y(k.h) - Y(k.l); wick.position.y = (Y(k.h) + Y(k.l)) / 2;
        g.add(body, wick);
        g.position.x = (i - (N_C - 1) / 2) * STEP;
        chart.add(g);
        candleData.push({ g, delay: 0.25 + i * 0.035 });
        if (i === N_C - 1) { liveBody = body; liveBase = y0; liveTop = y1; }
      });
      ground.add(chart);

      // Ruled floor: thin grid lines that fade out with distance
      const gridMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { uColor: { value: new THREE.Color(0x000000) }, uOpacity: { value: 0.16 } },
        vertexShader: "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: "varying vec2 vP; uniform vec3 uColor; uniform float uOpacity; void main(){ vec2 c = vP / 0.8; vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c); float line = 1.0 - min(min(g.x, g.y), 1.0); float fall = 1.0 - smoothstep(3.0, 15.0, length(vP)); gl_FragColor = vec4(uColor, line * uOpacity * fall); }",
      });
      const grid = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), gridMat);
      grid.rotation.x = -Math.PI / 2;
      const shadowMat = new THREE.ShadowMaterial({ opacity: 0.22 });
      const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), shadowMat);
      shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.position.y = 0.002; shadowPlane.receiveShadow = true;
      ground.add(grid, shadowPlane);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      mark.traverse((o) => { o.castShadow = true; });

      const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(5, 9, 7); scene.add(key);
      key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0006; key.shadow.radius = 6;
      Object.assign(key.shadow.camera, { left: -14, right: 14, top: 12, bottom: -12, near: 0.5, far: 50 }); key.shadow.camera.updateProjectionMatrix();
      const rim = new THREE.DirectionalLight(0xffffff, 1.4); rim.position.set(-6, -2, -4); scene.add(rim);

      // --- Theme (follows the site's light/dark toggle) ----------------------
      const applyTheme = () => {
        const dark = document.documentElement.dataset.siteTheme === "dark";
        white.color.set(dark ? 0xf2f2f2 : 0x0b0b0b); white.metalness = dark ? 0.2 : 0.85;
        ribbonMat.color.set(dark ? 0xe8e8e8 : 0x0b0b0b); ribbonMat.metalness = dark ? 0.25 : 0.85;
        graphite.color.set(dark ? 0x9a9a9a : 0x3a3a3a);
        bull.color.set(dark ? 0xf0f0f0 : 0x0b0b0b); bull.metalness = dark ? 0.2 : 0.75; bear.color.set(dark ? 0x4a4a4a : 0xb9b9b9); wickMat.color.set(dark ? 0xffffff : 0x0b0b0b);
        gridMat.uniforms.uColor.value.set(dark ? 0xffffff : 0x000000); gridMat.uniforms.uOpacity.value = dark ? 0.14 : 0.16; shadowMat.opacity = dark ? 0.5 : 0.22;
        lineMat.color.set(dark ? 0xffffff : 0x000000); lineMat.opacity = dark ? 0.09 : 0.08;
        dustMat.color.set(dark ? 0xffffff : 0x000000); dustMat.opacity = dark ? 0.5 : 0.35;
        renderer.toneMappingExposure = dark ? 1.05 : 1.15;
        if (reduce) renderer.render(scene, camera);
      };
      applyTheme();
      window.addEventListener("ledgr:site-theme", applyTheme);

      // --- Interaction ------------------------------------------------------
      const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
      let baseX = 0;
      let scrollFactor = 1.2;
      let camZ = 13, floorY = -1.75;
      const onMove = (e: PointerEvent) => { pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2; pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2; };
      window.addEventListener("pointermove", onMove, { passive: true });

      const resize = () => {
        const w = el.clientWidth, h = el.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        // Keep the mark clear of the headline: right-hand side on wide screens,
        // smaller and behind the copy (dimmed by the overlay) on narrow ones.
        // Desktop: the canvas fills the hero and the mark sits right of the headline.
        // Mobile: the canvas is its own band above the copy, with the mark centred.
        const desktop = window.innerWidth >= 1024;
        camZ = desktop ? 13 : 11;
        baseX = desktop ? Math.min(3.6, 1.2 + camera.aspect * 1.3) : 0;
        mark.scale.setScalar(desktop ? 0.9 : 0.62);
        scrollFactor = desktop ? 1.2 : 0;
        floorY = desktop ? -1.75 : -1.25;
        // Desktop: the chart starts right of the headline and runs off the right edge, rising.
        chart.position.set(desktop ? baseX + 4.6 : 0.3, 0, desktop ? -3.4 : -3.2);
        chart.rotation.y = desktop ? -0.2 : -0.22;
        chart.scale.setScalar(desktop ? 1.2 : 0.62);
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();

      let visible = true;
      const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
      io.observe(el);

      const clock = new THREE.Clock();
      let raf = 0;
      const frame = () => {
        raf = requestAnimationFrame(frame);
        if (!visible) return;
        const t = clock.getElapsedTime();
        pointer.x += (pointer.tx - pointer.x) * 0.05;
        pointer.y += (pointer.ty - pointer.y) * 0.05;
        const scroll = Math.min(1, window.scrollY / Math.max(1, el.clientHeight));
        mark.rotation.y = -0.42 + Math.sin(t * 0.35) * 0.18 + pointer.x * 0.35 + scroll * 0.9;
        mark.rotation.x = -0.12 + Math.cos(t * 0.3) * 0.06 + pointer.y * 0.18;
        mark.position.y = Math.sin(t * 0.8) * 0.08 - scroll * scrollFactor;
        mark.position.x = baseX;
        for (const l of lineData) l.mesh.position.x = l.base + Math.sin(t * l.speed + l.phase) * 0.6;
        lines.rotation.y = pointer.x * 0.05;
        dust.rotation.y = t * 0.01;
        // Candles rise from the floor one after another, then the last one keeps ticking.
        for (const c of candleData) { const k = Math.min(1, Math.max(0, (t - c.delay) / 0.9)); c.g.scale.y = Math.max(0.0001, 1 - Math.pow(1 - k, 4)); }
        if (liveBody) { const hgt = (liveTop - liveBase) * (1 + Math.sin(t * 1.7) * 0.45 + Math.sin(t * 4.1) * 0.12) + 0.12; liveBody.scale.y = hgt; liveBody.position.y = liveBase + hgt / 2; }
        ground.position.y = floorY - scroll * scrollFactor * 1.4;
        ground.rotation.y = pointer.x * 0.05 + scroll * 0.25;
        rA.rotation.z = Math.sin(t * 0.25) * 0.08 + pointer.x * 0.06;
        rA.position.y = Math.sin(t * 0.5) * 0.25 - scroll * 0.8;
        rB.rotation.z = Math.cos(t * 0.22) * 0.08 - pointer.x * 0.06;
        rB.position.y = Math.cos(t * 0.45) * 0.25 - scroll * 0.6;
        ribbons.visible = window.innerWidth >= 1024;
        const intro = 1 - Math.pow(1 - Math.min(1, t / 2.2), 3);
        camera.position.x = pointer.x * 0.45 - (1 - intro) * 2.5;
        camera.position.y = 0.2 - pointer.y * 0.3 + (1 - intro) * 2.2 + scroll * 1.2;
        camera.position.z = camZ + (1 - intro) * 7;
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
      };
      if (reduce) { mark.position.x = baseX; ground.position.y = floorY; camera.position.z = camZ; camera.lookAt(0, 0, 0); renderer.render(scene, camera); } else frame();

      cleanup = () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("ledgr:site-theme", applyTheme);
        ro.disconnect(); io.disconnect();
        scene.traverse((o) => { const m = o as import("three").Mesh; m.geometry?.dispose?.(); });
        white.dispose(); graphite.dispose(); bull.dispose(); bear.dispose(); wickMat.dispose(); gridMat.dispose(); shadowMat.dispose(); ribbonMat.dispose(); lineMat.dispose(); dustMat.dispose(); pmrem.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();
    return () => { disposed = true; cleanup(); };
  }, []);

  return (
    <div ref={host} className={className} style={{ maskImage: "linear-gradient(to bottom, #000 78%, transparent)", WebkitMaskImage: "linear-gradient(to bottom, #000 78%, transparent)" }}>
      {failed && (
        <svg viewBox="0 0 32 32" className="mx-auto h-full max-h-72 w-auto opacity-90" aria-hidden>
          <path d="M9 7.5V24.5H23.5" stroke="currentColor" strokeWidth="3" fill="none" />
          <path d="M13.5 13H20.5M13.5 18.5H23" stroke="currentColor" strokeOpacity=".5" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
    </div>
  );
}
