import React, { useEffect, useMemo, useState } from "react";
import {
  PlusCircle,
  CheckCircle,
  WarningCircle,
  ArrowSquareOut,
  Plus,
  Trash,
  Stack,
} from "@phosphor-icons/react";
import { useWallet } from "../context/WalletContext";
import { calibrateLZero, pmAmmPoolValue, pmAmmReserves } from "../lib/pmAmmMath";
import {
  executeOnChainCreateMarket,
  executeOnChainCreateGroup,
  formatSolanaError,
  getExplorerUrl,
} from "../lib/solana";

const DURATION_PRESETS = [
  { label: "1 Hour", secs: 3600 },
  { label: "24 Hours", secs: 86400 },
  { label: "7 Days", secs: 7 * 86400 },
  { label: "30 Days", secs: 30 * 86400 },
];

type CreatorMode = "binary" | "group";

export interface CreateMarketPreset {
  name: string;
  initialYesPct: number;
  durationSecs: number;
  depositUsdc: number;
}

export function CreateMarketView({ initialPreset }: { initialPreset?: CreateMarketPreset | null }) {
  const {
    cluster,
    usdcLabel,
    signer,
    connection,
    solBalance,
    usdcBalance,
    connectBurner,
    refreshBalances,
    refreshMarkets,
  } = useWallet();

  const [mode, setMode] = useState<CreatorMode>("binary");
  const [name, setName] = useState(
    initialPreset?.name ?? "Will SOL drop below $52.00 before expiry?"
  );
  const [groupName, setGroupName] = useState("Where will SOL close Friday?");
  const [legNames, setLegNames] = useState<string[]>([
    "Below $50",
    "$50 to $65",
    "Above $65",
  ]);
  const [durationSecs, setDurationSecs] = useState(initialPreset?.durationSecs ?? 86400);
  const [initialYesPct, setInitialYesPct] = useState(initialPreset?.initialYesPct ?? 35);
  const [depositUsdc, setDepositUsdc] = useState(initialPreset?.depositUsdc ?? 50);
  const [budgetPerLeg, setBudgetPerLeg] = useState(30);

  useEffect(() => {
    if (!initialPreset) return;
    setMode("binary");
    setName(initialPreset.name);
    setInitialYesPct(initialPreset.initialYesPct);
    setDurationSecs(initialPreset.durationSecs);
    setDepositUsdc(initialPreset.depositUsdc);
  }, [initialPreset]);

  const [creating, setCreating] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [result, setResult] = useState<{
    ok: boolean;
    msg: string;
    sig?: string;
    pda?: string;
    legCount?: number;
  } | null>(null);

  const cleanLegs = useMemo(
    () => legNames.map((l) => l.trim()).filter((l) => l.length > 0),
    [legNames]
  );

  const totalGroupBudget = budgetPerLeg * Math.max(cleanLegs.length, 2);
  const equalSeedPct = cleanLegs.length > 0 ? Math.round((100 / cleanLegs.length) * 10) / 10 : 33.3;

  const preview = useMemo(() => {
    const p = mode === "binary" ? initialYesPct / 100 : 1 / Math.max(cleanLegs.length, 2);
    const dep = mode === "binary" ? depositUsdc : budgetPerLeg;
    const lZero = calibrateLZero(dep, p, durationSecs);
    const lEff = lZero * Math.sqrt(durationSecs);
    const reserves = pmAmmReserves(p, lEff);
    const value = pmAmmPoolValue(p, lEff);
    return { lZero, lEff, reserves, value };
  }, [mode, depositUsdc, budgetPerLeg, initialYesPct, durationSecs, cleanLegs.length]);

  const activeName = mode === "binary" ? name : groupName;
  const nameBytes = new TextEncoder().encode(activeName.trim()).length;
  const isValid =
    mode === "binary"
      ? nameBytes >= 4 && nameBytes <= 64 && depositUsdc >= 5
      : nameBytes >= 4 &&
        nameBytes <= 64 &&
        cleanLegs.length >= 2 &&
        cleanLegs.length <= 6 &&
        budgetPerLeg >= 5;

  const handleAddLeg = () => {
    if (legNames.length >= 6) return;
    setLegNames((prev) => [...prev, `Outcome ${prev.length + 1}`]);
  };

  const handleRemoveLeg = (idx: number) => {
    if (legNames.length <= 2) return;
    setLegNames((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    setProgressLabel(null);

    if (!isValid) {
      setResult({
        ok: false,
        msg:
          mode === "binary"
            ? "Market name must be 4 to 64 bytes and deposit at least 5 USDC."
            : "Group name must be 4 to 64 bytes, 2 to 6 legs, and at least 5 USDC per leg.",
      });
      return;
    }

    if (!signer) {
      await connectBurner();
      setResult({
        ok: false,
        msg: "Instant Devnet Burner connected. Claim mUSDC in Wallet modal, then deploy.",
      });
      return;
    }

    const requiredSol = mode === "binary" ? 0.01 : 0.03;
    const requiredUsdc = mode === "binary" ? depositUsdc : totalGroupBudget;

    if (solBalance < requiredSol) {
      setResult({
        ok: false,
        msg: `Wallet needs at least ${requiredSol} SOL for account rent & gas. Fund Devnet SOL via the Wallet modal first.`,
      });
      return;
    }
    if (usdcBalance < requiredUsdc) {
      setResult({
        ok: false,
        msg: `Insufficient ${usdcLabel} (have ${usdcBalance.toFixed(2)}, need ${requiredUsdc}). Claim from the faucet first.`,
      });
      return;
    }

    setCreating(true);
    try {
      if (mode === "binary") {
        const res = await executeOnChainCreateMarket({
          connection,
          wallet: signer,
          cluster,
          name: name.trim(),
          durationSecs,
          initialPriceBps: initialYesPct * 100,
          depositUsdc,
        });
        setResult({
          ok: true,
          msg: `New $PREDICT binary pm-AMM pool deployed live on Solana ${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"}.`,
          sig: res.signature,
          pda: res.marketPda,
        });
      } else {
        const res = await executeOnChainCreateGroup({
          connection,
          wallet: signer,
          cluster,
          name: groupName.trim(),
          legNames: cleanLegs,
          durationSecs,
          budgetPerLegUsdc: budgetPerLeg,
          onProgress: (label, step) => setProgressLabel(`Step ${step}: ${label}`),
        });
        setResult({
          ok: true,
          msg: `Multi-outcome $PREDICT Group (#${res.groupId}) with ${res.legMarketIds.length} linked pm-AMM legs deployed live on Solana.`,
          pda: res.groupPda,
          legCount: res.legMarketIds.length,
        });
      }
      await Promise.all([refreshBalances(), refreshMarkets()]);
    } catch (err) {
      setResult({
        ok: false,
        msg: formatSolanaError(err, usdcLabel),
      });
    } finally {
      setCreating(false);
      setProgressLabel(null);
    }
  };

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="caption-4 font-mono text-ice uppercase tracking-[0.16em]">
            Permissionless Pool Deployment
          </p>
          <h1 className="heading-3 text-white">Launch a catalyst pm-AMM market</h1>
          <p className="body-6 text-white/60">
            Deploy a single binary catalyst pool or a multi-outcome price-range Group Market via
            @pm-amm/sdk.
          </p>
        </div>

        {/* Binary vs Multi-Outcome Range Switcher */}
        <div className="inline-grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#181818] border border-white/[0.1] self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              setMode("binary");
              setResult(null);
            }}
            className={`px-4 py-2 rounded-lg caption-3 ease-parallax-hover focus-ring ${
              mode === "binary" ? "bg-white text-black" : "text-white/65 hover:text-white"
            }`}
          >
            Binary Market
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("group");
              setResult(null);
            }}
            className={`px-4 py-2 rounded-lg caption-3 inline-flex items-center gap-1.5 ease-parallax-hover focus-ring ${
              mode === "group" ? "bg-ice text-black" : "text-white/65 hover:text-white"
            }`}
          >
            <Stack size={14} weight="bold" />
            <span>Multi-Outcome Range</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 p-6 sm:p-8 rounded-2xl bg-[#181818] border border-white/[0.12] space-y-6"
        >
          {/* Question Input */}
          <div className="space-y-2">
            <div className="flex justify-between caption-4">
              <label htmlFor="market-question" className="text-white/75">
                {mode === "binary"
                  ? "Catalyst Event Question (1 to 64 bytes on-chain)"
                  : "Multi-Outcome Group Question (1 to 64 bytes on-chain)"}
              </label>
              <span className={`font-mono ${nameBytes > 64 ? "text-short" : "text-white/45"}`}>
                {nameBytes}/64 bytes
              </span>
            </div>
            <input
              id="market-question"
              type="text"
              required
              maxLength={64}
              value={activeName}
              onChange={(e) =>
                mode === "binary" ? setName(e.target.value) : setGroupName(e.target.value)
              }
              placeholder={
                mode === "binary"
                  ? "Will BTC close above $110k before expiry?"
                  : "Where will SOL close Friday?"
              }
              className="w-full px-4 py-3 rounded-xl bg-[#1F1F1F] border border-white/[0.12] text-white body-3 placeholder:text-white/35 focus-ring"
            />
          </div>

          {/* Multi-Outcome Legs Editor */}
          {mode === "group" && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="caption-4 text-white/75">
                  Outcome Legs ({legNames.length} of 6 · 1 to 32 bytes each)
                </span>
                <button
                  type="button"
                  disabled={legNames.length >= 6}
                  onClick={handleAddLeg}
                  className="px-2.5 py-1 rounded-lg bg-[#272727] hover:bg-[#313131] text-ice caption-4 inline-flex items-center gap-1 disabled:opacity-40 focus-ring"
                >
                  <Plus size={12} weight="bold" />
                  <span>Add leg</span>
                </button>
              </div>
              <div className="space-y-2">
                {legNames.map((leg, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="w-7 text-center font-mono caption-4 text-ice">
                      0{idx + 1}
                    </span>
                    <input
                      type="text"
                      maxLength={32}
                      value={leg}
                      onChange={(e) =>
                        setLegNames((prev) =>
                          prev.map((item, i) => (i === idx ? e.target.value : item))
                        )
                      }
                      placeholder={`Outcome leg ${idx + 1}`}
                      className="flex-1 px-3 py-2 rounded-lg bg-[#1F1F1F] border border-white/[0.1] text-white body-6 focus-ring"
                    />
                    <button
                      type="button"
                      disabled={legNames.length <= 2}
                      onClick={() => handleRemoveLeg(idx)}
                      aria-label={`Remove leg ${idx + 1}`}
                      className="p-2 rounded-lg bg-[#1F1F1F] border border-white/[0.08] text-white/50 hover:text-short disabled:opacity-30 focus-ring"
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Duration Presets */}
          <div className="space-y-2">
            <span className="caption-4 text-white/75 block">Time to Expiry (T)</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {DURATION_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setDurationSecs(p.secs)}
                  className={`py-2.5 rounded-xl caption-3 border ease-parallax-hover focus-ring ${
                    durationSecs === p.secs
                      ? "bg-[#272727] border-ice text-white"
                      : "bg-[#1F1F1F] border-white/[0.08] text-white/60 hover:text-white"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Probability & Liquidity Inputs */}
          {mode === "binary" ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-2">
                <div className="flex justify-between caption-4">
                  <span className="text-white/75">Initial YES Probability</span>
                  <span className="font-mono text-ice">
                    {initialYesPct}% YES / {100 - initialYesPct}% NO
                  </span>
                </div>
                <input
                  aria-label="Initial YES probability"
                  type="range"
                  min={10}
                  max={90}
                  value={initialYesPct}
                  onChange={(e) => setInitialYesPct(Number(e.target.value))}
                  className="w-full accent-[#AFDDFF] mt-2"
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between caption-4">
                  <label htmlFor="init-deposit" className="text-white/75">
                    Bootstrap Liquidity ({usdcLabel})
                  </label>
                  <span className="font-mono text-white/45">Bal: ${usdcBalance.toFixed(1)}</span>
                </div>
                <input
                  id="init-deposit"
                  type="number"
                  min={5}
                  max={50000}
                  value={depositUsdc}
                  onChange={(e) => setDepositUsdc(Math.max(5, Number(e.target.value) || 5))}
                  className="w-full px-4 py-2.5 rounded-xl bg-[#1F1F1F] border border-white/[0.12] text-white font-mono title-3 focus-ring"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-2">
                <div className="flex justify-between caption-4">
                  <label htmlFor="leg-budget" className="text-white/75">
                    Budget Per Leg ({usdcLabel})
                  </label>
                  <span className="font-mono text-white/45">Bal: ${usdcBalance.toFixed(1)}</span>
                </div>
                <input
                  id="leg-budget"
                  type="number"
                  min={5}
                  max={10000}
                  value={budgetPerLeg}
                  onChange={(e) => setBudgetPerLeg(Math.max(5, Number(e.target.value) || 5))}
                  className="w-full px-4 py-2.5 rounded-xl bg-[#1F1F1F] border border-white/[0.12] text-white font-mono title-3 focus-ring"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-[#1F1F1F] border border-white/[0.08] flex flex-col justify-center font-mono">
                <span className="caption-5 text-white/45">TOTAL GROUP BOOTSTRAP</span>
                <span className="title-2 text-ice mt-0.5">
                  ${totalGroupBudget.toFixed(0)} {usdcLabel}
                </span>
                <span className="caption-5 text-white/50">
                  {cleanLegs.length} legs × ${budgetPerLeg} · {equalSeedPct}% uniform seed
                </span>
              </div>
            </div>
          )}

          {/* Calibrated On-Chain Parameters Preview */}
          <div className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono">
            <div>
              <p className="caption-5 text-white/45">CALIBRATED L_0</p>
              <p className="title-4 text-ice mt-0.5">{preview.lZero.toFixed(4)}</p>
            </div>
            <div>
              <p className="caption-5 text-white/45">INITIAL L_eff</p>
              <p className="title-4 text-white mt-0.5">{preview.lEff.toFixed(2)}</p>
            </div>
            <div>
              <p className="caption-5 text-white/45">YES / NO RESERVES</p>
              <p className="title-4 text-white mt-0.5">
                {preview.reserves.x.toFixed(1)} / {preview.reserves.y.toFixed(1)}
              </p>
            </div>
            <div>
              <p className="caption-5 text-white/45">POOL VALUE V_0</p>
              <p className="title-4 text-long mt-0.5">${preview.value.toFixed(2)}</p>
            </div>
          </div>

          <button
            type="submit"
            disabled={creating || !isValid}
            className={`w-full py-3.5 rounded-xl bg-white text-black hover:bg-ice button-md flex items-center justify-center gap-2 ease-parallax-hover active:scale-[0.98] disabled:opacity-75 focus-ring ${
              creating ? "animate-tx-shimmer" : ""
            }`}
          >
            <PlusCircle size={20} weight="bold" />
            <span>
              {creating
                ? progressLabel ?? "Deploying on Solana..."
                : mode === "binary"
                  ? `Deploy binary pm-AMM market (${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"})`
                  : `Deploy ${cleanLegs.length}-leg Group Market (${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"})`}
            </span>
          </button>

          {result && (
            <div
              className={`p-4 rounded-xl border caption-2 flex items-start gap-2.5 ${
                result.ok
                  ? "bg-long/10 border-long/35 text-long"
                  : "bg-short/10 border-short/35 text-short"
              }`}
            >
              {result.ok ? (
                <CheckCircle size={18} className="shrink-0 mt-0.5" />
              ) : (
                <WarningCircle size={18} className="shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <p>{result.msg}</p>
                {result.pda && (
                  <p className="font-mono text-xs text-white/75 break-all">
                    {mode === "group" ? "Group PDA" : "Pool PDA"}: {result.pda}
                  </p>
                )}
                {result.sig && (
                  <a
                    href={getExplorerUrl("tx", result.sig, cluster)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline text-white font-mono text-xs"
                  >
                    <span>View transaction on Solana Explorer</span>
                    <ArrowSquareOut size={12} />
                  </a>
                )}
                {!result.sig && result.pda && (
                  <a
                    href={getExplorerUrl("address", result.pda, cluster)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline text-white font-mono text-xs"
                  >
                    <span>Inspect Group PDA on Solana Explorer</span>
                    <ArrowSquareOut size={12} />
                  </a>
                )}
              </div>
            </div>
          )}
        </form>

        {/* Right 5 Cols: Live Pool Mechanics & Solvency Summary */}
        <aside className="lg:col-span-5 space-y-4">
          <div className="p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
            <p className="caption-4 font-mono text-ice uppercase tracking-[0.14em]">
              {mode === "binary" ? "Dynamic Invariant Preview" : "Multi-Outcome Group Preview"}
            </p>
            <h2 className="title-2 text-white">{activeName.trim() || "Your Catalyst Question"}</h2>

            {mode === "binary" ? (
              <div className="space-y-2">
                <div className="flex justify-between caption-3 font-mono">
                  <span className="text-long">YES {initialYesPct}%</span>
                  <span className="text-short">NO {100 - initialYesPct}%</span>
                </div>
                <div className="h-2.5 rounded-full bg-[#272727] overflow-hidden flex">
                  <div className="bg-long h-full" style={{ width: `${initialYesPct}%` }} />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {cleanLegs.map((leg, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#1F1F1F] border border-white/[0.06] font-mono caption-4"
                  >
                    <span className="text-white truncate">{leg}</span>
                    <span className="text-ice shrink-0 ml-2">{equalSeedPct}%</span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-white/[0.06] space-y-2 caption-2 font-mono">
              <div className="flex justify-between">
                <span className="text-white/55">SDK Method</span>
                <span className="text-ice">
                  {mode === "binary" ? "send.createMarket" : "flows.createGroup"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">Invariant</span>
                <span className="text-white">L_eff(t) = L_0 * sqrt(T - t)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">Solvency Guard</span>
                <span className="text-long">100% Vault Collateralized</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/55">Creator Fee Share</span>
                <span className="text-white">50% of 200 bps USDC swaps</span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
