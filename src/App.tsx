import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { useState, useEffect } from "react";
import { ThemeProvider, useTheme } from "./context/ThemeContext";
import { ShopAuthProvider, useShopAuth } from "./context/ShopAuthContext";
import { NetworkProvider } from "./context/NetworkContext";
import PosLogin            from "./pages/PosLogin";
import PosDashboard        from "./pages/PosDashboard";
import PosScan             from "./pages/PosScan";
import PosShopInfo         from "./pages/PosShopInfo";
import PosTransactionsPage from "./pages/PosTransactionsPage";
import PosRequests         from "./pages/PosRequests"; //TESTING THE NEW REQUEST PAGE
import BottomNav           from "./components/BottomNav";
import TopNav             from "./components/TopNav";
import ShopSubscriptionGuard from "./components/ShopSubscriptionGuard";
import ShopOnboardingTour  from "./components/ShopOnboardingTour";
import ErrorBoundary       from "./components/ErrorBoundary";
import { PwaUpdatePrompt, PwaInstallBanner, PwaReinstallNudge } from "./components/PwaPrompts";
import PosPinSetupGate from "./components/PosPinSetupGate";
import { useSaleRefresh } from "./lib/useSaleRefresh";
import * as Sentry from "@sentry/react";

const SentryRoutes = Sentry.wrapReactRouterRouting(Routes);


// ── Loading splash ────────────────────────────────────────────
function LoadingScreen() {
  const { theme } = useTheme();
  return (
    <div style={{
      minHeight: "100vh", background: theme.bg.base,
      display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      <div style={{
        width: 32, height: 32,
        border: `3px solid ${theme.border.default}`,
        borderTopColor: theme.accent.cyan,
        borderRadius: "50%",
        animation: "spin 0.8s linear infinite",
      }} />
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}

function PosApp() {
  const { shop, loading, hasAuthSession, isOfflineMode } = useShopAuth();
  const [showTour, setShowTour] = useState(false);

  useSaleRefresh(); // Custom hook to listen for sale and stock change events and refresh queries

  useEffect(() => {
    const handler = () => setShowTour(true);
    window.addEventListener("shop:start-tour", handler);
    return () => window.removeEventListener("shop:start-tour", handler);
  }, []);

  // 1. Auth still hydrating
  if (loading) return <LoadingScreen />;

  // 2. Not logged in — login only
  if (!shop) {
    return (
      <>
        <TopNav />
        <SentryRoutes>
          <Route path="/pos/login" element={<PosLogin />} />
          <Route path="*" element={<Navigate to="/pos/login" replace />} />
        </SentryRoutes>
        <BottomNav />
      </>
    );
  }

  // 3. Waiting for the session check (offline mode may continue)
  if (!hasAuthSession && !isOfflineMode) return <LoadingScreen />;

  // 4. Fully authed
  return (
    <>
      <TopNav />
      <div style={{ paddingTop: 58 }}>
        <ShopSubscriptionGuard>
          <SentryRoutes>
            <Route path="/pos"              element={<PosDashboard />}        />
            <Route path="/pos/scan"         element={<PosScan />}             />
            <Route path="/pos/transactions" element={<PosTransactionsPage />} />
            <Route path="/pos/info"         element={<PosShopInfo />}         />
            <Route path="/pos/requests"     element={<PosRequests />}         />
            <Route path="/pos/login"        element={<Navigate to="/pos" replace />} />
            <Route path="*"                 element={<Navigate to="/pos" replace />} />
          </SentryRoutes>

          {showTour && (
            <ShopOnboardingTour
              shopId={shop.id}
              shopName={shop.name}
              onDone={() => setShowTour(false)}
            />
          )}
        </ShopSubscriptionGuard>
      </div>
      <BottomNav />

      <PosPinSetupGate />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ShopAuthProvider>
          <NetworkProvider>
            <BrowserRouter>
              <PosApp />
            </BrowserRouter>
            <PwaUpdatePrompt />
            <PwaInstallBanner />
            <PwaReinstallNudge />
          </NetworkProvider>
        </ShopAuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}