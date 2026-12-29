import { verifyTelegramInitData } from "@/lib/telegramAuth";
import { env } from "@/lib/env";

// Proxies to equilance-asterisk/scripts/local_api.py, the only thing that
// can actually see trunks.json and reload Asterisk - this route exists so
// the dialer (verified via the same Telegram initData check every other
// telegram-dialer route uses, which only lets the single admin in) can add
// a SIP provider without anyone hand-editing a file on the office PC.
async function ivrApi(path: string, init?: RequestInit) {
  if (!env.IVR_API_URL || !env.IVR_API_SECRET) {
    throw new Error("IVR bridge isn't configured yet.");
  }
  const resp = await fetch(env.IVR_API_URL + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.IVR_API_SECRET}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

export async function GET(request: Request) {
  const initData = request.headers.get("x-telegram-init-data") ?? "";
  const { ok } = verifyTelegramInitData(initData);
  if (!ok) return new Response("Forbidden", { status: 403 });

  try {
    const data = await ivrApi("/trunks", { method: "GET" });
    return Response.json(data);
  } catch (err) {
    return Response.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const initData = request.headers.get("x-telegram-init-data") ?? "";
  const { ok } = verifyTelegramInitData(initData);
  if (!ok) return new Response("Forbidden", { status: 403 });

  const body = await request.json().catch(() => ({}));
  try {
    const data = await ivrApi("/trunks/upsert", { method: "POST", body: JSON.stringify(body) });
    return Response.json(data);
  } catch (err) {
    return Response.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 });
  }
}
