import { describe, it, expect } from "vitest";
import {
  categorize,
  computeFolderExpanded,
  formatCategoryName,
  getJKNavigationTarget,
  groupReports,
  type RepoReportItem,
} from "./category";
import { parseReportLine } from "./repoLoader";

describe("Bug Category Detection & Grouping", () => {
  it('18. categorize({title:"Remote code execution via image upload", tags:[]}) primary -> "RCE"', () => {
    const cats = categorize({
      title: "Remote code execution via image upload",
      tags: [],
    });
    expect(cats[0]).toBe("RCE");
  });

  it('19. categorize({title:"Stored XSS on paypal.com via cache poisoning", tags:[]}) includes XSS and Cache / Request Smuggling, primary -> "XSS"', () => {
    const cats = categorize({
      title: "Stored XSS on paypal.com via cache poisoning",
      tags: [],
    });
    expect(cats).toContain("XSS");
    expect(cats).toContain("Cache / Request Smuggling");
    expect(cats[0]).toBe("XSS");
  });

  it('20. categorize({title:"Some unrelated thing", tags:["rce"]}) from a tops_by_bug_type tag -> "RCE"', () => {
    const knownTags = new Set(["rce", "xss", "sql_injection"]);
    const cats = categorize(
      { title: "Some unrelated thing", tags: ["rce"] },
      knownTags
    );
    expect(cats[0]).toBe("RCE");
  });

  it('21. categorize({title:"Delete anyone\'s content spotlight remotely", tags:[]}) -> "IDOR / Access Control"', () => {
    const cats = categorize({
      title: "Delete anyone's content spotlight remotely",
      tags: [],
    });
    expect(cats[0]).toBe("IDOR / Access Control");
  });

  it('22. categorize({title:"Hello world", tags:[]}) -> "Misc / Other"', () => {
    const cats = categorize({ title: "Hello world", tags: [] });
    expect(cats).toEqual(["Misc / Other"]);
  });

  it("23. Folder grouping helper: showInAllFolders OFF vs ON", () => {
    const items: RepoReportItem[] = [
      {
        number: 101,
        title: "Stored XSS on paypal.com via cache poisoning",
        program: "PayPal",
        list: "Top",
        upvotes: 50,
        tags: [],
        body: "test",
      },
      {
        number: 102,
        title: "Remote code execution via image upload",
        program: "Shopify",
        list: "Top",
        upvotes: 100,
        tags: [],
        body: "test",
      },
    ];

    const singleFolders = groupReports(items, {
      groupBy: "bugType",
      sortBy: "upvotes",
      searchQuery: "",
      showInAllFolders: false,
      overrides: {},
      readIds: new Set(),
    });
    const singleCount101 = singleFolders.reduce(
      (acc, f) => acc + f.items.filter((i) => i.number === 101).length,
      0
    );
    expect(singleCount101).toBe(1);

    const multiFolders = groupReports(items, {
      groupBy: "bugType",
      sortBy: "upvotes",
      searchQuery: "",
      showInAllFolders: true,
      overrides: {},
      readIds: new Set(),
    });
    const multiCount101 = multiFolders.reduce(
      (acc, f) => acc + f.items.filter((i) => i.number === 101).length,
      0
    );
    expect(multiCount101).toBe(2);
  });

  it('24. File name to category name: "xss" -> "XSS", "sql_injection" -> "SQL Injection", "open-redirect" -> "Open Redirect"', () => {
    expect(formatCategoryName("xss")).toBe("XSS");
    expect(formatCategoryName("sql_injection")).toBe("SQL Injection");
    expect(formatCategoryName("open-redirect")).toBe("Open Redirect");
    expect(formatCategoryName("TOPACCOUNTTAKEOVER")).toBe("Account Takeover");
  });

  it('25. parseReportLine on tops_by_program style line without "to <Program>" returns upvotes and program from filename', () => {
    const item = parseReportLine(
      "1. [SQL Injection in agent-manager](https://hackerone.com/reports/962889) - 1,237 upvotes, $500",
      "docs/tops_by_program/TOPACRONIS.md"
    );
    expect(item).not.toBeNull();
    expect(item?.upvotes).toBe(1237);
    expect(item?.bounty).toBe(500);
    expect(item?.program).toBe("Acronis");

    const noBountyItem = parseReportLine(
      "1. [XSS](https://hackerone.com/reports/123) - 10 upvotes",
      "docs/tops_by_program/TOPACRONIS.md"
    );
    expect(noBountyItem?.bounty).toBeNull();
    expect(noBountyItem?.body).not.toContain("$0");
  });

  it('26. categorize({title:"Subdomain Takeover to Authentication bypass", tags:[]}) primary -> "Subdomain Takeover" and does NOT include "Account Takeover"', () => {
    const cats = categorize({
      title: "Subdomain Takeover to Authentication bypass",
      tags: [],
    });
    expect(cats[0]).toBe("Subdomain Takeover");
    expect(cats).not.toContain("Account Takeover");
  });

  it('27. categorize({title:"Account Takeover via Authentication Bypass", tags:[]}) primary -> "Account Takeover"', () => {
    const cats = categorize({
      title: "Account Takeover via Authentication Bypass",
      tags: [],
    });
    expect(cats[0]).toBe("Account Takeover");
  });

  it('28. search "account takeover" matches folder "Account Takeover" and keeps all 3 reports even if titles lack those words', () => {
    const items: RepoReportItem[] = [
      { number: 1, title: "Password reset flaw", program: "P1", list: "L", upvotes: 10, tags: ["account_takeover"], body: "" },
      { number: 2, title: "OAuth token leak", program: "P1", list: "L", upvotes: 20, tags: ["account_takeover"], body: "" },
      { number: 3, title: "Email change bug", program: "P1", list: "L", upvotes: 30, tags: ["account_takeover"], body: "" },
    ];
    const folders = groupReports(items, {
      groupBy: "bugType",
      sortBy: "upvotes",
      searchQuery: "account takeover",
      showInAllFolders: false,
      overrides: {},
      readIds: new Set(),
    });
    expect(folders).toHaveLength(1);
    expect(folders[0].name).toBe("Account Takeover");
    expect(folders[0].nameMatched).toBe(true);
    expect(folders[0].items).toHaveLength(3);
  });

  it('29. search "xss" puts XSS folder first with all its reports, and other folders show only matching reports', () => {
    const items: RepoReportItem[] = [
      { number: 1, title: "DOM bug", program: "P1", list: "L", upvotes: 50, tags: ["xss"], body: "" },
      { number: 2, title: "HTML injection", program: "P1", list: "L", upvotes: 40, tags: ["xss"], body: "" },
      { number: 3, title: "Reflected XSS in login", program: "P2", list: "L", upvotes: 30, tags: ["rce"], body: "" },
      { number: 4, title: "Remote command execution", program: "P2", list: "L", upvotes: 20, tags: ["rce"], body: "" },
    ];
    const folders = groupReports(items, {
      groupBy: "bugType",
      sortBy: "upvotes",
      searchQuery: "xss",
      showInAllFolders: false,
      overrides: {},
      readIds: new Set(),
    });
    expect(folders.map((f) => f.name)).toEqual(["XSS", "RCE"]);
    expect(folders[0].nameMatched).toBe(true);
    expect(folders[0].items).toHaveLength(2);
    expect(folders[1].nameMatched).toBe(false);
    expect(folders[1].items).toHaveLength(1);
    expect(folders[1].items[0].number).toBe(3);
    expect(folders[1].unfilteredTotalCount).toBe(2);
  });

  it('30. folder name matching ignores case, spaces, "-" and "_"', () => {
    const items: RepoReportItem[] = [
      { number: 1, title: "Reset flaw", program: "P1", list: "L", upvotes: 10, tags: ["account_takeover"], body: "" },
    ];
    for (const q of ["account-takeover", "ACCOUNTTAKEOVER", "account_takeover"]) {
      const folders = groupReports(items, {
        groupBy: "bugType",
        sortBy: "upvotes",
        searchQuery: q,
        showInAllFolders: false,
        overrides: {},
        readIds: new Set(),
      });
      expect(folders).toHaveLength(1);
      expect(folders[0].nameMatched).toBe(true);
    }
  });

  it("31. toggling folder during search overrides search state, and clearing search restores saved state", () => {
    const savedOpenMap = { "Account Takeover": false, XSS: true };
    // During search with 1 name-matched folder, default is expanded
    expect(
      computeFolderExpanded({
        folderName: "Account Takeover",
        nameMatched: true,
        nameMatchedCount: 1,
        isSearching: true,
        savedOpenMap,
        searchOverrideMap: {},
      })
    ).toBe(true);

    // User clicks to collapse it during search
    expect(
      computeFolderExpanded({
        folderName: "Account Takeover",
        nameMatched: true,
        nameMatchedCount: 1,
        isSearching: true,
        savedOpenMap,
        searchOverrideMap: { "Account Takeover": false },
      })
    ).toBe(false);

    // Clearing search restores savedOpenMap
    expect(
      computeFolderExpanded({
        folderName: "Account Takeover",
        nameMatched: true,
        nameMatchedCount: 0,
        isSearching: false,
        savedOpenMap,
        searchOverrideMap: {},
      })
    ).toBe(false);
  });

  it("39. with no saved state, computeFolderExpanded returns false for every folder", () => {
    for (const folderName of ["RCE", "XSS", "SQL Injection", "Misc / Other"]) {
      expect(
        computeFolderExpanded({
          folderName,
          nameMatched: false,
          nameMatchedCount: 0,
          isSearching: false,
          savedOpenMap: {},
          searchOverrideMap: {},
        })
      ).toBe(false);
    }
  });

  it('40. after user opens "XSS", reload restores only XSS as open', () => {
    const savedOpenMap = { XSS: true };
    expect(
      computeFolderExpanded({
        folderName: "XSS",
        nameMatched: false,
        nameMatchedCount: 0,
        isSearching: false,
        savedOpenMap,
        searchOverrideMap: {},
      })
    ).toBe(true);
    expect(
      computeFolderExpanded({
        folderName: "RCE",
        nameMatched: false,
        nameMatchedCount: 0,
        isSearching: false,
        savedOpenMap,
        searchOverrideMap: {},
      })
    ).toBe(false);
  });

  it("41. clearing a search restores the saved state (all collapsed by default)", () => {
    // While searching, single name-matched folder auto-expands
    expect(
      computeFolderExpanded({
        folderName: "XSS",
        nameMatched: true,
        nameMatchedCount: 1,
        isSearching: true,
        savedOpenMap: {},
        searchOverrideMap: {},
      })
    ).toBe(true);

    // Clearing search returns to empty savedOpenMap -> collapsed
    expect(
      computeFolderExpanded({
        folderName: "XSS",
        nameMatched: false,
        nameMatchedCount: 0,
        isSearching: false,
        savedOpenMap: {},
        searchOverrideMap: {},
      })
    ).toBe(false);
  });

  it("42. J/K moving into a collapsed folder expands only that folder", () => {
    const items: RepoReportItem[] = [
      { number: 1, title: "RCE bug", program: "P1", list: "L", upvotes: 50, tags: ["rce"], body: "" },
      { number: 2, title: "XSS bug", program: "P1", list: "L", upvotes: 40, tags: ["xss"], body: "" },
    ];
    const folders = groupReports(items, {
      groupBy: "bugType",
      sortBy: "upvotes",
      searchQuery: "",
      showInAllFolders: false,
      overrides: {},
      readIds: new Set(),
    });

    // Both folders collapsed; pressing J selects first item in RCE and marks only RCE to expand
    const first = getJKNavigationTarget({
      folders,
      selectedKey: null,
      direction: "next",
      isSearching: false,
      savedOpenMap: {},
      searchOverrideMap: {},
    });
    expect(first?.folderName).toBe("RCE");
    expect(first?.shouldExpandFolder).toBe(true);

    // Now RCE is open, XSS is still collapsed; pressing J moves into XSS and expands only XSS
    const second = getJKNavigationTarget({
      folders,
      selectedKey: first!.key,
      direction: "next",
      isSearching: false,
      savedOpenMap: { RCE: true },
      searchOverrideMap: {},
    });
    expect(second?.folderName).toBe("XSS");
    expect(second?.shouldExpandFolder).toBe(true);
  });
});
