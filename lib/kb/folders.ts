import { categorize } from "../category";

export const DEFAULT_KB_FOLDERS = [
  "IDOR",
  "RCE",
  "Account Takeover",
  "SQL Injection",
  "XSS",
  "SSRF",
  "CSRF",
  "Authentication Bypass",
] as const;

const CATEGORY_TO_FOLDER: Record<string, string> = {
  "IDOR / Access Control": "IDOR",
  RCE: "RCE",
  "Account Takeover": "Account Takeover",
  "SQL Injection": "SQL Injection",
  XSS: "XSS",
  SSRF: "SSRF",
  CSRF: "CSRF",
  Authentication: "Authentication Bypass",
  "Misc / Other": "Other",
};

export function mapCategoryToKbFolder(category: string): string {
  const trimmed = category.trim();
  if (!trimmed) return "Other";
  return CATEGORY_TO_FOLDER[trimmed] ?? trimmed;
}

export function suggestKbFolder(
  item: { title: string; tags: string[] },
  aiCategory?: string
): { folder: string; tags: string[] } {
  const cats = categorize(item);
  const primary = cats[0] || "Misc / Other";

  let folder = mapCategoryToKbFolder(primary);
  if (primary === "Misc / Other" && aiCategory && aiCategory.trim()) {
    folder = mapCategoryToKbFolder(aiCategory.trim());
  }

  const extraTags = cats.slice(1).map((c) => mapCategoryToKbFolder(c));
  return {
    folder,
    tags: Array.from(new Set(extraTags)),
  };
}

export function normalizeSourceUrl(url?: string): string | undefined {
  if (!url || !url.trim()) return undefined;
  try {
    const u = new URL(url.trim());
    const host = u.hostname.toLowerCase();
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol.toLowerCase()}//${host}${path}`;
  } catch {
    return url
      .trim()
      .replace(/[?#].*$/, "")
      .replace(/\/+$/, "")
      .toLowerCase();
  }
}
