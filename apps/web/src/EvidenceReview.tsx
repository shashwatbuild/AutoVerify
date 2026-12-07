import { useState } from "react";
import { rv } from "./api";

const name = (s: string) => s.replace(/_/g, " ").toLowerCase();
const TYPES = ["DENT", "SCRATCH", "CRACK", "BROKEN", "MISSING"];
const SHOT_LABELS: Record<string, string> = { FRONT_LEFT_45: "Front-left corner", FRONT_RIGHT_45: "Front-right corner", REAR_LEFT_45: "Rear-left corner", REAR_RIGHT_45: "Rear-right corner" };
const shotLabel = (s: string) => SHOT_LABELS[s] ?? name(s).replace(/^./, c => c.toUpperCase());

export default function EvidenceReview({ att, token, onSaved, onSeek }: { att: any; token: string; onSaved: () => void; onSeek: (s: any) => void }) {
  const [panel, setPanel] = useState("");
  const [outcome, setOutcome] = useState("UNABLE_TO_VERIFY");
  const [reason, setReason] = useState("");
  const [frames, setFrames] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [shots, setShots] = useState<string[]>([]);
  const [damageType, setDamageType] = useState("SCRATCH");
  const [severity, setSeverity] = useState(1);
  const [box, setBox] = useState("0.1, 0.1, 0.2, 0.2");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const row = att.panel_assessments?.find((r: any) => r.panel === panel);
  const requiredTypes: string[] = row ? Object.keys(row.damage_types) : TYPES;
  const allShots = ["FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45", "ROOF_AND_GLASS", "ODOMETER", "CHASSIS_NUMBER", "ENGINE_BAY"];
  const toggle = (a: string[], value: string) => a.includes(value) ? a.filter(x => x !== value) : [...a, value];
  const save = async (action: string) => {
    setError(""); setBusy(true);
    try {
      const coords = box.split(",").map(Number);
      const body = { action, request_id: crypto.randomUUID(), expected_revision: att.case_revision, reason, panel: panel || null,
        outcome: panel ? outcome : null, frame_ids: frames, assessed_damage_types: types, view_confirmed: confirmed,
        visibility_confirmed: confirmed, shots,
        ...(outcome === "DAMAGE_CONFIRMED" && action === "ASSESS_PANEL" ? { damage_type: damageType, severity, bbox: { x: coords[0], y: coords[1], w: coords[2], h: coords[3] } } : {}) };
      const response = await fetch(`/api/review/attempts/${att.attempt_id}/evidence-review`, { method: "POST", headers: { ...rv(token), "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error((await response.json()).detail ?? "Review could not be saved");
      setReason(""); setConfirmed(false); setFrames([]); setTypes([]); onSaved();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <section className="cv-card evidence-review">
    <h3>Panel evidence and coverage</h3>
    <p>Processing a recording does not verify its side or clear every damage type. Assess the original evidence before making a decision.</p>
    <details><summary>{att.panel_assessments?.length ? `${att.panel_assessments.filter((r: any) => !["ASSESSED_NO_DAMAGE_OBSERVED", "DAMAGE_CONFIRMED"].includes(r.status)).length} panels need attention · Show coverage and damage types` : "No verified coverage ledger · Request new evidence or a survey"}</summary>
      <ul className="cv-list">{(att.panel_assessments ?? []).map((r: any) => <li key={r.panel}><b>{name(r.panel)}</b><span>{name(r.status)}</span><small>{Object.entries(r.damage_types).map(([k, v]) => `${name(k)}: ${name(String(v))}`).join(" · ")}</small></li>)}</ul>
    </details>
    {att.analysis_version && <p>Automatic decisions: {att.analysis_version.automation_validated ? "validated policy" : "disabled pending validation"}. Model scores are not measured accuracy.</p>}
    {!att.confirmed && !att.restricted && <>
      <label>Panel<select aria-label="Panel" value={panel} onChange={e => { setPanel(e.target.value); setFrames([]); setTypes([]); setConfirmed(false); }}><option value="">Choose a panel</option>{(att.panel_assessments ?? []).map((r: any) => <option key={r.panel} value={r.panel}>{name(r.panel)}</option>)}</select></label>
      {row && <>
        <p>Select the frames you inspected. A timestamp alone does not prove the requested side is correct.</p>
        {row.sources.map((s: any) => <div key={`${s.attempt_id}-${s.frame_id}`}><label><input type="checkbox" checked={frames.includes(s.frame_id)} onChange={() => setFrames(toggle(frames, s.frame_id))} />{name(s.shot_code)} · {Math.round(s.timestamp_ms / 1000)}s · {name(s.visibility)}</label><button type="button" onClick={() => onSeek(s)}>Open evidence</button></div>)}
        <label>Assessment<select aria-label="Assessment" value={outcome} onChange={e => setOutcome(e.target.value)}><option value="UNABLE_TO_VERIFY">Unable to verify</option><option value="NO_DAMAGE_OBSERVED">Evidence sufficient and no damage observed</option><option value="DAMAGE_CONFIRMED">Confirm damage</option></select></label>
        {outcome !== "UNABLE_TO_VERIFY" && <>
          <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I checked the actual side and the surface detail is sufficient.</label>
          <fieldset className="er-options"><legend>Damage types I assessed on this panel</legend><div className="er-option-grid">{requiredTypes.map(t => <label className="er-option" key={t}><input type="checkbox" checked={types.includes(t)} onChange={() => setTypes(toggle(types, t))} /><span>{name(t)}</span></label>)}</div></fieldset>
        </>}
        {outcome === "DAMAGE_CONFIRMED" && <><label>Damage type<select value={damageType} onChange={e => setDamageType(e.target.value)}>{requiredTypes.map(t => <option key={t}>{t}</option>)}</select></label><label>Severity<select value={severity} onChange={e => setSeverity(Number(e.target.value))}><option value={1}>1 Minor</option><option value={2}>2 Moderate</option><option value={3}>3 Severe</option></select></label><label>Location box in original frame (x, y, width, height; 0–1)<input value={box} onChange={e => setBox(e.target.value)} /></label></>}
      </>}
      <label>Reason<textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} placeholder="What can you verify, or why is better evidence needed?" /></label>
      {panel && <button type="button" disabled={busy || reason.trim().length < 8} onClick={() => void save("ASSESS_PANEL")}>Save panel assessment</button>}
      <fieldset className="er-options" aria-describedby="er-views-help"><legend>Views to request again</legend><p id="er-views-help" className="er-hint">Select the views the customer needs to capture again.</p><div className="er-option-grid">{allShots.map(s => <label className="er-option" key={s}><input type="checkbox" checked={shots.includes(s)} onChange={() => setShots(toggle(shots, s))} /><span>{shotLabel(s)}</span></label>)}</div><p className="er-selection" aria-live="polite">{shots.length ? `${shots.length} ${shots.length === 1 ? "view" : "views"} selected` : "No views selected"}</p></fieldset>
      <div className="er-followup"><p>If the evidence is still unclear, request new views or a physical inspection. A second failed submission goes to a surveyor.</p>
      <p className="er-hint" id="er-action-help">{reason.trim().length < 8 ? "Add a reason of at least 8 characters to continue." : !shots.length ? "Select at least one view to request a recapture, or choose a physical survey." : "Your reason will be included with the request."}</p>
      <div className="er-actions" aria-describedby="er-action-help"><button className="er-primary" type="button" disabled={busy || reason.trim().length < 8 || !shots.length} onClick={() => void save("REQUEST_RECAPTURE")}>Request clearer views</button><button type="button" disabled={busy || reason.trim().length < 8} onClick={() => void save("SURVEYOR")}>Request physical survey</button></div></div>
      {error && <p role="alert" className="error">{error}</p>}
    </>}
  </section>;
}
