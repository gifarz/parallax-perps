import React, { useMemo, useState, useEffect } from "react";
import {
  ShieldCheck,
  TrendUp,
  TrendDown,
  ArrowsClockwise,
  ArrowSquareOut,
  CheckCircle,
  WarningCircle,
  Drop,
  Lightning,
  ShareNetwork,
  Copy,
  Check,
} from "@phosphor-icons/react";
import { useWallet } from "../context/WalletContext";
import { computeEventHedgePlan } from "../lib/pmAmmMath";
import {
  executeOnChainSwap,
  fetchRecentProgramActivity,
  formatSolanaError,
  getExplorerUrl,
  LivePmAmmMarket,
  ProgramActivityItem,
} from "../lib/solana";
import { PERP_MARKETS, fetchPhoenixMarkets, LivePhoenixMarket } from "../lib/phoenix";
import {
  executeAddPerpMargin,
  executeAtomicPerpAndHedge,
  executeClosePerpPosition,
  OnChainPerpPosition,
  PARALLAX_PERPS_PROGRAM_ID,
} from "../lib/parallaxPerps";

import { CreateMarketPreset } from "./CreateMarketView";

interface TradeTerminalProps {
  initialMarketPda?: string | null;
  onCreateMatchingPool?: (preset: CreateMarketPreset) => void;
}

export function TradeTerminal({ initialMarketPda, onCreateMatchingPool }: TradeTerminalProps) {
  const {
    cluster,
    usdcLabel,
    signer,
    shortAddress,
    solBalance,
    usdcBalance,
    connection,
    markets,
    marketsLoading,
    vaultState,
    perpPositions,
    perpPositionsLoading,
    connectBurner,
    dripFaucet,
    airdropSol,
    faucetLoading,
    refreshBalances,
    refreshMarkets,
    refreshOutcomePositions,
    refreshPerpState,
  } = useWallet();

  const [selectedAssetIdx, setSelectedAssetIdx] = useState(0);
  const [phoenixMarkets, setPhoenixMarkets] = useState<Record<string, LivePhoenixMarket>>({});
  const [perpSide, setPerpSide] = useState<"long" | "short">("long");
  const [marginUsdc, setMarginUsdc] = useState(100);
  const [leverage, setLeverage] = useState(10);
  const [adverseShockPct, setAdverseShockPct] = useState(12);
  const [adverseEventOutcome, setAdverseEventOutcome] = useState<"yes" | "no">("no");
  const [selectedMarketPda, setSelectedMarketPda] = useState<string>(initialMarketPda ?? "");
  const [customHedgeUsdc, setCustomHedgeUsdc] = useState<number | null>(null);
  const [execMode, setExecMode] = useState<"atomic" | "hedge-only">("atomic");

  const [executing, setExecuting] = useState(false);
  const [busyPosPda, setBusyPosPda] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [txStatus, setTxStatus] = useState<{ type: "ok" | "err"; message: string; sig?: string } | null>(null);
  const [activityTape, setActivityTape] = useState<ProgramActivityItem[]>([]);

  useEffect(() => {
    if (initialMarketPda) setSelectedMarketPda(initialMarketPda);
  }, [initialMarketPda]);

  // Live Phoenix Perps CLOB Orderbook & Market Polling (every 6s with overlap guard)
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const data = await fetchPhoenixMarkets();
        if (!active) return;
        setPhoenixMarkets((prev) => {
          const next = { ...prev };
          for (const [sym, m] of Object.entries(data)) {
            if (m.isLive || !next[sym]) next[sym] = m;
            else next[sym] = { ...next[sym], isLive: false };
          }
          return next;
        });
      } finally {
        inFlight = false;
      }
    };
    poll();
    const id = window.setInterval(poll, 6000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  // Poll Live On-Chain $PREDICT pm-AMM Program Activity Tape (every 12s)
  useEffect(() => {
    let active = true;
    const pollTape = async () => {
      const items = await fetchRecentProgramActivity(connection, 6);
      if (active && items.length > 0) setActivityTape(items);
    };
    pollTape();
    const id = window.setInterval(pollTape, 12000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [connection]);

  const asset = PERP_MARKETS[selectedAssetIdx];
  const phx = phoenixMarkets[asset.symbol];
  const priceReady = typeof phx?.mid === "number" && phx.mid > 0;
  // Math needs a positive number; while loading the UI shows "—" and execution waits for a live quote.
  const livePrice = priceReady ? (phx!.mid as number) : 1;
  const isPhoenixLive = Boolean(phx?.isLive);
  const priceDecimals = livePrice < 10 ? 4 : 2;
  const fmtPrice = (v: number) =>
    priceReady ? `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: priceDecimals })}` : "—";
  const fmtCompactUsd = (v: number | null | undefined) => {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
    if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
    return `$${v.toFixed(0)}`;
  };

  const activeMarkets = useMemo(() => {
    const nowSecs = Math.floor(Date.now() / 1000);
    return markets.filter((m) => !m.resolved && m.endTs > nowSecs + 30 && m.lEff > 0);
  }, [markets]);

  const selectedMarket: LivePmAmmMarket | undefined = useMemo(() => {
    if (selectedMarketPda) {
      const found = activeMarkets.find((m) => m.pda === selectedMarketPda);
      if (found) return found;
    }
    return activeMarkets[0] ?? markets[0];
  }, [activeMarkets, markets, selectedMarketPda]);

  const hedgePlan = useMemo(() => {
    const m = selectedMarket;
    const plan = computeEventHedgePlan({
      perpSide,
      entryPrice: livePrice,
      marginUsdc,
      leverage,
      adverseShockPct,
      adverseEventOutcome,
      poolX: m ? m.reserveYes : 2500,
      poolY: m ? m.reserveNo : 2500,
      poolLEff: m ? m.lEff : 6000,
    });
    if (customHedgeUsdc !== null && customHedgeUsdc > 0 && m) {
      const ratio = customHedgeUsdc / Math.max(plan.recommendedHedgeUsdc, 1);
      const tokens = plan.expectedOutcomeTokens * ratio;
      const net = plan.unhedgedShockPnl + tokens - customHedgeUsdc;
      return {
        ...plan,
        recommendedHedgeUsdc: customHedgeUsdc,
        expectedOutcomeTokens: tokens,
        expectedPayoutOnAdverse: tokens,
        netHedgedShockPnl: net,
      };
    }
    return plan;
  }, [
    selectedMarket,
    perpSide,
    livePrice,
    marginUsdc,
    leverage,
    adverseShockPct,
    adverseEventOutcome,
    customHedgeUsdc,
  ]);

  const chartData = useMemo(() => {
    const steps = 45;
    const minPct = -22;
    const maxPct = 22;
    const pts: Array<{ pct: number; unhedged: number; hedged: number }> = [];
    for (let i = 0; i < steps; i++) {
      const pct = minPct + ((maxPct - minPct) * i) / (steps - 1);
      const frac = pct / 100;
      const rawPerp = perpSide === "long" ? hedgePlan.perpNotional * frac : -hedgePlan.perpNotional * frac;
      const unhedged = Math.max(rawPerp, -marginUsdc);
      const isAdverseEvent =
        perpSide === "long" ? pct <= -adverseShockPct * 0.65 : pct >= adverseShockPct * 0.65;
      const hedgePayoff = isAdverseEvent
        ? hedgePlan.expectedPayoutOnAdverse - hedgePlan.recommendedHedgeUsdc
        : -hedgePlan.recommendedHedgeUsdc;

      pts.push({ pct, unhedged, hedged: unhedged + hedgePayoff });
    }
    return pts;
  }, [hedgePlan, marginUsdc, perpSide, adverseShockPct]);

  const maxAbsY = useMemo(() => {
    let m = marginUsdc;
    for (const p of chartData) {
      m = Math.max(m, Math.abs(p.unhedged), Math.abs(p.hedged));
    }
    return Math.max(m, 200);
  }, [chartData, marginUsdc]);

  const toSvgX = (pct: number) => 44 + ((pct + 22) / 44) * 512;
  const toSvgY = (val: number) => 118 - (val / maxAbsY) * 96;

  const unhedgedPath = chartData
    .map((p, i) => `${i === 0 ? "M" : "L"} ${toSvgX(p.pct).toFixed(1)} ${toSvgY(p.unhedged).toFixed(1)}`)
    .join(" ");
  const hedgedPath = chartData
    .map((p, i) => `${i === 0 ? "M" : "L"} ${toSvgX(p.pct).toFixed(1)} ${toSvgY(p.hedged).toFixed(1)}`)
    .join(" ");

  const buildShareUrl = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("view", "terminal");
    if (selectedMarket?.pda) url.searchParams.set("market", selectedMarket.pda);
    return url.toString();
  };

  const handleCopyHedgeLink = async () => {
    try {
      await navigator.clipboard.writeText(buildShareUrl());
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleShareOnX = () => {
    const text = `Hedging my ${leverage}x ${perpSide.toUpperCase()} ${asset.symbol} on Parallax using a live @Predict_PM_AMM pool: "${selectedMarket?.name ?? "Catalyst Market"}" — surviving a ${adverseShockPct}% catalyst shock on Solana.`;
    const shareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(buildShareUrl())}`;
    window.open(shareUrl, "_blank", "noopener,noreferrer");
  };

  const atomicAvailable = cluster === "devnet" && Boolean(vaultState?.initialized);
  const effectiveMode = atomicAvailable ? execMode : "hedge-only";
  const openPerpPositions = useMemo(
    () => perpPositions.filter((p) => p.status === "open"),
    [perpPositions]
  );
  const marketNameByPda = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of markets) map.set(m.pda, m.name);
    return map;
  }, [markets]);

  const handleExecuteHedgedTrade = async () => {
    setTxStatus(null);
    if (!signer) {
      await connectBurner();
      setTxStatus({
        type: "err",
        message: "Instant Devnet Burner connected. Claim Devnet mUSDC below, then click Execute again.",
      });
      return;
    }
    if (!selectedMarket || !selectedMarket.isOnChain) {
      setTxStatus({ type: "err", message: "No live on-chain pm-AMM pool selected. Refresh pools or create one in 05 Create." });
      return;
    }
    if (!priceReady) {
      setTxStatus({ type: "err", message: "Waiting for the live Phoenix Perps quote. Try again in a few seconds." });
      return;
    }

    setExecuting(true);
    try {
      if (solBalance < 0.008) {
        throw new Error(
          "Your wallet needs at least 0.01 SOL for gas & account rent. Click 'Drip 1,000 mUSDC' or 'Airdrop 1 SOL Gas' below, then execute again."
        );
      }

      const hedgeStake = customHedgeUsdc ?? hedgePlan.recommendedHedgeUsdc;

      if (effectiveMode === "atomic") {
        const totalNeeded = marginUsdc + hedgeStake;
        if (usdcBalance < totalNeeded) {
          throw new Error(
            `Need $${totalNeeded.toFixed(2)} ${usdcLabel} ($${marginUsdc} perp margin + $${hedgeStake.toFixed(2)} pm-AMM hedge). Balance: $${usdcBalance.toFixed(2)}. Lower margin or drip from faucet.`
          );
        }
        const res = await executeAtomicPerpAndHedge({
          connection,
          wallet: signer,
          cluster,
          marketIndex: selectedAssetIdx,
          isLong: perpSide === "long",
          marginUsdcHuman: marginUsdc,
          leverage,
          entryPriceUsd: livePrice,
          hedgeMarketPda: selectedMarket.pda,
          hedgeDirection: hedgePlan.hedgeDirection,
          hedgeStakeUsdcHuman: hedgeStake,
          expectedOutHuman: hedgePlan.expectedOutcomeTokens,
        });
        setTxStatus({
          type: "ok",
          message: `Atomic tx confirmed: opened on-chain ${asset.symbol} #${res.positionId} + swapped $${hedgeStake.toFixed(2)} into $PREDICT pm-AMM in 1 Solana transaction.`,
          sig: res.signature,
        });
        await Promise.all([refreshBalances(), refreshMarkets(), refreshOutcomePositions(), refreshPerpState()]);
      } else {
        if (usdcBalance < 1) {
          throw new Error(`Insufficient ${usdcLabel}. Claim from the faucet or fund your wallet first.`);
        }
        const safeAmount = Math.min(hedgeStake, usdcBalance - 0.5);
        const sig = await executeOnChainSwap({
          connection,
          wallet: signer,
          cluster,
          marketPda: selectedMarket.pda,
          direction: hedgePlan.hedgeDirection,
          amountInHuman: safeAmount,
          expectedOutHuman:
            hedgePlan.expectedOutcomeTokens * (safeAmount / Math.max(hedgePlan.recommendedHedgeUsdc, 1)),
        });
        setTxStatus({
          type: "ok",
          message: `pm-AMM hedge swap confirmed on Solana ${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"}.`,
          sig,
        });
        await Promise.all([refreshBalances(), refreshMarkets(), refreshOutcomePositions()]);
      }
    } catch (err) {
      setTxStatus({
        type: "err",
        message: formatSolanaError(err, usdcLabel),
      });
    } finally {
      setExecuting(false);
    }
  };

  const handleClosePerp = async (pos: OnChainPerpPosition) => {
    if (!signer) return;
    const mark = phoenixMarkets[pos.symbol]?.mid ?? pos.entryPrice;
    setBusyPosPda(pos.pda);
    setTxStatus(null);
    try {
      const sig = await executeClosePerpPosition({
        connection,
        wallet: signer,
        positionPda: pos.pda,
        exitPriceUsd: mark,
      });
      setTxStatus({
        type: "ok",
        message: `Closed on-chain ${pos.symbol} #${pos.positionId} at $${mark.toFixed(mark < 10 ? 4 : 2)} and settled ${usdcLabel} from vault.`,
        sig,
      });
      await Promise.all([refreshBalances(), refreshPerpState()]);
    } catch (err) {
      setTxStatus({ type: "err", message: formatSolanaError(err, usdcLabel) });
    } finally {
      setBusyPosPda(null);
    }
  };

  const handleDefendMargin = async (pos: OnChainPerpPosition) => {
    if (!signer) return;
    const topUp = Math.min(25, Math.max(1, Math.floor(usdcBalance)));
    if (usdcBalance < 1) {
      setTxStatus({ type: "err", message: `Need at least 1 ${usdcLabel} to add margin.` });
      return;
    }
    setBusyPosPda(pos.pda);
    setTxStatus(null);
    try {
      const sig = await executeAddPerpMargin({
        connection,
        wallet: signer,
        positionPda: pos.pda,
        amountUsdcHuman: topUp,
      });
      setTxStatus({
        type: "ok",
        message: `Added +$${topUp} ${usdcLabel} margin to ${pos.symbol} #${pos.positionId} — on-chain liquidation price updated.`,
        sig,
      });
      await Promise.all([refreshBalances(), refreshPerpState()]);
    } catch (err) {
      setTxStatus({ type: "err", message: formatSolanaError(err, usdcLabel) });
    } finally {
      setBusyPosPda(null);
    }
  };

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1380px] mx-auto space-y-6">
      {/* Top Perp Market Selector Strip (Live Phoenix Perps CLOB) */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-[#181818] border border-white/[0.08]">
        <div className="flex flex-wrap items-center gap-2">
          {PERP_MARKETS.map((a, idx) => {
            const active = idx === selectedAssetIdx;
            const mid = phoenixMarkets[a.symbol]?.mid;
            return (
              <button
                key={a.symbol}
                type="button"
                onClick={() => setSelectedAssetIdx(idx)}
                className={`px-3 py-2 rounded-lg border text-left ease-parallax-hover focus-ring ${
                  active
                    ? "bg-[#272727] border-ice/50 text-white"
                    : "bg-[#1F1F1F] border-white/[0.06] text-white/60 hover:text-white"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="title-4 font-mono">{a.symbol}</span>
                  <span className="caption-5 font-mono text-ice">
                    {mid ? `$${mid.toLocaleString(undefined, { maximumFractionDigits: mid < 10 ? 4 : 2 })}` : "—"}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-5 font-mono">
          <div>
            <p className="caption-5 text-white/45 flex items-center gap-1.5">
              <span>PHOENIX MID</span>
              <span
                className={`w-1.5 h-1.5 rounded-full ${isPhoenixLive ? "bg-long" : "bg-amber-300"}`}
              />
            </p>
            <p className="title-2 text-white">{priceReady ? fmtPrice(livePrice) : "Loading…"}</p>
          </div>
          <div>
            <p className="caption-5 text-white/45">CLOB SPREAD</p>
            <p className="title-4 text-ice">
              {phx?.spreadBps !== null && phx?.spreadBps !== undefined ? `${phx.spreadBps.toFixed(1)} bps` : "—"}
            </p>
          </div>
          <div>
            <p className="caption-5 text-white/45">OPEN INTEREST</p>
            <p className="title-4 text-white">{fmtCompactUsd(phx?.openInterestUsd)}</p>
          </div>
          <div>
            <p className="caption-5 text-white/45">SOLANA SLOT</p>
            <p className={`title-4 ${isPhoenixLive ? "text-long" : "text-amber-300"}`}>
              {phx?.slot ? phx.slot.toLocaleString() : "offline"}
            </p>
          </div>
          <button
            type="button"
            onClick={refreshMarkets}
            className="p-2 rounded-lg bg-[#272727] hover:bg-[#313131] text-white/80 focus-ring"
            title="Refresh live pools"
            aria-label="Refresh live pools"
          >
            <ArrowsClockwise size={18} className={marketsLoading ? "animate-spin text-ice" : ""} />
          </button>
        </div>
      </div>

      {/* Main 12-Col Terminal Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 Cols: Payoff Curve + Live On-Chain Tape + Active Positions */}
        <div className="lg:col-span-7 space-y-6">
          {/* Interactive Payoff & Liquidation Protection Visualizer */}
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="caption-4 font-mono text-ice uppercase">Event Hedged Payoff Diagram</p>
                <h2 className="heading-6 text-white mt-0.5">
                  Unhedged Perp vs. $PREDICT pm-AMM Protected PnL
                </h2>
              </div>
              <div className="flex items-center gap-4 caption-4 font-mono">
                <span className="flex items-center gap-1.5 text-ice">
                  <span className="w-3 h-0.5 bg-ice inline-block" />
                  Hedged PnL
                </span>
                <span className="flex items-center gap-1.5 text-white/50">
                  <span className="w-3 h-0.5 bg-white/40 inline-block" />
                  Unhedged
                </span>
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <svg viewBox="0 0 580 240" className="w-full h-auto min-w-[320px]">
                <line x1="44" y1="22" x2="556" y2="22" stroke="rgba(255,255,255,0.06)" />
                <line x1="44" y1="118" x2="556" y2="118" stroke="rgba(255,255,255,0.18)" strokeDasharray="3 3" />
                <line x1="44" y1="214" x2="556" y2="214" stroke="rgba(255,255,255,0.06)" />
                <line x1={toSvgX(0)} y1="18" x2={toSvgX(0)} y2="218" stroke="rgba(255,255,255,0.12)" />

                {(() => {
                  const shockX = toSvgX(perpSide === "long" ? -adverseShockPct : adverseShockPct);
                  return (
                    <g>
                      <line
                        x1={shockX}
                        y1="18"
                        x2={shockX}
                        y2="218"
                        stroke="#F03B2A"
                        strokeOpacity="0.55"
                        strokeDasharray="4 4"
                      />
                      <text
                        x={shockX}
                        y="14"
                        textAnchor="middle"
                        fill="#F03B2A"
                        fontSize="10"
                        fontFamily="Geist Mono, monospace"
                      >
                        SHOCK {perpSide === "long" ? `-${adverseShockPct}%` : `+${adverseShockPct}%`}
                      </text>
                    </g>
                  );
                })()}

                <path
                  d={unhedgedPath}
                  fill="none"
                  stroke="rgba(255,255,255,0.4)"
                  strokeWidth="1.75"
                  strokeDasharray="5 4"
                />
                <path d={hedgedPath} fill="none" stroke="#AFDDFF" strokeWidth="2.5" className="animate-svg-draw" />

                <text x="44" y="234" fill="rgba(255,255,255,0.45)" fontSize="10" fontFamily="Geist Mono">
                  -22%
                </text>
                <text x={toSvgX(0)} y="234" textAnchor="middle" fill="rgba(255,255,255,0.6)" fontSize="10" fontFamily="Geist Mono">
                  0% (Entry)
                </text>
                <text x="556" y="234" textAnchor="end" fill="rgba(255,255,255,0.45)" fontSize="10" fontFamily="Geist Mono">
                  +22%
                </text>
                <text x="38" y="121" textAnchor="end" fill="rgba(255,255,255,0.5)" fontSize="10" fontFamily="Geist Mono">
                  $0
                </text>
                <text x="38" y="26" textAnchor="end" fill="#45B558" fontSize="10" fontFamily="Geist Mono">
                  +${maxAbsY.toFixed(0)}
                </text>
                <text x="38" y="216" textAnchor="end" fill="#F03B2A" fontSize="10" fontFamily="Geist Mono">
                  -${maxAbsY.toFixed(0)}
                </text>
              </svg>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06]">
                <p className="caption-5 font-mono text-white/45">PERP NOTIONAL</p>
                <p className="title-3 font-mono text-white mt-0.5">
                  ${hedgePlan.perpNotional.toLocaleString()}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06]">
                <p className="caption-5 font-mono text-white/45">LIQ PRICE</p>
                <p className="title-3 font-mono text-short mt-0.5">
                  {fmtPrice(hedgePlan.liquidationPrice)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06]">
                <p className="caption-5 font-mono text-white/45">UNHEDGED SHOCK</p>
                <p className="title-3 font-mono text-short mt-0.5">
                  -${Math.abs(hedgePlan.unhedgedShockPnl).toFixed(2)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#1F1F1F] border border-ice/30">
                <p className="caption-5 font-mono text-ice">HEDGED SHOCK</p>
                <p className="title-3 font-mono text-long mt-0.5">
                  {hedgePlan.netHedgedShockPnl >= 0 ? "+" : "-"}$
                  {Math.abs(hedgePlan.netHedgedShockPnl).toFixed(2)}
                </p>
              </div>
            </div>
          </div>

          {/* Live Phoenix Perps CLOB Orderbook Depth */}
          <div className="p-5 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="caption-5 font-mono text-ice uppercase flex items-center gap-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full ${isPhoenixLive ? "bg-long" : "bg-amber-300"}`} />
                  <span>LIVE PHOENIX PERPS CLOB · perp-api.phoenix.trade</span>
                </p>
                <h3 className="title-4 text-white">
                  {asset.symbol} Top-5 Orderbook
                  {phx?.maxLeverage ? ` · Up to ${phx.maxLeverage}×` : ""}
                </h3>
              </div>
              <span className="caption-4 font-mono text-white/50">
                {phx?.spreadBps !== null && phx?.spreadBps !== undefined
                  ? `SPREAD ${phx.spreadBps.toFixed(1)} bps`
                  : "Loading book…"}
              </span>
            </div>

            {!phx || (phx.bids.length === 0 && phx.asks.length === 0) ? (
              <p className="caption-2 font-mono text-white/45">
                Fetching live Phoenix Perps bids and asks…
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono caption-4">
                <div className="space-y-1">
                  <div className="flex justify-between text-white/40 px-2">
                    <span>BID ({asset.phoenixSymbol})</span>
                    <span>SIZE</span>
                  </div>
                  {phx.bids.map((b, i) => (
                    <div
                      key={i}
                      className="relative flex justify-between px-2 py-1 rounded bg-[#1F1F1F] overflow-hidden"
                    >
                      <div
                        className="absolute inset-y-0 left-0 bg-long/15 transition-all duration-300"
                        style={{ width: `${b.depthPct}%` }}
                      />
                      <span className="relative text-long">
                        ${b.price.toFixed(priceDecimals)}
                      </span>
                      <span className="relative text-white/80">
                        {b.size.toLocaleString(undefined, { maximumFractionDigits: b.size < 1 ? 4 : 2 })}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-white/40 px-2">
                    <span>ASK ({asset.phoenixSymbol})</span>
                    <span>SIZE</span>
                  </div>
                  {phx.asks.map((a, i) => (
                    <div
                      key={i}
                      className="relative flex justify-between px-2 py-1 rounded bg-[#1F1F1F] overflow-hidden"
                    >
                      <div
                        className="absolute inset-y-0 right-0 bg-short/15 transition-all duration-300"
                        style={{ width: `${a.depthPct}%` }}
                      />
                      <span className="relative text-short">
                        ${a.price.toFixed(priceDecimals)}
                      </span>
                      <span className="relative text-white/80">
                        {a.size.toLocaleString(undefined, { maximumFractionDigits: a.size < 1 ? 4 : 2 })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Live On-Chain $PREDICT pm-AMM Activity Tape */}
          <div className="p-5 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-long beacon-dot" />
                <p className="caption-5 font-mono text-ice uppercase">
                  Live $PREDICT On-Chain Tape (GV1F...N16y)
                </p>
              </div>
              <span className="caption-5 font-mono text-white/45">
                {cluster === "mainnet-beta" ? "MAINNET" : "DEVNET"} · CONFIRMED
              </span>
            </div>

            {activityTape.length === 0 ? (
              <p className="caption-2 font-mono text-white/45">
                Streaming latest confirmed pm-AMM transactions...
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono caption-4">
                {activityTape.map((item) => {
                  const ago = item.blockTime
                    ? Math.max(1, Math.floor(Date.now() / 1000) - item.blockTime)
                    : null;
                  const timeLabel =
                    ago === null
                      ? `Slot ${item.slot}`
                      : ago < 60
                        ? `${ago}s ago`
                        : ago < 3600
                          ? `${Math.floor(ago / 60)}m ago`
                          : `${Math.floor(ago / 3600)}h ago`;
                  return (
                    <a
                      key={item.signature}
                      href={getExplorerUrl("tx", item.signature, cluster)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#1F1F1F] border border-white/[0.06] hover:border-ice/40 ease-parallax-hover"
                    >
                      <span className="flex items-center gap-2 text-white/85">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            item.ok ? "bg-long" : "bg-short"
                          }`}
                        />
                        <span>
                          {item.signature.slice(0, 6)}...{item.signature.slice(-6)}
                        </span>
                      </span>
                      <span className="text-white/45 inline-flex items-center gap-1">
                        <span>{timeLabel}</span>
                        <ArrowSquareOut size={12} className="text-ice" />
                      </span>
                    </a>
                  );
                })}
              </div>
            )}
          </div>

          {/* On-Chain Perp Positions (PARALLAX Anchor Vault) */}
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="caption-5 font-mono text-ice uppercase">
                  PARALLAX PERP VAULT · {PARALLAX_PERPS_PROGRAM_ID.toBase58().slice(0, 4)}…
                  {PARALLAX_PERPS_PROGRAM_ID.toBase58().slice(-4)}
                </p>
                <h3 className="title-2 text-white">On-Chain Event-Hedged Positions</h3>
              </div>
              <div className="flex items-center gap-3 caption-4 font-mono">
                {vaultState?.initialized && (
                  <span className="text-white/55">
                    Vault ${vaultState.vaultBalanceUsdc.toFixed(0)} · {vaultState.totalPositions} total
                  </span>
                )}
                <span className="text-ice">{openPerpPositions.length} OPEN</span>
              </div>
            </div>

            {perpPositionsLoading && perpPositions.length === 0 ? (
              <p className="caption-2 font-mono text-white/45">
                Loading on-chain Position PDAs from Solana…
              </p>
            ) : perpPositions.length === 0 ? (
              <div className="p-5 rounded-xl bg-[#1F1F1F] border border-white/[0.06] text-center space-y-2">
                <ShieldCheck size={26} weight="duotone" className="text-ice mx-auto" />
                <p className="title-4 text-white">No on-chain perp positions for this wallet</p>
                <p className="caption-2 text-white/55">
                  {atomicAvailable
                    ? "Use Atomic Perp + pm-AMM Hedge on the right to open a real collateralized perp and buy its $PREDICT outcome hedge in 1 Solana transaction."
                    : "Switch cluster to Devnet to open atomic on-chain perps on PARALLAX Vault, or use Hedge Only on Mainnet."}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {perpPositions.map((pos) => {
                  const mark = phoenixMarkets[pos.symbol]?.mid ?? pos.entryPrice;
                  const dec = pos.entryPrice < 10 ? 4 : 2;
                  const uPnl =
                    pos.status === "open"
                      ? ((pos.isLong ? mark - pos.entryPrice : pos.entryPrice - mark) /
                          Math.max(pos.entryPrice, 1e-9)) *
                        pos.notionalUsdc
                      : pos.realizedPnlUsdc;
                  const hedgeLabel =
                    marketNameByPda.get(pos.hedgeMarket) ??
                    `${pos.hedgeMarket.slice(0, 6)}…${pos.hedgeMarket.slice(-4)}`;
                  const isBusy = busyPosPda === pos.pda;
                  return (
                    <div
                      key={pos.pda}
                      className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="title-4 font-mono text-white">
                            #{pos.positionId} {pos.symbol}
                          </span>
                          <span
                            className={`caption-5 font-mono px-2 py-0.5 rounded uppercase ${
                              pos.isLong ? "bg-long/15 text-long" : "bg-short/15 text-short"
                            }`}
                          >
                            {pos.isLong ? "LONG" : "SHORT"} {pos.leverage}×
                          </span>
                          <span className="caption-5 font-mono text-ice bg-ice/10 px-2 py-0.5 rounded uppercase">
                            HEDGE {pos.hedgeIsYes ? "YES" : "NO"} · ${pos.hedgeStakeUsdc.toFixed(0)}
                          </span>
                          {pos.status !== "open" && (
                            <span className="caption-5 font-mono text-white/55 bg-white/[0.06] px-2 py-0.5 rounded uppercase">
                              {pos.status}
                            </span>
                          )}
                        </div>
                        <a
                          href={getExplorerUrl("address", pos.pda, cluster)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="caption-4 font-mono text-ice hover:text-white inline-flex items-center gap-1"
                        >
                          <span>Position PDA</span>
                          <ArrowSquareOut size={13} />
                        </a>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono caption-4">
                        <div>
                          <span className="text-white/40 block">MARGIN / NOTIONAL</span>
                          <span className="text-white">
                            ${pos.marginUsdc.toFixed(2)} / ${pos.notionalUsdc.toFixed(0)}
                          </span>
                        </div>
                        <div>
                          <span className="text-white/40 block">ENTRY / MARK</span>
                          <span className="text-white">
                            ${pos.entryPrice.toFixed(dec)} / ${(pos.status === "open" ? mark : pos.exitPrice).toFixed(dec)}
                          </span>
                        </div>
                        <div>
                          <span className="text-white/40 block">ON-CHAIN LIQ</span>
                          <span className="text-short">${pos.liquidationPrice.toFixed(dec)}</span>
                        </div>
                        <div>
                          <span className="text-white/40 block">
                            {pos.status === "open" ? "LIVE UPNL" : "REALIZED PNL"}
                          </span>
                          <span className={uPnl >= 0 ? "text-long" : "text-short"}>
                            {uPnl >= 0 ? "+" : "-"}${Math.abs(uPnl).toFixed(2)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                        <span className="caption-5 text-white/50 truncate max-w-sm">
                          Linked pool: {hedgeLabel}
                        </span>
                        {pos.status === "open" && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDefendMargin(pos)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#272727] hover:bg-[#313131] border border-ice/30 text-ice caption-4 font-mono disabled:opacity-60 focus-ring"
                            >
                              {isBusy ? "Signing…" : "+$25 Defend Margin"}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleClosePerp(pos)}
                              className="px-2.5 py-1.5 rounded-lg bg-white text-black hover:bg-ice caption-4 font-mono disabled:opacity-60 focus-ring"
                            >
                              {isBusy ? "Settling…" : "Close Perp"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right 5 Cols: Order & Live pm-AMM Execution Builder */}
        <div className="lg:col-span-5">
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.12] space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="heading-6 text-white">Event Hedge Builder</h2>
              {shortAddress ? (
                <span className="caption-4 font-mono text-ice">
                  Bal: ${usdcBalance.toFixed(2)} {usdcLabel}
                </span>
              ) : (
                <span className="caption-4 font-mono text-white/45">
                  {cluster === "mainnet-beta" ? "Mainnet Ready" : "Devnet Ready"}
                </span>
              )}
            </div>

            {atomicAvailable && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#1F1F1F] border border-ice/25 font-mono caption-4">
                <button
                  type="button"
                  onClick={() => setExecMode("atomic")}
                  className={`py-2 px-2.5 rounded-lg ease-parallax-hover focus-ring ${
                    execMode === "atomic" ? "bg-ice text-black font-semibold" : "text-white/65 hover:text-white"
                  }`}
                >
                  Atomic Perp + Hedge (1 tx)
                </button>
                <button
                  type="button"
                  onClick={() => setExecMode("hedge-only")}
                  className={`py-2 px-2.5 rounded-lg ease-parallax-hover focus-ring ${
                    execMode === "hedge-only" ? "bg-white text-black font-semibold" : "text-white/65 hover:text-white"
                  }`}
                >
                  pm-AMM Hedge Only
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#1F1F1F] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setPerpSide("long");
                  setCustomHedgeUsdc(null);
                }}
                className={`py-2.5 rounded-lg button-sm flex items-center justify-center gap-1.5 ease-parallax-hover focus-ring ${
                  perpSide === "long" ? "bg-long text-black" : "text-white/65 hover:text-white"
                }`}
              >
                <TrendUp size={16} weight="bold" />
                <span>Long {asset.name}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPerpSide("short");
                  setCustomHedgeUsdc(null);
                }}
                className={`py-2.5 rounded-lg button-sm flex items-center justify-center gap-1.5 ease-parallax-hover focus-ring ${
                  perpSide === "short" ? "bg-short text-white" : "text-white/65 hover:text-white"
                }`}
              >
                <TrendDown size={16} weight="bold" />
                <span>Short {asset.name}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="perp-margin" className="caption-4 text-white/65 block">
                  Perp Margin (USDC)
                </label>
                <input
                  id="perp-margin"
                  type="number"
                  min={25}
                  max={50000}
                  value={marginUsdc}
                  onChange={(e) => {
                    setMarginUsdc(Math.max(25, Number(e.target.value) || 25));
                    setCustomHedgeUsdc(null);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-[#1F1F1F] border border-white/[0.1] text-white font-mono body-5 focus-ring"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between caption-4">
                  <span className="text-white/65">Leverage</span>
                  <span className="font-mono text-ice">{leverage}×</span>
                </div>
                <input
                  aria-label="Perp leverage"
                  type="range"
                  min={2}
                  max={25}
                  value={leverage}
                  onChange={(e) => {
                    setLeverage(Number(e.target.value));
                    setCustomHedgeUsdc(null);
                  }}
                  className="w-full accent-[#AFDDFF] mt-2"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between caption-4">
                <span className="text-white/65">Catalyst Adverse Move Scenario</span>
                <span className="font-mono text-short">
                  {perpSide === "long" ? `-${adverseShockPct}%` : `+${adverseShockPct}%`}
                </span>
              </div>
              <input
                aria-label="Catalyst adverse move percentage"
                type="range"
                min={5}
                max={20}
                value={adverseShockPct}
                onChange={(e) => {
                  setAdverseShockPct(Number(e.target.value));
                  setCustomHedgeUsdc(null);
                }}
                className="w-full accent-[#F03B2A]"
              />
            </div>

            <div className="pt-3 border-t border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between">
                <label htmlFor="pm-pool-select" className="caption-4 font-mono text-ice uppercase">
                  Live $PREDICT pm-AMM Hedge Pool
                </label>
                {selectedMarket?.isOnChain && (
                  <span className="caption-5 font-mono text-long">
                    ON-CHAIN {cluster === "mainnet-beta" ? "MAINNET" : "DEVNET"}
                  </span>
                )}
              </div>

              <select
                id="pm-pool-select"
                value={selectedMarket?.pda ?? ""}
                onChange={(e) => {
                  setSelectedMarketPda(e.target.value);
                  setCustomHedgeUsdc(null);
                }}
                className="w-full px-3 py-2.5 rounded-lg bg-[#1F1F1F] border border-white/[0.12] text-white body-6 focus-ring"
              >
                {activeMarkets.length === 0 ? (
                  <option value="" className="bg-[#181818]">
                    {marketsLoading ? "Loading live $PREDICT pools…" : "No active pools found"}
                  </option>
                ) : (
                  activeMarkets.slice(0, 40).map((m) => (
                    <option key={m.pda} value={m.pda} className="bg-[#181818]">
                      {m.name} (YES {(m.yesPrice * 100).toFixed(0)}%)
                    </option>
                  ))
                )}
              </select>

              {onCreateMatchingPool && priceReady && (
                <button
                  type="button"
                  onClick={() => {
                    const strike = hedgePlan.liquidationPrice;
                    const strikeStr =
                      strike >= 1000
                        ? `$${Math.round(strike).toLocaleString()}`
                        : strike < 10
                          ? `$${strike.toFixed(4)}`
                          : `$${strike.toFixed(2)}`;
                    const dirWord = perpSide === "long" ? "drop below" : "rise above";
                    onCreateMatchingPool({
                      name: `Will ${asset.phoenixSymbol} ${dirWord} ${strikeStr} before expiry?`,
                      initialYesPct: Math.min(45, Math.max(15, Math.round(100 / Math.max(leverage, 2) * 3))),
                      durationSecs: 86400,
                      depositUsdc: 50,
                    });
                  }}
                  className="w-full py-1.5 px-3 rounded-lg bg-[#1F1F1F] border border-dashed border-ice/35 hover:border-ice text-ice caption-4 font-mono text-left flex items-center justify-between ease-parallax-hover focus-ring"
                >
                  <span>
                    + Create strike pool at Liq {fmtPrice(hedgePlan.liquidationPrice)}
                  </span>
                  <span className="text-white/50">05 Create →</span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="caption-4 text-white/65 block">Buy Outcome Hedge</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setAdverseEventOutcome("yes");
                        setCustomHedgeUsdc(null);
                      }}
                      className={`py-2 rounded-lg caption-3 font-mono border ease-parallax-hover focus-ring ${
                        adverseEventOutcome === "yes"
                          ? "bg-long/20 border-long text-long"
                          : "bg-[#1F1F1F] border-white/[0.08] text-white/60"
                      }`}
                    >
                      YES {selectedMarket ? `${(selectedMarket.yesPrice * 100).toFixed(0)}¢` : ""}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdverseEventOutcome("no");
                        setCustomHedgeUsdc(null);
                      }}
                      className={`py-2 rounded-lg caption-3 font-mono border ease-parallax-hover focus-ring ${
                        adverseEventOutcome === "no"
                          ? "bg-short/20 border-short text-short"
                          : "bg-[#1F1F1F] border-white/[0.08] text-white/60"
                      }`}
                    >
                      NO {selectedMarket ? `${(selectedMarket.noPrice * 100).toFixed(0)}¢` : ""}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="hedge-usdc" className="caption-4 text-white/65 block">
                    Hedge Stake ({usdcLabel})
                  </label>
                  <input
                    id="hedge-usdc"
                    type="number"
                    min={1}
                    max={5000}
                    step="1"
                    value={customHedgeUsdc ?? hedgePlan.recommendedHedgeUsdc}
                    onChange={(e) => setCustomHedgeUsdc(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 rounded-lg bg-[#1F1F1F] border border-ice/35 text-white font-mono body-5 focus-ring"
                  />
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] space-y-2 caption-2 font-mono">
              {effectiveMode === "atomic" && (
                <div className="flex justify-between pb-2 mb-1 border-b border-white/[0.08]">
                  <span className="text-ice">Total Atomic Debit (1 tx)</span>
                  <span className="text-white">
                    ${(marginUsdc + (customHedgeUsdc ?? hedgePlan.recommendedHedgeUsdc)).toFixed(2)} {usdcLabel}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-white/55">Expected Output</span>
                <span className="text-white">
                  {hedgePlan.expectedOutcomeTokens.toFixed(2)} {hedgePlan.hedgeSide.toUpperCase()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">Payout If Event Hits</span>
                <span className="text-long">${hedgePlan.expectedPayoutOnAdverse.toFixed(2)} {usdcLabel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">pm-AMM Fee (200 bps)</span>
                <span className="text-white/80">${hedgePlan.quote.feeUsdc.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">Price Impact (Dynamic L)</span>
                <span className="text-ice">{hedgePlan.quote.priceImpactPct.toFixed(2)}%</span>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={executing}
                onClick={handleExecuteHedgedTrade}
                className={`w-full py-3 px-4 rounded-xl bg-white text-black hover:bg-ice button-md flex items-center justify-center gap-2 ease-parallax-hover active:scale-[0.98] disabled:opacity-75 focus-ring ${
                  executing ? "animate-tx-shimmer" : ""
                }`}
              >
                <Lightning size={18} weight="fill" />
                <span>
                  {executing
                    ? "Signing & confirming on Solana..."
                    : shortAddress
                      ? effectiveMode === "atomic"
                        ? "Execute atomic Perp + pm-AMM hedge (1 tx)"
                        : `Execute live pm-AMM hedge (${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"})`
                      : "Connect Instant Burner & execute"}
                </span>
              </button>

              {/* Traction Booster: Copy Deep-Linked Hedge URL & Share on X */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopyHedgeLink}
                  className="py-2 px-3 rounded-lg bg-[#1F1F1F] border border-white/[0.08] hover:border-ice/40 text-white/80 caption-3 flex items-center justify-center gap-1.5 ease-parallax-hover focus-ring"
                >
                  {copiedLink ? <Check size={14} className="text-long" /> : <Copy size={14} />}
                  <span>{copiedLink ? "Link copied" : "Copy hedge link"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleShareOnX}
                  className="py-2 px-3 rounded-lg bg-[#1F1F1F] border border-white/[0.08] hover:border-ice/40 text-white/80 caption-3 flex items-center justify-center gap-1.5 ease-parallax-hover focus-ring"
                >
                  <ShareNetwork size={14} />
                  <span>Share on X</span>
                </button>
              </div>

              {shortAddress && cluster === "devnet" && (usdcBalance < 20 || solBalance < 0.02) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={faucetLoading}
                    onClick={dripFaucet}
                    className="w-full py-2.5 px-3 rounded-lg bg-[#272727] hover:bg-[#313131] text-ice button-sm flex items-center justify-center gap-1.5 ease-parallax-hover focus-ring"
                  >
                    <Drop size={15} weight="fill" />
                    <span>{faucetLoading ? "Dripping..." : "Drip 1,000 mUSDC"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={faucetLoading}
                    onClick={airdropSol}
                    className="w-full py-2.5 px-3 rounded-lg bg-[#272727] border border-ice/30 hover:border-ice text-white button-sm flex items-center justify-center gap-1.5 ease-parallax-hover focus-ring"
                  >
                    <Lightning size={15} weight="fill" className="text-ice" />
                    <span>Airdrop 1 SOL Gas</span>
                  </button>
                </div>
              )}
            </div>

            {txStatus && (
              <div
                className={`p-3.5 rounded-xl border caption-2 flex items-start gap-2.5 ${
                  txStatus.type === "ok"
                    ? "bg-long/10 border-long/35 text-long"
                    : "bg-short/10 border-short/35 text-short"
                }`}
              >
                {txStatus.type === "ok" ? (
                  <CheckCircle size={18} weight="fill" className="shrink-0 mt-0.5" />
                ) : (
                  <WarningCircle size={18} weight="fill" className="shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words [overflow-wrap:anywhere]">{txStatus.message}</p>
                  {txStatus.sig && (
                    <a
                      href={getExplorerUrl("tx", txStatus.sig, cluster)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline font-mono text-xs text-white"
                    >
                      <span>View on Solana Explorer</span>
                      <ArrowSquareOut size={12} />
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
