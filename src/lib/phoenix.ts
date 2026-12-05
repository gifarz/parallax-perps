/**
 * Live Phoenix Perps market data & CLOB orderbook client.
 *
 * Reads directly from Phoenix Perps public REST API (CORS *, no API key):
 *   - GET https://perp-api.phoenix.trade/v1/view/markets
 *   - GET https://perp-api.phoenix.trade/v1/view/orderbook/{symbol}
 *
 * Every price, spread, orderbook level, open interest, and Solana slot shown in
 * the UI comes directly from Phoenix Perps — no synthetic books or hardcoded numbers.
 */

export const PHOENIX_API_URL = "https://perp-api.phoenix.trade";

export interface PerpMarketSpec {
  symbol: string;       // Display symbol e.g. "SOL-PERP"
  phoenixSymbol: string; // Phoenix API symbol e.g. "SOL"
  name: string;
}

export const PERP_MARKETS: PerpMarketSpec[] = [
  { symbol: "SOL-PERP", phoenixSymbol: "SOL", name: "Solana" },
  { symbol: "BTC-PERP", phoenixSymbol: "BTC", name: "Bitcoin" },
  { symbol: "ETH-PERP", phoenixSymbol: "ETH", name: "Ethereum" },
  { symbol: "JUP-PERP", phoenixSymbol: "JUP", name: "Jupiter" },
];

export interface OrderbookLevel {
  price: number;
  size: number;
  depthPct: number;
}

export interface LivePhoenixMarket {
  symbol: string;
  phoenixSymbol: string;
  mid: number | null;
  bestBid: number | null;
  bestAsk: number | null;
  spreadBps: number | null;
  slot: number | null;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  openInterestBase: number | null;
  openInterestUsd: number | null;
  maxLeverage: number | null;
  takerFeeBps: number | null;
  makerFeeBps: number | null;
  isLive: boolean;
}

interface PhoenixOrderbookResponse {
  slot?: number;
  symbol?: string;
  mid?: number;
  bids?: Array<[number, number]>;
  asks?: Array<[number, number]>;
}

interface PhoenixMarketsResponse {
  slot?: number;
  markets?: Array<{
    symbol: string;
    openInterest?: { ui?: string };
    leverageTiers?: Array<{ maxLeverage?: number }>;
    fees?: { takerFeeMicro?: number; makerFeeMicro?: number };
  }>;
}

export function emptyPhoenixMarket(spec: PerpMarketSpec): LivePhoenixMarket {
  return {
    symbol: spec.symbol,
    phoenixSymbol: spec.phoenixSymbol,
    mid: null,
    bestBid: null,
    bestAsk: null,
    spreadBps: null,
    slot: null,
    bids: [],
    asks: [],
    openInterestBase: null,
    openInterestUsd: null,
    maxLeverage: null,
    takerFeeBps: null,
    makerFeeBps: null,
    isLive: false,
  };
}

let marketsMetaCache: {
  fetchedAt: number;
  bySymbol: Map<string, { oiBase: number | null; maxLev: number | null; takerBps: number | null; makerBps: number | null }>;
} | null = null;

async function fetchMarketsMetadata() {
  const now = Date.now();
  if (marketsMetaCache && now - marketsMetaCache.fetchedAt < 30_000) {
    return marketsMetaCache.bySymbol;
  }
  const bySymbol = new Map<
    string,
    { oiBase: number | null; maxLev: number | null; takerBps: number | null; makerBps: number | null }
  >();
  try {
    const res = await fetch(`${PHOENIX_API_URL}/v1/view/markets`, { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as PhoenixMarketsResponse;
      for (const m of json.markets ?? []) {
        const oi = m.openInterest?.ui != null ? Number(m.openInterest.ui) : null;
        const maxLev = m.leverageTiers?.[0]?.maxLeverage ?? null;
        const takerBps = m.fees?.takerFeeMicro != null ? m.fees.takerFeeMicro / 100 : null;
        const makerBps = m.fees?.makerFeeMicro != null ? m.fees.makerFeeMicro / 100 : null;
        bySymbol.set(m.symbol, {
          oiBase: oi !== null && Number.isFinite(oi) ? oi : null,
          maxLev,
          takerBps,
          makerBps,
        });
      }
      marketsMetaCache = { fetchedAt: now, bySymbol };
    }
  } catch {
    // Non-fatal; orderbooks still load independently
  }
  return bySymbol;
}

function normalizeLevels(raw: Array<[number, number]> | undefined, topN = 5): OrderbookLevel[] {
  const sliced = (raw ?? [])
    .slice(0, topN)
    .filter((lvl) => Array.isArray(lvl) && Number.isFinite(lvl[0]) && Number.isFinite(lvl[1]) && lvl[1] > 0);
  const maxSize = Math.max(...sliced.map((l) => l[1]), 1e-9);
  return sliced.map(([price, size]) => ({
    price,
    size,
    depthPct: Math.max(8, Math.min(100, (size / maxSize) * 100)),
  }));
}

export async function fetchPhoenixMarkets(): Promise<Record<string, LivePhoenixMarket>> {
  const result: Record<string, LivePhoenixMarket> = {};
  for (const spec of PERP_MARKETS) {
    result[spec.symbol] = emptyPhoenixMarket(spec);
  }

  const [metaMap, books] = await Promise.all([
    fetchMarketsMetadata(),
    Promise.all(
      PERP_MARKETS.map(async (spec) => {
        try {
          const res = await fetch(`${PHOENIX_API_URL}/v1/view/orderbook/${spec.phoenixSymbol}`, {
            cache: "no-store",
          });
          if (!res.ok) return { spec, data: null as PhoenixOrderbookResponse | null };
          return { spec, data: (await res.json()) as PhoenixOrderbookResponse };
        } catch {
          return { spec, data: null as PhoenixOrderbookResponse | null };
        }
      })
    ),
  ]);

  for (const { spec, data } of books) {
    if (!data) continue;
    const bids = normalizeLevels(data.bids, 5);
    const asks = normalizeLevels(data.asks, 5);
    const bestBid = bids[0]?.price ?? null;
    const bestAsk = asks[0]?.price ?? null;
    const computedMid =
      typeof data.mid === "number" && Number.isFinite(data.mid) && data.mid > 0
        ? data.mid
        : bestBid !== null && bestAsk !== null
          ? (bestBid + bestAsk) / 2
          : null;
    const spreadBps =
      bestBid !== null && bestAsk !== null && computedMid && computedMid > 0
        ? ((bestAsk - bestBid) / computedMid) * 10_000
        : null;

    const meta = metaMap.get(spec.phoenixSymbol);
    const oiBase = meta?.oiBase ?? null;
    const oiUsd = oiBase !== null && computedMid !== null ? oiBase * computedMid : null;

    result[spec.symbol] = {
      symbol: spec.symbol,
      phoenixSymbol: spec.phoenixSymbol,
      mid: computedMid,
      bestBid,
      bestAsk,
      spreadBps,
      slot: typeof data.slot === "number" ? data.slot : null,
      bids,
      asks,
      openInterestBase: oiBase,
      openInterestUsd: oiUsd,
      maxLeverage: meta?.maxLev ?? null,
      takerFeeBps: meta?.takerBps ?? null,
      makerFeeBps: meta?.makerBps ?? null,
      isLive: computedMid !== null,
    };
  }

  return result;
}
