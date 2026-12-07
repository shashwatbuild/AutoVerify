import { useEffect, useState } from "react";

const j = async (r: Response) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };

/** A simulated phone's SMS inbox: this is where the customer's link arrives. In production it is the customer's real phone. */
export default function Inbox() {
  const [phones, setPhones] = useState<any[]>([]);
  const [mobile, setMobile] = useState(() => { try { return localStorage.getItem("inbox_mobile") ?? ""; } catch { return ""; } });
  const [msgs, setMsgs] = useState<any[]>([]);
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const p = await fetch("/api/demo/phones").then(j); setPhones(p);
        const m = mobile || p[0]?.mobile; if (m) { if (!mobile) setMobile(m); setMsgs((await fetch(`/api/demo/inbox?mobile=${m}`).then(j)).messages); }
      } catch { /* not in demo mode */ }
    }, 2000);
    return () => clearInterval(t);
  }, [mobile]);
  const pick = (m: string) => { setMobile(m); try { localStorage.setItem("inbox_mobile", m); } catch { /* ignore */ } };
  return (
    <main className="screen">
      <p className="badge warn">SIMULATION: a phone's SMS inbox. Real customers get this on their own phone.</p>
      <h1>Messages</h1>
      <label>Phone number<select value={mobile} onChange={(e) => pick(e.target.value)}>{phones.map((p) => <option key={p.mobile} value={p.mobile}>{p.mobile} · {p.name}</option>)}</select></label>
      {msgs.length === 0 && <p className="small">No messages yet. Request an inspection from the <a href="/insurer">insurer page</a>.</p>}
      <div className="phone">
        {msgs.map((m, i) => {
          const link = (m.text.match(/https?:\/\/\S+/) ?? [])[0];
          return <div className="bubble" key={i}>
            <div className="small">{m.from} · {m.at.slice(11, 19)}</div>
            <div>{m.text}{link && <a href={link} className="linkbtn">Open inspection link</a>}</div>
          </div>;
        })}
      </div>
    </main>
  );
}
