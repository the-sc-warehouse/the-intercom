import { auth } from "@/lib/auth";
import { EMAIL_TEMPLATES, readTemplateHtml } from "@/lib/emailTemplates";

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const session = await auth();
  if (!session?.user?.email || session.user.role !== "admin") {
    return new Response("Forbidden", { status: 403 });
  }

  const { file } = await params;
  const known = EMAIL_TEMPLATES.find((t) => t.file === file);
  if (!known) return new Response("Not found", { status: 404 });

  const html = await readTemplateHtml(known.file);
  if (!html) return new Response("Not found", { status: 404 });

  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
