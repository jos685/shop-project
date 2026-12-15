import type { ShopSession } from "./supabase";

const AUTH_KEY     = "qashup_pos_offline_auth_v2";
const LEGACY_KEY   = "qashup_pos_offline_auth_v1";
const PIN_KEY      = "qashup_pos_offline_pin_v1";
const ATTEMPTS_KEY = "qashup_pos_offline_attempts_v1";

const MAX_ATTEMPTS = 5;
const LOCK_MS      = 5 * 60_000;
const ITERATIONS   = 150_000;

const enc = new TextEncoder();
const toHex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) =>
  Uint8Array.from(hex.match(/.{2}/g)!.map(h => parseInt(h, 16)));

async function sha256(text: string) {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

async function pbkdf2(secret: string, saltHex: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex), iterations: ITERATIONS },
    key, 256,
  );
  return toHex(bits);
}

const newSalt = () => toHex(crypto.getRandomValues(new Uint8Array(16)).buffer);

// ── Attempt limiter (persisted, shared by password + PIN) ──
function lockSecondsLeft(): number {
  try {
    const a = JSON.parse(localStorage.getItem(ATTEMPTS_KEY) || "{}");
    return a.lockedUntil > Date.now() ? Math.ceil((a.lockedUntil - Date.now()) / 1000) : 0;
  } catch { return 0; }
}
function recordFail(): number {            // returns attempts left
  let a: { fails?: number; lockedUntil?: number } = {};
  try { a = JSON.parse(localStorage.getItem(ATTEMPTS_KEY) || "{}"); } catch {}
  const fails = (a.fails ?? 0) + 1;
  const lockedUntil = fails >= MAX_ATTEMPTS ? Date.now() + LOCK_MS : 0;
  localStorage.setItem(ATTEMPTS_KEY, JSON.stringify({ fails: lockedUntil ? 0 : fails, lockedUntil }));
  return Math.max(0, MAX_ATTEMPTS - fails);
}
const resetAttempts = () => localStorage.removeItem(ATTEMPTS_KEY);

// ── Password cache ──
interface PosAuthCache { identifier: string; salt: string; hash: string; session: string }

export async function cachePosOfflineAuth(
  businessCode: string, shopCode: string, password: string, session: ShopSession,
): Promise<void> {
  const identifier = `${businessCode.toLowerCase()}:${shopCode.toLowerCase()}`;
  const salt = newSalt();
  const entry: PosAuthCache = {
    identifier, salt, hash: await pbkdf2(password, salt), session: JSON.stringify(session),
  };
  localStorage.setItem(AUTH_KEY, JSON.stringify(entry));
  localStorage.removeItem(LEGACY_KEY);
}

export type OfflineVerifyResult =
  | { ok: true;  session: ShopSession }
  | { ok: false; reason: "no_cache" | "wrong_shop" | "wrong_password" | "locked"; secondsLeft?: number; attemptsLeft?: number };

export async function verifyPosOfflineCredentialsDetailed(
  businessCode: string, shopCode: string, password: string,
): Promise<OfflineVerifyResult> {
  try {
    const secs = lockSecondsLeft();
    if (secs > 0) return { ok: false, reason: "locked", secondsLeft: secs };

    const identifier = `${businessCode.toLowerCase()}:${shopCode.toLowerCase()}`;

    const rawV2 = localStorage.getItem(AUTH_KEY);
    if (rawV2) {
      const e: PosAuthCache = JSON.parse(rawV2);
      if (e.identifier !== identifier) return { ok: false, reason: "wrong_shop" };
      if ((await pbkdf2(password, e.salt)) !== e.hash)
        return { ok: false, reason: "wrong_password", attemptsLeft: recordFail() };
      resetAttempts();
      return { ok: true, session: JSON.parse(e.session) as ShopSession };
    }

    // Legacy v1 cache: verify, then upgrade to the salted format
    const rawV1 = localStorage.getItem(LEGACY_KEY);
    if (rawV1) {
      const e = JSON.parse(rawV1) as { identifier: string; hash: string; session: string };
      if (e.identifier !== identifier) return { ok: false, reason: "wrong_shop" };
      if ((await sha256(password)) !== e.hash)
        return { ok: false, reason: "wrong_password", attemptsLeft: recordFail() };
      const session = JSON.parse(e.session) as ShopSession;
      await cachePosOfflineAuth(businessCode, shopCode, password, session);
      resetAttempts();
      return { ok: true, session };
    }
    return { ok: false, reason: "no_cache" };
  } catch {
    return { ok: false, reason: "no_cache" };
  }
}

export async function verifyPosOfflineCredentials(
  businessCode: string, shopCode: string, password: string,
): Promise<ShopSession | null> {
  const r = await verifyPosOfflineCredentialsDetailed(businessCode, shopCode, password);
  return r.ok ? r.session : null;
}

// ── PIN cache ──
interface PinCache { salt: string; hash: string; session: string }

export async function cacheOfflinePin(pin: string, session: ShopSession): Promise<void> {
  const salt = newSalt();
  const entry: PinCache = { salt, hash: await pbkdf2(pin, salt), session: JSON.stringify(session) };
  localStorage.setItem(PIN_KEY, JSON.stringify(entry));
}

export type OfflinePinResult =
  | { ok: true; session: ShopSession }
  | { ok: false; reason: "no_cache" | "wrong_pin" | "locked"; attemptsLeft?: number; secondsLeft?: number };

export async function verifyOfflinePin(pin: string): Promise<OfflinePinResult> {
  try {
    const secs = lockSecondsLeft();
    if (secs > 0) return { ok: false, reason: "locked", secondsLeft: secs };
    const raw = localStorage.getItem(PIN_KEY);
    if (!raw) return { ok: false, reason: "no_cache" };
    const e: PinCache = JSON.parse(raw);
    if ((await pbkdf2(pin, e.salt)) !== e.hash)
      return { ok: false, reason: "wrong_pin", attemptsLeft: recordFail() };
    resetAttempts();
    return { ok: true, session: JSON.parse(e.session) as ShopSession };
  } catch {
    return { ok: false, reason: "no_cache" };
  }
}

export const clearOfflinePin = () => localStorage.removeItem(PIN_KEY);
export function clearPosOfflineAuth(): void {
  localStorage.removeItem(AUTH_KEY);
  localStorage.removeItem(LEGACY_KEY);
  clearOfflinePin();
}