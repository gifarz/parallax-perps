import React, { useEffect, useState } from "react";
import { WalletProvider } from "./context/WalletContext";
import { Navbar, AppView } from "./components/Navbar";
import { LandingPage } from "./components/LandingPage";
import { TradeTerminal } from "./components/TradeTerminal";
import { MarketsView } from "./components/MarketsView";
import { LpMathLab } from "./components/LpMathLab";
import { CreateMarketView, CreateMarketPreset } from "./components/CreateMarketView";
import { PortfolioView } from "./components/PortfolioView";
import { StatsView } from "./components/StatsView";

function AppShell() {
  const [activeView, setActiveView] = useState<AppView>("overview");
  const [deepLinkMarketPda, setDeepLinkMarketPda] = useState<string | null>(null);
  const [createPreset, setCreatePreset] = useState<CreateMarketPreset | null>(null);

  // Support deep-linked URLs: ?view=terminal&market=<pda>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const market = params.get("market");
    const view = params.get("view") as AppView | null;
    if (market) {
      setDeepLinkMarketPda(market);
      setActiveView(view ?? "terminal");
    } else if (
      view &&
      ["overview", "terminal", "markets", "lab", "create", "portfolio", "stats"].includes(view)
    ) {
      setActiveView(view);
    }
  }, []);

  const handleHedgeMarket = (pda: string) => {
    setDeepLinkMarketPda(pda);
    setActiveView("terminal");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleCreateMatchingPool = (preset: CreateMarketPreset) => {
    setCreatePreset(preset);
    setActiveView("create");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="min-h-screen bg-void text-white">
      <Navbar activeView={activeView} onNavigate={setActiveView} />
      <main id="main-content">
        <div key={activeView} className="animate-view-enter">
          {activeView === "overview" && <LandingPage onNavigate={setActiveView} />}
          {activeView === "terminal" && (
            <TradeTerminal
              initialMarketPda={deepLinkMarketPda}
              onCreateMatchingPool={handleCreateMatchingPool}
            />
          )}
          {activeView === "markets" && <MarketsView onHedgeMarket={handleHedgeMarket} />}
          {activeView === "lab" && <LpMathLab />}
          {activeView === "create" && <CreateMarketView initialPreset={createPreset} />}
          {activeView === "portfolio" && <PortfolioView />}
          {activeView === "stats" && <StatsView />}
        </div>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <WalletProvider>
      <AppShell />
    </WalletProvider>
  );
}
