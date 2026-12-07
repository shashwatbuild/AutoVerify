import { PolicyArt, ChassisArt, SunArt, GlassArt, PrivacyArt } from "./PrepArt";
import { daylightAllowed } from "./focusAssistCore";
import { lockLandscape, unlockLandscape } from "./landscapeLock";
import { startInspectionSensors } from "./sensorSetup";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { sendDemoScan, CustomerCase, DeclarePayload, Noticed, RcResult, Report, ShotsConfig, declareVehicle, finalize, getFrameUrl, getReport, getShots, getStatus, redeem, startAttempt } from "./api";
import AskCard from "./AskCard";
import { detectCar } from "./detect";
import { Daylight, checkDaylight } from "./daylight";
import { createPortal } from "react-dom";
import AsyncScans from "./AsyncScans";
import ScanOverview from "./ScanOverview";
import Hub360, { PartState, SpinFrame } from "./Hub360";
import { PARTS, Part } from "./parts";
import Spin360 from "./Spin360";
import { Icon } from "./icons";
import { SilentRecorder, explainCameraError, fakeState, grabFrame, openCamera } from "./recorder";
import { Motion, Voice, look, turn, Look } from "./sense";
import { Heading, MIN_HEADING_DIFF, OPPOSITES, SAME_MAX_HAMMING, circDiff, dhash, hamming, hashParts } from "./sides";
import { resumableUpload } from "./upload";
import "./guided.css";
import { InspectionBrand } from "./InspectionVisuals";
import { ArrowHint } from "./ArrowHint";
import { isLandscapeNow } from "./orient";
import { boxArrow, setNightTest, testMode } from "./viewguard";
import { orderShots } from "./walkrules";
import VirtualScan from "./VirtualScan";
import ConnectScreen, { type ScanSend } from "./ConnectScreen";
import { rcToDeclaration } from "./rcDeclare";
import AsciiHero from "./AsciiHero";
import RouteMap from "./RouteMap";
import "./premium.css";
import "./material.css";
import { ConnectionNotice, useMobilePolish } from "./mobilePolish";
import "./mobile-polish.css";
import { useLanguage } from "./i18n";
import { AccountPopover, LanguageControl } from "./LanguageControl";
import OtpScreen from "./OtpScreen";
import RcScreen from "./RcScreen";
import RcConfirm from "./RcConfirm";
import "./rc.css";
import VerifiedOverlay from "./VerifiedOverlay";
import "./journey-refinement.css";
import "./topbar.css";
import "./carpage.css";
import "./apple.css";

type Phase = "loading" | "account" | "login" | "otp" | "rc" | "confirm" | "car" | "prereq" | "plan" | "route" | "vscan" | "connect" | "night" | "spin" | "hub360" | "light" | "brief" | "rec" | "review" | "uploading" | "result" | "error";
type Mark = {
  shot_code: string; method: "auto_hold" | "manual" | "focus_assist" | "skipped"; start_offset_ms: number; capture_offset_ms: number;
  frame_id?: string; skip_reason?: string; client_quality?: Record<string, number>;
};
type Gap = { start_offset_ms: number; end_offset_ms: number | null; reason: "page_hidden" | "recorder_error" | "track_ended" | "recorder_stopped" | "recorder_paused" | "screen_locked" };
type Cand = { t: number; blob: Blob; look: Look; hash: string; head: number | null };
type Stage = { part?: string; id: string; kind: "doc" | "closeup" | "away" | "close"; shot?: string; hold: number; title: [string, string]; say: [string, string] };
type Attempt = { attempt_id: string; nonce: string; number: number; required_shots: string[] };

const SIDE_NAMES: Record<string, [string, string, string, string]> = {   // en name, hi name, en title, hi title
  FRONT: ["the front", "सामने का हिस्सा", "The front", "सामने का हिस्सा"],
  FRONT_LEFT_45: ["the front-left corner", "आगे का बायाँ कोना", "Front-left corner", "आगे का बायाँ कोना"],
  LEFT_SIDE: ["the left side", "बायाँ साइड", "Left side", "बायाँ साइड"],
  REAR_LEFT_45: ["the back-left corner", "पीछे का बायाँ कोना", "Back-left corner", "पीछे का बायाँ कोना"],
  REAR: ["the back", "पीछे का हिस्सा", "The back", "पीछे का हिस्सा"],
  REAR_RIGHT_45: ["the back-right corner", "पीछे का दायाँ कोना", "Back-right corner", "पीछे का दायाँ कोना"],
  RIGHT_SIDE: ["the right side", "दायाँ साइड", "Right side", "दायाँ साइड"],
  FRONT_RIGHT_45: ["the front-right corner", "आगे का दायाँ कोना", "Front-right corner", "आगे का दायाँ कोना"],
};
const EXT = Object.keys(SIDE_NAMES);   // anticlockwise round the car, starting at the front

function buildStages(required: string[], hold: number): Stage[] {
  const all = required.length === 0, want = (c: string) => all || required.includes(c);
  const s: Stage[] = [];
  if (all) {
    s.push({ id: "policy", kind: "doc", hold: 2500, title: ["Previous policy", "पिछली पॉलिसी"], say: ["Now your previous year's policy. Show me the page with your details.", "अब पिछले साल की पॉलिसी। जिस पेज पर आपकी जानकारी है वह दिखाएँ।"] });
  }
  if (want("ODOMETER")) s.push({ id: "odo", kind: "closeup", shot: "ODOMETER", hold, title: ["Dashboard", "डैशबोर्ड"], say: ["Sit in the driver's seat and start the engine. Show me the kilometre reading, not the trip meter.", "ड्राइवर सीट पर बैठें और इंजन चालू करें। कुल किलोमीटर रीडिंग दिखाएँ, ट्रिप मीटर नहीं।"] });
  if (want("CHASSIS_NUMBER")) s.push({ id: "chassis", kind: "closeup", shot: "CHASSIS_NUMBER", hold, title: ["Chassis number", "चेसिस नंबर"], say: ["Now the chassis number on the car body, not on a sticker. It's usually on the driver's door frame. Keep it close and steady.", "अब कार की बॉडी पर लिखा चेसिस नंबर, स्टिकर पर नहीं। यह आमतौर पर ड्राइवर के दरवाज़े के फ्रेम पर होता है। फ़ोन पास और स्थिर रखें।"] });
  if (want("ENGINE_BAY")) s.push({ id: "engine", kind: "closeup", shot: "ENGINE_BAY", hold, title: ["Engine bay", "इंजन"], say: ["Open the bonnet and show me the engine bay.", "बोनट खोलें और इंजन दिखाएँ।"] });
  if (want("ROOF_AND_GLASS")) s.push({ id: "roof", kind: "closeup", shot: "ROOF_AND_GLASS", hold, title: ["Roof and windscreen", "छत और विंडशील्ड"], say: ["Close the bonnet. Now show me the windscreen and roof, sweeping slowly left to right.", "बोनट बंद करें। अब विंडशील्ड और छत दिखाएँ, धीरे-धीरे बाएँ से दाएँ।"] });
  let first = true;
  for (const c of EXT) {
    if (!want(c)) continue;
    const [en, hi, ten, thi] = SIDE_NAMES[c];
    const lead = first && all ? ["Now we walk round the car, one way only. I'll tell you when to come close and when to step back. ", "अब हम कार के चारों ओर एक ही दिशा में घूमेंगे। कब पास आना है और कब पीछे हटना है, मैं बताऊँगी। "] : ["", ""];
    first = false;
    s.push({ id: `${c}_away`, kind: "away", shot: c, hold, title: [`${ten}, step back`, `${thi}, थोड़ा पीछे`], say: [`${lead[0]}${c === "FRONT" ? "Stand a few steps back so the whole front and the number plate fit." : `Now ${en}. Step back until the whole panel fits, and hold steady.`}`, `${lead[1]}${c === "FRONT" ? "कुछ कदम पीछे खड़े हों ताकि पूरा सामने का हिस्सा और नंबर प्लेट दिखे।" : `अब ${hi}। थोड़ा पीछे हटें ताकि पूरा हिस्सा दिखे, और फ़ोन स्थिर रखें।`}`] });
    s.push({ id: `${c}_close`, kind: "close", hold: 1500, title: [`${ten}, come close`, `${thi}, पास आएँ`], say: [`Lovely. Now come close and show me ${en} up close.`, `बहुत बढ़िया। अब पास आकर ${hi} नज़दीक से दिखाएँ।`] });
  }
  return s;
}

const SAY = {
  ok: [["Got it.", "Perfect.", "Lovely, that's clear."], ["हो गया।", "बहुत बढ़िया।", "बिल्कुल साफ़ है।"]],
  dark: ["It's a bit dark here. Please move into open sunlight.", "यहाँ थोड़ा अंधेरा है। कृपया खुली धूप में जाएँ।"],
  glare: ["I can see a reflection. Tilt the phone a little, or move so the sky and trees aren't mirrored in the glass.", "मुझे परछाईं या चमक दिख रही है। फ़ोन थोड़ा झुकाएँ, या ऐसी जगह जाएँ जहाँ शीशे में आसमान या पेड़ न दिखें।"],
  shaky: ["Steady your hands for a moment.", "एक पल के लिए हाथ स्थिर रखें।"],
  blurry: ["It's not sharp yet. Hold still and let the camera focus.", "अभी साफ़ नहीं है। रुकें और कैमरे को फ़ोकस करने दें।"],
  dir: ["Please keep walking the same way round the car.", "कृपया कार के चारों ओर उसी दिशा में चलते रहें।"],
  move: ["Walk on to the next corner, I'll wait.", "अगले कोने तक चलिए, मैं इंतज़ार कर रही हूँ।"],
  same: ["That looks like the other side. Keep going round.", "यह दूसरी तरफ जैसा लग रहा है। घूमते रहिए।"],
  rotate: ["Please turn your phone sideways.", "कृपया फ़ोन को आड़ा करें।"],
  done: ["All done. Beautiful work. Let's have a look.", "सब हो गया। बहुत बढ़िया काम। अब देखते हैं।"],
} as const;
const ISSUE: Record<string, readonly [string, string]> = {
  DARK: ["It's too dark. Move into open daylight.", "बहुत अंधेरा है। खुली रोशनी में जाएँ।"],
  BLURRY: ["It isn't sharp. Hold the phone still and let it focus.", "साफ़ नहीं है। फ़ोन स्थिर रखें और फ़ोकस होने दें।"],
  ODOMETER_UNREADABLE: ["I can't read the kilometres. Come closer to the dial and tilt the phone so there is no reflection.", "किलोमीटर पढ़ नहीं पा रही। डायल के पास आएँ और फ़ोन झुकाएँ ताकि चमक न हो।"],
  CHASSIS_UNREADABLE: ["I can't read the chassis number. Come closer and keep the engraved number sharp.", "चेसिस नंबर पढ़ नहीं पा रही। पास आएँ और खुदा हुआ नंबर साफ़ रखें।"],
  PLATE_UNREADABLE: ["I can't read the number plate. Make sure the whole plate is in view and sharp.", "नंबर प्लेट पढ़ नहीं पा रही। पूरी प्लेट साफ़ दिखनी चाहिए।"],
  DOCUMENT_UNREADABLE: ["I can't read the paper. Hold it flat, fill the frame, and avoid glare.", "कागज़ पढ़ नहीं पा रही। उसे सीधा पकड़ें, फ्रेम भरें और चमक से बचें।"],
  NO_CAR: ["I can't see the car in this photo. Point the camera at the car.", "इस फोटो में कार नहीं दिख रही। कैमरा कार की तरफ करें।"],
  TOO_FAR: ["The car looks too small. Step a little closer.", "कार बहुत छोटी दिख रही है। थोड़ा पास आएँ।"],
  CUT_OFF: ["Part of the car is cut off. Step back so the whole panel fits.", "कार का हिस्सा कट गया है। थोड़ा पीछे हटें ताकि पूरा हिस्सा दिखे।"],
  TOO_NEAR: ["Come a bit closer to the car.", "कार के थोड़ा और पास आएँ।"],
  GLARE: ["There's a reflection. Tilt the phone, or move so the sky isn't mirrored in the glass.", "चमक या परछाईं है। फ़ोन झुकाएँ, या ऐसी जगह जाएँ जहाँ शीशे में आसमान न दिखे।"],
};
const HINT = {
  dark: ["Too dark. Move into open sunlight.", "बहुत अंधेरा है। खुली धूप में जाएँ।"], glare: ["Reflection on the glass. Tilt the phone.", "शीशे पर चमक है। फ़ोन झुकाएँ।"],
  shaky: ["Steady your hands.", "हाथ स्थिर रखें।"], blurry: ["Not sharp yet. Hold still.", "अभी साफ़ नहीं है। रुकें।"], good: ["Hold it right there…", "वहीं रुकिए…"],
} as const;

const j = async <T,>(r: Response): Promise<T> => {
  if (!r.ok) { let m = `${r.status}`; try { m = (await r.json()).detail ?? m; } catch { /* ignore */ } throw new Error(String(m)); }
  return r.json() as Promise<T>;
};
const DEMO_BYPASS = ["ROOF_AND_GLASS", "ODOMETER", "CHASSIS_NUMBER", "ENGINE_BAY"];   // demo only: views 9 to 12 can be skipped
const nameOf = (c: string) => SIDE_NAMES[c]?.[2] ?? ({ ODOMETER: "Dashboard", CHASSIS_NUMBER: "Chassis number", ENGINE_BAY: "Engine bay", ROOF_AND_GLASS: "Roof and windscreen" } as Record<string, string>)[c] ?? c;
const BODY_NAME = { hatch: "Hatchback", sedan: "Sedan", suv: "SUV" } as const;

function notifyHost(state: string, caseId: string) {
  const msg = { source: "ps03-inspection", type: "inspection_status", state, case_id: caseId };
  try { window.parent !== window && window.parent.postMessage(msg, "*"); } catch { /* ignore */ }
  try { (window as any).ReactNativeWebView?.postMessage(JSON.stringify(msg)); } catch { /* ignore */ }
  try { (window as any).webkit?.messageHandlers?.ps03?.postMessage(msg); } catch { /* ignore */ }
  try { (window as any).Android?.onInspectionStatus?.(JSON.stringify(msg)); } catch { /* ignore */ }
}

function Nav({ title, onBack, right }: { title?: string; onBack?: () => void; right?: React.ReactNode }) {
  const { t } = useLanguage();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {   // the bar never changes size; as the page scrolls its edge and shadow fade in smoothly (--p goes 0 to 1 over the first 48px)
    const el = bar.current; if (!el) return;
    const update = () => { const y = window.scrollY || document.documentElement.scrollTop || 0; el.style.setProperty("--p", String(Math.min(1, Math.max(0, y / 48)))); };   // scroll events already arrive once per frame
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
function Splash() {
  return <div className="g-app"><main className="g-splash"><InspectionBrand /><div className="g-spin" /></main></div>;
}

const SKIPPED_FOR_TEST = ["CHASSIS_NUMBER", "ENGINE_BAY", "ODOMETER", "ROOF_AND_GLASS"];
/** The demo switch may change an attempt only when it is a normal one (all views) or one the switch itself scoped: never a targeted re-shoot. */
const canScope = (required: string[]) => required.length === 0 || (required.length === 8 && !required.some((c) => SKIPPED_FOR_TEST.includes(c)));
const PHOTO_SLUGS = ["sonet", "i20", "creta", "swift", "nexon", "city", "seltos", "tiago", "scorpio"];
type Credit = { author: string; license: string; source: string };
/** A real photograph of the customer's model. Unknown models fall back to a typical car of the same body style. */
function carPhoto(vehicle: string | undefined, body: "hatch" | "sedan" | "suv") {
  const v = (vehicle ?? "").toLowerCase();
  const slug = PHOTO_SLUGS.find((k) => v.includes(k)) ?? (body === "suv" ? "creta" : body === "sedan" ? "city" : "i20");
  return { slug, src: `/cars/${slug}-m.webp`, cutout: false, exact: v.includes(slug) };
}
/** A clean studio stage: the car cut out of its background on a soft floor, with a slow light sweep and inspection corners. */
function Studio({ src, cutout = true, children, className = "" }: { src: string; cutout?: boolean; children?: React.ReactNode; className?: string }) {
  return (
    <div className={`g-studio ${cutout ? "" : "raw"} ${className}`}>
      <span className="g-corners" aria-hidden><i /><i /><i /><i /></span>
      {!cutout && <img className="g-studio-bg" src={src} alt="" aria-hidden />}
      <img key={src} className="g-studio-car" src={src} alt="" />
      <span className="g-sweep" aria-hidden /><span className="g-scanner" aria-hidden><i /></span>
      {children}
    </div>
  );
}

function Cam({ stream, vref, className }: { stream: MediaStream | null; vref: React.MutableRefObject<HTMLVideoElement | null>; className?: string }) {
  const set = useCallback((el: HTMLVideoElement | null) => {
    vref.current = el;
    if (el && stream && el.srcObject !== stream) { el.srcObject = stream; el.muted = true; el.playsInline = true; el.play().catch(() => {}); }
  }, [stream, vref]);
  return <video ref={set} className={className} muted playsInline aria-label="Live camera" />;
}

/** The car shown at /demo: a white Kia Sonet. */
const DEMO_CAR_PHOTO = "https://images.91wheels.com/assets/uploads/swatchs/Sonet_GlacierWhitePearl1776227450.jpg?w=1400&q=40";
/** The car shown on the normal sign-in when the server is in demo mode: always this one, whatever the RC says. The details under it are the scanned ones. */
const SONET_PHOTO = "https://images.carandbike.com/car-images/colors/kia/sonet/kia-sonet-imperial-blue.png?v=1705383025";
export default function Guided({ code, demoFlow = false }: { code?: string; demoFlow?: boolean }) {
  useMobilePolish();
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const simWanted = params.get("sim") === "1";   // demo walkthrough with a synthetic camera; only honoured when the server is in demo mode
  const returnUrl = params.get("return") || (params.get("from") === "app" ? "/app" : "");
  const [phase, setPhase] = useState<Phase>("loading");
  useLayoutEffect(() => {
    const previous = history.scrollRestoration; history.scrollRestoration = "manual";
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    return () => { history.scrollRestoration = previous; };
  }, [phase]);
  const [splash, setSplash] = useState(true);
  const [tipHidden, setTipHidden] = useState(() => { try { return sessionStorage.getItem("tipHidden") === "1"; } catch { return false; } });
  useEffect(() => {   // this page owns the whole screen: keep the old staff styles out, and show a full-white page behind it
    document.body.classList.add("g-body"); document.documentElement.style.background = "#fff";
    const t = window.setTimeout(() => setSplash(false), 900);
    return () => { document.body.classList.remove("g-body"); document.documentElement.style.background = ""; window.clearTimeout(t); };
  }, []);
  const [err, setErr] = useState("");
  const [mobile, setMobile] = useState("");
  const [otp, setOtp] = useState("");
  const [otpOk, setOtpOk] = useState(false);
  const [demoOtp, setDemoOtp] = useState("");
  const [busyBtn, setBusyBtn] = useState(false);
  const [cfg, setCfg] = useState<ShotsConfig | null>(null);
  const [caseInfo, setCaseInfo] = useState<CustomerCase | null>(null);
  const [token, setToken] = useState("");
  const [scanSent, setScanSent] = useState<ScanSend | null>(null);   // /demo: the 3D scan in the review queue
  const [demo, setDemo] = useState(false);
  type Match = { found: boolean; name?: string; vehicle?: string; colour?: string; year?: number; body?: "hatch" | "sedan" | "suv"; plate?: string };
  const [match, setMatch] = useState<Match | null>(null);   // demo: who the typed number belongs to
  const { language: lang, t } = useLanguage();
  const [voiceOn, setVoiceOn] = useState(true);
  const [, setChecks] = useState([false, false, false, false]);
  const [consent, setConsent] = useState(false);
  const [day, setDay] = useState<Daylight>(() => checkDaylight());
  const [forceDay, setForceDay] = useState(false);
  const [rcResult, setRcResult] = useState<RcResult | null>(null), [declaring, setDeclaring] = useState(false), [confirmCar, setConfirmCar] = useState("");
  const sim = simWanted && demo;
  const simRef = useRef(false); simRef.current = sim;
  const previewCard = sim ? (params.get("card") as "check" | "good" | "bad" | null) : null;   // demo only: /login?sim=1&auto=1&card=bad shows one popup state, frozen
  const [stream, setStream] = useState<MediaStream | null>(null);
  const isLandscape = isLandscapeNow;
  const [landscape, setLandscape] = useState(isLandscape());
  const [confirmStop, setConfirmStop] = useState(false);
  const [stageIdx, setStageIdx] = useState(0);
  const [stages, setStages] = useState<Stage[]>([]);
  const [holdPct, setHoldPct] = useState(0);
  const [sPhase, setSPhase] = useState<"aim" | "hold" | "check" | "good" | "bad">("aim");
  const [shotUrl, setShotUrl] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [tries, setTries] = useState(0);
  const [carBox, setCarBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [aimHint, setAimHint] = useState("");
  const [torchOk, setTorchOk] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [recOn, setRecOn] = useState(false);
  const [hint, setHint] = useState("");
  const [nightOn, setNightOn] = useState(testMode.night);
  const [aimArrow, setAimArrow] = useState<{ dir: import("./viewguard").Dir; msg: string } | null>(null);
  const [caption, setCaption] = useState("");
  const [secs, setSecs] = useState(0);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [progress, setProgress] = useState(0);
  const [upNote, setUpNote] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [showDetails, setShowDetails] = useState(false);   // the inspection details are opt-in after the inspection has been sent for review
  const autoSend = useRef(false);   // set when the scans flow finishes: the finished recording is sent on without a second confirmation
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [checkLine, setCheckLine] = useState(0);
  const [clipUrl, setClipUrl] = useState("");
  const [credits, setCredits] = useState<Record<string, Credit>>({});
  const [spinStep, setSpinStep] = useState<"check" | "going" | "done">("check");
  const spinStepRef = useRef<"check" | "going" | "done">("check"); spinStepRef.current = spinStep;
  const [spinDeg, setSpinDeg] = useState(0);
  const [spinCount, setSpinCount] = useState(0);
  const [spinMsg, setSpinMsg] = useState("");
  const [spinBox, setSpinBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [env, setEnv] = useState<{ light: "wait" | "ok" | "dark"; glare: "wait" | "ok" | "glare"; car: "wait" | "ok" | "none" }>({ light: "wait", glare: "wait", car: "wait" });
  const [spinFrames, setSpinFrames] = useState<SpinFrame[]>([]);
  const [partDone, setPartDone] = useState<Record<string, "done" | "skipped">>({});
  const [justDone, setJustDone] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [partMode, setPartMode] = useState(false);
  const [demoPreview, setDemoPreview] = useState(false);
  const [exteriorOnly, setExteriorOnly] = useState(!demoFlow);   // /demo walks the whole car, so nothing is skipped there;   // demo: skip roof/glass, chassis, engine bay and odometer so the model can be tested without opening the bonnet
  const partModeRef = useRef(false); partModeRef.current = partMode;
  const sp = useRef({ raw: 0, prev: null as number | null, dir: 0, maxCov: 0, frames: [] as { blob: Blob; az: number; box: { x: number; y: number; w: number; h: number } | null; w: number; h: number }[], busy: false, lastTick: 0, lostMs: 0, lastWarn: 0, fallbackMs: 0, noHeadMs: 0 });
  const [view360, setView360] = useState(false);
  const view360Ref = useRef(false); view360Ref.current = view360;
  const [spinUrls, setSpinUrls] = useState<string[]>([]);
  const [livePhoto, setLivePhoto] = useState<{ url: string; author?: string; license?: string; cutout?: boolean } | null>(null);
  useEffect(() => {   // the server finds a real photo of THIS make and model (any car), then it is swapped in once it has loaded
    if (!caseInfo || !token) { setLivePhoto(null); return; }
    let live = true; setLivePhoto(null);
    fetch(`/api/cases/${caseInfo.case_id}/car-photo`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!live || !j?.url) return;
      const im = new Image(); im.onload = () => live && setLivePhoto(j); im.src = j.url;
    }).catch(() => {});
    return () => { live = false; };
  }, [caseInfo?.case_id, token]);
  useEffect(() => { fetch("/cars/credits.json").then((r) => r.json()).then(setCredits).catch(() => {}); }, []);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rec = useRef<SilentRecorder | null>(null);
  const attempt = useRef<Attempt | null>(null);
  const frames = useRef<{ id: string; blob: Blob }[]>([]);
  const clip = useRef<Blob | null>(null);
  const marksRef = useRef<Mark[]>([]);
  const gapsRef = useRef<Gap[]>([]);
  const sideInfo = useRef<Record<string, { hash: string; heading: number | null }>>({});
  const wake = useRef<any>(null);
  const voice = useRef(new Voice());
  const motion = useRef(new Motion());
  const heading = useRef(new Heading());
  const recReady = useRef(false);
  const startedRec = useRef(false);
  const finishing = useRef(false);
  const ctx = useRef({ lumaStart: 0, glareStart: 0 });
  const E = useRef({ idx: 0, hold: 0, last: 0, holdStart: 0, holdWall: 0, cands: [] as Cand[], maxSharp: 0, badMs: 0, spoke: {} as Record<string, number>, lastSay: 0, dir: 0, lastHead: null as number | null, busy: false, lastGrab: 0, lastAim: 0 });
  const sPhaseRef = useRef<"aim" | "hold" | "check" | "good" | "bad">("aim"); sPhaseRef.current = sPhase;

  const T = (a: readonly [string, string]) => (lang === "hi" ? a[1] : a[0]);
  const say = (text: string) => { setCaption(text); voice.current.enabled = voiceOn; voice.current.lang = lang; voice.current.say(text); E.current.lastSay = Date.now(); };
  const required = attempt.current?.required_shots ?? [];
  const land = landscape;   // Capture is blocked until the actual viewport is landscape.
  useEffect(() => {   // Safari may report the new viewport after the rotation event
    if (phase !== "rec" && phase !== "spin") return;
    const poll = window.setInterval(() => setLandscape(isLandscape()), 500);
    return () => window.clearInterval(poll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // ---------------------------------------------------------------- back button
  // One rule for every back press (the arrow on a screen and the phone's own back button): go to the screen the customer came from, never out of
  // the app by accident. The browser history only keeps one app entry plus a guard entry, so no stale entries can send anyone round in circles.
  const phaseRef = useRef<Phase>("loading"); phaseRef.current = phase;
  const streamRef = useRef<MediaStream | null>(null); streamRef.current = stream;
  const depth = useRef(0);
  const ROOT: Phase[] = ["login", "car", "result"];
  const trail = useRef<Phase[]>([]);
  useEffect(() => {
    if (phase === "loading" || phase === "error") return;
    const tr = trail.current;
    if (tr[tr.length - 1] !== phase) { if (tr[tr.length - 2] === phase) tr.pop(); else tr.push(phase); if (tr.length > 40) tr.shift(); }
    if (ROOT.includes(phase)) history.replaceState({ g: phase }, "");
    else if (history.state?.s) history.replaceState({ g: phase, s: 1 }, "");
    else history.pushState({ g: phase, s: 1 }, "");   // the guard entry: the next back press comes to us first
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  const parentOf = (p: Phase): Phase | undefined => {
    switch (p) {
      case "otp": return "login";
      case "confirm": return "rc";
      case "prereq": return caseInfo?.rc?.state === "confirmed" && rcResult ? "confirm" : "car";
      case "plan": return "prereq";
      case "route": case "night": return "plan";
      case "account": return "car";
      default: return undefined;
    }
  };
  const handleBack = (fallback?: Phase) => {
    const cur = phaseRef.current;
    if (cur === "rec" && partModeRef.current) { leavePart(); return; }
    if (cur === "spin" && spinStepRef.current === "check") { abortRec(); return; }   // nothing recorded yet: back simply goes back to the plan
    if (cur === "rec" || cur === "spin" || cur === "hub360") { setConfirmStop(true); return; }
    if (cur === "uploading" || cur === "review") return;   // those are not places to go back to
    if (cur === "result") { setPhase("car"); return; }
    if (cur === "rc") { if (window.confirm(t("Sign out and go back?"))) signOut(); return; }
    if (cur === "light") { streamRef.current?.getTracks().forEach((t) => t.stop()); setStream(null); }
    const earlier = trail.current[trail.current.length - 2];
    const next = parentOf(cur) ?? fallback ?? earlier;
    if (next && next !== cur) setPhase(next);
  };
  const handleBackRef = useRef(handleBack); handleBackRef.current = handleBack;
  const back = (fallback: Phase) => handleBack(fallback);
  useEffect(() => {
    const onPop = () => {
      if (view360Ref.current) { setView360(false); return; }
      if (!ROOT.includes(phaseRef.current)) history.pushState({ g: phaseRef.current, s: 1 }, "");   // keep the guard so the next back press is ours too
      handleBackRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // ---------------------------------------------------------------- start up
  useEffect(() => {   // demo only: as soon as 10 digits are typed, show the car, owner and registration number for that number
    const digits = mobile.replace(/\D/g, "");
    if (!demo || digits.length < 10) { setMatch(null); return; }
    let live = true;
    const id = setTimeout(() => { fetch(`/api/auth/lookup?mobile=${digits}`).then((r) => (r.ok ? r.json() : null)).then((m) => { if (live) setMatch(m); }).catch(() => { if (live) setMatch(null); }); }, 250);
    return () => { live = false; clearTimeout(id); };
  }, [mobile, demo]);

  useEffect(() => {
    const integration = fetch("/api/insurer/integration").then((r) => r.json()).then((i) => { setDemo(!!i.demo_mode); if (i.demo_mode && params.get("night") === "1") setNightTest(true); return !!i.demo_mode; }).catch(() => false);

    (async () => {
      try {
        const c = await getShots(); setCfg(c);
        // Demo deployments always begin on the first page (mobile sign-in), even from an inspection link, so a demo walks through the whole journey.
        if (!code || (await integration)) { setPhase("login"); return; }
        const r = await redeem(code); setToken(r.token); setCaseInfo(r.case); route(r.case, r.token);
      } catch (e) { setErr((e as Error).message); setPhase("error"); }
    })();
    const onRot = () => { setLandscape(isLandscape()); window.setTimeout(() => setLandscape(isLandscape()), 300); window.setTimeout(() => setLandscape(isLandscape()), 800); };   // iPhone reports the new size a moment after the turn
    const rotPoll = window.setInterval(() => setLandscape(isLandscape()), 500);
    window.addEventListener("resize", onRot); window.addEventListener("orientationchange", onRot); (screen.orientation as any)?.addEventListener?.("change", onRot);
    return () => { window.clearInterval(rotPoll); window.removeEventListener("resize", onRot); window.removeEventListener("orientationchange", onRot); (screen.orientation as any)?.removeEventListener?.("change", onRot); stream?.getTracks().forEach((t) => t.stop()); voice.current.stop(); motion.current.stop(); heading.current.stop(); wake.current?.release?.().catch?.(() => {}); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const FINISHED = ["ANALYZING", "REVIEW_PENDING", "DECIDED", "SURVEY_REQUIRED"];
  const route = async (c: CustomerCase, tk: string, fromLogin = false) => {
    if (fromLogin && FINISHED.includes(c.state)) { setPhase("car"); return; }   // signed in: show the car first, with where its inspection stands
    if (FINISHED.includes(c.state)) {
      setPhase("result");
      let cur = c;
      for (let i = 0; cur.state === "ANALYZING" && i < 60; i++) { await new Promise((x) => setTimeout(x, 2000)); cur = await getStatus(c.case_id, tk); setCaseInfo(cur); }
    } else {
      if (c.state === "RESHOOT_REQUIRED") setConsent(true);
      if (fromLogin && c.state !== "RESHOOT_REQUIRED" && (!c.rc?.state || c.rc.state === "none")) { setPhase("rc"); return; }   // the RC photo comes first
      if (fromLogin && c.state !== "RESHOOT_REQUIRED" && c.rc?.state === "read" && c.rc.fields) { setRcResult({ fields: c.rc.fields, chassis_last6: c.rc.chassis_last6, chassis_masked: !!c.rc.fields.chassis_no?.masked, readable: true }); setPhase("confirm"); return; }
      setPhase("car");
    }
  };

  const goHome = () => { history.replaceState(null, "", "/"); depth.current = 0; signOut(); };   // the homepage is the first screen
  useEffect(() => {   // sent for review: stay on the status screen and follow the reviewer's decision as it happens
    if (phase !== "result" || caseInfo?.state !== "REVIEW_PENDING" || !token) return;
    const id = window.setInterval(() => { getStatus(caseInfo.case_id, token).then((c) => { if (c.state !== "REVIEW_PENDING") { setReport(null); setCaseInfo(c); } }).catch(() => { /* next tick */ }); }, 4000);
    return () => window.clearInterval(id);
  }, [phase, caseInfo?.state, caseInfo?.case_id, token]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (phase === "result" && caseInfo && caseInfo.state !== "ANALYZING") notifyHost(caseInfo.state, caseInfo.case_id); }, [phase, caseInfo]);
  useEffect(() => {
    if (!(phase === "result" && caseInfo?.state === "ANALYZING")) return;
    const id = window.setInterval(() => setCheckLine((n) => (n + 1) % 4), 2400);
    return () => window.clearInterval(id);
  }, [phase, caseInfo?.state]);
  useEffect(() => {   // after analysis: which parts need a retake, and anything we noticed, with the customer's own photos
    if (phase !== "result" || !caseInfo || !token || caseInfo.state === "ANALYZING" || report) return;
    let live = true;
    getReport(caseInfo.case_id, token).then(async (r) => {
      if (!live) return; setReport(r);
      const got: Record<string, string> = {};
      await Promise.all(r.noticed.map(async (n) => { try { got[n.frame_id] = await getFrameUrl(caseInfo.case_id, n, token); } catch { /* optional */ } }));
      if (live) setPhotos(got);
    }).catch(() => {});
    return () => { live = false; };
  }, [phase, caseInfo, token, report]);

  // ---------------------------------------------------------------- sign in
  const sendCode = async () => {
    setBusyBtn(true); setErr("");
    try {
      const r = await j<{ sent: boolean; demo_otp?: string }>(await fetch("/api/auth/otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mobile }) }));
      setDemoOtp(r.demo_otp ?? ""); setOtp(""); setPhase("otp");
    } catch (e) { setErr((e as Error).message); } finally { setBusyBtn(false); }
  };
  /** Testing only (demo mode): signs in as the demo customer in one tap. Remove, or keep behind the demo switch, before going live. */
  const testLogin = async () => {
    setBusyBtn(true); setErr("");
    try {
      const m = "9876500001";
      const o = await j<{ demo_otp?: string }>(await fetch("/api/auth/otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mobile: m }) }));
      const r = await j<{ token: string; case: CustomerCase }>(await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mobile: m, otp: o.demo_otp ?? "" }) }));
      setMobile(m); setToken(r.token);
      let c = r.case;
      c = await j<CustomerCase>(await fetch(`/api/demo/case/${c.case_id}/reset`, { method: "POST", headers: { Authorization: `Bearer ${r.token}` } }));   // a test login always starts fresh, RC scan first
      setCaseInfo(c); setOtpOk(true); await verifiedPause(); await route(c, r.token, true);
    } catch (e) { setOtpOk(false); setErr((e as Error).message); } finally { setBusyBtn(false); setOtpOk(false); }
  };
  // The ?auto=1 one-tap sign-in link was removed: customers sign in with their mobile number.
  useEffect(() => {
    if (demo && cfg && phase === "login" && params.get("preview") === "1") { setDemoPreview(true); setPhase("hub360"); }
  }, [demo, cfg, phase]);
  const verifiedPause = () => new Promise((res) => setTimeout(res, window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 350 : 1500));   // the logo animation plays, then the next page opens
  const verify = async (value = otp) => {
    setBusyBtn(true); setErr("");
    try {
      const r = await j<{ token: string; case: CustomerCase }>(await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mobile, otp: value }) }));
      setToken(r.token); setCaseInfo(r.case);
      setOtpOk(true);   // the logo animation plays, then the car page opens
      await verifiedPause();
      await route(r.case, r.token, true);
    } catch (e) { setOtpOk(false); setErr((e as Error).message); setOtp(""); } finally { setBusyBtn(false); setOtpOk(false); }
  };

  // ---------------------------------------------------------------- one screen: surroundings check and the 360 scan together
  const lockScreen = async () => { try { wake.current = await (navigator as any).wakeLock?.request("screen"); } catch { /* optional */ } };
  /** Opens the camera and the scan screen. Everything that needs a tap (voice, sensors, full screen) happens here. */
  const startScan = async (_opts?: { noSpin?: boolean }) => {
    voice.current.enabled = voiceOn; voice.current.lang = lang; voice.current.unlock();
    const d = checkDaylight(); setDay(simRef.current ? { ...d, ok: true } : d);
    if (!daylightAllowed(d.ok, simRef.current, demo, testMode.night || forceDay)) { setPhase("night"); return; }
    setDemoPreview(false); setBusyBtn(true); setErr("");
    try {
      const sensors = simRef.current ? Promise.resolve() : startInspectionSensors(heading.current, motion.current);
      if (!simRef.current) void lockLandscape();
      if (simRef.current) { try { const dc = await j<{ plate: string; chassis_last6: string }>(await fetch(`/api/demo/case/${caseInfo!.case_id}/declared`, { headers: { Authorization: `Bearer ${token}` } })); fakeState.plate = dc.plate; fakeState.chassis = dc.chassis_last6; } catch { /* optional */ } }
      await sensors;
      if (!streamRef.current) { const cam = await openCamera(simRef.current); streamRef.current = cam.stream; setStream(cam.stream); }
      attempt.current = await startAttempt(caseInfo!.case_id, token);
      if (demo && canScope(attempt.current.required_shots)) {   // demo model test: record the eight exterior views only; the server then does not ask for the rest
        const r = await fetch(`/api/demo/attempts/${attempt.current.attempt_id}/scope`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ exterior_only: exteriorOnly }) });
        if (r.ok) attempt.current = { ...attempt.current, required_shots: (await r.json()).required_shots as string[] };
        else throw new Error("The test setting could not be saved. Try again.");
      }
      setStages([]); setStageIdx(0); setMarks([]); marksRef.current = []; frames.current = []; setThumbs({}); sideInfo.current = {}; gapsRef.current = []; setPartDone({}); setJustDone(null);
      E.current = { idx: 0, hold: 0, last: Date.now(), holdStart: 0, holdWall: 0, cands: [], maxSharp: 0, badMs: 0, spoke: {}, lastSay: 0, dir: 0, lastHead: null, busy: false, lastGrab: 0, lastAim: 0 };
      setSPhase("aim"); setIssues([]); setShotUrl(""); setTries(0); setCarBox(null); setAimHint(""); setPartMode(false);
      recReady.current = false; startedRec.current = false; finishing.current = false; setRecOn(false);
      sp.current = { raw: 0, prev: null, dir: 0, maxCov: 0, frames: [], busy: false, lastTick: 0, lostMs: 0, lastWarn: 0, fallbackMs: 0, noHeadMs: 0 };
      setSpinFrames([]); setSpinStep("check"); setSpinDeg(0); setSpinCount(0); setSpinMsg(""); setSpinBox(null); setEnv({ light: "wait", glare: "wait", car: "wait" });
      lockScreen(); setHoldPct(0); setHint(""); setSecs(0);
      setPhase("hub360");   // no separate 360 scan any more: the map and the guided recording come next
    } catch (e) { unlockLandscape(); setErr(explainCameraError(e)); setPhase("error"); } finally { setBusyBtn(false); }
  };

  // surroundings: time (checked at the tap), light, reflections, and the car in view, live, on the same screen as the scan button
  useEffect(() => {
    if (phase !== "spin" || spinStep !== "check" || !stream || !land) return;
    let busy = false;
    const id = window.setInterval(async () => {
      const v = videoRef.current; if (!v || v.readyState < 2 || busy) return;
      busy = true;
      try {
        const L = look(v);
        const light = L.luma < 0.2 ? "dark" : "ok", glare = L.glare > 0.06 ? "glare" : "ok";
        ctx.current = { lumaStart: L.luma, glareStart: L.glare };
        let car: "ok" | "none" = "ok";
        if (!simRef.current) { const b = await detectCar(v); if (b === null) car = "none"; setSpinBox(b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null); }
        setEnv((p) => (p.light === light && p.glare === glare && p.car === car ? p : { light, glare, car }));
      } finally { busy = false; }
    }, 600);
    return () => window.clearInterval(id);
  }, [phase, spinStep, stream, land]);
  const envReady = env.light === "ok" && env.glare === "ok" && env.car === "ok";
  const spokeEnv = useRef("");
  useEffect(() => {   // the guide speaks up about light, reflections or a missing car
    if (phase !== "spin" || spinStep !== "check") return;
    const k = env.light === "dark" ? "dark" : env.glare === "glare" ? "glare" : env.car === "none" ? "nocar" : "";
    if (k && spokeEnv.current !== k) { spokeEnv.current = k; say(k === "nocar" ? (lang === "hi" ? "कार दिख नहीं रही। कार के सामने खड़े होकर पूरी कार फ्रेम में लाएँ।" : "I can't see the car yet. Stand in front of it and fit the whole car in view.") : T(SAY[k])); }
    if (!k) spokeEnv.current = "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, spinStep, env]);

  // the 360 scan: walk round the car one way; a frame is kept every 15 degrees of the compass turn
  const startSpin = () => {
    if (!envReady && !simRef.current) return;
    sp.current = { raw: 0, prev: heading.current.get(), dir: 0, maxCov: 0, frames: [], busy: false, lastTick: Date.now(), lostMs: 0, lastWarn: 0, fallbackMs: 0, noHeadMs: 0 };
    setSpinStep("going"); setSpinDeg(0); setSpinCount(0); setSpinMsg("");
    rec.current?.requireContinuity();
    say(lang === "hi" ? "बहुत बढ़िया। अब कार के चारों ओर धीरे-धीरे, उलटी घड़ी की दिशा में चलिए। कार को पूरा फ्रेम में रखें।" : "Great. Now walk slowly round the car, anticlockwise, keeping the whole car in view.");
  };
  const finishSpin = async () => {
    const list = [...sp.current.frames].sort((a, b) => a.az - b.az);
    setSpinFrames(list.map((f) => ({ url: URL.createObjectURL(f.blob), az: f.az, box: f.box, w: f.w, h: f.h })));
    setSpinStep("done"); // master evidence continues through section guidance and uploads
    say(lang === "hi" ? "360 स्कैन पूरा हुआ। अब चमकते हिस्सों पर टैप करके उनकी फोटो लीजिए।" : "360 recording complete. Your car is ready for self-inspection.");
    window.setTimeout(() => setPhase("hub360"), 1400);
  };
  useEffect(() => {
    if (phase !== "spin" || spinStep !== "going" || !land) return;
    const N = 24, STEP = 360 / N;
    const id = window.setInterval(async () => {
      const v = videoRef.current, r = rec.current, S = sp.current;
      if (!v || !r || r.dead || v.readyState < 2 || S.busy) return;
      const now = Date.now(), dt = Math.max(0.05, (now - S.lastTick) / 1000); S.lastTick = now;
      const h = heading.current.get();
      let coverage: number;
      if (h !== null && !simRef.current) {
        if (S.prev !== null) {
          const d = turn(S.prev, h); S.raw += d;
          if (Math.abs(d) / dt > 75 && now - S.lastWarn > 5000) { S.lastWarn = now; setSpinMsg(lang === "hi" ? "थोड़ा धीरे चलिए।" : "A little slower."); say(lang === "hi" ? "थोड़ा धीरे चलिए।" : "A little slower, please."); }
        }
        S.prev = h;
        if (S.dir === 0 && Math.abs(S.raw) > 12) S.dir = Math.sign(S.raw);
        coverage = S.dir === 0 ? 0 : S.raw * S.dir;
        if (S.dir !== 0 && coverage < S.maxCov - 18 && now - S.lastWarn > 5000) { S.lastWarn = now; setSpinMsg(T(SAY.dir)); say(T(SAY.dir)); }
        S.maxCov = Math.max(S.maxCov, coverage); coverage = S.maxCov;
      } else {   // no compass (or the demo): spread the frames over time instead
        S.fallbackMs += dt * 1000; S.dir = -1;
        coverage = simRef.current ? S.frames.length * STEP + STEP : Math.floor(S.fallbackMs / 1400) * STEP;
        S.maxCov = Math.max(S.maxCov, coverage); coverage = S.maxCov;
      }
      setSpinDeg(Math.min(360, coverage));
      // keep the car in view
      if (!simRef.current && S.frames.length % 2 === 0) {
        const b = await detectCar(v);
        if (b === null) { S.lostMs += 250; if (S.lostMs > 2500 && now - S.lastWarn > 6000) { S.lastWarn = now; setSpinMsg(lang === "hi" ? "पूरी कार फ्रेम में रखें।" : "Keep the whole car in view."); say(lang === "hi" ? "पूरी कार फ्रेम में रखें।" : "Keep the whole car in view, please."); } } else { S.lostMs = 0; setSpinBox(b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null); }
      }
      // one frame for each 15 degrees
      if (S.frames.length < N && coverage >= S.frames.length * STEP && !(S.frames.length === 0 && S.dir === 0 && h !== null && !simRef.current)) {
        S.busy = true;
        try {
          const L = look(v);
          if (L.luma >= 0.12) {
            const blob = await grabFrame(v);
            const b = simRef.current ? null : await detectCar(v);
            const cov = S.frames.length * STEP;
            const az = S.dir > 0 ? (360 - cov) % 360 : cov;
            S.frames.push({ blob, az, box: b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null, w: v.videoWidth || 1280, h: v.videoHeight || 720 });
            setSpinCount(S.frames.length);
            try { navigator.vibrate?.(8); } catch { /* optional */ }
          }
        } finally { S.busy = false; }
      }
      if (S.frames.length >= N || (coverage >= 348 && S.frames.length >= 16)) { window.clearInterval(id); finishSpin(); }
    }, simRef.current ? 220 : 250);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, spinStep, land, lang]);
  useEffect(() => {   // demo camera: press Start for the customer
    if (phase === "spin" && sim && spinStep === "check" && recOn) { const t = window.setTimeout(startSpin, 1400); return () => window.clearTimeout(t); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, sim, spinStep, recOn]);

  useEffect(() => {   // the recording begins once the phone is sideways
    if (demoPreview || (phase !== "rec" && phase !== "spin" && phase !== "hub360") || (phase !== "hub360" && !land) || startedRec.current || !stream || (phase === "rec" && stages.length === 0)) return;
    startedRec.current = true;
    (async () => {
      try {
        const v = videoRef.current; if (v) { v.srcObject = stream; v.muted = true; v.playsInline = true; await v.play(); }
        const r = new SilentRecorder(stream);
        r.onDead = (reason) => { gapsRef.current = [...gapsRef.current, { start_offset_ms: r.now(), end_offset_ms: null, reason }]; complete("Your camera stopped. We've kept what we had. Send it and we'll ask for the rest."); };
        rec.current = r; await r.start();
        E.current.last = Date.now(); recReady.current = true; setRecOn(true);
        if (phase === "rec") say(T(stages[0].say)); else say(lang === "hi" ? "कार के सामने खड़े हो जाइए और पूरी कार फ्रेम में लाइए।" : "Stand in front of your car and fit the whole car in view.");
        if (phase === "spin") r.pause(); else r.requireContinuity();   // recording starts for real when the walk-around starts
      } catch (e) { setErr(explainCameraError(e)); setPhase("error"); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, land, stream, stages, demoPreview]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (sim) fakeState.shot = stages[stageIdx]?.shot ?? ""; }, [sim, stages, stageIdx]);
  const wasPortrait = useRef(false);
  useEffect(() => {
    if (phase !== "rec" && phase !== "spin") return;
    if (!land && !wasPortrait.current) { wasPortrait.current = true; voice.current.enabled = voiceOn; voice.current.lang = lang; voice.current.say(T(SAY.rotate)); }
    if (land) wasPortrait.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, land]);

  useEffect(() => {
    if (!["rec", "spin", "hub360"].includes(phase) || demoPreview) return;
    const timer = window.setInterval(() => { const r = rec.current; if (r?.continuityRequired && !r.dead) r.ensureRunning(); }, 500);
    return () => window.clearInterval(timer);
  }, [phase, demoPreview]);

  const manifestFor = (a: Attempt, blob: Blob) => ({
    case_id: caseInfo!.case_id, attempt_id: a.attempt_id, nonce: a.nonce, mime_type: blob.type || "video/webm",
    recording_duration_ms: Math.max(rec.current?.now() ?? 0, 1000, ...marksRef.current.map((m) => m.capture_offset_ms), ...gapsRef.current.map((g) => g.end_offset_ms ?? g.start_offset_ms)) + 500,
    marks: marksRef.current, gaps: gapsRef.current, generic_guide: true, consent_external_vision: consent,
    device: {
      ua: navigator.userAgent.slice(0, 300), mime: blob.type, platform: navigator.platform || "", mobile: /Mobi|Android|iPhone/i.test(navigator.userAgent), secure: window.isSecureContext,
      continuous_evidence_required: rec.current?.continuityRequired ?? false,
      continuous_evidence_elapsed_ms: rec.current?.continuityElapsedMs ?? 0,
      synthetic_stream: simRef.current, in_webview: window.parent !== window || !!(window as any).ReactNativeWebView,
      // what the phone saw before the customer started: lets a reviewer see that the inspection was done in daylight
      daylight_ok: day.ok, local_hour: Math.round(day.hour * 10) / 10, light_luma: Math.round(ctx.current.lumaStart * 100) / 100, glare_start: Math.round(ctx.current.glareStart * 1000) / 1000,
      motion_sensor: motion.current.rate !== null, compass: heading.current.get() !== null, voice_guide: voiceOn, guide_lang: lang, landscape: window.innerWidth > window.innerHeight,
    },
  });

  const leaveFullscreen = () => { try { document.fullscreenElement && document.exitFullscreen?.(); } catch { /* optional */ } try { (screen.orientation as any)?.unlock?.(); } catch { /* optional */ } };
  const complete = useCallback(async (early?: string) => {
    if (finishing.current) return;
    finishing.current = true; recReady.current = false; setRecOn(false);
    const r = rec.current;
    const blob = r ? await r.stop() : new Blob([], { type: "video/webm" });
    stream?.getTracks().forEach((t) => t.stop()); setStream(null);
    wake.current?.release?.().catch?.(() => {}); wake.current = null; heading.current.stop(); motion.current.stop(); voice.current.stop();
    leaveFullscreen();
    clip.current = blob; setClipUrl(URL.createObjectURL(blob)); setNote(early ?? "");
    setPhase("review");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream]);

  const grab = async (v: HTMLVideoElement, L: Look): Promise<Cand | null> => {
    const r = rec.current; if (!r || r.dead) return null;
    const t = r.now(), hash = dhash(v), head = heading.current.get();
    return { t, blob: await grabFrame(v), look: L, hash, head };
  };
  const markFrom = (code: string, c: Cand, startAt: number, method: Mark["method"] = "auto_hold") => {
    const old = marksRef.current.find((x) => x.shot_code === code);
    if (old?.frame_id) frames.current = frames.current.filter((f) => f.id !== old.frame_id);
    const id = `fr_${code}_${Math.round(performance.now())}`;
    frames.current.push({ id, blob: c.blob }); sideInfo.current[code] = { hash: c.hash, heading: c.head };
    const [h0, h1, h2, h3] = hashParts(c.hash);
    const m: Mark = { shot_code: code, method, start_offset_ms: simRef.current ? Math.max(0, c.t - ((cfg?.min_hold_seconds ?? 4) * 1000 + 200)) : Math.min(startAt, c.t), capture_offset_ms: c.t, frame_id: id,
      client_quality: { luma: Math.round(c.look.luma * 1000) / 1000, sharp: Math.round(c.look.sharp), ...(c.head !== null ? { heading: Math.round(c.head) } : {}), h0, h1, h2, h3 } };
    marksRef.current = [...marksRef.current.filter((x) => x.shot_code !== code), m]; setMarks(marksRef.current);
    setThumbs((t) => { const n = { ...t }; if (n[code]) URL.revokeObjectURL(n[code]); n[code] = URL.createObjectURL(c.blob); return n; });
  };
  const markSkipped = (code: string, reason = "customer_cannot_capture") => {
    const r = rec.current; if (!r || marksRef.current.some((x) => x.shot_code === code)) return;
    marksRef.current = [...marksRef.current, { shot_code: code, method: "skipped", start_offset_ms: E.current.holdStart, capture_offset_ms: r.now(), skip_reason: reason }]; setMarks(marksRef.current);
  };
  /** DEMO ONLY: skip views 9 to 12 (roof and windscreen, odometer, chassis number, engine bay). The server accepts this only in demo mode. */
  const demoBypass = () => {
    const st = stages[E.current.idx]; if (!st?.shot || !DEMO_BYPASS.includes(st.shot)) return;
    markSkipped(st.shot, "demo_bypass");
    if (partModeRef.current) { leavePart(); return; }
    advance(stages);
  };

  // ---------------------------------------------------------------- parts: tap one on the 360, photograph it, back to the 360
  const stageFor = (p: Part): Stage | undefined => {
    const hold = simRef.current ? 1300 : (cfg?.min_hold_seconds ?? 4) * 1000 + 400;
    const st = p.shot ? buildStages([p.shot], hold).find((x) => x.shot === p.shot && x.kind !== "close") : buildStages([], hold).find((x) => x.id === p.id);
    return st ? { ...st, part: p.id } : undefined;
  };
  const leavePart = (doneId?: string) => {
    setPartMode(false); partModeRef.current = false;
    setShotUrl((u) => { if (u) URL.revokeObjectURL(u); return ""; });
    setPhase("hub360");
    if (doneId) { setJustDone(doneId); window.setTimeout(() => setJustDone(null), 2200); }
  };
  const openPart = (p: Part) => {
    const st = stageFor(p); if (!st || !rec.current) return;
    setPartMode(true); partModeRef.current = true; setStages([st]);
    startStage(0, [st]);
    rec.current.resume(); E.current.holdStart = rec.current.now();
    setPhase("rec");
  };
  const partStates: Record<string, PartState> = {};
  for (const p of PARTS) {
    const mk = p.shot ? marks.find((m) => m.shot_code === p.shot) : undefined;
    const kept = !!p.shot && required.length > 0 && !required.includes(p.shot);   // a retake only asks for the parts that failed
    partStates[p.id] = kept ? "done" : p.shot ? (mk ? (mk.method === "skipped" && mk.skip_reason !== "demo_bypass" ? "skipped" : "done") : "todo") : (partDone[p.id] ?? "todo");
  }
  const reqParts = PARTS.filter((p) => p.shot && (required.length === 0 || required.includes(p.shot)));
  const greenCount = reqParts.filter((p) => partStates[p.id] === "done").length;
  const stopModal = () => confirmStop ? (
    <div className="g-modalback" role="alertdialog" aria-label={t("Stop the inspection?")}>
      <div className="g-modal"><b>{t("Stop the inspection?")}</b><span>{t("Your 360 scan and photos so far will be thrown away.")}</span>
        <button className="g-btn" onClick={() => setConfirmStop(false)}>{t("Keep going")}</button><button className="g-btn ghost danger" onClick={abortRec}>{t("Stop")}</button></div>
    </div>) : null;

  // ---------------------------------------------------------------- one photo at a time: aim, tap, hold, check, then on or retake
  const startStage = (n: number, list: Stage[]) => {
    const e = E.current;
    e.idx = n; e.hold = 0; e.cands = []; e.badMs = 0; e.spoke = {}; e.last = Date.now(); e.lastAim = 0;
    setStageIdx(n); setSPhase("aim"); setIssues([]); setTries(0); setHoldPct(0); setHint(""); setAimHint(""); setCarBox(null);
    setShotUrl((u) => { if (u) URL.revokeObjectURL(u); return ""; });
    window.setTimeout(() => say(T(list[n].say)), 600);
  };
  const advance = (list: Stage[]) => {
    if (partModeRef.current) { leavePart(list[0]?.part); return; }
    const n = E.current.idx + 1;
    if (n >= list.length) { say(T(SAY.done)); complete(); return; }
    startStage(n, list);
  };
  const skipStage = () => {
    const st = stages[E.current.idx]; if (!st) return;
    if (st.shot && st.kind !== "close") markSkipped(st.shot);
    if (st.part && !st.shot) setPartDone((d) => ({ ...d, [st.part!]: "skipped" }));
    if (partModeRef.current) { leavePart(); return; }
    advance(stages);
  };
  const retake = () => {
    setShotUrl((u) => { if (u) URL.revokeObjectURL(u); return ""; });
    E.current.hold = 0; E.current.cands = []; setHoldPct(0); setIssues([]); setSPhase("aim"); setHint(""); say(T(stages[E.current.idx].say));
  };
  const shutter = () => {
    const r = rec.current, st = stages[E.current.idx];
    if (!r || !st || sPhaseRef.current !== "aim") return;
    try { navigator.vibrate?.(15); } catch { /* optional */ }
    const e = E.current; e.hold = 0; e.cands = []; e.badMs = 0; e.last = Date.now(); e.holdStart = r.now(); e.holdWall = Date.now();
    setSPhase("hold"); setHoldPct(0);
    voice.current.enabled = voiceOn; voice.current.lang = lang; voice.current.say(lang === "hi" ? "रुकिए, स्थिर रखें।" : "Hold still.");
  };
  const wantsCar = (st: Stage) => !!st.shot && EXT.includes(st.shot) || st.kind === "close";

  /** Everything that decides whether THIS photo is what was asked for. Returns what to fix (empty = good). */
  const analyze = async (c: Cand, st: Stage, v: HTMLVideoElement): Promise<string[]> => {
    const found: string[] = [];
    if (simRef.current) return found;   // the demo's drawn camera has no car to find
    // 1. the car detector on the phone: is a car in the picture, and is it the right size for this step?
    if (wantsCar(st)) {
      const box = await detectCar(v);
      if (box === null && st.kind !== "close") found.push("NO_CAR");
      else if (box) {
        if (st.kind === "away") { if (box.area < 0.1) found.push("TOO_FAR"); else if (box.edges >= 1 && box.area > 0.5) found.push("CUT_OFF"); }
        if (st.kind === "close" && box.area < 0.3) found.push("TOO_NEAR");
      }
    }
    // 2. the server's local checks: quality, and the text this step must show (odometer, chassis, number plate, a document)
    try {
      const fd = new FormData();
      fd.append("shot_code", st.kind === "doc" ? "DOCUMENT" : st.kind === "close" ? "CLOSE" : (st.shot ?? ""));
      fd.append("image", c.blob, "photo.jpg");
      const r = await fetch(`/api/cases/${caseInfo!.case_id}/check-photo`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd });
      if (r.ok) { const j2 = await r.json(); for (const i of j2.issues ?? []) found.push(i.code); }
    } catch { /* a network hiccup must not block the customer */ }
    // 3. walking round the car one way, and never the same side twice
    if (st.kind === "away" && st.shot && EXT.includes(st.shot) && found.length === 0) {
      const e = E.current, h = c.head;
      if (h !== null && e.lastHead !== null && EXT.indexOf(st.shot) > 0) {
        const d = turn(e.lastHead, h);
        if (Math.abs(d) < 20) found.push("MOVE"); else if (e.dir !== 0 && Math.sign(d) !== e.dir) found.push("DIR");
      }
      for (const other of OPPOSITES[st.shot] ?? []) {
        const prev = sideInfo.current[other]; if (!prev) continue;
        if (hamming(c.hash, prev.hash) <= SAME_MAX_HAMMING || (c.head !== null && prev.heading !== null && circDiff(c.head, prev.heading) < MIN_HEADING_DIFF)) { found.push("SAME"); break; }
      }
    }
    return found;
  };
  /** What the check looks at for this step, shown as rows that tick in while the photo is analysed. */
  const checkRows = (st: Stage): string[] => {
    if (st.kind === "doc") return ["Paper in view", "Text readable", "No glare"];
    if (st.shot === "ODOMETER") return ["Dashboard in view", "Kilometres readable", "Light OK"];
    if (st.shot === "CHASSIS_NUMBER") return ["Plate in view", "Number readable", "Sharp enough"];
    if (st.kind === "close") return [t("Car in view"), "Close enough", "Sharp enough"];
    if (st.shot === "FRONT" || st.shot === "REAR") return [t("Car in view"), "Number plate readable", "Sharp enough"];
    if (st.shot && EXT.includes(st.shot)) return [t("Car in view"), "Whole panel in frame", "Sharp enough"];
    return ["In view", "Sharp enough", "Light OK"];
  };
  const issueText = (code: string) => ISSUE[code] ? T(ISSUE[code]) : code === "DIR" ? T(SAY.dir) : code === "MOVE" ? T(SAY.move) : code === "SAME" ? T(SAY.same) : code;

  const finishHold = async (v: HTMLVideoElement, L: Look) => {
    const e = E.current, r = rec.current, st = stages[e.idx]; if (!r || !st) return;
    e.busy = true; setSPhase("check"); setHoldPct(1);
    try {
      const pool = e.cands.filter((x) => x.t >= r.now() - 2500);
      const c = pool.length ? pool.reduce((a, b) => (b.look.sharp > a.look.sharp ? b : a)) : await grab(v, L);
      if (!c) { setSPhase("aim"); return; }
      setShotUrl(URL.createObjectURL(c.blob));
      const found = await analyze(c, st, v);
      if (found.length === 0) {
        if (st.shot && st.kind !== "close") {
          markFrom(st.shot, c, e.holdStart);
          if (st.kind === "away" && EXT.includes(st.shot)) { const h = c.head; if (h !== null && e.lastHead !== null && EXT.indexOf(st.shot) > 0) { const d = turn(e.lastHead, h); if (e.dir === 0) e.dir = Math.sign(d); } if (h !== null) e.lastHead = h; }
        }
        if (st.part && !st.shot) setPartDone((d) => ({ ...d, [st.part!]: "done" }));
        try { navigator.vibrate?.(25); } catch { /* optional */ }
        const okLines = SAY.ok[lang === "hi" ? 1 : 0];
        say(okLines[Math.floor(Math.random() * okLines.length)]);
        setIssues([]); setSPhase("good");
        window.setTimeout(() => { if (sPhaseRef.current === "good" && E.current.idx === e.idx) advance(stages); }, 1300);
      } else {
        setIssues(found); setTries((n) => n + 1); setSPhase("bad");
        say(`${issueText(found[0])} ${lang === "hi" ? "फिर से कोशिश करें।" : "Let's try again."}`);
      }
    } finally { e.busy = false; }
  };

  useEffect(() => {   // while aiming: look for the car and say what to change. While holding: watch that the phone stays still and clear.
    if (phase !== "rec" || (sPhase !== "aim" && sPhase !== "hold")) return;
    const clock = window.setInterval(() => { const r = rec.current; if (r && !r.dead) setSecs(Math.round(r.now() / 1000)); }, 1000);
    const tick = window.setInterval(async () => {
      const e = E.current, v = videoRef.current, r = rec.current, st = stages[e.idx];
      if (!recReady.current || !v || !r || r.dead || !st || e.busy || (document.hidden && !simRef.current) || !land || v.readyState < 2) return;
      const now = Date.now(), dt = Math.min(now - e.last, 700); e.last = now;
      const L = look(v), rot = motion.current.rate;
      e.maxSharp = Math.max(e.maxSharp * 0.985, L.sharp);
      const dark = L.luma < 0.2, glare = L.glare >= 0.06, shaky = rot !== null && rot >= 22, soft = L.sharp < Math.max(30, 0.5 * e.maxSharp);
      const problem: keyof typeof HINT | null = glare ? "glare" : dark ? "dark" : shaky ? "shaky" : soft ? "blurry" : null;
      if (sPhaseRef.current === "aim") {
        if (simRef.current) return;
        let h = problem && problem !== "blurry" && problem !== "shaky" ? T(HINT[problem]) : "";
        if (wantsCar(st) && now - e.lastAim > 700) {
          e.lastAim = now;
          const box = await detectCar(v);
          setCarBox(box ? { x: box.x, y: box.y, w: box.w, h: box.h } : null);
          if (box === null && st.kind !== "close") h = h || (lang === "hi" ? "कार दिख नहीं रही।" : "I can't see the car yet.");
          else if (box && st.kind === "away") h = h || (box.area < 0.1 ? (lang === "hi" ? "थोड़ा पास आएँ।" : "A little closer.") : box.edges >= 1 && box.area > 0.5 ? (lang === "hi" ? "थोड़ा पीछे हटें।" : "Step back a little.") : "");
          else if (box && st.kind === "close") h = h || (box.area < 0.3 ? (lang === "hi" ? "और पास आएँ।" : "Come closer.") : "");
          setAimArrow(box && st.kind === "away" && !h ? boxArrow(box) : null);
        }
        setAimHint(h);
        if (h && now - e.lastSay > 12000) { e.badMs += 700; if (e.badMs > 2500) { e.badMs = 0; say(h); } } else if (!h) e.badMs = 0;
        return;
      }
      // holding after the tap
      if (!problem) {
        e.hold += dt; setHint(T(HINT.good));
        if (st.shot && now - e.lastGrab > 500) { e.lastGrab = now; const c = await grab(v, L); if (c) e.cands = [...e.cands.filter((x) => x.t > c.t - 2500), c]; }
      } else {
        e.hold = Math.max(0, e.hold - dt * 1.5); setHint(T(HINT[problem]));
        if (now - e.lastSay > 6000) { say(T(SAY[problem])); }
      }
      setHoldPct(Math.min(1, e.hold / st.hold));
      if (now - e.holdWall > st.hold + 9000) { setSPhase("aim"); setHint(""); say(lang === "hi" ? "ठीक से नहीं हो पाया। फिर से बटन दबाइए।" : "That didn't hold steady. Tap the button to try again."); return; }
      if (e.hold >= st.hold) await finishHold(v, L);
    }, 350);
    return () => { window.clearInterval(clock); window.clearInterval(tick); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, sPhase, stages, land, lang, voiceOn]);
  useEffect(() => {   // demo camera: press the shutter for the customer so the walkthrough can be watched
    if (phase === "rec" && sim && !previewCard && sPhase === "aim" && recOn && stages[stageIdx]) { const t = window.setTimeout(shutter, 1000); return () => window.clearTimeout(t); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, sim, sPhase, stageIdx, stages, recOn]);
  useEffect(() => {   // demo: hold the camera screen on one popup state so it can be looked at
    if (phase === "rec" && previewCard && recOn) { setShotUrl("/cars/creta.jpg"); setIssues(previewCard === "bad" ? ["CUT_OFF"] : []); setSPhase(previewCard); }
  }, [phase, previewCard, recOn]);
  useEffect(() => {   // torch, where the phone offers it
    const t = stream?.getVideoTracks?.()[0]; setTorchOk(!!(t as any)?.getCapabilities?.().torch);
  }, [stream]);
  const toggleTorch = async () => { const t = stream?.getVideoTracks?.()[0]; try { await (t as any)?.applyConstraints({ advanced: [{ torch: !torchOn }] }); setTorchOn((v) => !v); } catch { /* not supported */ } };

  useEffect(() => {   // phone locked or app switched: mark the gap, never stitch over it
    if (!["rec", "spin", "hub360"].includes(phase) || simRef.current) return;   // the demo runs on a drawn camera, so a hidden tab is not a real interruption
    let hiddenAt: number | null = null;
    const onVis = () => {
      const r = rec.current; if (!r || r.dead) return;
      if (!r.continuityRequired) return;
      if (document.hidden) {
        hiddenAt = r.now();
        gapsRef.current = [...gapsRef.current, { start_offset_ms: hiddenAt, end_offset_ms: null, reason: "page_hidden" }];
        void complete("The inspection recording was interrupted. This recording needs review; restart for a continuous inspection.");
        return;
      }
      lockScreen(); const alive = r.ensureRunning();
      if (hiddenAt !== null && alive) {
        const end = r.now();
        if (end - hiddenAt > 500) { gapsRef.current = [...gapsRef.current, { start_offset_ms: hiddenAt, end_offset_ms: end, reason: "page_hidden" }]; E.current.hold = 0; say(lang === "hi" ? "वापस स्वागत है। इसे फिर से स्थिर पकड़ें।" : "Welcome back. Let's hold this one steady again."); }
      }
      hiddenAt = null;
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, lang]);

  // ---------------------------------------------------------------- send
  const upload = async () => {
    setPhase("uploading"); setProgress(0); setErr(""); setUpNote("");
    try {
      const a = attempt.current!;
      const manifest = manifestFor(a, clip.current!);
      const kept = frames.current.filter((f) => marksRef.current.some((m) => m.frame_id === f.id));
      const uploadId = await resumableUpload(a.attempt_id, token, clip.current!, (s) => { setProgress(s.sent / s.total); setUpNote(s.note); });
      let res = await finalize(a.attempt_id, token, manifest, uploadId, kept);
      setReport(null); setCaseInfo(res); setPhase("result");
      for (let i = 0, wait = 1500; res.state === "ANALYZING" && i < 120; i++, wait = Math.min(wait * 1.3, 5000)) {
        await new Promise((r) => setTimeout(r, wait));
        try { res = await getStatus(res.case_id, token); setCaseInfo(res); } catch { /* transient */ }
      }
    } catch (e) { setErr((e as Error).message); setPhase("review"); }
  };
  const again = () => {   // retake video: straight back into the camera (the daylight check still runs inside startScan)
    Object.values(thumbs).forEach((u) => URL.revokeObjectURL(u));
    marksRef.current = []; setMarks([]); frames.current = []; clip.current = null; setClipUrl(""); setThumbs({}); setErr(""); setNote(""); setReport(null); setPhotos({});
    rec.current = null; recReady.current = false; startedRec.current = false; finishing.current = false; setChecks([false, false, false, false]);
    void startScan({ noSpin: true });
  };
  const startOver = async () => {   // demo mode only
    const c = await j<CustomerCase>(await fetch(`/api/demo/case/${caseInfo!.case_id}/reset`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }));
    setReport(null); setPhotos({}); setCaseInfo(c); setChecks([false, false, false, false]); setPhase("car");
  };
  const abortRec = async () => {   // the customer chose to stop the video check: throw the recording away and start again from the light check
    setConfirmStop(false); finishing.current = true; recReady.current = false;
    try { await rec.current?.stop(); } catch { /* already stopped */ }
    rec.current = null; stream?.getTracks().forEach((t) => t.stop()); setStream(null);
    wake.current?.release?.().catch?.(() => {}); wake.current = null; heading.current.stop(); motion.current.stop(); voice.current.stop(); leaveFullscreen();
    marksRef.current = []; setMarks([]); frames.current = []; setThumbs({}); startedRec.current = false; finishing.current = false; setPartMode(false); setSpinFrames([]);
    setPhase("plan");
  };
  const open360 = async () => {
    if (!report || !caseInfo) return;
    history.pushState({ g: "view360" }, ""); depth.current++; setView360(true);
    if (spinUrls.length === 0) {
      const urls = await Promise.all(report.views.map((v) => getFrameUrl(caseInfo.case_id, v as unknown as Noticed, token).catch(() => "")));
      setSpinUrls(urls);
    }
  };
  const signOut = () => { setToken(""); setCaseInfo(null); setMobile(""); setOtp(""); setReport(null); setLivePhoto(null); setRcResult(null); setPhase("login"); };
  const previewInspection = () => {
    setDemoPreview(true);
    if (rec.current) { rec.current.onDead = null; void rec.current.stop(); }
    streamRef.current?.getTracks().forEach(t => t.stop()); setStream(null);
    voice.current.stop(); heading.current.stop(); motion.current.stop();
    wake.current?.release?.().catch?.(() => {});
    setPhase("hub360");
  };
  const goBack = () => { if (returnUrl) location.href = returnUrl; };
  useEffect(() => {   // every required view is captured and analysed: send it, no extra confirmation screen
    if (phase !== "review" || !autoSend.current || err || !clip.current) return;
    const list = (cfg?.shots ?? []).filter((x) => required.length === 0 || required.includes(x.code));
    if (list.every((x) => marks.some((m) => m.shot_code === x.code && m.method !== "skipped"))) { autoSend.current = false; void upload(); }
  }, [phase, marks, cfg, err]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- screens
  const demoCar = demo && !demoFlow;   // demo mode on the normal sign-in: a fixed car block (photo, name, colour)
  const car = demoFlow ? { body: "suv" as const, colour: "white" } : demoCar ? { body: "suv" as const, colour: "blue" } : caseInfo?.car ?? { body: "hatch" as const, colour: "silver" };
  const model = demoFlow ? "Kia Sonet" : demoCar ? "Kia Sonet" : caseInfo?.vehicle?.split("·")[0]?.trim() ?? t("Your car");
  const langPick = <LanguageControl />;

  if (sim && params.get("spin") === "demo" && !splash) return <Spin360 frames={PHOTO_SLUGS.map((k) => `/cars/${k}.webp`)} labels={PHOTO_SLUGS.map((k) => k)} title="Demo 360" onClose={() => history.back()} />;   // demo only: look at the viewer with stock cut-outs
  if (splash || phase === "loading") return <Splash />;
  if (phase === "error") return (
    <div className="g-app"><main className="g-screen g-center" key={phase}>
      <div className="g-badge warn"><Icon n="alert" size={34} /></div>
      <h1>{err.includes("expired") || err.includes("valid") ? t("This link can't be opened") : t("Something went wrong")}</h1>
      <p className="g-sub" role="alert">{err.includes("expired") ? "It has expired. Ask your insurer to send a fresh one." : err || t("Please try again.")}</p>
      <div className="g-foot">{returnUrl && <button className="g-btn ghost" onClick={goBack}>{t("Back")}</button>}<button className="g-btn" onClick={() => location.reload()}>{t("Try again")}</button></div>
    </main></div>
  );

  if (phase === "login") return (
    <div className="g-app">{otpOk && <VerifiedOverlay />}<main className="g-screen lp" key={phase}>
      <div className="motor-login-brand"><InspectionBrand /><AccountPopover switchTo={{ label: t("Reviewer sign-in"), hint: t("For the team that checks cases"), href: "/review" }} /></div>
      <div className="g-hero login g-copy">
        <h1>{t("Inspect your car")}<br /><span className="lp-line">{t("without the hassle.").split(/(hassle|झंझट)/).map((part, i) => (i % 2 ? <em key={i} className="lp-blue">{part}</em> : part))}</span></h1>
        <AsciiHero />
      </div>
      <ol className="lp-steps" data-label={t("How It Works")}>
        <li><i className="ic blue"><svg viewBox="0 0 100 64" width="34" height="22" aria-hidden="true" fill="currentColor"><text x="43" y="40" textAnchor="middle" fontSize="38" fontWeight="900" fontFamily="system-ui, -apple-system, 'Arial Black', sans-serif" letterSpacing="-1.5">360</text><circle cx="82" cy="13" r="5" fill="none" stroke="currentColor" strokeWidth="3.4" /><path d="M2 36C6 50 28 56 50 54V46C33 47 16 43 9 33Z" /><path d="M48 39L66 51L48 63Z" /><path d="M66 49C82 48 94 42 99 33L91 32C86 39 77 43 66 43Z" /></svg></i><span>{t("Walk around")}</span></li>
        <li><i className="ic green"><svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 11V7.5A2.5 2.5 0 0 1 7.5 5H11" /><path d="M21 5h3.5A2.5 2.5 0 0 1 27 7.5V11" /><path d="M27 21v3.5a2.5 2.5 0 0 1-2.5 2.5H21" /><path d="M11 27H7.5A2.5 2.5 0 0 1 5 24.5V21" /><path d="M16 10.5v7" /></g><circle cx="16" cy="21.6" r="1.7" fill="currentColor" /></svg></i><span>{t("AI flags damage")}</span></li>
        <li><i className="ic amber"><svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="13" cy="11" r="4.6" /><path d="M4.5 26c.6-4.9 4-7.6 8.5-7.6 1.6 0 3 .3 4.2.9" /></g><circle cx="23.5" cy="22.5" r="6.2" fill="currentColor" /><path d="M20.4 22.6l2.2 2.2 4-4.3" fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" /></svg></i><span>{t("Reviewer confirms")}</span></li>
      </ol>
      {err && <p className="g-err" role="alert">{err}</p>}
      <div className="g-foot"><button className="g-btn" disabled={busyBtn} onClick={testLogin}>{busyBtn ? t("Signing in…") : t("Login")}</button></div>
    </main></div>
  );

  if (phase === "otp") return (
    <div className="g-app">{otpOk && <VerifiedOverlay />}<main className="g-screen" key={phase}>
      <Nav title={t("Verify")} onBack={() => back("login")} />
      <OtpScreen mobile={mobile} otp={otp} setOtp={setOtp} demoOtp={demoOtp} err={err} busy={busyBtn} match={match} onVerify={(v) => verify(v)} onResend={sendCode} onChangeNumber={() => back("login")} />
    </main></div>
  );

  if (phase === "rc" && caseInfo) return (
    <div className="g-app"><main className="g-screen" key={phase}>
      <Nav title="" onBack={() => { if (window.confirm(t("Sign out and go back?"))) signOut(); }} right={langPick} />
      <RcScreen caseId={caseInfo.case_id} token={token} onSkip={demo ? () => setPhase("car") : undefined}
        onRead={async (r) => {
          setRcResult(r); setCaseInfo((ci) => (ci ? { ...ci, rc: { state: "read", self_serve: ci.rc?.self_serve ?? true, fields: r.fields, chassis_last6: r.chassis_last6 } } : ci)); setConfirmCar("");
          const declaration = rcToDeclaration(r);   // a good scan goes straight to "Found your car": no second page that repeats what was just read
          if (declaration) { try { setCaseInfo(await declareVehicle(caseInfo.case_id, token, declaration)); setPhase("car"); return; } catch { /* the details page below lets the customer fix it */ } }
          setPhase("confirm");
        }} />
    </main></div>
  );

  if (phase === "confirm" && caseInfo) {
    const label = confirmCar || [rcResult?.fields.maker?.value, rcResult?.fields.model?.value].filter(Boolean).join(" ");
    const photo = carPhoto(label || caseInfo.vehicle, car.body);
    return (
      <div className="g-app"><main className="g-screen" key={phase}>
        <Nav title="" onBack={() => back("rc")} right={langPick} />
        <div className="vehicle-intro"><h1>{t("Is this your car?")}</h1><p>{t("Check what we read from your RC. Fix anything that is not right.")}</p></div>
        <Studio src={demoCar ? SONET_PHOTO : photo.src} cutout={demoCar ? false : photo.cutout} className="g-hero-stage" />
        <RcConfirm rc={rcResult} busy={declaring} err={err} onModel={(make, model) => setConfirmCar(`${make} ${model}`.trim())} onRetake={() => { setErr(""); setPhase("rc"); }}
          onConfirm={async (payload: DeclarePayload) => {
            setDeclaring(true); setErr("");
            try { const c = await declareVehicle(caseInfo.case_id, token, payload); setCaseInfo(c); setPhase("car"); }   // then "Start inspection"
            catch (e) { setErr((e as Error).message); } finally { setDeclaring(false); }
          }} />
      </main></div>
    );
  }

  if (phase === "car") {
    const reshoot = caseInfo?.state === "RESHOOT_REQUIRED";
    const done = FINISHED.includes(caseInfo?.state ?? "");
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const standalone = (navigator as any).standalone === true || window.matchMedia("(display-mode: standalone)").matches;
    const photo = carPhoto(caseInfo?.vehicle, car.body);
    const rows: [string, string, string][] = [[t("Registration"), caseInfo?.plate ?? "", "doc"]];
    if ((demoCar || demoFlow) && rcResult) {   // the fixed car above, the details of the scanned RC below
      const f = rcResult.fields, val = (x?: { value?: unknown }) => (x?.value === undefined || x.value === null || x.value === "" ? "" : String(x.value));
      rows.length = 0;
      const scanned: [string, string][] = [[t("Registration"), val(f.registration_no) || (caseInfo?.plate ?? "")], [t("Chassis number"), val(f.chassis_no) || (rcResult.chassis_last6 ? `…${rcResult.chassis_last6}` : "")], [t("Make and model"), [val(f.maker), val(f.model)].filter(Boolean).join(" ")], [t("Fuel"), val(f.fuel)], [t("Registration date"), val(f.registration_date)], [t("Owner"), val(f.owner_name)]];
      scanned.forEach(([k, v]) => { if (v) rows.push([k, v, "doc"]); });
    }
    if (caseInfo?.policy_no) rows.push([t("Policy"), caseInfo.policy_no, "shield"]);
    if (caseInfo?.mobile) rows.push([t("Mobile"), caseInfo.mobile, "phone"]);
    const swatch: Record<string, string> = { white: "#f4f5f7", silver: "#b9c2cf", grey: "#8a94a3", gray: "#8a94a3", black: "#1f2430", red: "#d64545", blue: "#3d68ad", maroon: "#7a2f3a", brown: "#7a5a45", green: "#3f7a5c", yellow: "#e3c04a", orange: "#e68a3a", beige: "#d6c8ae", golden: "#c9a85a" };
    return (
      <div className="g-app"><main className="g-screen" key={phase}>
        <Nav title="" onBack={returnUrl ? goBack : signOut} right={<button className="account-icon" aria-label={t("Account")} onClick={() => setPhase("account")}><Icon n="user" size={21} /></button>} />
        <div className="vehicle-intro"><h1>{t("Found your car.")}</h1><p>{t("Check the details below, then start your inspection.")}</p></div>
        <Studio src={demoFlow ? DEMO_CAR_PHOTO : demoCar ? SONET_PHOTO : livePhoto?.url ?? photo.src} cutout={demoFlow || demoCar ? false : livePhoto ? livePhoto.cutout !== false : photo.cutout} className="g-hero-stage">
          <span className="g-photo-chip"><i><Icon n="check" size={12} stroke={3} /></i>{t("Matched to your policy")}</span>
        </Studio>
        <div className="vehicle-model"><div><span>{t("Your vehicle")}</span><h2>{model}</h2><p className="vm-chips"><em>{t(BODY_NAME[car.body])}</em><em><i style={{ background: swatch[car.colour.toLowerCase()] ?? "#9aa4b2" }} />{t(car.colour.charAt(0).toUpperCase() + car.colour.slice(1))}</em>{car.year ? <em>{t("Model")} {car.year}</em> : null}</p></div></div>
        <dl className="g-card g-rows g-stagger">{rows.map(([k, v, ic]) => <div key={k}><dt><span className="row-ico"><Icon n={ic} size={17} /></span>{k}</dt><dd>{v}</dd></div>)}</dl>
        <p className="g-note"><Icon n="motion" size={18} />{t("First you'll see where to stand. Then one short video, and I'll guide you out loud.")}</p>
        {reshoot && caseInfo?.reshoot_labels?.length ? <div className="g-chips">{caseInfo.reshoot_labels.map((l) => <span className="g-chip warn" key={l}><Icon n="refresh" size={14} />{l}</span>)}</div> : null}
        {isIOS && !standalone && !tipHidden && (
          <div className="g-tip"><Icon n="info" size={20} /><p>{t("For the full-screen app: tap")} <b>{t("Share")}</b>{t(", then")} <b>{t("Add to Home Screen")}</b>.</p>
            <button className="g-x" aria-label="Dismiss" onClick={() => { setTipHidden(true); try { sessionStorage.setItem("tipHidden", "1"); } catch { /* optional */ } }}><Icon n="close" size={16} /></button></div>)}
        {done && <p className="g-warn" role="status">{caseInfo?.state === "DECIDED" ? "Your inspection is complete." : caseInfo?.state === "SURVEY_REQUIRED" ? "A surveyor will contact you." : "Your inspection has been sent and is being checked."}</p>}
        <div className="g-foot">
          {done ? <button className="g-btn" onClick={() => setPhase("result")}>{t("See status")}</button> : <button className="g-btn" onClick={() => (reshoot ? startScan({ noSpin: true }) : setPhase("prereq"))}>{t("Start inspection")}<Icon n="arrow" size={20} stroke={2.2} /></button>}
          {done && demo && <button className="g-btn ghost" onClick={startOver}>{t("Start over (demo)")}</button>}
        </div>
      </main></div>
    );
  }

  if (phase === "account") return (
    <div className="g-app"><main className="g-screen" key={phase}>
      <Nav title={t("Account")} onBack={() => back("car")} />
      <div className="g-hero"><h1>{t("Account")}</h1></div>
      <dl className="g-card g-rows"><div><dt>{t("Mobile")}</dt><dd>{caseInfo?.mobile ?? t("Signed in with a link")}</dd></div><div><dt>{t("Car")}</dt><dd>{model}</dd></div><div><dt>{t("Registration")}</dt><dd>{caseInfo?.plate}</dd></div></dl>
      <div className="g-card g-setrows">
        <div><span>{t("Guide language")}</span>{langPick}</div>
        <button className="g-toggle flat" onClick={() => setVoiceOn((v) => !v)} aria-pressed={voiceOn}><Icon n={voiceOn ? "volume" : "mute"} size={20} /><span>{t("Voice guide")}</span><i className={voiceOn ? "on" : ""} /></button>
      </div>
      <button className="g-btn ghost danger" onClick={signOut}>{t("Sign out")}</button>
      <details className="g-credits"><summary>{t("Photo credits")}</summary>
        <ul>{livePhoto?.author && <li><b>{t("your car")}</b> · {livePhoto.author.split(" ").slice(0, 4).join(" ")} · {livePhoto.license}</li>}{Object.entries(credits).map(([k, c]) => <li key={k}><b>{k}</b> · <a href={c.source} target="_blank" rel="noreferrer">{c.author.split(" ").slice(0, 4).join(" ")}</a> · {c.license}</li>)}</ul>
        <p>{t("Photos from Wikimedia Commons under the licenses shown. They show a typical car of your model; the colour may differ from yours.")}</p></details>
      <p className="g-foot-note">{t("AI inspector · demo")}</p>
    </main></div>
  );

  if (phase === "prereq") {
    const items: [React.ReactNode, string, string, string][] = [
      [<PolicyArt />, "amber", t("Last year's policy"), t("Keep it handy, if you had one.")],
      [<ChassisArt />, "blue", t("Chassis number"), t("Know where to find it on the car.")],
      [<SunArt />, "yellow", t("Open sunlight"), t("Not under a tree, or inside a garage, workshop, basement or parking lot.")],
      [<GlassArt />, "teal", t("Clean glass"), t("The windshield and windows are clean.")],
      [<PrivacyArt />, "green", t("Your car, your privacy"), t("This is my car, or I have the owner's OK. AI helps check the photos. It stays private and is used only for this inspection.")],
    ];
    const all = consent;
    return (
      <div className="g-app"><main className="g-screen" key={phase}>
        <Nav title="" onBack={() => back("car")} right={langPick} />
        <div className="g-hero"><h1>{t("Before you start")}</h1><p className="g-sub">{t("Please make sure each of these is true.")}</p></div>
        <ul className="g-prep">
          {items.map(([icon, tone, title, detail]) => <li key={title}><span className={`g-prep-ico ${tone}`} aria-hidden="true">{icon}</span><div><b>{title}</b><span>{detail}</span></div></li>)}
        </ul>
        <ul className="g-list">
          <li className="g-consent"><label><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span className="g-box"><Icon n="check" size={14} stroke={3} /></span><span>{t("I agree to all of the above and to the Terms and Conditions.")}</span></label></li>
        </ul>
        <div className="g-foot"><button className="g-btn" disabled={!all} onClick={() => setPhase("plan")}>{t("Continue")}</button></div>
      </main></div>
    );
  }

  if (phase === "plan") return (
    <div className="g-app"><main className="g-screen" key={phase}>
      <Nav title="" onBack={() => back("prereq")} right={langPick} />
      <div className="g-hero"><h1>{t("One easy step")}<br />{t("at a time.")}</h1><p className="g-sub">{t("A guided journey from your first walk-around to your final review.")}</p></div>
      <ul className="g-steps g-plan">
        <li><span className="g-ico"><Icon n="rotate" /></span><div><b>{t("Follow your route round the car")}</b><span>{t("You see a map first. Then walk round the car to your right, one view after another. Arrows and voice guide you.")}</span></div></li>
        <li><span className="g-ico"><Icon n="tap" /></span><div><b>{t("One photo per view")}</b><span>{t("Take one clear photo at each view. Tap the camera button when ready; follow the direction guide.")}</span></div></li>
        <li><span className="g-ico"><Icon n="check" /></span><div><b>{t("AI Inspector, then submit")}</b><span>{t("It checks every view and shows you where it noticed anything. Then you submit.")}</span></div></li>
      </ul>
      <ScanOverview shots={cfg?.shots ?? []} />
      <button className="g-toggle" onClick={() => setVoiceOn((v) => !v)} aria-pressed={voiceOn}><Icon n={voiceOn ? "volume" : "mute"} size={20} /><span>{t("Voice guide")}</span><i className={voiceOn ? "on" : ""} /></button>
      {err && <p className="g-err" role="alert">{err}</p>}
      <div className="g-foot"><button className="g-btn" onClick={() => { try { window.speechSynthesis?.cancel(); } catch { /* optional */ } setPhase("route"); }}>{t("Continue")}<Icon n="arrow" size={20} /></button></div>
    </main></div>
  );

  const routeShots = (cfg?.shots ?? []).filter((s) => (required.length === 0 || required.includes(s.code)) && !(demo && canScope(required) && exteriorOnly && SKIPPED_FOR_TEST.includes(s.code)));
  if (phase === "route") return <RouteMap shots={routeShots} busy={busyBtn} error={err}
    modelTest={demo && !demoFlow && canScope(required) ? { on: exteriorOnly, disabled: busyBtn, set: setExteriorOnly } : undefined}
    onBack={() => back("plan")} onStart={() => { if (!demoFlow) { void startScan(); return; }   // the real camera scan; the 3D virtual scan is only for /demo
      window.scrollTo(0, 0); setScanSent(null); setPhase("vscan"); }} night={demo && !demoFlow ? { on: nightOn, set: (v) => { setNightTest(v); setNightOn(v); } } : undefined} />;

  if (phase === "vscan") return <div className="g-app"><VirtualScan shots={orderShots(routeShots)} onBack={() => setPhase("route")} onSubmit={() => void startScan()} onFinish={() => {
    window.scrollTo(0, 0); setPhase("connect");
    if (scanSent && scanSent !== "failed") return;   // already in the queue
    if (!caseInfo || !token) { setScanSent("failed"); return; }
    setScanSent("sending"); sendDemoScan(caseInfo.case_id, token).then(setScanSent).catch(() => setScanSent("failed"));
  }} /></div>;   // /demo: Submit goes to the reviewer, and ends on the team page

  if (phase === "connect") return <div className="g-app"><ConnectScreen sent={scanSent} onBack={() => setPhase("vscan")} /></div>;



  if (phase === "night") return (
    <div className="g-app"><main className="g-screen g-center" key={phase}>
      <div className="g-badge dark"><Icon n="moon" size={34} /></div>
      <h1>{t("It's too dark right now")}</h1>
      <p className="g-sub">{t("Your phone says it's")} {day.label}{t(". This inspection needs good daylight, so please come back between")} <b>{day.opens}</b> {t("and")} <b>{day.closes}</b>.</p>
      <div className="g-foot">
        {demo && <button className="g-btn ghost" onClick={() => { setNightTest(true); setForceDay(true); setDay({ ...day, ok: true }); window.setTimeout(() => startScan(), 0); }}>{t("Continue anyway (demo)")}</button>}
        <button className="g-btn" onClick={() => back("plan")}>{t("OK")}</button>
      </div>
    </main></div>
  );

  if (phase === "spin") {
    const wide = landscape;
    const R = 36, C = 2 * Math.PI * R;
    const row = (ok: boolean | null, title: string, sub: string) => (<li className={ok === null ? "wait" : ok ? "ok" : "bad"}><span className="g-envdot">{ok === null ? <i className="g-spin xs" /> : <Icon n={ok ? "check" : "alert"} size={12} stroke={3} />}</span><b>{title}</b><em>{sub}</em></li>);
    return (
      <div className={`g-cam g-spincam ${wide ? "land" : "port"}`}>
        <Cam stream={stream} vref={videoRef} className="g-recvideo" />
        {stopModal()}
        {demo && <button className="g-demo-next" onClick={previewInspection}>{t("Done — continue (demo)")}</button>}
        {!land && (
          <div className="g-rotate" role="status">
            <span className="g-camok"><i />{t("Camera is on")}</span>
            <Icon n="rotate" size={34} /><b>{t("Turn your phone sideways")}</b><span>{t("I'll check your surroundings as soon as you do. If your iPhone has rotation lock on, switch it off in Control Centre.")}</span>
          </div>)}
        {land && (<>
          <div className="g-guide" aria-hidden><i /><i /><i /><i /></div>
          {spinBox && <i className={`g-carbox ${spinStep === "going" ? "go" : env.car === "ok" ? "" : "bad"}`} style={{ left: `${spinBox.x * 100}%`, top: `${spinBox.y * 100}%`, width: `${spinBox.w * 100}%`, height: `${spinBox.h * 100}%` }} aria-hidden />}
          <header className="g-camtop">
            {spinStep === "check"
              ? <button className="g-cbtn" onClick={() => abortRec()} aria-label={t("Back")}><Icon n="back" size={22} /></button>
              : <button className="g-cbtn" onClick={() => setConfirmStop(true)} aria-label={t("Close")}><Icon n="close" size={22} /></button>}
            <div className="g-step"><b>{spinStep === "check" ? t("Checking your surroundings") : t("360° scan")}</b><span>{spinStep === "check" ? t("Then we scan your car") : `${spinCount} of 24 frames · ${Math.round(spinDeg)}°`}</span></div>
            <div className="g-ctools"><button className="g-cbtn" onClick={() => { setVoiceOn((v) => !v); voice.current.stop(); }} aria-label={voiceOn ? t("Mute guide") : "Unmute guide"}><Icon n={voiceOn ? "volume" : "mute"} size={22} /></button></div>
          </header>
          {spinStep === "check" && (
            <ul className="g-env" aria-label="Surroundings">
              {row(sim ? true : day.ok, t("Time of day"), `${day.label} · ${day.ok || sim ? "daylight" : "dark"}`)}
              {row(env.light === "wait" ? null : env.light === "ok", t("Light"), env.light === "dark" ? t("Too dark") : env.light === "ok" ? t("Bright enough") : t("Looking…"))}
              {row(env.glare === "wait" ? null : env.glare === "ok", t("Reflections"), env.glare === "glare" ? t("Tilt the phone") : env.glare === "ok" ? t("Clear") : t("Looking…"))}
              {row(sim ? true : env.car === "wait" ? null : env.car === "ok", t("Car in view"), env.car === "none" ? t("Not found yet") : env.car === "ok" ? t("Found") : t("Looking…"))}
            </ul>)}
          {spinStep !== "check" && (
            <div className="g-dial big" aria-label={`${Math.round(spinDeg)} degrees`}>
              <svg viewBox="0 0 84 84"><circle cx="42" cy="42" r={R} fill="none" stroke="rgba(255,255,255,.22)" strokeWidth="5" /><circle cx="42" cy="42" r={R} fill="none" stroke={spinStep === "done" ? "#34e0a1" : "#5cd0ff"} strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - spinDeg / 360)} transform="rotate(-90 42 42)" /></svg>
              <b>{Math.round(spinDeg)}°</b><span className="g-turn"><Icon n="refresh" size={14} /></span>
            </div>)}
          <div className="g-say"><span>{spinMsg || caption}</span>{spinStep === "check" && !envReady && !sim && <em>{env.light === "dark" ? T(HINT.dark) : env.glare === "glare" ? T(HINT.glare) : env.car === "none" ? (lang === "hi" ? "कार को फ्रेम में लाएँ।" : "Fit the whole car in view.") : ""}</em>}</div>
          <section className="g-dock">
            <span className="g-slot" />
            <button className={`g-shutter go ${spinStep}`} onClick={startSpin} disabled={spinStep !== "check" || (!envReady && !sim)} aria-label="Start the 360 scan">
              <svg viewBox="0 0 84 84" width="84" height="84" aria-hidden><circle cx="42" cy="42" r={R} fill="none" stroke="rgba(255,255,255,.45)" strokeWidth="5" /><circle cx="42" cy="42" r={R} fill="none" stroke="#34c759" strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - spinDeg / 360)} transform="rotate(-90 42 42)" /></svg>
              <span className="core"><b>{spinStep === "check" ? "360" : spinStep === "going" ? "↺" : "✓"}</b></span>
            </button>
            <span className="g-slot" />
          </section>
        </>)}
      </div>
    );
  }

  if (phase === "hub360" && cfg && ((demo && demoPreview) || (stream && attempt.current))) return <><div className="g-modal-fix">{stopModal()}</div><AsyncScans
    sensors={{ heading: heading.current, motion: motion.current }}
    consentExternalVision={consent}
    nightDemo={demo}   // demo deployments: the live camera checks only advise (the shutter is never blocked), so the model can be tested; off when demo mode is off
    simulation={sim}
    continuousEvidence={!(demo && demoPreview)}
    autoWalk={!(demo && demoPreview)}
    onExit={() => setConfirmStop(true)}
    demoPreview={demo && demoPreview}
    report3d={!demoFlow}   // the 3D damage page after the AI is the main flow only; /demo keeps its earlier behaviour
    carName={model} plate={caseInfo?.plate} mobile={caseInfo?.mobile ?? undefined} caseId={caseInfo?.case_id}
    attemptId={attempt.current?.attempt_id ?? "demo-preview"} token={token} stream={stream}
    shots={cfg.shots.filter(s => demoPreview || required.length === 0 || required.includes(s.code))}
    onStart={() => { const r = rec.current; if (!r || r.dead) throw new Error("The evidence recording stopped. Restart the inspection before recording more sections."); r.requireContinuity(); if (!r.ensureRunning()) throw new Error("The camera stopped. Restart this inspection."); return r.now(); }}
    onPause={() => { /* section recording ends; master evidence deliberately stays on */ }}
    onCaptured={(shot, blob, start, quality, hash, captureAt, method) => {
      markFrom(shot, { blob, t: captureAt ?? rec.current?.now() ?? 0, look: quality, hash, head: heading.current.get() }, start, method);
    }}
    onComplete={() => { autoSend.current = true; setShowDetails(false); void complete(); }}
  /></>;

  if (phase === "hub360") {
    const hasSpin = spinFrames.length >= 8;
    const chips = [...reqParts, ...PARTS.filter((p) => !p.shot)];
    const all = greenCount === reqParts.length;
    return (
      <div className="g-hubscreen">
        {stopModal()}
        <header className="g-camtop g-hubtop">
          <button className="g-cbtn g-hubback" onClick={() => setConfirmStop(true)} aria-label={t("Back")}><Icon n="back" size={22} /></button>
          <div className="g-step"><b>{model}</b><span>{all ? "All parts are green" : "Tap a glowing part"}</span></div>
          <i aria-hidden />
        </header>
        <div className="g-hubmain">
          {hasSpin
            ? <Hub360 frames={spinFrames} states={partStates} justDone={justDone} focus={focus} onPick={openPart} />
            : <div className="g-partlist">{reqParts.map((p) => <button key={p.id} className={`g-pcard ${partStates[p.id]}`} onClick={() => openPart(p)}><span>{partStates[p.id] === "done" ? <Icon n="check" size={16} stroke={3} /> : null}</span><b>{p.short}</b></button>)}</div>}
        </div>
        <section className="g-tray">
          <div className="g-chiprow" role="list">
            {chips.map((p) => <button key={p.id} role="listitem" className={`g-tchip ${partStates[p.id]}`} onClick={() => { setFocus({ id: p.id, n: Date.now() }); window.setTimeout(() => openPart(p), hasSpin ? 380 : 0); }}><i />{p.short}</button>)}
          </div>
          <div className="g-traybar">
            <div className="g-gbar" aria-label={`${greenCount} of ${reqParts.length} parts done`}><i style={{ width: `${(greenCount / Math.max(1, reqParts.length)) * 100}%` }} /></div>
            {all
              ? <button className="g-btn go" onClick={() => complete()}>{t("All green. Send for checking")}</button>
              : <button className="g-link small" onClick={() => { if (window.confirm("Send what you have? We'll ask for the missing parts afterwards.")) complete(); }}>{t("Send what I have")}</button>}
          </div>
        </section>
      </div>
    );
  }

  if (phase === "rec") {
    const st = stages[stageIdx];
    const mm = String(Math.floor(secs / 60)).padStart(2, "0"), ss = String(secs % 60).padStart(2, "0");
    const R = 36, C = 2 * Math.PI * R;
    const frozen = !!shotUrl && (sPhase === "check" || sPhase === "good" || sPhase === "bad");
    const wide = landscape;
    return (
      <div className={`g-cam ${wide ? "land" : "port"}`} data-preview={previewCard ?? undefined}>
        <Cam stream={stream} vref={videoRef} className="g-recvideo" />
        {frozen && <img className="g-frozen" src={shotUrl} alt="The photo just taken" />}
        {confirmStop && (
          <div className="g-modalback" role="alertdialog" aria-label={t("Stop the video check?")}>
            <div className="g-modal"><b>{t("Stop the video check?")}</b><span>{t("Your recording so far will be thrown away.")}</span>
              <button className="g-btn" onClick={() => setConfirmStop(false)}>{t("Keep going")}</button><button className="g-btn ghost danger" onClick={abortRec}>{t("Stop")}</button></div>
          </div>)}
        {!land && (
          <div className="g-rotate" role="status">
            <span className="g-camok"><i />{t("Camera is on")}</span>
            <Icon n="rotate" size={34} /><b>{t("Turn your phone sideways")}</b><span>{t("I'll start as soon as you do. If your iPhone has rotation lock on, switch it off in Control Centre.")}</span>
          </div>)}
        {land && st && (<>
          {!frozen && <div className="g-guide" aria-hidden><i /><i /><i /><i /></div>}
          {aimArrow && sPhase === "aim" && <ArrowHint dir={aimArrow.dir} msg={t(aimArrow.msg)} />}
          {carBox && sPhase === "aim" && <i className="g-carbox" style={{ left: `${carBox.x * 100}%`, top: `${carBox.y * 100}%`, width: `${carBox.w * 100}%`, height: `${carBox.h * 100}%` }} aria-hidden />}
          <header className="g-camtop">
            <button className="g-cbtn" onClick={() => (partMode ? leavePart() : setConfirmStop(true))} aria-label={partMode ? "Back to the 360" : t("Close")}><Icon n={partMode ? "back" : "close"} size={22} /></button>
            <div className="g-step"><b>{T(st.title)}</b><span>{partMode ? "Part photo" : `Step ${stageIdx + 1} of ${stages.length}`} · {mm}:{ss}</span></div>
            <div className="g-ctools">
              {demo && sPhase === "aim" && st.shot && DEMO_BYPASS.includes(st.shot) && <button className="g-cbtn" style={{ width: "auto", padding: "0 12px", fontSize: 13, fontWeight: 600 }} onClick={demoBypass} aria-label="Skip this view (demo)">Skip (demo)</button>}
              {torchOk && <button className={`g-cbtn ${torchOn ? "on" : ""}`} onClick={toggleTorch} aria-label="Torch" aria-pressed={torchOn}><Icon n="sun" size={22} /></button>}
              <button className="g-cbtn" onClick={() => { setVoiceOn((v) => !v); voice.current.stop(); }} aria-label={voiceOn ? t("Mute guide") : "Unmute guide"}><Icon n={voiceOn ? "volume" : "mute"} size={22} /></button>
            </div>
          </header>
          {(sPhase === "aim" || sPhase === "hold") && (
            <div className="g-say"><span>{sPhase === "hold" ? (hint || T(HINT.good)) : (caption || T(st.say))}</span>{sPhase === "aim" && aimHint && <em>{aimHint}</em>}</div>)}
          {(sPhase === "check" || sPhase === "good" || sPhase === "bad") && (
            <div className={`g-result ${sPhase}`} role="status" key={`${stageIdx}-${sPhase}`}>
              <div className="g-rthumb">{shotUrl && <img src={shotUrl} alt="" />}{sPhase === "check" && <i className="g-scan" />}
                {sPhase === "good" && <svg viewBox="0 0 24 24" className="g-draw" aria-hidden><circle cx="12" cy="12" r="10" /><path d="M7 12.5l3.2 3.2L17 9" /></svg>}</div>
              <div className="g-rbody">
                <b>{sPhase === "check" ? "Checking your photo" : sPhase === "good" ? "Looks good" : "Let's retake this one"}</b>
                {sPhase === "bad" && <p className="g-reason">{issueText(issues[0])}</p>}
                {sPhase !== "bad" && <ul className="g-rows2">{checkRows(st).map((r, n) => <li key={r} style={{ animationDelay: `${n * 0.5}s` }} className={sPhase === "good" ? "ok" : ""}><span>{sPhase === "good" ? <Icon n="check" size={13} stroke={3} /> : <i className="g-spin xs" />}</span>{r}</li>)}</ul>}
                {sPhase === "bad" && issues.length > 1 && <ul className="g-rows2 bad">{issues.slice(1).map((c) => <li key={c} className="x"><span><Icon n="alert" size={12} stroke={3} /></span>{issueText(c)}</li>)}</ul>}
                {sPhase === "good" && <div className="g-bar" aria-label={`Step ${stageIdx + 1} of ${stages.length}`}><i style={{ width: `${((stageIdx + 1) / stages.length) * 100}%` }} /></div>}
                {sPhase === "bad" && <div className="g-ractions2"><button className="g-btn" onClick={retake}><Icon n="camera" size={20} />{t("Retake")}</button>{tries >= 2 && <button className="g-link small" onClick={skipStage}>{t("Can't get this one")}</button>}</div>}
                {sPhase === "good" && <button className="g-link small next" onClick={() => advance(stages)}>{t("Next")}</button>}
              </div>
            </div>)}
          <section className="g-dock">
            <span className="g-slot" />
            <button className={`g-shutter ${sPhase}`} onClick={shutter} disabled={sPhase !== "aim"} aria-label="Take photo">
              <svg viewBox="0 0 84 84" width="84" height="84" aria-hidden><circle cx="42" cy="42" r={R} fill="none" stroke="rgba(255,255,255,.45)" strokeWidth="5" />
                <circle cx="42" cy="42" r={R} fill="none" stroke="#34c759" strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - holdPct)} style={{ transition: "stroke-dashoffset .3s linear" }} /></svg>
              <span className="core" />
            </button>
            <span className="g-slot" />
          </section>
        </>)}
      </div>
    );
  }

  if (phase === "review") {
    const list = (cfg?.shots ?? []).filter((s) => required.length === 0 || required.includes(s.code));
    const got = list.filter((s) => marks.some((m) => m.shot_code === s.code && m.method !== "skipped")).length;
    return (
      <div className="g-app"><main className="g-screen" key={phase}>
        <Nav title={t("Review")} onBack={() => { if (window.confirm("Discard this recording and start again?")) again(); }} />
        <div className="g-hero"><h1>{got === list.length ? t("All captured") : t("Almost there")}</h1><p className="g-sub">{got === list.length ? t("Every photo is clear. Ready to send.") : `${got} of ${list.length} photos. We'll ask for the missing ones after you send.`}</p></div>
        <div className="g-grid">
          {list.map((s) => { const m = marks.find((x) => x.shot_code === s.code); const ok = m && m.method !== "skipped" && thumbs[s.code];
            return ok ? <div className="g-th" key={s.code}><img src={thumbs[s.code]} alt={t(nameOf(s.code))} /><span>{nameOf(s.code)}</span></div> : <div className="g-th miss" key={s.code}><span>{nameOf(s.code)}</span><em>{t("Missing")}</em></div>; })}
        </div>
        {note && <p className="g-warn" role="status">{note}</p>}
        {err && <p className="g-err" role="alert">{err}</p>}
        {clipUrl && <details className="g-details"><summary>{t("Watch my video")}</summary><video src={clipUrl} controls playsInline muted /></details>}
        <div className="g-foot"><button className="g-btn" onClick={upload}>{err ? t("Try sending again") : t("Send for checking")}</button><button className="g-link" onClick={again}>{t("Retake video")}</button></div>
      </main></div>
    );
  }

  if (phase === "uploading") {
    const R = 62, C = 2 * Math.PI * R;
    return (
      <div className="g-app"><main className="g-screen g-center" key={phase}>
        <div className="g-bigring"><svg viewBox="0 0 150 150" width="150" height="150"><circle cx="75" cy="75" r={R} fill="none" stroke="#e5e5ea" strokeWidth="8" /><circle cx="75" cy="75" r={R} fill="none" stroke="#0071e3" strokeWidth="8" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - progress)} style={{ transition: "stroke-dashoffset .3s" }} /></svg><b>{Math.round(progress * 100)}%</b></div>
        <h1>{t("Sending it over")}</h1>
        <p className="g-sub" role="status">{upNote ? "Signal wobbly? No worries. We'll pick up where we left off." : "Keep this screen open for a moment."}</p>
      </main></div>
    );
  }

  // result
  const st = caseInfo?.state;
  const analyzing = st === "ANALYZING";
  const retakeN = report ? Object.values(report.shots).filter((v) => v === "retake").length : 0;
  const lines = ["Going over every angle…", "Reading the number plate…", "Checking the lights and glass…", "Nearly there…"];
  const title = analyzing ? t("Checking your car") : st === "DECIDED" ? (caseInfo?.decision === "REJECT" ? t("Not approved") : caseInfo?.decision === "APPROVE_WITH_EXCLUSIONS" ? t("Approved with exclusions") : caseInfo?.decision === "APPROVE" ? t("Approved") : "You're all set") : st === "RESHOOT_REQUIRED" ? "A few retakes" : st === "SURVEY_REQUIRED" ? "We'll come to you" : st === "REVIEW_PENDING" ? (demoFlow ? t("AI analysis complete") : t("Sent to reviewer")) : "Thank you";
  const sub = analyzing ? lines[checkLine] : st === "RESHOOT_REQUIRED" ? (retakeN ? `${retakeN} ${retakeN === 1 ? "photo needs" : "photos need"} another go.` : caseInfo?.message) : st === "REVIEW_PENDING" ? (demoFlow ? t("Your inspection has been sent for human review. We will update you here.") : t("A reviewer will take about 1 hour to review your inspection.")) : caseInfo?.message;
  return (
    <div className="g-app"><main className="g-screen" key={phase}>
      <Nav title={t("Status")} onBack={analyzing ? undefined : () => { history.replaceState({ g: "car" }, ""); depth.current = 0; setPhase("car"); }} />
      <div className="g-hero center">
        <div className={`g-badge ${analyzing ? "" : st === "RESHOOT_REQUIRED" || caseInfo?.decision === "REJECT" ? "warn" : "ok"}`}>{analyzing ? <div className="g-spin" /> : <Icon n={caseInfo?.decision === "REJECT" ? "close" : st === "RESHOOT_REQUIRED" ? "refresh" : st === "SURVEY_REQUIRED" ? "user" : "check"} size={34} stroke={2.2} />}</div>
        <h1>{title}</h1><p className="g-sub" role="status">{sub}</p>
      </div>
      {(st === "REVIEW_PENDING" || st === "DECIDED") && <ol className="g-track" aria-label={t("Where your inspection is")}>
        {([["Submitted", "done"], ["In review", st === "DECIDED" ? "done" : "now"], ["Decided", st === "DECIDED" ? "done" : "next"]] as const).map(([label, state]) =>
          <li key={label} className={state} aria-current={state === "now" ? "step" : undefined}><i>{state === "done" ? <Icon n="check" size={13} stroke={3} /> : null}</i><span>{t(label)}</span></li>)}
      </ol>}
      {st === "RESHOOT_REQUIRED" && (caseInfo?.reshoot_labels?.length ?? 0) > 0 && <div className="g-chips center">{(caseInfo?.reshoot_labels ?? []).map((l) => <span className="g-chip warn" key={l}><Icon n="refresh" size={14} />{l}</span>)}</div>}
      {caseInfo?.cover?.text && !analyzing && <div className="g-chips center"><span className="g-chip ok"><Icon n="shield" size={14} />{caseInfo.cover.text} {caseInfo.cover.third_party}</span></div>}
      {!analyzing && report && (report.views?.length ?? 0) >= 4 && (st !== "REVIEW_PENDING" || showDetails) && (
        <button className="g-360card" onClick={open360}><span className="g-360ico"><Icon n="rotate" size={22} /></span><div><b>{t("See your car in 360°")}</b><span>{t("Turn it with your finger, from your own photos.")}</span></div><Icon n="arrow" size={18} /></button>)}
      {view360 && createPortal(spinUrls.filter(Boolean).length >= 4
        ? <Spin360 frames={spinUrls.filter(Boolean)} labels={(report?.views ?? []).filter((_, i) => spinUrls[i]).map((v) => nameOf(v.shot))} title={model} onClose={() => history.back()} />
        : <div className="g-360"><div className="g-360load"><i className="g-spin" />{t("Loading your photos…")}</div></div>, document.body)}
      {!analyzing && report && caseInfo && token && (st !== "REVIEW_PENDING" || showDetails) && <AskCard caseId={caseInfo.case_id} token={token} />}
      {!analyzing && report && report.noticed.length > 0 && (st !== "REVIEW_PENDING" || showDetails) && (
        <section className="g-finds"><h2>{t("What we noticed")}</h2><p className="g-sub small">{t("A first look from your photos. A person confirms it before anything changes.")}</p>
          {report.noticed.map((n: Noticed) => (
            <article className="g-find" key={`${n.shot}-${n.frame_id}-${n.title}`}>
              <div className="g-shot">{photos[n.frame_id] ? <img src={photos[n.frame_id]} alt={`Your photo of ${nameOf(n.shot)}`} /> : <div className="g-skel" />}
                {n.box && <i style={{ left: `${n.box.x * 100}%`, top: `${n.box.y * 100}%`, width: `${n.box.w * 100}%`, height: `${n.box.h * 100}%` }} />}</div>
              <div><b><Icon n="alert" size={16} />{n.title}</b><span>{n.where ? `On the ${n.where}. ` : ""}{t("We saw this in your photo of")} {nameOf(n.shot).toLowerCase()}.</span></div>
            </article>))}
        </section>)}
      <div className="g-foot">
        {st === "RESHOOT_REQUIRED" && <button className="g-btn" onClick={again}><Icon n="camera" />{t("Retake")} {retakeN || ""} {retakeN === 1 ? "photo" : "photos"}</button>}
        {st === "REVIEW_PENDING" && <>
          <button className="g-btn" onClick={demoFlow ? () => { history.replaceState({ g: "car" }, ""); depth.current = 0; setPhase("car"); } : goHome}>{t("Back to home")}</button>
          {!showDetails && <button className="g-btn ghost" onClick={() => setShowDetails(true)}>{t("View inspection details")}</button>}
        </>}
        {returnUrl && !analyzing && st !== "RESHOOT_REQUIRED" && <button className="g-btn ghost" onClick={goBack}>{t("Back to my policy")}</button>}
      </div>
    </main></div>
  );
}
