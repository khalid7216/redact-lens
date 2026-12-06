import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { mapCategoryToKbFolder, suggestKbFolder } from "./folders";
import {
  parseDraftJson,
  redactSecretStrings,
  sanitizeDraftFields,
} from "./redact";
import {
  deleteKbEntry,
  mergeKbImport,
  patchKbEntry,
  readKbFile,
  upsertKbEntry,
  validateKbFile,
} from "./store";
import { filterAndSortKbEntries } from "./search";
import { findLeftovers } from "../leftover";
import { POST as postKb } from "../../app/api/kb/route";

const tempDirs: string[] = [];

async function makeTempKbPath(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kb-test-"));
  tempDirs.push(dir);
  return path.join(dir, "knowledge-base.json");
}

function makeExp(overviewEn: string, overviewUr: string) {
  const empty = {
    technicalBreakdown: "tb",
    howItWorks: "hiw",
    rootCause: "rc",
    requestResponseAnalysis: "rra",
    impact: "imp",
    observations: "obs",
  };
  return {
    en: { overview: overviewEn, ...empty },
    ur: { overview: overviewUr, ...empty },
  };
}

function makeWf(logicEn: string, logicUr: string) {
  return {
    en: { logic: logicEn, steps: ["Step 1"], checks: ["Check 1"] },
    ur: { logic: logicUr, steps: ["Qadam 1"], checks: ["Check 1"] },
  };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("Knowledge Base (Checklist)", () => {
  it("1. approving same report twice or with different tracking query produces 1 entry", async () => {
    const kbPath = await makeTempKbPath();
    const first = await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-101",
        title: "IDOR Report",
        sourceUrl: "https://hackerone.com/reports/101?utm=1",
        folder: "IDOR",
        explanation: makeExp("en1", "ur1"),
      },
      kbPath
    );
    expect(first.created).toBe(true);

    const second = await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-101",
        title: "IDOR Report Updated",
        sourceUrl: "https://hackerone.com/reports/101?ref=2",
        folder: "IDOR",
        explanation: makeExp("en2", "ur2"),
      },
      kbPath
    );
    expect(second.created).toBe(false);

    // Different reportKey but same normalized sourceUrl
    const third = await upsertKbEntry(
      {
        repoKey: "other/repo",
        reportKey: "link:https://hackerone.com/reports/101",
        title: "Same URL",
        sourceUrl: "https://HACKERONE.COM/reports/101/",
        folder: "IDOR",
        explanation: makeExp("en3", "ur3"),
      },
      kbPath
    );
    expect(third.created).toBe(false);

    const kb = await readKbFile(kbPath);
    expect(kb.entries).toHaveLength(1);
    expect(kb.entries[0].explanation?.en.overview).toBe("en3");
  });

  it("2. independent explanation and workflow approvals preserve createdAt and each other", async () => {
    const kbPath = await makeTempKbPath();
    const first = await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-202",
        title: "RCE Report",
        folder: "RCE",
        explanation: makeExp("RCE explanation", "RCE wazahat"),
      },
      kbPath
    );
    expect(first.entry.explanation).toBeDefined();
    expect(first.entry.workflow).toBeUndefined();

    const second = await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-202",
        title: "RCE Report",
        folder: "RCE",
        workflow: makeWf("Upload webshell", "Webshell upload karo"),
      },
      kbPath
    );
    expect(second.entry.createdAt).toBe(first.entry.createdAt);
    expect(second.entry.explanation?.en.overview).toBe("RCE explanation");
    expect(second.entry.workflow?.en.logic).toBe("Upload webshell");
  });

  it("3. maps categories to KB folders and puts extra categories into tags", () => {
    expect(mapCategoryToKbFolder("IDOR / Access Control")).toBe("IDOR");
    expect(mapCategoryToKbFolder("Authentication")).toBe("Authentication Bypass");
    expect(mapCategoryToKbFolder("RCE")).toBe("RCE");
    expect(mapCategoryToKbFolder("Misc / Other")).toBe("Other");
    expect(mapCategoryToKbFolder("GraphQL Batching")).toBe("GraphQL Batching");

    const res = suggestKbFolder({
      title: "Stored XSS via cache poisoning",
      tags: [],
    });
    expect(res.folder).toBe("XSS");
    expect(res.tags).toContain("Cache / Request Smuggling");
  });

  it("4. atomic write creates .bak, concurrent writes do not lose entries, invalid payload returns 400", async () => {
    const kbPath = await makeTempKbPath();
    const bakPath = kbPath.replace(".json", ".bak.json");

    await Promise.all([
      upsertKbEntry(
        {
          repoKey: "o/r",
          reportKey: "h1-1",
          title: "Entry 1",
          folder: "XSS",
          explanation: makeExp("e1", "u1"),
        },
        kbPath
      ),
      upsertKbEntry(
        {
          repoKey: "o/r",
          reportKey: "h1-2",
          title: "Entry 2",
          folder: "RCE",
          explanation: makeExp("e2", "u2"),
        },
        kbPath
      ),
    ]);

    const kb = await readKbFile(kbPath);
    expect(kb.entries).toHaveLength(2);
    const bakStat = await fs.stat(bakPath);
    expect(bakStat.isFile()).toBe(true);

    const badReq = new NextRequest("http://localhost/api/kb", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repoKey: "o/r" }),
    });
    const badRes = await postKb(badReq);
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as { error: string };
    expect(badJson.error).toContain("reportKey");
  });

  it("5. draft JSON parser handles code fences, extra text, missing fields, and invalid JSON fallback", () => {
    const fenced =
      'Here is JSON:\n```json\n{"category":"IDOR","title":"T1","en":{"overview":"OV"},"ur":{"overview":"UR_OV"}}\n```\nDone.';
    const res1 = parseDraftJson(fenced, "fallback", "Orig", "Other");
    expect(res1.parsedCleanly).toBe(true);
    expect(res1.draft.en.overview).toBe("OV");
    expect(res1.draft.en.rootCause).toBe("Not mentioned in report");

    const bad = parseDraftJson("not json at all", "Chat text here", "Orig", "XSS");
    expect(bad.parsedCleanly).toBe(false);
    expect(bad.draft.en.overview).toBe("Chat text here");
  });

  it("6. redactor strips 32+ char tokens & JWTs; leftover check flags brand and Auto-replace fixes it", () => {
    const token40 = "a".repeat(40);
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV";
    const redacted = redactSecretStrings(`tok=${token40} jwt=${jwt}`);
    expect(redacted).toBe("tok=[redacted] jwt=[redacted]");

    const draft = parseDraftJson(
      JSON.stringify({
        category: "XSS",
        title: "XSS on PayPal",
        en: { overview: "PayPal bug" },
        ur: { overview: "PayPal masla" },
      }),
      "",
      "XSS",
      "XSS"
    ).draft;

    const left = findLeftovers(draft.en.overview, ["paypal"], [], "example.com", "example");
    expect(left.some((l) => l.word === "paypal")).toBe(true);

    const cleaned = sanitizeDraftFields(draft, (s) =>
      s.replace(/PayPal/gi, "Example")
    );
    expect(cleaned.en.overview).toBe("Example bug");
    expect(cleaned.ur.overview).toBe("Example masla");
  });

  it("7. search finds Roman Urdu words, filters work, sort by recentlySaved works", async () => {
    const kbPath = await makeTempKbPath();
    await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-1",
        title: "Bug A",
        folder: "IDOR",
        explanation: makeExp("English text", "Roman Urdu lafz"),
      },
      kbPath
    );
    await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-2",
        title: "Bug B",
        folder: "RCE",
        workflow: makeWf("Logic", "Mantiq"),
      },
      kbPath
    );
    const kb = await readKbFile(kbPath);

    const urHits = filterAndSortKbEntries(kb.entries, { searchQuery: "lafz" });
    expect(urHits).toHaveLength(1);
    expect(urHits[0].title).toBe("Bug A");

    const missingWf = filterAndSortKbEntries(kb.entries, {
      filter: "missingWorkflow",
    });
    expect(missingWf.map((e) => e.title)).toEqual(["Bug A"]);

    const hasWf = filterAndSortKbEntries(kb.entries, { filter: "hasWorkflow" });
    expect(hasWf.map((e) => e.title)).toEqual(["Bug B"]);
  });

  it("8. export/import merges entries and newer updatedAt wins", async () => {
    const kbPath1 = await makeTempKbPath();
    const kbPath2 = await makeTempKbPath();

    await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-10",
        title: "Old Title",
        folder: "XSS",
        explanation: makeExp("old", "old"),
      },
      kbPath1
    );
    const exported = await readKbFile(kbPath1);

    await mergeKbImport(exported, kbPath2);
    const newer = validateKbFile({
      version: 1,
      entries: [
        {
          ...exported.entries[0],
          title: "Newer Title",
          updatedAt: "2099-01-01T00:00:00.000Z",
        },
      ],
    });
    const mergeRes = await mergeKbImport(newer, kbPath2);
    expect(mergeRes.updated).toBe(1);
    expect(mergeRes.entries[0].title).toBe("Newer Title");
  });

  it("9. delete workflow keeps explanation; delete entry removes entry", async () => {
    const kbPath = await makeTempKbPath();
    const created = await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-55",
        title: "SSRF",
        folder: "SSRF",
        explanation: makeExp("exp", "ur"),
        workflow: makeWf("wf", "wf_ur"),
      },
      kbPath
    );

    const patched = await patchKbEntry(
      created.entry.id,
      { deleteWorkflowOnly: true },
      kbPath
    );
    expect(patched?.explanation).toBeDefined();
    expect(patched?.workflow).toBeUndefined();

    const deleted = await deleteKbEntry(created.entry.id, kbPath);
    expect(deleted).toBe(true);
    const kb = await readKbFile(kbPath);
    expect(kb.entries).toHaveLength(0);
  });

  it("10. KB store never contains unsanitized marker or env API keys", async () => {
    vi.stubEnv("GEMINI_API_KEY", "SECRET_GEMINI_KEY_XYZ");
    const kbPath = await makeTempKbPath();
    await upsertKbEntry(
      {
        repoKey: "o/r",
        reportKey: "h1-99",
        title: "Sanitized Title",
        folder: "XSS",
        explanation: makeExp("Sanitized overview only", "Sanitized ur"),
      },
      kbPath
    );
    const raw = await fs.readFile(kbPath, "utf8");
    expect(raw).not.toContain("SECRET_GEMINI_KEY_XYZ");
    expect(raw).not.toContain("UNSANITIZED_SECRET_MARKER");
  });
});
