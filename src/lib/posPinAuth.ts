// src/lib/posPinAuth.ts
import { supabase } from "./supabase";
import type { ShopSession } from "./supabase";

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

const callPinAuth = (body: Record<string, string>) => supabase.functions.invoke("pin-auth", { body });

export async function setupPosPin(shop: ShopSession, pin: string) {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user.id !== shop.id) throw new Error("No active shop session");

  const { data, error } = await callPinAuth({ action: "register", pin });
  if (error || !data?.deviceId) throw new Error("Could not register PIN");

  clearPosPin(); // retire any previous PIN on this browser
  const device: PosPinDevice = { shopId: shop.id, shopName: shop.name, shop, deviceId: data.deviceId, deviceSecret: data.deviceSecret };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(device));
}

export async function verifyPosPin(pin: string): Promise<PosPinResult> {
  const device = getPosPinData();
  if (!device) {
    localStorage.removeItem(STORAGE_KEY);
    return { ok: false, reason: "revoked" };
  }

  const { data, error } = await callPinAuth({
    action: "login", pin, deviceId: device.deviceId, deviceSecret: device.deviceSecret,
  });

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
  if (device) {
    callPinAuth({ action: "remove", deviceId: device.deviceId, deviceSecret: device.deviceSecret }).catch(() => {});
  }
}