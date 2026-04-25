import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";

/**
 * POST /api/import-report
 *
 * Receives a MyScoreIQ file URL (uploaded to Uploadcare) and forwards it
 * to the n8n webhook for parsing. n8n will:
 *   1. Download the HTML/PDF from Uploadcare
 *   2. Parse it with BeautifulSoup (Python node or Code node)
 *   3. POST the structured JSON to /api/ingest-report
 *
 * Body: { email, fileUrl, fileName, fileType }
 */
export async function POST(req: NextRequest) {
  // Verify the user is authenticated
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { email: string; fileUrl: string; fileName: string; fileType: "html" | "pdf" };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Ensure the email matches the session (prevent spoofing)
  if (body.email !== session.user.email) {
    return NextResponse.json({ error: "Email mismatch" }, { status: 403 });
  }

  const n8nWebhookUrl = process.env.N8N_REPORT_WEBHOOK_URL;
  if (!n8nWebhookUrl) {
    // If n8n is not configured yet, return a helpful message
    return NextResponse.json(
      {
        error: "Report import not configured yet. Please contact your advisor to have your report imported manually.",
        code: "N8N_NOT_CONFIGURED",
      },
      { status: 503 }
    );
  }

  try {
    // Forward to n8n webhook
    const n8nRes = await fetch(n8nWebhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Optional: add a shared secret for security
        ...(process.env.N8N_WEBHOOK_SECRET
          ? { "x-webhook-secret": process.env.N8N_WEBHOOK_SECRET }
          : {}),
      },
      body: JSON.stringify({
        email: body.email,
        fileUrl: body.fileUrl,
        fileName: body.fileName,
        fileType: body.fileType,
        // Include the portal's ingest URL so n8n knows where to POST the parsed data
        ingestUrl: `${process.env.AUTH_URL ?? process.env.NEXTAUTH_URL ?? "https://portal.equilance.co"}/api/ingest-report`,
        internalKey: process.env.INTERNAL_API_KEY,
      }),
    });

    if (!n8nRes.ok) {
      const text = await n8nRes.text();
      console.error("[import-report] n8n error:", text);
      return NextResponse.json(
        { error: "Report parsing service unavailable. Please try again." },
        { status: 502 }
      );
    }

    // n8n may respond immediately with a job ID or with the full result
    let result: Record<string, unknown> = {};
    try {
      result = await n8nRes.json();
    } catch {
      // n8n returned non-JSON (e.g., "Workflow executed successfully")
      result = { success: true };
    }

    return NextResponse.json({
      success: true,
      accountsCreated: result.accountsCreated ?? null,
      inquiriesCreated: result.inquiriesCreated ?? null,
      reportId: result.reportId ?? null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[import-report]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
