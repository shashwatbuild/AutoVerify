export type ShotCfg = {
  step: number; code: string; title: string; kind: "exterior" | "closeup"; orientation: string;
  instruction: string; acceptance: string; advisory?: boolean; identity?: string;
};
export type ShotsConfig = { version: string; min_hold_seconds: number; shots: ShotCfg[] };

async function j<T>(r: Response): Promise<T> {
  if (!r.ok) {
    let msg = `${r.status}`;
    try { msg = (await r.json()).detail ?? msg; } catch { /* ignore */ }
    throw new Error(String(msg));
  }
  return r.json() as Promise<T>;
}

export const getShots = () => fetch("/api/shots").then(j<ShotsConfig>);
export const redeem = (code: string) =>
  fetch("/api/invites/redeem", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) })
    .then(j<{ token: string; case: CustomerCase }>);
export const startAttempt = (caseId: string, token: string) =>
  fetch(`/api/cases/${caseId}/attempts`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })
    .then(j<{ attempt_id: string; nonce: string; number: number; required_shots: string[] }>);
export const getStatus = (caseId: string, token: string) =>
  fetch(`/api/cases/${caseId}/status`, { headers: { Authorization: `Bearer ${token}` } }).then(j<CustomerCase>);

/** Demo only: the /demo 3D scan's Submit. A new case lands in the review queue; the token follows its decision. */
export type SentScan = { case_id: string; token: string };
export const sendDemoScan = (caseId: string, token: string) =>
  fetch(`/api/demo/case/${caseId}/send-scan`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }).then(j<SentScan>);

export type RcField<T = string> = { value: T | null; confidence: number | null; source: "front" | "back" | "derived" | null; masked?: boolean; full?: boolean };
export type RcFields = Partial<Record<"registration_no" | "chassis_no" | "engine_no" | "maker" | "model" | "fuel" | "colour" | "registration_date" | "owner_name", RcField>> & { year?: RcField<number> };
export type RcResult = { fields: RcFields; chassis_last6: string | null; chassis_masked: boolean; readable: boolean };
export type DeclarePayload = { plate: string; chassis_last6: string; chassis_full: string | null; make: string; model: string; colour: string | null; fuel: string | null; year: number | null; edited: string[] };

export type CustomerCase = {
  case_id: string; vehicle: string; plate: string; state: string; demo_notice?: string | null;
  car?: { body: "hatch" | "sedan" | "suv"; colour: string; year?: number }; policy_no?: string | null; owner?: string | null; mobile?: string | null;
  rc?: { state: "none" | "read" | "confirmed"; self_serve: boolean; fields: RcFields | null; chassis_last6: string | null };
  message: string | null; decision?: string; reshoot_items: string[]; reshoot_labels?: string[]; reshoot_shots?: string[]; full_redo?: boolean; cover?: { own_damage: string; text: string; third_party: string }; idempotent_replay?: boolean;
};

/** Finalize references an already-uploaded recording (upload session). Safe to retry: idempotent per attempt. */
export async function finalize(
  attemptId: string, token: string, manifest: unknown, uploadId: string, frames: { id: string; blob: Blob }[],
): Promise<CustomerCase> {
  const fd = new FormData();
  fd.append("manifest", JSON.stringify(manifest));
  fd.append("upload_id", uploadId);
  for (const f of frames) fd.append("frames", f.blob, `${f.id}.jpg`);
  const r = await fetch(`/api/attempts/${attemptId}/finalize`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd });
  return j<CustomerCase>(r);
}

// ------------------------------------------------------------------ reviewer
export const rv = (token: string) => ({ Authorization: `Bearer ${token}` });
export const reviewCases = (t: string) => fetch("/api/review/cases", { headers: rv(t) }).then(j<any[]>);
export const reviewAttempt = (t: string, id: string) => fetch(`/api/review/attempts/${id}`, { headers: rv(t) }).then(j<any>);
export const signedUrl = (t: string, mediaId: string) =>
  fetch(`/api/review/evidence/${mediaId}/signed-url`, { method: "POST", headers: rv(t) }).then(j<{ url: string }>);
export const whoami = (t: string) => fetch("/api/review/whoami", { headers: rv(t) }).then(j<{ role: string }>);
export const decide = (t: string, attemptId: string, body: unknown) =>
  fetch(`/api/review/attempts/${attemptId}/decision`, { method: "POST", headers: { ...rv(t), "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(j<any>);
export const caseAudit = (t: string, caseId: string) => fetch(`/api/review/cases/${caseId}/audit`, { headers: rv(t) }).then(j<any>);
export const reviewTasks = (t: string) => fetch("/api/review/tasks", { headers: rv(t) }).then(j<any[]>);

export type Noticed = { title: string; where: string; shot: string; attempt_id: string; frame_id: string; box: { x: number; y: number; w: number; h: number } | null; demo_sample: boolean };
export type Report = { state: string; shots: Record<string, "ok" | "retake">; noticed: Noticed[]; views: { shot: string; attempt_id: string; frame_id: string }[]; car: { body: "hatch" | "sedan" | "suv"; colour: string } };
export const getReport = (caseId: string, token: string) =>
  fetch(`/api/cases/${caseId}/report`, { headers: { Authorization: `Bearer ${token}` } }).then(j<Report>);
export type GenText = { text: string; source: "model" | "template" };
export const getSummary = (caseId: string, token: string) =>
  fetch(`/api/cases/${caseId}/summary`, { headers: { Authorization: `Bearer ${token}` } }).then(j<GenText>);
export const askAbout = (caseId: string, token: string, question: string) =>
  fetch(`/api/cases/${caseId}/ask`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ question }) }).then(j<GenText>);
/** The customer's own still, fetched with their token and shown from a local object URL. */
export async function getFrameUrl(caseId: string, n: Noticed, token: string): Promise<string> {
  const r = await fetch(`/api/cases/${caseId}/attempts/${n.attempt_id}/frames/${n.frame_id}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error("photo");
  return URL.createObjectURL(await r.blob());
}

export type StaffSession = { token: string; role: string; name: string; email: string };
export const staffLogin = (email: string, password: string) => fetch("/api/auth/staff-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) }).then(j<StaffSession>);
/** Demo sign-in details; the server only answers on a development machine. */
export const staffOpen = (role?: string) => fetch("/api/auth/staff-open" + (role ? `?role=${encodeURIComponent(role)}` : "")).then((r) => (r.ok ? (r.json() as Promise<{ token: string; role: string; name: string }>) : null)).catch(() => null);
export const staffDemo = () => fetch("/api/auth/staff-demo").then((r) => (r.ok ? (r.json() as Promise<{ accounts: { email: string; name: string; role: string }[]; password: string }>) : null)).catch(() => null);

/** Self-serve RC step. The photos go to the case (private), the reading comes back as fields with a confidence each. */
export async function readRc(caseId: string, token: string, front: Blob, back: Blob | null): Promise<RcResult> {
  const fd = new FormData(); fd.append("front", front, "rc-front.jpg"); if (back) fd.append("back", back, "rc-back.jpg");
  return j<RcResult>(await fetch(`/api/cases/${caseId}/rc`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd }));
}
export async function declareVehicle(caseId: string, token: string, body: DeclarePayload): Promise<CustomerCase> {
  return j<CustomerCase>(await fetch(`/api/cases/${caseId}/declare`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
}
export const reviewAnalytics = (t: string) => fetch("/api/review/analytics", { headers: rv(t) }).then(j<any>);
export const reviewDetails = (t: string, caseId: string) => fetch(`/api/review/cases/${caseId}/details`, { headers: rv(t) }).then(j<any>);
