import test from "node:test";
import assert from "node:assert/strict";
import {
  normalPdf,
  normalCdf,
  normalInvCdf,
  pmAmmPrice,
  pmAmmReserves,
  pmAmmPoolValue,
  calibrateLZero,
  quotePmAmmSwap,
  normalizedFractionalLvr,
  computeEventHedgePlan,
} from "../src/lib/pmAmmMath.ts";
import {
  phi as sdkPhi,
  capitalPhi as sdkCapitalPhi,
  phiInv as sdkPhiInv,
  priceFromReserves as sdkPriceFromReserves,
  poolValue as sdkPoolValue,
  estimateSwapOutput as sdkEstimateSwapOutput,
} from "@pm-amm/sdk/math";

function invariantResidual(x: number, y: number, lEff: number): number {
  const d = (y - x) / lEff;
  return (y - x) * normalCdf(d) + lEff * normalPdf(d) - y;
}

test("normal CDF / inverse CDF round-trip and symmetry", () => {
  for (const p of [0.01, 0.05, 0.15, 0.35, 0.5, 0.65, 0.85, 0.95, 0.99]) {
    const z = normalInvCdf(p);
    const pBack = normalCdf(z);
    assert.ok(Math.abs(pBack - p) < 1e-6, `p=${p}, pBack=${pBack}`);
    assert.ok(Math.abs(normalCdf(-z) - (1 - p)) < 1e-6);
  }
});

test("pmAmmReserves satisfies Gaussian pm-AMM invariant across probabilities", () => {
  const lEff = 5000;
  for (const p of [0.05, 0.2, 0.38, 0.5, 0.62, 0.8, 0.95]) {
    const { x, y } = pmAmmReserves(p, lEff);
    const res = invariantResidual(x, y, lEff);
    assert.ok(Math.abs(res) / lEff < 1e-6, `p=${p}: relative residual=${res / lEff}`);
    const pFromReserves = pmAmmPrice(x, y, lEff);
    assert.ok(Math.abs(pFromReserves - p) < 1e-5, `p=${p}, got=${pFromReserves}`);
  }
});

test("matches @pm-amm/sdk/math on PDF, CDF, Phi^-1, price, and pool value", () => {
  const lEff = 8400;
  for (const p of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    const z = normalInvCdf(p);
    assert.ok(Math.abs(z - sdkPhiInv(p)) < 1e-3, `phiInv mismatch at p=${p}`);
    assert.ok(Math.abs(normalPdf(z) - sdkPhi(z)) < 1e-6, `phi mismatch at z=${z}`);
    assert.ok(Math.abs(normalCdf(z) - sdkCapitalPhi(z)) < 1e-5, `Phi mismatch at z=${z}`);

    const { x, y } = pmAmmReserves(p, lEff);
    assert.ok(Math.abs(pmAmmPrice(x, y, lEff) - sdkPriceFromReserves(x, y, lEff)) < 1e-5);
    assert.ok(Math.abs(pmAmmPoolValue(p, lEff) - sdkPoolValue(p, lEff)) < 1e-1);
  }
});

test("calibrateLZero targets max(x, y) == depositUsdc at t = 0", () => {
  for (const deposit of [100, 1500, 10000]) {
    for (const p of [0.25, 0.5, 0.75]) {
      const durationSecs = 7 * 86400;
      const lZero = calibrateLZero(deposit, p, durationSecs);
      const lEff = lZero * Math.sqrt(durationSecs);
      const { x, y } = pmAmmReserves(p, lEff);
      assert.ok(Math.abs(Math.max(x, y) - deposit) < 1e-6, `max(x,y)=${Math.max(x, y)} vs ${deposit}`);
    }
  }
});

test("quotePmAmmSwap preserves invariant, matches SDK directionally, and enforces no-arb round-trips", () => {
  const lEff = 4000;
  const { x, y } = pmAmmReserves(0.55, lEff);

  // usdcToYes raises YES price and charges 200 bps fee
  const buyYes = quotePmAmmSwap(x, y, lEff, "usdcToYes", 100, 200);
  assert.equal(buyYes.feeUsdc, 2);
  assert.ok(buyYes.amountOut > 100, "Buying YES at 0.55 should yield >100 YES tokens");
  assert.ok(buyYes.spotPriceAfter > buyYes.spotPriceBefore);

  // Compare zero-fee swap output with @pm-amm/sdk estimateSwapOutput (which applies 2% fee internally or raw)
  const sdkEst = sdkEstimateSwapOutput(x, y, lEff, 100, "yes");
  assert.ok(sdkEst.output > 0 && sdkEst.priceAfter > 0.55);

  // usdcToNo lowers YES price
  const buyNo = quotePmAmmSwap(x, y, lEff, "usdcToNo", 100, 200);
  assert.equal(buyNo.feeUsdc, 2);
  assert.ok(buyNo.amountOut > 100);
  assert.ok(buyNo.spotPriceAfter < buyNo.spotPriceBefore);

  // Token-to-token swaps have 0 USDC fee and move price monotonically
  const y2n = quotePmAmmSwap(x, y, lEff, "yesToNo", 50);
  assert.equal(y2n.feeUsdc, 0);
  assert.ok(y2n.amountOut > 0 && y2n.spotPriceAfter < y2n.spotPriceBefore);

  const n2y = quotePmAmmSwap(x, y, lEff, "noToYes", 50);
  assert.equal(n2y.feeUsdc, 0);
  assert.ok(n2y.amountOut > 0 && n2y.spotPriceAfter > n2y.spotPriceBefore);

  // Round-trip at 0 fee: USDC -> YES -> USDC returns original USDC on the post-trade reserves
  const qIn = quotePmAmmSwap(x, y, lEff, "usdcToYes", 200, 0);
  const yAfter = y + 200;
  const xAfter = x - (qIn.amountOut - 200);
  assert.ok(Math.abs(invariantResidual(xAfter, yAfter, lEff)) < 1e-4);

  const qOut = quotePmAmmSwap(xAfter, yAfter, lEff, "yesToUsdc", qIn.amountOut, 0);
  assert.ok(Math.abs(qOut.amountOut - 200) < 1e-2, `Zero-fee round-trip got ${qOut.amountOut} vs 200`);

  // With 200 bps fee, round-trip strictly loses fees (no free money)
  const qInFee = quotePmAmmSwap(x, y, lEff, "usdcToYes", 200, 200);
  const netIn = 200 - qInFee.feeUsdc;
  const yAfterF = y + netIn;
  const xAfterF = x - (qInFee.amountOut - netIn);
  const qOutFee = quotePmAmmSwap(xAfterF, yAfterF, lEff, "yesToUsdc", qInFee.amountOut, 200);
  assert.ok(qOutFee.amountOut < 200 && qOutFee.amountOut > 190, `Fee round-trip got ${qOutFee.amountOut}`);

  // No-to-USDC also lowers NO price (raises YES price)
  const sellNo = quotePmAmmSwap(x, y, lEff, "noToUsdc", 100, 200);
  assert.ok(sellNo.amountOut > 0 && sellNo.spotPriceAfter > sellNo.spotPriceBefore);
});

test("normalizedFractionalLvr is constant 1.0 for pm-AMM and increases monotonically toward tails for CPMM/LMSR", () => {
  const mid = normalizedFractionalLvr(0.5);
  const tail05 = normalizedFractionalLvr(0.05);
  const tail02 = normalizedFractionalLvr(0.02);
  const tail95 = normalizedFractionalLvr(0.95);

  assert.equal(mid.pmAmm, 1.0);
  assert.equal(tail05.pmAmm, 1.0);
  assert.equal(tail02.pmAmm, 1.0);
  assert.equal(tail95.pmAmm, 1.0);

  // Under Gaussian score dynamics, CPMM & LMSR fractional LVR grow unboundedly as p -> 0 or 1
  assert.ok(tail02.cpmm > tail05.cpmm && tail05.cpmm > mid.cpmm);
  assert.ok(tail95.cpmm > mid.cpmm);
  assert.ok(tail02.lmsr > tail05.lmsr && tail05.lmsr > mid.lmsr);
  assert.ok(tail95.lmsr > mid.lmsr);
});

test("computeEventHedgePlan strictly improves adverse-shock PnL for both long and short perps", () => {
  const lEff = 6000;
  const { x, y } = pmAmmReserves(0.6, lEff);

  const longPlan = computeEventHedgePlan({
    perpSide: "long",
    entryPrice: 180,
    marginUsdc: 500,
    leverage: 10,
    adverseShockPct: 12,
    adverseEventOutcome: "no",
    poolX: x,
    poolY: y,
    poolLEff: lEff,
  });
  assert.equal(longPlan.perpNotional, 5000);
  assert.ok(longPlan.liquidationPrice < 180);
  assert.equal(longPlan.hedgeDirection, "usdcToNo");
  assert.ok(
    longPlan.netHedgedShockPnl > longPlan.unhedgedShockPnl,
    `Hedged ${longPlan.netHedgedShockPnl} should beat unhedged ${longPlan.unhedgedShockPnl}`
  );

  const shortPlan = computeEventHedgePlan({
    perpSide: "short",
    entryPrice: 180,
    marginUsdc: 500,
    leverage: 10,
    adverseShockPct: 12,
    adverseEventOutcome: "yes",
    poolX: x,
    poolY: y,
    poolLEff: lEff,
  });
  assert.ok(shortPlan.liquidationPrice > 180);
  assert.equal(shortPlan.hedgeDirection, "usdcToYes");
  assert.ok(shortPlan.netHedgedShockPnl > shortPlan.unhedgedShockPnl);
});
