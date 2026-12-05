import React, { useMemo, useState } from "react";
import {
  Coins,
  CheckCircle,
  WarningCircle,
  ArrowSquareOut,
  ChartLineUp,
} from "@phosphor-icons/react";
import { useWallet } from "../context/WalletContext";
import {
  normalizedFractionalLvr,
  pmAmmPoolValue,
  calibrateLZero,
} from "../lib/pmAmmMath";
import {
  executeOnChainDepositLp,
  executeOnChainClaimResiduals,
  formatSolanaError,
  getExplorerUrl,
} from "../lib/solana";

export function LpMathLab() {
  const {
    cluster,
    usdcLabel,
    markets,
    signer,
    connection,
    solBalance,
    usdcBalance,
    connectBurner,
    refreshBalances,
    refreshMarkets,
  } = useWallet();

  // Interactive Quantitative Sliders
  const [simProb, setSimProb] = useState(0.5);
  const [simTimeLeftPct, setSimTimeLeftPct] = useState(65);
  const [simDeposit, setSimDeposit] = useState(1000);

  // Live On-Chain LP controls
  const activeMarkets = useMemo(() => {
    const nowSecs = Math.floor(Date.now() / 1000);
    return markets.filter((m) => !m.resolved && m.endTs > nowSecs + 30 && m.lEff > 0);
  }, [markets]);
  const [selectedPda, setSelectedPda] = useState("");
  const [lpAmount, setLpAmount] = useState(50);
  const [busy, setBusy] = useState(false);
  const [txMsg, setTxMsg] = useState<{ ok: boolean; msg: string; sig?: string } | null>(null);

  const selectedMarket = useMemo(() => {
    if (selectedPda) {
      const f = activeMarkets.find((m) => m.pda === selectedPda);
      if (f) return f;
    }
    return activeMarkets[0] ?? markets[0];
  }, [activeMarkets, markets, selectedPda]);

  // LVR comparison curves across P in [0.05, 0.95]
  const lvrPoints = useMemo(() => {
    const pts: Array<{ p: number; pmAmm: number; lmsr: number; cpmm: number }> = [];
    for (let i = 0; i <= 45; i++) {
      const p = 0.05 + (0.9 * i) / 45;
      const res = normalizedFractionalLvr(p);
      pts.push({ p, ...res });
    }
    return pts;
  }, []);

  const currentLvr = useMemo(() => normalizedFractionalLvr(simProb), [simProb]);

  // Dynamic L(t) & dC_t accrual simulation
  const dynamicStats = useMemo(() => {
    const totalSecs = 7 * 86400;
    const remSecs = Math.max(totalSecs * (simTimeLeftPct / 100), 60);
    const lZero = calibrateLZero(simDeposit, 0.5, totalSecs);
    const lEffNow = lZero * Math.sqrt(remSecs);
    const lEffStart = lZero * Math.sqrt(totalSecs);
    const vStart = pmAmmPoolValue(0.5, lEffStart);
    const vNow = pmAmmPoolValue(simProb, lEffNow);
    const elapsedFrac = 1 - simTimeLeftPct / 100;
    // Expected cumulative dC_t accrued + remaining pool value under Gaussian walk
    const accruedDc = vStart * elapsedFrac * 0.5;
    const expectedTerminal = simDeposit * 0.5;
    return {
      vStart,
      vNow,
      accruedDc,
      expectedTerminal,
      lDecayRatio: Math.sqrt(simTimeLeftPct / 100),
    };
  }, [simDeposit, simProb, simTimeLeftPct]);

  const toX = (p: number) => 42 + ((p - 0.05) / 0.9) * 498;
  const toY = (v: number) => 206 - (Math.min(v, 10) / 10) * 180;

  const pmPath = lvrPoints
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${toX(pt.p).toFixed(1)} ${toY(pt.pmAmm).toFixed(1)}`)
    .join(" ");
  const lmsrPath = lvrPoints
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${toX(pt.p).toFixed(1)} ${toY(pt.lmsr).toFixed(1)}`)
    .join(" ");
  const cpmmPath = lvrPoints
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${toX(pt.p).toFixed(1)} ${toY(pt.cpmm).toFixed(1)}`)
    .join(" ");

  const handleDepositLp = async () => {
    setTxMsg(null);
    if (!signer) {
      await connectBurner();
      setTxMsg({ ok: false, msg: "Instant Devnet Burner connected. Claim mUSDC in Wallet modal, then deposit." });
      return;
    }
    if (!selectedMarket) return;
    if (!selectedMarket.isOnChain) {
      setTxMsg({ ok: false, msg: "This pool is not available on-chain. Refresh markets and try again." });
      return;
    }
    if (solBalance < 0.005) {
      setTxMsg({
        ok: false,
        msg: "Wallet has 0 SOL for gas fees. Open the Wallet modal and click 'Airdrop 1 Devnet SOL' first.",
      });
      return;
    }
    setBusy(true);
    try {
      const sig = await executeOnChainDepositLp({
        connection,
        wallet: signer,
        cluster,
        marketPda: selectedMarket.pda,
        amountUsdc: lpAmount,
      });
      setTxMsg({ ok: true, msg: `Deposited $${lpAmount} ${usdcLabel} into pm-AMM pool.`, sig });
      await Promise.all([refreshBalances(), refreshMarkets()]);
    } catch (err) {
      setTxMsg({
        ok: false,
        msg: formatSolanaError(err, usdcLabel),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleClaimResiduals = async () => {
    setTxMsg(null);
    if (!signer || !selectedMarket) return;
    if (!selectedMarket.isOnChain) {
      setTxMsg({ ok: false, msg: "This pool is not available on-chain. Refresh markets and try again." });
      return;
    }
    setBusy(true);
    try {
      const sig = await executeOnChainClaimResiduals({
        connection,
        wallet: signer,
        cluster,
        marketPda: selectedMarket.pda,
      });
      setTxMsg({ ok: true, msg: `Claimed accrued dC_t LP residuals on ${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"}.`, sig });
      await refreshBalances();
    } catch (err) {
      setTxMsg({
        ok: false,
        msg: err instanceof Error ? err.message : "No claimable LP residuals found for this pool.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1380px] mx-auto space-y-6">
      <div className="space-y-1">
        <p className="caption-4 font-mono text-ice uppercase tracking-[0.16em]">
          Paradigm & $PREDICT Quantitative Engine
        </p>
        <h1 className="heading-3 text-white">Why Dynamic pm-AMM beats LMSR and CPMM</h1>
        <p className="body-6 text-white/60 max-w-[720px]">
          Interactive proof of uniform Loss Versus Rebalancing (LVR) under Gaussian score dynamics,
          paired with live Solana Devnet LP depositing and continuous dC_t accrual claiming.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 Cols: Interactive LVR Comparison Chart */}
        <div className="lg:col-span-7 space-y-6">
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="heading-6 text-white">Normalized Fractional LVR vs. Probability</h2>
                <p className="caption-2 text-white/55">
                  Lower and flatter is better. CPMM & LMSR spike at extreme probabilities.
                </p>
              </div>
              <div className="flex items-center gap-4 caption-4 font-mono">
                <span className="flex items-center gap-1.5 text-ice">
                  <span className="w-3 h-0.5 bg-ice" />
                  pm-AMM (1.0×)
                </span>
                <span className="flex items-center gap-1.5 text-amber-300">
                  <span className="w-3 h-0.5 bg-amber-300" />
                  LMSR
                </span>
                <span className="flex items-center gap-1.5 text-short">
                  <span className="w-3 h-0.5 bg-short" />
                  CPMM
                </span>
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <svg viewBox="0 0 560 232" className="w-full h-auto min-w-[320px]">
                {/* Horizontal grid */}
                {[1, 4, 7, 10].map((v) => (
                  <g key={v}>
                    <line
                      x1="42"
                      y1={toY(v)}
                      x2="540"
                      y2={toY(v)}
                      stroke="rgba(255,255,255,0.06)"
                    />
                    <text
                      x="36"
                      y={toY(v) + 4}
                      textAnchor="end"
                      fill="rgba(255,255,255,0.45)"
                      fontSize="10"
                      fontFamily="Geist Mono"
                    >
                      {v}×
                    </text>
                  </g>
                ))}

                {/* Current selected probability vertical marker */}
                <line
                  x1={toX(simProb)}
                  y1="20"
                  x2={toX(simProb)}
                  y2="206"
                  stroke="rgba(175,221,255,0.35)"
                  strokeDasharray="4 4"
                />

                {/* Curves */}
                <path d={cpmmPath} fill="none" stroke="#F03B2A" strokeWidth="2" className="animate-svg-draw" />
                <path d={lmsrPath} fill="none" stroke="#FCD34D" strokeWidth="2" className="animate-svg-draw" />
                <path d={pmPath} fill="none" stroke="#AFDDFF" strokeWidth="2.75" className="animate-svg-draw" />

                {/* Active Dots */}
                <circle cx={toX(simProb)} cy={toY(currentLvr.cpmm)} r="4" fill="#F03B2A" />
                <circle cx={toX(simProb)} cy={toY(currentLvr.lmsr)} r="4" fill="#FCD34D" />
                <circle cx={toX(simProb)} cy={toY(currentLvr.pmAmm)} r="5" fill="#AFDDFF" />

                {/* X axis labels */}
                <text x="42" y="224" fill="rgba(255,255,255,0.45)" fontSize="10" fontFamily="Geist Mono">
                  5%
                </text>
                <text x={toX(0.5)} y="224" textAnchor="middle" fill="rgba(255,255,255,0.65)" fontSize="10" fontFamily="Geist Mono">
                  50% (Peak Liquidity)
                </text>
                <text x="540" y="224" textAnchor="end" fill="rgba(255,255,255,0.45)" fontSize="10" fontFamily="Geist Mono">
                  95%
                </text>
              </svg>
            </div>

            {/* Interactive Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="space-y-1.5">
                <div className="flex justify-between caption-4">
                  <span className="text-white/65">Test Market Probability (P)</span>
                  <span className="font-mono text-ice">{(simProb * 100).toFixed(0)}%</span>
                </div>
                <input
                  aria-label="Test market probability"
                  type="range"
                  min={5}
                  max={95}
                  value={Math.round(simProb * 100)}
                  onChange={(e) => setSimProb(Number(e.target.value) / 100)}
                  className="w-full accent-[#AFDDFF]"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between caption-4">
                  <span className="text-white/65">Time Remaining (T - t) / T</span>
                  <span className="font-mono text-white">{simTimeLeftPct}%</span>
                </div>
                <input
                  aria-label="Time remaining percentage"
                  type="range"
                  min={5}
                  max={100}
                  value={simTimeLeftPct}
                  onChange={(e) => setSimTimeLeftPct(Number(e.target.value))}
                  className="w-full accent-[#AFDDFF]"
                />
              </div>
            </div>

            {/* Live Numeric Readout */}
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl bg-[#1F1F1F] border border-ice/30">
                <p className="caption-5 font-mono text-ice">pm-AMM LVR</p>
                <p className="heading-5 font-mono text-white mt-1">{currentLvr.pmAmm.toFixed(2)}×</p>
                <p className="caption-5 text-white/45">Uniform everywhere</p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#1F1F1F] border border-white/[0.08]">
                <p className="caption-5 font-mono text-amber-300">LMSR LVR</p>
                <p className="heading-5 font-mono text-white mt-1">{currentLvr.lmsr.toFixed(2)}×</p>
                <p className="caption-5 text-white/45">Spikes near 0 / 1</p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#1F1F1F] border border-white/[0.08]">
                <p className="caption-5 font-mono text-short">CPMM LVR</p>
                <p className="heading-5 font-mono text-white mt-1">{currentLvr.cpmm.toFixed(2)}×</p>
                <p className="caption-5 text-white/45">Severe tail bleed</p>
              </div>
            </div>
          </div>

          {/* Dynamic L(t) & dC_t Simulation Summary */}
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ChartLineUp size={20} className="text-ice" />
                <h3 className="title-2 text-white">Dynamic Liquidity L(t) & dC_t Accrual</h3>
              </div>
              <div className="flex items-center gap-2">
                <span className="caption-5 text-white/50">Simulated LP:</span>
                <input
                  aria-label="Simulated LP deposit"
                  type="number"
                  min={100}
                  max={100000}
                  value={simDeposit}
                  onChange={(e) => setSimDeposit(Math.max(100, Number(e.target.value) || 100))}
                  className="w-24 px-2 py-1 rounded bg-[#1F1F1F] border border-white/[0.12] font-mono caption-2 text-white focus-ring"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
              <div className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06]">
                <p className="caption-5 text-white/45">L_eff / L_start</p>
                <p className="title-3 text-ice mt-0.5">{(dynamicStats.lDecayRatio * 100).toFixed(1)}%</p>
              </div>
              <div className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06]">
                <p className="caption-5 text-white/45">POOL VALUE V(P)</p>
                <p className="title-3 text-white mt-0.5">${dynamicStats.vNow.toFixed(1)}</p>
              </div>
              <div className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06]">
                <p className="caption-5 text-white/45">ACCRUED dC_t</p>
                <p className="title-3 text-long mt-0.5">+${dynamicStats.accruedDc.toFixed(1)}</p>
              </div>
              <div className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06]">
                <p className="caption-5 text-white/45">E[W_T] FLOOR</p>
                <p className="title-3 text-white mt-0.5">${dynamicStats.expectedTerminal.toFixed(0)}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 Cols: Live On-Chain LP Deposit & Claim Panel */}
        <div className="lg:col-span-5">
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.12] space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Coins size={20} weight="duotone" className="text-ice" />
                <h2 className="heading-6 text-white">Live Devnet LP Vault</h2>
              </div>
              <span className="caption-4 font-mono text-white/50">
                Bal: ${usdcBalance.toFixed(2)}
              </span>
            </div>

            <div className="space-y-2">
              <label htmlFor="lp-pool-select" className="caption-4 text-white/65 block">
                Select Active $PREDICT Pool
              </label>
              <select
                id="lp-pool-select"
                value={selectedMarket?.pda ?? ""}
                onChange={(e) => setSelectedPda(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#1F1F1F] border border-white/[0.12] text-white body-6 focus-ring"
              >
                {activeMarkets.map((m) => (
                  <option key={m.pda} value={m.pda} className="bg-[#181818]">
                    {m.name} (V=${m.poolValueUsdc.toFixed(0)})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="lp-deposit-usdc" className="caption-4 text-white/65 block">
                Deposit Liquidity (mUSDC)
              </label>
              <input
                id="lp-deposit-usdc"
                type="number"
                min={5}
                max={10000}
                value={lpAmount}
                onChange={(e) => setLpAmount(Math.max(5, Number(e.target.value) || 5))}
                className="w-full px-3 py-2.5 rounded-lg bg-[#1F1F1F] border border-white/[0.12] text-white font-mono title-3 focus-ring"
              />
            </div>

            <div className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] space-y-2 caption-2 font-mono">
              <div className="flex justify-between">
                <span className="text-white/55">LP Invariant</span>
                <span className="text-ice">L_0 * sqrt(T - t)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">Solvency Guard</span>
                <span className="text-long">100% On-Chain Verified</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">Expected Random Walk Return</span>
                <span className="text-white">50% Base + Swap Fees</span>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleDepositLp}
                className={`w-full py-3 rounded-xl bg-white text-black hover:bg-ice button-md ease-parallax-hover active:scale-[0.98] disabled:opacity-75 focus-ring ${
                  busy ? "animate-tx-shimmer" : ""
                }`}
              >
                {busy ? "Confirming on Solana Devnet..." : "Deposit LP on Solana Devnet"}
              </button>

              <button
                type="button"
                disabled={busy || !signer}
                onClick={handleClaimResiduals}
                className="w-full py-2.5 rounded-xl bg-[#272727] hover:bg-[#313131] text-white button-sm ease-parallax-hover disabled:opacity-40 focus-ring"
              >
                Claim accrued dC_t residuals
              </button>
            </div>

            {txMsg && (
              <div
                className={`p-3.5 rounded-xl border caption-2 flex items-start gap-2 ${
                  txMsg.ok
                    ? "bg-long/10 border-long/35 text-long"
                    : "bg-short/10 border-short/35 text-short"
                }`}
              >
                {txMsg.ok ? <CheckCircle size={16} className="shrink-0 mt-0.5" /> : <WarningCircle size={16} className="shrink-0 mt-0.5" />}
                <div>
                  <p>{txMsg.msg}</p>
                  {txMsg.sig && (
                    <a
                      href={getExplorerUrl("tx", txMsg.sig, cluster)}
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
        </div>
      </div>
    </div>
  );
}
