// features/activity/requests/RequestsTab.tsx
//
// Self-contained: fetches its own requests + products, subscribes to its own
// realtime updates, and takes no props. Render it as <RequestsTab />.

import { useState, useEffect, useCallback } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { supabase } from "../../../lib/supabase";
import type { QueuedRequest } from "../../../lib/offlineQueue";
import { timeAgo } from "../shared/format";
import { useMiscQueue } from "../shared/useMiscQueue";
import { REQUEST_TYPES, statusBadge } from "./requestMeta";
import NewRequestSheet from "./NewRequestSheet";
import type { ShopRequest, StockProduct } from "./types";

export default function RequestsTab() {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const queuedItems = useMiscQueue();

  const [requests, setRequests]     = useState<ShopRequest[]>([]);
  const [products, setProducts]     = useState<StockProduct[]>([]);
  const [loading, setLoading]       = useState(true);
  const [showForm, setShowForm]     = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // ── Fetch requests + the shop's products ──────────────────────────────
  const fetchData = useCallback(async () => {
    if (!shop) return;
    // SECURITY DEFINER RPC so reads work without an auth session
    const [reqRes, allocRes] = await Promise.all([
      supabase.rpc("get_shop_requests", { p_shop_id: shop.id }),
      supabase.from("shop_allocations").select("product_id").eq("shop_id", shop.id),
    ]);

    setRequests((reqRes.data || []) as ShopRequest[]);

    const productIds = [...new Set((allocRes.data || []).map((a: any) => a.product_id).filter(Boolean))];
    const prods: StockProduct[] = [];
    if (productIds.length > 0) {
      const { data: prodsData } = await supabase.from("products").select("id, name, sku").in("id", productIds);
      for (const p of prodsData ?? []) prods.push({ id: p.id, name: p.name, sku: p.sku ?? "" });
    }
    setProducts(prods);
    setLoading(false);
  }, [shop]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── Realtime ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!shop) return;
    const ch = supabase.channel("shop-requests-live")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "shop_requests", filter: `shop_id=eq.${shop.id}` }, () => fetchData())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "shop_requests", filter: `shop_id=eq.${shop.id}` }, () => fetchData())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [shop, fetchData]);

  const queuedRequests = queuedItems.filter(i => "requestType" in i);

  return (
    <>
      <style>{`
        .req-card { transition: background 0.15s; }
        .req-card:hover { background: rgba(255,255,255,0.03) !important; }
      `}</style>

      {showForm && (
        <NewRequestSheet
          products={products}
          onClose={() => setShowForm(false)}
          onSent={fetchData}
        />
      )}

      <div style={{ padding: "16px 16px 100px", display: "flex", flexDirection: "column", gap: 10 }}>

        <div style={{ display: "flex", justifyContent: "center" }}>
          <button
            onClick={() => setShowForm(true)}
            style={{ padding: "9px 20px", background: "linear-gradient(135deg,#06b6d4,#0891b2)", border: "none", borderRadius: 50, color: "#fff", fontFamily: theme.font.display, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
            + New Request
          </button>
        </div>

        {/* Queued offline requests */}
        {queuedRequests.map(i => {
          const q = i as QueuedRequest;
          const rt = REQUEST_TYPES.find(r => r.value === q.requestType) ?? REQUEST_TYPES[3];
          return (
            <div key={q.id} style={{ background: "rgba(251,191,36,0.05)", border: "1px solid rgba(251,191,36,0.25)", borderRadius: 14, padding: "14px 16px" }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ width: 38, height: 38, borderRadius: 10, background: "rgba(251,191,36,0.12)", border: "1px solid rgba(251,191,36,0.3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, flexShrink: 0 }}>
                  {rt.icon}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 4 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#fbbf24" }}>{rt.label}</div>
                    <span style={{ fontSize: 9, fontFamily: theme.font.mono, fontWeight: 700, color: "#fbbf24", background: "rgba(251,191,36,0.12)", border: "1px solid rgba(251,191,36,0.3)", borderRadius: 20, padding: "2px 8px" }}>QUEUED</span>
                  </div>
                  {q.productName && (
                    <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, marginBottom: 3 }}>
                      📦 {q.productName}{q.quantity != null && <span style={{ color: theme.text.secondary }}> · {q.quantity} units</span>}
                    </div>
                  )}
                  <div style={{ fontSize: 12, color: theme.text.secondary, lineHeight: 1.5 }}>{q.message}</div>
                  <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 6 }}>Will sync when connection returns</div>
                </div>
              </div>
            </div>
          );
        })}

        {loading ? (
          <div style={{ textAlign: "center", padding: "60px 0", color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 13 }}>
            <div style={{ width: 24, height: 24, border: "2px solid rgba(6,182,212,0.2)", borderTopColor: "#06b6d4", borderRadius: "50%", animation: "spin 0.8s linear infinite", margin: "0 auto 12px" }} />
            Loading requests...
          </div>
        ) : requests.length === 0 && queuedRequests.length === 0 ? (
          <div style={{ textAlign: "center", padding: "60px 16px", color: theme.text.muted }}>
            <div style={{ fontSize: 48, marginBottom: 12, opacity: 0.3 }}>📋</div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 700, fontSize: 16, marginBottom: 6 }}>No requests yet</div>
            <div style={{ fontFamily: theme.font.mono, fontSize: 12, lineHeight: 1.7 }}>
              Tap the button above to send stock requests,<br />report damage, or message your owner.
            </div>
          </div>
        ) : requests.map(req => {
          const rt = REQUEST_TYPES.find(r => r.value === req.type)!;
          const isExpanded = expandedId === req.id;
          const hasReply   = !!req.owner_reply;
          return (
            <div key={req.id} className="req-card" onClick={() => setExpandedId(isExpanded ? null : req.id)}
              style={{ background: theme.bg.card, border: `1px solid ${req.status === "approved" ? "rgba(52,211,153,0.2)" : req.status === "rejected" ? "rgba(248,113,113,0.2)" : "rgba(255,255,255,0.08)"}`, borderRadius: 14, padding: "14px 16px", cursor: "pointer" }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ width: 38, height: 38, borderRadius: 10, background: `${rt.color}14`, border: `1px solid ${rt.color}30`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, flexShrink: 0 }}>
                  {rt.icon}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 4 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: rt.color }}>{rt.label}</div>
                    {statusBadge(req.status)}
                  </div>
                  {req.product_name && (
                    <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, marginBottom: 3 }}>
                      📦 {req.product_name}
                      {req.quantity != null && <span style={{ color: theme.text.secondary }}> · {req.quantity} units</span>}
                    </div>
                  )}
                  <div style={{ fontSize: 12, color: theme.text.secondary, lineHeight: 1.5, overflow: isExpanded ? "visible" : "hidden", textOverflow: "ellipsis", whiteSpace: isExpanded ? "normal" : "nowrap" }}>
                    {req.message}
                  </div>
                </div>
              </div>
              {isExpanded && (
                <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                  {hasReply ? (
                    <div style={{ background: req.status === "approved" ? "rgba(52,211,153,0.06)" : "rgba(248,113,113,0.06)", border: `1px solid ${req.status === "approved" ? "rgba(52,211,153,0.15)" : "rgba(248,113,113,0.15)"}`, borderRadius: 10, padding: "10px 14px", marginBottom: 10 }}>
                      <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginBottom: 4, textTransform: "uppercase", letterSpacing: "0.06em" }}>Owner's Reply</div>
                      <div style={{ fontSize: 13, lineHeight: 1.6, color: theme.text.primary }}>{req.owner_reply}</div>
                    </div>
                  ) : req.status === "pending" ? (
                    <div style={{ fontSize: 12, fontFamily: theme.font.mono, color: theme.text.muted, fontStyle: "italic", marginBottom: 10 }}>⏳ Waiting for owner to respond...</div>
                  ) : null}
                  <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                    Sent {timeAgo(req.created_at)}{req.updated_at !== req.created_at && ` · Updated ${timeAgo(req.updated_at)}`}
                  </div>
                </div>
              )}
              {!isExpanded && hasReply && (
                <div style={{ marginTop: 8, fontSize: 10, fontFamily: theme.font.mono, color: req.status === "approved" ? "#34d399" : "#f87171" }}>
                  💬 Owner replied — tap to read
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}