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
      try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" }); }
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
        for (let o = 0; o < 5; o++) { const n = 1 - Math.abs(2 * noise(x * f, y * f) - 1); sum += n * n * amp; norm += amp; amp *= 0.5; f *= 2.03; }
        return sum / norm;
      };
      const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      const meander = (z: number) => Math.sin(z * 0.021) * 9 + Math.sin(z * 0.008 + 1.3) * 6;
      const heightAt = (x: number, z: number) => {
        const d = Math.abs(x + meander(z));
        const walls = smooth(5, 52, d);
        return ridged(x * 0.017 + 3.1, z * 0.017 + 7.7) ** 1.35 * 46 * walls + noise(x * 0.25, z * 0.25) * 0.35 + walls * 2;
      };
      const geo = new THREE.PlaneGeometry(320, 420, 220, 280);
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, 0, -170);
      const pos = geo.attributes.position as import("three").BufferAttribute;
      for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
      geo.computeVertexNormals();
      const nrm = geo.attributes.normal as import("three").BufferAttribute;
      const rockiness = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) rockiness[i] = smooth(0.9, 0.62, nrm.getY(i)); // steep faces show rock
      const colors = new Float32Array(pos.count * 3);
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
      scene.add(new THREE.Mesh(geo, terrainMat));

      const hemi = new THREE.HemisphereLight(0xffffff, 0x8a93a0, 1.15); scene.add(hemi);
      const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-60, 50, -90); scene.add(sun);

      // --- Snow ------------------------------------------------------------------------
      const FLAKES = 1400, BOX = 60;
      const flakes = new Float32Array(FLAKES * 3);
      for (let i = 0; i < FLAKES; i++) { flakes[i * 3] = (Math.random() - 0.5) * BOX; flakes[i * 3 + 1] = Math.random() * 26; flakes[i * 3 + 2] = (Math.random() - 0.5) * BOX; }
      const snowGeo = new THREE.BufferGeometry();
      snowGeo.setAttribute("position", new THREE.BufferAttribute(flakes, 3));
      const snowMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.11, transparent: true, opacity: 0.85, depthWrite: false });
      const snow = new THREE.Points(snowGeo, snowMat);
      scene.add(snow);

      // --- The walker, always a little way ahead ------------------------------------------
      const walkerMat = new THREE.MeshBasicMaterial({ color: 0x15181d });
      const walker = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.24, 1.15, 10), walkerMat); body.position.y = 0.58; // long coat
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), walkerMat); head.position.y = 1.28;
      walker.add(body, head);
      scene.add(walker);

      // --- Theme ---------------------------------------------------------------------------
      const snowCol = new THREE.Color(), rockCol = new THREE.Color(), tmp = new THREE.Color();
      const applyTheme = () => {
        const dark = document.documentElement.dataset.siteTheme === "dark";
        const sky = dark ? 0x0c0e11 : 0xc4cad3;
        fog.color.set(sky); renderer.setClearColor(sky);
        snowCol.set(dark ? 0x4a515b : 0xffffff); rockCol.set(dark ? 0x07080a : 0x4b535e);
        for (let i = 0; i < pos.count; i++) { tmp.copy(snowCol).lerp(rockCol, rockiness[i]); colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b; }
        (geo.attributes.color as import("three").BufferAttribute).needsUpdate = true;
        hemi.intensity = dark ? 0.75 : 1.15; sun.intensity = dark ? 1.1 : 1.6;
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
        camera.lookAt(-meander(zl), 8.5, zl);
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
        terrainMat.dispose(); snowMat.dispose(); walkerMat.dispose();
        renderer.dispose(); renderer.domElement.remove();
      };
    })();
    return () => { disposed = true; cleanup(); };
  }, [progress]);

  if (failed) return <Landscape />;
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden">
      <div ref={host} className="absolute inset-0" />
      {/* soft bottom fade into the page */}
      <div className="absolute inset-x-0 bottom-0 h-[18%] bg-gradient-to-b from-transparent to-paper" />
    </div>
  );
}
