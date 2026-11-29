// src/lib/creditReminders.ts
// Shared helpers for credit reminders. Used by the owner Transactions page
// and the shop POS (PosRequests) so both log to the same history.
import { supabase } from "./supabase";

export interface LastReminder {
  created_at: string;
  source: "owner" | "shop";
  sent_by_name: string | null;
  sent_to: string;
}

/**
 * One stable key per customer, regardless of phone format.
 * 0712 345 678 / +254712345678 / 712345678  →  "tel:712345678"
 * Falls back to the name when no usable phone exists.
 */
export function normalizeCustomerKey(phone?: string | null, name?: string | null): string {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.length >= 9) return `tel:${digits.slice(-9)}`;
  return `name:${(name || "").toLowerCase().trim().replace(/\s+/g, " ")}`;
}

export function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = 60_000, hr = 3_600_000, day = 86_400_000;
  if (diff < min)      return "just now";
  if (diff < hr)       return `${Math.floor(diff / min)}m ago`;
  if (diff < day)      return `${Math.floor(diff / hr)}h ago`;
  if (diff < 2 * day)  return "yesterday";
  if (diff < 30 * day) return `${Math.floor(diff / day)}d ago`;
  return new Date(iso).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
}

export async function logCreditReminder(p: {
  ownerId: string;
  customerKey: string;
  sentTo: string;
  customerName?: string | null;
  customerPhone?: string | null;
  balanceDue: number;
  saleIds: string[];
  sentByName?: string | null;
  source: "owner" | "shop";
  shopId?: string | null;
}): Promise<LastReminder | null> {
  const { data, error } = await supabase.rpc("log_credit_reminder", {
    p_owner_id:       p.ownerId,
    p_customer_key:   p.customerKey,
    p_sent_to:        p.sentTo,
    p_customer_name:  p.customerName ?? null,
    p_customer_phone: p.customerPhone ?? null,
    p_balance_due:    Math.round(p.balanceDue),
    p_sale_ids:       p.saleIds,
    p_sent_by_name:   p.sentByName ?? null,
    p_source:         p.source,
    p_shop_id:        p.shopId ?? null,
  });
  if (error) {
    console.error("[creditReminders] log failed:", error);
    return null;
  }
  return {
    created_at:   data.created_at,
    source:       data.source,
    sent_by_name: data.sent_by_name,
    sent_to:      data.sent_to,
  };
}

/** Latest reminder per customer key for an owner. */
export async function fetchLatestReminders(ownerId: string): Promise<Record<string, LastReminder>> {
  const { data, error } = await supabase
    .from("credit_reminders")
    .select("customer_key, created_at, source, sent_by_name, sent_to")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false })
    .limit(2000);
  if (error) {
    console.error("[creditReminders] fetch failed:", error);
    return {};
  }
  const map: Record<string, LastReminder> = {};
  for (const r of data || []) {
    if (!map[r.customer_key]) {
      map[r.customer_key] = {
        created_at: r.created_at, source: r.source,
        sent_by_name: r.sent_by_name, sent_to: r.sent_to,
      };
    }
  }
  return map;
}