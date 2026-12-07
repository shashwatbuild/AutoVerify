import VirtualScan from "./VirtualScan";
/** /scan-demo: the 3D virtual scan on its own with the twelve check points, so it can be seen without signing in. */
const SHOTS = [
  ["FRONT", "Front", "Stand in front, in the middle of the bumper."], ["FRONT_LEFT_45", "Front-left corner", "Stand at the front-left corner so the front and left side show."],
  ["LEFT_SIDE", "Left side", "Show the whole left side, wheel to wheel."], ["REAR_LEFT_45", "Rear-left corner", "Stand at the rear-left corner."],
  ["REAR", "Rear", "Stand behind the car, number plate in the middle."], ["REAR_RIGHT_45", "Rear-right corner", "Stand at the rear-right corner."],
  ["RIGHT_SIDE", "Right side", "Show the whole right side, wheel to wheel."], ["FRONT_RIGHT_45", "Front-right corner", "Stand at the front-right corner."],
  ["ENGINE_BAY", "Engine bay", "Open the bonnet and show the engine bay."], ["CHASSIS_NUMBER", "Chassis number", "Show the chassis number at the base of the windscreen."],
  ["ODOMETER", "Odometer", "Switch on and show the odometer reading."], ["ROOF_AND_GLASS", "Roof and glass", "Show the roof and the windscreen from a little above."],
].map(([code, title, instruction]) => ({ code, title, instruction }));
// /scan-demo?real=1 opens the report the way the real flow does (marks placed from findings, no "simulated" badge) with sample findings, to check the screen without a camera.
const SAMPLE = [{ label: "scratch", confidence: 0.91, shot: "RIGHT_SIDE", bbox: { x: 0.62, y: 0.45, w: 0.12, h: 0.06 } }, { label: "dent", confidence: 0.64, shot: "REAR", bbox: { x: 0.2, y: 0.55, w: 0.1, h: 0.08 } }, { label: "scratch", confidence: 0.42, shot: "FRONT_LEFT_45", bbox: { x: 0.7, y: 0.5, w: 0.1, h: 0.05 } }];
export default function ScanDemo() { const real = new URLSearchParams(location.search).get("real"); return real ? <div className="g-app"><VirtualScan startInResults shots={SHOTS} findings={real === "none" ? [] : SAMPLE} retakes={real === "retake" ? [{ code: "FRONT", title: "Front", why: "I can't read the number plate. Make sure the whole plate is in view and sharp." }, { code: "LEFT_SIDE", title: "Left side", why: "I can't see a car in this photo. Stand back so the whole car is in view, then retake it." }] : undefined} canSend={real !== "retake"} onRetake={() => { /* sample page */ }} onSend={() => { /* sample page: nothing is sent */ }} onBack={() => { location.href = "/"; }} onSubmit={() => { location.href = "/"; }} /></div> : <div className="g-app"><VirtualScan shots={SHOTS} onBack={() => { location.href = "/"; }} onSubmit={() => { location.href = "/"; }} /></div>; }
