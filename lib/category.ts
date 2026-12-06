export interface CategorizableItem {
  number?: number;
  title: string;
  tags: string[];
}

export const CATEGORY_RULES: { name: string; keywords: RegExp }[] = [
  {
    name: "RCE",
    keywords:
      /\b(rce|remote (code|command|shell)|command (execution|injection)|code execution|arbitrary code|deserializ|shell)\b/i,
  },
  {
    name: "SQL Injection",
    keywords: /\b(sql ?i|sql injection|sqli)\b/i,
  },
  {
    name: "Subdomain Takeover",
    keywords: /\bsubdomain takeover\b|\bsubdomains?\b.*\btakeover\b/i,
  },
  {
    name: "Account Takeover",
    keywords: /\b(account takeover|account take over|full account|ato)\b/i,
  },
  {
    name: "XSS",
    keywords: /\b(xss|cross[- ]site scripting|stored xss|dom xss)\b/i,
  },
  {
    name: "SSRF",
    keywords: /\bssrf\b|server[- ]side request forgery/i,
  },
  {
    name: "IDOR / Access Control",
    keywords:
      /\b(idor|insecure direct|access control|authorization|unauthori[sz]ed|privilege escalation|bypass .*permission|delete .*(?:any|other)[a-z']*|\b(?:view|read) .*(?:any|other)[a-z']*)/i,
  },
  {
    name: "Authentication",
    keywords:
      /\b(auth bypass|authentication|2fa|mfa|otp|oauth|sso|login bypass)\b/i,
  },
  {
    name: "CSRF",
    keywords: /\bcsrf|cross[- ]site request forgery/i,
  },
  {
    name: "File Read / Path Traversal / LFI",
    keywords:
      /\b(lfi|path traversal|directory traversal|arbitrary file|file read|file inclusion)\b/i,
  },
  {
    name: "XXE",
    keywords: /\bxxe|xml external/i,
  },
  {
    name: "Info Disclosure",
    keywords:
      /\b(information disclosure|info disclosure|leak|exposed|disclos|sensitive data)\b/i,
  },
  {
    name: "Open Redirect",
    keywords: /\bopen redirect\b/i,
  },
  {
    name: "Cache / Request Smuggling",
    keywords: /\b(cache poison(?:ing)?|request smuggling|http smuggling|desync)\b/i,
  },
  {
    name: "Race Condition",
    keywords: /\brace condition\b/i,
  },
  {
    name: "Business Logic",
    keywords: /\b(business logic|logic flaw|price manipulation)\b/i,
  },
  {
    name: "DoS",
    keywords: /\b(denial of service|dos)\b/i,
  },
  {
    name: "Mobile / Client",
    keywords: /\b(android|ios|mobile app|deep ?link|webview)\b/i,
  },
];

export const PRIMARY_PRIORITY: string[] = [
  "RCE",
  "SQL Injection",
  "Subdomain Takeover",
  "Account Takeover",
  "SSRF",
  "XXE",
  "File Read / Path Traversal / LFI",
  "Authentication",
  "IDOR / Access Control",
  "XSS",
  "CSRF",
  "Cache / Request Smuggling",
  "Race Condition",
  "Info Disclosure",
  "Open Redirect",
  "Business Logic",
  "DoS",
  "Mobile / Client",
  "Misc / Other",
];

const SHORT_UPPERCASE_WORDS = new Set([
  "xss",
  "rce",
  "csrf",
  "ssrf",
  "idor",
  "xxe",
  "sqli",
  "ssti",
  "lfi",
  "rfi",
  "cors",
  "dos",
  "2fa",
  "mfa",
  "sql",
  "ato",
  "otp",
  "sso",
  "jwt",
  "api",
  "ios",
  "xml",
  "html",
  "http",
]);

const KNOWN_COMPOUND_BUG_NAMES: Record<string, string> = {
  accounttakeover: "Account Takeover",
  subdomaintakeover: "Subdomain Takeover",
  sqlinjection: "SQL Injection",
  openredirect: "Open Redirect",
  infodisclosure: "Info Disclosure",
  informationdisclosure: "Info Disclosure",
  racecondition: "Race Condition",
  businesslogic: "Business Logic",
  pathtraversal: "File Read / Path Traversal / LFI",
  directorytraversal: "File Read / Path Traversal / LFI",
  fileread: "File Read / Path Traversal / LFI",
  cachepoisoning: "Cache / Request Smuggling",
  requestsmuggling: "Cache / Request Smuggling",
  httpsmuggling: "Cache / Request Smuggling",
  accesscontrol: "IDOR / Access Control",
  improperaccesscontrol: "IDOR / Access Control",
  authenticationbypass: "Authentication",
  improperauthentication: "Authentication",
  denialofservice: "DoS",
};

export function formatCategoryName(raw: string): string {
  let cleaned = raw
    .replace(/^.*docs\/tops_by_bug_type\//i, "")
    .replace(/\.(md|txt)$/i, "")
    .trim()
    .toLowerCase();

  if (!cleaned) return "Misc / Other";

  // Strip leading "top" when rest is a known bug word or non-empty program/bug slug
  if (cleaned.startsWith("top") && cleaned.length > 3) {
    const rest = cleaned.slice(3).replace(/^[_-]+/, "");
    if (rest && (KNOWN_COMPOUND_BUG_NAMES[rest.replace(/[_-]+/g, "")] || /^[a-z0-9_-]+$/.test(rest))) {
      // Only strip "top" if it's not a word like "topic" or "topup"
      if (cleaned !== "topic" && cleaned !== "topics" && cleaned !== "topup") {
        cleaned = rest;
      }
    }
  }

  const compact = cleaned.replace(/[_-]+/g, "");
  if (KNOWN_COMPOUND_BUG_NAMES[compact]) {
    return KNOWN_COMPOUND_BUG_NAMES[compact];
  }

  return cleaned
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (lower.length <= 4 && SHORT_UPPERCASE_WORDS.has(lower)) {
        return lower.toUpperCase();
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function priorityIndex(cat: string): number {
  const idx = PRIMARY_PRIORITY.indexOf(cat);
  return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
}

export function categorize(
  item: CategorizableItem,
  knownBugTypeTags?: Set<string>
): string[] {
  const fileMatched = new Set<string>();

  // Step 1: tags from docs/tops_by_bug_type/
  for (const tag of item.tags || []) {
    const raw = tag.trim();
    if (!raw) continue;
    if (
      !knownBugTypeTags ||
      knownBugTypeTags.has(raw.toLowerCase()) ||
      raw.includes("tops_by_bug_type")
    ) {
      fileMatched.add(formatCategoryName(raw));
    }
  }

  // File-based category always wins over keyword guesses; keyword guesses used only when no file-based category exists
  if (fileMatched.size > 0) {
    return Array.from(fileMatched).sort((a, b) => {
      const pa = priorityIndex(a);
      const pb = priorityIndex(b);
      if (pa !== pb) return pa - pb;
      return a.localeCompare(b);
    });
  }

  const keywordMatched = new Set<string>();
  const isInfraTakeover = /subdomain|domain|bucket|s3|dns/i.test(item.title);

  for (const rule of CATEGORY_RULES) {
    if (rule.name === "Account Takeover") {
      if (keywordMatched.has("Subdomain Takeover")) continue;
      if (
        rule.keywords.test(item.title) ||
        (!isInfraTakeover && /\btakeover\b/i.test(item.title))
      ) {
        keywordMatched.add(rule.name);
      }
      continue;
    }

    if (rule.keywords.test(item.title)) {
      keywordMatched.add(rule.name);
    }
  }

  if (keywordMatched.size === 0) {
    return ["Misc / Other"];
  }

  return Array.from(keywordMatched).sort((a, b) => {
    const pa = priorityIndex(a);
    const pb = priorityIndex(b);
    if (pa !== pb) return pa - pb;
    return a.localeCompare(b);
  });
}

export type GroupByMode = "bugType" | "folder" | "program" | "list" | "none";
export type SortByMode = "upvotes" | "newest" | "title";
export type RepoItemKind = "h1" | "link" | "file";

export interface RepoReportItem {
  id?: string;
  kind?: RepoItemKind;
  number: number;
  title: string;
  program: string;
  list: string;
  folder?: string;
  path?: string;
  url?: string;
  upvotes: number;
  bounty?: number | null;
  tags: string[];
  body: string;
}

export interface ReportFolder {
  name: string;
  items: Array<RepoReportItem & { categories: string[]; isOverride: boolean }>;
  totalCount: number;
  unfilteredTotalCount: number;
  readCount: number;
  nameMatched: boolean;
}

export function normalizeFolderSearch(s: string): string {
  return s.toLowerCase().replace(/[\s\-_]+/g, "");
}

export function getNormalizedMatchRange(
  original: string,
  query: string
): [number, number] | null {
  const qNorm = normalizeFolderSearch(query);
  if (!qNorm) return null;

  let normStr = "";
  const indexMap: number[] = [];
  for (let i = 0; i < original.length; i++) {
    const ch = original[i];
    if (!/[\s\-_]/.test(ch)) {
      normStr += ch.toLowerCase();
      indexMap.push(i);
    }
  }

  const pos = normStr.indexOf(qNorm);
  if (pos === -1) return null;
  const start = indexMap[pos];
  const end = indexMap[pos + qNorm.length - 1] + 1;
  return [start, end];
}

export function computeFolderExpanded(params: {
  folderName: string;
  nameMatched: boolean;
  nameMatchedCount: number;
  isSearching: boolean;
  savedOpenMap: Record<string, boolean>;
  searchOverrideMap: Record<string, boolean>;
}): boolean {
  if (!params.isSearching) {
    return params.savedOpenMap[params.folderName] ?? false;
  }
  if (params.folderName in params.searchOverrideMap) {
    return params.searchOverrideMap[params.folderName];
  }
  if (params.nameMatched) {
    return params.nameMatchedCount === 1;
  }
  return true;
}

export function getJKNavigationTarget(params: {
  folders: ReportFolder[];
  selectedKey: string | null;
  direction: "next" | "prev";
  isSearching: boolean;
  savedOpenMap: Record<string, boolean>;
  searchOverrideMap: Record<string, boolean>;
}): {
  key: string;
  folderName: string;
  item: RepoReportItem;
  shouldExpandFolder: boolean;
} | null {
  const flat: Array<{ key: string; folderName: string; item: RepoReportItem }> = [];
  for (const folder of params.folders) {
    for (const item of folder.items) {
      flat.push({
        key: `${folder.name}::${item.number}`,
        folderName: folder.name,
        item,
      });
    }
  }
  if (flat.length === 0) return null;

  const idx = flat.findIndex((entry) => entry.key === params.selectedKey);
  const targetIdx =
    params.direction === "next"
      ? Math.min(idx + 1, flat.length - 1)
      : idx <= 0
      ? 0
      : idx - 1;

  const target = flat[targetIdx];
  const nameMatchedCount = params.folders.filter((f) => f.nameMatched).length;
  const folderObj = params.folders.find((f) => f.name === target.folderName);
  const currentlyExpanded = computeFolderExpanded({
    folderName: target.folderName,
    nameMatched: folderObj?.nameMatched ?? false,
    nameMatchedCount,
    isSearching: params.isSearching,
    savedOpenMap: params.savedOpenMap,
    searchOverrideMap: params.searchOverrideMap,
  });

  return {
    ...target,
    shouldExpandFolder: !currentlyExpanded,
  };
}

export function groupReports(
  items: RepoReportItem[],
  options: {
    groupBy: GroupByMode;
    sortBy: SortByMode;
    searchQuery: string;
    showInAllFolders: boolean;
    overrides: Record<number, string>;
    readIds: Set<number>;
    knownBugTypeTags?: Set<string>;
  }
): ReportFolder[] {
  const q = options.searchQuery.trim().toLowerCase();
  const qNorm = normalizeFolderSearch(options.searchQuery);

  const sorted = [...items].sort((a, b) => {
    if (options.sortBy === "upvotes") {
      const diff = b.upvotes - a.upvotes;
      return diff !== 0 ? diff : a.title.localeCompare(b.title);
    }
    if (options.sortBy === "newest") return b.number - a.number;
    return a.title.localeCompare(b.title);
  });

  const folderMap = new Map<
    string,
    Array<RepoReportItem & { categories: string[]; isOverride: boolean }>
  >();

  for (const item of sorted) {
    const override = options.overrides[item.number];
    const autoCats = categorize(item, options.knownBugTypeTags);
    const categories = override ? [override] : autoCats;
    const enriched = { ...item, categories, isOverride: Boolean(override) };

    if (options.groupBy === "none") {
      const list = folderMap.get("All Reports") || [];
      list.push(enriched);
      folderMap.set("All Reports", list);
    } else if (options.groupBy === "program") {
      const key = item.program || "Unknown Program";
      const list = folderMap.get(key) || [];
      list.push(enriched);
      folderMap.set(key, list);
    } else if (options.groupBy === "folder" || options.groupBy === "list") {
      const key = item.folder || item.list || "Root";
      const list = folderMap.get(key) || [];
      list.push(enriched);
      folderMap.set(key, list);
    } else {
      const targetFolders = options.showInAllFolders
        ? categories
        : [categories[0]];
      for (const folderName of targetFolders) {
        const list = folderMap.get(folderName) || [];
        list.push(enriched);
        folderMap.set(folderName, list);
      }
    }
  }

  const folders: ReportFolder[] = [];

  for (const [name, allFolderItems] of folderMap.entries()) {
    const unfilteredTotalCount = allFolderItems.length;
    const nameMatched = Boolean(
      qNorm && normalizeFolderSearch(name).includes(qNorm)
    );

    const visibleItems = !q || nameMatched
      ? allFolderItems
      : allFolderItems.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.program.toLowerCase().includes(q) ||
            item.tags.some((t) => t.toLowerCase().includes(q)) ||
            String(item.number).includes(q)
        );

    if (visibleItems.length === 0) continue;

    folders.push({
      name,
      items: visibleItems,
      totalCount: visibleItems.length,
      unfilteredTotalCount,
      readCount: visibleItems.filter((it) => options.readIds.has(it.number)).length,
      nameMatched,
    });
  }

  folders.sort((a, b) => {
    if (a.nameMatched !== b.nameMatched) {
      return a.nameMatched ? -1 : 1;
    }
    if (options.groupBy === "bugType") {
      const pa = priorityIndex(a.name);
      const pb = priorityIndex(b.name);
      if (pa !== pb) return pa - pb;
      return a.name.localeCompare(b.name);
    }
    return b.totalCount - a.totalCount;
  });

  return folders;
}
