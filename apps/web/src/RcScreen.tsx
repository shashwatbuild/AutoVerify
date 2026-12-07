import { useEffect, useRef, useState } from "react";
import { readRc, type RcResult } from "./api";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import "./rc.css";

/** Longest side 1600 px, JPEG: keeps the upload small on a phone connection. */
export async function compressImage(file: Blob, maxSide = 1600): Promise<Blob> {
  let bitmap: ImageBitmap | null = null;
  try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions); } catch { /* older browsers: fall back below */ }
  const source: CanvasImageSource | null = bitmap ?? await new Promise<HTMLImageElement | null>(resolve => { const url = URL.createObjectURL(file), im = new Image(); im.onload = () => resolve(im); im.onerror = () => resolve(null); im.src = url; });
  if (!source) throw new Error("That doesn't look like a photo.");
  const w = (source as ImageBitmap).width || (source as HTMLImageElement).naturalWidth, h = (source as ImageBitmap).height || (source as HTMLImageElement).naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(w, h)), canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  bitmap?.close?.();
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error("That doesn't look like a photo."))), "image/jpeg", 0.85));
}

type Slot = { blob: Blob; url: string } | null;
const READ_ROWS: [string, (r: RcResult) => boolean][] = [
  ["Registration number", r => !!r.fields.registration_no?.value],
  ["Chassis number", r => !!r.fields.chassis_no?.value],
  ["Make and model", r => !!r.fields.maker?.value || !!r.fields.model?.value],
];

function PhotoSlot({ title, required, slot, onPick, onClear, disabled }: { title: string; required?: boolean; slot: Slot; onPick: (f: File) => void; onClear: () => void; disabled?: boolean }) {
  const { t } = useLanguage();
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); };
  return <section className={`rc-slot ${slot ? "has" : ""}`} aria-label={title}>
    <div className="rc-slot-head"><b>{title}</b><em>{required ? t("Required") : t("Recommended")}</em></div>
    {slot
      ? <div className="rc-thumb"><img src={slot.url} alt={title} /><button type="button" className="rc-retake" disabled={disabled} onClick={onClear}><Icon n="refresh" size={15} />{t("Retake")}</button></div>
      : <div className="rc-pick">
          <label className="g-btn rc-take"><Icon n="camera" size={20} />{t("Take photo")}<input type="file" accept="image/*" capture="environment" onChange={pick} disabled={disabled} /></label>
          <label className="rc-gallery">{t("Choose from gallery")}<input type="file" accept="image/*" onChange={pick} disabled={disabled} /></label>
        </div>}
  </section>;
}

export default function RcScreen({ caseId, token, onRead, onSkip }: { caseId: string; token: string; onRead: (r: RcResult) => void; onSkip?: () => void }) {
  const { t } = useLanguage();
  const [front, setFront] = useState<Slot>(null);
  const [state, setState] = useState<"pick" | "reading">("pick"), [err, setErr] = useState(""), [result, setResult] = useState<RcResult | null>(null), [shown, setShown] = useState(0);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach(u => URL.revokeObjectURL(u)), []);
  const take = async (f: File, set: (s: Slot) => void) => {
    setErr("");
    try { const blob = await compressImage(f), url = URL.createObjectURL(blob); urls.current.push(url); set({ blob, url }); }
    catch (e) { setErr((e as Error).message); }
  };
  const read = async () => {
    if (!front) return;
    setErr(""); setResult(null); setShown(0); setState("reading");
    try {
      const r = await readRc(caseId, token, front.blob, null);
      setResult(r);
      for (let i = 1; i <= READ_ROWS.length; i++) { await new Promise(res => setTimeout(res, 420)); setShown(i); }   // the rows tick in one by one
      await new Promise(res => setTimeout(res, 600));
      onRead(r);
    } catch (e) { setErr((e as Error).message); setState("pick"); }
  };
  if (state === "reading") return <div className="rc-reading" role="status" aria-live="polite">
    <div className="g-hero"><h1>{t("Reading your RC")}</h1><p className="g-sub">{t("This takes a few seconds. You can check and fix everything next.")}</p></div>
    <ul className="rc-rows">{READ_ROWS.map(([label, found], i) => {
      const done = i < shown, ok = done && result ? found(result) : false;
      return <li key={label} className={done ? (ok ? "ok" : "miss") : "wait"}><span className="rc-tick">{done ? <Icon n={ok ? "check" : "info"} size={15} stroke={3} /> : <i className="rc-spin" />}</span><b>{t(label)}</b><em>{done ? (ok ? t("Found") : t("Please check")) : t("Reading…")}</em></li>;
    })}</ul>
  </div>;
  return <div className="rc-screen">
    <div className="g-hero"><h1>{t("Photo of your RC")}</h1><p className="g-sub">{t("Registration Certificate. We read the details so you don't have to type them.")}</p></div>
    <div className="rc-guide" aria-hidden="true">
      <svg viewBox="0 0 120 76" width="120" height="76"><rect x="6" y="8" width="108" height="60" rx="7" fill="#eef3ff" stroke="#9db2ee" strokeWidth="2" /><rect x="16" y="20" width="44" height="6" rx="3" fill="#b7c6f2" /><rect x="16" y="32" width="72" height="5" rx="2.5" fill="#cfd9f6" /><rect x="16" y="43" width="60" height="5" rx="2.5" fill="#cfd9f6" /><path d="M6 20V8h12M114 20V8h-12M6 56v12h12M114 56v12h-12" fill="none" stroke="#3a63f0" strokeWidth="3" strokeLinecap="round" /></svg>
      <ul><li>{t("Only one photo is needed: the main side with your details")}</li><li>{t("Hold it flat and fill the frame")}</li><li>{t("No glare or shadow on the card")}</li><li>{t("A plastic smart card, a paper RC, or a screenshot of your RC from mParivahan or DigiLocker works")}</li></ul>
    </div>
    <PhotoSlot title={t("Main side of the RC")} required slot={front} onPick={f => take(f, setFront)} onClear={() => setFront(null)} />
    {err && <p className="g-err" role="alert">{err}</p>}
    <div className="g-foot"><button className="g-btn" disabled={!front} onClick={read}>{t("Read my RC")}</button>
      {onSkip && <button className="g-btn ghost" onClick={onSkip}>{t("Skip RC (demo)")}</button>}</div>
  </div>;
}
