/** Resumable chunked upload. A dropped connection resumes from the server's last confirmed chunk. */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function sha256Hex(blob: Blob): Promise<string> {
    const buf = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type UploadState = { sent: number; total: number; note: string };

async function waitOnline() {
    while (navigator.onLine === false) await sleep(1000);
}

/** Retries network errors and 5xx with backoff. Returns the Response for any other status. */
async function retrying(doFetch: () => Promise<Response>, onNote: (n: string) => void, tries = 8): Promise<Response> {
    let wait = 1000;
    for (let i = 0; ; i++) {
        try {
            await waitOnline();
            const r = await doFetch();
            if (r.status < 500 || i >= tries) return r;
            onNote(`Server busy (${r.status}). Retrying…`);
        } catch {
            if (i >= tries) throw new Error("No connection. Your recording is saved on this phone; try again when you are online.");
            onNote("Connection lost. Retrying. Your recording is saved on this phone.");
        }
        await sleep(wait);
        wait = Math.min(wait * 2, 15000);
    }
}

export async function resumableUpload(
    attemptId: string, token: string, blob: Blob, onState: (s: UploadState) => void,
): Promise<string> {
    const auth = { Authorization: `Bearer ${token}` };
    const total = blob.size;
    const digest = await sha256Hex(blob);
    let note = "";
    const setNote = (n: string) => { note = n; };
    const start = async () => {
        const r = await retrying(() => fetch(`/api/attempts/${attemptId}/uploads`, {
            method: "POST", headers: { ...auth, "Content-Type": "application/json" },
            body: JSON.stringify({ size: total, sha256: digest, mime_type: blob.type || "video/webm" }),
        }), setNote);
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? `Upload could not start (${r.status})`);
        return r.json() as Promise<{ upload_id: string; chunk_size: number; total_chunks: number; received: number[] }>;
    };
    let s = await start();
    const have = new Set<number>(s.received);
    const report = () => onState({ sent: Math.min(total, [...have].reduce((n, i) => n + Math.min(s.chunk_size, total - i * s.chunk_size), 0)), total, note });
    report();
    for (let i = 0; i < s.total_chunks; i++) {
        if (have.has(i)) continue;
        const part = blob.slice(i * s.chunk_size, Math.min(total, (i + 1) * s.chunk_size));
        const hash = await sha256Hex(part);
        for (let renew = 0; ; renew++) {
            const r = await retrying(() => fetch(`/api/uploads/${s.upload_id}/chunks/${i}`, {
                method: "PUT", headers: { ...auth, "X-Chunk-Sha256": hash, "Content-Type": "application/octet-stream" }, body: part,
            }), (n) => { setNote(n); report(); });
            if (r.status === 410 && renew < 3) { setNote("Upload session expired. Renewing and keeping what was already sent."); s = await start(); s.received.forEach((x) => have.add(x)); continue; }
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? `Upload failed (${r.status})`);
            break;
        }
        have.add(i); setNote(""); report();
    }
    const done = await retrying(() => fetch(`/api/uploads/${s.upload_id}/complete`, { method: "POST", headers: auth }), setNote);
    if (!done.ok) throw new Error((await done.json().catch(() => ({}))).detail ?? `Upload could not be completed (${done.status})`);
    return s.upload_id;
}
