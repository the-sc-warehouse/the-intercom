import { auth } from "@/lib/auth";
import { createDialerLead } from "@/lib/dialerDb";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.email || session.user.role !== "admin") {
    return new Response("Forbidden", { status: 403 });
  }

  const form = await request.formData();
  const name    = String(form.get("name")    ?? "").trim();
  const phone   = String(form.get("phone")   ?? "").trim() || null;
  const email   = String(form.get("email")   ?? "").trim() || null;
  const address = String(form.get("address") ?? "").trim() || null;
  const city    = String(form.get("city")    ?? "").trim() || null;
  const state   = String(form.get("state")   ?? "").trim() || null;

  if (!name) {
    return new Response("Name is required", { status: 400 });
  }

  try {
    await createDialerLead({ name, phone, email, address, city, state, status: "New" });
  } catch (err) {
    console.error("[admin/dialer-leads] createDialerLead failed:", err);
    return new Response("Failed to create lead. Is DATABASE_URL set and the dialer_leads table migrated?", { status: 500 });
  }

  return Response.redirect(new URL(`/admin?tab=dialer`, request.url), 303);
}
