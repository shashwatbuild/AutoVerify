/** Camera + silent MediaRecorder helpers. No audio track is ever requested. */

export function pickMimeType(): string {
  // Feature-detect every candidate. Order only picks a preference: iOS first tries MP4 (H.264); elsewhere WebM
  // first because Chromium's MP4 recorder is newer and can fail if camera resolution changes mid-recording.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const mp4 = ["video/mp4;codecs=avc1", "video/mp4"];
  const webm = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  const candidates = ios ? [...mp4, ...webm] : [...webm, ...mp4];
  for (const c of candidates) if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c)) return c;
  return "";
}

export type CamResult = { stream: MediaStream; synthetic: boolean; info: Record<string, string | number | boolean> };

/** Test mode only: which step the synthetic stream should pretend to show. */
export const fakeState = { shot: "", plate: "", chassis: "" };

export async function openCamera(fake: boolean): Promise<CamResult> {
  if (fake) {
    const c = document.createElement("canvas");
    c.width = 1280; c.height = 720;
    const g = c.getContext("2d")!;
    const t0 = performance.now();
    const draw = () => {
      const t = (performance.now() - t0) / 1000;
      g.fillStyle = `hsl(${(t * 20) % 360} 30% 35%)`; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = "#ddd"; g.fillRect(200 + 80 * Math.sin(t), 250, 880, 220);
      g.fillStyle = "#fff"; g.font = "bold 48px sans-serif";
      g.fillText("SYNTHETIC TEST STREAM (not a camera)", 60, 90);
      g.fillText(t.toFixed(2) + " s", 60, 160);
      const id = fakeState.shot === "FRONT" || fakeState.shot === "REAR" ? fakeState.plate : fakeState.shot === "CHASSIS_NUMBER" ? fakeState.chassis : "";
      if (id) {
        g.fillStyle = "#f5f5f5"; g.fillRect(300, 280, 700, 130); g.fillStyle = "#0a0a0a"; g.font = "bold 84px Arial, sans-serif";
        g.fillText(id, 330, 375);
      }
    };
    draw();
    const timer = window.setInterval(draw, 40); // timer, not rAF: keeps painting when the page is unfocused (test mode only)
    const stream = c.captureStream(30);
    stream.getVideoTracks()[0]?.addEventListener("ended", () => window.clearInterval(timer), { once: true });
    for (const track of stream.getTracks()) {
      const stop = track.stop.bind(track);
      track.stop = () => { window.clearInterval(timer); stop(); };
    }
    return { stream, synthetic: true, info: { source: "synthetic canvas", width: 1280, height: 720, audioTracks: 0 } };
  }
  if (!window.isSecureContext) throw new Error("The camera needs a secure (HTTPS) page.");
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot open the camera. Open the link in Safari or Chrome.");
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30, max: 30 } },   // 4K where the phone and browser offer it (many cap at 1080p): the saved photos are frames of this picture
    audio: false,
  });
  // keep the picture sharp and evenly lit as the phone moves round the car; a browser or camera that does not support a setting just ignores it
  try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: "continuous" }, { exposureMode: "continuous" }, { whiteBalanceMode: "continuous" }] } as unknown as MediaTrackConstraints); } catch { /* optional */ }
  const s = stream.getVideoTracks()[0].getSettings();
  return {
    stream, synthetic: false,
    info: { source: "camera", facingMode: s.facingMode ?? "unknown", width: s.width ?? 0, height: s.height ?? 0, frameRate: s.frameRate ?? 0, audioTracks: stream.getAudioTracks().length },
  };
}

export function explainCameraError(e: unknown): string {
  const n = (e as DOMException)?.name;
  if (n === "NotAllowedError") return "Camera access was blocked. Allow the camera for this site in your browser settings, then tap Try again.";
  if (n === "NotFoundError" || n === "OverconstrainedError") return "No rear camera was found on this device.";
  if (n === "NotReadableError") return "The camera is in use by another app. Close it and try again.";
  return (e as Error)?.message ?? "Could not open the camera.";
}

export type DeadReason = "recorder_error" | "track_ended" | "recorder_stopped" | "recorder_paused";

export class SilentRecorder {
  private rec: MediaRecorder;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private stopping = false;
  private sealedAt: number | null = null;
  private stoppedAt: number | null = null;
  private pausedAt: number | null = null;   // set while WE hold the recorder paused between parts
  private pausedTotal = 0;
  private stopPromise: Promise<Blob> | null = null;
  private videoTrack: MediaStreamTrack | undefined;
  private trackEnded = () => this.die("track_ended");
  readonly mimeType: string;
  error: string | null = null;
  /** Called once if recording can no longer continue (camera revoked, recorder error, OS stopped it). */
  onDead: ((reason: DeadReason) => void) | null = null;
  dead: DeadReason | null = null;

  constructor(stream: MediaStream) {
    if (stream.getAudioTracks().length) throw new Error("Audio track present: recording must be silent");
    this.mimeType = pickMimeType();
    this.rec = new MediaRecorder(stream, this.mimeType ? { mimeType: this.mimeType, videoBitsPerSecond: 6_000_000 } : undefined);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.onerror = () => this.die("recorder_error");
    this.rec.onpause = () => { if (this.sealedAt !== null && !this.stopping) this.die("recorder_paused"); };
    this.videoTrack = stream.getVideoTracks()[0];
    this.videoTrack?.addEventListener("ended", this.trackEnded);
  }
  private die(r: DeadReason) {
    if (this.stopping || this.dead) return;
    this.dead = r; this.error = r; this.onDead?.(r);
  }
  get state(): RecordingState { return this.rec.state; }
  get continuityRequired() { return this.sealedAt !== null; }
  get continuityElapsedMs() { return this.sealedAt === null ? 0 : Math.round((this.stoppedAt ?? performance.now()) - this.sealedAt); }
  /** Once evidence capture begins, neither section controls nor OS pauses can silently cut its timeline. */
  requireContinuity() {
    if (this.sealedAt !== null) return;
    this.resume();
    if (!this.ensureRunning() || this.rec.state !== "recording") throw new Error("Evidence recording is unavailable. Restart the inspection.");
    this.sealedAt = performance.now();
  }
  /** Setup-only pause. Once continuity is required, a pause invalidates the evidence. */
  pause() {
    if (this.sealedAt !== null) { this.die("recorder_paused"); return; }
    if (this.dead || this.pausedAt !== null || this.rec.state !== "recording") return;
    try { this.rec.pause(); this.pausedAt = performance.now(); } catch { this.die("recorder_error"); }
  }
  resume() {
    if (this.dead || this.pausedAt === null) return;
    try { this.rec.resume(); this.pausedTotal += performance.now() - this.pausedAt; this.pausedAt = null; } catch { this.die("recorder_error"); }
  }
  get isPaused() { return this.pausedAt !== null; }
  /** OS pauses are fatal for continuous evidence; legacy non-continuous capture can resume. */
  ensureRunning(): boolean {
    if (this.dead) return false;
    if (this.sealedAt !== null && this.rec.state === "paused") { this.die("recorder_paused"); return false; }
    if (this.rec.state === "paused" && this.pausedAt === null) { try { this.rec.resume(); } catch { this.die("recorder_error"); return false; } }
    if (this.rec.state === "inactive") { this.die("recorder_stopped"); return false; }
    return true;
  }

  start(): Promise<void> {
    return new Promise((res, reject) => {
      const timeout = setTimeout(() => { this.die("recorder_error"); reject(new Error("Video recorder did not start. Restart this inspection.")); }, 5000);
      this.rec.onstart = () => { clearTimeout(timeout); this.startedAt = performance.now(); res(); };
      this.rec.onstop = () => { if (!this.stopping) this.die("recorder_stopped"); };
      try { this.rec.start(1000); } catch (e) { clearTimeout(timeout); reject(e); }
    });
  }
  /** Recorder-clock offset in ms. A capture hint; the server verifies against the decoded video. */
  /** Media time: wall clock minus time spent paused, so it matches the timeline of the saved video. */
  now(): number { const t = this.stoppedAt ?? performance.now(); return Math.round(t - this.startedAt - this.pausedTotal - (this.pausedAt !== null ? t - this.pausedAt : 0)); }

  stop(): Promise<Blob> {
    if (this.stopPromise) return this.stopPromise;
    if (this.stoppedAt === null) this.stoppedAt = performance.now();
    this.stopping = true;
    this.videoTrack?.removeEventListener?.("ended", this.trackEnded);
    this.stopPromise = new Promise((res) => {
      let finished = false;
      const done = () => { if (finished) return; finished = true; clearTimeout(guard); res(new Blob(this.chunks, { type: this.rec.mimeType || this.mimeType || "video/webm" })); };
      const guard = setTimeout(done, 4000);   // some phones never fire `stop`: use what was recorded rather than hang
      if (this.rec.state === "inactive") return done();
      this.rec.onstop = done;
      try { this.rec.stop(); } catch { done(); }
    });
    return this.stopPromise;
  }
}

/** Cheap on-device hints. Uncalibrated: used to guide the user, never to decide. */
export function sampleQuality(video: HTMLVideoElement, canvas: HTMLCanvasElement): { luma: number; sharp: number } {
  const w = 96, h = 72;
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(video, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let sum = 0, grad = 0, prev = 0;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    sum += y;
    grad += Math.abs(y - prev); prev = y;
  }
  const n = d.length / 4;
  return { luma: +(sum / n / 255).toFixed(3), sharp: +(grad / n).toFixed(2) };
}

export function grabFrame(video: HTMLVideoElement): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = video.videoWidth || 1280; c.height = video.videoHeight || 720;
  c.getContext("2d")!.drawImage(video, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("frame grab failed"))), "image/jpeg", 0.92));
}
