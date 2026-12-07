import { useRef, useState } from "react";
import { SilentRecorder, explainCameraError, openCamera, pickMimeType } from "./recorder";

/** Riskiest path #1: rear camera -> short silent clip -> playback. No account, nothing leaves the phone. */
export default function CamTest({ fake }: { fake: boolean }) {
  const v = useRef<HTMLVideoElement>(null);
  const [log, setLog] = useState<Record<string, string | number | boolean>>({
    secureContext: window.isSecureContext, mediaRecorder: typeof MediaRecorder !== "undefined", chosenMimeType: pickMimeType() || "(none)",
  });
  const [err, setErr] = useState(""); const [url, setUrl] = useState(""); const [busy, setBusy] = useState(false);

  const run = async () => {
    setErr(""); setUrl(""); setBusy(true);
    try {
      const cam = await openCamera(fake);
      v.current!.srcObject = cam.stream; v.current!.muted = true; await v.current!.play();
      const r = new SilentRecorder(cam.stream);
      await r.start();
      await new Promise((res) => setTimeout(res, 5000));
      const blob = await r.stop();
      cam.stream.getTracks().forEach((t) => t.stop());
      v.current!.srcObject = null;
      setUrl(URL.createObjectURL(blob));
      setLog((l) => ({ ...l, ...cam.info, recordedMimeType: blob.type, sizeKB: Math.round(blob.size / 1024), clipSeconds: 5 }));
    } catch (e) { setErr(explainCameraError(e)); } finally { setBusy(false); }
  };
  return (
    <main className="screen">
      <h1>Camera test</h1>
      <p>Opens the rear camera, records 5 silent seconds and plays them back. Nothing is uploaded.</p>
      <video ref={v} playsInline muted className="playback" aria-label="Live camera preview" style={{ display: url ? "none" : "block" }} />
      {url && <video src={url} controls playsInline muted className="playback" aria-label="Playback" />}
      <button className="primary" onClick={run} disabled={busy}>{busy ? "Recording 5 s…" : "Record 5 second test"}</button>
      {err && <p role="alert" className="error">{err}</p>}
      <pre className="log">{JSON.stringify(log, null, 2)}</pre>
    </main>
  );
}
