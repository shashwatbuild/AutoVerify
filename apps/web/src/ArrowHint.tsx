import { Icon } from "./icons";
import type { Dir } from "./viewguard";

/** One arrow over the camera picture: which way to turn, walk or move. "+" means step closer, "−" step back. Subtle is for use while recording. */
export function ArrowHint({ dir, msg, subtle = false }: { dir: Dir; msg?: string; subtle?: boolean }) {
  return (
    <div className={`as-dir ${dir} ${subtle ? "subtle" : ""}`} role="status">
      <span aria-hidden>{dir === "closer" ? "+" : dir === "back" ? "−" : <Icon n="arrow" size={34} stroke={2.6} />}</span>
      {msg && <b>{msg}</b>}
    </div>
  );
}
