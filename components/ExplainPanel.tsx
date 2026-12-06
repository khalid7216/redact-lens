"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_TRUNCATE_CHARS,
  MAX_TRUNCATE_CHARS,
  MIN_TRUNCATE_CHARS,
  buildExplainPrompt,
  clampMaxChars,
  estimateTokens,
  shouldFallbackOnError,
  truncateAtLineBoundary,
  type AiErrorKind,
  type AiProviderId,
  type ExplainDepth,
  type ExplainLanguage,
  type ExplainTemplate,
} from "@/lib/aiHelpers";
import type { RepoReportItem } from "@/lib/category";
import { suggestKbFolder, normalizeSourceUrl } from "@/lib/kb/folders";
import { createFallbackDraft } from "@/lib/kb/redact";
import type { KbDraft, KbEntry, KbFile } from "@/lib/kb/types";
import { KbReviewPanel } from "./KbReviewPanel";

interface ProviderStatus {
  id: AiProviderId;
  configured: boolean;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

interface ExplainPanelProps {
  sanitizedText: string;
  repoSlug?: string;
  reportId?: number | null;
  selectedReport?: RepoReportItem | null;
  defaultProgramName?: string;
  hasLeftovers?: boolean;
  targetDomains?: string[];
  brandNames?: string[];
  programNames?: string[];
  repDomain?: string;
  repBrand?: string;
  sanitizeText?: (s: string) => string;
  onOpenChecklist?: () => void;
}

const DEFAULT_SYSTEM_PROMPT =
  "You are a senior application security engineer helping a researcher study a sanitized bug bounty report. Explain clearly, accurately, and concisely based only on the sanitized report.";

const CONTEXT_STORAGE_KEY = "explain:context:v1";
const PREFS_STORAGE_KEY = "explain:prefs:v2";
const USAGE_STORAGE_KEY = "explain:usage:v1";

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1 py-0 font-mono text-[12px] text-[var(--text)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--text)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FencedCodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="my-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      <div className="h-7 px-2.5 border-b border-[var(--border)] flex items-center justify-between text-[11px] text-[var(--text-3)]">
        <span className="font-mono">{lang || "code"}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="text-[11px] text-[var(--text-2)] hover:text-[var(--text)]"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="p-2.5 overflow-x-auto font-mono text-[12px] leading-[1.45] text-[var(--text)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function MarkdownLite({ content }: { content: string }) {
  const segments = content.split(/(```[^\n]*\n[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-[13px] leading-[1.5]">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith("```") && seg.endsWith("```")) {
          const firstNl = seg.indexOf("\n");
          const lang = firstNl > 3 ? seg.slice(3, firstNl).trim() : "";
          const code =
            firstNl !== -1
              ? seg.slice(firstNl + 1, seg.length - 3).replace(/\n$/, "")
              : seg.slice(3, -3);
          return <FencedCodeBlock key={sIdx} code={code} lang={lang} />;
        }

        const blocks = seg.split(/\n{2,}/).filter((b) => b.trim().length > 0);
        return blocks.map((block, bIdx) => {
          const lines = block.split(/\r?\n/);
          const isList = lines.every((l) => /^\s*(?:[-*]|\d+\.)\s+/.test(l));
          if (isList) {
            return (
              <ul
                key={`${sIdx}-${bIdx}`}
                className="list-disc pl-5 space-y-1"
              >
                {lines.map((l, lIdx) => (
                  <li key={lIdx}>
                    {renderInlineMarkdown(
                      l.replace(/^\s*(?:[-*]|\d+\.)\s+/, "")
                    )}
                  </li>
                ))}
              </ul>
            );
          }

          return (
            <p key={`${sIdx}-${bIdx}`} className="whitespace-pre-wrap break-words">
              {renderInlineMarkdown(block)}
            </p>
          );
        });
      })}
    </div>
  );
}

export function ExplainPanel({
  sanitizedText,
  repoSlug = "local",
  reportId = null,
  selectedReport = null,
  defaultProgramName = "",
  hasLeftovers = false,
  targetDomains = [],
  brandNames = [],
  programNames = [],
  repDomain = "example.com",
  repBrand = "example",
  sanitizeText = (s) => s,
  onOpenChecklist = () => {},
}: ExplainPanelProps) {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [provider, setProvider] = useState<AiProviderId>("gemini");
  const [modelsByProvider, setModelsByProvider] = useState<
    Partial<Record<AiProviderId, string[]>>
  >({});
  const [model, setModel] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);

  const [language, setLanguage] = useState<ExplainLanguage>("Hinglish");
  const [depth, setDepth] = useState<ExplainDepth>("Short");
  const [template, setTemplate] = useState<ExplainTemplate>("Free chat");

  const [contextOpen, setContextOpen] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [programName, setProgramName] = useState("");
  const [notes, setNotes] = useState("");
  const [maxChars, setMaxChars] = useState(DEFAULT_TRUNCATE_CHARS);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [promptInput, setPromptInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [chatError, setChatError] = useState<{
    message: string;
    kind: AiErrorKind;
    retryMessages: ChatMessage[];
  } | null>(null);
  const [usageCounts, setUsageCounts] = useState<Record<string, number>>({});
  const [hydrated, setHydrated] = useState(false);

  // Knowledge Base Review state
  const [writeManually, setWriteManually] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewSection, setReviewSection] = useState<"explanation" | "workflow">(
    "explanation"
  );
  const [kbEntries, setKbEntries] = useState<KbEntry[]>([]);
  const [draftCache, setDraftCache] = useState<Record<string, KbDraft>>({});
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftError, setDraftError] = useState<{
    message: string;
    kind: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const chatStorageKey = `aiChat:${repoSlug}:${reportId ?? "scratch"}`;

  const reportKey = useMemo(() => {
    if (!selectedReport) return `manual:${sanitizedText.slice(0, 32)}`;
    if (selectedReport.kind === "file" && selectedReport.path) {
      return `file:${selectedReport.path}`;
    }
    if (selectedReport.kind === "link" && selectedReport.url) {
      return `link:${normalizeSourceUrl(selectedReport.url) || selectedReport.url}`;
    }
    return `h1-${selectedReport.number}`;
  }, [selectedReport, sanitizedText]);

  const kbRepoKey = selectedReport ? repoSlug : "manual";
  const kbId = `${kbRepoKey}::${reportKey}`;

  useEffect(() => {
    fetch("/api/kb")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: KbFile | null) => {
        if (data && Array.isArray(data.entries)) {
          setKbEntries(data.entries);
        }
      })
      .catch(() => {
        // Ignore if unreachable
      });
  }, [reportId]);

  const existingKbEntry = useMemo(() => {
    const byId = kbEntries.find((e) => e.id === kbId);
    if (byId) return byId;
    const normUrl = normalizeSourceUrl(selectedReport?.url);
    if (normUrl) {
      return kbEntries.find((e) => normalizeSourceUrl(e.sourceUrl) === normUrl) || null;
    }
    return null;
  }, [kbEntries, kbId, selectedReport?.url]);

  const suggestedKb = useMemo(
    () =>
      suggestKbFolder({
        title: selectedReport?.title || "Untitled report",
        tags: selectedReport?.tags || [],
      }),
    [selectedReport]
  );

  const joinedExplanationText = useMemo(
    () =>
      messages
        .filter((m) => m.role === "assistant" && m.content.trim())
        .map((m) => m.content)
        .join("\n\n")
        .slice(0, 12000),
    [messages]
  );

  const fetchDraftForCurrentReport = async (force = false) => {
    if (!force && draftCache[kbId]) {
      return;
    }
    const { text: truncatedReport } = truncateAtLineBoundary(
      sanitizedText,
      clampMaxChars(maxChars)
    );
    if (writeManually || !currentProviderConfigured || !model) {
      setDraftCache((prev) => ({
        ...prev,
        [kbId]: createFallbackDraft(
          joinedExplanationText,
          selectedReport?.title || "Untitled report",
          suggestedKb.folder
        ),
      }));
      return;
    }

    setDraftLoading(true);
    setDraftError(null);
    try {
      const res = await fetch("/api/kb/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model,
          sanitizedReport: truncatedReport,
          explanationText: joinedExplanationText,
          suggestedFolder: suggestedKb.folder,
          suggestedTitle: selectedReport?.title || "Untitled report",
        }),
      });
      const data = (await res.json()) as {
        draft?: KbDraft;
        error?: string;
        kind?: string;
      };
      if (!res.ok || !data.draft) {
        setDraftError({
          message: data.error || `Draft failed (HTTP ${res.status})`,
          kind: data.kind || "server",
        });
        setDraftCache((prev) => ({
          ...prev,
          [kbId]: createFallbackDraft(
            joinedExplanationText,
            selectedReport?.title || "Untitled report",
            suggestedKb.folder
          ),
        }));
      } else {
        setDraftCache((prev) => ({ ...prev, [kbId]: data.draft! }));
      }
    } catch (err) {
      setDraftError({
        message: err instanceof Error ? err.message : String(err),
        kind: "network",
      });
    } finally {
      setDraftLoading(false);
    }
  };

  const openApprovePanel = (section: "explanation" | "workflow") => {
    setReviewSection(section);
    setReviewOpen(true);
    void fetchDraftForCurrentReport(false);
  };

  // Hydrate prefs, context, usage
  useEffect(() => {
    try {
      const prefsRaw = window.localStorage.getItem(PREFS_STORAGE_KEY);
      if (prefsRaw) {
        const prefs = JSON.parse(prefsRaw) as {
          language?: ExplainLanguage;
          depth?: ExplainDepth;
          template?: ExplainTemplate;
          maxChars?: number;
        };
        if (prefs.language) setLanguage(prefs.language);
        if (prefs.depth) setDepth(prefs.depth);
        if (prefs.template) setTemplate(prefs.template);
        if (typeof prefs.maxChars === "number" && prefs.maxChars > 0) {
          setMaxChars(clampMaxChars(prefs.maxChars));
        }
      }

      const ctxRaw = window.localStorage.getItem(CONTEXT_STORAGE_KEY);
      if (ctxRaw) {
        const ctx = JSON.parse(ctxRaw) as {
          systemPrompt?: string;
          programName?: string;
          notes?: string;
        };
        if (typeof ctx.systemPrompt === "string") setSystemPrompt(ctx.systemPrompt);
        if (typeof ctx.programName === "string") setProgramName(ctx.programName);
        if (typeof ctx.notes === "string") setNotes(ctx.notes);
      }

      const usageRaw = window.localStorage.getItem(USAGE_STORAGE_KEY);
      if (usageRaw) {
        const parsed = JSON.parse(usageRaw) as {
          date?: string;
          counts?: Record<string, number>;
        };
        if (parsed.date === todayKey() && parsed.counts) {
          setUsageCounts(parsed.counts);
        }
      }
    } catch {
      // Ignore malformed storage
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (defaultProgramName && !programName) {
      setProgramName(defaultProgramName);
    }
  }, [defaultProgramName]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({ language, depth, template, maxChars })
      );
      window.localStorage.setItem(
        CONTEXT_STORAGE_KEY,
        JSON.stringify({ systemPrompt, programName, notes })
      );
    } catch {
      // Ignore
    }
  }, [language, depth, template, maxChars, systemPrompt, programName, notes, hydrated]);

  // Load per-report chat history
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(chatStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatMessage[];
        setMessages(Array.isArray(parsed) ? parsed.slice(-40) : []);
      } else {
        setMessages([]);
      }
      setChatError(null);
    } catch {
      setMessages([]);
    }
  }, [chatStorageKey]);

  // Save per-report chat history (max 40 messages)
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        chatStorageKey,
        JSON.stringify(messages.slice(-40))
      );
    } catch {
      // Ignore
    }
  }, [messages, chatStorageKey, hydrated]);

  // Fetch provider status
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/status")
      .then((res) => res.json())
      .then((data: { providers?: ProviderStatus[] }) => {
        if (cancelled || !Array.isArray(data.providers)) return;
        setProviders(data.providers);
        const firstConfigured = data.providers.find((p) => p.configured);
        if (firstConfigured) {
          setProvider(firstConfigured.id);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setChatError({
            message: "Failed to check AI provider status.",
            kind: "network",
            retryMessages: [],
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const currentProviderConfigured = Boolean(
    providers.find((p) => p.id === provider)?.configured
  );
  const anyConfigured = providers.some((p) => p.configured);

  const loadModelsForProvider = async (
    pid: AiProviderId
  ): Promise<{ list: string[]; picked: string }> => {
    const res = await fetch(`/api/ai/models?provider=${encodeURIComponent(pid)}`);
    const data = (await res.json()) as {
      models?: string[];
      defaultModel?: string;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    const list = data.models || [];
    let savedModel = "";
    try {
      savedModel = window.localStorage.getItem(`aiModel:${pid}`) || "";
    } catch {
      // Ignore
    }
    const picked =
      savedModel && list.includes(savedModel)
        ? savedModel
        : data.defaultModel || list[0] || "";
    return { list, picked };
  };

  useEffect(() => {
    if (!currentProviderConfigured) {
      setModel("");
      return;
    }

    let cancelled = false;
    setLoadingModels(true);

    loadModelsForProvider(provider)
      .then(({ list, picked }) => {
        if (cancelled) return;
        setModelsByProvider((prev) => ({ ...prev, [provider]: list }));
        setModel(picked);
      })
      .catch((err) => {
        if (!cancelled) {
          setChatError({
            message: err instanceof Error ? err.message : String(err),
            kind: "server",
            retryMessages: [],
          });
          setModel("");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingModels(false);
      });

    return () => {
      cancelled = true;
    };
  }, [provider, currentProviderConfigured]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streaming, chatError]);

  const incrementUsage = (pid: AiProviderId) => {
    setUsageCounts((prev) => {
      const next = { ...prev, [pid]: (prev[pid] || 0) + 1 };
      try {
        window.localStorage.setItem(
          USAGE_STORAGE_KEY,
          JSON.stringify({ date: todayKey(), counts: next })
        );
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const runChatWithProvider = async (
    pid: AiProviderId,
    useModel: string,
    nextMessages: ChatMessage[],
    controller: AbortController
  ) => {
    const res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        provider: pid,
        model: useModel,
        messages: nextMessages,
        system: systemPrompt,
      }),
    });

    if (!res.ok || !res.body) {
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: string;
        kind?: AiErrorKind;
      };
      const kind: AiErrorKind = errJson.kind || "server";
      const err = new Error(
        errJson.error || `Chat failed (HTTP ${res.status})`
      ) as Error & { kind: AiErrorKind };
      err.kind = kind;
      throw err;
    }

    incrementUsage(pid);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let accumulated = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      accumulated += decoder.decode(value, { stream: true });
      if (accumulated.includes("[BLOCKED]:")) {
        const msg = accumulated.split("[BLOCKED]:").pop()?.trim() || "Blocked by safety filter.";
        const err = new Error(msg) as Error & { kind: AiErrorKind };
        err.kind = "blocked";
        throw err;
      }
      setMessages((prev) => {
        const updated = [...prev];
        updated[updated.length - 1] = {
          role: "assistant",
          content: accumulated,
        };
        return updated.slice(-40);
      });
    }
  };

  const sendMessages = async (nextMessages: ChatMessage[]) => {
    if (!currentProviderConfigured || streaming) return;

    let activeModel = model;
    if (!activeModel) {
      try {
        const { list, picked } = await loadModelsForProvider(provider);
        setModelsByProvider((prev) => ({ ...prev, [provider]: list }));
        if (picked) {
          activeModel = picked;
          setModel(picked);
        }
      } catch {
        // Handled below if activeModel is still empty
      }
    }

    if (!activeModel) {
      setChatError({
        message: "No model available for the selected provider.",
        kind: "bad_request",
        retryMessages: nextMessages,
      });
      return;
    }

    if (hasLeftovers) {
      const ok = window.confirm(
        "Possible leftover brand text was detected in the sanitized output. Send anyway?"
      );
      if (!ok) return;
    }

    setChatError(null);
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;

    // Apply truncation setting to messages before sending
    const safeLimit = clampMaxChars(maxChars);
    const preparedMessages = nextMessages.slice(-39).map((m) => {
      if (m.role !== "user") return m;
      const { text } = truncateAtLineBoundary(m.content, safeLimit);
      return { ...m, content: text };
    });

    setMessages([...preparedMessages, { role: "assistant", content: "" }]);

    const formatServerError = (kind: AiErrorKind, rawMsg: string) =>
      kind === "server"
        ? "Model busy, try again or switch model"
        : rawMsg;

    try {
      await runChatWithProvider(provider, activeModel, preparedMessages, controller);
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        setMessages((prev) =>
          prev[prev.length - 1]?.content === "" ? prev.slice(0, -1) : prev
        );
      } else {
        const kind: AiErrorKind =
          (err as Error & { kind?: AiErrorKind }).kind || "network";
        const otherProvider = providers.find(
          (p) => p.id !== provider && p.configured
        );

        // Fallback to other configured provider ONLY on rate_limit / server / network
        if (shouldFallbackOnError(kind) && otherProvider) {
          try {
            const { picked } = await loadModelsForProvider(otherProvider.id);
            if (picked) {
              await runChatWithProvider(
                otherProvider.id,
                picked,
                preparedMessages,
                controller
              );
              return;
            }
          } catch (fallbackErr) {
            const fbKind =
              (fallbackErr as Error & { kind?: AiErrorKind }).kind || "server";
            const fbMsg =
              fallbackErr instanceof Error
                ? fallbackErr.message
                : String(fallbackErr);
            setMessages((prev) =>
              prev[prev.length - 1]?.content === "" ? prev.slice(0, -1) : prev
            );
            setChatError({
              message: formatServerError(fbKind, fbMsg),
              kind: fbKind,
              retryMessages: preparedMessages,
            });
            return;
          }
        }

        const rawMsg = err instanceof Error ? err.message : String(err);
        setMessages((prev) =>
          prev[prev.length - 1]?.content === "" ? prev.slice(0, -1) : prev
        );
        setChatError({
          message: formatServerError(kind, rawMsg),
          kind,
          retryMessages: preparedMessages,
        });
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  };

  const builtExplain = useMemo(
    () =>
      buildExplainPrompt({
        sanitizedText,
        language,
        depth,
        template: template === "Free chat" ? "Vulnerability Breakdown" : template,
        programName,
        notes,
        maxChars,
      }),
    [sanitizedText, language, depth, template, programName, notes, maxChars]
  );

  const handleExplainReport = () => {
    if (!sanitizedText.trim()) return;
    const next: ChatMessage[] = [
      ...messages,
      { role: "user", content: builtExplain.prompt },
    ];
    void sendMessages(next);
  };

  const handleSendFollowUp = () => {
    const text = promptInput.trim();
    if (!text) return;
    setPromptInput("");
    const next: ChatMessage[] = [...messages, { role: "user", content: text }];
    void sendMessages(next);
  };

  const models = modelsByProvider[provider] || [];
  const followUpTruncated = promptInput.trim()
    ? truncateAtLineBoundary(promptInput, maxChars)
    : null;
  const charsToSend = followUpTruncated
    ? followUpTruncated.text.length
    : builtExplain.prompt.length;
  const tokenEstimate = followUpTruncated
    ? estimateTokens(followUpTruncated.text)
    : builtExplain.tokens;
  const isTruncated = followUpTruncated
    ? followUpTruncated.truncated
    : builtExplain.truncated;
  const usageLabel = `${provider === "gemini" ? "Gemini" : "Groq"}: ${usageCounts[provider] || 0} requests today`;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)]">
      {/* 1. Controls Row */}
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 flex flex-wrap items-center gap-1.5">
        <div className="relative">
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as AiProviderId)}
            aria-label="Provider"
            className="h-8 appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2 pr-6 text-[12px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option
              value="gemini"
              disabled={!providers.find((p) => p.id === "gemini")?.configured}
            >
              Gemini
            </option>
            <option
              value="groq"
              disabled={!providers.find((p) => p.id === "groq")?.configured}
            >
              Groq
            </option>
          </select>
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </div>

        <div className="relative">
          <select
            value={model}
            onChange={(e) => {
              const next = e.target.value;
              setModel(next);
              try {
                window.localStorage.setItem(`aiModel:${provider}`, next);
              } catch {
                // Ignore
              }
            }}
            disabled={!currentProviderConfigured || loadingModels || models.length === 0}
            aria-label="Model"
            className="h-8 max-w-[160px] appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2 pr-6 text-[12px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-40"
          >
            {loadingModels ? (
              <option value="">Loading...</option>
            ) : models.length === 0 ? (
              <option value="">No models</option>
            ) : (
              models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))
            )}
          </select>
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </div>

        <div className="relative">
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as ExplainLanguage)}
            aria-label="Language"
            className="h-8 appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2 pr-6 text-[12px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="Hinglish">Hinglish</option>
            <option value="Roman Urdu">Roman Urdu</option>
            <option value="English">English</option>
          </select>
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </div>

        <div className="relative">
          <select
            value={depth}
            onChange={(e) => setDepth(e.target.value as ExplainDepth)}
            aria-label="Depth"
            className="h-8 appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2 pr-6 text-[12px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="Short">Short</option>
            <option value="Detailed">Detailed</option>
          </select>
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </div>

        <div className="relative">
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value as ExplainTemplate)}
            aria-label="Template"
            className="h-8 appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2 pr-6 text-[12px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="Free chat">Free chat</option>
            <option value="Vulnerability Breakdown">Vulnerability Breakdown</option>
            <option value="Exploitation & Impact">Exploitation &amp; Impact</option>
            <option value="Fix & Prevention">Fix &amp; Prevention</option>
          </select>
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </div>

        <span className="ml-auto rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--text-2)] tabular-nums">
          {usageLabel}
        </span>
      </div>

      {/* 2. Collapsible Context Box */}
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)]">
        <button
          type="button"
          onClick={() => setContextOpen((v) => !v)}
          className="h-7 w-full px-3 flex items-center justify-between text-[12px] text-[var(--text-2)] hover:bg-[var(--hover)]"
        >
          <span>Context</span>
          <span className="text-[11px] text-[var(--text-3)]">
            {contextOpen ? "Hide" : "Edit"}
          </span>
        </button>

        {contextOpen && (
          <div className="px-3 pb-2.5 pt-1 space-y-2 border-t border-[var(--border)]">
            <div>
              <label className="block text-[12px] text-[var(--text-2)] mb-1">
                System prompt
              </label>
              <textarea
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                rows={2}
                className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[12px] text-[var(--text-2)] mb-1">
                  Program name
                </label>
                <input
                  type="text"
                  value={programName}
                  onChange={(e) => setProgramName(e.target.value)}
                  placeholder="Optional"
                  className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-2)] mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional notes"
                  className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-2)] mb-1">
                  Truncate chars ({charsToSend.toLocaleString("en-US")} will send
                  {isTruncated ? " [truncated]" : ""})
                </label>
                <input
                  type="number"
                  min={MIN_TRUNCATE_CHARS}
                  max={MAX_TRUNCATE_CHARS}
                  step={1000}
                  value={maxChars}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setMaxChars(Number.isFinite(n) ? n : DEFAULT_TRUNCATE_CHARS);
                  }}
                  onBlur={() => setMaxChars(clampMaxChars(maxChars))}
                  className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text)] tabular-nums focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {!anyConfigured && providers.length > 0 && (
        <div className="shrink-0 border-b border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--text-3)]">
          No AI provider configured. Add GEMINI_API_KEY or GROQ_API_KEY in .env.local and restart.
        </div>
      )}

      {/* 3. Messages List */}
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3"
      >
        {messages.length === 0 ? (
          <div className="text-[12px] text-[var(--text-3)]">
            Open a report and press Explain this report.
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div
              key={idx}
              className="border-b border-[var(--border)] pb-3 last:border-b-0"
            >
              <div className="text-[12px] font-medium text-[var(--text-3)] mb-1">
                {msg.role === "user" ? "You" : "Assistant"}
              </div>
              {msg.role === "assistant" ? (
                msg.content ? (
                  <MarkdownLite content={msg.content} />
                ) : (
                  <div className="text-[12px] text-[var(--text-3)]">...</div>
                )
              ) : (
                <div className="whitespace-pre-wrap break-words text-[13px] text-[var(--text-2)]">
                  {msg.content}
                </div>
              )}
            </div>
          ))
        )}

        {chatError && (
          <div className="rounded-[6px] border border-[var(--danger)]/40 bg-[rgba(229,83,75,0.08)] px-3 py-2 flex items-center justify-between gap-2 text-[12px] text-[var(--danger)]">
            <span className="break-words">
              [{chatError.kind}] {chatError.message}
            </span>
            {chatError.retryMessages.length > 0 && (
              <button
                type="button"
                onClick={() => void sendMessages(chatError.retryMessages)}
                className="shrink-0 h-7 rounded-[6px] border border-[var(--danger)]/50 px-2.5 text-[12px] font-medium text-[var(--danger)] hover:bg-[rgba(229,83,75,0.12)]"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {/* 4. Bottom Bar + 5. Notice + 6. Token Estimate */}
      <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-2.5 space-y-2">
        <div className="flex items-end gap-2">
          <textarea
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSendFollowUp();
              }
            }}
            rows={2}
            disabled={!currentProviderConfigured || !model || streaming}
            placeholder="Ask a follow-up (Enter sends, Shift+Enter newline)..."
            className="flex-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[13px] text-[var(--text)] placeholder-[var(--text-3)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-40 resize-none"
          />
          <button
            type="button"
            disabled={!currentProviderConfigured || !promptInput.trim() || streaming}
            onClick={handleSendFollowUp}
            className="h-[30px] rounded-[6px] border border-[var(--border)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-40 transition-colors duration-100"
          >
            Send
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!currentProviderConfigured || !sanitizedText.trim() || streaming}
              onClick={handleExplainReport}
              className="h-[30px] rounded-[6px] bg-[var(--accent)] px-3 text-[13px] font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 transition-colors duration-100"
            >
              Explain this report
            </button>

            {streaming && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="h-[30px] rounded-[6px] border border-[var(--border)] px-3 text-[13px] font-medium text-[var(--danger)] hover:bg-[rgba(229,83,75,0.1)]"
              >
                Stop
              </button>
            )}

            <button
              type="button"
              disabled={messages.length === 0 || streaming}
              onClick={() => {
                setMessages([]);
                setChatError(null);
              }}
              className="h-[30px] rounded-[6px] px-2.5 text-[12px] font-medium text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] disabled:opacity-40"
            >
              Clear chat
            </button>
          </div>

          <span className="text-[11px] text-[var(--text-3)] tabular-nums">
            ~{tokenEstimate.toLocaleString("en-US")} tokens ·{" "}
            {charsToSend.toLocaleString("en-US")} chars
            {isTruncated ? " [truncated]" : ""}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={
                (!sanitizedText.trim() && !selectedReport) ||
                (!joinedExplanationText && !writeManually)
              }
              onClick={() => openApprovePanel("explanation")}
              className="h-[30px] rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-40"
            >
              Approve explanation
            </button>
            <button
              type="button"
              disabled={
                (!sanitizedText.trim() && !selectedReport) ||
                (!joinedExplanationText && !writeManually)
              }
              onClick={() => openApprovePanel("workflow")}
              className="h-[30px] rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-40"
            >
              Approve workflow
            </button>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-2)] cursor-pointer select-none ml-1">
              <input
                type="checkbox"
                checked={writeManually}
                onChange={(e) => setWriteManually(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--accent)]"
              />
              <span>write manually</span>
            </label>
          </div>
          {existingKbEntry && (
            <span className="text-[11px] text-[var(--accent)] tabular-nums">
              Saved {existingKbEntry.createdAt.slice(0, 10)}
            </span>
          )}
        </div>

        <div className="text-[11px] text-[var(--text-3)]">
          Only sanitized text is sent. Free tiers may use prompts for training.
        </div>
      </div>

      <KbReviewPanel
        open={reviewOpen}
        initialSection={reviewSection}
        draft={draftCache[kbId] || null}
        draftLoading={draftLoading}
        draftError={draftError}
        existingEntry={existingKbEntry}
        allFolders={Array.from(new Set(kbEntries.map((e) => e.folder)))}
        suggestedFolder={suggestedKb.folder}
        extraTags={suggestedKb.tags}
        repoKey={kbRepoKey}
        reportKey={reportKey}
        sourceUrl={selectedReport?.url}
        program={
          selectedReport?.kind !== "file" ? selectedReport?.program : undefined
        }
        targetDomains={targetDomains}
        brandNames={brandNames}
        programNames={programNames}
        repDomain={repDomain}
        repBrand={repBrand}
        sanitizeText={sanitizeText}
        onClose={() => setReviewOpen(false)}
        onRetryDraft={() => void fetchDraftForCurrentReport(true)}
        onRegenerateDraft={() => void fetchDraftForCurrentReport(true)}
        onSaved={(savedEntry) => {
          setKbEntries((prev) => {
            const idx = prev.findIndex((e) => e.id === savedEntry.id);
            if (idx === -1) return [...prev, savedEntry];
            const copy = [...prev];
            copy[idx] = savedEntry;
            return copy;
          });
        }}
        onOpenChecklist={() => {
          setReviewOpen(false);
          onOpenChecklist();
        }}
      />
    </div>
  );
}
