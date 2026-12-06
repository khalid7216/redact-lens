const IGNORE_LIST = new Set([
  "x",
  "id",
  "api",
  "auth",
  "access",
  "refresh",
  "token",
  "tokens",
  "session",
  "sid",
  "csrf",
  "xsrf",
  "user",
  "web",
  "app",
  "client",
  "request",
  "content",
  "type",
  "length",
  "host",
  "cookie",
  "accept",
  "origin",
  "referer",
  "cache",
  "control",
  "language",
  "encoding",
  "agent",
  "device",
  "version",
  "key",
  "notice",
  "private",
  "apis",
  "use",
  "uuid",
  "name",
  "status",
  "error",
]);

function splitNameTokens(name: string): string[] {
  // Split on camelCase boundaries first, then on - _ .
  const camelSplit = name.replace(/([a-z0-9])([A-Z])/g, "$1-$2");
  return camelSplit
    .split(/[-_.]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

export function detectShortForms(
  text: string,
  roots: string[],
  alreadyBrands: string[]
): { word: string; count: number }[] {
  if (!text || roots.length === 0) return [];

  const normRoots = roots.map((r) => r.trim().toLowerCase()).filter(Boolean);
  const excludeSet = new Set<string>([
    ...normRoots,
    ...alreadyBrands.map((b) => b.trim().toLowerCase()).filter(Boolean),
  ]);

  const collectedNames: string[] = [];

  // 1. Header names
  const headerRegex = /^[ \t]*([A-Za-z0-9_-]+)[ \t]*:/gm;
  let match: RegExpExecArray | null;
  while ((match = headerRegex.exec(text)) !== null) {
    collectedNames.push(match[1]);
  }

  // 2. Cookie names from Cookie: and Set-Cookie: lines
  const cookieLineRegex = /^[ \t]*(Set-Cookie|Cookie)[ \t]*:[ \t]*([^\r\n]+)/gim;
  while ((match = cookieLineRegex.exec(text)) !== null) {
    const isSetCookie = /^Set-Cookie$/i.test(match[1]);
    const body = match[2];
    if (isSetCookie) {
      const semiIdx = body.indexOf(";");
      const first = semiIdx === -1 ? body : body.slice(0, semiIdx);
      const eqIdx = first.indexOf("=");
      if (eqIdx > 0) {
        collectedNames.push(first.slice(0, eqIdx).trim());
      }
    } else {
      for (const pair of body.split(";")) {
        const eqIdx = pair.indexOf("=");
        if (eqIdx > 0) {
          collectedNames.push(pair.slice(0, eqIdx).trim());
        }
      }
    }
  }

  // 3. JSON keys
  const jsonKeyRegex = /"([A-Za-z0-9_.-]+)"\s*:/g;
  while ((match = jsonKeyRegex.exec(text)) !== null) {
    collectedNames.push(match[1]);
  }

  const counts = new Map<string, number>();

  for (const name of collectedNames) {
    const tokens = splitNameTokens(name);
    for (const token of tokens) {
      if (token.length < 3) continue;
      if (excludeSet.has(token)) continue;
      if (IGNORE_LIST.has(token)) continue;

      const isShortForm = normRoots.some(
        (r) =>
          (r.startsWith(token) &&
            token.length >= 3 &&
            token.length >= r.length * 0.4) ||
          (token.startsWith(r) && r.length >= 4)
      );

      if (isShortForm) {
        counts.set(token, (counts.get(token) || 0) + 1);
      }
    }
  }

  return Array.from(counts.entries())
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
}
