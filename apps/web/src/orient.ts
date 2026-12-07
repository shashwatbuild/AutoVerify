/** Match the layout the customer actually sees. Device orientation APIs may lag
 * a resize or keep the physical screen orientation during browser emulation. */
export function isLandscapeNow(): boolean {
  if (window.innerWidth > 0 && window.innerHeight > 0) return window.innerWidth > window.innerHeight;
  try {
    if (window.matchMedia) return window.matchMedia("(orientation: landscape)").matches;
    return (screen.orientation?.type ?? "").startsWith("landscape");
  } catch { return false; }
}
