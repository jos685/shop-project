// features/activity/credit/useCreditData.ts
//
// Everything the Credit tab needs from the server: sales + returns, lazily
// loaded payment histories, product attributes (for "Shirt · M · Blue") and
// the business name. Refetches are SILENT after the first load, so the list
// never flashes a spinner on window focus or realtime events.

import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../../../lib/supabase";
import type { CreditSale, CreditPayment, TransactionReturn, ProductAttrsMap } from "./types";

export function useCreditData(shop: any) {
  const [creditSales, setCreditSales]       = useState<CreditSale[]>([]);
  const [creditReturns, setCreditReturns]   = useState<Record<string, TransactionReturn[]>>({});
  const [creditPayments, setCreditPayments] = useState<Record<string, CreditPayment[]>>({});
  const [paymentsLoading, setPaymentsLoading] = useState<string | null>(null);
  const [productAttrs, setProductAttrs]     = useState<ProductAttrsMap>({});
  const [businessName, setBusinessName]     = useState("");
  const [loading, setLoading]               = useState(true);

  const loadedOnce = useRef(false);
  const inFlight   = useRef(new Set<string>());

  // ── Sales + returns ───────────────────────────────────────────────────
  const fetchCreditSales = useCallback(async () => {
    if (!shop) return;
    if (!loadedOnce.current) setLoading(true);

    const { data: salesRes, error } = await supabase.rpc("get_shop_credit_sales", { p_shop_id: shop.id });
    if (error) { setLoading(false); return; }   // keep what we have (e.g. when offline)
    const salesData = (salesRes || []) as CreditSale[];

    const returnsMap: Record<string, TransactionReturn[]> = {};
    const saleIds = salesData.map(s => s.id);
    if (saleIds.length > 0) {
      const { data: returnsData } = await supabase.rpc("get_transaction_returns", { p_transaction_ids: saleIds });
      for (const ret of (returnsData || []) as TransactionReturn[]) {
        (returnsMap[ret.original_transaction_id] ||= []).push(ret);
      }
    }

    // One batched update so no render sees sales without their returns.
    setCreditSales(salesData);
    setCreditReturns(returnsMap);
    loadedOnce.current = true;
    setLoading(false);
  }, [shop]);

  useEffect(() => { fetchCreditSales(); }, [fetchCreditSales]);

  // Realtime (debounced: a split payment fires several events at once)
  useEffect(() => {
    if (!shop) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refreshSoon = () => { if (timer) clearTimeout(timer); timer = setTimeout(fetchCreditSales, 300); };
    const ch = supabase.channel("shop-credit-live-req")
      .on("postgres_changes", { event: "*", schema: "public", table: "shop_credit_sales", filter: `shop_id=eq.${shop.id}` }, refreshSoon)
      .subscribe();
    return () => { if (timer) clearTimeout(timer); supabase.removeChannel(ch); };
  }, [shop, fetchCreditSales]);

  // Refresh when the tab/window regains focus
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") fetchCreditSales(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", fetchCreditSales);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", fetchCreditSales);
    };
  }, [fetchCreditSales]);

  // ── Product attributes ────────────────────────────────────────────────
  useEffect(() => {
    if (!shop) return;
    const ids = [...new Set(creditSales.flatMap(cs => cs.items.map(i => i.product_id)).filter(Boolean))];
    if (ids.length === 0) return;

    supabase
      .from("products")
      .select("id, name, attributes")
      .in("id", ids)
      .then(({ data }) => {
        const map: ProductAttrsMap = {};
        for (const p of data || []) {
          map[p.id] = { base_name: (p as any).name, attributes: (p as any).attributes ?? null };
        }
        setProductAttrs(map);
      });
  }, [creditSales, shop]);

  // ── Business name ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!shop?.owner_id) return;
    supabase
      .from("profiles")
      .select("business_name")
      .eq("id", shop.owner_id)
      .single()
      .then(({ data }) => { if (data?.business_name) setBusinessName(data.business_name); });
  }, [shop?.owner_id]);

  // ── Payment histories ─────────────────────────────────────────────────
  /** Always refetch (use after recording a payment). */
  const fetchPaymentsFor = useCallback(async (creditSaleId: string) => {
    inFlight.current.add(creditSaleId);
    setPaymentsLoading(creditSaleId);
    const { data } = await supabase.rpc("get_credit_payments", { p_credit_sale_id: creditSaleId });
    setCreditPayments(prev => ({ ...prev, [creditSaleId]: (data || []) as CreditPayment[] }));
    inFlight.current.delete(creditSaleId);
    setPaymentsLoading(null);
  }, []);

  /** Fetch only if not loaded yet and not already loading. */
  const ensurePaymentsFor = useCallback((creditSaleId: string) => {
    if (creditPayments[creditSaleId] !== undefined || inFlight.current.has(creditSaleId)) return;
    fetchPaymentsFor(creditSaleId);
  }, [creditPayments, fetchPaymentsFor]);

  return {
    creditSales, creditReturns, creditPayments, productAttrs, businessName,
    loading, paymentsLoading,
    fetchCreditSales, fetchPaymentsFor, ensurePaymentsFor,
  };
}