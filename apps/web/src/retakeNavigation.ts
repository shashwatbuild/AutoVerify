import { EXPECT } from "./viewguard";
import type { WalkRouteGuard } from "./walkRouteGuard";

type Route = ReturnType<WalkRouteGuard["check"]>;
/** Green means measured heading alignment, not visual side verification. */
export function retakeNavigation(code: string, plateReady: boolean, route: Route) {
  const expected = EXPECT[code];
  const target = expected ? (-expected.rel + 360) % 360 : 0;
  const bearingValid = (route.status === "monitored" || route.status === "review_required" && route.directionRecovered) && !route.blocked && route.gaps === 0 && (route.reversals === 0 || route.directionRecovered);
  const aligned = plateReady && bearingValid && route.samples >= 3 && Math.abs(route.progress - target) <= 20;
  const count = Math.max(1, Math.round(target / 45));
  const arrows = Array.from({length: count}, (_, i) => ({ green: plateReady && bearingValid && route.progress >= Math.min(target, (i + 1) * 45) - 20 }));
  return { target, aligned, arrows, exterior: !!expected,
    message: !plateReady ? "First show the front number plate" : !expected ? "Show the requested panel · keep the live camera on" : !bearingValid ? "Direction unavailable · capture locked. Enable motion or request staff review." : aligned ? "Direction aligned · hold steady" : code === "FRONT" ? "Stay at the front of the car" : expected ? "From the front, walk to your right around the car" : "Show the requested panel after the plate check" };
}
