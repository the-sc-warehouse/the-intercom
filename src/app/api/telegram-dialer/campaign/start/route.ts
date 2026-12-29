import { verifyTelegramInitData } from "@/lib/telegramAuth";
import { env } from "@/lib/env";

// Proxies to local_api.py's /campaign/start - this is the one that actually
// starts placing real calls through the SIP trunk, 20 seconds apart, until
// the campaign's queue is empty or it's stopped.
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

export async function POST(request: Request) {
  const initData = request.headers.get("x-telegram-init-data") ?? "";
  const { ok } = verifyTelegramInitData(initData);
  if (!ok) return new Response("Forbidden", { status: 403 });

  const body = await request.json().catch(() => ({}));
  try {
    const data = await ivrApi("/campaign/start", { method: "POST", body: JSON.stringify(body) });
    return Response.json(data);
  } catch (err) {
    return Response.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 });
  }
}
