export type AiProviderId = "gemini" | "groq";

export type AiErrorKind =
  | "bad_request"
  | "upstream_bad_request"
  | "rate_limit"
  | "auth"
  | "blocked"
  | "server"
  | "network";

export type ExplainLanguage = "Hinglish" | "Roman Urdu" | "English";
export type ExplainDepth = "Short" | "Detailed";
export type ExplainTemplate =
  | "Free chat"
  | "Vulnerability Breakdown"
  | "Exploitation & Impact"
  | "Fix & Prevention";

export function classifyHttpError(
  status: number,
  bodyText = ""
): AiErrorKind {
  if (status === 429) return "rate_limit";
  if (status === 401 || status === 403) return "auth";
  if (
    status === 400 &&
    /(safety|blocked|prohibited|policy|content_filter|refusal)/i.test(bodyText)
  ) {
    return "blocked";
  }
  if (status >= 500) return "server";
  return "server";
}

export function shouldFallbackOnError(kind: AiErrorKind): boolean {
  return kind === "rate_limit" || kind === "server" || kind === "network";
}

export function extractGeminiSseText(payload: unknown): {
  chunks: string[];
  blockedReason?: string;
} {
  const obj = payload as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  if (obj.promptFeedback?.blockReason) {
    return {
      chunks: [],
      blockedReason: `Blocked by Gemini safety filter (${obj.promptFeedback.blockReason}).`,
    };
  }

  const candidate = obj.candidates?.[0];
  if (
    candidate?.finishReason &&
    /^(SAFETY|RECITATION|PROHIBITED_CONTENT|BLOCKLIST|SPII)$/i.test(
      candidate.finishReason
    )
  ) {
    return {
      chunks: [],
      blockedReason: `Response stopped by Gemini (${candidate.finishReason}).`,
    };
  }

  const parts = candidate?.content?.parts || [];
  return {
    chunks: parts.map((p) => p.text || "").filter(Boolean),
  };
}

export function extractGroqSseText(payload: unknown): {
  chunks: string[];
  blockedReason?: string;
} {
  const obj = payload as {
    choices?: Array<{
      finish_reason?: string;
      delta?: { content?: string };
    }>;
  };
  const choice = obj.choices?.[0];
  if (choice?.finish_reason === "content_filter") {
    return {
      chunks: [],
      blockedReason: "Response blocked by Groq content filter.",
    };
  }
  const text = choice?.delta?.content;
  return {
    chunks: text ? [text] : [],
  };
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export const DEFAULT_TRUNCATE_CHARS = 12000;
export const MIN_TRUNCATE_CHARS = 1000;
export const MAX_TRUNCATE_CHARS = 100000;

export function clampMaxChars(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_TRUNCATE_CHARS;
  return Math.min(
    MAX_TRUNCATE_CHARS,
    Math.max(MIN_TRUNCATE_CHARS, Math.round(value))
  );
}

export function truncateAtLineBoundary(
  text: string,
  maxChars = DEFAULT_TRUNCATE_CHARS
): { text: string; truncated: boolean } {
  const limit =
    Number.isFinite(maxChars) && maxChars > 0
      ? Math.round(maxChars)
      : DEFAULT_TRUNCATE_CHARS;
  if (!text || text.length <= limit) {
    return { text, truncated: false };
  }
  const slice = text.slice(0, limit);
  const lastNewline = slice.lastIndexOf("\n");
  const cut = lastNewline > limit * 0.5 ? slice.slice(0, lastNewline) : slice;
  return {
    text: `${cut}\n\n[Truncated at ${cut.length} chars]`,
    truncated: true,
  };
}

export function extractReportAnatomy(sanitizedText: string): string {
  if (!sanitizedText.trim()) return "Empty report.";
  const lines = sanitizedText.split(/\r?\n/);
  const httpMethods = new Set<string>();
  const headers = new Set<string>();
  let hasJson = false;
  let hasCookies = false;

  for (const line of lines) {
    const req = line.match(
      /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)/i
    );
    if (req) httpMethods.add(`${req[1].toUpperCase()} ${req[2]}`);

    const hdr = line.match(/^([A-Za-z0-9-]+)\s*:/);
    if (hdr) {
      headers.add(hdr[1]);
      if (/^(cookie|set-cookie)$/i.test(hdr[1])) hasCookies = true;
    }

    if (/^\s*[\{\[]/.test(line)) hasJson = true;
  }

  const parts: string[] = [`Lines: ${lines.length}`];
  if (httpMethods.size > 0) {
    parts.push(`Requests: ${Array.from(httpMethods).slice(0, 3).join(", ")}`);
  }
  if (headers.size > 0) {
    parts.push(`Headers: ${Array.from(headers).slice(0, 6).join(", ")}`);
  }
  if (hasCookies) parts.push("Has cookies");
  if (hasJson) parts.push("Has JSON body");
  return parts.join(" | ");
}

export function buildExplainPrompt(params: {
  sanitizedText: string;
  language: ExplainLanguage;
  depth: ExplainDepth;
  template: ExplainTemplate;
  programName?: string;
  notes?: string;
  maxChars?: number;
}): { prompt: string; truncated: boolean; tokens: number } {
  const { text: body, truncated } = truncateAtLineBoundary(
    params.sanitizedText,
    params.maxChars ?? DEFAULT_TRUNCATE_CHARS
  );
  const anatomy = extractReportAnatomy(body);

  let templateInstruction =
    "Explain this sanitized bug bounty report clearly.";
  if (params.template === "Vulnerability Breakdown") {
    templateInstruction =
      "Break down the vulnerability type, root cause, and weak validation/logic.";
  } else if (params.template === "Exploitation & Impact") {
    templateInstruction =
      "Walk through the exploitation steps, preconditions, and realistic security impact.";
  } else if (params.template === "Fix & Prevention") {
    templateInstruction =
      "Explain how to fix this vulnerability cleanly and prevent regressions.";
  }

  const metaLines: string[] = [
    `Language: ${params.language}`,
    `Depth: ${params.depth}`,
    `Report anatomy: ${anatomy}`,
  ];
  if (params.programName?.trim()) {
    metaLines.push(`Program: ${params.programName.trim()}`);
  }
  if (params.notes?.trim()) {
    metaLines.push(`Researcher notes: ${params.notes.trim()}`);
  }

  const prompt = `${templateInstruction}\n${metaLines.join("\n")}\n\nSanitized report:\n\`\`\`\n${body}\n\`\`\``;
  return {
    prompt,
    truncated,
    tokens: estimateTokens(prompt),
  };
}
