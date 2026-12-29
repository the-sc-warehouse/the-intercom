import { verifyTelegramInitData } from "@/lib/telegramAuth";
import { getAllDialerLeads, createDialerLead } from "@/lib/dialerDb";

export async function GET(request: Request) {
  const initData = request.headers.get("x-telegram-init-data") ?? "";
  const { ok } = verifyTelegramInitData(initData);
  if (!ok) return new Response("Forbidden", { status: 403 });

  try {
    const leads = await getAllDialerLeads();
    return Response.json(leads);
  } catch (err) {
    console.error("[telegram-dialer/leads] getAllDialerLeads failed:", err);
    return new Response("Failed to load leads", { status: 500 });
  }
}

export async function POST(request: Request) {
  const initData = request.headers.get("x-telegram-init-data") ?? "";
  const { ok } = verifyTelegramInitData(initData);
  if (!ok) return new Response("Forbidden", { status: 403 });

  const body = await request.json().catch(() => null) as
    { name?: string; phone?: string; email?: string; address?: string } | null;
  if (!body?.name?.trim() || !body?.phone?.trim()) {
    return new Response("name and phone are required", { status: 400 });
  }

  try {
    const lead = await createDialerLead({
      name: body.name.trim(),
      phone: body.phone.trim(),
      email: body.email?.trim() || null,
      address: body.address?.trim() || null,
      city: null,
      state: null,
      status: "New",
    });
    return Response.json(lead);
  } catch (err) {
    console.error("[telegram-dialer/leads] createDialerLead failed:", err);
    return new Response("Failed to add lead", { status: 500 });
  }
}
