import React, { useMemo, useState } from "react";
import { PlusCircle, CheckCircle, WarningCircle, ArrowSquareOut } from "@phosphor-icons/react";
import { useWallet } from "../context/WalletContext";
import { calibrateLZero, pmAmmPoolValue, pmAmmReserves } from "../lib/pmAmmMath";
import { executeOnChainCreateMarket, formatSolanaError, getExplorerUrl } from "../lib/solana";

const DURATION_PRESETS = [
  { label: "1 Hour", secs: 3600 },
  { label: "24 Hours", secs: 86400 },
  { label: "7 Days", secs: 7 * 86400 },
  { label: "30 Days", secs: 30 * 86400 },
];

export function CreateMarketView() {
  const { cluster, usdcLabel, signer, connection, solBalance, usdcBalance, connectBurner, refreshBalances, refreshMarkets } =
    useWallet();

  const [name, setName] = useState("Will SOL stay above $210 through FOMC?");
  const [durationSecs, setDurationSecs] = useState(7 * 86400);
  const [initialYesPct, setInitialYesPct] = useState(55);
  const [depositUsdc, setDepositUsdc] = useState(100);
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<{
    ok: boolean;
    msg: string;
    sig?: string;
    pda?: string;
  } | null>(null);

  const preview = useMemo(() => {
    const p = initialYesPct / 100;
    const lZero = calibrateLZero(depositUsdc, p, durationSecs);
    const lEff = lZero * Math.sqrt(durationSecs);
    const reserves = pmAmmReserves(p, lEff);
    const value = pmAmmPoolValue(p, lEff);
    return { lZero, lEff, reserves, value };
  }, [depositUsdc, initialYesPct, durationSecs]);

  const nameBytes = new TextEncoder().encode(name.trim()).length;
  const isValid = nameBytes >= 4 && nameBytes <= 64 && depositUsdc >= 5;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    if (!isValid) {
      setResult({ ok: false, msg: "Market name must be 4 to 64 bytes and deposit at least 5 mUSDC." });
      return;
    }
    if (!signer) {
      await connectBurner();
      setResult({
        ok: false,
        msg: "Instant Devnet Burner connected. Claim mUSDC in Wallet modal, then create market.",
      });
      return;
    }
    if (solBalance < 0.01) {
      setResult({
        ok: false,
        msg: "Wallet has insufficient SOL for market account rent & gas. Open the Wallet modal and click 'Airdrop 1 Devnet SOL' first.",
      });
      return;
    }
    if (usdcBalance < depositUsdc) {
      setResult({
        ok: false,
        msg: `Insufficient Devnet mUSDC (have ${usdcBalance.toFixed(2)}, need ${depositUsdc}). Claim from the faucet first.`,
      });
      return;
    }

    setCreating(true);
    try {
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
        msg: `New $PREDICT pm-AMM market deployed live on Solana ${cluster === "mainnet-beta" ? "Mainnet" : "Devnet"}.`,
        sig: res.signature,
        pda: res.marketPda,
      });
      await Promise.all([refreshBalances(), refreshMarkets()]);
    } catch (err) {
      setResult({
        ok: false,
        msg: formatSolanaError(err, usdcLabel),
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1380px] mx-auto space-y-6">
      <div className="space-y-1">
        <p className="caption-4 font-mono text-ice uppercase tracking-[0.16em]">
          Permissionless Pool Deployment
        </p>
        <h1 className="heading-3 text-white">Launch a catalyst pm-AMM market</h1>
        <p className="body-6 text-white/60">
          Initialize a fully collateralized Solana binary outcome pool with calibrated dynamic
          liquidity L_0 in a single transaction.
        </p>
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
              Catalyst Event Question (1 to 64 bytes on-chain)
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
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Will BTC close above $110k before expiry?"
            className="w-full px-4 py-3 rounded-xl bg-[#1F1F1F] border border-white/[0.12] text-white body-3 placeholder:text-white/35 focus-ring"
          />
        </div>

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

        {/* Initial Probability & Deposit */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div className="space-y-2">
            <div className="flex justify-between caption-4">
              <span className="text-white/75">Initial YES Probability</span>
              <span className="font-mono text-ice">{initialYesPct}% YES / {100 - initialYesPct}% NO</span>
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
                Bootstrap Liquidity (mUSDC)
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
          className="w-full py-3.5 rounded-xl bg-white text-black hover:bg-ice button-md flex items-center justify-center gap-2 ease-parallax-hover active:scale-[0.98] disabled:opacity-50 focus-ring"
        >
          <PlusCircle size={20} weight="bold" />
          <span>{creating ? "Deploying market on Solana Devnet..." : "Deploy pm-AMM market on Devnet"}</span>
        </button>

        {result && (
          <div
            className={`p-4 rounded-xl border caption-2 flex items-start gap-2.5 ${
              result.ok
                ? "bg-long/10 border-long/35 text-long"
                : "bg-short/10 border-short/35 text-short"
            }`}
          >
            {result.ok ? <CheckCircle size={18} className="shrink-0 mt-0.5" /> : <WarningCircle size={18} className="shrink-0 mt-0.5" />}
            <div className="space-y-1">
              <p>{result.msg}</p>
              {result.pda && (
                <p className="font-mono text-xs text-white/75 break-all">Pool PDA: {result.pda}</p>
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
            </div>
          </div>
        )}
      </form>

      {/* Right 5 Cols: Live Pool Mechanics & Solvency Summary */}
      <aside className="lg:col-span-5 space-y-4">
        <div className="p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
          <p className="caption-4 font-mono text-ice uppercase tracking-[0.14em]">
            Dynamic Invariant Preview
          </p>
          <h2 className="title-2 text-white">{name.trim() || "Your Catalyst Question"}</h2>
          <div className="space-y-2">
            <div className="flex justify-between caption-3 font-mono">
              <span className="text-long">YES {initialYesPct}%</span>
              <span className="text-short">NO {100 - initialYesPct}%</span>
            </div>
            <div className="h-2.5 rounded-full bg-[#272727] overflow-hidden flex">
              <div className="bg-long h-full" style={{ width: `${initialYesPct}%` }} />
            </div>
          </div>
          <div className="pt-3 border-t border-white/[0.06] space-y-2 caption-2 font-mono">
            <div className="flex justify-between">
              <span className="text-white/55">Invariant</span>
              <span className="text-ice">L_eff(t) = L_0 * sqrt(T - t)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/55">Solvency Guard</span>
              <span className="text-long">100% Vault Collateralized</span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/55">Creator Fee Share</span>
              <span className="text-white">50% of 200 bps USDC swaps</span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/55">Resolution Authority</span>
              <span className="text-white">Connected Wallet (Portfolio tab)</span>
            </div>
          </div>
        </div>
      </aside>
      </div>
    </div>
  );
}
