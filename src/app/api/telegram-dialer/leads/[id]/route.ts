import { verifyTelegramInitData } from "@/lib/telegramAuth";
import { updateDialerLead } from "@/lib/dialerDb";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const initData = request.headers.get("x-telegram-init-data") ?? "";
  const { ok } = verifyTelegramInitData(initData);
  if (!ok) return new Response("Forbidden", { status: 403 });

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const status = typeof body.status === "string" ? body.status : undefined;
  const notes = typeof body.notes === "string" ? body.notes : undefined;

  try {
    await updateDialerLead(id, { status, notes });
    return Response.json({ ok: true });
  } catch (err) {
    console.error("[telegram-dialer/leads/:id] updateDialerLead failed:", err);
    return new Response("Failed to update lead", { status: 500 });
  }
}
