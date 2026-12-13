// supabase/functions/send-receipt/index.ts
// @ts-nocheck — Deno runtime, not Node. VS Code can't resolve deno.land URLs.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const DIV = "------------"; // plain ASCII: keeps the SMS in cheap GSM-7 encoding

function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("254") && digits.length === 12) return `+${digits}`;
  if (digits.startsWith("0") && digits.length === 10) return `+254${digits.slice(1)}`;
  if (digits.length === 9) return `+254${digits}`;
  return null;
}

// Supabase edge functions run in UTC, so format explicitly in Nairobi time.
function formatDateTime(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  }).formatToParts(d);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`;
}

// Characters outside GSM-7 (×, –, —, curly quotes, box lines, emoji) switch the
// whole SMS to UCS-2, which fits only 70 characters per segment instead of 160.
function gsmSafe(s: string): string {
  return String(s ?? "")
    .replace(/[×✕]/g, "x")
    .replace(/[–—─]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E\n]/g, "");
}

const money = (n: unknown) => `KSh ${Number(n ?? 0).toLocaleString("en-KE")}`;

// VAT settings of the business behind the signed-in shop or owner
async function vatSettings(req: Request) {
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return null;
    const { data: shop } = await db.from("shops").select("owner_id").eq("id", user.id).maybeSingle();
    const { data } = await db.from("profiles")
      .select("vat_enabled, vat_rate, kra_pin")
      .eq("id", shop?.owner_id ?? user.id)
      .maybeSingle();
    return data?.vat_enabled && Number(data.vat_rate) > 0
      ? { rate: Number(data.vat_rate), pin: data.kra_pin as string | null }
      : null;
  } catch {
    return null; // never block the SMS over VAT
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  try {
    const body = await req.json();
    const {
      phone,
      business_name,
      agent_name,
      items,
      total_amount,
      payment_method,
      mpesa_ref,
      customer_name,
      message_type,        // "credit_sale" | "credit_statement" | "credit_payment" | undefined
      created_at,          // ISO string, set for backdated sales
      receipt_ref,         // e.g. "TXN-AB12CD34", same reference as the on-screen receipt
      location,            // shop location, e.g. "Kimathi Street, Nairobi"
      contact_phone,       // shop contact number shown in the footer
      footer_note,         // short business-type note
      discount_total,
      paid_so_far,         // credit_payment: cumulative total paid after this payment
    } = body;

    // The app sends amount_paid / balance_owed; older callers sent
    // initial_payment / balance_due. Accept both.
    const paidNow = Number(body.initial_payment ?? body.amount_paid ?? 0);
    const balance = Number(body.balance_due ?? body.balance_owed ?? total_amount ?? 0);

    const normalized = normalizePhone(phone ?? "");
    if (!normalized) {
      return new Response(
        JSON.stringify({ sent: false, reason: "invalid_phone" }),
        { headers: { ...CORS, "Content-Type": "application/json" } }
      );
    }

    const when = created_at && !isNaN(Date.parse(created_at)) ? new Date(created_at) : new Date();
    const dateStr = formatDateTime(when);

    const itemLines = ((items ?? []) as { name: string; quantity: number; total: number }[])
      .map(i => `${i.name} x${i.quantity} - ${money(i.total)}`)
      .join("\n");

    const isStatement = message_type === "credit_statement";
    const isPayment   = message_type === "credit_payment";
    const isCredit    = payment_method === "credit" || message_type === "credit_sale" || isStatement;

    const biz = business_name || "us";
    const footer: string[] = [];
    if (footer_note) footer.push(footer_note);
    if (location && contact_phone) footer.push(`We are located at ${location} and you can contact us via ${contact_phone}.`);
    else if (location)             footer.push(`We are located at ${location}.`);
    else if (contact_phone)        footer.push(`You can contact us via ${contact_phone}.`);

    const vat = await vatSettings(req);
    const vatLines: string[] = [];
    if (vat) {
      const amount = Number(total_amount ?? 0) * vat.rate / (100 + vat.rate);
      vatLines.push(`Incl. VAT ${vat.rate}%: ${money(Math.round(amount * 100) / 100)}`);
      if (vat.pin) vatLines.push(`KRA PIN: ${vat.pin}`);
    }

    let lines: string[];

    if (isPayment) {
      // ── Payment received on an existing credit balance ──
      const totalPaid = Number(paid_so_far ?? paidNow);
      const methodLabel = payment_method === "mpesa"
        ? `M-Pesa${mpesa_ref ? ` (${mpesa_ref})` : ""}`
        : "Cash";
      lines = [
        `PAYMENT RECEIVED - ${biz}`,
        DIV,
        `Customer: ${customer_name}`,
        `Paid now: ${money(paidNow)} (${methodLabel})`,
        DIV,
        `Total credit: ${money(total_amount)}`,
        `Total paid: ${money(totalPaid)}`,
        `Remaining: ${money(balance)}`,
        DIV,
        ...(agent_name ? [`Collected by: ${agent_name}`] : []),
        `Date: ${dateStr}`,
        balance <= 0
          ? "Your balance is fully cleared. Thank you!"
          : `Please clear the ${money(balance)} balance. Thank you!`,
        ...footer,
      ];
    } else if (isCredit) {
      // ── Credit sale / statement ──
      lines = [
        `Thank you for choosing ${biz}!`,
        isStatement ? "CREDIT STATEMENT" : `CREDIT SALE${receipt_ref ? ` ${receipt_ref}` : ""}`,
        DIV,
        itemLines,
        DIV,
        ...(Number(discount_total) > 0 ? [`You saved: ${money(discount_total)}`] : []),
        `Total: ${money(total_amount)}`,
        ...vatLines,
        ...(paidNow > 0 ? [`${isStatement ? "Paid so far" : "Paid now"}: ${money(paidNow)}`] : []),
        `Balance to pay: ${money(balance)}`,
        ...(!isStatement && agent_name ? [`Served by: ${agent_name}`] : []),
        `Date: ${dateStr}`,
        DIV,
        balance <= 0
          ? "Your balance is fully cleared. Thank you!"
          : `Please pay ${money(balance)} to clear your balance. Thank you!`,
        ...footer,
      ];
    } else {
      // ── Regular sale ──
      const paymentLine =
        payment_method === "mpesa" ? `M-Pesa${mpesa_ref ? ` (${mpesa_ref})` : ""}` :
        payment_method === "split" ? `Cash + M-Pesa${mpesa_ref ? ` (${mpesa_ref})` : ""}` :
        "Cash";
      lines = [
        `Thank you for choosing ${biz}!`,
        ...(receipt_ref ? [`Receipt: ${receipt_ref}`] : []),
        DIV,
        itemLines,
        DIV,
        ...(Number(discount_total) > 0 ? [`You saved: ${money(discount_total)}`] : []),
        `Total: ${money(total_amount)}`,
        ...vatLines,
        `Payment: ${paymentLine}`,
        ...(agent_name ? [`Served by: ${agent_name}`] : []),
        `Date: ${dateStr}`,
        DIV,
        ...(footer.length ? footer : ["Thank you for your purchase!"]),
      ];
    }

    const message = gsmSafe(lines.join("\n"));

    const AT_USERNAME  = Deno.env.get("AT_USERNAME")!;
    const AT_API_KEY   = Deno.env.get("AT_API_KEY")!;
    const AT_SENDER_ID = Deno.env.get("AT_SENDER_ID") ?? "";

    const form = new URLSearchParams({ username: AT_USERNAME, to: normalized, message });
    if (AT_SENDER_ID) form.set("from", AT_SENDER_ID);

    const atRes = await fetch("https://api.africastalking.com/version1/messaging", {
      method: "POST",
      headers: {
        apiKey: AT_API_KEY,
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
    });

    const atData = await atRes.json();
    const recipients = atData?.SMSMessageData?.Recipients ?? [];
    const success = recipients.length > 0 && recipients[0]?.status === "Success";

    return new Response(
      JSON.stringify({ sent: success, recipients, raw: atData }),
      { headers: { ...CORS, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ sent: false, reason: String(err) }),
      { headers: { ...CORS, "Content-Type": "application/json" }, status: 500 }
    );
  }
});