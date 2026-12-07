import { useEffect, useState } from "react";
import QRCode from "qrcode";
import "./demo.css";

/** One page for showing the inspection: a phone on the left running a camera-less demo, and the real thing for an iPhone on the right. */
export default function Demo() {
  const [links, setLinks] = useState<{ phone_login: string; base: string; demo_mobile: string } | null>(null);
  const [qr, setQr] = useState("");
  const [land, setLand] = useState(false);
  const [run, setRun] = useState(0);
  const [err, setErr] = useState("");

  useEffect(() => { document.body.classList.add("g-body"); return () => document.body.classList.remove("g-body"); }, []);
  useEffect(() => {
    fetch("/api/demo/links").then((r) => (r.ok ? r.json() : Promise.reject(new Error("Demo mode is off on this server")))).then(async (l) => {
      // behind the dev server the API sees plain http on another port: use the scheme and port this page was opened with
      const u = new URL(l.phone_login); u.protocol = location.protocol; u.port = location.port; l.phone_login = u.toString();
      setLinks(l); setQr(await QRCode.toDataURL(l.phone_login, { margin: 1, width: 360, color: { dark: "#1d1d1f", light: "#ffffff" } }));
    }).catch((e) => setErr((e as Error).message));
  }, []);

  return (
    <div className="dm-app">
      <section className="dm-left">
        <div className={`dm-phone ${land ? "land" : ""}`}>
          <div className="dm-notch" aria-hidden />
          <iframe key={`${run}-${land}`} title="Inspection on a phone" src="/login?sim=1&auto=1" allow="autoplay" />
        </div>
        <div className="dm-controls">
          <button onClick={() => setRun((n) => n + 1)}>Restart</button>
          <button onClick={() => setLand((v) => !v)}>{land ? "Portrait" : "Landscape"}</button>
        </div>
        <p className="dm-note">Demo view: a drawn camera stands in for the real one, and the guide completes each step by itself.</p>
      </section>
      <section className="dm-right">
        <p className="dm-eyebrow">Try it on your iPhone</p>
        <h1>Scan to open the real thing</h1>
        {err && <p className="dm-err">{err}</p>}
        {qr && <img className="dm-qr" src={qr} alt="QR code to open the inspection on your phone" />}
        {links && <p className="dm-url">{links.phone_login}</p>}
        <ol className="dm-steps">
          <li>iPhone and this computer on the <b>same Wi-Fi</b>.</li>
          <li>Open the camera app, point it at the code, tap the link.</li>
          <li>Safari warns about the certificate (it's our own, on your network). Tap <b>Show Details</b>, then <b>visit this website</b>.</li>
          <li>Tap <b>Test login (demo)</b>. Allow the <b>camera</b> and <b>motion</b> when asked.</li>
          <li>Turn the phone <b>sideways</b> when the video check starts. Outside, in daylight, is best.</li>
        </ol>
        <p className="dm-note">If the page never loads on the phone, the Mac's firewall is the usual cause: allow Python to accept incoming connections.</p>
      </section>
    </div>
  );
}
