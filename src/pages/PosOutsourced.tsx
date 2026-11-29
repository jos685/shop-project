// pages/PosOutsourced.tsx  (v2)
// "Outsourced" tab: items the shop takes from OTHER shops to sell.
// v2: log many items at once, choose where payment money came from
// (shop till vs outside funds), and pay a whole supplier across many items.
// Records are permanent (no delete).

import { useState, useEffect, useCallback, useMemo } from "react";
import { useTheme } from "../context/ThemeContext";
import { supabase } from "../lib/supabase";
import { sanitizeInteger, sanitizeText, sanitizeAmount, sanitizeCode } from "../lib/sanitize";

interface OutsourcedItem {
  id: string;
  batch_id: string | null;
  source_shop_name: string;
  source_phone: string | null;
  product_name: string;
  quantity: number;
  quantity_sold: number;
  quantity_returned: number;
  unit_cost: number;
  unit_price: number;
  taken_date: string;
  notes: string | null;
  logged_by: string | null;
  logged_by_name: string | null;
  created_at: string;
  updated_at: string;
  amount_paid: number;
  cash_paid: number;
  mpesa_paid: number;
  shop_paid: number;
  outside_paid: number;
}

interface OutsourcedPayment {
  id: string;
  amount: number;
  cash_amount: number;
  mpesa_amount: number;
  payment_method: "cash" | "mpesa" | "split";
  mpesa_ref: string | null;
  paid_by_name: string | null;
  funding_source: "shop" | "outside";
  funding_label: string | null;
  created_at: string;
}

type PayStatus = "pending" | "partial" | "paid";
type Funding = "shop" | "outside";
interface DraftRow { key: number; product: string; qty: string; cost: string; price: string }
type PayTarget = { kind: "item"; item: OutsourcedItem } | { kind: "supplier"; name: string };

const fmt = (n: number) => `KSh ${Math.round(n).toLocaleString()}`;
const todayIso = () => new Date().toISOString().split("T")[0];
let rowSeq = 0;
const newRow = (): DraftRow => ({ key: ++rowSeq, product: "", qty: "", cost: "", price: "" });

function calc(i: OutsourcedItem) {
  const net        = i.quantity - i.quantity_returned;
  const costTotal  = net * Number(i.unit_cost);
  const owed       = Math.max(0, costTotal - Number(i.amount_paid));
  const status: PayStatus = owed <= 0 ? "paid" : Number(i.amount_paid) > 0 ? "partial" : "pending";
  const inHand     = net - i.quantity_sold;
  const revenue    = i.quantity_sold * Number(i.unit_price);
  const profit     = revenue - i.quantity_sold * Number(i.unit_cost);
  const expected   = net * (Number(i.unit_price) - Number(i.unit_cost));
  const method =
    Number(i.cash_paid) > 0 && Number(i.mpesa_paid) > 0 ? "split" :
    Number(i.mpesa_paid) > 0 ? "mpesa" :
    Number(i.cash_paid) > 0 ? "cash" : null;
  return { net, costTotal, owed, status, inHand, revenue, profit, expected, method };
}

const STATUS_STYLE: Record<PayStatus, { label: string; color: string }> = {
  pending: { label: "Pending", color: "#f87171" },
  partial: { label: "Partial", color: "#fbbf24" },
  paid:    { label: "Paid",    color: "#34d399" },
};
const methodLabel = (m: string | null) =>
  m === "cash" ? "💵 Cash" : m === "mpesa" ? "📱 M-Pesa" : m === "split" ? "⚡ Split" : "—";

export default function PosOutsourced({
  shop, agents: _agents, isMobile, isOnline, AgentList, PinModal,
}: {
  shop: any;
  agents: any[];
  isMobile: boolean;
  isOnline: boolean;
  AgentList: React.ComponentType<{ onSelect: (sa: any) => void }>;
  PinModal: React.ComponentType<any>;
}) {
  const { theme } = useTheme();
  void _agents;

  const [items, setItems]     = useState<OutsourcedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab]   = useState<"list" | "suppliers">("list");

  // filters
  const [search, setSearch]             = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | PayStatus | "in_hand">("all");
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [dateFilter, setDateFilter]     = useState<"all" | "today" | "week" | "month" | "year">("all");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 15;

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [payments, setPayments]     = useState<Record<string, OutsourcedPayment[]>>({});

  const [modal, setModal]       = useState<null | "log" | "sale" | "pay">(null);
  const [target, setTarget]     = useState<OutsourcedItem | null>(null);   // sale modal
  const [payTarget, setPayTarget] = useState<PayTarget | null>(null);      // pay modal

  // shared PIN state
  const [agent, setAgent]         = useState<any>(null);
  const [pin, setPin]             = useState("");
  const [pinError, setPinError]   = useState("");
  const [pinShake, setPinShake]   = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError]         = useState("");

  // log form (shop-level + many item rows)
  const [fSource, setFSource] = useState("");
  const [fPhone, setFPhone]   = useState("");
  const [fDate, setFDate]     = useState(todayIso());
  const [fNotes, setFNotes]   = useState("");
  const [rows, setRows]       = useState<DraftRow[]>([newRow()]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [fCash, setFCash]     = useState("");
  const [fMpesa, setFMpesa]   = useState("");
  const [fRef, setFRef]       = useState("");
  const [fFunding, setFFunding] = useState<Funding>("shop");
  const [fFundLabel, setFFundLabel] = useState("");

  // sale form
  const [sSold, setSSold]         = useState(0);
  const [sReturned, setSReturned] = useState(0);
  const [sPrice, setSPrice]       = useState("");

  // pay form
  const [pCash, setPCash]   = useState("");
  const [pMpesa, setPMpesa] = useState("");
  const [pRef, setPRef]     = useState("");
  const [pFunding, setPFunding] = useState<Funding>("shop");
  const [pFundLabel, setPFundLabel] = useState("");

  // ── data ────────────────────────────────────────────────────────
  const fetchItems = useCallback(async () => {
    if (!shop) return;
    const { data } = await supabase.rpc("get_shop_outsourced", { p_shop_id: shop.id });
    setItems(((data || []) as any[]).map(r => ({
      ...r,
      unit_cost: Number(r.unit_cost), unit_price: Number(r.unit_price),
      amount_paid: Number(r.amount_paid), cash_paid: Number(r.cash_paid), mpesa_paid: Number(r.mpesa_paid),
      shop_paid: Number(r.shop_paid), outside_paid: Number(r.outside_paid),
    })) as OutsourcedItem[]);
    setLoading(false);
  }, [shop]);

  useEffect(() => { fetchItems(); }, [fetchItems]);
  useEffect(() => { setPage(1); }, [search, statusFilter, supplierFilter, dateFilter]);

  const fetchPayments = useCallback(async (id: string) => {
    const { data } = await supabase.rpc("get_outsourced_payments", { p_outsourced_id: id });
    setPayments(prev => ({ ...prev, [id]: (data || []) as OutsourcedPayment[] }));
  }, []);

  const toggleExpand = (id: string) => {
    if (expandedId === id) { setExpandedId(null); return; }
    setExpandedId(id);
    if (!payments[id]) fetchPayments(id);
  };

  // ── modal helpers ───────────────────────────────────────────────
  const resetPin = () => { setAgent(null); setPin(""); setPinError(""); setPinShake(false); };
  const closeModal = () => {
    if (processing) return;
    setModal(null); setTarget(null); setPayTarget(null); setError(""); resetPin();
  };

  const suppliers = useMemo(
    () => [...new Set(items.map(i => i.source_shop_name.trim()))].sort((a, b) => a.localeCompare(b)),
    [items],
  );

  const supplierOwed = useCallback(
    (name: string) => items
      .filter(i => i.source_shop_name.trim().toLowerCase() === name.trim().toLowerCase())
      .reduce((s, i) => s + calc(i).owed, 0),
    [items],
  );

  const openLog = () => {
    setFSource(""); setFPhone(""); setFDate(todayIso()); setFNotes("");
    setRows([newRow()]); setPasteOpen(false); setPasteText("");
    setFCash(""); setFMpesa(""); setFRef(""); setFFunding("shop"); setFFundLabel("");
    setError(""); resetPin(); setModal("log");
  };
  const openSale = (it: OutsourcedItem) => {
    setTarget(it); setSSold(it.quantity_sold); setSReturned(it.quantity_returned);
    setSPrice(String(it.unit_price || "")); setError(""); resetPin(); setModal("sale");
  };
  const openPay = (t: PayTarget) => {
    setPayTarget(t); setPCash(""); setPMpesa(""); setPRef(""); setPFunding("shop"); setPFundLabel("");
    setError(""); resetPin(); setModal("pay");
  };

  // ── draft rows ──────────────────────────────────────────────────
  const patchRow = (key: number, patch: Partial<DraftRow>) => {
    setRows(prev => prev.map(r => (r.key === key ? { ...r, ...patch } : r)));
    setError("");
  };
  const addRow = () => setRows(prev => [...prev, newRow()]);
  const removeRow = (key: number) => setRows(prev => (prev.length === 1 ? [newRow()] : prev.filter(r => r.key !== key)));

  // one item per line:  Product name, qty, cost, sell price
  const importPasted = () => {
    const parsed: DraftRow[] = [];
    for (const line of pasteText.split("\n")) {
      const parts = line.split(/[,\t]/).map(s => s.trim());
      if (parts.length < 4 || !parts[0]) continue;
      const price = parts.pop()!, cost = parts.pop()!, qty = parts.pop()!;
      parsed.push({ key: ++rowSeq, product: sanitizeText(parts.join(", "), 100), qty: qty.replace(/\D/g, ""), cost: cost.replace(/[^0-9.]/g, ""), price: price.replace(/[^0-9.]/g, "") });
    }
    if (parsed.length === 0) { setError("Use one item per line: name, qty, cost, sell price"); return; }
    setRows(prev => [...prev.filter(r => r.product.trim() || r.qty || r.cost || r.price), ...parsed]);
    setPasteText(""); setPasteOpen(false); setError("");
  };

  const cleanRows = rows.filter(r => r.product.trim() || r.qty || r.cost || r.price);
  const logTotals = cleanRows.reduce(
    (a, r) => {
      const q = parseInt(r.qty) || 0, c = Number(r.cost) || 0, p = Number(r.price) || 0;
      return { cost: a.cost + q * c, margin: a.margin + q * (p - c), units: a.units + q };
    },
    { cost: 0, margin: 0, units: 0 },
  );

  // ── actions ─────────────────────────────────────────────────────
  const handleLog = async (ag: any) => {
    const cash = Math.round(Number(fCash) || 0);
    const mpesa = Math.round(Number(fMpesa) || 0);
    if (!isOnline) { setError("Needs an internet connection."); resetPin(); return; }
    setProcessing(true);
    const { error: err } = await supabase.rpc("insert_shop_outsourced_batch", {
      p_shop_id: shop.id, p_owner_id: shop.owner_id,
      p_source_shop_name: fSource.trim(), p_source_phone: fPhone.trim() || null,
      p_taken_date: fDate, p_notes: fNotes.trim() || null,
      p_logged_by: ag.agent.id, p_logged_by_name: ag.agent.name,
      p_items: cleanRows.map(r => ({
        product_name: r.product.trim(), quantity: parseInt(r.qty) || 0,
        unit_cost: Number(r.cost) || 0, unit_price: Number(r.price) || 0,
      })),
      p_cash_amount: cash, p_mpesa_amount: mpesa,
      p_mpesa_ref: mpesa > 0 ? (fRef.trim() || null) : null,
      p_funding_source: fFunding, p_funding_label: fFunding === "outside" ? (fFundLabel.trim() || null) : null,
    });
    setProcessing(false);
    if (err) { setError(err.message || "Failed to save."); resetPin(); return; }
    setModal(null); resetPin(); setError("");
    fetchItems();
  };

  const handleSale = async (_ag: any) => {
    if (!target) return;
    setProcessing(true);
    const { error: err } = await supabase.rpc("update_outsourced_sales", {
      p_id: target.id, p_quantity_sold: sSold, p_quantity_returned: sReturned,
      p_unit_price: Number(sPrice) || 0,
    });
    setProcessing(false);
    if (err) { setError(err.message || "Failed to update."); resetPin(); return; }
    setModal(null); setTarget(null); resetPin(); setError("");
    fetchItems();
  };

  const handlePay = async (ag: any) => {
    if (!payTarget) return;
    const cash = Math.round(Number(pCash) || 0);
    const mpesa = Math.round(Number(pMpesa) || 0);
    const common = {
      p_shop_id: shop.id, p_owner_id: shop.owner_id,
      p_cash_amount: cash, p_mpesa_amount: mpesa,
      p_mpesa_ref: mpesa > 0 ? (pRef.trim() || null) : null, p_paid_by_name: ag.agent.name,
      p_funding_source: pFunding, p_funding_label: pFunding === "outside" ? (pFundLabel.trim() || null) : null,
    };
    setProcessing(true);
    const { error: err } = payTarget.kind === "item"
      ? await supabase.rpc("record_outsourced_payment", { p_outsourced_id: payTarget.item.id, ...common })
      : await supabase.rpc("record_outsourced_supplier_payment", { p_source_shop_name: payTarget.name, ...common });
    setProcessing(false);
    if (err) { setError(err.message || "Failed to record payment."); resetPin(); return; }
    setModal(null); setPayTarget(null); resetPin(); setError("");
    setPayments({});                                  // histories are stale after a payment
    fetchItems();
    if (expandedId) fetchPayments(expandedId);
  };

  // ── validation before PIN ───────────────────────────────────────
  const validateLog = (): string => {
    if (!fSource.trim()) return "Enter the name of the shop you took the items from.";
    if (cleanRows.length === 0) return "Add at least one item.";
    for (let i = 0; i < cleanRows.length; i++) {
      const r = cleanRows[i], n = `Item ${i + 1}`;
      if (!r.product.trim()) return `${n}: enter the product name.`;
      if ((parseInt(r.qty) || 0) < 1) return `${n}: enter a valid quantity.`;
      if (r.cost === "" || !Number.isFinite(Number(r.cost))) return `${n}: enter the price the shop gave you.`;
      if (r.price === "" || !Number.isFinite(Number(r.price))) return `${n}: enter your selling price.`;
    }
    const paid = Math.round(Number(fCash) || 0) + Math.round(Number(fMpesa) || 0);
    if (paid > logTotals.cost) return `Payment exceeds the total cost (${fmt(logTotals.cost)}).`;
    if (paid > 0 && fFunding === "outside" && !fFundLabel.trim()) return "Say whose money paid (outside funds).";
    return "";
  };
  const validateSale = (): string => {
    if (!target) return "";
    if (sSold + sReturned > target.quantity) return `Sold + returned cannot exceed ${target.quantity}.`;
    const newCost = (target.quantity - sReturned) * Number(target.unit_cost);
    if (newCost < Number(target.amount_paid)) return "Returned quantity would put cost below what you already paid — record a refund from the other shop separately.";
    return "";
  };
  const payOwed = payTarget
    ? payTarget.kind === "item" ? calc(payTarget.item).owed : supplierOwed(payTarget.name)
    : 0;
  const validatePay = (): string => {
    if (!payTarget) return "";
    const tot = Math.round(Number(pCash) || 0) + Math.round(Number(pMpesa) || 0);
    if (tot <= 0) return "Enter a Cash or M-Pesa amount.";
    if (tot > payOwed + 0.01) return `Amount exceeds balance of ${fmt(payOwed)}.`;
    if (pFunding === "outside" && !pFundLabel.trim()) return "Say whose money paid (outside funds).";
    return "";
  };

  // ── filtering + totals ──────────────────────────────────────────
  const filtered = useMemo(() => {
    const now = new Date();
    let start: Date | null = null;
    if (dateFilter === "today") { start = new Date(now); start.setHours(0, 0, 0, 0); }
    else if (dateFilter === "week") { start = new Date(now); start.setDate(now.getDate() - now.getDay()); start.setHours(0, 0, 0, 0); }
    else if (dateFilter === "month") start = new Date(now.getFullYear(), now.getMonth(), 1);
    else if (dateFilter === "year") start = new Date(now.getFullYear(), 0, 1);
    const q = search.trim().toLowerCase();
    return items.filter(i => {
      const c = calc(i);
      if (statusFilter === "in_hand" ? c.inHand <= 0 : statusFilter !== "all" && c.status !== statusFilter) return false;
      if (supplierFilter !== "all" && i.source_shop_name.trim() !== supplierFilter) return false;
      if (start && new Date(i.taken_date + "T00:00:00") < start) return false;
      if (q && !`${i.product_name} ${i.source_shop_name} ${i.source_phone ?? ""} ${i.logged_by_name ?? ""} ${i.notes ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, search, statusFilter, supplierFilter, dateFilter]);

  const totals = useMemo(() => {
    let cost = 0, paid = 0, owed = 0, profit = 0, expected = 0, inHandValue = 0, pendingCount = 0, shopPaid = 0, outsidePaid = 0;
    for (const i of filtered) {
      const c = calc(i);
      cost += c.costTotal; paid += Number(i.amount_paid); owed += c.owed;
      profit += c.profit; expected += c.expected;
      shopPaid += Number(i.shop_paid); outsidePaid += Number(i.outside_paid);
      inHandValue += Math.max(0, c.inHand) * Number(i.unit_cost);
      if (c.status !== "paid") pendingCount++;
    }
    return { cost, paid, owed, profit, expected, inHandValue, pendingCount, shopPaid, outsidePaid };
  }, [filtered]);

  const supplierRows = useMemo(() => {
    const m = new Map<string, { name: string; phone: string | null; count: number; cost: number; paid: number; owed: number; profit: number; inHand: number; shopPaid: number; outsidePaid: number }>();
    for (const i of filtered) {
      const key = i.source_shop_name.trim().toLowerCase();
      const c = calc(i);
      if (!m.has(key)) m.set(key, { name: i.source_shop_name.trim(), phone: i.source_phone, count: 0, cost: 0, paid: 0, owed: 0, profit: 0, inHand: 0, shopPaid: 0, outsidePaid: 0 });
      const r = m.get(key)!;
      r.count++; r.cost += c.costTotal; r.paid += Number(i.amount_paid); r.owed += c.owed; r.profit += c.profit;
      r.inHand += Math.max(0, c.inHand); r.shopPaid += Number(i.shop_paid); r.outsidePaid += Number(i.outside_paid);
      if (!r.phone && i.source_phone) r.phone = i.source_phone;
    }
    return [...m.values()].sort((a, b) => b.owed - a.owed);
  }, [filtered]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage   = Math.min(page, totalPages);
  const paged      = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // ── style helpers ───────────────────────────────────────────────
  const mono = theme.font.mono;
  const lbl: React.CSSProperties = { color: theme.text.secondary, fontSize: 10, fontFamily: mono, textTransform: "uppercase", letterSpacing: "0.07em", display: "block", marginBottom: 6 };
  const chip = (active: boolean): React.CSSProperties => ({
    padding: "5px 10px", borderRadius: 20,
    border: `1px solid ${active ? theme.accent.cyan : theme.border.default}`,
    background: active ? "rgba(6,182,212,0.12)" : "transparent",
    color: active ? theme.accent.cyan : theme.text.muted,
    fontFamily: mono, fontSize: 11, fontWeight: active ? 700 : 500, cursor: "pointer",
  });
  const overlay: React.CSSProperties = { position: "fixed", inset: 0, background: theme.bg.overlay, zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 16px" };
  const card: React.CSSProperties = { background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 20, padding: "24px 20px 28px", width: "100%", maxWidth: 480, display: "flex", flexDirection: "column", gap: 14, animation: "slideUp 0.22s ease", maxHeight: "90vh", overflowY: "auto" };
  const errBox = (msg: string) => (
    <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px" }}>⚠ {msg}</div>
  );
  const stepBtn: React.CSSProperties = { width: 30, height: 30, borderRadius: 7, background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`, color: theme.text.primary, fontSize: 16, cursor: "pointer" };

  const Header = ({ title, sub }: { title: string; sub: string }) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17 }}>{title}</div>
        <div style={{ fontSize: 10, fontFamily: mono, color: theme.text.muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</div>
      </div>
      <button onClick={closeModal} style={{ background: "transparent", border: "none", color: theme.text.muted, fontSize: 20, cursor: "pointer", padding: "4px 8px" }}>✕</button>
    </div>
  );

  const identityBlock = (validate: () => string, label: string) => (
    <div>
      <label style={{ ...lbl, marginBottom: 8 }}>{label}</label>
      <AgentList onSelect={(sa: any) => {
        const msg = validate();
        if (msg) { setError(msg); return; }
        setError(""); setAgent(sa); setPin(""); setPinError("");
      }} />
    </div>
  );

  // Plain function (not a component) so inputs inside keep focus while typing.
  const fundingBlock = (value: Funding, setValue: (v: Funding) => void, label: string, setLabel: (v: string) => void) => (
    <div>
      <label style={lbl}>Where did the money come from?</label>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        {([["shop", "🏪", "Shop till"], ["outside", "👤", "Outside funds"]] as const).map(([k, icon, text]) => {
          const active = value === k;
          return (
            <button key={k} type="button" onClick={() => { setValue(k); setError(""); }}
              style={{
                padding: "9px 10px", borderRadius: 9, cursor: "pointer", textAlign: "left",
                border: `1px solid ${active ? "rgba(6,182,212,0.6)" : theme.border.default}`,
                background: active ? "rgba(6,182,212,0.1)" : "transparent",
                color: active ? theme.accent.cyan : theme.text.muted,
                fontFamily: mono, fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center", gap: 6,
              }}>
              <span>{icon}</span>{text}
            </button>
          );
        })}
      </div>
      {value === "outside" && (
        <input className="ki" value={label} maxLength={60} style={{ marginTop: 8 }}
          onChange={e => { setLabel(sanitizeText(e.target.value, 60)); setError(""); }}
          placeholder="Whose money? e.g. Owner's pocket, loan, SACCO…" />
      )}
      <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, marginTop: 5, opacity: 0.8 }}>
        {value === "shop" ? "Paid out of the shop's cash / M-Pesa." : "Paid with money from outside the shop's till."} The owner sees this.
      </div>
    </div>
  );

  // ── render ──────────────────────────────────────────────────────
  return (
    <div style={{ padding: isMobile ? "16px 16px 100px" : "24px 40px 100px", display: "flex", flexDirection: "column", gap: 14 }}>

      <div style={{ display: "flex", borderBottom: `1px solid ${theme.border.default}` }}>
        {(["list", "suppliers"] as const).map(k => (
          <button key={k} onClick={() => setSubTab(k)} style={{
            padding: "10px 16px", border: "none", background: "transparent", cursor: "pointer",
            borderBottom: `2px solid ${subTab === k ? theme.accent.cyan : "transparent"}`,
            color: subTab === k ? theme.accent.cyan : theme.text.muted,
            fontFamily: mono, fontSize: 12, fontWeight: subTab === k ? 700 : 500,
          }}>{k === "list" ? "📋 Items" : "🏬 By Shop"}</button>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "center" }}>
        <button onClick={openLog} style={{ padding: "9px 20px", background: "rgba(167,139,250,0.12)", border: "1px solid rgba(167,139,250,0.4)", borderRadius: 50, color: "#a78bfa", fontFamily: theme.font.display, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
          + Log Outsourced Items
        </button>
      </div>

      {/* summary cards */}
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: isMobile ? 8 : 12 }}>
        {[
          { label: "We Owe Shops", value: fmt(totals.owed), icon: "⏳", color: "#f87171", sub: `${totals.pendingCount} unpaid item${totals.pendingCount !== 1 ? "s" : ""}` },
          { label: "Paid Out", value: fmt(totals.paid), icon: "✅", color: "#34d399", sub: `of ${fmt(totals.cost)} cost` },
          { label: "Stock In Hand", value: fmt(totals.inHandValue), icon: "📦", color: theme.accent.cyan, sub: "at cost, unsold" },
          { label: "Profit", value: fmt(totals.profit), icon: "💰", color: theme.accent.gold, sub: `${fmt(totals.expected)} if all sold` },
        ].map(s => (
          <div key={s.label} style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 4 }}>
              <span style={{ fontSize: 11 }}>{s.icon}</span>
              <span style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>{s.label}</span>
            </div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: isMobile ? 16 : 20, color: s.color, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.value}</div>
            <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, marginTop: 2, opacity: 0.7 }}>{s.sub}</div>
          </div>
        ))}
      </div>

      {totals.paid > 0 && (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "9px 14px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 12, fontFamily: mono, fontSize: 11 }}>
          <span style={{ color: theme.text.muted }}>🏪 Paid from shop till <strong style={{ color: theme.accent.red }}>{fmt(totals.shopPaid)}</strong></span>
          <span style={{ color: theme.text.muted }}>👤 Paid from outside funds <strong style={{ color: "#c084fc" }}>{fmt(totals.outsidePaid)}</strong></span>
        </div>
      )}

      {/* filters */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10, background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: 1, minWidth: isMobile ? "100%" : 220 }}>
            <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 13, opacity: 0.4, pointerEvents: "none" }}>🔍</span>
            <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search product, shop, phone, agent…"
              style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px 9px 32px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 9, color: theme.text.primary, fontFamily: mono, fontSize: 12, outline: "none" }} />
          </div>
          <select value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)}
            style={{ background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 9, padding: "9px 12px", color: theme.text.primary, fontFamily: mono, fontSize: 12, outline: "none", cursor: "pointer", minWidth: 130 }}>
            <option value="all">All shops</option>
            {suppliers.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", paddingRight: 4 }}>Show</span>
          {([["all", "All"], ["pending", "Pending"], ["partial", "Partial"], ["paid", "Paid"], ["in_hand", "In hand"]] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setStatusFilter(k)} style={chip(statusFilter === k)}>{l}</button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", paddingRight: 4 }}>Date</span>
          {([["all", "All time"], ["today", "Today"], ["week", "This week"], ["month", "This month"], ["year", "This year"]] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setDateFilter(k)} style={chip(dateFilter === k)}>{l}</button>
          ))}
          <span style={{ marginLeft: "auto", fontSize: 10, fontFamily: mono, color: theme.text.muted }}>{filtered.length} of {items.length}</span>
        </div>
      </div>

      {/* body */}
      {loading ? (
        <div style={{ textAlign: "center", padding: "40px 0" }}>
          <div style={{ width: 22, height: 22, border: "3px solid rgba(167,139,250,0.2)", borderTopColor: "#a78bfa", borderRadius: "50%", animation: "spin 0.8s linear infinite", margin: "0 auto" }} />
        </div>
      ) : items.length === 0 ? (
        <div style={{ textAlign: "center", padding: "50px 20px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16 }}>
          <div style={{ fontSize: 44, opacity: 0.2, marginBottom: 12 }}>🏬</div>
          <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: mono }}>No outsourced items yet</div>
          <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: mono, marginTop: 5, opacity: 0.6 }}>Log items you take from other shops to sell</div>
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ textAlign: "center", padding: "50px 20px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16 }}>
          <div style={{ fontSize: 44, opacity: 0.2, marginBottom: 12 }}>🔍</div>
          <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: mono }}>No items match your filters</div>
        </div>
      ) : subTab === "suppliers" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {supplierRows.map(r => {
            const pct = r.cost > 0 ? Math.min(100, Math.round((r.paid / r.cost) * 100)) : 100;
            return (
              <div key={r.name} onClick={() => { setSupplierFilter(r.name); setSubTab("list"); }}
                style={{ background: theme.bg.card, border: `1px solid ${r.owed > 0 ? "rgba(248,113,113,0.2)" : theme.border.default}`, borderRadius: 14, padding: "14px 16px", cursor: "pointer" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>🏬 {r.name}</div>
                    <div style={{ fontSize: 10, fontFamily: mono, color: theme.text.muted, marginTop: 2 }}>
                      {[r.phone, `${r.count} item${r.count !== 1 ? "s" : ""}`, `${r.inHand} in hand`].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div style={{ fontFamily: mono, fontWeight: 700, fontSize: 15, color: r.owed > 0 ? "#f87171" : "#34d399" }}>{r.owed > 0 ? fmt(r.owed) : "Settled ✓"}</div>
                    {r.owed > 0 && <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted }}>we owe</div>}
                  </div>
                </div>
                <div style={{ marginTop: 10, height: 6, borderRadius: 3, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
                  <div style={{ width: `${pct}%`, height: "100%", background: pct >= 100 ? "#34d399" : pct >= 50 ? "#fbbf24" : "#f87171" }} />
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, fontSize: 9, fontFamily: mono, color: theme.text.muted }}>
                  <span>{pct}% paid · {fmt(r.paid)} / {fmt(r.cost)}</span>
                  <span style={{ color: r.profit >= 0 ? "#34d399" : "#f87171" }}>profit {fmt(r.profit)}</span>
                </div>
                {r.paid > 0 && (
                  <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, marginTop: 3 }}>
                    🏪 till {fmt(r.shopPaid)} · 👤 outside {fmt(r.outsidePaid)}
                  </div>
                )}
                {r.owed > 0 && (
                  <button onClick={e => { e.stopPropagation(); openPay({ kind: "supplier", name: r.name }); }}
                    style={{ marginTop: 10, width: "100%", padding: "9px 10px", background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.35)", borderRadius: 9, color: "#34d399", fontFamily: mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                    💰 Pay {r.name} (all items)
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {paged.map(it => {
              const c = calc(it);
              const st = STATUS_STYLE[c.status];
              const isExp = expandedId === it.id;
              const pays = payments[it.id];
              return (
                <div key={it.id} style={{ background: theme.bg.card, border: `1px solid ${c.status === "paid" ? theme.border.default : "rgba(248,113,113,0.18)"}`, borderRadius: 14, overflow: "hidden" }}>
                  <div onClick={() => toggleExpand(it.id)} style={{ padding: "13px 16px", cursor: "pointer", display: "flex", justifyContent: "space-between", gap: 12 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>{it.product_name}</div>
                        <span style={{ background: `${st.color}20`, border: `1px solid ${st.color}50`, borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: mono, color: st.color, fontWeight: 600 }}>{st.label}</span>
                        {c.method && <span style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted }}>{methodLabel(c.method)}</span>}
                      </div>
                      <div style={{ fontSize: 10, fontFamily: mono, color: "#a78bfa", marginBottom: 3 }}>
                        🏬 {it.source_shop_name}{it.source_phone ? ` · ${it.source_phone}` : ""}
                      </div>
                      <div style={{ fontSize: 10, fontFamily: mono, color: theme.text.muted, display: "flex", flexWrap: "wrap", gap: 8 }}>
                        <span>Took {it.quantity}</span>
                        <span>· Sold {it.quantity_sold}</span>
                        {it.quantity_returned > 0 && <span style={{ color: "#fbbf24" }}>· Returned {it.quantity_returned}</span>}
                        <span style={{ color: c.inHand > 0 ? theme.accent.cyan : theme.text.muted }}>· {c.inHand} in hand</span>
                      </div>
                      <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, marginTop: 3, opacity: 0.8 }}>
                        Cost {fmt(Number(it.unit_cost))} → Sell {fmt(Number(it.unit_price))} · {new Date(it.taken_date + "T00:00:00").toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })} · {it.logged_by_name}
                      </div>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      <div style={{ fontFamily: mono, fontWeight: 700, fontSize: 14, color: c.owed > 0 ? "#f87171" : "#34d399" }}>{c.owed > 0 ? fmt(c.owed) : fmt(c.costTotal)}</div>
                      <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted }}>{c.owed > 0 ? "we owe" : "paid"}</div>
                      {it.amount_paid > 0 && c.owed > 0 && <div style={{ fontSize: 9, fontFamily: mono, color: "#34d399" }}>{fmt(Number(it.amount_paid))} paid</div>}
                      <div style={{ fontSize: 10, color: theme.text.muted, marginTop: 2 }}>{isExp ? "▲" : "▼"}</div>
                    </div>
                  </div>

                  {isExp && (
                    <div style={{ borderTop: `1px solid ${theme.border.default}`, padding: "12px 16px", display: "flex", flexDirection: "column", gap: 12, background: "rgba(255,255,255,0.01)" }}>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 11, fontFamily: mono }}>
                        {[
                          ["Total cost", fmt(c.costTotal), theme.text.primary],
                          ["Sales so far", fmt(c.revenue), "#34d399"],
                          ["Realised profit", fmt(c.profit), c.profit >= 0 ? "#34d399" : "#f87171"],
                          ["Profit if all sold", fmt(c.expected), theme.accent.gold],
                        ].map(([k, v, col]) => (
                          <div key={k as string} style={{ padding: "8px 10px", background: "rgba(255,255,255,0.03)", border: `1px solid ${theme.border.default}`, borderRadius: 8 }}>
                            <div style={{ fontSize: 9, color: theme.text.muted, textTransform: "uppercase" }}>{k}</div>
                            <div style={{ fontWeight: 700, color: col as string, marginTop: 2 }}>{v}</div>
                          </div>
                        ))}
                      </div>
                      {it.notes && <div style={{ fontSize: 11, fontFamily: mono, color: theme.text.secondary, fontStyle: "italic" }}>📝 {it.notes}</div>}

                      <div style={{ display: "flex", gap: 8 }}>
                        <button onClick={e => { e.stopPropagation(); openSale(it); }}
                          style={{ flex: 1, padding: "9px 10px", background: "rgba(6,182,212,0.1)", border: "1px solid rgba(6,182,212,0.35)", borderRadius: 9, color: theme.accent.cyan, fontFamily: mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                          🛒 Update Sales / Return
                        </button>
                        {c.owed > 0 && (
                          <button onClick={e => { e.stopPropagation(); openPay({ kind: "item", item: it }); }}
                            style={{ flex: 1, padding: "9px 10px", background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.35)", borderRadius: 9, color: "#34d399", fontFamily: mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                            💰 Pay Shop
                          </button>
                        )}
                      </div>

                      <div>
                        <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>
                          Payments to {it.source_shop_name} {pays ? `(${pays.length})` : ""}
                        </div>
                        {!pays ? (
                          <div style={{ fontSize: 11, fontFamily: mono, color: theme.text.muted }}>Loading…</div>
                        ) : pays.length === 0 ? (
                          <div style={{ fontSize: 11, fontFamily: mono, color: theme.text.muted, fontStyle: "italic" }}>No payments yet</div>
                        ) : pays.map(p => (
                          <div key={p.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderBottom: `1px solid ${theme.border.default}` }}>
                            <div>
                              <div style={{ fontSize: 12, fontFamily: mono, fontWeight: 700, color: "#34d399" }}>{fmt(Number(p.amount))}</div>
                              <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted }}>
                                {methodLabel(p.payment_method)}
                                {p.payment_method === "split" ? ` (${fmt(Number(p.cash_amount))} cash + ${fmt(Number(p.mpesa_amount))} M-Pesa)` : ""}
                                {p.mpesa_ref ? ` · ${p.mpesa_ref}` : ""}
                              </div>
                              <div style={{ fontSize: 9, fontFamily: mono, marginTop: 2, color: p.funding_source === "outside" ? "#c084fc" : theme.text.muted }}>
                                {p.funding_source === "outside" ? `👤 Outside funds${p.funding_label ? ` · ${p.funding_label}` : ""}` : "🏪 Shop till"}
                              </div>
                            </div>
                            <div style={{ textAlign: "right", fontSize: 9, fontFamily: mono, color: theme.text.muted }}>
                              {new Date(p.created_at).toLocaleDateString("en-KE", { day: "numeric", month: "short" })}
                              {p.paid_by_name ? <div>{p.paid_by_name}</div> : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "0 4px" }}>
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={safePage === 1}
                style={{ padding: "8px 14px", borderRadius: 8, background: "transparent", border: `1px solid ${safePage === 1 ? theme.border.default : "rgba(6,182,212,0.3)"}`, color: safePage === 1 ? theme.text.muted : theme.accent.cyan, fontFamily: mono, fontSize: 11, fontWeight: 600, cursor: safePage === 1 ? "not-allowed" : "pointer", opacity: safePage === 1 ? 0.5 : 1 }}>← Prev</button>
              <div style={{ fontSize: 10, fontFamily: mono, color: theme.text.muted }}>Page {safePage} of {totalPages}</div>
              <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={safePage === totalPages}
                style={{ padding: "8px 14px", borderRadius: 8, background: "transparent", border: `1px solid ${safePage === totalPages ? theme.border.default : "rgba(6,182,212,0.3)"}`, color: safePage === totalPages ? theme.text.muted : theme.accent.cyan, fontFamily: mono, fontSize: 11, fontWeight: 600, cursor: safePage === totalPages ? "not-allowed" : "pointer", opacity: safePage === totalPages ? 0.5 : 1 }}>Next →</button>
            </div>
          )}
        </>
      )}

      {/* ══ LOG MODAL (many items) ══ */}
      {modal === "log" && (
        <div style={overlay} onClick={e => { if (e.target === e.currentTarget) closeModal(); }}>
          <div style={card}>
            <Header title="Log Outsourced Items" sub="Everything taken from one shop in one go · PIN required" />

            <div>
              <label style={lbl}>Shop you took them from</label>
              <input className="ki" list="outsourced-suppliers" value={fSource}
                onChange={e => { setFSource(sanitizeText(e.target.value, 80)); setError(""); }} placeholder="e.g. Mama Njeri Electronics" />
              <datalist id="outsourced-suppliers">{suppliers.map(s => <option key={s} value={s} />)}</datalist>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <label style={lbl}>Their phone (optional)</label>
                <input className="ki" type="tel" value={fPhone} onChange={e => setFPhone(sanitizeText(e.target.value, 20))} placeholder="0712345678" />
              </div>
              <div>
                <label style={lbl}>Date taken</label>
                <input className="ki" type="date" value={fDate} max={todayIso()} onChange={e => setFDate(e.target.value)} style={{ width: "100%", boxSizing: "border-box" }} />
              </div>
            </div>

            {/* items */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <label style={{ ...lbl, marginBottom: 0 }}>Items ({cleanRows.length || rows.length})</label>
                <button type="button" onClick={() => { setPasteOpen(v => !v); setError(""); }}
                  style={{ background: "transparent", border: `1px solid ${theme.border.default}`, borderRadius: 7, padding: "3px 9px", color: theme.text.muted, fontFamily: mono, fontSize: 10, cursor: "pointer" }}>
                  📋 {pasteOpen ? "Hide paste" : "Paste a list"}
                </button>
              </div>

              {pasteOpen && (
                <div style={{ border: "1px dashed rgba(167,139,250,0.4)", borderRadius: 10, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 10, fontFamily: mono, color: theme.text.muted, lineHeight: 1.5 }}>
                    One item per line: <strong>name, qty, cost, sell price</strong><br />e.g. Phone charger, 10, 350, 500
                  </div>
                  <textarea className="ki" rows={4} value={pasteText} onChange={e => setPasteText(e.target.value)} style={{ resize: "vertical", lineHeight: 1.5 }} />
                  <button type="button" onClick={importPasted}
                    style={{ padding: "8px", borderRadius: 8, background: "rgba(167,139,250,0.15)", border: "1px solid rgba(167,139,250,0.4)", color: "#a78bfa", fontFamily: mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                    Add these items
                  </button>
                </div>
              )}

              {rows.map((r, idx) => {
                const q = parseInt(r.qty) || 0, co = Number(r.cost) || 0, pr = Number(r.price) || 0;
                return (
                  <div key={r.key} style={{ border: `1px solid ${theme.border.default}`, borderRadius: 10, padding: 10, background: "rgba(255,255,255,0.02)", display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span style={{ fontSize: 10, fontFamily: mono, color: theme.text.muted, flexShrink: 0 }}>#{idx + 1}</span>
                      <input className="ki" value={r.product} onChange={e => patchRow(r.key, { product: sanitizeText(e.target.value, 100) })} placeholder="Product name" style={{ flex: 1 }} />
                      <button type="button" onClick={() => removeRow(r.key)} aria-label="Remove item"
                        style={{ background: "transparent", border: "none", color: "#f87171", fontSize: 16, cursor: "pointer", padding: "2px 6px" }}>✕</button>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "0.7fr 1fr 1fr", gap: 8 }}>
                      <input className="ki" type="text" inputMode="numeric" value={r.qty} onChange={e => patchRow(r.key, { qty: sanitizeInteger(e.target.value, 99999) })} placeholder="Qty" />
                      <input className="ki" type="text" inputMode="numeric" value={r.cost} onChange={e => patchRow(r.key, { cost: sanitizeAmount(e.target.value) })} placeholder="Cost / unit" />
                      <input className="ki" type="text" inputMode="numeric" value={r.price} onChange={e => patchRow(r.key, { price: sanitizeAmount(e.target.value) })} placeholder="Sell / unit" />
                    </div>
                    {q > 0 && co > 0 && (
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, fontFamily: mono, color: theme.text.muted }}>
                        <span>Cost {fmt(q * co)}</span>
                        <span style={{ color: pr >= co ? "#34d399" : "#f87171" }}>Margin {fmt(q * (pr - co))}</span>
                      </div>
                    )}
                  </div>
                );
              })}

              <button type="button" onClick={addRow}
                style={{ padding: "9px", borderRadius: 9, background: "transparent", border: `1px dashed ${theme.border.default}`, color: theme.accent.cyan, fontFamily: mono, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                + Add another item
              </button>
            </div>

            {logTotals.cost > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 12px", background: "rgba(167,139,250,0.06)", border: "1px solid rgba(167,139,250,0.25)", borderRadius: 9, fontFamily: mono, fontSize: 11 }}>
                <span style={{ color: theme.text.muted }}>{cleanRows.length} item{cleanRows.length !== 1 ? "s" : ""} · {logTotals.units} units · <strong style={{ color: theme.text.primary }}>{fmt(logTotals.cost)}</strong></span>
                <span style={{ color: logTotals.margin >= 0 ? "#34d399" : "#f87171" }}>Margin {fmt(logTotals.margin)}</span>
              </div>
            )}

            {/* payment */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <label style={{ ...lbl, marginBottom: 0 }}>Paid already? (leave empty = pending)</label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <input className="ki" type="text" inputMode="numeric" value={fCash} onChange={e => { setFCash(sanitizeAmount(e.target.value)); setError(""); }} placeholder="💵 Cash" />
                <input className="ki" type="text" inputMode="numeric" value={fMpesa} onChange={e => { setFMpesa(sanitizeAmount(e.target.value)); setError(""); }} placeholder="📱 M-Pesa" />
              </div>
              {(Number(fMpesa) || 0) > 0 && (
                <input className="ki" value={fRef} onChange={e => setFRef(sanitizeCode(e.target.value, 20))} placeholder="M-Pesa ref (optional)" maxLength={20} spellCheck={false} />
              )}
              {((Number(fCash) || 0) + (Number(fMpesa) || 0)) > 0 && fundingBlock(fFunding, setFFunding, fFundLabel, setFFundLabel)}
            </div>

            <div>
              <label style={lbl}>Notes (optional)</label>
              <textarea className="ki" rows={2} value={fNotes} onChange={e => setFNotes(sanitizeText(e.target.value, 200))} placeholder="e.g. Return unsold by Friday" style={{ resize: "none", lineHeight: 1.5 }} />
            </div>

            {error && errBox(error)}

            {!agent ? identityBlock(validateLog, "Who is logging this?") : (
              <PinModal
                agent={agent} pin={pin} setPin={setPin} pinError={pinError} setPinError={setPinError}
                pinShake={pinShake} setPinShake={setPinShake} processing={processing}
                onVerify={handleLog} onClose={resetPin}
                title="Confirm Outsourced Items"
                subtitle={`${agent.agent.name} · ${fSource} · ${cleanRows.length} item${cleanRows.length !== 1 ? "s" : ""} · ${fmt(logTotals.cost)}`}
              />
            )}
          </div>
        </div>
      )}

      {/* ══ SALES / RETURN MODAL ══ */}
      {modal === "sale" && target && (() => {
        const preview = { ...target, quantity_sold: sSold, quantity_returned: sReturned, unit_price: Number(sPrice) || 0 };
        const c = calc(preview);
        const stepper = (val: number, set: (n: number) => void, max: number) => (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button style={stepBtn} onClick={() => set(Math.max(0, val - 1))}>−</button>
            <input type="text" inputMode="numeric" value={val}
              onChange={e => set(Math.max(0, Math.min(max, parseInt(e.target.value) || 0)))}
              style={{ width: 56, textAlign: "center", padding: "5px 6px", background: theme.bg.base, border: `1px solid ${theme.border.default}`, borderRadius: 7, color: theme.text.primary, fontFamily: mono, fontSize: 13, outline: "none" }} />
            <button style={stepBtn} onClick={() => set(Math.min(max, val + 1))}>+</button>
          </div>
        );
        return (
          <div style={overlay} onClick={e => { if (e.target === e.currentTarget) closeModal(); }}>
            <div style={card}>
              <Header title="Update Sales / Return" sub={`${target.product_name} · from ${target.source_shop_name}`} />
              <div style={{ fontSize: 11, fontFamily: mono, color: theme.text.muted }}>Took {target.quantity} · cost {fmt(Number(target.unit_cost))}/unit</div>

              <div>
                <label style={lbl}>Total sold so far</label>
                {stepper(sSold, n => { setSSold(n); setError(""); }, target.quantity - sReturned)}
              </div>
              <div>
                <label style={lbl}>Returned to {target.source_shop_name}</label>
                {stepper(sReturned, n => { setSReturned(n); setError(""); }, target.quantity - sSold)}
                <div style={{ fontSize: 9, fontFamily: mono, color: theme.text.muted, marginTop: 4 }}>Returned items are no longer owed to the shop.</div>
              </div>
              <div>
                <label style={lbl}>Selling price / unit</label>
                <input className="ki" type="text" inputMode="numeric" value={sPrice} onChange={e => { setSPrice(sanitizeAmount(e.target.value)); setError(""); }} />
              </div>

              <div style={{ padding: "10px 12px", background: "rgba(255,255,255,0.03)", border: `1px solid ${theme.border.default}`, borderRadius: 10, fontFamily: mono, fontSize: 11, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: theme.text.muted }}>In hand</span><span>{c.inHand}</span></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: theme.text.muted }}>Sales</span><span style={{ color: "#34d399" }}>{fmt(c.revenue)}</span></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: theme.text.muted }}>Now owed to shop</span><span style={{ color: "#f87171" }}>{fmt(c.owed)}</span></div>
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}><span style={{ color: theme.text.muted }}>Profit</span><span style={{ color: c.profit >= 0 ? "#34d399" : "#f87171" }}>{fmt(c.profit)}</span></div>
              </div>

              {error && errBox(error)}

              {!agent ? identityBlock(validateSale, "Confirm your identity") : (
                <PinModal
                  agent={agent} pin={pin} setPin={setPin} pinError={pinError} setPinError={setPinError}
                  pinShake={pinShake} setPinShake={setPinShake} processing={processing}
                  onVerify={handleSale} onClose={resetPin}
                  title="Confirm Update" subtitle={`${target.product_name} · ${sSold} sold · ${sReturned} returned`}
                />
              )}
            </div>
          </div>
        );
      })()}

      {/* ══ PAY SHOP MODAL (one item or a whole shop) ══ */}
      {modal === "pay" && payTarget && (() => {
        const cash = Math.round(Number(pCash) || 0), mpesa = Math.round(Number(pMpesa) || 0), tot = cash + mpesa;
        const over = tot > payOwed + 0.01;
        const who = payTarget.kind === "item" ? payTarget.item.source_shop_name : payTarget.name;
        const what = payTarget.kind === "item" ? payTarget.item.product_name : "all unpaid items";
        return (
          <div style={overlay} onClick={e => { if (e.target === e.currentTarget) closeModal(); }}>
            <div style={card}>
              <Header title="Pay Shop" sub={`${who} · ${what} · Owed ${fmt(payOwed)}`} />

              {payTarget.kind === "supplier" && (
                <div style={{ fontSize: 10, fontFamily: mono, color: theme.text.muted, background: "rgba(167,139,250,0.06)", border: "1px solid rgba(167,139,250,0.25)", borderRadius: 8, padding: "8px 12px", lineHeight: 1.5 }}>
                  The payment is spread across this shop's unpaid items, oldest first.
                </div>
              )}

              <button type="button" onClick={() => { setPCash(String(Math.round(payOwed))); setPMpesa(""); setError(""); }}
                style={{ padding: "8px 12px", background: "rgba(52,211,153,0.08)", border: "1px solid rgba(52,211,153,0.3)", borderRadius: 9, color: "#34d399", fontFamily: mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                Fill full balance in cash ({fmt(payOwed)})
              </button>
              <div>
                <label style={{ ...lbl, color: "#34d399" }}>💵 Cash</label>
                <input className="ki" type="text" inputMode="numeric" value={pCash} onChange={e => { setPCash(sanitizeAmount(e.target.value)); setError(""); }} placeholder="0" />
              </div>
              <div>
                <label style={{ ...lbl, color: theme.accent.cyan }}>📱 M-Pesa</label>
                <input className="ki" type="text" inputMode="numeric" value={pMpesa} onChange={e => { setPMpesa(sanitizeAmount(e.target.value)); setError(""); }} placeholder="0" />
              </div>
              {mpesa > 0 && (
                <div>
                  <label style={{ ...lbl, color: theme.accent.cyan }}>M-Pesa Ref (optional)</label>
                  <input className="ki" value={pRef} onChange={e => setPRef(sanitizeCode(e.target.value, 20))} placeholder="e.g. QHX7K3LM2P" maxLength={20} spellCheck={false} />
                </div>
              )}
              {tot > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", padding: "9px 12px", background: over ? "rgba(248,113,113,0.06)" : "rgba(255,255,255,0.03)", border: `1px solid ${over ? "rgba(248,113,113,0.3)" : theme.border.default}`, borderRadius: 9, fontFamily: mono }}>
                  <span style={{ fontSize: 11, color: over ? "#f87171" : "#34d399" }}>{over ? `⚠ ${fmt(tot - payOwed)} over` : cash > 0 && mpesa > 0 ? "⚡ Split" : cash > 0 ? "💵 Cash" : "📱 M-Pesa"}</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: over ? "#f87171" : "#34d399" }}>{fmt(tot)}</span>
                </div>
              )}

              {fundingBlock(pFunding, setPFunding, pFundLabel, setPFundLabel)}

              {error && errBox(error)}

              {!agent ? identityBlock(validatePay, "Who is paying?") : (
                <PinModal
                  agent={agent} pin={pin} setPin={setPin} pinError={pinError} setPinError={setPinError}
                  pinShake={pinShake} setPinShake={setPinShake} processing={processing}
                  onVerify={handlePay} onClose={resetPin}
                  title="Confirm Payment" subtitle={`${who} · ${fmt(tot)} · ${pFunding === "shop" ? "shop till" : "outside funds"}`}
                />
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}