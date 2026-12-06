import type { RepoReportItem } from "./category";
import { parseReportLine } from "./repoLoader";
import {
  parseRepoUrlDetailed,
  type DetailedParsedRepo,
} from "./parseRepoUrl";

export type RepoMode = "h1" | "links" | "files" | "mixed";

export interface UniversalLoadResult {
  items: RepoReportItem[];
  knownBugTypeTags: string[];
  parsed: DetailedParsedRepo & { branch: string };
  mode: RepoMode;
  truncated: boolean;
  counts: {
    h1: number;
    links: number;
    files: number;
  };
  displayTitle: string;
}

const SKIP_SEGMENTS = new Set([
  "node_modules",
  ".github",
  ".gitbook",
  "vendor",
  "dist",
  "build",
]);

const SKIP_FILES_REGEX =
  /^(?:license|changelog|contributing|code_of_conduct|summary\.md|data\.csv)/i;

const CANDIDATE_EXT_REGEX = /\.(?:md|markdown|txt|mdx|rst)$/i;
const FILE_ITEM_EXT_REGEX = /\.(?:md|markdown|txt|mdx)$/i;
const INDEX_NAME_REGEX =
  /(list|top|index|awesome|resources|reports|links|bounty|writeups?|readme)/i;

const IGNORED_LINK_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "raw.githubusercontent.com",
  "githubusercontent.com",
  "user-images.githubusercontent.com",
  "camo.githubusercontent.com",
  "shields.io",
  "img.shields.io",
  "badge.fury.io",
  "travis-ci.org",
  "circleci.com",
  "codecov.io",
  "imgur.com",
  "i.imgur.com",
]);

const IMAGE_EXT_REGEX = /\.(?:png|jpe?g|gif|svg|webp|ico)(?:[?#].*)?$/i;

export function encodeGitHubPath(filePath: string): string {
  return filePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function hashPathToId(path: string): number {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 10_000_000 + (Math.abs(h) % 900_000_000);
}

function formatFileTitle(filePath: string): string {
  const fileName = filePath.split("/").pop() || filePath;
  const noExt = fileName.replace(/\.(?:md|markdown|txt|mdx|rst)$/i, "");
  const noPrefix = noExt.replace(/^\d+[-_.\s]+(?=[A-Za-z])/, "");
  return noPrefix
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function stripMarkdown(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/[*_`~]/g, "")
    .trim();
}

function isCandidateBlob(
  node: { path: string; type: string; size?: number },
  scopePath?: string
): boolean {
  if (node.type !== "blob") return false;
  if (typeof node.size === "number" && node.size > 1_000_000) return false;
  if (!CANDIDATE_EXT_REGEX.test(node.path)) return false;

  if (scopePath) {
    const prefix = scopePath.replace(/\/+$/, "") + "/";
    if (!node.path.startsWith(prefix) && node.path !== scopePath) {
      return false;
    }
  }

  const segments = node.path.split("/");
  for (let i = 0; i < segments.length - 1; i++) {
    if (SKIP_SEGMENTS.has(segments[i].toLowerCase())) return false;
  }

  const fileName = segments[segments.length - 1];
  if (SKIP_FILES_REGEX.test(fileName)) return false;

  return true;
}

function isIndexCandidate(node: { path: string; size?: number }): boolean {
  if (typeof node.size === "number" && node.size >= 300_000) return false;
  const fileName = node.path.split("/").pop() || node.path;
  if (/^readme/i.test(fileName)) return true;
  if (node.path.startsWith("docs/")) return true;
  return INDEX_NAME_REGEX.test(fileName);
}

function parseGenericLinkEntries(
  md: string,
  filePath: string
): RepoReportItem[] {
  const entries: RepoReportItem[] = [];
  const fileName = filePath.split("/").pop() || filePath;
  const sourceTag = fileName.replace(/\.(?:md|markdown|txt|mdx|rst)$/i, "");
  const folder = filePath.includes("/")
    ? filePath.slice(0, filePath.lastIndexOf("/")).replace(/\//g, " / ")
    : "Root";

  const mdLinkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi;
  const bareUrlRegex = /^(.+?)\s+(?:[-–—:|]\s*)?(https?:\/\/[^\s)>]+)\s*$/;

  for (const line of md.split(/\r?\n/)) {
    if (!line.includes("http://") && !line.includes("https://")) continue;

    // Skip HackerOne lines (handled by parseReportLine)
    if (line.includes("hackerone.com/reports/")) {
      const h1 = parseReportLine(line, filePath);
      if (h1) {
        entries.push({
          ...h1,
          id: `h1:${h1.number}`,
          kind: "h1",
          folder: h1.list,
          url: `https://hackerone.com/reports/${h1.number}`,
        });
        continue;
      }
    }

    let matchedOnLine = false;
    mdLinkRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = mdLinkRegex.exec(line)) !== null) {
      const rawText = stripMarkdown(m[1]);
      const url = m[2].trim();
      if (!rawText || IMAGE_EXT_REGEX.test(url)) continue;

      try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        if (IGNORED_LINK_HOSTS.has(host)) continue;

        matchedOnLine = true;
        entries.push({
          id: `link:${url}`,
          kind: "link",
          number: hashPathToId(url),
          title: rawText,
          program: host.replace(/^www\./, ""),
          list: sourceTag,
          folder: sourceTag,
          url,
          upvotes: 0,
          bounty: null,
          tags: [sourceTag, folder].filter((t) => t && t !== "Root"),
          body: "",
        });
      } catch {
        // Ignore invalid URL
      }
    }

    if (!matchedOnLine) {
      const bare = line.match(bareUrlRegex);
      if (bare) {
        const rawTitle = stripMarkdown(bare[1].replace(/^\s*(?:\d+\.|[-*])\s*/, ""));
        const url = bare[2].trim();
        if (rawTitle.length >= 3 && !IMAGE_EXT_REGEX.test(url)) {
          try {
            const parsed = new URL(url);
            const host = parsed.hostname.toLowerCase();
            if (!IGNORED_LINK_HOSTS.has(host)) {
              entries.push({
                id: `link:${url}`,
                kind: "link",
                number: hashPathToId(url),
                title: rawTitle,
                program: host.replace(/^www\./, ""),
                list: sourceTag,
                folder: sourceTag,
                url,
                upvotes: 0,
                bounty: null,
                tags: [sourceTag, folder].filter((t) => t && t !== "Root"),
                body: "",
              });
            }
          } catch {
            // Ignore invalid URL
          }
        }
      }
    }
  }

  return entries;
}

function getGitHubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
  };
  if (typeof window !== "undefined") {
    try {
      const token = window.localStorage.getItem("github_token");
      if (token && token.trim()) {
        headers.Authorization = `Bearer ${token.trim()}`;
      }
    } catch {
      // Ignore
    }
  }
  return headers;
}

function formatGitHubError(res: Response, context: string): Error {
  if (res.status === 404) {
    return new Error(
      `Repository not found or private (HTTP 404) while ${context}.`
    );
  }
  if (res.status === 403 || res.status === 429) {
    const resetHeader = res.headers.get("x-ratelimit-reset");
    const resetMsg = resetHeader
      ? ` Resets at ${new Date(Number(resetHeader) * 1000).toLocaleTimeString()}.`
      : "";
    return new Error(
      `GitHub API rate limit exceeded (HTTP ${res.status}).${resetMsg} Tip: save a token in localStorage ("github_token") for higher limits.`
    );
  }
  return new Error(`GitHub API error (HTTP ${res.status}) while ${context}.`);
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  limit: number
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < tasks.length) {
      const current = nextIdx++;
      results[current] = await tasks[current]();
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, () => worker())
  );
  return results;
}

export function getUniversalCacheKey(parsed: DetailedParsedRepo): string {
  const scopePart = parsed.scopePath ? `:${parsed.scopePath}` : "";
  return `repo-browser:cache:v2:${parsed.owner}/${parsed.repo}${scopePart}`;
}

export function readCachedUniversalRepo(
  parsed: DetailedParsedRepo
): UniversalLoadResult | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(getUniversalCacheKey(parsed));
    if (!raw) return null;
    const data = JSON.parse(raw) as UniversalLoadResult;
    if (Array.isArray(data.items)) {
      return data;
    }
  } catch {
    // Ignore malformed cache
  }
  return null;
}

export async function loadUniversalRepo(
  repoUrl: string,
  options: {
    forceRefresh?: boolean;
    onProgress?: (status: string) => void;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<UniversalLoadResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const parsed = parseRepoUrlDetailed(repoUrl);

  if (!options.forceRefresh) {
    const cached = readCachedUniversalRepo(parsed);
    if (cached) {
      options.onProgress?.(
        `Loaded ${cached.items.length.toLocaleString("en-US")} items (cached)`
      );
      return cached;
    }
  }

  const headers = getGitHubHeaders();
  options.onProgress?.("Loading repo tree...");

  let branch = parsed.branch;
  if (!branch) {
    let repoRes: Response;
    try {
      repoRes = await fetchFn(
        `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
        { headers }
      );
    } catch (err) {
      console.error("Network error fetching repo metadata:", err);
      throw new Error(
        `Network error fetching repository: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (!repoRes.ok) {
      const err = formatGitHubError(repoRes, "fetching repository");
      console.error(err);
      throw err;
    }
    const repoJson = (await repoRes.json()) as { default_branch?: string };
    if (!repoJson.default_branch) {
      throw new Error("Could not determine default branch from GitHub API.");
    }
    branch = repoJson.default_branch;
  }

  // Fetch recursive tree (with branch-with-slashes fallback if needed)
  let activeScope = parsed.scopePath;
  let activeAutoOpen = parsed.autoOpenFile;
  let treeRes: Response;

  const fetchTree = async (b: string) =>
    fetchFn(
      `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/${encodeURIComponent(b)}?recursive=1`,
      { headers }
    );

  try {
    treeRes = await fetchTree(branch);
  } catch (err) {
    console.error("Network error fetching repo tree:", err);
    throw new Error(
      `Network error fetching repo tree: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (
    treeRes.status === 404 &&
    parsed.restSegments &&
    parsed.restSegments.length > 0
  ) {
    // Branch name may contain slashes (e.g. feature/x)
    const branchesRes = await fetchFn(
      `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/branches?per_page=100`,
      { headers }
    );
    if (branchesRes.ok) {
      const branchList = (await branchesRes.json()) as Array<{ name: string }>;
      const fullPath = [branch, ...parsed.restSegments].join("/");
      const matched = branchList
        .map((b) => b.name)
        .filter((name) => fullPath === name || fullPath.startsWith(name + "/"))
        .sort((a, b) => b.length - a.length)[0];

      if (matched) {
        branch = matched;
        const remainder = fullPath.slice(matched.length).replace(/^\/+/, "");
        if (parsed.mode === "blob") {
          activeAutoOpen = remainder || undefined;
          const parts = remainder.split("/").filter(Boolean);
          activeScope = parts.length > 1 ? parts.slice(0, -1).join("/") : undefined;
        } else {
          activeScope = remainder || undefined;
        }
        treeRes = await fetchTree(branch);
      }
    }
  }

  if (!treeRes.ok) {
    const err = formatGitHubError(treeRes, "fetching repo tree");
    console.error(err);
    throw err;
  }

  const treeJson = (await treeRes.json()) as {
    truncated?: boolean;
    tree?: Array<{ path: string; type: string; size?: number }>;
  };

  const truncated = Boolean(treeJson.truncated);
  const allBlobs = treeJson.tree || [];
  const candidates = allBlobs.filter((node) =>
    isCandidateBlob(node, activeScope)
  );

  const knownBugTypeTags = candidates
    .map((n) => n.path.match(/^docs\/tops_by_bug_type\/([^/]+)\.md$/i)?.[1])
    .filter((t): t is string => Boolean(t));

  // Step 3: Index files (max 80, 6 parallel)
  const indexCandidates = candidates.filter(isIndexCandidate).slice(0, 80);
  const h1ByNumber = new Map<number, RepoReportItem>();
  const linkByUrl = new Map<string, RepoReportItem>();
  const pureLinkListPaths = new Set<string>();

  if (indexCandidates.length > 0) {
    let downloaded = 0;
    const total = indexCandidates.length;
    options.onProgress?.(`Downloading 0/${total} index files...`);

    const tasks = indexCandidates.map((node) => async () => {
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/${encodeURIComponent(branch)}/${encodeGitHubPath(node.path)}`;
      const res = await fetchFn(rawUrl);
      downloaded += 1;
      options.onProgress?.(`Downloading ${downloaded}/${total} index files...`);
      if (!res.ok) return { path: node.path, md: "" };
      return { path: node.path, md: await res.text() };
    });

    const files = await runWithConcurrency(tasks, 6);
    for (const { path, md } of files) {
      if (!md) continue;
      const entries = parseGenericLinkEntries(md, path);
      if (entries.length >= 8) {
        pureLinkListPaths.add(path);
        for (const entry of entries) {
          if (entry.kind === "h1") {
            const existing = h1ByNumber.get(entry.number);
            if (!existing) {
              h1ByNumber.set(entry.number, entry);
            } else {
              existing.tags = Array.from(
                new Set([...existing.tags, ...entry.tags])
              );
              existing.upvotes = Math.max(existing.upvotes, entry.upvotes);
              if (entry.bounty !== null && entry.bounty !== undefined) {
                existing.bounty =
                  existing.bounty !== null && existing.bounty !== undefined
                    ? Math.max(existing.bounty, entry.bounty)
                    : entry.bounty;
              }
            }
          } else if (entry.kind === "link" && entry.url) {
            const existing = linkByUrl.get(entry.url);
            if (!existing) {
              linkByUrl.set(entry.url, entry);
            } else {
              existing.tags = Array.from(
                new Set([...existing.tags, ...entry.tags])
              );
            }
          }
        }
      }
    }
  }

  // Step 4: File items
  const fileItems: RepoReportItem[] = [];
  for (const node of candidates) {
    if (!FILE_ITEM_EXT_REGEX.test(node.path)) continue;
    if (pureLinkListPaths.has(node.path)) continue;
    // Skip root README.md used only for indexing
    if (/^readme\.(?:md|markdown|txt|mdx)$/i.test(node.path)) continue;

    const segments = node.path.split("/");
    const parentSegments = segments.slice(0, -1);
    const folder =
      parentSegments.length > 0 ? parentSegments.join(" / ") : "Root";
    const program = parentSegments[0] || parsed.repo;

    fileItems.push({
      id: `file:${node.path}`,
      kind: "file",
      number: hashPathToId(node.path),
      title: formatFileTitle(node.path),
      program,
      list: folder,
      folder,
      path: node.path,
      url: `https://github.com/${parsed.owner}/${parsed.repo}/blob/${encodeURIComponent(branch)}/${encodeGitHubPath(node.path)}`,
      upvotes: 0,
      bounty: null,
      tags: parentSegments,
      body: "",
    });
  }

  const h1Items = Array.from(h1ByNumber.values());
  const linkItems = Array.from(linkByUrl.values());
  const items = [...h1Items, ...linkItems, ...fileItems];

  const kindCount =
    (h1Items.length > 0 ? 1 : 0) +
    (linkItems.length > 0 ? 1 : 0) +
    (fileItems.length > 0 ? 1 : 0);

  let mode: RepoMode = "files";
  if (kindCount > 1) mode = "mixed";
  else if (h1Items.length > 0) mode = "h1";
  else if (linkItems.length > 0) mode = "links";
  else mode = "files";

  const displayTitle = activeScope
    ? `${parsed.owner}/${parsed.repo} / ${activeScope}`
    : `${parsed.owner}/${parsed.repo}`;

  const result: UniversalLoadResult = {
    items,
    knownBugTypeTags,
    parsed: {
      ...parsed,
      branch,
      scopePath: activeScope,
      autoOpenFile: activeAutoOpen,
    },
    mode,
    truncated,
    counts: {
      h1: h1Items.length,
      links: linkItems.length,
      files: fileItems.length,
    },
    displayTitle,
  };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        getUniversalCacheKey(result.parsed),
        JSON.stringify(result)
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  options.onProgress?.(
    `Loaded ${items.length.toLocaleString("en-US")} items: ${h1Items.length + linkItems.length} report links, ${fileItems.length} files (mode: ${mode})`
  );

  return result;
}
