// features/activity/requests/NewRequestSheet.tsx
//
// The "New Request" bottom sheet. It owns its own form state, so it resets
// automatically every time it's opened (it unmounts when closed).

import { useState } from "react";
import type { CSSProperties } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { useNetwork } from "../../../context/NetworkContext";
import { supabase } from "../../../lib/supabase";
import { sanitizeInteger, sanitizeText } from "../../../lib/sanitize";
import { enqueueRequest } from "../../../lib/offlineQueue";
import { useWindowWidth } from "../shared/useWindowWidth";
import { REQUEST_TYPES } from "./requestMeta";
import type { RequestType, StockProduct } from "./types";

export default function NewRequestSheet({ products, onClose, onSent }: {
  products: StockProduct[];
  onClose: () => void;
  /** Called after an ONLINE send so the list can refresh. */
  onSent: () => void;
}) {
  const { theme } = useTheme();
  const { shop, logout } = useShopAuth();
  const { isOnline, refreshPendingCount } = useNetwork();
  const isTablet = useWindowWidth() < 1024;

  const [type, setType]             = useState<RequestType>("stock_request");
  const [productId, setProductId]   = useState("");
  const [quantity, setQuantity]     = useState("");
  const [message, setMessage]       = useState("");
  const [formError, setFormError]   = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const needsProduct = type === "stock_request" || type === "damage_report" || type === "demand_report";
  const needsQty     = type === "stock_request" || type === "damage_report";
  const locked       = submitting || !!successMsg;

  const finish = (msg: string, delay: number, refetch: boolean) => {
    setSuccessMsg(msg);
    setSubmitting(false);
    setTimeout(() => { onClose(); if (refetch) onSent(); }, delay);
  };

  const handleSubmit = async () => {
    setFormError("");
    if (needsProduct && !productId) { setFormError("Please select a product."); return; }
    if (needsQty && (!quantity || parseInt(quantity) < 1)) { setFormError("Please enter a valid quantity."); return; }
    if (!message.trim()) { setFormError("Please add a message."); return; }
    if (!shop?.owner_id) { setFormError("Owner not found. Contact support."); return; }

    setSubmitting(true);
    const selectedProduct = products.find(p => p.id === productId);
    const payload = {
      owner_id:     shop.owner_id,
      shop_id:      shop.id,
      type,
      product_id:   needsProduct && productId && productId !== "__other__" ? productId : null,
      product_name: needsProduct && selectedProduct ? selectedProduct.name : needsProduct && productId === "__other__" ? "Other" : null,
      quantity:     needsQty && quantity ? parseInt(quantity) : null,
      message:      message.trim(),
      // status is omitted on purpose: the table default sets it to "pending"
    };

    if (!isOnline) {
      enqueueRequest({
        shopId: shop.id, ownerId: shop.owner_id,
        requestType: type,
        productId:   payload.product_id,
        productName: payload.product_name,
        quantity:    payload.quantity,
        message:     payload.message,
      });
      refreshPendingCount();
      finish("Request queued — will send when connection returns ✓", 2000, false);
      return;
    }

    try {
      // SECURITY DEFINER RPC so the insert works regardless of the shop's JWT state.
      const { error } = await supabase.rpc("insert_shop_request", {
        p_owner_id:     payload.owner_id,
        p_shop_id:      payload.shop_id,
        p_type:         payload.type,
        p_product_id:   payload.product_id ?? null,
        p_product_name: payload.product_name ?? null,
        p_quantity:     payload.quantity ?? null,
        p_message:      payload.message,
      });
      if (error) {
        console.error("Request insert error:", JSON.stringify(error));
        setFormError(`Failed to send: ${error.message || "Unknown error"}`);
        setSubmitting(false);
        return;
      }
    } catch (err) {
      console.error("Unexpected error submitting request:", err);
      setFormError(`Failed to send: ${err instanceof Error ? err.message : String(err)}`);
      setSubmitting(false);
      return;
    }
    finish("Request sent to your owner ✓", 1500, true);
  };

  const label: CSSProperties = { fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, marginBottom: 6, textTransform: "uppercase", letterSpacing: "0.06em" };

  return (
    <div
      style={{ position: "fixed", inset: 0, background: theme.bg.overlay, backdropFilter: "blur(6px)", zIndex: 100, display: "flex", alignItems: "flex-end" }}
      onClick={onClose}>
      <div
        style={{ width: "100%", background: theme.bg.modal, borderRadius: "20px 20px 0 0", padding: "24px 20px 40px", animation: "slideUp 0.25s ease", maxHeight: "90vh", overflowY: "auto" }}
        onClick={e => e.stopPropagation()}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: theme.border.default, margin: "0 auto 20px" }} />
        <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 18, marginBottom: 20 }}>New Request</div>

        <div style={{ display: "grid", gridTemplateColumns: isTablet ? "1fr 1fr" : "repeat(4,1fr)", gap: 8, marginBottom: 20 }}>
          {REQUEST_TYPES.map(rt => (
            <div key={rt.value} onClick={() => { setType(rt.value); setProductId(""); setQuantity(""); }}
              style={{ padding: "12px", borderRadius: 12, border: `1px solid ${type === rt.value ? rt.color : "rgba(255,255,255,0.08)"}`, background: type === rt.value ? `${rt.color}14` : "rgba(255,255,255,0.02)", cursor: "pointer", transition: "all 0.15s" }}>
              <div style={{ fontSize: 20, marginBottom: 4 }}>{rt.icon}</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: type === rt.value ? rt.color : theme.text.primary }}>{rt.label}</div>
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2, lineHeight: 1.4 }}>{rt.desc}</div>
            </div>
          ))}
        </div>

        {needsProduct && (
          <div style={{ marginBottom: 14 }}>
            <div style={label}>Product</div>
            <select value={productId} onChange={e => setProductId(e.target.value)}
              style={{ width: "100%", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 10, padding: "12px 14px", color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 13, outline: "none" } as CSSProperties}>
              <option value="" style={{ background: theme.bg.card, color: theme.text.muted }}>Select a product...</option>
              {products.map(p => (
                <option key={p.id} value={p.id} style={{ background: theme.bg.card, color: theme.text.primary }}>{p.name}{p.sku ? ` (${p.sku})` : ""}</option>
              ))}
              {type === "demand_report" && (
                <option value="__other__" style={{ background: theme.bg.card, color: theme.text.primary }}>Other (not in my stock)</option>
              )}
            </select>
          </div>
        )}

        {needsQty && (
          <div style={{ marginBottom: 14 }}>
            <div style={label}>{type === "damage_report" ? "Units Damaged / Lost" : "Quantity Requested"}</div>
            <input type="text" inputMode="numeric" value={quantity}
              onChange={e => setQuantity(sanitizeInteger(e.target.value, 9999))}
              placeholder="Enter quantity..."
              style={{ width: "100%", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 10, padding: "12px 14px", color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 13, outline: "none", boxSizing: "border-box" }} />
          </div>
        )}

        <div style={{ marginBottom: 20 }}>
          <div style={label}>{type === "message" ? "Your Message" : "Additional Details"}</div>
          <textarea value={message} onChange={e => setMessage(sanitizeText(e.target.value, 500))} maxLength={500} rows={3}
            placeholder={type === "stock_request" ? "e.g. Running very low, customers asking daily..." : type === "damage_report" ? "e.g. Dropped during delivery, packaging broken..." : type === "demand_report" ? "e.g. At least 10 customers asked for this today..." : "Type your message here..."}
            style={{ width: "100%", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 10, padding: "12px 14px", color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 13, outline: "none", resize: "none", boxSizing: "border-box", lineHeight: 1.6 }} />
        </div>

        {formError && formError !== "__NO_AUTH__" && (
          <div style={{ background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.25)", borderRadius: 10, padding: "10px 14px", color: "#f87171", fontFamily: theme.font.mono, fontSize: 12, marginBottom: 16 }}>⚠ {formError}</div>
        )}
        {formError === "__NO_AUTH__" && (
          <div style={{ background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 12, padding: "14px 16px", marginBottom: 16 }}>
            <div style={{ fontFamily: theme.font.display, fontWeight: 700, fontSize: 13, color: "#f87171", marginBottom: 6 }}>🔐 Session expired or shop not provisioned</div>
            <div style={{ fontFamily: theme.font.mono, fontSize: 11, color: "#fca5a5", lineHeight: 1.6, marginBottom: 12 }}>
              Your shop's authentication token is missing or has expired.<br />
              Log out and log back in to restore it. If the problem persists, ask your owner to re-provision this shop from the owner dashboard.
            </div>
            <button onClick={() => { onClose(); logout(); }}
              style={{ width: "100%", background: "rgba(239,68,68,0.15)", border: "1px solid rgba(239,68,68,0.35)", borderRadius: 9, padding: "10px 0", color: "#f87171", fontFamily: theme.font.display, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
              Log Out &amp; Re-login
            </button>
          </div>
        )}
        {successMsg && <div style={{ background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.25)", borderRadius: 10, padding: "10px 14px", color: "#34d399", fontFamily: theme.font.mono, fontSize: 12, marginBottom: 16 }}>✓ {successMsg}</div>}

        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={onClose} disabled={submitting}
            style={{ flex: 1, background: "none", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, padding: 14, color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 13, cursor: "pointer" }}>
            Cancel
          </button>
          <button onClick={handleSubmit} disabled={locked}
            style={{ flex: 2, background: locked ? "rgba(6,182,212,0.3)" : "linear-gradient(135deg,#06b6d4,#0891b2)", border: "none", borderRadius: 12, padding: 14, color: "#fff", fontFamily: theme.font.display, fontWeight: 700, fontSize: 15, cursor: locked ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
            {submitting ? <><span style={{ width: 14, height: 14, border: "2px solid rgba(255,255,255,0.3)", borderTopColor: "#fff", borderRadius: "50%", display: "inline-block", animation: "spin 0.7s linear infinite" }} /> Sending...</> : "Send Request"}
          </button>
        </div>
      </div>
    </div>
  );
}