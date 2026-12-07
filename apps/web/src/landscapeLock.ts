/** Portrait and landscape capture are both allowed. The camera never blocks on orientation and never asks the customer to rotate. */
export function needsRotation(_landscape: boolean, _simulated = false, _legacyPortraitOverride = false): boolean {
  return false;
}

/** No rotation hint: every orientation is a supported way to take the photo. */
export function suggestRotation(_landscape: boolean, _simulated: boolean): boolean {
  return false;
}

/** Orientation is no longer locked: kept as a no-op so existing callers need no change. */
export async function lockLandscape(): Promise<void> {}

/** Releases anything an older version may have locked (orientation, fullscreen). Safe to call anywhere. */
export function unlockLandscape(): void {
  try { (screen.orientation as unknown as { unlock?: () => void } | undefined)?.unlock?.(); } catch { /* optional */ }
  try { if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {}); } catch { /* optional */ }
}
