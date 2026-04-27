import { createLead, getLeadByEmail, updateLead, statusFromGhlTags } from "@/lib/airtable";

// Accepts contact payloads from a GHL workflow that fires on Contact
// create/update. Wire this up in GHL:
//   Workflows → Add Trigger → Contact Created (or Contact Tag Added)
//   → Webhook action → POST {{ contact }} to:
//   https://portal.equilance.co/api/ghl/contact-webhook?secret=YOUR_SECRET
//
// The shared-secret check below stops random POSTs from rewriting your CRM.

type IncomingContact = {
  id?: string;
  contact_id?: string;          // some GHL events use snake_case
  email?: string | null;
  phone?: string | null;
  first_name?: string | null;
  firstName?: string | null;
  last_name?: string | null;
  lastName?: string | null;
  full_name?: string | null;
  name?: string | null;
  source?: string | null;
  tags?: string[] | null;
};

function readContact(payload: unknown): IncomingContact | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  // Some GHL workflow webhooks wrap the contact under "contact" or "data".
  const inner =
    (obj.contact && typeof obj.contact === "object" ? (obj.contact as Record<string, unknown>) : null) ??
    (obj.data && typeof obj.data === "object" ? (obj.data as Record<string, unknown>) : null) ??
    obj;
  return inner as IncomingContact;
}

function fullName(c: IncomingContact): string | null {
  if (c.full_name) return c.full_name;
  if (c.name) return c.name;
  const f = c.firstName ?? c.first_name ?? "";
  const l = c.lastName ?? c.last_name ?? "";
  const joined = `${f} ${l}`.trim();
  return joined || null;
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const provided = url.searchParams.get("secret") ?? request.headers.get("x-ghl-secret") ?? "";
  const expected = process.env.GHL_WEBHOOK_SECRET ?? "";

  if (!expected || provided !== expected) {
    return new Response("Forbidden", { status: 403 });
  }

  let payload: unknown;
  try { payload = await request.json(); }
  catch { return new Response("Invalid JSON", { status: 400 }); }

  const contact = readContact(payload);
  if (!contact) return new Response("Missing contact", { status: 400 });

  const email = contact.email?.trim() || null;
  if (!email) {
    // Without an email we can't reliably match an Airtable Lead.
    return new Response(JSON.stringify({ skipped: "no email" }), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    });
  }

  const ghlContactId = contact.id ?? contact.contact_id ?? null;
  const name = fullName(contact);
  const phone = contact.phone ?? null;
  const tagDerivedStatus = statusFromGhlTags(contact.tags ?? undefined);

  try {
    const existing = await getLeadByEmail(email);
    if (existing) {
      const updates: Record<string, unknown> = {};
      if (name && existing.leadName !== name) updates["Lead Name"] = name;
      if (phone && existing.phone !== phone) updates["Phone"] = phone;
      if (ghlContactId && existing.ghlContactId !== ghlContactId) updates["GHL Contact ID"] = ghlContactId;
      if (tagDerivedStatus && existing.leadStatus !== tagDerivedStatus) updates["Lead Status"] = tagDerivedStatus;
      if (Object.keys(updates).length) {
        await updateLead(existing.id, updates);
      }
      return Response.json({ updated: existing.id, applied: Object.keys(updates) });
    }

    const newId = await createLead({
      name: name ?? email,
      email,
      phone,
      status: tagDerivedStatus ?? "New",
      source: contact.source ?? "GHL",
      ghlContactId,
    });
    return Response.json({ created: newId });
  } catch (err) {
    console.error("[ghl/contact-webhook] sync failed:", err);
    return new Response("Sync failed", { status: 500 });
  }
}
