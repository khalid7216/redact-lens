import { describe, it, expect, vi, afterEach } from "vitest";
import {
  buildExplainPrompt,
  classifyHttpError,
  estimateTokens,
  extractGeminiSseText,
  extractGroqSseText,
  shouldFallbackOnError,
  truncateAtLineBoundary,
} from "./aiHelpers";
import { GET as getStatus } from "../app/api/ai/status/route";
import { POST as postChat } from "../app/api/ai/chat/route";
import { NextRequest } from "next/server";

describe("AI Explain Helpers & Status Route", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("classifies HTTP errors and enforces fallback rules", () => {
    expect(classifyHttpError(429)).toBe("rate_limit");
    expect(classifyHttpError(401)).toBe("auth");
    expect(classifyHttpError(403)).toBe("auth");
    expect(classifyHttpError(400, "blocked by safety policy")).toBe("blocked");
    expect(classifyHttpError(502)).toBe("server");

    expect(shouldFallbackOnError("rate_limit")).toBe(true);
    expect(shouldFallbackOnError("server")).toBe(true);
    expect(shouldFallbackOnError("network")).toBe(true);
    expect(shouldFallbackOnError("blocked")).toBe(false);
    expect(shouldFallbackOnError("auth")).toBe(false);
  });

  it("parses Gemini SSE chunks and detects safety blocks", () => {
    expect(
      extractGeminiSseText({
        candidates: [{ content: { parts: [{ text: "Hello " }, { text: "world" }] } }],
      })
    ).toEqual({ chunks: ["Hello ", "world"] });

    const blocked = extractGeminiSseText({
      candidates: [{ finishReason: "SAFETY" }],
    });
    expect(blocked.chunks).toEqual([]);
    expect(blocked.blockedReason).toContain("SAFETY");
  });

  it("parses Groq SSE chunks and detects content filter", () => {
    expect(
      extractGroqSseText({
        choices: [{ delta: { content: "Part 1" } }],
      })
    ).toEqual({ chunks: ["Part 1"] });

    const blocked = extractGroqSseText({
      choices: [{ finish_reason: "content_filter" }],
    });
    expect(blocked.chunks).toEqual([]);
    expect(blocked.blockedReason).toContain("content filter");
  });

  it("estimates tokens and truncates at line boundary", () => {
    expect(estimateTokens("12345678")).toBe(2);
    expect(estimateTokens("")).toBe(0);

    const long = "line1\nline2\nline3\nline4";
    const res = truncateAtLineBoundary(long, 13);
    expect(res.truncated).toBe(true);
    expect(res.text).not.toContain("line3");
    expect(res.text.startsWith("line1\nline2\n")).toBe(true);

    // 5000-char report with default settings (12000) is NOT truncated
    const report5k = "line\n".repeat(1000);
    expect(report5k.length).toBe(5000);
    const res5k = truncateAtLineBoundary(report5k);
    expect(res5k.truncated).toBe(false);
    expect(res5k.text).toBe(report5k);

    // 20000-char report with default settings is cut at a line boundary near 12000
    const report20k = ("x".repeat(99) + "\n").repeat(200);
    expect(report20k.length).toBe(20000);
    const res20k = truncateAtLineBoundary(report20k);
    expect(res20k.truncated).toBe(true);
    expect(res20k.text).toContain("[Truncated at 11999 chars]");
  });

  it("builds explain prompt from sanitized text and anatomy only", () => {
    const built = buildExplainPrompt({
      sanitizedText: "GET /api HTTP/1.1\nHost: api.example.com\n\n{\"ok\":true}",
      language: "Hinglish",
      depth: "Short",
      template: "Vulnerability Breakdown",
      programName: "ExampleProg",
    });
    expect(built.prompt).toContain("api.example.com");
    expect(built.prompt).toContain("Language: Hinglish");
    expect(built.prompt).toContain("Report anatomy:");
    expect(built.tokens).toBeGreaterThan(0);
  });

  it("/api/ai/status never returns key values", async () => {
    vi.stubEnv("GEMINI_API_KEY", "AIzaSecretTestKey12345");
    vi.stubEnv("GROQ_API_KEY", "");

    const res = await getStatus();
    const raw = await res.text();
    expect(raw).not.toContain("AIzaSecretTestKey12345");
    const json = JSON.parse(raw) as {
      providers: Array<{ id: string; configured: boolean }>;
    };
    expect(json.providers).toEqual([
      { id: "gemini", configured: true },
      { id: "groq", configured: false },
    ]);
  });

  it("POST /api/ai/chat validates empty model, bad role, 70k-char allowed, >200k-char rejected, and streams valid body", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}\n\n';
      return new Response(new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(sse));
          c.close();
        },
      }), { status: 200 });
    }) as unknown as typeof fetch;

    try {
      const makeReq = (body: unknown) =>
        new NextRequest("http://localhost/api/ai/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

      // 1. Empty model -> 400 bad_request
      const emptyModelRes = await postChat(
        makeReq({
          provider: "gemini",
          model: "",
          system: "sys",
          messages: [{ role: "user", content: "hi" }],
        })
      );
      expect(emptyModelRes.status).toBe(400);
      expect(await emptyModelRes.json()).toEqual({
        error: "Model is missing or empty.",
        kind: "bad_request",
        field: "model",
      });

      // 2. Bad role -> 400 bad_request
      const badRoleRes = await postChat(
        makeReq({
          provider: "gemini",
          model: "gemini-2.0-flash",
          system: "sys",
          messages: [{ role: "system", content: "hi" }],
        })
      );
      expect(badRoleRes.status).toBe(400);
      const badRoleJson = (await badRoleRes.json()) as { kind: string; field: string; error: string };
      expect(badRoleJson.kind).toBe("bad_request");
      expect(badRoleJson.field).toBe("messages[0].role");
      expect(badRoleJson.error).toContain("Invalid role");

      // 3. 70,000-char message -> 200 (allowed under 200,000 cap)
      const largeValidRes = await postChat(
        makeReq({
          provider: "gemini",
          model: "gemini-2.0-flash",
          system: "sys",
          messages: [{ role: "user", content: "a".repeat(70000) }],
        })
      );
      expect(largeValidRes.status).toBe(200);
      expect(await largeValidRes.text()).toBe("OK");

      // 4. >200,000-char message -> 400 bad_request with actual length & limit
      const tooLargeRes = await postChat(
        makeReq({
          provider: "gemini",
          model: "gemini-2.0-flash",
          system: "sys",
          messages: [{ role: "user", content: "a".repeat(200005) }],
        })
      );
      expect(tooLargeRes.status).toBe(400);
      const tooLargeJson = (await tooLargeRes.json()) as { kind: string; field: string; error: string };
      expect(tooLargeJson.kind).toBe("bad_request");
      expect(tooLargeJson.field).toBe("messages");
      expect(tooLargeJson.error).toContain("200008");
      expect(tooLargeJson.error).toContain("200000");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
