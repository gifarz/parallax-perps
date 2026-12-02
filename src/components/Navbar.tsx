import React, { useState } from "react";
import {
  Wallet,
  List,
  X,
  Drop,
  Lightning,
  CheckCircle,
  SignOut,
  Broadcast,
  Sparkle,
  Copy,
  Check,
  ArrowSquareOut,
} from "@phosphor-icons/react";
import { useWallet } from "../context/WalletContext";
import { RPC_PROVIDER_META, RpcProviderId, SolanaCluster } from "../lib/solana";
import { BrandLogo } from "./BrandLogo";

export type AppView = "overview" | "terminal" | "markets" | "lab" | "create" | "portfolio";

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
}

const NAV_ITEMS: Array<{ id: AppView; label: string; index: string }> = [
  { id: "overview", label: "Overview", index: "01" },
  { id: "terminal", label: "Terminal", index: "02" },
  { id: "markets", label: "Markets", index: "03" },
  { id: "lab", label: "LP & Math", index: "04" },
  { id: "create", label: "Create", index: "05" },
  { id: "portfolio", label: "Portfolio", index: "06" },
];

export function Navbar({ activeView, onNavigate }: NavbarProps) {
  const {
    cluster,
    usdcLabel,
    walletKind,
    publicKey,
    shortAddress,
    solBalance,
    usdcBalance,
    isConnecting,
    faucetLoading,
    faucetMessage,
    rpcProvider,
    rpcApiKey,
    rpcLatencyMs,
    outcomePositions,
    connectBurner,
    connectSolflare,
    connectPhantom,
    disconnect,
    dripFaucet,
    airdropSol,
    setNetworkConfig,
  } = useWallet();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [rpcModalOpen, setRpcModalOpen] = useState(false);
  const [draftCluster, setDraftCluster] = useState<SolanaCluster>(cluster);
  const [draftRpc, setDraftRpc] = useState<RpcProviderId>(rpcProvider);
  const [draftApiKey, setDraftApiKey] = useState(rpcApiKey);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const handleNav = (view: AppView) => {
    onNavigate(view);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSaveNetwork = () => {
    setNetworkConfig(draftCluster, draftRpc, draftApiKey);
    setRpcModalOpen(false);
  };

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:px-4 focus:py-2 focus:bg-white focus:text-black focus:rounded-lg button-sm"
      >
        Skip to content
      </a>

      {/* Floating Capsule Navbar */}
      <header className="fixed top-4 left-0 right-0 z-50 px-4 flex justify-center pointer-events-none">
        <nav
          aria-label="Primary navigation"
          className="pointer-events-auto w-full max-w-[1380px] flex items-center justify-between gap-2 px-4 sm:px-5 py-2 bg-[#181818]/80 backdrop-blur-xl border border-white/[0.12] rounded-2xl"
        >
          {/* Wordmark */}
          <button
            type="button"
            onClick={() => handleNav("overview")}
            className="flex items-center focus-ring rounded-lg px-1 py-0.5 text-left shrink-0"
          >
            <BrandLogo size={28} showWordmark />
          </button>

          {/* Desktop Center Nav */}
          <div className="hidden lg:flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`px-2.5 py-2 rounded-lg title-4 ease-parallax-hover focus-ring flex items-center gap-1.5 whitespace-nowrap ${
                    active
                      ? "bg-[#272727] text-white"
                      : "text-white/60 hover:text-white hover:bg-white/[0.04]"
                  }`}
                >
                  <span className="font-mono text-[11px] text-ice/75">{item.index}</span>
                  <span>{item.label}</span>
                  {item.id === "portfolio" && outcomePositions.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-ice/20 text-ice font-mono text-[10px]">
                      {outcomePositions.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right Telemetry + Wallet Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Cluster + RPC Telemetry Pill */}
            <button
              type="button"
              onClick={() => {
                setDraftCluster(cluster);
                setDraftRpc(rpcProvider);
                setDraftApiKey(rpcApiKey);
                setRpcModalOpen(true);
              }}
              className="hidden sm:flex items-center gap-2 px-3 py-2 rounded-lg bg-[#1F1F1F] border border-white/[0.08] hover:border-ice/40 ease-parallax-hover focus-ring whitespace-nowrap"
              title="Switch Solana Cluster (Devnet / Mainnet) and RPC (Helius / OrbitFlare)"
            >
              <span
                className={`w-2 h-2 rounded-full beacon-dot ${
                  cluster === "mainnet-beta" ? "bg-ice" : "bg-long"
                }`}
              />
              <span className="caption-4 font-mono text-white/85">
                {cluster === "mainnet-beta" ? "MAINNET" : "DEVNET"}
              </span>
              <span className="hidden xl:inline caption-5 font-mono text-white/45">
                {rpcLatencyMs !== null ? `${rpcLatencyMs}ms` : "..."}
              </span>
            </button>

            {/* Wallet Button */}
            {shortAddress ? (
              <button
                type="button"
                onClick={() => setWalletModalOpen(true)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#272727] border border-ice/30 hover:border-ice/60 text-white button-sm ease-parallax-hover active:scale-[0.98] focus-ring whitespace-nowrap"
              >
                <Wallet size={16} weight="duotone" className="text-ice" />
                <span className="font-mono text-xs">{shortAddress}</span>
                <span className="hidden sm:inline font-mono text-xs text-ice">
                  ${usdcBalance.toFixed(0)}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setWalletModalOpen(true)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white text-black hover:bg-white/90 button-sm ease-parallax-hover active:scale-[0.98] focus-ring whitespace-nowrap"
              >
                <Wallet size={16} weight="bold" />
                <span className="hidden sm:inline">Connect wallet</span>
                <span className="sm:hidden">Connect</span>
              </button>
            )}

            {/* Mobile Hamburger Toggle */}
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              className="lg:hidden p-2 rounded-lg bg-[#1F1F1F] border border-white/[0.08] text-white focus-ring ease-parallax-hover"
            >
              <span className="block transition-transform duration-500 ease-parallax">
                {mobileOpen ? <X size={20} weight="bold" /> : <List size={20} weight="bold" />}
              </span>
            </button>
          </div>
        </nav>
      </header>

      {/* Full Height Mobile Menu Panel */}
      <div
        className={`fixed inset-0 z-40 lg:hidden bg-black/95 backdrop-blur-2xl transition-opacity duration-500 ease-parallax ${
          mobileOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="pt-24 px-6 pb-8 h-full flex flex-col justify-between">
          <div className="flex flex-col gap-3">
            {NAV_ITEMS.map((item, idx) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  style={{
                    transitionDelay: mobileOpen ? `${Math.min(idx * 60, 400)}ms` : "0ms",
                    transform: mobileOpen ? "translateY(0)" : "translateY(24px)",
                    opacity: mobileOpen ? 1 : 0,
                  }}
                  className={`flex items-center justify-between px-4 py-3 rounded-xl border transition-all duration-500 ease-parallax text-left ${
                    active
                      ? "bg-[#1F1F1F] border-ice/40 text-white"
                      : "bg-[#181818] border-white/[0.08] text-white/70"
                  }`}
                >
                  <span className="title-2">{item.label}</span>
                  <span className="font-mono caption-4 text-ice">{item.index}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              setDraftCluster(cluster);
              setDraftRpc(rpcProvider);
              setDraftApiKey(rpcApiKey);
              setRpcModalOpen(true);
            }}
            className="w-full px-4 py-3 rounded-xl bg-[#181818] border border-white/[0.08] flex items-center justify-between text-white/80 caption-1"
          >
            <span className="flex items-center gap-2">
              <Broadcast size={18} className="text-ice" />
              {cluster === "mainnet-beta" ? "Mainnet-Beta" : "Devnet"} ·{" "}
              {RPC_PROVIDER_META[rpcProvider].label}
            </span>
            <span className="font-mono text-ice">
              {rpcLatencyMs !== null ? `${rpcLatencyMs}ms` : "Live"}
            </span>
          </button>
        </div>
      </div>

      {/* Wallet Modal */}
      {walletModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Wallet connection"
        >
          <div className="w-full max-w-md bg-[#181818] border border-white/[0.12] rounded-2xl p-6 space-y-6 animate-modal-panel">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="heading-6 text-white">
                  Solana {cluster === "mainnet-beta" ? "Mainnet" : "Devnet"} Wallet
                </h2>
                <p className="caption-2 text-white/55 mt-1">
                  Execute live swaps and liquidity deposits on $PREDICT pm-AMM
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWalletModalOpen(false)}
                className="p-2 rounded-lg bg-[#272727] text-white/70 hover:text-white focus-ring"
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            {shortAddress ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="caption-4 font-mono uppercase text-ice">
                      {walletKind === "burner"
                        ? "Instant Devnet Burner"
                        : walletKind === "solflare"
                          ? "Solflare Connected"
                          : "Phantom Connected"}
                    </span>
                    <span className="caption-4 font-mono text-white/60 flex items-center gap-1.5">
                      <span>{shortAddress}</span>
                      {publicKey && (
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(publicKey.toBase58()).catch(() => {});
                            setCopiedAddr(true);
                            setTimeout(() => setCopiedAddr(false), 1800);
                          }}
                          title="Copy full wallet address"
                          aria-label="Copy full wallet address"
                          className="p-1 rounded bg-[#272727] hover:bg-[#313131] text-ice focus-ring"
                        >
                          {copiedAddr ? <Check size={12} className="text-long" /> : <Copy size={12} />}
                        </button>
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
                    <div>
                      <p className="caption-5 text-white/50">{usdcLabel} Balance</p>
                      <p className="title-2 font-mono text-white">{usdcBalance.toFixed(2)}</p>
                    </div>
                    <div>
                      <p className="caption-5 text-white/50">SOL Balance</p>
                      <p className="title-2 font-mono text-white">{solBalance.toFixed(3)}</p>
                    </div>
                  </div>
                </div>

                {cluster === "devnet" && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={dripFaucet}
                      disabled={faucetLoading}
                      className="w-full px-3 py-2.5 rounded-lg bg-ice text-black hover:bg-ice/90 button-md flex items-center justify-center gap-2 ease-parallax-hover active:scale-[0.98] disabled:opacity-50 focus-ring"
                    >
                      <Drop size={18} weight="fill" />
                      <span>
                        {faucetLoading ? "Requesting Devnet faucet..." : "Claim 1,000 mUSDC + 0.2 SOL"}
                      </span>
                    </button>
                    {solBalance < 0.05 && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={airdropSol}
                          disabled={faucetLoading}
                          className="px-3 py-2 rounded-lg bg-[#272727] border border-ice/30 hover:border-ice text-ice button-xsm flex items-center justify-center gap-1.5 ease-parallax-hover disabled:opacity-50 focus-ring"
                        >
                          <Lightning size={14} weight="fill" />
                          <span>Airdrop 0.5 SOL</span>
                        </button>
                        <a
                          href="https://faucet.solana.com/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-2 rounded-lg bg-[#272727] border border-white/[0.1] hover:border-white/30 text-white/85 button-xsm flex items-center justify-center gap-1.5 ease-parallax-hover focus-ring"
                        >
                          <span>faucet.solana.com</span>
                          <ArrowSquareOut size={13} />
                        </a>
                      </div>
                    )}
                  </div>
                )}

                {faucetMessage && (
                  <p className="caption-2 text-ice bg-[#1F1F1F] border border-ice/25 rounded-lg px-3 py-2">
                    {faucetMessage}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    disconnect();
                    setWalletModalOpen(false);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-[#272727] hover:bg-[#313131] text-white/80 button-sm flex items-center justify-center gap-2 ease-parallax-hover focus-ring"
                >
                  <SignOut size={16} />
                  <span>Disconnect wallet</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={async () => {
                    await connectBurner();
                  }}
                  className="w-full p-4 rounded-xl bg-[#1F1F1F] border border-ice/40 hover:border-ice text-left flex items-center justify-between ease-parallax-hover active:scale-[0.98] focus-ring"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Sparkle size={18} weight="fill" className="text-ice" />
                      <span className="title-3 text-white">Instant Devnet Burner</span>
                    </div>
                    <p className="caption-2 text-white/55">
                      Zero setup. Auto signs Devnet trades + 1 click mUSDC faucet.
                    </p>
                  </div>
                  <span className="caption-3 font-mono text-ice px-2 py-1 rounded bg-ice/10">
                    FASTEST
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={async () => {
                    await connectSolflare();
                    setWalletModalOpen(false);
                  }}
                  className="w-full p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] hover:border-white/25 text-left flex items-center justify-between ease-parallax-hover active:scale-[0.98] focus-ring"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Lightning size={18} weight="fill" className="text-amber-300" />
                      <span className="title-3 text-white">Solflare Wallet</span>
                    </div>
                    <p className="caption-2 text-white/55">
                      Native Solana wallet extension for Devnet and Mainnet
                    </p>
                  </div>
                  <span className="caption-4 font-mono text-white/50">PARTNER</span>
                </button>

                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={async () => {
                    await connectPhantom();
                    setWalletModalOpen(false);
                  }}
                  className="w-full p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] hover:border-white/25 text-left flex items-center justify-between ease-parallax-hover active:scale-[0.98] focus-ring"
                >
                  <div className="space-y-1">
                    <span className="title-3 text-white">Phantom Wallet</span>
                    <p className="caption-2 text-white/55">Standard Solana browser wallet</p>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cluster + Sponsor RPC Configuration Modal */}
      {rpcModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Solana network and RPC configuration"
        >
          <div className="w-full max-w-md bg-[#181818] border border-white/[0.12] rounded-2xl p-6 space-y-5 animate-modal-panel">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="heading-6 text-white">Solana Network & RPC</h2>
                <p className="caption-2 text-white/55 mt-1">
                  Same $PREDICT pm-AMM binary runs live on Devnet & Mainnet-Beta
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRpcModalOpen(false)}
                className="p-2 rounded-lg bg-[#272727] text-white/70 hover:text-white focus-ring"
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            {/* Cluster Switcher */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#1F1F1F] border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setDraftCluster("devnet")}
                className={`py-2 rounded-lg caption-3 font-mono ease-parallax-hover focus-ring ${
                  draftCluster === "devnet"
                    ? "bg-long text-black"
                    : "text-white/60 hover:text-white"
                }`}
              >
                DEVNET (mUSDC)
              </button>
              <button
                type="button"
                onClick={() => setDraftCluster("mainnet-beta")}
                className={`py-2 rounded-lg caption-3 font-mono ease-parallax-hover focus-ring ${
                  draftCluster === "mainnet-beta"
                    ? "bg-ice text-black"
                    : "text-white/60 hover:text-white"
                }`}
              >
                MAINNET (USDC)
              </button>
            </div>

            <div className="space-y-2.5">
              {(["public", "helius", "orbitflare"] as RpcProviderId[]).map((id) => {
                const cfg = RPC_PROVIDER_META[id];
                const selected = draftRpc === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setDraftRpc(id)}
                    className={`w-full p-3.5 rounded-xl border text-left ease-parallax-hover focus-ring ${
                      selected
                        ? "bg-[#272727] border-ice/60"
                        : "bg-[#1F1F1F] border-white/[0.08] hover:border-white/20"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="title-4 text-white flex items-center gap-2">
                        {selected && <CheckCircle size={16} weight="fill" className="text-ice" />}
                        {cfg.label}
                      </span>
                      <span className="caption-5 font-mono text-ice">{cfg.badge}</span>
                    </div>
                    <p className="caption-5 text-white/50 mt-1">{cfg.description}</p>
                  </button>
                );
              })}
            </div>

            {draftRpc !== "public" && (
              <div className="space-y-2">
                <label htmlFor="rpc-api-key" className="caption-4 text-white/75 block">
                  {RPC_PROVIDER_META[draftRpc].label} API Key
                </label>
                <input
                  id="rpc-api-key"
                  type="password"
                  value={draftApiKey}
                  onChange={(e) => setDraftApiKey(e.target.value)}
                  placeholder="Paste API key or leave blank for cluster public RPC"
                  className="w-full px-3 py-2 rounded-lg bg-[#1F1F1F] border border-white/[0.12] text-white body-6 font-mono placeholder:text-white/35 focus-ring"
                />
              </div>
            )}

            <button
              type="button"
              onClick={handleSaveNetwork}
              className="w-full px-3 py-2.5 rounded-lg bg-white text-black hover:bg-white/90 button-md ease-parallax-hover active:scale-[0.98] focus-ring"
            >
              Apply network & RPC
            </button>
          </div>
        </div>
      )}
    </>
  );
}
