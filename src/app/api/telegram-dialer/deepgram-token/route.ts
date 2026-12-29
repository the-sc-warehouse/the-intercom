import { verifyTelegramInitData } from "@/lib/telegramAuth";
import { env } from "@/lib/env";

// Mints a short-lived Deepgram token so the browser never holds the
// long-lived DEEPGRAM_API_KEY. Ported from equilance-softphone/web's
// netlify/functions/deepgram-token.js.
export async function GET(request: Request) {
  const initData = request.headers.get("x-telegram-init-data") ?? "";
  const { ok } = verifyTelegramInitData(initData);
  if (!ok) return new Response("Forbidden", { status: 403 });

  if (!env.DEEPGRAM_API_KEY) {
    return Response.json({ error: "DEEPGRAM_API_KEY is not set" }, { status: 500 });
  }

  try {
    const resp = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: {
        Authorization: "Token " + env.DEEPGRAM_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl_seconds: 3600 }),
    });

    const data = await resp.json();
    if (!resp.ok) {
      return Response.json({ error: data.err_msg || "Deepgram grant failed" }, { status: resp.status });
    }

    const token = data.access_token || data.token;
    return Response.json({ token });
  } catch (err) {
    console.error("[telegram-dialer/deepgram-token] failed:", err);
    return Response.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 });
  }
}
