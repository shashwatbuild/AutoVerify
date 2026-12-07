/** Geometry for the photo viewer. Detection boxes are stored as fractions (0..1) of the ORIGINAL, correctly oriented photo:
 * x, y = top-left corner, w, h = size. Nothing here knows about the screen; the viewer maps those fractions through the same
 * contain-fit, zoom and pan transform that it applies to the image, so a marker cannot drift away from the pixels it describes. */
export type Box = { x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
export type View = { scale: number; tx: number; ty: number };   // tx, ty: offset of the image centre from the stage centre, in stage pixels

export const MIN_SCALE = 1, MAX_SCALE = 8;

/** The largest rectangle with the photo's own proportions that fits the stage. Never stretches, never crops. */
export function fitSize(stage: Size, image: Size): Size {
  if (stage.w <= 0 || stage.h <= 0 || image.w <= 0 || image.h <= 0) return { w: 0, h: 0 };
  const s = Math.min(stage.w / image.w, stage.h / image.h);
  return { w: image.w * s, h: image.h * s };
}

/** Keeps the zoomed photo covering the stage: no panning into empty space, centred on an axis where it is smaller than the stage. */
export function clampView(view: View, fit: Size, stage: Size): View {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale));
  const room = (content: number, frame: number) => Math.max(0, (content * scale - frame) / 2);
  const mx = room(fit.w, stage.w), my = room(fit.h, stage.h);
  return { scale, tx: Math.min(mx, Math.max(-mx, view.tx)), ty: Math.min(my, Math.max(-my, view.ty)) };
}

/** Zoom to `scale`, keeping the stage point (px from the stage centre) under the finger or cursor where it was. */
export function zoomAbout(view: View, scale: number, point: { x: number; y: number }, fit: Size, stage: Size): View {
  const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)), k = next / view.scale;
  return clampView({ scale: next, tx: point.x - (point.x - view.tx) * k, ty: point.y - (point.y - view.ty) * k }, fit, stage);
}

/** Where a fraction of the photo lands on the stage, in px from the stage centre. */
export function toStage(point: { x: number; y: number }, fit: Size, view: View): { x: number; y: number } {
  return { x: (point.x - .5) * fit.w * view.scale + view.tx, y: (point.y - .5) * fit.h * view.scale + view.ty };
}

/** Inverse of `toStage`. */
export function fromStage(point: { x: number; y: number }, fit: Size, view: View): { x: number; y: number } {
  return { x: (point.x - view.tx) / (fit.w * view.scale) + .5, y: (point.y - view.ty) / (fit.h * view.scale) + .5 };
}

/** Only boxes with real, in-bounds geometry are drawn. A box is never invented, and a malformed one is dropped rather than guessed at. */
export function validBox(b: Partial<Box> | null | undefined): b is Box {
  return !!b && [b.x, b.y, b.w, b.h].every(v => typeof v === "number" && Number.isFinite(v))
    && b.w! > 0 && b.h! > 0 && b.x! >= -1e-6 && b.y! >= -1e-6 && b.x! + b.w! <= 1 + 1e-6 && b.y! + b.h! <= 1 + 1e-6;
}

/** The photo's proportions to reserve space for, from known dimensions; a sane default until they are known. Thumbnails clamp extreme strips. */
export function reserveRatio(width?: number, height?: number): number {
  return width && height && width > 0 && height > 0 ? width / height : 4 / 3;
}
