import { assessmentStatus, canSubmitEvidence } from "./scanAssessment";
import { useEffect, useRef, useState } from "react";
import { ShotCfg } from "./api";
import VirtualScan from "./VirtualScan";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import { Voice } from "./sense";
import DamageReview from "./DamageReview";
import { buildShoots } from "./damageModel";
import PhotoViewer, { type Mark } from "./PhotoViewer";
import { reserveRatio, validBox } from "./photoGeometry";
import "./inspection-theme.css";
import "./report-maps.css";

export type Box = { x: number; y: number; w: number; h: number };   // fractions (0..1) of the original, upright photo
export type ReviewJob = { can_submit_for_review?: boolean; assessment_status?: string; view_verified?: boolean; damage_clearance?: boolean; job_id: string; shot_code: string; status: string; ai_status: string; issues: { text: string }[]; findings: { finding_id?: string; label: string; confidence: number; frame?: number; bbox?: Box; evidence?: { frame: number; bbox?: Box; confidence?: number; capture_type?: string | null }[]; needs_review?: boolean; reasoning?: string }[]; frames?: number[]; image_outcomes?: { status: string; reason?: string; capture_type?: string | null }[]; evidence_limits?: string[] };
export type ReviewRow = { status: string; sample: boolean; job?: ReviewJob; error?: string; photos?: { url: string; metadata?: { classification?: string } }[] };
type Props = {
  shots: ShotCfg[]; rows: Record<string, ReviewRow | undefined>; attemptId: string; token: string; voice: Voice;
  onAnalyze: () => Promise<void>; vehicle?: { name?: string; plate?: string }; error?: string; onRetryAnalysis: (code: string) => void;
  onRetake: (code: string) => void; onContinue: () => void; onChecklist: () => void;
  report3d?: boolean;   // the main flow: after the AI, the 3D damage page. Left off (the /demo path and the sample report page), the earlier behaviour stays: a clean result is sent on by itself.
};

/** The customer's own picture, with a red dot where the AI noticed something (no dot when it noticed nothing). */
/** Loads one analysed photo with explicit loading and error states. The URL is a blob of the stored original, never a derivative. */
function useFrameImage(attemptId: string, token: string, jobId: string, frame: number | undefined, src?: string) {
  const [url, setUrl] = useState<string | null>(null), [state, setState] = useState<"loading" | "ready" | "error">("loading"), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setUrl(null); setState("loading");
    if (frame === undefined) { setUrl(src ?? null); setState(src ? "ready" : "error"); return; }
    let live = true, made = "";
    fetch(`/api/attempts/${attemptId}/scans/${jobId}/frame/${frame}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => { if (live) { made = URL.createObjectURL(b); setUrl(made); setState("ready"); } })
      .catch(() => { if (live) { setUrl(src ?? null); setState(src ? "ready" : "error"); } });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [attemptId, token, jobId, frame, src, attempt]);
  return { url, state, retry: () => setAttempt(n => n + 1) };
}
export type PhotoMark = Mark;
function FindingPhoto({ attemptId, token, jobId, frame, src, marks, compact = false }: { compact?: boolean; attemptId: string; token: string; jobId: string; frame?: number; src?: string; marks: Mark[] }) {
  const { url, state, retry } = useFrameImage(attemptId, token, jobId, frame, src);
  const [ratio, setRatio] = useState<number | undefined>();
  const real = marks.filter(m => validBox(m.box));
  return (
    <div className="rv-photo rvp" style={{ ["--ar" as string]: ratio ?? 4 / 3 }}>
      {url && <img src={url} alt="" onLoad={event => { const image = event.currentTarget; if (image.naturalWidth && image.naturalHeight) setRatio(reserveRatio(image.naturalWidth, image.naturalHeight)); }} onError={() => retry()} />}
      {!url && state === "loading" && <div className="rvp-state" role="status"><span className="md-loader" aria-hidden /></div>}
      {!url && state === "error" && <div className="rvp-state" role="alert"><span>Photo could not be loaded.</span><button type="button" onClick={retry}>Try again</button></div>}
      {url && real.map((m, i) => compact
        ? <i key={m.id} className="rv-mark" style={{ left: `${m.box.x * 100}%`, top: `${m.box.y * 100}%`, width: `${m.box.w * 100}%`, height: `${m.box.h * 100}%` }} />
        : <span key={m.id}><i className="rvp-box" style={{ left: `${m.box.x * 100}%`, top: `${m.box.y * 100}%`, width: `${m.box.w * 100}%`, height: `${m.box.h * 100}%` }} /><i className="rvp-num" style={{ left: `${m.box.x * 100}%`, top: `${m.box.y * 100}%` }}>{i + 1}</i></span>)}
    </div>
  );
}
function FrameViewer({ attemptId, token, jobId, frame, src, marks, title, onClose }: { attemptId: string; token: string; jobId: string; frame?: number; src?: string; marks: Mark[]; title: string; onClose: () => void }) {
  const { url, state } = useFrameImage(attemptId, token, jobId, frame, src);
  return <PhotoViewer src={url} state={state} title={title} marks={marks} onClose={onClose} />;
}
const toMarks = (findings: { id: string; label: string; confidence: number; bbox?: Box; reviewRequired?: boolean; uncertain?: boolean }[]): Mark[] =>
  findings.flatMap(f => f.bbox && validBox(f.bbox) ? [{ id: f.id, box: f.bbox, label: f.label, confidence: f.confidence, review: true }] : []);

/** Photos saved by older versions were cut down to the guide box before saving. That loss cannot be undone, so say so instead of showing a sliver as if it were the whole view. */
const photoCropped = (r?: ReviewRow) => { const c = (r?.photos?.[0]?.metadata as { video_source_crop?: { w?: number; h?: number } } | undefined)?.video_source_crop; return !!c && ((c.w ?? 1) < .97 || (c.h ?? 1) < .97); };
const photoOf = (r?: ReviewRow) => (r?.photos?.find(p => p.metadata?.classification === "overview") ?? r?.photos?.[0])?.url;

const settled = (r?: ReviewRow) => !!r && r.status !== "recorded" && r.status !== "uploading" && !!r.job && !["recorded", "queued", "analyzing"].includes(r.job.status);
const needsRetake = (r?: ReviewRow) => r?.job?.status === "retake";

/** After the recording: press Analyze, watch each view get checked, then see where anything was noticed and what to do next. */
export default function AiReview({ shots, rows, attemptId, token, voice, vehicle, onRetake, onContinue, onChecklist, onAnalyze, error, onRetryAnalysis, report3d = false }: Props) {
  const { t } = useLanguage();
  const [starting, setStarting] = useState(false), [startError, setStartError] = useState("");
  const [reportReady, setReportReady] = useState(false);
  const [started, setStarted] = useState(false), [reporting, setReporting] = useState(false);
  const [viewFindings, setViewFindings] = useState(false);   // the findings are opt-in; a clean analysis goes straight on to the reviewer
  const spoke = useRef("");
  const missing = shots.filter((s) => !rows[s.code]);
  const allSettled = shots.every((s) => settled(rows[s.code]));
  const settledCount = shots.filter((s) => settled(rows[s.code])).length;

  const done = started && allSettled;
  const retakes = shots.filter((s) => needsRetake(rows[s.code]));
  const reviewNeeded = shots.some(s => assessmentStatus(rows[s.code]?.job) === "HUMAN_REVIEW_REQUIRED");
  const lowConfidence = shots.flatMap(s => rows[s.code]?.job?.findings ?? []).filter(f => !Number.isFinite(f.confidence) || f.confidence < .9).length;
  const found = shots.flatMap((s) => {
    const job = rows[s.code]?.job; if (!job) return [];
    const best: Record<string, ReviewJob["findings"][number]> = {};
    for (const f of job.findings) if (!best[f.label] || best[f.label].confidence < f.confidence) best[f.label] = f;
    return Object.values(best).map((f) => ({ shot: s, job, f, sample: !!rows[s.code]?.sample }));
  });
  const aiGaps = shots.filter(s => ["unavailable", "error", "partial"].includes(rows[s.code]?.job?.ai_status ?? ""));
  const shoots = buildShoots(shots.map(s => { const r = rows[s.code]; return { code: s.code, title: s.title, jobId: r?.job?.job_id, sample: !!r?.sample, frames: r?.job?.frames, thumb: photoOf(r), findings: r?.job?.findings ?? [], limits: [...(r?.job?.evidence_limits ?? []), ...(photoCropped(r) ? ["CROPPED_PHOTO"] : [])] }; }));
  const say = (key: string, text: string) => { if (spoke.current !== key) { spoke.current = key; voice.say(text); } };
  useEffect(() => {
    if (!done) return;
    if (retakes.length) say("r" + retakes.length, `${t("Please retake")} ${retakes.length} ${retakes.length === 1 ? t("view") : t("views")}.`);
    else if (found.length) say("f" + found.length, `${t("We noticed")} ${found.length} ${found.length === 1 ? t("possible issue") : t("possible issues")}. ${t("Here is where.")}`);
    else say("none", t("Recordings processed. Final evidence review is still required."));
  });   // eslint-disable-line react-hooks/exhaustive-deps

  const clean = done && !retakes.length && !shots.some(s => rows[s.code]?.job?.status === "error") && shots.every(s => canSubmitEvidence(rows[s.code]?.job));
  const sent = useRef(false);
  useEffect(() => {   // earlier behaviour (not the 3D page): analysis finished with nothing to retake: send it on automatically, after a beat so the result is seen
    if (report3d || !clean || viewFindings || sent.current) return;
    const id = window.setTimeout(() => { sent.current = true; onContinue(); }, 1400);
    return () => window.clearTimeout(id);
  }, [report3d, clean, viewFindings]);   // eslint-disable-line react-hooks/exhaustive-deps
  const title = (s: ShotCfg) => s.title;
  const pendingViews = shots.filter(s => rows[s.code]?.job?.status === "recorded").length;
  const replacements = pendingViews > 0 && pendingViews < shots.length;


  if (!started) {
    return (
      <div className="as-page"><main className="rv rv-center">
        <div className="rv-ring ok" aria-hidden><span><Icon n="check" size={40} stroke={3} /></span></div>
        <p className="rv-eyebrow">{missing.length ? t("Almost done") : t("Photos captured")}</p>
        <h1>{missing.length ? `${missing.length} ${missing.length === 1 ? t("view still to record") : t("views still to record")}` : `${shots.length} ${t("photos captured")}`}</h1>
        <p className="rv-lead">{missing.length ? t("Record the missing views, then let the AI Inspector check your car.") : t(replacements ? "Only the replacement view will be analyzed. Earlier results stay unchanged." : "We will process the saved photos and recordings. Unclear or unsupported checks need a reviewer.")}</p>
        <div className="g-foot rv-foot">
          {missing.length
            ? <button className="g-btn" onClick={onChecklist}>{t("Restart guided capture")}<Icon n="arrow" size={20} /></button>
            : <button className="g-btn" disabled={starting} onClick={async () => { setStarting(true); setStartError(""); voice.unlock(); try { await onAnalyze(); setStarted(true); } catch(e) { setStartError((e as Error).message); } finally { setStarting(false); } }}>{t(starting ? "Starting analysis…" : pendingViews === 0 ? "View analysis results" : replacements ? "Analyze retaken view" : "Analyze with AI")}<Icon n="scan" size={20} /></button>}
          {(startError || error) && <p role="alert">{startError || error}</p>}
        </div>
      </main></div>
    );
  }

  if (!done) {
    const pct = Math.round((settledCount / Math.max(1, shots.length)) * 100);
    return (
      <div className="as-page"><main className="rv">
        <div className="rv-working">
          <div className="rv-dial" style={{ ["--p" as string]: `${pct}` }} aria-label={`${pct}%`}><b>{pct}<small>%</small></b></div>
          <h1>{t("AI Inspector is checking your car")}</h1>
          <p className="rv-lead">{t("Analyzing your captured photos. This takes a moment.")}</p>
        </div>
        <ul className="rv-list" aria-live="polite">
          {shots.map((s) => { const r = rows[s.code], ok = settled(r), rt = ok && needsRetake(r); return (
            <li key={s.code} className={rt ? "retake" : ok ? "ok" : ""}>
              <i>{rt ? <Icon n="refresh" size={13} stroke={2.6} /> : ok ? <Icon n="check" size={13} stroke={3.2} /> : <span className="md-loader" aria-hidden />}</i>
              <span>{title(s)}</span><em>{rt ? t("Retake needed") : ok ? t("Processed") : t("Checking…")}</em>
            </li>); })}
        </ul>
      </main></div>
    );
  }

  const reportFindings = shots.flatMap(s => (rows[s.code]?.job?.findings ?? []).map(f => ({ label: f.label, confidence: f.confidence, shot: s.code, bbox: f.bbox ?? f.evidence?.[0]?.bbox })));
  const retakeRows = retakes.map(s => ({ code: s.code, title: title(s), why: rows[s.code]?.job?.issues?.[0]?.text ?? rows[s.code]?.error ?? t("Please record this view again.") }));
  const failedRows = shots.filter(s => rows[s.code]?.job?.status === "error").map(s => ({ code: s.code, title: title(s) }));
  // as soon as the AI has been through every view: the 3D damage page. It submits when nothing needs a retake.
  if (!report3d && clean && !viewFindings) return (
    <div className="as-page"><main className="rv rv-center">
      <div className="rv-ring ok" aria-hidden><span><Icon n="check" size={40} stroke={3} /></span></div>
      <p className="rv-eyebrow">{t("AI analysis complete")}</p>
      <h1>{t("Sending your inspection to our reviewer")}</h1>
      <p className="rv-lead" role="status">{t("This takes a moment. Keep this screen open.")}</p>
      <div className="g-foot rv-foot"><button type="button" onClick={() => setViewFindings(true)} style={{ background: "transparent", border: 0, boxShadow: "none", color: "#3a63f0", font: "inherit", fontWeight: 600, minHeight: 44, padding: "0 16px", textDecoration: "underline", cursor: "pointer" }}>{t("View the AI findings first")}</button></div>
    </main></div>
  );
  if (report3d && done && !viewFindings) return <div className="g-app"><VirtualScan startInResults shots={shots} findings={reportFindings} onBack={onChecklist} onSubmit={onContinue} onSend={onContinue} onPhotos={() => setViewFindings(true)} retakes={retakeRows} onRetake={onRetake} failed={failedRows} onRetry={onRetryAnalysis} canSend={clean} /></div>;

  return (
    <div className={`as-page ${reporting || shoots.length > 0 ? "rv-reporting" : ""}`}><main className="rv">
      {!reporting && shoots.length === 0 && <>
      <div className={`rv-ring ${found.length || retakes.length || reviewNeeded ? "warn" : "ok"} small`} aria-hidden><span>{found.length || retakes.length || reviewNeeded ? <Icon n="info" size={30} /> : <Icon n="check" size={30} stroke={3} />}</span></div>
      <h1 className="rv-h">{found.length ? `${t("We noticed")} ${found.length} ${found.length === 1 ? t("possible issue") : t("possible issues")}` : retakes.length ? t("Some views need a retake") : t("Recordings processed")}</h1>
      <p className="rv-lead">{found.length ? t("Here is where. A person will look at each one before anything is decided.") : t("Final evidence review is still required. No detection does not mean a damage-free vehicle.")}</p>
      </>}

      {shoots.length > 0 && <DamageReview onCompleteReview={setReportReady} onBack={onChecklist} onStage={setReporting} shoots={shoots} vehicle={vehicle} retakes={retakes.length} photo={(shoot, marks, compact) => <FindingPhoto compact={compact} attemptId={attemptId} token={token} jobId={shoot.jobId} frame={shoot.sample ? undefined : (marks[0]?.frame ?? shoot.frame)} src={shoot.thumb} marks={toMarks(marks)} />} viewer={(shoot, marks, title, onClose) => <FrameViewer attemptId={attemptId} token={token} jobId={shoot.jobId} frame={shoot.sample ? undefined : (marks[0]?.frame ?? shoot.frame)} src={shoot.thumb} marks={toMarks(marks)} title={title} onClose={onClose} />} />}

      {lowConfidence > 0 && <p className="rv-notice" role="status"><Icon n="info" size={16} /><span>{lowConfidence} {t("findings below 90% model confidence · human review required")}. {t("Model scores are not accuracy guarantees.")}</span></p>}
      {aiGaps.length > 0 && <p className="rv-notice" role="status"><Icon n="info" size={16} /><span>{aiGaps.length} {aiGaps.length === 1 ? t("view was not checked by the AI damage detector") : t("views were not checked by the AI damage detector")}. {t("This is not a clean result. A person will check these photos.")}</span></p>}
      {retakes.length > 0 && <section className="rv-retakes">
        <b>{retakes.length} {retakes.length === 1 ? t("view needs a retake") : t("views need a retake")}</b>
        {retakes.map((s) => { const r = rows[s.code]; const why = r?.job?.issues?.[0]?.text ?? r?.error ?? t("Please record this view again."); return (
          <div key={s.code} className="rv-retake"><div><span>{title(s)}</span><em>{why}</em></div><button onClick={() => onRetake(s.code)}><Icon n="refresh" size={15} />{t("Retake")}</button></div>); })}
      </section>}

      {shots.filter(s => rows[s.code]?.job?.status === "error").map(s => <div key={s.code} className="rv-retake"><span>{s.title} · Analysis failed</span><button onClick={() => onRetryAnalysis(s.code)}>Retry analysis</button></div>)}
      <div className="g-foot rv-foot" hidden={(reporting || shoots.length > 0) && !reportReady}>
        {retakes.length
          ? <button className="g-btn" disabled>{t("Retake the views above to continue")}</button>
          : <button className="g-btn" disabled={!shots.every(s => canSubmitEvidence(rows[s.code]?.job))} onClick={onContinue}>{t("Continue")}<Icon n="arrow" size={20} /></button>}
        {error && <p role="alert">{error}</p>}
      </div>
    </main></div>
  );
}
