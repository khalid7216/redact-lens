import { deriveRoots } from "./autoBrand";
import { sanitizePrograms } from "./program";

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function domainRegex(d: string): RegExp {
  const dotted = d.split(".").map(esc).join("(?:\\\\?\\.|%2e)");
  return new RegExp(dotted, "gi");
}

function brandRegex(b: string, fuzzySeparators: boolean): RegExp {
  if (fuzzySeparators && b.length >= 5) {
    const fuzzy = b.split("").map(esc).join("[-_. ]?");
    return new RegExp(fuzzy, "gi");
  }
  return new RegExp(esc(b), "gi");
}

function matchCase(src: string, rep: string): string {
  if (!rep) return src;
  if (src === src.toUpperCase() && /[A-Z]/.test(src)) return rep.toUpperCase();
  if (/^[A-Z]/.test(src)) return rep[0].toUpperCase() + rep.slice(1);
  return rep.toLowerCase();
}

function randomChar(charset: string): string {
  return charset[Math.floor(Math.random() * charset.length)];
}

function randomSameCharset(val: string): string {
  if (!val) return val;

  // Digits
  if (/^\d+$/.test(val)) {
    let out = "";
    for (let i = 0; i < val.length; i++) {
      out += randomChar("0123456789");
    }
    return out;
  }

  // Lowercase hex
  if (/^[0-9a-f]+$/.test(val)) {
    let out = "";
    for (let i = 0; i < val.length; i++) {
      out += randomChar("0123456789abcdef");
    }
    return out;
  }

  // Uppercase hex
  if (/^[0-9A-F]+$/.test(val)) {
    let out = "";
    for (let i = 0; i < val.length; i++) {
      out += randomChar("0123456789ABCDEF");
    }
    return out;
  }

  // Base64 / Base64url (preserve padding '=' and '-'/'_'/'+'/'/')
  const b64Chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (ch === "=" || ch === "-" || ch === "_" || ch === "+" || ch === "/") {
      out += ch;
    } else if (/[A-Za-z0-9]/.test(ch)) {
      out += randomChar(b64Chars);
    } else {
      out += ch;
    }
  }
  return out;
}

function randomizeCookieValues(text: string): string {
  const map = new Map<string, string>();
  const getRandom = (val: string): string => {
    const existing = map.get(val);
    if (existing !== undefined) return existing;
    const next = randomSameCharset(val);
    map.set(val, next);
    return next;
  };

  return text.replace(
    /^([ \t]*(?:Set-Cookie|Cookie)\s*:[ \t]*)([^\r\n]+)/gim,
    (_full, prefix: string, body: string) => {
      const isSetCookie = /^[ \t]*Set-Cookie/i.test(prefix);

      if (isSetCookie) {
        const semiIdx = body.indexOf(";");
        const firstPart = semiIdx === -1 ? body : body.slice(0, semiIdx);
        const rest = semiIdx === -1 ? "" : body.slice(semiIdx);
        const eqIdx = firstPart.indexOf("=");
        if (eqIdx === -1) return prefix + body;

        const namePart = firstPart.slice(0, eqIdx + 1);
        const val = firstPart.slice(eqIdx + 1);
        if (!val) return prefix + body;
        return `${prefix}${namePart}${getRandom(val)}${rest}`;
      }

      const parts = body.split(/(;[ \t]*)/);
      const updated = parts.map((seg, idx) => {
        if (idx % 2 === 1) return seg;
        const eqIdx = seg.indexOf("=");
        if (eqIdx === -1) return seg;
        const namePart = seg.slice(0, eqIdx + 1);
        const val = seg.slice(eqIdx + 1);
        if (!val) return seg;
        return `${namePart}${getRandom(val)}`;
      });

      return prefix + updated.join("");
    }
  );
}

export function sanitize(
  text: string,
  domains: string[],
  brands: string[],
  repDomain: string,
  repBrand: string,
  randomizeCookies = false,
  fuzzySeparators = true,
  programs: string[] = []
): {
  text: string;
  dCount: number;
  bCount: number;
  pCount: number;
} {
  let dCount = 0;
  let bCount = 0;
  let pCount = 0;

  const cleanDomains = domains.map((d) => d.trim()).filter(Boolean);
  const cleanBrands = brands.map((b) => b.trim()).filter(Boolean);
  const cleanPrograms = programs.map((p) => p.trim()).filter(Boolean);
  const allBrands = deriveRoots(cleanDomains, cleanBrands);

  [...cleanDomains]
    .sort((a, b) => b.length - a.length)
    .forEach((d) => {
      text = text.replace(domainRegex(d), () => {
        dCount++;
        return repDomain;
      });
    });

  if (cleanPrograms.length > 0) {
    const progRes = sanitizePrograms(text, cleanPrograms, repBrand);
    text = progRes.text;
    pCount = progRes.pCount;
  }

  [...allBrands]
    .sort((a, b) => b.length - a.length)
    .forEach((b) => {
      text = text.replace(brandRegex(b, fuzzySeparators), (m) => {
        bCount++;
        return matchCase(m, repBrand);
      });
    });

  if (randomizeCookies) {
    text = randomizeCookieValues(text);
  }

  return { text, dCount, bCount, pCount };
}
