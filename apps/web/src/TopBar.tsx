import { useEffect, useRef } from "react";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import { ConnectionNotice } from "./mobilePolish";

/** The same top bar the customer app uses (round back button on the left, account icon on the right), so the reviewer desk feels like one product. */
export function TopBar({ title, onBack, right }: { title?: string; onBack?: () => void; right?: React.ReactNode }) {
  const { t } = useLanguage();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {   // the bar keeps its size; its edge and shadow fade in as the page scrolls
    const el = bar.current; if (!el) return;
    const update = () => { const y = window.scrollY || document.documentElement.scrollTop || 0; el.style.setProperty("--p", String(Math.min(1, Math.max(0, y / 48)))); };
    update(); window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  return (
    <header className="g-nav" ref={bar}><ConnectionNotice />
      <div className="g-navl">{onBack && <button className="g-back" onClick={onBack} aria-label={t("Back")}><Icon n="back" size={22} stroke={2.2} /></button>}</div>
      <b className="g-navt">{title}</b>
      <div className="g-navr">{right}</div>
    </header>
  );
}
