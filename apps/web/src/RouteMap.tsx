import { useEffect, useId, useState } from "react";
import { ShotCfg } from "./api";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import { orderShots } from "./walkrules";
import { ShotBrief } from "./ShotBrief";
import "./route-map.css";
import { warmShotExample } from "./shotExamples";

const SX = 1.22, SY = 0.88;
const mp = (x: number, y: number): [number, number] => [100 + (x - 100) * SX, 150 + (y - 150) * SY];

/** Where the customer stands (circles, in walking order) or where the part is on the car (squares). */
const STOP: Record<string, { at: [number, number]; kind: "stand" | "part" }> = {
  FRONT: { at: [100, 30], kind: "stand" }, FRONT_LEFT_45: { at: [30, 38], kind: "stand" }, LEFT_SIDE: { at: [20, 160], kind: "stand" }, REAR_LEFT_45: { at: [30, 262], kind: "stand" },
  REAR: { at: [100, 272], kind: "stand" }, REAR_RIGHT_45: { at: [170, 262], kind: "stand" }, RIGHT_SIDE: { at: [180, 160], kind: "stand" }, FRONT_RIGHT_45: { at: [170, 38], kind: "stand" },
  ENGINE_BAY: { at: [100, 72], kind: "part" }, CHASSIS_NUMBER: { at: [100, 106], kind: "part" }, ODOMETER: { at: [100, 140], kind: "part" }, ROOF_AND_GLASS: { at: [100, 174], kind: "part" },   // down the middle of the car, in the order they are shot
};
const PART_CALLOUTS: Record<string, { at: [number, number]; anchor: [number, number]; label: [string, string] }> = {
  ENGINE_BAY: { at: [39, 88], anchor: [92, 87], label: ["Engine", "bay"] },
  CHASSIS_NUMBER: { at: [162, 104], anchor: [112, 111], label: ["Chassis", "number"] },
  ODOMETER: { at: [39, 157], anchor: [95, 128], label: ["Odometer", "reading"] },
  ROOF_AND_GLASS: { at: [161, 190], anchor: [111, 170], label: ["Roof", "& glass"] },
};
const LOOP = ["FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45"];

/** Where to find the things that are not simply "a side of the car". */
const FIND: Record<string, string> = {
  CHASSIS_NUMBER: "The engraved number. Look at the door pillar sticker, the metal wall under the bonnet, or the base of the windscreen on the driver's side.",
  ODOMETER: "Switch the ignition on. The kilometres show on the dial behind the steering wheel.",
  ENGINE_BAY: "Open the bonnet only if it is safe. Show the whole engine area.",
  ROOF_AND_GLASS: "From a safe, raised spot, show the roof, the windscreen and the rear glass. Never climb on the car.",
};

export default function RouteMap({ shots, onStart, onBack, busy = false, error = "", night, modelTest }: { shots: ShotCfg[]; onStart: () => void; onBack: () => void; busy?: boolean; error?: string; night?: { on: boolean; set: (v: boolean) => void }; modelTest?: { on:boolean; disabled?:boolean; set:(v:boolean)=>void } }) {
  const { t } = useLanguage();
  const uid = useId().replace(/:/g, "");
  const paint = (name: string) => `url(#${uid}-${name})`;
  useEffect(() => { try { window.speechSynthesis?.cancel(); } catch { /* optional */ } }, []);   // nothing is spoken before the scan starts
  const steps = orderShots(shots);
  const firstExample = steps[0]?.code, secondExample = steps[1]?.code;
  useEffect(() => { if (firstExample) void warmShotExample(firstExample); if (secondExample) void warmShotExample(secondExample); }, [firstExample, secondExample]);
  const [open, setOpen] = useState<string | null>(null);   // the view whose popup is showing
  const num = (code: string) => steps.findIndex((s) => s.code === code) + 1;
  const loop = LOOP.filter((c) => steps.some((s) => s.code === c)).map((c) => mp(...STOP[c].at));
  const path = loop.length > 1 ? `M${loop.map((p) => p.join(" ")).join(" L")} L${loop[0].join(" ")}` : "";
  return (
    <div className="as-page"><main className="rt">
      <header className="rt-top"><button onClick={onBack} aria-label={t("Back")}><Icon n="back" size={22} stroke={2.2} /></button></header>
      <h1>{t("Your walk-around")}</h1>
      <p className="rt-lead">{steps.length} {t("views")} · {t("At your own pace")}. {t("Walk round the car to your right, one view after another.")}</p>
      <div className="rt-stage">
      <div className="rt-stage-top"><span><i />{t("Inspection route")}</span><span>{steps.length} {t("views")}</span></div>
      <svg className="rt-map" viewBox="-10 0 220 305" role="group" aria-label={t("Map of the views around the car")}>
        <defs>
          <radialGradient id={`${uid}-ground`}><stop stopColor="#a9c7fa" stopOpacity=".3" /><stop offset="1" stopColor="#b8d5ff" stopOpacity="0" /></radialGradient>
          <pattern id={`${uid}-grid`} width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r=".45" fill="currentColor" /></pattern>
        </defs>
        <rect x="-10" width="220" height="305" fill={paint("grid")} className="rt-grid" />
        <ellipse cx="100" cy="153" rx="103" ry="135" fill={paint("ground")} />
        <ellipse cx="100" cy="150" rx="68" ry="94" className="rt-orbit" />
        {path && <><path d={path} className="rt-route-base" /><path d={path} className="rt-path" /></>}
        <image className="rt-photo-car" href="/images/inspection-top-car.webp" x="54" y="62" width="92" height="176" preserveAspectRatio="xMidYMid meet" aria-hidden="true" />
        <text x="100" y="11" className="rt-lbl" textAnchor="middle">{t("Front")}</text>
        <text x="100" y="300" className="rt-lbl" textAnchor="middle">{t("Rear")}</text>
        {steps.map((s) => { const st = STOP[s.code]; if (!st) return null; const callout = PART_CALLOUTS[s.code]; const [x, y] = callout?.at ?? mp(...st.at), n = num(s.code); return (
          <g key={s.code} className={`rt-stop ${st.kind} ${s.code === steps[0]?.code ? "sel" : ""}`} role="button" tabIndex={0} aria-label={`${n}. ${s.title}`} onClick={() => setOpen(s.code)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(s.code); } }}>
            {callout ? <>
              <path className="rt-callout-line" d={`M${x + (x < 100 ? 10 : -10)} ${y} H${x < 100 ? 69 : 131} L${callout.anchor[0]} ${callout.anchor[1]}`} />
              <circle className="rt-callout-anchor" cx={callout.anchor[0]} cy={callout.anchor[1]} r="1.8" />
              <circle cx={x} cy={y} r="17" className="rt-hit" />
              <circle className="rt-part-number" cx={x} cy={y} r="10" />
              <text className="rt-part-digit" x={x} y={y} dominantBaseline="central" textAnchor="middle">{n}</text>
            </> : <>
              <circle cx={x} cy={y} r="17" className="rt-hit" />
              {s.code === steps[0]?.code && <circle cx={x} cy={y} r="15" className="rt-halo" />}
              <circle cx={x} cy={y} r="10" />
              <text x={x} y={y} dominantBaseline="central" textAnchor="middle">{n}</text>
            </>}

          </g>); })}
      </svg>
      <div className="rt-stage-bottom"><span className="rt-start-dot" /><span>{t("Start at the front")}</span></div>
      </div>
      <ul className="rt-legend" aria-hidden><li><i className="stand" />{t("You stand here")}</li><li><i className="part" />{t("Part on the car")}</li></ul>
      <p className="rt-hint">{t("Tap a number to see what to cover.")}</p>
      <div className="rt-cta">{modelTest && <label className="aw-night rd-night"><span>{t("Skip roof, chassis, engine bay and odometer (model test)")}</span><input type="checkbox" role="switch" disabled={modelTest.disabled} checked={modelTest.on} onChange={e=>modelTest.set(e.target.checked)} /><i aria-hidden /></label>}{error && <p className="rt-err" role="alert">{error}</p>}{night && <label className="aw-night rd-night"><span>{t("Night test (testing only)")}</span><input type="checkbox" role="switch" checked={night.on} onChange={(e) => night.set(e.target.checked)} /><i aria-hidden /></label>}<button className="g-btn" onClick={onStart} disabled={busy}><Icon n="scan" size={22} />{busy ? t("Opening camera…") : t("Start scanning")}</button>
</div>
      {open && (() => { const sh = steps.find((x) => x.code === open); return sh ? <ShotBrief code={sh.code} title={sh.title} instruction={FIND[sh.code] ? t(FIND[sh.code]) : sh.instruction} acceptance={sh.acceptance} index={num(sh.code)} total={steps.length} onOk={() => setOpen(null)} /> : null; })()}
    </main></div>
  );
}
