import { NextRequest, NextResponse } from "next/server";
import { classifyHttpError } from "@/lib/aiHelpers";
import { parseDraftJson } from "@/lib/kb/redact";

const DRAFT_SYSTEM_PROMPT =
  "You convert a security study explanation into a structured knowledge-base entry. Use ONLY information present in the report text and the explanation; if something is not in them write 'Not mentioned in report'. Never invent endpoints, parameters or payloads. Produce English and Roman Urdu (Urdu in Latin letters, technical terms in English). Return JSON: { category, title, en: { overview, technicalBreakdown, howItWorks, rootCause, requestResponseAnalysis, impact, observations, workflow: { logic, steps[], checks[] } }, ur: { same fields } }.";

interface DraftRequestBody {
  provider?: unknown;
  model?: unknown;
  sanitizedReport?: unknown;
  explanationText?: unknown;
  suggestedFolder?: unknown;
  suggestedTitle?: unknown;
}

async function callProviderJson(params: {
  provider: "gemini" | "groq";
  model: string;
  userPrompt: string;
}): Promise<{ ok: true; text: string } | { ok: false; error: string; kind: string; status: number }> {
  if (params.provider === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return { ok: false, error: "GEMINI_API_KEY is not configured.", kind: "auth", status: 401 };
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: DRAFT_SYSTEM_PROMPT }] },
          contents: [{ role: "user", parts: [{ text: params.userPrompt }] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
      });
    } catch (err) {
      return {
        ok: false,
        error: `Network error reaching Gemini: ${err instanceof Error ? err.message : String(err)}`,
        kind: "network",
        status: 502,
      };
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      const kind = classifyHttpError(res.status, errText);
      return {
        ok: false,
        error: errText.slice(0, 200) || `Gemini draft failed (HTTP ${res.status})`,
        kind,
        status: res.status,
      };
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const cand = data.candidates?.[0];
    if (
      cand?.finishReason &&
      /^(SAFETY|RECITATION|PROHIBITED_CONTENT|BLOCKLIST|SPII)$/i.test(
        cand.finishReason
      )
    ) {
      return {
        ok: false,
        error: `Blocked by Gemini (${cand.finishReason}).`,
        kind: "blocked",
        status: 400,
      };
    }
    const text = (cand?.content?.parts || []).map((p) => p.text || "").join("");
    return { ok: true, text };
  }

  // Groq
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, error: "GROQ_API_KEY is not configured.", kind: "auth", status: 401 };
  }

  let res: Response;
  try {
    res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: DRAFT_SYSTEM_PROMPT },
          { role: "user", content: params.userPrompt },
        ],
      }),
    });
  } catch (err) {
    return {
      ok: false,
      error: `Network error reaching Groq: ${err instanceof Error ? err.message : String(err)}`,
      kind: "network",
      status: 502,
    };
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    const kind = classifyHttpError(res.status, errText);
    return {
      ok: false,
      error: errText.slice(0, 200) || `Groq draft failed (HTTP ${res.status})`,
      kind,
      status: res.status,
    };
  }

  const data = (await res.json()) as {
    choices?: Array<{
      finish_reason?: string;
      message?: { content?: string };
    }>;
  };
  const choice = data.choices?.[0];
  if (choice?.finish_reason === "content_filter") {
    return {
      ok: false,
      error: "Blocked by Groq content filter.",
      kind: "blocked",
      status: 400,
    };
  }
  return { ok: true, text: choice?.message?.content || "" };
}

export async function POST(req: NextRequest) {
  let body: DraftRequestBody;
  try {
    body = (await req.json()) as DraftRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const provider = body.provider;
  const model = typeof body.model === "string" ? body.model.trim() : "";
  const sanitizedReport =
    typeof body.sanitizedReport === "string" ? body.sanitizedReport : "";
  const explanationText =
    typeof body.explanationText === "string"
      ? body.explanationText.slice(0, 12000)
      : "";
  const suggestedFolder =
    typeof body.suggestedFolder === "string" && body.suggestedFolder.trim()
      ? body.suggestedFolder.trim()
      : "Other";
  const suggestedTitle =
    typeof body.suggestedTitle === "string" && body.suggestedTitle.trim()
      ? body.suggestedTitle.trim()
      : "Untitled report";

  if (provider !== "gemini" && provider !== "groq") {
    return NextResponse.json(
      { error: "Invalid provider.", kind: "bad_request" },
      { status: 400 }
    );
  }
  if (!model) {
    return NextResponse.json(
      { error: "Model is required.", kind: "bad_request" },
      { status: 400 }
    );
  }

  const userPrompt = `Suggested category: ${suggestedFolder}\nTitle: ${suggestedTitle}\n\nSanitized Report:\n${sanitizedReport}\n\nAI Explanation:\n${explanationText}`;

  const first = await callProviderJson({ provider, model, userPrompt });
  if (!first.ok) {
    return NextResponse.json(
      { error: first.error, kind: first.kind },
      { status: first.status }
    );
  }

  let parsed = parseDraftJson(
    first.text,
    explanationText,
    suggestedTitle,
    suggestedFolder
  );

  // Retry once on invalid JSON
  if (!parsed.parsedCleanly) {
    const second = await callProviderJson({ provider, model, userPrompt });
    if (second.ok) {
      parsed = parseDraftJson(
        second.text,
        explanationText,
        suggestedTitle,
        suggestedFolder
      );
    }
  }

  return NextResponse.json(parsed);
}
