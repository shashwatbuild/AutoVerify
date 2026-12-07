import ModelConfidence from "./ModelConfidence";
import FindingLightbox from "./FindingLightbox";
import { useEffect, useState, type ReactNode } from "react";
import InspectionReport from "./InspectionReport";
import { estimateSeverity, maxSeverity, photoReviewKind, type Decision, type Finding, type Severity, type Shoot } from "./damageModel";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import "./damage.css";

type Props = { shoots: Shoot[]; photo: (shoot: Shoot, marks: Finding[], compact?: boolean) => ReactNode; viewer?: (shoot: Shoot, marks: Finding[], title: string, onClose: () => void) => ReactNode; vehicle?: { name?: string; plate?: string }; retakes?: number; onBack?: () => void; onCompleteReview?: (complete: boolean) => void; onStage?: (reporting: boolean) => void; onChange?: (decisions: Record<string, Decision | undefined>) => void };
const SEVERITY_TEXT: Record<Severity, string> = { low: "Low", medium: "Medium", high: "High" };
const LIMIT_TEXT: Record<string, string> = { LOW_LIGHT: "Low light: small damage may be missed.", SOFT_FOCUS: "Slightly soft focus: small damage may be missed.", BRIGHT_AREAS: "Bright areas or reflections: damage there may be hidden.", LOW_RESOLUTION: "Low resolution: small damage may be missed.", CROPPED_PHOTO: "This photo was saved cut down to a small area. Parts of the car may be outside it: retake it if the whole view matters." };
const typeText = (label: string) => label.replace(/_/g, " ").toLowerCase().replace(/^./, c => c.toUpperCase());

/** Review every analysed view with explicit tap controls. A red dot and a label appear only where the AI noticed something, and the customer confirms
 *  or rejects it. Then the damages by car part and on a car map. A person still checks every finding: the customer's choice never settles it. */
export default function DamageReview({ shoots, photo, viewer, vehicle, retakes = 0, onBack, onCompleteReview, onStage, onChange }: Props) {
  const { t } = useLanguage();
  const [decisions, setDecisions] = useState<Record<string, Decision | undefined>>({});
  const [index, setIndex] = useState(0), [reviewing, setReviewing] = useState(true);
  const [zoom, setZoom] = useState(false);
  useEffect(() => { onStage?.(true); return () => onStage?.(false); }, [reviewing]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onCompleteReview?.(!reviewing); return () => onCompleteReview?.(false); }, [reviewing, onCompleteReview]);
  if (!shoots.length) return null;
  const current = shoots[Math.min(index, shoots.length - 1)], last = index >= shoots.length - 1, issue = current.findings.length > 0;

  const reading = photoReviewKind(current.shotCode) === "reading";
  const advance = () => { if (last) setReviewing(false); else setIndex(index + 1); };
  const decide = (decision: Decision) => {
    const next = { ...decisions }; for (const f of current.findings) next[f.id] = decision;
    setDecisions(next); onChange?.(next); advance();
  };
  const pill = (s: Severity) => <span className={`dm-pill sev-${s}`}>{t(SEVERITY_TEXT[s])}</span>;


  if (reviewing) {
    const top = current.findings.reduce<Severity>((acc, f) => maxSeverity(acc, estimateSeverity(f.confidence, f.bbox)), "low");
    return <section className="dm" aria-label={t(reading ? "Identity and readings" : "Damage checks")}>
      <header className="dm-head"><button type="button" aria-label={t("Back")} onClick={() => index > 0 ? setIndex(index - 1) : onBack?.()}><Icon n="back" size={24} /></button><h2>{t(reading ? "Identity and readings" : "Damage checks")}</h2><span /></header>
      <div className="dm-context"><span className="dm-context-icon"><Icon n={reading ? "doc" : "shield"} size={24} /></span><div><span className="dm-eyebrow">{t("Vehicle inspection")}</span><h3>{vehicle?.name || t("Review your photos")}</h3>{vehicle?.plate && <b>{vehicle.plate}</b>}</div></div>
      <div className="dm-progress"><progress value={index} max={shoots.length} aria-label={t("Photo review progress")} /><span>{t("View")} {index + 1} {t("of")} {shoots.length}</span></div>
      <div className="dm-evidence">
      <div className="dm-title"><b>{t("Picture")} {String(index + 1).padStart(2, "0")}</b><span>{t(current.shotTitle)}</span></div>
      <div className="dm-card">
        {photo(current, current.findings)}
        <button type="button" className="dm-expand" aria-label={t("Open the picture")} onClick={() => setZoom(true)}><Icon n="expand" size={21} /></button>
        {issue && <div className="dm-tags">{current.findings.slice(0, 2).map(f => <span key={f.id} className="dm-type">{t(typeText(f.label))}</span>)}{current.findings.length > 2 && <span className="dm-type">+{current.findings.length - 2}</span>}{pill(top)}</div>}
        {!issue && <div className="dm-clear"><Icon n={reading ? "doc" : "check"} size={14} stroke={3} />{t(reading ? "Check that the numbers are readable" : "No issue flagged in this view")}</div>}
      </div>
      {!!current.limits?.length && <ul className="dm-limits" aria-label={t("Photo limitations")}>{current.limits.map(code => LIMIT_TEXT[code] && <li key={code}>{t(LIMIT_TEXT[code])}</li>)}</ul>}
      {issue && <div className="dm-confidence-list">{current.findings.map(f => <div key={f.id}><b>{t(typeText(f.label))}</b><ModelConfidence score={f.confidence} needsReview={f.reviewRequired || f.uncertain} /></div>)}</div>}
      <div className="dm-question"><h3>{t(issue ? "Can you see this damage?" : reading ? "Are the numbers clear?" : "Review this view")}</h3><p>{t(issue ? "Confirm the marked finding or flag it for review." : reading ? "Check the number and surrounding area before continuing." : "Check the photo, then continue to the next view.")}</p></div>
      <div className={`dm-actions ${issue ? "has-findings" : "view-next"}`}>
        {issue ? <>
          <button type="button" className="dm-no" aria-label={t("Not damage")} onClick={() => decide("rejected")}><Icon n="close" size={24} /><span>{t("Not damage")}</span></button>
          <button type="button" className="dm-yes" aria-label={t("Confirm damage")} onClick={() => decide("confirmed")}><Icon n="check" size={26} stroke={3} /><span>{t("Confirm")}</span></button>
        </> : <>
          <button type="button" className="dm-yes dm-next" aria-label={t(last ? "Finish" : "Next picture")} onClick={advance}><Icon n="arrow" size={24} stroke={3} /><span>{t(last ? "View report" : "Continue")}</span></button>
        </>}
      </div>
      {zoom && (viewer ? viewer(current, current.findings, `${t("Picture")} ${String(index + 1).padStart(2,"0")} · ${t(current.shotTitle)}`, () => setZoom(false)) : <FindingLightbox title={`${t("Picture")} ${String(index + 1).padStart(2,"0")} · ${t(current.shotTitle)}`} onClose={() => setZoom(false)}>{photo(current, current.findings)}</FindingLightbox>)}
      </div>
    </section>;
  }

  return <InspectionReport shoots={shoots} decisions={decisions} vehicle={vehicle} photo={photo} viewer={viewer} sample={shoots.some(x => x.sample)} retakes={retakes} onBack={() => { setIndex(0); setReviewing(true); }} />;
}
