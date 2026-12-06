import type { RepoReportItem } from "./category";

const LEGAL_NOISE_SUFFIXES = [
  "bug bounty",
  "technologies",
  "holdings",
  "program",
  "group",
  "corp.",
  "corp",
  "inc.",
  "inc",
  "llc",
  "ltd.",
  "ltd",
  "co.",
  "labs",
  "vdp",
];

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchCase(src: string, rep: string): string {
  if (!rep) return src;
  if (src === src.toUpperCase() && /[A-Z]/.test(src)) return rep.toUpperCase();
  if (/^[A-Z]/.test(src)) return rep[0].toUpperCase() + rep.slice(1);
  return rep.toLowerCase();
}

export function expandProgramTerms(programs: string[]): string[] {
  const terms = new Set<string>();

  for (const raw of programs) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    terms.add(trimmed);

    // Check trailing legal/noise suffix (longest suffix first)
    const lower = trimmed.toLowerCase();
    for (const suffix of LEGAL_NOISE_SUFFIXES) {
      const re = new RegExp(`(?:[\\s\\-_.]+)${esc(suffix)}$`, "i");
      if (re.test(lower)) {
        const stripped = trimmed.replace(re, "").trim();
        if (stripped.length >= 4) {
          terms.add(stripped);
        }
        break;
      }
    }
  }

  return Array.from(terms).sort((a, b) => b.length - a.length);
}

function buildProgramRegex(term: string): RegExp | null {
  const tokens = term
    .split(/[\s\-_.]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return null;

  const pattern =
    tokens.length === 1
      ? esc(tokens[0])
      : tokens.map(esc).join("[\\s\\-_.]*");

  return new RegExp(`(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`, "gi");
}

function isProtectedLine(text: string, offset: number): boolean {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const lineEndRaw = text.indexOf("\n", offset);
  const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
  const line = text.slice(lineStart, lineEnd);

  if (/^[ \t]*(?:Report|Source)\s*:/i.test(line)) {
    return true;
  }

  // Check if match falls inside a hackerone.com URL on this line
  const relOffset = offset - lineStart;
  const h1UrlRegex = /https?:\/\/(?:[a-z0-9-]+\.)*hackerone\.com[^\s)"'<>]*/gi;
  let m: RegExpExecArray | null;
  while ((m = h1UrlRegex.exec(line)) !== null) {
    if (relOffset >= m.index && relOffset < m.index + m[0].length) {
      return true;
    }
  }

  return false;
}

export function sanitizePrograms(
  text: string,
  programs: string[],
  repBrand: string
): {
  text: string;
  pCount: number;
  mappings: Array<{ original: string; replacement: string }>;
} {
  let pCount = 0;
  const mappings: Array<{ original: string; replacement: string }> = [];
  const terms = expandProgramTerms(programs);
  if (terms.length === 0 || !text) {
    return { text, pCount, mappings };
  }

  const repLower = repBrand.trim().toLowerCase();

  for (const term of terms) {
    const regex = buildProgramRegex(term);
    if (!regex) continue;

    text = text.replace(regex, (match, offset: number) => {
      if (match.toLowerCase() === repLower) return match;
      if (isProtectedLine(text, offset)) return match;
      pCount += 1;
      const replaced = matchCase(match, repBrand);
      mappings.push({ original: match, replacement: replaced });
      return replaced;
    });
  }

  return { text, pCount, mappings };
}

export function findProgramLeftovers(
  sanitizedText: string,
  programs: string[],
  repBrand: string
): { word: string; count: number }[] {
  const terms = expandProgramTerms(programs);
  if (terms.length === 0 || !sanitizedText) return [];

  const repLower = repBrand.trim().toLowerCase();
  const counts = new Map<string, number>();

  for (const term of terms) {
    if (term.toLowerCase() === repLower) continue;
    const regex = buildProgramRegex(term);
    if (!regex) continue;

    let m: RegExpExecArray | null;
    while ((m = regex.exec(sanitizedText)) !== null) {
      if (isProtectedLine(sanitizedText, m.index)) continue;
      const key = m[0].toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count);
}

export function shouldAutoFillProgram(item: RepoReportItem): string | null {
  if (item.kind === "file") return null;

  // Prefer explicit "Program: X" line in body if present
  const bodyMatch = item.body?.match(/^[ \t]*Program\s*:\s*([^\r\n]+)/im);
  const candidate = (bodyMatch ? bodyMatch[1] : item.program || "").trim();
  if (!candidate || candidate.toLowerCase() === "hackerone") {
    return candidate.toLowerCase() === "hackerone" ? "HackerOne" : null;
  }
  return candidate;
}
