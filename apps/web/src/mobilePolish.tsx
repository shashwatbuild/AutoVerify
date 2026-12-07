import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLanguage } from "./i18n";
import { Icon } from "./icons";

/** One delegated motion controller for the customer journey. No motion dependency or per-card listeners. */
export function useMobilePolish() {
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const animations = new Set<Animation>();
    const pressTimers = new Map<HTMLElement, number>();
    const enter = (el: HTMLElement) => {
      if (reduced.matches || typeof el.animate !== "function") return;
      const a = el.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "translateY(0)" }], {
        duration: 420, easing: "cubic-bezier(0.2, 0, 0, 1)",
      });
      animations.add(a); void a.finished.catch(() => {}).finally(() => animations.delete(a));
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      entries.forEach(entry => { if (entry.isIntersecting) { observer?.unobserve(entry.target); enter(entry.target as HTMLElement); } });
    }, { threshold: .08 });
    const scan = () => {
      document.querySelectorAll<HTMLElement>(".as-list > li, .g-perks > li, .g-list > li, .g-steps > li").forEach(el => {
        if (el.dataset.motionReady) return;
        el.dataset.motionReady = "true"; observer?.observe(el);
      });
    };
    let frame = 0;
    const mutations = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; scan(); }); });
    mutations.observe(document.getElementById("root") ?? document.body, { childList: true, subtree: true }); scan();
    const press = (event: PointerEvent) => {
      const button = (event.target as Element | null)?.closest<HTMLElement>("button");
      if (!button || !button.closest(".g-app, .as-page, .as-camera, .g-cam") || button.hasAttribute("disabled") || reduced.matches) return;
      const rect = button.getBoundingClientRect();
      button.style.setProperty("--press-x", `${event.clientX - rect.left}px`);
      button.style.setProperty("--press-y", `${event.clientY - rect.top}px`);
      button.classList.remove("md-press");
      void button.offsetWidth;
      button.classList.add("md-press");
      clearTimeout(pressTimers.get(button));
      pressTimers.set(button, window.setTimeout(() => { button.classList.remove("md-press"); pressTimers.delete(button); }, 520));
    };
    const stopMotion = () => { if (reduced.matches) animations.forEach(a => a.cancel()); };
    document.addEventListener("pointerdown", press, { passive: true }); reduced.addEventListener("change", stopMotion);
    return () => {
      observer?.disconnect(); mutations.disconnect(); cancelAnimationFrame(frame); animations.forEach(a => a.cancel());
      pressTimers.forEach((timer, button) => { clearTimeout(timer); button.classList.remove("md-press"); });
      document.removeEventListener("pointerdown", press); reduced.removeEventListener("change", stopMotion);
    };
  }, []);
}

export function ConnectionNotice() {
  const { t } = useLanguage();
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  if (online) return null;
  return createPortal(<aside className="md-connection" role="status"><Icon n="info" size={19} /><span><b>{t("You’re offline")}</b>{t("Keep this page open. Reconnect to upload or receive AI results.")}</span></aside>, document.body);
}
