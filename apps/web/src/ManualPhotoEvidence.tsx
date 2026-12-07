import { useEffect, useState } from "react";
import ModelConfidence from "./ModelConfidence";
type Finding = { label: string; confidence: number; needs_review?: boolean; frame?: number; bbox?: {x:number;y:number;w:number;h:number} };
type Read = {capture_id?:string;kind:string;readable:boolean;text?:string|null;full_text?:string|null;confidence?:number|null;candidates?:{text:string;confidence:number}[];reason?:string|null;matches_declared?:string|null};
type Job = {job_id:string;shot_code:string;status:string;ai_status:string;frames?:number[];findings?:Finding[];model_id?:string;identity_reads?:Read[];declared_chassis_last6?:string|null};
const MATCH_TEXT: Record<string,string> = {MATCH:"Matches the declared number",SLIP:"Differs by one character: check the photo",DIFFER:"Does not match the declared number",UNREADABLE:"Could not be compared"};
function Evidence({attemptId, job, token}: {attemptId:string;job:Job;token:string}) {
  const [url,setUrl] = useState("");
  useEffect(() => {
    let alive=true, made="";
    const frame=job.frames?.[0]; if (frame === undefined) return;
    fetch(`/api/review/attempts/${attemptId}/scans/${job.job_id}/frame/${frame}`,{headers:{Authorization:`Bearer ${token}`}})
      .then(r=>r.ok?r.blob():Promise.reject()).then(blob=>{ if(alive){made=URL.createObjectURL(blob);setUrl(made);} }).catch(()=>{});
    return ()=>{alive=false;if(made)URL.revokeObjectURL(made);};
  },[attemptId,job.job_id,job.frames?.[0],token]);
  return url ? <div style={{position:"relative",margin:"12px 0"}}><img src={url} alt={`Captured ${job.shot_code.replace(/_/g," ")}`} style={{width:"100%",display:"block",borderRadius:12}} />{job.findings?.filter(f=>f.frame===job.frames?.[0]&&f.bbox).map((f,i)=><span key={i} style={{position:"absolute",border:"2px solid #ee7d41",pointerEvents:"none",left:`${f.bbox!.x*100}%`,top:`${f.bbox!.y*100}%`,width:`${f.bbox!.w*100}%`,height:`${f.bbox!.h*100}%`}} />)}</div> : <p>Photo unavailable · review the stored evidence before deciding.</p>;
}
export default function ManualPhotoEvidence({attemptId,token,jobs,titles}: {attemptId:string;token:string;jobs:Job[];titles:Record<string,string>}) {
  return <section className="cv-card"><h3>Manually captured photos</h3><p>Scores below 90% require human review. A high score does not verify the vehicle side or clear a vehicle.</p>
    {jobs.map(job=><details key={job.job_id} style={{padding:"12px 0",borderBottom:"1px solid #dce4f0"}}><summary>{titles[job.shot_code]??job.shot_code.replace(/_/g," ")} · {job.findings?.length??0} possible issues</summary>
      <Evidence attemptId={attemptId} token={token} job={job} />
      {job.ai_status!=="complete"&&<p role="status">Damage analysis: {job.ai_status}. Human evidence review required.</p>}
      {job.identity_reads?.map((r,i)=><div key={i} role="group" aria-label={r.kind==="chassis"?"Chassis number read from the photo":"Odometer read from the photo"} style={{margin:"10px 0",padding:"10px 12px",borderRadius:12,background:"#eef3fc"}}>
        <b>{r.kind==="chassis"?"Chassis number read from the photo":"Odometer read from the photo"}</b>
        {r.readable&&r.text ? <>
          <div style={{fontSize:20,letterSpacing:1,margin:"4px 0",fontWeight:600}}>{r.kind==="chassis"?(r.full_text??r.text):r.text}</div>
          {r.kind==="chassis"&&<div>Last six read: <b>{r.text}</b>{job.declared_chassis_last6&&<> · declared: <b>{job.declared_chassis_last6}</b></>}</div>}
          {r.matches_declared&&<div role="status"><b>{MATCH_TEXT[r.matches_declared]??r.matches_declared}</b></div>}
          {Number.isFinite(r.confidence)&&<small>OCR score {Math.round(r.confidence!*100)}%. </small>}
        </> : <div>Could not be read from this photo{r.reason?` (${r.reason})`:""}. Check the photo yourself.</div>}
        <small>Read automatically and may be wrong. Compare it with the photo above. It does not approve or reject anything.</small>
      </div>)}
      {!job.identity_reads?.length&&job.findings?.map((f,i)=><div key={i} style={{margin:"10px 0"}}><b>{f.label.replace(/_/g," ")}</b><ModelConfidence score={f.confidence} needsReview={f.needs_review} /></div>)}
      {!job.identity_reads?.length&&!job.findings?.length&&<p>No finding flagged. Check the photo; this is not a damage-free assessment.</p>}
      <small>{job.model_id??"No damage model result"}</small>
    </details>)}
  </section>;
}
