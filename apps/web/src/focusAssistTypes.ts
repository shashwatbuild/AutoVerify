import type { ShotCfg } from "./api";
import type { Look, Motion, Voice } from "./sense";
import type { Heading } from "./sides";
import type { PixelQuality, Region, VerificationMethod } from "./focusAssistCore";

export type PhotoMetadata = {
  capture_id: string; requested_shot: string; target_id: string; classification: "overview" | "detail";
  purpose: "overview" | "detail" | "anchor"; panel: string | null; captured_at: string;
  video_offset_ms: number | null; section_offset_ms: number; width: number; height: number;
  quality: PixelQuality; quality_passed: boolean; verification_method: VerificationMethod; heuristic_view_match: boolean | null;
  trigger: "auto" | "manual"; source: "video_frame" | "image_capture"; region: Region; video_source_crop?: Region;
  replaces_capture_id: string | null; model_id: string | null;
};
export type FocusPhoto = { metadata: PhotoMetadata; blob: Blob; url: string; targetTitle: string; contentHash?: string };
export type Reshoot = { session_id: string; target: string; plate_display: string };
export type WalkMeta = { reshootSessionId?: string; captureProtocol?: "paired-v2" | "manual-single-v1"; motion: number | null; flow: number; corr: number | null; heldMs: number;
  routeStatus?: string; routeProgressDeg?: number; routeReversals?: number; routeSensorGaps?: number; routeClosure?: string;
  wideFrameAtMs?: number; detailAtMs?: number; heading?: number | null; acceleration?: number | null; sideCheck?: string;
  returnWideAtMs?: number; endHeading?: number | null; wideConfirmation?: string; photos?: FocusPhoto[] };
export type FocusAssistProps = {
  reshoot?: Reshoot; onPlate?: (image: Blob) => Promise<void>;
  continuousEvidence?: boolean; shots: ShotCfg[]; stream: MediaStream | null; sim: boolean; demo: boolean; caseId?: string; token: string;
  voice: Voice; voiceOn: boolean; onVoice: () => void; heading: Heading; motion: Motion; baseHeading: React.MutableRefObject<number | null>;
  onStart: () => number; onPause: () => void;
  onSegment: (code: string, blob: Blob, still: Blob | null, start: number, quality: Look | null, hash: string, meta: WalkMeta, final?: boolean) => Promise<void>;
  onDone: () => void; onExit: () => void;
};
