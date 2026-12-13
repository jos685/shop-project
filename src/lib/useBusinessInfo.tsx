import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export interface BusinessInfo {
  businessName: string;
  phone: string;
  logoUrl: string | null;
  vatEnabled: boolean;
  vatRate: number;
  kraPin: string;
}

const EMPTY: BusinessInfo = {
  businessName: "", phone: "", logoUrl: null,
  vatEnabled: false, vatRate: 0, kraPin: "",
};

/**
 * Owner's public business info. Shows the cached copy first (works offline),
 * then refreshes on load, on change, on reconnect, on tab focus and every minute.
 * Cache is scoped per shop.
 */
export function useBusinessInfo(shop: { id: string; owner_id: string; name?: string } | null | undefined) {
  const cacheKey = shop ? `pos_business_${shop.id}` : null;

  const [info, setInfo] = useState<BusinessInfo>(() => {
    if (!cacheKey) return EMPTY;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) return { ...EMPTY, ...JSON.parse(raw) };
    } catch {}
    return EMPTY;
  });

  // Fall back to shop.name if nothing is cached yet
  useEffect(() => {
    if (shop?.name && !info.businessName) {
      setInfo(prev => ({ ...prev, businessName: shop.name! }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop?.id]);

  useEffect(() => {
    if (!shop || !cacheKey) return;
    let cancelled = false;

    const refresh = async () => {
      if (!navigator.onLine) return;
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("business_name, phone, logo_url, vat_enabled, vat_rate, kra_pin")
          .eq("id", shop.owner_id)
          .single();

        if (cancelled || error || !data) return;

        const fresh: BusinessInfo = {
          businessName: (data.business_name as string) || shop.name || "",
          phone:        (data.phone as string) || "",
          logoUrl:      (data.logo_url as string) || null,
          vatEnabled:   !!data.vat_enabled,
          vatRate:      Number(data.vat_rate) || 0,
          kraPin:       (data.kra_pin as string) || "",
        };
        setInfo(fresh);
        try { localStorage.setItem(cacheKey, JSON.stringify(fresh)); } catch {}
      } catch {
        // offline or transient: keep the cache
      }
    };

    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };

    refresh();
    const timer = setInterval(onVisible, 60_000);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", onVisible);

    // Unique name: several components can use this hook at once
    const channel = supabase
      .channel(`business-info-${shop.id}-${crypto.randomUUID()}`)
      .on("postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${shop.owner_id}` },
        () => { refresh(); })
      .subscribe();

    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [shop?.id, shop?.owner_id, cacheKey]);

  return info;
}