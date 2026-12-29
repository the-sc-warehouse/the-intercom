import { verifyTelegramInitData } from "@/lib/telegramAuth";
import { env } from "@/lib/env";

// Proxies to local_api.py's /campaign/stop.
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

  try {
    const data = await ivrApi("/campaign/stop", { method: "POST" });
    return Response.json(data);
  } catch (err) {
    return Response.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 });
  }
}
