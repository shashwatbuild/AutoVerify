import { useMemo, useState } from "react";
import type { DeclarePayload, RcField, RcResult } from "./api";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import "./rc.css";

const PLATE = /^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{3,4}$/, BH = /^\d{2}BH\d{4}[A-Z]{1,2}$/, VIN6 = /^[A-HJ-NPR-Z0-9]{6}$/;
const CONF_OK = 0.75;
const norm = (s: string) => s.replace(/[\s\-.]+/g, "").toUpperCase();
const spaced = (n: string) => { const m = n.match(/^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{3,4})$/) ?? n.match(/^(\d{2})(BH)(\d{4})([A-Z]{1,2})$/); return m ? m.slice(1).join(" ") : n; };
const FUELS = ["Petrol", "Diesel", "CNG", "Electric", "Hybrid"];

type Key = "make" | "model" | "plate" | "chassis" | "fuel" | "colour" | "year";
const SOURCE: Record<Key, (r: RcResult | null) => RcField<string | number> | undefined> = {
  make: r => r?.fields.maker, model: r => r?.fields.model, plate: r => r?.fields.registration_no, chassis: r => r?.fields.chassis_no,
  fuel: r => r?.fields.fuel, colour: r => r?.fields.colour, year: r => r?.fields.year,
};

/** "Is this your car?": what the RC said, every field editable. Missing or unsure fields are highlighted and must be checked. */
export default function RcConfirm({ rc, busy, err, onConfirm, onRetake, onModel }: { rc: RcResult | null; busy: boolean; err: string; onConfirm: (p: DeclarePayload) => void; onRetake: () => void; onModel?: (make: string, model: string) => void }) {
  const { t } = useLanguage();
  const original = useMemo(() => {
    const v = (k: Key) => { const f = SOURCE[k](rc); return f?.value == null ? "" : String(f.value); };
    return { make: v("make"), model: v("model"), plate: v("plate") ? spaced(norm(v("plate"))) : "", chassis: (rc?.chassis_last6 ?? "").toUpperCase(), fuel: v("fuel"), colour: v("colour"), year: v("year") } as Record<Key, string>;
  }, [rc]);
  const [vals, setVals] = useState<Record<Key, string>>(original);
  const flagged = (k: Key) => { const f = SOURCE[k](rc), c = k === "chassis" ? rc?.fields.chassis_no : f; return !original[k] || (c?.confidence ?? 0) < CONF_OK; };
  const set = (k: Key, v: string) => { setVals(o => { const n = { ...o, [k]: v }; if (k === "make" || k === "model") onModel?.(n.make, n.model); return n; }); };
  const plate = norm(vals.plate), chassis = vals.chassis.trim().toUpperCase(), year = vals.year.trim() ? Number(vals.year) : null;
  const bad: Partial<Record<Key, string>> = {};
  if (!vals.make.trim()) bad.make = "Required"; if (!vals.model.trim()) bad.model = "Required";
  if (!(PLATE.test(plate) || BH.test(plate))) bad.plate = "Check the registration number";
  if (!VIN6.test(chassis)) bad.chassis = "Enter the last 6 characters";
  (["fuel", "colour", "year"] as Key[]).forEach(k => { if (flagged(k) && !vals[k].trim()) bad[k] = "Please check"; });
  if (year !== null && !(Number.isInteger(year) && year >= 1980 && year <= new Date().getFullYear() + 1)) bad.year = "Enter a valid year";
  const ok = Object.keys(bad).length === 0;
  const submit = () => {
    if (!ok || busy) return;
    const edited = (Object.keys(vals) as Key[]).filter(k => norm(vals[k]) !== norm(original[k]));
    const full = rc?.fields.chassis_no?.full && rc.fields.chassis_no.value && chassis === original.chassis ? String(rc.fields.chassis_no.value) : null;
    onConfirm({ plate, chassis_last6: chassis, chassis_full: full, make: vals.make.trim(), model: vals.model.trim(), colour: vals.colour.trim() || null, fuel: vals.fuel.trim() || null, year, edited });
  };
  const input = (k: Key, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => {
    const flag = flagged(k), invalid = !!bad[k];
    return <label className={`rc-field ${flag ? "flag" : ""} ${invalid && flag ? "invalid" : ""}`}>
      <span>{t(label)}{flag && <em><Icon n="info" size={12} />{t(original[k] ? "Please check" : "Not read")}</em>}</span>
      <input value={vals[k]} onChange={e => set(k, e.target.value)} aria-invalid={invalid} {...extra} />
      {invalid && (flag || vals[k]) && <small role="alert">{t(bad[k]!)}</small>}
    </label>;
  };
  return <div className="rc-confirm">
    <div className="rc-fields">
      {input("make", "Make", { autoComplete: "off" })}
      {input("model", "Model", { autoComplete: "off" })}
      {input("plate", "Registration number", { autoCapitalize: "characters", autoComplete: "off", className: "rc-plate" })}
      {input("chassis", "Chassis number (last 6)", { autoCapitalize: "characters", autoComplete: "off", maxLength: 6, inputMode: "text" })}
      {rc?.chassis_masked && <p className="rc-note"><Icon n="info" size={14} />{t("Your RC hides most of the chassis number. We only need the last 6.")}</p>}
      <label className={`rc-field ${flagged("fuel") ? "flag" : ""} ${bad.fuel ? "invalid" : ""}`}><span>{t("Fuel")}{flagged("fuel") && <em><Icon n="info" size={12} />{t(original.fuel ? "Please check" : "Not read")}</em>}</span>
        <select value={vals.fuel} onChange={e => set("fuel", e.target.value)}><option value="">{t("Choose")}</option>{[...new Set([...(original.fuel && !FUELS.includes(original.fuel) ? [original.fuel] : []), ...FUELS])].map(f => <option key={f} value={f}>{t(f)}</option>)}</select></label>
      {input("colour", "Colour", { autoComplete: "off" })}
      {input("year", "Year of registration", { inputMode: "numeric", maxLength: 4 })}
    </div>
    {err && <p className="g-err" role="alert">{err}</p>}
    <div className="g-foot"><button className="g-btn" disabled={!ok || busy} onClick={submit}>{busy ? t("Saving…") : t("Yes, this is my car")}</button>
      <button className="g-btn ghost" disabled={busy} onClick={onRetake}>{t("Retake RC photo")}</button></div>
  </div>;
}
