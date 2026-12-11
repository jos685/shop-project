// features/activity/shared/offlinePin.ts
//
// Offline PIN checking WITHOUT shipping PINs or hashes from the server.
//
// How it works:
//   • After an agent types a CORRECT PIN while online (server-verified), this
//     device stores a salted PBKDF2 hash of it, per shop + agent.
//   • Offline, a typed PIN is hashed the same way and compared locally.
//   • So a device only ever holds verifiers for PINs actually typed on it.
//
// Honest limits: a 4-digit PIN has 10,000 possibilities, so anyone who can
// read this device's storage (dev tools) could crack a stored hash. This is
// a deterrent against casual misuse, not a vault. The local lockout below is
// also bypassable by clearing storage. Online checks (server) are the real
// protection; offline is a convenience for flaky connections.

const ITERATIONS = 150_000;
const TTL_MS = 30 * 24 * 60 * 60 * 1000; // re-verify online at least monthly
const MAX_FAILS = 5;

const verifierKey = (shopId: string, agentId: string) => `pinv1:${shopId}:${agentId}`;
const lockKey     = (shopId: string, agentId: string) => `pinlock1:${shopId}:${agentId}`;

interface StoredVerifier { salt: string; hash: string; iter: number; at: number }
interface LockState { fails: number; lockedUntil: number }

const enc = new TextEncoder();
const toB64 = (u8: Uint8Array) => btoa(String.fromCharCode(...u8));
const fromB64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch { return null; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full/blocked */ }
}
function remove(key: string) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

async function derive(pin: string, salt: BufferSource, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Call after the SERVER confirmed this PIN is correct. */
export async function rememberPin(shopId: string, agentId: string, pin: string): Promise<void> {
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(pin, salt, ITERATIONS);
    const record: StoredVerifier = { salt: toB64(salt), hash: toB64(hash), iter: ITERATIONS, at: Date.now() };
    write(verifierKey(shopId, agentId), record);
    remove(lockKey(shopId, agentId));
  } catch { /* WebCrypto unavailable: offline PIN simply stays off */ }
}

export function forgetPin(shopId: string, agentId: string): void {
  remove(verifierKey(shopId, agentId));
  remove(lockKey(shopId, agentId));
}

/** Wipe every cached verifier (e.g. on shop logout if you want that). */
export function forgetAllPins(): void {
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("pinv1:") || k.startsWith("pinlock1:")) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}

export type LocalPinResult =
  | { result: "ok" }
  | { result: "wrong"; attemptsLeft: number }
  | { result: "locked"; retryAfter: number }
  | { result: "none" }; // nothing cached for this agent on this device

/**
 * Check a typed PIN against this device's cached verifier.
 * countFailures=false is used to peek (no lockout penalty).
 */
export async function checkRememberedPin(
  shopId: string,
  agentId: string,
  pin: string,
  countFailures = true,
): Promise<LocalPinResult> {
  const stored = read<StoredVerifier>(verifierKey(shopId, agentId));
  if (!stored) return { result: "none" };
  if (Date.now() - stored.at > TTL_MS) {
    forgetPin(shopId, agentId);
    return { result: "none" };
  }

  const lock = read<LockState>(lockKey(shopId, agentId)) ?? { fails: 0, lockedUntil: 0 };
  if (lock.lockedUntil > Date.now()) {
    return { result: "locked", retryAfter: Math.ceil((lock.lockedUntil - Date.now()) / 1000) };
  }

  let ok = false;
  try {
    const candidate = await derive(pin, fromB64(stored.salt), stored.iter);
    ok = sameBytes(candidate, fromB64(stored.hash));
  } catch {
    return { result: "none" };
  }

  if (ok) {
    remove(lockKey(shopId, agentId));
    return { result: "ok" };
  }
  if (!countFailures) return { result: "wrong", attemptsLeft: MAX_FAILS - lock.fails };

  const fails = lock.fails + 1;
  if (fails >= MAX_FAILS) {
    const secs = Math.min(30 * 2 ** (fails - MAX_FAILS), 900);
    write(lockKey(shopId, agentId), { fails, lockedUntil: Date.now() + secs * 1000 });
    return { result: "locked", retryAfter: secs };
  }
  write(lockKey(shopId, agentId), { fails, lockedUntil: 0 });
  return { result: "wrong", attemptsLeft: MAX_FAILS - fails };
}