import type { CaptureKind } from "./focusAssistCore";

export type ViewPrediction = { requestedShot: string; targetId: string; matches: boolean | null; modelId: string; calibrated: boolean };
/** A future trained view/part model must supply its identity and an actual observation. COCO is not this model. */
export interface ViewPartAdapter {
  predict(frame: HTMLCanvasElement, target: { shot: string; id: string; kind: CaptureKind }, signal: AbortSignal): Promise<ViewPrediction>;
}
// No suitable trained model is bundled. This intentionally has no always-success implementation.
export const availableViewPartAdapter: ViewPartAdapter | null = null;
