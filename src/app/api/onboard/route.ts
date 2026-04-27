import { Resend } from "resend";
import {
  getLeadByEmail,
  createLead,
  updateLead,
} from "@/lib/airtable";

// Single onboarding handoff endpoint. Any GHL workflow can POST here after
// payment / form / tag-added — this creates (or updates) the Airtable Lead
// and sends the welcome email pointing to the portal.
//
// Wire from GHL:
//   Workflow trigger: Order Submitted | Tag Added | Form Submitted
//   Action: Webhook
//     URL    : https://portal.equilance.co/api/onboard?secret=YOUR_SECRET
//     Method : POST
//     Headers: Content-Type: application/json
//     Body:
//     {
//       "email": "{{contact.email}}",
//       "name": "{{contact.full_name}}",
//       "phone": "{{contact.phone}}",
//       "status": "Onboarding",          // optional — Airtable Lead Status
//       "path": "path-b",                // optional — "path-a" | "path-b" | "ebook"
//       "source": "Foundation Package",  // optional — what they bought
//       "ghlContactId": "{{contact.id}}",
//       "next": "/portal"                // optional — where to land after sign-in
//     }

const PORTAL_URL = process.env.PORTAL_URL ?? process.env.AUTH_URL ?? "https://portal.equilance.co";
const FROM = process.env.EMAIL_FROM ?? "Equilance <no-reply@equilance.co>";

type OnboardPayload = {
  email?: string | null;
  name?: string | null;
  phone?: string | null;
  status?: string | null;
  path?: string | null;
  source?: string | null;
  ghlContactId?: string | null;
  next?: string | null;
};

function safePath(next: string | null | undefined): string {
  if (!next) return "/portal";
  if (next.startsWith("/") && !next.startsWith("//")) return next;
  return "/portal";
}

function welcomeCopy(path: string | null | undefined, source: string | null | undefined) {
  const p = (path ?? "").toLowerCase();
  if (p === "ebook") {
    return {
      subject: "Your Equilance books are ready",
      headline: "Order received.",
      bodyLine: source
        ? `You purchased <strong>${escapeHtml(source)}</strong>. Sign in below to download.`
        : "Sign in below to download your books.",
      cta: "Access My Library",
    };
  }
  if (p === "path-a") {
    return {
      subject: "Welcome to Equilance — your funding plan starts now",
      headline: "Welcome to Equilance.",
      bodyLine: "Sign in to your portal — we'll review your file and reach out within 24 hours with your tier and runway.",
      cta: "Open My Portal",
    };
  }
  // path-b or default
  return {
    subject: "Welcome to Equilance — let's get to work",
    headline: "Welcome to Equilance.",
    bodyLine: source
      ? `You're enrolled in <strong>${escapeHtml(source)}</strong>. Sign in to upload your latest credit report — we'll start reviewing within 24 hours.`
      : "Sign in to upload your latest credit report — we'll start reviewing within 24 hours.",
    cta: "Open My Portal",
  };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" :
    c === "<" ? "&lt;" :
    c === ">" ? "&gt;" :
    c === "\"" ? "&quot;" : "&#39;"
  );
}

function welcomeHtml(opts: {
  email: string;
  signInUrl: string;
  headline: string;
  bodyLine: string;
  cta: string;
}): string {
  return `
    <div style="background:#0a0a0a;color:#ededed;font-family:'Helvetica Neue',Arial,sans-serif;padding:40px;max-width:520px;margin:0 auto;border-radius:8px;">
      <p style="font-size:13px;color:#8a8a8a;margin:0 0 24px;letter-spacing:2px;">EQUILANCE</p>
      <h1 style="font-size:28px;margin:0 0 16px;color:#ededed;font-weight:700;line-height:1.2;">${opts.headline}</h1>
      <p style="color:#8a8a8a;margin:0 0 28px;font-size:15px;line-height:1.6;">${opts.bodyLine}</p>
      <a href="${opts.signInUrl}" style="display:inline-block;background:#c8f135;color:#0a0a0a;font-weight:700;padding:14px 28px;border-radius:6px;text-decoration:none;font-size:15px;">${opts.cta}</a>
      <p style="color:#8a8a8a;font-size:12px;margin:32px 0 8px;line-height:1.6;">When you click, we'll send a one-time sign-in link to <strong style="color:#ededed;">${escapeHtml(opts.email)}</strong>. Link is valid for 24 hours.</p>
      <p style="color:#8a8a8a;font-size:12px;margin:0;">Questions? Reply to this email.</p>
    </div>
  `;
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const provided = url.searchParams.get("secret") ?? request.headers.get("x-ghl-secret") ?? "";
  const expected = process.env.GHL_WEBHOOK_SECRET ?? "";
  if (!expected || provided !== expected) {
    return new Response("Forbidden", { status: 403 });
  }

  let body: OnboardPayload;
  try { body = await request.json(); }
  catch { return new Response("Invalid JSON", { status: 400 }); }

  const email = body.email?.trim();
  if (!email) return Response.json({ skipped: "no email" }, { status: 200 });

  const name = body.name?.trim() || null;
  const phone = body.phone?.trim() || null;
  const status = body.status?.trim() || "Onboarding";
  const ghlContactId = body.ghlContactId ?? null;
  const source = body.source?.trim() || (body.path ? `GHL · ${body.path}` : "GHL");
  const next = safePath(body.next);

  // Upsert Airtable Lead
  let leadId: string;
  try {
    const existing = await getLeadByEmail(email);
    if (existing) {
      const updates: Record<string, unknown> = {};
      if (name && existing.leadName !== name) updates["Lead Name"] = name;
      if (phone && existing.phone !== phone) updates["Phone"] = phone;
      if (status && existing.leadStatus !== status) updates["Lead Status"] = status;
      if (ghlContactId && existing.ghlContactId !== ghlContactId) updates["GHL Contact ID"] = ghlContactId;
      if (Object.keys(updates).length) await updateLead(existing.id, updates);
      leadId = existing.id;
    } else {
      leadId = await createLead({
        name: name ?? email,
        email,
        phone,
        status,
        source,
        ghlContactId,
      });
    }
  } catch (err) {
    console.error("[onboard] Airtable upsert failed:", err);
    return new Response("Airtable sync failed", { status: 500 });
  }

  // Send welcome email pointing to portal sign-in
  const signInUrl = `${PORTAL_URL}/login?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}`;
  const copy = welcomeCopy(body.path, source);

  if (!process.env.RESEND_API_KEY) {
    return Response.json({
      leadId,
      signInUrl,
      emailSent: false,
      reason: "RESEND_API_KEY not set",
    });
  }

  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    await resend.emails.send({
      from: FROM,
      to: email,
      subject: copy.subject,
      html: welcomeHtml({
        email,
        signInUrl,
        headline: copy.headline,
        bodyLine: copy.bodyLine,
        cta: copy.cta,
      }),
    });
  } catch (err) {
    console.error("[onboard] Resend failed (Airtable still synced):", err);
    return Response.json({ leadId, signInUrl, emailSent: false, error: String(err) });
  }

  return Response.json({ leadId, signInUrl, emailSent: true });
}
