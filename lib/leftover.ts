function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findLeftovers(
  sanitizedText: string,
  roots: string[],
  shortForms: string[],
  repDomain = "example.com",
  repBrand = "example"
): { word: string; count: number }[] {
  if (!sanitizedText) return [];

  const ignoreSet = new Set<string>([
    repDomain.trim().toLowerCase(),
    repBrand.trim().toLowerCase(),
  ]);
  // Also ignore registrable label of repDomain (e.g. "example")
  const repDomainLabel = repDomain.trim().toLowerCase().split(".")[0];
  if (repDomainLabel) ignoreSet.add(repDomainLabel);

  const candidates = new Set<string>();

  for (const rawRoot of roots) {
    const root = rawRoot.trim().toLowerCase();
    if (!root) continue;

    candidates.add(root);

    // Prefixes of length >= 4
    const noSep = root.replace(/[-_. ]+/g, "");
    for (const base of [root, noSep]) {
      if (!base) continue;
      candidates.add(base);
      if (base.length >= 4) {
        for (let len = 4; len <= base.length; len++) {
          candidates.add(base.slice(0, len));
        }
      }
    }

    // Variants with separators added/swapped
    if (/[-_. ]/.test(root)) {
      candidates.add(root.replace(/[-_. ]+/g, "-"));
      candidates.add(root.replace(/[-_. ]+/g, "_"));
      candidates.add(root.replace(/[-_. ]+/g, " "));
      candidates.add(root.replace(/[-_. ]+/g, "."));
    }
  }

  for (const sf of shortForms) {
    const clean = sf.trim().toLowerCase();
    if (clean) candidates.add(clean);
  }

  const filtered = Array.from(candidates)
    .filter((c) => c.length >= 3 && !ignoreSet.has(c))
    .sort((a, b) => b.length - a.length);

  if (filtered.length === 0) return [];

  const regex = new RegExp(
    `(${filtered.map(esc).join("|")})`,
    "gi"
  );

  const counts = new Map<string, number>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sanitizedText)) !== null) {
    const word = match[1].toLowerCase();
    counts.set(word, (counts.get(word) || 0) + 1);
  }

  return Array.from(counts.entries())
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count);
}
