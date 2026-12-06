"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  PRIMARY_PRIORITY,
  computeFolderExpanded,
  getJKNavigationTarget,
  getNormalizedMatchRange,
  groupReports,
  type GroupByMode,
  type RepoReportItem,
  type SortByMode,
} from "@/lib/category";
import {
  loadUniversalRepo,
  readCachedUniversalRepo,
} from "@/lib/universalLoader";
import { parseRepoUrlDetailed } from "@/lib/parseRepoUrl";
import {
  mergeProgressData,
  migrateReadReports,
  openReportAction,
  toggleDoneAction,
  type DoneMap,
  type ProgressExport,
} from "@/lib/progress";
import { ReadingTracker } from "./ReadingTracker";

const REPO_URL_KEY = "repo-browser:repoUrl";
const RECENT_REPOS_KEY = "repo-browser:recentRepos";
const GROUP_BY_KEY = "repo-browser:groupBy";
const LEGACY_FOLDER_STATE_KEY = "repo-browser:folderOpen";
const OVERRIDE_KEY = "categoryOverride:owner/repo";

function folderStateKey(slug: string, groupBy: GroupByMode): string {
  return `folderState:v2:${slug}:${groupBy}`;
}

function onlyOpenEntries(map: Record<string, boolean>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(map)) {
    if (v === true) out[k] = true;
  }
  return out;
}
const LEGACY_READ_IDS_KEY = "repo-browser:readIds";
const LEGACY_READ_REPORTS_KEY = "readReports";

type ReadFilterMode = "all" | "unread" | "read" | "openedNotDone";

const MAX_TOTAL_ROWS = 200;
const FOLDER_PAGE_SIZE = 50;

function SearchIcon() {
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
      className="text-[var(--text-3)]"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </svg>
  );
}

function RefreshIcon({ spinning }: { spinning: boolean }) {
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
      className={spinning ? "animate-spin" : ""}
      aria-hidden="true"
    >
      <path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6M13.5 2.5v2.75h-2.75" />
    </svg>
  );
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

function CheckIcon() {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 8.5l3 3 6-6.5" />
    </svg>
  );
}

function SmallSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex items-center justify-between gap-2 py-1 text-[13px] text-[var(--text)] cursor-pointer select-none">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors duration-100 ${
          checked ? "bg-[var(--accent)]" : "bg-[var(--border-strong)]"
        }`}
      >
        <span
          className={`inline-block h-3 w-3 rounded-full bg-white transition-transform duration-100 ${
            checked ? "translate-x-3.5" : "translate-x-0.5"
          }`}
        />
      </button>
    </label>
  );
}

export interface RepoContextInfo {
  owner: string;
  repo: string;
  branch: string;
}

interface RepoBrowserSidebarProps {
  selectedReportId?: number | null;
  doneMap: DoneMap;
  onChangeDoneMap: React.Dispatch<React.SetStateAction<DoneMap>>;
  onSelectReport: (item: RepoReportItem, ctx?: RepoContextInfo) => void;
  navDirectionTrigger?: { dir: "prev" | "next"; seq: number } | null;
}

export function RepoBrowserSidebar({
  selectedReportId,
  doneMap,
  onChangeDoneMap,
  onSelectReport,
  navDirectionTrigger,
}: RepoBrowserSidebarProps) {
  const [repoUrl, setRepoUrl] = useState("");
  const [repoSlug, setRepoSlug] = useState("owner/repo");
  const [repoContext, setRepoContext] = useState<RepoContextInfo | undefined>(
    undefined
  );
  const [recentRepos, setRecentRepos] = useState<string[]>([]);
  const [recentOpen, setRecentOpen] = useState(false);
  const [truncatedWarning, setTruncatedWarning] = useState(false);
  const [reports, setReports] = useState<RepoReportItem[]>([]);
  const [knownBugTypeTags, setKnownBugTypeTags] = useState<string[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [errorText, setErrorText] = useState("");

  const [groupBy, setGroupBy] = useState<GroupByMode>("bugType");
  const [sortBy, setSortBy] = useState<SortByMode>("upvotes");
  const [readFilter, setReadFilter] = useState<ReadFilterMode>("all");
  const [hideDone, setHideDone] = useState(false);
  const [autoMarkDone, setAutoMarkDone] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showInAllFolders, setShowInAllFolders] = useState(false);
  const [folderOpen, setFolderOpen] = useState<Record<string, boolean>>({});
  const [searchFolderOverrides, setSearchFolderOverrides] = useState<
    Record<string, boolean>
  >({});
  const [folderLimits, setFolderLimits] = useState<Record<string, number>>({});
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [openedIds, setOpenedIds] = useState<number[]>([]);
  const [pinnedTopics, setPinnedTopics] = useState<string[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [menuRowKey, setMenuRowKey] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const recentRef = useRef<HTMLDivElement>(null);

  const loadProgressForSlug = (slug: string) => {
    try {
      const doneRaw = window.localStorage.getItem(`doneReports:${slug}`);
      let loadedDone: DoneMap = doneRaw ? (JSON.parse(doneRaw) as DoneMap) : {};

      const legacy1 = window.localStorage.getItem(LEGACY_READ_IDS_KEY);
      const legacy2 = window.localStorage.getItem(LEGACY_READ_REPORTS_KEY);
      if (legacy1) {
        const ids = JSON.parse(legacy1) as number[];
        if (Array.isArray(ids) && ids.length > 0) {
          loadedDone = migrateReadReports(ids, loadedDone);
        }
      }
      if (legacy2) {
        const ids = JSON.parse(legacy2) as number[];
        if (Array.isArray(ids) && ids.length > 0) {
          loadedDone = migrateReadReports(ids, loadedDone);
        }
      }
      onChangeDoneMap(loadedDone);

      const openedRaw = window.localStorage.getItem(`openedReports:${slug}`);
      setOpenedIds(openedRaw ? (JSON.parse(openedRaw) as number[]) : []);

      const pinnedRaw = window.localStorage.getItem(`pinnedTopics:${slug}`);
      setPinnedTopics(pinnedRaw ? (JSON.parse(pinnedRaw) as string[]) : []);
    } catch {
      // Ignore malformed progress storage
    }
  };

  useEffect(() => {
    try {
      let activeSlug = "owner/repo";
      const savedRecent = window.localStorage.getItem(RECENT_REPOS_KEY);
      if (savedRecent) {
        const parsedRecent = JSON.parse(savedRecent) as string[];
        if (Array.isArray(parsedRecent)) setRecentRepos(parsedRecent.slice(0, 8));
      }

      const savedUrl = window.localStorage.getItem(REPO_URL_KEY);
      if (savedUrl) {
        setRepoUrl(savedUrl);
        try {
          const parsed = parseRepoUrlDetailed(savedUrl);
          const scopePart = parsed.scopePath ? `:${parsed.scopePath}` : "";
          activeSlug = `${parsed.owner}/${parsed.repo}${scopePart}`;
          setRepoSlug(activeSlug);
          const cached = readCachedUniversalRepo(parsed);
          if (cached) {
            setReports(cached.items);
            setKnownBugTypeTags(cached.knownBugTypeTags);
            setTruncatedWarning(cached.truncated);
            setRepoContext({
              owner: cached.parsed.owner,
              repo: cached.parsed.repo,
              branch: cached.parsed.branch,
            });
            setHasLoaded(true);
            setStatusText(
              `Loaded ${cached.items.length.toLocaleString("en-US")} items (mode: ${cached.mode})`
            );
          }
        } catch {
          // Ignore invalid saved URL
        }
      }
      loadProgressForSlug(activeSlug);

      let activeGroupBy: GroupByMode = "bugType";
      const gb = window.localStorage.getItem(GROUP_BY_KEY) as GroupByMode | null;
      if (gb && ["bugType", "folder", "program", "list", "none"].includes(gb)) {
        activeGroupBy = gb;
        setGroupBy(gb);
      }

      // Remove legacy folder state that defaulted to open
      window.localStorage.removeItem(LEGACY_FOLDER_STATE_KEY);

      const fo = window.localStorage.getItem(
        folderStateKey(activeSlug, activeGroupBy)
      );
      setFolderOpen(fo ? onlyOpenEntries(JSON.parse(fo) as Record<string, boolean>) : {});

      const ov = window.localStorage.getItem(OVERRIDE_KEY);
      if (ov) setOverrides(JSON.parse(ov) as Record<number, string>);
    } catch {
      // Ignore malformed localStorage
    } finally {
      setHydrated(true);
    }
  }, []);

  // Load per-repo + groupBy folder state when repoSlug or groupBy changes after hydration
  useEffect(() => {
    if (!hydrated) return;
    try {
      const fo = window.localStorage.getItem(folderStateKey(repoSlug, groupBy));
      setFolderOpen(fo ? onlyOpenEntries(JSON.parse(fo) as Record<string, boolean>) : {});
    } catch {
      setFolderOpen({});
    }
  }, [repoSlug, groupBy, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(GROUP_BY_KEY, groupBy);
      window.localStorage.setItem(
        folderStateKey(repoSlug, groupBy),
        JSON.stringify(onlyOpenEntries(folderOpen))
      );
      window.localStorage.setItem(OVERRIDE_KEY, JSON.stringify(overrides));
      window.localStorage.setItem(
        `doneReports:${repoSlug}`,
        JSON.stringify(doneMap)
      );
      window.localStorage.setItem(
        `openedReports:${repoSlug}`,
        JSON.stringify(openedIds)
      );
      window.localStorage.setItem(
        `pinnedTopics:${repoSlug}`,
        JSON.stringify(pinnedTopics)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [
    groupBy,
    folderOpen,
    overrides,
    doneMap,
    openedIds,
    pinnedTopics,
    repoSlug,
    hydrated,
  ]);

  useEffect(() => {
    if (!filtersOpen && !menuRowKey && !recentOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFiltersOpen(false);
        setMenuRowKey(null);
        setRecentOpen(false);
      }
    };
    const handleClick = (e: MouseEvent) => {
      if (filtersRef.current && !filtersRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
      if (recentRef.current && !recentRef.current.contains(e.target as Node)) {
        setRecentOpen(false);
      }
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-row-menu]")) {
        setMenuRowKey(null);
      }
    };
    window.addEventListener("keydown", handleKey);
    window.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("mousedown", handleClick);
    };
  }, [filtersOpen, menuRowKey, recentOpen]);

  const handleLoad = async (forceRefresh = false, urlOverride?: string) => {
    const targetUrl = (urlOverride ?? repoUrl).trim();
    if (!targetUrl) return;
    setErrorText("");
    setTruncatedWarning(false);
    setIsLoading(true);
    try {
      window.localStorage.setItem(REPO_URL_KEY, targetUrl);
      const res = await loadUniversalRepo(targetUrl, {
        forceRefresh,
        onProgress: (msg) => setStatusText(msg),
      });
      const scopePart = res.parsed.scopePath ? `:${res.parsed.scopePath}` : "";
      const nextSlug = `${res.parsed.owner}/${res.parsed.repo}${scopePart}`;
      if (nextSlug !== repoSlug) {
        setRepoSlug(nextSlug);
        loadProgressForSlug(nextSlug);
      }
      const ctx: RepoContextInfo = {
        owner: res.parsed.owner,
        repo: res.parsed.repo,
        branch: res.parsed.branch,
      };
      setRepoContext(ctx);
      setReports(res.items);
      setKnownBugTypeTags(res.knownBugTypeTags);
      setTruncatedWarning(res.truncated);
      setHasLoaded(true);
      setStatusText(
        `Loaded ${res.items.length.toLocaleString("en-US")} items: ${res.counts.h1 + res.counts.links} report links, ${res.counts.files} files (mode: ${res.mode})`
      );

      // Set default Group By based on repo composition
      const defaultGroup: GroupByMode =
        res.counts.h1 + res.counts.links >= res.counts.files
          ? "bugType"
          : "folder";
      setGroupBy(defaultGroup);

      // Update recent repos (last 8)
      setRecentRepos((prev) => {
        const next = [
          targetUrl,
          ...prev.filter((u) => u.toLowerCase() !== targetUrl.toLowerCase()),
        ].slice(0, 8);
        try {
          window.localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });

      // Auto-open blob file if URL was /blob/branch/path/file.md
      if (res.parsed.autoOpenFile) {
        const targetItem = res.items.find(
          (it) => it.path === res.parsed.autoOpenFile
        );
        if (targetItem) {
          onSelectReport(targetItem, ctx);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("Repo load failed:", err);
      setErrorText(message);
      setStatusText("");
    } finally {
      setIsLoading(false);
    }
  };

  const doneIdSet = useMemo(
    () => new Set(Object.keys(doneMap).map(Number)),
    [doneMap]
  );
  const openedIdSet = useMemo(() => new Set(openedIds), [openedIds]);

  const knownTagSet = useMemo(
    () =>
      knownBugTypeTags.length > 0
        ? new Set(knownBugTypeTags.map((t) => t.toLowerCase()))
        : undefined,
    [knownBugTypeTags]
  );

  const trackerFolders = useMemo(
    () =>
      groupReports(reports, {
        groupBy,
        sortBy,
        searchQuery: "",
        showInAllFolders,
        overrides,
        readIds: doneIdSet,
        knownBugTypeTags: knownTagSet,
      }),
    [reports, groupBy, sortBy, showInAllFolders, overrides, doneIdSet, knownTagSet]
  );

  const filteredReports = useMemo(() => {
    return reports.filter((item) => {
      const isDone = doneIdSet.has(item.number);
      const isOpened = openedIdSet.has(item.number);
      if (hideDone && isDone) return false;
      if (readFilter === "unread" && isDone) return false;
      if (readFilter === "read" && !isDone) return false;
      if (readFilter === "openedNotDone" && (!isOpened || isDone)) return false;
      return true;
    });
  }, [reports, doneIdSet, openedIdSet, hideDone, readFilter]);

  const folders = useMemo(
    () =>
      groupReports(filteredReports, {
        groupBy,
        sortBy,
        searchQuery,
        showInAllFolders,
        overrides,
        readIds: doneIdSet,
        knownBugTypeTags: knownTagSet,
      }),
    [
      filteredReports,
      groupBy,
      sortBy,
      searchQuery,
      showInAllFolders,
      overrides,
      doneIdSet,
      knownTagSet,
    ]
  );

  const isSearching = searchQuery.trim().length > 0;

  const nameMatchedCount = useMemo(
    () => folders.filter((f) => f.nameMatched).length,
    [folders]
  );

  const { renderedFolders, visibleOrder } = useMemo(() => {
    let remainingBudget = MAX_TOTAL_ROWS;
    const flatVisible: Array<{ key: string; item: RepoReportItem }> = [];

    const out = folders.map((folder) => {
      const expanded = computeFolderExpanded({
        folderName: folder.name,
        nameMatched: folder.nameMatched,
        nameMatchedCount,
        isSearching,
        savedOpenMap: folderOpen,
        searchOverrideMap: searchFolderOverrides,
      });
      if (!expanded || remainingBudget <= 0) {
        return { ...folder, expanded, visibleItems: [], hasMore: false };
      }

      const folderCap = folderLimits[folder.name] ?? FOLDER_PAGE_SIZE;
      const takeCount = Math.min(folder.items.length, folderCap, remainingBudget);
      const visibleItems = folder.items.slice(0, takeCount);
      remainingBudget -= visibleItems.length;

      for (const it of visibleItems) {
        flatVisible.push({ key: `${folder.name}::${it.number}`, item: it });
      }

      return {
        ...folder,
        expanded,
        visibleItems,
        hasMore:
          folder.items.length > visibleItems.length && remainingBudget > 0,
      };
    });

    return { renderedFolders: out, visibleOrder: flatVisible };
  }, [
    folders,
    folderOpen,
    searchFolderOverrides,
    folderLimits,
    isSearching,
    nameMatchedCount,
  ]);

  const selectItem = (key: string, item: RepoReportItem) => {
    setSelectedKey(key);
    const next = openReportAction({
      id: item.number,
      autoMarkDone,
      openedIds,
      doneMap,
    });
    setOpenedIds(next.openedIds);
    if (next.doneMap !== doneMap) {
      onChangeDoneMap(next.doneMap);
    }
    onSelectReport(item, repoContext);
  };

  const handleNextUnread = (topicItems: RepoReportItem[]) => {
    const sorted = [...topicItems].sort((a, b) => {
      if (sortBy === "upvotes") return b.upvotes - a.upvotes;
      if (sortBy === "newest") return b.number - a.number;
      return a.title.localeCompare(b.title);
    });
    const nextUnread = sorted.find((it) => !doneIdSet.has(it.number));
    if (nextUnread) {
      selectItem(`topic::${nextUnread.number}`, nextUnread);
    }
  };

  const navigateJK = (direction: "next" | "prev") => {
    const target = getJKNavigationTarget({
      folders,
      selectedKey,
      direction,
      isSearching,
      savedOpenMap: folderOpen,
      searchOverrideMap: searchFolderOverrides,
    });
    if (!target) return;

    if (target.shouldExpandFolder) {
      if (isSearching) {
        setSearchFolderOverrides((prev) => ({
          ...prev,
          [target.folderName]: true,
        }));
      } else {
        setFolderOpen((prev) => ({
          ...prev,
          [target.folderName]: true,
        }));
      }
    }
    selectItem(target.key, target.item);
  };

  const stateRef = useRef({
    folders,
    selectedKey,
    isSearching,
    folderOpen,
    searchFolderOverrides,
    navigateJK,
  });
  stateRef.current = {
    folders,
    selectedKey,
    isSearching,
    folderOpen,
    searchFolderOverrides,
    navigateJK,
  };

  useEffect(() => {
    if (!navDirectionTrigger || stateRef.current.folders.length === 0) return;
    stateRef.current.navigateJK(navDirectionTrigger.dir);
  }, [navDirectionTrigger]);

  // J / K and "/" keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      const current = stateRef.current;
      if (current.folders.length === 0) return;

      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        current.navigateJK("next");
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        current.navigateJK("prev");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const setAllFolders = (open: boolean) => {
    const next: Record<string, boolean> = {};
    for (const f of folders) next[f.name] = open;
    if (isSearching) {
      setSearchFolderOverrides(next);
    } else {
      setFolderOpen(next);
    }
  };

  const hasActiveFilter =
    readFilter !== "all" ||
    hideDone ||
    autoMarkDone ||
    showInAllFolders ||
    groupBy !== "bugType";

  return (
    <div className="h-full flex flex-col bg-[var(--surface)] overflow-hidden">
      {/* 1. Repo Row */}
      <div className="shrink-0 p-3 border-b border-[var(--border)] space-y-1.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleLoad(false);
              }
            }}
            placeholder="https://github.com/owner/repo"
            spellCheck={false}
            aria-label="GitHub repo link"
            className="min-w-0 flex-1 h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 font-mono text-[12px] text-[var(--text)] placeholder-[var(--text-3)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[rgba(63,182,139,0.3)]"
          />
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void handleLoad(false)}
            className="shrink-0 h-[30px] rounded-[6px] border border-[var(--border)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-40 transition-colors duration-100"
          >
            Load
          </button>
          {recentRepos.length > 0 && (
            <div ref={recentRef} className="relative">
              <button
                type="button"
                onClick={() => setRecentOpen((v) => !v)}
                title="Recent repos"
                aria-label="Recent repositories"
                className="shrink-0 flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors duration-100"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </button>
              {recentOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-64 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] shadow-[0_8px_24px_rgba(0,0,0,0.4)] z-30 py-1">
                  <div className="px-3 py-1 text-[12px] text-[var(--text-3)]">
                    Recent repos
                  </div>
                  {recentRepos.map((url) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => {
                        setRecentOpen(false);
                        setRepoUrl(url);
                        void handleLoad(false, url);
                      }}
                      title={url}
                      className="flex h-8 w-full items-center px-3 text-left font-mono text-[12px] text-[var(--text)] hover:bg-[var(--hover)] truncate"
                    >
                      <span className="truncate">{url}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void handleLoad(true)}
            title="Refresh (ignore cache)"
            aria-label="Refresh repository"
            className="shrink-0 flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] disabled:opacity-40 transition-colors duration-100"
          >
            <RefreshIcon spinning={isLoading} />
          </button>
        </div>
        {errorText ? (
          <div className="text-[12px] text-[var(--danger)] break-words">
            {errorText}
          </div>
        ) : statusText ? (
          <div className="text-[12px] text-[var(--text-3)] tabular-nums">
            {statusText}
          </div>
        ) : null}
        {truncatedWarning && (
          <div className="text-[12px] text-[var(--warn)]">
            Large repo: file list truncated
          </div>
        )}
      </div>

      {/* 2. Search Input */}
      <div className="shrink-0 px-3 py-2 border-b border-[var(--border)]">
        <div className="relative flex items-center">
          <span className="pointer-events-none absolute left-2.5 flex items-center">
            <SearchIcon />
          </span>
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchFolderOverrides({});
            }}
            placeholder="Search reports or folders... (/)"
            className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-8 pr-7 text-[13px] text-[var(--text)] placeholder-[var(--text-3)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[rgba(63,182,139,0.3)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setSearchFolderOverrides({});
              }}
              aria-label="Clear search"
              className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded text-[var(--text-3)] hover:text-[var(--text)]"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              >
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* 3. Filters + Sort Row */}
      <div className="shrink-0 px-3 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
        <div ref={filtersRef} className="relative">
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            className="inline-flex h-[30px] items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--hover)] transition-colors duration-100"
          >
            <span>Filters</span>
            {hasActiveFilter && (
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
            )}
          </button>

          {filtersOpen && (
            <div className="absolute left-0 top-full mt-1.5 w-64 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-3 shadow-[0_8px_24px_rgba(0,0,0,0.4)] z-30 space-y-2.5">
              <div>
                <label className="block text-[12px] text-[var(--text-2)] mb-1">
                  Group by
                </label>
                <div className="relative">
                  <select
                    value={groupBy}
                    onChange={(e) => setGroupBy(e.target.value as GroupByMode)}
                    className="h-8 w-full appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2.5 pr-7 text-[13px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    <option value="bugType">Bug type</option>
                    <option value="folder">Folder</option>
                    <option value="program">Program/Source</option>
                    <option value="none">None</option>
                  </select>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
                    aria-hidden="true"
                  >
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </div>
              </div>

              <div>
                <label className="block text-[12px] text-[var(--text-2)] mb-1">
                  Filter
                </label>
                <div className="relative">
                  <select
                    value={readFilter}
                    onChange={(e) =>
                      setReadFilter(e.target.value as ReadFilterMode)
                    }
                    className="h-8 w-full appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2.5 pr-7 text-[13px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    <option value="all">All</option>
                    <option value="unread">Unread (not done)</option>
                    <option value="read">Read (done)</option>
                    <option value="openedNotDone">Opened, not done</option>
                  </select>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
                    aria-hidden="true"
                  >
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </div>
              </div>

              <div className="border-t border-[var(--border)] pt-2 space-y-1">
                <SmallSwitch
                  label="Hide done reports"
                  checked={hideDone}
                  onChange={setHideDone}
                />
                <SmallSwitch
                  label="Auto-mark as read when opened"
                  checked={autoMarkDone}
                  onChange={setAutoMarkDone}
                />
                <SmallSwitch
                  label="Show in all matching folders"
                  checked={showInAllFolders}
                  onChange={setShowInAllFolders}
                />
              </div>

              {groupBy !== "none" && (
                <div className="border-t border-[var(--border)] pt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAllFolders(false)}
                    className="flex-1 h-[30px] rounded-[6px] border border-[var(--border)] text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)]"
                  >
                    Collapse all
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllFolders(true)}
                    className="flex-1 h-[30px] rounded-[6px] border border-[var(--border)] text-[12px] font-medium text-[var(--text)] hover:bg-[var(--hover)]"
                  >
                    Expand all
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="relative flex-1 min-w-0">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortByMode)}
            aria-label="Sort reports"
            className="h-8 w-full appearance-none rounded-[6px] border border-[var(--border)] bg-[var(--bg)] pl-2.5 pr-7 text-[13px] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="upvotes">Upvotes desc</option>
            <option value="newest">Newest</option>
            <option value="title">Title</option>
          </select>
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </div>
      </div>

      {/* 4. My Progress */}
      {hasLoaded && (
        <ReadingTracker
          repoSlug={repoSlug}
          reports={reports}
          allFolders={trackerFolders}
          groupBy={groupBy}
          showInAllFolders={showInAllFolders}
          overrides={overrides}
          knownBugTypeTags={knownTagSet}
          searchQuery={searchQuery}
          doneMap={doneMap}
          openedIds={openedIds}
          pinnedTopics={pinnedTopics}
          onPinTopic={(topic) =>
            setPinnedTopics((prev) =>
              prev.some((p) => p.toLowerCase() === topic.toLowerCase())
                ? prev
                : [...prev, topic]
            )
          }
          onUnpinTopic={(topic) =>
            setPinnedTopics((prev) =>
              prev.filter((p) => p.toLowerCase() !== topic.toLowerCase())
            )
          }
          onSelectTopic={(topic, isFolder) => {
            setSearchQuery(topic);
            setSearchFolderOverrides(isFolder ? { [topic]: true } : {});
          }}
          onNextUnread={handleNextUnread}
          onResetTopic={(itemIds) => {
            onChangeDoneMap((prev) => {
              const next = { ...prev };
              for (const id of itemIds) delete next[id];
              return next;
            });
          }}
          onResetAll={() => {
            onChangeDoneMap({});
            setOpenedIds([]);
          }}
          onImportProgress={(imported: Partial<ProgressExport>) => {
            const merged = mergeProgressData(
              { done: doneMap, opened: openedIds, pinnedTopics },
              imported
            );
            onChangeDoneMap(merged.done);
            setOpenedIds(merged.opened);
            setPinnedTopics(merged.pinnedTopics);
          }}
        />
      )}

      {/* 5. Report List */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {!hasLoaded ? (
          <div className="px-3 py-4 text-[12px] text-[var(--text-3)]">
            Enter a repo link and press Load.
          </div>
        ) : renderedFolders.length === 0 ? (
          <div className="px-3 py-4 text-[12px] text-[var(--text-3)]">
            No matching reports.
          </div>
        ) : (
          renderedFolders.map((folder) => (
            <div key={folder.name}>
              {groupBy !== "none" && (
                <button
                  type="button"
                  onClick={() => {
                    if (isSearching) {
                      setSearchFolderOverrides((prev) => ({
                        ...prev,
                        [folder.name]: !folder.expanded,
                      }));
                    } else {
                      setFolderOpen((prev) => ({
                        ...prev,
                        [folder.name]: !folder.expanded,
                      }));
                    }
                  }}
                  className="sticky top-0 z-10 h-7 w-full px-3 flex items-center justify-between gap-2 bg-[var(--surface)] border-b border-[var(--border)] text-[12px] font-medium text-[var(--text-2)] hover:bg-[var(--hover)] transition-colors duration-100"
                >
                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                    <ChevronIcon open={folder.expanded} />
                    <span className="truncate">
                      {(() => {
                        const range =
                          isSearching && folder.nameMatched
                            ? getNormalizedMatchRange(folder.name, searchQuery)
                            : null;
                        if (!range) return folder.name;
                        return (
                          <>
                            {folder.name.slice(0, range[0])}
                            <mark className="rounded-[2px] bg-[rgba(63,182,139,0.25)] text-[var(--text)] px-0.5">
                              {folder.name.slice(range[0], range[1])}
                            </mark>
                            {folder.name.slice(range[1])}
                          </>
                        );
                      })()}
                    </span>
                  </span>
                  <span className="shrink-0 text-[12px] text-[var(--text-3)] tabular-nums">
                    {folder.readCount}/{folder.totalCount}
                    {folder.totalCount < folder.unfilteredTotalCount
                      ? ` (${folder.unfilteredTotalCount})`
                      : ""}
                  </span>
                </button>
              )}

              {folder.expanded && (
                <div>
                  {folder.visibleItems.map((item) => {
                    const rowKey = `${folder.name}::${item.number}`;
                    const isDone = doneIdSet.has(item.number);
                    const isOpened = openedIdSet.has(item.number);
                    const isSelected =
                      selectedKey === rowKey ||
                      selectedReportId === item.number;
                    const shownCats = item.categories.slice(0, 2);
                    const extraCount = item.categories.length - shownCats.length;

                    return (
                      <div
                        key={rowKey}
                        data-row-menu
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setMenuRowKey(menuRowKey === rowKey ? null : rowKey);
                        }}
                        className={`relative min-h-[48px] px-3 py-2 border-b border-[var(--border)]/60 transition-colors duration-100 ${
                          isSelected
                            ? "bg-[var(--surface-2)] border-l-2 border-l-[var(--accent)] pl-[10px]"
                            : "hover:bg-[var(--hover)]"
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={isDone}
                            aria-label={`Mark #${item.number} as done`}
                            onClick={() =>
                              onChangeDoneMap((prev) =>
                                toggleDoneAction(prev, item.number)
                              )
                            }
                            className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border transition-colors duration-100 ${
                              isDone
                                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                                : "border-[var(--border-strong)] bg-transparent hover:border-[var(--text-2)]"
                            }`}
                          >
                            {isDone && <CheckIcon />}
                          </button>

                          <button
                            type="button"
                            onClick={() => selectItem(rowKey, item)}
                            className="flex-1 min-w-0 text-left"
                          >
                            <div
                              title={item.title}
                              className={`flex items-center gap-1.5 text-[13px] leading-snug truncate ${
                                isDone
                                  ? "text-[var(--text-3)]"
                                  : "text-[var(--text)]"
                              }`}
                            >
                              {isOpened && !isDone && (
                                <span
                                  title="Opened, not done"
                                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warn)]"
                                />
                              )}
                              <span className="truncate">{item.title}</span>
                            </div>

                            <div className="mt-1 flex items-center gap-1.5 flex-wrap text-[12px] text-[var(--text-3)] tabular-nums">
                              <span className="font-mono text-[11px]">
                                #{item.number}
                              </span>
                              <span>·</span>
                              <span>
                                {item.upvotes.toLocaleString("en-US")} upvotes
                              </span>
                              {item.bounty != null && item.bounty > 0 && (
                                <>
                                  <span>·</span>
                                  <span>
                                    ${item.bounty.toLocaleString("en-US")}
                                  </span>
                                </>
                              )}
                              {shownCats.map((cat) => (
                                <span
                                  key={cat}
                                  className="rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0 text-[11px] text-[var(--text-2)]"
                                >
                                  {cat}
                                </span>
                              ))}
                              {extraCount > 0 && (
                                <span className="text-[11px] text-[var(--text-3)]">
                                  +{extraCount}
                                </span>
                              )}
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setMenuRowKey(menuRowKey === rowKey ? null : rowKey)
                            }
                            aria-label="Row category menu"
                            className="shrink-0 flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-3)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
                          >
                            <DotsIcon />
                          </button>
                        </div>

                        {menuRowKey === rowKey && (
                          <div className="mt-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-2 shadow-[0_8px_24px_rgba(0,0,0,0.4)] space-y-1.5 text-[12px]">
                            <div className="text-[var(--text-3)]">
                              Move to category
                            </div>
                            <select
                              value={overrides[item.number] ?? item.categories[0]}
                              onChange={(e) => {
                                const val = e.target.value;
                                setOverrides((prev) => ({
                                  ...prev,
                                  [item.number]: val,
                                }));
                                setMenuRowKey(null);
                              }}
                              className="h-8 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text)]"
                            >
                              {PRIMARY_PRIORITY.map((cat) => (
                                <option key={cat} value={cat}>
                                  {cat}
                                </option>
                              ))}
                            </select>
                            {item.isOverride && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOverrides((prev) => {
                                    const next = { ...prev };
                                    delete next[item.number];
                                    return next;
                                  });
                                  setMenuRowKey(null);
                                }}
                                className="h-8 px-1 text-[12px] text-[var(--danger)] hover:underline"
                              >
                                Reset override
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {folder.hasMore && (
                    <button
                      type="button"
                      onClick={() =>
                        setFolderLimits((prev) => ({
                          ...prev,
                          [folder.name]:
                            (prev[folder.name] ?? FOLDER_PAGE_SIZE) +
                            FOLDER_PAGE_SIZE,
                        }))
                      }
                      className="h-8 w-full border-b border-[var(--border)] text-[12px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
                    >
                      Load more ({folder.items.length - folder.visibleItems.length} remaining)
                    </button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
