import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  MagnifyingGlass,
  ArrowsClockwise,
  ArrowsLeftRight,
  Clock,
  CheckCircle,
  WarningCircle,
  ArrowSquareOut,
  X,
  Copy,
  Check,
  ShieldCheck,
} from "@phosphor-icons/react";
import { useWallet } from "../context/WalletContext";
import { executeOnChainSwap, formatSolanaError, getExplorerUrl, LivePmAmmMarket } from "../lib/solana";
import { quotePmAmmSwap, SwapDirection } from "../lib/pmAmmMath";

function formatUsdCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatRemaining(endTs: number): string {
  const diff = endTs - Math.floor(Date.now() / 1000);
  if (diff <= 0) return "Expired";
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

interface MarketsViewProps {
  onHedgeMarket?: (marketPda: string) => void;
}

export function MarketsView({ onHedgeMarket }: MarketsViewProps) {
  const {
    cluster,
    usdcLabel,
    markets,
    marketsLoading,
    onChainMarketCount,
    marketsError,
    refreshMarkets,
    refreshBalances,
    refreshOutcomePositions,
    signer,
    connection,
    solBalance,
    usdcBalance,
    connectBurner,
  } = useWallet();

  const [query, setQuery] = useState("");
  const [filterCat, setFilterCat] = useState<string>("All");
  const [selectedMarket, setSelectedMarket] = useState<LivePmAmmMarket | null>(null);
  const [direction, setDirection] = useState<SwapDirection>("usdcToYes");
  const [amountIn, setAmountIn] = useState(25);
  const [swapping, setSwapping] = useState(false);
  const [copiedPda, setCopiedPda] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; msg: string; sig?: string } | null>(null);

  const filtered = useMemo(() => {
    return markets.filter((m) => {
      if (filterCat !== "All" && m.category !== filterCat) return false;
      if (query.trim() && !m.name.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
  }, [markets, filterCat, query]);

  const quote = useMemo(() => {
    if (!selectedMarket) return null;
    return quotePmAmmSwap(
      selectedMarket.reserveYes,
      selectedMarket.reserveNo,
      selectedMarket.lEff,
      direction,
      amountIn
    );
  }, [selectedMarket, direction, amountIn]);

  const handleSwap = async () => {
    if (!selectedMarket || !quote) return;
    setStatus(null);
    if (!signer) {
      await connectBurner();
      setStatus({ ok: false, msg: "Instant Devnet Burner connected. Claim mUSDC in Wallet modal, then swap." });
      return;
    }
    if (!selectedMarket.isOnChain) {
      setStatus({ ok: false, msg: "This pool is not available on-chain. Refresh markets and try again." });
      return;
    }
    if (solBalance < 0.005) {
      setStatus({
        ok: false,
        msg: "Your wallet has 0 SOL for gas fees. Open the Wallet modal in the top bar and click 'Airdrop 1 Devnet SOL' or 'Claim 1,000 mUSDC + 0.2 SOL' first.",
      });
      return;
    }
    setSwapping(true);
    try {
      const sig = await executeOnChainSwap({
        connection,
        wallet: signer,
        cluster,
        marketPda: selectedMarket.pda,
        direction,
        amountInHuman: amountIn,
        expectedOutHuman: quote.amountOut,
      });
      setStatus({ ok: true, msg: `Swap confirmed on Solana ${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"}.`, sig });
      await Promise.all([refreshBalances(), refreshMarkets(), refreshOutcomePositions()]);
    } catch (err) {
      setStatus({
        ok: false,
        msg: formatSolanaError(err, usdcLabel),
      });
    } finally {
      setSwapping(false);
    }
  };

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="caption-4 font-mono text-ice uppercase tracking-[0.16em]">
            Live $PREDICT pm-AMM Registry
          </p>
          <h1 className="heading-3 text-white">On-chain prediction pools</h1>
          <p className="body-6 text-white/60">
            Reserves rescaled in real time via L_eff(t) = L_0 * sqrt(T - t).{" "}
            {onChainMarketCount > 0
              ? `Loaded ${onChainMarketCount} live ${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"} pools from program GV1F…N16y.`
              : marketsLoading
                ? "Reading pools from the chain…"
                : `No live pools found on ${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"}. Create one in 05 Create.`}
          </p>
          {marketsError && (
            <p className="caption-3 text-amber-300">
              RPC read failed ({marketsError.slice(0, 120)}). Showing the last good snapshot. Try another RPC in the
              network menu.
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={refreshMarkets}
          className="px-4 py-2 rounded-lg bg-[#272727] hover:bg-[#313131] text-white button-sm inline-flex items-center gap-2 self-start sm:self-auto focus-ring"
        >
          <ArrowsClockwise size={16} className={marketsLoading ? "animate-spin text-ice" : ""} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Search & Filter Row */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <MagnifyingGlass
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/45"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search live Devnet prediction markets..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#181818] border border-white/[0.1] text-white body-6 placeholder:text-white/40 focus-ring"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {["All", "Solana", "Macro", "Crypto", "Protocol"].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilterCat(cat)}
              className={`px-3.5 py-2.5 rounded-xl caption-3 ease-parallax-hover focus-ring whitespace-nowrap ${
                filterCat === cat
                  ? "bg-white text-black"
                  : "bg-[#181818] border border-white/[0.08] text-white/65 hover:text-white"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Markets Grid */}
      {marketsLoading && markets.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-56 rounded-2xl bg-[#181818] border border-white/[0.08] animate-pulse"
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.slice(0, 24).map((m, idx) => (
            <article
              key={m.pda}
              style={{ animationDelay: `${Math.min(idx * 30, 360)}ms` }}
              className="p-5 rounded-2xl bg-[#181818] border border-white/[0.08] hover:border-ice/40 card-lift animate-fade-rise flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="caption-5 font-mono px-2 py-0.5 rounded bg-[#272727] text-ice">
                    {m.category.toUpperCase()}
                  </span>
                  <span className="caption-5 font-mono text-white/50 inline-flex items-center gap-1">
                    <Clock size={12} />
                    {m.resolved ? `Resolved: ${m.outcome?.toUpperCase()}` : formatRemaining(m.endTs)}
                  </span>
                </div>

                <h2 className="title-3 text-white line-clamp-2">{m.name}</h2>

                {/* Probability Bar */}
                <div className="space-y-1.5">
                  <div className="flex justify-between caption-3 font-mono">
                    <span className="text-long">YES {(m.yesPrice * 100).toFixed(1)}%</span>
                    <span className="text-short">NO {(m.noPrice * 100).toFixed(1)}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#272727] overflow-hidden flex">
                    <div
                      className="bg-long h-full transition-all duration-500 ease-parallax"
                      style={{ width: `${Math.max(4, Math.min(96, m.yesPrice * 100))}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.06] space-y-3">
                <div className="flex items-center justify-between font-mono">
                  <span className="caption-5 text-white/45">POOL VALUE V(P)</span>
                  <span className="caption-1 text-white">{formatUsdCompact(m.poolValueUsdc)}</span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const url = new URL(window.location.href);
                      url.searchParams.set("view", "terminal");
                      url.searchParams.set("market", m.pda);
                      await navigator.clipboard.writeText(url.toString()).catch(() => {});
                      setCopiedPda(m.pda);
                      setTimeout(() => setCopiedPda(null), 1800);
                    }}
                    title="Copy direct market link"
                    aria-label="Copy direct market link"
                    className="p-2 rounded-lg bg-[#272727] hover:bg-[#313131] text-white/70 hover:text-ice ease-parallax-hover shrink-0 focus-ring"
                  >
                    {copiedPda === m.pda ? <Check size={14} className="text-long" /> : <Copy size={14} />}
                  </button>
                  {onHedgeMarket && !m.resolved && (
                    <button
                      type="button"
                      onClick={() => onHedgeMarket(m.pda)}
                      title="Use as Perp Event Hedge in Terminal"
                      className="flex-1 px-2.5 py-2 rounded-lg bg-[#272727] hover:bg-ice hover:text-black text-ice button-xsm inline-flex items-center justify-center gap-1 ease-parallax-hover whitespace-nowrap focus-ring"
                    >
                      <ShieldCheck size={14} />
                      <span>Hedge</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={m.resolved}
                    onClick={() => {
                      setSelectedMarket(m);
                      setStatus(null);
                    }}
                    className="flex-1 px-3 py-2 rounded-lg bg-[#272727] hover:bg-white hover:text-black text-white button-sm inline-flex items-center justify-center gap-1.5 ease-parallax-hover whitespace-nowrap disabled:opacity-40 focus-ring"
                  >
                    <ArrowsLeftRight size={14} weight="bold" />
                    <span>{m.resolved ? "Settled" : "Trade"}</span>
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Quick Swap Modal (Portaled to document.body so it always centers in viewport) */}
      {selectedMarket &&
        quote &&
        createPortal(
          <div
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Swap outcome tokens"
          >
          <div className="w-full max-w-md bg-[#181818] border border-white/[0.12] rounded-2xl p-6 space-y-5 animate-modal-panel">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="caption-5 font-mono text-ice">
                  $PREDICT pm-AMM · {cluster === "mainnet-beta" ? "LIVE MAINNET" : "LIVE DEVNET"}
                </span>
                <h2 className="title-2 text-white mt-1">{selectedMarket.name}</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMarket(null)}
                className="p-2 rounded-lg bg-[#272727] text-white/70 hover:text-white focus-ring"
                aria-label="Close swap modal"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: "usdcToYes", label: "Buy YES (USDC)" },
                  { id: "usdcToNo", label: "Buy NO (USDC)" },
                  { id: "yesToUsdc", label: "Sell YES → USDC" },
                  { id: "noToUsdc", label: "Sell NO → USDC" },
                ] as Array<{ id: SwapDirection; label: string }>
              ).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDirection(d.id)}
                  className={`py-2 px-3 rounded-lg caption-3 border ease-parallax-hover focus-ring ${
                    direction === d.id
                      ? "bg-[#272727] border-ice text-white"
                      : "bg-[#1F1F1F] border-white/[0.08] text-white/60"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between caption-4">
                <label htmlFor="quick-swap-amount" className="text-white/65">
                  Amount In
                </label>
                <span className="font-mono text-white/50">Bal: {usdcBalance.toFixed(2)} mUSDC</span>
              </div>
              <input
                id="quick-swap-amount"
                type="number"
                min={1}
                value={amountIn}
                onChange={(e) => setAmountIn(Math.max(0.1, Number(e.target.value) || 0))}
                className="w-full px-3 py-2.5 rounded-lg bg-[#1F1F1F] border border-white/[0.12] text-white font-mono title-3 focus-ring"
              />
            </div>

            <div className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] space-y-2 caption-2 font-mono">
              <div className="flex justify-between">
                <span className="text-white/55">Estimated Output</span>
                <span className="text-long">{quote.amountOut.toFixed(3)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">New YES Probability</span>
                <span className="text-white">{(quote.spotPriceAfter * 100).toFixed(2)}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">Fee (200 bps USDC leg)</span>
                <span className="text-white/80">${quote.feeUsdc.toFixed(2)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={swapping}
              onClick={handleSwap}
              className={`w-full py-3 rounded-xl bg-white text-black hover:bg-ice button-md ease-parallax-hover active:scale-[0.98] disabled:opacity-75 focus-ring ${
                swapping ? "animate-tx-shimmer" : ""
              }`}
            >
              {swapping ? "Confirming swap on Solana Devnet..." : "Execute on-chain swap"}
            </button>

            {status && (
              <div
                className={`p-3 rounded-xl border caption-2 flex items-start gap-2 ${
                  status.ok
                    ? "bg-long/10 border-long/35 text-long"
                    : "bg-short/10 border-short/35 text-short"
                }`}
              >
                {status.ok ? <CheckCircle size={16} className="shrink-0 mt-0.5" /> : <WarningCircle size={16} className="shrink-0 mt-0.5" />}
                <div>
                  <p>{status.msg}</p>
                  {status.sig && (
                    <a
                      href={getExplorerUrl("tx", status.sig, cluster)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline text-white font-mono mt-1"
                    >
                      <span>View Explorer</span>
                      <ArrowSquareOut size={12} />
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
          </div>,
          document.body
        )}
    </div>
  );
}
