import type { DeclarePayload, RcResult } from "./api";

const PLATE = /^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{3,4}$/, BH = /^\d{2}BH\d{4}[A-Z]{1,2}$/, VIN6 = /^[A-HJ-NPR-Z0-9]{6}$/;
const norm = (s: string) => s.replace(/[\s\-.]+/g, "").toUpperCase();

/** What the scanned RC says, as the vehicle declaration the server needs: nothing is typed or confirmed by hand. null when the RC does not give a valid
 *  registration number, the last 6 chassis characters, the make and the model: the customer then fixes them on the "Is this your car?" page. */
export function rcToDeclaration(rc: RcResult | null): DeclarePayload | null {
  if (!rc) return null;
  const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
  const plate = norm(text(rc.fields.registration_no?.value)), chassis = text(rc.chassis_last6).toUpperCase();
  const make = text(rc.fields.maker?.value), model = text(rc.fields.model?.value);
  if (!(PLATE.test(plate) || BH.test(plate)) || !VIN6.test(chassis) || !make || !model) return null;
  const yearValue = Number(text(rc.fields.year?.value)), year = Number.isInteger(yearValue) && yearValue >= 1980 && yearValue <= new Date().getFullYear() + 1 ? yearValue : null;
  const c = rc.fields.chassis_no, full = c?.full && c.value ? String(c.value) : null;
  return { plate, chassis_last6: chassis, chassis_full: full, make, model, colour: text(rc.fields.colour?.value) || null, fuel: text(rc.fields.fuel?.value) || null, year, edited: [] };
}
