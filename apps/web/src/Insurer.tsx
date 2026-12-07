import { useEffect, useState } from "react";

const j = async (r: Response) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? `HTTP ${r.status}`); return r.json(); };
const badge = (s: string) => ({ INSPECTION_APPROVED: "ok", INSPECTION_APPROVED_WITH_EXCLUSIONS: "ok", SURVEYOR_REQUIRED: "warnb", RESHOOT_REQUESTED: "warnb", UNDER_REVIEW: "warnb", REPAIR_REQUIRED: "bad" } as any)[s] ?? "plainb";
const rand = () => Math.random().toString(36).slice(2, 7).toUpperCase();

/** The insurer's side. In production this is the insurer's own policy system calling our API; here it is a simulation. */
export default function Insurer() {
  const [rows, setRows] = useState<any[]>([]);
  const [sel, setSel] = useState<any>(null);
  const [info, setInfo] = useState<any>(null);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ policy_no: `POL-${rand()}`, customer_name: "Asha Verma", mobile: "9876543210", trigger: "BREAK_IN",
    make: "Kia", model: "Sonet", colour: "white", registration_no: "MH 02 AB 1234", chassis_last6: "654321", declared_value_inr: 575000 });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });

  const load = async () => {
    try { setRows(await fetch("/api/insurer/inspections").then(j)); if (sel) setSel(await fetch(`/api/insurer/inspections/${sel.inspection_id}`).then(j)); } catch (e) { setErr((e as Error).message); }
  };
  useEffect(() => { fetch("/api/insurer/integration").then(j).then(setInfo).catch(() => {}); load(); const t = setInterval(load, 3000); return () => clearInterval(t); /* eslint-disable-next-line */ }, [sel?.inspection_id]);

  const body = () => ({ policy_no: f.policy_no, customer_name: f.customer_name, mobile: f.mobile, trigger: f.trigger,
    vehicle: { make: f.make, model: f.model, colour: f.colour, registration_no: f.registration_no, chassis_last6: f.chassis_last6, segment: "SUV", declared_value_inr: Number(f.declared_value_inr) } });
  const create = async () => {
    setErr(""); setRes(null);
    try {
      const r = await fetch("/api/insurer/inspections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body()) }).then(j);
      setRes(r); setF({ ...f, policy_no: `POL-${rand()}` }); load();
    } catch (e) { setErr((e as Error).message); }
  };

  return (
    <main className="screen wide">
      <p className="badge warn">SIMULATION: this page stands in for the insurer's policy system. Demo vehicles, demo numbers, no real policy.</p>
      <h1>Insurer policy system</h1>

      <h2>1. A customer needs an inspection</h2>
      <p className="small">The policy system sees a lapse, a transfer or an add-on and calls our API. This form is that call.</p>
      <div className="grid2">
        <label>Policy no<input value={f.policy_no} onChange={set("policy_no")} /></label>
        <label>Reason<select value={f.trigger} onChange={set("trigger")}><option>BREAK_IN</option><option>NO_PREVIOUS_POLICY</option><option>OWNERSHIP_TRANSFER</option><option>ADD_ON_UPGRADE</option><option>RENEWAL_NO_BREAK</option></select></label>
        <label>Customer<input value={f.customer_name} onChange={set("customer_name")} /></label>
        <label>Mobile<input value={f.mobile} onChange={set("mobile")} /></label>
        <label>Make<input value={f.make} onChange={set("make")} /></label>
        <label>Model<input value={f.model} onChange={set("model")} /></label>
        <label>Colour<input value={f.colour} onChange={set("colour")} /></label>
        <label>Registration no<input value={f.registration_no} onChange={set("registration_no")} /></label>
        <label>Chassis last 6<input value={f.chassis_last6} onChange={set("chassis_last6")} maxLength={6} /></label>
        <label>Declared value ₹<input value={f.declared_value_inr} onChange={set("declared_value_inr")} /></label>
      </div>
      <button className="primary" onClick={create}>Request inspection</button>
      {err && <p role="alert" className="error">{err}</p>}
      {res && (
        <div className="decision">
          <strong>Status: {res.status}</strong>
          {res.link ? <>
            <p className="small">We sent this SMS to {res.mobile} (simulated). The customer's cover: own-damage <b>{res.own_damage_cover}</b>, third-party <b>{res.third_party_cover}</b>.</p>
            <p><a href="/inbox" target="_blank" rel="noreferrer">Open the customer's phone inbox</a> · or the link itself: <a href={res.link} target="_blank" rel="noreferrer">{res.link}</a></p>
          </> : <p>{res.reason}</p>}
        </div>)}

      <h2>2. Inspections</h2>
      <table className="checks">
        <thead><tr><th>Inspection</th><th>Policy</th><th>Customer</th><th>Vehicle</th><th>Status the insurer sees</th><th>Own-damage cover</th><th /></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.inspection_id}><td>{r.inspection_id}</td><td>{r.policy_no}</td><td>{r.customer}</td><td>{r.vehicle}</td>
            <td><span className={`pill ${badge(r.status)}`}>{r.status}</span></td><td>{r.own_damage_cover}</td>
            <td><button className="ghost" onClick={async () => setSel(await fetch(`/api/insurer/inspections/${r.inspection_id}`).then(j))}>Details</button></td></tr>))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="small">No inspections yet. Request one above.</p>}

      {sel && (
        <section style={{ display: "grid", gap: 12 }}>
          <h2>{sel.inspection_id} · <span className={`pill ${badge(sel.status)}`}>{sel.status}</span></h2>
          <p className="small">Policy {sel.policy_no} · own-damage cover <b>{sel.own_damage_cover}</b> · third-party <b>{sel.third_party_cover}</b> · attempts {sel.attempts}</p>
          {sel.link && <p className="small">Customer link: <a href={sel.link} target="_blank" rel="noreferrer">{sel.link}</a></p>}
          <h3>Timeline</h3>
          <ol className="timeline">{sel.timeline.map((e: any, i: number) => <li key={i}><b>{e.event}</b> <span className="small">{e.at.slice(11, 19)}</span><div className="small">{e.detail}</div></li>)}</ol>
          {sel.outcome?.exclusions?.length > 0 && <><h3>Exclusions recorded (damage register)</h3><ul>{sel.outcome.exclusions.map((x: any, i: number) => <li key={i}>{x.panel} · {x.type} · severity {x.severity}</li>)}</ul></>}
          {sel.outcome?.reshoot_shots?.length > 0 && <p>Customer asked to re-record only: {sel.outcome.reshoot_shots.join(", ")}</p>}
          <h3>Webhooks we sent to your system</h3>
          {sel.webhook_deliveries.length === 0 && <p className="small">None yet: sent when analysis finishes and when a person decides.</p>}
          {sel.webhook_deliveries.map((w: any) => (
            <details key={w.event_id}><summary><b>{w.type}</b> · {w.status} · attempts {w.attempts} · {w.response?.action ?? w.response?.reason ?? ""}</summary>
              <pre className="log">X-Signature: {w.signature}{"\n"}X-Event-Id: {w.event_id}{"\n\n"}{JSON.stringify(w.payload, null, 2)}</pre></details>))}
          <h3>Messages sent to the customer</h3>
          <ul className="small">{sel.messages_sent_to_customer.map((m: any, i: number) => <li key={i}>{m.at.slice(11, 19)} · “{m.text}”</li>)}</ul>
          <h3>Policy history (your system)</h3>
          <ul className="small">{(sel.policy?.history ?? []).map((h: any, i: number) => <li key={i}>{h.at.slice(11, 19)} · {h.event} → {h.action}</li>)}</ul>
          <p className="small">Our staff see the same case at <a href="/review" target="_blank" rel="noreferrer">/review</a> (token needed). The insurer never sees internal fraud reasons.</p>
        </section>)}

      {info && (
        <section>
          <h2>3. How your system integrates</h2>
          <pre className="log">{`# create an inspection (your policy system calls this)
curl -X POST ${info.base_url}/api/insurer/inspections \\
  -H "X-Insurer-Key: <your key>" -H "Content-Type: application/json" \\
  -d '{"policy_no":"POL-1","customer_name":"...","mobile":"98...","trigger":"BREAK_IN",
       "vehicle":{"make":"..","model":"..","colour":"..","registration_no":"..","chassis_last6":"123456","declared_value_inr":575000}}'

# we call you back (POST to your URL), signed:
X-Signature: sha256=<HMAC-SHA256 of the raw body, shared secret>
X-Event-Id: <idempotency key: ignore repeats>
events: ${info.webhook.events.join(", ")}
delivery: ${info.webhook.delivery}`}</pre>
        </section>)}
    </main>
  );
}
