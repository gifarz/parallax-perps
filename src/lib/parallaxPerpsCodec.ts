import {
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";

// Deployed PARALLAX On-Chain Event-Hedged Perps Anchor Program (Devnet)
export const PARALLAX_PERPS_PROGRAM_ID = new PublicKey(
  "E9F67VKvoBVFcYqsXHQXYEP8g6Kw5iJMNT2gfcXHGQfs"
);
export const DEVNET_COLLATERAL_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"
);
export const SPL_MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"
);

export const PERP_MARKET_SYMBOLS = ["SOL-PERP", "BTC-PERP", "ETH-PERP", "JUP-PERP"] as const;

// Anchor SHA-256 discriminators
const DISC = {
  initializeVault: Uint8Array.from([48, 191, 163, 44, 71, 129, 63, 164]),
  fundVault: Uint8Array.from([26, 33, 207, 242, 119, 108, 134, 73]),
  openHedgedPosition: Uint8Array.from([192, 80, 125, 51, 43, 227, 99, 210]),
  addMargin: Uint8Array.from([211, 238, 238, 90, 223, 228, 228, 76]),
  closePosition: Uint8Array.from([123, 134, 81, 0, 49, 68, 98, 98]),
  vaultStateAcc: Uint8Array.from([228, 196, 82, 165, 98, 210, 235, 152]),
  positionAcc: Uint8Array.from([170, 188, 143, 228, 122, 64, 247, 208]),
};

export interface ParallaxVaultState {
  initialized: boolean;
  authority: string;
  collateralMint: string;
  vaultTokenAccount: string;
  totalPositions: number;
  activePositions: number;
  totalPerpNotionalUsdc: number;
  totalHedgeUsdc: number;
  totalLpDepositedUsdc: number;
  vaultBalanceUsdc: number;
}

export interface OnChainPerpPosition {
  pda: string;
  positionId: number;
  trader: string;
  marketIndex: number;
  symbol: string;
  isLong: boolean;
  marginUsdc: number;
  leverage: number;
  notionalUsdc: number;
  entryPrice: number;
  liquidationPrice: number;
  hedgeMarket: string;
  hedgeIsYes: boolean;
  hedgeStakeUsdc: number;
  openedAt: number;
  closedAt: number;
  exitPrice: number;
  realizedPnlUsdc: number;
  status: "open" | "closed" | "liquidated";
}

export function deriveVaultStatePda(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault_state")],
    PARALLAX_PERPS_PROGRAM_ID
  )[0];
}

export function deriveVaultUsdcPda(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault_usdc")],
    PARALLAX_PERPS_PROGRAM_ID
  )[0];
}

export function derivePositionPda(trader: PublicKey, positionId: number): PublicKey {
  const idBuf = new Uint8Array(8);
  new DataView(idBuf.buffer).setBigUint64(0, BigInt(positionId), true);
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position"), trader.toBuffer(), Buffer.from(idBuf)],
    PARALLAX_PERPS_PROGRAM_ID
  )[0];
}

export function createParallaxMemoIx(tag: string): TransactionInstruction {
  return new TransactionInstruction({
    programId: SPL_MEMO_PROGRAM_ID,
    keys: [],
    data: Buffer.from(tag, "utf8"),
  });
}

function writeU64(view: DataView, offset: number, val: bigint | number) {
  view.setBigUint64(offset, BigInt(val), true);
}

function readU64(view: DataView, offset: number): number {
  return Number(view.getBigUint64(offset, true));
}

function readI64(view: DataView, offset: number): number {
  return Number(view.getBigInt64(offset, true));
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length < b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function decodeVaultState(raw: Uint8Array, vaultBalanceUsdc = 0): ParallaxVaultState | null {
  if (raw.length < 146 || !bytesEqual(raw, DISC.vaultStateAcc)) return null;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  return {
    initialized: true,
    authority: new PublicKey(raw.subarray(8, 40)).toBase58(),
    collateralMint: new PublicKey(raw.subarray(40, 72)).toBase58(),
    vaultTokenAccount: new PublicKey(raw.subarray(72, 104)).toBase58(),
    totalPositions: readU64(view, 104),
    activePositions: readU64(view, 112),
    totalPerpNotionalUsdc: readU64(view, 120) / 1_000_000,
    totalHedgeUsdc: readU64(view, 128) / 1_000_000,
    totalLpDepositedUsdc: readU64(view, 136) / 1_000_000,
    vaultBalanceUsdc,
  };
}

export function decodePosition(pda: PublicKey, raw: Uint8Array): OnChainPerpPosition | null {
  if (raw.length < 158 || !bytesEqual(raw, DISC.positionAcc)) return null;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const marketIndex = raw[48];
  const statusByte = raw[156];
  return {
    pda: pda.toBase58(),
    positionId: readU64(view, 8),
    trader: new PublicKey(raw.subarray(16, 48)).toBase58(),
    marketIndex,
    symbol: PERP_MARKET_SYMBOLS[marketIndex] ?? `PERP-${marketIndex}`,
    isLong: raw[49] === 1,
    marginUsdc: readU64(view, 50) / 1_000_000,
    leverage: raw[58],
    notionalUsdc: readU64(view, 59) / 1_000_000,
    entryPrice: readU64(view, 67) / 1_000_000,
    liquidationPrice: readU64(view, 75) / 1_000_000,
    hedgeMarket: new PublicKey(raw.subarray(83, 115)).toBase58(),
    hedgeIsYes: raw[115] === 1,
    hedgeStakeUsdc: readU64(view, 116) / 1_000_000,
    openedAt: readI64(view, 124),
    closedAt: readI64(view, 132),
    exitPrice: readU64(view, 140) / 1_000_000,
    realizedPnlUsdc: readI64(view, 148) / 1_000_000,
    status: statusByte === 0 ? "open" : statusByte === 2 ? "liquidated" : "closed",
  };
}

export function buildInitializeVaultIx(
  authority: PublicKey,
  collateralMint: PublicKey = DEVNET_COLLATERAL_MINT
): TransactionInstruction {
  return new TransactionInstruction({
    programId: PARALLAX_PERPS_PROGRAM_ID,
    keys: [
      { pubkey: authority, isSigner: true, isWritable: true },
      { pubkey: collateralMint, isSigner: false, isWritable: false },
      { pubkey: deriveVaultStatePda(), isSigner: false, isWritable: true },
      { pubkey: deriveVaultUsdcPda(), isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(DISC.initializeVault),
  });
}

export function buildFundVaultIx(
  funder: PublicKey,
  amountUsdcHuman: number,
  collateralMint: PublicKey = DEVNET_COLLATERAL_MINT
): TransactionInstruction {
  const data = new Uint8Array(16);
  data.set(DISC.fundVault, 0);
  writeU64(new DataView(data.buffer), 8, Math.max(1, Math.round(amountUsdcHuman * 1_000_000)));
  return new TransactionInstruction({
    programId: PARALLAX_PERPS_PROGRAM_ID,
    keys: [
      { pubkey: funder, isSigner: true, isWritable: true },
      { pubkey: deriveVaultStatePda(), isSigner: false, isWritable: true },
      { pubkey: deriveVaultUsdcPda(), isSigner: false, isWritable: true },
      { pubkey: getAssociatedTokenAddressSync(collateralMint, funder), isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(data),
  });
}

export function buildOpenHedgedPositionIx(params: {
  trader: PublicKey;
  positionId: number;
  marketIndex: number;
  isLong: boolean;
  marginUsdcHuman: number;
  leverage: number;
  entryPriceUsd: number;
  hedgeMarket: PublicKey;
  hedgeIsYes: boolean;
  hedgeStakeUsdcHuman: number;
  collateralMint?: PublicKey;
}): { ix: TransactionInstruction; positionPda: PublicKey } {
  const collateralMint = params.collateralMint ?? DEVNET_COLLATERAL_MINT;
  const positionPda = derivePositionPda(params.trader, params.positionId);

  // Args: 8(disc) + 8(id) + 1(mkt) + 1(long) + 8(margin) + 1(lev) + 8(entry) + 32(hedgeMkt) + 1(hedgeYes) + 8(hedgeStake) = 76 bytes
  const data = new Uint8Array(76);
  const view = new DataView(data.buffer);
  data.set(DISC.openHedgedPosition, 0);
  writeU64(view, 8, params.positionId);
  data[16] = params.marketIndex;
  data[17] = params.isLong ? 1 : 0;
  writeU64(view, 18, Math.max(1_000_000, Math.round(params.marginUsdcHuman * 1_000_000)));
  data[26] = Math.min(25, Math.max(2, Math.round(params.leverage)));
  writeU64(view, 27, Math.max(1, Math.round(params.entryPriceUsd * 1_000_000)));
  data.set(params.hedgeMarket.toBytes(), 35);
  data[67] = params.hedgeIsYes ? 1 : 0;
  writeU64(view, 68, Math.max(0, Math.round(params.hedgeStakeUsdcHuman * 1_000_000)));

  const ix = new TransactionInstruction({
    programId: PARALLAX_PERPS_PROGRAM_ID,
    keys: [
      { pubkey: params.trader, isSigner: true, isWritable: true },
      { pubkey: deriveVaultStatePda(), isSigner: false, isWritable: true },
      { pubkey: deriveVaultUsdcPda(), isSigner: false, isWritable: true },
      { pubkey: getAssociatedTokenAddressSync(collateralMint, params.trader), isSigner: false, isWritable: true },
      { pubkey: positionPda, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(data),
  });

  return { ix, positionPda };
}

export function buildAddMarginIx(params: {
  trader: PublicKey;
  positionPda: PublicKey;
  amountUsdcHuman: number;
  collateralMint?: PublicKey;
}): TransactionInstruction {
  const collateralMint = params.collateralMint ?? DEVNET_COLLATERAL_MINT;
  const data = new Uint8Array(16);
  data.set(DISC.addMargin, 0);
  writeU64(new DataView(data.buffer), 8, Math.max(1_000_000, Math.round(params.amountUsdcHuman * 1_000_000)));
  return new TransactionInstruction({
    programId: PARALLAX_PERPS_PROGRAM_ID,
    keys: [
      { pubkey: params.trader, isSigner: true, isWritable: true },
      { pubkey: deriveVaultStatePda(), isSigner: false, isWritable: false },
      { pubkey: deriveVaultUsdcPda(), isSigner: false, isWritable: true },
      { pubkey: getAssociatedTokenAddressSync(collateralMint, params.trader), isSigner: false, isWritable: true },
      { pubkey: params.positionPda, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(data),
  });
}

export function buildClosePositionIx(params: {
  trader: PublicKey;
  positionPda: PublicKey;
  exitPriceUsd: number;
  collateralMint?: PublicKey;
}): TransactionInstruction {
  const collateralMint = params.collateralMint ?? DEVNET_COLLATERAL_MINT;
  const data = new Uint8Array(16);
  data.set(DISC.closePosition, 0);
  writeU64(new DataView(data.buffer), 8, Math.max(1, Math.round(params.exitPriceUsd * 1_000_000)));
  return new TransactionInstruction({
    programId: PARALLAX_PERPS_PROGRAM_ID,
    keys: [
      { pubkey: params.trader, isSigner: true, isWritable: true },
      { pubkey: deriveVaultStatePda(), isSigner: false, isWritable: true },
      { pubkey: deriveVaultUsdcPda(), isSigner: false, isWritable: true },
      { pubkey: getAssociatedTokenAddressSync(collateralMint, params.trader), isSigner: false, isWritable: true },
      { pubkey: params.positionPda, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(data),
  });
}
