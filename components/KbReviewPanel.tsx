"use client";

import React, { useEffect, useState } from "react";
import { DEFAULT_KB_FOLDERS } from "@/lib/kb/folders";
import {
  collectDraftStrings,
  createFallbackDraft,
  redactDraft,
  sanitizeDraftFields,
  toExplanationSections,
} from "@/lib/kb/redact";
import type { KbDraft, KbEntry } from "@/lib/kb/types";
import { findLeftovers } from "@/lib/leftover";
import { findProgramLeftovers } from "@/lib/program";
import { deriveRoots } from "@/lib/autoBrand";

interface KbReviewPanelProps {
  open: boolean;
  initialSection: "explanation" | "workflow";
  draft: KbDraft | null;
  draftLoading: boolean;
  draftError: { message: string; kind: string } | null;
  existingEntry: KbEntry | null;
  allFolders: string[];
  suggestedFolder: string;
  extraTags: string[];
  repoKey: string;
  reportKey: string;
  sourceUrl?: string;
  program?: string;
  targetDomains: string[];
  brandNames: string[];
  programNames: string[];
  repDomain: string;
  repBrand: string;
  sanitizeText: (s: string) => string;
  onClose: () => void;
  onRetryDraft: () => void;
  onRegenerateDraft: () => void;
  onSaved: (entry: KbEntry, folder: string) => void;
  onOpenChecklist: () => void;
}

const EXPLANATION_FIELDS: Array<{
  key: keyof Omit<KbDraft["en"], "workflow">;
  label: string;
}> = [
  { key: "overview", label: "Overview" },
  { key: "technicalBreakdown", label: "Technical breakdown" },
  { key: "howItWorks", label: "How it works" },
  { key: "rootCause", label: "Root cause" },
  { key: "requestResponseAnalysis", label: "Request & response analysis" },
  { key: "impact", label: "Impact" },
  { key: "observations", label: "Observations" },
];

export function KbReviewPanel({
  open,
  initialSection,
  draft,
  draftLoading,
  draftError,
  existingEntry,
  allFolders,
  suggestedFolder,
  extraTags,
  repoKey,
  reportKey,
  sourceUrl,
  program,
  targetDomains,
  brandNames,
  programNames,
  repDomain,
  repBrand,
  sanitizeText,
  onClose,
  onRetryDraft,
  onRegenerateDraft,
  onSaved,
  onOpenChecklist,
}: KbReviewPanelProps) {
  const [localDraft, setLocalDraft] = useState<KbDraft>(() =>
    createFallbackDraft("", "Untitled report", suggestedFolder)
  );
  const [folder, setFolder] = useState(suggestedFolder);
  const [newFolderMode, setNewFolderMode] = useState(false);
  const [customFolder, setCustomFolder] = useState("");
  const [langTab, setLangTab] = useState<"en" | "ur">("en");
  const [notes, setNotes] = useState("");
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [leftoverWarn, setLeftoverWarn] = useState<{
    words: string[];
    section: "explanation" | "workflow";
  } | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  useEffect(() => {
    if (draft) {
      setLocalDraft(draft);
      setEdited(false);
    }
  }, [draft]);

  useEffect(() => {
    setFolder(existingEntry?.folder || suggestedFolder);
    setNotes(existingEntry?.notes || "");
    setNewFolderMode(false);
    setCustomFolder("");
    setSaveError("");
    setLeftoverWarn(null);
    setSavedToast(null);
  }, [existingEntry, suggestedFolder, open]);

  if (!open) return null;

  const folderOptions = Array.from(
    new Set([...DEFAULT_KB_FOLDERS, ...allFolders, suggestedFolder, folder])
  ).filter(Boolean);

  const activeFolder = newFolderMode
    ? customFolder.trim() || "Other"
    : folder || "Other";

  const updateExpField = (
    key: keyof Omit<KbDraft["en"], "workflow">,
    value: string
  ) => {
    setEdited(true);
    setLocalDraft((prev) => ({
      ...prev,
      [langTab]: {
        ...prev[langTab],
        [key]: value,
      },
    }));
  };

  const updateWorkflow = (
    updater: (wf: KbDraft["en"]["workflow"]) => KbDraft["en"]["workflow"]
  ) => {
    setEdited(true);
    setLocalDraft((prev) => ({
      ...prev,
      [langTab]: {
        ...prev[langTab],
        workflow: updater(prev[langTab].workflow),
      },
    }));
  };

  const executeSave = async (
    section: "explanation" | "workflow",
    draftToSave: KbDraft,
    skipLeftoverCheck = false
  ) => {
    setSaveError("");
    const redacted = redactDraft(draftToSave);

    // Check Roman Urdu non-empty
    const urContent =
      section === "explanation"
        ? redacted.ur.overview.trim()
        : redacted.ur.workflow.logic.trim() ||
          redacted.ur.workflow.steps.join("").trim();

    if (!urContent) {
      const ok = window.confirm("Roman Urdu is empty. Save anyway?");
      if (!ok) return;
    }

    // Check leftovers
    if (!skipLeftoverCheck) {
      const allText = collectDraftStrings(redacted);
      const roots = deriveRoots(targetDomains, brandNames);
      const brandLeft = findLeftovers(allText, roots, [], repDomain, repBrand);
      const progLeft = findProgramLeftovers(allText, programNames, repBrand);
      const words = Array.from(
        new Set([...brandLeft.map((l) => l.word), ...progLeft.map((l) => l.word)])
      );
      if (words.length > 0) {
        setLeftoverWarn({ words, section });
        return;
      }
    }

    // Confirm update if already exists
    if (existingEntry) {
      const parts: string[] = [];
      if (existingEntry.explanation) parts.push("explanation");
      if (existingEntry.workflow) parts.push("workflow");
      const dateStr = existingEntry.createdAt.slice(0, 10);
      const ok = window.confirm(
        `Already saved on ${dateStr} (${parts.join(" + ") || "entry"}). Update it?`
      );
      if (!ok) return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        repoKey,
        reportKey,
        title: redacted.title || "Untitled report",
        sourceUrl,
        program,
        folder: activeFolder,
        tags: extraTags,
        notes,
      };

      if (section === "explanation") {
        payload.explanation = {
          en: toExplanationSections(redacted.en),
          ur: toExplanationSections(redacted.ur),
        };
      } else {
        payload.workflow = {
          en: redacted.en.workflow,
          ur: redacted.ur.workflow,
        };
      }

      const res = await fetch("/api/kb", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as { entry?: KbEntry; error?: string };
      if (!res.ok || !data.entry) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      setLeftoverWarn(null);
      setSavedToast(activeFolder);
      onSaved(data.entry, activeFolder);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const currentLang = localDraft[langTab];

  return (
    <div className="fixed inset-y-10 right-0 z-50 w-full max-w-[540px] border-l border-[var(--border)] bg-[var(--surface)] shadow-[0_8px_24px_rgba(0,0,0,0.4)] flex flex-col">
      {/* Header */}
      <div className="shrink-0 border-b border-[var(--border)] px-3 py-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[var(--text)] truncate">
            Review &amp; Approve ({initialSection === "explanation" ? "Explanation" : "Workflow"})
          </div>
          <div className="text-[12px] text-[var(--text-3)] truncate">
            {localDraft.title}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={draftLoading}
            onClick={() => {
              if (edited && !window.confirm("Discard edits and regenerate draft?")) {
                return;
              }
              onRegenerateDraft();
            }}
            className="h-[30px] rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-40"
          >
            Regenerate draft
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close review panel"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
          >
            ×
          </button>
        </div>
      </div>

      {/* Folder + Language Tabs */}
      <div className="shrink-0 border-b border-[var(--border)] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-[var(--text-2)]">Folder:</span>
          {!newFolderMode ? (
            <select
              value={folder}
              onChange={(e) => {
                if (e.target.value === "__new__") {
                  setNewFolderMode(true);
                } else {
                  setFolder(e.target.value);
                }
              }}
              className="h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
            >
              {folderOptions.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
              <option value="__new__">New folder...</option>
            </select>
          ) : (
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={customFolder}
                onChange={(e) => setCustomFolder(e.target.value)}
                placeholder="Folder name"
                className="h-8 w-36 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text)]"
              />
              <button
                type="button"
                onClick={() => setNewFolderMode(false)}
                className="h-8 px-2 text-[12px] text-[var(--text-2)] hover:text-[var(--text)]"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        <div className="inline-flex rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-0.5 text-[12px]">
          <button
            type="button"
            onClick={() => setLangTab("en")}
            className={`px-2.5 py-1 rounded-[4px] ${
              langTab === "en"
                ? "bg-[var(--surface-2)] text-[var(--text)] font-medium"
                : "text-[var(--text-2)]"
            }`}
          >
            English
          </button>
          <button
            type="button"
            onClick={() => setLangTab("ur")}
            className={`px-2.5 py-1 rounded-[4px] ${
              langTab === "ur"
                ? "bg-[var(--surface-2)] text-[var(--text)] font-medium"
                : "text-[var(--text-2)]"
            }`}
          >
            Roman Urdu
          </button>
        </div>
      </div>

      {/* Status / Errors / Leftover Warning / Toast */}
      {draftLoading && (
        <div className="shrink-0 border-b border-[var(--border)] px-3 py-2 text-[12px] text-[var(--text-2)]">
          Generating structured English + Roman Urdu draft...
        </div>
      )}

      {draftError && (
        <div className="shrink-0 border-b border-[var(--border)] px-3 py-2 flex items-center justify-between gap-2 text-[12px] text-[var(--danger)]">
          <span>
            [{draftError.kind}] {draftError.message}
          </span>
          {draftError.kind !== "blocked" && (
            <button
              type="button"
              onClick={onRetryDraft}
              className="h-7 rounded-[6px] border border-[var(--danger)]/50 px-2 text-[12px]"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {leftoverWarn && (
        <div className="shrink-0 border-b border-[var(--border)] bg-[rgba(212,167,44,0.1)] px-3 py-2 space-y-1.5 text-[12px] text-[var(--warn)]">
          <div>
            Possible real names found in this draft:{" "}
            {leftoverWarn.words.join(", ")}. Save anyway?
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const cleaned = sanitizeDraftFields(localDraft, sanitizeText);
                setLocalDraft(cleaned);
                setLeftoverWarn(null);
              }}
              className="h-7 rounded-[6px] bg-[var(--accent)] px-2.5 text-[12px] font-medium text-[var(--accent-fg)]"
            >
              Auto-replace
            </button>
            <button
              type="button"
              onClick={() =>
                void executeSave(leftoverWarn.section, localDraft, true)
              }
              className="h-7 rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] text-[var(--text)]"
            >
              Save anyway
            </button>
          </div>
        </div>
      )}

      {saveError && (
        <div className="shrink-0 border-b border-[var(--border)] px-3 py-2 text-[12px] text-[var(--danger)]">
          {saveError}
        </div>
      )}

      {savedToast && (
        <div className="shrink-0 border-b border-[var(--border)] bg-[rgba(63,182,139,0.12)] px-3 py-2 flex items-center justify-between gap-2 text-[12px] text-[var(--accent)]">
          <span>Saved to {savedToast}</span>
          <button
            type="button"
            onClick={onOpenChecklist}
            className="h-7 rounded-[6px] border border-[var(--accent)]/50 px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)]"
          >
            Open in Checklist
          </button>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
        <div>
          <label className="block text-[12px] text-[var(--text-2)] mb-1">
            Title
          </label>
          <input
            type="text"
            value={localDraft.title}
            onChange={(e) => {
              setEdited(true);
              setLocalDraft((prev) => ({ ...prev, title: e.target.value }));
            }}
            className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--text)]"
          />
        </div>

        {/* Section 1: Explanation */}
        <div className="border-t border-[var(--border)] pt-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[var(--text)]">
              Explanation ({langTab === "en" ? "English" : "Roman Urdu"})
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void executeSave("explanation", localDraft)}
              className="h-[30px] rounded-[6px] bg-[var(--accent)] px-3 text-[13px] font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40"
            >
              Save explanation
            </button>
          </div>

          {EXPLANATION_FIELDS.map(({ key, label }) => (
            <div key={key}>
              <label className="block text-[12px] text-[var(--text-2)] mb-1">
                {label}
              </label>
              <textarea
                rows={2}
                value={currentLang[key]}
                onChange={(e) => updateExpField(key, e.target.value)}
                className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[12.5px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          ))}
        </div>

        {/* Section 2: Reproduction workflow */}
        <div className="border-t border-[var(--border)] pt-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[var(--text)]">
              Reproduction workflow ({langTab === "en" ? "English" : "Roman Urdu"})
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void executeSave("workflow", localDraft)}
              className="h-[30px] rounded-[6px] bg-[var(--accent)] px-3 text-[13px] font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40"
            >
              Save workflow
            </button>
          </div>

          <div>
            <label className="block text-[12px] text-[var(--text-2)] mb-1">
              Underlying logic
            </label>
            <textarea
              rows={2}
              value={currentLang.workflow.logic}
              onChange={(e) =>
                updateWorkflow((wf) => ({ ...wf, logic: e.target.value }))
              }
              className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[12.5px] text-[var(--text)]"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[12px] text-[var(--text-2)]">Steps</label>
              <button
                type="button"
                onClick={() =>
                  updateWorkflow((wf) => ({ ...wf, steps: [...wf.steps, ""] }))
                }
                className="text-[12px] text-[var(--text-2)] hover:text-[var(--text)]"
              >
                + Add step
              </button>
            </div>

            {currentLang.workflow.steps.map((step, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <span className="w-5 text-[12px] text-[var(--text-3)] tabular-nums">
                  {idx + 1}.
                </span>
                <input
                  type="text"
                  value={step}
                  onChange={(e) =>
                    updateWorkflow((wf) => ({
                      ...wf,
                      steps: wf.steps.map((s, i) =>
                        i === idx ? e.target.value : s
                      ),
                    }))
                  }
                  className="flex-1 h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12.5px] text-[var(--text)]"
                />
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() =>
                    updateWorkflow((wf) => {
                      const arr = [...wf.steps];
                      [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
                      return { ...wf, steps: arr };
                    })
                  }
                  className="h-7 px-1.5 text-[11px] text-[var(--text-3)] hover:text-[var(--text)] disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={idx === currentLang.workflow.steps.length - 1}
                  onClick={() =>
                    updateWorkflow((wf) => {
                      const arr = [...wf.steps];
                      [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
                      return { ...wf, steps: arr };
                    })
                  }
                  className="h-7 px-1.5 text-[11px] text-[var(--text-3)] hover:text-[var(--text)] disabled:opacity-30"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateWorkflow((wf) => ({
                      ...wf,
                      steps: wf.steps.filter((_, i) => i !== idx),
                    }))
                  }
                  className="h-7 px-1.5 text-[11px] text-[var(--danger)]"
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[12px] text-[var(--text-2)]">Checks</label>
              <button
                type="button"
                onClick={() =>
                  updateWorkflow((wf) => ({
                    ...wf,
                    checks: [...(wf.checks || []), ""],
                  }))
                }
                className="text-[12px] text-[var(--text-2)] hover:text-[var(--text)]"
              >
                + Add check
              </button>
            </div>
            {(currentLang.workflow.checks || []).map((chk, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={chk}
                  onChange={(e) =>
                    updateWorkflow((wf) => ({
                      ...wf,
                      checks: (wf.checks || []).map((c, i) =>
                        i === idx ? e.target.value : c
                      ),
                    }))
                  }
                  className="flex-1 h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12.5px] text-[var(--text)]"
                />
                <button
                  type="button"
                  onClick={() =>
                    updateWorkflow((wf) => ({
                      ...wf,
                      checks: (wf.checks || []).filter((_, i) => i !== idx),
                    }))
                  }
                  className="h-7 px-1.5 text-[11px] text-[var(--danger)]"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* My notes */}
        <div className="border-t border-[var(--border)] pt-3">
          <label className="block text-[12px] text-[var(--text-2)] mb-1">
            My notes
          </label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Personal notes..."
            className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[12.5px] text-[var(--text)]"
          />
        </div>
      </div>
    </div>
  );
}
