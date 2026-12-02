/**
 * Pure Gaussian pm-AMM Math Engine (Paradigm / $PREDICT Dynamic pm-AMM)
 * Plus LMSR, CPMM comparison metrics and Event-Hedged Perps optimizer.
 */

const INV_SQRT_2PI = 0.3989422804014327;
const SQRT_2 = Math.SQRT2;

/** Standard normal PDF: phi(z) = exp(-z^2 / 2) / sqrt(2*pi) */
export function normalPdf(z: number): number {
  return INV_SQRT_2PI * Math.exp(-0.5 * z * z);
}

/** Error function approximation (Abramowitz & Stegun 7.1.26, max error 1.5e-7) */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

/** Standard normal CDF: Phi(z) */
export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / SQRT_2));
}

/** Inverse standard normal CDF: Phi^-1(p) via Acklam's rational approximation */
export function normalInvCdf(pRaw: number): number {
  const p = Math.min(Math.max(pRaw, 1e-7), 1 - 1e-7);
  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.38357751867269e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838;
  const c4 = -2.549732539343734;
  const c5 = 4.374664141464968;
  const c6 = 2.938163982698783;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996;
  const d4 = 3.754408661907416;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}

/** Price from pm-AMM reserves: P = Phi((y - x) / L_eff) */
export function pmAmmPrice(x: number, y: number, lEff: number): number {
  if (lEff <= 0) return 0.5;
  return normalCdf((y - x) / lEff);
}

/** Optimal pm-AMM reserves (x = YES, y = NO) for a given price P and L_eff */
export function pmAmmReserves(price: number, lEff: number): { x: number; y: number } {
  const p = Math.min(Math.max(price, 0.005), 0.995);
  const z = normalInvCdf(p);
  const pdf = normalPdf(z);
  const x = lEff * (z * p + pdf - z);
  const y = lEff * (z * p + pdf);
  return { x: Math.max(x, 0), y: Math.max(y, 0) };
}

/** Pool value V(P) = L_eff * phi(Phi^-1(P)) */
export function pmAmmPoolValue(price: number, lEff: number): number {
  const z = normalInvCdf(price);
  return lEff * normalPdf(z);
}

/**
 * Calibrate L_0 so max(x, y) = depositUsdc at initialPrice and totalDurationSecs.
 * Mirrors on-chain `suggest_l_zero_for_max_reserve`.
 */
export function calibrateLZero(
  depositUsdc: number,
  initialPrice: number,
  durationSecs: number
): number {
  const { x, y } = pmAmmReserves(initialPrice, 1);
  const maxUnitReserve = Math.max(x, y, 1e-6);
  const lEff0 = depositUsdc / maxUnitReserve;
  return lEff0 / Math.sqrt(Math.max(durationSecs, 1));
}

export type SwapDirection =
  | "usdcToYes"
  | "usdcToNo"
  | "yesToUsdc"
  | "noToUsdc"
  | "yesToNo"
  | "noToYes";

export interface SwapQuote {
  amountIn: number;
  feeUsdc: number;
  amountOut: number;
  spotPriceBefore: number;
  spotPriceAfter: number;
  effectivePrice: number;
  priceImpactPct: number;
}

/**
 * Solve pm-AMM invariant (y - x)*Phi((y - x)/L) + L*phi((y - x)/L) - y = 0
 * Given a target new reserve x' (or y'), solve for the paired reserve via Newton-Raphson.
 */
function solveYGivenX(xNew: number, lEff: number, initialGuessY: number): number {
  // Let d = (y - xNew) / L => y = xNew + L*d
  // Invariant: L*d*Phi(d) + L*phi(d) - (xNew + L*d) = 0
  // => f(d) = d*(Phi(d) - 1) + phi(d) - xNew / L = 0
  // f'(d) = Phi(d) - 1 < 0 (strictly decreasing!)
  const target = xNew / lEff;
  let d = (initialGuessY - xNew) / lEff;
  for (let i = 0; i < 40; i++) {
    const cdf = normalCdf(d);
    const pdf = normalPdf(d);
    const f = d * (cdf - 1) + pdf - target;
    const fp = cdf - 1;
    if (Math.abs(fp) < 1e-12) break;
    const step = f / fp;
    d -= step;
    if (Math.abs(step) < 1e-9) break;
  }
  return Math.max(xNew + lEff * d, 0);
}

function solveXGivenY(yNew: number, lEff: number, initialGuessX: number): number {
  // Let d = (yNew - x) / L => x = yNew - L*d
  // Invariant: L*d*Phi(d) + L*phi(d) - yNew = 0
  // => g(d) = d*Phi(d) + phi(d) - yNew / L = 0
  // g'(d) = Phi(d) > 0 (strictly increasing!)
  const target = yNew / lEff;
  let d = (yNew - initialGuessX) / lEff;
  for (let i = 0; i < 40; i++) {
    const cdf = normalCdf(d);
    const pdf = normalPdf(d);
    const g = d * cdf + pdf - target;
    const gp = cdf;
    if (Math.abs(gp) < 1e-12) break;
    const step = g / gp;
    d -= step;
    if (Math.abs(step) < 1e-9) break;
  }
  return Math.max(yNew - lEff * d, 0);
}

/**
 * Exact off-chain quote for all 6 $PREDICT pm-AMM swap directions.
 * Includes the 2% (200 bps) protocol+creator fee on USDC legs.
 */
export function quotePmAmmSwap(
  x: number,
  y: number,
  lEff: number,
  direction: SwapDirection,
  amountIn: number,
  feeBps = 200
): SwapQuote {
  const spotBefore = pmAmmPrice(x, y, lEff);
  if (amountIn <= 0 || lEff <= 0) {
    return {
      amountIn: 0,
      feeUsdc: 0,
      amountOut: 0,
      spotPriceBefore: spotBefore,
      spotPriceAfter: spotBefore,
      effectivePrice: spotBefore,
      priceImpactPct: 0,
    };
  }

  const feeFrac = feeBps / 10_000;

  if (direction === "usdcToYes") {
    // Mint (amountNet) complete pairs (YES + NO), deposit NO into pool, take YES out.
    const feeUsdc = amountIn * feeFrac;
    const netUsdc = amountIn - feeUsdc;
    const yNew = y + netUsdc;
    const xNew = solveXGivenY(yNew, lEff, x);
    const yesFromPool = Math.max(x - xNew, 0);
    const totalYesOut = netUsdc + yesFromPool;
    const spotAfter = pmAmmPrice(xNew, yNew, lEff);
    return {
      amountIn,
      feeUsdc,
      amountOut: totalYesOut,
      spotPriceBefore: spotBefore,
      spotPriceAfter: spotAfter,
      effectivePrice: totalYesOut > 0 ? amountIn / totalYesOut : spotAfter,
      priceImpactPct: Math.abs(spotAfter - spotBefore) * 100,
    };
  }

  if (direction === "usdcToNo") {
    const feeUsdc = amountIn * feeFrac;
    const netUsdc = amountIn - feeUsdc;
    const xNew = x + netUsdc;
    const yNew = solveYGivenX(xNew, lEff, y);
    const noFromPool = Math.max(y - yNew, 0);
    const totalNoOut = netUsdc + noFromPool;
    const spotAfter = pmAmmPrice(xNew, yNew, lEff);
    return {
      amountIn,
      feeUsdc,
      amountOut: totalNoOut,
      spotPriceBefore: spotBefore,
      spotPriceAfter: spotAfter,
      effectivePrice: totalNoOut > 0 ? amountIn / totalNoOut : 1 - spotAfter,
      priceImpactPct: Math.abs(spotAfter - spotBefore) * 100,
    };
  }

  if (direction === "yesToNo") {
    const xNew = x + amountIn;
    const yNew = solveYGivenX(xNew, lEff, y);
    const noOut = Math.max(y - yNew, 0);
    const spotAfter = pmAmmPrice(xNew, yNew, lEff);
    return {
      amountIn,
      feeUsdc: 0,
      amountOut: noOut,
      spotPriceBefore: spotBefore,
      spotPriceAfter: spotAfter,
      effectivePrice: noOut > 0 ? amountIn / noOut : 1,
      priceImpactPct: Math.abs(spotAfter - spotBefore) * 100,
    };
  }

  if (direction === "noToYes") {
    const yNew = y + amountIn;
    const xNew = solveXGivenY(yNew, lEff, x);
    const yesOut = Math.max(x - xNew, 0);
    const spotAfter = pmAmmPrice(xNew, yNew, lEff);
    return {
      amountIn,
      feeUsdc: 0,
      amountOut: yesOut,
      spotPriceBefore: spotBefore,
      spotPriceAfter: spotAfter,
      effectivePrice: yesOut > 0 ? amountIn / yesOut : 1,
      priceImpactPct: Math.abs(spotAfter - spotBefore) * 100,
    };
  }

  if (direction === "yesToUsdc") {
    // Binary search grossUsdc u in [0, amountIn] such that pool swaps (amountIn - u) YES -> u NO,
    // then redeem u complete sets for u USDC.
    let lo = 0;
    let hi = amountIn;
    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      const xNew = x + (amountIn - mid);
      const yNew = solveYGivenX(xNew, lEff, y);
      const noOut = y - yNew;
      if (noOut > mid) lo = mid;
      else hi = mid;
    }
    const grossUsdc = 0.5 * (lo + hi);
    const feeUsdc = grossUsdc * feeFrac;
    const netUsdc = Math.max(grossUsdc - feeUsdc, 0);
    const xNew = x + (amountIn - grossUsdc);
    const yNew = solveYGivenX(xNew, lEff, y);
    const spotAfter = pmAmmPrice(xNew, yNew, lEff);
    return {
      amountIn,
      feeUsdc,
      amountOut: netUsdc,
      spotPriceBefore: spotBefore,
      spotPriceAfter: spotAfter,
      effectivePrice: amountIn > 0 ? netUsdc / amountIn : spotAfter,
      priceImpactPct: Math.abs(spotAfter - spotBefore) * 100,
    };
  }

  // noToUsdc
  let lo = 0;
  let hi = amountIn;
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    const yNew = y + (amountIn - mid);
    const xNew = solveXGivenY(yNew, lEff, x);
    const yesOut = x - xNew;
    if (yesOut > mid) lo = mid;
    else hi = mid;
  }
  const grossUsdc = 0.5 * (lo + hi);
  const feeUsdc = grossUsdc * feeFrac;
  const netUsdc = Math.max(grossUsdc - feeUsdc, 0);
  const yNew = y + (amountIn - grossUsdc);
  const xNew = solveXGivenY(yNew, lEff, x);
  const spotAfter = pmAmmPrice(xNew, yNew, lEff);
  return {
    amountIn,
    feeUsdc,
    amountOut: netUsdc,
    spotPriceBefore: spotBefore,
    spotPriceAfter: spotAfter,
    effectivePrice: amountIn > 0 ? netUsdc / amountIn : 1 - spotAfter,
    priceImpactPct: Math.abs(spotAfter - spotBefore) * 100,
  };
}

/**
 * Normalized Instantaneous Fractional LVR(P) = LVR_t / (V_t / (2*(T-t)))
 * Under Gaussian score dynamics:
 * - pm-AMM: constant 1.0 across ALL P in (0, 1)!
 * - CPMM (x*y=k): V(P) = 2*sqrt(P*(1-P)) => -V''(P)/V(P) = 1 / (4 * P^2 * (1-P)^2)
 *   Normalized LVR_ratio(P) = phi(Phi^-1(P))^2 / (4 * P^2 * (1-P)^2) -> spikes sharply at tails!
 * - LMSR: V(P) = -P*ln(P) - (1-P)*ln(1-P) => -V''(P)/V(P) = 1 / (P*(1-P)*V(P))
 *   Normalized LVR_ratio(P) = phi(Phi^-1(P))^2 / (P*(1-P)*H(P)) -> spikes at extremes!
 */
export function normalizedFractionalLvr(price: number): {
  pmAmm: number;
  lmsr: number;
  cpmm: number;
} {
  const p = Math.min(Math.max(price, 0.02), 0.98);
  const z = normalInvCdf(p);
  const phi2 = normalPdf(z) ** 2;
  const entropy = -(p * Math.log(p) + (1 - p) * Math.log(1 - p));

  const pmAmm = 1.0;
  const cpmm = Math.min(phi2 / (4 * p * p * (1 - p) * (1 - p)), 12);
  const lmsr = Math.min(phi2 / (p * (1 - p) * entropy), 12);

  return { pmAmm, lmsr, cpmm };
}

/**
 * Event-Hedged Perp Calculator:
 * Computes optimal outcome-token hedge on a live pm-AMM pool to protect a leveraged perp
 * against an adverse binary catalyst shock.
 */
export interface EventHedgePlan {
  perpNotional: number;
  liquidationPrice: number;
  shockPrice: number;
  unhedgedShockPnl: number;
  hedgeSide: "yes" | "no";
  hedgeDirection: SwapDirection;
  recommendedHedgeUsdc: number;
  expectedOutcomeTokens: number;
  expectedPayoutOnAdverse: number;
  netHedgedShockPnl: number;
  liquidationProtected: boolean;
  quote: SwapQuote;
}

export function computeEventHedgePlan(params: {
  perpSide: "long" | "short";
  entryPrice: number;
  marginUsdc: number;
  leverage: number;
  adverseShockPct: number; // e.g., 12 for 12% move against position
  adverseEventOutcome: "yes" | "no"; // Which pm-AMM outcome pays $1 if the adverse shock hits
  poolX: number;
  poolY: number;
  poolLEff: number;
  coverageRatio?: number; // 0.5 to 1.0 (default 0.8 = cover 80% of adverse shock loss)
}): EventHedgePlan {
  const {
    perpSide,
    entryPrice,
    marginUsdc,
    leverage,
    adverseShockPct,
    adverseEventOutcome,
    poolX,
    poolY,
    poolLEff,
    coverageRatio = 0.85,
  } = params;

  const perpNotional = marginUsdc * leverage;
  const liqDistance = 1 / Math.max(leverage, 1) * 0.92;
  const liquidationPrice =
    perpSide === "long"
      ? entryPrice * (1 - liqDistance)
      : entryPrice * (1 + liqDistance);

  const shockFrac = adverseShockPct / 100;
  const shockPrice =
    perpSide === "long"
      ? entryPrice * (1 - shockFrac)
      : entryPrice * (1 + shockFrac);

  const rawShockLoss = perpNotional * shockFrac;
  const unhedgedShockPnl = -Math.min(rawShockLoss, marginUsdc);

  const hedgeDirection: SwapDirection =
    adverseEventOutcome === "yes" ? "usdcToYes" : "usdcToNo";

  // Target payout = coverageRatio * rawShockLoss
  // Approximate USDC needed = targetPayout * spotOutcomePrice, refined with 1 step
  const spotYes = pmAmmPrice(poolX, poolY, poolLEff);
  const spotOutcomePrice = adverseEventOutcome === "yes" ? spotYes : 1 - spotYes;
  const targetPayout = Math.min(rawShockLoss * coverageRatio, marginUsdc * 1.15);
  const rawHedgeUsdc = Math.max(
    5,
    Math.min(targetPayout * Math.max(spotOutcomePrice, 0.08), marginUsdc * 0.65)
  );
  const recommendedHedgeUsdc = Math.round(rawHedgeUsdc * 100) / 100;

  const quote = quotePmAmmSwap(
    poolX,
    poolY,
    poolLEff,
    hedgeDirection,
    recommendedHedgeUsdc
  );

  const expectedPayoutOnAdverse = quote.amountOut; // Each winning outcome token pays 1 USDC
  const netHedgedShockPnl =
    unhedgedShockPnl + expectedPayoutOnAdverse - recommendedHedgeUsdc;

  const liquidationProtected =
    netHedgedShockPnl > -marginUsdc * 0.65 ||
    (perpSide === "long" ? shockPrice > liquidationPrice : shockPrice < liquidationPrice);

  return {
    perpNotional,
    liquidationPrice,
    shockPrice,
    unhedgedShockPnl,
    hedgeSide: adverseEventOutcome,
    hedgeDirection,
    recommendedHedgeUsdc,
    expectedOutcomeTokens: quote.amountOut,
    expectedPayoutOnAdverse,
    netHedgedShockPnl,
    liquidationProtected,
    quote,
  };
}
