import InspectionReport from "./InspectionReport";
import { buildShoots, type Decision } from "./damageModel";
import { SHOT_EXAMPLES } from "./shotExamples";
import AiReview from "./AiReview";
import type { ShotCfg } from "./api";
import type { Voice } from "./sense";

/** /report-demo: the complete twelve-view photo review and report on fixture results, so they can be seen without walking round a car. Sample data only. */
const CODES = ["FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45", "ENGINE_BAY", "CHASSIS_NUMBER", "ODOMETER", "ROOF_AND_GLASS"];
const FINDINGS: Record<string, { label: string; confidence: number; bbox: { x: number; y: number; w: number; h: number } }[]> = {
  FRONT: [{ label: "SCRATCH", confidence: 0.84, bbox: { x: 0.2, y: 0.52, w: 0.34, h: 0.22 } }],
  FRONT_LEFT_45: [{ label: "BROKEN_PART", confidence: 0.7, bbox: { x: 0.62, y: 0.55, w: 0.2, h: 0.16 } }, { label: "DENT", confidence: 0.6, bbox: { x: 0.3, y: 0.5, w: 0.1, h: 0.1 } }],
  REAR_RIGHT_45: [{ label: "DENT", confidence: 0.66, bbox: { x: 0.62, y: 0.6, w: 0.1, h: 0.1 } }],
};
const shots = CODES.map(code => ({ code, title: ({FRONT_LEFT_45:"Front-left corner",REAR_LEFT_45:"Rear-left corner",REAR_RIGHT_45:"Rear-right corner",FRONT_RIGHT_45:"Front-right corner",ROOF_AND_GLASS:"Roof and glass"} as Record<string,string>)[code] ?? code.replace(/_/g, " ").toLowerCase().replace(/^./, c => c.toUpperCase()) })) as unknown as ShotCfg[];
// /report-demo?img=/some/local/picture.jpg shows that picture for every view (fixture only: for checking portrait, landscape and odd-shaped photos).
const forced = new URLSearchParams(location.search).get("img"), pic = (code: string) => (forced && forced.startsWith("/") ? forced : SHOT_EXAMPLES[code]);
const rows = Object.fromEntries(CODES.map(code => [code, { status: "uploaded", sample: true, photos: [{ url: pic(code), metadata: { classification: "overview" } }],
  job: { job_id: code, shot_code: code, status: "complete", ai_status: "complete", issues: [], findings: FINDINGS[code] ?? [] } }]));
const quiet = { say() {}, stop() {}, unlock() {} } as unknown as Voice;

export default function ReportDemo() {
  // Fixture-only deep links keep visual review quick without changing the real capture journey.
  const view = new URLSearchParams(location.search).get("view");
  if (view === "overview" || view === "damages" || view === "pattern") {
    const shoots = buildShoots(shots.map(shot => ({code:shot.code,title:shot.title,jobId:shot.code,sample:true,thumb:SHOT_EXAMPLES[shot.code],findings:FINDINGS[shot.code] ?? []})));
    const decisions = Object.fromEntries(shoots.flatMap(shoot => shoot.findings.map(finding => [finding.id,"confirmed" as Decision])));
    return <div className="g-app"><div className="as-page rv-reporting"><main className="rv"><InspectionReport initialTab={view} shoots={shoots} decisions={decisions} photo={(shoot,marks) => <div className="rv-photo"><img src={shoot.thumb} alt={shoot.shotTitle} />{marks.flatMap(f => f.bbox ? [f.bbox] : []).map((box,i) => <i key={i} className="rv-dot" style={{left:`${(box.x+box.w/2)*100}%`,top:`${(box.y+box.h/2)*100}%`}} />)}</div>} onBack={() => {location.href="/report-demo";}} /></main></div></div>;
  }
  return <div className="g-app"><AiReview shots={shots} rows={rows} attemptId="demo" token="demo" voice={quiet}
    onAnalyze={async () => {}} onRetryAnalysis={() => {}} onRetake={() => {}} onContinue={() => {}} onChecklist={() => {}} /></div>;
}
