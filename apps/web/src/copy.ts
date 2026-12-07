/** Everything the customer reads. Short, friendly, no jargon. */
export type ShotCopy = { name: string; short: string; line: string; side?: "left" | "right" };
export const SHOT_COPY: Record<string, ShotCopy> = {
  FRONT: { name: "The front", short: "Front", line: "Step back a few paces and fit the whole front in. Number plate and both lights, please." },
  FRONT_LEFT_45: { name: "Front-left corner", short: "Front left", line: "Stand at the front-left corner. Bumper, headlight and front door in view.", side: "left" },
  LEFT_SIDE: { name: "Left side", short: "Left side", line: "Walk along the car's left, both doors, nose to tail. Left is your left when sitting inside, facing forward.", side: "left" },
  REAR_LEFT_45: { name: "Back-left corner", short: "Back left", line: "The back-left corner. Taillight, rear door and bumper.", side: "left" },
  REAR: { name: "The back", short: "Back", line: "Centre the whole back: boot, number plate and bumper." },
  REAR_RIGHT_45: { name: "Back-right corner", short: "Back right", line: "The back-right corner. Taillight, rear door, bumper.", side: "right" },
  RIGHT_SIDE: { name: "Right side", short: "Right side", line: "The car's right side. Both doors, nose to tail.", side: "right" },
  FRONT_RIGHT_45: { name: "Front-right corner", short: "Front right", line: "The front-right corner: bumper, headlight and door.", side: "right" },
  ROOF_AND_GLASS: { name: "Roof and windscreen", short: "Roof & glass", line: "Lift your phone a little and show the roof and windscreen. Watch out for glare." },
  ODOMETER: { name: "The dashboard", short: "Dashboard", line: "Switch the ignition on (the car stays parked) and show the kilometre reading." },
  CHASSIS_NUMBER: { name: "Chassis number", short: "Chassis no.", line: "Get close to the engraved chassis plate. The last six characters should be easy to read." },
  ENGINE_BAY: { name: "Bonnet and engine", short: "Bonnet", line: "Open the bonnet if it's safe, and show the engine bay." },
};
export const HINTS = {
  steady: "Hold it right there…",
  dark: "A bit dark. Find some light.",
  warm: "Warming up the camera…",
  tooDark: "Too dark here. Step into the light.",
};
export const CHECK_LINES = ["Going over every angle…", "Reading the number plate…", "Checking the lights and glass…", "Making sure left is left and right is right…", "Nearly there…"];
export const BODY_NAME = { hatch: "Hatchback", sedan: "Sedan", suv: "SUV" } as const;
