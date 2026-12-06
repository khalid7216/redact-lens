import { describe, it, expect } from "vitest";
import { parseRepoUrl, parseRepoUrlDetailed } from "./parseRepoUrl";
import { loadUniversalRepo } from "./universalLoader";
import { categorize, groupReports } from "./category";

function makeMockFetch(routes: Record<string, { status?: number; json?: unknown; text?: string }>) {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const hit = routes[url];
    if (!hit) {
      return new Response("Not Found", { status: 404 });
    }
    const status = hit.status ?? 200;
    if (hit.json !== undefined) {
      return new Response(JSON.stringify(hit.json), {
        status,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(hit.text ?? "", { status });
  }) as typeof fetch;
}

describe("Universal Repo Loader", () => {
  it("1. parseRepoUrl & parseRepoUrlDetailed handle all GitHub URL forms", () => {
    expect(parseRepoUrl("https://github.com/o/r/?tab=readme#top")).toEqual({
      owner: "o",
      repo: "r",
    });
    expect(parseRepoUrl("https://github.com/o/r.git")).toEqual({
      owner: "o",
      repo: "r",
    });
    expect(parseRepoUrl("github.com/o/r")).toEqual({ owner: "o", repo: "r" });
    expect(parseRepoUrl("www.github.com/o/r")).toEqual({ owner: "o", repo: "r" });
    expect(parseRepoUrl("o/r")).toEqual({ owner: "o", repo: "r" });

    expect(parseRepoUrlDetailed("https://github.com/h0tak88r/Sec-88/tree/main/write-ups")).toEqual({
      owner: "h0tak88r",
      repo: "Sec-88",
      branch: "main",
      mode: "tree",
      scopePath: "write-ups",
      restSegments: ["write-ups"],
    });

    expect(
      parseRepoUrlDetailed(
        "https://github.com/o/r/blob/main/docs/web/xss-note.md"
      )
    ).toEqual({
      owner: "o",
      repo: "r",
      branch: "main",
      mode: "blob",
      scopePath: "docs/web",
      autoOpenFile: "docs/web/xss-note.md",
      restSegments: ["docs", "web", "xss-note.md"],
    });
  });

  it("2. mock tree with only .md files in write-ups/, web-appsec/ and root README returns file items, mode 'files', grouped by folder", async () => {
    const fetchImpl = makeMockFetch({
      "https://api.github.com/repos/o/r": { json: { default_branch: "main" } },
      "https://api.github.com/repos/o/r/git/trees/main?recursive=1": {
        json: {
          truncated: false,
          tree: [
            { path: "README.md", type: "blob", size: 50 },
            { path: "write-ups/ssrf-bypass.md", type: "blob", size: 100 },
            { path: "web-appsec/xss-dom.md", type: "blob", size: 120 },
          ],
        },
      },
      "https://raw.githubusercontent.com/o/r/main/README.md": {
        text: "# My Notes\nJust prose here.",
      },
    });

    const res = await loadUniversalRepo("o/r", { fetchImpl });
    expect(res.mode).toBe("files");
    expect(res.items).toHaveLength(2);
    expect(res.items.every((i) => i.kind === "file")).toBe(true);

    const folders = groupReports(res.items, {
      groupBy: "folder",
      sortBy: "title",
      searchQuery: "",
      showInAllFolders: false,
      overrides: {},
      readIds: new Set(),
    });
    expect(folders.map((f) => f.name).sort()).toEqual(["web-appsec", "write-ups"]);
  });

  it("3. mock README with 12 hackerone report lines parses h1 items", async () => {
    const lines = Array.from(
      { length: 12 },
      (_, i) =>
        `${i + 1}. [Report ${i + 1}](https://hackerone.com/reports/${1000 + i}) to PayPal - ${10 + i} upvotes, $100`
    ).join("\n");

    const fetchImpl = makeMockFetch({
      "https://api.github.com/repos/o/h1": { json: { default_branch: "master" } },
      "https://api.github.com/repos/o/h1/git/trees/master?recursive=1": {
        json: {
          tree: [{ path: "README.md", type: "blob", size: lines.length }],
        },
      },
      "https://raw.githubusercontent.com/o/h1/master/README.md": { text: lines },
    });

    const res = await loadUniversalRepo("o/h1", { fetchImpl });
    expect(res.mode).toBe("h1");
    expect(res.counts.h1).toBe(12);
    expect(res.items[0].kind).toBe("h1");
  });

  it("4. mock README with 10 medium.com / bugcrowd links creates kind 'link' items with program = host", async () => {
    const lines = Array.from({ length: 10 }, (_, i) =>
      i % 2 === 0
        ? `- [Writeup ${i}](https://medium.com/sec/post-${i})`
        : `- [Report ${i}](https://www.bugcrowd.com/disclosures/${i})`
    ).join("\n");

    const fetchImpl = makeMockFetch({
      "https://api.github.com/repos/o/links": { json: { default_branch: "main" } },
      "https://api.github.com/repos/o/links/git/trees/main?recursive=1": {
        json: { tree: [{ path: "README.md", type: "blob", size: lines.length }] },
      },
      "https://raw.githubusercontent.com/o/links/main/README.md": { text: lines },
    });

    const res = await loadUniversalRepo("o/links", { fetchImpl });
    expect(res.mode).toBe("links");
    expect(res.counts.links).toBe(10);
    expect(res.items[0].kind).toBe("link");
    expect(res.items[0].program).toBe("medium.com");
    expect(res.items[1].program).toBe("bugcrowd.com");
  });

  it("5. README with only 3 links (prose) creates no link items", async () => {
    const prose = [
      "Check [this](https://medium.com/a), [that](https://medium.com/b),",
      "and [other](https://bugcrowd.com/c) for info.",
    ].join("\n");

    const fetchImpl = makeMockFetch({
      "https://api.github.com/repos/o/prose": { json: { default_branch: "main" } },
      "https://api.github.com/repos/o/prose/git/trees/main?recursive=1": {
        json: {
          tree: [
            { path: "README.md", type: "blob", size: prose.length },
            { path: "notes/rce.md", type: "blob", size: 50 },
          ],
        },
      },
      "https://raw.githubusercontent.com/o/prose/main/README.md": { text: prose },
    });

    const res = await loadUniversalRepo("o/prose", { fetchImpl });
    expect(res.counts.links).toBe(0);
    expect(res.counts.files).toBe(1);
    expect(res.mode).toBe("files");
  });

  it("6. mixed repo (README with 10 links + folder of md files) returns both kinds with no duplicates", async () => {
    const links = Array.from(
      { length: 10 },
      (_, i) => `- [Post ${i}](https://medium.com/p/${i})`
    ).join("\n");

    const fetchImpl = makeMockFetch({
      "https://api.github.com/repos/o/mix": { json: { default_branch: "main" } },
      "https://api.github.com/repos/o/mix/git/trees/main?recursive=1": {
        json: {
          tree: [
            { path: "README.md", type: "blob", size: links.length },
            { path: "write-ups/sqli.md", type: "blob", size: 80 },
          ],
        },
      },
      "https://raw.githubusercontent.com/o/mix/main/README.md": { text: links },
    });

    const res = await loadUniversalRepo("o/mix", { fetchImpl });
    expect(res.mode).toBe("mixed");
    expect(res.counts.links).toBe(10);
    expect(res.counts.files).toBe(1);
    expect(res.items).toHaveLength(11);
  });

  it("7. truncated tree sets truncated flag and still returns items", async () => {
    const fetchImpl = makeMockFetch({
      "https://api.github.com/repos/o/big": { json: { default_branch: "main" } },
      "https://api.github.com/repos/o/big/git/trees/main?recursive=1": {
        json: {
          truncated: true,
          tree: [{ path: "write-ups/idor.md", type: "blob", size: 100 }],
        },
      },
    });

    const res = await loadUniversalRepo("o/big", { fetchImpl });
    expect(res.truncated).toBe(true);
    expect(res.items).toHaveLength(1);
  });

  it("8. subfolder scope tree/main/write-ups returns only files under write-ups/", async () => {
    const fetchImpl = makeMockFetch({
      "https://api.github.com/repos/o/sub/git/trees/main?recursive=1": {
        json: {
          tree: [
            { path: "write-ups/xss.md", type: "blob", size: 100 },
            { path: "other/rce.md", type: "blob", size: 100 },
          ],
        },
      },
    });

    const res = await loadUniversalRepo("https://github.com/o/sub/tree/main/write-ups", {
      fetchImpl,
    });
    expect(res.items).toHaveLength(1);
    expect(res.items[0].path).toBe("write-ups/xss.md");
    expect(res.displayTitle).toBe("o/sub / write-ups");
  });

  it("9. categorize() handles file item titles for Account Takeover and Subdomain Takeover", () => {
    expect(
      categorize({
        title: "0-click-account-takeover-via-insecure-password-reset-feature",
        tags: [],
      })
    ).toContain("Account Takeover");

    expect(
      categorize({
        title: "exploring-subdomains-from-enumeration-to-takeover-victory",
        tags: [],
      })[0]
    ).toBe("Subdomain Takeover");
  });

  it("10. default branch is read from API ('main' for Sec-88 mock), never hardcoded", async () => {
    const fetchImpl = makeMockFetch({
      "https://api.github.com/repos/h0tak88r/Sec-88": {
        json: { default_branch: "main" },
      },
      "https://api.github.com/repos/h0tak88r/Sec-88/git/trees/main?recursive=1": {
        json: {
          tree: [{ path: "write-ups/test.md", type: "blob", size: 50 }],
        },
      },
    });

    const res = await loadUniversalRepo("https://github.com/h0tak88r/Sec-88", {
      fetchImpl,
    });
    expect(res.parsed.branch).toBe("main");
    expect(res.items).toHaveLength(1);
  });
});
