import ManualPhotoEvidence from "./ManualPhotoEvidence";
import EvidenceReview from "./EvidenceReview";
import { CarPipeline } from "./ReviewInsights";
import { useEffect, useMemo, useRef, useState } from "react";
import { signedUrl } from "./api";
import { Icon } from "./icons";
import { TopBar } from "./TopBar";

type Box = { x: number; y: number; w: number; h: number };
type Ev = { frame_id: string; shot_code: string; timestamp_ms: number; timestamp_verified?: boolean; bbox?: Box };

const OPTION: Record<string, { hint: string; tone: string; icon: string }> = {
  APPROVE: { hint: "The car looks fine. Cover can go ahead.", tone: "ok", icon: "check" },
  APPROVE_WITH_EXCLUSIONS: { hint: "Cover goes ahead, but the damage you saw is left out.", tone: "info", icon: "shield" },
  RESHOOT: { hint: "Ask the customer to film the unclear views again.", tone: "warn", icon: "refresh" },
  REJECT: { hint: "These photos do not support cover for this car.", tone: "bad", icon: "close" },
};
const LABEL_TEXT: Record<string, string> = { APPROVE: "Approve", APPROVE_WITH_EXCLUSIONS: "Approve with exclusions", RESHOOT: "Ask for a re-shoot", REJECT: "Reject" };
const PATTERN_TEXT: Record<string, string> = {
  SCREEN_RECORDING: "Looks like a recording of a screen", VEHICLE_MISMATCH: "Plate and chassis differ from the policy", OLD_VIDEO: "The video looks old",
  CONCEALMENT: "Part of the car may be hidden", SAME_SIDE: "Two sides look the same", NOT_LIVE: "May not be a live recording",
};
const REASON_TEXT: Record<string, string> = {
  "UNVERIFIED:IDENTITY_NOT_CHECKED": "Plate and chassis number still need a person to check them",
  DARK: "Too dark", BLURRY: "Too blurry", SHORT_HOLD: "Held for too short a time", GLARE: "Reflection on the car", CONTINUITY_GAP: "The recording has a gap",
  WRONG_VIEW: "Not the view that was asked for", SAME_SIDE: "Looks like the opposite side", PLATE_UNREADABLE: "Number plate not readable", CHASSIS_UNREADABLE: "Chassis number not readable",
};
const tidy = (c: string) => { const t = c.replace(/^[A-Z]+:/, "").replace(/_/g, " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const low = (t: string) => t.replace(/_/g, " ").toLowerCase();
const reasonText = (c: string) => {
  if (REASON_TEXT[c]) return REASON_TEXT[c];
  const [pre, ...rest] = c.split(":"); const r = low(rest.join(":"));
  if (!rest.length) return tidy(c);
  if (pre === "UNCERTAIN_FINDING") return `Not sure about the ${r}`;
  if (pre === "TIMESTAMP") return `Could not confirm the time of the ${r} view`;
  if (pre === "UNVERIFIED" && rest[0] === "TIMESTAMP") return `Could not confirm the time of the ${low(rest.slice(1).join(" "))} view`;
  if (pre === "UNVERIFIED") return `Not verified: ${r}`;
  return `${tidy(pre)}: ${r}`;
};
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); };
const idName: Record<string, string> = { plate_front: "Front number plate", plate_rear: "Rear number plate", chassis: "Chassis number", odometer: "Odometer" };

function Thumb({ token, mediaId, bbox, onClick }: { token: string; mediaId?: string; bbox?: Box; onClick?: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => { let live = true; if (mediaId) signedUrl(token, mediaId).then((r) => { if (live) setUrl(r.url); }).catch(() => {}); return () => { live = false; }; }, [token, mediaId]);
  const b = bbox ? { x: bbox.x, y: bbox.y, w: Math.max(bbox.w, 0.06), h: Math.max(bbox.h, 0.06) } : null;
  return (
    <button type="button" className="cv-thumb" onClick={onClick} aria-label="Show in the video">
      {url ? <img src={url} alt="" /> : <span className="cv-ph" />}
      {b && <i style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />}
    </button>
  );
}

/** One case, opened on its own page: the video, what needs a person's eye, and the decision. Technical detail is left out. */
export default function CaseView({ account, vehicle, plate, att, audit, details, role, token, videoUrl, titles, label, setLabel, reason, setReason, idOk, setIdOk, photosReviewed, setPhotosReviewed, dismiss, setDismiss, msg, err, onSubmit, onBack, onRefresh }: any) {
  const vid = useRef<HTMLVideoElement>(null);
  const d = att.decision;
  const title = (code: string) => titles[code] ?? tidy(code);
  const seek = (ev: Ev) => { if (vid.current) { vid.current.currentTime = ev.timestamp_ms / 1000; void vid.current.play().catch(() => {}); vid.current.scrollIntoView({ behavior: "smooth", block: "center" }); } };

  // what a person should look at: possible damage from the AI, merged into one list
  const damage = useMemo(() => {
    const out: { key: string; text: string; where: string; ev?: Ev }[] = [];
    for (const f of att.findings ?? []) {
      if (f.state === "NO_DENT_VISIBLE" || f.state === "NO_DAMAGE_VISIBLE" || f.state === "UNABLE_TO_VERIFY") continue;
      out.push({ key: f.finding_id, text: `${f.state === "DENT_FOUND" || f.state === "DAMAGE_FOUND" ? "" : "Possible "}${tidy(f.damage_type ?? "DENT")}`, where: tidy(f.panel), ev: f.evidence?.[0] });
    }
    for (const [i, x] of (att.panelpilot?.detections ?? []).entries()) {
      out.push({ key: `p${i}`, text: `Possible ${String(x.damage_type).replace(/_/g, " ")}`, where: title(x.evidence.shot_code), ev: x.evidence });
    }
    // what the AI saw in the customer's own scan photos: the same results the customer was shown
    for (const job of att.manual_photo_results ?? []) for (const [i, f] of (job.findings ?? []).entries()) {
      out.push({ key: `m${job.job_id}${i}`, text: `Possible ${String(f.label).replace(/_/g, " ").toLowerCase()}${Number.isFinite(f.confidence) ? ` · ${Math.round(f.confidence * 100)}%` : ""}`, where: title(job.shot_code) });
    }
    return out;
  }, [att, titles]);   // eslint-disable-line react-hooks/exhaustive-deps
  const checks: any[] = Object.values(att.shot_checks ?? {});
  const needAttention = checks.filter((c) => !c.usable);
  const ids = Object.entries(att.identity_reads ?? {}) as [string, any][];
  const fraud: any[] = att.fraud_signals ?? [];
  const recLabel = LABEL_TEXT[d?.recommendation] ?? "Needs your decision";
  const unresolved = (att.approval_blockers ?? []).length > 0 || (att.inference_status === "real" && (att.panel_assessments ?? []).some((r: any) => !["ASSESSED_NO_DAMAGE_OBSERVED", "DAMAGE_CONFIRMED"].includes(r.status)));
  const canDecide = !att.confirmed && !att.restricted && !["SURVEYOR", "TECHNICAL_REVIEW"].includes(d?.workflow) && att.state !== "ANALYZING";
  const events = (audit?.events ?? att.audit ?? []) as any[];

  return (
    <div className="cv">
      <TopBar onBack={onBack} right={account} />
      <div className="cv-id cv-hero"><b>{vehicle ?? att.vehicle ?? att.case_id}</b>{plate ? <span className="plate">{plate}</span> : <span>{att.case_id}</span>}</div>
      {att.restricted && <p className="cv-note warn">This case is with the specialist desk. Details are restricted.</p>}

      <section className="cv-card cv-ai">
        <span className="cv-eyebrow">AI review</span>
        <h2>{recLabel}</h2>
        <p className="cv-brief">{damage.length ? `The AI found ${damage.length} possible ${damage.length === 1 ? "damage mark" : "damage marks"} across ${checks.length} recorded views.` : `The AI looked at ${checks.length} recorded views and flagged no damage.`}{needAttention.length ? ` ${needAttention.length} ${needAttention.length === 1 ? "view was" : "views were"} not clear enough to judge.` : ""}{fraud.length ? ` ${fraud.length} ${fraud.length === 1 ? "thing needs" : "things need"} a careful look.` : ""}</p>
        <div className="cv-stats" aria-label="At a glance">
          <span className={damage.length ? "warn" : "ok"}><b>{damage.length}</b> possible damage</span>
          <span className={needAttention.length ? "warn" : "ok"}><b>{checks.length - needAttention.length}/{checks.length}</b> clear views</span>
          <span className={fraud.length ? "bad" : "ok"}><b>{fraud.length}</b> to double-check</span>
        </div>
        {d?.reasons?.length > 0 && <ul>{d.reasons.slice(0, 5).map((r: string) => <li key={r}>{reasonText(r)}</li>)}</ul>}
        <p className="cv-fine">This is only a suggestion. You decide.</p>
        {canDecide && <div className="cv-quick" role="group" aria-label="Your options">
          <span>Your options</span>
          {Object.keys(LABEL_TEXT).map((l) => <button type="button" key={l} className={`tone-${OPTION[l].tone} ${d?.recommendation === l ? "sug" : ""}`} disabled={unresolved && l.startsWith("APPROVE")} onClick={() => { setLabel(l); document.querySelector(".cv-decide")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>{LABEL_TEXT[l]}{d?.recommendation === l ? " · AI pick" : ""}</button>)}
        </div>}
      </section>

      {videoUrl ? <video ref={vid} src={videoUrl} controls playsInline muted className="cv-video" aria-label="Recording" /> : <div className="cv-video empty">No recording yet</div>}

      <CarPipeline details={details} />

      {damage.length > 0 && <section className="cv-card"><h3>Possible damage <em>{damage.length}</em></h3>
        <div className="cv-grid">{damage.map((x) => (
          <article key={x.key} className="cv-find">
            <Thumb token={token} mediaId={x.ev ? att.frame_media_ids?.[x.ev.frame_id] : undefined} bbox={x.ev?.bbox} onClick={() => x.ev && seek(x.ev)} />
            <div><b>{x.text}</b><span>{x.where}</span>{x.ev && <button className="cv-link" onClick={() => seek(x.ev!)}>Watch at {mmss(x.ev.timestamp_ms)}</button>}</div>
          </article>))}</div>
      </section>}
      {damage.length === 0 && att.state !== "ANALYZING" && <section className="cv-card cv-clear"><h3>Possible damage</h3><p>Nothing flagged. This does not prove the car is free of damage.</p></section>}

      {!!att.manual_photo_results?.length && <ManualPhotoEvidence attemptId={att.attempt_id} token={token} jobs={att.manual_photo_results} titles={titles} />}
      <section className="cv-card"><h3>Recorded views <em>{checks.length} recorded</em></h3>
        <p className="cv-fine">A usable view is separate from complete damage assessment. Fixture views are simulated.</p>
        <div className="cv-views">{checks.map((c) => <span key={c.shot} className={c.usable && c.view_provenance === "REAL_MODEL" ? "ok" : "no"} title={[...(c.reasons ?? []), ...(c.unverified ?? [])].map(reasonText).join(", ")}>{c.usable && c.view_provenance === "REAL_MODEL" ? "✓" : "·"} {title(c.shot)}</span>)}</div>
        {needAttention.length > 0 && <ul className="cv-list">{needAttention.map((c) => <li key={c.shot}><b>{title(c.shot)}</b><span>{[...(c.reasons ?? []), ...(c.unverified ?? [])].map(reasonText).join(" · ") || "Not captured"}</span></li>)}</ul>}
        {att.manifest?.gaps?.length > 0 && <p className="cv-note warn">The recording has {att.manifest.gaps.length} gap{att.manifest.gaps.length > 1 ? "s" : ""}.</p>}
      </section>

      {ids.length > 0 && <section className="cv-card"><h3>Plate, chassis and odometer</h3>
        <ul className="cv-ids">{ids.map(([k, v]) => <li key={k} className={v.readable ? "ok" : "no"}><span>{idName[k] ?? tidy(k)}</span><b>{v.readable ? v.text : "Not readable"}</b></li>)}</ul>
        <p className="cv-fine">Read automatically. Please check it against the policy in the video.</p></section>}

      {fraud.length > 0 && <section className="cv-card cv-fraud"><h3>Needs a careful look</h3>
        <ul className="cv-list">{fraud.map((f, i) => <li key={i}><b>{PATTERN_TEXT[f.pattern] ?? tidy(f.pattern)}</b><span>{f.credible ? "Likely" : "Not certain"}</span>
          <div>{(f.evidence ?? []).slice(0, 3).map((e: Ev) => <button key={e.frame_id} className="cv-link" onClick={() => seek(e)}>{title(e.shot_code)} · {mmss(e.timestamp_ms)}</button>)}</div></li>)}</ul></section>}

      {(!!att.panel_assessments?.length || (!!att.decision && !att.confirmed && !att.restricted)) && <EvidenceReview att={att} token={token} onSaved={onRefresh} onSeek={seek} />}
      {att.confirmed ? (
        <section className="cv-card cv-done"><span className="cv-eyebrow">Decision recorded</span><h2>{LABEL_TEXT[att.confirmed.label] ?? tidy(att.confirmed.label)}</h2><p>{att.confirmed.reason}</p></section>
      ) : canDecide && (
        <section className="cv-card cv-decide"><h3>Your decision</h3>{unresolved && <p>Resolve panel evidence above before approving. You can request clearer views or a physical survey.</p>}
          {att.photo_review_required && <label className="consent"><input type="checkbox" checked={photosReviewed} onChange={e => setPhotosReviewed(e.target.checked)} /><span>I reviewed the manually captured photos and low-confidence findings.</span></label>}
          <div className="dc-grid" role="radiogroup" aria-label="Decision">{Object.keys(LABEL_TEXT).map((l) => <button type="button" role="radio" aria-checked={label === l} disabled={unresolved && l.startsWith("APPROVE")} key={l} className={`dc-opt tone-${OPTION[l].tone} ${label === l ? "on" : ""}`} onClick={() => setLabel(l)}>
            <i className="dc-ico" aria-hidden><Icon n={OPTION[l].icon} size={18} stroke={2.2} /></i>
            <span className="dc-txt"><b>{LABEL_TEXT[l]}</b><em>{OPTION[l].hint}</em></span>
            <u className="dc-tick" aria-hidden><Icon n="check" size={14} stroke={3} /></u>
          </button>)}</div>
          {d?.reasons?.includes("UNVERIFIED:IDENTITY_NOT_CHECKED") && <label className="consent"><input type="checkbox" checked={idOk} onChange={(e) => setIdOk(e.target.checked)} /><span>I checked the plate and chassis number and they match the policy.</span></label>}
          {d?.workflow === "FRAUD_DESK" && role === "fraud_desk" && <label className="consent"><input type="checkbox" checked={dismiss} onChange={(e) => setDismiss(e.target.checked)} /><span>Dismiss the warning (needs a reason and a decision other than reject).</span></label>}
          <label className="dc-reason"><span>Reason <small className={reason.trim().length >= 8 ? "ok" : ""}>{reason.trim().length >= 8 ? "Looks good" : `${reason.trim().length} of 8 characters`}</small></span>
            <textarea placeholder="Say why, in a sentence. The customer is not shown this." value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" rows={3} /></label>
          {err && <p role="alert" className="error">{err}</p>}
          <button className={`dc-submit tone-${OPTION[label]?.tone ?? "info"}`} onClick={onSubmit} disabled={reason.trim().length < 8 || (unresolved && label.startsWith("APPROVE"))}>{reason.trim().length < 8 ? "Add a reason to continue" : `Record: ${LABEL_TEXT[label] ?? "decision"}`}</button>
        </section>)}
      {msg && <p className="cv-note ok" role="status">{msg}</p>}

      <details className="cv-card cv-hist"><summary>History</summary>
        <ul>{events.map((a, i) => <li key={i}><span>{a.at ? when(a.at) : ""}</span><b>{tidy(String(a.event ?? ""))}{a.label ? ` · ${LABEL_TEXT[a.label] ?? tidy(a.label)}` : ""}</b>{a.reason && <em>{a.reason}</em>}</li>)}</ul>
        {audit?.customer_messages?.length > 0 && <><h4>Sent to the customer</h4><ul>{audit.customer_messages.map((m: any) => <li key={m.id}><span>{when(m.created_at)}</span><em>“{m.text}”</em></li>)}</ul></>}
      </details>
    </div>
  );
}
