import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ShotCfg } from "./api";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import { shotHindi } from "./shotHindi";

export default function ScanOverview({ shots }: { shots: ShotCfg[] }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const { language, t } = useLanguage();
  const dismiss = () => { setOpen(false); trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden"; close.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); setOpen(false); trigger.current?.focus(); }
      if (e.key === "Tab") {
        const buttons = Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", key);
    return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", key); };
  }, [open]);
  return <><button ref={trigger} className="scan-overview-trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><span className="scan-overview-icon"><Icon n="camera" size={23} /></span><span><b>{t("What you'll record")}</b><small>{shots.length} {t("guided views. Tap to see the list.")}</small></span><span className="as-arrow"><Icon n="back" size={17} /></span></button>{open && createPortal(<div className="scan-overview-backdrop" onClick={dismiss}><section ref={dialog} className="scan-overview-sheet" role="dialog" aria-modal="true" aria-labelledby="scan-overview-title" onClick={e => e.stopPropagation()}><header><div><h2 id="scan-overview-title">{t("What you'll record")}</h2><p>{shots.length} {t("views, guided one at a time.")}</p></div><button ref={close} onClick={dismiss} aria-label={t("Close scan list")}><Icon n="close" size={20} /></button></header><ul>{shots.map(shot => <li key={shot.code}><span aria-hidden="true"><Icon n="check" size={16} stroke={2.5} /></span>{language === "hi" ? shotHindi[shot.code]?.title ?? t(shot.title) : shot.title}</li>)}</ul><footer><p>{t("Each view has its own guidance. Review your recording before analyzing it.")}</p><button className="scan-overview-done" onClick={dismiss}>{t("Got it")}</button></footer></section></div>, document.body)}</>;
}
