import test from "node:test";
import assert from "node:assert/strict";
import { PublicKey } from "@solana/web3.js";
import {
  PARALLAX_PERPS_PROGRAM_ID,
  buildOpenHedgedPositionIx,
  buildAddMarginIx,
  buildClosePositionIx,
  decodeVaultState,
  decodePosition,
  deriveVaultStatePda,
  deriveVaultUsdcPda,
  derivePositionPda,
  createParallaxMemoIx,
} from "../src/lib/parallaxPerpsCodec.ts";

test("PDA derivations are deterministic and off-curve", () => {
  const vaultState = deriveVaultStatePda();
  const vaultUsdc = deriveVaultUsdcPda();
  const trader = new PublicKey("5JjyW9jbGrsm4MyyDRAG1AAtVY7DNPfqBQSVPgsL2QAi");
  const pos0 = derivePositionPda(trader, 0);
  const pos1 = derivePositionPda(trader, 1);

  assert.equal(PublicKey.isOnCurve(vaultState), false);
  assert.equal(PublicKey.isOnCurve(vaultUsdc), false);
  assert.equal(PublicKey.isOnCurve(pos0), false);
  assert.notEqual(pos0.toBase58(), pos1.toBase58());
});

test("buildOpenHedgedPositionIx encodes exact 76-byte Anchor instruction layout", () => {
  const trader = new PublicKey("5JjyW9jbGrsm4MyyDRAG1AAtVY7DNPfqBQSVPgsL2QAi");
  const hedgeMarket = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
  const { ix, positionPda } = buildOpenHedgedPositionIx({
    trader,
    positionId: 7,
    marketIndex: 0,
    isLong: true,
    marginUsdcHuman: 100,
    leverage: 10,
    entryPriceUsd: 57.25,
    hedgeMarket,
    hedgeIsYes: false,
    hedgeStakeUsdcHuman: 35.5,
  });

  assert.equal(ix.programId.toBase58(), PARALLAX_PERPS_PROGRAM_ID.toBase58());
  assert.equal(ix.data.length, 76);
  assert.equal(ix.keys.length, 7);
  assert.equal(ix.keys[4].pubkey.toBase58(), positionPda.toBase58());

  const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
  assert.equal(Number(view.getBigUint64(8, true)), 7);
  assert.equal(ix.data[16], 0);
  assert.equal(ix.data[17], 1);
  assert.equal(Number(view.getBigUint64(18, true)), 100_000_000);
  assert.equal(ix.data[26], 10);
  assert.equal(Number(view.getBigUint64(27, true)), 57_250_000);
  assert.equal(new PublicKey(ix.data.subarray(35, 67)).toBase58(), hedgeMarket.toBase58());
  assert.equal(ix.data[67], 0);
  assert.equal(Number(view.getBigUint64(68, true)), 35_500_000);
});

test("add_margin, close_position, and memo instruction encoding", () => {
  const trader = new PublicKey("5JjyW9jbGrsm4MyyDRAG1AAtVY7DNPfqBQSVPgsL2QAi");
  const posPda = derivePositionPda(trader, 0);

  const addIx = buildAddMarginIx({ trader, positionPda: posPda, amountUsdcHuman: 25 });
  assert.equal(addIx.data.length, 16);
  assert.equal(Number(new DataView(addIx.data.buffer, addIx.data.byteOffset).getBigUint64(8, true)), 25_000_000);

  const closeIx = buildClosePositionIx({ trader, positionPda: posPda, exitPriceUsd: 62.5 });
  assert.equal(closeIx.data.length, 16);
  assert.equal(Number(new DataView(closeIx.data.buffer, closeIx.data.byteOffset).getBigUint64(8, true)), 62_500_000);

  const memoIx = createParallaxMemoIx("parallax:v1:atomic_hedge:SOL-PERP");
  assert.equal(memoIx.keys.length, 0);
  assert.equal(Buffer.from(memoIx.data).toString("utf8"), "parallax:v1:atomic_hedge:SOL-PERP");
});

test("decodeVaultState and decodePosition round-trip exact 146-byte and 158-byte layouts", () => {
  const authority = new PublicKey("5JjyW9jbGrsm4MyyDRAG1AAtVY7DNPfqBQSVPgsL2QAi");
  const mint = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
  const vault = deriveVaultUsdcPda();

  const vsBuf = new Uint8Array(146);
  vsBuf.set([228, 196, 82, 165, 98, 210, 235, 152], 0);
  vsBuf.set(authority.toBytes(), 8);
  vsBuf.set(mint.toBytes(), 40);
  vsBuf.set(vault.toBytes(), 72);
  const vsView = new DataView(vsBuf.buffer);
  vsView.setBigUint64(104, 12n, true);
  vsView.setBigUint64(112, 4n, true);
  vsView.setBigUint64(120, 48_000_000_000n, true);
  vsView.setBigUint64(128, 1_500_000_000n, true);
  vsView.setBigUint64(136, 1_000_000_000n, true);

  const vs = decodeVaultState(vsBuf, 1450);
  assert.ok(vs);
  assert.equal(vs.totalPositions, 12);
  assert.equal(vs.activePositions, 4);
  assert.equal(vs.totalPerpNotionalUsdc, 48000);
  assert.equal(vs.totalHedgeUsdc, 1500);
  assert.equal(vs.vaultBalanceUsdc, 1450);

  const posPda = derivePositionPda(authority, 3);
  const pBuf = new Uint8Array(158);
  pBuf.set([170, 188, 143, 228, 122, 64, 247, 208], 0);
  const pView = new DataView(pBuf.buffer);
  pView.setBigUint64(8, 3n, true);
  pBuf.set(authority.toBytes(), 16);
  pBuf[48] = 0; // SOL-PERP
  pBuf[49] = 1; // Long
  pView.setBigUint64(50, 100_000_000n, true);
  pBuf[58] = 10;
  pView.setBigUint64(59, 1_000_000_000n, true);
  pView.setBigUint64(67, 57_000_000n, true);
  pView.setBigUint64(75, 51_756_000n, true);
  pBuf.set(mint.toBytes(), 83);
  pBuf[115] = 0;
  pView.setBigUint64(116, 40_000_000n, true);
  pView.setBigInt64(124, 1796000000n, true);
  pView.setBigInt64(148, -12_500_000n, true);
  pBuf[156] = 0; // Open

  const decoded = decodePosition(posPda, pBuf);
  assert.ok(decoded);
  assert.equal(decoded.positionId, 3);
  assert.equal(decoded.symbol, "SOL-PERP");
  assert.equal(decoded.isLong, true);
  assert.equal(decoded.marginUsdc, 100);
  assert.equal(decoded.notionalUsdc, 1000);
  assert.equal(decoded.entryPrice, 57);
  assert.equal(decoded.liquidationPrice, 51.756);
  assert.equal(decoded.realizedPnlUsdc, -12.5);
  assert.equal(decoded.status, "open");
});
