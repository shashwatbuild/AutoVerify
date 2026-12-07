import { useEffect, useState } from "react";
import { reviewAnalytics } from "./api";

const pretty = (k: string) => { const t = String(k).replace(/_/g, " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
type Row = { key: string; count: number };
const COLORS = ["#0a84ff", "#30b26b", "#f5a524", "#e5484d", "#8e6cef", "#2ab7ca", "#8a8f98"];

function Tile({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return <div className="an-tile"><span>{label}</span><b>{value}</b>{sub && <em>{sub}</em>}</div>;
}

function Bars({ title, rows, empty = "No data yet" }: { title: string; rows: Row[]; empty?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="an-card" aria-label={title}>
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="an-empty">{empty}</p> : <ul className="an-bars">
        {rows.map((r, i) => <li key={r.key}><span>{pretty(r.key)}</span><i><u style={{ width: `${(r.count / max) * 100}%`, background: COLORS[i % COLORS.length] }} /></i><b>{r.count}</b></li>)}
      </ul>}
    </section>
  );
}

function Donut({ title, rows }: { title: string; rows: Row[] }) {
  const total = rows.reduce((n, r) => n + r.count, 0);
  const R = 42, C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <section className="an-card" aria-label={title}>
      <h3>{title}</h3>
      {total === 0 ? <p className="an-empty">No data yet</p> : <div className="an-donut">
        <svg viewBox="0 0 120 120" role="img" aria-label={`${title}: ${rows.map((r) => `${pretty(r.key)} ${r.count}`).join(", ")}`}>
          <circle cx="60" cy="60" r={R} fill="none" stroke="var(--an-track, #e8eaee)" strokeWidth="16" />
          {rows.map((r, i) => { const len = (r.count / total) * C; const el = <circle key={r.key} cx="60" cy="60" r={R} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="16" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 60 60)" />; acc += len; return el; })}
          <text x="60" y="64" textAnchor="middle" className="an-donut-n">{total}</text>
        </svg>
        <ul>{rows.map((r, i) => <li key={r.key}><i style={{ background: COLORS[i % COLORS.length] }} />{pretty(r.key)} <b>{r.count}</b></li>)}</ul>
      </div>}
    </section>
  );
}

function Daily({ rows }: { rows: { day: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="an-card an-wide" aria-label="Cases processed per day">
      <h3>Processed per day</h3>
      {rows.length === 0 ? <p className="an-empty">Nothing processed yet</p> : <div className="an-cols">
        {rows.map((r) => <div key={r.day} title={`${r.day}: ${r.count}`}><b>{r.count}</b><i style={{ height: `${Math.max(6, (r.count / max) * 100)}%` }} /><span>{r.day.slice(5)}</span></div>)}
      </div>}
    </section>
  );
}

export default function ReviewInsights({ token }: { token: string }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => { let live = true; reviewAnalytics(token).then((r) => { if (live) setD(r); }).catch((e) => live && setErr((e as Error).message)); return () => { live = false; }; }, [token]);
  if (err) return <p role="alert" className="error">{err}</p>;
  if (!d) return <p className="an-empty">Loading analytics…</p>;
  const t = d.totals;
  const vq = d.view_quality;
  return (
    <div className="an">
      <div className="an-tiles">
        <Tile label="Cases" value={t.cases} />
        <Tile label="Processed" value={t.processed} sub={t.cases ? `${Math.round((t.processed / t.cases) * 100)}% of all cases` : undefined} />
        <Tile label="Waiting for a person" value={t.waiting} />
        <Tile label="Decided by reviewers" value={t.human_decided} />
        <Tile label="Possible damage found" value={t.damage_findings} />
        <Tile label="Usable views" value={vq.total ? `${Math.round((vq.usable / vq.total) * 100)}%` : "–"} sub={vq.total ? `${vq.usable} of ${vq.total}` : undefined} />
        <Tile label="Avg AI confidence" value={d.avg_confidence == null ? "–" : `${Math.round(d.avg_confidence * 100)}%`} sub="not calibrated" />
        <Tile label="Avg time to process" value={d.avg_processing_seconds == null ? "–" : d.avg_processing_seconds >= 90 ? `${Math.round(d.avg_processing_seconds / 60)} min` : `${Math.round(d.avg_processing_seconds)} s`} />
      </div>
      <div className="an-grid">
        <Donut title="AI recommendation" rows={d.recommendations} />
        <Donut title="Reviewer decisions" rows={d.human_decisions} />
        <Bars title="Case status" rows={d.states} />
        <Bars title="Where cases are routed" rows={d.workflows} />
        <Bars title="Damage types" rows={d.damage_types} empty="No damage flagged" />
        <Bars title="Panels with findings" rows={d.panels} empty="No damage flagged" />
        <Bars title="Top reasons for a person to look" rows={d.reasons} />
        <Donut title="Model result type" rows={d.inference} />
        <Daily rows={d.daily} />
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = { done: "Done", current: "Needs you", pending: "Not yet", skipped: "Skipped" };

/** Car details and every stage the case went through, with what each stage found. */
export function CarPipeline({ details }: { details: any }) {
  if (!details) return null;
  const c = details.car ?? {};
  const rows: [string, any][] = [
    ["Vehicle", c.vehicle], ["Plate", c.plate], ["Make / model", [c.make, c.model].filter(Boolean).join(" ")], ["Colour", c.colour], ["Year", c.year],
    ["Chassis (last 6)", c.chassis_last6], ["Insured value", c.idv_inr ? `₹${Number(c.idv_inr).toLocaleString("en-IN")}` : ""],
    ["Policy", c.policy_no], ["Customer", c.customer], ["Mobile", c.mobile],
    ...Object.entries(c.rc_fields ?? {}).slice(0, 8).map(([k, v]) => [`RC · ${pretty(k)}`, v] as [string, any]),
  ];
  const shown = rows.filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== "");
  return (
    <>
      <section className="cv-card"><h3>Car details</h3>
        <dl className="pl-dl">{shown.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>
      </section>
      <section className="cv-card"><h3>Pipeline findings <em>{details.stages.filter((s: any) => s.status === "done").length} of {details.stages.length} stages done</em></h3>
        <ol className="pl">{details.stages.map((s: any, i: number) => (
          <li key={s.key} className={`pl-${s.status}`}>
            <i aria-hidden>{s.status === "done" ? "✓" : i + 1}</i>
            <div><b>{s.title}</b><span className="pl-tag">{STATUS_LABEL[s.status] ?? s.status}</span><p>{s.detail}</p>
              {s.items?.length > 0 && <ul>{s.items.map((it: string, j: number) => <li key={j}>{it}</li>)}</ul>}</div>
          </li>))}
        </ol>
      </section>
    </>
  );
}
