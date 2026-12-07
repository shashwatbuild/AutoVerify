export type SensorAccess = "idle" | "granted" | "denied" | "unsupported" | "insecure" | "error";
type SensorAPI = { requestPermission?: () => Promise<string> };

/** Capability detection covers permission-based browsers and browsers that
 * expose sensor events directly. Permission never implies readings exist. */
export async function requestSensorAccess(api: SensorAPI | undefined, secure: boolean): Promise<SensorAccess> {
  if (!secure) return "insecure";
  if (!api) return "unsupported";
  if (typeof api.requestPermission !== "function") return "granted";
  try { return await api.requestPermission() === "granted" ? "granted" : "denied"; }
  catch { return "error"; }
}
