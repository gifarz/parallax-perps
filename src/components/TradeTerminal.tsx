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
import { PYTH_FEEDS, fetchPythHermesPrices, LiveOraclePrice } from "../lib/pyth";

interface OpenHedgedPosition {
  id: string;
  perpSymbol: string;
  perpSide: "long" | "short";
  marginUsdc: number;
  leverage: number;
  entryPrice: number;
  liquidationPrice: number;
  marketName: string;
  hedgeSide: "yes" | "no";
  hedgeUsdc: number;
  outcomeTokens: number;
  txSignature: string | null;
  timestamp: string;
}

interface TradeTerminalProps {
  initialMarketPda?: string | null;
}

export function TradeTerminal({ initialMarketPda }: TradeTerminalProps) {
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
    connectBurner,
    dripFaucet,
    airdropSol,
    faucetLoading,
    refreshBalances,
    refreshMarkets,
    refreshOutcomePositions,
  } = useWallet();

  const [selectedAssetIdx, setSelectedAssetIdx] = useState(0);
  const [pythPrices, setPythPrices] = useState<Record<string, LiveOraclePrice>>({});
  const [perpSide, setPerpSide] = useState<"long" | "short">("long");
  const [marginUsdc, setMarginUsdc] = useState(500);
  const [leverage, setLeverage] = useState(10);
  const [adverseShockPct, setAdverseShockPct] = useState(12);
  const [adverseEventOutcome, setAdverseEventOutcome] = useState<"yes" | "no">("no");
  const [selectedMarketPda, setSelectedMarketPda] = useState<string>(initialMarketPda ?? "");
  const [customHedgeUsdc, setCustomHedgeUsdc] = useState<number | null>(null);

  const [executing, setExecuting] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [txStatus, setTxStatus] = useState<{ type: "ok" | "err"; message: string; sig?: string } | null>(null);
  const [positions, setPositions] = useState<OpenHedgedPosition[]>([]);
  const [activityTape, setActivityTape] = useState<ProgramActivityItem[]>([]);

  useEffect(() => {
    if (initialMarketPda) setSelectedMarketPda(initialMarketPda);
  }, [initialMarketPda]);

  // Live Pyth Hermes v2 Oracle Price Polling (every 5s)
  useEffect(() => {
    let active = true;
    const poll = async () => {
      const data = await fetchPythHermesPrices();
      if (active) setPythPrices(data);
    };
    poll();
    const id = window.setInterval(poll, 5000);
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

  const asset = PYTH_FEEDS[selectedAssetIdx];
  const oracle = pythPrices[asset.symbol];
  const livePrice = oracle?.price ?? asset.fallbackPrice;
  const oracleConf = oracle?.conf ?? livePrice * 0.0003;
  const isPythLive = Boolean(oracle?.isLive);

  // Synthetic Phoenix-Style CLOB Depth Ladder centered around live Pyth mark price
  const orderbook = useMemo(() => {
    const step = livePrice >= 10000 ? 12 : livePrice >= 100 ? 0.15 : 0.002;
    const asks = [3, 2, 1].map((lvl) => ({
      price: livePrice + step * lvl,
      size: Math.round((42 + lvl * 28.4) * (livePrice < 10 ? 100 : 1)),
      depthPct: 35 + lvl * 20,
    }));
    const bids = [1, 2, 3].map((lvl) => ({
      price: livePrice - step * lvl,
      size: Math.round((46 + lvl * 31.2) * (livePrice < 10 ? 100 : 1)),
      depthPct: 38 + lvl * 19,
    }));
    return { asks, bids, spreadBps: ((step * 2) / livePrice) * 10000 };
  }, [livePrice]);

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
    if (!selectedMarket) {
      setTxStatus({ type: "err", message: "No active pm-AMM pool selected." });
      return;
    }

    setExecuting(true);
    try {
      const tradeUsdc = Math.min(hedgePlan.recommendedHedgeUsdc, Math.max(usdcBalance * 0.9, 5));
      let sig: string | null = null;

      if (selectedMarket.isOnChain) {
        if (solBalance < 0.005) {
          throw new Error(
            "Your wallet has 0 SOL for gas fees. Click 'Drip 1,000 mUSDC + 0.2 SOL' or 'Airdrop 1 Devnet SOL' below, wait 3 seconds, then execute again."
          );
        }
        if (usdcBalance < 1) {
          throw new Error(`Insufficient ${usdcLabel}. Claim from the faucet or fund your wallet first.`);
        }
        const safeAmount = Math.min(tradeUsdc, usdcBalance - 0.5);
        sig = await executeOnChainSwap({
          connection,
          wallet: signer,
          cluster,
          marketPda: selectedMarket.pda,
          direction: hedgePlan.hedgeDirection,
          amountInHuman: safeAmount,
          expectedOutHuman:
            hedgePlan.expectedOutcomeTokens * (safeAmount / Math.max(hedgePlan.recommendedHedgeUsdc, 1)),
        });
      }

      const newPos: OpenHedgedPosition = {
        id: `${Date.now()}`,
        perpSymbol: asset.symbol,
        perpSide,
        marginUsdc,
        leverage,
        entryPrice: livePrice,
        liquidationPrice: hedgePlan.liquidationPrice,
        marketName: selectedMarket.name,
        hedgeSide: hedgePlan.hedgeSide,
        hedgeUsdc: tradeUsdc,
        outcomeTokens: hedgePlan.expectedOutcomeTokens,
        txSignature: sig,
        timestamp: new Date().toLocaleTimeString(),
      };

      setPositions((prev) => [newPos, ...prev]);
      setTxStatus({
        type: "ok",
        message: sig
          ? `Event hedge swap confirmed on Solana ${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"}.`
          : "Simulated hedged position opened (RPC offline fallback).",
        sig: sig ?? undefined,
      });

      if (sig) {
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

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1380px] mx-auto space-y-6">
      {/* Top Perp Market Selector Strip (Live Pyth Hermes Oracle) */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-[#181818] border border-white/[0.08]">
        <div className="flex flex-wrap items-center gap-2">
          {PYTH_FEEDS.map((a, idx) => {
            const active = idx === selectedAssetIdx;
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
                  <span className="caption-5 font-mono text-long">+{a.change24h}%</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-5 font-mono">
          <div>
            <p className="caption-5 text-white/45 flex items-center gap-1.5">
              <span>PYTH MARK</span>
              <span
                className={`w-1.5 h-1.5 rounded-full ${isPythLive ? "bg-long" : "bg-amber-300"}`}
              />
            </p>
            <p className="title-2 text-white">
              ${livePrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: livePrice < 10 ? 4 : 2 })}
            </p>
          </div>
          <div>
            <p className="caption-5 text-white/45">ORACLE CONF</p>
            <p className="title-4 text-ice">±${oracleConf.toFixed(livePrice < 10 ? 4 : 2)}</p>
          </div>
          <div>
            <p className="caption-5 text-white/45">1H FUNDING</p>
            <p className="title-4 text-long">+{(asset.fundingHourly * 100).toFixed(3)}%</p>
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
        {/* Left 7 Cols: Payoff Curve + Phoenix Depth Ladder + Active Positions */}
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
                  ${hedgePlan.liquidationPrice.toFixed(2)}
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

          {/* Phoenix-Style CLOB Depth Reference Ladder */}
          <div className="p-5 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="caption-5 font-mono text-ice">PHOENIX CLOB REFERENCE DEPTH</p>
                <h3 className="title-4 text-white">{asset.symbol} Instant Crankless Liquidity</h3>
              </div>
              <span className="caption-4 font-mono text-white/50">
                SPREAD {orderbook.spreadBps.toFixed(1)} bps
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono caption-4">
              {/* Bids */}
              <div className="space-y-1">
                <div className="flex justify-between text-white/40 px-2">
                  <span>BID ({asset.name})</span>
                  <span>SIZE</span>
                </div>
                {orderbook.bids.map((b, i) => (
                  <div
                    key={i}
                    className="relative flex justify-between px-2 py-1 rounded bg-[#1F1F1F] overflow-hidden"
                  >
                    <div
                      className="absolute inset-y-0 left-0 bg-long/15 transition-all duration-500 ease-parallax"
                      style={{ width: `${b.depthPct}%` }}
                    />
                    <span className="relative text-long">
                      ${b.price.toFixed(livePrice < 10 ? 4 : 2)}
                    </span>
                    <span className="relative text-white/80">{b.size}</span>
                  </div>
                ))}
              </div>
              {/* Asks */}
              <div className="space-y-1">
                <div className="flex justify-between text-white/40 px-2">
                  <span>ASK ({asset.name})</span>
                  <span>SIZE</span>
                </div>
                {orderbook.asks.map((a, i) => (
                  <div
                    key={i}
                    className="relative flex justify-between px-2 py-1 rounded bg-[#1F1F1F] overflow-hidden"
                  >
                    <div
                      className="absolute inset-y-0 right-0 bg-short/15 transition-all duration-500 ease-parallax"
                      style={{ width: `${a.depthPct}%` }}
                    />
                    <span className="relative text-short">
                      ${a.price.toFixed(livePrice < 10 ? 4 : 2)}
                    </span>
                    <span className="relative text-white/80">{a.size}</span>
                  </div>
                ))}
              </div>
            </div>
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

          {/* Active Hedged Positions Table */}
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="title-2 text-white">Session Event Hedged Positions</h3>
              <span className="caption-4 font-mono text-white/45">{positions.length} OPEN</span>
            </div>

            {positions.length === 0 ? (
              <div className="p-5 rounded-xl bg-[#1F1F1F] border border-white/[0.06] text-center space-y-2">
                <ShieldCheck size={26} weight="duotone" className="text-ice mx-auto" />
                <p className="title-4 text-white">No hedged positions opened in this session</p>
                <p className="caption-2 text-white/55">
                  Configure your perp leverage and attach a live $PREDICT pm-AMM hedge on the right.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {positions.map((pos) => (
                  <div
                    key={pos.id}
                    className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="title-4 font-mono text-white">{pos.perpSymbol}</span>
                        <span
                          className={`caption-5 font-mono px-2 py-0.5 rounded uppercase ${
                            pos.perpSide === "long"
                              ? "bg-long/15 text-long"
                              : "bg-short/15 text-short"
                          }`}
                        >
                          {pos.perpSide} {pos.leverage}×
                        </span>
                        <span className="caption-5 font-mono text-ice bg-ice/10 px-2 py-0.5 rounded uppercase">
                          HEDGED {pos.hedgeSide}
                        </span>
                      </div>
                      <p className="caption-2 text-white/60 truncate max-w-md">{pos.marketName}</p>
                      <p className="caption-5 font-mono text-white/45">
                        Entry ${pos.entryPrice.toFixed(2)} · Hedge ${pos.hedgeUsdc.toFixed(2)} →{" "}
                        {pos.outcomeTokens.toFixed(2)} {pos.hedgeSide.toUpperCase()}
                      </p>
                    </div>
                    {pos.txSignature && (
                      <a
                        href={getExplorerUrl("tx", pos.txSignature, cluster)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="caption-4 font-mono text-ice hover:text-white inline-flex items-center gap-1 shrink-0"
                      >
                        <span>Explorer</span>
                        <ArrowSquareOut size={14} />
                      </a>
                    )}
                  </div>
                ))}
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
                {activeMarkets.map((m) => (
                  <option key={m.pda} value={m.pda} className="bg-[#181818]">
                    {m.name} (YES {(m.yesPrice * 100).toFixed(0)}%)
                  </option>
                ))}
              </select>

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
                      ? `Execute live pm-AMM hedge (${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"})`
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
                <div className="space-y-1">
                  <p>{txStatus.message}</p>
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
