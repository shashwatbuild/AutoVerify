import { measurePixels, type PixelQuality, type Region } from "./focusAssistCore";

export function sampleRegion(source: CanvasImageSource, width: number, height: number, region: Region, previous?: Float32Array) {
  const canvas = document.createElement("canvas"); canvas.width = 192; canvas.height = 144;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g || width <= 0 || height <= 0) throw new Error("Camera frame is not ready");
  g.drawImage(source, width * region.x, height * region.y, width * region.w, height * region.h, 0, 0, canvas.width, canvas.height);
  return measurePixels(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, previous);
}
export function fullFrameCanvas(video: HTMLVideoElement): HTMLCanvasElement {
  if (!video.videoWidth || !video.videoHeight) throw new Error("Camera frame is not ready");
  const canvas = document.createElement("canvas"); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext("2d")!.drawImage(video, 0, 0); return canvas;
}

export function visibleFrameCanvas(video: HTMLVideoElement, crop: Region): HTMLCanvasElement {
  if (!video.videoWidth || !video.videoHeight) throw new Error("Camera frame is not ready");
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(video.videoWidth * crop.w)); canvas.height = Math.max(1, Math.round(video.videoHeight * crop.h));
  canvas.getContext("2d")!.drawImage(video, video.videoWidth * crop.x, video.videoHeight * crop.y, video.videoWidth * crop.w, video.videoHeight * crop.h, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function cropCanvas(source: HTMLCanvasElement, crop: Region): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * crop.w)); canvas.height = Math.max(1, Math.round(source.height * crop.h));
  canvas.getContext("2d")!.drawImage(source, source.width * crop.x, source.height * crop.y, source.width * crop.w, source.height * crop.h, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A quarter turn clockwise: a portrait canvas becomes landscape. */
export function rotateQuarter(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas"); canvas.width = source.height; canvas.height = source.width;
  const ctx = canvas.getContext("2d")!; ctx.translate(canvas.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(source, 0, 0);
  return canvas;
}
/** The same area of the picture after that quarter turn (fractions of the photo). */
export function rotateRegion(r: Region): Region { return { x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w }; }

function jpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("Photo could not be saved. Try again.")), "image/jpeg", .92));
}
export async function decodePhoto(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try { const bitmap = await createImageBitmap(blob); return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }; } catch { /* Safari falls back to Image */ }
  }
  const url = URL.createObjectURL(blob), image = new Image();
  try {
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("Photo could not be read")); image.src = url; });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) { URL.revokeObjectURL(url); throw e; }
}
type StillCapture = { takePhoto: () => Promise<Blob> };
type ImageCaptureConstructor = new (track: MediaStreamTrack) => StillCapture;
export async function capturePhoto(video: HTMLVideoElement, stream: MediaStream, continuous: boolean, region: Region, signal: AbortSignal, crop: Region = { x: 0, y: 0, w: 1, h: 1 }): Promise<{ blob: Blob; width: number; height: number; quality: PixelQuality; source: "video_frame" | "image_capture"; rotated: boolean; region: Region }> {
  // takePhoto can interrupt/reconfigure tracks on some devices. Continuous evidence always uses the frame fallback.
  const ImageCapture = (window as unknown as { ImageCapture?: ImageCaptureConstructor }).ImageCapture;
  let canvas = fullFrameCanvas(video), source: "video_frame" | "image_capture" = "video_frame";
  if (!continuous && ImageCapture && stream.getVideoTracks()[0]?.readyState === "live") {
    let timeout = 0;
    try {
      const blob = await Promise.race([new ImageCapture(stream.getVideoTracks()[0]).takePhoto(), new Promise<never>((_, reject) => { timeout = window.setTimeout(() => reject(new Error("Still capture timed out")), 3000); })]);
      if (signal.aborted) throw new DOMException("Capture cancelled", "AbortError");
      const photo = await decodePhoto(blob);
      try {
        // Match the complete preview aspect, using a centered crop only if the native still has a different aspect.
        const aspect = video.videoWidth / video.videoHeight;
        const w = Math.min(photo.width, photo.height * aspect), h = w / aspect;
        const scale = Math.min(1, 3840 / Math.max(w, h));   // a phone's native 12 MP still is 5 to 8 MB: eight of them over mobile data stall the upload. 3840 px (4K) keeps small damage visible.
        canvas = document.createElement("canvas"); canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
        canvas.getContext("2d")!.drawImage(photo.source, (photo.width - w) / 2, (photo.height - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
        source = "image_capture";
      } finally { photo.close(); }
    } catch (e) { if (signal.aborted) throw e; /* Feature failed: exact video frame is the supported fallback. */ }
    finally { window.clearTimeout(timeout); }
  }
  if (signal.aborted) throw new DOMException("Capture cancelled", "AbortError");
  canvas = cropCanvas(canvas, crop);
  const rotated = canvas.height > canvas.width;   // every saved photo is landscape: a phone held upright is turned a quarter turn clockwise
  if (rotated) { canvas = rotateQuarter(canvas); region = rotateRegion(region); }
  const blob = await jpeg(canvas);
  // Validate the encoded image, not just the live preview immediately before it.
  const saved = await decodePhoto(blob);
  try { return { blob, width: saved.width, height: saved.height, quality: sampleRegion(saved.source, saved.width, saved.height, region).quality, source, rotated, region }; }
  finally { saved.close(); }
}
