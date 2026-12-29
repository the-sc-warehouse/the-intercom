import { verifyTelegramInitData } from "@/lib/telegramAuth";
import { env } from "@/lib/env";

// Proxies to equilance-asterisk/scripts/local_api.py's /stages, which reads
// whatever call-stage scripts the ivr-agents Builder Agent has written so
// far. Lets the dialer's AI coach use the real opener/pitch/objections/close
// goals instead of one generic hardcoded stage - see DEFAULT_STAGE in
// telegram-dialer/page.tsx, which this is meant to replace once stages exist.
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
    const data = await ivrApi("/stages", { method: "GET" });
    return Response.json(data);
  } catch {
    // Not having stages yet (or the bridge being unreachable) isn't an error
    // worth surfacing to the agent - the page just falls back to DEFAULT_STAGE.
    return Response.json({ stages: [] });
  }
}
