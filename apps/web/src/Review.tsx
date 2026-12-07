import { useEffect, useRef, useState } from "react";
import "./review.css";
import CaseView from "./CaseView";
import { InspectionBrand } from "./InspectionVisuals";
import { LanguageControl } from "./LanguageControl";
import { TopBar } from "./TopBar";
import { Icon } from "./icons";
import ReviewInsights from "./ReviewInsights";
import { reviewDetails, getShots, caseAudit, decide, reviewAttempt, reviewCases, reviewTasks, signedUrl, staffDemo, staffLogin, staffOpen, whoami } from "./api";


/** Staff console. Day 2 sign-in is a per-role bearer token (managed staff sign-in comes later). */
const sentAgo = (iso?: string | null) => { if (!iso) return ""; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? "Sent just now" : m < 60 ? `Sent ${m} min ago` : m < 1440 ? `Sent ${Math.round(m / 60)} h ago` : `Sent ${Math.round(m / 1440)} d ago`; };
const stateText = (st: string) => ({ DRAFT: "Not started", REVIEW_PENDING: "Needs your decision", DECIDED: "Decided", RESHOOT_REQUIRED: "Re-shoot requested", SURVEY_REQUIRED: "Surveyor needed" } as Record<string, string>)[st] ?? String(st).replace(/_/g, " ").toLowerCase().replace(/^./, (m) => m.toUpperCase());
const needsPerson = (c: { state: string; workflow?: string | null; confirmed_label?: string | null }) => !c.confirmed_label && /REVIEW|SURVEY|FRAUD|TECH/i.test(`${c.state} ${c.workflow ?? ""}`);   // waiting for a human: shown first; a recorded decision ends the wait

export default function Review() {
  const [token, setToken] = useState(() => { try { return sessionStorage.getItem("rvt") ?? ""; } catch { return ""; } });
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [who, setWho] = useState(() => { try { return sessionStorage.getItem("rvn") ?? ""; } catch { return ""; } });
  const [demo, setDemo] = useState<{ accounts: { email: string; name: string; role: string }[]; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { document.body.classList.add("rv-body"); return () => document.body.classList.remove("rv-body"); }, []);
  const [filter, setFilter] = useState<"need" | "done" | "all" | "stats" | "">("");
  const [details, setDetails] = useState<any>(null);
  const [showAccount, setShowAccount] = useState(false);   // the same Account page the customer has
  const [openDesk, setOpenDesk] = useState(false);   // demo: the desk opens without a password
  useEffect(() => { void staffDemo().then(setDemo); }, []);
  useEffect(() => {
    if (role || new URLSearchParams(window.location.search).get("login") === "1") return;   // /review?login=1 still shows the sign-in form
    void staffOpen(new URLSearchParams(window.location.search).get("role") ?? undefined).then((s) => {
      if (!s) return;   // not an open demo: normal sign-in
      setOpenDesk(true); setToken(s.token); setWho(s.name);
      try { sessionStorage.setItem("rvn", s.name); } catch { /* private mode */ }
      void load(s.token);
    });
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const [cases, setCases] = useState<any[]>([]);
  const [att, setAtt] = useState<any>(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [audit, setAudit] = useState<any>(null);
  const [tasks, setTasks] = useState<any[]>([]);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [label, setLabel] = useState("APPROVE_WITH_EXCLUSIONS");
  const [reason, setReason] = useState("");
  const [idOk, setIdOk] = useState(false);
  const [photosReviewed, setPhotosReviewed] = useState(false);
  const [dismiss, setDismiss] = useState(false);
  const [titles, setTitles] = useState<Record<string, string>>({});
  useEffect(() => { void getShots().then((c) => setTitles(Object.fromEntries(c.shots.map((x) => [x.code, x.title])))).catch(() => {}); }, []);

  const load = async (tok: string = token) => {
    setErr("");
    try {
      try { sessionStorage.setItem("rvt", tok); } catch { /* private mode */ }
      setRole((await whoami(tok)).role);
      setCases(await reviewCases(tok));
      setTasks(await reviewTasks(tok));
    } catch (e) { setErr((e as Error).message); setRole(""); }
  };
  const signIn = async (e0: string = email, p0: string = password) => {
    setErr(""); setBusy(true);
    try {
      const s = await staffLogin(e0, p0);
      setToken(s.token); setWho(s.name); setPassword("");
      try { sessionStorage.setItem("rvn", s.name); } catch { /* private mode */ }
      await load(s.token);
    } catch (e) { setErr((e as Error).message === "Wrong email or password" ? "Wrong email or password." : (e as Error).message); } finally { setBusy(false); }
  };
  const signOut = () => {
    setToken(""); setRole(""); setWho(""); setCases([]); setTasks([]); setAtt(null);
    try { sessionStorage.removeItem("rvt"); sessionStorage.removeItem("rvn"); } catch { /* private mode */ }
  };
  useEffect(() => { if (token) load(); /* eslint-disable-next-line */ }, []);
  // The queue refreshes by itself: a case a customer has just sent appears here within a few seconds, marked "New".
  const [fresh, setFresh] = useState<Record<string, boolean>>({});
  const seen = useRef<Record<string, string> | null>(null);
  useEffect(() => {
    if (!token || !role) return;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const rows = await reviewCases(token);
        const key = (c: any) => `${c.finalized_at ?? ""}|${c.state}`;
        if (seen.current) {
          const now: Record<string, boolean> = {};
          for (const c of rows) if (c.finalized_at && seen.current[c.case_id] !== key(c) && c.state === "REVIEW_PENDING") now[c.case_id] = true;
          if (Object.keys(now).length) setFresh((f) => ({ ...f, ...now }));
        }
        seen.current = Object.fromEntries(rows.map((c: any) => [c.case_id, key(c)]));
        setCases(rows);
      } catch { /* the next tick tries again */ }
    };
    if (!seen.current && cases.length) seen.current = Object.fromEntries(cases.map((c: any) => [c.case_id, `${c.finalized_at ?? ""}|${c.state}`]));
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line
  }, [token, role]);

  const open = async (id: string) => {
    setErr(""); setMsg("");
    try {
      const a = await reviewAttempt(token, id); setAtt(a);
      const playId = a.playback_media_id ?? a.recording_media_id;   // seekable remux if present, else the original
      setVideoUrl(playId ? (await signedUrl(token, playId)).url : "");
      setAudit(await caseAudit(token, a.case_id));
      setDetails(await reviewDetails(token, a.case_id).catch(() => null));
      const rec = a.decision?.recommendation;
      setLabel(rec ?? "APPROVE_WITH_EXCLUSIONS"); setReason(""); setIdOk(false); setPhotosReviewed(false); setDismiss(false);
    } catch (e) { setErr((e as Error).message); }
  };


  const submit = async () => {
    setErr(""); setMsg("");
    try {
      const r = await decide(token, att.attempt_id, { decision: label, reason, expected_revision: att.case_revision, identity_verified: idOk, dismiss_fraud_flag: dismiss, photo_findings_reviewed: photosReviewed });
      setMsg(`Recorded. Case is now ${r.state}.`);
      await open(att.attempt_id); setCases(await reviewCases(token));
    } catch (e) { setErr((e as Error).message); }
  };

  const waitingCount = cases.filter(needsPerson).length;
  const account = <button type="button" className="account-icon" aria-label="Account" onClick={() => { setShowAccount(true); window.scrollTo(0, 0); }}><Icon n="user" size={21} /></button>;
  if (showAccount) return (
    <div className="g-app"><main className="g-screen">
      <TopBar title="Account" onBack={() => setShowAccount(false)} />
      <div className="g-hero"><h1>Account</h1></div>
      <dl className="g-card g-rows">
        <div><dt>{role ? "Name" : "Status"}</dt><dd>{role ? (who || "Reviewer") : "Not signed in"}</dd></div>
        <div><dt>Role</dt><dd>{role === "fraud_desk" ? "Fraud desk" : role ? "Reviewer" : "None"}</dd></div>
        <div><dt>Waiting for a decision</dt><dd>{waitingCount}</dd></div>
      </dl>
      <div className="g-card g-setrows"><div><span>Language</span><LanguageControl /></div></div>
      <a className="g-btn ghost" href="/login" style={{ textDecoration: "none" }}>Open the customer app</a>
      {role && !openDesk && <button className="g-btn ghost danger" onClick={() => { setShowAccount(false); signOut(); }}>Sign out</button>}
      <p className="g-foot-note">AI inspector · demo</p>
    </main></div>
  );
  if (att && role) return (
    <main className="screen wide rv2 rv2-case">
      <CaseView account={account} vehicle={cases.find((c) => c.case_id === att.case_id)?.vehicle} plate={cases.find((c) => c.case_id === att.case_id)?.plate} att={att} audit={audit} details={details} role={role} token={token} videoUrl={videoUrl} titles={titles} label={label} setLabel={setLabel} reason={reason} setReason={setReason} idOk={idOk} setIdOk={setIdOk} photosReviewed={photosReviewed} setPhotosReviewed={setPhotosReviewed} dismiss={dismiss} setDismiss={setDismiss} msg={msg} err={err} onRefresh={() => { void open(att.attempt_id); void load(); }} onSubmit={submit} onBack={() => { setAtt(null); setMsg(""); setErr(""); }} />
    </main>
  );
  const waiting = cases.filter(needsPerson);
  const processed = cases.filter((c) => c.attempt_id && !needsPerson(c));   // the AI and/or a reviewer finished these
  const view = filter || (waiting.length ? "need" : processed.length ? "done" : "all");   // first look: only what needs a person
  const shown = [...cases].filter((c) => view === "all" || (view === "done" ? c.attempt_id && !needsPerson(c) : needsPerson(c))).sort((a, b) => Number(needsPerson(b)) - Number(needsPerson(a)) || String(b.finalized_at ?? "").localeCompare(String(a.finalized_at ?? "")));   // people-needed first, newest submission first
  const recChip = (c: any) => {
    const r = c.confirmed_label ?? c.recommendation;
    if (!r) return null;
    const tone = /^APPROVE$/.test(r) ? "ok" : r === "REJECT" ? "bad" : "warn";
    return <span className={`rq2-chip ${tone}`}>{c.confirmed_label ? "Reviewer: " : "AI: "}{String(r).replace(/_/g, " ").toLowerCase().replace(/^./, (m) => m.toUpperCase())}</span>;
  };
  return (
    <main className="screen wide rv2">
      <div className="motor-login-brand rv-top"><InspectionBrand />{account}</div>
      {!role ? (
        <section className="rv-signin" aria-label="Reviewer sign in">
          <h1>Reviewer sign in</h1>
          <p className="rv-lead">Cases the AI could not settle come here for a person to decide.</p>
          {demo && <div className="rv-demo" aria-label="Demo accounts">
            <span>Testing: sign in with one tap</span>
            {demo.accounts.map((a) => <button type="button" key={a.email} disabled={busy} onClick={() => void signIn(a.email, demo.password)}>
              <i aria-hidden>{a.name.slice(0, 1)}</i><div><b>{a.name}</b><em>{a.role === "fraud_desk" ? "Fraud desk" : "Reviewer"} · {a.email}</em></div><u aria-hidden>›</u></button>)}
          </div>}
          <form onSubmit={(e) => { e.preventDefault(); void signIn(); }}>
            <label>Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required /></label>
            <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
            <button className="rv-primary" type="submit" disabled={busy || !email || !password}>{busy ? "Signing in…" : "Sign in"}</button>
          </form>
          <details><summary>Use a staff token instead</summary>
            <div className="rv-token"><input type="password" placeholder="Staff token" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Staff token" /><button type="button" onClick={() => void load()}>Use token</button></div></details>
        </section>
      ) : (
        <header className="rq-head">
          <div><h1>Review queue</h1><p>{waiting.length ? `${waiting.length} ${waiting.length === 1 ? "case needs" : "cases need"} your decision` : "All caught up. Nothing is waiting."}</p></div>
          <div className="rq-tabs" role="tablist" aria-label="Show">
            <button role="tab" aria-selected={view === "need"} className={view === "need" ? "on" : ""} onClick={() => setFilter("need")}>Needs decision <i>{waiting.length}</i></button>
            <button role="tab" aria-selected={view === "done"} className={view === "done" ? "on" : ""} onClick={() => setFilter("done")}>Processed <i>{processed.length}</i></button>
            <button role="tab" aria-selected={view === "all"} className={view === "all" ? "on" : ""} onClick={() => setFilter("all")}>All cases <i>{cases.length}</i></button>
            <button role="tab" aria-selected={view === "stats"} className={view === "stats" ? "on" : ""} onClick={() => setFilter("stats")}>Analytics</button>
          </div>
        </header>
      )}
      {err && <p role="alert" className="error">{err}</p>}
      {role && view === "stats" && <ReviewInsights token={token} />}
      {role && view !== "stats" && <ul className="rq2-list" aria-label="Cases">
        {shown.map((c) => {
          const need = needsPerson(c);
          const body = <>
            <div className="rq2-top"><b>{c.vehicle ?? c.case_id}</b>{need && <i className="rq2-dot" aria-hidden />}</div>
            <div className="rq2-plate"><span className="plate">{c.plate ?? c.case_id}</span>{c.finalized_at && <small className="rq2-sent"> · {sentAgo(c.finalized_at)}</small>}{fresh[c.case_id] && <span className="rq2-new">New</span>}</div>
            <div className="rq2-meta"><em className={`rq2-state ${need ? "need" : ""}`}>{stateText(c.state)}</em>{recChip(c)}{c.inference_status === "fixture" && <span className="rq2-demo">Demo data</span>}{!c.attempt_id && <span>{c.record_issue ? "Evidence record needs technical recovery" : "No recording yet"}</span>}</div>
          </>;
          return c.attempt_id
            ? <li key={c.case_id} className={`rq2 ${need ? "need" : ""} ${att?.case_id === c.case_id ? "on" : ""}`}><button type="button" className="rq2-card" onClick={() => open(c.attempt_id)} aria-label={`Open ${c.vehicle ?? c.case_id}, ${c.plate ?? ""}`}>{body}<span className="rq2-go">{need ? "Review case" : "View"}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg></span></button></li>
            : <li key={c.case_id} className="rq2 idle"><div className="rq2-card">{body}</div></li>;
        })}
        {shown.length === 0 && <li className="rq2-empty">{view === "need" ? "Nothing needs a decision right now." : "No cases yet."}</li>}
      </ul>}
      {tasks.length > 0 && (
        <div className="decision"><strong>Surveyor tasks</strong>
          <ul className="small">{tasks.map((t) => <li key={t.task_id}>{t.case_id} · {t.status} · reasons {JSON.stringify(t.internal_reasons)}</li>)}</ul></div>)}
    </main>
  );
}
