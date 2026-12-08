const UPSTREAM_FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export const onRequest = async (context: { request: Request }): Promise<Response> => {
  const { request } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await request.text();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20_000);

    let upstreamRes: Response;
    try {
      upstreamRes = await fetch(UPSTREAM_FAUCET_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    const rawText = await upstreamRes.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (upstreamRes.ok) {
      return new Response(
        JSON.stringify(parsed ?? { ok: true, message: "1,000 mUSDC and Devnet SOL sent to wallet." }),
        {
          status: 200,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }

    const upstreamErr =
      (typeof parsed?.error === "string" && parsed.error) ||
      (typeof parsed?.message === "string" && parsed.message) ||
      null;

    const friendlyError =
      upstreamErr ||
      (upstreamRes.status >= 500
        ? `Upstream $PREDICT Devnet faucet is temporarily unavailable (HTTP ${upstreamRes.status}). Please retry shortly.`
        : `Upstream $PREDICT Devnet faucet returned HTTP ${upstreamRes.status}.`);

    return new Response(JSON.stringify({ error: friendlyError, upstreamStatus: upstreamRes.status }), {
      status: upstreamRes.status >= 400 && upstreamRes.status < 600 ? upstreamRes.status : 502,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Upstream $PREDICT Devnet faucet timed out. Please retry shortly."
        : "Unable to reach upstream $PREDICT Devnet faucet. Please retry shortly.";
    return new Response(JSON.stringify({ error: msg }), {
      status: 504,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
};
