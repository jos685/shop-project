// features/activity/shared/verifyAgentPin.ts
//
// Online  → the database checks the PIN (bcrypt hash, server-side lockout).
// Offline → falls back to this device's cached verifier (see offlinePin.ts),
//           which exists only for agents who already entered their PIN
//           correctly on this device while online.

import { supabase } from "../../../lib/supabase";
import { rememberPin, forgetPin, checkRememberedPin } from "./offlinePin";

export type PinCheck =
  | { status: "ok"; offline?: boolean }
  | { status: "wrong"; attemptsLeft: number | null }
  | { status: "locked"; retryAfter: number }
  | { status: "error"; message: string };

const SERVER_TIMEOUT_MS = 6000;

const NO_CACHE_MSG =
  "No connection, and this device hasn't verified this PIN online yet. Connect once and enter the PIN to enable offline use.";

async function verifyOnServer(shopId: string, shopAgentId: string, pin: string): Promise<PinCheck> {
  const timeout = new Promise<"timeout">(resolve => setTimeout(() => resolve("timeout"), SERVER_TIMEOUT_MS));
  try {
    const res = await Promise.race([
      supabase.rpc("verify_shop_agent_pin", {
        p_shop_id: shopId,
        p_shop_agent_id: shopAgentId,
        p_pin: pin,
      }),
      timeout,
    ]);
    if (res === "timeout") return { status: "error", message: "timeout" };

    const { data, error } = res;
    if (error || !data) return { status: "error", message: error?.message ?? "no response" };
    if (data.ok) return { status: "ok" };
    if (data.error === "locked") {
      return { status: "locked", retryAfter: Number(data.retry_after) || 30 };
    }
    return {
      status: "wrong",
      attemptsLeft: data.attempts_left != null ? Number(data.attempts_left) : null,
    };
  } catch {
    return { status: "error", message: "network" };
  }
}

async function verifyOnDevice(shopId: string, shopAgentId: string, pin: string): Promise<PinCheck> {
  const r = await checkRememberedPin(shopId, shopAgentId, pin);
  switch (r.result) {
    case "ok":     return { status: "ok", offline: true };
    case "wrong":  return { status: "wrong", attemptsLeft: r.attemptsLeft };
    case "locked": return { status: "locked", retryAfter: r.retryAfter };
    case "none":   return { status: "error", message: NO_CACHE_MSG };
  }
}

export async function verifyAgentPin(
  shopId: string,
  shopAgentId: string,
  pin: string,
): Promise<PinCheck> {
  if (navigator.onLine) {
    const server = await verifyOnServer(shopId, shopAgentId, pin);

    if (server.status === "ok") {
      void rememberPin(shopId, shopAgentId, pin); // enables offline use next time
      return server;
    }

    if (server.status === "wrong") {
      // If the OLD cached PIN matches what was just typed, the PIN was changed
      // (or the agent deactivated) on the server: drop the stale verifier.
      void checkRememberedPin(shopId, shopAgentId, pin, false).then(local => {
        if (local.result === "ok") forgetPin(shopId, shopAgentId);
      });
      return server;
    }

    if (server.status === "locked") return server;
    // server.status === "error": unreachable / timed out → try this device
  }

  return verifyOnDevice(shopId, shopAgentId, pin);
}