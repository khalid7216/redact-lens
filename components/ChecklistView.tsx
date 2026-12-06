"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_KB_FOLDERS } from "@/lib/kb/folders";
import {
  filterAndSortKbEntries,
  type KbFilterMode,
  type KbSortMode,
} from "@/lib/kb/search";
import type { ExplanationSections, KbEntry, KbFile } from "@/lib/kb/types";

const EXP_SECTIONS: Array<{ key: keyof ExplanationSections; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "technicalBreakdown", label: "Technical breakdown" },
  { key: "howItWorks", label: "How it works" },
  { key: "rootCause", label: "Root cause" },
  { key: "requestResponseAnalysis", label: "Request and response analysis" },
  { key: "impact", label: "Impact" },
  { key: "observations", label: "Observations" },
];

export function ChecklistView() {
  const [entries, setEntries] = useState<KbEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState(false);

  const [selectedFolder, setSelectedFolder] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<KbFilterMode>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortMode, setSortMode] = useState<KbSortMode>("recentlySaved");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailLang, setDetailLang] = useState<"en" | "ur" | "side">("en");
  const [collapsedBlocks, setCollapsedBlocks] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState<KbEntry | null>(null);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);

  const importInputRef = useRef<HTMLInputElement>(null);

  const fetchEntries = async () => {
    setLoading(true);
    setApiError(false);
    try {
      const res = await fetch("/api/kb");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as KbFile;
      setEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch {
      setApiError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchEntries();
  }, []);

  const allFolderNames = useMemo(() => {
    const extra = new Set<string>();
    for (const e of entries) {
      if (
        e.folder &&
        !(DEFAULT_KB_FOLDERS as readonly string[]).includes(e.folder)
      ) {
        extra.add(e.folder);
      }
    }
    return [
      ...DEFAULT_KB_FOLDERS,
      ...Array.from(extra).sort((a, b) => a.localeCompare(b)),
    ];
  }, [entries]);

  const folderCounts = useMemo(() => {
    const map = new Map<
      string,
      { exp: number; wf: number; total: number }
    >();
    for (const f of allFolderNames) {
      map.set(f, { exp: 0, wf: 0, total: 0 });
    }
    for (const e of entries) {
      const curr = map.get(e.folder) || { exp: 0, wf: 0, total: 0 };
      curr.total += 1;
      if (e.explanation) curr.exp += 1;
      if (e.workflow) curr.wf += 1;
      map.set(e.folder, curr);
    }
    return map;
  }, [entries, allFolderNames]);

  const stats = useMemo(() => {
    const withExp = entries.filter((e) => Boolean(e.explanation)).length;
    const withWf = entries.filter((e) => Boolean(e.workflow)).length;
    const usedFolders = new Set(entries.map((e) => e.folder)).size;
    return {
      total: entries.length,
      withExp,
      withWf,
      usedFolders,
    };
  }, [entries]);

  const visibleEntries = useMemo(
    () =>
      filterAndSortKbEntries(entries, {
        folder: selectedFolder,
        searchQuery,
        filter: filterMode,
        dateFrom,
        dateTo,
        sort: sortMode,
      }),
    [entries, selectedFolder, searchQuery, filterMode, dateFrom, dateTo, sortMode]
  );

  const selectedEntry = useMemo(
    () =>
      visibleEntries.find((e) => e.id === selectedId) ??
      entries.find((e) => e.id === selectedId) ??
      null,
    [visibleEntries, entries, selectedId]
  );

  const handleImportFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as KbFile;
      const res = await fetch("/api/kb/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const data = (await res.json()) as {
        added?: number;
        updated?: number;
        skipped?: number;
        entries?: KbEntry[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (Array.isArray(data.entries)) setEntries(data.entries);
      setImportSummary(
        `Imported: ${data.added ?? 0} added, ${data.updated ?? 0} updated, ${data.skipped ?? 0} skipped`
      );
    } catch (err) {
      setImportSummary(
        err instanceof Error ? `Import error: ${err.message}` : "Import failed."
      );
    }
  };

  const handleDeleteWorkflow = async (entry: KbEntry) => {
    if (!window.confirm(`Delete reproduction workflow for "${entry.title}"?`)) {
      return;
    }
    const res = await fetch(`/api/kb/${encodeURIComponent(entry.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deleteWorkflowOnly: true }),
    });
    if (res.ok) {
      const data = (await res.json()) as { entry: KbEntry };
      setEntries((prev) =>
        prev.map((e) => (e.id === entry.id ? data.entry : e))
      );
    }
  };

  const handleDeleteEntry = async (entry: KbEntry) => {
    if (!window.confirm(`Delete "${entry.title}" from Checklist?`)) {
      return;
    }
    const res = await fetch(`/api/kb/${encodeURIComponent(entry.id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setEntries((prev) => prev.filter((e) => e.id !== entry.id));
      if (selectedId === entry.id) setSelectedId(null);
      setEditing(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editDraft) return;
    const res = await fetch(`/api/kb/${encodeURIComponent(editDraft.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: editDraft.title,
        folder: editDraft.folder,
        notes: editDraft.notes,
        explanation: editDraft.explanation
          ? { en: editDraft.explanation.en, ur: editDraft.explanation.ur }
          : undefined,
        workflow: editDraft.workflow
          ? { en: editDraft.workflow.en, ur: editDraft.workflow.ur }
          : undefined,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { entry: KbEntry };
      setEntries((prev) =>
        prev.map((e) => (e.id === editDraft.id ? data.entry : e))
      );
      setEditing(false);
      setEditDraft(null);
    }
  };

  const handleCopyMarkdown = async (entry: KbEntry) => {
    const lines = [`# ${entry.title}`, `Folder: ${entry.folder}`];
    if (entry.program) lines.push(`Program: ${entry.program}`);
    if (entry.sourceUrl) lines.push(`Source: ${entry.sourceUrl}`);
    if (entry.explanation) {
      lines.push("", "## Explanation (English)");
      EXP_SECTIONS.forEach((s) =>
        lines.push(`**${s.label}:** ${entry.explanation!.en[s.key]}`)
      );
      lines.push("", "## Explanation (Roman Urdu)");
      EXP_SECTIONS.forEach((s) =>
        lines.push(`**${s.label}:** ${entry.explanation!.ur[s.key]}`)
      );
    }
    if (entry.workflow) {
      lines.push("", "## Reproduction Workflow (English)");
      lines.push(`**Logic:** ${entry.workflow.en.logic}`);
      entry.workflow.en.steps.forEach((st, i) => lines.push(`${i + 1}. ${st}`));
      lines.push("", "## Reproduction Workflow (Roman Urdu)");
      lines.push(`**Logic:** ${entry.workflow.ur.logic}`);
      entry.workflow.ur.steps.forEach((st, i) => lines.push(`${i + 1}. ${st}`));
    }
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 1200);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)]">
      {apiError && (
        <div className="shrink-0 border-b border-[var(--border)] bg-[rgba(229,83,75,0.1)] px-3 py-2 flex items-center justify-between text-[12px] text-[var(--danger)]">
          <span>Could not reach the local knowledge base file</span>
          <button
            type="button"
            onClick={() => void fetchEntries()}
            className="h-7 rounded-[6px] border border-[var(--danger)]/50 px-2.5 text-[12px]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Stat Row */}
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px] tabular-nums">
        <div className="border-r border-[var(--border)] pr-3">
          <div className="text-[var(--text-3)]">Total saved reports</div>
          <div className="text-[14px] font-semibold text-[var(--text)]">
            {stats.total}
          </div>
        </div>
        <div className="border-r border-[var(--border)] pr-3">
          <div className="text-[var(--text-3)]">With explanation</div>
          <div className="text-[14px] font-semibold text-[var(--text)]">
            {stats.withExp}
          </div>
        </div>
        <div className="border-r border-[var(--border)] pr-3">
          <div className="text-[var(--text-3)]">With approved workflow</div>
          <div className="text-[14px] font-semibold text-[var(--text)]">
            {stats.withWf}
          </div>
        </div>
        <div>
          <div className="text-[var(--text-3)]">Folders in use</div>
          <div className="text-[14px] font-semibold text-[var(--text)]">
            {stats.usedFolders}
          </div>
        </div>
      </div>

      {/* Main Split */}
      <div className="flex-1 min-h-0 flex flex-col min-[1100px]:flex-row">
        {/* Mobile Folder Select (<1100px) */}
        <div className="min-[1100px]:hidden shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
          <select
            value={selectedFolder}
            onChange={(e) => setSelectedFolder(e.target.value)}
            aria-label="Select folder"
            className="h-8 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--text)]"
          >
            <option value="All">All ({entries.length})</option>
            {allFolderNames.map((f) => {
              const c = folderCounts.get(f) || { exp: 0, wf: 0, total: 0 };
              return (
                <option key={f} value={f}>
                  {f} ({c.exp}/{c.wf}/{c.total})
                </option>
              );
            })}
          </select>
        </div>

        {/* Desktop Sticky Folder Column */}
        <aside className="hidden min-[1100px]:flex w-60 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] overflow-y-auto">
          <button
            type="button"
            onClick={() => setSelectedFolder("All")}
            className={`h-8 px-3 flex items-center justify-between text-[13px] border-b border-[var(--border)] ${
              selectedFolder === "All"
                ? "bg-[var(--surface-2)] text-[var(--text)] border-l-2 border-l-[var(--accent)]"
                : "text-[var(--text-2)] hover:bg-[var(--hover)]"
            }`}
          >
            <span>All</span>
            <span className="text-[12px] text-[var(--text-3)] tabular-nums">
              {entries.length}
            </span>
          </button>

          {allFolderNames.map((f) => {
            const c = folderCounts.get(f) || { exp: 0, wf: 0, total: 0 };
            const active = selectedFolder === f;
            return (
              <button
                key={f}
                type="button"
                onClick={() => setSelectedFolder(f)}
                className={`h-8 px-3 flex items-center justify-between gap-2 text-[13px] border-b border-[var(--border)]/60 ${
                  active
                    ? "bg-[var(--surface-2)] text-[var(--text)] border-l-2 border-l-[var(--accent)]"
                    : "text-[var(--text-2)] hover:bg-[var(--hover)]"
                }`}
              >
                <span className="truncate">{f}</span>
                <span className="shrink-0 text-[11px] text-[var(--text-3)] tabular-nums">
                  {c.exp}/{c.wf}/{c.total}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Center + Right */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Toolbar */}
          <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, tags, English or Roman Urdu..."
              className="min-w-[180px] flex-1 h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--text)] placeholder-[var(--text-3)]"
            />
            <select
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as KbFilterMode)}
              className="h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text)]"
            >
              <option value="all">All</option>
              <option value="hasExplanation">Has explanation</option>
              <option value="hasWorkflow">Has workflow</option>
              <option value="both">Both</option>
              <option value="missingWorkflow">Missing workflow</option>
            </select>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="Saved from date"
              className="h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text)]"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="Saved to date"
              className="h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text)]"
            />
            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as KbSortMode)}
              className="h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text)]"
            >
              <option value="recentlySaved">Recently saved</option>
              <option value="recentlyUpdated">Recently updated</option>
              <option value="title">Title A-Z</option>
              <option value="folder">Folder</option>
            </select>

            <a
              href="/api/kb/export?format=json"
              className="inline-flex h-[30px] items-center rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)]"
            >
              Export JSON
            </a>
            <a
              href="/api/kb/export?format=md"
              className="inline-flex h-[30px] items-center rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)]"
            >
              Export Markdown
            </a>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="h-[30px] rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)]"
            >
              Import
            </button>
          </div>

          {importSummary && (
            <div className="shrink-0 border-b border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--text-2)] flex items-center justify-between">
              <span>{importSummary}</span>
              <button
                type="button"
                onClick={() => setImportSummary(null)}
                className="text-[var(--text-3)] hover:text-[var(--text)]"
              >
                ×
              </button>
            </div>
          )}

          {/* List + Detail */}
          <div className="flex-1 min-h-0 flex flex-col min-[1100px]:flex-row">
            {/* Entry List */}
            <div className="w-full min-[1100px]:w-80 h-1/2 min-[1100px]:h-full shrink-0 border-b min-[1100px]:border-b-0 min-[1100px]:border-r border-[var(--border)] overflow-y-auto">
              {loading ? (
                <div className="p-3 text-[12px] text-[var(--text-3)]">
                  Loading checklist...
                </div>
              ) : visibleEntries.length === 0 ? (
                <div className="p-3 text-[12px] text-[var(--text-3)]">
                  No saved entries match the current filters.
                </div>
              ) : (
                visibleEntries.map((entry) => {
                  const active = selectedEntry?.id === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(entry.id);
                        setEditing(false);
                        setEditDraft(null);
                      }}
                      className={`w-full text-left px-3 py-2.5 border-b border-[var(--border)]/60 transition-colors duration-100 ${
                        active
                          ? "bg-[var(--surface-2)] border-l-2 border-l-[var(--accent)] pl-[10px]"
                          : "hover:bg-[var(--hover)]"
                      }`}
                    >
                      <div className="text-[13px] font-medium text-[var(--text)] truncate">
                        {entry.title}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-3)] tabular-nums">
                        {entry.program && <span>{entry.program}</span>}
                        <span className="rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0 text-[var(--text-2)]">
                          {entry.folder}
                        </span>
                        <span
                          className={`rounded-[4px] border px-1.5 py-0 ${
                            entry.explanation
                              ? "border-[var(--accent)] text-[var(--accent)]"
                              : "border-[var(--border)] text-[var(--text-3)]"
                          }`}
                        >
                          Explanation
                        </span>
                        <span
                          className={`rounded-[4px] border px-1.5 py-0 ${
                            entry.workflow
                              ? "border-[var(--accent)] text-[var(--accent)]"
                              : "border-[var(--border)] text-[var(--text-3)]"
                          }`}
                        >
                          Workflow
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-[var(--text-3)] tabular-nums">
                        Saved {entry.createdAt.slice(0, 10)} · Updated{" "}
                        {entry.updatedAt.slice(0, 10)}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Detail Pane */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4">
              {!selectedEntry ? (
                <div className="text-[12px] text-[var(--text-3)]">
                  Select a saved entry to view its explanation and workflow.
                </div>
              ) : editing && editDraft ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold">Edit entry</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit()}
                        className="h-[30px] rounded-[6px] bg-[var(--accent)] px-3 text-[13px] font-medium text-[var(--accent-fg)]"
                      >
                        Save changes
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(false);
                          setEditDraft(null);
                        }}
                        className="h-[30px] rounded-[6px] border border-[var(--border)] px-3 text-[13px]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[12px] text-[var(--text-2)] mb-1">
                        Title
                      </label>
                      <input
                        type="text"
                        value={editDraft.title}
                        onChange={(e) =>
                          setEditDraft({ ...editDraft, title: e.target.value })
                        }
                        className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] text-[var(--text-2)] mb-1">
                        Folder
                      </label>
                      <input
                        type="text"
                        value={editDraft.folder}
                        onChange={(e) =>
                          setEditDraft({ ...editDraft, folder: e.target.value })
                        }
                        className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px]"
                      />
                    </div>
                  </div>
                  {editDraft.explanation && (
                    <div className="space-y-2 border-t border-[var(--border)] pt-2">
                      {EXP_SECTIONS.map(({ key, label }) => (
                        <div key={key} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-[var(--text-3)] mb-0.5">
                              {label} (EN)
                            </label>
                            <textarea
                              rows={2}
                              value={editDraft.explanation!.en[key]}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  explanation: {
                                    ...editDraft.explanation!,
                                    en: {
                                      ...editDraft.explanation!.en,
                                      [key]: e.target.value,
                                    },
                                  },
                                })
                              }
                              className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[12px]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[var(--text-3)] mb-0.5">
                              {label} (UR)
                            </label>
                            <textarea
                              rows={2}
                              value={editDraft.explanation!.ur[key]}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  explanation: {
                                    ...editDraft.explanation!,
                                    ur: {
                                      ...editDraft.explanation!.ur,
                                      [key]: e.target.value,
                                    },
                                  },
                                })
                              }
                              className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[12px]"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <div>
                    <label className="block text-[12px] text-[var(--text-2)] mb-1">
                      My notes
                    </label>
                    <textarea
                      rows={2}
                      value={editDraft.notes || ""}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, notes: e.target.value })
                      }
                      className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[12px]"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Detail Header */}
                  <div className="border-b border-[var(--border)] pb-3 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-[14px] font-semibold text-[var(--text)]">
                        {selectedEntry.title}
                      </h2>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-3)]">
                        <span>{selectedEntry.folder}</span>
                        {selectedEntry.program && (
                          <span>· {selectedEntry.program}</span>
                        )}
                        {selectedEntry.tags.map((t) => (
                          <span
                            key={t}
                            className="rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0 text-[11px]"
                          >
                            {t}
                          </span>
                        ))}
                        {selectedEntry.sourceUrl && (
                          <a
                            href={selectedEntry.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[var(--accent)] hover:underline"
                          >
                            Open source report
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="inline-flex rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-0.5 text-[12px]">
                        {(["en", "ur", "side"] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setDetailLang(m)}
                            className={`px-2 py-0.5 rounded-[4px] ${
                              detailLang === m
                                ? "bg-[var(--surface-2)] text-[var(--text)] font-medium"
                                : "text-[var(--text-2)]"
                            }`}
                          >
                            {m === "en"
                              ? "English"
                              : m === "ur"
                              ? "Roman Urdu"
                              : "Side by side"}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setEditDraft(structuredClone(selectedEntry));
                          setEditing(true);
                        }}
                        className="h-[30px] rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] text-[var(--text)] hover:bg-[var(--hover)]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyMarkdown(selectedEntry)}
                        className="h-[30px] rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] text-[var(--text)] hover:bg-[var(--hover)]"
                      >
                        {copiedMd ? "Copied" : "Copy as Markdown"}
                      </button>
                      {selectedEntry.workflow && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteWorkflow(selectedEntry)}
                          className="h-[30px] rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] text-[var(--danger)] hover:bg-[rgba(229,83,75,0.1)]"
                        >
                          Delete workflow
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteEntry(selectedEntry)}
                        className="h-[30px] rounded-[6px] border border-[var(--border)] px-2.5 text-[12px] text-[var(--danger)] hover:bg-[rgba(229,83,75,0.1)]"
                      >
                        Delete entry
                      </button>
                    </div>
                  </div>

                  {/* Explanation Sections */}
                  {selectedEntry.explanation && (
                    <div className="space-y-2">
                      {EXP_SECTIONS.map(({ key, label }) => {
                        const isCollapsed = collapsedBlocks[key];
                        return (
                          <div
                            key={key}
                            className="border-b border-[var(--border)] pb-2"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedBlocks((prev) => ({
                                  ...prev,
                                  [key]: !prev[key],
                                }))
                              }
                              className="w-full text-left text-[12px] font-semibold text-[var(--text-2)] hover:text-[var(--text)] py-1"
                            >
                              {isCollapsed ? "+" : "-"} {label}
                            </button>
                            {!isCollapsed && (
                              <div
                                className={
                                  detailLang === "side"
                                    ? "grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]"
                                    : "text-[13px]"
                                }
                              >
                                {(detailLang === "en" || detailLang === "side") && (
                                  <div className="whitespace-pre-wrap break-words text-[var(--text)]">
                                    {selectedEntry.explanation!.en[key]}
                                  </div>
                                )}
                                {(detailLang === "ur" || detailLang === "side") && (
                                  <div className="whitespace-pre-wrap break-words text-[var(--text-2)]">
                                    {selectedEntry.explanation!.ur[key]}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Workflow Section */}
                  {selectedEntry.workflow && (
                    <div className="border-b border-[var(--border)] pb-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-[var(--text)]">
                          Reproduction workflow
                        </span>
                        <span className="text-[11px] text-[var(--text-3)] tabular-nums">
                          Approved {selectedEntry.workflow.approvedAt.slice(0, 10)}
                        </span>
                      </div>

                      <div
                        className={
                          detailLang === "side"
                            ? "grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]"
                            : "space-y-2 text-[13px]"
                        }
                      >
                        {(detailLang === "en" || detailLang === "side") && (
                          <div className="space-y-1.5">
                            <div className="text-[var(--text-2)]">
                              <strong className="text-[var(--text)]">Logic:</strong>{" "}
                              {selectedEntry.workflow.en.logic}
                            </div>
                            <ol className="list-decimal pl-5 space-y-1">
                              {selectedEntry.workflow.en.steps.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ol>
                            {selectedEntry.workflow.en.checks &&
                              selectedEntry.workflow.en.checks.length > 0 && (
                                <ul className="list-disc pl-5 text-[var(--text-2)]">
                                  {selectedEntry.workflow.en.checks.map((c, i) => (
                                    <li key={i}>{c}</li>
                                  ))}
                                </ul>
                              )}
                          </div>
                        )}
                        {(detailLang === "ur" || detailLang === "side") && (
                          <div className="space-y-1.5 text-[var(--text-2)]">
                            <div>
                              <strong className="text-[var(--text)]">Logic:</strong>{" "}
                              {selectedEntry.workflow.ur.logic}
                            </div>
                            <ol className="list-decimal pl-5 space-y-1">
                              {selectedEntry.workflow.ur.steps.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ol>
                            {selectedEntry.workflow.ur.checks &&
                              selectedEntry.workflow.ur.checks.length > 0 && (
                                <ul className="list-disc pl-5">
                                  {selectedEntry.workflow.ur.checks.map((c, i) => (
                                    <li key={i}>{c}</li>
                                  ))}
                                </ul>
                              )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {selectedEntry.notes && (
                    <div className="text-[12px] text-[var(--text-2)]">
                      <div className="font-semibold text-[var(--text)] mb-1">
                        My notes
                      </div>
                      <div className="whitespace-pre-wrap">
                        {selectedEntry.notes}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
