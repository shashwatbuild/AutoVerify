import { useEffect, useRef, useState } from "react";
import { GenText, askAbout, getSummary } from "./api";

/** A plain-language summary of the inspection and a small "ask about it" box. It only explains what the detector already found; it never decides a claim.
 *  Each reply says whether a model or a fixed template wrote it, so we never pass one off as the other. */
const label = (g: GenText) => (g.source === "model" ? "Written by an AI model" : "Automatic summary");

export default function AskCard({ caseId, token }: { caseId: string; token: string }) {
  const [summary, setSummary] = useState<GenText | null>(null);
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<{ q: string; a: GenText }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    getSummary(caseId, token).then((s) => { if (live.current) setSummary(s); }).catch(() => {});
    return () => { live.current = false; };
  }, [caseId, token]);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true); setErr("");
    try {
      const a = await askAbout(caseId, token, question);
      if (!live.current) return;
      setTurns((t) => [...t, { q: question, a }]); setQ("");
    } catch (e) {
      if (live.current) setErr((e as Error).message.startsWith("Too many") ? "That is enough questions for now. A reviewer will confirm the rest." : "We could not answer that just now.");
    } finally { if (live.current) setBusy(false); }
  };

  if (!summary) return null;
  return (
    <section className="g-ask" aria-label="About your inspection">
      <h2>In plain words</h2>
      <p className="g-ask-text">{summary.text}</p>
      <span className="g-ask-src">{label(summary)}. A person confirms every finding.</span>
      {turns.map((t, i) => (
        <div className="g-ask-turn" key={i}>
          <p className="g-ask-q">{t.q}</p>
          <p className="g-ask-text">{t.a.text}</p>
          <span className="g-ask-src">{label(t.a)}</span>
        </div>))}
      <div className="g-ask-chips">
        {["How long will it take?", "What did you find?", "What if it is wrong?"].map((s) => <button key={s} type="button" onClick={() => send(s)} disabled={busy}>{s}</button>)}
      </div>
      <form className="g-ask-form" onSubmit={(e) => { e.preventDefault(); send(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} placeholder="Ask about your inspection" aria-label="Ask about your inspection" />
        <button type="submit" disabled={busy || !q.trim()}>{busy ? "…" : "Ask"}</button>
      </form>
      {err && <p className="g-ask-err" role="alert">{err}</p>}
    </section>
  );
}
