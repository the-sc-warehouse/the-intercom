import { z } from "zod";

const envSchema = z.object({
  AUTH_SECRET: z.string().min(1),
  AUTH_URL: z.string().url().optional(),
  RESEND_API_KEY: z.string().min(1),
  AUTH_RESEND_KEY: z.string().min(1),
  EMAIL_FROM: z.string().min(1),
  AIRTABLE_API_KEY: z.string().min(1),
  AIRTABLE_BASE_ID: z.string().min(1),
  R2_ACCOUNT_ID: z.string().min(1),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  R2_BUCKET: z.string().min(1),
  R2_PUBLIC_URL: z.string().optional(),
  DOCUSEAL_API_KEY: z.string().min(1),
  DOCUSEAL_BASE_URL: z.string().url(),
  // n8n webhook for MyScoreIQ report parsing
  N8N_REPORT_WEBHOOK_URL: z.string().url().optional(),
  N8N_WEBHOOK_SECRET: z.string().optional(),
  // Internal API key for ingest-report endpoint
  INTERNAL_API_KEY: z.string().min(1),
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
});

export const env = envSchema.parse(process.env);
