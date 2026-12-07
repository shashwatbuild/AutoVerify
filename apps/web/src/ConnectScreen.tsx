import { useEffect, useState } from "react";
import confetti from "canvas-confetti";
import { useLanguage } from "./i18n";
import { Icon } from "./icons";
import { PROFILES } from "./teamProfiles";
import { getStatus, type CustomerCase, type SentScan } from "./api";
import "./connect-screen.css";

/** The celebration: five bursts of confetti from low on the screen. */
function celebrate() {
  const count = 200, defaults = { origin: { y: 0.7 } };
  const fire = (ratio: number, opts: confetti.Options) => void confetti({ ...defaults, ...opts, particleCount: Math.floor(count * ratio) });
  fire(0.25, { spread: 26, startVelocity: 55 });
  fire(0.2, { spread: 60 });
  fire(0.35, { spread: 100, decay: 0.91, scalar: 0.8 });
  fire(0.1, { spread: 120, startVelocity: 25, decay: 0.92, scalar: 1.2 });
  fire(0.1, { spread: 120, startVelocity: 45 });
}

function Avatar({ name, photo }: { name: string; photo: string }) {
  const [bad, setBad] = useState(false);   // a LinkedIn picture link can expire: fall back to initials, never a broken image
  return photo && !bad
    ? <img className="cn-photo" src={photo} alt={name} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
    : <span className="cn-photo cn-initials" aria-hidden="true">{initials(name)}</span>;
}

const initials = (name: string) => name.split(/\s+/).map(p => p[0]).slice(0, 2).join("").toUpperCase();

export type ScanSend = SentScan | "sending" | "failed";

/** Where the submitted scan stands: it follows the reviewer's decision while this screen is open. */
function ReviewStatus({ sent }: { sent: ScanSend }) {
  const { t } = useLanguage();
  const [info, setInfo] = useState<CustomerCase | null>(null);
  const ref = typeof sent === "string" ? null : sent, open = !info || info.state === "REVIEW_PENDING";
  useEffect(() => {
    if (!ref || !open) return;
    const read = () => { getStatus(ref.case_id, ref.token).then(setInfo).catch(() => {}); };
    read(); const id = window.setInterval(read, 4000); return () => window.clearInterval(id);
  }, [ref?.case_id, ref?.token, open]);
  const reshoot = info?.state === "RESHOOT_REQUIRED", rejected = info?.decision === "REJECT";
  const tone = sent === "failed" || rejected ? "bad" : reshoot || open ? "wait" : "ok";
  const title = sent === "failed" ? t("Could not send to the reviewer") : sent === "sending" ? t("Sending to the reviewer…")
    : open ? t("Sent to reviewer") : reshoot ? t("Retake requested") : rejected ? t("Not approved")
    : info?.decision === "APPROVE_WITH_EXCLUSIONS" ? t("Approved with exclusions") : info?.decision === "APPROVE" ? t("Approved") : t("Reviewed");
  const sub = sent === "failed" ? t("Go back and press Submit again.") : open ? t("Waiting for the reviewer's decision.") : info?.message;
  return <div className={"cn-status " + tone} role="status">
    <span className="cn-dot"><Icon n={tone === "ok" ? "check" : tone === "bad" ? "close" : "refresh"} size={18} stroke={2.6} /></span>
    <div><b>{title}</b>{sub && <small>{sub}</small>}{ref && <em>{ref.case_id}</em>}</div>
  </div>;
}

/** The last screen of the walk-through. */
export default function ConnectScreen({ onBack, sent }: { onBack: () => void; sent?: ScanSend | null }) {
  const { t } = useLanguage();
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;   // no confetti for people who ask for less motion
    const id = window.setTimeout(celebrate, 350); return () => { window.clearTimeout(id); confetti.reset(); };
  }, []);
  return <main className="cn">
    <button className="cn-back" onClick={onBack} aria-label={t("Back")}><Icon n="back" size={20} /></button>
    {sent && <ReviewStatus sent={sent} />}
    <header className="cn-head"><h1>{t("Under the hood")}</h1><p>{t("Get to know the four minds behind the code. Say hello on LinkedIn.")}</p></header>
    <ul className="cn-grid">{PROFILES.map(p => <li key={p.name} className="cn-card">
      <Avatar name={p.name} photo={p.photo} />
      <b>{p.name}</b>
      {p.expertise && <span className="cn-exp">{p.expertise}</span>}
      {p.linkedin && <a className="cn-link" href={p.linkedin} target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M4.98 3.5a2.5 2.5 0 11-.02 5 2.5 2.5 0 01.02-5zM3 9.75h4v11H3v-11zm6.5 0h3.8v1.5h.06c.53-1 1.82-2.06 3.75-2.06 4 0 4.74 2.63 4.74 6.05v5.51h-4v-4.9c0-1.17-.02-2.67-1.63-2.67-1.63 0-1.88 1.27-1.88 2.59v4.98h-4v-11z" /></svg>LinkedIn</a>}
    </li>)}</ul>
  </main>;
}
