"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { GroupByMode, RepoReportItem, ReportFolder } from "@/lib/category";
import {
  computeSearchMatches,
  computeTopicProgress,
  type DoneMap,
  type ProgressExport,
  type TopicProgress,
} from "@/lib/progress";

type TopicSortMode = "most" | "least" | "name" | "recent";

const EXPANDED_STORAGE_KEY = "repo-browser:myProgressExpanded";

interface ReadingTrackerProps {
  repoSlug: string;
  reports: RepoReportItem[];
  allFolders: ReportFolder[];
  groupBy: GroupByMode;
  showInAllFolders: boolean;
  overrides: Record<number, string>;
  knownBugTypeTags?: Set<string>;
  searchQuery: string;
  doneMap: DoneMap;
  openedIds: number[];
  pinnedTopics: string[];
  onPinTopic: (topic: string) => void;
  onUnpinTopic: (topic: string) => void;
  onSelectTopic: (topic: string, isFolder: boolean) => void;
  onNextUnread: (items: RepoReportItem[]) => void;
  onResetTopic: (itemIds: number[]) => void;
  onResetAll: () => void;
  onImportProgress: (data: Partial<ProgressExport>) => void;
}

interface TopicCardData {
  key: string;
  name: string;
  isPinned: boolean;
  isFolder: boolean;
  items: RepoReportItem[];
  progress: TopicProgress;
  lastReadAt: number;
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 text-[var(--text-3)] transition-transform duration-100 ${
        open ? "rotate-90" : ""
      }`}
      aria-hidden="true"
    >
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

function DotsIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="3.5" cy="8" r="1.25" />
      <circle cx="8" cy="8" r="1.25" />
      <circle cx="12.5" cy="8" r="1.25" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 4h11M6 4V2.5h4V4M4.5 4l.5 9.5h6L11.5 4" />
    </svg>
  );
}

export function ReadingTracker({
  repoSlug,
  reports,
  allFolders,
  groupBy,
  showInAllFolders,
  overrides,
  knownBugTypeTags,
  searchQuery,
  doneMap,
  openedIds,
  pinnedTopics,
  onPinTopic,
  onUnpinTopic,
  onSelectTopic,
  onNextUnread,
  onResetTopic,
  onResetAll,
  onImportProgress,
}: ReadingTrackerProps) {
  const [expanded, setExpanded] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [tab, setTab] = useState<"search" | "all">("all");
  const [topicSort, setTopicSort] = useState<TopicSortMode>("most");
  const [menuOpen, setMenuOpen] = useState(false);
  const [openCardMenuKey, setOpenCardMenuKey] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(EXPANDED_STORAGE_KEY);
      if (saved !== null) {
        setExpanded(saved === "true");
      }
    } catch {
      // Ignore
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(EXPANDED_STORAGE_KEY, String(expanded));
    } catch {
      // Ignore
    }
  }, [expanded, hydrated]);

  useEffect(() => {
    if (!menuOpen && !openCardMenuKey) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setOpenCardMenuKey(null);
      }
    };

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-card-menu]")) {
        setOpenCardMenuKey(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handlePointerDown);
    };
  }, [menuOpen, openCardMenuKey]);

  const overall = useMemo(
    () => computeTopicProgress(reports, doneMap, () => true),
    [reports, doneMap]
  );

  const currentSearchMatches = useMemo(() => {
    if (!searchQuery.trim()) return [];
    return computeSearchMatches(reports, searchQuery, {
      groupBy,
      showInAllFolders,
      overrides,
      knownBugTypeTags,
    });
  }, [reports, searchQuery, groupBy, showInAllFolders, overrides, knownBugTypeTags]);

  const currentSearchProgress = useMemo(() => {
    const ids = new Set(currentSearchMatches.map((m) => m.number));
    return computeTopicProgress(reports, doneMap, (it) => ids.has(it.number));
  }, [reports, doneMap, currentSearchMatches]);

  const topicCards = useMemo(() => {
    const cards: TopicCardData[] = [];
    const seenNames = new Set<string>();

    const maxDoneTs = (items: RepoReportItem[]) => {
      let maxTs = 0;
      for (const it of items) {
        const ts = doneMap[it.number] || 0;
        if (ts > maxTs) maxTs = ts;
      }
      return maxTs;
    };

    for (const topic of pinnedTopics) {
      const matches = computeSearchMatches(reports, topic, {
        groupBy,
        showInAllFolders,
        overrides,
        knownBugTypeTags,
      });
      const matchIds = new Set(matches.map((m) => m.number));
      const progress = computeTopicProgress(reports, doneMap, (it) =>
        matchIds.has(it.number)
      );
      seenNames.add(topic.toLowerCase());
      cards.push({
        key: `pinned:${topic}`,
        name: topic,
        isPinned: true,
        isFolder: false,
        items: matches,
        progress,
        lastReadAt: maxDoneTs(matches),
      });
    }

    for (const folder of allFolders) {
      if (seenNames.has(folder.name.toLowerCase())) continue;
      const folderIds = new Set(folder.items.map((i) => i.number));
      const progress = computeTopicProgress(reports, doneMap, (it) =>
        folderIds.has(it.number)
      );
      if (progress.read === 0) continue;
      cards.push({
        key: `folder:${folder.name}`,
        name: folder.name,
        isPinned: false,
        isFolder: true,
        items: folder.items,
        progress,
        lastReadAt: maxDoneTs(folder.items),
      });
    }

    cards.sort((a, b) => {
      if (topicSort === "most") return b.progress.percent - a.progress.percent;
      if (topicSort === "least") return a.progress.percent - b.progress.percent;
      if (topicSort === "recent") return b.lastReadAt - a.lastReadAt;
      return a.name.localeCompare(b.name);
    });

    return cards;
  }, [
    pinnedTopics,
    allFolders,
    reports,
    doneMap,
    groupBy,
    showInAllFolders,
    overrides,
    knownBugTypeTags,
    topicSort,
  ]);

  const handleExport = () => {
    const payload: ProgressExport = {
      done: doneMap,
      opened: openedIds,
      pinnedTopics,
    };
    const safeRepo = (repoSlug || "repo").replace(/[^a-zA-Z0-9._-]+/g, "-");
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `progress-${safeRepo}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<ProgressExport>;
      onImportProgress(parsed);
    } catch (err) {
      console.error("Failed to import progress JSON:", err);
    }
  };

  const activeTab = searchQuery.trim() ? tab : "all";
  const isCurrentPinned = pinnedTopics.some(
    (p) => p.toLowerCase() === searchQuery.trim().toLowerCase()
  );

  return (
    <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)]">
      {/* 36px Header Strip */}
      <div className="h-9 px-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text)] hover:text-white transition-colors duration-100 shrink-0"
        >
          <ChevronIcon open={expanded} />
          <span>My Progress</span>
        </button>

        <div className="flex-1 min-w-[24px] h-[2px] bg-[var(--border)] overflow-hidden">
          <div
            className="h-full bg-[var(--accent)]"
            style={{ width: `${overall.percent}%` }}
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[12px] text-[var(--text-2)] tabular-nums">
            {overall.read.toLocaleString("en-US")} /{" "}
            {overall.total.toLocaleString("en-US")}
          </span>

          <div ref={menuRef} className="relative">
            <button
              type="button"
              aria-label="Progress options"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors duration-100"
            >
              <DotsIcon />
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
                e.target.value = "";
              }}
            />

            {menuOpen && (
              <div className="absolute right-0 top-full mt-1 w-48 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] shadow-[0_8px_24px_rgba(0,0,0,0.4)] z-30 py-1">
                <div className="px-3 py-1 text-[12px] text-[var(--text-3)]">
                  Data
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    handleExport();
                  }}
                  className="flex h-8 w-full items-center px-3 text-left text-[13px] text-[var(--text)] hover:bg-[var(--hover)] transition-colors duration-100"
                >
                  Export progress
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex h-8 w-full items-center px-3 text-left text-[13px] text-[var(--text)] hover:bg-[var(--hover)] transition-colors duration-100"
                >
                  Import progress
                </button>

                <div className="my-1 border-t border-[var(--border)]" />

                <div className="px-3 py-1 text-[12px] text-[var(--text-3)]">
                  Danger zone
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    if (window.confirm("Reset ALL progress for this repo?")) {
                      onResetAll();
                    }
                  }}
                  className="flex h-8 w-full items-center gap-2 px-3 text-left text-[13px] text-[var(--danger)] hover:bg-[rgba(229,83,75,0.1)] transition-colors duration-100"
                >
                  <TrashIcon />
                  <span>Reset all progress</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Body */}
      {expanded && (
        <div className="max-h-[240px] overflow-y-auto border-t border-[var(--border)] px-3 py-2.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-2)] tabular-nums">
            <span>
              Overall: {overall.read} / {overall.total} done ({overall.percent}%)
            </span>
          </div>

          {/* Tabs & Sort Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-0.5 text-[12px] shrink-0">
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setTab("search")}
                  className={`px-2 py-0.5 rounded-[4px] whitespace-nowrap transition-colors duration-100 ${
                    activeTab === "search"
                      ? "bg-[var(--surface-2)] text-[var(--text)] font-medium"
                      : "text-[var(--text-2)] hover:text-[var(--text)]"
                  }`}
                >
                  This Search
                </button>
              )}
              <button
                type="button"
                onClick={() => setTab("all")}
                className={`px-2 py-0.5 rounded-[4px] whitespace-nowrap transition-colors duration-100 ${
                  activeTab === "all"
                    ? "bg-[var(--surface-2)] text-[var(--text)] font-medium"
                    : "text-[var(--text-2)] hover:text-[var(--text)]"
                }`}
              >
                All Topics
              </button>
            </div>

            {activeTab === "all" && (
              <div className="relative">
                <select
                  value={topicSort}
                  onChange={(e) => setTopicSort(e.target.value as TopicSortMode)}
                  aria-label="Sort topics"
                  className="h-7 appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2 pr-6 text-[12px] text-[var(--text-2)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="most">Most progress</option>
                  <option value="least">Least progress</option>
                  <option value="name">Name</option>
                  <option value="recent">Recently read</option>
                </select>
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
                  aria-hidden="true"
                >
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </div>
            )}
          </div>

          {activeTab === "search" && searchQuery.trim() ? (
            <div className="border-t border-[var(--border)] pt-2 space-y-2 text-[12px]">
              <div className="font-medium text-[var(--text)] truncate">
                Topic: {searchQuery.trim()}
              </div>
              <div className="grid grid-cols-2 gap-1 text-[12px] text-[var(--text-2)] tabular-nums">
                <span>Total: {currentSearchProgress.total}</span>
                <span>Read: {currentSearchProgress.read}</span>
                <span>Remaining: {currentSearchProgress.remaining}</span>
                <span>Progress: {currentSearchProgress.percent}%</span>
              </div>
              <div className="h-[2px] w-full bg-[var(--border)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)]"
                  style={{ width: `${currentSearchProgress.percent}%` }}
                />
              </div>
              <div className="flex flex-wrap gap-2 pt-0.5">
                {!isCurrentPinned && (
                  <button
                    type="button"
                    onClick={() => onPinTopic(searchQuery.trim())}
                    className="h-[30px] rounded-[6px] border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)] transition-colors duration-100"
                  >
                    Pin this topic
                  </button>
                )}
                <button
                  type="button"
                  disabled={currentSearchProgress.remaining === 0}
                  onClick={() => onNextUnread(currentSearchMatches)}
                  className="h-[30px] rounded-[6px] border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-40 transition-colors duration-100"
                >
                  Next unread
                </button>
              </div>
            </div>
          ) : topicCards.length === 0 ? (
            <div className="text-[12px] text-[var(--text-3)]">
              Pin a search or mark reports done to track topics.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
              {topicCards.map((card) => (
                <div key={card.key} className="py-2 space-y-1 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectTopic(card.name, card.isFolder)}
                      className="font-medium text-[var(--text)] hover:text-white truncate text-left"
                    >
                      {card.name}
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {card.isPinned && (
                        <button
                          type="button"
                          onClick={() => onUnpinTopic(card.name)}
                          className="text-[12px] text-[var(--text-3)] hover:text-[var(--text)] px-1"
                        >
                          Unpin
                        </button>
                      )}

                      <div data-card-menu className="relative">
                        <button
                          type="button"
                          aria-label={`Options for ${card.name}`}
                          onClick={() =>
                            setOpenCardMenuKey(
                              openCardMenuKey === card.key ? null : card.key
                            )
                          }
                          className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-3)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
                        >
                          <DotsIcon />
                        </button>
                        {openCardMenuKey === card.key && (
                          <div className="absolute right-0 top-full mt-1 w-32 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] shadow-[0_8px_24px_rgba(0,0,0,0.4)] z-20 py-1">
                            <button
                              type="button"
                              onClick={() => {
                                setOpenCardMenuKey(null);
                                if (
                                  window.confirm(
                                    `Reset progress for "${card.name}"?`
                                  )
                                ) {
                                  onResetTopic(card.items.map((i) => i.number));
                                }
                              }}
                              className="flex h-8 w-full items-center px-3 text-left text-[13px] text-[var(--danger)] hover:bg-[rgba(229,83,75,0.1)]"
                            >
                              Reset topic
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-[12px] text-[var(--text-3)] tabular-nums">
                    {card.progress.read}/{card.progress.total} done ({card.progress.percent}%)
                  </div>

                  <div className="h-[2px] w-full bg-[var(--border)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--accent)]"
                      style={{ width: `${card.progress.percent}%` }}
                    />
                  </div>

                  <button
                    type="button"
                    disabled={card.progress.remaining === 0}
                    onClick={() => onNextUnread(card.items)}
                    className="text-[12px] text-[var(--text-2)] hover:text-[var(--text)] disabled:opacity-40"
                  >
                    Next unread in this topic
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
