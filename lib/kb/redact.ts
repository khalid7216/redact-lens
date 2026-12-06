import type {
  ExplanationSections,
  KbDraft,
  KbDraftLanguage,
  WorkflowSection,
} from "./types";

const JWT_REGEX = /\b[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const LONG_TOKEN_REGEX = /[A-Za-z0-9_-]{32,}/g;

const NOT_MENTIONED = "Not mentioned in report";

export function redactSecretStrings(text: string): string {
  if (!text) return text;
  return text
    .replace(JWT_REGEX, "[redacted]")
    .replace(LONG_TOKEN_REGEX, "[redacted]");
}

function mapLanguageFields(
  lang: KbDraftLanguage,
  fn: (s: string) => string
): KbDraftLanguage {
  return {
    overview: fn(lang.overview),
    technicalBreakdown: fn(lang.technicalBreakdown),
    howItWorks: fn(lang.howItWorks),
    rootCause: fn(lang.rootCause),
    requestResponseAnalysis: fn(lang.requestResponseAnalysis),
    impact: fn(lang.impact),
    observations: fn(lang.observations),
    workflow: {
      logic: fn(lang.workflow.logic),
      steps: lang.workflow.steps.map(fn),
      checks: (lang.workflow.checks || []).map(fn),
    },
  };
}

export function redactDraft(draft: KbDraft): KbDraft {
  return {
    category: redactSecretStrings(draft.category),
    title: redactSecretStrings(draft.title),
    en: mapLanguageFields(draft.en, redactSecretStrings),
    ur: mapLanguageFields(draft.ur, redactSecretStrings),
  };
}

export function sanitizeDraftFields(
  draft: KbDraft,
  sanitizeStr: (s: string) => string
): KbDraft {
  return {
    category: draft.category,
    title: sanitizeStr(draft.title),
    en: mapLanguageFields(draft.en, sanitizeStr),
    ur: mapLanguageFields(draft.ur, sanitizeStr),
  };
}

export function collectDraftStrings(draft: KbDraft): string {
  const parts: string[] = [draft.title];
  for (const lang of [draft.en, draft.ur]) {
    parts.push(
      lang.overview,
      lang.technicalBreakdown,
      lang.howItWorks,
      lang.rootCause,
      lang.requestResponseAnalysis,
      lang.impact,
      lang.observations,
      lang.workflow.logic,
      ...lang.workflow.steps,
      ...(lang.workflow.checks || [])
    );
  }
  return parts.join("\n");
}

function normalizeSectionString(val: unknown, fallback = NOT_MENTIONED): string {
  if (typeof val === "string" && val.trim()) return val.trim();
  return fallback;
}

function normalizeWorkflow(raw: unknown): WorkflowSection {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const steps = Array.isArray(obj.steps)
    ? obj.steps.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const checks = Array.isArray(obj.checks)
    ? obj.checks.map((s) => String(s).trim()).filter(Boolean)
    : [];

  return {
    logic: normalizeSectionString(obj.logic),
    steps: steps.length > 0 ? steps : [NOT_MENTIONED],
    checks,
  };
}

function normalizeDraftLang(
  raw: unknown,
  fallbackOverview = NOT_MENTIONED
): KbDraftLanguage {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    overview: normalizeSectionString(obj.overview, fallbackOverview),
    technicalBreakdown: normalizeSectionString(obj.technicalBreakdown),
    howItWorks: normalizeSectionString(obj.howItWorks),
    rootCause: normalizeSectionString(obj.rootCause),
    requestResponseAnalysis: normalizeSectionString(obj.requestResponseAnalysis),
    impact: normalizeSectionString(obj.impact),
    observations: normalizeSectionString(obj.observations),
    workflow: normalizeWorkflow(obj.workflow),
  };
}

export function createFallbackDraft(
  explanationText: string,
  suggestedTitle: string,
  suggestedFolder: string
): KbDraft {
  return {
    category: suggestedFolder,
    title: suggestedTitle || "Untitled report",
    en: normalizeDraftLang(
      { overview: explanationText || NOT_MENTIONED },
      explanationText || NOT_MENTIONED
    ),
    ur: normalizeDraftLang({}, ""),
  };
}

export function parseDraftJson(
  raw: string,
  fallbackExplanation: string,
  suggestedTitle: string,
  suggestedFolder: string
): { draft: KbDraft; parsedCleanly: boolean } {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  const firstBrace = stripped.indexOf("{");
  const lastBrace = stripped.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    return {
      draft: createFallbackDraft(
        fallbackExplanation,
        suggestedTitle,
        suggestedFolder
      ),
      parsedCleanly: false,
    };
  }

  try {
    const parsed = JSON.parse(
      stripped.slice(firstBrace, lastBrace + 1)
    ) as Record<string, unknown>;

    const draft: KbDraft = {
      category:
        typeof parsed.category === "string" && parsed.category.trim()
          ? parsed.category.trim()
          : suggestedFolder,
      title:
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : suggestedTitle,
      en: normalizeDraftLang(parsed.en),
      ur: normalizeDraftLang(parsed.ur, ""),
    };

    return { draft, parsedCleanly: true };
  } catch {
    return {
      draft: createFallbackDraft(
        fallbackExplanation,
        suggestedTitle,
        suggestedFolder
      ),
      parsedCleanly: false,
    };
  }
}

export function toExplanationSections(lang: KbDraftLanguage): ExplanationSections {
  return {
    overview: lang.overview,
    technicalBreakdown: lang.technicalBreakdown,
    howItWorks: lang.howItWorks,
    rootCause: lang.rootCause,
    requestResponseAnalysis: lang.requestResponseAnalysis,
    impact: lang.impact,
    observations: lang.observations,
  };
}
