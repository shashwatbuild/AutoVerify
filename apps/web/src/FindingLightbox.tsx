import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";

/** Native modal keeps focus in the enlarged evidence and restores it on close. */
export default function FindingLightbox({ children, title, onClose }: { children: ReactNode; title: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useLanguage();
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={ref} className="dr-lightbox" aria-label={title} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <header><b>{title}</b><button type="button" autoFocus aria-label={t("Close")} onClick={onClose}><Icon n="close" size={24} /></button></header>
    {children}
  </dialog>;
}
