import type { RepoReportItem } from "./category";

export interface ParsedRepo {
  owner: string;
  repo: string;
  branch?: string;
}

export interface LoadRepoResult {
  items: RepoReportItem[];
  knownBugTypeTags: string[];
  parsed: ParsedRepo;
}

export function parseRepoUrl(input: string): ParsedRepo {
  const raw = input.trim();
  if (!raw) {
    throw new Error("Please enter a GitHub repository URL or owner/repo.");
  }

  let cleaned = raw
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "");

  if (cleaned.toLowerCase().startsWith("github.com/")) {
    cleaned = cleaned.slice("github.com/".length);
  }

  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length < 2) {
    throw new Error(
      `Invalid GitHub repository URL: "${raw}". Expected owner/repo or https://github.com/owner/repo.`
    );
  }

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  let branch: string | undefined;

  if (parts.length >= 4 && (parts[2] === "tree" || parts[2] === "blob")) {
    branch = parts[3];
  }

  return branch ? { owner, repo, branch } : { owner, repo };
}

function formatGitHubError(res: Response, context: string): Error {
  if (res.status === 404) {
    return new Error(`Repository or branch not found (HTTP 404) while ${context}.`);
  }
  if (res.status === 403 || res.status === 429) {
    const resetHeader = res.headers.get("x-ratelimit-reset");
    if (resetHeader) {
      const resetTime = new Date(Number(resetHeader) * 1000).toLocaleTimeString();
      return new Error(
        `GitHub API rate limit exceeded (HTTP ${res.status}). Resets at ${resetTime}.`
      );
    }
    return new Error(`GitHub API rate limit or access error (HTTP ${res.status}).`);
  }
  return new Error(`GitHub API error (HTTP ${res.status}) while ${context}.`);
}

function cleanProgramFromFileName(fileName: string): string {
  let clean = fileName.replace(/\.md$/i, "").trim();
  if (/^top/i.test(clean) && clean.length > 3) {
    clean = clean.slice(3).replace(/^[_-]+/, "");
  }
  return clean
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

export function parseReportLine(
  line: string,
  filePath = ""
): RepoReportItem | null {
  if (!line || !line.includes("hackerone.com/reports/")) return null;

  const bugTypeMatch = filePath.match(/^docs\/tops_by_bug_type\/([^/]+)\.md$/i);
  const programFileMatch = filePath.match(/^docs\/tops_by_program\/([^/]+)\.md$/i);
  const fileListName = filePath
    ? filePath.replace(/^docs\//i, "").replace(/\.md$/i, "")
    : "General";

  const bugTypeTag = bugTypeMatch ? bugTypeMatch[1] : null;
  const programFromFile = programFileMatch
    ? cleanProgramFromFileName(programFileMatch[1])
    : null;

  // Match [title](https://hackerone.com/reports/123) allowing nested brackets in title
  const linkMatch = line.match(
    /\[(.+)\]\((https?:\/\/hackerone\.com\/reports\/(\d+)[^)]*)\)(.*)$/i
  );

  let title = "";
  let url = "";
  let number = 0;
  let tail = "";

  if (linkMatch) {
    // Strip optional leading list number like "1. [" if greedy matched from earlier bracket
    title = linkMatch[1].trim();
    url = linkMatch[2].trim();
    number = Number(linkMatch[3]);
    tail = linkMatch[4] || "";
  } else {
    const fallbackMatch = line.match(
      /(https?:\/\/hackerone\.com\/reports\/(\d+)[^\s)]*)/i
    );
    if (!fallbackMatch) return null;
    url = fallbackMatch[1];
    number = Number(fallbackMatch[2]);
    title = url;
    tail = line.slice((fallbackMatch.index || 0) + url.length);
  }

  if (!Number.isFinite(number) || number <= 0) return null;

  let program = programFromFile || "HackerOne";
  let upvotes = 0;
  let bounty: number | null = null;

  // Parse upvotes (supports commas: e.g. 1,642 upvotes)
  const upvoteMatch = line.match(/([\d,]+)\s+upvotes?/i);
  if (upvoteMatch) {
    upvotes = Number(upvoteMatch[1].replace(/,/g, "")) || 0;
  }

  // Parse bounty (supports commas & decimals: e.g. $20,000)
  const bountyMatch = line.match(/\$\s*([\d,]+(?:\.\d+)?)/);
  if (bountyMatch) {
    const parsedBounty = Number(bountyMatch[1].replace(/,/g, ""));
    if (Number.isFinite(parsedBounty)) {
      bounty = parsedBounty;
    }
  }

  // Parse "to <Program>" from tail (before " - " if present)
  const toMatch = tail.match(/^\s*to\s+(.+?)(?:\s+-\s+.*)?$/i);
  if (toMatch && toMatch[1].trim()) {
    program = toMatch[1].trim();
  } else if (line.trim().startsWith("|")) {
    const cols = line
      .split("|")
      .map((c) => c.trim())
      .filter((c) => c.length > 0);
    for (const col of cols) {
      if (upvotes === 0 && /^[\d,]+$/.test(col)) {
        const n = Number(col.replace(/,/g, ""));
        if (n !== number && n < 1000000) upvotes = n;
      } else if (
        !programFromFile &&
        !col.includes("hackerone.com/reports/") &&
        !/^[\d,$]+$/.test(col) &&
        col.length > 1 &&
        col.length < 40 &&
        !/^[-:]+$/.test(col)
      ) {
        const progLink = col.match(/^\[([^\]]+)\]/);
        program = progLink ? progLink[1] : col;
      }
    }
  }

  const bountyHeaderPart =
    bounty !== null && bounty > 0
      ? ` | Bounty: $${bounty.toLocaleString("en-US")}`
      : "";

  return {
    number,
    title,
    program,
    list: fileListName,
    upvotes,
    bounty,
    tags: bugTypeTag ? [bugTypeTag] : [],
    body: `# ${title}\nReport: ${url}\nProgram: ${program}\nUpvotes: ${upvotes}${bountyHeaderPart}\nSource: ${filePath}\n`,
  };
}

function parseReportsFromMarkdown(
  md: string,
  filePath: string
): RepoReportItem[] {
  const items: RepoReportItem[] = [];
  for (const line of md.split(/\r?\n/)) {
    const item = parseReportLine(line, filePath);
    if (item) items.push(item);
  }
  return items;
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

  const workers = Array.from({ length: Math.min(limit, tasks.length) }, () =>
    worker()
  );
  await Promise.all(workers);
  return results;
}

export function getCacheKey(parsed: ParsedRepo): string {
  return `repo-browser:cache:${parsed.owner}/${parsed.repo}`;
}

export function readCachedRepo(parsed: ParsedRepo): LoadRepoResult | null {
  try {
    const raw = window.localStorage.getItem(getCacheKey(parsed));
    if (!raw) return null;
    const data = JSON.parse(raw) as {
      items?: RepoReportItem[];
      knownBugTypeTags?: string[];
    };
    if (Array.isArray(data.items)) {
      return {
        items: data.items,
        knownBugTypeTags: Array.isArray(data.knownBugTypeTags)
          ? data.knownBugTypeTags
          : [],
        parsed,
      };
    }
  } catch {
    // Ignore malformed cache
  }
  return null;
}

export async function loadRepoReports(
  repoUrl: string,
  options: {
    forceRefresh?: boolean;
    onProgress?: (status: string) => void;
  } = {}
): Promise<LoadRepoResult> {
  const parsed = parseRepoUrl(repoUrl);

  if (!options.forceRefresh && typeof window !== "undefined") {
    const cached = readCachedRepo(parsed);
    if (cached) {
      options.onProgress?.(`Loaded ${cached.items.length} reports`);
      return cached;
    }
  }

  options.onProgress?.("Loading repo tree...");

  let repoRes: Response;
  try {
    repoRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`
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
  const branch = parsed.branch || repoJson.default_branch || "master";

  let treeRes: Response;
  try {
    treeRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`
    );
  } catch (err) {
    console.error("Network error fetching repo tree:", err);
    throw new Error(
      `Network error fetching repo tree: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!treeRes.ok) {
    const err = formatGitHubError(treeRes, "fetching repo tree");
    console.error(err);
    throw err;
  }

  const treeJson = (await treeRes.json()) as {
    tree?: Array<{ path: string; type: string }>;
  };

  const mdPaths = (treeJson.tree || [])
    .filter(
      (node) =>
        node.type === "blob" &&
        !node.path.toLowerCase().endsWith(".csv") &&
        (node.path === "README.md" ||
          (node.path.startsWith("docs/") && node.path.endsWith(".md")))
    )
    .map((node) => node.path);

  const knownBugTypeTags = mdPaths
    .map((p) => p.match(/^docs\/tops_by_bug_type\/([^/]+)\.md$/i)?.[1])
    .filter((t): t is string => Boolean(t));

  let downloaded = 0;
  const total = mdPaths.length;
  options.onProgress?.(`Downloading 0/${total} files...`);

  const byNumber = new Map<number, RepoReportItem>();

  const tasks = mdPaths.map((filePath) => async () => {
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/${encodeURIComponent(branch)}/${filePath}`;
    const res = await fetch(rawUrl);
    if (!res.ok) {
      throw formatGitHubError(res, `downloading ${filePath}`);
    }
    const md = await res.text();
    downloaded += 1;
    options.onProgress?.(`Downloading ${downloaded}/${total} files...`);
    return { filePath, md };
  });

  try {
    const files = await runWithConcurrency(tasks, 6);
    for (const { filePath, md } of files) {
      const parsedItems = parseReportsFromMarkdown(md, filePath);
      for (const item of parsedItems) {
        const existing = byNumber.get(item.number);
        if (!existing) {
          byNumber.set(item.number, item);
        } else {
          const mergedTags = Array.from(
            new Set([...existing.tags, ...item.tags])
          );
          existing.tags = mergedTags;
          existing.upvotes = Math.max(existing.upvotes, item.upvotes);
          if (item.bounty !== null && item.bounty !== undefined) {
            existing.bounty =
              existing.bounty !== null && existing.bounty !== undefined
                ? Math.max(existing.bounty, item.bounty)
                : item.bounty;
          }
          if (existing.program === "HackerOne" && item.program !== "HackerOne") {
            existing.program = item.program;
          }
        }
      }
    }
  } catch (err) {
    console.error("Error downloading markdown files:", err);
    throw err instanceof Error ? err : new Error(String(err));
  }

  const items = Array.from(byNumber.values());
  const result: LoadRepoResult = { items, knownBugTypeTags, parsed: { ...parsed, branch } };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        getCacheKey(parsed),
        JSON.stringify({ items, knownBugTypeTags })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  options.onProgress?.(`Loaded ${items.length} reports`);
  return result;
}
