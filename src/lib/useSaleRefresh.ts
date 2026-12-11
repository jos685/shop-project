import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useShopAuth } from "../context/ShopAuthContext";

export function useSaleRefresh() {
  const qc = useQueryClient();
  const { shop } = useShopAuth();

  useEffect(() => {
    if (!shop) return;
    const refresh = (e: Event) => {
      const id = (e as CustomEvent).detail?.shopId;
      if (id && id !== shop.id) return;
      qc.invalidateQueries({ queryKey: ["pos-transactions"] });
      qc.invalidateQueries({ queryKey: ["pos-dashboard"] });
      qc.invalidateQueries({ queryKey: ["pos-stock"] });
    };
    window.addEventListener("shop:new_sale", refresh);
    window.addEventListener("shop:stock_changed", refresh);
    return () => {
      window.removeEventListener("shop:new_sale", refresh);
      window.removeEventListener("shop:stock_changed", refresh);
    };
  }, [shop, qc]);
}