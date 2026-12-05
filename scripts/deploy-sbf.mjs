import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";

const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const RPC =
  process.env.SOLANA_RPC_URL ||
  "https://parallax-perps.pages.dev/api/rpc?cluster=devnet&provider=helius";
const KEYPAIR_PATH =
  process.env.SOLANA_KEYPAIR || path.join(os.homedir(), ".config", "solana", "id.json");
const PROGRAM_SO = process.env.PROGRAM_SO || "target/deploy/parallax_perps.so";
const PROGRAM_KP = process.env.PROGRAM_KP || "target/deploy/parallax_perps-keypair.json";

function loadKeypair(p) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
}

function ixInitBuffer(buffer, authority) {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(0, 0);
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE,
    keys: [
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: false, isWritable: false },
    ],
    data,
  });
}

function ixWrite(buffer, authority, offset, chunk) {
  const data = Buffer.alloc(16 + chunk.length);
  data.writeUInt32LE(1, 0);
  data.writeUInt32LE(offset, 4);
  data.writeBigUInt64LE(BigInt(chunk.length), 8);
  chunk.copy(data, 16);
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE,
    keys: [
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data,
  });
}

function ixDeployWithMaxDataLen(payer, program, buffer, authority, maxDataLen) {
  const [programData] = PublicKey.findProgramAddressSync([program.toBuffer()], BPF_LOADER_UPGRADEABLE);
  const data = Buffer.alloc(12);
  data.writeUInt32LE(2, 0);
  data.writeBigUInt64LE(BigInt(maxDataLen), 4);
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: programData, isSigner: false, isWritable: true },
      { pubkey: program, isSigner: false, isWritable: true },
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data,
  });
}

function ixCloseBuffer(buffer, recipient, authority) {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(5, 0);
  return new TransactionInstruction({
    programId: BPF_LOADER_UPGRADEABLE,
    keys: [
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: recipient, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data,
  });
}

async function sendConfirm(conn, ixs, signers) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight });
  for (const ix of ixs) tx.add(ix);
  tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return sig;
}

async function main() {
  const payer = loadKeypair(KEYPAIR_PATH);
  const programKp = loadKeypair(PROGRAM_KP);
  const elf = fs.readFileSync(PROGRAM_SO);
  const conn = new Connection(RPC, {
    commitment: "confirmed",
    wsEndpoint: "wss://api.devnet.solana.com/",
  });

  console.log("RPC       :", RPC);
  console.log("Payer     :", payer.publicKey.toBase58());
  console.log("Program ID:", programKp.publicKey.toBase58());
  console.log("ELF bytes :", elf.length, "e_machine=", elf.readUInt16LE(18), "e_flags=", elf.readUInt32LE(48));

  const bufferKp = Keypair.generate();
  const bufferSize = 37 + elf.length;
  const bufferRent = await conn.getMinimumBalanceForRentExemption(bufferSize);
  console.log("1. Creating buffer", bufferKp.publicKey.toBase58(), `(${(bufferRent / 1e9).toFixed(4)} SOL)`);
  await sendConfirm(
    conn,
    [
      SystemProgram.createAccount({
        fromPubkey: payer.publicKey,
        newAccountPubkey: bufferKp.publicKey,
        lamports: bufferRent,
        space: bufferSize,
        programId: BPF_LOADER_UPGRADEABLE,
      }),
      ixInitBuffer(bufferKp.publicKey, payer.publicKey),
    ],
    [payer, bufferKp]
  );

  try {
    // 2. Upload ELF in 900-byte chunks (batches of 16)
    const CHUNK = 900;
    const offsets = [];
    for (let o = 0; o < elf.length; o += CHUNK) offsets.push(o);
    console.log(`2. Uploading ${offsets.length} chunks...`);

    const BATCH = 16;
    for (let i = 0; i < offsets.length; i += BATCH) {
      const slice = offsets.slice(i, i + BATCH);
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
      const sigs = await Promise.all(
        slice.map(async (offset) => {
          const chunk = elf.subarray(offset, Math.min(offset + CHUNK, elf.length));
          const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight });
          tx.add(ixWrite(bufferKp.publicKey, payer.publicKey, offset, chunk));
          tx.sign(payer);
          return conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
        })
      );
      await Promise.all(
        sigs.map((sig) =>
          conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed")
        )
      );
      if ((i / BATCH) % 4 === 0 || i + BATCH >= offsets.length) {
        console.log(`   Uploaded ${Math.min(i + BATCH, offsets.length)}/${offsets.length} chunks`);
      }
    }

    // Verify buffer data matches ELF
    const bufAcc = await conn.getAccountInfo(bufferKp.publicKey, "confirmed");
    const uploaded = bufAcc.data.subarray(37, 37 + elf.length);
    let mismatches = 0;
    for (let j = 0; j < elf.length; j++) if (uploaded[j] !== elf[j]) mismatches++;
    if (mismatches > 0) throw new Error(`Buffer verification failed: ${mismatches} byte mismatches`);
    console.log("   Buffer verified 100% byte-identical!");

    // 3. Finalize DeployWithMaxDataLen
    const progRent = await conn.getMinimumBalanceForRentExemption(36);
    const maxDataLen = elf.length + 16384;
    console.log("3. Finalizing DeployWithMaxDataLen on Devnet...");
    const deploySig = await sendConfirm(
      conn,
      [
        SystemProgram.createAccount({
          fromPubkey: payer.publicKey,
          newAccountPubkey: programKp.publicKey,
          lamports: progRent,
          space: 36,
          programId: BPF_LOADER_UPGRADEABLE,
        }),
        ixDeployWithMaxDataLen(
          payer.publicKey,
          programKp.publicKey,
          bufferKp.publicKey,
          payer.publicKey,
          maxDataLen
        ),
      ],
      [payer, programKp]
    );
    console.log("DEPLOYED SUCCESSFULLY!!");
    console.log("Program ID:", programKp.publicKey.toBase58());
    console.log("Tx        :", `https://explorer.solana.com/tx/${deploySig}?cluster=devnet`);
  } catch (err) {
    console.error("Deploy failed, reclaiming buffer rent...", err.message || err);
    try {
      const closeSig = await sendConfirm(
        conn,
        [ixCloseBuffer(bufferKp.publicKey, payer.publicKey, payer.publicKey)],
        [payer]
      );
      console.log("Buffer reclaimed cleanly:", closeSig);
    } catch (ce) {
      console.error("Could not close buffer:", bufferKp.publicKey.toBase58(), ce.message);
    }
    process.exit(1);
  }
}

main();
