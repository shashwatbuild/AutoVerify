import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export type Body = "hatch" | "sedan" | "suv";
export type PartState = "idle" | "next" | "done" | "retake" | "noticed";
export type Car3DHandle = { focus: (shot: string) => void; flash: (shot: string) => void };
type Props = {
  body: Body; paint?: string; states: Record<string, PartState>; scan?: boolean; autoRotate?: boolean; interactive?: boolean;
  onPick?: (shot: string) => void; onUnsupported?: () => void; className?: string;
};

const HOLO = "#5cd0ff";
const STATE_COLOUR: Record<Exclude<PartState, "idle" | "next">, string> = { done: "#34e0a1", retake: "#ff5d5d", noticed: "#ffc857" };
/** The ten body regions the customer can tap. The dashboard and chassis pins are separate. */
const REGION_SHOT = ["FRONT", "ENGINE_BAY", "FRONT_LEFT_45", "FRONT_RIGHT_45", "LEFT_SIDE", "RIGHT_SIDE", "REAR_LEFT_45", "REAR_RIGHT_45", "REAR", "ROOF_AND_GLASS"];

// Side-view dimensions per body style (metres). The car faces +x; its right side is +z, its left side is -z.
type Dim = { L: number; W: number; g: number; belt: number; hood: number; roofY: number; roofF: number; roofR: number; tailBase: number; deck: number; wr: number; ws: number };
const DIMS: Record<Body, Dim> = {
  hatch: { L: 3.9, W: 1.74, g: 0.2, belt: 0.74, hood: 0.9, roofY: 1.5, roofF: 0.15, roofR: -0.95, tailBase: -1.5, deck: 0.98, wr: 0.31, ws: 0.72 },
  sedan: { L: 4.55, W: 1.82, g: 0.17, belt: 0.74, hood: 0.92, roofY: 1.44, roofF: 0.35, roofR: -0.72, tailBase: -1.5, deck: 0.96, wr: 0.33, ws: 1.0 },
  suv: { L: 4.3, W: 1.86, g: 0.28, belt: 0.88, hood: 1.08, roofY: 1.72, roofF: 0.3, roofR: -1.6, tailBase: -1.7, deck: 1.22, wr: 0.37, ws: 0.92 },
};

const holoVert = "varying vec3 vN; varying vec3 vV; varying vec3 vL; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vL = position; gl_Position = projectionMatrix * mv; }";
// One shader for the body surface and its scan lines. Which part a pixel belongs to is worked out from its position, so the
// part borders are crisp and the colours (grey/green/red/amber) fill exactly the panel the customer tapped.
const holoFrag = `uniform vec4 uT; uniform float uWs; uniform float uTail; uniform float uBelt; uniform float uHalf; uniform float uTime; uniform float uBandX; uniform float uScan; uniform float uAlpha; uniform float uIsLine;
uniform vec3 uCol[10]; uniform float uGl[10]; varying vec3 vN; varying vec3 vV; varying vec3 vL;
int regionOf(vec3 p){ float x = p.x; bool right = p.z > 0.;
  if (x > uT.x) return 0; if (x < uT.w) return 8;
  if (p.y > uBelt + 0.01) { if (x < uT.y && x > uT.z && abs(p.z) > uHalf * 0.5) return right ? 5 : 4; if (x > uWs) return 1; if (x > uTail) return 9; return 8; }
  if (x > uT.y) return right ? 3 : 2; if (x > uT.z) return right ? 5 : 4; return right ? 7 : 6; }
void main(){ int r = regionOf(vL); vec3 c = uCol[r]; float g = uGl[r];
  float f = uIsLine > .5 ? .45 : pow(1. - abs(dot(normalize(vN), normalize(vV))), 2.0);
  float line = .5 + .5 * sin(vL.y * 70. - uTime * 1.5);
  float d1 = min(min(abs(vL.x - uT.x), abs(vL.x - uT.y)), min(abs(vL.x - uT.z), abs(vL.x - uT.w)));
  float s = (1. - smoothstep(0., .012, d1)) + (1. - smoothstep(0., .009, abs(vL.y - uBelt))) + (1. - smoothstep(0., .012, abs(vL.x - uWs))) * step(uBelt, vL.y);
  s = clamp(s, 0., 1.);
  float band = uScan * exp(-pow((vL.x - uBandX) * 2.2, 2.));
  float a = uAlpha * (0.10 + 0.9 * f) * (0.85 + 0.15 * line) + s * 0.3 * uAlpha + g * 0.28 + band * 0.5;
  vec3 col = c * (0.55 + 1.1 * f + g * 0.9 + s * 0.7) + vec3(0.2, 0.6, 0.8) * band;
  gl_FragColor = vec4(col, clamp(a, 0., 0.95)); }`;

function regionOf(d: Dim, p: THREE.Vector3): number {
  const xF = d.L / 2, xR = -d.L / 2, wf = xF - 0.72, wr = xR + 0.72;
  const xA = xF - 0.4, xB = wf - 0.55, xC = wr + 0.55, xD = xR + 0.4, right = p.z > 0;
  if (p.x > xA) return 0;
  if (p.x < xD) return 8;
  if (p.y > d.belt + 0.01) { if (p.x < xB && p.x > xC && Math.abs(p.z) > d.W / 4) return right ? 5 : 4; if (p.x > d.ws) return 1; if (p.x > d.tailBase) return 9; return 8; }
  if (p.x > xB) return right ? 3 : 2;
  if (p.x > xC) return right ? 5 : 4;
  return right ? 7 : 6;
}

function labelTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgba(6,16,28,.85)"; g.beginPath(); g.arc(64, 64, 54, 0, Math.PI * 2); g.fill();
  g.lineWidth = 4; g.strokeStyle = "#5cd0ff"; g.stroke();
  g.fillStyle = "#dff6ff"; g.font = "600 36px -apple-system, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** The whole body as ONE smooth lofted surface: a side profile (hood, windscreen, roof, rear) swept with rounded cross-sections. */
function buildBody(d: Dim) {
  const xF = d.L / 2, xR = -d.L / 2, half = d.W / 2;
  const key: [number, number][] = [[xR, d.belt], [xR + 0.25, d.deck - 0.02], [d.tailBase, d.deck], [d.roofR, d.roofY - 0.03], [d.roofF, d.roofY], [d.ws, d.hood], [xF - 0.5, d.belt + 0.1], [xF, d.belt - 0.01]];
  const curve = new THREE.CatmullRomCurve3(key.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, "centripetal");
  const table = curve.getPoints(600);
  const topAt = (x: number) => {
    let lo = 0, hi = table.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (table[m].x < x) lo = m; else hi = m; }
    const a = table[lo], b = table[hi];
    return a.y + ((x - a.x) / ((b.x - a.x) || 1)) * (b.y - a.y);
  };
  const N = 120, M = 48;
  const pos = new Float32Array((N + 1) * M * 3);
  const mix = (a: number, b: number, k: number) => a + (b - a) * k;
  for (let i = 0; i <= N; i++) {
    const x = xR + (i / N) * d.L, t = Math.min(x - xR, xF - x);
    const w = half * Math.pow(Math.min(1, t / 0.55), 0.42) + 0.012;
    const yTop = Math.max(topAt(x), d.g + 0.35);
    const yb = d.g + 0.16 * Math.exp(-Math.pow(t / 0.4, 2));
    const yBt = Math.min(d.belt, yTop - 0.08);
    const h1 = yBt - yb, h2 = yTop - yBt;
    const cab = Math.min(1, Math.max(0, (yTop - (d.belt + 0.14)) / (d.roofY - d.belt - 0.14)));
    const wt = w * (0.9 - 0.2 * cab), wb = w * 0.86;
    const r: [number, number][] = [[0, yb], [wb * 0.7, yb], [wb, yb + 0.14 * h1], [w, yb + 0.55 * h1], [w, yBt], [mix(w, wt, 0.55), yBt + 0.45 * h2], [wt, yBt + 0.9 * h2], [wt * 0.55, yTop], [0, yTop]];
    const ring = [...r, ...r.slice(1, -1).reverse().map(([z, y]) => [-z, y] as [number, number])];
    const c2 = new THREE.CatmullRomCurve3(ring.map(([z, y]) => new THREE.Vector3(x, y, z)), true, "centripetal");
    const pts = c2.getPoints(M);
    for (let j = 0; j < M; j++) { pos[(i * M + j) * 3] = x; pos[(i * M + j) * 3 + 1] = pts[j].y; pos[(i * M + j) * 3 + 2] = pts[j].z; }
  }
  const idx: number[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = i * M + j, b = i * M + ((j + 1) % M), c = (i + 1) * M + j, e = (i + 1) * M + ((j + 1) % M);
    idx.push(a, c, b, b, c, e);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  // scan lines: every 5th cross-section and every 6th length-wise line
  const li: number[] = [];
  for (let i = 0; i <= N; i += 5) for (let j = 0; j < M; j++) li.push(i * M + j, i * M + ((j + 1) % M));
  for (let j = 0; j < M; j += 6) for (let i = 0; i < N; i++) li.push(i * M + j, (i + 1) * M + j);
  const lg = new THREE.BufferGeometry(); lg.setAttribute("position", geo.getAttribute("position")); lg.setIndex(li);
  return { geo, lg };
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const SHOT_VIEW: Record<string, [number, number]> = { // azimuth (rad, 0 = right side, pi/2 = front), polar
  FRONT: [Math.PI / 2, 1.25], FRONT_RIGHT_45: [Math.PI / 4, 1.2], RIGHT_SIDE: [0, 1.3], REAR_RIGHT_45: [-Math.PI / 4, 1.2], REAR: [-Math.PI / 2, 1.25],
  REAR_LEFT_45: [-3 * Math.PI / 4, 1.2], LEFT_SIDE: [Math.PI, 1.3], FRONT_LEFT_45: [3 * Math.PI / 4, 1.2],
  ROOF_AND_GLASS: [0.9, 0.6], ODOMETER: [0.2, 0.85], CHASSIS_NUMBER: [0.6, 0.85], ENGINE_BAY: [Math.PI / 2 - 0.35, 0.8],
};

const Car3D = forwardRef<Car3DHandle, Props>(function Car3D(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef(props); live.current = props;
  const api = useRef<Car3DHandle>({ focus: () => {}, flash: () => {} });
  useImperativeHandle(ref, () => ({ focus: (s) => api.current.focus(s), flash: (s) => api.current.flash(s) }), []);
  const key = `${props.body}|${props.paint ?? ""}`;

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch { live.current.onUnsupported?.(); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.cssText = "width:100%;height:100%;display:block;touch-action:none;outline:none";
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);
    const target = new THREE.Vector3(0, 0.62, 0);
    camera.position.set(4.9, 2.2, 4.9); camera.lookAt(target);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(target); controls.enablePan = false; controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.minDistance = 4.2; controls.maxDistance = 9; controls.minPolarAngle = 0.35; controls.maxPolarAngle = 1.5;
    controls.rotateSpeed = 0.8; controls.enableZoom = live.current.interactive !== false;
    controls.enableRotate = live.current.interactive !== false;

    const d = DIMS[live.current.body];
    const xF = d.L / 2, xR = -d.L / 2, half = d.W / 2, wf = xF - 0.72, wrr = xR + 0.72;
    const idle = new THREE.Color(HOLO);
    const timeU = { value: 0 };
    const colU = { value: Array.from({ length: 10 }, () => new THREE.Color(HOLO)) };
    const glU = { value: new Array(10).fill(0) as number[] };
    const bandU = { value: 0 }, scanU = { value: 0 };
    const mkMat = (alpha: number, isLine: number) => new THREE.ShaderMaterial({
      vertexShader: holoVert, fragmentShader: holoFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: {
        uT: { value: new THREE.Vector4(xF - 0.4, wf - 0.55, wrr + 0.55, xR + 0.4) }, uWs: { value: d.ws }, uTail: { value: d.tailBase }, uBelt: { value: d.belt }, uHalf: { value: half },
        uTime: timeU, uBandX: bandU, uScan: scanU, uAlpha: { value: alpha }, uIsLine: { value: isLine }, uCol: colU, uGl: glU,
      },
    });

    const root = new THREE.Group(); scene.add(root);
    const car = new THREE.Group(); root.add(car);
    const { geo, lg } = buildBody(d);
    const body = new THREE.Mesh(geo, mkMat(0.5, 0));
    car.add(body, new THREE.LineSegments(lg, mkMat(0.95, 1)));

    // wheels: wireframe tyre, rim and spokes, visible through the body like an X-ray
    const lineMat = new THREE.LineBasicMaterial({ color: HOLO, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
    for (const x of [wf, wrr]) for (const sd of [1, -1]) {
      const g = new THREE.Group(); g.position.set(x, d.wr, sd * (half - 0.2));
      g.add(new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.TorusGeometry(d.wr - 0.09, 0.09, 6, 28)), lineMat));
      const rim = new THREE.CylinderGeometry(d.wr * 0.62, d.wr * 0.62, 0.1, 22, 1); rim.rotateX(Math.PI / 2);
      g.add(new THREE.LineSegments(new THREE.EdgesGeometry(rim, 10), lineMat));
      const sp: number[] = [];
      for (let i = 0; i < 5; i++) { const t = (i / 5) * Math.PI * 2; sp.push(0, 0, 0, Math.cos(t) * d.wr * 0.6, Math.sin(t) * d.wr * 0.6, 0); }
      const spg = new THREE.BufferGeometry(); spg.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
      g.add(new THREE.LineSegments(spg, lineMat));
      car.add(g);
      // wheel arch outline on the flank
      const arc: number[] = [];
      for (let k = 0; k < 24; k++) {
        const a0 = (k / 24) * Math.PI, a1 = ((k + 1) / 24) * Math.PI, ra = d.wr + 0.05;
        arc.push(x + Math.cos(a0) * ra, d.wr + Math.sin(a0) * ra, sd * (half - 0.005), x + Math.cos(a1) * ra, d.wr + Math.sin(a1) * ra, sd * (half - 0.005));
      }
      const ag = new THREE.BufferGeometry(); ag.setAttribute("position", new THREE.Float32BufferAttribute(arc, 3));
      car.add(new THREE.LineSegments(ag, lineMat));
    }
    // lamps and mirrors
    const lampMats: { m: THREE.MeshBasicMaterial; front: boolean; base: string }[] = [];
    const lamp = (x: number, y: number, z: number, sx: number, sy: number, sz: number, col: string, front: boolean) => {
      const m = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
      lampMats.push({ m, front, base: col });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); mesh.position.set(x, y, z); car.add(mesh);
    };
    const wAt = (x: number) => half * Math.pow(Math.min(1, Math.min(x - xR, xF - x) / 0.55), 0.42);
    for (const s of [1, -1]) {
      lamp(xF - 0.2, d.belt - 0.03, s * wAt(xF - 0.2) * 0.62, 0.12, 0.07, 0.3, "#d4f6ff", true);
      lamp(xR + 0.2, d.belt + 0.02, s * wAt(xR + 0.2) * 0.62, 0.1, 0.09, 0.3, "#ff8a8a", false);
      const mir = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.1, 0.1, 0.16)), lineMat);
      mir.position.set(d.ws - 0.12, d.belt + 0.14, s * (half * 0.9 + 0.06)); car.add(mir);
    }
    // pins for the two close-ups
    const pins: THREE.Sprite[] = [];
    const pin = (shot: string, text: string, p: [number, number, number]) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(text), depthTest: false, transparent: true }));
      sp.scale.setScalar(0.3); sp.position.set(...p); sp.renderOrder = 10; sp.userData = { shot }; car.add(sp); pins.push(sp);
    };
    pin("ODOMETER", "km", [d.ws - 0.5, d.belt + 0.4, half * 0.4]);
    pin("CHASSIS_NUMBER", "VIN", [d.ws + 0.35, d.hood + 0.18, -half * 0.45]);

    // ground
    const grid = new THREE.PolarGridHelper(3.4, 16, 7, 96, new THREE.Color("#2f8fb8"), new THREE.Color("#1d5f80"));
    (grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = 0.35; grid.position.y = 0.004; scene.add(grid);
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.38, 3.41, 128), new THREE.MeshBasicMaterial({ color: HOLO, transparent: true, opacity: 0.5, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; scene.add(ring);
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(2.9, 2.915, 128, 1, 0, Math.PI * 1.3), new THREE.MeshBasicMaterial({ color: HOLO, transparent: true, opacity: 0.4, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    ring2.rotation.x = -Math.PI / 2; ring2.position.y = 0.012; scene.add(ring2);

    const cur: Record<string, { c: THREE.Color; flash: number }> = {};
    for (const s of [...REGION_SHOT, "ODOMETER", "CHASSIS_NUMBER"]) cur[s] = { c: idle.clone(), flash: 0 };
    const tmp = new THREE.Color();

    let goal: { th: number; ph: number } | null = null;
    let lastTouch = -1e9;
    const spherical = new THREE.Spherical();
    const offs = new THREE.Vector3();
    const angle = (to: number, from: number) => { let a = to - from; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
    api.current = {
      focus: (shot) => { const v = SHOT_VIEW[shot]; if (!v) return; offs.copy(camera.position).sub(target); spherical.setFromVector3(offs); goal = { th: v[0], ph: v[1] }; lastTouch = performance.now(); },
      flash: (shot) => { if (cur[shot]) cur[shot].flash = 1; },
    };
    controls.addEventListener("start", () => { goal = null; lastTouch = performance.now(); });

    // tap vs drag
    let down: { x: number; y: number; t: number } | null = null;
    const ray = new THREE.Raycaster(); const ndc = new THREE.Vector2();
    const pickAt = (cx: number, cy: number): string | undefined => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const pinHit = ray.intersectObjects(pins, false)[0];
      if (pinHit) return pinHit.object.userData.shot as string;
      const hit = ray.intersectObject(body, false)[0];
      if (!hit) return undefined;
      return REGION_SHOT[regionOf(d, body.worldToLocal(hit.point.clone()))];
    };
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
    const onUp = (e: PointerEvent) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null;
      if (moved > 8 || dt > 600) return;
      const s = pickAt(e.clientX, e.clientY);
      if (s) { cur[s].flash = 1; live.current.onPick?.(s); }
    };
    let hoverShot: string | undefined;
    const onMove = (e: PointerEvent) => { if (e.pointerType === "mouse") { hoverShot = pickAt(e.clientX, e.clientY); renderer.domElement.style.cursor = hoverShot ? "pointer" : "grab"; } };
    const cv = renderer.domElement;
    if (live.current.onPick) { cv.addEventListener("pointerdown", onDown); cv.addEventListener("pointerup", onUp); cv.addEventListener("pointermove", onMove); }

    const resize = () => { const w = el.clientWidth || 300, h = el.clientHeight || 300; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = Math.min(66, Math.max(30, (2 * Math.atan(0.36 / (w / h)) * 180) / Math.PI)); camera.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();

    const t0 = performance.now();
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      const now = performance.now(), t = (now - t0) / 1000, p = live.current;
      const ie = ease(Math.min(1, t / 1.6));
      root.rotation.y = (1 - ie) * -1.4; root.scale.setScalar(0.88 + 0.12 * ie); car.position.y = (1 - ie) * 0.25;
      ring.rotation.z = t * 0.1; ring2.rotation.z = -t * 0.5; timeU.value = t;
      if (goal) {
        offs.copy(camera.position).sub(target); spherical.setFromVector3(offs);
        spherical.theta += angle(goal.th, spherical.theta) * 0.09; spherical.phi += (goal.ph - spherical.phi) * 0.09;
        offs.setFromSpherical(spherical); camera.position.copy(target).add(offs);
        if (Math.abs(angle(goal.th, spherical.theta)) < 0.01 && Math.abs(goal.ph - spherical.phi) < 0.01) goal = null;
      }
      controls.autoRotate = !!p.autoRotate && !goal && now - lastTouch > 3500; controls.autoRotateSpeed = 1.1;
      controls.update();
      // a slow scan band always sweeps the body; faster and brighter while we analyse
      scanU.value = p.scan ? 1.4 : 0.45; bandU.value = xR + ((t * (p.scan ? 0.55 : 0.18)) % 1) * d.L;
      for (const shot of Object.keys(cur)) {
        const st = p.states[shot] ?? "idle", c = cur[shot];
        c.c.lerp(st === "idle" || st === "next" ? idle : tmp.set(STATE_COLOUR[st]), 0.12);
        let em = st === "done" ? 0.35 : st === "retake" ? 0.5 : st === "noticed" ? 0.5 : 0;
        if (st === "next") em = 0.25 + 0.25 * (0.5 + 0.5 * Math.sin(t * 3.2));
        if (st === "retake" || st === "noticed") em += 0.2 * (0.5 + 0.5 * Math.sin(t * 3.6));
        if (hoverShot === shot) em += 0.2;
        c.flash = Math.max(0, c.flash - 0.03); em += c.flash * 1.1;
        const ri = REGION_SHOT.indexOf(shot);
        if (ri >= 0) { colU.value[ri].copy(c.c); glU.value[ri] = em; }
      }
      for (const sp of pins) {
        const c = cur[sp.userData.shot], st = p.states[sp.userData.shot] ?? "idle";
        sp.scale.setScalar(0.3 * (1 + 0.1 * Math.sin(t * 3) + c.flash * 0.4));
        sp.material.color.set(st === "idle" || st === "next" ? "#ffffff" : STATE_COLOUR[st]);
      }
      for (const l of lampMats) { const st = p.states[l.front ? "FRONT" : "REAR"] ?? "idle"; l.m.color.set(st === "idle" || st === "next" ? l.base : STATE_COLOUR[st]); }
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
      cv.removeEventListener("pointerdown", onDown); cv.removeEventListener("pointerup", onUp); cv.removeEventListener("pointermove", onMove);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => { (x as THREE.MeshBasicMaterial).map?.dispose?.(); x.dispose(); });
      });
      renderer.dispose(); renderer.forceContextLoss();
      el.removeChild(renderer.domElement);
    };
  }, [key]);

  return <div ref={host} className={props.className ?? "cx-car3d"} role="img" aria-label={`3D ${props.body === "suv" ? "SUV" : props.body === "sedan" ? "sedan" : "hatchback"}. Drag to turn it.`} />;
});
export default Car3D;
