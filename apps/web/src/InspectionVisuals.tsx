import CarEmblem from "./CarEmblem";
import { ConnectionNotice } from "./mobilePolish";
import { useLanguage } from "./i18n";
import { Icon } from "./icons";

export function InspectionBrand({ small = false }: { small?: boolean }) {
  return <div className={`motor-brand ${small ? "small" : ""}`}><ConnectionNotice /><span className="ai-inspector-mark" role="img" aria-label="AI inspector"><CarEmblem /><span className="brand-ai-spark" aria-hidden="true"><Icon n="spark" size={11} /></span></span></div>;
}

export function JourneySteps({ current = 1 }: { current?: number }) {
  const { t } = useLanguage();
  return <ol className="motor-journey" aria-label="Inspection journey">{[t("Walk-around"), t("Your scans"), t("Review")].map((name, index) => <li key={name} className={index < current ? "done" : index === current ? "current" : ""} aria-current={index === current ? "step" : undefined}><span>{index < current ? <Icon n="check" size={13} stroke={2.6} /> : `0${index + 1}`}</span>{name}</li>)}</ol>;
}

export function InspectionCar({ src = "/images/inspection-hero-real.webp", own = false, compact = false, photo = false }: { src?: string; own?: boolean; compact?: boolean; photo?: boolean }) {
  const { t } = useLanguage();
  return <div className={`motor-car ${compact ? "compact" : ""} ${photo ? "photo" : ""}`}><img src={src} alt={own ? t("Your recorded car") : t("Illustrative car photograph")} /></div>;
}
