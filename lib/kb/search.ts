import type { KbEntry } from "./types";

export type KbFilterMode =
  | "all"
  | "hasExplanation"
  | "hasWorkflow"
  | "both"
  | "missingWorkflow";

export type KbSortMode =
  | "recentlySaved"
  | "recentlyUpdated"
  | "title"
  | "folder";

function entrySearchBlob(entry: KbEntry): string {
  const parts: string[] = [
    entry.title,
    entry.program || "",
    entry.folder,
    ...entry.tags,
    entry.notes || "",
  ];

  if (entry.explanation) {
    for (const sec of [entry.explanation.en, entry.explanation.ur]) {
      parts.push(
        sec.overview,
        sec.technicalBreakdown,
        sec.howItWorks,
        sec.rootCause,
        sec.requestResponseAnalysis,
        sec.impact,
        sec.observations
      );
    }
  }

  if (entry.workflow) {
    for (const wf of [entry.workflow.en, entry.workflow.ur]) {
      parts.push(wf.logic, ...wf.steps, ...(wf.checks || []));
    }
  }

  return parts.join("\n").toLowerCase();
}

export function filterAndSortKbEntries(
  entries: KbEntry[],
  options: {
    folder?: string;
    searchQuery?: string;
    filter?: KbFilterMode;
    dateFrom?: string;
    dateTo?: string;
    sort?: KbSortMode;
  }
): KbEntry[] {
  const q = (options.searchQuery || "").trim().toLowerCase();
  const folder = options.folder || "All";
  const filter = options.filter || "all";
  const sort = options.sort || "recentlySaved";

  const filtered = entries.filter((entry) => {
    if (folder !== "All" && entry.folder !== folder) return false;

    const hasExp = Boolean(entry.explanation);
    const hasWf = Boolean(entry.workflow);
    if (filter === "hasExplanation" && !hasExp) return false;
    if (filter === "hasWorkflow" && !hasWf) return false;
    if (filter === "both" && (!hasExp || !hasWf)) return false;
    if (filter === "missingWorkflow" && hasWf) return false;

    if (options.dateFrom) {
      const savedDate = entry.createdAt.slice(0, 10);
      if (savedDate < options.dateFrom) return false;
    }
    if (options.dateTo) {
      const savedDate = entry.createdAt.slice(0, 10);
      if (savedDate > options.dateTo) return false;
    }

    if (q && !entrySearchBlob(entry).includes(q)) return false;
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sort === "recentlyUpdated") {
      return b.updatedAt.localeCompare(a.updatedAt);
    }
    if (sort === "title") {
      return a.title.localeCompare(b.title);
    }
    if (sort === "folder") {
      const fCmp = a.folder.localeCompare(b.folder);
      return fCmp !== 0 ? fCmp : a.title.localeCompare(b.title);
    }
    return b.createdAt.localeCompare(a.createdAt);
  });
}
