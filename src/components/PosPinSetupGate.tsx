// src/components/PosPinSetupGate.tsx
import { useState, useEffect } from "react";
import { useShopAuth } from "../context/ShopAuthContext";
import { hasPosPin } from "../lib/posPinAuth";
import { shouldAskForPin, snoozePinPrompt } from "../lib/pinPrompt";
import PosPinSetupModal from "../components/PosPinSetupModal";

export default function PosPinSetupGate() {
  const { shop, hasAuthSession } = useShopAuth();
  const [showPinSetup, setShowPinSetup] = useState(false);
  const shopId = shop?.id;

  useEffect(() => {
    if (!shopId || !hasAuthSession) return;
    const timer = setTimeout(() => {
      // Checked at the last moment, so a dismissal made elsewhere is respected
      if (shouldAskForPin(shopId)) setShowPinSetup(true);
    }, 1500);
    return () => clearTimeout(timer);
  }, [shopId, hasAuthSession]);

  if (!shop || !hasAuthSession) return null;

  const handleClose = () => {
    setShowPinSetup(false);
    // The modal also calls onClose after a successful setup. Only a real
    // dismissal (no PIN saved) counts towards the snooze.
    if (!hasPosPin()) snoozePinPrompt(shop.id);
  };

  return (
    <PosPinSetupModal
      isOpen={showPinSetup}
      onClose={handleClose}
      onSuccess={() => setShowPinSetup(false)}
    />
  );
}