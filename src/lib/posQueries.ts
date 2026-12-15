import { supabase, productImageUrl } from "./supabase";
import type { CustomItem, LocalAlloc } from "../types/pos"

export interface LocalAgent {
  id: string; pin: string; active: boolean; agent_id: string;
  name: string; agent_code: string; avatar: string;
}

type ShopLike = { id: string; owner_id: string; name?: string | null };

export interface StaticData {
  agents: LocalAgent[];
  commission: { enabled: boolean; rate: number };
  bizName: string;
  expiryTracking: boolean;
  businessType: string | null;
  businessCode: string | null;
}

export const NO_COMMISSION = { enabled: false, rate: 0 };

export type StockAlloc = LocalAlloc;

export const readCache = (key: string): any => {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
};
export function patchCache(key: string | null, patch: Record<string, any>) {
  if (!key) return;
  try { localStorage.setItem(key, JSON.stringify({ ...(readCache(key) ?? {}), ...patch })); } catch {}
}

export function mapStock(rows: any[]): StockAlloc[] {
  return (rows || []).filter(a => !!a.product_id).map(a => {
    const p = a.product || {};
    return {
      id: a.id, allocated: a.allocated, remaining: Math.max(0, a.remaining ?? 0),
      product_id: a.product_id, pin_rank: a.pin_rank ?? null,
      product: {
        id: a.product_id,
        name: p.name || a.product_name || "—",
        sku: p.sku || a.product_sku || "",
        price: Number(p.price ?? a.product_price ?? 0),
        unit: p.unit || a.product_unit || "",
        image_url: p.image_url ? productImageUrl(p.image_url) : null,
        batch_label: p.batch_label || null,
        expiry_date: p.expiry_date || null,
        attributes: p.attributes || null,
      },
    };
  });
}

export async function fetchStock(shopId: string, cacheKey: string | null): Promise<StockAlloc[]> {
  const cached = cacheKey ? readCache(cacheKey) : null;
  if (!navigator.onLine) {
    if (cached?.products) return cached.products;
    throw new Error("offline");
  }
  const { data, error } = await supabase.rpc("get_shop_stock_full", { p_shop_id: shopId });
  if (error) throw new Error(error.message);
  const products = mapStock(data as any[]);
  if (products.length === 0 && cached?.products?.length) throw new Error("empty stock ignored");
  patchCache(cacheKey, { products });
  try { localStorage.setItem(`pos_stock_full_${shopId}`, JSON.stringify({ items: products, cachedAt: Date.now() })); } catch {}
  return products;
}

// Same options for every page that shows stock, so they share one cache
export function stockQueryOptions(shopId: string | undefined, cacheKey: string | null) {
  return {
    queryKey: ["pos-stock", shopId] as const,
    queryFn: () => fetchStock(shopId!, cacheKey),
    enabled: !!shopId,
    initialData: () => (cacheKey ? readCache(cacheKey)?.products : undefined) as StockAlloc[] | undefined,
    initialDataUpdatedAt: 0,
    staleTime: 15_000,
    refetchOnMount: "always" as const,
    refetchOnWindowFocus: true,
    refetchInterval: 20_000,
    networkMode: "always" as const,
    retry: 1,
  };
}

// Agents + commission + business profile: rarely change
export async function fetchStatic(shop: ShopLike, cacheKey: string | null): Promise<StaticData> {
  const cached = cacheKey ? readCache(cacheKey) : null;

  if (!navigator.onLine) {
    if (cached?.agents) {
      return {
        agents: cached.agents,
        commission: cached.commission ?? NO_COMMISSION,
        bizName: cached.bizName ?? shop.name ?? "",
        expiryTracking: !!cached.expiryTracking,
        businessType: cached.businessType ?? null,
        businessCode: cached.businessCode ?? null,
      };
    }
    throw new Error("offline");
  }

  const [agentsRes, commRes, profileRes] = await Promise.all([
    supabase.from("shop_agents")
      .select("id, pin, active, agent_id, agent_name, agent_code, agent_avatar")
      .eq("shop_id", shop.id).eq("active", true),
    supabase.rpc("get_shop_commission", { p_owner_id: shop.owner_id }),
    supabase.from("profiles")
      .select("business_name, enable_expiry_tracking, business_type, business_code")
      .eq("id", shop.owner_id).single(),
  ]);

  if (agentsRes.error) throw new Error(agentsRes.error.message);

  const agents: LocalAgent[] = (agentsRes.data || []).map((r: any) => ({
    id: r.id, pin: r.pin, active: r.active, agent_id: r.agent_id,
    name: r.agent_name ?? "Agent", agent_code: r.agent_code ?? "", avatar: r.agent_avatar ?? "",
  }));
  if (agents.length === 0 && cached?.agents?.length) throw new Error("empty agents ignored");

  const profile = profileRes.error ? null : (profileRes.data as any);
  const data: StaticData = {
    agents,
    commission: commRes.error
      ? (cached?.commission ?? NO_COMMISSION)
      : ((commRes.data as any)?.[0] ?? NO_COMMISSION),
    bizName: profile?.business_name ?? cached?.bizName ?? shop.name ?? "",
    expiryTracking: profile ? !!profile.enable_expiry_tracking : !!cached?.expiryTracking,
    businessType: profile ? (profile.business_type ?? null) : (cached?.businessType ?? null),
    businessCode: profile ? (profile.business_code ?? null) : (cached?.businessCode ?? null),
  };
  patchCache(cacheKey, data);
  return data;
}

export async function fetchCustomItems(shopId: string, cacheKey: string | null): Promise<CustomItem[]> {
  const cached = cacheKey ? readCache(cacheKey) : null;
  if (!navigator.onLine) return (cached?.customItems ?? []) as CustomItem[];

  const { data, error } = await supabase
    .from("shop_custom_items")
    .select("id, shop_id, name, unit, default_price, category, active")
    .eq("shop_id", shopId).eq("active", true)
    .order("name");
  if (error) throw new Error(error.message);

  const items = (data ?? []) as CustomItem[];
  if (items.length === 0 && cached?.customItems?.length) throw new Error("empty items ignored");
  patchCache(cacheKey, { customItems: items });
  return items;
}

export function staticQueryOptions(shop: ShopLike | null | undefined, cacheKey: string | null) {
  return {
    queryKey: ["pos-static", shop?.id] as const,
    queryFn: () => fetchStatic(shop!, cacheKey),
    enabled: !!shop,
    initialData: (): StaticData | undefined => {
      const c = cacheKey ? readCache(cacheKey) : null;
      if (!c?.agents) return undefined;
      return {
        agents: c.agents,
        commission: c.commission ?? NO_COMMISSION,
        bizName: c.bizName ?? "",
        expiryTracking: !!c.expiryTracking,
        businessType: c.businessType ?? null,
        businessCode: c.businessCode ?? null,
      };
    },
    initialDataUpdatedAt: 0,
    staleTime: 10 * 60_000,
    gcTime: 60 * 60_000,
    networkMode: "always" as const,
    retry: 1,
  };
}

export function customQueryOptions(shopId: string | undefined, cacheKey: string | null) {
  return {
    queryKey: ["pos-custom", shopId] as const,
    queryFn: () => fetchCustomItems(shopId!, cacheKey),
    enabled: !!shopId,
    initialData: () => (cacheKey ? readCache(cacheKey)?.customItems : undefined) as CustomItem[] | undefined,
    initialDataUpdatedAt: 0,
    staleTime: 2 * 60_000,
    networkMode: "always" as const,
    retry: 1,
  };
}