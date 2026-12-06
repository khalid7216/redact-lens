const TWO_PART_SUFFIXES = new Set([
  "co.uk",
  "com.au",
  "org.uk",
  "co.in",
  "com.pk",
]);

function extractRegistrableLabel(rawDomain: string): string {
  const clean = rawDomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^\*\./, "");

  if (!clean) return "";
  const parts = clean.split(".").filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];

  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (parts.length >= 3 && TWO_PART_SUFFIXES.has(lastTwo)) {
    return parts[parts.length - 3];
  }
  return parts[parts.length - 2];
}

export function deriveRoots(domains: string[], brands: string[]): string[] {
  const roots = new Set<string>();

  for (const rawDomain of domains) {
    const label = extractRegistrableLabel(rawDomain);
    if (!label) continue;

    roots.add(label);

    const noSep = label.replace(/[-_.]+/g, "");
    if (noSep) {
      roots.add(noSep);
    }

    for (const part of label.split("-")) {
      if (part.length >= 4) {
        roots.add(part);
      }
    }
  }

  for (const rawBrand of brands) {
    const b = rawBrand.trim().toLowerCase();
    if (b) {
      roots.add(b);
    }
  }

  return Array.from(roots);
}
