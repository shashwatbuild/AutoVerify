/** On-device draft so a reload, a crash or a lost connection never loses the recording. */
type Draft = { key: string; caseId: string; attemptId: string; manifest: unknown; recording: Blob; frames: { id: string; blob: Blob }[] };
const DB = "ps03-drafts";

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("drafts", { keyPath: "key" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const run = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => {
  try {
    const db = await open();
    return await new Promise<T>((res, rej) => { const q = f(db.transaction("drafts", mode).objectStore("drafts")); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  } catch { return undefined; }   // private mode or blocked storage: the app still works, just without resume-after-reload
};
export const saveDraft = (d: Omit<Draft, "key">) => run("readwrite", (s) => s.put({ ...d, key: d.caseId }));
export const loadDraft = (caseId: string) => run<Draft | undefined>("readonly", (s) => s.get(caseId) as IDBRequest<Draft | undefined>);
export const clearDraft = (caseId: string) => run("readwrite", (s) => s.delete(caseId));
