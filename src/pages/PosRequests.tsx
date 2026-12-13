// pages/PosRequests.tsx
// Requests, Expenses and Credit tabs for shop agents

import { useState, useEffect, useCallback } from "react";
import { useTheme } from "../context/ThemeContext";
import { useShopAuth } from "../context/ShopAuthContext";
import { useNetwork } from "../context/NetworkContext";
import { supabase } from "../lib/supabase";
import { sanitizeText, sanitizeAmount, sanitizeCode } from "../lib/sanitize";
import { normalizeCustomerKey, logCreditReminder } from "../lib/creditReminders";
import PosOutsourced from "./PosOutsourced";
import PinModal from "../features/activity/shared/PinModal"
import AgentList from "../features/activity/shared/AgentList"
import { usePinLockout } from "../features/activity/shared/usePinLockout"
import type { ShopAgent } from "../features/activity/shared/types";
import { useActivityCounts } from "../features/activity/useActivityCounts";
import { useMiscQueue } from "../features/activity/shared/useMiscQueue";
import RequestsTab from "../features/activity/requests/RequestsTab";
import ExpensesTab from "../features/activity/expenses/ExpensesTab";


import { fmt } from "../features/activity/shared/format";
import { useWindowWidth } from "../features/activity/shared/useWindowWidth";
import { getChartRangeBounds, inRange } from "../features/activity/shared/chartRange";
import type { ChartRange } from "../features/activity/shared/chartRange";
import { ChartCard, ChartDonut, ChartLegend, ChartBarsH, ChartStackedBars } from "../features/activity/shared/ChartPrimitives";
import type { ChartSlice } from "../features/activity/shared/ChartPrimitives";
import RangeChips from "../features/activity/shared/RangeChips";
import type { CreditSale, CreditPayment, TransactionReturn, CustomerCreditGroup, ProductAttrsMap } from "../features/activity/credit/types";
import { owedByCustomer, owedByShop, buildBalanceTimeline, groupByCustomer, getGroupShopOwes, getOutstandingItems, displayItemName, creditPaymentBuckets } from "../features/activity/credit/CreditMath";

// ── Types ─────────────────────────────────────────────────────────────────────
type ActiveTab = "requests" | "expenses" | "credit" | "outsourced";


// ─── Credit charts view ───────────────────────────────────────────────
function CreditCharts({ creditSales, creditReturns, creditPayments, range, setRange, groupByCustomer, theme, fmt }: {
  creditSales: CreditSale[];
  creditReturns: Record<string, TransactionReturn[]>;
  creditPayments: Record<string, CreditPayment[]>;
  range: ChartRange;
  setRange: (r: ChartRange) => void;
  groupByCustomer: (sales: CreditSale[]) => CustomerCreditGroup[];
  theme: any;
  fmt: (n: number) => string;
}) {
  const { start, end } = getChartRangeBounds(range);
  const inSales = creditSales.filter(s => inRange(new Date(s.created_at), start, end));

  const paid        = inSales.reduce((s, x) => s + x.amount_paid, 0);
  const outstanding = inSales.reduce((s, x) => s + owedByCustomer(x, creditReturns[x.id] || []), 0);
  const weOwe       = inSales.reduce((s, x) => s + owedByShop(x,     creditReturns[x.id] || []), 0);

  const momentumBuckets = creditPaymentBuckets(inSales, creditPayments, range);
  const paymentsLoading = inSales.some(s => creditPayments[s.id] === undefined);

  const groups = groupByCustomer(inSales)
    .filter(g => g.totalOutstanding > 0)
    .sort((a, b) => b.totalOutstanding - a.totalOutstanding)
    .slice(0, 6);
  const topDebtors = groups.map(g => ({
    label: g.customer_name,
    sub: g.customer_phone || "",
    value: g.totalOutstanding,
    color: "#f87171",
  }));

  const portfolioSlices: ChartSlice[] = [
    { label: "✅ Collected",   value: paid,        color: "#34d399" },
    { label: "⏳ Outstanding", value: outstanding, color: "#f87171" },
    ...(weOwe > 0 ? [{ label: "💸 We owe customer", value: weOwe, color: "#c084fc" }] : []),
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <RangeChips range={range} setRange={setRange} theme={theme} />

      <ChartCard title="Portfolio health" sub="collected · outstanding · owed to customers" theme={theme}>
        <ChartDonut slices={portfolioSlices} centerLabel={fmt(paid + outstanding + weOwe)} centerSub="portfolio" theme={theme} />
        <ChartLegend slices={portfolioSlices} format={fmt} theme={theme} />
      </ChartCard>

      <ChartCard title="Collection momentum" sub="cash vs M-Pesa payments" theme={theme}>
        {paymentsLoading ? (
          <div style={{ display: "flex", justifyContent: "center", padding: "28px 0" }}>
            <div style={{ width: 18, height: 18, border: "2px solid rgba(52,211,153,0.2)", borderTopColor: "#34d399", borderRadius: "50%", animation: "spin 0.7s linear infinite" }} />
          </div>
        ) : (
          <ChartStackedBars buckets={momentumBuckets} format={fmt} theme={theme} />
        )}
      </ChartCard>

      <ChartCard title="Top debtors" sub={topDebtors.length === 0 ? "no outstanding balances" : `top ${topDebtors.length} by outstanding`} theme={theme}>
        <ChartBarsH items={topDebtors} format={fmt} theme={theme} />
      </ChartCard>
    </div>
  );
}

 // ── Component ─────────────────────────────────────────────────────────────────

 export default function PosRequests() {
   const { theme } = useTheme();
  const { shop } = useShopAuth();
  const { isOnline } = useNetwork();
  const width = useWindowWidth();
  const isMobile = width < 640;
  
 
   const lockout = usePinLockout()
  

    const [activeTab, setActiveTab] = useState<ActiveTab>("credit");

        // ── Sub-tabs + chart ranges ──

    const [creditSubTab,       setCreditSubTab]       = useState<"list" | "charts">("list");
    const [creditChartsRange,  setCreditChartsRange]  = useState<ChartRange>("today");

   // Offline queued misc items (requests + expenses)
  const queuedItems = useMiscQueue();
         


    // ── Replace (exchange) for credit sales ───────────────────
    const [replaceTarget,   setReplaceTarget]   = useState<CreditSale | null>(null);
    const [replaceItems,    setReplaceItems]    = useState<{
      product_id: string;
      product_name: string;
      original_qty: number;
      remaining_qty: number;
      unit_price: number;
      return_qty: number;
    }[]>([]);
        // Update this state to allow null product_id and add buying_price
    const [replaceOutgoing, setReplaceOutgoing] = useState<{
      product_id: string | null; // Changed to allow null for custom items
      name: string;
      sku: string;
      price: number;
      unit: string;
      remaining: number;
      qty: number;
      buying_price: number | null; //  Added for profit tracking
    }[]>([]);

    // 👇 ADD THESE NEW STATES FOR CUSTOM ITEMS
    const [replaceCustomOpen,  setReplaceCustomOpen]  = useState(false);
    const [replaceCustomName,  setReplaceCustomName]  = useState("");
    const [replaceCustomPrice, setReplaceCustomPrice] = useState("");
    const [replaceCustomQty,   setReplaceCustomQty]   = useState("1");
    const [replaceCustomUnit,  setReplaceCustomUnit]  = useState("pc");
    const [replaceStock,    setReplaceStock]    = useState<{
      product_id: string;
      name: string;
      sku: string;
      price: number;
      unit: string;
      remaining: number;
      buying_price: number | null;
    }[]>([]);
    const [replacePickerOpen,  setReplacePickerOpen]  = useState(false);
    const [replacePickerQuery, setReplacePickerQuery] = useState("");
    const [replaceReason,      setReplaceReason]      = useState("");
    const [replaceMethod,      setReplaceMethod]      = useState<"cash" | "mpesa" | "split" | null>(null);
    const [replaceCash,        setReplaceCash]        = useState("");
    const [replaceMpesa,       setReplaceMpesa]       = useState("");
    const [replaceMpesaRef,    setReplaceMpesaRef]    = useState("");
    const [replaceAgent,       setReplaceAgent]       = useState<ShopAgent | null>(null);
    const [replacePin,         setReplacePin]         = useState("");
    const [replacePinError,    setReplacePinError]    = useState("");
    const [replacePinShake,    setReplacePinShake]    = useState(false);
    const [replaceProcessing,  setReplaceProcessing]  = useState(false);
    const [replaceError,       setReplaceError]       = useState("");
    const [replaceSuccess,     setReplaceSuccess]     = useState(false);

    // ── Agents state ──────────────────────────────────────────────────────
    const [agents, setAgents] = useState<ShopAgent[]>([]);


    // ── Credit state ──────────────────────────────────────────────────────
    const [creditSales,    setCreditSales]    = useState<CreditSale[]>([]);
    const [creditLoading,  setCreditLoading]  = useState(false);

    const [payTarget,      setPayTarget]      = useState<CreditSale | null>(null);
    const [payGroupSales,  setPayGroupSales]  = useState<CreditSale[] | null>(null); // group-level payment
    const [payCashAmount,  setPayCashAmount]  = useState("");
    const [payMpesaAmount, setPayMpesaAmount] = useState("");
    const [payMpesaRef,    setPayMpesaRef]    = useState("");
    const [payAgent,       setPayAgent]       = useState<ShopAgent | null>(null);
    const [payPin,         setPayPin]         = useState("");
    const [payPinError,    setPayPinError]    = useState("");
    const [payPinShake,    setPayPinShake]    = useState(false);
    const [payProcessing,  setPayProcessing]  = useState(false);
    const [payError,       setPayError]       = useState("");

    const [returnTarget,       setReturnTarget]       = useState<CreditSale | null>(null);
    const [returnRefundMethod, setReturnRefundMethod] = useState<"cash" | "mpesa" | "split">("cash");
    const [returnCashRefund,   setReturnCashRefund]   = useState("");
    const [returnMpesaRefund,  setReturnMpesaRefund]  = useState("");
    const [returnAgent,        setReturnAgent]        = useState<ShopAgent | null>(null);
    const [returnPin,          setReturnPin]          = useState("");
    const [returnPinError,     setReturnPinError]     = useState("");
    const [returnPinShake,     setReturnPinShake]     = useState(false);
    const [returnProcessing,   setReturnProcessing]   = useState(false);
    const [returnError,        setReturnError]        = useState("");

    const [expandedCreditId,    setExpandedCreditId]    = useState<string | null>(null);
    const [expandedCustomerKey, setExpandedCustomerKey] = useState<string | null>(null);
    const [creditPayments,      setCreditPayments]      = useState<Record<string, CreditPayment[]>>({});
    const [paymentsLoading,     setPaymentsLoading]     = useState<string | null>(null);
    const [creditReturns, setCreditReturns] = useState<Record<string, TransactionReturn[]>>({});

    const [creditSearch, setCreditSearch] = useState("");
    const [creditDateFilter,  setCreditDateFilter]  = useState<"all" | "today" | "week" | "month" | "year" | "specific">("all");
    const [creditMonthFilter, setCreditMonthFilter] = useState("");
    const [creditFilter, setCreditFilter] = useState<"all" | "open" | "settled" | "returns">("all");
    const [creditPage,   setCreditPage]   = useState(1);
    const CREDIT_PAGE_SIZE = 15;

    const [productAttrs, setProductAttrs] = useState<ProductAttrsMap>({});
    

    const [businessName,    setBusinessName]    = useState("");
    const [sendStmtGroup,   setSendStmtGroup]   = useState<CustomerCreditGroup | null>(null);
    const [sendStmtPhone,   setSendStmtPhone]   = useState("");
    const [sendStmtSending, setSendStmtSending] = useState(false);
    const [sendStmtError,   setSendStmtError]   = useState("");
    const [sendStmtSent,    setSendStmtSent]    = useState(false);




    const [returnItems, setReturnItems] = useState<{ product_id: string; product_name: string; original_qty: number; remaining_qty: number; unit_price: number; return_qty: number }[]>([]);
    const openReturnModal = async (cs: CreditSale) => {
      // Fetch existing returns for this credit sale
      const { data: returnsData } = await supabase.rpc("get_transaction_returns", {
        p_transaction_ids: [cs.id]
      });
    
      // Build map: product_id -> total returned quantity
      const returnedMap: Record<string, number> = {};
      for (const ret of (returnsData || [])) {
        const pid = ret.product_id;
        if (pid) {
          returnedMap[pid] = (returnedMap[pid] || 0) + ret.quantity_returned;
        }
      }
  
     // Build item list with remaining quantities
     const items = cs.items
    .map(item => {
    const alreadyReturned = returnedMap[item.product_id] || 0;
    const remaining = item.quantity - alreadyReturned;
    if (remaining <= 0) return null;

    // Prefer the price the item was actually sold at.
    // `subtotal / quantity` is the most reliable source if unit_price
    // was ever overwritten by a catalog join.
    const soldPrice = item.quantity > 0
      ? Math.round(item.subtotal / item.quantity)
      : item.unit_price;

    return {
      product_id:    item.product_id,
      product_name:  item.product_name,
      original_qty:  item.quantity,
      remaining_qty: remaining,
      unit_price:    soldPrice || item.unit_price,   // ← real sale price
      return_qty:    remaining,
    };
  })
  .filter((x): x is NonNullable<typeof x> => x !== null);
  
    setReturnTarget(cs);
    setReturnItems(items);
    setReturnRefundMethod("cash");
    setReturnCashRefund("");
    setReturnMpesaRefund("");
    setReturnAgent(null);
    setReturnPin("");
    setReturnPinError("");
    setReturnError("");
  };

  // ── Fetch agents (SECURITY DEFINER — works without auth session) ─────
  const fetchAgents = useCallback(async () => {
    if (!shop) return;
    const { data: shopAgentsRaw } = await supabase.rpc("get_shop_agents_v2", { p_shop_id: shop.id });
      setAgents((shopAgentsRaw || []).map((r: any) => ({
        id: r.id, active: r.active,
        agent: { id: r.agent_id, name: r.agent_name ?? "Agent", agent_id: r.agent_code ?? "", avatar: r.agent_avatar ?? "" },
      })));
  }, [shop]);

  useEffect(() => { fetchAgents(); }, [fetchAgents]);


useEffect(() => {
  setCreditPage(1);
}, [creditSearch, creditFilter, creditDateFilter, creditMonthFilter]);

 

  // ── Fetch credit sales (SECURITY DEFINER — works without auth session) ─
  const fetchCreditSales = useCallback(async () => {
    if (!shop) return;
    setCreditLoading(true);
  
    const { data: salesRes } = await supabase.rpc("get_shop_credit_sales", { p_shop_id: shop.id });
    const salesData = (salesRes || []) as CreditSale[];
  
    let returnsMap: Record<string, TransactionReturn[]> = {};
    const saleIds = salesData.map(s => s.id);
    if (saleIds.length > 0) {
      const { data: returnsData } = await supabase.rpc("get_transaction_returns", {
        p_transaction_ids: saleIds,
      });
      for (const ret of (returnsData || []) as TransactionReturn[]) {
        const tid = ret.original_transaction_id;
        (returnsMap[tid] ||= []).push(ret);
      }
    }
  
    // One batched update: sales + returns committed together.
    // No render can observe one without the other.
    setCreditSales(salesData);
    setCreditReturns(returnsMap);
    setCreditLoading(false);
  }, [shop]);

  useEffect(() => {
  if (!shop) return;
  const ids = [...new Set(
    creditSales.flatMap(cs => cs.items.map(i => i.product_id)).filter(Boolean)
  )];
  if (ids.length === 0) return;

  supabase
    .from("products")
    .select("id, name, attributes")
    .in("id", ids)
    .then(({ data }) => {
      const map: typeof productAttrs = {};
      for (const p of data || []) {
        map[p.id] = {
          base_name: (p as any).name,
          attributes: (p as any).attributes ?? null,
        };
      }
      setProductAttrs(map);
    });
}, [creditSales, shop]);



  useEffect(() => { fetchCreditSales(); }, [fetchCreditSales]);

  useEffect(() => {
    if (!shop) return;
    const ch = supabase.channel("shop-credit-live-req")
      .on("postgres_changes", { event: "*", schema: "public", table: "shop_credit_sales", filter: `shop_id=eq.${shop.id}` }, fetchCreditSales)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [shop, fetchCreditSales]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") fetchCreditSales(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", fetchCreditSales);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", fetchCreditSales);
    };
  }, [fetchCreditSales]);

  useEffect(() => {
    if (!shop?.owner_id) return;
    supabase
      .from("profiles")
      .select("business_name")
      .eq("id", shop.owner_id)
      .single()
      .then(({ data }) => { if (data?.business_name) setBusinessName(data.business_name); });
  }, [shop?.owner_id]);

  // ── Fetch credit payments (SECURITY DEFINER) ──────────────────────────
  const fetchPaymentsFor = useCallback(async (creditSaleId: string) => {
    setPaymentsLoading(creditSaleId);
    const { data } = await supabase.rpc("get_credit_payments", { p_credit_sale_id: creditSaleId });
    setCreditPayments(prev => ({ ...prev, [creditSaleId]: (data || []) as CreditPayment[] }));
    setPaymentsLoading(null);
  }, []);

  const toggleCreditCard = (id: string) => {
    if (expandedCreditId === id) { setExpandedCreditId(null); }
    else { setExpandedCreditId(id); if (!creditPayments[id]) fetchPaymentsFor(id); }
  };

  useEffect(() => {
  if (creditSubTab !== "charts") return;
  creditSales.forEach(s => {
    if (creditPayments[s.id] === undefined) fetchPaymentsFor(s.id);
  });
}, [creditSubTab, creditSales, creditPayments, fetchPaymentsFor]);



  // ── Credit handlers ───────────────────────────────────────────────────
  const handleRecordPayment = async (agent: ShopAgent) => {
    if (!payTarget && !payGroupSales) return;
    if (!isOnline) { setPayError("Recording a credit payment requires an internet connection. Please reconnect and try again."); return; }
    const payCash  = Math.round(Number(payCashAmount)  || 0);
    const payMpesa = Math.round(Number(payMpesaAmount) || 0);
    const amount   = payCash + payMpesa;
    if (!amount || amount <= 0) { setPayError("Enter a Cash or M-Pesa payment amount."); return; }
    const autoMethod = payCash > 0 && payMpesa > 0 ? "split" : payMpesa > 0 ? "mpesa" : "cash";
    const mpesaRef   = payMpesa > 0 ? payMpesaRef.trim() || null : null;

    // ── Group-level: distribute oldest-first across all open sales ──
    if (payGroupSales) {
      const openSales = payGroupSales
        .filter(s => s.status === "pending" || s.status === "partial")
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
        const totalOwed      = openSales.reduce(
          (s, x) => s + owedByCustomer(x, creditReturns[x.id] || []),
          0
        );
      const totalCreditAmt = openSales.reduce((s, x) => s + x.amount, 0);
      const totalPaidBefore= openSales.reduce((s, x) => s + x.amount_paid, 0);
      if (amount > totalOwed + 0.01) { setPayError(`Amount exceeds total balance of ${fmt(totalOwed)}.`); return; }
      setPayProcessing(true);
      let remaining = amount, allocCash = 0, allocMpesa = 0;
      for (let i = 0; i < openSales.length; i++) {
        if (remaining <= 0.01) break;
        const sale      = openSales[i];
        const saleOwed  = owedByCustomer(sale, creditReturns[sale.id] || []);   // ← add this
        const applying  = Math.min(remaining, saleOwed);
        const isLast    = i === openSales.length - 1 || remaining - applying <= 0.01;
        const ratio     = amount > 0 ? applying / amount : 0;
        const saleCash  = isLast ? payCash  - allocCash  : Math.round(payCash  * ratio);
        const saleMpesa = isLast ? payMpesa - allocMpesa : Math.round(payMpesa * ratio);
        allocCash += saleCash; allocMpesa += saleMpesa;
        remaining -= applying;
        const { error: insErr } = await supabase.rpc("record_credit_payment", {
          p_credit_sale_id:        sale.id,
          p_shop_id:               shop?.id,
          p_owner_id:              shop?.owner_id,
          p_amount:                applying,
          p_payment_method:        autoMethod,
          p_mpesa_ref:             mpesaRef,
          p_collected_by_agent_id: agent.agent.agent_id,
          p_collected_by_name:     agent.agent.name,
          p_cash_amount:           saleCash,
          p_mpesa_amount:          saleMpesa,
        });
        if (insErr) { setPayProcessing(false); setPayError(insErr.message || "Failed to record payment. Try again."); return; }
        fetchPaymentsFor(sale.id);
      }
      const custPhone = openSales[0]?.customer_phone;
      if (custPhone) {
        supabase.functions.invoke("send-receipt", { body: {
          phone:          custPhone,
          business_name:  shop?.name || "Shop",
          customer_name:  openSales[0].customer_name,
          agent_name:     agent.agent.name,
          message_type:   "credit_payment",
          payment_method: autoMethod,
          mpesa_ref:      mpesaRef,
          initial_payment: amount,
          paid_so_far:    totalPaidBefore + amount,
          balance_due:    Math.max(0, totalOwed - amount),
          total_amount:   totalCreditAmt,
          items:          [],
        }});
      }
      setPayGroupSales(null);
      setPayMpesaRef(""); setPayCashAmount(""); setPayMpesaAmount("");
      setPayAgent(null); setPayPin(""); setPayPinError(""); setPayError(""); setPayProcessing(false);
      fetchCreditSales();
      return;
    }

    // ── Single-sale ──
    const targetReturns = creditReturns[payTarget!.id] || [];
    const balance = owedByCustomer(payTarget!, targetReturns);
    if (amount > balance) { setPayError(`Amount exceeds what is owed. Balance is ${fmt(balance)}.`); return; }
    setPayProcessing(true);
    const { error: insErr } = await supabase.rpc("record_credit_payment", {
      p_credit_sale_id:        payTarget!.id,
      p_shop_id:               shop?.id,
      p_owner_id:              shop?.owner_id,
      p_amount:                amount,
      p_payment_method:        autoMethod,
      p_mpesa_ref:             mpesaRef,
      p_collected_by_agent_id: agent.agent.agent_id,
      p_collected_by_name:     agent.agent.name,
      p_cash_amount:           payCash,
      p_mpesa_amount:          payMpesa,
    });
    if (insErr) { setPayProcessing(false); setPayError(insErr.message || "Failed to record payment. Try again."); return; }

    if (payTarget!.customer_phone) {
      supabase.functions.invoke("send-receipt", { body: {
        phone:          payTarget!.customer_phone,
        business_name:  shop?.name || "Shop",
        customer_name:  payTarget!.customer_name,
        agent_name:     agent.agent.name,
        message_type:   "credit_payment",
        payment_method: autoMethod,
        mpesa_ref:      mpesaRef,
        initial_payment: amount,
        paid_so_far:    payTarget!.amount_paid + amount,
        balance_due:    Math.max(0, balance - amount),
        total_amount:   payTarget!.amount,
        items:          [],
      }});
    }

    const saleId = payTarget!.id;
    setPayTarget(null);
    setPayMpesaRef("");
    setPayAgent(null); setPayPin(""); setPayPinError(""); setPayError(""); setPayProcessing(false);
    fetchCreditSales();
    fetchPaymentsFor(saleId);
  };

  const resetPayModal = () => {
    setPayTarget(null);
    setPayGroupSales(null);
    setPayMpesaRef(""); setPayCashAmount(""); setPayMpesaAmount("");
    setPayAgent(null); setPayPin(""); setPayPinError(""); setPayError(""); setPayProcessing(false);
    lockout.reset();
  };

 


  // ── Load stock for the replacement picker ─────────────────
const loadReplaceStock = useCallback(async () => {
  if (!shop) return [];
  const { data } = await supabase
    .from("shop_allocations")
    .select("id, remaining, product_id, product_name, product_sku, product_price, product_unit")
    .eq("shop_id", shop.id);

  const productIds = (data || []).map((a: any) => a.product_id).filter(Boolean);
  const productsMap: Record<string, any> = {};
  
  if (productIds.length > 0) {
    const { data: prods } = await supabase
      .from("products")
      .select("id, name, sku, price, unit, attributes") // 👈 ADDED attributes
      .in("id", productIds);
    for (const p of prods || []) productsMap[p.id] = p;
  }

  return (data || [])
    .filter((a: any) => a.product_id && (a.remaining ?? 0) > 0)
    .map((a: any) => {
      const p = productsMap[a.product_id];
      let baseName = p?.name || a.product_name || "—";
      
      // 👇 Appends Size/Color to the name
      if (p?.attributes && typeof p.attributes === "object") {
        const bits: string[] = [];
        if (p.attributes.Size) bits.push(p.attributes.Size);
        if (p.attributes.Color) bits.push(p.attributes.Color);
        for (const [k, v] of Object.entries(p.attributes)) {
          if (k !== "Size" && k !== "Color" && v) bits.push(`${k}: ${v}`);
        }
        if (bits.length > 0) baseName += ` · ${bits.join(" · ")}`;
      }

      return {
        product_id: a.product_id,
        name:       baseName, 
        sku:        p?.sku   || a.product_sku   || "",
        price:      Number(p?.price ?? a.product_price ?? 0),
        unit:       p?.unit  || a.product_unit  || "units",
        remaining:  Math.max(0, a.remaining ?? 0),
        buying_price: Number(p?.buying_price ?? 0) || null,
      };
    });
}, [shop]);

// ── Open the replace modal ────────────────────────────────
const openReplaceModal = async (cs: CreditSale) => {
  const { data: returnsData } = await supabase.rpc("get_transaction_returns", {
    p_transaction_ids: [cs.id],
  });

  const returnedMap: Record<string, number> = {};
  for (const ret of (returnsData || []) as any[]) {
    if (ret.product_id) {
      returnedMap[ret.product_id] =
        (returnedMap[ret.product_id] || 0) + Number(ret.quantity_returned);
    }
  }

  const items = cs.items
    .map(item => {
      const remaining = item.quantity - (returnedMap[item.product_id] || 0);
      if (remaining <= 0) return null;
      const soldPrice = item.quantity > 0
        ? Math.round(item.subtotal / item.quantity)
        : item.unit_price;
      return {
        product_id:    item.product_id,
        product_name:  item.product_name,
        original_qty:  item.quantity,
        remaining_qty: remaining,
        unit_price:    soldPrice || item.unit_price,
        return_qty:    0,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const stock = await loadReplaceStock();

  setReplaceTarget(cs);
  setReplaceItems(items);
  setReplaceStock(stock);
  setReplaceOutgoing([]);
  setReplacePickerOpen(false);
  setReplacePickerQuery("");
  setReplaceReason("");
  setReplaceMethod(null);
  setReplaceCash("");
  setReplaceMpesa("");
  setReplaceMpesaRef("");
  setReplaceAgent(null);
  setReplacePin("");
  setReplacePinError("");
  setReplaceCustomOpen(false);
  setReplaceCustomName("");
  setReplaceCustomPrice("");
  setReplaceCustomQty("1");
  setReplaceCustomUnit("pc");
  setReplaceError("");
  setReplaceSuccess(false);
};

function addReplaceCustomItem() {
  const name  = replaceCustomName.trim();
  const price = Number(replaceCustomPrice);
  const qty   = parseInt(replaceCustomQty, 10) || 0;
  const unit  = replaceCustomUnit.trim() || "pc";

  if (!name) { setReplaceError("Enter an item name."); return; }
  if (!Number.isFinite(price) || price < 0) { setReplaceError("Enter a valid price."); return; }
  if (qty < 1) { setReplaceError("Quantity must be at least 1."); return; }

  setReplaceOutgoing(prev => [
    ...prev,
    {
      product_id: null,               //  Tells the DB this is unlisted/custom
      name,
      sku: `custom-${Date.now()}`,    // Used only as a React key
      price,
      unit,
      remaining: 0,                   // No allocation to draw down
      qty,
      buying_price: null,             // Unknown cost
    },
  ]);

  setReplaceError("");
  setReplaceCustomName("");
  setReplaceCustomPrice("");
  setReplaceCustomQty("1");
  setReplaceCustomOpen(false);
}

// ── Submit ────────────────────────────────────────────────
const handleReplace = async (agent: ShopAgent) => {
  if (!replaceTarget || !shop) return;

  const itemsToReturn = replaceItems.filter(it => it.return_qty > 0);
  if (itemsToReturn.length === 0) { setReplaceError("Select at least one item to return."); return; }
  if (replaceOutgoing.length  === 0) { setReplaceError("Add at least one replacement item."); return; }

  // 👇 1. Skip stock check for custom items (null product_id)
  for (const out of replaceOutgoing) {
    if (!out.product_id) continue; 
    const s = replaceStock.find(x => x.product_id === out.product_id);
    if (!s || s.remaining < out.qty) {
      setReplaceError(`Not enough stock for ${out.name} — only ${s?.remaining ?? 0} left.`);
      return;
    }
  }

  const returnValue   = itemsToReturn.reduce((s, it) => s + it.return_qty * it.unit_price, 0);
  const exchangeValue = replaceOutgoing.reduce((s, o)  => s + o.qty * o.price, 0);
  const delta    = exchangeValue - returnValue;
  const absDelta = Math.abs(delta);
  const cash     = Math.round(Number(replaceCash)  || 0);
  const mpesa    = Math.round(Number(replaceMpesa) || 0);

  if (delta !== 0 && !replaceMethod) {
    setReplaceError(delta > 0
      ? "Customer must pay the difference — pick a payment method."
      : "Shop must refund the difference — pick a refund method.");
    return;
  }
  if (replaceMethod === "cash"  && cash  !== absDelta) { setReplaceError(`Cash must equal ${fmt(absDelta)}.`);  return; }
  if (replaceMethod === "mpesa" && mpesa !== absDelta) { setReplaceError(`M-Pesa must equal ${fmt(absDelta)}.`); return; }
  if (replaceMethod === "split" && cash + mpesa !== absDelta) { setReplaceError(`Split must equal ${fmt(absDelta)}.`); return; }

  setReplaceProcessing(true);
  setReplaceError("");

  try {
    const { data: result, error } = await supabase.rpc("record_credit_exchange", {
      p_credit_sale_id: replaceTarget.id,
      p_shop_id:        shop.id,
      p_owner_id:       shop.owner_id,
      p_return_items:   itemsToReturn.map(it => ({
        product_id:        it.product_id,
        product_name:      displayItemName(it, productAttrs),
        quantity_returned: it.return_qty,
        unit_price:        it.unit_price,
      })),
      p_exchange_items: replaceOutgoing.map(o => ({
        product_id:    o.product_id,
        product_name:  o.name,
        quantity:      o.qty,
        unit_price:    o.price,
      })),
      p_actor_name:   agent.agent.name,
      p_actor_code:   agent.agent.agent_id,
      p_actor_id:     agent.agent.id,
      p_reason:       replaceReason.trim() || "Exchanged",
      p_delta_method: delta !== 0 ? replaceMethod : null,
      p_delta_cash:   delta > 0 ? cash  : (delta < 0 ? cash  : 0),
      p_delta_mpesa:  delta > 0 ? mpesa : (delta < 0 ? mpesa : 0),
      p_delta_mpesa_ref: mpesa > 0 ? (replaceMpesaRef.trim() || null) : null,
      p_customer_name:   replaceTarget.customer_name,
    });

    if (error || !result?.success) {
      setReplaceError(result?.error || error?.message || "Failed to process exchange.");
      setReplaceProcessing(false);
      return;
    }

    setReplaceSuccess(true);
    setTimeout(() => {
      resetReplaceModal();
      fetchCreditSales();
    }, 1500);
  } catch (e: any) {
    setReplaceError(e?.message || "Unexpected error.");
    setReplaceProcessing(false);
  }
};

const resetReplaceModal = () => {
  setReplaceTarget(null);
  setReplaceItems([]);
  setReplaceOutgoing([]);
  setReplaceStock([]);
  setReplacePickerOpen(false);
  setReplacePickerQuery("");
  setReplaceReason("");
  setReplaceMethod(null);
  setReplaceCash("");
  setReplaceMpesa("");
  setReplaceMpesaRef("");
  setReplaceAgent(null);
  setReplacePin("");
  setReplacePinError("");
  setReplaceError("");
  setReplaceSuccess(false);
  setReplaceProcessing(false);
  lockout.reset();
  setReplaceCustomOpen(false);
  setReplaceCustomName("");
  setReplaceCustomPrice("");
  setReplaceCustomQty("1");
  setReplaceCustomUnit("pc");
};

  const handleMarkReturned = async (_agent: ShopAgent) => {
    if (!returnTarget || !shop) return;
    if (!isOnline) {
      setReturnError("Return requires an internet connection (restores stock on server).");
      return;
    }
  
    // Validate at least one item returned
    const selectedItems = returnItems.filter(it => it.return_qty > 0);
    // Ensure no item exceeds its remaining quantity
    for (const item of selectedItems) {
      if (item.return_qty > item.remaining_qty) {
        setReturnError(`Cannot return more than remaining for ${item.product_name}.`);
        return;
      }
    }
    if (selectedItems.length === 0) {
      setReturnError("Select at least one item to return.");
      return;
    }
  
    const returnValue   = selectedItems.reduce((s, it) => s + it.return_qty * it.unit_price, 0);
const refundable    = Math.min(returnValue, returnTarget.amount_paid);   // ← the cap
const clearsBalance = Math.max(0, returnValue - refundable);

const cash  = Math.round(Number(returnCashRefund)  || 0);
const mpesa = Math.round(Number(returnMpesaRefund) || 0);
const tot   = cash + mpesa;

// Refund can never exceed what the customer actually paid.
if (tot > refundable + 0.5) {
  setReturnError(
    `Refund cannot exceed what was paid (${fmt(refundable)}). ` +
    `The remaining ${fmt(clearsBalance)} will clear the balance instead.`
  );
  return;
}
    
    const method = tot > 0
      ? (cash > 0 && mpesa > 0 ? "split" : mpesa > 0 ? "mpesa" : "cash")
      : "cash"; // no refund given – use cash with 0 amounts
  
  
    // Build items array for RPC
    const itemsForRpc = selectedItems.map(it => ({
      product_id: it.product_id,
      quantity_returned: it.return_qty,
      unit_price: it.unit_price,
    }));
  
    setReturnProcessing(true);
    try {
      // Build a product_id → name map for the activity log note
      const productNames: Record<string, string> = {};
      for (const it of selectedItems) productNames[it.product_id] = displayItemName(it, productAttrs);

      const { data: result, error } = await supabase.functions.invoke(
        "record-credit-return",
        {
          body: {
            credit_sale_id: returnTarget.id,
            shop_id:        shop.id,
            owner_id:       shop.owner_id,
            items:          itemsForRpc,
            actor_name:     _agent.agent.name,
            actor_code:     _agent.agent.agent_id,
            actor_id:       _agent.agent.id,
            refund_method:  method,
            cash_amount:    cash,
            mpesa_amount:   mpesa,
            return_value:   returnValue,   // ← full value of goods returned
            refundable:     refundable,    // ← the cap
            clears_balance: clearsBalance,  // ← how much debt is simply written off
            reason:         "Customer return",
            product_names:  productNames,
            customer_name:  returnTarget.customer_name,
          },
        },
      );

      if (error || !result?.success) {
        console.error("Return error:", error ?? result?.error);
        setReturnError(
          (error as any)?.message
            ?? result?.error
            ?? "Failed to process return.",
        );
        setReturnProcessing(false);
        return;
      }
      // Success: reset and refresh
      resetReturnModal();
      fetchCreditSales();
      // Also refresh payments for this sale if needed
      if (returnTarget.id) fetchPaymentsFor(returnTarget.id);
    } catch (e: any) {
      setReturnError(e.message || "Unknown error");
      setReturnProcessing(false);
    }
  };

  const resetReturnModal = () => {
    setReturnTarget(null);
    setReturnItems([]);
    setReturnRefundMethod("cash"); 
    setReturnCashRefund("");
     setReturnMpesaRefund("");
    setReturnAgent(null);
     setReturnPin(""); 
     setReturnPinError(""); 
     setReturnError(""); 
     setReturnProcessing(false);
    lockout.reset();
  };

  // ── Computed ──────────────────────────────────────────────────────────

  const openCredit     = creditSales.filter(c => c.status === "pending" || c.status === "partial");

  // ── Credit tab search / filter / pagination ─────────────────
const allCreditGroups = groupByCustomer(creditSales, creditReturns);

const filteredCreditGroups = allCreditGroups.filter(g => {
  // ── Date filter — group passes if at least one sale is in range ──
  if (creditDateFilter !== "all") {
    const now = new Date();
    let start: Date | null = null;
    let end:   Date | null = null;

    if (creditDateFilter === "today") {
      start = new Date(now); start.setHours(0, 0, 0, 0);
    } else if (creditDateFilter === "week") {
      start = new Date(now);
      start.setDate(now.getDate() - now.getDay());
      start.setHours(0, 0, 0, 0);
    } else if (creditDateFilter === "month") {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (creditDateFilter === "year") {
      start = new Date(now.getFullYear(), 0, 1);
    } else if (creditDateFilter === "specific" && creditMonthFilter) {
      const [y, m] = creditMonthFilter.split("-").map(Number);
      start = new Date(y, m - 1, 1);
      end   = new Date(y, m, 0, 23, 59, 59, 999);
    }

    const hasInRange = g.sales.some(s => {
      const d = new Date(s.created_at);
      if (start && d < start) return false;
      if (end   && d > end)   return false;
      return true;
    });
    if (!hasInRange) return false;
  }

  if (creditSearch.trim()) {
  
    const q = creditSearch.toLowerCase();
    const itemsText = g.sales.flatMap(s => s.items.map(i => i.product_name)).join(" ");
    const hay = `${g.customer_name} ${g.customer_phone ?? ""} ${itemsText}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (creditFilter === "open"    && !g.hasOpen) return false;
  if (creditFilter === "settled" &&  g.hasOpen) return false;
  if (creditFilter === "returns") {
    const hasReturns = g.sales.some(s => (creditReturns[s.id] || []).length > 0);
    if (!hasReturns) return false;
  }
  return true;
});

const creditTotalExtended    = creditSales.reduce((s, cs) => s + cs.amount, 0);
const creditTotalPaid        = creditSales.reduce((s, cs) => s + cs.amount_paid, 0);
const creditTotalOutstanding = allCreditGroups.reduce((s, g) => s + g.totalOutstanding, 0);
const creditTotalShopOwes    = allCreditGroups.reduce((s, g) => s + getGroupShopOwes(g, creditReturns), 0);

const totalCreditPages  = Math.max(1, Math.ceil(filteredCreditGroups.length / CREDIT_PAGE_SIZE));
const safeCreditPage    = Math.min(creditPage, totalCreditPages);
const pagedCreditGroups = filteredCreditGroups.slice((safeCreditPage - 1) * CREDIT_PAGE_SIZE, safeCreditPage * CREDIT_PAGE_SIZE);


  const statusColor = (s: string) => s === "paid" ? "#34d399" : s === "returned" ? "#6b7280" : s === "partial" ? "#fbbf24" : "#f87171";
  const statusLabel = (s: string) => s === "paid" ? "Paid" : s === "returned" ? "Returned" : s === "partial" ? "Partial" : "Pending";


  async function handleSendStatement() {
    if (!sendStmtGroup || !shop) return;
    const phone = sendStmtPhone.trim();
    if (!phone) { setSendStmtError("Please enter a phone number."); return; }
  
    setSendStmtSending(true);
    setSendStmtError("");
  
    const openSales = sendStmtGroup.sales.filter(cs => cs.status === "pending" || cs.status === "partial");
    
    // ── Compute outstanding items for each sale ──
    const allItems = openSales.flatMap(cs => getOutstandingItems(cs, creditReturns, productAttrs));
    const totalAmount = openSales.reduce((s, cs) => s + cs.amount, 0);   // original invoice
      const totalReturned = openSales.reduce((s, cs) => {
        const returns = creditReturns[cs.id] || [];
        return s + returns.reduce((rs, r) => rs + Number(r.quantity_returned) * Number(r.unit_price), 0);
      }, 0);
      const totalPaid = openSales.reduce((s, cs) => s + cs.amount_paid, 0);
      const totalRefunded = openSales.reduce((s, cs) => {
        const returns = creditReturns[cs.id] || [];
        return s + returns.reduce(
          (rs, r) => rs + Number(r.refund_cash_amount || 0) + Number(r.refund_mpesa_amount || 0), 0);
      }, 0);
      const balanceDue = Math.max(0, totalAmount - totalReturned - totalPaid + totalRefunded);
  
    try {
      const { data } = await supabase.functions.invoke("send-receipt", {
        body: {
          phone,
          business_name: businessName || shop.name || "Business",
          agent_name:    openSales[0]?.seller_name ?? "",
          customer_name: sendStmtGroup.customer_name,
          items:         allItems,  // now only outstanding items
          total_amount:  totalAmount,
          payment_method: "credit",
          initial_payment: totalPaid,
          balance_due:   balanceDue,
          message_type:  openSales.length > 1 ? "credit_statement" : "credit_sale",
        },
      });
      if (data?.sent) {
        
      logCreditReminder({
        ownerId: shop.owner_id,
        shopId: shop.id,
        source: "shop",
        customerKey: normalizeCustomerKey(sendStmtGroup.customer_phone, sendStmtGroup.customer_name),
        customerName: sendStmtGroup.customer_name,
        customerPhone: sendStmtGroup.customer_phone,
        sentTo: phone,
        balanceDue,
        saleIds: openSales.map(s => s.id),
        sentByName: openSales[0]?.seller_name ?? null,
      });
        setSendStmtSent(true);
        setTimeout(() => { setSendStmtGroup(null); setSendStmtSent(false); setSendStmtPhone(""); }, 1500);
      } else {
        setSendStmtError("Failed to send. Check the phone number and try again.");
      }
    } catch (e: any) {
      setSendStmtError(e?.message ?? "Unknown error");
    } finally {
      setSendStmtSending(false);
    }
  }


  // ── Tab labels ────────────────────────────────────────────────────────
    // ── Tab labels ────────────────────────────────────────────────────────
 const counts = useActivityCounts(shop?.id);

const tabs: { key: ActiveTab; label: string }[] = [
  { key: "credit",     label: `📝 Credit (${counts.openCredit})` },
  { key: "expenses",   label: `💸 Expenses (${counts.expenses})` },
  { key: "outsourced", label: `🏬 Outsourced (${counts.outsourced})` },
  { key: "requests",   label: `📋 Requests${counts.pendingRequests > 0 ? ` (${counts.pendingRequests})` : ""}` },
];

  return (
    <div style={{ minHeight: "100vh", background: theme.bg.base, color: theme.text.primary, fontFamily: theme.font.body }}>
      <style>{`
        
        @keyframes slideUp { from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:translateY(0)} }
        @keyframes spin    { to{transform:rotate(360deg)} }
        
       /* ── Return modal: vh → dvh fallback ─────────────────────────────
   vh is the universal baseline. dvh overrides it on browsers that
   support it (Safari 15.4+, Chrome 108+) so the sheet tracks the
   VISIBLE viewport as the mobile URL bar collapses/expands.
   On phones it's a bottom sheet capped at 92dvh; on tablet/desktop
   it's a centered dialog capped at 90dvh. */
.return-modal-overlay {
  height: 100vh;
  height: 100dvh;          /* ignored by old browsers, wins on new */
}
.return-modal-shell {
  max-height: 90vh;                                          /* fallback for old browsers */
  max-height: calc(100vh - clamp(32px, 12vh, 144px));        /* reserves space for top bar */
}
@supports (height: 100dvh) {
  .return-modal-shell {
    max-height: calc(100dvh - clamp(32px, 12vh, 144px));     /* uses true visible viewport */
  }
}
@media (max-width: 640px) {
  .return-modal-shell {
    max-height: 92dvh;
    /* iOS home-indicator clearance — the inner body also adds
       env(safe-area-inset-bottom), so the sheet always keeps the
       PIN pad fully tappable. */
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
}
/* Tablet-ish — a touch more breathing room than desktop */
@media (min-width: 641px) and (max-width: 1024px) {
  .return-modal-shell { max-height: 92dvh; }
}
${theme.kiCss}
      `}</style>

      {/* ── Header ── */}
      <div style={{ borderBottom: `1px solid ${theme.border.default}`, padding: "16px 16px 0" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 16 }}>
          <div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 20, letterSpacing: "-0.02em" }}>Activity</div>
            <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: theme.font.mono, marginTop: 2 }}>
              {shop?.name}
            </div>
          </div>
        </div>

        {/* Tab bar */}
        <div style={{ display: "flex", overflowX: "auto", gap: 0 }}>
          {tabs.map(t => (
            <button key={t.key} onClick={() => setActiveTab(t.key)}
              style={{ padding: isMobile ? "12px 14px" : "14px 20px", border: "none", borderBottom: `2px solid ${activeTab === t.key ? theme.accent.cyan : "transparent"}`, background: "transparent", color: activeTab === t.key ? theme.accent.cyan : theme.text.muted, fontFamily: theme.font.mono, fontSize: isMobile ? 11 : 12, cursor: "pointer", fontWeight: activeTab === t.key ? 600 : 400, whiteSpace: "nowrap", flexShrink: 0 }}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Offline banner ── */}
      {!isOnline && (
        <div style={{ margin: "12px 16px 0", background: "rgba(146,64,14,0.15)", border: "1px solid rgba(251,191,36,0.3)", borderRadius: 14, padding: "12px 16px", display: "flex", alignItems: "flex-start", gap: 12 }}>
          <span style={{ fontSize: 18, flexShrink: 0, marginTop: 1 }}>⚡</span>
          <div style={{ fontSize: 12, fontFamily: theme.font.mono, color: "#fbbf24", lineHeight: 1.6 }}>
            <strong>Offline mode</strong> — Requests and expenses will be queued and sent when connection returns.
            Credit payments and returns require a live connection.
            {queuedItems.length > 0 && (
              <div style={{ marginTop: 4, color: theme.text.muted }}>
                {queuedItems.length} item{queuedItems.length !== 1 ? "s" : ""} queued.
              </div>
            )}
          </div>
        </div>
      )}

      {/* All writes use SECURITY DEFINER RPCs — no auth session banner needed */}

      {/* ══ REQUESTS TAB ══ */}
      {activeTab === "requests" && <RequestsTab />}

     {/* ══ EXPENSES TAB ══ */}
     {activeTab === "expenses" && <ExpensesTab agents={agents} lockout={lockout} isMobile={isMobile} />}

{activeTab === "outsourced" && (
  <PosOutsourced shop={shop} agents={agents} isMobile={isMobile} isOnline={isOnline} lockout={lockout} />
)}

            {/* ══ CREDIT TAB ══ */}
      {activeTab === "credit" && (
        <div style={{ padding: isMobile ? "16px 16px 100px" : "24px 40px 100px", display: "flex", flexDirection: "column", gap: 14 }}>     

          {/* ── Sub-tabs ── */}
          <div style={{ display: "flex", gap: 0, borderBottom: `1px solid ${theme.border.default}` }}>
            {(["list", "charts"] as const).map(k => (
              <button key={k} onClick={() => setCreditSubTab(k)}
                style={{
                  padding: "10px 16px", border: "none",
                  borderBottom: `2px solid ${creditSubTab === k ? theme.accent.cyan : "transparent"}`,
                  background: "transparent",
                  color: creditSubTab === k ? theme.accent.cyan : theme.text.muted,
                  fontFamily: theme.font.mono, fontSize: 12,
                  fontWeight: creditSubTab === k ? 700 : 500,
                  cursor: "pointer",
                }}>
                {k === "list" ? "📋 List" : "📊 Charts"}
              </button>
            ))}
          </div>

          {creditSubTab === "charts" ? (
            <CreditCharts
              creditSales={creditSales}
              creditReturns={creditReturns}
              creditPayments={creditPayments}
              range={creditChartsRange}
              setRange={setCreditChartsRange}
              groupByCustomer={(sales) => groupByCustomer(sales, creditReturns)}
              theme={theme}
              fmt={fmt}
            />
          ) : creditLoading ? (
            <div style={{ textAlign: "center", padding: "40px 0" }}>
              <div style={{ width: 22, height: 22, border: "3px solid rgba(248,113,113,0.2)", borderTopColor: theme.accent.red, borderRadius: "50%", animation: "spin 0.8s linear infinite", margin: "0 auto" }} />
            </div>
          ) : creditSales.length === 0 ? (
            <div style={{ textAlign: "center", padding: "50px 20px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16 }}>
              <div style={{ fontSize: 44, opacity: 0.2, marginBottom: 12 }}>📝</div>
              <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: theme.font.mono }}>No credit sales yet</div>
              <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: theme.font.mono, marginTop: 5, opacity: 0.6 }}>Use "Pay Later" when processing a sale</div>
            </div>
                   ) : (
            <>
              {/* ══ Summary cards ══ */}
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: isMobile ? 8 : 12 }}>
                {[
                  { label: "Total Credit", value: fmt(creditTotalExtended),    icon: "📝", color: theme.accent.gold, sub: `${allCreditGroups.length} customer${allCreditGroups.length !== 1 ? "s" : ""}` },
                  { label: "Collected",    value: fmt(creditTotalPaid),        icon: "✅", color: "#34d399",         sub: "payments received" },
                  { label: "Outstanding",  value: fmt(creditTotalOutstanding), icon: "⏳", color: "#f87171",         sub: "owed to shop" },
                  { label: "Open Sales",   value: String(openCredit.length),   icon: "📋", color: theme.accent.cyan, sub: openCredit.length > 0 ? "awaiting payment" : "all settled" },
                ].map(s => (
                  <div key={s.label} style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 4 }}>
                      <span style={{ fontSize: 11 }}>{s.icon}</span>
                      <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>{s.label}</span>
                    </div>
                    <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: isMobile ? 16 : 20, color: s.color, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.value}</div>
                    <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2, opacity: 0.7 }}>{s.sub}</div>
                  </div>
                ))}
              </div>

              {/* ══ We owe customer banner ══ */}
              {creditTotalShopOwes > 0 && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", background: "rgba(192,132,252,0.06)", border: "1px solid rgba(192,132,252,0.25)", borderRadius: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16 }}>💸</span>
                    <div>
                      <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: "#c084fc", fontWeight: 700 }}>We Owe Customers</div>
                      <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "rgba(192,132,252,0.7)", marginTop: 1 }}>Refunds not yet paid out</div>
                    </div>
                  </div>
                  <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 15, color: "#c084fc" }}>{fmt(creditTotalShopOwes)}</div>
                </div>
              )}

              {/* ══ Search + filter chips ══ */}
              <div style={{ display: "flex", flexDirection: "column", gap: 10, background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
                <div style={{ position: "relative" }}>
                  <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 13, opacity: 0.4, pointerEvents: "none" }}>🔍</span>
                  <input
                    type="text"
                    value={creditSearch}
                    onChange={e => setCreditSearch(e.target.value)}
                    placeholder="Search customer, phone, product…"
                    style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px 9px 32px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 9, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, outline: "none" }}
                  />
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", paddingRight: 4 }}>
                    Show
                  </span>
                  {([
                    { key: "all",     label: "All"     },
                    { key: "open",    label: "Open"    },
                    { key: "settled", label: "Settled" },
                    { key: "returns", label: "Returns" },
                  ] as const).map(({ key, label }) => {
                    const active = creditFilter === key;
                    return (
                      <button key={key} type="button"
                        onClick={() => setCreditFilter(key)}
                        style={{
                          padding: "5px 10px", borderRadius: 20,
                          border: `1px solid ${active ? theme.accent.cyan : theme.border.default}`,
                          background: active ? "rgba(6,182,212,0.12)" : "transparent",
                          color: active ? theme.accent.cyan : theme.text.muted,
                          fontFamily: theme.font.mono, fontSize: 11, fontWeight: active ? 700 : 500,
                          cursor: "pointer",
                        }}>
                        {label}
                      </button>
                    );
                  })}
                                    <span style={{ marginLeft: "auto", fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                    {filteredCreditGroups.length} of {allCreditGroups.length}
                  </span>
                </div>

                {/* ── Date filter row ── */}
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", paddingRight: 4 }}>
                    Date
                  </span>
                  {([
                    { key: "all",   label: "All time"   },
                    { key: "today", label: "Today"      },
                    { key: "week",  label: "This week"  },
                    { key: "month", label: "This month" },
                    { key: "year",  label: "This year"  },
                  ] as const).map(({ key, label }) => {
                    const active = creditDateFilter === key;
                    return (
                      <button key={key} type="button"
                        onClick={() => { setCreditDateFilter(key); setCreditMonthFilter(""); }}
                        style={{
                          padding: "5px 10px", borderRadius: 20,
                          border: `1px solid ${active ? theme.accent.cyan : theme.border.default}`,
                          background: active ? "rgba(6,182,212,0.12)" : "transparent",
                          color: active ? theme.accent.cyan : theme.text.muted,
                          fontFamily: theme.font.mono, fontSize: 11, fontWeight: active ? 700 : 500,
                          cursor: "pointer",
                        }}>
                        {label}
                      </button>
                    );
                  })}
                  {/* Specific-month chip */}
                  <div style={{
                    position: "relative",
                    padding: "5px 10px", borderRadius: 20,
                    border: `1px solid ${creditDateFilter === "specific" && creditMonthFilter ? theme.accent.cyan : theme.border.default}`,
                    background: creditDateFilter === "specific" && creditMonthFilter ? "rgba(6,182,212,0.12)" : "transparent",
                    color: creditDateFilter === "specific" && creditMonthFilter ? theme.accent.cyan : theme.text.muted,
                    fontFamily: theme.font.mono, fontSize: 11,
                    fontWeight: creditDateFilter === "specific" && creditMonthFilter ? 700 : 500,
                    cursor: "pointer", overflow: "hidden",
                    display: "inline-flex", alignItems: "center", gap: 4,
                  }}>
                    📅 {creditMonthFilter
                      ? new Date(creditMonthFilter + "-01").toLocaleDateString("en-KE", { month: "short", year: "numeric" })
                      : "Month"}
                    <input
                      type="month"
                      value={creditMonthFilter}
                      onChange={e => {
                        setCreditMonthFilter(e.target.value);
                        setCreditDateFilter(e.target.value ? "specific" : "all");
                      }}
                      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", border: "none", padding: 0, margin: 0 }}
                    />
                  </div>
                </div>
              </div>

              {/* ══ List / no-matches ══ */}
              {filteredCreditGroups.length === 0 ? (
                <div style={{ textAlign: "center", padding: "50px 20px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16 }}>
                  <div style={{ fontSize: 44, opacity: 0.2, marginBottom: 12 }}>🔍</div>
                  <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: theme.font.mono }}>No credit customers match your filters</div>
                  <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: theme.font.mono, marginTop: 5, opacity: 0.6 }}>Try clearing search or filters</div>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {pagedCreditGroups.map(group => {
                    const isGroupExpanded = expandedCustomerKey === group.key;
                const openCount = group.sales.filter(cs => cs.status === "pending" || cs.status === "partial").length;
                return (
                  <div key={group.key} style={{ background: theme.bg.card, border: `1px solid ${isGroupExpanded ? "rgba(192,132,252,0.3)" : group.hasOpen ? "rgba(248,113,113,0.2)" : theme.border.default}`, borderRadius: 16, overflow: "hidden", transition: "border-color 0.15s" }}>
                    {/* Customer group header */}
                    <button
                      onClick={() => {
                        const next = isGroupExpanded ? null : group.key;
                        setExpandedCustomerKey(next);
                        if (next) group.sales.forEach(s => { if (!creditPayments[s.id]) fetchPaymentsFor(s.id); });
                      }}
                      style={{ width: "100%", padding: "14px 16px", display: "flex", justifyContent: "space-between", alignItems: "flex-start", background: "transparent", border: "none", cursor: "pointer", textAlign: "left", color: "inherit" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                          <div style={{ fontWeight: 700, fontSize: 14, color: theme.text.primary }}>{group.customer_name}</div>
                          {group.hasOpen && (
                            <div style={{ background: "rgba(248,113,113,0.15)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: theme.font.mono, color: "#f87171", fontWeight: 600 }}>
                              {openCount} open
                            </div>
                          )}
                                                   {group.sales.length > 1 && (
                            <div style={{ background: "rgba(192,132,252,0.12)", border: "1px solid rgba(192,132,252,0.25)", borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: theme.font.mono, color: "#c084fc", fontWeight: 600 }}>
                              {group.sales.length} sales
                            </div>
                          )}
                          {(() => {
                            const totalReturns = group.sales.reduce((sum, s) => {
                              const saleReturns = creditReturns[s.id] || [];
                              return sum + saleReturns.reduce((rs, r) => rs + r.quantity_returned, 0);
                            }, 0);
                            if (totalReturns === 0) return null;
                            return (
                              <div style={{
                                background: "rgba(251,191,36,0.12)",
                                border: "1px solid rgba(251,191,36,0.35)",
                                borderRadius: 10,
                                padding: "2px 8px",
                                fontSize: 9,
                                fontFamily: theme.font.mono,
                                color: "#fbbf24",
                                fontWeight: 700,
                              }}>
                                ↩ {totalReturns} returned
                              </div>
                            );
                          })()}
                          {(() => {
                          const shopOwes = getGroupShopOwes(group, creditReturns);
                          if (shopOwes <= 0) return null;
                          return (
                            <div style={{
                              background: "rgba(192,132,252,0.15)",
                              border: "1px solid rgba(192,132,252,0.45)",
                              borderRadius: 10,
                              padding: "2px 8px",
                              fontSize: 9,
                              fontFamily: theme.font.mono,
                              color: "#c084fc",
                              fontWeight: 700,
                            }}>
                              💸 We owe customer {fmt(shopOwes)}
                            </div>
                                                );
                        })()}
                        </div>

                        {/* ── Progress bar — fills as customer pays down balance ── */}
                        {(() => {
                          const totalOwed = group.totalOutstanding + group.totalPaid;
                          const pct = totalOwed > 0
                            ? Math.min(100, Math.round((group.totalPaid / totalOwed) * 100))
                            : 100;
                          const barColor = !group.hasOpen
                            ? "#34d399"
                            : pct >= 67 ? "#34d399"
                            : pct >= 33 ? "#fbbf24"
                            : "#f87171";
                          return (
                            <div style={{ marginTop: 8, marginBottom: 6, width: "100%", maxWidth: 280 }}>
                              <div style={{
                                width: "100%",
                                height: 6,
                                borderRadius: 3,
                                background: "rgba(255,255,255,0.06)",
                                overflow: "hidden",
                              }}>
                                <div style={{
                                  width: `${pct}%`,
                                  height: "100%",
                                  background: barColor,
                                  borderRadius: 3,
                                  transition: "width 0.4s ease, background 0.3s ease",
                                }} />
                              </div>
                              <div style={{
                                display: "flex",
                                justifyContent: "space-between",
                                marginTop: 3,
                                fontSize: 9,
                                fontFamily: theme.font.mono,
                                color: theme.text.muted,
                              }}>
                                <span style={{ color: barColor, fontWeight: 600 }}>
                                  {pct}% paid
                                </span>
                                <span>
                                  {fmt(group.totalPaid)} / {fmt(totalOwed)}
                                </span>
                              </div>
                            </div>
                          );
                        })()}

                        <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                          {[
                            group.customer_phone || null,
                            group.totalPaid > 0 && group.hasOpen ? `${fmt(group.totalPaid)} paid` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, flexShrink: 0, marginLeft: 12 }}>
                    {(() => {
                      const shopOwes = getGroupShopOwes(group, creditReturns);
                      if (shopOwes > 0) {
                        return (
                          <>
                            <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 15, color: "#c084fc" }}>{fmt(shopOwes)}</div>
                            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#c084fc", fontWeight: 700 }}>we owe customer</div>
                          </>
                        );
                      }
                      if (group.hasOpen) {
                        return (
                          <>
                            <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 15, color: "#f87171" }}>{fmt(group.totalOutstanding)}</div>
                            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>outstanding</div>
                          </>
                        );
                      }
                      return (
                        <>
                          <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 15, color: "#34d399" }}>{fmt(group.totalAmount)}</div>
                          <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399" }}>all settled</div>
                        </>
                      );
                    })()}
                    <div style={{ fontSize: 10, color: theme.text.muted, marginTop: 2 }}>{isGroupExpanded ? "▲" : "▼"}</div>
                  </div>
                    </button>

                    {isGroupExpanded && (
                      <div style={{ borderTop: `1px solid ${theme.border.default}` }}>

                                               {/* Action row — delete always available, others only when open */}
                                               <div style={{ padding: "10px 16px", borderBottom: `1px solid ${theme.border.default}`, display: "flex", gap: 8 }}>
                          {group.hasOpen && (
                            <>
                              <button
                                onClick={() => { setPayGroupSales(group.sales.filter(s => s.status === "pending" || s.status === "partial")); setPayMpesaRef(""); setPayCashAmount(""); setPayMpesaAmount(""); setPayAgent(null); setPayPin(""); setPayPinError(""); setPayError(""); }}
                                style={{ flex: 1, padding: "10px 14px", background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.3)", borderRadius: 10, color: "#34d399", fontFamily: theme.font.mono, fontSize: 12, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                                💰 Record Payment
                              </button>
                              <button
                                onClick={() => { setSendStmtGroup(group); setSendStmtPhone(group.customer_phone || ""); setSendStmtError(""); setSendStmtSent(false); }}
                                style={{ flex: 1, padding: "10px 14px", background: "rgba(192,132,252,0.1)", border: "1px solid rgba(192,132,252,0.3)", borderRadius: 10, color: "#c084fc", fontFamily: theme.font.mono, fontSize: 12, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                                📱 Send Statement
                              </button>
                            </>
                          )}
                          
                        </div>

                        
                        {group.sales.map((cs, csIdx, arr) => {
                          const saleReturns = creditReturns[cs.id] || [];
                          const balance     = owedByCustomer(cs, saleReturns);
                          const sc          = statusColor(cs.status);
                          const isOpen     = cs.status === "pending" || cs.status === "partial";
                          const isExpanded = expandedCreditId === cs.id;
                          const payments   = creditPayments[cs.id] || [];
                          const loadingPay = paymentsLoading === cs.id;
                          const isLast     = csIdx === arr.length - 1;
                          return (
                            
                            <div key={cs.id} style={{ borderBottom: isLast ? "none" : `1px solid ${theme.border.default}` }}>
                            <div
                              onClick={() => toggleCreditCard(cs.id)}
                              style={{ width: "100%", padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "flex-start", background: isExpanded ? "rgba(6,182,212,0.03)" : "transparent", cursor: "pointer", textAlign: "left", color: "inherit" }}>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 3, flexWrap: "wrap" }}>
                                  <div style={{ background: `${sc}20`, border: `1px solid ${sc}50`, borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: theme.font.mono, color: sc, fontWeight: 600 }}>
                                    {statusLabel(cs.status)}
                                  </div>
                                  <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                                    {new Date(cs.created_at).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })} · {cs.seller_name}
                                  </div>
                                </div>
                                <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.secondary, display: "flex", flexWrap: "wrap", gap: 6 }}>
                                  {(() => {
                                    const returnsForSale = creditReturns[cs.id] || [];
                                    const returnedMap: Record<string, number> = {};
                                    for (const ret of returnsForSale) {
                                      if (ret.product_id) {
                                        returnedMap[ret.product_id] = (returnedMap[ret.product_id] || 0) + ret.quantity_returned;
                                      }
                                    }
                                    return cs.items.map((item, i) => {
                                      const returned  = returnedMap[item.product_id] || 0;
                                      const remaining = item.quantity - returned;
                                      const last      = i === cs.items.length - 1;

                                      return (
                                        <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                                          {remaining === 0 ? (
                                            /* Fully returned — strikethrough so it stays visible but reads as "returned" */
                                            <>
                                              <span style={{ textDecoration: "line-through", opacity: 0.55 }}>
                                                {item.product_name} ×{item.quantity}
                                              </span>
                                              <span style={{ fontSize: 9, color: "#fbbf24", fontWeight: 700 }}>
                                                ↩ returned
                                              </span>
                                            </>
                                          ) : (
                                            <>
                                              <span>{item.product_name} ×{remaining}</span>
                                              {returned > 0 && (
                                                <span style={{ fontSize: 9, color: "#fbbf24", fontWeight: 700 }}>
                                                  ↩ {returned} of {item.quantity}
                                                </span>
                                              )}
                                            </>
                                          )}
                                          {!last && <span style={{ opacity: 0.4 }}>·</span>}
                                        </span>
                                      );
                                    });
                                  })()}
                                </div>
                                  {(() => {
                                    const returnsForSale = creditReturns[cs.id] || [];
                                    const totalReturned = returnsForSale.reduce((s, r) => s + r.quantity_returned, 0);
                                    return (
                                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" as const }}>
                                        <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: "rgba(255,255,255,0.2)" }}>
                                          CR-{cs.id.slice(0, 8).toUpperCase()}
                                        </span>
                                        {totalReturned > 0 && (
                                          <span style={{
                                            fontSize: 9,
                                            fontFamily: theme.font.mono,
                                            fontWeight: 700,
                                            color: "#fbbf24",
                                            background: "rgba(251,191,36,0.12)",
                                            border: "1px solid rgba(251,191,36,0.35)",
                                            borderRadius: 4,
                                            padding: "1px 6px",
                                          }}>
                                            ↩ {totalReturned} returned
                                          </span>
                                        )}
                                        
                                    {(() => {
                                      const returnsForSale = creditReturns[cs.id] || [];
                                      const returnedMap: Record<string, number> = {};
                                      for (const ret of returnsForSale) {
                                        if (ret.product_id) {
                                          returnedMap[ret.product_id] =
                                            (returnedMap[ret.product_id] || 0) + ret.quantity_returned;
                                        }
                                      }
                                      const hasReturnable = cs.items.some(
                                        item => (returnedMap[item.product_id] || 0) < item.quantity
                                      );
                                      if (!hasReturnable) return null;

                                      return (
                                        <>
                                          <button
                                            onClick={e => { e.stopPropagation(); openReturnModal(cs); }}
                                            style={{
                                              fontSize: 10, fontFamily: theme.font.mono, fontWeight: 700,
                                              color: "#f87171", background: "rgba(248,113,113,0.1)",
                                              border: "1px solid rgba(248,113,113,0.4)",
                                              borderRadius: 6, padding: "4px 10px",
                                              cursor: "pointer", display: "flex", alignItems: "center",
                                              gap: 4, whiteSpace: "nowrap",
                                            }}>
                                            ↩ Return Items
                                          </button>
                                          <button
                                            onClick={e => { e.stopPropagation(); openReplaceModal(cs); }}
                                            style={{
                                              fontSize: 10, fontFamily: theme.font.mono, fontWeight: 700,
                                              color: "#a78bfa", background: "rgba(167,139,250,0.1)",
                                              border: "1px solid rgba(167,139,250,0.4)",
                                              borderRadius: 6, padding: "4px 10px",
                                              cursor: "pointer", display: "flex", alignItems: "center",
                                              gap: 4, whiteSpace: "nowrap",
                                            }}>
                                            🔁 Replace
                                          </button>
                                        </>
                                      );
                                    })()}
                                      </div>
                                    );
                                  })()}
                              </div>
                              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, flexShrink: 0, marginLeft: 12 }}>
                                <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 13, color: isOpen ? "#f87171" : "#34d399" }}>
                                  {isOpen ? fmt(balance) : fmt(cs.amount)}
                                </div>
                                <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>{isOpen ? "balance" : "total"}</div>
                                {cs.amount_paid > 0 && isOpen && (
                                  <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399" }}>{fmt(cs.amount_paid)} paid</div>
                                )}
                                <div style={{ fontSize: 10, color: theme.text.muted, marginTop: 1 }}>{isExpanded ? "▲" : "▼"}</div>
                              </div>
                            </div>

                              {isExpanded && (
                                <div style={{ borderTop: `1px solid ${theme.border.default}` }}>
                                <div style={{ padding: "10px 16px", display: "flex", flexDirection: "column", gap: 4, background: "rgba(255,255,255,0.01)" }}>
                                      <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>Items</div>
                                      {(() => {
                                        const returnsForSale = creditReturns[cs.id] || [];
                                        const returnedMap: Record<string, number> = {};
                                        for (const ret of returnsForSale) {
                                          if (ret.product_id) {
                                            returnedMap[ret.product_id] = (returnedMap[ret.product_id] || 0) + ret.quantity_returned;
                                          }
                                        }
                                        return cs.items.map((item, idx) => {
                                          const returned   = returnedMap[item.product_id] || 0;
                                          const remaining  = item.quantity - returned;
                                          const isFullyOut = remaining === 0;

                                          return (
                                            <div
                                              key={idx}
                                              style={{
                                                display: "flex",
                                                justifyContent: "space-between",
                                                alignItems: "center",
                                                gap: 8,
                                                fontSize: 11,
                                                fontFamily: theme.font.mono,
                                                color: theme.text.secondary,
                                                padding: returned > 0 ? "5px 8px" : 0,
                                                borderRadius: 6,
                                                background: isFullyOut
                                                  ? "rgba(107,114,128,0.06)"
                                                  : returned > 0
                                                    ? "rgba(251,191,36,0.05)"
                                                    : "transparent",
                                                border: isFullyOut
                                                  ? "1px solid rgba(107,114,128,0.2)"
                                                  : returned > 0
                                                    ? "1px solid rgba(251,191,36,0.15)"
                                                    : "none",
                                              }}
                                            >
                                              <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, overflow: "hidden" }}>
                                                <span style={{
                                                  overflow: "hidden",
                                                  textOverflow: "ellipsis",
                                                  whiteSpace: "nowrap",
                                                  textDecoration: isFullyOut ? "line-through" : "none",
                                                  opacity:        isFullyOut ? 0.6 : 1,
                                                }}>
                                                  {isFullyOut ? `${item.quantity}×` : `${remaining}×`} {item.product_name}
                                                </span>

                                                {isFullyOut && (
                                                  <span style={{
                                                    fontSize: 9,
                                                    fontFamily: theme.font.mono,
                                                    fontWeight: 700,
                                                    color: "#6b7280",
                                                    background: "rgba(107,114,128,0.12)",
                                                    border: "1px solid rgba(107,114,128,0.3)",
                                                    borderRadius: 4,
                                                    padding: "1px 6px",
                                                    flexShrink: 0,
                                                  }}>
                                                    ↩ fully returned ({returned}/{item.quantity})
                                                  </span>
                                                )}

                                                {!isFullyOut && returned > 0 && (
                                                  <span style={{
                                                    fontSize: 9,
                                                    fontFamily: theme.font.mono,
                                                    fontWeight: 700,
                                                    color: "#fbbf24",
                                                    background: "rgba(251,191,36,0.12)",
                                                    border: "1px solid rgba(251,191,36,0.3)",
                                                    borderRadius: 4,
                                                    padding: "1px 6px",
                                                    flexShrink: 0,
                                                  }}>
                                                    ↩ {returned} of {item.quantity} returned
                                                  </span>
                                                )}
                                              </span>

                                              <span style={{ flexShrink: 0 }}>
                                                {isFullyOut ? "—" : fmt(remaining * item.unit_price)}
                                              </span>
                                            </div>
                                          );
                                        });
                                      })()}
                                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: theme.font.mono, borderTop: `1px solid ${theme.border.default}`, paddingTop: 6, marginTop: 4 }}>
                                        <span style={{ color: theme.text.muted }}>Total</span>
                                        <span style={{ color: theme.accent.gold, fontWeight: 700 }}>{fmt(cs.amount)}</span>
                                      </div>
                                    </div>

                                                                    <div style={{ padding: "10px 16px 12px", borderTop: `1px solid ${theme.border.default}` }}>
                                    <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>
                                      Payment History {payments.length > 0 && `(${payments.length})`}
                                    </div>
                                    {loadingPay ? (
                                      <div style={{ display: "flex", justifyContent: "center", padding: "10px 0" }}>
                                        <div style={{ width: 16, height: 16, border: "2px solid rgba(52,211,153,0.2)", borderTopColor: "#34d399", borderRadius: "50%", animation: "spin 0.7s linear infinite" }} />
                                      </div>
                                    ) : payments.length === 0 ? (
                                      <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, fontStyle: "italic" }}>No payments recorded yet</div>
                                    ) : (() => {
                                      // Newest payment on top; running balance walks
                                      // payments AND returns chronologically so "Bal:"
                                      // matches the true balance after each payment.
                                      const orderedPayments = [...payments].sort(
                                        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
                                      );
                                      const { afterPayment } = buildBalanceTimeline(
                                        cs.amount,
                                        payments,
                                        saleReturns,
                                      );
                                      return (
                                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        {orderedPayments.map((p, idx) => {
                                          const runningBal = afterPayment.get(p.id);
                                          return (
                                          <div key={p.id} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                                            <div style={{ width: 22, height: 22, borderRadius: "50%", background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.25)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, flexShrink: 0, fontFamily: theme.font.mono, color: "#34d399", fontWeight: 700, marginTop: 1 }}>{idx + 1}</div>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                                                <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.primary, fontWeight: 600 }}>{fmt(p.amount)}</div>
                                                {runningBal !== undefined && (
                                                  <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: runningBal > 0 ? "rgba(248,113,113,0.75)" : "#34d399", flexShrink: 0 }}>
                                                    Bal: {fmt(runningBal)}
                                                  </div>
                                                )}
                                              </div>
                                              <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>
                                                {p.payment_method === "cash" ? "💵 Cash" : "📱 M-Pesa"}{p.mpesa_ref ? ` · ${p.mpesa_ref}` : ""}
                                              </div>
                                              {p.collected_by_name && (
                                                <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#60a5fa", marginTop: 2 }}>
                                                  Collected by {p.collected_by_name}{p.collected_by_agent_id && ` (${p.collected_by_agent_id})`}
                                                </div>
                                              )}
                                            </div>
                                            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, flexShrink: 0 }}>
                                              {new Date(p.created_at).toLocaleDateString("en-KE", { day: "numeric", month: "short" })}
                                            </div>
                                          </div>
                                          );
                                        })}
                                        <div style={{ display: "flex", justifyContent: "space-between", borderTop: `1px solid ${theme.border.default}`, paddingTop: 6, marginTop: 2, fontSize: 11, fontFamily: theme.font.mono }}>
                                          <span style={{ color: theme.text.muted }}>Total paid</span>
                                          <span style={{ color: "#34d399", fontWeight: 700 }}>{fmt(cs.amount_paid)}</span>
                                        </div>
                                        {isOpen && (
                                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: theme.font.mono }}>
                                            <span style={{ color: theme.text.muted }}>Remaining</span>
                                            <span style={{ color: "#f87171", fontWeight: 700 }}>{fmt(balance)}</span>
                                          </div>
                                        )}
                                      </div>
                                      );
                                    })()}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}


                        {/* ── Unified Payment History ── */}
                          {(() => {
                            const allPmts = group.sales
                              .flatMap(s => (creditPayments[s.id] ?? []))
                              .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

                            // Build the true running balance using both payments AND returns,
                            // so the "Bal:" figure matches the real outstanding balance after
                            // each payment — even when a return occurred earlier or later.
                            const allReturns = group.sales.flatMap(s => creditReturns[s.id] ?? []);
                            const { afterPayment: balanceAfter } = buildBalanceTimeline(
                              group.totalAmount,
                              allPmts,
                              allReturns,
                            );

                            const allLoaded = group.sales.every(s => creditPayments[s.id] !== undefined);
                            const totalCredit = group.totalAmount;
                          return (
                            <div style={{ padding: "12px 16px", borderBottom: `1px solid ${theme.border.default}` }}>
                              <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>
                                Payment History {allLoaded ? `(${allPmts.length})` : ""}
                              </div>
                              {!allLoaded ? (
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <div style={{ width: 14, height: 14, border: "2px solid rgba(52,211,153,0.2)", borderTopColor: "#34d399", borderRadius: "50%", animation: "spin 0.7s linear infinite", flexShrink: 0 }} />
                                  <span style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted }}>Loading…</span>
                                </div>
                              ) : allPmts.length === 0 ? (
                                <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, fontStyle: "italic" }}>No payments recorded yet</div>
                              ) : (
                                <div style={{ display: "flex", flexDirection: "column", gap: 0, background: "rgba(255,255,255,0.02)", border: `1px solid ${theme.border.default}`, borderRadius: 10, overflow: "hidden" }}>
                                  {allPmts.map((p, idx) => {
                                    
                                    const runningBalance = balanceAfter.get(p.id) ?? totalCredit;
                                    return (
                                      <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderBottom: idx < allPmts.length - 1 ? `1px solid ${theme.border.default}` : "none" }}>
                                        <div style={{ width: 28, height: 28, borderRadius: "50%", background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.25)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontFamily: theme.font.mono, color: "#34d399", fontWeight: 700, flexShrink: 0 }}>{idx + 1}</div>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                            <span style={{ fontSize: 13, fontFamily: theme.font.mono, fontWeight: 700, color: "#34d399" }}>+{fmt(Number(p.amount))}</span>
                                            <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: p.payment_method === "mpesa" ? "#06b6d4" : "#34d399", background: p.payment_method === "mpesa" ? "rgba(6,182,212,0.1)" : "rgba(52,211,153,0.1)", border: `1px solid ${p.payment_method === "mpesa" ? "rgba(6,182,212,0.25)" : "rgba(52,211,153,0.25)"}`, borderRadius: 4, padding: "1px 6px" }}>
                                              {p.payment_method === "mpesa" ? "M-Pesa" : "Cash"}
                                            </span>
                                          </div>
                                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 2 }}>
                                            <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>
                                              {new Date(p.created_at).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })} {new Date(p.created_at).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" })}
                                              {p.collected_by_name ? ` · ${p.collected_by_name}` : ""}
                                            </span>
                                            <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: runningBalance > 0 ? "rgba(248,113,113,0.7)" : "#34d399" }}>
                                              Bal: {fmt(runningBalance)}
                                            </span>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                  
                                </div>
                              )}
                            </div>
                          );
                        })()}

                                                {/* ── Bottom summary — totals for the whole customer group ── */}
                                                <div style={{
                          padding: "14px 16px",
                          background: "rgba(255,255,255,0.02)",
                          borderTop: `1px solid ${theme.border.default}`,
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                        }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{
                              fontSize: 10,
                              fontFamily: theme.font.mono,
                              color: theme.text.muted,
                              textTransform: "uppercase",
                              letterSpacing: "0.06em",
                            }}>
                              Total Paid
                            </span>
                            <span style={{
                              fontSize: 16,
                              fontFamily: theme.font.mono,
                              fontWeight: 800,
                              color: "#34d399",
                            }}>
                              {fmt(group.totalPaid)}
                            </span>
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{
                          fontSize: 10,
                          fontFamily: theme.font.mono,
                          color: theme.text.muted,
                          textTransform: "uppercase",
                          letterSpacing: "0.06em",
                        }}>
                          Total Balance
                        </span>
                        <span style={{
                          fontSize: 16,
                          fontFamily: theme.font.mono,
                          fontWeight: 800,
                          color: group.hasOpen ? "#f87171" : "#34d399",
                        }}>
                          {group.hasOpen ? fmt(group.totalOutstanding) : "Settled ✓"}
                        </span>
                      </div>
                      {(() => {
                        const shopOwes = getGroupShopOwes(group, creditReturns);
                        if (shopOwes <= 0) return null;
                        return (
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{
                              fontSize: 10,
                              fontFamily: theme.font.mono,
                              color: "#c084fc",
                              textTransform: "uppercase",
                              letterSpacing: "0.06em",
                            }}>
                              💸 We Owe Customer (pay later)
                            </span>
                            <span style={{
                              fontSize: 16,
                              fontFamily: theme.font.mono,
                              fontWeight: 800,
                              color: "#c084fc",
                            }}>
                              {fmt(shopOwes)}
                            </span>
                          </div>
                        );
                      })()}
                        </div>
                      </div>
                    )}
                  </div>
                );
                           })}
                </div>
              )}

              {/* ══ Pagination ══ */}
              {totalCreditPages > 1 && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "0 4px" }}>
                  <button
                    onClick={() => setCreditPage(p => Math.max(1, p - 1))}
                    disabled={safeCreditPage === 1}
                    style={{
                      padding: "8px 14px", borderRadius: 8,
                      background: "transparent",
                      border: `1px solid ${safeCreditPage === 1 ? theme.border.default : "rgba(6,182,212,0.3)"}`,
                      color: safeCreditPage === 1 ? theme.text.muted : theme.accent.cyan,
                      fontFamily: theme.font.mono, fontSize: 11, fontWeight: 600,
                      cursor: safeCreditPage === 1 ? "not-allowed" : "pointer",
                      opacity: safeCreditPage === 1 ? 0.5 : 1,
                    }}>
                    ← Prev
                  </button>
                  <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textAlign: "center" }}>
                    Page {safeCreditPage} of {totalCreditPages} · {(safeCreditPage - 1) * CREDIT_PAGE_SIZE + 1}–{Math.min(safeCreditPage * CREDIT_PAGE_SIZE, filteredCreditGroups.length)} of {filteredCreditGroups.length}
                  </div>
                  <button
                    onClick={() => setCreditPage(p => Math.min(totalCreditPages, p + 1))}
                    disabled={safeCreditPage === totalCreditPages}
                    style={{
                      padding: "8px 14px", borderRadius: 8,
                      background: "transparent",
                      border: `1px solid ${safeCreditPage === totalCreditPages ? theme.border.default : "rgba(6,182,212,0.3)"}`,
                      color: safeCreditPage === totalCreditPages ? theme.text.muted : theme.accent.cyan,
                      fontFamily: theme.font.mono, fontSize: 11, fontWeight: 600,
                      cursor: safeCreditPage === totalCreditPages ? "not-allowed" : "pointer",
                      opacity: safeCreditPage === totalCreditPages ? 0.5 : 1,
                    }}>
                    Next →
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}


      {/* ══ SEND STATEMENT MODAL ══ */}
      {sendStmtGroup && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 60, display: "flex", alignItems: "flex-end", backdropFilter: "blur(4px)" }}
          onClick={e => { if (e.target === e.currentTarget && !sendStmtSending) setSendStmtGroup(null); }}>
          <div style={{ width: "100%", background: theme.bg.card, borderRadius: "20px 20px 0 0", border: `1px solid ${theme.border.default}`, borderBottom: "none", padding: "20px 18px 40px", display: "flex", flexDirection: "column", gap: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17, color: "#c084fc" }}>📱 Send Statement</div>
                <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>
                  {sendStmtGroup.customer_name} · {fmt(sendStmtGroup.totalOutstanding)} outstanding
                </div>
              </div>
              <button onClick={() => setSendStmtGroup(null)} disabled={sendStmtSending}
                style={{ background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`, borderRadius: 10, width: 36, height: 36, cursor: "pointer", color: theme.text.muted, fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center", opacity: sendStmtSending ? 0.4 : 1 }}>
                ×
              </button>
            </div>

            {/* Preview of what will be sent */}
            <div style={{ background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
              <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>SMS Preview</div>
              <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.secondary, lineHeight: 1.6, whiteSpace: "pre-line" }}>
                {(() => {
                  const openSales = sendStmtGroup.sales.filter(cs => cs.status === "pending" || cs.status === "partial");
                  const allItems = openSales.flatMap(cs => getOutstandingItems(cs, creditReturns, productAttrs));
                  const total = allItems.reduce((s, item) => s + item.total, 0);
                  const paid = openSales.reduce((s, cs) => s + cs.amount_paid, 0);
                  const balance = total - paid;
                  const label = openSales.length > 1 ? "[ CREDIT STATEMENT ]" : "[ CREDIT SALE ]";
                  const itemLines = allItems.map(i => `${i.name} x${i.quantity} - ${fmt(i.total)}`).join("\n");
                  return [
                    `Thank you for choosing ${businessName || shop?.name || "Business"}!`,
                    label,
                    "────────────",
                    itemLines || "(No outstanding items)",
                    "────────────",
                    `Total: ${fmt(total)}`,
                    ...(paid > 0 ? [`${openSales.length > 1 ? "Paid So Far" : "Paid Now"}: ${fmt(paid)}`] : []),
                    `Amount to Pay: ${fmt(balance)}`,
                    "────────────",
                    `Please pay ${fmt(balance)} to clear your balance. Thank you!`,
                  ].join("\n");
                })()}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>
                Phone Number
              </div>
              <input
                type="tel"
                value={sendStmtPhone}
                onChange={e => { setSendStmtPhone(e.target.value); setSendStmtError(""); }}
                placeholder="e.g. 0712345678"
                disabled={sendStmtSending}
                style={{ width: "100%", boxSizing: "border-box", padding: "12px 14px", background: theme.bg.input, border: `1px solid ${sendStmtError ? "rgba(248,113,113,0.5)" : theme.border.default}`, borderRadius: 12, color: theme.text.primary, fontSize: 15, fontFamily: theme.font.mono, outline: "none" }}
              />
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 5 }}>
                You can edit this number before sending
              </div>
            </div>

            {sendStmtError && (
              <div style={{ padding: "10px 14px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 10, fontSize: 12, fontFamily: theme.font.mono, color: "#f87171" }}>
                ⚠ {sendStmtError}
              </div>
            )}

            {sendStmtSent && (
              <div style={{ padding: "10px 14px", background: "rgba(52,211,153,0.08)", border: "1px solid rgba(52,211,153,0.3)", borderRadius: 10, fontSize: 12, fontFamily: theme.font.mono, color: "#34d399", textAlign: "center" }}>
                ✓ Statement sent successfully
              </div>
            )}

            <button
              onClick={handleSendStatement}
              disabled={!sendStmtPhone.trim() || sendStmtSending || sendStmtSent}
              style={{ padding: "14px 20px", background: sendStmtSent ? "rgba(52,211,153,0.15)" : "rgba(192,132,252,0.15)", border: `1px solid ${sendStmtSent ? "rgba(52,211,153,0.4)" : "rgba(192,132,252,0.4)"}`, borderRadius: 14, color: sendStmtSent ? "#34d399" : "#c084fc", fontFamily: theme.font.mono, fontSize: 14, fontWeight: 700, cursor: (!sendStmtPhone.trim() || sendStmtSending || sendStmtSent) ? "not-allowed" : "pointer", opacity: (!sendStmtPhone.trim() || sendStmtSending) ? 0.6 : 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
              {sendStmtSending
                ? <><span style={{ width: 14, height: 14, border: "2px solid rgba(192,132,252,0.3)", borderTopColor: "#c084fc", borderRadius: "50%", display: "inline-block", animation: "spin 0.7s linear infinite" }} /> Sending...</>
                : sendStmtSent ? "✓ Sent" : `📱 Send to ${sendStmtPhone.trim() || "..."}`}
            </button>
          </div>
        </div>
      )}

     

      {/* ══ RECORD PAYMENT MODAL ══ */}
      {(payTarget || payGroupSales) && (() => {
      const custName  = payGroupSales ? payGroupSales[0].customer_name : payTarget!.customer_name;
      const totalOwed = payGroupSales
    ? payGroupSales.reduce(
        (s, x) => s + owedByCustomer(x, creditReturns[x.id] || []),
        0
      )
    : owedByCustomer(payTarget!, creditReturns[payTarget!.id] || []);
        return (
        <div style={{ position: "fixed", inset: 0, background: theme.bg.overlay, zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 16px" }}
          onClick={e => { if (e.target === e.currentTarget) resetPayModal(); }}>
          <div style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 20, padding: "24px 20px 28px", width: "100%", maxWidth: 460, display: "flex", flexDirection: "column", gap: 16, animation: "slideUp 0.22s ease", maxHeight: "90vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17 }}>Record Payment</div>
                <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>
                  {custName} · {payGroupSales ? `${payGroupSales.length} open sale${payGroupSales.length !== 1 ? "s" : ""}` : "Single sale"} · Owes {fmt(totalOwed)}
                </div>
              </div>
              <button onClick={resetPayModal} style={{ background: "transparent", border: "none", color: theme.text.muted, fontSize: 20, cursor: "pointer", padding: "4px 8px" }}>✕</button>
            </div>

            {/* Payment amounts — dual fields, method auto-detected */}
            {(() => {
              const c   = Math.round(Number(payCashAmount)  || 0);
              const m   = Math.round(Number(payMpesaAmount) || 0);
              const tot = c + m;
              const over = tot > totalOwed + 0.01;
              const balColor = over ? "#f87171" : tot > 0 ? "#34d399" : theme.text.muted;
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <label style={{ color: theme.text.secondary, fontSize: 10, fontFamily: theme.font.mono, textTransform: "uppercase", letterSpacing: "0.07em" }}>
                    Payment amounts · Owes {fmt(totalOwed)}
                  </label>
                  <div>
                    <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399", display: "block", marginBottom: 4, textTransform: "uppercase" }}>💵 Cash</label>
                    <input className="ki" type="text" inputMode="numeric" value={payCashAmount}
                      onChange={e => { setPayCashAmount(sanitizeAmount(e.target.value)); setPayError(""); }}
                      placeholder="0" />
                    {m > 0 && c === 0 && (
                      <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399", opacity: 0.6, marginTop: 3 }}>
                        💡 Type {fmt(Math.max(0, totalOwed - m))} to balance
                      </div>
                    )}
                  </div>
                  <div>
                    <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.accent.cyan, display: "block", marginBottom: 4, textTransform: "uppercase" }}>📱 M-Pesa</label>
                    <input className="ki" type="text" inputMode="numeric" value={payMpesaAmount}
                      onChange={e => { setPayMpesaAmount(sanitizeAmount(e.target.value)); setPayError(""); }}
                      placeholder="0" />
                    {c > 0 && m === 0 && (
                      <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#06b6d4", opacity: 0.6, marginTop: 3 }}>
                        💡 Type {fmt(Math.max(0, totalOwed - c))} to balance
                      </div>
                    )}
                  </div>
                  {/* M-Pesa ref — only when M-Pesa has a value */}
                  {m > 0 && (
                    <div>
                      <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.accent.cyan, display: "block", marginBottom: 4, textTransform: "uppercase" }}>M-Pesa Ref (optional)</label>
                      <input className="ki" value={payMpesaRef} onChange={e => setPayMpesaRef(sanitizeCode(e.target.value, 20))} placeholder="e.g. QHX7K3LM2P" maxLength={20} spellCheck={false} />
                    </div>
                  )}
                  {/* Running total */}
                  {tot > 0 && (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 12px", background: over ? "rgba(248,113,113,0.06)" : "rgba(255,255,255,0.03)", border: `1px solid ${over ? "rgba(248,113,113,0.3)" : theme.border.default}`, borderRadius: 9 }}>
                      <span style={{ fontSize: 11, fontFamily: theme.font.mono, color: balColor }}>
                        {over ? `⚠ KSh ${(tot - totalOwed).toLocaleString()} over` : `${c > 0 && m > 0 ? "⚡ Split" : c > 0 ? "💵 Cash" : "📱 M-Pesa"}`}
                      </span>
                      <span style={{ fontSize: 13, fontFamily: theme.font.mono, fontWeight: 700, color: balColor }}>{fmt(tot)}</span>
                    </div>
                  )}
                </div>
              );
            })()}

            {payError && <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px" }}>⚠ {payError}</div>}

            {!payAgent ? (
              <div>
                <label style={{ color: theme.text.secondary, fontSize: 10, fontFamily: theme.font.mono, textTransform: "uppercase", letterSpacing: "0.07em", display: "block", marginBottom: 8 }}>Who is collecting?</label>
                <AgentList agents={agents} onSelect={sa => {
                const c = Math.round(Number(payCashAmount)  || 0);
                const m = Math.round(Number(payMpesaAmount) || 0);
                if (c + m <= 0) { setPayError("Enter a Cash or M-Pesa payment amount first."); return; }
                setPayError("");
                setPayAgent(sa); setPayPin(""); setPayPinError("");
              }} />
              </div>
            ) : (
              <PinModal lockout={lockout} isMobile={isMobile}
                agent={payAgent}
                pin={payPin} setPin={setPayPin}
                pinError={payPinError} setPinError={setPayPinError}
                pinShake={payPinShake} setPinShake={setPayPinShake}
                processing={payProcessing}
                onVerify={handleRecordPayment}
                onClose={() => { setPayAgent(null); setPayPin(""); setPayPinError(""); }}
                title="Confirm Payment"
                subtitle={`${custName} · Collecting ${fmt(totalOwed)}`}
              />
            )}
          </div>
        </div>
        );
      })()}

{/* ══ MARK RETURNED MODAL ══ */}
{returnTarget && (() => {
  const returnValue = returnItems.reduce((sum, it) => sum + it.return_qty * it.unit_price, 0);
  const refundable  = Math.min(returnValue, returnTarget.amount_paid);   // ← the cap
  return (
 <div
    className="return-modal-overlay"
    style={{
      position: "fixed",
      top: 0, right: 0, left: 0,
      background: theme.bg.overlay,
      zIndex: 1000,                                          // ← bumped from 50
      display: "flex",
      alignItems: isMobile ? "flex-end" : "center",
      justifyContent: "center",
      padding: isMobile
        ? 0
        : "clamp(16px, 6vh, 72px) clamp(12px, 3vw, 24px)",   // ← real air top & sides
      boxSizing: "border-box",
    }}
    onClick={e => { if (e.target === e.currentTarget) resetReturnModal(); }}
  >
      <div
        className="return-modal-shell"
        style={{
          background: theme.bg.card,
          border: isMobile ? "none" : `1px solid ${theme.border.default}`,
          borderRadius: isMobile ? "20px 20px 0 0" : 20,
          width: "100%",
          maxWidth: isMobile ? "100%" : "min(460px, calc(100vw - 32px))",  // ← responsive cap
          display: "flex",
          flexDirection: "column",
          boxSizing: "border-box",
          overflow: "hidden",
        }}
      >
        {/* ── Fixed header — never scrolls ── */}
        <div
          style={{
            flexShrink: 0,
            background: theme.bg.card,
            borderBottom: `1px solid ${theme.border.default}`,
            padding: isMobile ? "16px 16px 12px" : "20px 20px 14px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: isMobile ? 16 : 17 }}>
              Partial Return
            </div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {returnTarget.customer_name} · Select items to return
            </div>
          </div>
          <button
            onClick={resetReturnModal}
            aria-label="Close"
            style={{
              background: "rgba(255,255,255,0.05)",
              border: `1px solid ${theme.border.default}`,
              borderRadius: 8,
              width: 32, height: 32,
              color: theme.text.muted, fontSize: 16,
              cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
              flexShrink: 0, padding: 0, lineHeight: 1,
            }}
          >✕</button>
        </div>

        {/* ── Scrollable body — everything below the header ── */}
        <div
          style={{
            flex: 1,
            minHeight: 0,                       // ← lets flexbox actually shrink
            overflowY: "auto",
            WebkitOverflowScrolling: "touch",
            overscrollBehavior: "contain",
            display: "flex",
            flexDirection: "column",
            gap: isMobile ? 10 : 14,
            padding: isMobile ? "12px 16px 16px" : "16px 20px 20px",
            paddingBottom: isMobile
              ? "calc(env(safe-area-inset-bottom, 0px) + 84px)"   /* was 28px */
              : 40,                                                /* was 24 */
            scrollPaddingBottom: isMobile
              ? "calc(env(safe-area-inset-bottom, 0px) + 56px)"
              : 32,
          }}
        >
          {/* Item list */}
          <div style={{ display: "flex", flexDirection: "column", gap: isMobile ? 8 : 10 }}>
            {returnItems.map((item, idx) => {
              const maxQ = item.remaining_qty;
              const refund = item.return_qty * item.unit_price;
              return (
                <div key={idx} style={{
                  background: theme.bg.input,
                  borderRadius: 10,
                  padding: isMobile ? "10px 12px" : "12px 14px",
                  border: item.return_qty > 0 ? "1px solid rgba(248,113,113,0.4)" : `1px solid ${theme.border.default}`,
                }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
                      {item.product_name}
                    </div>
                    {item.return_qty > 0 && (
                      <div style={{ fontSize: 12, fontFamily: theme.font.mono, fontWeight: 700, color: "#f87171", flexShrink: 0 }}>
                        -{fmt(refund)}
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8, fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                    <span>Price</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={item.unit_price}
                      onChange={e => {
                        const val = Math.round(Number(sanitizeAmount(e.target.value)) || 0);
                        setReturnItems(prev => prev.map((it, i) => (i === idx ? { ...it, unit_price: val } : it)));
                      }}
                      style={{
                        width: 70,
                        textAlign: "right",
                        padding: "3px 6px",
                        background: theme.bg.base,
                        border: `1px solid ${theme.border.default}`,
                        borderRadius: 6,
                        color: theme.text.primary,
                        fontFamily: theme.font.mono,
                        fontSize: 12,
                        outline: "none",
                      }}
                    />
                    <span>/unit · Remaining {item.remaining_qty}</span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, flexShrink: 0 }}>Return</span>
                    <button
                      onClick={() => setReturnItems(prev => prev.map((it, i) => i === idx ? { ...it, return_qty: Math.max(0, it.return_qty - 1) } : it))}
                      style={{ width: 28, height: 28, borderRadius: 7, background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`, color: theme.text.primary, fontSize: 15, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                    >−</button>
                    <input
                      type="text" inputMode="numeric" value={item.return_qty}
                      onChange={e => {
                        const val = parseInt(e.target.value) || 0;
                        setReturnItems(prev => prev.map((it, i) => i === idx ? { ...it, return_qty: Math.min(maxQ, Math.max(0, val)) } : it));
                      }}
                      style={{ width: 48, textAlign: "center", padding: "4px 6px", background: theme.bg.base, border: `1px solid ${theme.border.default}`, borderRadius: 7, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 13, outline: "none" }}
                    />
                    <button
                      onClick={() => setReturnItems(prev => prev.map((it, i) => i === idx ? { ...it, return_qty: Math.min(maxQ, it.return_qty + 1) } : it))}
                      style={{ width: 28, height: 28, borderRadius: 7, background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`, color: theme.text.primary, fontSize: 15, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                    >+</button>
                    <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>of {maxQ}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {returnValue > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 12px", background: "rgba(248,113,113,0.06)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 10 }}>
              <span style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                {returnTarget.amount_paid > 0
                  ? `Customer is owed (paid ${fmt(returnTarget.amount_paid)})`
                  : "Return Value"}
              </span>
              <span style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 15, color: "#f87171" }}>{fmt(refundable)}</span>
            </div>
          )}

          {refundable > 0 && returnTarget.amount_paid > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                {([{ key: "cash", icon: "💵", label: "Cash", col: "#34d399" }, { key: "mpesa", icon: "📱", label: "M-Pesa", col: theme.accent.cyan }, { key: "split", icon: "⚡", label: "Split", col: "#fbbf24" }] as const).map(({ key, icon, label, col }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => { setReturnRefundMethod(key); setReturnCashRefund(""); setReturnMpesaRefund(""); }}
                    style={{
                      padding: isMobile ? "7px 6px" : "9px 8px",
                      border: `1px solid ${returnRefundMethod === key ? col + "80" : theme.border.default}`,
                      borderRadius: 10,
                      background: returnRefundMethod === key ? col + "18" : "transparent",
                      cursor: "pointer",
                      display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5,
                    }}
                  >
                    <span style={{ fontSize: isMobile ? 14 : 16 }}>{icon}</span>
                    <span style={{ fontSize: isMobile ? 11 : 12, fontFamily: theme.font.mono, fontWeight: 600, color: returnRefundMethod === key ? col : theme.text.muted }}>{label}</span>
                  </button>
                ))}
              </div>

              {returnRefundMethod === "split" ? (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <div>
                    <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399", display: "block", marginBottom: 3, textTransform: "uppercase" }}>💵 Cash</label>
                    <input className="ki" type="text" inputMode="numeric" value={returnCashRefund}
                      onChange={e => { const v = sanitizeAmount(e.target.value); setReturnCashRefund(v); setReturnMpesaRefund(String(Math.max(0, Math.round(refundable - (Number(v) || 0))))); }}
                      placeholder="0" />
                  </div>
                  <div>
                    <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.accent.cyan, display: "block", marginBottom: 3, textTransform: "uppercase" }}>📱 M-Pesa</label>
                    <input className="ki" type="text" inputMode="numeric" value={returnMpesaRefund}
                      onChange={e => { const v = sanitizeAmount(e.target.value); setReturnMpesaRefund(v); setReturnCashRefund(String(Math.max(0, Math.round(refundable - (Number(v) || 0))))); }}
                      placeholder="0" />
                  </div>
                </div>
              ) : returnRefundMethod === "cash" ? (
                <input className="ki" type="text" inputMode="numeric" value={returnCashRefund}
                  onChange={e => { setReturnCashRefund(sanitizeAmount(e.target.value)); setReturnMpesaRefund("0"); }}
                  placeholder={`Cash refund — ${fmt(refundable)}`} />
              ) : (
                <input className="ki" type="text" inputMode="numeric" value={returnMpesaRefund}
                  onChange={e => { setReturnMpesaRefund(sanitizeAmount(e.target.value)); setReturnCashRefund("0"); }}
                  placeholder={`M-Pesa refund — ${fmt(refundable)}`} />
              )}

              <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", background: "rgba(255,255,255,0.03)", border: `1px solid ${theme.border.default}`, borderRadius: 8 }}>
                <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                {(() => {
                  const c = Math.round(Number(returnCashRefund) || 0);
                  const m = Math.round(Number(returnMpesaRefund) || 0);
                  const tot = c + m;
                  if (tot > refundable) return "⚠ Over the refundable amount";
                  if (tot === refundable) return "✓ Full refund";
                  if (tot === 0) return "No refund now — full amount stays owed to customer";
                  return `💡 ${fmt(refundable - tot)} will remain owed to customer`;
                })()}
                </span>
                <span style={{ fontSize: 12, fontFamily: theme.font.mono, fontWeight: 700, color: theme.accent.gold }}>
                  {fmt(Math.round(Number(returnCashRefund) || 0) + Math.round(Number(returnMpesaRefund) || 0))}
                </span>
              </div>
              {(() => {
                    const c = Math.round(Number(returnCashRefund) || 0);
                    const m = Math.round(Number(returnMpesaRefund) || 0);
                    const tot = c + m;
                    if (tot >= refundable - 0.5) return null;
                    const stillOwed = refundable - tot;
                    return (
                      <div style={{
                        background: "rgba(192,132,252,0.07)",
                        border: "1px solid rgba(192,132,252,0.3)",
                        borderRadius: 10,
                        padding: "10px 12px",
                        fontSize: 11,
                        fontFamily: theme.font.mono,
                        color: "#c084fc",
                        lineHeight: 1.55,
                      }}>
                        💸 <strong>You are paying {fmt(tot)} now.</strong> The remaining{" "}
                        <strong>{fmt(stillOwed)}</strong> stays owed to the customer — the shop
                        will show it as <em>"we owe customer"</em> until you pay it out.
                        You can refund the rest later when you have cash or M-Pesa.
                      </div>
                    );
                  })()}
            </div>
          )}

          <div style={{ background: "rgba(248,113,113,0.06)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px", fontSize: 11, fontFamily: theme.font.mono, color: theme.accent.red, lineHeight: 1.5 }}>
            ⚠ Restores stock and reduces the customer's balance. Cannot be undone.
          </div>

          {returnValue> 0 && returnTarget.amount_paid === 0 && (
            <div style={{ background: "rgba(6,182,212,0.06)", border: "1px solid rgba(6,182,212,0.25)", borderRadius: 10, padding: "12px 14px", fontSize: 11, fontFamily: theme.font.mono, color: theme.accent.cyan, lineHeight: 1.6 }}>
              ℹ️ <strong>No refund needed.</strong> This sale was fully unpaid —
              the return value ({fmt(returnValue)}) will simply reduce the customer's
              outstanding balance. No money changes hands.
            </div>
          )}

          {returnError && <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px" }}>⚠ {returnError}</div>}

          {!returnAgent ? (
            <div>
              <label style={{ color: theme.text.secondary, fontSize: 10, fontFamily: theme.font.mono, textTransform: "uppercase", letterSpacing: "0.07em", display: "block", marginBottom: 6 }}>Confirm your identity</label>
              <AgentList agents={agents} onSelect={sa => { setReturnAgent(sa); setReturnPin(""); setReturnPinError(""); }} />
            </div>
          ) : (
            <PinModal lockout={lockout} isMobile={isMobile}
              agent={returnAgent}
              pin={returnPin} setPin={setReturnPin}
              pinError={returnPinError} setPinError={setReturnPinError}
              pinShake={returnPinShake} setPinShake={setReturnPinShake}
              processing={returnProcessing}
              onVerify={handleMarkReturned}
              onClose={() => { setReturnAgent(null); setReturnPin(""); setReturnPinError(""); }}
              title="Confirm Return"
              subtitle={`${returnTarget.customer_name} · Refund ${fmt(refundable)}`}
            />
          )}
        </div>
      </div>
    </div>
  );
})()}


{/* ══ REPLACE MODAL ══ */}
{replaceTarget && (() => {
  const returnValue   = replaceItems.reduce((s, it) => s + it.return_qty * it.unit_price, 0);
  const exchangeValue = replaceOutgoing.reduce((s, o) => s + o.qty * o.price, 0);
  const delta         = exchangeValue - returnValue;
  const absDelta      = Math.abs(delta);

  const paidSoFar  = replaceTarget.amount_paid;
  const newAmount  = replaceTarget.amount + delta;
  // What we'd owe the customer if we settled today
  const refundCap  = Math.max(0, paidSoFar - newAmount);
  // What the customer owes on the *new* item beyond their existing payment
  const paymentCap = Math.max(0, delta);

  const cash  = Math.round(Number(replaceCash)  || 0);
  const mpesa = Math.round(Number(replaceMpesa) || 0);
  const money = cash + mpesa;

  
  const needsPayment = paymentCap > 0;
  const needsRefund  = refundCap   > 0;

  return (
  <div
    onClick={e => { if (e.target === e.currentTarget && !replaceProcessing) resetReplaceModal(); }}
    style={{
      position: "fixed",
      inset: 0,
      background: theme.bg.overlay,
      zIndex: 1000,                              // ← above the top bar / bottom nav
      display: "flex",
      alignItems: isMobile ? "flex-end" : "center",
      justifyContent: "center",
      // Horizontal padding scales with viewport so a 320px phone and a
      // 1400px laptop both get sensible side gutters. Vertical padding
      // reserves clear space for the top bar (~clamp 16-72px).
      padding: isMobile
        ? 0
        : "clamp(16px, 6vh, 72px) clamp(12px, 3vw, 24px)",
      boxSizing: "border-box",
    }}
  >
    <div style={{
      background: theme.bg.card,
      border: isMobile ? "none" : `1px solid ${theme.border.default}`,
      borderRadius: isMobile ? "20px 20px 0 0" : 20,
      width: "100%",
      // Tighter cap than before: 480px reads calmer at ~1024px.
      // On very narrow desktops it also respects the 24px gutter so it
      // never touches the edges.
      maxWidth: isMobile ? "100%" : "min(480px, calc(100vw - 32px))",
      // On mobile it's a bottom sheet; on desktop it must fit inside
      // the reserved padding, so cap by the *real* remaining space.
      maxHeight: isMobile
        ? "92dvh"
        : "calc(100dvh - clamp(32px, 12vh, 144px))",
      display: "flex", flexDirection: "column",
      overflow: "hidden",
    }}>
        {/* Header */}
        <div style={{
          padding: isMobile ? "14px 16px 10px" : "16px 16px 12px",
          borderBottom: `1px solid ${theme.border.default}`,
          display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8,
          flexShrink: 0,
        }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17, color: "#a78bfa" }}>
              🔁 Replace Items
            </div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>
              {replaceTarget.customer_name} · was owed {fmt(owedByCustomer(replaceTarget, creditReturns[replaceTarget.id] || []))}
            </div>
          </div>
          <button onClick={resetReplaceModal} disabled={replaceProcessing}
            style={{ background: "transparent", border: "none", color: theme.text.muted, fontSize: 20, cursor: "pointer", padding: "4px 8px", opacity: replaceProcessing ? 0.4 : 1 }}>
            ✕
          </button>
        </div>

        {/* Scrollable body */}
        <div style={{
          flex: 1, minHeight: 0, overflowY: "auto",
          padding: isMobile ? "12px 14px 16px" : "14px 16px 16px",
          display: "flex", flexDirection: "column", gap: isMobile ? 10 : 12,
        }}>
          {/* Returning section */}
          <div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted,
              textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>
              Customer is returning
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {replaceItems.map(item => {
                const max = item.remaining_qty;
                return (
                  <div key={item.product_id} style={{
                    background: theme.bg.input, borderRadius: 10,
                    padding: "10px 12px",
                    border: item.return_qty > 0
                      ? "1px solid rgba(167,139,250,0.4)"
                      : `1px solid ${theme.border.default}`,
                  }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden",
                          textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {item.product_name}
                        </div>
                        <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>
                          {fmt(item.unit_price)}/unit · Max {max}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <button
                          onClick={() => setReplaceItems(prev => prev.map(x =>
                            x.product_id === item.product_id
                              ? { ...x, return_qty: Math.max(0, x.return_qty - 1) } : x))}
                          style={{ width: 26, height: 26, borderRadius: 6,
                            background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`,
                            color: theme.text.primary, fontSize: 14, cursor: "pointer" }}>−</button>
                        <input type="text" inputMode="numeric" value={item.return_qty}
                          onChange={e => {
                            const v = Math.max(0, Math.min(max, parseInt(e.target.value) || 0));
                            setReplaceItems(prev => prev.map(x =>
                              x.product_id === item.product_id ? { ...x, return_qty: v } : x));
                          }}
                          style={{ width: 42, textAlign: "center", padding: "4px 6px",
                            background: theme.bg.base, border: `1px solid ${theme.border.default}`,
                            borderRadius: 6, color: theme.text.primary,
                            fontFamily: theme.font.mono, fontSize: 12, outline: "none" }} />
                        <button
                          onClick={() => setReplaceItems(prev => prev.map(x =>
                            x.product_id === item.product_id
                              ? { ...x, return_qty: Math.min(max, x.return_qty + 1) } : x))}
                          style={{ width: 26, height: 26, borderRadius: 6,
                            background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`,
                            color: theme.text.primary, fontSize: 14, cursor: "pointer" }}>+</button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

        {/* CUSTOMER IS RECEIVING */}
<div style={{ marginTop: 16 }}>
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
    <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.07em" }}>
      Customer is receiving
    </div>
    {replaceOutgoing.length > 0 && (
      <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.accent.cyan }}>
        {replaceOutgoing.length} item(s) added
      </span>
    )}
  </div>

  {/* Toggle Buttons: Stock vs Custom */}
  <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
    <button
      onClick={() => { setReplacePickerOpen(true); setReplaceCustomOpen(false); }}
      style={{
        flex: 1, padding: "8px", borderRadius: 8,
        border: `1px solid ${replacePickerOpen ? theme.accent.cyan : theme.border.default}`,
        background: replacePickerOpen ? "rgba(6,182,212,0.1)" : "transparent",
        color: replacePickerOpen ? theme.accent.cyan : theme.text.muted,
        fontFamily: theme.font.mono, fontSize: 11, fontWeight: 700, cursor: "pointer"
      }}
    >
      📦 From Stock
    </button>
    <button
      onClick={() => { setReplaceCustomOpen(true); setReplacePickerOpen(false); }}
      style={{
        flex: 1, padding: "8px", borderRadius: 8,
        border: `1px solid ${replaceCustomOpen ? "#c084fc" : theme.border.default}`,
        background: replaceCustomOpen ? "rgba(192,132,252,0.1)" : "transparent",
        color: replaceCustomOpen ? "#c084fc" : theme.text.muted,
        fontFamily: theme.font.mono, fontSize: 11, fontWeight: 700, cursor: "pointer"
      }}
    >
      ✏️ Custom Item
    </button>
  </div>

  {/* --- STOCK PICKER UI --- */}
  {replacePickerOpen && (
    <div style={{ border: `1px solid ${theme.border.default}`, borderRadius: 10, padding: 10, background: theme.bg.input }}>
      <input
        type="text"
        placeholder="Search stock..."
        value={replacePickerQuery}
        onChange={e => setReplacePickerQuery(e.target.value)}
        style={{ width: "100%", padding: "8px 12px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 8, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, marginBottom: 8 }}
      />
      <div style={{ maxHeight: 180, overflowY: "auto" }}>
        {replaceStock
          .filter(s => !replacePickerQuery || s.name.toLowerCase().includes(replacePickerQuery.toLowerCase()) || s.sku.toLowerCase().includes(replacePickerQuery.toLowerCase()))
          .map(s => (
            <div key={s.product_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px", borderBottom: `1px solid ${theme.border.default}` }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: theme.text.primary }}>{s.name}</div>
                <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>{fmt(s.price)} · {s.remaining} left</div>
              </div>
              <button
                onClick={() => {
                  setReplaceOutgoing(prev => {
                    const existing = prev.find(o => o.product_id === s.product_id);
                    if (existing) return prev.map(o => o.product_id === s.product_id ? { ...o, qty: o.qty + 1 } : o);
                    return [...prev, { product_id: s.product_id, name: s.name, sku: s.sku, price: s.price, unit: s.unit, remaining: s.remaining, qty: 1, buying_price: s.buying_price || null }];
                  });
                }}
                style={{ padding: "4px 10px", borderRadius: 6, background: "rgba(6,182,212,0.15)", color: theme.accent.cyan, border: "none", fontFamily: theme.font.mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}
              >
                + Add
              </button>
            </div>
          ))}
      </div>
    </div>
  )}

  {/* --- CUSTOM ITEM FORM UI --- */}
  {replaceCustomOpen && (
    <div style={{ border: `1px solid rgba(192,132,252,0.3)`, borderRadius: 10, padding: 12, background: "rgba(192,132,252,0.02)", display: "flex", flexDirection: "column", gap: 8 }}>
      <input
        type="text"
        placeholder="Item Name (e.g., Nike Air)"
        value={replaceCustomName}
        onChange={e => setReplaceCustomName(e.target.value)}
        style={{ width: "100%", padding: "8px 12px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 8, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12 }}
      />
      <div style={{ display: "flex", gap: 8 }}>
        <input
          type="text"
          inputMode="numeric"
          placeholder="Price"
          value={replaceCustomPrice}
          onChange={e => setReplaceCustomPrice(e.target.value.replace(/[^0-9]/g, ""))}
          style={{ flex: 1, padding: "8px 12px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 8, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12 }}
        />
        <input
          type="text"
          inputMode="numeric"
          placeholder="Qty"
          value={replaceCustomQty}
          onChange={e => setReplaceCustomQty(e.target.value.replace(/[^0-9]/g, ""))}
          style={{ width: 60, padding: "8px 12px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 8, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, textAlign: "center" }}
        />
      </div>
      <button
        onClick={addReplaceCustomItem}
        style={{ marginTop: 4, padding: "10px", borderRadius: 8, background: "#c084fc", color: "#000", border: "none", fontFamily: theme.font.mono, fontSize: 12, fontWeight: 800, cursor: "pointer" }}
      >
        Add Custom Item to Exchange
      </button>
    </div>
  )}

  {/* --- ADDED OUTGOING ITEMS LIST --- */}
  {replaceOutgoing.length > 0 && (
    <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
      {replaceOutgoing.map((o, idx) => (
        <div key={idx} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 8 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: theme.text.primary }}>
              {o.name} {!o.product_id && <span style={{ fontSize: 9, color: "#c084fc" }}>(custom)</span>}
            </div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
              {o.qty} × {fmt(o.price)}
            </div>
          </div>
          <button
            onClick={() => setReplaceOutgoing(prev => prev.filter((_, i) => i !== idx))}
            style={{ color: "#f87171", background: "transparent", border: "none", fontSize: 16, cursor: "pointer" }}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  )}
</div>

          {/* Price comparison */}
          <div style={{ padding: "12px 14px", background: "rgba(167,139,250,0.06)",
            border: "1px solid rgba(167,139,250,0.25)", borderRadius: 12,
            display: "flex", flexDirection: "column", gap: 6,
            fontFamily: theme.font.mono, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", color: theme.text.muted }}>
              <span>Returning</span>
              <span style={{ color: "#f87171" }}>−{fmt(returnValue)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", color: theme.text.muted }}>
              <span>Receiving</span>
              <span style={{ color: "#34d399" }}>+{fmt(exchangeValue)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between",
              borderTop: `1px solid ${theme.border.default}`, paddingTop: 6, fontWeight: 800 }}>
              <span style={{ color: theme.text.primary }}>
                {delta > 0 ? "Customer owes difference" : delta < 0 ? "Shop owes difference" : "Even swap"}
              </span>
              <span style={{ color: delta > 0 ? "#fbbf24" : delta < 0 ? "#f87171" : "#34d399" }}>
                {delta === 0 ? "KSh 0" : fmt(absDelta)}
              </span>
            </div>
          </div>

          {/* Payment section — only when customer owes more AND wants to pay now */}
          {needsPayment && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted,
                textTransform: "uppercase", letterSpacing: "0.07em" }}>
                Collect payment now (optional)
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <input className="ki" type="text" inputMode="numeric" value={replaceCash}
                  onChange={e => { setReplaceCash(sanitizeAmount(e.target.value)); setReplaceError(""); }}
                  placeholder="💵 Cash" />
                <input className="ki" type="text" inputMode="numeric" value={replaceMpesa}
                  onChange={e => { setReplaceMpesa(sanitizeAmount(e.target.value)); setReplaceError(""); }}
                  placeholder="📱 M-Pesa" />
              </div>
              {mpesa > 0 && (
                <input className="ki" type="text" value={replaceMpesaRef}
                  onChange={e => setReplaceMpesaRef(sanitizeCode(e.target.value, 20))}
                  placeholder="M-Pesa ref (optional)" maxLength={20} />
              )}
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted,
                background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.25)",
                borderRadius: 8, padding: "8px 12px", lineHeight: 1.5 }}>
                💡 Leave both fields empty to record the swap without collecting money.
                Customer's balance rises by <strong>{fmt(absDelta)}</strong> and stays on credit.
              </div>
              {money > paymentCap + 0.5 && (
                <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: "#f87171" }}>
                  ⚠ Payment exceeds the difference ({fmt(paymentCap)}). Use Record Payment for extra.
                </div>
              )}
            </div>
          )}

          {/* Refund section — only when the customer has overpaid */}
          {needsRefund && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted,
                textTransform: "uppercase", letterSpacing: "0.07em" }}>
                Refund to customer (up to {fmt(refundCap)})
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <input className="ki" type="text" inputMode="numeric" value={replaceCash}
                  onChange={e => { setReplaceCash(sanitizeAmount(e.target.value)); setReplaceError(""); }}
                  placeholder="💵 Cash" />
                <input className="ki" type="text" inputMode="numeric" value={replaceMpesa}
                  onChange={e => { setReplaceMpesa(sanitizeAmount(e.target.value)); setReplaceError(""); }}
                  placeholder="📱 M-Pesa" />
              </div>
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted,
                background: "rgba(192,132,252,0.06)", border: "1px solid rgba(192,132,252,0.25)",
                borderRadius: 8, padding: "8px 12px", lineHeight: 1.5 }}>
                💸 Leave empty to skip the refund — the shop will show
                "we owe customer <strong>{fmt(refundCap - money)}</strong>" until you pay it out later.
              </div>
            </div>
          )}

          {/* No money flow — info banner */}
          {!needsPayment && !needsRefund && (returnValue > 0 || exchangeValue > 0) && (
            <div style={{ background: "rgba(6,182,212,0.06)", border: "1px solid rgba(6,182,212,0.25)",
              borderRadius: 10, padding: "10px 12px", fontSize: 11,
              fontFamily: theme.font.mono, color: theme.accent.cyan, lineHeight: 1.5 }}>
              ℹ️ No money changes hands — the customer's balance simply{" "}
              {delta < 0 ? `drops by ${fmt(absDelta)}` : delta > 0 ? `rises by ${fmt(absDelta)}` : "stays the same"}.
            </div>
          )}

          {/* Reason */}
          <div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted,
              textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>
              Reason (optional)
            </div>
            <input className="ki" type="text" value={replaceReason}
              onChange={e => setReplaceReason(sanitizeText(e.target.value, 120))}
              placeholder="e.g. Wrong size, changed mind, defective…" maxLength={120} />
          </div>

          {replaceError && (
            <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono,
              background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)",
              borderRadius: 8, padding: "8px 12px" }}>
              ⚠ {replaceError}
            </div>
          )}
          {replaceSuccess && (
            <div style={{ color: "#34d399", fontSize: 11, fontFamily: theme.font.mono,
              background: "rgba(52,211,153,0.08)", border: "1px solid rgba(52,211,153,0.3)",
              borderRadius: 8, padding: "8px 12px", textAlign: "center" }}>
              ✓ Exchange recorded — sale updated
            </div>
          )}

          {/* Agent picker → PIN */}
          {!replaceAgent ? (
            <div>
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.secondary,
                textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 6 }}>
                Confirm your identity
              </div>
              <AgentList agents={agents} onSelect={sa => { setReplaceAgent(sa); setReplacePin(""); setReplacePinError(""); }} />
            </div>
          ) : (
            <PinModal lockout={lockout} isMobile={isMobile}
              agent={replaceAgent}
              pin={replacePin} setPin={setReplacePin}
              pinError={replacePinError} setPinError={setReplacePinError}
              pinShake={replacePinShake} setPinShake={setReplacePinShake}
              processing={replaceProcessing}
              onVerify={handleReplace}
              onClose={() => { setReplaceAgent(null); setReplacePin(""); setReplacePinError(""); }}
              title="Confirm Exchange"
              subtitle={`${replaceTarget.customer_name} · Swap ${fmt(returnValue)} → ${fmt(exchangeValue)}`}
            />
          )}
        </div>
      </div>
    </div>
  );
})()}

    </div>
  );
}
