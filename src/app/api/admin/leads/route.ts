import { auth } from "@/lib/auth";
import { createLead, isClientStatus } from "@/lib/airtable";
import { upsertContact } from "@/lib/ghl";

// Maps Airtable Lead Status → the GHL tag we apply on the contact, so the
// status flows through to GHL workflows. Mirrors the inverse map in
// statusFromGhlTags() in lib/airtable.ts.
const STATUS_TO_TAG: Record<string, string> = {
  "Active":             "client-active",
  "Onboarding":         "client-onboarding",
  "Completed":          "client-completed",
  "On Hold":            "client-on-hold",
  "Service Started":    "client-active",
  "Active Dispute":     "client-active",
  "Hot":                "lead-hot",
  "Qualified":          "lead-qualified",
  "Converted":          "lead-converted",
  "Unqualified":        "lead-unqualified",
  "Archived":           "lead-archived",
  "New":                "website-lead",
};

function splitName(full: string): { firstName: string | null; lastName: string | null } {
  const parts = full.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return { firstName: null, lastName: null };
  if (parts.length === 1) return { firstName: parts[0], lastName: null };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.email || session.user.role !== "admin") {
    return new Response("Forbidden", { status: 403 });
  }

  const form = await request.formData();
  const name   = String(form.get("name")   ?? "").trim();
  const email  = String(form.get("email")  ?? "").trim() || null;
  const phone  = String(form.get("phone")  ?? "").trim() || null;
  const status = String(form.get("status") ?? "").trim() || "New";
  const source = String(form.get("source") ?? "").trim() || null;

  if (!name) {
    return new Response("Name is required", { status: 400 });
  }

  // Sync to GHL first — if this fails we still want the Airtable Lead created.
  // upsertContact returns null if GHL_API_KEY isn't set, which is the "graceful
  // degradation" path: admin can still create Leads without GHL configured.
  let ghlContactId: string | null = null;
  try {
    const { firstName, lastName } = splitName(name);
    const tag = STATUS_TO_TAG[status];
    const contact = await upsertContact({
      firstName,
      lastName,
      email,
      phone,
      source: source ?? "Equilance Admin Portal",
      tags: tag ? [tag] : [],
    });
    ghlContactId = contact?.id ?? null;
  } catch (err) {
    console.error("[admin/leads] GHL upsert failed (continuing with Airtable):", err);
  }

  try {
    await createLead({ name, email, phone, status, source, ghlContactId });
  } catch (err) {
    console.error("[admin/leads] createLead failed:", err);
    return new Response("Failed to create lead. Check the Airtable schema.", { status: 500 });
  }

  const tab = isClientStatus(status) ? "clients" : "leads";
  return Response.redirect(new URL(`/admin?tab=${tab}`, request.url), 303);
}
