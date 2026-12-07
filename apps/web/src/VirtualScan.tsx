import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { useLanguage } from "./i18n";
import { toItems, type Item, type RealFinding } from "./damageMap";
import { Icon } from "./icons";
import "./virtual-scan.css";

gsap.registerPlugin(ScrollTrigger, useGSAP);

/** A 3D virtual scan of the car. After "Start scanning" the customer scrolls down and the camera glides from one check point to the next
 *  (scroll drives the camera: GSAP ScrollTrigger scrub). At the last check point a Submit button pops up and the flow goes on to the real photos. */
const MODEL_URL = "/models/kia-sonet.glb";
const CAR_LENGTH = 4.2;   // metres: the model is scaled to this
type Spec = { az: number; el: number; ext: number; tx: number; ty: number; tz: number };
// The car faces +x, its right side is +z. az: 0 = front, 90 = right side, 180 = rear, 270 = left side. ext = half the width the camera must fit.
const SPEC: Record<string, Spec> = {
  FRONT: { az: 0, el: 11, ext: 1.2, tx: 0, ty: 0.7, tz: 0 },
  FRONT_RIGHT_45: { az: 45, el: 14, ext: 2.5, tx: 0, ty: 0.65, tz: 0 },
  RIGHT_SIDE: { az: 90, el: 7, ext: 2.6, tx: 0, ty: 0.65, tz: 0 },
  REAR_RIGHT_45: { az: 135, el: 14, ext: 2.5, tx: 0, ty: 0.65, tz: 0 },
  REAR: { az: 180, el: 11, ext: 1.2, tx: 0, ty: 0.7, tz: 0 },
  REAR_LEFT_45: { az: 225, el: 14, ext: 2.5, tx: 0, ty: 0.65, tz: 0 },
  LEFT_SIDE: { az: 270, el: 7, ext: 2.6, tx: 0, ty: 0.65, tz: 0 },
  FRONT_LEFT_45: { az: 315, el: 14, ext: 2.5, tx: 0, ty: 0.65, tz: 0 },
  ROOF_AND_GLASS: { az: 70, el: 58, ext: 2.9, tx: 0, ty: 1.2, tz: 0 },
  ENGINE_BAY: { az: 25, el: 30, ext: 2.6, tx: 0.7, ty: 0.7, tz: 0 },
  CHASSIS_NUMBER: { az: 28, el: 30, ext: 2.6, tx: 0.5, ty: 0.8, tz: 0.2 },
  ODOMETER: { az: 52, el: 28, ext: 2.6, tx: 0.3, ty: 0.8, tz: 0.2 },
};
const FALLBACK: Spec = SPEC.FRONT;
const TAN = Math.tan((42 * Math.PI) / 360);   // half of the 42 degree vertical field of view

// The AI scan below is a SIMULATION: four marks are drawn at fixed places so the customer can see how findings will look on the car. They are not found from the car's photos.
const MOCKS: Item[] = [
  { id: 1, kind: "Scratch", part: "Right front door", level: "Minor", hot: false, from: [0.5, 0.8, 5], dir: [0, 0, -1] },
  { id: 2, kind: "Dent", part: "Rear bumper", level: "Moderate", hot: true, from: [-5, 0.55, 0.35], dir: [1, 0, 0] },
  { id: 3, kind: "Scratch", part: "Bonnet", level: "Minor", hot: false, from: [1.55, 3, -0.25], dir: [0, -1, 0] },
  { id: 4, kind: "Dent", part: "Left rear door", level: "Moderate", hot: true, from: [-0.9, 0.78, -5], dir: [0, 0, 1] },
];
type Mode = "scroll" | "ready" | "analyzing" | "results";
type Api = { start: (fast?: boolean) => void; focus: (i: number) => void; stop: () => void; overview: () => void };
const decalTexture = (kind: string) => {
  const c = document.createElement("canvas"); c.width = 256; c.height = 256; const g = c.getContext("2d")!;
  if (kind === "Dent") { const r = g.createRadialGradient(128, 128, 6, 128, 128, 120); r.addColorStop(0, "rgba(20,30,50,.55)"); r.addColorStop(.55, "rgba(20,30,50,.22)"); r.addColorStop(.8, "rgba(255,255,255,.35)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 256, 256); }
  else { g.lineCap = "round"; [[30, 150, 226, 98, 5], [48, 176, 214, 130, 3.5], [70, 124, 200, 80, 3]].forEach(([x1, y1, x2, y2, w]) => { g.strokeStyle = "rgba(25,25,30,.8)"; g.lineWidth = w + 2; g.beginPath(); g.moveTo(x1, y1); g.lineTo((x1 + x2) / 2, (y1 + y2) / 2 + 6); g.lineTo(x2, y2); g.stroke(); g.strokeStyle = "rgba(255,255,255,.9)"; g.lineWidth = w - 1.5; g.beginPath(); g.moveTo(x1, y1 - 1); g.lineTo((x1 + x2) / 2, (y1 + y2) / 2 + 5); g.lineTo(x2, y2 - 1); g.stroke(); }); }
  return new THREE.CanvasTexture(c);
};
const pinTexture = (n: number, colour: string) => { const c = document.createElement("canvas"); c.width = c.height = 96; const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.beginPath(); g.arc(48, 48, 42, 0, 7); g.fill(); g.fillStyle = colour; g.beginPath(); g.arc(48, 48, 35, 0, 7); g.fill(); g.fillStyle = "#fff"; g.font = "700 44px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(n), 48, 51); return new THREE.CanvasTexture(c); };

type Cp = { code: string; title: string; text: string };
const clip = (s: string, n = 120) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s);

export default function VirtualScan({ shots, onSubmit, onBack, findings, onSend, onFinish, onPhotos, retakes, onRetake, failed, onRetry, canSend = true, startInResults = false }: { shots: { code: string; title: string; instruction: string }[]; onSubmit: () => void; onBack: () => void; findings?: RealFinding[]; onSend?: () => void; onFinish?: () => void; onPhotos?: () => void; retakes?: { code: string; title: string; why: string }[]; onRetake?: (code: string) => void; failed?: { code: string; title: string }[]; onRetry?: (code: string) => void; canSend?: boolean; startInResults?: boolean }) {
  const { t } = useLanguage();
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const cps: Cp[] = shots.map(s => ({ code: s.code, title: s.title, text: clip(s.instruction) }));
  const n = Math.max(1, cps.length);
  const [index, setIndex] = useState(0), [done, setDone] = useState(false), [load, setLoad] = useState<{ pct: number; state: "loading" | "ready" | "failed" }>({ pct: 0, state: "loading" });
  const [mode, setMode] = useState<Mode>(startInResults ? "results" : "scroll"), [active, setActive] = useState(-1), [aiStep, setAiStep] = useState(0);
  // With `findings` the marks are the real ones, placed from the photos' findings. Without them the marks are the fixed SIMULATION above (demo pages only).
  const simulated = !findings, items = useMemo(() => (findings ? toItems(findings) : MOCKS), [findings]), itemsRef = useRef<Item[]>(items);
  itemsRef.current = items;
  const [sendState, setSendState] = useState<"idle" | "sending" | "sent">("idle");
  const modeRef = useRef<Mode>(startInResults ? "results" : "scroll"), api = useRef<Api | null>(null), trig = useRef<ScrollTrigger | null>(null);
  const go = (m: Mode) => { modeRef.current = m; setMode(m); };
  const cam = useRef<Spec & { dirty: boolean }>({ ...(SPEC[cps[0]?.code] ?? FALLBACK), dirty: true });
  const reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // The app sets smooth scrolling on the page; ScrollTrigger drives and snaps the scroll itself, so the two must not fight.
  useEffect(() => { const el = document.documentElement, was = el.style.scrollBehavior; el.style.scrollBehavior = "auto"; return () => { el.style.scrollBehavior = was; }; }, []);

  // Scroll -> camera. One timeline, one tween per leg; the page scroll scrubs it (ease none on the scrub, a gentle ease inside each leg so the camera settles on a check point).
  useGSAP(() => {
    window.scrollTo(0, 0);
    if (startInResults) return;   // the report is opened straight away: no scroll scan
    const specs = cps.map(c => ({ ...(SPEC[c.code] ?? FALLBACK) }));
    for (let i = 1; i < specs.length; i++) { let d = specs[i].az - specs[i - 1].az; while (d > 180) d -= 360; while (d < -180) d += 360; specs[i].az = specs[i - 1].az + d; }   // the short way round
    const p = cam.current; Object.assign(p, specs[0]);
    const tl = gsap.timeline({ defaults: { ease: "power2.inOut" } });
    specs.slice(1).forEach((s, i) => tl.to(p, { az: s.az, el: s.el, ext: s.ext, tx: s.tx, ty: s.ty, tz: s.tz, duration: 1, onUpdate: () => { p.dirty = true; } }, i));
    const legs = Math.max(1, specs.length - 1), hold = 0.4;
    tl.to({}, { duration: hold }, legs);   // the last check point is held a moment before the button appears
    let last = -1, lastDone = false;
    trig.current = ScrollTrigger.create({
      trigger: root.current, start: "top top", end: "bottom bottom", scrub: reduced ? true : 0.9, animation: tl,
      onUpdate: self => {
        const pos = self.progress * (legs + hold), i = Math.min(legs, Math.round(pos)), fin = pos >= legs - 0.06;
        if (i !== last) { last = i; setIndex(i); }
        if (fin !== lastDone) { lastDone = fin; setDone(fin); }
      },
    });
  }, { scope: root, dependencies: [n] });

  // The 3D scene.
  useEffect(() => {
    const cv = canvas.current, host = stage.current; if (!cv || !host) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, powerPreference: "high-performance" }); }
    catch { setLoad({ pct: 0, state: "failed" }); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer); const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environment = env;
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
    const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(4, 7, 5); scene.add(key, new THREE.HemisphereLight(0xdfe9ff, 0xb8c0d0, 0.6));
    // soft ground shadow and the scan ring
    const shadowTex = (() => { const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d")!; const r = g.createRadialGradient(64, 64, 8, 64, 64, 62); r.addColorStop(0, "rgba(10,20,40,.55)"); r.addColorStop(1, "rgba(10,20,40,0)"); g.fillStyle = r; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 3.2), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })); shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.01; scene.add(shadow);
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.0, 3.04, 96), new THREE.MeshBasicMaterial({ color: 0x7fe0a8, transparent: true, opacity: 0.6, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; scene.add(ring);
    const sweepTex = (() => { const c = document.createElement("canvas"); c.width = 128; c.height = 128; const g = c.getContext("2d")!; const v = g.createLinearGradient(0, 0, 0, 128); v.addColorStop(0, "rgba(82,168,255,0)"); v.addColorStop(.5, "rgba(82,168,255,1)"); v.addColorStop(1, "rgba(82,168,255,0)"); g.fillStyle = v; g.fillRect(0, 0, 128, 128); g.globalCompositeOperation = "destination-in"; const h = g.createLinearGradient(0, 0, 128, 0); h.addColorStop(0, "rgba(0,0,0,0)"); h.addColorStop(.5, "rgba(0,0,0,1)"); h.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = h; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
    const sweep = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.9), new THREE.MeshBasicMaterial({ map: sweepTex, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    sweep.rotation.y = Math.PI / 2; sweep.position.y = 0.95; scene.add(sweep);
    const car = new THREE.Group(); scene.add(car);
    const controls = new OrbitControls(camera, cv); controls.enabled = false;
    cv.style.touchAction = "pan-y";   // OrbitControls sets touch-action: none on the canvas even while disabled, which stops a finger from scrolling the page (the scroll scan) on a phone controls.enableDamping = true; controls.dampingFactor = 0.08; controls.enablePan = false; controls.minDistance = 2.6; controls.maxDistance = 16; controls.maxPolarAngle = Math.PI * 0.49; controls.rotateSpeed = 0.9;
    const marks = new THREE.Group(); marks.visible = false; scene.add(marks);
    const hits: { point: THREE.Vector3; normal: THREE.Vector3 }[] = []; const raycaster = new THREE.Raycaster(); let marksBuilt = false;
    const buildMarks = () => {
      if (marksBuilt) return; marksBuilt = true; scene.updateMatrixWorld(true);
      itemsRef.current.forEach((m, i) => {
        raycaster.set(new THREE.Vector3(...m.from), new THREE.Vector3(...m.dir).normalize());
        const hit = raycaster.intersectObject(car, true).find(h => { let o: THREE.Object3D | null = h.object; while (o) { if (o.visible === false) return false; o = o.parent; } return !!h.face; });
        if (!hit || !hit.face) { hits[i] = { point: new THREE.Vector3(...m.from).addScaledVector(new THREE.Vector3(...m.dir), 4), normal: new THREE.Vector3(...m.dir).negate() }; return; }
        const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld); if (normal.dot(new THREE.Vector3(...m.dir)) > 0) normal.negate();
        hits[i] = { point: hit.point.clone(), normal };
        const size = m.kind === "Dent" ? 0.46 : 0.5, colour = m.hot ? "#e5484d" : "#f59e0b";
        const decal = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: decalTexture(m.kind), transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
        decal.position.copy(hit.point).addScaledVector(normal, 0.012); decal.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal); marks.add(decal);
        const ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.25, 48), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
        ringMesh.position.copy(hit.point).addScaledVector(normal, 0.02); ringMesh.quaternion.copy(decal.quaternion); marks.add(ringMesh);
        const pin = new THREE.Sprite(new THREE.SpriteMaterial({ map: pinTexture(m.id, colour), transparent: true, opacity: 0 })); pin.scale.setScalar(0.34); pin.position.copy(hit.point).addScaledVector(normal, 0.28); marks.add(pin);
        decal.userData.i = ringMesh.userData.i = pin.userData.i = i;
      });
    };
    api.current = {
      start: (fast = false) => {
        buildMarks(); marks.visible = true;
        const fade = (o: THREE.Object3D, to: number, delay: number) => { const mat = (o as THREE.Mesh).material as THREE.Material; gsap.to(mat, { opacity: to, duration: 0.5, delay, ease: "power2.out" }); };
        marks.children.forEach(o => fade(o, o instanceof THREE.Mesh && o.geometry.type === "RingGeometry" ? 0.9 : 1, (fast ? 0.25 : 0.9) + (o.userData.i as number) * (fast ? 0.18 : 0.85)));
      },
      focus: (i: number) => {
        const h = hits[i]; if (!h) return;
        const to = h.point.clone().addScaledVector(h.normal, 5.2); to.y = Math.max(to.y, h.point.y + 0.9);   // far enough to see the panel around the mark
        gsap.to(camera.position, { x: to.x, y: to.y, z: to.z, duration: 1.1, ease: "power2.inOut", onUpdate: () => controls.update() });
        gsap.to(controls.target, { x: h.point.x, y: h.point.y - 0.9, z: h.point.z, duration: 1.1, ease: "power2.inOut" });   // the mark sits above the result sheet
      },
      overview: () => {
        // the whole car, a front three-quarter view, sitting in the upper part of the screen above the sheet
        const asp = Math.min(1, camera.aspect), dist = Math.max(8, 3.2 / (TAN * asp)), az = (40 * Math.PI) / 180, el = (26 * Math.PI) / 180;
        gsap.to(controls.target, { x: 0, y: -0.15 - dist * 0.07, z: 0, duration: 1.2, ease: "power2.inOut" });
        gsap.to(camera.position, { x: Math.cos(az) * Math.cos(el) * dist, y: Math.sin(el) * dist, z: Math.sin(az) * Math.cos(el) * dist, duration: 1.2, ease: "power2.inOut", onUpdate: () => controls.update() });
      },
      stop: () => { controls.enabled = true; cv.style.touchAction = "none";   // the results page is dragged, not scrolled
         controls.target.set(0, 0.7, 0); controls.update(); api.current?.overview(); },
    };
    let disposed = false, raf = 0, w = 1, h = 1;
    const resize = () => { const r = host.getBoundingClientRect(); w = Math.max(1, r.width); h = Math.max(1, r.height); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); cam.current.dirty = true; };
    resize(); const ro = new ResizeObserver(resize); ro.observe(host);

    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(MODEL_URL, gltf => {
      if (disposed) return;
      const model = gltf.scene; model.updateMatrixWorld(true);
      let box = new THREE.Box3().setFromObject(model); let size = box.getSize(new THREE.Vector3());
      if (size.z > size.x) { model.rotation.y = Math.PI / 2; model.updateMatrixWorld(true); }   // the long side runs along x
      // which way is the front? the grille sits at the front, the tail lamps at the back
      const centreOf = (re: RegExp) => { const b = new THREE.Box3(); let any = false; model.traverse(o => { if (re.test(o.name)) { b.expandByObject(o); any = true; } }); return any ? b.getCenter(new THREE.Vector3()) : null; };
      const grille = centreOf(/front grill/i), tail = centreOf(/tail/i), mid = new THREE.Box3().setFromObject(model).getCenter(new THREE.Vector3());
      if (grille && grille.x < mid.x) { model.rotation.y += Math.PI; }
      else if (!grille && tail && tail.x > mid.x) { model.rotation.y += Math.PI; }
      model.updateMatrixWorld(true);
      box = new THREE.Box3().setFromObject(model); size = box.getSize(new THREE.Vector3());
      const k = CAR_LENGTH / size.x; model.scale.multiplyScalar(k); model.updateMatrixWorld(true);
      box = new THREE.Box3().setFromObject(model); const c = box.getCenter(new THREE.Vector3());
      model.position.x -= c.x; model.position.z -= c.z; model.position.y -= box.min.y;
      model.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = true; const mat = m.material as THREE.MeshStandardMaterial; if (mat && "envMapIntensity" in mat) mat.envMapIntensity = 1.1; } });
      // the file ships a flat backdrop and floor sheets: hide any big thin sheet that is not glass
      const tmp = new THREE.Box3(), sz = new THREE.Vector3();
      model.traverse(o => { const m = o as THREE.Mesh; if (!m.isMesh || /glass|win|wind|screen/i.test(o.name + " " + ((m.material as THREE.Material)?.name ?? ""))) return; tmp.setFromObject(m).getSize(sz); const dims = [sz.x, sz.y, sz.z].sort((a, b) => a - b); if (dims[0] < 0.04 * CAR_LENGTH && dims[2] > 0.45 * CAR_LENGTH && dims[1] > 0.3 * CAR_LENGTH) m.visible = false; });
      car.add(model); setLoad({ pct: 100, state: "ready" }); cam.current.dirty = true;
    }, e => { if (e.total) setLoad(s => (s.state === "loading" ? { pct: Math.min(99, Math.round((e.loaded / e.total) * 100)), state: "loading" } : s)); },
    () => { if (!disposed) setLoad({ pct: 0, state: "failed" }); });

    // a tap (not a drag) on a mark jumps to it
    let down: { x: number; y: number; t: number } | null = null; const ndc = new THREE.Vector2(), pickRay = new THREE.Raycaster();
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
    const onUp = (e: PointerEvent) => {
      const d = down; down = null;
      if (!d || modeRef.current !== "results" || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || performance.now() - d.t > 600) return;
      const r = cv.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); pickRay.setFromCamera(ndc, camera);
      const hit = pickRay.intersectObjects(marks.children, false)[0]; if (!hit) return;
      const body = pickRay.intersectObject(car, true).find(h => { let o: THREE.Object3D | null = h.object; while (o) { if (o.visible === false) return false; o = o.parent; } return true; });
      if (body && body.distance < hit.distance - 0.3) return;   // the mark is on the far side of the car
      const i = hit.object.userData.i as number; setActive(i); api.current?.focus(i);
    };
    cv.addEventListener("pointerdown", onDown); cv.addEventListener("pointerup", onUp);
    const v = new THREE.Vector3(), look = new THREE.Vector3(), t0 = performance.now();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const p = cam.current, time = (performance.now() - t0) / 1000;
      const m = modeRef.current, speed = m === "analyzing" ? 2.6 : 0.9;
      sweep.position.x = Math.sin(time * speed) * (CAR_LENGTH / 2); (sweep.material as THREE.MeshBasicMaterial).opacity = (m === "analyzing" ? 0.55 : 0.3) + 0.1 * Math.cos(time * speed) ** 2; sweep.visible = m !== "results";
      marks.children.forEach(o => { if (o instanceof THREE.Sprite) o.scale.setScalar(0.34 + 0.03 * Math.sin(time * 3 + (o.userData.i as number))); });
      if (m === "results") { controls.update(); renderer.render(scene, camera); return; }
      if (m === "analyzing") { p.az += 0.55; p.dirty = true; }
      if (p.dirty || true) {
        const a = (p.az * Math.PI) / 180, e = (p.el * Math.PI) / 180, dist = Math.max(3.4, p.ext / (TAN * Math.min(1, camera.aspect)) * 1.04);
        look.set(p.tx, p.ty, p.tz); v.set(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)).multiplyScalar(dist).add(look);
        camera.position.copy(v); camera.lookAt(look); p.dirty = false;
      }
      renderer.render(scene, camera);
    };
    frame();
    return () => {
      disposed = true; cancelAnimationFrame(raf); ro.disconnect(); cv.removeEventListener("pointerdown", onDown); cv.removeEventListener("pointerup", onUp);
      scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry?.dispose(); const mats = Array.isArray(m.material) ? m.material : [m.material]; mats.forEach(x => { Object.values(x).forEach(val => { if (val && (val as THREE.Texture).isTexture) (val as THREE.Texture).dispose(); }); x.dispose(); }); } });
      shadowTex.dispose(); sweepTex.dispose(); env.dispose(); pmrem.dispose(); renderer.dispose();
    };
  }, []);

  useEffect(() => {   // opened straight on the report: as soon as the car is there, put the marks on it and show the whole car
    if (startInResults && load.state === "ready") { api.current?.start(true); api.current?.stop(); }
  }, [startInResults, load.state]);
  const timers = useRef<number[]>([]);
  useEffect(() => () => { timers.current.forEach(window.clearTimeout); }, []);
  const send = () => {   // with `onSend` the real submission runs (its own screen takes over); without it (demo pages) the confirmation is shown here
    if (onSend) { setSendState("sending"); onSend(); return; }
    setSendState("sent"); timers.current.push(window.setTimeout(() => window.location.assign("/"), 4000));
  };
  const finishScan = () => { const keep = { ...cam.current }; trig.current?.kill(); Object.assign(cam.current, keep, { dirty: true }); window.scrollTo(0, 0); go("ready"); };
  const startAi = () => {
    go("analyzing"); setAiStep(0);
    gsap.to(cam.current, { el: 16, ext: 2.7, tx: 0, ty: 0.7, tz: 0, duration: 1.2, ease: "power2.inOut" });
    api.current?.start();
    [900, 1900, 3000].forEach((ms, i) => timers.current.push(window.setTimeout(() => setAiStep(i + 1), ms)));
    timers.current.push(window.setTimeout(() => { api.current?.stop(); go("results"); }, 4300));
  };
  const steps = [t("Reading the 3D scan"), t("Checking every panel"), t("Looking for scratches and dents"), t("Marking what it found")];
  const cp = cps[Math.min(index, cps.length - 1)], scrolling = mode === "scroll";
  return <div className="vs-root" ref={root} style={{ height: scrolling ? `${n * 90 + 100}dvh` : "100dvh" }}>
    <div className="vs-stage" ref={stage}>
      <canvas ref={canvas} className={`vs-canvas ${mode === "results" ? "grab" : ""}`} aria-label={t("3D scan of your car")} />
      <div className="vs-top">
        <button className="vs-icon" onClick={onBack} aria-label={t("Back")}><Icon n="back" size={20} /></button>
        <div className="vs-prog" role="progressbar" aria-valuemin={1} aria-valuemax={n} aria-valuenow={scrolling ? index + 1 : n}><i style={{ width: `${scrolling ? ((index + 1) / n) * 100 : 100}%` }} /></div>
        {!onSend && <button className="vs-skip" onClick={onSubmit}>{t("Skip")}</button>}
      </div>
      {load.state !== "ready" && <div className="vs-load" role="status" aria-live="polite">
        {load.state === "failed" ? <><b>{t("The 3D preview could not load")}</b><span>{t("You can continue with your photos.")}</span><button className="g-btn" onClick={onSubmit}>{t("Continue")}</button></>
          : <><b>{t("Preparing the 3D scan")}</b><div className="vs-bar"><i style={{ width: `${load.pct}%` }} /></div><span>{load.pct ? `${load.pct}%` : t("Loading…")}</span></>}
      </div>}
      {scrolling && <div className="vs-reticle" aria-hidden="true"><i /><i /><i /><i /></div>}
      {scrolling && load.state === "ready" && !done && <div className="vs-hint" aria-hidden="true">{index === 0 ? t("Scroll to scan around the car") : ""}</div>}
      {scrolling && <div className={`vs-card ${done ? "gone" : ""}`} key={cp?.code} aria-live="polite">
        <span className="vs-step">{String(index + 1).padStart(2, "0")} / {String(n).padStart(2, "0")}</span>
        <b>{cp?.title}</b><span>{cp?.text}</span>
      </div>}
      <div className={`vs-submit ${scrolling ? (done ? "on" : "") : mode === "results" ? "" : "on"}`} aria-hidden={scrolling ? !done : mode === "results"}>
        {scrolling && <><b>{t("Scan complete")}</b><span>{t("All check points are mapped. Next: take a photo of each view.")}</span>
          <button className="g-btn" tabIndex={done ? 0 : -1} onClick={finishScan}>{t("Submit scan")}<Icon n="arrow" size={20} /></button></>}
        {mode === "ready" && <><b>{t("Scan submitted")}</b><span>{t("Run the AI scan to see how scratches and dents will be shown on your car.")}</span>
          <button className="g-btn" onClick={startAi}><Icon n="spark" size={20} />{t("Start AI scan")}</button>
          <button className="vs-ghost" onClick={onSubmit}>{t("Skip to photos")}</button></>}
        {mode === "analyzing" && <><b>{t("AI scan running")}</b>
          <ul className="vs-steps">{steps.map((x, i) => <li key={x} className={i < aiStep ? "done" : i === aiStep ? "now" : ""}><i />{x}</li>)}</ul></>}
      </div>
      {mode === "results" && <div className="vs-sheet" aria-live="polite">
        <div className="vs-sheet-head"><b>{simulated ? t("AI scan preview") : t("AI scan result")}</b>{simulated ? <span className="vs-demo">{t("Simulated")}</span> : <span className="vs-count">{items.length === 1 ? t("1 possible issue") : `${items.length} ${t("possible issues")}`}</span>}</div>
        <p className="vs-note">{simulated ? t("Simulated marks, to show how findings will look. Real damage is checked from your photos.") : items.length ? t("Marks show roughly where on the car each possible issue was seen. A reviewer confirms every one.") : retakes?.length ? t("Some views could not be checked. Retake them to submit.") : t("The AI did not flag any damage. A reviewer still checks your photos.")}</p>
        {items.length > 0 && <ul className="vs-finds">{items.map((m, i) => <li key={m.id}><button className={active === i ? "on" : ""} onClick={() => { setActive(i); api.current?.focus(i); }}>
          <span className={`vs-pin ${m.hot ? "mod" : ""}`}>{m.id}</span><span className="vs-find"><b>{t(m.kind)}</b><em>{t(m.part)} · {t(m.level)}{m.score !== undefined ? ` · ${Math.round(m.score * 100)}%` : ""}</em></span></button></li>)}</ul>}
        {items.length > 0 && <button className="vs-ghost" onClick={() => { setActive(-1); api.current?.overview(); }}>{t("Show the whole car")}</button>}
        {items.length > 0 && <span className="vs-drag">{t("Drag to turn · pinch to zoom · tap a mark to jump")}</span>}
        {!!retakes?.length && <div className="vs-retakes"><b>{retakes.length} {retakes.length === 1 ? t("view needs a retake") : t("views need a retake")}</b>
          {retakes.map(r => <div className="vs-retake" key={r.code}><div><span>{r.title}</span><em>{r.why}</em></div><button onClick={() => onRetake?.(r.code)}><Icon n="refresh" size={15} />{t("Retake")}</button></div>)}</div>}
        {!!failed?.length && <div className="vs-retakes">{failed.map(r => <div className="vs-retake" key={r.code}><div><span>{r.title}</span><em>{t("Analysis failed")}</em></div><button onClick={() => onRetry?.(r.code)}>{t("Retry analysis")}</button></div>)}</div>}
        {onPhotos && <button className="vs-ghost" onClick={onPhotos}>{t("See the photo findings")}</button>}
        <button className="g-btn" disabled={sendState !== "idle" || !canSend} onClick={onFinish ?? send}>{sendState === "sending" ? t("Sending…") : !canSend ? t("Retake the views above to submit") : onFinish ? t("Submit") : t("Send to reviewer")}{sendState === "idle" && canSend && <Icon n="arrow" size={20} />}</button>
      </div>}
      {sendState === "sent" && <div className="vs-sent" role="status" aria-live="polite">
        <div className="vs-sent-ring"><Icon n="check" size={40} stroke={3} /></div>
        <b>{t("Sent to reviewer")}</b>
        <span>{t("A reviewer will take about 1 hour to review your inspection.")}</span>
        <small>{t("Taking you to the homepage…")}</small>
        <button className="g-btn" onClick={() => window.location.assign("/")}>{t("Go to homepage")}</button>
      </div>}
    </div>
  </div>;
}
