/** Is it daytime where the phone is? Uses the phone's own clock and date, so it needs no location. Sunrise and sunset are approximated
 * for central India (latitude 22) using the time zone's meridian. Good photos need the sun well up, so the window keeps a margin. */
export type Daylight = { ok: boolean; hour: number; label: string; opens: string; closes: string };

const fmt = (h: number) => {
  const m = Math.round(h * 60), hh = Math.floor(m / 60) % 24, mm = m % 60, ap = hh >= 12 ? "pm" : "am";
  return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, "0")} ${ap}`;
};

export function daylightWindow(d = new Date(), lat = 22): { start: number; end: number } {
  const rad = Math.PI / 180;
  const n = Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 86400000);
  const B = rad * (360 / 365) * (n - 81);
  const decl = 23.44 * Math.sin(B);
  const eotMin = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
  const ha = Math.acos(Math.min(1, Math.max(-1, -Math.tan(lat * rad) * Math.tan(decl * rad)))) / rad;   // degrees
  const noon = 12 - eotMin / 60, half = ha / 15;
  return { start: noon - half + 1.0, end: Math.max(noon + half - 1.25, 18.0) };   // an hour after sunrise; the evening end is never earlier than 6 pm (the camera's own light check still has the last word)
}

export function checkDaylight(d = new Date()): Daylight {
  const hour = d.getHours() + d.getMinutes() / 60;
  const w = daylightWindow(d);
  const ok = hour >= w.start && hour <= w.end;
  return { ok, hour, opens: fmt(w.start), closes: fmt(w.end), label: fmt(hour) };
}
