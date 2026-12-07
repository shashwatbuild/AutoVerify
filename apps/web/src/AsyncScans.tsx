import { lockLandscape } from "./landscapeLock";
import { useEffect, useRef, useState } from "react";
import { ShotCfg } from "./api";
import { startInspectionSensors } from "./sensorSetup";
import { Heading } from "./sides";
import { Look, Motion, Voice } from "./sense";
import GuidedWalk, { WalkMeta } from "./GuidedWalk";
import type { FocusPhoto, Reshoot } from "./focusAssistTypes";
import AiReview from "./AiReview";
import RouteMap from "./RouteMap";
import { orderShots } from "./walkrules";
import { setNightTest, testMode } from "./viewguard";
import { Icon } from "./icons";
import { InspectionHeader } from "./LanguageControl";
import { shotHindi } from "./shotHindi";
import { useLanguage } from "./i18n";
import "./async-scans.css";
import "./async-premium.css";
import "./ready.css";

type Job = { retry_available?: boolean; can_submit_for_review?: boolean; assessment_status?: string; view_verified?: boolean; damage_clearance?: boolean; job_id: string; shot_code: string; status: string; ai_status: string; issues: { text: string }[]; findings: { label: string; confidence: number; frame?: number; bbox?: { x: number; y: number; w: number; h: number } }[]; model_id?: string; frames_analyzed?: number; frames?: number[]; direction_status?: string };
type Session = { attempt_id: string; token: string };
/** Simulated analysis only (labelled as a sample on screen): a few possible findings so the damage review can be demonstrated. Never used for real captures. */
const SAMPLE_FINDINGS: Record<string, Job["findings"]> = {
  FRONT: [{ label: "SCRATCH", confidence: 0.84, bbox: { x: 0.2, y: 0.52, w: 0.34, h: 0.22 } }],
  FRONT_LEFT_45: [{ label: "BROKEN_PART", confidence: 0.71, bbox: { x: 0.12, y: 0.48, w: 0.2, h: 0.16 } }],
  REAR_RIGHT_45: [{ label: "DENT", confidence: 0.66, bbox: { x: 0.62, y: 0.6, w: 0.1, h: 0.1 } }],
  RIGHT_SIDE: [{ label: "SCRATCH", confidence: 0.58, bbox: { x: 0.4, y: 0.5, w: 0.2, h: 0.12 } }],
};
type Local = { hints?: WalkMeta; photos?: FocusPhoto[]; requestId: string; blob: Blob | null; url?: string; sample: boolean; status: "recorded" | "uploading" | "failed" | "uploaded"; job?: Job; error?: string };
type Props = {
  sensors?: { heading: Heading; motion: Motion };
  consentExternalVision?: boolean; nightDemo?: boolean; continuousEvidence?: boolean; simulation?: boolean; attemptId: string; token: string; caseId?: string; autoWalk?: boolean; stream: MediaStream | null; shots: ShotCfg[]; demoPreview?: boolean; report3d?: boolean; carName?: string; mobile?: string; plate?: string;
  onStart: () => number; onCaptured: (shot: string, still: Blob, start: number, quality: Look, hash: string, captureAt?: number, method?: "focus_assist") => void; onPause: () => void; onComplete: () => void; onExit?: () => void;
};

export default function AsyncScans({ sensors, consentExternalVision = false, nightDemo = false, continuousEvidence = false, simulation = false, attemptId, token, caseId, autoWalk = false, stream, shots: sourceShots, onStart, onCaptured, onPause, onComplete, onExit, demoPreview = false, report3d = false, carName = "Your car", plate }: Props) {
  const simulated = simulation || (demoPreview && new URLSearchParams(window.location.search).get("sim") === "1");
  const { language, t } = useLanguage();
  const [skipSupporting, setSkipSupporting] = useState(demoPreview && new URLSearchParams(window.location.search).get("modeltest") === "1");
  const shots = orderShots(sourceShots.filter(s => !demoPreview || !skipSupporting || !["CHASSIS_NUMBER", "ENGINE_BAY", "ODOMETER", "ROOF_AND_GLASS"].includes(s.code))).map(s => ({ ...s, ...(language === "hi" ? shotHindi[s.code] : {}) }));
  const [ready, setReady] = useState(false);
  const [finished, setFinished] = useState(false);
  const [focusCode, setFocusCode] = useState<string | null>(null);
  const heading = useRef(sensors?.heading ?? new Heading());
  const motion = useRef(sensors?.motion ?? new Motion());
  const [walk, setWalk] = useState(false);
  const [reshoot, setReshoot] = useState<Reshoot>();
  const [retakeError, setRetakeError] = useState("");
  const [route, setRoute] = useState(demoPreview);   // the camera test opens on the route map; a real inspection already saw it
  const [night, setNight] = useState(() => {
    if (demoPreview && new URLSearchParams(window.location.search).get("night") === "1") setNightTest(true);
    return testMode.night;
  });
  const baseHeading = useRef<number | null>(null);   // the heading the phone had at the FRONT, worked out from the first orbit shot
  const [rows, setRows] = useState<Record<string, Local>>({});
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const [session, setSession] = useState<Session | null>(demoPreview ? null : { attempt_id: attemptId, token });
  const [voiceOn, setVoiceOn] = useState(true);
  const sessionRef = useRef(session);
  const sessionPromise = useRef<Promise<Session> | null>(null);
  const voice = useRef(new Voice());
  const alive = useRef(true);
  const urls = useRef<string[]>([]);
  const timers = useRef<number[]>([]);
  const sampleTries = useRef<Record<string, number>>({});
  const callbacks = useRef({ onStart, onCaptured, onPause }); callbacks.current = { onStart, onCaptured, onPause };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false; timers.current.forEach(window.clearTimeout); urls.current.forEach(URL.revokeObjectURL);
      voice.current.stop(); heading.current.stop(); motion.current.stop(); callbacks.current.onPause();
    };
  }, []);
  useEffect(() => { voice.current.enabled = voiceOn; voice.current.lang = language; }, [voiceOn, language]);
  useEffect(() => {
    if (!session) return;
    let busy = false, live = true;
    const poll = async () => {
      if (busy) return; busy = true;
      try {
        const res = await fetch(`/api/attempts/${session.attempt_id}/scans`, { headers: { Authorization: `Bearer ${session.token}` } });
        if (!res.ok) return;
        const jobs: Job[] = await res.json();
        if (live) setRows(old => Object.fromEntries(Object.entries(old).map(([id, row]) => [id, { ...row, job: row.sample ? row.job : jobs.find(j => j.job_id === row.job?.job_id) ?? row.job }])));
      } catch { /* keep results visible through temporary disconnections */ } finally { busy = false; }
    };
    const timer = window.setInterval(poll, 1800);
    return () => { live = false; window.clearInterval(timer); };
  }, [session]);

  const update = (id: string, patch: Partial<Local>, requestId?: string) => {
    if (alive.current) setRows(old => !old[id] || (requestId && old[id].requestId !== requestId) ? old : { ...old, [id]: { ...old[id], ...patch } });
  };
  const ensureSession = async (): Promise<Session> => {
    if (sessionRef.current) return sessionRef.current;
    if (!demoPreview) throw new Error("Your inspection session is missing. Reopen the inspection link.");
    if (!sessionPromise.current) sessionPromise.current = (async () => {
      const r = await fetch(`/api/demo/scan-session?exterior_only=${skipSupporting}`, { method: "POST" });
      if (!r.ok) throw new Error(t("Could not start the camera test. Try again."));
      const next: Session = await r.json(); sessionRef.current = next;
      if (alive.current) setSession(next);
      return next;
    })().finally(() => { sessionPromise.current = null; });
    return sessionPromise.current;
  };
  const analyze = async (id: string, row: Local, propagate = false) => {
    update(id, { status: "uploading", error: "" }, row.requestId);
    if (row.sample) {
      update(id, {status:"uploaded", job:{job_id:row.requestId, shot_code:id, status:"recorded", ai_status:"pending", issues:[], findings:[]}}, row.requestId);
      return;
    }
    try {
      if (!row.blob) throw new Error("No recorded video. Record this view again.");
      const s = await ensureSession();
      const fd = new FormData(); fd.append("defer_analysis", "true"); if (row.hints?.reshootSessionId) fd.append("reshoot_session", row.hints.reshootSessionId); fd.append("shot_code", id); fd.append("request_id", row.requestId); fd.append("consent_external_vision", String(consentExternalVision)); fd.append("video", row.blob, "scan.video"); if (row.hints) fd.append("capture_hints", JSON.stringify(row.hints));
      if (row.photos?.length) {
        fd.append("photo_metadata", JSON.stringify(row.photos.map(photo => photo.metadata)));
        for (const photo of row.photos) fd.append("photos", photo.blob, `${photo.metadata.capture_id}.jpg`);
      }
      const abort = new AbortController(), timer = window.setTimeout(() => abort.abort(), 150_000);   // a stalled mobile connection must fail and retry, never hang the last view
      let res: Response;
      try { res = await fetch(`/api/attempts/${s.attempt_id}/scans`, { method: "POST", headers: { Authorization: `Bearer ${s.token}` }, body: fd, signal: abort.signal }); }
      catch (e) { throw new Error((e as Error).name === "AbortError" ? t("The upload took too long. Check your connection and retry.") : (e as Error).message); }
      finally { window.clearTimeout(timer); }
      if (!res.ok) { let detail = ""; try { detail = (await res.json()).detail; } catch { /* not JSON */ } throw new Error(detail || t("Upload failed")); }
      const job = await res.json(); pendingCodes.current.delete(id);
      update(id, { status: "uploaded", blob: null, job }, row.requestId);
    } catch (e) { update(id, { status: "failed", error: (e as Error).message }, row.requestId); if (propagate) throw e; }
  };
  const openSection = async (id: string) => {
    if (rowsRef.current[id]?.job?.status !== "retake") return;
    setRetakeError("");
    // Request while the retake tap is still active, before the authorization network call.
    if (!simulated) { void startInspectionSensors(heading.current, motion.current); void lockLandscape(); }
    voice.current.unlock();
    try {
      let authorization: Reshoot;
      if (simulated) authorization = {session_id:crypto.randomUUID(), target:id, plate_display:"Simulation · vehicle identity is not verified"};
      else {
        const active = await ensureSession();
        const response = await fetch(`/api/attempts/${active.attempt_id}/reshoots/${id}`, {method:"POST", headers:{Authorization:`Bearer ${active.token}`}});
        if (!response.ok) throw new Error((await response.json()).detail ?? "Retake is unavailable");
        authorization = await response.json();
      }
      baseHeading.current = null; setReshoot(authorization); setFocusCode(id);
    } catch (e) { setRetakeError((e as Error).message); }
  };
  const verifyPlate = async (image: Blob) => {
    if (simulated) return; // Explicit simulated test flow; never sent as verified evidence.
    if (!reshoot) throw new Error("Restart the requested retake");
    const active = await ensureSession(); const body = new FormData(); body.append("image",image,"front-plate.jpg");
    const response = await fetch(`/api/attempts/${active.attempt_id}/reshoots/${reshoot.session_id}/plate`, {method:"POST",headers:{Authorization:`Bearer ${active.token}`},body});
    if (!response.ok) throw new Error((await response.json()).detail ?? "Plate verification failed");
    if ((await response.json()).status !== "plate_matched") throw new Error("Plate verification did not complete. Capture remains locked.");
  };
  const analyzeAll = async () => {
    if (shots.some(shot => !rowsRef.current[shot.code]?.job)) throw new Error("Finish all requested views first");
    if (simulated) {
      for (const shot of shots) {
        const row = rowsRef.current[shot.code]; if (row.job?.status !== "recorded") continue;
        const count = (sampleTries.current[shot.code] ?? 0) + 1; sampleTries.current[shot.code] = count;
        const job: Job = {...row.job,status:"analyzing"}; update(shot.code,{job},row.requestId);
        timers.current.push(window.setTimeout(() => update(shot.code,{job:{...job,status:shot.code === "LEFT_SIDE" && count === 1 ? "retake" : "complete", ai_status:"complete", issues:shot.code === "LEFT_SIDE" && count === 1 ? [{text:"Sample: left-side photo is unclear. Retake only this view."}] : [], findings:SAMPLE_FINDINGS[shot.code] ?? []}},row.requestId),1200));
      }
      return;
    }
    const active = await ensureSession();
    const response = await fetch(`/api/attempts/${active.attempt_id}/scans/analyze`, {method:"POST",headers:{Authorization:`Bearer ${active.token}`}});
    if (!response.ok) throw new Error((await response.json()).detail ?? "Could not start analysis");
    const jobs: Job[] = await response.json();
    for (const job of jobs) update(job.shot_code,{job});
  };
  const startWalk = () => {   // inside the tap: iOS asks for motion and voice access here
    if (!simulated) { void startInspectionSensors(heading.current, motion.current); void lockLandscape(); }
    voice.current.enabled = voiceOn; voice.current.lang = language; voice.current.unlock();
    setWalk(true);
  };
  useEffect(() => { if (autoWalk) startWalk(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const pendingSegments = useRef(new WeakMap<Blob, Local>());
  // Uploads run one at a time in the background so the camera never waits for the network; the last view waits for all of them.
  const pendingCodes = useRef(new Set<string>()), queue = useRef<{ code: string; row: Local }[]>([]), active = useRef(0), idle = useRef<(() => void)[]>([]);
  const UPLOAD_PARALLEL = 2;   // two at a time: the camera never waits, and the last view does not wait for eight uploads in a row
  const pump = () => {
    while (active.current < UPLOAD_PARALLEL && queue.current.length) {
      const job = queue.current.shift()!; active.current++;
      void (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (!pendingCodes.current.has(job.code)) return;
          try { await analyze(job.code, job.row, true); return; } catch { await new Promise(resolve => window.setTimeout(resolve, 1500 * (attempt + 1))); }
        }
      })().finally(() => { active.current--; pump(); if (!active.current && !queue.current.length) idle.current.splice(0).forEach(done => done()); });
    }
  };
  const enqueueUpload = (code: string, row: Local) => { queue.current.push({ code, row }); pump(); };
  const waitIdle = () => (!active.current && !queue.current.length ? Promise.resolve() : new Promise<void>(resolve => idle.current.push(resolve)));
  const drainUploads = async () => {
    await waitIdle();
    for (const shot of shots) { const row = rowsRef.current[shot.code]; if (row && pendingCodes.current.has(shot.code) && row.blob) { try { await analyze(shot.code, row, true); } catch { /* reported below */ } } }
    if (pendingCodes.current.size) throw new Error(t("Some views could not be uploaded. Check your connection and retry."));
  };
  const commitSegment = async (code: string, blob: Blob, still: Blob | null, startAt: number, q: Look | null, hash: string, meta: WalkMeta, final = false) => {
    let row = pendingSegments.current.get(blob);
    if (!row) {
      if (still && q) callbacks.current.onCaptured(code, still, startAt, q, hash, startAt + (meta.wideFrameAtMs ?? 0), meta.photos?.length ? "focus_assist" : undefined);
      const url = URL.createObjectURL(blob); urls.current.push(url);
      const { photos: capturedPhotos, ...hints } = meta;
      // Own copies of object URLs survive the camera screen unmounting; Blobs are retained for upload retry.
      const photos = capturedPhotos?.map(photo => { const photoUrl = URL.createObjectURL(photo.blob); urls.current.push(photoUrl); return { ...photo, url: photoUrl }; });
      row = { requestId: crypto.randomUUID(), blob, url, hints, photos, sample: simulated, status: "recorded", job: rowsRef.current[code]?.job };
      pendingSegments.current.set(blob, row);
      setRows(old => ({ ...old, [code]: row! }));
    }
    if (simulated) { await analyze(code, row, true); return; }
    pendingCodes.current.add(code);
    enqueueUpload(code, row);   // the next view opens straight away
    if (final) await drainUploads();
  };
  const retryAI = async (id: string, row: Local) => {
    try {
      const s = await ensureSession();
      const r = await fetch(`/api/attempts/${s.attempt_id}/scans/${row.job!.job_id}/retry`, { method: "POST", headers: { Authorization: `Bearer ${s.token}` } });
      if (!r.ok) throw new Error(t("Could not retry. Check your connection."));
      update(id, { job: await r.json(), error: "" }, row.requestId);
    } catch (e) { update(id, { error: (e as Error).message }, row.requestId); }
  };
  const demoBadge = demoPreview ? <p className="as-demo"><Icon n="info" size={14} />{t("Camera test · No policy submission. Sample clips are labelled separately.")}</p> : null;

  if (finished) return <div className="as-page"><main key="complete" className="as-welcome"><InspectionHeader onBack={() => setFinished(false)} />{demoBadge}<div className="as-celebrate"><Icon n="check" size={36} /></div><h1>{t("Your scans,")}<br /><em>{t("all in one place.")}</em></h1><p>{t("This camera test does not submit an insurance inspection. Your real AI results and sample results stay clearly labelled in the checklist.")}</p><button className="primary as-wide" onClick={() => setFinished(false)}>{t("Back to scans")}<Icon n="back" size={18} /></button></main></div>;
  if (walk) return <GuidedWalk continuousEvidence={continuousEvidence} shots={shots} stream={demoPreview ? null : stream} sim={simulated} demo={demoPreview || nightDemo} caseId={caseId} token={token}
    voice={voice.current} voiceOn={voiceOn} onVoice={() => { voice.current.stop(); setVoiceOn(!voiceOn); }} heading={heading.current} motion={motion.current} baseHeading={baseHeading}
    onStart={() => callbacks.current.onStart()} onPause={() => callbacks.current.onPause()} onSegment={commitSegment}
    onDone={() => { setWalk(false); setReady(true); }} onExit={() => setWalk(false)} />;
  if (focusCode) return <GuidedWalk reshoot={reshoot} onPlate={verifyPlate} continuousEvidence={continuousEvidence} shots={shots.filter(s => s.code === focusCode)} stream={demoPreview ? null : stream} sim={simulated} demo={demoPreview || nightDemo} caseId={caseId} token={token}
    voice={voice.current} voiceOn={voiceOn} onVoice={() => { voice.current.stop(); setVoiceOn(!voiceOn); }} heading={heading.current} motion={motion.current} baseHeading={baseHeading}
    onStart={() => callbacks.current.onStart()} onPause={() => callbacks.current.onPause()} onSegment={commitSegment}
    onDone={() => { setFocusCode(null); setReshoot(undefined); setReady(true); }} onExit={() => { setFocusCode(null); setReshoot(undefined); setReady(true); }} />;
  if (route && !walk) return <RouteMap modelTest={demoPreview ? { on: skipSupporting, disabled: Object.keys(rows).length > 0, set: setSkipSupporting } : undefined} shots={shots} onBack={() => (onExit ? onExit() : setRoute(false))} onStart={() => { setRoute(false); startWalk(); }} night={demoPreview ? { on: night, set: (v) => { setNightTest(v); setNight(v); } } : undefined} />;
  if (!ready) return (
    <div className="as-page"><main key="ready" className="as-ready-workspace rd">
      <InspectionHeader onBack={() => (onExit ? onExit() : window.history.back())} />{demoBadge}
      <section className="rd-hero">
        <div className="rd-ring" aria-hidden><svg viewBox="0 0 96 96"><circle cx="48" cy="48" r="42" className="rd-track" /><circle cx="48" cy="48" r="42" className="rd-fill" /></svg><span><Icon n="car" size={34} stroke={2} /></span></div>
        <p className="rd-eyebrow">{carName} · {t("Your inspection")}</p>
        <h1>{t("Let's check your car.")}</h1>
        <p className="rd-lead">{t("Tap the camera once at each requested view. Clear photos only; follow the route around your car.")}</p>
      </section>
      <ol className="rd-steps">
        <li className="now"><i>1</i><div><b>{t("See your route")}</b><span>{t("A map of where to stand and what to shoot")}</span></div></li>
        <li><i>2</i><div><b>{t("Walk round and take photos")}</b><span>{shots.length} {t("views")} · {t("At your own pace")}</span></div></li>
        <li><i>3</i><div><b>{t("AI Inspector, then submit")}</b><span>{t("We check everything for you")}</span></div></li>
      </ol>
      <p className="rd-privacy"><Icon n="shield" size={16} />{t("Photos and silent video are recorded. Audio is always off.")}</p>
      {demoPreview && <label className="aw-night rd-night"><span>{t("Night test (testing only)")}</span><input type="checkbox" role="switch" checked={night} onChange={(e) => { setNightTest(e.target.checked); setNight(e.target.checked); }} /><i aria-hidden /></label>}
      <div className="g-foot"><button className="g-btn" onClick={() => setRoute(true)}>{t("Start guided photos")}<Icon n="arrow" size={20} /></button></div>
    </main></div>
  );
  return <AiReview report3d={report3d} vehicle={{ name: carName, plate }} shots={shots} rows={rows} attemptId={session?.attempt_id ?? attemptId} token={session?.token ?? token} voice={voice.current}
    onAnalyze={analyzeAll} error={retakeError} onRetryAnalysis={(code) => { const row=rowsRef.current[code]; if (row?.job) void retryAI(code,row); }}
    onRetake={(code) => void openSection(code)} onContinue={() => (demoPreview ? setFinished(true) : onComplete())}
    onChecklist={() => { setReady(false); setRoute(true); }} />;
}
