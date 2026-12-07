import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";

type Match = { found: boolean; name?: string; vehicle?: string; plate?: string } | null;
type Props = { mobile: string; otp: string; setOtp: (v: string) => void; demoOtp: string; err: string; busy: boolean; match: Match; onVerify: (v: string) => void; onResend: () => void; onChangeNumber: () => void };

/** The code screen: six boxes backed by ONE real input (so paste, SMS autofill and backspace behave), a resend timer, and a demo shortcut. */
export default function OtpScreen({ mobile, otp, setOtp, demoOtp, err, busy, match, onVerify, onResend, onChangeNumber }: Props) {
  const { t } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(true);
  const [shake, setShake] = useState(0);
  const [wait, setWait] = useState(30);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { if (wait <= 0) return; const id = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(id); }, [wait]);
  useEffect(() => { if (err) { setShake((n) => n + 1); input.current?.focus(); } }, [err]);
  const change = (raw: string) => { const v = raw.replace(/\D/g, "").slice(0, 6); setOtp(v); if (v.length === 6) onVerify(v); };
  const active = Math.min(otp.length, 5);
  const digits = mobile.replace(/\D/g, "");
  const shown = digits.length === 10 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : mobile;
  return (
    <>
      <div className="g-hero"><h1>{t("Enter your code")}</h1>
        <p className="g-sub">{t("We sent a 6-digit code to +91")} <b className="otp-num">{shown}</b>. <button type="button" className="otp-change" onClick={onChangeNumber}>{t("Change")}</button></p></div>
      {match?.found && <div className="otp-who" aria-label={t("Signing in for")}><span className="otp-av" aria-hidden>{(match.name ?? "?").slice(0, 1)}</span><div><b>{match.name}</b><em>{match.vehicle}</em></div><span className="pn">{match.plate}</span></div>}
      <div className={`otp-boxes ${err ? "bad" : ""}`} key={shake} onClick={() => input.current?.focus()} role="group" aria-label={t("6-digit code")}>
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className={`otp-box ${otp[i] ? "full" : ""} ${focused && i === active && otp.length < 6 ? "on" : ""}`} aria-hidden>{otp[i] ?? ""}</span>
        ))}
        <input ref={input} className="otp-real" inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={6} value={otp} aria-label={t("Enter your code")} disabled={busy}
          onChange={(e) => change(e.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
      </div>
      {err && <p className="g-err otp-err" role="alert">{err}</p>}
      {demoOtp && <button type="button" className="otp-demo" onClick={() => change(demoOtp)}><Icon n="shield" size={16} /><span>{t("Demo mode. Your code is")} <b>{demoOtp}</b></span><u>{t("Tap to fill")}</u></button>}
      <div className="g-foot">
        <button className="g-btn" disabled={otp.length < 6 || busy} onClick={() => onVerify(otp)}>{busy ? t("Checking…") : t("Verify and continue")}</button>
        {wait > 0 ? <p className="otp-wait">{t("Send a new code in")} 0:{String(wait).padStart(2, "0")}</p>
          : <button className="g-link" onClick={() => { setWait(30); setOtp(""); onResend(); }}>{t("Send a new code")}</button>}
      </div>
    </>
  );
}
