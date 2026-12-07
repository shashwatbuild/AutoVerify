/** Car detector that runs on the phone (COCO-SSD, TensorFlow.js). The weights are served from /models/coco-ssd, so nothing is fetched
 * from anywhere else and nothing about the photo leaves the phone for this check. It tells us whether a car is in view and how big. */
import type { ObjectDetection } from "@tensorflow-models/coco-ssd";

export type CarBox = { x: number; y: number; w: number; h: number; score: number; area: number; edges: number; screen?: boolean };
let model: Promise<ObjectDetection | null> | null = null;

/** Explicit retry after an unavailable model; callers wait for existing inference to settle. */
export function resetCarModel() { const previous = model; model = null; void previous?.then(m => m?.dispose()).catch(() => {}); }

export function loadCarModel(): Promise<ObjectDetection | null> {
  model ??= (async () => {
    try {
      const tf = await import("@tensorflow/tfjs-core");
      await import("@tensorflow/tfjs-backend-webgl"); await import("@tensorflow/tfjs-backend-cpu");
      try { await tf.setBackend("webgl"); } catch { await tf.setBackend("cpu"); }
      await tf.ready();
      const coco = await import("@tensorflow-models/coco-ssd");
      return await coco.load({ modelUrl: "/models/coco-ssd/model.json" });
    } catch (e) { console.warn("car model failed to load", e); return null; }   // no model: the guide still works, it just can't say where the car is
  })();
  return model;
}

/** The biggest car-like object (car, truck, bus) in the picture, as fractions of the frame. Null if none, or if there is no model. */
export async function detectCar(src: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement): Promise<CarBox | null | undefined> {
  const m = await loadCarModel();
  if (!m) return undefined;
  const w = (src as HTMLVideoElement).videoWidth || (src as HTMLImageElement).naturalWidth || (src as HTMLCanvasElement).width;
  const h = (src as HTMLVideoElement).videoHeight || (src as HTMLImageElement).naturalHeight || (src as HTMLCanvasElement).height;
  if (!w || !h) return null;
  let preds;
  try { preds = await m.detect(src as any, 6, 0.35); }
  catch (e) {
    // Some phone GPUs accept the WebGL backend but fail when running it: retry once on the CPU backend.
    try { const tf = await import("@tensorflow/tfjs-core"); await tf.setBackend("cpu"); await tf.ready(); preds = await m.detect(src as any, 6, 0.35); }
    catch (e2) { console.warn("car check failed", e, e2); return undefined; }
  }
  let best: CarBox | null = null;
  const screens: [number, number, number, number][] = [];   // TVs, laptops and phones in view: a car inside one of them is a picture of a car
  for (const p of preds) if (["tv", "laptop", "cell phone"].includes(p.class)) { const [x, y, bw, bh] = p.bbox; screens.push([x / w, y / h, (x + bw) / w, (y + bh) / h]); }
  for (const p of preds) {
    if (!["car", "truck", "bus"].includes(p.class)) continue;
    const [x, y, bw, bh] = p.bbox;
    const box = { x: Math.max(0, x / w), y: Math.max(0, y / h), w: Math.min(1, bw / w), h: Math.min(1, bh / h), score: p.score, area: 0, edges: 0 };
    box.area = box.w * box.h;
    const m2 = 0.02;   // how many sides of the picture the car touches: a cut-off car touches them
    box.edges = (box.x < m2 ? 1 : 0) + (box.y < m2 ? 1 : 0) + (box.x + box.w > 1 - m2 ? 1 : 0) + (box.y + box.h > 1 - m2 ? 1 : 0);
    if (!best || box.area > best.area) best = box;
  }
  if (best) {
    const b = best, ox = (a: number[]) => Math.max(0, Math.min(b.x + b.w, a[2]) - Math.max(b.x, a[0])) * Math.max(0, Math.min(b.y + b.h, a[3]) - Math.max(b.y, a[1]));
    b.screen = screens.some((a) => ox(a) >= 0.6 * b.area);   // most of the car lies inside a screen
  }
  return best;
}
