import { createPortal } from "react-dom";
import CarEmblem from "./CarEmblem";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";

/** Full-screen "Verified" moment: the app emblem draws itself inside a closing ring, a tick pops, then the next page opens (styles: .otp-ok). */
export default function VerifiedOverlay() {
  const { t } = useLanguage();
  return createPortal(
    <div className="otp-ok" role="status" aria-live="polite">
      <div className="otp-ok-mark">
        <svg className="otp-ok-ring" viewBox="0 0 140 140" aria-hidden><circle className="otp-ok-ring-bg" cx="70" cy="70" r="62" /><circle className="otp-ok-ring-fg" cx="70" cy="70" r="62" /></svg>
        <span className="otp-ok-car"><CarEmblem /></span>
        <i className="otp-ok-tick" aria-hidden><Icon n="check" size={20} stroke={3.2} /></i>
      </div>
      <b>{t("Verified")}</b><span>{t("Opening your car…")}</span>
    </div>, document.body);
}
