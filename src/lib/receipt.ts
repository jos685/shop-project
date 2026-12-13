// src/lib/receipt.ts
//
// ONE receipt, every channel. The on-screen card, the PNG image, print, PDF
// and the WhatsApp text all read from the same ReceiptData + ReceiptBiz and
// follow the same order:
//   header → meta → items → totals → credit box → payment details → footer
//
import type { CartItem } from "../types/pos";
import { cartItemName } from "../types/pos";
import type { BusinessInfo } from "./useBusinessInfo";
import { vatBreakdown } from "./vat";

// ─────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────
export interface ReceiptItem {
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
  unlisted: boolean;
}

export interface ReceiptData {
  ref: string;
  timestamp: string;
  sellerName: string;
  customerName: string;
  customerPhone: string;
  items: ReceiptItem[];
  total: number;
  preDiscountTotal: number;
  lineDiscountTotal: number;
  saleDiscount: number;
  paymentMethod: string;
  mpesaRef: string;
  isCredit: boolean;
  amountPaid: number;
  balanceOwed: number;
  isQueued: boolean;
  isBackdated: boolean;
  shippingFee: number;
}

/** BusinessInfo plus the two fields the receipt footer needs. */
export type ReceiptBiz = BusinessInfo & {
  businessType?: string | null; // profiles.business_type
  businessCode?: string | null;
  location?: string | null;     // where the shop is (from the shop record)
};

// ─────────────────────────────────────────────────────────────────────
// Business-type copy
// ─────────────────────────────────────────────────────────────────────
export interface BusinessProfile {
  key: string;
  tagline: string; // "Dealers in …", shown under the shop name
  note: string;    // full footer note (screen / PDF / WhatsApp)
  smsNote: string; // short version for SMS (every extra segment costs money)
}

const PROFILES: Record<string, BusinessProfile> = {
  electronics: {
    key: "electronics",
    tagline: "Dealers in phones, chargers, covers and accessories",
    note: "Please test your item before leaving and keep this receipt as proof of purchase.",
    smsNote: "Keep this receipt as proof of purchase.",
  },
  pharmacy: {
    key: "pharmacy",
    tagline: "Dealers in medicines and health products",
    note: "Please check your medicines before leaving and take them as directed. Keep out of reach of children. Get well soon!",
    smsNote: "Take medicines as directed. Get well soon!",
  },
  apparel: {
    key: "apparel",
    tagline: "Dealers in shoes, apparel and accessories",
    note: "Please check the size and fit before leaving and keep this receipt as proof of purchase.",
    smsNote: "Keep this receipt as proof of purchase.",
  },
  supermarket: {
    key: "supermarket",
    tagline: "Dealers in groceries, household items and everyday essentials",
    note: "Please check your items and expiry dates before leaving. Thank you for shopping with us!",
    smsNote: "Thank you for shopping with us!",
  },
  bookshop: {
    key: "bookshop",
    tagline: "Dealers in books, stationery and school supplies",
    note: "Thank you for supporting reading and learning. Keep this receipt as proof of purchase.",
    smsNote: "Keep this receipt as proof of purchase.",
  },
  general: {
    key: "general",
    tagline: "",
    note: "",
    smsNote: "Thank you for your purchase!",
  },
};


/**
 * Per-client copy overrides, keyed by business_code (case-insensitive).
 * Only the fields you list here are overridden — everything else falls
 * back to the category profile from PROFILES.
 *
 * ➜ Long term, move this to a `tagline` column on profiles and read it
 *   from `biz`. Keeping it here is fine for one or two pilot clients.
 */
const PROFILE_OVERRIDES: Record<string, Partial<BusinessProfile>> = {
  ADB895: {
    tagline: "Dealers in laptops, computers and accessories",
  },
  // add more clients as needed:
  // XYZ123: { tagline: "Dealers in …" },
};


/**
 * Maps whatever is stored in profiles.business_type to a copy profile.
 * Matches on keywords, so "Pharmacy / Chemist", "pharmacy" and "chemist"
 * all land on the same profile. Unknown values fall back to "general".
 */
export function getBusinessProfile(
  type?: string | null,
  businessCode?: string | null
): BusinessProfile {
  const t = (type ?? "").toLowerCase();
  let base: BusinessProfile;
  if (/pharm|chemist|drug|medic/.test(t))              base = PROFILES.pharmacy;
  else if (/electr|phone|gadget/.test(t))              base = PROFILES.electronics;
  else if (/shoe|apparel|cloth|fashion|boutique/.test(t)) base = PROFILES.apparel;
  else if (/book|station/.test(t))                     base = PROFILES.bookshop;
  else if (/super|grocer|market/.test(t))              base = PROFILES.supermarket;
  else                                                 base = PROFILES.general;

  const code = (businessCode ?? "").trim().toUpperCase();
  const override = code ? PROFILE_OVERRIDES[code] : undefined;
  return override ? { ...base, ...override } : base;
}

/**
 * Reads the shop's location off the shop record. Different projects name the
 * column differently, so a few common names are checked in order.
 * ➜ If yours is called something else, add it to this list.
 */
export function resolveShopLocation(shop: unknown): string | null {
  if (!shop || typeof shop !== "object") return null;
  const s = shop as Record<string, unknown>;
  for (const key of ["location", "address", "town", "area", "city", "physical_address"]) {
    const v = s[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

/**
 * "We are located at X and you can contact us via 07…"
 * Falls back gracefully when only one of the two is known. `wrap` lets each
 * channel style the values (bold in HTML, plain text elsewhere).
 */
export function contactSentence(
  biz: { location?: string | null; phone?: string | null },
  wrap: (s: string) => string = s => s
): string {
  const loc = biz.location?.trim();
  const phone = biz.phone?.trim();
  if (loc && phone) return `We are located at ${wrap(loc)} and you can contact us via ${wrap(phone)}.`;
  if (loc)          return `We are located at ${wrap(loc)}.`;
  if (phone)        return `You can contact us via ${wrap(phone)}.`;
  return "";
}

// ─────────────────────────────────────────────────────────────────────
// Builder
// ─────────────────────────────────────────────────────────────────────
export function buildReceiptData(input: {
  ref: string;
  timestamp: string;
  sellerName: string;
  customerName: string;
  customerPhone: string;
  cart: CartItem[];
  total: number;
  preDiscountTotal?: number;
  lineDiscountTotal?: number;
  saleDiscount?: number;
  payMethod: string | null;
  mpesaRef: string;
  initialPayment: number;
  isQueued: boolean;
  isBackdated: boolean;
  shippingFee: number;
}): ReceiptData {
  const isCredit = input.payMethod === "credit";
  const paid = isCredit ? Math.min(Math.max(0, input.initialPayment), input.total) : 0;

  const payLabel =
    input.payMethod === "cash"   ? "Cash"      :
    input.payMethod === "mpesa"  ? "M-Pesa"    :
    input.payMethod === "split"  ? "Split"     :
    input.payMethod === "credit" ? "Pay Later" : "—";

  // Shipping is NOT pushed into items any more: it is its own line in the
  // totals so Subtotal − discounts + Shipping = Total always adds up.
  const items: ReceiptItem[] = input.cart.map(item => ({
    name: cartItemName(item),
    qty: item.quantity,
    unitPrice: item.sellPrice,
    total: item.sellPrice * item.quantity - (item.discount ?? 0),
    unlisted: item.kind === "unlisted",
  }));

  return {
    ref: input.ref,
    timestamp: input.timestamp,
    sellerName: input.sellerName,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    items,
    total: input.total,
    preDiscountTotal: input.preDiscountTotal ?? input.total,
    lineDiscountTotal: input.lineDiscountTotal ?? 0,
    saleDiscount: input.saleDiscount ?? 0,
    paymentMethod: payLabel,
    mpesaRef: input.mpesaRef,
    isCredit,
    amountPaid: paid,
    balanceOwed: isCredit ? Math.max(0, input.total - paid) : 0,
    isQueued: input.isQueued,
    isBackdated: input.isBackdated,
    shippingFee: input.shippingFee,
  };
}

// ─────────────────────────────────────────────────────────────────────
// Shared helpers
// ─────────────────────────────────────────────────────────────────────
export function sanitizeFilename(s: string): string {
  return (s || "receipt")
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "receipt";
}

export function receiptFilename(businessName: string, ref: string): string {
  const shop = sanitizeFilename(businessName);
  const r    = sanitizeFilename(ref.replace(/^[A-Z]+-/, ""));
  const prefix = ref.startsWith("CR-") ? "CR" : "TXN";
  return `${shop}-${prefix}-${r}.pdf`;
}

const ksh = (n: number) => `KSh ${Math.round(n).toLocaleString("en-KE")}`;
/** Bare number for table cells (the Total row carries the "KSh"). */
const num = (n: number) => Number(n).toLocaleString("en-KE", { maximumFractionDigits: 2 });

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

interface TotalRow { label: string; value: number; negative?: boolean }

function totalsRows(d: ReceiptData): TotalRow[] {
  const rows: TotalRow[] = [];
  const hasDiscount = d.lineDiscountTotal > 0 || d.saleDiscount > 0;
  if (hasDiscount || d.shippingFee > 0) rows.push({ label: "Subtotal", value: d.preDiscountTotal });
  if (d.lineDiscountTotal > 0) rows.push({ label: "Item discounts", value: d.lineDiscountTotal, negative: true });
  if (d.saleDiscount > 0)      rows.push({ label: "Sale discount",  value: d.saleDiscount,      negative: true });
  if (d.shippingFee > 0)       rows.push({ label: "Shipping",       value: d.shippingFee });
  return rows;
}

/** VAT lines under the total. Empty when the business has VAT off. */
function vatRows(d: ReceiptData, biz: ReceiptBiz): { label: string; value: string }[] {
  const rate = biz.vatEnabled ? biz.vatRate : 0;
  if (!(rate > 0)) return [];
  const { vat, taxable } = vatBreakdown(d.total, rate);
  const money = (n: number) =>
    `KSh ${n.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return [
    { label: "Excl. VAT", value: money(taxable) },
    { label: `VAT (${rate}%)`, value: money(vat) },
  ];
}

const kraPinLine = (biz: ReceiptBiz) =>
  biz.vatEnabled && biz.kraPin ? `KRA PIN: ${biz.kraPin}` : "";

interface PayRow { label: string; value: string; warn?: boolean }

function payRows(d: ReceiptData): PayRow[] {
  const rows: PayRow[] = [{ label: "Payment", value: d.paymentMethod }];
  if (d.mpesaRef)       rows.push({ label: "M-Pesa ref", value: d.mpesaRef });
  if (d.customerName)   rows.push({ label: "Customer",   value: d.customerName });
  if (d.customerPhone)  rows.push({ label: "Phone",      value: d.customerPhone });
  if (d.isQueued)       rows.push({ label: "Status",     value: "Pending sync", warn: true });
  return rows;
}

// ─────────────────────────────────────────────────────────────────────
// HTML (on-screen card, PNG image and print all use this)
// ─────────────────────────────────────────────────────────────────────
export const RECEIPT_CSS = `
.rc, .rc * { box-sizing: border-box; }
.rc {
  width: 100%; max-width: 340px; margin: 0 auto;
  background: #ffffff; color: #1e293b;
  padding: 24px 22px 20px; border-radius: 16px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px; line-height: 1.4;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
.rc-head { text-align: center; }
.rc-logo { display: block; margin: 0 auto 10px; max-height: 54px; max-width: 130px; object-fit: contain; border-radius: 8px; }
.rc-biz { font-size: 19px; font-weight: 800; color: #0f172a; line-height: 1.2; word-break: break-word; }
.rc-tag { margin-top: 4px; font-size: 12px; color: #64748b; }
.rc-addr { margin-top: 6px; font-size: 12px; color: #0f172a; font-weight: 600; }
.rc-phone { margin-top: 4px; font-size: 13px; font-weight: 800; color: #0f172a; }
.rc-div { border-top: 1.5px dashed #cbd5e1; margin: 14px 0; }
.rc-row { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 5px; }
.rc-k { color: #64748b; flex-shrink: 0; }
.rc-v { font-weight: 600; color: #0f172a; text-align: right; word-break: break-word; }
.rc-v.warn { color: #b45309; }
.rc-th, .rc-item { display: grid; grid-template-columns: minmax(0, 1fr) 28px 58px 70px; column-gap: 6px; align-items: baseline; }
.rc-th { margin-bottom: 8px; padding-bottom: 6px; border-bottom: 1.5px solid #94a3b8; font-size: 11.5px; font-weight: 800; color: #0f172a; }
.rc-th span:nth-child(2), .rc-item .q { text-align: center; }
.rc-th span:nth-child(n+3), .rc-item .p, .rc-item .a { text-align: right; }
.rc-item { margin-bottom: 8px; font-size: 13.5px; }
.rc-item .n { min-width: 0; font-weight: 500; color: #334155; word-break: break-word; }
.rc-item .q, .rc-item .p { color: #334155; font-variant-numeric: tabular-nums; }
.rc-item .a { font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; }
.rc-tot { margin-top: 10px; padding-top: 10px; border-top: 1.5px solid #94a3b8; }
.rc-item { margin-bottom: 8px; font-size: 14px; }
.rc-item .n { min-width: 0; font-weight: 500; color: #334155; word-break: break-word; }
.rc-item .q { color: #334155; font-variant-numeric: tabular-nums; }
.rc-item .a { font-weight: 600; color: #0f172a; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rc-sub { display: flex; justify-content: space-between; margin-bottom: 4px; color: #64748b; font-variant-numeric: tabular-nums; }
.rc-sub.neg span:last-child { color: #dc2626; font-weight: 600; }
.rc-total { display: flex; justify-content: space-between; align-items: baseline; margin-top: 8px; }
.rc-total .l { font-size: 14px; font-weight: 800; color: #0f172a; }
.rc-total .v { font-size: 17px; font-weight: 800; color: #ea580c; font-variant-numeric: tabular-nums; }
.rc-credit { margin-top: 14px; padding: 10px 12px; border: 1.5px dashed #f87171; border-radius: 8px; background: #fef2f2; color: #b91c1c; }
.rc-credit .t { margin-bottom: 6px; font-size: 12px; font-weight: 800; }
.rc-credit .r { display: flex; justify-content: space-between; margin-bottom: 3px; font-variant-numeric: tabular-nums; }
.rc-credit .r.bal { font-weight: 800; }
.rc-foot { text-align: center; font-size: 12px; color: #64748b; line-height: 1.55; }
.rc-foot strong { color: #0f172a; }
.rc-note { margin-top: 6px; font-size: 11px; color: #94a3b8; line-height: 1.4; padding: 0 10px; }
.rc-loc { margin-top: 8px; color: #334155; }
.rc-pw { margin-top: 12px; font-size: 10px; color: #0f1010; }
.rc-pw a { color: #5c6168; text-decoration: underline; }
`;

export function receiptBodyHtml(d: ReceiptData, biz: ReceiptBiz, logoSrc: string | null): string {
  const p = getBusinessProfile(biz.businessType, biz.businessCode);
  const name = biz.businessName || "";
  
  const metaRow = (k: string, v: string, cls = "") =>
    `<div class="rc-row"><span class="rc-k">${esc(k)}</span><span class="rc-v ${cls}">${esc(v)}</span></div>`;

  const items =
    `<div class="rc-th"><span>Product</span><span>Qty</span><span>Price</span><span>Amount</span></div>` +
    d.items.map(it =>
      `<div class="rc-item"><div class="n">${esc(it.name)}</div><div class="q">${it.qty}</div><div class="p">${num(it.unitPrice)}</div><div class="a">${num(it.total)}</div></div>`
    ).join("");

  const totals = totalsRows(d).map(r =>
    `<div class="rc-sub${r.negative ? " neg" : ""}"><span>${r.label}</span><span>${r.negative ? "-" : ""}${ksh(r.value)}</span></div>`
  ).join("");

  const credit = d.isCredit ? `
    <div class="rc-credit">
      <div class="t">Credit sale</div>
      <div class="r"><span>Paid upfront</span><span>${ksh(d.amountPaid)}</span></div>
      <div class="r bal"><span>Balance owed</span><span>${d.balanceOwed <= 0 ? "Paid ✓" : ksh(d.balanceOwed)}</span></div>
    </div>` : "";

  const pay = payRows(d).map(r => metaRow(r.label, r.value, r.warn ? "warn" : "")).join("");

  return `
<div class="rc">
  <div class="rc-head">
    ${logoSrc ? `<img class="rc-logo" src="${logoSrc}" alt="" />` : ""}
    ${name ? `<div class="rc-biz">${esc(name)}</div>` : ""}
    ${p.tagline ? `<div class="rc-tag">${esc(p.tagline)}</div>` : ""}
    ${biz.location ? `<div class="rc-addr">${esc(biz.location)}</div>` : ""}
    ${biz.phone ? `<div class="rc-phone">${esc(biz.phone)}</div>` : ""}
    ${kraPinLine(biz) ? `<div class="rc-tag">${esc(kraPinLine(biz))}</div>` : ""}
  </div>

  <div class="rc-div"></div>
  ${metaRow("Receipt", d.ref)}
  ${metaRow("Date", d.timestamp)}
  ${metaRow("Served by", d.sellerName)}

  <div class="rc-div"></div>
  ${items}
  <div class="rc-tot">
    ${totals}
    <div class="rc-total"><span class="l">Total</span><span class="v">${ksh(d.total)}</span></div>
    ${vatRows(d, biz).map(r => `<div class="rc-sub"><span>${esc(r.label)}</span><span>${r.value}</span></div>`).join("")}
  </div>
  ${credit}

  <div class="rc-div"></div>
  ${pay}

   <div class="rc-div"></div>
  <div class="rc-foot">
    Thank you for shopping with us
    ${p.note ? `<div class="rc-note">${esc(p.note)}</div>` : ""}
    <div class="rc-pw">Powered by : <a href="https://qashup.co.ke">qashup.co.ke</a></div>
  </div>
</div>`;
}

/** Full document: used for the PNG capture iframe and for printing. */
export function receiptToPrintHtml(d: ReceiptData, biz: ReceiptBiz, logoDataUrl: string | null): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(d.ref)}</title>
<style>
  html, body { margin: 0; background: #ffffff; }
  body { padding: 24px 16px; display: flex; justify-content: center; }
  ${RECEIPT_CSS}
  @media print { body { padding: 0; } .rc { border-radius: 0; max-width: 100%; } }
</style></head>
<body>${receiptBodyHtml(d, biz, logoDataUrl)}</body></html>`;
}

// ─────────────────────────────────────────────────────────────────────
// Plain text (WhatsApp "send as text" / clipboard)
// ─────────────────────────────────────────────────────────────────────
export function receiptToText(d: ReceiptData, biz: ReceiptBiz): string {
  const p = getBusinessProfile(biz.businessType, biz.businessCode);
  const name = biz.businessName || "";
  const line = "─────────────────────";
  const out: string[] = [];

  out.push(`*${name || "Receipt"}*`);
  if (p.tagline) out.push(p.tagline);
  if (biz.location) out.push(biz.location);
  if (biz.phone) out.push(biz.phone);
  if (kraPinLine(biz)) out.push(kraPinLine(biz));
  out.push("");
  out.push(`Receipt: ${d.ref}`);
  out.push(`Date: ${d.timestamp}`);
  out.push(`Served by: ${d.sellerName}`);
  out.push(line);

  out.push("*Product | Qty | Price | Amount (KSh)*");
  for (const it of d.items) out.push(`${it.name} | ${it.qty} | ${num(it.unitPrice)} | ${num(it.total)}`);
  out.push(line);

  for (const r of totalsRows(d)) out.push(`${r.label}: ${r.negative ? "-" : ""}${ksh(r.value)}`);
  out.push(`*Total: ${ksh(d.total)}*`);
  for (const r of vatRows(d, biz)) out.push(`${r.label}: ${r.value}`);
  if (d.isCredit) {
    out.push(`Paid upfront: ${ksh(d.amountPaid)}`);
    out.push(`*Balance owed: ${d.balanceOwed <= 0 ? "Paid ✓" : ksh(d.balanceOwed)}*`);
  }
  out.push(line);

  for (const r of payRows(d)) out.push(`${r.label}: ${r.value}`);
  out.push("");

  out.push(`Thank you for shopping with us`);
  if (p.note) out.push(p.note);
 
  out.push("");
  out.push("Powered by Qashup · qashup.co.ke");
  return out.join("\n");
}

// ─────────────────────────────────────────────────────────────────────
// PDF (jsPDF, lazy-loaded). Same order and wording as the HTML version.
// ─────────────────────────────────────────────────────────────────────
export async function receiptToPdf(
  d: ReceiptData,
  biz: ReceiptBiz,
  opts: { save?: boolean } = { save: true }
): Promise<void> {
  const { jsPDF } = await import("jspdf");

  const doc = new jsPDF({ unit: "mm", format: "a5", orientation: "portrait" });
  const PAGE_W = doc.internal.pageSize.getWidth();
  const PAGE_H = doc.internal.pageSize.getHeight();
  const M = 18;
  const W = PAGE_W - M * 2;
  const CX = PAGE_W / 2;
  let y = M;

  type RGB = [number, number, number];
  const dark:   RGB = [15, 23, 42];
  const muted:  RGB = [100, 116, 139];
  const accent: RGB = [234, 88, 12];
  const red:    RGB = [220, 38, 38];
  const amber:  RGB = [180, 83, 9];

  const p = getBusinessProfile(biz.businessType, biz.businessCode);

  const ensure = (need: number) => {
    if (y + need > PAGE_H - M) { doc.addPage(); y = M; }
  };

  const rule = () => {
    ensure(10);
    y += 2;
    doc.setDrawColor(203, 213, 225);
    doc.setLineDashPattern([1, 1], 0);
    doc.line(M, y, PAGE_W - M, y);
    doc.setLineDashPattern([], 0);
    y += 7;
  };

  const centered = (text: string, size: number, style: "normal" | "bold" | "italic", color: RGB, lineH: number) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(color[0], color[1], color[2]);
    for (const l of doc.splitTextToSize(text, W) as string[]) {
      ensure(lineH);
      doc.text(l, CX, y, { align: "center" });
      y += lineH;
    }
  };

  const row = (label: string, value: string, color: RGB = dark, size = 10) => {
    const lines = doc.splitTextToSize(value, W - 42) as string[];
    ensure(5.5 * lines.length);
    doc.setFontSize(size);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(muted[0], muted[1], muted[2]);
    doc.text(label, M, y);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(color[0], color[1], color[2]);
    doc.text(lines, PAGE_W - M, y, { align: "right" });
    y += 5.5 * lines.length;
  };

  // ── Logo ──
  let logoDataUrl: string | null = null;
  const logoUrl = biz.logoUrl;
  if (logoUrl && !/\.svg(\?|$)/i.test(logoUrl)) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetch(logoUrl, { signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) {
        const blob = await res.blob();
        logoDataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onloadend = () => resolve(String(r.result));
          r.onerror = reject;
          r.readAsDataURL(blob);
        });
      }
    } catch { logoDataUrl = null; }
  }
  if (logoDataUrl) {
    try {
      const fmt = /image\/jpe?g/i.test(logoDataUrl) ? "JPEG" : /image\/webp/i.test(logoDataUrl) ? "WEBP" : "PNG";
      const img = (doc as any).getImageProperties(logoDataUrl);
      const ratio = Math.min(50 / img.width, 18 / img.height);
      const w = img.width * ratio, h = img.height * ratio;
      doc.addImage(logoDataUrl, fmt, (PAGE_W - w) / 2, y, w, h, undefined, "FAST");
      y += h + 5;
    } catch { /* bad image, skip */ }
  }

  // ── Header ──
  y += 2;
  if (biz.businessName) centered(biz.businessName, 16, "bold", dark, 6.5);
  if (p.tagline)        centered(p.tagline, 9, "normal", muted, 4.5);
  if (biz.location)     centered(biz.location, 9, "bold", dark, 4.5);
  if (biz.phone)        { y += 1; centered(biz.phone, 10, "bold", dark, 5); }
  if (kraPinLine(biz))  centered(kraPinLine(biz), 9, "normal", muted, 4.5);
  rule();

  // ── Meta ──
  row("Receipt", d.ref);
  row("Date", d.timestamp);
  row("Served by", d.sellerName);
  rule();

  // ── Items: Product | Qty | Price | Amount ──
  const amountX = PAGE_W - M;
  const priceX  = amountX - 25;
  const qtyX    = priceX - 25;
  ensure(16);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(dark[0], dark[1], dark[2]);
  doc.text("Product", M, y);
  doc.text("Qty", qtyX, y, { align: "center" });
  doc.text("Price", priceX, y, { align: "right" });
  doc.text("Amount", amountX, y, { align: "right" });
  y += 2.5;
  doc.setDrawColor(148, 163, 184);
  doc.line(M, y, PAGE_W - M, y);
  y += 6;

  for (const it of d.items) {
    const nameLines = doc.splitTextToSize(it.name, qtyX - 8 - M) as string[];
    const rowH = Math.max(6, nameLines.length * 5);
    ensure(rowH + 2);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(dark[0], dark[1], dark[2]);
    doc.text(nameLines, M, y);
    doc.text(String(it.qty), qtyX, y, { align: "center" });
    doc.text(num(it.unitPrice), priceX, y, { align: "right" });
    doc.setFont("helvetica", "bold");
    doc.text(num(it.total), amountX, y, { align: "right" });
    y += rowH;
  }
  // The totals below are the last rows of this table.
  y += 1;
  doc.setDrawColor(148, 163, 184);
  doc.line(M, y, PAGE_W - M, y);
  y += 7;

  // ── Totals ──
  for (const r of totalsRows(d)) {
    row(r.label, `${r.negative ? "-" : ""}${ksh(r.value)}`, r.negative ? red : dark);
  }
  ensure(14);
  y += 2;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(dark[0], dark[1], dark[2]);
  doc.text("Total", M, y);
  doc.setFontSize(14);
  doc.setTextColor(accent[0], accent[1], accent[2]);
  doc.text(ksh(d.total), PAGE_W - M, y, { align: "right" });
  y += 7;
  for (const r of vatRows(d, biz)) row(r.label, r.value);
  y += 3;

  // ── Credit box ──
  if (d.isCredit) {
    ensure(26);
    doc.setDrawColor(248, 113, 113);
    doc.setFillColor(254, 242, 242);
    doc.roundedRect(M, y, W, 19, 2, 2, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(185, 28, 28);
    doc.text("Credit sale", M + 4, y + 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text("Paid upfront", M + 4, y + 11);
    doc.text(ksh(d.amountPaid), PAGE_W - M - 4, y + 11, { align: "right" });
    doc.setFont("helvetica", "bold");
    doc.text("Balance owed", M + 4, y + 16);
    doc.text(d.balanceOwed <= 0 ? "Paid" : ksh(d.balanceOwed), PAGE_W - M - 4, y + 16, { align: "right" });
    y += 24;
  }
  rule();

  // ── Payment details ──
  for (const r of payRows(d)) row(r.label, r.value, r.warn ? amber : dark);
  rule();

  // ── Footer ──
  centered(`Thank you for shopping with us`, 10, "italic", muted, 5);
  if (p.note) { y += 1; centered(p.note, 9, "normal", muted, 4.5); }
 
  y += 3;
  ensure(12);
  centered("Powered by Qashup", 8, "normal", [148, 163, 184], 4);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.textWithLink("qashup.co.ke", CX, y, { align: "center", url: "https://qashup.co.ke" });

  if (opts.save !== false) {
    doc.save(receiptFilename(biz.businessName, d.ref));
  }
}