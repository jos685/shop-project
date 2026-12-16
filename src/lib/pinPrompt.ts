// src/lib/pinPrompt.ts
// Remembers, per shop and per device, whether the "set up Quick Login" modal
// was dismissed. Stored in localStorage, so it survives closing the browser,
// restarting the app and logging out.
import { hasPosPin } from "./posPinAuth";

const key = (shopId: string) => `qashup_pin_prompt_${shopId}`;

const SNOOZE_DAYS = 7;   // after a dismissal, wait this long before asking again
const MAX_SNOOZES = 2;   // after this many dismissals, stop asking for good

interface State { snoozedUntil?: number; snoozes?: number; never?: boolean }

const read = (shopId: string): State => {
  try { return JSON.parse(localStorage.getItem(key(shopId)) ?? "{}") ?? {}; } catch { return {}; }
};
const write = (shopId: string, s: State) => {
  try { localStorage.setItem(key(shopId), JSON.stringify(s)); } catch { /* private mode etc. */ }
};

/** Should the modal appear right now? */
export function shouldAskForPin(shopId: string): boolean {
  if (hasPosPin()) return false;                       // this device already has a PIN
  const s = read(shopId);
  if (s.never) return false;
  if (s.snoozedUntil && Date.now() < s.snoozedUntil) return false;
  return true;
}

/** Called when the person closes or skips the modal. */
export function snoozePinPrompt(shopId: string) {
  const s = read(shopId);
  const snoozes = (s.snoozes ?? 0) + 1;
  write(shopId, snoozes >= MAX_SNOOZES
    ? { snoozes, never: true }
    : { snoozes, snoozedUntil: Date.now() + SNOOZE_DAYS * 864e5 });
}

/** Stop asking immediately (e.g. the person removed their PIN on purpose). */
export function stopAskingForPin(shopId: string) {
  write(shopId, { ...read(shopId), never: true });
}

/** Start asking again (e.g. a "set up Quick Login" button in settings). */
export function resetPinPrompt(shopId: string) {
  try { localStorage.removeItem(key(shopId)); } catch { /* ignore */ }
}