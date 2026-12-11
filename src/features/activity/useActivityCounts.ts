// features/activity/useActivityCounts.ts
//
// Powers the tab-bar badges ("Credit (43)", "Expenses (14)", "Requests (1)").
// One cheap RPC returning three numbers, refreshed by realtime events.
// The tabs themselves fetch their own full lists, so the shell no longer
// has to hold any tab's data just to show a number.

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";

export interface ActivityCounts {
  openCredit: number;
  expenses: number;
  pendingRequests: number;
}

const EMPTY: ActivityCounts = { openCredit: 0, expenses: 0, pendingRequests: 0 };

export function useActivityCounts(shopId: string | undefined) {
  const [counts, setCounts] = useState<ActivityCounts>(EMPTY);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    if (!shopId) return;
    const { data, error } = await supabase.rpc("get_activity_counts", { p_shop_id: shopId });
    if (error || !data) return;
    setCounts({
      openCredit: Number(data.open_credit) || 0,
      expenses: Number(data.expenses) || 0,
      pendingRequests: Number(data.pending_requests) || 0,
    });
  }, [shopId]);

  // A split payment fires several realtime events at once; coalesce them.
  const refreshSoon = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(refresh, 300);
  }, [refresh]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!shopId) return;
    const filter = `shop_id=eq.${shopId}`;
    const ch = supabase
      .channel(`activity-counts-${shopId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "shop_credit_sales", filter }, refreshSoon)
      .on("postgres_changes", { event: "*", schema: "public", table: "shop_expenses", filter }, refreshSoon)
      .on("postgres_changes", { event: "*", schema: "public", table: "shop_requests", filter }, refreshSoon)
      .subscribe();

    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      supabase.removeChannel(ch);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
    };
  }, [shopId, refresh, refreshSoon]);

  return { ...counts, refresh };
}