"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Landscape } from "./Cinematic";

/**
 * A snow valley built in three.js: ridged mountains fading into fog, falling snow and a lone
 * walker. `progress` (0 to 1) moves the camera forward along the valley as the page scrolls.
 * Falls back to the drawn landscape when WebGL is unavailable.
 */
export function Mountains3D({ progress }: { progress: RefObject<number> }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      const el = host.current;
      if (!el) return;
      let THREE: typeof import("three");
      try { THREE = await import("three"); } catch { setFailed(true); return; }
      if (disposed) return;
      let renderer: import("three").WebGLRenderer;
      try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" }); }
      catch { setFailed(true); return; }
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      el.appendChild(renderer.domElement);
      renderer.domElement.setAttribute("aria-hidden", "true");
      renderer.domElement.style.cssText = "display:block;width:100%;height:100%";

      const scene = new THREE.Scene();
      const fog = new THREE.Fog(0xc4cad3, 26, 250);
      scene.fog = fog;
      const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 600);

      // --- Terrain: ridged noise, with a flat snowfield winding through the middle -------
      const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
      const noise = (x: number, y: number) => {
        const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
        const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
        const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
      };
      const ridged = (x: number, y: number) => {
        let amp = 0.5, f = 1, sum = 0, norm = 0;
        for (let o = 0; o < 6; o++) { const n = 1 - Math.abs(2 * noise(x * f, y * f) - 1); sum += n * n * amp; norm += amp; amp *= 0.5; f *= 2.03; }
        return sum / norm;
      };
      const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      const meander = (z: number) => Math.sin(z * 0.021) * 9 + Math.sin(z * 0.008 + 1.3) * 6;
      const heightAt = (x: number, z: number) => {
        const d = Math.abs(x + meander(z));
        const walls = smooth(5, 52, d);
        return ridged(x * 0.015 + 3.1, z * 0.015 + 7.7) ** 1.55 * 62 * walls + noise(x * 0.25, z * 0.25) * 0.35 + walls * 2;
      };
      const geo = new THREE.PlaneGeometry(340, 440, 300, 380);
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, 0, -170);
      const pos = geo.attributes.position as import("three").BufferAttribute;
      for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
      geo.computeVertexNormals();
      const nrm = geo.attributes.normal as import("three").BufferAttribute;
      const rockiness = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) rockiness[i] = smooth(0.88, 0.66, nrm.getY(i)) * (0.75 + 0.25 * hash(i, 7)); // steep faces show rock
      const colors = new Float32Array(pos.count * 3);
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
      scene.add(new THREE.Mesh(geo, terrainMat));

      const hemi = new THREE.HemisphereLight(0xffffff, 0x6f7885, 0.8); scene.add(hemi);
      const sun = new THREE.DirectionalLight(0xffffff, 2.3); sun.position.set(-80, 38, -60); scene.add(sun); // low side light picks out the ridges

      // --- Pines on the lower slopes, for scale -------------------------------------------
      const treeMat = new THREE.MeshStandardMaterial({ color: 0x1b1f25, roughness: 1 });
      const TREES = 700;
      const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(0.5, 3.2, 7), treeMat, TREES);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), tp = new THREE.Vector3();
      let placed = 0;
      for (let k = 0; placed < TREES && k < 14000; k++) {
        const tz = 30 - hash(k, 1) * 300, side = hash(k, 2) > 0.5 ? 1 : -1;
        const tx = -meander(tz) + side * (17 + hash(k, 3) ** 1.4 * 38);
        const ty = heightAt(tx, tz);
        if (ty > 19 || Math.abs(heightAt(tx + 1.5, tz) - ty) > 1.6) continue; // not on cliffs or high snow
        const h = 0.45 + hash(k, 4) * 0.65;
        sc.set(h * (0.8 + hash(k, 5) * 0.4), h, h * (0.8 + hash(k, 6) * 0.4)); tp.set(tx, ty + 1.6 * h, tz);
        trees.setMatrixAt(placed++, m4.compose(tp, q, sc));
      }
      trees.count = placed;
      scene.add(trees);

      // --- Drifting mist banks between the ridges -------------------------------------------
      const disc = (inner: string, outer: string) => {
        const c = document.createElement("canvas"); c.width = c.height = 128;
        const g = c.getContext("2d")!; const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        grd.addColorStop(0, inner); grd.addColorStop(1, outer); g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
        return new THREE.CanvasTexture(c);
      };
      const mistTex = disc("rgba(255,255,255,0.9)", "rgba(255,255,255,0)");
      const mistMat = new THREE.MeshBasicMaterial({ map: mistTex, transparent: true, opacity: 0.5, depthWrite: false, color: 0xdfe4ea });
      const mists: { m: import("three").Mesh; x: number; speed: number }[] = [];
      for (let i = 0; i < 9; i++) {
        const mz = -8 - i * 26, mx = -meander(mz) + (hash(i, 11) - 0.5) * 50;
        const m = new THREE.Mesh(new THREE.PlaneGeometry(90 + hash(i, 12) * 60, 12 + hash(i, 13) * 8), mistMat);
        m.position.set(mx, 5 + hash(i, 14) * 7, mz);
        scene.add(m); mists.push({ m, x: mx, speed: 0.4 + hash(i, 15) * 0.6 });
      }

      // --- Snow ------------------------------------------------------------------------
      const FLAKES = 1400, BOX = 60;
      const flakes = new Float32Array(FLAKES * 3);
      for (let i = 0; i < FLAKES; i++) { flakes[i * 3] = (Math.random() - 0.5) * BOX; flakes[i * 3 + 1] = Math.random() * 26; flakes[i * 3 + 2] = (Math.random() - 0.5) * BOX; }
      const snowGeo = new THREE.BufferGeometry();
      snowGeo.setAttribute("position", new THREE.BufferAttribute(flakes, 3));
      const flakeTex = disc("rgba(255,255,255,1)", "rgba(255,255,255,0)");
      const snowMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.22, map: flakeTex, transparent: true, opacity: 0.9, depthWrite: false });
      const snow = new THREE.Points(snowGeo, snowMat);
      scene.add(snow);

      // --- The walker, always a little way ahead ------------------------------------------
      const walkerMat = new THREE.MeshBasicMaterial({ color: 0x15181d });
      const walker = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.24, 1.15, 10), walkerMat); body.position.y = 0.58; // long coat
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), walkerMat); head.position.y = 1.28;
      const pack = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.14), walkerMat); pack.position.set(0, 0.86, 0.13);
      walker.add(body, head, pack);
      scene.add(walker);

      // --- Theme ---------------------------------------------------------------------------
      const snowCol = new THREE.Color(), rockCol = new THREE.Color(), tmp = new THREE.Color();
      const applyTheme = () => {
        const dark = document.documentElement.dataset.siteTheme === "dark";
        const sky = dark ? 0x0d1014 : 0xc9cfd8;
        fog.color.set(sky); renderer.setClearColor(sky, 0);
        el.style.background = dark
          ? "radial-gradient(60% 46% at 50% 56%, #2a313b, transparent 70%), linear-gradient(180deg, #050607 0%, #0d1014 58%)"
          : "radial-gradient(60% 46% at 50% 56%, #f4f6f9, transparent 70%), linear-gradient(180deg, #9da6b3 0%, #c9cfd8 58%)";
        treeMat.color.set(dark ? 0x040506 : 0x1b1f25); mistMat.color.set(dark ? 0x3a424d : 0xe6eaef); mistMat.opacity = dark ? 0.35 : 0.5;
        snowCol.set(dark ? 0x586170 : 0xffffff); rockCol.set(dark ? 0x06070a : 0x39414c);
        for (let i = 0; i < pos.count; i++) { tmp.copy(snowCol).lerp(rockCol, rockiness[i]); colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b; }
        (geo.attributes.color as import("three").BufferAttribute).needsUpdate = true;
        hemi.intensity = dark ? 0.5 : 0.8; sun.intensity = dark ? 1.5 : 2.3;
        walkerMat.color.set(dark ? 0xd9dde3 : 0x15181d);
        snowMat.opacity = dark ? 0.55 : 0.85;
        if (reduce) draw(0);
      };

      const resize = () => {
        const w = el.clientWidth, h = el.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.fov = camera.aspect < 0.8 ? 62 : 46;
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize); ro.observe(el); resize();

      let eased = progress.current ?? 0;
      const draw = (t: number) => {
        const target = progress.current ?? 0;
        eased += (target - eased) * (reduce ? 1 : 0.08);
        const z = 18 - eased * 150;
        const x = -meander(z);
        camera.position.set(x, heightAt(x, z) + 2.6 + Math.sin(t * 0.9) * 0.05, z);
        const zl = z - 40;
        camera.lookAt(-meander(zl) + Math.sin(t * 0.12) * 1.5, 9.5, zl);
        for (const k of mists) k.m.position.x = k.x + Math.sin(t * 0.05 * k.speed + k.x) * 14;
        const wz = z - 24, wx = -meander(wz);
        walker.position.set(wx, heightAt(wx, wz) + Math.abs(Math.sin(t * 3.2)) * 0.05, wz);
        // snow falls and drifts, wrapping around the camera
        const a = snowGeo.attributes.position as import("three").BufferAttribute;
        for (let i = 0; i < FLAKES; i++) {
          let y = a.getY(i) - 0.035 - (i % 5) * 0.004; if (y < 0) y += 26;
          a.setY(i, y); a.setX(i, a.getX(i) + 0.012);
          if (a.getX(i) > BOX / 2) a.setX(i, a.getX(i) - BOX);
        }
        a.needsUpdate = true;
        snow.position.set(camera.position.x, camera.position.y - 6, camera.position.z - 14);
        renderer.render(scene, camera);
      };
      applyTheme();
      window.addEventListener("ledgr:site-theme", applyTheme);

      let visible = true, raf = 0;
      const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(el);
      const clock = new THREE.Clock();
      const frame = () => { raf = requestAnimationFrame(frame); if (visible) draw(clock.getElapsedTime()); };
      if (reduce) draw(0); else frame();

      cleanup = () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("ledgr:site-theme", applyTheme);
        ro.disconnect(); io.disconnect();
        scene.traverse((o) => { const m = o as import("three").Mesh; m.geometry?.dispose?.(); });
        terrainMat.dispose(); snowMat.dispose(); walkerMat.dispose(); treeMat.dispose(); mistMat.dispose(); mistTex.dispose(); flakeTex.dispose();
        renderer.dispose(); renderer.domElement.remove();
      };
    })();
    return () => { disposed = true; cleanup(); };
  }, [progress]);

  if (failed) return <Landscape />;
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden">
      <div ref={host} className="absolute inset-0" />
      {/* vignette, so the white lines hold against the snow */}
      <div className="absolute inset-0" style={{ background: "radial-gradient(75% 60% at 50% 48%, rgba(10,14,20,.22), transparent 70%), radial-gradient(120% 90% at 50% 50%, transparent 55%, rgba(10,14,20,.28))" }} />
      {/* soft bottom fade into the page */}
      <div className="absolute inset-x-0 bottom-0 h-[18%] bg-gradient-to-b from-transparent to-paper" />
    </div>
  );
}
