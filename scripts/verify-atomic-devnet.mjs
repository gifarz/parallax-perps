import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  Transaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  buildAddMarginIx,
  buildClosePositionIx,
  buildOpenHedgedPositionIx,
  createParallaxMemoIx,
  decodePosition,
  decodeVaultState,
  deriveVaultStatePda,
  deriveVaultUsdcPda,
  DEVNET_COLLATERAL_MINT,
  PARALLAX_PERPS_PROGRAM_ID,
} from "../src/lib/parallaxPerpsCodec.ts";

const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const KEYPAIR_PATH =
  process.env.SOLANA_KEYPAIR || path.join(os.homedir(), ".config", "solana", "id.json");

async function send(conn, payer, ixs) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight });
  for (const ix of ixs) tx.add(ix);
  tx.sign(payer);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return sig;
}

async function main() {
  const secret = JSON.parse(fs.readFileSync(KEYPAIR_PATH, "utf8"));
  const payer = Keypair.fromSecretKey(Uint8Array.from(secret));
  const conn = new Connection(RPC, {
    commitment: "confirmed",
    wsEndpoint: "wss://api.devnet.solana.com/",
  });

  // Fetch live Phoenix SOL mid price
  const phx = await (await fetch("https://perp-api.phoenix.trade/v1/view/orderbook/SOL")).json();
  const solMid = phx.mid ?? phx.bids[0][0];
  console.log("Live Phoenix SOL Mid:", solMid, "Slot:", phx.slot);

  const vsInfo = await conn.getAccountInfo(deriveVaultStatePda(), "confirmed");
  if (!vsInfo) throw new Error("VaultState not initialized — run scripts/init-parallax-vault.mjs first.");
  const vs = decodeVaultState(vsInfo.data, 0);
  console.log("Before open — VaultState totalPositions:", vs.totalPositions);

  // Pick a live $PREDICT market PDA to link
  const pmProg = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
  const accs = await conn.getProgramAccounts(pmProg, {
    commitment: "confirmed",
    filters: [{ dataSize: 443 }],
  });
  const targetMarket = accs[0]?.pubkey ?? pmProg;
  console.log("Linked $PREDICT market PDA:", targetMarket.toBase58());

  // 1. Open on-chain hedged perp position + Memo
  const { ix: openIx, positionPda } = buildOpenHedgedPositionIx({
    trader: payer.publicKey,
    positionId: vs.totalPositions,
    marketIndex: 0,
    isLong: true,
    marginUsdcHuman: 50,
    leverage: 10,
    entryPriceUsd: solMid,
    hedgeMarket: targetMarket,
    hedgeIsYes: false,
    hedgeStakeUsdcHuman: 15,
    collateralMint: DEVNET_COLLATERAL_MINT,
  });

  const openSig = await send(conn, payer, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
    openIx,
    createParallaxMemoIx("parallax:v1:verify_open:SOL-PERP"),
  ]);
  console.log("1. Opened Position PDA:", positionPda.toBase58());
  console.log("   Tx:", `https://explorer.solana.com/tx/${openSig}?cluster=devnet`);

  const posInfo1 = await conn.getAccountInfo(positionPda, "confirmed");
  const pos1 = decodePosition(positionPda, posInfo1.data);
  console.log("   Decoded Position:", {
    id: pos1.positionId,
    symbol: pos1.symbol,
    margin: pos1.marginUsdc,
    notional: pos1.notionalUsdc,
    entry: pos1.entryPrice,
    liq: pos1.liquidationPrice,
  });

  // 2. Defend margin (+10 mUSDC) and verify on-chain liquidation price drops
  const addSig = await send(conn, payer, [
    buildAddMarginIx({
      trader: payer.publicKey,
      positionPda,
      amountUsdcHuman: 10,
      collateralMint: DEVNET_COLLATERAL_MINT,
    }),
    createParallaxMemoIx("parallax:v1:verify_defend_margin"),
  ]);
  const posInfo2 = await conn.getAccountInfo(positionPda, "confirmed");
  const pos2 = decodePosition(positionPda, posInfo2.data);
  console.log("2. Defended margin (+10 mUSDC). Liq moved:", pos1.liquidationPrice, "->", pos2.liquidationPrice);
  console.log("   Tx:", `https://explorer.solana.com/tx/${addSig}?cluster=devnet`);

  // 3. Close position slightly above entry (+1%) and verify settlement
  const exitPrice = +(solMid * 1.01).toFixed(4);
  const closeSig = await send(conn, payer, [
    buildClosePositionIx({
      trader: payer.publicKey,
      positionPda,
      exitPriceUsd: exitPrice,
      collateralMint: DEVNET_COLLATERAL_MINT,
    }),
    createParallaxMemoIx("parallax:v1:verify_close_perp"),
  ]);
  const posInfo3 = await conn.getAccountInfo(positionPda, "confirmed");
  const pos3 = decodePosition(positionPda, posInfo3.data);
  const vaultBal = await conn.getTokenAccountBalance(deriveVaultUsdcPda(), "confirmed");
  console.log("3. Closed position @", exitPrice, "status:", pos3.status, "realizedPnL:", pos3.realizedPnlUsdc, "vaultBal:", vaultBal.value.uiAmount);
  console.log("   Tx:", `https://explorer.solana.com/tx/${closeSig}?cluster=devnet`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
