// src/lib/posPinAuth.ts
import { supabase } from "./supabase";
import { FunctionRegion } from "@supabase/supabase-js";
import type { ShopSession } from "./supabase";
import { cacheOfflinePin, clearOfflinePin } from "./offlineAuth";

const STORAGE_KEY = "qashup_pos_device_pin";


interface PosPinDevice {
  shopId: string;
  shopName: string;
  shop: ShopSession;
  deviceId: string;
  deviceSecret: string;
}

export type PosPinResult =
  | { ok: true; shop: ShopSession; accessToken: string; refreshToken: string }
  | { ok: false; reason: "wrong_pin"; attemptsLeft: number }
  | { ok: false; reason: "revoked" | "unavailable" };

export function getPosPinData(): PosPinDevice | null {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    // Records from the old token-based version are ignored
    return data?.deviceId && data?.deviceSecret ? data : null;
  } catch {
    return null;
  }
}

// Run the function next to your database, not next to the user. Set this to your
// Supabase project's region (Dashboard > Project Settings > Infrastructure), e.g.
// FunctionRegion.EuCentral1, FunctionRegion.EuWest2, FunctionRegion.UsEast1.
// Leave as Any to keep the old behaviour.
const PIN_REGION: FunctionRegion = FunctionRegion.Any;

const callPinAuth = (body: Record<string, string>) =>
  supabase.functions.invoke("pin-auth", { body, region: PIN_REGION });

let lastWarm = 0;

/** Wakes the pin-auth edge function so the first PIN check isn't a cold start. */
export function warmPosPin() {
  if (!navigator.onLine || Date.now() - lastWarm < 60_000) return;
  lastWarm = Date.now();
  callPinAuth({ action: "warmup" }).catch(() => {});
}

export async function setupPosPin(shop: ShopSession, pin: string) {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user.id !== shop.id) throw new Error("No active shop session");

  const { data, error } = await callPinAuth({ action: "register", pin });
  if (error || !data?.deviceId) throw new Error("Could not register PIN");

  clearPosPin(); // retire any previous PIN on this browser
  const device: PosPinDevice = { shopId: shop.id, shopName: shop.name, shop, deviceId: data.deviceId, deviceSecret: data.deviceSecret };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(device));
  await cacheOfflinePin(pin, shop).catch(() => {});   // the PIN is known here, so cache it for offline use
}

// Rejects if the promise takes longer than `ms`. It stops waiting, but does not cancel the request.
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);

export async function verifyPosPin(pin: string): Promise<PosPinResult> {
  const device = getPosPinData();
  if (!device) {
    localStorage.removeItem(STORAGE_KEY);
    return { ok: false, reason: "revoked" };
  }

  // 1. The call, wrapped in a timeout
  let res;
  try {
    res = await withTimeout(
      callPinAuth({
        action: "login", pin, deviceId: device.deviceId, deviceSecret: device.deviceSecret,
      }),
      10_000,   // long enough for an edge-function cold start
    );
  } catch {
    return { ok: false, reason: "unavailable" };   // timed out or threw
  }

  // 2. Your original checks, unchanged
  const { data, error } = res;
  if (error || !data) return { ok: false, reason: "unavailable" };
  if (data.error === "wrong_pin") return { ok: false, reason: "wrong_pin", attemptsLeft: data.attemptsLeft };
  if (data.error === "revoked") {
    localStorage.removeItem(STORAGE_KEY);
    return { ok: false, reason: "revoked" };
  }
  if (!data.accessToken) return { ok: false, reason: "unavailable" };

  return { ok: true, shop: device.shop, accessToken: data.accessToken, refreshToken: data.refreshToken };
}

export function hasPosPin(shopId?: string): boolean {
  const device = getPosPinData();
  return !!device && (!shopId || device.shopId === shopId);
}

export function clearPosPin() {
  const device = getPosPinData();
  localStorage.removeItem(STORAGE_KEY);
  clearOfflinePin();                       // the offline PIN dies with the device PIN
  if (device) {
    callPinAuth({ action: "remove", deviceId: device.deviceId, deviceSecret: device.deviceSecret }).catch(() => {});
  }
}
