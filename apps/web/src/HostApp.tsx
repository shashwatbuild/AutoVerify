import { useEffect, useState } from "react";
import "./capture.css";

const KEY = "host_inspection";
const j = async (r: Response) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? `HTTP ${r.status}`); return r.json(); };

type Saved = { code: string; id: string; policy_no: string };
const read = (): Saved | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; } };

/** EXAMPLE of the insurer's own app. In production this screen is yours; the "Car inspection" card just opens the link our API returns. */
export default function HostApp() {
  const [saved, setSaved] = useState<Saved | null>(read);
  const [s, setS] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!saved) return;
    const load = () => fetch(`/api/insurer/inspections/${saved.id}`).then(j).then(setS).catch(() => {});
    load(); const t = setInterval(load, 3000); return () => clearInterval(t);
  }, [saved]);

  const start = async () => {
    setBusy(true);
    try {
      let cur = saved;
      if (!cur) {   // your backend does this call; the customer never sees it
        const r = await fetch("/api/insurer/inspections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          policy_no: `POL-${Math.random().toString(36).slice(2, 7).toUpperCase()}`, customer_name: "Asha Verma", mobile: "9876543210", trigger: "BREAK_IN",
          vehicle: { make: "Kia", model: "Sonet", colour: "white", registration_no: "MH 02 AB 1234", chassis_last6: "654321", segment: "SUV", declared_value_inr: 575000 } }) }).then(j);
        cur = { code: r.link.split("/c/")[1], id: r.inspection_id, policy_no: r.policy_no };
        localStorage.setItem(KEY, JSON.stringify(cur)); setSaved(cur);
      }
      location.href = `/c/${cur.code}?from=app`;
    } finally { setBusy(false); }
  };
  const reset = () => { localStorage.removeItem(KEY); setSaved(null); setS(null); };

  const st: string = s?.status ?? "";
  const done = st.startsWith("INSPECTION_APPROVED");
  const card = !saved ? { chip: "Car insurance", title: "Complete your car inspection now", body: "Model: Demo car · Registration: MH 02 ** 1234", cta: "Start inspection" }
    : done ? { chip: "Done", title: "Car check complete", body: "Nice one. Your cover is on.", cta: "" }
    : st === "RESHOOT_REQUESTED" ? { chip: "Almost there", title: "A few retakes needed", body: "Just a couple of angles to redo.", cta: "Retake now" }
    : ["UNDER_REVIEW", "ANALYZING"].includes(st) ? { chip: "In review", title: "We're checking your car", body: "You'll see the result here.", cta: "See status" }
    : st === "SURVEYOR_REQUIRED" ? { chip: "On the way", title: "A surveyor will contact you", body: "They'll complete the check in person.", cta: "See status" }
    : { chip: "Continue", title: "Your car check", body: "Pick up where you left off.", cta: "Continue" };
  const od = s?.own_damage_cover;
  const odText = od === "ACTIVE" ? "Active" : od === "ON_HOLD_SURVEYOR_VISIT" ? "Surveyor visit" : od === "ON_HOLD_REPAIR_FIRST" ? "Repair first" : "Starts after car check";

  return (
    <div className="cx-app"><main className="cx-screen cx-host">
      <span className="cx-chip warn" style={{ justifySelf: "start" }}>Example of your app. This screen is yours.</span>
      <div><p className="cx-sub" style={{ margin: 0 }}>Good morning</p><h1 className="cx-title">Hi Asha</h1></div>
      <div className="cx-hostcard">
        <p className="cx-note" style={{ margin: 0 }}>Car insurance</p>
        <h2 style={{ margin: "4px 0 2px", fontSize: 22 }}>Demo car · MH 02 ** 1234</h2>
        <p className="cx-note" style={{ margin: "0 0 12px" }}>{saved?.policy_no ?? "Policy ready"}</p>
        <div className="cx-chips" style={{ justifyContent: "flex-start" }}>
          <span className="cx-chip mint">Third-party: Active</span>
          <span className={`cx-chip ${od === "ACTIVE" ? "mint" : "warn"}`}>Own damage: {odText}</span>
        </div>
      </div>
      <div className="cx-todo">
        <span className="cx-chip mint" style={{ justifySelf: "start" }}>{card.chip}</span>
        <h2 style={{ margin: 0, fontSize: 24 }}>{card.title}</h2>
        <p className="cx-sub" style={{ fontSize: 16 }}>{card.body}</p>
        {card.cta && <button className="cx-btn" onClick={start} disabled={busy}>{busy ? "One moment…" : card.cta}</button>}
      </div>
      <div className="cx-grid" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
        {["Claims", "Documents", "Renew", "Help"].map((x) => <div className="cx-card" key={x} style={{ padding: 12, textAlign: "center", fontSize: 13 }}>{x}</div>)}
      </div>
      <div className="cx-foot"><button className="cx-link" onClick={reset}>Start over (demo)</button></div>
    </main></div>
  );
}
