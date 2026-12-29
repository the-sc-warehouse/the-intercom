import { z } from "zod";

const envSchema = z.object({
  AUTH_SECRET: z.string().min(1),
  AUTH_URL: z.string().url().optional(),
  // Not required to build/run: only the features that use each one (email
  // sign-in, client list, file storage, document signing) need it set.
  RESEND_API_KEY: z.string().optional(),
  AUTH_RESEND_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  AIRTABLE_API_KEY: z.string().optional(),
  AIRTABLE_BASE_ID: z.string().optional(),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  R2_PUBLIC_URL: z.string().optional(),
  DOCUSEAL_API_KEY: z.string().optional(),
  DOCUSEAL_BASE_URL: z.string().url().optional(),
  // n8n webhook for MyScoreIQ report parsing
  N8N_REPORT_WEBHOOK_URL: z.string().url().optional(),
  N8N_WEBHOOK_SECRET: z.string().optional(),
  // Internal API key for ingest-report endpoint
  INTERNAL_API_KEY: z.string().optional(),
  // Public portal URL used in transactional emails (defaults to AUTH_URL if unset)
  PORTAL_URL: z.string().url().optional(),
  // Comma-separated email allowlist for /admin/* routes
  ADMIN_EMAILS: z.string().optional(),
  // GHL Private Integration Token (Settings → Private Integrations → Create New)
  GHL_API_KEY: z.string().optional(),
  // GHL location ID — already known, defaults if unset
  GHL_LOCATION_ID: z.string().optional(),
  // Shared secret to authenticate inbound /api/ghl/contact-webhook calls
  GHL_WEBHOOK_SECRET: z.string().optional(),
  // n8n instance that hosts the eVA specialists (Agents admin tab)
  N8N_BASE_URL: z.string().url().optional(),
  N8N_API_KEY: z.string().optional(),
  // Local folders the admin panel reads from directly (Memory / Email Templates tabs)
  MEMORY_DIR: z.string().optional(),
  EMAIL_TEMPLATES_DIR: z.string().optional(),
  // Postgres connection for the Dialer tab's lead list (not Airtable — kept separate on purpose)
  DATABASE_URL: z.string().optional(),
  // Telegram Mini App dialer — bot token from @BotFather, and the one Telegram
  // numeric user ID allowed to open it (this is a single-admin internal tool).
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_ADMIN_USER_ID: z.string().optional(),
  // Telegram dialer's live transcript (Deepgram) and AI coach (Claude) features
  DEEPGRAM_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  // Bridges to equilance-asterisk/scripts/local_api.py (reached through a
  // Cloudflare/ngrok tunnel, since Asterisk only exists on the office PC) -
  // used by the dialer's "Manage providers" screen to add/edit SIP trunks.
  IVR_API_URL: z.string().url().optional(),
  IVR_API_SECRET: z.string().optional(),
});

export const env = envSchema.parse(process.env);
