import { useState } from "react";
import { Icon } from "./icons";
import "./pb.css";

/** The guided video inspection: a checklist, a "we're almost set" screen, nine recording steps, and a review. Our own screens. */
export type Lang = "en" | "hi";
export type PbStep = { id: string; shots: string[]; guide?: "chassis" | "frame"; walk?: boolean };
export const WALK_ORDER = ["FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45"];
export const PB_STEPS: PbStep[] = [
  { id: "ws_in", shots: [] },
  { id: "rc", shots: [] },
  { id: "policy", shots: [] },
  { id: "odo", shots: ["ODOMETER"] },
  { id: "chassis", shots: ["CHASSIS_NUMBER"], guide: "chassis" },
  { id: "engine", shots: ["ENGINE_BAY"] },
  { id: "ws_out", shots: ["ROOF_AND_GLASS"] },
  { id: "front", shots: ["FRONT"], guide: "frame" },
  { id: "walk", shots: WALK_ORDER, guide: "frame", walk: true },
];

type Txt = { t: string; s: string };
const STEP_TXT: Record<Lang, Record<string, Txt>> = {
  en: {
    ws_in: { t: "Record the front windshield from inside", s: "Move the camera left to right, top to bottom to record the entire windshield" },
    rc: { t: "Record the front & back of the car's RC", s: "Make sure you can read the RC details in the video" },
    policy: { t: "Record all pages of the previous year policy", s: "Make sure you can read the policy details in the video" },
    odo: { t: "Start the engine & record the total kilometres on the odometer", s: "Don't record the trip meter reading" },
    chassis: { t: "Record the chassis number on the car body (not on a sticker)", s: "It is usually on the driver's side door or under the driver's seat" },
    engine: { t: "Record the engine compartment under the front bonnet", s: "" },
    ws_out: { t: "Close the bonnet & record the front windshield from outside", s: "Move left to right, top to bottom to record the full windshield" },
    front: { t: "Record the front view of the car with the number plate", s: "Make sure the number plate is clearly visible" },
    walk: { t: "Slowly move around the car to record it from all sides (360-degree view)", s: "Record without any breaks & keep the car in focus at all times" },
  },
  hi: {
    ws_in: { t: "सामने की विंडशील्ड को अंदर से रिकॉर्ड करें", s: "पूरी विंडशील्ड रिकॉर्ड करने के लिए कैमरा बाएँ से दाएँ, ऊपर से नीचे घुमाएँ" },
    rc: { t: "कार की RC का आगे और पीछे का हिस्सा रिकॉर्ड करें", s: "सुनिश्चित करें कि वीडियो में RC की जानकारी पढ़ी जा सके" },
    policy: { t: "पिछले साल की पॉलिसी के सभी पेज रिकॉर्ड करें", s: "सुनिश्चित करें कि पॉलिसी की जानकारी वीडियो में पढ़ी जा सके" },
    odo: { t: "इंजन चालू करें और ओडोमीटर पर कुल किलोमीटर रिकॉर्ड करें", s: "ट्रिप मीटर की रीडिंग रिकॉर्ड न करें" },
    chassis: { t: "कार की बॉडी पर लिखा चेसिस नंबर रिकॉर्ड करें (स्टिकर पर नहीं)", s: "यह आमतौर पर ड्राइवर की तरफ के दरवाज़े पर या ड्राइवर सीट के नीचे होता है" },
    engine: { t: "फ्रंट बोनट के नीचे इंजन कम्पार्टमेंट रिकॉर्ड करें", s: "" },
    ws_out: { t: "बोनट बंद करें और सामने की विंडशील्ड को बाहर से रिकॉर्ड करें", s: "पूरी विंडशील्ड के लिए बाएँ से दाएँ, ऊपर से नीचे घुमाएँ" },
    front: { t: "नंबर प्लेट के साथ कार का सामने का हिस्सा रिकॉर्ड करें", s: "सुनिश्चित करें कि नंबर प्लेट साफ़ दिख रही हो" },
    walk: { t: "कार के चारों ओर धीरे-धीरे घूमकर हर तरफ से रिकॉर्ड करें (360 डिग्री व्यू)", s: "बिना रुके रिकॉर्ड करें और कार को हमेशा फ़ोकस में रखें" },
  },
};
const UI: Record<Lang, Record<string, string>> = {
  en: {
    before: "Before starting, confirm that you have completed these steps",
    c1: "I have a physical copy of the car's RC & previous year's policy in hand.",
    c2: "I know where to find the chassis number on the car.", help: "Help me find it",
    c3: "My car is standing in clear sunlight. It is not under a tree or inside a garage, repair workshop, basement or parking lot.",
    c4: "My car's windshield & windows are clean.",
    consent: "This is my car, or I have the owner's OK. I'm fine with AI helping to check the video. It stays private and is used only for this car check.",
    demo: "View demo", start: "Start inspection", almost: "We're almost set!",
    r1: "Open the car's front bonnet.", r2: "Close (roll up) all the windows.", r3: "Sit on the driver's seat.", rec: "Start recording",
    review: "Review your video before submitting", reviewSub: "Make sure all the parts of your car are clearly recorded", retake: "Retake video", submit: "Submit",
    rotate: "Turn your phone sideways for the best view", pick: "Pick up where I left off",
    helpT: "Where to find the chassis number", helpA: "On the driver's or passenger's door frame", helpB: "Under the bonnet, stamped on the body",
    demoT: "What we'll record", close: "Close", reshoot: "We only need these again",
  },
  hi: {
    before: "शुरू करने से पहले, पुष्टि करें कि आपने ये चरण पूरे कर लिए हैं",
    c1: "मेरे पास कार की RC और पिछले साल की पॉलिसी की हार्ड कॉपी है।",
    c2: "मुझे पता है कि कार पर चेसिस नंबर कहाँ मिलेगा।", help: "मदद चाहिए",
    c3: "मेरी कार साफ़ धूप में खड़ी है। वह पेड़ के नीचे या गैराज, वर्कशॉप, बेसमेंट या पार्किंग में नहीं है।",
    c4: "मेरी कार की विंडशील्ड और खिड़कियाँ साफ़ हैं।",
    consent: "यह मेरी कार है, या मुझे मालिक की अनुमति है। वीडियो जाँचने में AI की मदद ठीक है। यह निजी रहता है और सिर्फ़ इस कार जाँच के लिए इस्तेमाल होता है।",
    demo: "डेमो देखें", start: "इंस्पेक्शन शुरू करें", almost: "हम लगभग तैयार हैं!",
    r1: "कार का आगे का बोनट खोलें।", r2: "सभी खिड़कियाँ बंद (ऊपर) करें।", r3: "ड्राइवर की सीट पर बैठें।", rec: "रिकॉर्डिंग शुरू करें",
    review: "सबमिट करने से पहले अपना वीडियो देखें", reviewSub: "सुनिश्चित करें कि आपकी कार के सभी हिस्से साफ़ रिकॉर्ड हुए हैं", retake: "वीडियो दोबारा बनाएँ", submit: "सबमिट करें",
    rotate: "बेहतर व्यू के लिए फ़ोन को आड़ा करें", pick: "जहाँ छोड़ा था वहीं से शुरू करें",
    helpT: "चेसिस नंबर कहाँ मिलेगा", helpA: "ड्राइवर या पैसेंजर की तरफ के दरवाज़े के फ्रेम पर", helpB: "बोनट के नीचे, बॉडी पर खुदा हुआ",
    demoT: "हम क्या रिकॉर्ड करेंगे", close: "बंद करें", reshoot: "हमें बस ये दोबारा चाहिए",
  },
};
export const stepText = (lang: Lang, id: string) => STEP_TXT[lang][id];
export const ui = (lang: Lang, k: string) => UI[lang][k] ?? k;
export const speak = (text: string, lang: Lang) => {
  try {
    const u = new SpeechSynthesisUtterance(text); u.lang = lang === "hi" ? "hi-IN" : "en-IN"; u.rate = 0.95;
    window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
  } catch { /* voice is optional */ }
};

function Sheet({ title, onClose, lang, children }: { title: string; onClose: () => void; lang: Lang; children: React.ReactNode }) {
  return (
    <div className="pb-sheetback" onClick={onClose}>
      <div className="pb-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="pb-grab" /><h3>{title}</h3>{children}
        <button className="pb-btn ghost" onClick={onClose}>{ui(lang, "close")}</button>
      </div>
    </div>
  );
}

export function Checklist(p: {
  lang: Lang; setLang: (l: Lang) => void; checks: boolean[]; toggle: (i: number) => void; consent: boolean; setConsent: (b: boolean) => void;
  onStart: () => void; vehicle: string; plate: string; draft: boolean; onResume: () => void; dev?: React.ReactNode; onBack?: () => void;
}) {
  const [sheet, setSheet] = useState<"help" | "demo" | null>(null);
  const L = p.lang, all = p.checks.every(Boolean) && p.consent;
  const items = [["c1", false], ["c2", true], ["c3", false], ["c4", false]] as const;
  return (
    <div className="pb-app"><main className="pb-light">
      <header className="pb-head">
        {p.onBack ? <button className="pb-iconbtn" onClick={p.onBack} aria-label="Back"><Icon n="back" /></button> : <span />}
        <select className="pb-lang" value={L} onChange={(e) => p.setLang(e.target.value as Lang)} aria-label="Language"><option value="en">English</option><option value="hi">हिन्दी</option></select>
      </header>
      <div className="pb-car"><small>{p.vehicle}</small><b>{p.plate}</b></div>
      <h1>{ui(L, "before")}</h1>
      <ul className="pb-checks">
        {items.map(([k, help], i) => (
          <li key={k} className={p.checks[i] ? "on" : ""}>
            <label><input type="checkbox" checked={p.checks[i]} onChange={() => p.toggle(i)} /><span className="pb-box"><Icon n="check" size={14} stroke={3} /></span>
              <span>{ui(L, k)}{help && <button type="button" className="pb-link" onClick={(e) => { e.preventDefault(); setSheet("help"); }}>{ui(L, "help")} ›</button>}</span></label>
          </li>
        ))}
        <li className={p.consent ? "on" : ""}><label><input type="checkbox" checked={p.consent} onChange={(e) => p.setConsent(e.target.checked)} /><span className="pb-box"><Icon n="check" size={14} stroke={3} /></span><span className="pb-small">{ui(L, "consent")}</span></label></li>
      </ul>
      {p.dev}
      <div className="pb-actions">
        {p.draft && <button className="pb-link center" onClick={p.onResume}>{ui(L, "pick")}</button>}
        <button className="pb-link center strong" onClick={() => setSheet("demo")}>{ui(L, "demo")}</button>
        <button className="pb-btn" disabled={!all} onClick={p.onStart}>{ui(L, "start")}</button>
      </div>
      {sheet === "help" && (
        <Sheet title={ui(L, "helpT")} onClose={() => setSheet(null)} lang={L}>
          <div className="pb-help">
            <figure><svg viewBox="0 0 120 70" aria-hidden><rect x="14" y="10" width="92" height="52" rx="6" /><rect x="26" y="22" width="68" height="24" rx="3" className="plate" /><text x="60" y="38" textAnchor="middle">MBHEW…</text></svg><figcaption>{ui(L, "helpA")}</figcaption></figure>
            <figure><svg viewBox="0 0 120 70" aria-hidden><path d="M10 54 L36 14 H84 L110 54 Z" /><rect x="34" y="30" width="52" height="10" rx="2" className="plate" /><text x="60" y="38" textAnchor="middle">MBHEW…</text></svg><figcaption>{ui(L, "helpB")}</figcaption></figure>
          </div>
        </Sheet>
      )}
      {sheet === "demo" && (
        <Sheet title={ui(L, "demoT")} onClose={() => setSheet(null)} lang={L}>
          <ol className="pb-demo">{PB_STEPS.map((s) => <li key={s.id}>{stepText(L, s.id).t}</li>)}</ol>
        </Sheet>
      )}
    </main></div>
  );
}

export function Ready({ lang, setLang, onBack, onStart, retake }: { lang: Lang; setLang: (l: Lang) => void; onBack?: () => void; onStart: () => void; retake?: string[] }) {
  return (
    <div className="pb-app pb-dark"><main className="pb-ready">
      <header className="pb-head dark">
        {onBack ? <button className="pb-iconbtn dark" onClick={onBack} aria-label="Back"><Icon n="back" /></button> : <span />}
        <select className="pb-lang dark" value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label="Language"><option value="en">English</option><option value="hi">हिन्दी</option></select>
      </header>
      <div className="pb-readybody">
        <svg className="pb-illus" viewBox="0 0 220 140" aria-hidden>
          <rect width="220" height="140" rx="14" fill="#173a63" /><circle cx="180" cy="28" r="12" fill="#ffd24d" />
          <rect y="96" width="220" height="44" rx="0" fill="#1e5b86" />
          <path d="M30 100 C30 78 52 72 74 70 L90 52 C96 46 104 44 114 44 H140 C150 44 158 48 164 56 L176 72 C192 74 200 82 200 98 V104 H30 Z" fill="#7a56d6" />
          <path d="M70 58 L96 24 L128 22 L118 46 Z" fill="#8f6be8" /><circle cx="68" cy="106" r="14" fill="#10192a" /><circle cx="168" cy="106" r="14" fill="#10192a" />
        </svg>
        <div className="pb-ready-card">
          <b>{ui(lang, "almost")}</b>
          {retake?.length ? <p className="pb-retake">{ui(lang, "reshoot")}: {retake.join(", ")}</p> : null}
          <ol><li><i>1</i>{ui(lang, "r1")}</li><li><i>2</i>{ui(lang, "r2")}</li><li><i>3</i>{ui(lang, "r3")}</li></ol>
        </div>
      </div>
      <button className="pb-btn blue" onClick={onStart}>{ui(lang, "rec")}</button>
    </main></div>
  );
}

export function RecBar(p: { lang: Lang; idx: number; total: number; step: PbStep; onNext: () => void; secs: number; voice: boolean; toggleVoice: () => void; walkDone: number; walkTotal: number; hint?: string }) {
  const tx = stepText(p.lang, p.step.id);
  const mm = String(Math.floor(p.secs / 60)).padStart(2, "0"), ss = String(p.secs % 60).padStart(2, "0");
  return (
    <>
      {p.step.guide === "frame" && <div className="pb-frame" aria-hidden />}
      {p.step.guide === "chassis" && <svg className="pb-chassisbox" viewBox="0 0 100 60" aria-hidden><rect x="22" y="22" width="56" height="16" rx="1" transform="rotate(-24 50 30)" /></svg>}
      <div className="pb-top"><span className="pb-rec"><i />REC {mm}:{ss}</span>
        {p.step.walk && <span className="pb-walk">{p.walkDone}/{p.walkTotal}</span>}
        <button className="pb-iconbtn dark" onClick={p.toggleVoice} aria-label={p.voice ? "Mute voice" : "Voice on"}><Icon n={p.voice ? "motion" : "lock"} size={18} /></button>
      </div>
      <div className="pb-bar">
        <div className="pb-bartxt"><b>{tx.t}</b>{(p.hint || tx.s) && <span>{p.hint || tx.s}</span>}</div>
        <button className="pb-next" onClick={p.onNext} aria-label={p.idx === p.total - 1 ? "Finish" : "Next step"}><Icon n="arrow" size={24} stroke={2.2} /></button>
      </div>
    </>
  );
}

export function Review(p: { lang: Lang; clipUrl: string; secs: number; onRetake: () => void; onSubmit: () => void; err?: string; note?: string }) {
  const mm = Math.floor(p.secs / 60), ss = p.secs % 60;
  return (
    <div className="pb-app pb-dark"><main className="pb-review">
      <div className="pb-preview">{p.clipUrl ? <video src={p.clipUrl} controls playsInline muted /> : null}<span className="pb-dur">{String(mm).padStart(2, "0")} min {String(ss).padStart(2, "0")} sec</span></div>
      <div className="pb-revrow">
        <div><b>{ui(p.lang, "review")}</b><span>{ui(p.lang, "reviewSub")}</span>{p.note && <span className="pb-warn">{p.note}</span>}{p.err && <span className="pb-warn" role="alert">{p.err}</span>}</div>
        <div className="pb-revbtns"><button className="pb-link dark" onClick={p.onRetake}>{ui(p.lang, "retake")}</button><button className="pb-btn blue small" onClick={p.onSubmit}>{ui(p.lang, "submit")}</button></div>
      </div>
    </main></div>
  );
}
