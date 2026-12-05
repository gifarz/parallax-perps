import React, { useEffect, useMemo, useState } from "react";
import {
  Wallet,
  ArrowsClockwise,
  CheckCircle,
  WarningCircle,
  ArrowSquareOut,
  Coins,
  Scales,
  Trophy,
} from "@phosphor-icons/react";
import { useWallet } from "../context/WalletContext";
import {
  executeOnChainRedeemPair,
  executeOnChainClaimWinnings,
  executeOnChainResolveMarket,
  getExplorerUrl,
} from "../lib/solana";
import { fetchPhoenixMarkets, LivePhoenixMarket } from "../lib/phoenix";

function verifyThresholdAgainstPhoenix(
  marketName: string,
  phoenix: Record<string, LivePhoenixMarket>
): { symbol: string; spot: number; strike: number; suggested: "yes" | "no"; slot: number | null } | null {
  const m = marketName.match(
    /\b(SOL|BTC|ETH|JUP)\b.*?\b(below|under|drop below|above|over|exceed|break|rise above|stay above)\b.*?\$([\d,]+(?:\.\d+)?)/i
  );
  if (!m) return null;
  const sym = m[1].toUpperCase();
  const dir = m[2].toLowerCase();
  const strike = Number(m[3].replace(/,/g, ""));
  const feed = phoenix[`${sym}-PERP`];
  if (!feed || feed.mid === null || !Number.isFinite(strike) || strike <= 0) return null;
  const isBelow = dir.includes("below") || dir.includes("under");
  const hit = isBelow ? feed.mid < strike : feed.mid > strike;
  return {
    symbol: sym,
    spot: feed.mid,
    strike,
    suggested: hit ? "yes" : "no",
    slot: feed.slot,
  };
}

export function PortfolioView() {
  const {
    cluster,
    usdcLabel,
    signer,
    publicKey,
    shortAddress,
    usdcBalance,
    solBalance,
    connection,
    markets,
    outcomePositions,
    positionsLoading,
    connectBurner,
    refreshBalances,
    refreshMarkets,
    refreshOutcomePositions,
  } = useWallet();

  const [busyId, setBusyId] = useState<string | null>(null);
  const [txNotice, setTxNotice] = useState<{ ok: boolean; msg: string; sig?: string } | null>(null);
  const [phoenix, setPhoenix] = useState<Record<string, LivePhoenixMarket>>({});

  useEffect(() => {
    fetchPhoenixMarkets().then(setPhoenix).catch(() => {});
  }, []);

  const createdByMe = useMemo(() => {
    if (!publicKey) return [];
    const me = publicKey.toBase58();
    return markets.filter((m) => m.isOnChain && m.authority === me);
  }, [markets, publicKey]);

  const totalEstValue = useMemo(
    () => outcomePositions.reduce((acc, p) => acc + p.estimatedValueUsdc, 0),
    [outcomePositions]
  );

  const handleRedeemPair = async (marketPda: string, amount: number) => {
    if (!signer) return;
    setTxNotice(null);
    setBusyId(`redeem-${marketPda}`);
    try {
      const sig = await executeOnChainRedeemPair({
        connection,
        wallet: signer,
        cluster,
        marketPda,
        pairAmountHuman: amount,
      });
      setTxNotice({
        ok: true,
        msg: `Redeemed ${amount.toFixed(2)} YES + NO pairs for ${amount.toFixed(2)} ${usdcLabel}.`,
        sig,
      });
      await Promise.all([refreshBalances(), refreshOutcomePositions()]);
    } catch (err) {
      setTxNotice({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to redeem pair.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimWinnings = async (marketPda: string) => {
    if (!signer) return;
    setTxNotice(null);
    setBusyId(`claim-${marketPda}`);
    try {
      const sig = await executeOnChainClaimWinnings({
        connection,
        wallet: signer,
        cluster,
        marketPda,
      });
      setTxNotice({
        ok: true,
        msg: `Winning outcome tokens settled for 1 ${usdcLabel} each.`,
        sig,
      });
      await Promise.all([refreshBalances(), refreshOutcomePositions()]);
    } catch (err) {
      setTxNotice({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to claim winnings.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleResolve = async (marketPda: string, outcome: "yes" | "no") => {
    if (!signer) return;
    setTxNotice(null);
    setBusyId(`resolve-${marketPda}-${outcome}`);
    try {
      const sig = await executeOnChainResolveMarket({
        connection,
        wallet: signer,
        cluster,
        marketPda,
        outcome,
      });
      setTxNotice({
        ok: true,
        msg: `Market resolved to ${outcome.toUpperCase()} on-chain.`,
        sig,
      });
      await Promise.all([refreshMarkets(), refreshOutcomePositions()]);
    } catch (err) {
      setTxNotice({
        ok: false,
        msg: err instanceof Error ? err.message : "Resolution failed (check if market expiry passed).",
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1380px] mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="caption-4 font-mono text-ice uppercase tracking-[0.16em]">
            On-Chain Outcome Settlement
          </p>
          <h1 className="heading-3 text-white">Live pm-AMM Portfolio</h1>
          <p className="body-6 text-white/60">
            Scan your SPL YES and NO outcome tokens across all $PREDICT pools, redeem complete sets
            for {usdcLabel} anytime, claim resolved winnings, and settle markets you launched.
          </p>
        </div>

        <button
          type="button"
          onClick={async () => {
            await Promise.all([refreshBalances(), refreshOutcomePositions()]);
          }}
          className="px-4 py-2 rounded-lg bg-[#272727] hover:bg-[#313131] text-white button-sm inline-flex items-center gap-2 self-start sm:self-auto whitespace-nowrap shrink-0 focus-ring"
        >
          <ArrowsClockwise size={16} className={positionsLoading ? "animate-spin text-ice" : ""} />
          <span>Scan Wallet</span>
        </button>
      </div>

      {/* Wallet Overview Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 font-mono">
        <div className="p-4 rounded-2xl bg-[#181818] border border-white/[0.08]">
          <p className="caption-5 text-white/45">CONNECTED WALLET</p>
          <p className="title-3 text-white mt-1">{shortAddress ?? "Not Connected"}</p>
        </div>
        <div className="p-4 rounded-2xl bg-[#181818] border border-white/[0.08]">
          <p className="caption-5 text-white/45">{usdcLabel} BALANCE</p>
          <p className="title-3 text-ice mt-1">${usdcBalance.toFixed(2)}</p>
        </div>
        <div className="p-4 rounded-2xl bg-[#181818] border border-white/[0.08]">
          <p className="caption-5 text-white/45">SOL GAS</p>
          <p className="title-3 text-white mt-1">{solBalance.toFixed(3)} SOL</p>
        </div>
        <div className="p-4 rounded-2xl bg-[#181818] border border-ice/30">
          <p className="caption-5 text-ice">OUTCOME HOLDINGS</p>
          <p className="title-3 text-long mt-1">${totalEstValue.toFixed(2)}</p>
        </div>
      </div>

      {txNotice && (
        <div
          className={`p-4 rounded-xl border caption-2 flex items-start gap-2.5 ${
            txNotice.ok
              ? "bg-long/10 border-long/35 text-long"
              : "bg-short/10 border-short/35 text-short"
          }`}
        >
          {txNotice.ok ? (
            <CheckCircle size={18} className="shrink-0 mt-0.5" />
          ) : (
            <WarningCircle size={18} className="shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <p>{txNotice.msg}</p>
            {txNotice.sig && (
              <a
                href={getExplorerUrl("tx", txNotice.sig, cluster)}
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

      {!shortAddress ? (
        <div className="p-8 rounded-2xl bg-[#181818] border border-white/[0.08] text-center space-y-4">
          <Wallet size={32} weight="duotone" className="text-ice mx-auto" />
          <h2 className="title-2 text-white">Connect a Solana wallet to inspect on-chain positions</h2>
          <p className="body-6 text-white/55 max-w-md mx-auto">
            Connect Solflare, Phantom, or the Instant Devnet Burner to view live YES/NO balances,
            redeem pairs, and claim winning payouts.
          </p>
          <button
            type="button"
            onClick={connectBurner}
            className="px-5 py-2.5 rounded-xl bg-white text-black hover:bg-ice button-sm ease-parallax-hover focus-ring"
          >
            Connect Instant Devnet Burner
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Active Outcome Token Positions */}
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Coins size={20} className="text-ice" />
                <h2 className="title-2 text-white">YES / NO Outcome Token Holdings</h2>
              </div>
              <span className="caption-4 font-mono text-white/45">
                {outcomePositions.length} POOLS
              </span>
            </div>

            {outcomePositions.length === 0 ? (
              <div className="p-6 rounded-xl bg-[#1F1F1F] border border-white/[0.06] text-center space-y-1.5">
                <p className="title-4 text-white">No $PREDICT outcome tokens detected in this wallet</p>
                <p className="caption-2 text-white/55">
                  Execute a hedge in the Terminal or swap in Markets to populate live on-chain
                  YES/NO positions here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {outcomePositions.map((pos) => (
                  <div
                    key={pos.market.pda}
                    className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="title-3 text-white">{pos.market.name}</span>
                        {pos.market.resolved && (
                          <span className="caption-5 font-mono px-2 py-0.5 rounded bg-ice/15 text-ice uppercase">
                            RESOLVED {pos.market.outcome}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-4 caption-4 font-mono">
                        <span className="text-long">YES: {pos.yesBalance.toFixed(3)}</span>
                        <span className="text-short">NO: {pos.noBalance.toFixed(3)}</span>
                        <span className="text-white/60">
                          Est. Value: ${pos.estimatedValueUsdc.toFixed(2)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {pos.redeemablePairs >= 0.01 && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => handleRedeemPair(pos.market.pda, pos.redeemablePairs)}
                          className="px-3.5 py-2 rounded-lg bg-[#272727] hover:bg-[#313131] text-ice button-sm inline-flex items-center gap-1.5 focus-ring disabled:opacity-40"
                        >
                          <Scales size={15} />
                          <span>
                            {busyId === `redeem-${pos.market.pda}`
                              ? "Redeeming..."
                              : `Redeem ${pos.redeemablePairs.toFixed(2)} Pair`}
                          </span>
                        </button>
                      )}

                      {pos.market.resolved && pos.claimableWinningsUsdc > 0 && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => handleClaimWinnings(pos.market.pda)}
                          className="px-3.5 py-2 rounded-lg bg-long text-black hover:bg-long/90 button-sm inline-flex items-center gap-1.5 focus-ring disabled:opacity-40"
                        >
                          <Trophy size={15} weight="fill" />
                          <span>
                            {busyId === `claim-${pos.market.pda}`
                              ? "Claiming..."
                              : `Claim $${pos.claimableWinningsUsdc.toFixed(2)}`}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Markets Created by Connected Authority (Resolve Controls) */}
          <div className="p-5 sm:p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="title-2 text-white">Markets You Created (Authority Resolution)</h2>
              <span className="caption-4 font-mono text-white/45">{createdByMe.length} CREATED</span>
            </div>

            {createdByMe.length === 0 ? (
              <p className="caption-2 text-white/55">
                Any catalyst markets you deploy from the Create tab will appear here with 1-click
                Resolve YES / Resolve NO controls once expiry passes.
              </p>
            ) : (
              <div className="space-y-3">
                {createdByMe.map((m) => {
                  const expired = m.endTs <= Math.floor(Date.now() / 1000);
                  const oracleCheck = !m.resolved ? verifyThresholdAgainstPhoenix(m.name, phoenix) : null;
                  return (
                    <div
                      key={m.pda}
                      className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <p className="title-4 text-white">{m.name}</p>
                        <p className="caption-5 font-mono text-white/50">
                          {m.resolved
                            ? `Resolved: ${m.outcome?.toUpperCase()}`
                            : expired
                              ? "Expired — Ready to Resolve"
                              : `Active until ${new Date(m.endTs * 1000).toLocaleString()}`}
                        </p>
                        {oracleCheck && (
                          <p className="caption-5 font-mono text-ice">
                            Phoenix Oracle Proof ({oracleCheck.symbol} Mid ${oracleCheck.spot.toFixed(oracleCheck.spot < 10 ? 4 : 2)} vs Strike ${oracleCheck.strike.toLocaleString()}
                            {oracleCheck.slot ? ` · Slot ${oracleCheck.slot}` : ""}) → Suggested:{" "}
                            <span className={oracleCheck.suggested === "yes" ? "text-long" : "text-short"}>
                              {oracleCheck.suggested.toUpperCase()}
                            </span>
                          </p>
                        )}
                      </div>

                      {!m.resolved && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={!expired || busyId !== null}
                            onClick={() => handleResolve(m.pda, "yes")}
                            className="px-3 py-1.5 rounded-lg bg-long/20 border border-long text-long caption-3 font-mono disabled:opacity-35 focus-ring"
                          >
                            Resolve YES
                          </button>
                          <button
                            type="button"
                            disabled={!expired || busyId !== null}
                            onClick={() => handleResolve(m.pda, "no")}
                            className="px-3 py-1.5 rounded-lg bg-short/20 border border-short text-short caption-3 font-mono disabled:opacity-35 focus-ring"
                          >
                            Resolve NO
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
