import { Connection, LAMPORTS_PER_SOL, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { pmAmmPrice, pmAmmPoolValue, pmAmmReserves, calibrateLZero, quotePmAmmSwap, SwapDirection } from "./pmAmmMath";

// Official $PREDICT pm-AMM Program (Identical binary on Devnet & Mainnet-beta!)
export const PM_AMM_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const DEVNET_USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
export const MAINNET_USDC_MINT = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const PROTOCOL_DAO = new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");
export const DEVNET_FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

export type SolanaCluster = "devnet" | "mainnet-beta";
export type RpcProviderId = "public" | "helius" | "orbitflare";

export interface RpcConfig {
  id: RpcProviderId;
  label: string;
  badge: string;
  description: string;
}

export const RPC_PROVIDER_META: Record<RpcProviderId, RpcConfig> = {
  helius: {
    id: "helius",
    label: "Helius Staked RPC",
    badge: "SPONSOR · MANAGED",
    description: "Pre-configured Helius Developer Plan with staked connections (zero setup)",
  },
  orbitflare: {
    id: "orbitflare",
    label: "OrbitFlare Node",
    badge: "SPONSOR · MANAGED",
    description: "Pre-configured OrbitFlare low-latency Solana RPC edge proxy (zero setup)",
  },
  public: {
    id: "public",
    label: "Solana Public RPC",
    badge: "FALLBACK",
    description: "Standard public Solana cluster endpoint",
  },
};

export function getUsdcMint(cluster: SolanaCluster): PublicKey {
  return cluster === "mainnet-beta" ? MAINNET_USDC_MINT : DEVNET_USDC_MINT;
}

export function getRpcEndpoint(cluster: SolanaCluster, provider: RpcProviderId): string {
  const isBrowser = typeof window !== "undefined";
  const isLocalhost =
    isBrowser &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

  // In production on Cloudflare Pages, route Helius & OrbitFlare through our encrypted Pages Function proxy
  if (isBrowser && !isLocalhost && provider !== "public") {
    return `${window.location.origin}/api/rpc?cluster=${cluster}&provider=${provider}`;
  }

  if (cluster === "mainnet-beta") {
    return "https://api.mainnet-beta.solana.com";
  }
  return "https://api.devnet.solana.com";
}

export function getExplorerUrl(
  type: "tx" | "address",
  value: string,
  cluster: SolanaCluster
): string {
  const suffix = cluster === "devnet" ? "?cluster=devnet" : "";
  return `https://explorer.solana.com/${type}/${value}${suffix}`;
}

export interface LivePmAmmMarket {
  id: string;
  pda: string;
  name: string;
  authority: string;
  yesMint: string;
  noMint: string;
  yesPrice: number;
  noPrice: number;
  reserveYes: number;
  reserveNo: number;
  lZero: number;
  lEff: number;
  poolValueUsdc: number;
  endTs: number;
  lastAccrualTs: number;
  resolved: boolean;
  outcome: "yes" | "no" | null;
  totalLpShares: number;
  isOnChain: boolean;
  category: "Macro" | "Solana" | "Crypto" | "Protocol";
}

export interface WalletOutcomePosition {
  market: LivePmAmmMarket;
  yesBalance: number;
  noBalance: number;
  redeemablePairs: number;
  estimatedValueUsdc: number;
  claimableWinningsUsdc: number;
}

/** Convert Anchor Q64.64 / I80F48 raw BN or BigInt to floating point number */
export function q64ToNumber(val: unknown): number {
  if (val == null) return 0;
  const s =
    typeof val === "object" && "toString" in val
      ? (val as { toString: () => string }).toString()
      : String(val);
  try {
    const bi = BigInt(s);
    const scale = 1n << 48n;
    const whole = Number(bi / scale);
    const frac = Number(bi % scale) / Number(scale);
    return whole + frac;
  } catch {
    return Number(s) || 0;
  }
}

function decodeMarketName(raw: unknown, fallbackId: string): string {
  if (typeof raw === "string") return raw.replace(/\0/g, "").trim() || `Market #${fallbackId}`;
  if (Array.isArray(raw) || raw instanceof Uint8Array) {
    const bytes = Uint8Array.from(raw as number[]);
    const zeroIdx = bytes.indexOf(0);
    const sliced = zeroIdx >= 0 ? bytes.slice(0, zeroIdx) : bytes;
    const decoded = new TextDecoder().decode(sliced).trim();
    return decoded || `Market #${fallbackId}`;
  }
  return `Market #${fallbackId}`;
}

function inferCategory(name: string): LivePmAmmMarket["category"] {
  const lower = name.toLowerCase();
  if (lower.includes("sol") || lower.includes("jup") || lower.includes("phoenix") || lower.includes("solana")) {
    return "Solana";
  }
  if (lower.includes("fomc") || lower.includes("fed") || lower.includes("cpi") || lower.includes("rate")) {
    return "Macro";
  }
  if (lower.includes("btc") || lower.includes("eth") || lower.includes("bitcoin") || lower.includes("crypto")) {
    return "Crypto";
  }
  return "Protocol";
}

export function getFallbackCatalystMarkets(): LivePmAmmMarket[] {
  const now = Math.floor(Date.now() / 1000);
  const specs: Array<{
    id: string;
    name: string;
    yesPrice: number;
    depositUsdc: number;
    daysLeft: number;
    category: LivePmAmmMarket["category"];
  }> = [
    {
      id: "401",
      name: "Will SOL close above $220 before Friday expiry?",
      yesPrice: 0.62,
      depositUsdc: 4850,
      daysLeft: 3.4,
      category: "Solana",
    },
    {
      id: "402",
      name: "Will FOMC cut rates by 25 bps at next meeting?",
      yesPrice: 0.38,
      depositUsdc: 8420,
      daysLeft: 6.2,
      category: "Macro",
    },
    {
      id: "403",
      name: "Will BTC break $115,000 within 7 days?",
      yesPrice: 0.54,
      depositUsdc: 12350,
      daysLeft: 5.8,
      category: "Crypto",
    },
    {
      id: "404",
      name: "Will Solana DEX daily volume exceed $8B this week?",
      yesPrice: 0.71,
      depositUsdc: 3190,
      daysLeft: 4.1,
      category: "Solana",
    },
  ];

  return specs.map((s) => {
    const durationSecs = Math.round(s.daysLeft * 86400);
    const lZero = calibrateLZero(s.depositUsdc, s.yesPrice, durationSecs);
    const lEff = lZero * Math.sqrt(durationSecs);
    const { x, y } = pmAmmReserves(s.yesPrice, lEff);
    return {
      id: s.id,
      pda: `SimulatedPool${s.id}GV1FMGHRYBjQLaghE5fnGuYCu`,
      name: s.name,
      authority: PROTOCOL_DAO.toBase58(),
      yesMint: DEVNET_USDC_MINT.toBase58(),
      noMint: DEVNET_USDC_MINT.toBase58(),
      yesPrice: s.yesPrice,
      noPrice: 1 - s.yesPrice,
      reserveYes: x,
      reserveNo: y,
      lZero,
      lEff,
      poolValueUsdc: pmAmmPoolValue(s.yesPrice, lEff),
      endTs: now + durationSecs,
      lastAccrualTs: now,
      resolved: false,
      outcome: null,
      totalLpShares: s.depositUsdc,
      isOnChain: false,
      category: s.category,
    };
  });
}

export async function fetchLivePmAmmMarkets(
  connection: Connection,
  cluster: SolanaCluster
): Promise<{ markets: LivePmAmmMarket[]; onChainCount: number; latencyMs: number }> {
  const start = performance.now();
  try {
    const usdcMint = getUsdcMint(cluster);
    const readClient = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, usdcMint);
    const rawMarkets = await readClient.fetchAllMarkets(443);
    const latencyMs = Math.round(performance.now() - start);
    const nowSecs = Math.floor(Date.now() / 1000);

    const parsed: LivePmAmmMarket[] = [];
    for (const item of rawMarkets as unknown as Array<{
      publicKey: PublicKey;
      account: Record<string, unknown>;
    }>) {
      try {
        const acc = item.account;
        const collateralMintPk = acc.collateralMint as PublicKey | undefined;
        if (collateralMintPk && collateralMintPk.toBase58 && collateralMintPk.toBase58() !== usdcMint.toBase58()) {
          continue;
        }
        const idStr = String(acc.marketId ?? acc.id ?? item.publicKey.toBase58().slice(0, 6));
        const name = decodeMarketName(acc.name, idStr);
        const endTs = Number(
          (acc.endTs as { toNumber?: () => number })?.toNumber?.() ?? acc.endTs ?? nowSecs + 86400
        );
        const lastAccrualTs = Number(
          (acc.lastAccrualTs as { toNumber?: () => number })?.toNumber?.() ??
            acc.lastAccrualTs ??
            nowSecs
        );
        // On-chain I80F48 values are stored in micro-USDC (6 decimals); divide by 1e6 for human USDC
        const lZero = q64ToNumber(acc.lZero) / 1_000_000;
        const rawX = q64ToNumber(acc.reserveYes) / 1_000_000;
        const rawY = q64ToNumber(acc.reserveNo) / 1_000_000;

        const remainingNow = Math.max(endTs - nowSecs, 1);
        const remainingLast = Math.max(endTs - lastAccrualTs, 1);
        const lEff = lZero * Math.sqrt(remainingNow);
        const lLast = lZero * Math.sqrt(remainingLast);
        const scale = lLast > 0 ? lEff / lLast : 1;

        const reserveYes = Math.max(rawX * scale, 0);
        const reserveNo = Math.max(rawY * scale, 0);
        const yesPrice = lEff > 0 ? pmAmmPrice(reserveYes, reserveNo, lEff) : 0.5;
        const poolVal = lEff > 0 ? pmAmmPoolValue(yesPrice, lEff) : 0;

        const resolvedFlag = Boolean(acc.resolved);
        const outcomeRaw = acc.outcome as Record<string, unknown> | number | null | undefined;
        let outcome: "yes" | "no" | null = null;
        if (resolvedFlag) {
          if (typeof outcomeRaw === "object" && outcomeRaw !== null) {
            if ("yes" in outcomeRaw) outcome = "yes";
            else if ("no" in outcomeRaw) outcome = "no";
          } else if (outcomeRaw === 1) outcome = "yes";
          else if (outcomeRaw === 2) outcome = "no";
        }

        if (lZero <= 0 && !resolvedFlag) continue;

        parsed.push({
          id: idStr,
          pda: item.publicKey.toBase58(),
          name,
          authority: (acc.authority as PublicKey)?.toBase58?.() ?? "",
          yesMint: (acc.yesMint as PublicKey)?.toBase58?.() ?? "",
          noMint: (acc.noMint as PublicKey)?.toBase58?.() ?? "",
          yesPrice,
          noPrice: 1 - yesPrice,
          reserveYes,
          reserveNo,
          lZero,
          lEff,
          poolValueUsdc: poolVal,
          endTs,
          lastAccrualTs,
          resolved: resolvedFlag,
          outcome,
          totalLpShares: q64ToNumber(acc.totalLpShares) / 1_000_000,
          isOnChain: true,
          category: inferCategory(name),
        });
      } catch {
        // Skip malformed legacy accounts
      }
    }

    parsed.sort((a, b) => {
      const aActive = !a.resolved && a.endTs > nowSecs ? 1 : 0;
      const bActive = !b.resolved && b.endTs > nowSecs ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return b.poolValueUsdc - a.poolValueUsdc;
    });

    if (parsed.length === 0) {
      return { markets: getFallbackCatalystMarkets(), onChainCount: 0, latencyMs };
    }

    return { markets: parsed, onChainCount: parsed.length, latencyMs };
  } catch (err) {
    console.warn("pm-AMM fetch fallback:", err);
    return {
      markets: getFallbackCatalystMarkets(),
      onChainCount: 0,
      latencyMs: Math.round(performance.now() - start),
    };
  }
}

export interface WalletSigner {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
}

export function createPmAmmClient(
  connection: Connection,
  wallet: WalletSigner,
  cluster: SolanaCluster
): PmAmmClient {
  const provider = new AnchorProvider(connection, wallet as never, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, getUsdcMint(cluster));
}

export async function fetchWalletBalances(
  connection: Connection,
  pubkey: PublicKey,
  cluster: SolanaCluster
): Promise<{ sol: number; usdc: number }> {
  try {
    const usdcMint = getUsdcMint(cluster);
    const [lamports, ata] = await Promise.all([
      connection.getBalance(pubkey, "confirmed"),
      Promise.resolve(getAssociatedTokenAddressSync(usdcMint, pubkey)),
    ]);
    let usdc = 0;
    try {
      const tokenBal = await connection.getTokenAccountBalance(ata, "confirmed");
      usdc = tokenBal.value.uiAmount ?? 0;
    } catch {
      usdc = 0;
    }
    return { sol: lamports / 1e9, usdc };
  } catch {
    return { sol: 0, usdc: 0 };
  }
}

/**
 * Scan all SPL token accounts owned by the wallet and match YES/NO mints
 * against live $PREDICT pm-AMM markets for real on-chain portfolio tracking.
 */
export async function fetchWalletOutcomePositions(
  connection: Connection,
  pubkey: PublicKey,
  markets: LivePmAmmMarket[]
): Promise<WalletOutcomePosition[]> {
  try {
    const res = await connection.getParsedTokenAccountsByOwner(pubkey, {
      programId: TOKEN_PROGRAM_ID,
    });
    const balByMint = new Map<string, number>();
    for (const item of res.value) {
      const info = item.account.data.parsed?.info as
        | { mint?: string; tokenAmount?: { uiAmount?: number | null } }
        | undefined;
      const mint = info?.mint;
      const uiAmt = info?.tokenAmount?.uiAmount ?? 0;
      if (mint && uiAmt > 0.000001) {
        balByMint.set(mint, uiAmt);
      }
    }

    const positions: WalletOutcomePosition[] = [];
    for (const m of markets) {
      if (!m.isOnChain) continue;
      const yesBal = balByMint.get(m.yesMint) ?? 0;
      const noBal = balByMint.get(m.noMint) ?? 0;
      if (yesBal <= 0 && noBal <= 0) continue;

      const redeemablePairs = Math.min(yesBal, noBal);
      const claimableWinningsUsdc = m.resolved
        ? m.outcome === "yes"
          ? yesBal
          : m.outcome === "no"
            ? noBal
            : 0
        : 0;
      const estimatedValueUsdc = m.resolved
        ? claimableWinningsUsdc
        : yesBal * m.yesPrice + noBal * m.noPrice;

      positions.push({
        market: m,
        yesBalance: yesBal,
        noBalance: noBal,
        redeemablePairs,
        estimatedValueUsdc,
        claimableWinningsUsdc,
      });
    }
    return positions;
  } catch {
    return [];
  }
}

export async function requestDevnetSolAirdrop(
  connection: Connection,
  pubkey: PublicKey
): Promise<{ ok: boolean; message: string }> {
  // Try 0.5 SOL first (less likely to hit Devnet per-request cap), then fallback to 0.2 SOL
  const amounts = [0.5, 0.2];
  for (const sol of amounts) {
    try {
      const sig = await connection.requestAirdrop(pubkey, Math.round(sol * LAMPORTS_PER_SOL));
      await connection.confirmTransaction(sig, "confirmed");
      return { ok: true, message: `${sol} Devnet SOL airdropped for gas fees.` };
    } catch {
      // try next amount
    }
  }
  return {
    ok: false,
    message:
      "Public Solana Devnet SOL faucet is currently rate-limited. Copy your burner address below and claim free Devnet SOL at faucet.solana.com (or connect Solflare with Devnet SOL).",
  };
}

export function formatSolanaError(err: unknown, usdcLabel: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes("may not be used to pay transaction fees") ||
    msg.includes("Attempt to debit an account but found no record of a prior credit")
  ) {
    return "Wallet has 0 SOL for gas fees. Fund Devnet SOL via the Wallet modal or faucet.solana.com, then retry.";
  }
  if (msg.includes("6002") || msg.includes("0x1772") || msg.includes("MarketExpired")) {
    return "This prediction pool has already expired. Pick another active pool from the selector.";
  }
  if (msg.includes("6007") || msg.includes("0x1777") || msg.includes("SlippageExceeded")) {
    return "Pool price moved during submission (SlippageExceeded). Retry to fetch fresh rescaled reserves.";
  }
  if (
    msg.toLowerCase().includes("insufficient funds") ||
    /custom program error:\s*0x1(?![0-9a-fA-F])/i.test(msg)
  ) {
    return `Insufficient ${usdcLabel} or SOL balance for this transaction. (${msg.slice(0, 140)})`;
  }
  return msg;
}

export async function requestDevnetFaucet(
  pubkey: string
): Promise<{ ok: boolean; message: string; tx?: string }> {
  try {
    const res = await fetch(DEVNET_FAUCET_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet: pubkey }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        message: data.error || data.message || `Faucet returned status ${res.status}`,
      };
    }
    return {
      ok: true,
      message: "1,000 mUSDC and Devnet SOL sent to wallet.",
      tx: data.signature || data.tx,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Unable to reach Devnet faucet.",
    };
  }
}

export async function executeOnChainSwap(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  marketPda: string;
  direction: SwapDirection;
  amountInHuman: number;
  expectedOutHuman: number;
  slippageBps?: number;
}): Promise<string> {
  const client = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const marketPubkey = new PublicKey(params.marketPda);
  const amountMicro = Math.max(1, Math.floor(params.amountInHuman * 1_000_000));

  // Fetch fresh on-chain market reserves right before signing so dynamic L_eff(t) never causes SlippageExceeded (6007)
  let freshExpectedOut = params.expectedOutHuman;
  try {
    const acc = (await client.fetchMarket(marketPubkey)) as unknown as Record<string, unknown>;
    const nowSecs = Math.floor(Date.now() / 1000);
    const endTs = Number((acc.endTs as { toNumber?: () => number })?.toNumber?.() ?? acc.endTs ?? nowSecs + 60);
    const lastAccrualTs = Number(
      (acc.lastAccrualTs as { toNumber?: () => number })?.toNumber?.() ?? acc.lastAccrualTs ?? nowSecs
    );
    const lZero = q64ToNumber(acc.lZero) / 1_000_000;
    const rawX = q64ToNumber(acc.reserveYes) / 1_000_000;
    const rawY = q64ToNumber(acc.reserveNo) / 1_000_000;
    const lEff = lZero * Math.sqrt(Math.max(endTs - nowSecs, 1));
    const lLast = lZero * Math.sqrt(Math.max(endTs - lastAccrualTs, 1));
    const scale = lLast > 0 ? lEff / lLast : 1;
    const freshQuote = quotePmAmmSwap(
      Math.max(rawX * scale, 0),
      Math.max(rawY * scale, 0),
      lEff,
      params.direction,
      params.amountInHuman
    );
    if (freshQuote.amountOut > 0) {
      freshExpectedOut = freshQuote.amountOut;
    }
  } catch {
    // Fall back to caller's expectedOutHuman if fetch fails
  }

  const slip = (params.slippageBps ?? 500) / 10_000;
  const minOutMicro = Math.max(0, Math.floor(freshExpectedOut * (1 - slip) * 1_000_000));
  const sig = await client.send.swap(
    marketPubkey,
    params.direction as never,
    amountMicro,
    minOutMicro
  );
  return String(sig);
}

export async function executeOnChainCreateMarket(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  name: string;
  durationSecs: number;
  initialPriceBps: number;
  depositUsdc: number;
}): Promise<{ signature: string; marketPda: string }> {
  const client = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const res = await client.send.createMarket({
    name: params.name.slice(0, 64),
    durationSecs: Math.max(300, Math.floor(params.durationSecs)),
    initialPriceBps: Math.min(9900, Math.max(100, Math.round(params.initialPriceBps))),
    depositUsdc: Math.max(5, params.depositUsdc),
  });
  return {
    signature: String(res.signature),
    marketPda: typeof res.marketPda === "string" ? res.marketPda : String(res.marketPda),
  };
}

export async function executeOnChainDepositLp(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  marketPda: string;
  amountUsdc: number;
}): Promise<string> {
  const client = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const sig = await client.send.depositLiquidity(new PublicKey(params.marketPda), params.amountUsdc);
  return String(sig);
}

export async function executeOnChainClaimResiduals(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  marketPda: string;
}): Promise<string> {
  const client = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const sig = await client.send.claimLpResiduals(new PublicKey(params.marketPda));
  return String(sig);
}

export async function executeOnChainRedeemPair(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  marketPda: string;
  pairAmountHuman: number;
}): Promise<string> {
  const client = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const amountMicro = Math.max(1, Math.floor(params.pairAmountHuman * 1_000_000));
  const sig = await client.send.redeemPair(new PublicKey(params.marketPda), amountMicro);
  return String(sig);
}

export async function executeOnChainClaimWinnings(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  marketPda: string;
}): Promise<string> {
  const client = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const sig = await client.send.claimWinnings(new PublicKey(params.marketPda));
  return String(sig);
}

export async function executeOnChainResolveMarket(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  marketPda: string;
  outcome: "yes" | "no";
}): Promise<string> {
  const client = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const sig = await client.send.resolveMarket(new PublicKey(params.marketPda), params.outcome);
  return String(sig);
}

export async function executeOnChainCreateGroup(params: {
  connection: Connection;
  wallet: WalletSigner;
  cluster: SolanaCluster;
  name: string;
  legNames: string[];
  durationSecs: number;
  budgetPerLegUsdc: number;
  onProgress?: (label: string, step: number) => void;
}): Promise<{ groupId: number; groupPda: string; legMarketIds: number[] }> {
  const client = createPmAmmClient(params.connection, params.wallet, params.cluster);
  const res = await client.flows.createGroup(
    {
      name: params.name.slice(0, 64),
      legNames: params.legNames.map((l) => l.trim().slice(0, 32)).filter(Boolean),
      durationSecs: Math.max(300, Math.floor(params.durationSecs)),
      budgetPerLegUsdc: Math.max(5, params.budgetPerLegUsdc),
    },
    params.onProgress
  );
  return res;
}

export interface ProgramActivityItem {
  signature: string;
  slot: number;
  blockTime: number | null;
  ok: boolean;
}

export async function fetchRecentProgramActivity(
  connection: Connection,
  limit = 7
): Promise<ProgramActivityItem[]> {
  try {
    const sigs = await connection.getSignaturesForAddress(PM_AMM_PROGRAM_ID, { limit }, "confirmed");
    return sigs.map((s) => ({
      signature: s.signature,
      slot: s.slot,
      blockTime: s.blockTime ?? null,
      ok: s.err === null,
    }));
  } catch {
    return [];
  }
}
