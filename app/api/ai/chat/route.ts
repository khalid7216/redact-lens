import { NextRequest, NextResponse } from "next/server";
import {
  classifyHttpError,
  extractGeminiSseText,
  extractGroqSseText,
  type AiErrorKind,
} from "@/lib/aiHelpers";

const MAX_MESSAGES = 40;
const MAX_TOTAL_CHARS = 200_000;

interface ChatMessage {
  role: string;
  content: string;
}

interface ChatRequestBody {
  provider?: unknown;
  model?: unknown;
  messages?: unknown;
  system?: unknown;
  maxOutputTokens?: unknown;
}

function badRequest(error: string, field: string) {
  return NextResponse.json(
    { error, kind: "bad_request" as const, field },
    { status: 400 }
  );
}

function errorJson(error: string, kind: AiErrorKind, status: number) {
  return NextResponse.json({ error, kind }, { status });
}

function extractUpstreamErrorMessage(rawText: string, status: number): string {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "object" && parsed.error?.message) {
      return parsed.error.message;
    }
    if (typeof parsed.error === "string" && parsed.error) {
      return parsed.error;
    }
    if (typeof parsed.message === "string" && parsed.message) {
      return parsed.message;
    }
  } catch {
    // Fallback to rawText slice
  }
  return rawText ? rawText.slice(0, 200) : `Upstream HTTP ${status}`;
}

function streamSseText(
  upstreamBody: ReadableStream<Uint8Array>,
  extractFn: (jsonPayload: unknown) => {
    chunks: string[];
    blockedReason?: string;
  }
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstreamBody.getReader();
      let buffer = "";

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const dataStr = trimmed.slice(5).trim();
            if (!dataStr || dataStr === "[DONE]") continue;

            try {
              const parsed: unknown = JSON.parse(dataStr);
              const { chunks, blockedReason } = extractFn(parsed);
              if (blockedReason) {
                controller.enqueue(
                  encoder.encode(`\n[BLOCKED]: ${blockedReason}`)
                );
              }
              for (const chunk of chunks) {
                if (chunk) {
                  controller.enqueue(encoder.encode(chunk));
                }
              }
            } catch {
              // Ignore malformed SSE event line
            }
          }
        }
      } catch (err) {
        controller.error(err);
        return;
      } finally {
        reader.releaseLock();
      }
      controller.close();
    },
  });
}

export async function POST(req: NextRequest) {
  let body: ChatRequestBody;
  try {
    body = (await req.json()) as ChatRequestBody;
  } catch {
    console.error("[ai/chat] 400 Invalid JSON body");
    return badRequest("Invalid JSON body.", "body");
  }

  const provider = body.provider;
  const model = typeof body.model === "string" ? body.model.trim() : "";
  const system = typeof body.system === "string" ? body.system : "";
  const maxOutputTokens =
    typeof body.maxOutputTokens === "number" ? body.maxOutputTokens : undefined;

  const systemChars = system.length;

  if (provider !== "gemini" && provider !== "groq") {
    const reason = "Invalid provider. Expected 'gemini' or 'groq'.";
    console.error("[ai/chat] 400", { reason, provider: String(provider), model, systemChars });
    return badRequest(reason, "provider");
  }

  if (!model) {
    const reason = "Model is missing or empty.";
    console.error("[ai/chat] 400", { reason, provider, model, systemChars });
    return badRequest(reason, "model");
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    const reason = !Array.isArray(body.messages)
      ? "Messages must be an array."
      : "Messages array cannot be empty.";
    console.error("[ai/chat] 400", { reason, provider, model, systemChars });
    return badRequest(reason, "messages");
  }

  if (body.messages.length > MAX_MESSAGES) {
    const reason = `Too many messages (${body.messages.length}). Max allowed is ${MAX_MESSAGES}.`;
    console.error("[ai/chat] 400", { reason, provider, model, systemChars });
    return badRequest(reason, "messages");
  }

  let totalMessageChars = 0;
  const validatedMessages: Array<{ role: "user" | "assistant"; content: string }> = [];

  for (let i = 0; i < body.messages.length; i++) {
    const m = body.messages[i] as Partial<ChatMessage> | null;
    if (!m || typeof m !== "object") {
      const reason = `Invalid message object at messages[${i}].`;
      console.error("[ai/chat] 400", { reason, provider, model, systemChars });
      return badRequest(reason, `messages[${i}]`);
    }
    if (m.role !== "user" && m.role !== "assistant") {
      const reason = `Invalid role "${String(m.role)}" at messages[${i}]. Expected 'user' or 'assistant'.`;
      console.error("[ai/chat] 400", { reason, provider, model, systemChars });
      return badRequest(reason, `messages[${i}].role`);
    }
    if (typeof m.content !== "string" || !m.content.trim()) {
      const reason = `Empty content at messages[${i}].`;
      console.error("[ai/chat] 400", { reason, provider, model, systemChars });
      return badRequest(reason, `messages[${i}].content`);
    }
    totalMessageChars += m.content.length;
    validatedMessages.push({ role: m.role, content: m.content });
  }

  const totalChars = systemChars + totalMessageChars;
  if (totalChars > MAX_TOTAL_CHARS) {
    const reason = `Total content length (${totalChars} chars) exceeds limit of ${MAX_TOTAL_CHARS} chars.`;
    console.error("[ai/chat] 400", {
      reason,
      provider,
      model,
      systemChars,
      totalMessageChars,
    });
    return badRequest(reason, "messages");
  }

  if (provider === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return errorJson("GEMINI_API_KEY is not configured.", "auth", 401);
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const geminiBody: Record<string, unknown> = {
      contents: validatedMessages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
    };
    if (system.trim()) {
      geminiBody.systemInstruction = { parts: [{ text: system }] };
    }
    if (typeof maxOutputTokens === "number" && maxOutputTokens > 0) {
      geminiBody.generationConfig = { maxOutputTokens };
    }

    let upstream: Response;
    try {
      upstream = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(geminiBody),
      });
    } catch (err) {
      return errorJson(
        `Network error reaching Gemini: ${err instanceof Error ? err.message : String(err)}`,
        "network",
        502
      );
    }

    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text().catch(() => "");
      const msg = extractUpstreamErrorMessage(errText, upstream.status);
      if (upstream.status === 400) {
        const kind = classifyHttpError(400, msg) === "blocked" ? "blocked" : "upstream_bad_request";
        console.error("[ai/chat] upstream 400", {
          reason: msg,
          provider,
          model,
          systemChars,
          totalMessageChars,
        });
        return errorJson(msg, kind, 400);
      }
      const kind = classifyHttpError(upstream.status, msg);
      return errorJson(msg, kind, upstream.status || 502);
    }

    const stream = streamSseText(upstream.body, extractGeminiSseText);

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  }

  // Groq (OpenAI compatible)
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return errorJson("GROQ_API_KEY is not configured.", "auth", 401);
  }

  const groqMessages: Array<{
    role: "system" | "user" | "assistant";
    content: string;
  }> = [];
  if (system.trim()) {
    groqMessages.push({ role: "system", content: system });
  }
  for (const m of validatedMessages) {
    groqMessages.push({ role: m.role, content: m.content });
  }

  const groqBody: Record<string, unknown> = {
    model,
    stream: true,
    messages: groqMessages,
  };
  if (typeof maxOutputTokens === "number" && maxOutputTokens > 0) {
    groqBody.max_tokens = maxOutputTokens;
  }

  let upstream: Response;
  try {
    upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(groqBody),
    });
  } catch (err) {
    return errorJson(
      `Network error reaching Groq: ${err instanceof Error ? err.message : String(err)}`,
      "network",
      502
    );
  }

  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => "");
    const msg = extractUpstreamErrorMessage(errText, upstream.status);
    if (upstream.status === 400) {
      const kind = classifyHttpError(400, msg) === "blocked" ? "blocked" : "upstream_bad_request";
      console.error("[ai/chat] upstream 400", {
        reason: msg,
        provider,
        model,
        systemChars,
        totalMessageChars,
      });
      return errorJson(msg, kind, 400);
    }
    const kind = classifyHttpError(upstream.status, msg);
    return errorJson(msg, kind, upstream.status || 502);
  }

  const stream = streamSseText(upstream.body, extractGroqSseText);

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
