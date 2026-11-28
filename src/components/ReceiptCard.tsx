// src/components/ReceiptCard.tsx
//
// The on-screen receipt is the SAME markup used for the PNG image and print
// (see receiptBodyHtml in lib/receipt.ts). Change the receipt layout there
// once and every channel follows.
import { useEffect, useMemo, useState } from "react";
import type { ReceiptData, ReceiptBiz } from "../lib/receipt";
import { receiptBodyHtml, RECEIPT_CSS } from "../lib/receipt";

// Logos are converted to data URLs once, so screenshots (html-to-image) never
// fail on cross-origin images.
const logoCache = new Map<string, string>();

function useInlineLogo(url?: string | null): string | null {
  const usable = !!url && !/\.svg(\?|$)/i.test(url);
  const [inline, setInline] = useState<string | null>(() => (usable ? logoCache.get(url!) ?? null : null));

  useEffect(() => {
    if (!usable) { setInline(null); return; }
    const cached = logoCache.get(url!);
    if (cached) { setInline(cached); return; }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(url!);
        if (!res.ok) return;
        const blob = await res.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onloadend = () => resolve(String(r.result));
          r.onerror = reject;
          r.readAsDataURL(blob);
        });
        logoCache.set(url!, dataUrl);
        if (!cancelled) setInline(dataUrl);
      } catch { /* fall back to the plain URL below */ }
    })();
    return () => { cancelled = true; };
  }, [url, usable]);

  // While loading (or if the fetch is blocked) the plain URL still displays.
  return inline ?? (usable ? url! : null);
}

export default function ReceiptCard({
  data,
  biz,
  theme,
}: {
  data: ReceiptData;
  biz: ReceiptBiz;
  theme?: any;
  // Kept so existing call sites compile; the receipt now reads these values
  // from `data` itself.
  isMobile?: boolean;
  preDiscountTotal?: number;
  lineDiscountTotal?: number;
  saleDiscount?: number;
  compact?: boolean;
}) {
  const logo = useInlineLogo(biz.logoUrl);
  const html = useMemo(() => receiptBodyHtml(data, biz, logo), [data, biz, logo]);

  // The paper is always white. Only the shadow adapts to the page behind it.
  const isDark = (() => {
    const base = String(theme?.bg?.base ?? "#0a0a0a").replace("#", "");
    if (base.length !== 6) return true;
    const r = parseInt(base.slice(0, 2), 16);
    const g = parseInt(base.slice(2, 4), 16);
    const b = parseInt(base.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
  })();

  return (
    <div style={{ width: "100%", maxWidth: 360, margin: "0 auto" }}>
      <style>{RECEIPT_CSS}</style>
      <div
        style={{
          borderRadius: 16,
          boxShadow: isDark
            ? "0 10px 30px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.3)"
            : "0 6px 20px rgba(15,23,42,0.10), 0 1px 3px rgba(15,23,42,0.06)",
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}