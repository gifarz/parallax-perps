interface Env {
  HELIUS_API_KEY?: string;
  ORBITFLARE_API_KEY?: string;
  ORBITFLARE_RPC_URL?: string;
}

const PUBLIC_RPC: Record<string, string> = {
  devnet: "https://api.devnet.solana.com",
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
};

function resolveUpstream(cluster: string, provider: string, env: Env): string {
  const isMainnet = cluster === "mainnet-beta";
  const heliusKey = env.HELIUS_API_KEY?.trim();
  const orbitKey = env.ORBITFLARE_API_KEY?.trim();
  const orbitUrl = env.ORBITFLARE_RPC_URL?.trim();

  if (provider === "helius" && heliusKey) {
    return isMainnet
      ? `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(heliusKey)}`
      : `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(heliusKey)}`;
  }
  if (provider === "orbitflare") {
    if (orbitUrl) {
      return orbitUrl;
    }
    if (orbitKey) {
      return isMainnet
        ? `https://sg.rpc.orbitflare.com/?api_key=${encodeURIComponent(orbitKey)}`
        : `https://devnet.rpc.orbitflare.com/?api_key=${encodeURIComponent(orbitKey)}`;
    }
  }
  return isMainnet ? PUBLIC_RPC["mainnet-beta"] : PUBLIC_RPC.devnet;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Solana-Client",
};

export const onRequest = async (context: {
  request: Request;
  env: Env;
}): Promise<Response> => {
  const { request, env } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const cluster = url.searchParams.get("cluster") || "devnet";
  const provider = url.searchParams.get("provider") || "helius";

  // Health / status check (never leaks keys)
  if (request.method === "GET") {
    return new Response(
      JSON.stringify({
        ok: true,
        heliusConfigured: Boolean(env.HELIUS_API_KEY),
        orbitflareConfigured: Boolean(env.ORBITFLARE_API_KEY || env.ORBITFLARE_RPC_URL),
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });
  }

  const upstream = resolveUpstream(cluster, provider, env);
  const body = await request.text();

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (provider === "orbitflare" && env.ORBITFLARE_API_KEY?.trim()) {
    headers["x-api-key"] = env.ORBITFLARE_API_KEY.trim();
  }

  let upstreamRes = await fetch(upstream, { method: "POST", headers, body });
  let text = await upstreamRes.text();
  let effectiveProvider = provider;

  // Automatic failover if OrbitFlare rejects auth, rate-limits, lacks secondary indexes (-32010/-32012),
  // or doesn't serve archival tx history (-32011)
  if (
    provider === "orbitflare" &&
    (!upstreamRes.ok ||
      text.includes('"invalid API key"') ||
      text.includes("-32402") ||
      text.includes("-32011") ||
      text.includes("-32012") ||
      text.includes("-32010") ||
      text.includes("-32005") ||
      text.includes("-32601") ||
      text.includes("Transaction history is not available") ||
      text.includes("scan aborted") ||
      text.includes("excluded from account secondary indexes"))
  ) {
    const fallbackUrl = resolveUpstream(cluster, env.HELIUS_API_KEY ? "helius" : "public", env);
    upstreamRes = await fetch(fallbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    text = await upstreamRes.text();
    effectiveProvider = env.HELIUS_API_KEY ? "helius-failover" : "public-failover";
  }

  return new Response(text, {
    status: upstreamRes.status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": upstreamRes.headers.get("Content-Type") || "application/json",
      "X-Parallax-RPC-Provider": effectiveProvider,
    },
  });
};
