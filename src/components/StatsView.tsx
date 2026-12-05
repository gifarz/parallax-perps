import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowsClockwise,
  ArrowSquareOut,
  ChartBar,
  Check,
  Copy,
  ShieldCheck,
} from "@phosphor-icons/react";
import { useWallet } from "../context/WalletContext";
import { getExplorerUrl, PM_AMM_PROGRAM_ID } from "../lib/solana";
import {
  deriveVaultStatePda,
  fetchProtocolTraction,
  PARALLAX_PERPS_PROGRAM_ID,
  ProtocolTractionSnapshot,
} from "../lib/parallaxPerps";

export function StatsView() {
  const { cluster, usdcLabel, connection, markets, onChainMarketCount, rpcLatencyMs } = useWallet();
  const [snapshot, setSnapshot] = useState<ProtocolTractionSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchProtocolTraction(connection, cluster);
      setSnapshot(data);
    } finally {
      setLoading(false);
    }
  }, [connection, cluster]);

  useEffect(() => {
    load();
  }, [load]);

  const pmAmmTvl = useMemo(
    () => markets.reduce((acc, m) => acc + (m.isOnChain ? m.poolValueUsdc : 0), 0),
    [markets]
  );

  const estimatedFeesUsdc = (snapshot?.vaultState?.totalHedgeUsdc ?? 0) * 0.02;

  const handleCopyReport = async () => {
    const vs = snapshot?.vaultState;
    const lines = [
      `## PARALLAX On-Chain Traction (${cluster === "mainnet-beta" ? "Mainnet-Beta" : "Solana Devnet"})`,
      `- **PARALLAX Perp Vault Program:** \`${PARALLAX_PERPS_PROGRAM_ID.toBase58()}\``,
      `- **$PREDICT pm-AMM Program:** \`${PM_AMM_PROGRAM_ID.toBase58()}\``,
      `- **Unique On-Chain Traders:** ${snapshot?.uniqueTraders ?? 0}`,
      `- **Total Atomic Hedged Perp Positions:** ${vs?.totalPositions ?? 0} (${vs?.activePositions ?? 0} open)`,
      `- **Cumulative Perp Notional Volume:** $${(vs?.totalPerpNotionalUsdc ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${usdcLabel}`,
      `- **Cumulative Linked $PREDICT Hedge Volume:** $${(vs?.totalHedgeUsdc ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${usdcLabel} (~$${estimatedFeesUsdc.toFixed(2)} pm-AMM fees)`,
      `- **Vault Collateral TVL:** $${(vs?.vaultBalanceUsdc ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${usdcLabel}`,
      `- **Verified \`parallax:v1\` Memo Transactions on $PREDICT (last ${snapshot?.totalScannedPmAmmTxs ?? 250}):** ${snapshot?.parallaxPmAmmTxCount ?? 0}`,
      `- **Active $PREDICT Pools Indexed:** ${onChainMarketCount} ($${pmAmmTvl.toLocaleString(undefined, { maximumFractionDigits: 0 })} pool value)`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const vs = snapshot?.vaultState;

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="caption-4 font-mono text-ice uppercase tracking-[0.16em]">
            100% On-Chain Verifiable Protocol Telemetry
          </p>
          <h1 className="heading-3 text-white">Live traction &amp; attribution</h1>
          <p className="body-6 text-white/60">
            Every metric below is read directly from Solana program accounts and{" "}
            <code className="font-mono text-ice">parallax:v1</code> SPL Memo instructions — zero off-chain databases.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyReport}
            className="px-4 py-2 rounded-lg bg-[#272727] hover:bg-[#313131] border border-ice/30 text-ice button-sm inline-flex items-center gap-2 focus-ring"
          >
            {copied ? <Check size={16} className="text-long" /> : <Copy size={16} />}
            <span>{copied ? "Report copied" : "Copy judge report"}</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="px-4 py-2 rounded-lg bg-[#272727] hover:bg-[#313131] text-white button-sm inline-flex items-center gap-2 focus-ring"
          >
            <ArrowsClockwise size={16} className={loading ? "animate-spin text-ice" : ""} />
            <span>Refresh chain</span>
          </button>
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-[#181818] border border-ice/30 space-y-1.5">
          <p className="caption-5 font-mono text-ice">ATOMIC HEDGED POSITIONS</p>
          <p className="heading-4 font-mono text-white">
            {vs ? vs.totalPositions.toLocaleString() : "0"}
          </p>
          <p className="caption-4 font-mono text-white/50">
            {vs ? `${vs.activePositions} open · ${snapshot?.uniqueTraders ?? 0} unique wallets` : "Devnet vault"}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-1.5">
          <p className="caption-5 font-mono text-white/50">CUMULATIVE PERP NOTIONAL</p>
          <p className="heading-4 font-mono text-white">
            ${(vs?.totalPerpNotionalUsdc ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </p>
          <p className="caption-4 font-mono text-white/50">
            Vault TVL ${(vs?.vaultBalanceUsdc ?? 0).toFixed(2)} {usdcLabel}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-1.5">
          <p className="caption-5 font-mono text-white/50">LINKED $PREDICT HEDGE VOL</p>
          <p className="heading-4 font-mono text-long">
            ${(vs?.totalHedgeUsdc ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </p>
          <p className="caption-4 font-mono text-white/50">
            ~${estimatedFeesUsdc.toFixed(2)} in 200 bps pm-AMM fees
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-1.5">
          <p className="caption-5 font-mono text-white/50">PARALLAX MEMO TXS ON $PREDICT</p>
          <p className="heading-4 font-mono text-ice">
            {snapshot?.parallaxPmAmmTxCount ?? 0}
          </p>
          <p className="caption-4 font-mono text-white/50">
            In last {snapshot?.totalScannedPmAmmTxs ?? 0} program txs ·{" "}
            {rpcLatencyMs !== null ? `${rpcLatencyMs}ms RPC` : "live"}
          </p>
        </div>
      </div>

      {/* On-Chain Program Addresses */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 font-mono caption-4">
        <a
          href={getExplorerUrl("address", PARALLAX_PERPS_PROGRAM_ID.toBase58(), "devnet")}
          target="_blank"
          rel="noopener noreferrer"
          className="p-4 rounded-xl bg-[#181818] border border-white/[0.08] hover:border-ice/40 flex items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <span className="text-white/45 block">PARALLAX PERP VAULT PROGRAM</span>
            <span className="text-white truncate block">{PARALLAX_PERPS_PROGRAM_ID.toBase58()}</span>
          </div>
          <ArrowSquareOut size={16} className="text-ice shrink-0" />
        </a>

        <a
          href={getExplorerUrl("address", deriveVaultStatePda().toBase58(), "devnet")}
          target="_blank"
          rel="noopener noreferrer"
          className="p-4 rounded-xl bg-[#181818] border border-white/[0.08] hover:border-ice/40 flex items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <span className="text-white/45 block">VAULT STATE PDA (ON-CHAIN COUNTERS)</span>
            <span className="text-white truncate block">{deriveVaultStatePda().toBase58()}</span>
          </div>
          <ArrowSquareOut size={16} className="text-ice shrink-0" />
        </a>

        <a
          href={getExplorerUrl("address", PM_AMM_PROGRAM_ID.toBase58(), cluster)}
          target="_blank"
          rel="noopener noreferrer"
          className="p-4 rounded-xl bg-[#181818] border border-white/[0.08] hover:border-ice/40 flex items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <span className="text-white/45 block">$PREDICT pm-AMM PROGRAM ({onChainMarketCount} POOLS)</span>
            <span className="text-white truncate block">{PM_AMM_PROGRAM_ID.toBase58()}</span>
          </div>
          <ArrowSquareOut size={16} className="text-ice shrink-0" />
        </a>
      </div>

      {/* Two-column live ledgers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent On-Chain Positions */}
        <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck size={20} className="text-ice" />
              <h2 className="title-2 text-white">Recent On-Chain Perp Positions</h2>
            </div>
            <span className="caption-4 font-mono text-white/45">
              {snapshot?.allPositions.length ?? 0} RECORDED
            </span>
          </div>

          {!snapshot || snapshot.allPositions.length === 0 ? (
            <p className="caption-2 text-white/50">
              No positions recorded on this cluster yet. Open an atomic hedged position in 02 Terminal to populate live on-chain data.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
              {snapshot.allPositions.slice(0, 15).map((p) => (
                <a
                  key={p.pda}
                  href={getExplorerUrl("address", p.pda, "devnet")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06] hover:border-ice/40 flex items-center justify-between gap-3 font-mono caption-4"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-white">#{p.positionId} {p.symbol}</span>
                      <span className={p.isLong ? "text-long" : "text-short"}>
                        {p.isLong ? "LONG" : "SHORT"} {p.leverage}×
                      </span>
                      <span className="text-white/40 uppercase">{p.status}</span>
                    </div>
                    <p className="text-white/50 truncate">
                      Trader {p.trader.slice(0, 4)}…{p.trader.slice(-4)} · Margin ${p.marginUsdc.toFixed(0)} · Hedge ${p.hedgeStakeUsdc.toFixed(0)} ({p.hedgeIsYes ? "YES" : "NO"})
                    </p>
                  </div>
                  <ArrowSquareOut size={14} className="text-ice shrink-0" />
                </a>
              ))}
            </div>
          )}
        </div>

        {/* Verified parallax:v1 Memo Transactions on $PREDICT */}
        <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ChartBar size={20} className="text-ice" />
              <h2 className="title-2 text-white">Verified parallax:v1 Transactions</h2>
            </div>
            <span className="caption-4 font-mono text-ice">SPL MEMO PROOF</span>
          </div>

          {!snapshot || snapshot.recentAttributedTxs.length === 0 ? (
            <p className="caption-2 text-white/50">
              Every swap, LP deposit, and atomic perp hedge executed through PARALLAX attaches an on-chain{" "}
              <code className="font-mono text-ice">parallax:v1</code> SPL Memo so judges can independently verify traction on Solana Explorer.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
              {snapshot.recentAttributedTxs.map((tx) => (
                <a
                  key={tx.signature}
                  href={getExplorerUrl("tx", tx.signature, cluster)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-3 rounded-xl bg-[#1F1F1F] border border-white/[0.06] hover:border-ice/40 flex items-center justify-between gap-3 font-mono caption-4"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className={`w-1.5 h-1.5 rounded-full ${tx.ok ? "bg-long" : "bg-short"}`} />
                      <span className="text-white">
                        {tx.signature.slice(0, 8)}…{tx.signature.slice(-8)}
                      </span>
                    </div>
                    <p className="text-ice truncate">{tx.memo}</p>
                  </div>
                  <span className="text-white/45 inline-flex items-center gap-1 shrink-0">
                    <span>Slot {tx.slot}</span>
                    <ArrowSquareOut size={13} className="text-ice" />
                  </span>
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
