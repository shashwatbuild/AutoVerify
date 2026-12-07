import ModelConfidence from "./ModelConfidence";
import FindingLightbox from "./FindingLightbox";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CarMap } from "./CarMap";
import { countByDecision, describePattern, estimateSeverity, groupByPart, partFor, ZONE_LABEL, zoneSeverity, type Decision, type Finding, type Severity, type Shoot, type Zone } from "./damageModel";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import "./report.css";

type TabId = "overview" | "damages" | "pattern";
const TABS: { id: TabId; label: string }[] = [{ id: "overview", label: "Inspection" }, { id: "damages", label: "Damages" }, { id: "pattern", label: "Pattern" }];
const SEVERITY_TEXT: Record<Severity, string> = { low: "Low", medium: "Medium", high: "High" };

const typeText = (label: string) => label.replace(/_/g, " ").toLowerCase().replace(/^./, c => c.toUpperCase());

type Props = {
  shoots: Shoot[]; decisions: Record<string, Decision | undefined>; vehicle?: { name?: string; plate?: string };
  photo: (shoot: Shoot, marks: Finding[], compact?: boolean) => ReactNode; viewer?: (shoot: Shoot, marks: Finding[], title: string, onClose: () => void) => ReactNode; sample?: boolean; retakes?: number;
  initialTab?: TabId; onBack: () => void;
};

/** The whole inspection in one place after the swipe: an overview with the parts that have damage, the damages part by part,
 *  and the pattern (where and what kind). Severity is an estimate; a person checks everything. */
export default function InspectionReport({ shoots, decisions, vehicle, photo, viewer, initialTab = "overview", onBack }: Props) {
  const { t } = useLanguage();
  const root = useRef<HTMLElement>(null);
  const [mapOpen, setMapOpen] = useState(true);
  const [tab, setTab] = useState<TabId>(initialTab), [picked, setPicked] = useState<Zone | null>(null), [open, setOpen] = useState<{ shoot: Shoot; finding: Finding } | null>(null);
  useEffect(() => { root.current?.scrollIntoView({block:"start",behavior:"instant"}); }, [tab]);
  const findings = useMemo(() => shoots.flatMap(s => s.findings), [shoots]);
  const kept = useMemo(() => findings.filter(f => decisions[f.id] !== "rejected"), [findings, decisions]);
  const counts = countByDecision(findings, decisions);
  const severity = useMemo(() => zoneSeverity(findings, decisions), [findings, decisions]);
  const pattern = useMemo(() => describePattern(findings, decisions), [findings, decisions]);
  const perZone = useMemo(() => Object.fromEntries(pattern.parts.map(part => [part.zone, part.count])) as Partial<Record<Zone, number>>, [pattern]);
  const groups = useMemo(() => groupByPart(findings), [findings]);
  const zone = picked && perZone[picked] ? picked : (Object.keys(perZone)[0] as Zone | undefined) ?? null;
  const pill = (s: Severity) => <span className={`dm-pill sev-${s}`}>{t(SEVERITY_TEXT[s])}</span>;
  const highestImpact = pattern.severity.high ? "High" : pattern.severity.medium ? "Medium" : pattern.severity.low ? "Low" : null;



  return <section ref={root} className={`ir ir-tab-${tab}`} aria-label={t("Inspection report")}>
    <header className="ir-bar">
      <button type="button" className="ir-back" onClick={onBack} aria-label={t("Review the pictures again")}><Icon n="back" size={22} stroke={2.2} /></button>
      <b>{t("Inspection report")}</b><span className="ir-spacer" />
    </header>
    <div className="ir-tabs" role="tablist" aria-label={t("Inspection report sections")}>{TABS.map(x => <button key={x.id} role="tab" tabIndex={tab === x.id ? 0 : -1} onKeyDown={event => { const index = TABS.findIndex(item => item.id === x.id); const next = event.key === "ArrowRight" ? (index + 1) % TABS.length : event.key === "ArrowLeft" ? (index + TABS.length - 1) % TABS.length : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : null; if (next === null) return; event.preventDefault(); setTab(TABS[next].id); document.getElementById(`report-tab-${TABS[next].id}`)?.focus(); }} id={`report-tab-${x.id}`} aria-controls={`report-panel-${x.id}`} aria-selected={tab === x.id} className={tab === x.id ? "on" : ""} onClick={() => setTab(x.id)}>{t(x.label)}</button>)}</div>

    <div className="ir-body" role="tabpanel" id={`report-panel-${tab}`} aria-labelledby={`report-tab-${tab}`} tabIndex={0}>
      {tab === "overview" && <>
        {(vehicle?.name || vehicle?.plate) && <div className="ir-vehicle">{vehicle.name && <span>{vehicle.name}</span>}{vehicle.plate && <b>{vehicle.plate}</b>}</div>}
        <div className="ir-summary-heading"><span><Icon n="shield" size={22} /></span><div><h2>{t("Your inspection at a glance")}</h2><p>{t("Photos, findings and the parts to review")}</p></div></div>
        <div className="ir-tiles" aria-label={t("Inspection summary")}>
          <div><b>{shoots.length}</b><span>{t("Views reviewed")}</span></div>
          <div><b>{kept.length}</b><span>{kept.length === 1 ? t("Possible issue") : t("Possible issues")}</span></div>
          <div><b>{Object.keys(perZone).length}</b><span>{t("Parts affected")}</span></div>
        </div>
        <div className="ir-stage ir-stage-overview">
          <div className="ir-stage-top"><span><i />{t("Damage map")}</span><span>{Object.keys(perZone).length} {Object.keys(perZone).length === 1 ? t("part") : t("parts")}</span></div>
          <div className="ir-stage-body">
            <CarMap variant="blueprint" severity={{}} counts={perZone} selected={zone} onSelect={setPicked} label={t("Car map showing where damage was noticed")} />
          </div>
          <div className="ir-stage-bottom" aria-live="polite">{kept.length ? (zone ? <><i /><b>{t(ZONE_LABEL[zone])}</b><span>{perZone[zone]} {perZone[zone] === 1 ? t("damage identified") : t("damages identified")}</span></> : <><i />{t("Tap a dot to see the part")}</>) : t("No damage to show. A person still checks every picture.")}</div>
        </div>
        {kept.length > 0 && <div className="ir-parts" role="group" aria-label={t("Parts with damage")}>{(Object.keys(perZone) as Zone[]).map(z => <button key={z} type="button" className={zone === z ? "on" : ""} aria-pressed={zone === z} onClick={() => setPicked(z)}>{t(ZONE_LABEL[z])}<em>{perZone[z]}</em></button>)}</div>}
        <p className="ir-foot">{counts.confirmed} {t("confirmed")} · {counts.rejected} {t("not damage")} · {counts.open} {t("not reviewed")}</p>
      </>}

      {tab === "damages" && <>
        <h2 className="ir-h">{t("Damages")}</h2>
        <p className="ir-lead">{kept.length ? t("Here is everything that was noticed, part by part.") : t(findings.length ? "You marked every finding as not damage. A person will still check the photos." : "No damage findings were flagged in these photos.")}</p>
        {groups.map(g => { const list = g.findings.filter(f => decisions[f.id] !== "rejected"); if (!list.length) return null; return <div key={g.part} className="ir-group">
          <h3>{t(g.part)}<small>{list.length} {list.length === 1 ? t("damage") : t("damages")}</small></h3>
          {list.map(f => { const shoot = shoots.find(s => s.shotCode === f.shotCode)!; return <div key={f.id} className="ir-row">
            {photo(shoot, [f], true)}
            <div><b>{t(typeText(f.label))}</b><ModelConfidence score={f.confidence} needsReview={f.reviewRequired || f.uncertain} /><span>{decisions[f.id] === "confirmed" ? t("You confirmed") : t("Waiting for a person")}{f.uncertain && <> · {t("Match between pictures not verified")}</>}</span></div>
            {pill(estimateSeverity(f.confidence, f.bbox))}
            <button type="button" className="ir-expand" aria-label={t("Open the picture")} onClick={() => setOpen({ shoot, finding: f })}><Icon n="expand" size={18} /></button>
          </div>; })}
        </div>; })}
      </>}

      {tab === "pattern" && <>
        <div className="ir-pattern-heading" data-impact={highestImpact?.toLowerCase() ?? "none"}><div><h2 className="ir-h">{t("Severity overview")}</h2><p className="ir-severity-context">{highestImpact ? <>{t("Highest estimated impact")}: <strong>{t(highestImpact)}</strong></> : t("No severity estimates available")}</p></div><button type="button" aria-label={t(mapOpen ? "Hide car map" : "Show car map")} aria-expanded={mapOpen} onClick={() => setMapOpen(value => !value)}><Icon n="expand" size={18} /></button></div>
        {mapOpen ? <div className="ir-stage ir-stage-pattern">
          <div className="ir-stage-top"><span><i />{t("Severity map")}</span><span>{highestImpact ? `${t("Highest")}: ${t(highestImpact)}` : t("No estimates")}</span></div>
          <div className="ir-stage-body"><CarMap variant="pattern" severity={severity} label={t("Car map showing where damage was noticed")} /></div>
          <div className="ir-stage-bottom ir-stage-legend"><span><i className="sev-low" />{t("Low severity")}</span><span><i className="sev-medium" />{t("Medium severity")}</span><span><i className="sev-high" />{t("High severity")}</span></div>
        </div> : <div className="ir-legend"><span><i className="sev-low" />{t("Low severity")}</span><span><i className="sev-medium" />{t("Medium severity")}</span><span><i className="sev-high" />{t("High severity")}</span></div>}
        <p className="ir-hint">{t("Impact estimates are visual. A reviewer confirms the assessment.")}</p>
      </>}

    </div>


    {open && (viewer
      ? viewer(open.shoot, [open.finding], `${t(partFor(open.finding.shotCode).label)} · ${t(typeText(open.finding.label))}`, () => setOpen(null))
      : <FindingLightbox title={`${t(partFor(open.finding.shotCode).label)} · ${t(typeText(open.finding.label))}`} onClose={() => setOpen(null)}>
      <div className="ir-lightbox-photo">{photo(open.shoot, [open.finding])}<div className="dm-tags"><span className="dm-type">{t(typeText(open.finding.label))}</span>{pill(estimateSeverity(open.finding.confidence, open.finding.bbox))}</div></div>
    </FindingLightbox>)}
  </section>;
}
