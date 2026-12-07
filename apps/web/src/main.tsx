import React, { lazy, Suspense } from "react";
import { LanguageProvider } from "./i18n";
import { createRoot } from "react-dom/client";
const Capture = lazy(() => import("./Capture"));
const CamTest = lazy(() => import("./CamTest"));
const Review = lazy(() => import("./Review"));
const Insurer = lazy(() => import("./Insurer"));
const Inbox = lazy(() => import("./Inbox"));
const Flow = lazy(() => import("./Flow"));
const Preview = lazy(() => import("./Preview"));
const HostApp = lazy(() => import("./HostApp"));
import Guided from "./Guided";
const Demo = lazy(() => import("./Demo"));
const ReportDemo = lazy(() => import("./ReportDemo"));
const ScanDemo = lazy(() => import("./ScanDemo"));
const ConnectScreen = lazy(() => import("./ConnectScreen"));
import "./styles.css";
import "./apple-type.css";

const p = location.pathname;
const fake = new URLSearchParams(location.search).get("fakecam") === "1";

function Landing() {
  return (
    <main className="screen">
      <h1>PS-03 motor self-inspection</h1>
      <p className="badge warn">Demo build. Demo cases only; policy state is simulated.</p>
      <h2>Start here</h2>
      <ul className="plain">
        <li><a href="/app"><b>Your app: the Car inspection card</b>, where the customer starts</a></li>
        <li><a href="/preview"><b>Phone preview</b>: every page, one after another, inside a phone frame (camera bypassed)</a></li>
        <li><a href="/flow"><b>The whole flow</b>: insurer → SMS link → customer → analysis → reviewer → webhook → cover (10 steps, each links to a working page)</a></li>
        <li><a href="/insurer">Insurer policy system (simulated): request an inspection, watch status, webhooks and cover</a></li>
        <li><a href="/inbox">Customer's phone inbox (simulated SMS): where the link arrives</a></li>
      </ul>
      <h2>Customer</h2>
      <ul className="plain">
        <li><a href="/demo">Demo (phone view + QR for iPhone)</a></li>
        <li><a href="/login">Customer sign-in</a></li>
      </ul>
      <h2>Staff</h2>
      <ul className="plain">
        <li><a href="/review">Staff console (token needed)</a></li>
        <li><a href="/docs">API documentation</a></li>
      </ul>
    </main>
  );
}

/** If a screen ever fails to draw, show a plain message instead of a white page. */
class Boundary extends React.Component<{ children: React.ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div style={{ minHeight: "100dvh", display: "grid", placeContent: "center", gap: 12, padding: 28, textAlign: "center", background: "#fff", color: "#1d1d1f", fontFamily: "-apple-system, system-ui, sans-serif" }}>
        <b style={{ fontSize: 22 }}>Something went wrong</b>
        <span style={{ color: "#6e6e73" }}>Please try again.</span>
        <button onClick={() => location.reload()} style={{ height: 50, borderRadius: 14, border: 0, background: "#0071e3", color: "#fff", fontSize: 17, fontWeight: 600 }}>Reload</button>
        <small style={{ color: "#aeaeb2", wordBreak: "break-word" }}>{String(this.state.err.message).slice(0, 160)}</small>
      </div>
    );
  }
}

const m = p.match(/^\/c\/([\w-]+)/);
/** Every page opens at the very top. When the page's <main> is replaced by the next screen, the scroll position is reset at once
 * (before the screen is painted), so a new page never opens half-way down from where the last one was scrolled. */
/** --sp (0 to 1) follows the page scroll so every top bar shows its bottom line only once content slides under it. */
{
  const root = document.documentElement;
  const sp = () => root.style.setProperty("--sp", String(Math.min(1, Math.max(0, (window.scrollY || root.scrollTop || 0) / 48))));
  sp(); window.addEventListener("scroll", sp, { passive: true });
}
try { history.scrollRestoration = "manual"; } catch { /* optional */ }
{
  let lastMain: Element | null = null;
  const toTop = () => {
    const m = document.querySelector("main");
    if (m === lastMain) return;
    lastMain = m;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
    document.documentElement.scrollTop = 0; document.body.scrollTop = 0;
  };
  new MutationObserver(toTop).observe(document.getElementById("root")!, { childList: true, subtree: true });
}
// The customer's phone opens the app itself: no hub page, no phone-frame mock-up (those are for a laptop).
const isPhone = window.matchMedia("(max-width: 700px)").matches;
const isDemoFlow = p === "/demo" || p === "/demo/";   // /demo is the full walk-through, on phones and laptops alike
// On a laptop the demo and reviewer pages open inside the phone frame (public/iphone.html), like FocusMate's. A phone opens them directly.
if (!isPhone && window.top === window.self && /^\/(demo|scan-demo|report-demo|review)\/?$/.test(p)) location.replace("/iphone.html#" + p + location.search);
if (isPhone && (p === "/preview" || p === "/app")) history.replaceState(null, "", "/login");
createRoot(document.getElementById("root")!).render(
  <React.StrictMode><LanguageProvider><Boundary><Suspense fallback={<main className="screen" role="status">Opening inspection…</main>}>
    {isDemoFlow ? <Boundary><Guided demoFlow /></Boundary> : p === "/" || p === "/app" || (isPhone && (p.startsWith("/demo") || p.startsWith("/preview"))) ? <Boundary><Guided /></Boundary> : p.startsWith("/demo") ? <Demo /> : p.startsWith("/login") ? <Boundary><Guided /></Boundary> : m && !new URLSearchParams(location.search).get("mode") ? <Boundary><Guided code={m[1]} /></Boundary> : m ? <Capture code={m[1]} fake={fake} /> : p.startsWith("/camtest") ? <CamTest fake={fake} /> : p.startsWith("/review") ? <Review /> : p.startsWith("/insurer") ? <Insurer /> : p.startsWith("/inbox") ? <Inbox /> : p.startsWith("/report-demo") ? <ReportDemo /> : p.startsWith("/scan-demo") ? <ScanDemo /> : p.startsWith("/team") ? <div className="g-app"><ConnectScreen onBack={() => { location.href = "/"; }} /></div> : p.startsWith("/flow") ? <Flow /> : p.startsWith("/preview") ? <Preview /> : p.startsWith("/app") ? <HostApp /> : <Landing />}
  </Suspense></Boundary></LanguageProvider></React.StrictMode>,
);
