import { useEffect, useMemo, useState } from "react";

type Step = { title: string; note: string; path: (code: string) => string; needsCode?: boolean; real?: string };

const STEPS: Step[] = [
  { title: "0. Your app: Car inspection", note: "The customer taps the Car inspection card in your app. This screen is an example of yours.", path: () => "/app" },
  { title: "1. The whole flow", note: "A guide to all the pages, in order.", path: () => "/flow" },
  { title: "2. Insurer asks for an inspection", note: "The insurer's policy system sends the request. Own-damage cover is put on hold.", path: () => "/insurer" },
  { title: "3. The SMS arrives", note: "This is the customer's phone inbox. The link is inside the message.", path: () => "/inbox" },
  { title: "4. Customer opens the link", note: "Notice, consent and the start button.", path: (c) => `/c/${c}`, needsCode: true },
  { title: "5. Camera step (bypassed)", note: "A synthetic video stream stands in for the camera. It walks the 12 angles and submits by itself.", path: (c) => `/c/${c}?sim=normal`, needsCode: true, real: "On a real phone this is the live rear camera." },
  { title: "6. What the customer sees", note: "Open the link again: it shows the current status and cover.", path: (c) => `/c/${c}`, needsCode: true },
  { title: "7. Insurer sees the status", note: "Timeline, signed webhooks and cover state on the insurer side.", path: () => "/insurer" },
  { title: "8. Reviewer console", note: "Staff open the video at a finding, check identity and decide.", path: () => "/review" },
  { title: "9. Camera test page", note: "Needs a real camera, so it will say the camera is unavailable here.", path: () => "/camtest", real: "Works on a phone." },
  { title: "10. Home page", note: "Links to every page.", path: () => "/" },
];

/** Left: the steps. Right: a phone showing the real page. Everything inside the phone is the live app. */
export default function Preview() {
  const [code, setCode] = useState("");
  const [i, setI] = useState(0);
  const [msg, setMsg] = useState("");
  const [scale, setScale] = useState(1);
  const step = STEPS[i];
  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerHeight - 40) / 880));
    fit(); window.addEventListener("resize", fit); return () => window.removeEventListener("resize", fit);
  }, []);
  const src = useMemo(() => (step.needsCode && !code ? "about:blank" : step.path(code)), [step, code]);

  const startDemo = async () => {
    setMsg("Requesting an inspection...");
    const r = await fetch("/api/insurer/inspections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      policy_no: `POL-${Math.random().toString(36).slice(2, 7).toUpperCase()}`, customer_name: "Asha Verma", mobile: "9876543210", trigger: "BREAK_IN",
      vehicle: { make: "Kia", model: "Sonet", colour: "white", registration_no: "MH 02 AB 1234", chassis_last6: "654321", segment: "SUV", declared_value_inr: 575000 } }) });
    const d = await r.json();
    if (d.link) { setCode(d.link.split("/c/")[1]); setMsg(`New inspection ${d.inspection_id} created. SMS sent to ${d.mobile}.`); setI(1); }
    else setMsg(d.reason ?? "Could not create the inspection");
  };

  return (
    <div className="preview">
      <aside>
        <h1>Phone preview</h1>
        <p className="small">Left: what happens. Right: what the phone shows. Camera is bypassed.</p>
        <button className="primary" onClick={startDemo}>{code ? "Start a new demo inspection" : "Start the demo"}</button>
        {msg && <p className="small" role="status">{msg}</p>}
        <ol className="steps">
          {STEPS.map((s, k) => (
            <li key={s.title}><button className={k === i ? "active" : ""} onClick={() => setI(k)} disabled={s.needsCode && !code}>{s.title}</button></li>))}
        </ol>
        <div className="row">
          <button onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0}>◀ Back</button>
          <button className="primary" onClick={() => setI(Math.min(STEPS.length - 1, i + 1))} disabled={i === STEPS.length - 1 || (STEPS[i + 1].needsCode && !code)}>Next ▶</button>
        </div>
        <div className="decision"><strong>{step.title}</strong><p>{step.note}</p>{step.real && <p className="small">{step.real}</p>}{step.needsCode && !code && <p className="small">Press "Start the demo" first.</p>}</div>
      </aside>
      <section className="stage">
        <div className="phoneframe" style={{ transform: `scale(${scale})` }}>
          <div className="notch" />
          <iframe key={`${i}-${src}`} title="phone" src={src} />
        </div>
      </section>
    </div>
  );
}
