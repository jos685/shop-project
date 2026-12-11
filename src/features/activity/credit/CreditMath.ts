// features/activity/credit/creditMath.ts
//
// Pure credit logic, moved out of PosRequests. No React, no Supabase, so it
// can be unit-tested on its own. The functions that used to read
// `creditReturns` / `productAttrs` from the component now take them as
// parameters.

import type {
  CreditSale, CreditPayment, TransactionReturn,
  CustomerCreditGroup, ProductAttrsMap,
} from "./types";
import { getChartRangeBounds, inRange, type ChartRange } from "../shared/chartRange";

// ── Net position ─────────────────────────────────────────────────────

// Signed net position for a single sale.
//   > 0 → customer still owes the shop
//   < 0 → shop owes the customer (over-paid after returns/refunds)
//
// This is THE formula. Every "balance" in the credit UI must come from here.
export function getSaleNet(sale: CreditSale, returns: TransactionReturn[]): number {
  const totalReturnValue = returns.reduce(
    (s, r) => s + Number(r.quantity_returned) * Number(r.unit_price), 0);

  const totalRefunded = returns.reduce((s, r) => {
    const split =
      Number(r.refund_cash_amount  || 0) +
      Number(r.refund_mpesa_amount || 0);
    // Prefer the split (needed for cash-vs-M-Pesa reporting);
    // fall back to the aggregate when the split wasn't recorded.
    const refund = split > 0 ? split : Number(r.amount_refunded || 0);
    return s + refund;
  }, 0);

  return (sale.amount - totalReturnValue) - (sale.amount_paid - totalRefunded);
}

export const owedByCustomer = (sale: CreditSale, returns: TransactionReturn[]) =>
  Math.max(0, getSaleNet(sale, returns));

export const owedByShop = (sale: CreditSale, returns: TransactionReturn[]) =>
  Math.max(0, -getSaleNet(sale, returns));

// ── Running balance timeline ─────────────────────────────────────────
// Walks payments AND returns in strict chronological order, so the
// "Bal:" figure on each row reflects the TRUE balance right after that
// event.
//
// A return reduces the balance by the value of goods returned minus any
// refund handed back (the return value and refund are two halves of the
// same transaction).
//
// Returns Maps keyed by payment.id / return.id → balance after that event.
export interface BalanceEvent {
  id: string;
  kind: "payment" | "return";
  amount: number;       // net effect on the balance (positive reduces debt)
  created_at: string;
}

export function buildBalanceTimeline(
  startingBalance: number,
  payments: CreditPayment[],
  returns: TransactionReturn[],
): {
  afterPayment: Map<string, number>;
  afterReturn: Map<string, number>;
} {
  const events: BalanceEvent[] = [
    ...payments.map(p => ({
      id: p.id,
      kind: "payment" as const,
      amount: Number(p.amount) || 0,
      created_at: p.created_at,
    })),
    ...returns.map(r => {
      const returnValue = Number(r.quantity_returned) * Number(r.unit_price);
      const refundSplit =
        Number(r.refund_cash_amount || 0) + Number(r.refund_mpesa_amount || 0);
      const refund = refundSplit > 0 ? refundSplit : Number(r.amount_refunded || 0);
      return {
        id: r.id,
        kind: "return" as const,
        amount: Math.max(0, returnValue - refund),
        created_at: r.created_at,
      };
    }),
  ].sort((a, b) =>
    new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  const afterPayment = new Map<string, number>();
  const afterReturn = new Map<string, number>();
  let running = startingBalance;

  for (const ev of events) {
    running = Math.max(0, running - ev.amount);
    if (ev.kind === "payment") afterPayment.set(ev.id, running);
    else afterReturn.set(ev.id, running);
  }

  return { afterPayment, afterReturn };
}

// ── Grouping + shop-owes helpers ─────────────────────────────────────

export function groupByCustomer(
  sales: CreditSale[],
  creditReturns: Record<string, TransactionReturn[]>,
): CustomerCreditGroup[] {
  const map = new Map<string, CustomerCreditGroup>();
  for (const cs of sales) {
    const key = (cs.customer_phone || cs.customer_name).toLowerCase().trim();
    if (!map.has(key)) {
      map.set(key, {
        key,
        customer_name: cs.customer_name,
        customer_phone: cs.customer_phone,
        sales: [],
        totalOutstanding: 0,
        totalPaid: 0,
        totalAmount: 0,
        hasOpen: false,
        latestSaleAt: 0,
      });
    }
    const g = map.get(key)!;
    g.sales.push(cs);
    g.totalAmount += cs.amount;
    g.totalPaid   += cs.amount_paid;
    const ts = new Date(cs.created_at).getTime();
    if (ts > g.latestSaleAt) g.latestSaleAt = ts;
    if (cs.status === "pending" || cs.status === "partial") {
      const returns = creditReturns[cs.id] || [];
      g.totalOutstanding += owedByCustomer(cs, returns);
      g.hasOpen = g.hasOpen || g.totalOutstanding > 0;
    }
  }
  for (const g of map.values()) {
    g.sales.sort((a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }
  // Newest activity first, whether the group is settled or open.
  return [...map.values()].sort((a, b) => b.latestSaleAt - a.latestSaleAt);
}

/** How much the SHOP owes the CUSTOMER on a single sale (unpaid refund). */
export function getShopOwesForSale(
  sale: CreditSale,
  creditReturns: Record<string, TransactionReturn[]>,
): number {
  return owedByShop(sale, creditReturns[sale.id] || []);
}

export function getGroupShopOwes(
  group: CustomerCreditGroup,
  creditReturns: Record<string, TransactionReturn[]>,
): number {
  return group.sales.reduce((sum, s) => sum + getShopOwesForSale(s, creditReturns), 0);
}

// ── Item names ───────────────────────────────────────────────────────

export function displayItemName(
  item: { product_id: string; product_name: string },
  attrsMap: ProductAttrsMap | Record<string, {
    base_name: string;
    attributes: { [k: string]: string | undefined } | null | undefined;
  }>,
): string {
  const stored = item.product_name || "";
  const meta   = attrsMap[item.product_id];
  const base   = meta?.base_name || stored;

  // Already variant-aware: trust it.
  if (stored && stored !== base && stored.startsWith(base)) return stored;
  if (stored.includes(" · ")) return stored;

  const a = meta?.attributes;
  if (!a) return stored || base;

  const bits: string[] = [];
  if (a.Size)  bits.push(a.Size);
  if (a.Color) bits.push(a.Color);
  for (const [k, v] of Object.entries(a)) {
    if (k === "Size" || k === "Color") continue;
    if (v) bits.push(`${k}: ${v}`);
  }

  return bits.length ? `${base} · ${bits.join(" · ")}` : (stored || base);
}

/** Each item with the quantity still owed after returns. */
export function getOutstandingItems(
  cs: CreditSale,
  creditReturns: Record<string, TransactionReturn[]>,
  productAttrs: ProductAttrsMap,
): { name: string; quantity: number; total: number }[] {
  const returnsForSale = creditReturns[cs.id] || [];
  const returnedMap: Record<string, number> = {};
  for (const ret of returnsForSale) {
    if (ret.product_id) {
      returnedMap[ret.product_id] = (returnedMap[ret.product_id] || 0) + ret.quantity_returned;
    }
  }

  return cs.items
    .map(item => {
      const alreadyReturned = returnedMap[item.product_id] || 0;
      const remaining = item.quantity - alreadyReturned;
      if (remaining <= 0) return null;

      const soldPrice =
        item.quantity > 0
          ? Math.round(item.subtotal / item.quantity)
          : item.unit_price;

      return {
        name:     displayItemName(item, productAttrs),
        quantity: remaining,
        total:    remaining * soldPrice,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

// ── Chart data: cash vs M-Pesa payments over time ────────────────────

export function creditPaymentBuckets(
  sales: CreditSale[],
  paymentsBySale: Record<string, CreditPayment[]>,
  range: ChartRange,
): { label: string; cash: number; mpesa: number }[] {
  const { start, end } = getChartRangeBounds(range);
  const rows = sales
    .flatMap(s => paymentsBySale[s.id] || [])
    .map(p => ({ p, d: new Date(p.created_at) }))
    .filter(x => inRange(x.d, start, end));

  const push = (arr: { label: string; cash: number; mpesa: number }[], idx: number, p: CreditPayment) => {
    if (idx < 0 || idx >= arr.length) return;
    // Match existing payment-history display: "cash" → cash, everything else → mpesa.
    if (p.payment_method === "cash") arr[idx].cash += Number(p.amount);
    else arr[idx].mpesa += Number(p.amount);
  };

  if (range === "today") {
    const buckets = Array.from({ length: 8 }, (_, i) => ({ label: `${String(i * 3).padStart(2, "0")}h`, cash: 0, mpesa: 0 }));
    for (const { p, d } of rows) push(buckets, Math.floor(d.getHours() / 3), p);
    return buckets;
  }
  if (range === "week") {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const buckets = names.map(n => ({ label: n, cash: 0, mpesa: 0 }));
    for (const { p, d } of rows) push(buckets, d.getDay(), p);
    return buckets;
  }
  if (range === "month") {
    const now = new Date();
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const buckets = Array.from({ length: days }, (_, i) => ({ label: String(i + 1), cash: 0, mpesa: 0 }));
    for (const { p, d } of rows) push(buckets, d.getDate() - 1, p);
    return buckets;
  }
  if (range === "year") {
    const names = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const buckets = names.map(n => ({ label: n, cash: 0, mpesa: 0 }));
    for (const { p, d } of rows) push(buckets, d.getMonth(), p);
    return buckets;
  }
  // all time
  if (rows.length === 0) return [];
  const minT = Math.min(...rows.map(r => r.d.getTime()));
  const minD = new Date(minT);
  const cursor = new Date(minD.getFullYear(), minD.getMonth(), 1);
  const buckets: { label: string; cash: number; mpesa: number }[] = [];
  const now = new Date();
  while (cursor <= now) {
    buckets.push({ label: cursor.toLocaleDateString("en-KE", { month: "short", year: "2-digit" }), cash: 0, mpesa: 0 });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  for (const { p, d } of rows) {
    const idx = (d.getFullYear() - minD.getFullYear()) * 12 + (d.getMonth() - minD.getMonth());
    push(buckets, idx, p);
  }
  return buckets;
}