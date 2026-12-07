/** The people on the "Let's connect" screen. Fill in `expertise`, `linkedin` (the full profile URL) and `photo` (a file under /public, for example /team/nitin.jpg).
 *  A card shows only what is filled in: no photo gives initials, no link gives no LinkedIn button. */
export type Profile = { name: string; expertise: string; linkedin: string; photo: string };
export const PROFILES: Profile[] = [
  { name: "Team 03", expertise: "AutoVerify", linkedin: "", photo: "" },
];
