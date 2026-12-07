import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CustomerCase, Noticed, Report, ShotCfg, ShotsConfig, finalize, getFrameUrl, getReport, getShots, getStatus, redeem, startAttempt } from "./api";
import type { Car3DHandle, PartState } from "./Car3D";
import { clearDraft, loadDraft, saveDraft } from "./draft";
import { CarMap, Viewfinder } from "./Guide";
import { BODY_NAME, CHECK_LINES, HINTS, SHOT_COPY } from "./copy";
import { Icon } from "./icons";
import { SilentRecorder, explainCameraError, fakeState as fakeCfg, grabFrame, openCamera, sampleQuality } from "./recorder";
import { Heading, MIN_HEADING_DIFF, OPPOSITES, SAME_MAX_HAMMING, circDiff, dhash, hamming, hashParts } from "./sides";
import { resumableUpload } from "./upload";
import { Checklist, Lang, PB_STEPS, Ready, RecBar, Review, WALK_ORDER, speak, stepText } from "./PbScreens";
import "./capture.css";

const Car3D = lazy(() => import("./Car3D"));

type Mark = {
  shot_code: string; method: "auto_hold" | "manual" | "skipped"; start_offset_ms: number; capture_offset_ms: number;
  frame_id?: string; skip_reason?: string; client_quality?: Record<string, number>;
};
type Gap = { start_offset_ms: number; end_offset_ms: number | null; reason: "page_hidden" | "recorder_error" | "track_ended" | "recorder_stopped" | "recorder_paused" | "screen_locked" };
type Sim = { plate: string; chassis: string; skip: string[] };
type Phase = "pb_check" | "pb_ready" | "pb_rec" | "pb_review" | "loading" | "intro" | "camera_error" | "hub" | "walk" | "review" | "uploading" | "result" | "error";
type Attempt = { attempt_id: string; nonce: string; number: number; required_shots: string[] };
const DARK = 0.18;
type Cand = { t: number; blob: Blob; q: { luma: number; sharp: number }; hash: string; head: number | null };
const copyOf = (s: { code: string; title: string; instruction: string }) => SHOT_COPY[s.code] ?? { name: s.title, short: s.title, line: s.instruction };
const nameOf = (code: string) => SHOT_COPY[code]?.name ?? code.replace(/_/g, " ").toLowerCase();

/** Lets the app that opened this page (a WebView, an iframe, or a return link) know how the inspection ended. */
function notifyHost(state: string, caseId: string) {
  const msg = { source: "ps03-inspection", type: "inspection_status", state, case_id: caseId };
  try { window.parent !== window && window.parent.postMessage(msg, "*"); } catch { /* ignore */ }
  try { (window as any).ReactNativeWebView?.postMessage(JSON.stringify(msg)); } catch { /* ignore */ }
  try { (window as any).webkit?.messageHandlers?.ps03?.postMessage(msg); } catch { /* ignore */ }
  try { (window as any).Android?.onInspectionStatus?.(JSON.stringify(msg)); } catch { /* ignore */ }
}

function CarStage({ body, paint, states, scan, autoRotate = true, interactive = true, onPick, carRef, tall }: {
  body: "hatch" | "sedan" | "suv"; paint?: string; states: Record<string, PartState>; scan?: boolean; autoRotate?: boolean; interactive?: boolean;
  onPick?: (c: string) => void; carRef?: React.Ref<Car3DHandle>; tall?: boolean;
}) {
  const [bad, setBad] = useState(false);
  if (bad) return <div className="cx-car3d cx-nogl"><Icon n="info" /> 3D view isn't available on this device. Use the list below.</div>;
  return (
    <Suspense fallback={<div className="cx-car3d cx-skel" />}>
      <Car3D ref={carRef} body={body} paint={paint} states={states} scan={scan} autoRotate={autoRotate} interactive={interactive} onPick={onPick} onUnsupported={() => setBad(true)} className={tall ? "cx-car3d tall" : "cx-car3d"} />
    </Suspense>
  );
}

export default function Capture({ code, fake }: { code: string; fake: boolean }) {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const mode: "video" | "3d" = params.get("mode") === "3d" ? "3d" : "video";   // the guided video inspection is the default; the 3D car view is set aside
  const dev = params.has("dev") || params.has("sim");          // the no-camera helpers stay hidden from real customers
  const returnUrl = params.get("return") || (params.get("from") === "app" ? "/app" : "");

  const [phase, setPhase] = useState<Phase>("loading");
  const [introStep, setIntroStep] = useState(0);
  const [err, setErr] = useState("");
  const [cfg, setCfg] = useState<ShotsConfig | null>(null);
  const [caseInfo, setCaseInfo] = useState<CustomerCase | null>(null);
  const [token, setToken] = useState("");
  const [cur, setCur] = useState("");
  const [hold, setHold] = useState(0);
  const [hint, setHint] = useState("");
  const [announce, setAnnounce] = useState("");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [toast, setToast] = useState("");
  const [clipUrl, setClipUrl] = useState("");
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState(0);
  const [upNote, setUpNote] = useState("");
  const [consent, setConsent] = useState(false);
  const [required, setRequired] = useState<string[]>([]);
  const [draftFound, setDraftFound] = useState(false);
  const [demo, setDemo] = useState(false);
  const [sim, setSim] = useState<Sim | null>(null);
  const [checkLine, setCheckLine] = useState(0);
  const [report, setReport] = useState<Report | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [coached, setCoached] = useState(false);
  const [lang, setLang] = useState<Lang>("en");
  const [voice, setVoice] = useState(false);
  const [checks, setChecks] = useState([false, false, false, false]);
  const [pbIdx, setPbIdx] = useState(0);
  const [pbSecs, setPbSecs] = useState(0);
  const [walkDone, setWalkDone] = useState(0);
  const [rotateHint, setRotateHint] = useState(false);
  const cands = useRef<Cand[]>([]);
  const walkLast = useRef<{ t: number; head: number | null; hash: string }>({ t: 0, head: null, hash: "" });
  const lastWarn = useRef(0);
  const simRef = useRef<Sim | null>(null);
  const autoSubmitted = useRef(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const probe = useRef<HTMLCanvasElement>(document.createElement("canvas"));
  const rec = useRef<SilentRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const frames = useRef<{ id: string; blob: Blob }[]>([]);
  const clip = useRef<Blob | null>(null);
  const attempt = useRef<Attempt | null>(null);
  const stepStart = useRef(0);
  const holdMs = useRef(0);
  const marksRef = useRef<Mark[]>([]);
  const gapsRef = useRef<Gap[]>([]);
  const curRef = useRef("");
  const busy = useRef(false);
  const starting = useRef(false);
  const wake = useRef<any>(null);
  const finishing = useRef(false);
  const heading = useRef<Heading>(new Heading());
  const sideInfo = useRef<Record<string, { hash: string; heading: number | null }>>({});
  const toastTimer = useRef<number>(0);
  const carRef = useRef<Car3DHandle>(null);

  const say = (m: string, ms = 4200) => { setToast(m); window.clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(""), ms); };

  useEffect(() => {
    fakeCfg.plate = params.get("plate") ?? ""; fakeCfg.chassis = params.get("chassis") ?? "";
    fetch("/api/insurer/integration").then((r) => r.json()).then((i) => setDemo(!!i.demo_mode)).catch(() => { });
    (async () => {
      try {
        const [c, r] = await Promise.all([getShots(), redeem(code)]);
        setCfg(c); setToken(r.token); setCaseInfo(r.case);
        setDraftFound(!!(await loadDraft(r.case.case_id)));
        // Reopening the link after submitting shows where the inspection stands, not a new recording screen.
        if (["ANALYZING", "REVIEW_PENDING", "DECIDED", "SURVEY_REQUIRED"].includes(r.case.state)) {
          let cur = await getStatus(r.case.case_id, r.token); setCaseInfo(cur); setPhase("result");
          for (let i = 0; cur.state === "ANALYZING" && i < 60; i++) { await new Promise((x) => setTimeout(x, 2000)); cur = await getStatus(r.case.case_id, r.token); setCaseInfo(cur); }
        } else if (mode === "video") { if (r.case.state === "RESHOOT_REQUIRED") setConsent(true); setPhase(r.case.state === "RESHOOT_REQUIRED" ? "pb_ready" : "pb_check"); }
        else { setIntroStep(r.case.state === "RESHOOT_REQUIRED" ? 4 : 0); setPhase("intro"); }
      } catch (e) { setErr((e as Error).message); setPhase("error"); }
    })();
    return () => { stream.current?.getTracks().forEach((t) => t.stop()); wake.current?.release?.().catch?.(() => { }); heading.current.stop(); };
  }, [code, params]);

  useEffect(() => {   // tell the host app when the inspection reaches an end state
    if (phase === "result" && caseInfo && caseInfo.state !== "ANALYZING") notifyHost(caseInfo.state, caseInfo.case_id);
  }, [phase, caseInfo]);
  useEffect(() => {   // rotating, light-hearted lines while we check
    if (!(phase === "result" && caseInfo?.state === "ANALYZING")) return;
    const id = window.setInterval(() => setCheckLine((n) => (n + 1) % CHECK_LINES.length), 2400);
    return () => window.clearInterval(id);
  }, [phase, caseInfo?.state]);
  useEffect(() => {   // once analysis is over, fetch what the customer may see: parts to retake and anything we noticed
    if (phase !== "result" || !caseInfo || !token || caseInfo.state === "ANALYZING" || report) return;
    let live = true;
    getReport(caseInfo.case_id, token).then(async (r) => {
      if (!live) return;
      setReport(r);
      const got: Record<string, string> = {};
      await Promise.all(r.noticed.map(async (n) => { try { got[n.frame_id] = await getFrameUrl(caseInfo.case_id, n, token); } catch { /* photo is optional */ } }));
      if (live) setPhotos(got);
    }).catch(() => { });
    return () => { live = false; };
  }, [phase, caseInfo, token, report]);

  const shots = useMemo(() => (cfg?.shots ?? []).filter((s) => required.length === 0 || required.includes(s.code)), [cfg, required]);
  const shotOf = useCallback((c: string) => (cfg?.shots ?? []).find((s) => s.code === c), [cfg]);
  const shot: ShotCfg | undefined = shotOf(cur);
  useEffect(() => { fakeCfg.shot = cur; }, [cur]);

  const lockScreen = async () => { try { wake.current = await (navigator as any).wakeLock?.request("screen"); } catch { /* optional */ } };

  const begin = async (to: Phase = "hub") => {
    try {
      heading.current.start();   // optional compass/gyro, asked inside this tap on iPhone
      const cam = await openCamera(fake || !!simRef.current);
      stream.current = cam.stream;
      attempt.current = await startAttempt(caseInfo!.case_id, token);
      setRequired(attempt.current.required_shots);
      gapsRef.current = []; setGaps([]); setToast(""); finishing.current = false; sideInfo.current = {};
      lockScreen();
      setPhase(to);
    } catch (e) { setErr(explainCameraError(e)); setPhase("camera_error"); }
  };

  const startSim = async (kind: "normal" | "missing" | "wrong") => {
    const d = await fetch(`/api/demo/case/${caseInfo!.case_id}/declared`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
    const s: Sim = { plate: kind === "wrong" ? "HR 00 AB 4508" : d.plate, chassis: kind === "wrong" ? "281296" : d.chassis_last6, skip: kind === "missing" ? ["LEFT_SIDE", "REAR"] : [] };
    simRef.current = s; setSim(s); fakeCfg.plate = s.plate; fakeCfg.chassis = s.chassis; autoSubmitted.current = false; setConsent(true);
    await begin(mode === "video" ? "pb_rec" : "hub");
  };
  useEffect(() => {   // ?sim=normal|missing|wrong runs the camera-less walkthrough on its own (demo mode only)
    const k = params.get("sim");
    if ((phase === "intro" || phase === "pb_check") && demo && caseInfo && token && (k === "normal" || k === "missing" || k === "wrong") && !simRef.current) startSim(k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, demo, caseInfo, token]);

  const manifestFor = (a: Attempt, blob: Blob) => ({
    case_id: caseInfo!.case_id, attempt_id: a.attempt_id, nonce: a.nonce, mime_type: blob.type || "video/webm",
    recording_duration_ms: Math.max(1000, ...marksRef.current.map((m) => m.capture_offset_ms), ...gapsRef.current.map((g) => g.end_offset_ms ?? g.start_offset_ms)) + 500,
    marks: marksRef.current, gaps: gapsRef.current, generic_guide: true, consent_external_vision: consent,
    device: { ua: navigator.userAgent.slice(0, 300), mime: blob.type, platform: navigator.platform || "", mobile: /Mobi|Android|iPhone/i.test(navigator.userAgent), secure: window.isSecureContext, synthetic_stream: fake || !!simRef.current, in_webview: window.parent !== window || !!(window as any).ReactNativeWebView },
  });

  const finish = useCallback(async (early?: string, send?: boolean, to: Phase = "review") => {
    if (finishing.current) return;
    finishing.current = true;
    const r = rec.current;
    const blob = r ? await r.stop() : new Blob([], { type: "video/webm" });
    stream.current?.getTracks().forEach((t) => t.stop());
    wake.current?.release?.().catch?.(() => { }); wake.current = null; heading.current.stop();
    clip.current = blob; setClipUrl(URL.createObjectURL(blob));
    if (early) say(early, 9000);
    setGaps([...gapsRef.current]);
    if (attempt.current && blob.size > 0) {
      await saveDraft({ caseId: caseInfo!.case_id, attemptId: attempt.current.attempt_id, recording: blob, frames: frames.current, manifest: manifestFor(attempt.current, blob) });
    }
    if (send) uploadRef.current(); else setPhase(to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseInfo]);
  const uploadRef = useRef<() => void>(() => { });

  // The camera stays on between parts but the recording pauses, so the file holds only the photos' moments.
  useEffect(() => {
    if (phase !== "walk" || !cur || !stream.current) return;
    (async () => {
      const v = videoRef.current;
      if (!v || starting.current) return;
      starting.current = true;
      try {
        if (v.srcObject !== stream.current) { v.srcObject = stream.current; v.muted = true; v.playsInline = true; }
        await v.play();
        if (!rec.current) {
          rec.current = new SilentRecorder(stream.current!);
          rec.current.onDead = (reason) => {
            const at = rec.current?.now() ?? 0;
            gapsRef.current = [...gapsRef.current, { start_offset_ms: at, end_offset_ms: null, reason }];
            const done = marksRef.current.length;
            finish(done > 0 ? `Your camera stopped. We've kept your first ${done} ${done === 1 ? "photo" : "photos"}. Send them and we'll ask for the rest.` : "Your camera stopped. Let's try again.");
          };
          await rec.current.start();
        } else rec.current.resume();
        stepStart.current = rec.current.now();
        setAnnounce(`${nameOf(cur)}. ${SHOT_COPY[cur]?.line ?? ""}`);
      } catch (e) { setErr(explainCameraError(e)); setPhase("camera_error"); }
      finally { starting.current = false; }
    })();
  }, [phase, cur, finish]);

  useEffect(() => {   // phone locked or app switched: mark the gap, never stitch over it
    if (phase !== "walk" && phase !== "pb_rec") return;
    let hiddenAt: number | null = null;
    const onVis = async () => {
      const r = rec.current;
      if (!r || r.dead) return;
      if (document.hidden) { hiddenAt = r.now(); return; }
      lockScreen();
      const alive = r.ensureRunning();
      if (hiddenAt !== null && alive) {
        const end = r.now();
        if (end - hiddenAt > 500) {
          gapsRef.current = [...gapsRef.current, { start_offset_ms: hiddenAt, end_offset_ms: end, reason: "page_hidden" }];
          setGaps([...gapsRef.current]);
          holdMs.current = 0; setHold(0); stepStart.current = r.now();
          say("Welcome back. Hold this one steady again. Your other photos are safe.", 6000);
        }
      }
      hiddenAt = null;
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [phase]);

  const toHub = (justDone?: string) => {
    rec.current?.pause();
    holdMs.current = 0; setHold(0); setHint(""); setCur(""); curRef.current = "";
    setPhase("hub");
    if (justDone) window.setTimeout(() => carRef.current?.flash(justDone), 350);
  };

  const next = async (m: Mark, frameBlob?: Blob) => {
    const old = marksRef.current.find((x) => x.shot_code === m.shot_code);
    if (old?.frame_id) frames.current = frames.current.filter((f) => f.id !== old.frame_id);
    marksRef.current = [...marksRef.current.filter((x) => x.shot_code !== m.shot_code), m]; setMarks(marksRef.current);
    setThumbs((t) => {
      const n = { ...t }; if (n[m.shot_code]) URL.revokeObjectURL(n[m.shot_code]); delete n[m.shot_code];
      if (frameBlob) n[m.shot_code] = URL.createObjectURL(frameBlob);
      return n;
    });
    setToast("");
    try { navigator.vibrate?.(30); } catch { /* optional */ }
    toHub(m.method === "skipped" ? undefined : m.shot_code);
  };

  const capture = useCallback(async (method: "auto_hold" | "manual") => {
    const v = videoRef.current, r = rec.current;
    const s = shotOf(curRef.current);
    if (!v || !r || !s || busy.current || r.dead) return;
    if (v.readyState < 2) { setHint(HINTS.warm); return; }
    const q = sampleQuality(v, probe.current);
    if (q.luma < DARK) { setHint(HINTS.tooDark); return; }
    // Left must not look like right. Check the picture and (if the phone gives it) the compass, before moving on.
    const hash = dhash(v), head = heading.current.get();
    if (!(fake || simRef.current)) {
      for (const other of OPPOSITES[s.code] ?? []) {
        const prev = sideInfo.current[other];
        if (!prev) continue;
        const alike = hamming(hash, prev.hash) <= SAME_MAX_HAMMING;
        const sameWay = head !== null && prev.heading !== null && circDiff(head, prev.heading) < MIN_HEADING_DIFF;
        if (alike || sameWay) {
          say(`That looks like the ${nameOf(other).toLowerCase()} again. Walk round to the other side and try again.`, 5200);
          try { navigator.vibrate?.([60, 40, 60]); } catch { /* optional */ }
          holdMs.current = 0; setHold(0);
          return;
        }
      }
    }
    busy.current = true;
    try {
      const blob = await grabFrame(v);
      const id = `fr_${s.code}_${Math.round(performance.now())}`;
      frames.current.push({ id, blob });
      sideInfo.current[s.code] = { hash, heading: head };
      const [h0, h1, h2, h3] = hashParts(hash);
      await next({
        shot_code: s.code, method, start_offset_ms: stepStart.current, capture_offset_ms: r.now(), frame_id: id,
        client_quality: { ...q, ...(head !== null ? { heading: Math.round(head) } : {}), h0, h1, h2, h3 }
      }, blob);
    } finally { busy.current = false; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotOf, fake]);

  const skip = () => {
    const r = rec.current; if (!r || !curRef.current) return;
    next({ shot_code: curRef.current, method: "skipped", start_offset_ms: stepStart.current, capture_offset_ms: r.now(), skip_reason: "customer_cannot_capture" });
  };

  const openPart = (c: string) => {
    if (busy.current || !shotOf(c)) return;
    curRef.current = c; setCur(c); holdMs.current = 0; setHold(0); setHint(""); setToast(""); setCoached(true);
    setPhase("walk");
  };
  const pick = (c: string) => {
    setCoached(true);
    if (!shots.some((s) => s.code === c)) { say(`${nameOf(c)} is already good. No need to redo it.`, 2600); return; }
    carRef.current?.focus(c);
    window.setTimeout(() => openPart(c), 380);
  };

  useEffect(() => {   // hold timer: real elapsed time, only while the view is usable
    if (phase !== "walk" || !cfg) return;
    const need = cfg.min_hold_seconds * 1000;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(now - last, 600); last = now;
      const v = videoRef.current;
      if (!v || busy.current || document.hidden || !rec.current || rec.current.isPaused || starting.current) return;
      if (v.readyState < 2) { setHint(HINTS.warm); return; }
      const q = sampleQuality(v, probe.current);
      if (q.luma < DARK) { setHint(HINTS.dark); return; }
      setHint(HINTS.steady);
      holdMs.current += dt; setHold(Math.min(1, holdMs.current / need));
      if (holdMs.current >= need) { holdMs.current = 0; capture("auto_hold"); }
    }, 250);
    return () => window.clearInterval(id);
  }, [phase, cfg, capture]);

  const skipRef = useRef<() => void>(() => { });
  skipRef.current = skip;
  useEffect(() => {   // camera-less demo walkthrough: opens the bonnet first, then the rest, then sends
    if (!sim) return;
    if (phase === "hub") {
      const t = window.setTimeout(() => {
        const left = shots.filter((s) => !marksRef.current.some((m) => m.shot_code === s.code)).map((s) => s.code);
        if (!left.length) { if (!autoSubmitted.current) { autoSubmitted.current = true; finish(undefined, true); } return; }
        const c = left.includes("ENGINE_BAY") ? "ENGINE_BAY" : left[0];
        carRef.current?.focus(c); window.setTimeout(() => openPart(c), 500);
      }, 1500);
      return () => window.clearTimeout(t);
    }
    if (phase === "walk") {
      const t = window.setTimeout(() => { sim.skip.includes(curRef.current) ? skipRef.current() : capture("manual"); }, 2300);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, sim, marks, cur, capture]);
  useEffect(() => {
    if (phase === "review" && sim && !autoSubmitted.current) { autoSubmitted.current = true; const t = window.setTimeout(() => uploadRef.current(), 2500); return () => window.clearTimeout(t); }
  }, [phase, sim]);

  const retake = () => {
    Object.values(thumbs).forEach((u) => URL.revokeObjectURL(u));
    marksRef.current = []; setMarks([]); frames.current = []; clip.current = null; sideInfo.current = {};
    gapsRef.current = []; setGaps([]); holdMs.current = 0; setHold(0); rec.current = null; starting.current = false; setErr(""); setClipUrl(""); setToast(""); setThumbs({});
    simRef.current = null; setSim(null); autoSubmitted.current = false; setReport(null); setPhotos({}); setCur(""); curRef.current = "";
    setIntroStep(4); setPhase(mode === "video" ? "pb_ready" : "intro");
  };

  const upload = async () => {
    setPhase("uploading"); setProgress(0); setErr(""); setUpNote("");
    try {
      const a = attempt.current!;
      const manifest = manifestFor(a, clip.current!);
      const kept = frames.current.filter((f) => marksRef.current.some((m) => m.frame_id === f.id));
      const uploadId = await resumableUpload(a.attempt_id, token, clip.current!, (s) => { setProgress(s.sent / s.total); setUpNote(s.note); });
      let res = await finalize(a.attempt_id, token, manifest, uploadId, kept);
      await clearDraft(caseInfo!.case_id);
      setReport(null); setCaseInfo(res); setPhase("result");
      for (let i = 0, wait = 1500; res.state === "ANALYZING" && i < 120; i++, wait = Math.min(wait * 1.3, 5000)) {
        await new Promise((r) => setTimeout(r, wait));
        try { res = await getStatus(res.case_id, token); setCaseInfo(res); } catch { /* transient */ }
      }
    } catch (e) { setErr((e as Error).message); setPhase(mode === "video" ? "pb_review" : "review"); }
  };
  uploadRef.current = upload;

  const resumeDraft = async () => {
    const d = await loadDraft(caseInfo!.case_id);
    if (!d) { setDraftFound(false); return; }
    attempt.current = { attempt_id: d.attemptId, nonce: (d.manifest as any).nonce, number: 0, required_shots: [] };
    const m = d.manifest as any;
    marksRef.current = m.marks; setMarks(m.marks); gapsRef.current = m.gaps ?? []; setGaps(m.gaps ?? []);
    frames.current = d.frames; clip.current = d.recording; setClipUrl(URL.createObjectURL(d.recording));
    const th: Record<string, string> = {};
    for (const mk of m.marks as Mark[]) { const f = d.frames.find((x) => x.id === mk.frame_id); if (f) th[mk.shot_code] = URL.createObjectURL(f.blob); }
    setThumbs(th);
    setRequired(m.marks.length < (cfg?.shots.length ?? 12) ? m.marks.map((x: Mark) => x.shot_code) : []);
    setPbSecs(Math.round((m.recording_duration_ms ?? 0) / 1000));
    setPhase(mode === "video" ? "pb_review" : "review");
  };

  const goBack = () => { if (returnUrl) location.href = returnUrl; };
  const car = caseInfo?.car ?? { body: "hatch" as const, colour: "silver" };
  const model = caseInfo?.vehicle?.split("·")[0]?.trim() ?? "your car";

  // part colours for the hub
  const hubStates = useMemo(() => {
    const m: Record<string, PartState> = {};
    const nextCode = shots.find((s) => !marks.some((k) => k.shot_code === s.code))?.code;
    for (const s of cfg?.shots ?? []) {
      const mk = marks.find((k) => k.shot_code === s.code);
      m[s.code] = !shots.some((x) => x.code === s.code) ? "done" : mk && mk.method !== "skipped" ? "done" : s.code === nextCode ? "next" : "idle";
    }
    return m;
  }, [cfg, shots, marks]);

  const resultStates = useMemo(() => {
    const m: Record<string, PartState> = {};
    if (!report) return m;
    for (const [k, v] of Object.entries(report.shots)) m[k] = v === "ok" ? "done" : "retake";
    for (const n of report.noticed) m[n.shot] = "noticed";
    return m;
  }, [report]);

  // ------------------------------------------------------------------ guided video inspection
  const pbSteps = useMemo(() => PB_STEPS.filter((x) => required.length === 0 || x.shots.some((c) => required.includes(c))), [required]);
  const walkShots = useMemo(() => WALK_ORDER.filter((c) => required.length === 0 || required.includes(c)), [required]);
  const pbStep = pbSteps[Math.min(pbIdx, Math.max(0, pbSteps.length - 1))];
  const loose = fake || !!simRef.current;

  const grabCand = async (): Promise<Cand | null> => {
    const v = videoRef.current, r = rec.current;
    if (!v || !r || r.dead || r.isPaused || v.readyState < 2) return null;
    const q = sampleQuality(v, probe.current);
    if (q.luma < DARK) return null;
    const t = r.now(), hash = dhash(v), head = heading.current.get();
    return { t, blob: await grabFrame(v), q, hash, head };
  };
  const markFrom = (code: string, c: Cand, method: "auto_hold" | "manual", startAt: number) => {
    const old = marksRef.current.find((x) => x.shot_code === code);
    if (old?.frame_id) frames.current = frames.current.filter((f) => f.id !== old.frame_id);
    const id = `fr_${code}_${Math.round(performance.now())}`;
    frames.current.push({ id, blob: c.blob }); sideInfo.current[code] = { hash: c.hash, heading: c.head };
    const [h0, h1, h2, h3] = hashParts(c.hash);
    const m: Mark = {
      shot_code: code, method, start_offset_ms: Math.min(startAt, c.t), capture_offset_ms: c.t, frame_id: id,
      client_quality: { ...c.q, ...(c.head !== null ? { heading: Math.round(c.head) } : {}), h0, h1, h2, h3 }
    };
    marksRef.current = [...marksRef.current.filter((x) => x.shot_code !== code), m]; setMarks(marksRef.current);
  };
  const markSkipped = (code: string) => {
    const r = rec.current; if (!r || marksRef.current.some((x) => x.shot_code === code)) return;
    marksRef.current = [...marksRef.current, { shot_code: code, method: "skipped", start_offset_ms: stepStart.current, capture_offset_ms: r.now(), skip_reason: "customer_cannot_capture" }]; setMarks(marksRef.current);
  };
  const leaveFullscreen = () => { try { document.fullscreenElement && document.exitFullscreen?.(); } catch { /* optional */ } try { (screen.orientation as any)?.unlock?.(); } catch { /* optional */ } };
  const pbFinish = async () => {
    const r = rec.current;
    setPbSecs(Math.round((r?.now() ?? 0) / 1000));
    leaveFullscreen();
    await finish(undefined, false, "pb_review");
  };
  const pbNext = async () => {
    const r = rec.current, s = pbStep;
    if (!r || !s || busy.current) return;
    busy.current = true;
    try {
      if (s.walk) { for (const c of walkShots) markSkipped(c); }
      else if (s.shots.length) {
        const code = s.shots[0];
        const pool = cands.current.filter((x) => x.t >= Math.max(stepStart.current, r.now() - 2500));
        const best = pool.length ? pool.reduce((a, b) => (b.q.sharp > a.q.sharp ? b : a)) : await grabCand();
        if (best) markFrom(code, best, "manual", stepStart.current); else markSkipped(code);
      }
    } finally { busy.current = false; }
    if (pbIdx >= pbSteps.length - 1) { await pbFinish(); return; }
    setPbIdx(pbIdx + 1); stepStart.current = r.now(); cands.current = [];
  };
  const beginPb = () => {
    try { document.documentElement.requestFullscreen?.().then(() => (screen.orientation as any)?.lock?.("landscape")).catch(() => { }); } catch { /* optional */ }
    marksRef.current = []; setMarks([]); frames.current = []; cands.current = []; sideInfo.current = {}; setPbIdx(0); setWalkDone(0); setPbSecs(0); setErr("");
    begin("pb_rec");
  };
  const pbRetake = () => { leaveFullscreen(); retake(); };

  useEffect(() => {   // start the ONE continuous recording when the camera screen opens
    if (phase !== "pb_rec" || !stream.current || rec.current || starting.current) return;
    starting.current = true;
    (async () => {
      try {
        const v = videoRef.current!;
        v.srcObject = stream.current; v.muted = true; v.playsInline = true; await v.play();
        const r = new SilentRecorder(stream.current!);
        r.onDead = (reason) => {
          gapsRef.current = [...gapsRef.current, { start_offset_ms: r.now(), end_offset_ms: null, reason }];
          pbFinish();
        };
        rec.current = r; await r.start();
        stepStart.current = r.now();
        setRotateHint(window.innerHeight > window.innerWidth); window.setTimeout(() => setRotateHint(false), 6000);
      } catch (e) { setErr(explainCameraError(e)); setPhase("camera_error"); rec.current = null; }
      finally { starting.current = false; }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  useEffect(() => {   // clock, rolling frame candidates, and the walk-around auto capture
    if (phase !== "pb_rec") return;
    const clock = window.setInterval(() => { const r = rec.current; if (r && !r.dead) setPbSecs(Math.round(r.now() / 1000)); }, 1000);
    let working = false;
    const tick = window.setInterval(async () => {
      const r = rec.current, s = pbStep;
      if (!r || r.dead || !s || working || busy.current || document.hidden) return;
      working = true;
      try {
        const c = await grabCand();
        if (!c) return;
        cands.current = [...cands.current.filter((x) => x.t > c.t - 3500), c];
        if (!s.walk) return;
        const expected = walkShots.find((code) => !marksRef.current.some((m) => m.shot_code === code));
        if (!expected) return;
        const last = walkLast.current, dwell = c.t - last.t;
        const headOk = c.head !== null && last.head !== null ? circDiff(c.head, last.head) >= 28 : dwell >= 4000;
        const diffOk = !last.hash || hamming(c.hash, last.hash) >= 6;
        const hold = (cfg?.min_hold_seconds ?? 2) * 1000 + 400;   // each side must be in view for at least the minimum hold
        if (loose ? dwell < hold : !(dwell >= Math.max(2800, hold) && headOk && diffOk)) return;
        if (!loose) {
          for (const other of OPPOSITES[expected] ?? []) {
            const prev = sideInfo.current[other];
            if (!prev) continue;
            const alike = hamming(c.hash, prev.hash) <= SAME_MAX_HAMMING;
            const sameWay = c.head !== null && prev.heading !== null && circDiff(c.head, prev.heading) < MIN_HEADING_DIFF;
            if (alike || sameWay) {
              if (Date.now() - lastWarn.current > 6000) { lastWarn.current = Date.now(); say(`That looks like the ${nameOf(other).toLowerCase()} again. Keep walking round the car.`, 4000); }
              return;
            }
          }
        }
        markFrom(expected, c, "auto_hold", last.t);
        walkLast.current = { t: c.t, head: c.head, hash: c.hash };
        setWalkDone((n) => n + 1);
        try { navigator.vibrate?.(25); } catch { /* optional */ }
      } finally { working = false; }
    }, 650);
    return () => { window.clearInterval(clock); window.clearInterval(tick); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, pbStep, walkShots]);
  useEffect(() => {   // entering the walk-around: remember where we started
    if (phase === "pb_rec" && pbStep?.walk) walkLast.current = { t: rec.current?.now() ?? 0, head: heading.current.get(), hash: sideInfo.current.FRONT?.hash ?? "" };
  }, [phase, pbStep]);
  useEffect(() => { fakeCfg.shot = phase === "pb_rec" && pbStep ? (pbStep.walk ? (walkShots.find((c) => !marksRef.current.some((m) => m.shot_code === c)) ?? "") : pbStep.shots[0] ?? "") : fakeCfg.shot; });
  useEffect(() => { if (phase === "pb_rec" && voice && pbStep) speak(`${stepText(lang, pbStep.id).t}. ${stepText(lang, pbStep.id).s}`, lang); }, [phase, voice, lang, pbIdx, pbStep]);
  useEffect(() => {   // camera-less demo of the guided video: moves through the nine steps on its own, then submits
    if (phase !== "pb_rec" || !sim || !pbStep) return;
    const ms = pbStep.walk ? walkShots.length * ((cfg?.min_hold_seconds ?? 2) * 1000 + 900) + 3000 : 2300;
    const t = window.setTimeout(() => { if (pbStep.walk) { for (const c of walkShots) if (sim.skip.includes(c)) markSkipped(c); } pbNext(); }, ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, sim, pbIdx]);
  useEffect(() => {
    if (phase === "pb_review" && sim && !autoSubmitted.current) { autoSubmitted.current = true; const t = window.setTimeout(() => uploadRef.current(), 2500); return () => window.clearTimeout(t); }
  }, [phase, sim]);

  // ------------------------------------------------------------------ screens
  const video = <video ref={videoRef} className={phase === "walk" || phase === "pb_rec" ? "cx-cam" : "cx-cam off"} muted playsInline aria-label="Live camera" />;

  if (phase === "pb_check") return (
    <Checklist lang={lang} setLang={setLang} checks={checks} toggle={(i) => setChecks((c) => c.map((v, k) => (k === i ? !v : v)))} consent={consent} setConsent={setConsent}
      onStart={() => setPhase("pb_ready")} vehicle={caseInfo?.vehicle ?? ""} plate={caseInfo?.plate ?? ""} draft={draftFound} onResume={resumeDraft} onBack={returnUrl ? goBack : undefined}
      dev={dev && demo ? (<div className="pb-actions" style={{ marginTop: 0 }}><button className="pb-btn ghost" onClick={() => startSim("normal")}>Demo: simulate everything right</button><button className="pb-btn ghost" onClick={() => startSim("missing")}>Demo: skip left side and back</button><button className="pb-btn ghost" onClick={() => startSim("wrong")}>Demo: a different car</button></div>) : null} />
  );
  if (phase === "pb_ready") return <Ready lang={lang} setLang={setLang} onBack={() => setPhase("pb_check")} onStart={beginPb} retake={caseInfo?.state === "RESHOOT_REQUIRED" ? caseInfo.reshoot_labels : undefined} />;
  if (phase === "pb_rec" && pbStep) return (
    <div className="cx-app">{video}
      <div className="pb-recwrap">
        {rotateHint && <div className="pb-rotate" role="status">Turn your phone sideways for the best view</div>}
        {toast && <div className="pb-toast" role="alert">{toast}</div>}
        <RecBar lang={lang} idx={pbIdx} total={pbSteps.length} step={pbStep} onNext={pbNext} secs={pbSecs} voice={voice} toggleVoice={() => { setVoice((v) => !v); try { window.speechSynthesis.cancel(); } catch { /* optional */ } }} walkDone={walkDone} walkTotal={walkShots.length} />
      </div>
    </div>
  );
  if (phase === "pb_review") return <Review lang={lang} clipUrl={clipUrl} secs={pbSecs} onRetake={pbRetake} onSubmit={upload} err={err} note={gaps.length ? "Your phone paused for a moment, so we may ask for a part again." : toast} />;

  if (phase === "loading") return <div className="cx-app"><main className="cx-screen cx-center"><div className="cx-radar" aria-hidden><Icon n="scan" size={44} stroke={1.5} /></div><p className="cx-sub">Getting your car check ready…</p></main></div>;
  if (phase === "error") return (
    <div className="cx-app"><main className="cx-screen cx-center">
      <div className="cx-badge warn" aria-hidden><Icon n="link" size={40} /></div>
      <h1 className="cx-title">This link can't be opened</h1>
      <p className="cx-sub" role="alert">{err.includes("expired") ? "It has expired. Ask your insurer to send you a fresh one." : "Please check the link, or ask your insurer to send it again."}</p>
      {returnUrl && <button className="cx-btn ghost" onClick={goBack}>Back</button>}
    </main></div>
  );

  if (phase === "camera_error") return (
    <div className="cx-app"><main className="cx-screen cx-center">
      <div className="cx-badge warn" aria-hidden><Icon n="camera" size={40} /></div>
      <h1 className="cx-title">We can't see your camera</h1>
      <p className="cx-sub" role="alert">{err}</p>
      <div className="cx-card" style={{ textAlign: "left" }}><b>Quick fix</b><p className="cx-note" style={{ margin: "6px 0 0" }}>Tap the lock or "aA" icon in the address bar, set Camera to Allow, then try again.</p></div>
      <div className="cx-foot" style={{ width: "100%" }}><button className="cx-btn" onClick={() => { starting.current = false; setIntroStep(4); setPhase("intro"); }}>Try again</button></div>
    </main></div>
  );

  if (phase === "intro") {
    const reshoot = caseInfo?.state === "RESHOOT_REQUIRED";
    const back = () => setIntroStep((n) => Math.max(0, n - 1));
    const Top = ({ n }: { n: number }) => (
      <div className="cx-nav">
        <button className="cx-x flat" onClick={back} aria-label="Back"><Icon n="back" /></button>
        <div className="cx-dots" aria-hidden>{[1, 2, 3, 4].map((i) => <i key={i} className={i === n ? "on" : i < n ? "past" : ""} />)}</div>
        <span style={{ width: 44 }} />
      </div>
    );
    const walk = (cfg?.shots ?? []).filter((x) => x.kind === "exterior" && x.orientation !== "roof");
    const roof = (cfg?.shots ?? []).filter((x) => x.orientation === "roof");
    const close = (cfg?.shots ?? []).filter((x) => x.kind === "closeup");
    const Row = ({ s: x, i }: { s: ShotCfg; i: number }) => <li><span className="cx-n">{i}</span><div><b>{copyOf(x).name}</b><span>{x.kind === "closeup" ? "Close-up" : copyOf(x).side ? `${copyOf(x).side === "left" ? "Left" : "Right"} of the car` : "Whole panel in view"}</span></div></li>;
    let n = 0;
    return (
      <div className="cx-app"><main className="cx-screen" key={introStep}>
        {introStep === 0 && (<>
          <div className="cx-hero">
            <CarStage body={car.body} paint={car.colour} states={{}} autoRotate interactive={false} />
            <div className="cx-detect"><span className="cx-pulse" />Found your car<b>{model} · {BODY_NAME[car.body]}</b></div>
          </div>
          <div style={{ display: "grid", gap: 10 }}>
            <h1 className="cx-title">Let's check your {model}</h1>
            <p className="cx-sub">Turn the car on your screen, tap a part, take the photo. About three minutes.</p>
          </div>
          <div className="cx-foot">
            {draftFound && <button className="cx-btn ghost" onClick={resumeDraft}>Pick up where I left off</button>}
            <button className="cx-btn" onClick={() => setIntroStep(reshoot ? 4 : 1)}>{reshoot ? "Let's fix it" : "Get started"}</button>
            <p className="cx-note" style={{ textAlign: "center", margin: 0 }}>Private. Used only for this car check.</p>
          </div>
        </>)}

        {introStep === 1 && (<>
          <Top n={1} />
          <div style={{ display: "grid", gap: 8 }}>
            <h1 className="cx-title">Is this your car?</h1>
            <p className="cx-sub">This is what your insurer has on file.</p>
          </div>
          <div className="cx-mini"><CarStage body={car.body} paint={car.colour} states={{}} autoRotate interactive={false} /></div>
          <dl className="cx-facts">
            <div><dt>Car</dt><dd>{model}</dd></div>
            <div><dt>Body</dt><dd>{BODY_NAME[car.body]}</dd></div>
            <div><dt>Colour</dt><dd style={{ textTransform: "capitalize" }}>{car.colour}</dd></div>
            <div><dt>Number plate</dt><dd>{caseInfo?.plate}</dd></div>
            {caseInfo?.policy_no && <div><dt>Policy</dt><dd>{caseInfo.policy_no}</dd></div>}
            {caseInfo?.owner && <div><dt>Policy holder</dt><dd>{caseInfo.owner}</dd></div>}
          </dl>
          <div className="cx-foot">
            <button className="cx-btn" onClick={() => setIntroStep(2)}>Yes, that's my car</button>
            <button className="cx-btn ghost" onClick={() => setIntroStep(9)}>No, something's different</button>
          </div>
        </>)}

        {introStep === 2 && (<>
          <Top n={2} />
          <div style={{ display: "grid", gap: 8 }}>
            <h1 className="cx-title">What we'll ask for</h1>
            <p className="cx-sub">{cfg?.shots.length ?? 12} photos, in any order you like. Each one takes a few seconds.</p>
          </div>
          <div className="cx-list">
            <h3>Around the car</h3><ol>{walk.map((x) => <Row key={x.code} s={x} i={++n} />)}</ol>
            <h3>On top</h3><ol>{roof.map((x) => <Row key={x.code} s={x} i={++n} />)}</ol>
            <h3>Close-ups</h3><ol>{close.map((x) => <Row key={x.code} s={x} i={++n} />)}</ol>
          </div>
          <div className="cx-foot"><button className="cx-btn" onClick={() => setIntroStep(3)}>Continue</button></div>
        </>)}

        {introStep === 3 && (<>
          <Top n={3} />
          <div style={{ display: "grid", gap: 8 }}>
            <h1 className="cx-title">How it works</h1>
            <p className="cx-sub">No forms. No uploads. No photographer.</p>
          </div>
          <div className="cx-steps">
            <div className="cx-step"><div className="cx-ico"><Icon n="drag" /></div><div><b>Turn your car</b><span>Drag the 3D car round. Every part you need to photograph is on it.</span></div></div>
            <div className="cx-step"><div className="cx-ico"><Icon n="tap" /></div><div><b>Tap a part</b><span>The camera opens. Hold steady and the photo is taken. The part turns green.</span></div></div>
            <div className="cx-step"><div className="cx-ico"><Icon n="spark" /></div><div><b>We take it from here</b><span>Anything that needs a retake turns red. Anything we notice, we show you.</span></div></div>
          </div>
          <div className="cx-foot"><button className="cx-btn" onClick={() => setIntroStep(4)}>Continue</button></div>
        </>)}

        {introStep === 4 && (<>
          {!reshoot && <Top n={4} />}
          <div style={{ display: "grid", gap: 8, paddingTop: reshoot ? 8 : 0 }}>
            <h1 className="cx-title">{reshoot ? "A few retakes" : "Before you start"}</h1>
            {reshoot ? <p className="cx-sub" role="status">{caseInfo?.reshoot_labels?.length ? "We only need these again:" : caseInfo?.message}</p> : <p className="cx-sub">Three things for a good result.</p>}
          </div>
          {reshoot && caseInfo?.reshoot_labels?.length ? <div className="cx-chips" style={{ justifyContent: "flex-start" }}>{caseInfo.reshoot_labels.map((l) => <span className="cx-chip warn" key={l}><Icon n="refresh" size={15} />{l}</span>)}</div> : null}
          <ul className="cx-check">
            <li>Daylight is best. Shade is fine.</li>
            <li>Room to walk all the way round the car</li>
            <li>Just your car in view: no people or other plates</li>
          </ul>
          <div className="cx-perms">
            <h3>What your phone will ask</h3>
            <div><Icon n="camera" size={20} /><p><b>Camera</b><span>To take the photos. Nothing is recorded with sound.</span></p></div>
            <div><Icon n="motion" size={20} /><p><b>Motion sensors <em>optional</em></b><span>Helps us tell left from right. Fine to say no.</span></p></div>
            <div><Icon n="lock" size={20} /><p><b>Location</b><span>Not used.</span></p></div>
          </div>
          <label className="cx-consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>This is my car, or I have the owner's OK. I'm fine with AI helping to check the photos. They stay private and are used only for this car check.</span></label>
          {dev && demo && (
            <div className="cx-dev"><b style={{ fontSize: 14 }}>Demo helpers (no camera)</b>
              <button className="cx-btn ghost" onClick={() => startSim("normal")}>{reshoot ? "Simulate the retakes" : "Simulate: everything right"}</button>
              {!reshoot && <><button className="cx-btn ghost" onClick={() => startSim("missing")}>Simulate: skip left side and back</button>
                <button className="cx-btn ghost" onClick={() => startSim("wrong")}>Simulate: a different car</button></>}</div>)}
          <div className="cx-foot"><button className="cx-btn" disabled={!consent} onClick={() => begin()}><Icon n="camera" />Open camera</button>
            <p className="cx-note" style={{ textAlign: "center", margin: 0 }}>Your phone will ask to use the camera. Tap Allow.</p></div>
        </>)}

        {introStep === 9 && (<>
          <Top n={1} />
          <div className="cx-center" style={{ flex: 1, display: "grid", alignContent: "center", justifyItems: "center", gap: 14, textAlign: "center" }}>
            <div className="cx-badge warn" aria-hidden><Icon n="doc" size={38} /></div>
            <h1 className="cx-title">Let's get that fixed</h1>
            <p className="cx-sub">Please contact your insurer and ask them to update the car details. They'll send you a fresh link.</p>
          </div>
          <div className="cx-foot">{returnUrl && <button className="cx-btn" onClick={goBack}>Back to my policy</button>}<button className="cx-btn ghost" onClick={() => setIntroStep(1)}>Actually, it is my car</button></div>
        </>)}
      </main></div>
    );
  }

  // ---- the 3D hub: turn the car, tap a part
  if (phase === "hub" || phase === "walk") {
    const list = shots;
    const done = list.filter((s) => marks.some((m) => m.shot_code === s.code && m.method !== "skipped")).length;
    const allMarked = list.length > 0 && list.every((s) => marks.some((m) => m.shot_code === s.code));
    const nextCode = list.find((s) => !marks.some((m) => m.shot_code === s.code))?.code;
    const c = shot ? copyOf(shot) : null;
    const R = 36, C = 2 * Math.PI * R;
    return (
      <div className="cx-app">
        {video}
        {phase === "hub" && (
          <main className="cx-hub">
            <header className="cx-hubtop">
              <div><small>{model}</small><b>Tap a part to photograph it</b></div>
              <div className="cx-count" aria-label={`${done} of ${list.length} done`}><i style={{ ["--p" as any]: done / Math.max(1, list.length) }} /><span>{done}<em>/{list.length}</em></span></div>
            </header>
            <div className="cx-stage">
              <CarStage body={car.body} paint={car.colour} states={hubStates} onPick={pick} carRef={carRef} autoRotate={!coached} tall />
              {!coached && <div className="cx-coach"><Icon n="drag" size={18} />Drag to turn<span>·</span><Icon n="tap" size={18} />Tap a part</div>}
              {toast && <div className="cx-toast" role="status">{toast}</div>}
              <div className="cx-legend"><span><i className="g" />Photo taken</span><span><i className="m" />Next</span><span><i className="n" />To do</span></div>
            </div>
            <section className="cx-dock">
              <div className="cx-strip" role="list">
                {list.map((s) => {
                  const mk = marks.find((m) => m.shot_code === s.code); const ok = mk && mk.method !== "skipped";
                  return (
                    <button role="listitem" key={s.code} className={`cx-pc ${ok ? "done" : mk ? "skipped" : s.code === nextCode ? "next" : ""}`} onClick={() => pick(s.code)}>
                      <span className="cx-pcimg">{ok && thumbs[s.code] ? <img src={thumbs[s.code]} alt="" /> : <Icon n={ok ? "check" : "camera"} size={18} />}{ok && <i><Icon n="check" size={11} stroke={3} /></i>}</span>
                      <b>{copyOf(s).short}</b><em>{ok ? "Done" : mk ? "Skipped" : "To do"}</em>
                    </button>
                  );
                })}
              </div>
              {gaps.length > 0 && <p className="cx-note" style={{ margin: 0 }}>Your phone paused for a moment, so we may ask for a photo again.</p>}
              {allMarked
                ? <button className="cx-btn" onClick={() => finish(undefined, true)}>{done === list.length ? "Send for checking" : "Send what I have"}<Icon n="arrow" /></button>
                : <button className="cx-btn" onClick={() => nextCode && pick(nextCode)}><Icon n="camera" />{done === 0 ? "Start with " : "Next: "}{nextCode ? copyOf(shotOf(nextCode)!).short.toLowerCase() : ""}</button>}
            </section>
          </main>
        )}
        {phase === "walk" && shot && c && (
          <main className="cx-walk">
            <Viewfinder shot={shot} />
            <header className="cx-top">
              <div className="cx-toprow">
                <button className="cx-x" onClick={() => toHub()} aria-label="Back to the car"><Icon n="close" /></button>
                <span className={`cx-sidebadge ${c.side ?? "neutral"}`}>{c.side === "left" ? "LEFT SIDE" : c.side === "right" ? "RIGHT SIDE" : `${done} of ${list.length} done`}</span>
              </div>
            </header>
            {toast && <div className="cx-toast" role="alert">{toast}</div>}
            <section className="cx-sheet">
              <CarMap shot={shot} size={74} />
              <div><h2>{c.name}</h2><p>{c.line}</p></div>
              <button className="cx-shutter" onClick={() => capture("manual")} aria-label={`Capture ${c.name}`}>
                <svg viewBox="0 0 80 80" width="78" height="78"><circle cx="40" cy="40" r={R} fill="none" stroke="rgba(255,255,255,.22)" strokeWidth="5" />
                  <circle cx="40" cy="40" r={R} fill="none" stroke="#6fd8ff" strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - hold)} style={{ transition: "stroke-dashoffset .25s linear" }} /></svg>
                <span className="core" />
              </button>
              <div className="cx-hint"><span role="status">{hint || HINTS.steady}</span><button className="cx-link" onClick={skip}>Can't get this one</button></div>
            </section>
            <div style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }} aria-live="polite">{announce}</div>
          </main>
        )}
      </div>
    );
  }

  if (phase === "uploading") {
    const R = 62, C = 2 * Math.PI * R;
    return (
      <div className="cx-app"><main className="cx-screen cx-center">
        <div className="cx-ring"><svg viewBox="0 0 150 150" width="150" height="150"><circle cx="75" cy="75" r={R} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="10" />
          <circle cx="75" cy="75" r={R} fill="none" stroke="#6fd8ff" strokeWidth="10" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - progress)} style={{ transition: "stroke-dashoffset .3s" }} /></svg>
          <b>{Math.round(progress * 100)}%</b></div>
        <h1 className="cx-title">Sending it over…</h1>
        <p className="cx-sub" role="status">{upNote ? "Signal wobbly? No worries. We'll pick up right where we left off." : "Keep this screen open for a moment."}</p>
      </main></div>
    );
  }

  if (phase === "review") {
    const list = (cfg?.shots ?? []).filter((s) => required.length === 0 || required.includes(s.code));
    const got = list.filter((s) => { const m = marks.find((x) => x.shot_code === s.code); return m && m.method !== "skipped"; }).length;
    return (
      <div className="cx-app"><main className="cx-screen">
        <div style={{ display: "grid", gap: 8, paddingTop: 6 }}>
          <h1 className="cx-title">{got === list.length ? <>Ready to <em>send</em></> : <>Almost <em>there</em></>}</h1>
          <p className="cx-sub">{got === list.length ? "All your photos are safe on this phone." : `${got} of ${list.length} photos. We'll ask for the missing ones after you send.`}</p>
        </div>
        <div className="cx-grid">
          {list.map((s) => {
            const m = marks.find((x) => x.shot_code === s.code); const ok = m && m.method !== "skipped" && thumbs[s.code];
            return ok ? <div className="cx-th" key={s.code}><img src={thumbs[s.code]} alt={copyOf(s).name} /><span>{copyOf(s).short}</span><i className="ok"><Icon n="check" size={12} stroke={3} /></i></div>
              : <div className="cx-th miss" key={s.code}>{copyOf(s).short}<br />missing</div>;
          })}
        </div>
        {gaps.length > 0 && <p className="cx-note">Your phone paused for a moment, so we may ask for a photo or two again.</p>}
        {toast && <p className="cx-note" role="status">{toast}</p>}
        {err && <p className="cx-note" style={{ color: "var(--cx-bad)" }} role="alert">{err}</p>}
        {clipUrl && <details className="cx-note"><summary>Watch my recording</summary><video src={clipUrl} controls playsInline muted style={{ width: "100%", borderRadius: 16, marginTop: 8 }} /></details>}
        <div className="cx-foot"><button className="cx-btn" onClick={upload}>{err ? "Try sending again" : "Send it"}</button>
          <p className="cx-note" style={{ textAlign: "center", margin: 0 }}>Safe on your phone until it's sent.</p></div>
      </main></div>
    );
  }

  // ------------------------------------------------------------------ result: the 3D car again, now with the verdict per part
  const st = caseInfo?.state;
  const cover = caseInfo?.cover?.text;
  const analyzing = st === "ANALYZING";
  const retakeN = report ? Object.values(report.shots).filter((v) => v === "retake").length : 0;
  const onPartTap = (c: string) => {
    const n = report?.noticed.find((x) => x.shot === c);
    if (n) { document.getElementById(`find-${c}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (report?.shots[c] === "retake") say(`${nameOf(c)} needs a retake.`, 2600);
    else if (report?.shots[c]) say(`${nameOf(c)}: photo received.`, 2400);
  };
  const headline = st === "DECIDED" ? <>You're <em>all set</em></> : st === "RESHOOT_REQUIRED" ? <>So <em>close</em></> : st === "SURVEY_REQUIRED" ? <>We'll <em>come to you</em></> : st === "REVIEW_PENDING" ? <>Got it. <em>Thank you</em></> : <>Checking your <em>car</em></>;
  return (
    <div className="cx-app"><main className="cx-screen cx-result">
      <div style={{ display: "grid", gap: 8, paddingTop: 4 }}>
        <h1 className="cx-title">{headline}</h1>
        <p className="cx-sub" role="status">
          {analyzing ? CHECK_LINES[checkLine]
            : st === "RESHOOT_REQUIRED" ? (retakeN ? `${retakeN} ${retakeN === 1 ? "photo needs" : "photos need"} another go. They're red on the car.` : caseInfo?.message)
              : st === "REVIEW_PENDING" ? (caseInfo?.message?.startsWith("Thank you. Your inspection is being reviewed") ? "A real person is taking a quick look. We'll update you right here." : caseInfo?.message)
                : caseInfo?.message}
        </p>
      </div>
      {mode === "3d" && <div className="cx-stage res">
        <CarStage body={car.body} paint={car.colour} states={analyzing ? {} : resultStates} scan={analyzing} onPick={analyzing ? undefined : onPartTap} carRef={carRef} autoRotate tall />
        {toast && <div className="cx-toast" role="status">{toast}</div>}
        {!analyzing && report && Object.keys(report.shots).length > 0 && (
          <div className="cx-legend"><span><i className="g" />Photo received</span>{retakeN > 0 && <span><i className="r" />Retake</span>}{report.noticed.length > 0 && <span><i className="a" />We noticed</span>}</div>
        )}
      </div>}
      {cover && !analyzing && <span className="cx-chip mint" style={{ justifySelf: "start" }}><Icon n="shield" size={16} />{cover} {caseInfo?.cover?.third_party}</span>}

      {!analyzing && st === "RESHOOT_REQUIRED" && (caseInfo?.reshoot_labels?.length ?? 0) > 0 && (
        <div className="cx-chips" style={{ justifyContent: "flex-start" }}>{(caseInfo?.reshoot_labels ?? []).map((l) => <span className="cx-chip warn" key={l}><Icon n="refresh" size={15} />{l}</span>)}</div>
      )}

      {!analyzing && report && report.noticed.length > 0 && (
        <section className="cx-finds" aria-label="Things we noticed">
          <h2>What we noticed</h2>
          <p className="cx-note" style={{ margin: "0 0 4px" }}>A first look from your photos. A person confirms it before anything changes.</p>
          {report.noticed.map((n: Noticed) => (
            <article className="cx-find" id={`find-${n.shot}`} key={`${n.shot}-${n.frame_id}-${n.title}`}>
              <div className="cx-shot">
                {photos[n.frame_id] ? <img src={photos[n.frame_id]} alt={`Your photo of the ${nameOf(n.shot).toLowerCase()}`} /> : <div className="cx-skel" />}
                {n.box && <i className="cx-box" style={{ left: `${n.box.x * 100}%`, top: `${n.box.y * 100}%`, width: `${n.box.w * 100}%`, height: `${n.box.h * 100}%` }} />}
                <span>Your photo</span>
              </div>
              <div className="cx-findtxt">
                <b><Icon n="alert" size={18} />{n.title}</b>
                <span>{n.where ? `On the ${n.where}` : nameOf(n.shot)}. We saw this in your photo of the {nameOf(n.shot).toLowerCase()}.</span>
                <button className="cx-link" onClick={() => carRef.current?.focus(n.shot)}>Show on my car</button>
              </div>
            </article>
          ))}
        </section>
      )}
      <div className="cx-foot">
        {st === "RESHOOT_REQUIRED" && <button className="cx-btn" onClick={retake}><Icon n="camera" />Retake {retakeN || ""} {retakeN === 1 ? "photo" : "photos"}</button>}
        {returnUrl && !analyzing && st !== "RESHOOT_REQUIRED" && <button className="cx-btn ghost" onClick={goBack}>Back to my policy</button>}
      </div>
    </main></div>
  );
}
