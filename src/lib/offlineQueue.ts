import { supabase } from "./supabase";

export interface QueuedListedCartItem {
  isUnlisted: false;
  allocationId: string;
  productId: string;
  productName: string;
  productImage: string | null;
  quantity: number;
  sellPrice: number;
  basePrice: number;
  discount?: number;
  commissionRate?: number;
}

export interface QueuedUnlistedCartItem {
  isUnlisted: true;
  customItemId: string | null;
  productName: string;
  unit: string;
  quantity: number;
  sellPrice: number;
  basePrice: number;
  discount?: number;
  commissionRate?: number;
}

export type QueuedCartItem = QueuedListedCartItem | QueuedUnlistedCartItem;

export interface QueuedSale {
  id: string;
  queuedAt: number;
  shopId: string;
  ownerId: string;
  type: "regular" | "credit";
  cart: QueuedCartItem[];
  payMethod: "cash" | "mpesa" | "split" | "credit";
  cashAmount: number;
  mpesaAmount: number;
  mpesaRef: string;
  customerName: string;
  customerPhone: string;
  initialPayment: number;
  initialCashAmount: number;
  initialMpesaAmount: number;  
  initialPayMethod: "cash" | "mpesa";
  verifiedAgent: { agent_id: string; name: string };
  commissionConfig: { enabled: boolean; rate: number };
  grandTotal: number;
  saleDiscount: number; 
  netTotal: number;
  shippingFee?: number;
  backdateISO?: string;
}

const QUEUE_KEY = "pos_offline_queue";

export function getQueue(): QueuedSale[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function enqueue(sale: Omit<QueuedSale, "id" | "queuedAt">): QueuedSale {
  const item: QueuedSale = { ...sale, id: crypto.randomUUID(), queuedAt: Date.now() };
  const queue = getQueue();
  queue.push(item);
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  return item;
}

function dequeue(id: string) {
  const updated = getQueue().filter(s => s.id !== id);
  localStorage.setItem(QUEUE_KEY, JSON.stringify(updated));
}

async function syncOne(sale: QueuedSale): Promise<"success" | "stock_error" | "db_error"> {
  const deducted: { id: string; quantity: number }[] = [];
  const rollback = async () => {
    for (const d of deducted) {
      await supabase.rpc("deduct_shop_stock", { p_shop_allocation_id: d.id, p_quantity: -d.quantity });
    }
  };

  // 1) Deduct stock (listed items only)
  for (const item of sale.cart) {
    if (item.isUnlisted) continue;
    const { error } = await supabase.rpc("deduct_shop_stock", {
      p_shop_allocation_id: item.allocationId,
      p_quantity: item.quantity,
    });
    if (error) { await rollback(); return "stock_error"; }
    deducted.push({ id: item.allocationId, quantity: item.quantity });
  }

  const saleDiscount = Math.max(0, sale.saleDiscount ?? 0);
  const shipping     = Math.max(0, sale.shippingFee ?? 0);
  const netTotal     = sale.netTotal ?? sale.grandTotal;
  // Backdated date if set, otherwise the moment the sale was actually made
  const createdAt    = sale.backdateISO ?? new Date(sale.queuedAt).toISOString();

  if (sale.type === "credit") {
    // ── Credit: same edge function as online ──
    const items: any[] = sale.cart.map((item, idx) => {
      const lineDiscount = (item.discount ?? 0) + (idx === 0 ? saleDiscount : 0);
      const subtotal     = item.sellPrice * item.quantity - lineDiscount;
      return item.isUnlisted
        ? {
            allocation_id: null, product_id: null, custom_item_id: item.customItemId,
            product_name: item.productName, is_unlisted: true,
            quantity: item.quantity, unit_price: item.sellPrice,
            discount: lineDiscount, base_price: item.basePrice, subtotal,
          }
        : {
            allocation_id: item.allocationId, product_id: item.productId, custom_item_id: null,
            product_name: item.productName, is_unlisted: false,
            quantity: item.quantity, unit_price: item.sellPrice,
            discount: lineDiscount, subtotal,
          };
    });
    if (shipping > 0) {
      items.push({
        allocation_id: null, product_id: null, custom_item_id: null,
        product_name: "Shipping Fee", is_unlisted: true,
        quantity: 1, unit_price: shipping, discount: 0, base_price: shipping, subtotal: shipping,
      });
    }

    const saleTotal     = netTotal;
    const initPaid      = Math.min(Math.max(0, sale.initialPayment), saleTotal);
    const initCashPaid  = Math.min(Math.max(0, sale.initialCashAmount ?? 0), initPaid);
    const initMpesaPaid = initPaid - initCashPaid;
    const initStatus    = initPaid >= saleTotal - 0.5 ? "paid" : initPaid > 0 ? "partial" : "pending";
    const txStatus      = initPaid >= saleTotal - 0.5 ? "ok" : "credit_partial";
    const initMethod    = initMpesaPaid > 0 && initCashPaid > 0 ? "split" : initCashPaid > 0 ? "cash" : "mpesa";

    const firstListed = sale.cart.find((i): i is QueuedListedCartItem => !i.isUnlisted);

    const { data: fnData, error: fnErr } = await supabase.functions.invoke("insert-credit-sale", {
      body: {
        shop_id: sale.shopId, owner_id: sale.ownerId,
        items,
        amount: saleTotal, amount_paid: initPaid, discount: saleDiscount,
        customer_name: sale.customerName, customer_phone: sale.customerPhone,
        seller_agent_id: sale.verifiedAgent.agent_id, seller_name: sale.verifiedAgent.name,
        status: initStatus,
        created_at: createdAt,
        ...(initPaid > 0 && {
          initial_payment_method: initMethod,
          tx_row: {
            shop_id: sale.shopId, owner_id: sale.ownerId,
            seller_agent_id: sale.verifiedAgent.agent_id,
            product_id: firstListed?.productId ?? null,
            quantity: sale.cart.reduce((s, i) => s + i.quantity, 0),
            amount: initPaid,
            customer_phone: sale.customerPhone,
            payment_method: initMethod,
            cash_amount: initCashPaid, mpesa_amount: initMpesaPaid,
            mpesa_ref: initMpesaPaid > 0 ? sale.mpesaRef || null : null,
            status: txStatus,
            unit_price: firstListed?.basePrice ?? 0,
            base_price: firstListed?.basePrice ?? 0,
            commission_rate: 0, commission_earned: 0,
          },
        }),
      },
    });

    if (fnErr || !fnData?.success) { await rollback(); return "db_error"; }
  } else {
    // ── Regular: same RPC as online ──
    const commRate = sale.commissionConfig.enabled ? sale.commissionConfig.rate : 0;
    const cash  = sale.payMethod === "cash"  ? sale.grandTotal : sale.payMethod === "mpesa" ? 0 : sale.cashAmount;
    const mpesa = sale.payMethod === "mpesa" ? sale.grandTotal : sale.payMethod === "cash"  ? 0 : sale.mpesaAmount;
    const mpesaRef = (sale.payMethod === "mpesa" || sale.payMethod === "split") ? sale.mpesaRef || null : null;

    const rows: any[] = sale.cart.map((item, idx) => {
      const itemDiscount = (item.discount ?? 0) + (idx === 0 ? saleDiscount : 0);
      const itemTotal    = item.sellPrice * item.quantity - itemDiscount;
      const ratio        = sale.grandTotal > 0 ? itemTotal / sale.grandTotal : 0;
      const markup       = Math.max(0, itemTotal - item.basePrice * item.quantity);
      const commEarned   = Math.round(markup * commRate / 100);

      return {
        shop_id: sale.shopId, owner_id: sale.ownerId,
        seller_agent_id: sale.verifiedAgent.agent_id,
        product_id:     item.isUnlisted ? null : item.productId,
        custom_item_id: item.isUnlisted ? item.customItemId : null,
        product_name:   item.productName,
        is_unlisted:    item.isUnlisted,
        is_discount:    false,
        quantity:       item.quantity,
        amount:         itemTotal,
        discount:       itemDiscount,
        customer_phone: sale.customerPhone,
        payment_method: sale.payMethod,
        cash_amount:  sale.payMethod === "cash"  ? itemTotal : sale.payMethod === "mpesa" ? 0 : Math.round(cash  * ratio),
        mpesa_amount: sale.payMethod === "mpesa" ? itemTotal : sale.payMethod === "cash"  ? 0 : Math.round(mpesa * ratio),
        mpesa_ref:      mpesaRef,
        status:         "ok",
        unit_price:     item.sellPrice,
        base_price:     item.basePrice,
        commission_rate:   commRate,
        commission_earned: commEarned,
        created_at:     createdAt,
      };
    });

    if (shipping > 0) {
      rows.push({
        shop_id: sale.shopId, owner_id: sale.ownerId,
        seller_agent_id: sale.verifiedAgent.agent_id,
        product_id: null, custom_item_id: null,
        product_name: "Shipping Fee", is_unlisted: true, is_discount: false,
        quantity: 1, amount: shipping, discount: 0,
        customer_phone: sale.customerPhone,
        payment_method: sale.payMethod,
        cash_amount:  sale.payMethod === "cash"  ? shipping : 0,
        mpesa_amount: sale.payMethod === "mpesa" ? shipping : 0,
        mpesa_ref: mpesaRef, status: "ok",
        unit_price: shipping, base_price: shipping,
        commission_rate: 0, commission_earned: 0,
        created_at: createdAt,
      });
    }

    const { error: txErr } = await supabase.rpc("insert_shop_transaction", { p_rows: rows });
    if (txErr) { await rollback(); return "db_error"; }
  }

  dequeue(sale.id);
  window.dispatchEvent(new CustomEvent("shop:new_sale",      { detail: { shopId: sale.shopId } }));
  window.dispatchEvent(new CustomEvent("shop:stock_changed", { detail: { shopId: sale.shopId } }));
  return "success";
}

export async function syncAll(shopId: string): Promise<{ synced: number; failed: number }> {
  const queue = getQueue().filter(s => s.shopId === shopId);
  let synced = 0, failed = 0;
  for (const sale of queue) {
    const result = await syncOne(sale);
    if (result === "success") synced++;
    else failed++;
  }
  // Also sync misc items (requests + expenses)
  const miscResult = await syncAllMisc(shopId);
  synced += miscResult.synced;
  failed += miscResult.failed;
  return { synced, failed };
}

// ── Misc queue (requests + expenses) ─────────────────────────────────────────

export interface QueuedRequest {
  id: string;
  queuedAt: number;
  shopId: string;
  ownerId: string;
  requestType: string;
  productId: string | null;
  productName: string | null;
  quantity: number | null;
  message: string;
}

export interface QueuedExpense {
  id: string;
  queuedAt: number;
  shopId: string;
  ownerId: string;
  amount: number;
  description: string;
  loggedBy: string;
  loggedByName: string;
  paymentMethod: "cash" | "mpesa" | "split";
  cashAmount?: number;
  mpesaAmount?: number;
  expenseDate: string;
  source: "shop" | "owner" | "loan" | "other";
  sourceLabel: string | null;
}

type MiscQueueItem = ({ kind: "request" } & QueuedRequest) | ({ kind: "expense" } & QueuedExpense);

const MISC_KEY = "pos_offline_misc_queue";

export function getMiscQueue(): MiscQueueItem[] {
  try { return JSON.parse(localStorage.getItem(MISC_KEY) ?? "[]"); } catch { return []; }
}

export function enqueueRequest(r: Omit<QueuedRequest, "id" | "queuedAt">): QueuedRequest {
  const item: MiscQueueItem = { kind: "request", ...r, id: crypto.randomUUID(), queuedAt: Date.now() };
  const q = getMiscQueue();
  q.push(item);
  localStorage.setItem(MISC_KEY, JSON.stringify(q));
  return item as QueuedRequest;
}

export function enqueueExpense(e: Omit<QueuedExpense, "id" | "queuedAt">): QueuedExpense {
  const item: MiscQueueItem = { kind: "expense", ...e, id: crypto.randomUUID(), queuedAt: Date.now() };
  const q = getMiscQueue();
  q.push(item);
  localStorage.setItem(MISC_KEY, JSON.stringify(q));
  return item as QueuedExpense;
}

function dequeueMisc(id: string) {
  const updated = getMiscQueue().filter(i => i.id !== id);
  localStorage.setItem(MISC_KEY, JSON.stringify(updated));
}

async function syncAllMisc(shopId: string): Promise<{ synced: number; failed: number }> {
  const items = getMiscQueue().filter(i => i.shopId === shopId);
  let synced = 0, failed = 0;
  for (const item of items) {
    let err = null;
    if (item.kind === "request") {
      const { error } = await supabase.from("shop_requests").insert({
        owner_id:     item.ownerId,
        shop_id:      item.shopId,
        type:         item.requestType,
        product_id:   item.productId,
        product_name: item.productName,
        quantity:     item.quantity,
        message:      item.message,
        status:       "pending",
      });
      err = error;
    } else {
      const pm    = item.paymentMethod ?? "cash";
      const vCash = item.cashAmount  ?? (pm === "cash"  ? item.amount : 0);
      const vMpesa= item.mpesaAmount ?? (pm === "mpesa" ? item.amount : 0);
      const { error } = await supabase.from("shop_expenses").insert({
          shop_id:        item.shopId,
          owner_id:       item.ownerId,
          amount:         item.amount,
          description:    item.description,
          logged_by:      item.loggedBy,
          logged_by_name: item.loggedByName,
          payment_method: pm,
          cash_amount:    vCash,
          mpesa_amount:   vMpesa,
          expense_date:   item.expenseDate,                          // ← add
          source:         item.source,                               // ← add
          source_label:   item.source === "other"
                            ? (item.sourceLabel?.trim() || null)
                            : null,                                  // ← add
        });
      err = error;
    }
   if (err) failed++;
    else {
      dequeueMisc(item.id);
      synced++;
      if (item.kind === "expense") {
        window.dispatchEvent(new CustomEvent("shop:new_sale", { detail: { shopId: item.shopId } }));
      }
    }
  }
  return { synced, failed };
}