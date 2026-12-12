import { useEffect } from "react";

const IDLE_LIMIT_MS = 10 * 60 * 1000;
const KEY = "pos_last_activity";
const EVENTS = ["pointerdown", "pointermove", "keydown", "touchstart", "scroll"];

export const touchActivity = () => localStorage.setItem(KEY, String(Date.now()));

export const isIdleExpired = () => {
  const last = Number(localStorage.getItem(KEY));
  return last > 0 && Date.now() - last >= IDLE_LIMIT_MS;
};

export function useIdleTimeout(active: boolean, onIdle: () => void) {
  useEffect(() => {
    if (!active) return;
    if (!localStorage.getItem(KEY)) touchActivity();

    let lastWrite = 0;
    const check = () => {
      if (!isIdleExpired()) return false;
      onIdle();
      return true;
    };
    const onActivity = () => {
      // Check first, so the first tap after sleep doesn't reset the clock
      if (check()) return;
      if (Date.now() - lastWrite > 5000) {
        lastWrite = Date.now();
        touchActivity();
      }
    };

    check();
    const opts = { passive: true, capture: true };
    EVENTS.forEach(e => window.addEventListener(e, onActivity, opts));
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 15_000);

    return () => {
      EVENTS.forEach(e => window.removeEventListener(e, onActivity, opts));
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [active, onIdle]);
}