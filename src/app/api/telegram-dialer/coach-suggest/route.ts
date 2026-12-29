import { verifyTelegramInitData } from "@/lib/telegramAuth";
import { env } from "@/lib/env";

// Stateless AI-coach suggestion endpoint: the browser sends the current
// stage plus recent transcript lines, this asks Claude for a suggestion,
// and ANTHROPIC_API_KEY never leaves the server. Ported from
// equilance-softphone/web's netlify/functions/coach-suggest.js.

type TranscriptLine = { who: "agent" | "customer"; text: string };
type Stage = { stage: string; goal: string; keyPoints: string[] };

const DEFAULT_STAGE: Stage = {
  stage: "general",
  goal: "Have a clear, helpful, professional phone call.",
  keyPoints: [
    "Listen for what the caller actually needs",
    "Be concise and specific, not vague",
    "Confirm next steps before ending the call",
  ],
};

export async function POST(request: Request) {
  const initData = request.headers.get("x-telegram-init-data") ?? "";
  const { ok } = verifyTelegramInitData(initData);
  if (!ok) return new Response("Forbidden", { status: 403 });

  if (!env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "ANTHROPIC_API_KEY is not set" }, { status: 500 });
  }

  const body = await request.json().catch(() => null) as
    { stage?: Stage; stages?: Stage[]; transcript?: TranscriptLine[] } | null;

  const stages = Array.isArray(body?.stages) && body.stages.length > 0 ? body.stages : null;
  const transcript = Array.isArray(body?.transcript) ? body.transcript : [];

  // The whole call so far, not just the last few lines - so the coach still
  // knows things said early on (who the company is, the customer's name,
  // what's already been covered) even deep into a long call. Claude's
  // context window easily holds a full call transcript; only the model's
  // *reply* is capped (max_tokens below).
  const recent = transcript
    .map((t) => (t.who === "agent" ? "Agent" : "Customer") + ": " + t.text)
    .join("\n");

  // Two modes: if the caller sends the *whole* set of stage scripts, Claude
  // picks which one the conversation is actually in right now (no manual
  // stage-clicking needed) and reports it back. Otherwise, fall back to the
  // older single-fixed-stage behavior for compatibility.
  const systemPrompt = stages
    ? [
        "You are coaching a phone agent in real time. You do not talk to the",
        "caller - you only advise the agent. Be brief and concrete.",
        "",
        "Here are the stages of this call script, in order:",
        ...stages.map((s, i) =>
          `${i + 1}. "${s.stage}" - goal: ${s.goal} Key points: ${(s.keyPoints || []).join("; ")}`
        ),
        "",
        "From the transcript so far, decide which stage the call is actually",
        "in right now (it may have moved past the first one, or a customer",
        "objection may mean 'objections' applies even mid-pitch), then coach",
        "the agent for that stage. If the caller sounds hesitant, worried, or",
        "pushes back, treat that as the moment to address it, not a reason to",
        "rush forward.",
        "",
        "Reply with ONLY valid JSON, no markdown fences:",
        '{"stage": "<the stage name from the list above that best fits right now>",',
        ' "focus": "<one short phrase: what to focus on right now>",',
        ' "sayThis": "<a short suggested line, or null if nothing specific>"}',
      ].join("\n")
    : (() => {
        const stage = body?.stage || DEFAULT_STAGE;
        return [
          "You are coaching a phone agent in real time. You do not talk to the",
          "caller - you only advise the agent. Be brief and concrete.",
          "Current stage: " + stage.stage,
          "Stage goal: " + stage.goal,
          "Key points to hit: " + (stage.keyPoints || []).join("; "),
          "",
          "Reply with ONLY valid JSON, no markdown fences:",
          '{"focus": "<one short phrase: what to focus on right now>",',
          ' "sayThis": "<a short suggested line, or null if nothing specific>"}',
        ].join("\n");
      })();

  try {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-haiku-5-5",
        max_tokens: 200,
        system: systemPrompt,
        messages: [{ role: "user", content: recent || "(call just started)" }],
      }),
    });

    const data = await resp.json();
    if (!resp.ok) {
      return Response.json(
        { error: data.error?.message || "Anthropic request failed" },
        { status: resp.status }
      );
    }

    const text = (data.content || [])
      .filter((b: { type: string }) => b.type === "text")
      .map((b: { text: string }) => b.text)
      .join("");

    let suggestion: { focus: string | null; sayThis: string | null };
    try {
      suggestion = JSON.parse(text);
    } catch {
      suggestion = { focus: null, sayThis: null };
    }

    return Response.json(suggestion);
  } catch (err) {
    console.error("[telegram-dialer/coach-suggest] failed:", err);
    return Response.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 });
  }
}
