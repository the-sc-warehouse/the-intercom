import { createHmac } from "crypto";
import { env } from "@/lib/env";

export type TelegramUser = { id: number; first_name: string; username?: string };

// Verifies Telegram Mini App initData per Telegram's documented algorithm:
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
export function verifyTelegramInitData(initData: string): { ok: boolean; user: TelegramUser | null } {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false, user: null };

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return { ok: false, user: null };
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(env.TELEGRAM_BOT_TOKEN).digest();
  const computedHash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  if (computedHash !== hash) return { ok: false, user: null };

  // initData is only valid for 24h per Telegram's docs.
  const authDate = Number(params.get("auth_date") ?? 0);
  if (!authDate || Date.now() / 1000 - authDate > 86400) return { ok: false, user: null };

  const userRaw = params.get("user");
  const user = userRaw ? (JSON.parse(userRaw) as TelegramUser) : null;
  if (!user || String(user.id) !== env.TELEGRAM_ADMIN_USER_ID) return { ok: false, user: null };

  return { ok: true, user };
}
