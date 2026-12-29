import { auth } from "@/lib/auth";
import { setAgentSystemMessage } from "@/lib/n8n";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.email || session.user.role !== "admin") {
    return new Response("Forbidden", { status: 403 });
  }

  const form = await request.formData();
  const agentId = String(form.get("agentId") ?? "").trim();
  const systemMessage = String(form.get("systemMessage") ?? "");

  if (!agentId) return new Response("agentId is required", { status: 400 });

  try {
    await setAgentSystemMessage(agentId, systemMessage);
  } catch (err) {
    console.error("[admin/agents] setAgentSystemMessage failed:", err);
    return new Response(err instanceof Error ? err.message : "Failed to update agent", { status: 500 });
  }

  return Response.redirect(new URL(`/admin?tab=agents`, request.url), 303);
}
