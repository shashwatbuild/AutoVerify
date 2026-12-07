import { startInspectionSensors } from "./sensorSetup";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import { explainCameraError, fakeState, openCamera, SilentRecorder } from "./recorder";
import { dhash } from "./sides";
import { detectCar, resetCarModel, type CarBox } from "./detect";
import { EXPECT, testMode } from "./viewguard";
import { confirmWideView, repeatedOpposite, type WideView } from "./captureGuidance";
import { SHOT_EXAMPLES } from "./shotExamples";
import { checkDaylight } from "./daylight";
import { capturePhoto, visibleFrameCanvas, sampleRegion } from "./focusAssistCamera";
import { availableViewPartAdapter } from "./focusViewAdapter";
import { CaptureController, manualCapturePlan, composeRegions, guideInFrame, closingLoopHolds, LOOP_WAIT_MS, daylightAllowed, FOCUS_DEFAULTS, qualityChecks, type CapturePhase, type Checks, type PixelQuality, type Region } from "./focusAssistCore";
import type { FocusAssistProps, FocusPhoto, WalkMeta } from "./focusAssistTypes";
import "./focus-assist.css";
import { angleAccepted, nextCaptureIndex, duplicateCapture, framingCheck, captureDirection, cameraPresentation, withoutCapture } from "./focusAssistCore";
import { SegmentedGuide } from "./SegmentedGuide";
import CaptureProgress from "./CaptureProgress";
import { isLandscapeNow } from "./orient";
import { needsRotation, unlockLandscape } from "./landscapeLock";
import { WalkRouteGuard } from "./walkRouteGuard";
import { retakeNavigation } from "./retakeNavigation";
import "./landscape-camera.css";
import "./device-rotation.css";
import { useDeviceRotation } from "./deviceRotation";

const EMPTY: Checks = { light: false, sharp: false, steady: false, framing: false, confirmed: false, message: "Opening camera…", glareWarning: false };
type Session = { shot: string; recorder: SilentRecorder; start: number; wide: WideView | null; photos: Map<string, FocusPhoto>; clip?: Blob; invalid: boolean; lost?: boolean };
type Detector = { box: CarBox | null | undefined; pending: boolean; at: number; carAt?: number; failed?: boolean };
const CAR_MEMORY_MS = 20000;
/** The on-phone car detector no longer gates the camera: it refused photos with the car in frame. The shutter works whenever the camera is ready and the phone is landscape. */
const CAR_CHECK = false;

export default function FocusAssist(props: FocusAssistProps) {
  const { t, language, setLanguage } = useLanguage();
  const plan = useMemo(() => manualCapturePlan(props.shots), [props.shots]);
  const [finished, setFinished] = useState(false);
  const walkGuard = useRef(new WalkRouteGuard()), walkStarted = useRef(false);
  const [reshootStage, setReshootStage] = useState<"plate" | "navigate" | "ready">(props.reshoot ? "plate" : "ready");
  const [simulatedAlignment, setSimulatedAlignment] = useState(false);
  const navHold = useRef<number | null>(null);
  const [routeCheck, setRouteCheck] = useState(() => walkGuard.current.check("FRONT"));
  const menu = useRef<HTMLDetailsElement>(null);
  const [panelHeight, setPanelHeight] = useState(236);
  const deviceRot = useDeviceRotation(!props.sim);
  const [paused, setPaused] = useState(true), [uploadedShots, setUploadedShots] = useState<Set<string>>(new Set());
  const [liveFraming, setLiveFraming] = useState(false);
  const [saveConfirmed, setSaveConfirmed] = useState(false);
  const framingOk = !CAR_CHECK || liveFraming;
  const [carState, setCarState] = useState<"checking" | "seen" | "missing" | "unavailable">("checking");
  const [roi, setRoi] = useState<Region>({ x: .05, y: .15, w: .9, h: .55 });
  const [index, setIndex] = useState(0), target = plan[index];
  const [cam, setCam] = useState<MediaStream | null>(null);
  const [phase, setPhase] = useState<CapturePhase>("aiming");
  const [hold, setHold] = useState(0), [checks, setChecks] = useState<Checks>(EMPTY);
  const [confirmed, setConfirmed] = useState(false), [guide, setGuide] = useState(false);
  const [saved, setSaved] = useState<FocusPhoto | null>(null), [photos, setPhotos] = useState<Map<string, FocusPhoto>>(new Map());
  const [error, setError] = useState(""), [fatal, setFatal] = useState(false), [uploading, setUploading] = useState(false);
  const [retry, setRetry] = useState(0), [frameRect, setFrameRect] = useState<Region>({ x: 0, y: 0, w: 0, h: 0 });
  const video = useRef<HTMLVideoElement>(null), stage = useRef<HTMLDivElement>(null), sheet = useRef<HTMLElement>(null), finder = useRef<HTMLDivElement>(null);
  const dims = useRef({ w: 0, h: 0, at: 0 });   // intrinsic video size and when it last changed: a photo is never taken during a resize or rotation
  const viewport = useRef({ crop: { x: 0, y: 0, w: 1, h: 1 }, region: { x: .05, y: .15, w: .9, h: .55 }, revision: 0 });
  const alive = useRef(true), controller = useRef(new CaptureController(FOCUS_DEFAULTS.holdMs, FOCUS_DEFAULTS.maxSampleGapMs, false)), abort = useRef(new AbortController());
  const session = useRef<Session | null>(null), allUrls = useRef(new Set<string>()), inFlight = useRef(false), advanceLock = useRef(false);
  const sectionStart = useRef<Promise<Session> | null>(null);
  const current = useRef({ props, target, confirmed, fatal, uploading, paused, reshootStage }); current.current = { props, target, confirmed, fatal, uploading, paused, reshootStage };
  const detector = useRef<Detector>({ box: undefined, pending: false, at: 0 });
  const acceptedViews = useRef<Record<string, WideView>>({});
  const sample = useRef<PixelQuality | null>(null), previous = useRef<Float32Array>(), replacements = useRef<Record<string, string>>({});
  const metrics = useRef({ samples: 0, totalMs: 0, maxMs: 0 });
  const [readability, setReadability] = useState<"not_checked" | "passed" | "review_required">("not_checked");
  const viewPrediction = useRef<{ id: string; matches: boolean; calibrated: boolean } | null>(null);
  const [landscape, setLandscape] = useState(isLandscapeNow);
  useEffect(() => {
    const check = () => setLandscape(isLandscapeNow());
    const poll = window.setInterval(check, 700);
    window.addEventListener("resize", check); window.addEventListener("orientationchange", check);
    return () => { window.clearInterval(poll); window.removeEventListener("resize", check); window.removeEventListener("orientationchange", check); unlockLandscape(); };
  }, []);
  // Turning the phone: freeze every CSS transition for a moment (nothing slides or spins while the layout settles) and fade the rotate screen out.
  const [orienting, setOrienting] = useState(false), wallNeeded = needsRotation(landscape, props.sim);
  const [wallMounted, setWallMounted] = useState(wallNeeded);
  useEffect(() => {
    setOrienting(true); const id = window.setTimeout(() => setOrienting(false), 350);
    return () => window.clearTimeout(id);
  }, [landscape]);
  useEffect(() => {
    if (wallNeeded) { setWallMounted(true); return; }
    const id = window.setTimeout(() => setWallMounted(false), 280);
    return () => window.clearTimeout(id);
  }, [wallNeeded]);
  useEffect(() => {
    if (needsRotation(landscape, props.sim) && !["saved", "stopped"].includes(controller.current.phase)) {
      controller.current.reset(); previous.current = undefined; setHold(0); setConfirmed(false);
      if (!["saved", "stopped"].includes(controller.current.phase)) setPhase("aiming");
    }
  }, [landscape, props.sim]);
  const targetId = target?.id, showSaved = phase === "saved" && saved;
  const required = plan.filter(x => x.required);
  const angleSteps = plan.filter(x => x.shot.code === target?.shot.code);
  const angleComplete = !!target && angleAccepted(plan, target.shot.code, new Set(photos.keys()));
  const fullOrbit = Object.keys(EXPECT).every(code => props.shots.some(shot => shot.code === code));
  const closingLoop = angleComplete && target?.shot.code === "FRONT_RIGHT_45" && fullOrbit;
  const relaxedMode = !!props.demo && !props.reshoot;   // demo / model test: route checks only advise
  const [loopReleased, setLoopReleased] = useState(false);
  useEffect(() => {   // the walk-back check may hold the last view for a few seconds, never indefinitely
    setLoopReleased(false);
    if (!closingLoop) return;
    const id = window.setTimeout(() => setLoopReleased(true), LOOP_WAIT_MS);
    return () => window.clearTimeout(id);
  }, [closingLoop, target?.id]);
  const routeContext = useRef({ code: target?.shot.code ?? "", closingLoop, detail: target?.kind === "detail" });
  routeContext.current = { code: target?.shot.code ?? "", closingLoop, detail: target?.kind === "detail" };
  useEffect(() => {
    if (!cam || props.sim) return;
    const tick = () => {
      walkGuard.current.sample(current.current.props.heading.get(), performance.now());
      const context = routeContext.current;
      setRouteCheck(walkGuard.current.check(context.code, context.closingLoop, context.detail));
    };
    tick(); const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [cam, props.sim]);
  const sensorsLive = props.heading.access === "granted" && props.heading.get() !== null;
  const movementMessage = props.heading.access === "unsupported"
    ? "Movement sensors unavailable · evidence needs review"
    : props.heading.access === "insecure"
      ? "Open the secure inspection link to enable movement checks"
      : props.heading.access === "denied"
        ? "Movement access denied · allow access to check direction"
        : sensorsLive
          ? "Movement sensor on · the front view sets the baseline"
          : "Movement access needed · direction checks unavailable";
  const navigation = retakeNavigation(props.reshoot?.target ?? "FRONT", reshootStage !== "plate", routeCheck);
  useEffect(() => {
    if (!props.reshoot || reshootStage === "plate") return;
    const trustworthy = props.sim ? simulatedAlignment : !navigation.exterior || navigation.aligned;
    if (reshootStage === "ready" && !trustworthy) {
      setReshootStage("navigate"); setConfirmed(false); controller.current.reset(); previous.current = undefined; setHold(0); navHold.current = null;
    }
    const aligned = props.sim ? simulatedAlignment : navigation.exterior && navigation.aligned;
    if (reshootStage !== "navigate") return;
    if (!aligned) { navHold.current = null; return; }
    navHold.current ??= performance.now();
    const timer = window.setTimeout(() => { setReshootStage("ready"); setConfirmed(false); navHold.current = null; }, Math.max(0, 200 - (performance.now() - navHold.current)));
    return () => window.clearTimeout(timer);
  }, [props.reshoot, props.sim, simulatedAlignment, reshootStage, navigation.aligned, routeCheck.status, routeCheck.blocked]);
  const shotIndex = target ? required.findIndex(x => x.shot.code === target.shot.code) : 0;
  const title = target ? target.kind === "anchor" ? `${t("Return to")} ${t(target.shot.title)}` : t(target.title) : "";

  useEffect(() => {
    alive.current = true; let own: MediaStream | null = null, stopped = false, removeTrackListeners = () => {};
    const stopSession = () => { const ctx = session.current; if (ctx) { ctx.invalid = true; ctx.recorder.onDead = null; void ctx.recorder.stop(); } };
    void (async () => {
      try {
        const borrowed = props.stream?.getVideoTracks().some(x => x.readyState === "live") ? props.stream : null;
        const stream = borrowed ?? (await openCamera(props.sim)).stream;
        if (!borrowed) own = stream;
        if (stopped) { own?.getTracks().forEach(x => x.stop()); return; }
        setCam(stream);
        const ended = () => { if (alive.current) { controller.current.stop(); abort.current.abort(); stopSession(); setFatal(true); setError(t("Camera stopped. Restart the inspection to continue.")); } };
        stream.getVideoTracks().forEach(track => { track.addEventListener("ended", ended, { once: true }); track.addEventListener("mute", ended); });
        removeTrackListeners = () => stream.getVideoTracks().forEach(track => { track.removeEventListener("ended", ended); track.removeEventListener("mute", ended); });
      } catch (e) { if (!stopped) { setError(explainCameraError(e)); setFatal(true); } }
    })();
    const hidden = () => {
      controller.current.reset(); previous.current = undefined; setHold(0);
      if (document.hidden && walkStarted.current) { abort.current.abort(); stopSession(); setFatal(true); setError(t("Recording interrupted. Restart the inspection before continuing.")); }
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      stopped = true; alive.current = false; abort.current.abort(); controller.current.stop(); stopSession(); removeTrackListeners();
      document.removeEventListener("visibilitychange", hidden); own?.getTracks().forEach(x => x.stop());
      allUrls.current.forEach(url => URL.revokeObjectURL(url)); allUrls.current.clear(); props.voice.stop();
    };
  }, []);

  useEffect(() => {
    const v = video.current; if (!v || !cam) return;
    v.srcObject = cam; void v.play().catch(() => { if (alive.current) setError(t("Tap the camera preview to start it.")); });
    const resize = () => {
      const r = stage.current?.getBoundingClientRect();
      const g = finder.current?.getBoundingClientRect();
      if (!r?.width || !r.height || !g?.width || !v.videoWidth) return;
      const region = { x: Math.max(0, (g.left - r.left) / r.width), y: Math.max(0, (g.top - r.top) / r.height), w: g.width / r.width, h: g.height / r.height };
      // The preview shows the WHOLE camera frame (object-fit: contain), so the saved photo is the whole frame. The guide box is only a measuring area:
      // express it in frame coordinates (inside the displayed frame, which may have margins) for the quality checks.
      const guide = guideInFrame({ w: v.videoWidth, h: v.videoHeight }, { w: r.width, h: r.height }, { left: g.left - r.left, top: g.top - r.top, right: g.right - r.left, bottom: g.bottom - r.top });
      dims.current = { w: v.videoWidth, h: v.videoHeight, at: dims.current.w === v.videoWidth && dims.current.h === v.videoHeight ? dims.current.at : performance.now() };
      viewport.current = { crop: { x: 0, y: 0, w: 1, h: 1 }, region: guide, revision: viewport.current.revision + 1 };
      setFrameRect({ x: 0, y: 0, w: r.width, h: r.height }); setRoi(region);
      detector.current.box = undefined; detector.current.at = 0; setLiveFraming(false); setCarState("checking");
      if (!["saved", "stopped"].includes(controller.current.phase)) { controller.current.reset(); previous.current = undefined; setHold(0); setPhase("aiming"); }

    };
    v.addEventListener("loadedmetadata", resize); v.addEventListener("resize", resize); window.addEventListener("resize", resize);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    if (stage.current) observer?.observe(stage.current); if (finder.current) observer?.observe(finder.current); resize();
    return () => { observer?.disconnect(); v.removeEventListener("loadedmetadata", resize); v.removeEventListener("resize", resize); window.removeEventListener("resize", resize); };
  }, [cam, targetId]);
  useEffect(() => { props.voice.enabled = props.voiceOn; props.voice.lang = language; if (!props.voiceOn) props.voice.stop(); }, [props.voiceOn, language]);
  useEffect(() => {
    controller.current.reset(); previous.current = undefined; viewPrediction.current = null;
    setConfirmed(false); setGuide(false); menu.current?.removeAttribute("open"); setSaved(null); setChecks(EMPTY); setReadability("not_checked"); setError(""); setPhase("aiming"); setHold(0);
    advanceLock.current = false; detector.current.box = undefined; detector.current.at = 0; setLiveFraming(false); setCarState("checking");
    if (target) fakeState.shot = target.shot.code;
  }, [targetId]);

  useEffect(() => { sheet.current?.scrollTo({ top: 0 }); }, [targetId, phase === "saved"]);

  /** Demo / model test only: a section recorder that the OS paused or stopped does not end the test. The photos are the evidence under test; a short stand-in clip is recorded instead. */
  const lenient = () => !!current.current.props.demo && !current.current.props.reshoot;
  const fallbackClip = async (): Promise<Blob> => { const r = new SilentRecorder(cam!); await r.start(); await new Promise(resolve => window.setTimeout(resolve, 900)); return r.stop(); };
  const ensureSection = async () => {
    const { target: active, props: p } = current.current;
    if (!active || !cam) throw new Error(t("Camera frame is not ready"));
    if (sectionStart.current) return sectionStart.current;
    if (session.current?.shot === active.shot.code) {
      if (session.current.invalid || (!lenient() && (session.current.recorder.dead || !session.current.recorder.ensureRunning()))) throw new Error(t("Recording interrupted. Restart the inspection before continuing."));
      return session.current;
    }
    if (typeof MediaRecorder === "undefined") throw new Error(t("Video recording is unavailable in this browser. Use Safari or Chrome."));
    walkStarted.current = true;
    const start = p.continuousEvidence ? p.onStart() : 0, recorder = new SilentRecorder(cam);
    const ctx: Session = { shot: active.shot.code, recorder, start, wide: null, photos: new Map(), invalid: false };
    session.current = ctx;
    recorder.onDead = () => { if (lenient()) { ctx.lost = true; return; } ctx.invalid = true; controller.current.stop(); abort.current.abort(); void recorder.stop(); if (alive.current) { setFatal(true); setError(t("Recording interrupted. Restart the inspection before continuing.")); } };
    sectionStart.current = recorder.start().then(() => { recorder.requireContinuity(); return ctx; });
    try { return await sectionStart.current; }
    catch (e) { ctx.invalid = true; recorder.onDead = null; void recorder.stop(); session.current = null; throw e; }
    finally { sectionStart.current = null; }
  };
  function heuristicMatch(code: string): boolean | null {
    const h = props.heading.get(), base = props.baseHeading.current, expected = EXPECT[code];
    if (h === null || base === null || !expected) return null;
    const delta = ((h - base - expected.rel + 540) % 360) - 180;
    return Math.abs(delta) <= 35;
  }
  const capture = async (ticket: number, manual: boolean) => {
    if (inFlight.current) return; inFlight.current = true;
    const machine = controller.current, signal = abort.current.signal;
    // Nothing may hang the camera: if a photo takes too long, give the screen back and say so.
    const watchdog = window.setTimeout(() => { if (machine.valid(ticket)) { machine.reset(); setPhase("aiming"); setHold(0); setError(t("The photo took too long. Please try again.")); inFlight.current = false; } }, 20000);
    const valid = () => alive.current && !signal.aborted && machine.valid(ticket) && !needsRotation(isLandscapeNow(), current.current.props.sim);
    try {
      const { target: active, confirmed: userConfirmed, props: p } = current.current;
      // Demo / model test: direction, light and sharpness only advise; the car still has to be in view.
      const relaxed = !!p.demo && !p.reshoot;
      const v = video.current;
      if (needsRotation(isLandscapeNow(), p.sim)) throw new Error(t("Turn your phone sideways"));
      if (!active || !v || !cam || !userConfirmed && !manual && !viewPrediction.current?.matches) throw new Error(t("Confirm the requested view before capturing."));
      if (!p.sim) walkGuard.current.sample(p.heading.get(), performance.now());
      if (!p.sim && !relaxed && current.current.reshootStage !== "plate" && walkGuard.current.check(active.shot.code, false, active.kind === "detail").blocked) throw new Error(t(walkGuard.current.check(active.shot.code, false, active.kind === "detail").message));
      if (!daylightAllowed(checkDaylight().ok, p.sim, p.demo, testMode.night)) throw new Error(t("This inspection needs daylight. Return in daylight."));
      const ctx = await ensureSection(); if (!valid()) return;
      if (p.reshoot && current.current.reshootStage === "plate") {
        const anchorHeading = p.heading.get();
        if (!p.sim && EXPECT[p.reshoot.target] && anchorHeading === null) throw new Error(t("Enable motion checks in Options before verifying the front plate."));
        const view = viewport.current;
        const anchor = await capturePhoto(v, cam, !!p.continuousEvidence, {x:0,y:0,w:1,h:1}, signal, composeRegions(view.crop, view.region));
        if (!valid()) return;
        const quality = qualityChecks(anchor.quality, null);
        if (!quality.light || !quality.sharp || quality.glareWarning) throw new Error(t("Front plate is unclear. Hold steady and try again."));
        if (!p.onPlate) throw new Error("Plate verification is unavailable");
        await p.onPlate(anchor.blob);
        if (!valid()) return;
        walkGuard.current = new WalkRouteGuard();
        walkGuard.current.calibrate(anchorHeading, performance.now());
        p.baseHeading.current = anchorHeading;
        setRouteCheck(walkGuard.current.check(active.shot.code));
        controller.current.reset(); previous.current = undefined; setPhase("aiming"); setHold(0); setConfirmed(false); setError(""); setReshootStage("navigate");
        return;
      }
      if (p.reshoot && current.current.reshootStage !== "ready") throw new Error("Reach the requested view before capturing");
      if (active.required) {
        const wide = { hash: dhash(v), heading: p.heading.get() };
        if (repeatedOpposite(active.shot.code, wide, acceptedViews.current) === "repeat") throw new Error(t("This looks like the same side you already recorded. Show the requested side."));
        ctx.wide = wide; if (active.shot.code === "FRONT" && wide.heading !== null) p.baseHeading.current = wide.heading;
      }
      if (CAR_CHECK && !p.sim && EXPECT[active.shot.code]) {
        const visible = visibleFrameCanvas(v, composeRegions(viewport.current.crop, viewport.current.region));
        const freshBox = await Promise.race([detectCar(visible), new Promise<undefined>(resolve => window.setTimeout(() => resolve(undefined), 8000))]);
        if (!valid()) return;
        const framing = framingCheck("overview", freshBox, !isLandscapeNow());
        if (freshBox === undefined) detector.current.failed = true;   // a check that cannot run is not a failed framing
        if (!framing.pass && !(freshBox === undefined && detector.current.failed)) throw new Error(t(framing.message));
      }
      const sectionOffset = ctx.recorder.now(), videoOffset = p.continuousEvidence ? ctx.start + sectionOffset : null;
      if (!v.videoWidth || !v.videoHeight || performance.now() - dims.current.at < 450) throw new Error(t("The camera is adjusting. Try again in a moment."));   // right after a rotation the frame size is not yet stable
      // The evidence photo is the COMPLETE camera frame. The guide box is passed only as the area the quality numbers are measured in.
      const view = { crop: { x: 0, y: 0, w: 1, h: 1 }, region: composeRegions(viewport.current.crop, viewport.current.region) };
      const result = await capturePhoto(v, cam, !!p.continuousEvidence, view.region, signal, view.crop);
      if (!valid()) return;
      if (Math.abs((result.rotated ? v.videoHeight / v.videoWidth : v.videoWidth / v.videoHeight) - result.width / result.height) > .02) throw new Error(t("The camera changed while saving. Try again."));
      machine.validating(ticket); setPhase(machine.phase);
      if (!p.sim) walkGuard.current.sample(p.heading.get(), performance.now());
      if (!p.sim && !relaxed && current.current.reshootStage !== "plate" && walkGuard.current.check(active.shot.code, false, active.kind === "detail").blocked) throw new Error(t(walkGuard.current.check(active.shot.code, false, active.kind === "detail").message));
      const q = qualityChecks(result.quality, null);
      if (!relaxed && (!q.light || !q.sharp || q.glareWarning)) {
        machine.finish(ticket, false); setPhase(machine.phase); setConfirmed(false); setRetry(x => x + 1); setError(t("The saved photo is unclear. Adjust the view and try again.")); return;
      }
      if (active.kind === "anchor" && ctx.wide && confirmWideView(ctx.wide, { hash: dhash(v), heading: p.heading.get() }) === "mismatch") throw new Error(t("Return to the side where this recording started."));
      let readable: "not_checked" | "passed" | "review_required" = "not_checked";
      if (["CHASSIS_NUMBER", "ODOMETER"].includes(active.shot.code)) {
        readable = "review_required";
        if (p.caseId && !p.sim) {
          const data = new FormData(); data.append("shot_code", active.shot.code); data.append("image", result.blob, "frame.jpg");
          const readAbort = new AbortController(), cancel = () => readAbort.abort();
          signal.addEventListener("abort", cancel, { once: true });
          const timeout = window.setTimeout(cancel, 8000);
          try {
            const response = await fetch(`/api/cases/${p.caseId}/check-photo`, { method: "POST", headers: { Authorization: `Bearer ${p.token}` }, body: data, signal: readAbort.signal });
            const observation = response.ok ? await response.json() : null; if (observation?.ok) readable = "passed";
          } catch { /* An unavailable OCR check remains explicitly unverified. */ }
          finally { window.clearTimeout(timeout); signal.removeEventListener("abort", cancel); }
        }
      }
      if (!valid() || ctx.invalid) return;
      const bytes = await crypto.subtle.digest("SHA-256", await result.blob.arrayBuffer());
      if (!valid()) return;
      const contentHash = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
      if (duplicateCapture(contentHash, [...ctx.photos.values()].map(x => x.contentHash))) throw new Error(t("This photo duplicates an earlier capture. Move to the requested framing and try again."));
      const model = viewPrediction.current, url = URL.createObjectURL(result.blob); allUrls.current.add(url);
      const photo: FocusPhoto = { blob: result.blob, url, contentHash, targetTitle: active.title, metadata: {
        capture_id: crypto.randomUUID(), requested_shot: active.shot.code, target_id: active.id,
        classification: active.kind === "detail" ? "detail" : "overview", purpose: active.kind, panel: active.panel ?? null,
        captured_at: new Date().toISOString(), video_offset_ms: videoOffset, section_offset_ms: sectionOffset,
        width: result.width, height: result.height, quality: { ...result.quality, flow: sample.current?.flow ?? null },
        quality_passed: q.light && q.sharp && !q.glareWarning,
        verification_method: model?.matches && model.calibrated ? "model_verified" : (userConfirmed || manual) ? "user_confirmed" : "unverified",
        heuristic_view_match: heuristicMatch(active.shot.code), trigger: manual ? "manual" : "auto", source: result.source,
        region: result.region, video_source_crop: view.crop, replaces_capture_id: replacements.current[active.id] ?? null, model_id: model?.id ?? null,
      } };
      if (active.shot.code === "FRONT" && active.required && !p.sim) walkGuard.current.calibrate(p.heading.get(), performance.now());
      ctx.photos.set(active.id, photo); setPhotos(old => new Map(old).set(active.id, photo)); setReadability(readable);
      machine.finish(ticket, true); setSaveConfirmed(false); setSaved(photo); setPhase("saved"); setHold(1); setError("");
      try { navigator.vibrate?.(25); } catch { /* optional */ }
    } catch (e) {
      if (valid()) {
        const active = current.current.target;
        const directionPaused = active && !current.current.props.sim && walkGuard.current.check(active.shot.code).blocked;
        if (directionPaused) { machine.reset(); setPhase("aiming"); setHold(0); setError(""); }
        else { machine.fail(ticket); setPhase(machine.phase); setError((e as Error).message); }
      }
    }
    finally { window.clearTimeout(watchdog); inFlight.current = false; }
  };
  const captureRef = useRef(capture); captureRef.current = capture;

  useEffect(() => {
    if (!cam || !targetId) return;
    let stopped = false, timer = 0;
    const signal = new AbortController(); abort.current.abort(); abort.current = signal;
    controller.current.reset(); previous.current = undefined;
    const loop = async () => {
      const start = performance.now();
      if (stopped || !alive.current || signal.signal.aborted) return;
      const { target: active, fatal: failed, uploading: sending, confirmed: userConfirmed, props: p } = current.current;
      const v = video.current, machine = controller.current;
      if (!active || failed || ["saved", "error", "stopped"].includes(machine.phase)) return;
      if (needsRotation(isLandscapeNow(), p.sim) || sending || inFlight.current || document.hidden || ["capturing", "validating"].includes(machine.phase)) { timer = window.setTimeout(loop, FOCUS_DEFAULTS.sampleMs); return; }
      try {
        if (!v?.videoWidth || v.paused || !cam.getVideoTracks().some(x => x.readyState === "live")) {
          machine.tick(performance.now(), false); setChecks({ ...EMPTY, message: "Waiting for a camera frame" });
        } else {
          const view = viewport.current, visible = visibleFrameCanvas(v, composeRegions(view.crop, view.region)), region = { x: 0, y: 0, w: 1, h: 1 };
          const measured = sampleRegion(visible, visible.width, visible.height, region, previous.current);
          previous.current = measured.grey; sample.current = measured.quality;
          const local = qualityChecks(measured.quality, p.motion.rate);
          const exterior = CAR_CHECK && !!EXPECT[active.shot.code] && !p.sim && current.current.reshootStage !== "plate", det = detector.current;
          if (exterior && !det.pending && start - det.at > 1500) {
            det.pending = true; det.at = start;
            const revision = view.revision;
            void Promise.race([detectCar(visible), new Promise<undefined>(resolve => window.setTimeout(() => resolve(undefined), 8000))]).then(box => { if (!stopped && viewport.current.revision === revision) { det.box = box; det.at = performance.now(); det.failed = box === undefined; if (box && !box.screen) det.carAt = det.at; setCarState(box === undefined ? "unavailable" : box ? "seen" : "missing"); } }).catch(() => { if (!stopped && viewport.current.revision === revision) { det.box = undefined; det.failed = true; setCarState("unavailable"); } }).finally(() => { det.pending = false; });
          }
          const box = start - det.at <= FOCUS_DEFAULTS.detectorFreshMs ? det.box : undefined;
          const frameCheck = exterior ? framingCheck(active.kind, box, !isLandscapeNow(), det.carAt !== undefined && start - det.carAt <= CAR_MEMORY_MS) :{ pass: true, message: "", available: false };
          // Exterior capture waits for the car check to pass. Only if this phone cannot run the check at all (it failed, not just slow), the customer's own tap is the confirmation.
          const carCheckDown = exterior && !frameCheck.available && !!det.failed;
          const framing = frameCheck.pass || carCheckDown, framingMessage = frameCheck.message;
          if (!stopped) setLiveFraming(framing);
          if (availableViewPartAdapter && !viewPrediction.current) {
            const prediction = await availableViewPartAdapter.predict(visible, { shot: active.shot.code, id: active.id, kind: active.kind }, signal.signal);
            if (!stopped && prediction.requestedShot === active.shot.code && prediction.targetId === active.id) { viewPrediction.current = { id: prediction.modelId, matches: prediction.matches === true, calibrated: prediction.calibrated }; }
          }
          const viewConfirmed = userConfirmed || !!(viewPrediction.current?.matches && viewPrediction.current.calibrated);
          if (viewConfirmed && !session.current) {
            try { await ensureSection(); } catch (e) { if (!stopped) { machine.stop(); setFatal(true); setError((e as Error).message); } return; }
            if (stopped) return;
          }
          const next: Checks = { ...local, framing, confirmed: viewConfirmed, message: !framing ? framingMessage : carCheckDown && !frameCheck.pass && local.message === "Hold steady — capturing" ? "Car check unavailable · keep the whole car in view, then tap" : local.message === "Hold steady — capturing" ? "Ready · tap to take photo" : local.message };
          if (!daylightAllowed(checkDaylight().ok, p.sim, p.demo, testMode.night)) { next.light = false; next.message = "This inspection needs daylight. Return in daylight."; }
          const route = p.sim || current.current.reshootStage === "plate" ? null : walkGuard.current.check(active.shot.code, false, active.kind === "detail");
          if (route?.blocked) { next.framing = false; next.message = route.message; }
          if (p.reshoot && current.current.reshootStage === "navigate") { next.framing = false; next.message = "Follow the arrows to the requested view"; }
          if (p.reshoot && EXPECT[active.shot.code] && current.current.reshootStage === "ready" && !p.sim && (route?.status !== "monitored" && !route?.directionRecovered)) { next.framing = false; next.message = "Direction unavailable · capture locked"; }
          const ticket = machine.tick(performance.now(), next.light && next.sharp && next.steady && next.framing && !next.glareWarning);
          if (!stopped) { setChecks(next); setHold(machine.progress); setPhase(machine.phase); }
          // Manual-only: quality sampling never invokes the shutter.
          void ticket;
        }
      } catch (e) { if (!stopped) { machine.tick(performance.now(), false); setChecks({ ...EMPTY, message: "Camera checks unavailable. Try again or use manual capture." }); setError((e as Error).message); } }
      const ms = performance.now() - start; metrics.current.samples++; metrics.current.totalMs += ms; metrics.current.maxMs = Math.max(metrics.current.maxMs, ms);
      if (!stopped) timer = window.setTimeout(loop, Math.max(50, FOCUS_DEFAULTS.sampleMs - ms));
    };
    void loop();
    return () => { stopped = true; signal.abort(); window.clearTimeout(timer); controller.current.stop(); };
  }, [cam, targetId, retry]);

  const direction = target ? !checks.framing && !props.sim && EXPECT[target.shot.code] ? t(carState === "checking" ? "Checking for car…" : checks.message) : t(target.kind === "detail" && !target.required ? "Move closer · keep the panel visible" : target.kind === "overview" ? "Step back · fit the whole view" : captureDirection(target)) : "";
  const pendingTarget = plan[nextCaptureIndex(plan, index, new Set(photos.keys()))];
  const presentation = cameraPresentation(phase, angleComplete, finished);
  const instruction = props.reshoot && reshootStage === "plate" ? t("Show the front number plate. Keep it readable and hold steady.") : props.reshoot && reshootStage === "navigate" ? t(props.sim ? "Simulation: follow the arrows to preview the requested direction." : navigation.message) : finished ? t("All requested photos captured") : showSaved && angleComplete ? t(angleSteps.length === 1 ? "Photo saved" : angleSteps.length === 2 ? "Both photos saved" : "Photos saved") : showSaved ? `${t(target?.kind === "detail" ? "Close-up saved" : "Full-view photo saved")}. ${t(angleComplete ? "Angle complete. Preparing the next view." : pendingTarget?.kind === "detail" ? "Move to the next named panel." : "Now step back for the full view.")}` : !confirmed && target ? `${title}. ${direction}` : t(checks.message);
  const captureWarning = !props.sim && (!showSaved || closingLoop) && !finished
    ? routeCheck.blocked && !(closingLoop && (relaxedMode || loopReleased)) ? routeCheck.message + (closingLoop ? " " + t("Or wait a few seconds to finish without it.") : "") : !framingOk && EXPECT[target?.shot.code ?? ""] ? checks.message
      : !checks.light || !checks.sharp || checks.glareWarning || !checks.steady ? checks.message : ""
    : "";
  const voiceLine = needsRotation(landscape, props.sim) ? t("Turn your phone sideways to start")
    : error ? error : captureWarning ? t(captureWarning)
    : !target || props.reshoot || finished ? instruction
    : showSaved && !saveConfirmed ? t("Check the photo. Save it, or retake.")
    : showSaved ? pendingTarget ? `${t("Photo saved")}. ${t("Walk to the next view")}: ${t(pendingTarget.shot.title)}.` : t("All requested photos captured")
    : `${t(target.shot.title)}. ${t("Fit the requested view, then tap the camera button")}.`;
  useEffect(() => {
    props.voice.stop();
    if (!props.voiceOn) return;
    const timer = window.setTimeout(() => props.voice.say(voiceLine), captureWarning ? 900 : 250);
    return () => { window.clearTimeout(timer); props.voice.stop(); };
  }, [voiceLine, props.voiceOn, targetId, language]);
  /** The customer did not like the photo: throw it away and go back to the live camera for the same view. */
  const retakePhoto = () => {
    if (!target || uploading || inFlight.current) return;
    session.current?.photos.delete(target.id);
    setPhotos(old => withoutCapture(old, target.id));
    if (target.shot.code === "FRONT" && !props.sim) walkGuard.current = new WalkRouteGuard();   // the first view sets the compass baseline again
    setSaved(null); setSaveConfirmed(false); setError(""); controller.current.reset(); previous.current = undefined; setPhase("aiming"); setHold(0);
  };
  const next = async () => {
    if (!saved || !target || uploading || inFlight.current || advanceLock.current || needsRotation(isLandscapeNow(), props.sim)) return;
    if (!props.sim) walkGuard.current.sample(props.heading.get(), performance.now());
    if (closingLoopHolds({ closingLoop, relaxed: relaxedMode, simulated: !!props.sim, blocked: walkGuard.current.check(target.shot.code, true).blocked, released: loopReleased })) return;
    advanceLock.current = true;
    const followingIndex = nextCaptureIndex(plan, index, new Set(photos.keys())), following = plan[followingIndex];
    if (following?.shot.code === target.shot.code) { setIndex(followingIndex); return; }
    const ctx = session.current; if (!ctx || ctx.invalid) { advanceLock.current = false; setFatal(true); setError(t("Recording interrupted. Restart the inspection before continuing.")); return; }
    setUploading(true); setError("");
    try {
      if (!ctx.clip && ctx.recorder.now() < 650) await new Promise(resolve => window.setTimeout(resolve, 650 - ctx.recorder.now()));
      if (!alive.current) return;
      if (ctx.invalid) throw new Error(t("Recording interrupted. Restart the inspection before continuing."));
      if (!ctx.clip) { ctx.recorder.onDead = null; ctx.clip = await ctx.recorder.stop().catch(() => new Blob([])); props.onPause(); }
      if (lenient() && (ctx.lost || ctx.recorder.dead || ctx.clip.size < 2048)) ctx.clip = await fallbackClip();
      const captured = [...ctx.photos.values()], overview = captured.find(x => x.metadata.target_id === `${ctx.shot}:overview`);
      const detailPhoto = captured.find(x => x.metadata.purpose === "detail"), anchor = captured.find(x => x.metadata.purpose === "anchor");
      if (!overview) throw new Error(t("The overview is missing. Record this view again."));
      const meta: WalkMeta = { reshootSessionId: props.reshoot?.session_id, captureProtocol: "manual-single-v1", routeStatus: props.sim ? "simulated" : walkGuard.current.check(ctx.shot).status,
        routeProgressDeg: walkGuard.current.progress, routeReversals: walkGuard.current.reversals, routeSensorGaps: walkGuard.current.gaps,
        routeClosure: closingLoop ? walkGuard.current.check(ctx.shot, true).closed ? "heading_return_observed" : "unverified" : "not_requested",
        motion: props.motion.rate, acceleration: props.motion.acceleration, flow: sample.current?.flow ?? 0, corr: null,
        heldMs: ctx.recorder.now(), wideFrameAtMs: overview.metadata.section_offset_ms, detailAtMs: detailPhoto?.metadata.section_offset_ms,
        returnWideAtMs: anchor?.metadata.section_offset_ms, heading: ctx.wide?.heading ?? null, endHeading: props.heading.get(),
        sideCheck: ctx.wide ? repeatedOpposite(ctx.shot, ctx.wide, acceptedViews.current) : "uncertain",
        wideConfirmation: anchor && ctx.wide && video.current ? confirmWideView(ctx.wide, { hash: dhash(video.current), heading: props.heading.get() }) : "uncertain", photos: captured };
      await props.onSegment(ctx.shot, ctx.clip, overview.blob, ctx.start, overview.metadata.quality, ctx.wide?.hash ?? "", meta, !following);
      if (!alive.current) return;
      if (ctx.wide) acceptedViews.current[ctx.shot] = ctx.wide;
      session.current = null; setUploadedShots(old => new Set(old).add(ctx.shot)); if (following) setIndex(followingIndex); else setFinished(true);
    } catch (e) { if (alive.current) setError((e as Error).message); }
    finally { advanceLock.current = false; if (alive.current) setUploading(false); }
  };

  const nextRef = useRef(next); nextRef.current = next;
  useEffect(() => {
    if (phase !== "saved" || !saved || !saveConfirmed || uploading || fatal || error || finished || needsRotation(landscape, props.sim)) return;
    // Finish the exterior loop on camera before leaving the eighth angle.
    // Missing sensors never fabricate closure; their evidence is marked for review.
    if (closingLoopHolds({ closingLoop, relaxed: relaxedMode, simulated: !!props.sim, blocked: routeCheck.blocked, released: loopReleased })) return;
    // Move on after a short pause; if something held it back, keep trying every few seconds instead of waiting forever.
    let again = 0;
    const timer = window.setTimeout(() => { void nextRef.current(); again = window.setInterval(() => void nextRef.current(), 1500); }, 30);
    return () => { window.clearTimeout(timer); window.clearInterval(again); };
  }, [phase, saved, saveConfirmed, uploading, fatal, error, angleComplete, pendingTarget?.id, finished, closingLoop, routeCheck.blocked, loopReleased, relaxedMode, landscape, props.sim]);
  useEffect(() => {
    const element = sheet.current; if (!element) return;
    const measure = () => setPanelHeight(element.getBoundingClientRect().height);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element); measure();
    return () => observer?.disconnect();
  }, []);

  if (!target) return <div className="focus-assist fa-empty"><h1>{t("No views are requested")}</h1><button onClick={props.onExit}>{t("Back")}</button></div>;
  const saving = phase === "capturing" || phase === "validating";
  const manualEnabled = !needsRotation(landscape, props.sim) && !orienting && !!cam && !saving && !showSaved && !fatal && !uploading && reshootStage !== "navigate"
    && (props.sim || ((!!props.demo && !props.reshoot) ? framingOk : !routeCheck.blocked && framingOk && checks.light && checks.sharp && checks.steady && !checks.glareWarning));   // demo: light, sharpness and direction only advise, but the car must be in view
  // When the shutter is off, say why right under it instead of leaving a silent grey button.
  const shutterWhy = manualEnabled ? "" : needsRotation(landscape, props.sim) ? "Turn your phone sideways" : saving ? "Saving…" : !cam ? "Opening camera…" : routeCheck.blocked ? routeCheck.message : !framingOk ? (checks.message || "Point the camera at the car") : !checks.light ? "Needs more light" : !checks.sharp ? "Not sharp yet · hold still" : !checks.steady ? "Hold steady" : checks.glareWarning ? "Glare · tilt the phone" : "";
  const savedTitle = "Photo saved";
  const stageName = "Photo";
  const captureHeading = props.reshoot && reshootStage === "plate" ? saving ? "Checking front number plate…" : "Show the front number plate"
    : props.reshoot && reshootStage === "navigate" ? navigation.message
    : uploading ? "Saving this view…" : saving ? "Checking the saved photo" : showSaved ? (saveConfirmed ? "Photo saved" : "Check the photo")
    : captureWarning || "Ready · tap to take photo";
  const header = props.reshoot && reshootStage === "plate" ? "Retake · verify vehicle first" : props.reshoot && reshootStage === "navigate" ? `${t("Go to")} ${t(target.shot.title)}` : finished ? t("Capture complete") : `${t(target.shot.title)} · ${t(showSaved && angleComplete ? "Saved" : stageName)}`;
  return <div className={`focus-assist fa-guided fa-three-stage fa-immersive fa-landscape-camera${orienting ? " fa-orienting" : ""}`} data-auto-active={false} data-rot={landscape ? 0 : deviceRot} data-sim={props.sim} data-ui-stage={presentation.stage} data-uploaded-views={uploadedShots.size} style={{ "--fa-panel-height": `${panelHeight}px` } as React.CSSProperties} data-capture-state={phase} data-stage={finished ? "complete" : showSaved && angleComplete ? "angle_complete" : `${target.kind === "detail" ? "close" : "overview"}_${phase}`} data-angle-complete={angleComplete} data-quality-samples={metrics.current.samples} data-mean-check-ms={metrics.current.samples ? Math.round(metrics.current.totalMs / metrics.current.samples) : 0} data-max-check-ms={Math.round(metrics.current.maxMs)}>
    {wallMounted && <div className={`fa-rotate-wall${wallNeeded ? "" : " leaving"}`} role="alertdialog" aria-modal="true" aria-label={t("Turn your phone sideways")}>
      <Icon n="rotate" size={46} /><h2>{t("Turn your phone sideways")}</h2><p>{t(deviceRot === 90 || deviceRot === -90 ? "Your phone is sideways but the screen did not turn. Turn off rotation lock (iPhone: Control Centre, Android: quick settings), then try again." : "Photos can only be taken sideways. Turn off Portrait Orientation Lock on iPhone, then rotate your phone.")}</p>
      <button type="button" onClick={props.onExit}>{t("Back")}</button>
    </div>}
    {showSaved && !saveConfirmed && !uploading && <div className="fa-review" role="dialog" aria-label={t("Check the photo")}>
      <div className="fa-review-photo" role="img" aria-label={t("Photo you just took")} style={{ backgroundImage: `url(${saved.url})` }} />
      <div className="fa-review-bar"><button type="button" className="fa-review-retake" onClick={retakePhoto}><Icon n="refresh" size={18} />{t("Retake")}</button><button type="button" className="fa-review-save" onClick={() => setSaveConfirmed(true)}><Icon n="check" size={18} />{t("Save")}</button></div>
    </div>}
    <div className="fa-live" ref={stage}>
      <video ref={video} muted playsInline aria-label={t("Live camera preview")} onClick={() => void video.current?.play()} />
      {!cam && <div className="fa-camera-wait" role="status"><Icon n="camera" size={36} /><span>{t(error || "Opening camera…")}</span></div>}
      {!props.reshoot && !finished && !fatal && target && <CaptureProgress uploaded={uploadedShots.size} currentCode={target.shot.code} views={props.shots.map(s => ({ code: s.code, title: s.title, complete: angleAccepted(plan, s.code, new Set(photos.keys())), thumb: (photos.get(`${s.code}:overview`) ?? [...photos.entries()].find(([k]) => k.startsWith(`${s.code}:detail:`))?.[1])?.url }))} />}
      <div className="fa-source">
        <div className="fa-guide-region" ref={finder} data-shot={target.shot.code}>
          <SegmentedGuide width={frameRect.w * roi.w} height={frameRect.h * roi.h} phase={phase} progress={hold} paused={false} confirmed={checks.framing && checks.light && checks.sharp} />
          {showSaved && <div className="fa-on-camera-saved" data-trigger={saved.metadata.trigger} data-verification={saved.metadata.verification_method}><Icon n="check" size={32} /><span>{t(angleComplete ? "Saved locally" : savedTitle)}</span></div>}
        </div>
        {guide && !confirmed && !showSaved && <figure className="fa-example-in-camera"><img src={SHOT_EXAMPLES[target.shot.code]} alt={`${t("Example of the requested view")}: ${t(target.shot.title)}`} /><figcaption>{t(target.kind === "detail" ? "Overview example only" : "Example only")}</figcaption></figure>}
      </div>

    </div>
    <header className="fa-top">
      <button className="fa-close" aria-label={t("Exit capture")} onClick={props.onExit}><Icon n="close" size={26} /><span className="fa-cancel">{t("Cancel")}</span></button>
      <div className="fa-heading"><strong>{header}</strong>{presentation.stage === "capture" && <span>{t("View")} {shotIndex + 1} / {required.length}</span>}</div>
      <div className="fa-header-actions"><button className="fa-voice" role="switch" aria-checked={props.voiceOn} aria-label={t("Voice guidance")} onClick={props.onVoice}><Icon n={props.voiceOn ? "volume" : "mute"} size={23} /></button><details className="fa-options" ref={menu}><summary aria-label={t("Camera options")}>{t("Options")}</summary><div>{!props.sim && routeCheck.status === "unavailable" && props.heading.access !== "granted" && <button onClick={() => { void startInspectionSensors(props.heading, props.motion); menu.current?.removeAttribute("open"); }}>{t("Enable motion checks")}</button>}<button aria-label={t("Language")} onClick={() => { setLanguage(language === "hi" ? "en" : "hi"); menu.current?.removeAttribute("open"); }}>{language === "hi" ? "English" : "हिन्दी"}</button><button aria-label={t(guide ? "Hide example" : "Example")} disabled={!!showSaved || finished} onClick={() => { setGuide(x => !x); if (!guide) { setPaused(true); setConfirmed(false); controller.current.reset(); setPhase("aiming"); setHold(0); previous.current = undefined; } menu.current?.removeAttribute("open"); }}>{t(guide ? "Hide example" : "Example")}</button>{carState === "unavailable" && !props.sim && <button aria-label={t("Retry car check")} onClick={() => { if (detector.current.pending) return; resetCarModel(); detector.current.box = undefined; detector.current.at = 0; setLiveFraming(false); setCarState("checking"); setRetry(x => x + 1); menu.current?.removeAttribute("open"); }}>{t("Retry car check")}</button>}</div></details></div>
    </header>
    {props.sim && <div className="fa-simulation">{t("Simulated camera · not inspection evidence")}</div>}
    {!props.sim && props.demo && testMode.night && <div className="fa-simulation">{t("Night demo · use good lighting")}</div>}
    {!props.sim && EXPECT[target.shot.code] && <div className="fa-route-status" role="status" data-status={routeCheck.status} data-blocked={routeCheck.blocked}>{routeCheck.status === "unavailable" ? <><span>{t(movementMessage)}</span>{!["unsupported", "insecure", "granted"].includes(props.heading.access) && <button type="button" onClick={() => { void startInspectionSensors(props.heading, props.motion); }}>{t("Enable movement")}</button>}</> : t(routeCheck.blocked ? "Wrong way · turn back to the route" : "Movement monitored · follow the same route")}</div>}
    <section className={`fa-sheet fa-stage-${presentation.stage} ${showSaved && !angleComplete ? "fa-brief-saved" : ""}`} ref={sheet} aria-live="polite">
      {fatal ? <><h1>{t("Camera needs attention")}</h1><p className="fa-alert" role="alert">{error}</p><button className="fa-primary" onClick={props.onExit}>{t("Exit and restart inspection")}</button></>
      : finished ? <><h1>{t("All requested photos captured")}</h1><p>{t("One photo per view. Continue to analyze your photos.")}</p><button className="fa-primary" onClick={props.onDone}>{t("Review photos")}</button></>
      : <>
        <div className="fa-capture-copy">
        <h1 role={captureWarning ? "alert" : undefined}>{t(captureHeading === "This inspection needs daylight. Return in daylight." ? "Daylight required" : captureHeading)}</h1>
        <p className="fa-capture-hint">{t(props.reshoot && reshootStage === "plate" ? `${props.reshoot.plate_display} · keep the complete plate readable` : props.reshoot && reshootStage === "navigate" ? navigation.exterior ? "Vehicle left is on your right when you face the front" : "Keep the live camera on while moving to the requested panel" : captureHeading === "This inspection needs daylight. Return in daylight." ? "Return in daylight to continue." : showSaved ? "Photo saved · move to the next requested view" : target.kind === "detail" ? target.panel === "FRONT_BUMPER" ? "Keep the front section in frame" : target.title : target.shot.code === "CHASSIS_NUMBER" ? "Keep the engraved chassis number readable" : target.shot.code === "ODOMETER" ? "Include the full instrument cluster" : target.shot.code === "ENGINE_BAY" ? "Include the whole engine bay" : "Keep the whole requested view visible")}</p>
        {presentation.quality && reshootStage !== "navigate" && <>
          <div className="fa-quality" aria-label={t("Live quality checks")}>{[{ label: "Light good", pass: checks.light && !checks.glareWarning }, { label: "Image sharp", pass: checks.sharp }].map(c => <span key={c.label} className={c.pass ? "pass" : "pending"}><Icon n={c.pass ? "check" : "info"} size={17} />{t(c.label)}</span>)}</div>

        </>}
        {props.reshoot && reshootStage !== "plate" && <>
          {navigation.exterior && <div className="fa-nav-arrows" aria-label="Direction progress">{navigation.arrows.map((arrow,i) => <span key={i} className={(props.sim ? simulatedAlignment : arrow.green) ? "aligned" : ""}><Icon n="arrow" size={24}/></span>)}</div>}
          {!navigation.exterior && !props.sim && reshootStage === "navigate" && <button className="fa-arm" onClick={() => { setReshootStage("ready"); setConfirmed(false); }}>I am showing the requested panel</button>}
          {props.sim && reshootStage === "navigate" && <button className="fa-arm" onClick={() => setSimulatedAlignment(true)}>Simulate reaching requested view</button>}
        </>}
        </div>
        {!showSaved && reshootStage !== "navigate" && <div className="fa-capture-controls"><button className="fa-shutter" disabled={!manualEnabled} aria-label={t("Take photo manually")} onClick={() => { if (phase === "error") controller.current.reset(); const ticket = controller.current.begin(); if (ticket !== null) { setPhase("capturing"); void captureRef.current(ticket, true); } }}><Icon n="camera" size={32} /><span className="fa-shutter-label">{t(manualEnabled || !shutterWhy ? "Take photo" : shutterWhy)}</span></button></div>}
        {showSaved && error && <button className="fa-primary" disabled={uploading} onClick={() => void next()}>{t("Retry upload")}</button>}
        {phase === "error" && <button className="fa-primary" onClick={() => { controller.current.reset(); setError(""); setPhase("aiming"); setRetry(x => x + 1); }}>{t("Try again")}</button>}
      </>}
      {readability === "review_required" && <p className="fa-alert">{t("Number readability is unverified. A reviewer must check it.")}</p>}
      {error && !fatal && <p className="fa-alert" role="alert">{error}</p>}
    </section>
  </div>;
}
