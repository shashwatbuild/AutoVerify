import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";

export function LanguageControl() {
  const { language, setLanguage, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const openState = useRef(open); openState.current = open;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dismiss = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape" && openState.current) { e.preventDefault(); e.stopImmediatePropagation(); setOpen(false); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", dismiss); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, []);
  return <div className="language-control" ref={root}><button ref={trigger} className="language-trigger" aria-label={t("Language")} aria-expanded={open} onClick={() => setOpen(!open)}><span aria-hidden>अ</span>{language === "hi" ? "हिन्दी" : "English"}<span className={open ? "language-chevron open" : "language-chevron"}><Icon n="back" size={13} /></span></button>{open && <div className="language-panel" role="group" aria-label={t("Language")}><p>{t("App text and voice")}</p>{(["en", "hi"] as const).map(value => <button key={value} lang={value} aria-pressed={language === value} onClick={() => { setLanguage(value); setOpen(false); trigger.current?.focus(); }}><span>{value === "en" ? "English" : "हिन्दी"}</span>{language === value && <Icon n="check" size={16} />}</button>)}</div>}</div>;
}

export type AccountSwitch = { label: string; hint?: string; href: string };
/** Account icon + sheet. Customer details (car, mobile) show only when given; `switchTo` jumps between the customer app and the reviewer desk. */
export function AccountPopover({ vehicle, mobile, who, switchTo, onSignOut }: { vehicle?: string; mobile?: string; who?: { name: string; role: string }; switchTo?: AccountSwitch; onSignOut?: () => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const { t } = useLanguage();
  useEffect(() => {
    if (!open) return;
    sheet.current?.focus();   // focus the sheet itself, so no button shows a focus ring until someone presses Tab
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !sheet.current?.querySelector(".language-panel")) { setOpen(false); trigger.current?.focus(); }
      if (event.key === "Tab") {
        const items = Array.from(sheet.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", key); return () => document.removeEventListener("keydown", key);
  }, [open]);
  const dismiss = () => { setOpen(false); trigger.current?.focus(); };
  return <><button ref={trigger} className="account-icon" aria-label={t("Account")} onClick={() => setOpen(true)}><Icon n="user" size={21} /></button>{open && createPortal(<div className="account-backdrop" onClick={dismiss}><section ref={sheet} tabIndex={-1} className="account-sheet" role="dialog" aria-modal="true" aria-labelledby="account-heading" onClick={e => e.stopPropagation()}><header><h2 id="account-heading">{t("Account")}</h2><button ref={close} aria-label={t("Close account")} onClick={dismiss}><Icon n="close" size={20} /></button></header>{(vehicle !== undefined || mobile !== undefined) && <dl><div><dt>{t("Car")}</dt><dd>{t(vehicle || "Your car")}</dd></div><div><dt>{t("Mobile")}</dt><dd>{mobile || t("Not linked to a policy")}</dd></div></dl>}{who && <dl><div><dt>{t("Signed in")}</dt><dd>{who.name}</dd></div><div><dt>{t("Role")}</dt><dd>{who.role}</dd></div></dl>}<div className="account-language"><span>{t("Language")}</span><LanguageControl /></div>{switchTo && <a className="account-switch" href={switchTo.href}><span><b>{switchTo.label}</b>{switchTo.hint && <em>{switchTo.hint}</em>}</span><Icon n="arrow" size={18} /></a>}{onSignOut && <button type="button" className="account-signout" onClick={() => { dismiss(); onSignOut(); }}>{t("Sign out")}</button>}{(vehicle !== undefined || mobile !== undefined) && <p>{t("Only video is recorded. Audio is always off.")}</p>}</section></div>, document.body)}</>;
}
/** Same top bar as every other page: back arrow on the left, language on the right (no step label, no account button). */
export function InspectionHeader({ onBack }: { vehicle?: string; mobile?: string; stage?: string; onBack?: () => void }) {
  const { t } = useLanguage();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = bar.current; if (!el) return;
    const update = () => { const y = window.scrollY || document.documentElement.scrollTop || 0; el.style.setProperty("--p", String(Math.min(1, Math.max(0, y / 48)))); };
    update(); window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  return <header className="g-nav" ref={bar}><div className="g-navl">{onBack && <button className="g-back" onClick={onBack} aria-label={t("Back")}><Icon n="back" size={22} stroke={2.2} /></button>}</div><b className="g-navt" /><div className="g-navr"><LanguageControl /></div></header>;
}
