import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  buildInitializeVaultIx,
  buildFundVaultIx,
  decodeVaultState,
  deriveVaultStatePda,
  deriveVaultUsdcPda,
  DEVNET_COLLATERAL_MINT,
  PARALLAX_PERPS_PROGRAM_ID,
} from "../src/lib/parallaxPerpsCodec.ts";

const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const KEYPAIR_PATH =
  process.env.SOLANA_KEYPAIR || path.join(os.homedir(), ".config", "solana", "id.json");

async function main() {
  const secret = JSON.parse(fs.readFileSync(KEYPAIR_PATH, "utf8"));
  const payer = Keypair.fromSecretKey(Uint8Array.from(secret));
  const conn = new Connection(RPC, {
    commitment: "confirmed",
    wsEndpoint: "wss://api.devnet.solana.com/",
  });

  console.log("Program ID:", PARALLAX_PERPS_PROGRAM_ID.toBase58());
  console.log("Authority :", payer.publicKey.toBase58());
  console.log("VaultState:", deriveVaultStatePda().toBase58());
  console.log("VaultUSDC :", deriveVaultUsdcPda().toBase58());

  const existing = await conn.getAccountInfo(deriveVaultStatePda(), "confirmed");
  const ixs = [];
  if (!existing) {
    console.log("Initializing VaultState + VaultUSDC PDA...");
    ixs.push(buildInitializeVaultIx(payer.publicKey, DEVNET_COLLATERAL_MINT));
  } else {
    console.log("VaultState already initialized.");
  }

  const fundAmount = Number(process.env.FUND_USDC ?? 500);
  if (fundAmount > 0) {
    console.log(`Funding vault with ${fundAmount} Devnet mUSDC...`);
    ixs.push(buildFundVaultIx(payer.publicKey, fundAmount, DEVNET_COLLATERAL_MINT));
  }

  if (ixs.length > 0) {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight });
    for (const ix of ixs) tx.add(ix);
    tx.sign(payer);
    const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    console.log("Confirmed tx:", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
  }

  const info = await conn.getAccountInfo(deriveVaultStatePda(), "confirmed");
  const bal = await conn.getTokenAccountBalance(deriveVaultUsdcPda(), "confirmed");
  console.log("Live VaultState:", decodeVaultState(info.data, bal.value.uiAmount ?? 0));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
