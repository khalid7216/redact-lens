import {
  groupReports,
  type GroupByMode,
  type RepoReportItem,
} from "./category";

export type DoneMap = Record<number, number>;

export interface TopicProgress {
  total: number;
  read: number;
  remaining: number;
  percent: number;
}

export interface ProgressExport {
  done: DoneMap;
  opened: number[];
  pinnedTopics: string[];
}

export function computeTopicProgress<T extends { number: number }>(
  items: T[],
  doneMap: DoneMap,
  topicMatchFn: (item: T) => boolean
): TopicProgress {
  const matchedIds = new Set<number>();
  for (const item of items) {
    if (topicMatchFn(item)) {
      matchedIds.add(item.number);
    }
  }

  const total = matchedIds.size;
  let read = 0;
  for (const id of matchedIds) {
    if (Object.prototype.hasOwnProperty.call(doneMap, id)) {
      read += 1;
    }
  }

  const remaining = total - read;
  const percent = total === 0 ? 0 : Math.round((read / total) * 100);
  return { total, read, remaining, percent };
}

export function computeSearchMatches(
  items: RepoReportItem[],
  searchText: string,
  options: {
    groupBy: GroupByMode;
    showInAllFolders: boolean;
    overrides: Record<number, string>;
    knownBugTypeTags?: Set<string>;
  }
): RepoReportItem[] {
  const folders = groupReports(items, {
    groupBy: options.groupBy,
    sortBy: "upvotes",
    searchQuery: searchText,
    showInAllFolders: options.showInAllFolders,
    overrides: options.overrides,
    readIds: new Set<number>(),
    knownBugTypeTags: options.knownBugTypeTags,
  });

  const seen = new Set<number>();
  const unique: RepoReportItem[] = [];
  for (const folder of folders) {
    for (const item of folder.items) {
      if (!seen.has(item.number)) {
        seen.add(item.number);
        unique.push(item);
      }
    }
  }
  return unique;
}

export function migrateReadReports(
  readIds: number[],
  existingDone: DoneMap,
  now = Date.now()
): DoneMap {
  const next: DoneMap = { ...existingDone };
  for (const id of readIds) {
    if (!Object.prototype.hasOwnProperty.call(next, id)) {
      next[id] = now;
    }
  }
  return next;
}

export function openReportAction(params: {
  id: number;
  autoMarkDone: boolean;
  openedIds: number[];
  doneMap: DoneMap;
  now?: number;
}): { openedIds: number[]; doneMap: DoneMap } {
  const now = params.now ?? Date.now();
  const openedIds = params.openedIds.includes(params.id)
    ? params.openedIds
    : [...params.openedIds, params.id];

  let doneMap = params.doneMap;
  if (
    params.autoMarkDone &&
    !Object.prototype.hasOwnProperty.call(params.doneMap, params.id)
  ) {
    doneMap = { ...params.doneMap, [params.id]: now };
  }

  return { openedIds, doneMap };
}

export function toggleDoneAction(
  doneMap: DoneMap,
  id: number,
  now = Date.now()
): DoneMap {
  const next: DoneMap = { ...doneMap };
  if (Object.prototype.hasOwnProperty.call(next, id)) {
    delete next[id];
  } else {
    next[id] = now;
  }
  return next;
}

export function mergeProgressData(
  current: ProgressExport,
  imported: Partial<ProgressExport>
): ProgressExport {
  const mergedDone: DoneMap = { ...current.done };
  if (imported.done && typeof imported.done === "object") {
    for (const [k, ts] of Object.entries(imported.done)) {
      const id = Number(k);
      if (!Number.isFinite(id) || typeof ts !== "number") continue;
      if (Object.prototype.hasOwnProperty.call(mergedDone, id)) {
        mergedDone[id] = Math.min(mergedDone[id], ts);
      } else {
        mergedDone[id] = ts;
      }
    }
  }

  const openedSet = new Set<number>(current.opened);
  if (Array.isArray(imported.opened)) {
    for (const id of imported.opened) {
      if (typeof id === "number" && Number.isFinite(id)) {
        openedSet.add(id);
      }
    }
  }

  const pinnedSet = new Set<string>(current.pinnedTopics);
  if (Array.isArray(imported.pinnedTopics)) {
    for (const topic of imported.pinnedTopics) {
      if (typeof topic === "string" && topic.trim()) {
        pinnedSet.add(topic.trim());
      }
    }
  }

  return {
    done: mergedDone,
    opened: Array.from(openedSet),
    pinnedTopics: Array.from(pinnedSet),
  };
}
