import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  createPmAmmClient,
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  PROTOCOL_DAO,
  q64ToNumber,
  SolanaCluster,
  WalletSigner,
} from "./solana.ts";
import { quotePmAmmSwap, type SwapDirection } from "./pmAmmMath.ts";
import {
  buildAddMarginIx,
  buildClosePositionIx,
  buildOpenHedgedPositionIx,
  createParallaxMemoIx,
  decodePosition,
  decodeVaultState,
  deriveVaultStatePda,
  deriveVaultUsdcPda,
  OnChainPerpPosition,
  PARALLAX_PERPS_PROGRAM_ID,
  ParallaxVaultState,
  PERP_MARKET_SYMBOLS,
} from "./parallaxPerpsCodec.ts";

export * from "./parallaxPerpsCodec.ts";

export async function fetchParallaxVaultState(
  connection: Connection
): Promise<ParallaxVaultState | null> {
  try {
    const statePda = deriveVaultStatePda();
    const vaultUsdcPda = deriveVaultUsdcPda();
    const [stateInfo, balRes] = await Promise.all([
      connection.getAccountInfo(statePda, "confirmed"),
      connection.getTokenAccountBalance(vaultUsdcPda, "confirmed").catch(() => null),
    ]);
    if (!stateInfo) return null;
    const vaultBal = balRes?.value?.uiAmount ?? 0;
    return decodeVaultState(stateInfo.data, vaultBal);
  } catch {
    return null;
  }
}

export async function fetchTraderPerpPositions(
  connection: Connection,
  trader: PublicKey
): Promise<OnChainPerpPosition[]> {
  try {
    const accounts = await connection.getProgramAccounts(PARALLAX_PERPS_PROGRAM_ID, {
      commitment: "confirmed",
      filters: [
        { dataSize: 158 },
        { memcmp: { offset: 16, bytes: trader.toBase58() } },
      ],
    });
    const decoded: OnChainPerpPosition[] = [];
    for (const acc of accounts) {
      const pos = decodePosition(acc.pubkey, acc.account.data);
      if (pos) decoded.push(pos);
    }
    decoded.sort((a, b) => b.positionId - a.positionId);
    return decoded;
  } catch {
    return [];
  }
}

async function sendSignedTx(
  connection: Connection,
  wallet: WalletSigner,
  instructions: TransactionInstruction[]
): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight });
  for (const ix of instructions) tx.add(ix);
  const signed = await wallet.signTransaction(tx);
  const sig = await connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return sig;
}

/**
 * Execute BOTH legs in ONE SINGLE ATOMIC SOLANA TRANSACTION:
 *   1. `parallax_perps::open_hedged_position` — locks real mUSDC margin in our Anchor Vault PDA
 *   2. `$PREDICT pm-AMM::swap` — buys YES/NO outcome tokens from the live pm-AMM pool
 *   3. `SPL Memo ("parallax:v1:atomic_hedge")` — on-chain protocol attribution tag
 *
 * If either instruction fails, the entire Solana transaction reverts atomically.
 */
export async function executeAtomicPerpAndHedge(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  marketIndex: number;
  isLong: boolean;
  marginUsdcHuman: number;
  leverage: number;
  entryPriceUsd: number;
  hedgeMarketPda: string;
  hedgeDirection: SwapDirection;
  hedgeStakeUsdcHuman: number;
  expectedOutHuman: number;
  slippageBps?: number;
}): Promise<{ signature: string; positionPda: string; positionId: number }> {
  if (params.cluster !== "devnet") {
    throw new Error("Atomic on-chain Perp Vault is deployed on Solana Devnet. Switch cluster to Devnet.");
  }

  const vaultState = await fetchParallaxVaultState(params.connection);
  if (!vaultState?.initialized) {
    throw new Error("PARALLAX Perp Vault is not initialized on this cluster yet.");
  }

  const positionId = vaultState.totalPositions;
  const hedgeMarketPk = new PublicKey(params.hedgeMarketPda);
  const pmClient = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const rawMarket = await pmClient.fetchMarket(hedgeMarketPk);
  if (!rawMarket) throw new Error("Selected $PREDICT pm-AMM market was not found on-chain.");

  const acc = rawMarket as unknown as Record<string, unknown>;
  const authority = acc.authority as PublicKey;
  const collateralMint = (acc.collateralMint as PublicKey) ?? DEVNET_USDC_MINT;
  const yesMint = pmClient.yesMint(hedgeMarketPk);
  const noMint = pmClient.noMint(hedgeMarketPk);

  // Re-quote live reserves right before building the atomic swap instruction
  let freshExpectedOut = params.expectedOutHuman;
  try {
    const nowSecs = Math.floor(Date.now() / 1000);
    const endTs = Number((acc.endTs as { toNumber?: () => number })?.toNumber?.() ?? acc.endTs ?? nowSecs + 3600);
    const lastAccrualTs = Number(
      (acc.lastAccrualTs as { toNumber?: () => number })?.toNumber?.() ?? acc.lastAccrualTs ?? nowSecs
    );
    const lZero = q64ToNumber(acc.lZero) / 1_000_000;
    const rawX = q64ToNumber(acc.reserveYes) / 1_000_000;
    const rawY = q64ToNumber(acc.reserveNo) / 1_000_000;
    const lEff = lZero * Math.sqrt(Math.max(endTs - nowSecs, 1));
    const lLast = lZero * Math.sqrt(Math.max(endTs - lastAccrualTs, 1));
    const scale = lLast > 0 ? lEff / lLast : 1;
    const q = quotePmAmmSwap(
      Math.max(rawX * scale, 0),
      Math.max(rawY * scale, 0),
      lEff,
      params.hedgeDirection,
      params.hedgeStakeUsdcHuman
    );
    if (q.amountOut > 0) freshExpectedOut = q.amountOut;
  } catch {
    // Use caller's quote if rescaling fails
  }

  const hedgeMicro = Math.max(10_000, Math.floor(params.hedgeStakeUsdcHuman * 1_000_000));
  const slip = (params.slippageBps ?? 500) / 10_000;
  const minOutMicro = Math.max(0, Math.floor(freshExpectedOut * (1 - slip) * 1_000_000));

  // Pre-instructions: max Solana compute budget (1.4M CU, matching @pm-amm/sdk CU.HEAVY) + idempotent ATAs
  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    createAssociatedTokenAccountIdempotentInstruction(
      params.wallet.publicKey,
      getAssociatedTokenAddressSync(yesMint, params.wallet.publicKey),
      params.wallet.publicKey,
      yesMint
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.wallet.publicKey,
      getAssociatedTokenAddressSync(noMint, params.wallet.publicKey),
      params.wallet.publicKey,
      noMint
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.wallet.publicKey,
      getAssociatedTokenAddressSync(collateralMint, PROTOCOL_DAO, true),
      PROTOCOL_DAO,
      collateralMint
    ),
  ];

  if (!authority.equals(params.wallet.publicKey)) {
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(
        params.wallet.publicKey,
        getAssociatedTokenAddressSync(collateralMint, authority, true),
        authority,
        collateralMint
      )
    );
  }

  // Leg 1: PARALLAX Perp Vault open_hedged_position
  const { ix: perpIx, positionPda } = buildOpenHedgedPositionIx({
    trader: params.wallet.publicKey,
    positionId,
    marketIndex: params.marketIndex,
    isLong: params.isLong,
    marginUsdcHuman: params.marginUsdcHuman,
    leverage: params.leverage,
    entryPriceUsd: params.entryPriceUsd,
    hedgeMarket: hedgeMarketPk,
    hedgeIsYes: params.hedgeDirection === "usdcToYes",
    hedgeStakeUsdcHuman: params.hedgeStakeUsdcHuman,
    collateralMint,
  });
  ixs.push(perpIx);

  // Leg 2: $PREDICT pm-AMM swap (atomic in the exact same transaction!)
  const swapIx = await pmClient.ix.swap({
    signer: params.wallet.publicKey,
    market: hedgeMarketPk,
    direction: params.hedgeDirection as never,
    amountIn: hedgeMicro,
    minOutput: minOutMicro,
    creatorAuthority: authority,
    collateralMint,
  });
  ixs.push(swapIx);

  // Attribution memo for on-chain protocol analytics
  ixs.push(createParallaxMemoIx(`parallax:v1:atomic_hedge:${PERP_MARKET_SYMBOLS[params.marketIndex] ?? "PERP"}`));

  const signature = await sendSignedTx(params.connection, params.wallet, ixs);
  return { signature, positionPda: positionPda.toBase58(), positionId };
}

export async function executeClosePerpPosition(params: {
  connection: Connection;
  wallet: WalletSigner;
  positionPda: string;
  exitPriceUsd: number;
}): Promise<string> {
  const closeIx = buildClosePositionIx({
    trader: params.wallet.publicKey,
    positionPda: new PublicKey(params.positionPda),
    exitPriceUsd: params.exitPriceUsd,
  });
  return sendSignedTx(params.connection, params.wallet, [
    closeIx,
    createParallaxMemoIx("parallax:v1:close_perp"),
  ]);
}

export async function executeAddPerpMargin(params: {
  connection: Connection;
  wallet: WalletSigner;
  positionPda: string;
  amountUsdcHuman: number;
}): Promise<string> {
  const addIx = buildAddMarginIx({
    trader: params.wallet.publicKey,
    positionPda: new PublicKey(params.positionPda),
    amountUsdcHuman: params.amountUsdcHuman,
  });
  return sendSignedTx(params.connection, params.wallet, [
    addIx,
    createParallaxMemoIx("parallax:v1:defend_margin"),
  ]);
}

export interface AttributedTxItem {
  signature: string;
  slot: number;
  blockTime: number | null;
  memo: string;
  ok: boolean;
}

export interface ProtocolTractionSnapshot {
  vaultState: ParallaxVaultState | null;
  allPositions: OnChainPerpPosition[];
  uniqueTraders: number;
  parallaxPmAmmTxCount: number;
  totalScannedPmAmmTxs: number;
  recentAttributedTxs: AttributedTxItem[];
}

export async function fetchProtocolTraction(
  connection: Connection,
  cluster: SolanaCluster
): Promise<ProtocolTractionSnapshot> {
  const [vaultState, posAccounts, perpSigs, pmSigs] = await Promise.all([
    cluster === "devnet" ? fetchParallaxVaultState(connection) : Promise.resolve(null),
    cluster === "devnet"
      ? connection
          .getProgramAccounts(PARALLAX_PERPS_PROGRAM_ID, {
            commitment: "confirmed",
            filters: [{ dataSize: 158 }],
          })
          .catch(() => [])
      : Promise.resolve([]),
    cluster === "devnet"
      ? connection
          .getSignaturesForAddress(PARALLAX_PERPS_PROGRAM_ID, { limit: 100 }, "confirmed")
          .catch(() => [])
      : Promise.resolve([]),
    connection
      .getSignaturesForAddress(PM_AMM_PROGRAM_ID, { limit: 250 }, "confirmed")
      .catch(() => []),
  ]);

  const allPositions: OnChainPerpPosition[] = [];
  const traders = new Set<string>();
  for (const acc of posAccounts) {
    const pos = decodePosition(acc.pubkey, acc.account.data);
    if (pos) {
      allPositions.push(pos);
      traders.add(pos.trader);
    }
  }
  allPositions.sort((a, b) => b.positionId - a.positionId);

  const seenSigs = new Set<string>();
  const attributed: AttributedTxItem[] = [];
  for (const s of [...perpSigs, ...pmSigs]) {
    if (seenSigs.has(s.signature)) continue;
    if (s.memo && s.memo.includes("parallax:v1")) {
      seenSigs.add(s.signature);
      attributed.push({
        signature: s.signature,
        slot: s.slot,
        blockTime: s.blockTime ?? null,
        memo: s.memo,
        ok: s.err === null,
      });
    }
  }
  attributed.sort((a, b) => b.slot - a.slot);

  return {
    vaultState,
    allPositions,
    uniqueTraders: traders.size,
    parallaxPmAmmTxCount: attributed.length,
    totalScannedPmAmmTxs: perpSigs.length + pmSigs.length,
    recentAttributedTxs: attributed.slice(0, 20),
  };
}
