"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { sanitize } from "@/lib/sanitize";
import { deriveRoots } from "@/lib/autoBrand";
import { detectShortForms } from "@/lib/suggest";
import { findLeftovers } from "@/lib/leftover";
import { findProgramLeftovers, shouldAutoFillProgram } from "@/lib/program";
import {
  RepoBrowserSidebar,
  type RepoContextInfo,
} from "@/components/RepoBrowserSidebar";
import { ExplainPanel } from "@/components/ExplainPanel";
import { ChecklistView } from "@/components/ChecklistView";
import { encodeGitHubPath } from "@/lib/universalLoader";
import type { RepoReportItem } from "@/lib/category";
import { toggleDoneAction, type DoneMap } from "@/lib/progress";

const STORAGE_KEY = "report-sanitizer-inputs";
const SIDEBAR_OPEN_KEY = "report-sanitizer:sidebarOpen";
const SIDEBAR_WIDTH_KEY = "report-sanitizer:sidebarWidth";
const SETTINGS_OPEN_KEY = "report-sanitizer:settingsOpen";
const TOP_VIEW_KEY = "report-sanitizer:topView";

function PanelToggleIcon() {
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
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11" />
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
      className={`transition-transform duration-100 ${open ? "rotate-90" : ""}`}
      aria-hidden="true"
    >
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

function ArrowLeftIcon() {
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
      <path d="M10 3.5L5.5 8 10 12.5" />
    </svg>
  );
}

function ArrowRightIcon() {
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
      <path d="M6 3.5L10.5 8 6 12.5" />
    </svg>
  );
}

function ExternalLinkIcon() {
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
      <path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" />
    </svg>
  );
}

function SwitchControl({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="inline-flex items-center gap-2 text-[12px] text-[var(--text-2)] cursor-pointer select-none">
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
      <span>{label}</span>
    </label>
  );
}

export default function HomePage() {
  const [targetDomains, setTargetDomains] = useState("myportweb.am");
  const [brandNames, setBrandNames] = useState("myportweb, portweb");
  const [programNames, setProgramNames] = useState("");
  const [autoFilledProgram, setAutoFilledProgram] = useState<string | null>(null);
  const [clearedProgramIds, setClearedProgramIds] = useState<number[]>([]);
  const [repDomain, setRepDomain] = useState("example.com");
  const [repBrand, setRepBrand] = useState("example");
  const [randomizeCookies, setRandomizeCookies] = useState(false);
  const [fuzzySeparators, setFuzzySeparators] = useState(true);
  const [autoAddShortForms, setAutoAddShortForms] = useState(true);
  const [dismissedShortForms, setDismissedShortForms] = useState<string[]>([]);
  const [report, setReport] = useState("");
  const [selectedReport, setSelectedReport] = useState<RepoReportItem | null>(null);
  const [activeRepoSlug, setActiveRepoSlug] = useState("local");
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [fileHeadingTitle, setFileHeadingTitle] = useState<string | null>(null);
  const [doneMap, setDoneMap] = useState<DoneMap>({});
  const fileTextCacheRef = useRef<Map<string, string>>(new Map());
  const [copied, setCopied] = useState(false);
  const [rightPaneTab, setRightPaneTab] = useState<"sanitized" | "explain">(
    "sanitized"
  );
  const [topView, setTopView] = useState<"sanitizer" | "checklist">("sanitizer");
  const [hydrated, setHydrated] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(320);
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [navTrigger, setNavTrigger] = useState<{
    dir: "prev" | "next";
    seq: number;
  } | null>(null);

  const isResizingRef = useRef(false);
  const outputTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          targetDomains?: string;
          brandNames?: string;
          programNames?: string;
          repDomain?: string;
          repBrand?: string;
        };
        if (typeof parsed.targetDomains === "string") setTargetDomains(parsed.targetDomains);
        if (typeof parsed.brandNames === "string") setBrandNames(parsed.brandNames);
        if (typeof parsed.programNames === "string") setProgramNames(parsed.programNames);
        if (typeof parsed.repDomain === "string") setRepDomain(parsed.repDomain);
        if (typeof parsed.repBrand === "string") setRepBrand(parsed.repBrand);
      }

      const sbOpen = window.localStorage.getItem(SIDEBAR_OPEN_KEY);
      if (sbOpen !== null) setSidebarOpen(sbOpen === "true");

      const sbWidth = window.localStorage.getItem(SIDEBAR_WIDTH_KEY);
      if (sbWidth) {
        const w = Number(sbWidth);
        if (Number.isFinite(w) && w >= 260 && w <= 460) setSidebarWidth(w);
      }

      const stOpen = window.localStorage.getItem(SETTINGS_OPEN_KEY);
      if (stOpen !== null) setSettingsOpen(stOpen === "true");

      const tv = window.localStorage.getItem(TOP_VIEW_KEY);
      if (tv === "sanitizer" || tv === "checklist") setTopView(tv);
    } catch {
      // Ignore invalid localStorage
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ targetDomains, brandNames, programNames, repDomain, repBrand })
      );
      window.localStorage.setItem(SIDEBAR_OPEN_KEY, String(sidebarOpen));
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
      window.localStorage.setItem(SETTINGS_OPEN_KEY, String(settingsOpen));
      window.localStorage.setItem(TOP_VIEW_KEY, topView);
    } catch {
      // Ignore storage errors
    }
  }, [
    targetDomains,
    brandNames,
    programNames,
    repDomain,
    repBrand,
    sidebarOpen,
    sidebarWidth,
    settingsOpen,
    topView,
    hydrated,
  ]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizingRef.current) return;
      const next = Math.min(460, Math.max(260, e.clientX));
      setSidebarWidth(next);
    };
    const handleMouseUp = () => {
      isResizingRef.current = false;
      document.body.style.cursor = "";
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  const domainsList = useMemo(
    () => targetDomains.split(",").map((s) => s.trim()).filter(Boolean),
    [targetDomains]
  );

  const typedBrandsList = useMemo(
    () => brandNames.split(",").map((s) => s.trim()).filter(Boolean),
    [brandNames]
  );

  const programsList = useMemo(
    () => programNames.split(",").map((s) => s.trim()).filter(Boolean),
    [programNames]
  );

  const roots = useMemo(
    () => deriveRoots(domainsList, typedBrandsList),
    [domainsList, typedBrandsList]
  );

  const detectedShortForms = useMemo(() => {
    if (!report) return [];
    const dismissedSet = new Set(dismissedShortForms);
    return detectShortForms(report, roots, typedBrandsList).filter(
      (item) => !dismissedSet.has(item.word)
    );
  }, [report, roots, typedBrandsList, dismissedShortForms]);

  const activeShortFormWords = useMemo(
    () => (autoAddShortForms ? detectedShortForms.map((s) => s.word) : []),
    [autoAddShortForms, detectedShortForms]
  );

  const effectiveRepDomain = repDomain.trim() || "example.com";
  const effectiveRepBrand = repBrand.trim() || "example";

  const result = useMemo(() => {
    if (!report) return { text: "", dCount: 0, bCount: 0, pCount: 0 };
    return sanitize(
      report,
      domainsList,
      [...typedBrandsList, ...activeShortFormWords],
      effectiveRepDomain,
      effectiveRepBrand,
      randomizeCookies,
      fuzzySeparators,
      programsList
    );
  }, [
    report,
    domainsList,
    typedBrandsList,
    activeShortFormWords,
    effectiveRepDomain,
    effectiveRepBrand,
    randomizeCookies,
    fuzzySeparators,
    programsList,
  ]);

  const leftovers = useMemo(() => {
    if (!report || !result.text) return [];
    return findLeftovers(
      result.text,
      roots,
      activeShortFormWords,
      effectiveRepDomain,
      effectiveRepBrand
    );
  }, [report, result.text, roots, activeShortFormWords, effectiveRepDomain, effectiveRepBrand]);

  const programLeftovers = useMemo(() => {
    if (!report || !result.text || programsList.length === 0) return [];
    return findProgramLeftovers(result.text, programsList, effectiveRepBrand);
  }, [report, result.text, programsList, effectiveRepBrand]);

  const addBrandWords = (words: string[]) => {
    const existingLower = new Set(typedBrandsList.map((b) => b.toLowerCase()));
    const toAdd = words.filter((w) => !existingLower.has(w.toLowerCase()));
    if (toAdd.length === 0) return;
    setBrandNames([...typedBrandsList, ...toAdd].join(", "));
  };

  const addProgramWords = (words: string[]) => {
    const existingLower = new Set(programsList.map((p) => p.toLowerCase()));
    const toAdd = words.filter((w) => !existingLower.has(w.toLowerCase()));
    if (toAdd.length === 0) return;
    setProgramNames([...programsList, ...toAdd].join(", "));
  };

  const handleCopy = async () => {
    if (!result.text) return;
    await navigator.clipboard.writeText(result.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setReport(text);
        setSelectedReport(null);
      }
    } catch {
      // Clipboard read permission denied
    }
  };

  const shortcutStateRef = useRef({
    selectedReport,
    handlePaste,
    handleCopy,
  });
  shortcutStateRef.current = {
    selectedReport,
    handlePaste,
    handleCopy,
  };

  // Keyboard shortcuts: D (done), P (paste), V (copy), Ctrl+Enter (focus output)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        outputTextareaRef.current?.focus();
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      const current = shortcutStateRef.current;
      if ((e.key === "d" || e.key === "D") && current.selectedReport) {
        e.preventDefault();
        const id = current.selectedReport.number;
        setDoneMap((prev) => toggleDoneAction(prev, id));
      } else if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        void current.handlePaste();
      } else if (e.key === "v" || e.key === "V") {
        e.preventDefault();
        void current.handleCopy();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleOpenRepoItem = async (
    item: RepoReportItem,
    ctx?: RepoContextInfo
  ) => {
    setSelectedReport(item);
    if (ctx) setActiveRepoSlug(`${ctx.owner}/${ctx.repo}`);
    setDismissedShortForms([]);
    setFileError("");
    setFileHeadingTitle(null);

    if (!programNames.trim() && !clearedProgramIds.includes(item.number)) {
      const candidateProg = shouldAutoFillProgram(item);
      if (candidateProg) {
        setProgramNames(candidateProg);
        setAutoFilledProgram(candidateProg);
      } else {
        setAutoFilledProgram(null);
      }
    }

    if (item.kind === "link") {
      setReport("");
      return;
    }

    if (item.kind === "file" && item.path && ctx) {
      const cacheKey = item.id || `file:${item.path}`;
      const cached = fileTextCacheRef.current.get(cacheKey);
      const applyFileText = (text: string) => {
        setReport(text);
        const firstLine = text.split(/\r?\n/, 1)[0]?.trim() || "";
        if (firstLine.startsWith("# ")) {
          setFileHeadingTitle(firstLine.slice(2).trim());
        }
      };

      if (cached !== undefined) {
        applyFileText(cached);
        return;
      }

      setFileLoading(true);
      setReport("");
      try {
        const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(ctx.owner)}/${encodeURIComponent(ctx.repo)}/${encodeURIComponent(ctx.branch)}/${encodeGitHubPath(item.path)}`;
        const res = await fetch(rawUrl);
        if (!res.ok) {
          throw new Error(`Failed to fetch file (HTTP ${res.status})`);
        }
        const text = await res.text();
        fileTextCacheRef.current.set(cacheKey, text);
        applyFileText(text);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("Failed to open file:", err);
        setFileError(msg);
      } finally {
        setFileLoading(false);
      }
      return;
    }

    // kind === "h1" (or fallback)
    setReport(item.body);
  };

  const isSelectedDone =
    selectedReport !== null &&
    Object.prototype.hasOwnProperty.call(doneMap, selectedReport.number);

  return (
    <div className="h-screen overflow-hidden flex flex-col bg-[var(--bg)] text-[var(--text)]">
      {/* Top Bar (40px) */}
      <header className="h-10 shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {topView === "sanitizer" && (
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="Toggle sidebar"
              title="Toggle sidebar"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors duration-100"
            >
              <PanelToggleIcon />
            </button>
          )}
          <div className="inline-flex rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => setTopView("sanitizer")}
              className={`px-2.5 py-0.5 rounded-[4px] font-semibold transition-colors duration-100 ${
                topView === "sanitizer"
                  ? "bg-[var(--surface-2)] text-[var(--text)]"
                  : "text-[var(--text-2)] hover:text-[var(--text)]"
              }`}
            >
              Report Sanitizer
            </button>
            <button
              type="button"
              onClick={() => setTopView("checklist")}
              className={`px-2.5 py-0.5 rounded-[4px] font-semibold transition-colors duration-100 ${
                topView === "checklist"
                  ? "bg-[var(--surface-2)] text-[var(--text)]"
                  : "text-[var(--text-2)] hover:text-[var(--text)]"
              }`}
            >
              Checklist
            </button>
          </div>
        </div>

        <div className="text-[12px] text-[var(--text-2)] tabular-nums">
          {result.dCount} domains · {result.bCount} brands · {result.pCount} programs replaced
        </div>
      </header>

      {topView === "checklist" ? (
        <ChecklistView />
      ) : (
      /* Workspace Body */
      <div className="flex-1 min-h-0 flex relative">
        {/* Mobile/Tablet Backdrop (<1100px) */}
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 top-10 bg-black/50 z-30 min-[1100px]:hidden"
          />
        )}

        {/* Sidebar */}
        {sidebarOpen && (
          <>
            <aside
              style={{ width: `${sidebarWidth}px` }}
              className="fixed inset-y-10 left-0 z-40 max-w-[85vw] min-[1100px]:static min-[1100px]:z-auto shrink-0 border-r border-[var(--border)] bg-[var(--surface)] h-[calc(100vh-40px)] min-[1100px]:h-full"
            >
              <RepoBrowserSidebar
                selectedReportId={selectedReport?.number ?? null}
                doneMap={doneMap}
                onChangeDoneMap={setDoneMap}
                navDirectionTrigger={navTrigger}
                onSelectReport={(item, ctx) => {
                  void handleOpenRepoItem(item, ctx);
                }}
              />
            </aside>

            {/* Desktop Drag Handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={() => {
                isResizingRef.current = true;
                document.body.style.cursor = "col-resize";
              }}
              className="hidden min-[1100px]:block w-1 -ml-0.5 cursor-col-resize bg-transparent hover:bg-[var(--accent)] transition-colors duration-100 z-10"
            />
          </>
        )}

        {/* Main Column */}
        <main className="flex-1 min-w-0 flex flex-col bg-[var(--bg)]">
          {/* Settings Strip */}
          <section className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)]">
            {!settingsOpen ? (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="h-8 w-full px-3 flex items-center justify-between text-[12px] text-[var(--text-2)] hover:bg-[var(--hover)] transition-colors duration-100"
              >
                <span className="font-mono truncate">
                  {targetDomains || "(no domain)"} → {effectiveRepDomain}
                </span>
                <ChevronIcon open={false} />
              </button>
            ) : (
              <div className="px-3 py-2.5 space-y-2.5">
                <div className="flex items-start gap-3">
                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    <div>
                      <label className="block text-[12px] text-[var(--text-2)] mb-1">
                        Target domains
                      </label>
                      <input
                        type="text"
                        value={targetDomains}
                        onChange={(e) => setTargetDomains(e.target.value)}
                        placeholder="myportweb.am"
                        spellCheck={false}
                        className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 font-mono text-[12px] text-[var(--text)] placeholder-[var(--text-3)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[rgba(63,182,139,0.3)]"
                      />
                    </div>

                    <div>
                      <label className="block text-[12px] text-[var(--text-2)] mb-1">
                        Brand names
                      </label>
                      <input
                        type="text"
                        value={brandNames}
                        onChange={(e) => setBrandNames(e.target.value)}
                        placeholder="myportweb, portweb"
                        spellCheck={false}
                        className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--text)] placeholder-[var(--text-3)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[rgba(63,182,139,0.3)]"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-[12px] text-[var(--text-2)]">
                          Program name
                        </label>
                        {autoFilledProgram && programNames === autoFilledProgram && (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0 text-[11px] text-[var(--text-2)]">
                            <span>program: {autoFilledProgram}</span>
                            <button
                              type="button"
                              aria-label="Clear auto-filled program"
                              onClick={() => {
                                setProgramNames("");
                                setAutoFilledProgram(null);
                                if (selectedReport) {
                                  setClearedProgramIds((prev) =>
                                    prev.includes(selectedReport.number)
                                      ? prev
                                      : [...prev, selectedReport.number]
                                  );
                                }
                              }}
                              className="text-[var(--text-3)] hover:text-[var(--text)]"
                            >
                              ×
                            </button>
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        value={programNames}
                        onChange={(e) => {
                          const val = e.target.value;
                          setProgramNames(val);
                          if (!val.trim() && autoFilledProgram && selectedReport) {
                            setAutoFilledProgram(null);
                            setClearedProgramIds((prev) =>
                              prev.includes(selectedReport.number)
                                ? prev
                                : [...prev, selectedReport.number]
                            );
                          }
                        }}
                        placeholder="e.g. Grab, Mail.ru Group"
                        spellCheck={false}
                        className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--text)] placeholder-[var(--text-3)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[rgba(63,182,139,0.3)]"
                      />
                    </div>

                    <div>
                      <label className="block text-[12px] text-[var(--text-2)] mb-1">
                        Replacement domain
                      </label>
                      <input
                        type="text"
                        value={repDomain}
                        onChange={(e) => setRepDomain(e.target.value)}
                        placeholder="example.com"
                        spellCheck={false}
                        className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 font-mono text-[12px] text-[var(--text)] placeholder-[var(--text-3)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[rgba(63,182,139,0.3)]"
                      />
                    </div>

                    <div>
                      <label className="block text-[12px] text-[var(--text-2)] mb-1">
                        Replacement brand
                      </label>
                      <input
                        type="text"
                        value={repBrand}
                        onChange={(e) => setRepBrand(e.target.value)}
                        placeholder="example"
                        spellCheck={false}
                        className="w-full h-8 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--text)] placeholder-[var(--text-3)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[rgba(63,182,139,0.3)]"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSettingsOpen(false)}
                    aria-label="Collapse settings"
                    title="Collapse settings"
                    className="mt-5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
                  >
                    <ChevronIcon open={true} />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <SwitchControl
                    label="Randomize cookie values"
                    checked={randomizeCookies}
                    onChange={setRandomizeCookies}
                  />
                  <SwitchControl
                    label="Fuzzy separators"
                    checked={fuzzySeparators}
                    onChange={setFuzzySeparators}
                  />
                  <SwitchControl
                    label="Auto-add short forms"
                    checked={autoAddShortForms}
                    onChange={setAutoAddShortForms}
                  />

                  {detectedShortForms.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {detectedShortForms.map(({ word, count }) => (
                        <span
                          key={word}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] text-[var(--text-2)] tabular-nums"
                        >
                          <span>
                            {word} ({count})
                          </span>
                          {autoAddShortForms ? (
                            <button
                              type="button"
                              onClick={() =>
                                setDismissedShortForms((prev) => [...prev, word])
                              }
                              aria-label={`Remove ${word}`}
                              className="text-[var(--text-3)] hover:text-[var(--text)]"
                            >
                              ×
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => addBrandWords([word])}
                              aria-label={`Add ${word}`}
                              className="text-[var(--text-3)] hover:text-[var(--text)]"
                            >
                              +
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Leftover Strip (28px) */}
          {report && (
            <div className="h-7 shrink-0 border-b border-[var(--border)] px-3 flex items-center justify-between gap-2 text-[12px]">
              {leftovers.length > 0 || programLeftovers.length > 0 ? (
                <>
                  <span className="text-[var(--warn)] truncate tabular-nums">
                    Possible leftover text:{" "}
                    {[...leftovers, ...programLeftovers]
                      .map((l) => `${l.word} (${l.count})`)
                      .join(", ")}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {leftovers.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          addBrandWords(leftovers.map((l) => l.word))
                        }
                        className="text-[12px] font-medium text-[var(--text)] hover:underline"
                      >
                        Add to brands
                      </button>
                    )}
                    {programLeftovers.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          addProgramWords(programLeftovers.map((l) => l.word))
                        }
                        className="text-[12px] font-medium text-[var(--text)] hover:underline"
                      >
                        Add to programs
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <span className="text-[var(--accent)]">
                  No leftovers detected
                </span>
              )}
            </div>
          )}

          {/* Two Panes */}
          <div className="flex-1 min-h-0 flex flex-col min-[1100px]:flex-row">
            {/* Original Report Pane */}
            <section className="flex-1 min-h-0 h-1/2 min-[1100px]:h-full flex flex-col border-b min-[1100px]:border-b-0 min-[1100px]:border-r border-[var(--border)]">
              <div className="h-10 shrink-0 border-b border-[var(--border)] px-3 flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text)]">
                  Original report
                </span>

                <div className="flex items-center gap-1">
                  {selectedReport && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setNavTrigger((prev) => ({
                            dir: "prev",
                            seq: (prev?.seq ?? 0) + 1,
                          }))
                        }
                        title="Previous report (K)"
                        aria-label="Previous report"
                        className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors duration-100"
                      >
                        <ArrowLeftIcon />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setNavTrigger((prev) => ({
                            dir: "next",
                            seq: (prev?.seq ?? 0) + 1,
                          }))
                        }
                        title="Next report (J)"
                        aria-label="Next report"
                        className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors duration-100"
                      >
                        <ArrowRightIcon />
                      </button>
                      <a
                        href={
                          selectedReport.url ||
                          `https://hackerone.com/reports/${selectedReport.number}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        title={
                          selectedReport.kind === "file"
                            ? "Open on GitHub"
                            : selectedReport.kind === "link"
                            ? "Open link"
                            : "Open source on HackerOne"
                        }
                        aria-label={
                          selectedReport.kind === "file"
                            ? "Open on GitHub"
                            : "Open source"
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors duration-100"
                      >
                        <ExternalLinkIcon />
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          setDoneMap((prev) =>
                            toggleDoneAction(prev, selectedReport.number)
                          )
                        }
                        className={`h-[30px] rounded-[6px] px-3 text-[13px] font-medium transition-colors duration-100 ${
                          isSelectedDone
                            ? "border border-[var(--border)] text-[var(--text)] hover:bg-[var(--hover)]"
                            : "bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90"
                        }`}
                      >
                        {isSelectedDone ? "Done (undo)" : "Mark as done"}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handlePaste()}
                    className="h-[30px] rounded-[6px] px-3 text-[13px] font-medium text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors duration-100"
                  >
                    Paste
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReport("");
                      setSelectedReport(null);
                      setDismissedShortForms([]);
                    }}
                    className="h-[30px] rounded-[6px] px-3 text-[13px] font-medium text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors duration-100"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {selectedReport && (
                <div className="h-7 shrink-0 border-b border-[var(--border)] px-3 flex items-center justify-between gap-2 text-[12px] text-[var(--text-3)] tabular-nums">
                  <span className="truncate">
                    {fileHeadingTitle || selectedReport.title} ·{" "}
                    {selectedReport.kind === "file" && selectedReport.folder
                      ? selectedReport.folder
                      : selectedReport.program}
                    {selectedReport.bounty != null && selectedReport.bounty > 0
                      ? ` · $${selectedReport.bounty.toLocaleString("en-US")}`
                      : ""}
                  </span>
                  {fileLoading && (
                    <span className="shrink-0 text-[var(--text-2)]">
                      Loading file...
                    </span>
                  )}
                </div>
              )}

              {fileError && (
                <div className="shrink-0 border-b border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--danger)]">
                  {fileError}
                </div>
              )}

              {selectedReport?.kind === "link" && !report ? (
                <div className="flex-1 min-h-0 flex flex-col items-start justify-start p-4 gap-3 text-[13px] text-[var(--text-2)]">
                  <div>
                    External link. Open it, copy the text, then paste.
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedReport.url && (
                      <a
                        href={selectedReport.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-[30px] items-center rounded-[6px] border border-[var(--border)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--hover)]"
                      >
                        Open link
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void handlePaste()}
                      className="h-[30px] rounded-[6px] bg-[var(--accent)] px-3 text-[13px] font-medium text-[var(--accent-fg)] hover:opacity-90"
                    >
                      Paste from clipboard
                    </button>
                  </div>
                </div>
              ) : (
                <textarea
                  value={report}
                  onChange={(e) => setReport(e.target.value)}
                  spellCheck={false}
                  placeholder="Paste raw HTTP requests, headers, cookies, or JSON..."
                  className="flex-1 min-h-0 w-full resize-none bg-[var(--bg)] p-3 font-mono text-[12.5px] leading-[1.45] text-[var(--text)] placeholder-[var(--text-3)] focus:outline-none"
                />
              )}
            </section>

            {/* Sanitized Output / Explain Pane */}
            <section className="flex-1 min-h-0 h-1/2 min-[1100px]:h-full flex flex-col">
              <div className="h-10 shrink-0 border-b border-[var(--border)] px-3 flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setRightPaneTab("sanitized")}
                    className={`h-7 rounded-[6px] px-2.5 text-[13px] font-semibold transition-colors duration-100 ${
                      rightPaneTab === "sanitized"
                        ? "bg-[var(--surface-2)] text-[var(--text)]"
                        : "text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]"
                    }`}
                  >
                    Sanitized output
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPaneTab("explain")}
                    className={`h-7 rounded-[6px] px-2.5 text-[13px] font-semibold transition-colors duration-100 ${
                      rightPaneTab === "explain"
                        ? "bg-[var(--surface-2)] text-[var(--text)]"
                        : "text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]"
                    }`}
                  >
                    Explain
                  </button>
                </div>

                {rightPaneTab === "sanitized" && (
                  <button
                    type="button"
                    disabled={!result.text}
                    onClick={() => void handleCopy()}
                    className="h-[30px] rounded-[6px] border border-[var(--border)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-40 transition-colors duration-100"
                  >
                    {copied ? "Copied" : "Copy"}
                  </button>
                )}
              </div>

              {rightPaneTab === "sanitized" ? (
                <textarea
                  ref={outputTextareaRef}
                  readOnly
                  value={result.text}
                  spellCheck={false}
                  placeholder="Sanitized output appears here..."
                  className="flex-1 min-h-0 w-full resize-none bg-[var(--bg)] p-3 font-mono text-[12.5px] leading-[1.45] text-[var(--text)] placeholder-[var(--text-3)] focus:outline-none"
                />
              ) : (
                <ExplainPanel
                  sanitizedText={result.text}
                  repoSlug={activeRepoSlug}
                  reportId={selectedReport?.number ?? null}
                  selectedReport={selectedReport}
                  defaultProgramName={selectedReport?.program ?? ""}
                  hasLeftovers={leftovers.length > 0 || programLeftovers.length > 0}
                  targetDomains={domainsList}
                  brandNames={[...typedBrandsList, ...activeShortFormWords]}
                  programNames={programsList}
                  repDomain={effectiveRepDomain}
                  repBrand={effectiveRepBrand}
                  sanitizeText={(s) =>
                    sanitize(
                      s,
                      domainsList,
                      [...typedBrandsList, ...activeShortFormWords],
                      effectiveRepDomain,
                      effectiveRepBrand,
                      randomizeCookies,
                      fuzzySeparators,
                      programsList
                    ).text
                  }
                  onOpenChecklist={() => setTopView("checklist")}
                />
              )}
            </section>
          </div>

          {/* Footer Status Bar (24px) */}
          <footer className="h-6 shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-3 flex items-center justify-between text-[12px] text-[var(--text-3)] tabular-nums">
            <span>
              Input: {report.length.toLocaleString("en-US")} chars · Output:{" "}
              {result.text.length.toLocaleString("en-US")} chars
            </span>
            <span className="hidden sm:inline">
              J/K nav · D done · P paste · V copy · / search
            </span>
          </footer>
        </main>
      </div>
      )}
    </div>
  );
}
