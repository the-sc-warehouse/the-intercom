import { auth } from "@/lib/auth";
import { createLead, isClientStatus } from "@/lib/airtable";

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

  try {
    await createLead({ name, email, phone, status, source });
  } catch (err) {
    console.error("[admin/leads] createLead failed:", err);
    return new Response("Failed to create lead. Check the Airtable schema.", { status: 500 });
  }

  // Land on the tab that matches the new record's bucket so the user sees it.
  const tab = isClientStatus(status) ? "clients" : "leads";
  return Response.redirect(new URL(`/admin?tab=${tab}`, request.url), 303);
}
