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
  if (provider === "helius" && env.HELIUS_API_KEY) {
    return isMainnet
      ? `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`
      : `https://devnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`;
  }
  if (provider === "orbitflare") {
    if (env.ORBITFLARE_RPC_URL) {
      return env.ORBITFLARE_RPC_URL;
    }
    if (env.ORBITFLARE_API_KEY) {
      // OrbitFlare HTTP RPC uses ?api_key= (license key): devnet.rpc.orbitflare.com & sg.rpc.orbitflare.com
      return isMainnet
        ? `https://sg.rpc.orbitflare.com?api_key=${env.ORBITFLARE_API_KEY}`
        : `https://devnet.rpc.orbitflare.com?api_key=${env.ORBITFLARE_API_KEY}`;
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

  const upstreamRes = await fetch(upstream, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body,
  });

  const text = await upstreamRes.text();
  return new Response(text, {
    status: upstreamRes.status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": upstreamRes.headers.get("Content-Type") || "application/json",
      "X-Parallax-RPC-Provider": provider,
    },
  });
};
