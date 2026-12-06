import { describe, it, expect } from "vitest";
import { parseRepoUrl } from "./repoLoader";

describe("parseRepoUrl", () => {
  it("parses blob URL with branch and file path", () => {
    expect(
      parseRepoUrl(
        "https://github.com/reddelexc/hackerone-reports/blob/master/docs/tops_100/TOP100PAID.md"
      )
    ).toEqual({
      owner: "reddelexc",
      repo: "hackerone-reports",
      branch: "master",
    });
  });

  it("parses full URL, trailing slash, tree URL, without https, and short form", () => {
    expect(parseRepoUrl("https://github.com/reddelexc/hackerone-reports")).toEqual({
      owner: "reddelexc",
      repo: "hackerone-reports",
    });
    expect(parseRepoUrl("https://github.com/reddelexc/hackerone-reports/")).toEqual({
      owner: "reddelexc",
      repo: "hackerone-reports",
    });
    expect(parseRepoUrl("https://github.com/reddelexc/hackerone-reports/tree/main/docs")).toEqual({
      owner: "reddelexc",
      repo: "hackerone-reports",
      branch: "main",
    });
    expect(parseRepoUrl("github.com/reddelexc/hackerone-reports")).toEqual({
      owner: "reddelexc",
      repo: "hackerone-reports",
    });
    expect(parseRepoUrl("reddelexc/hackerone-reports")).toEqual({
      owner: "reddelexc",
      repo: "hackerone-reports",
    });
  });
});
