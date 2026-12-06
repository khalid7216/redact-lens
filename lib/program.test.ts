import { describe, it, expect } from "vitest";
import { sanitize } from "./sanitize";
import { expandProgramTerms, shouldAutoFillProgram } from "./program";
import type { RepoReportItem } from "./category";

describe("Program Name Sanitization & Auto-Fill", () => {
  it('1. "Program: Grab Holdings" with program "Grab Holdings" -> "Program: Example"', () => {
    const res = sanitize(
      "Program: Grab Holdings",
      [],
      [],
      "example.com",
      "example",
      false,
      true,
      ["Grab Holdings"]
    );
    expect(res.text).toBe("Program: Example");
    expect(res.pCount).toBe(1);
  });

  it('2. "grab-holdings bug bounty", "GrabHoldings", and "GRAB" (alias stripped) preserve case style', () => {
    const res = sanitize(
      "grab-holdings bug bounty and GrabHoldings and GRAB",
      [],
      [],
      "example.com",
      "example",
      false,
      true,
      ["Grab Holdings"]
    );
    expect(res.text).toBe("example bug bounty and Example and EXAMPLE");
  });

  it('3. "Mail.ru Group" matches "mail-ru-group" and "Mail ru Group"', () => {
    const res = sanitize(
      "mail-ru-group and Mail ru Group and MailRuGroup",
      [],
      [],
      "example.com",
      "example",
      false,
      true,
      ["Mail.ru Group"]
    );
    expect(res.text).toBe("example and Example and Example");
  });

  it('4. Report URL line is untouched when program is "HackerOne"; "Program: HackerOne" -> "Program: Example"', () => {
    const input =
      "Report: https://hackerone.com/reports/123\nSource: docs/TOP.md\nProgram: HackerOne";
    const res = sanitize(
      input,
      [],
      [],
      "example.com",
      "example",
      false,
      true,
      ["HackerOne"]
    );
    expect(res.text).toBe(
      "Report: https://hackerone.com/reports/123\nSource: docs/TOP.md\nProgram: Example"
    );
  });

  it('5. alias shorter than 4 chars is not added ("Go Inc" does not create alias "Go")', () => {
    expect(expandProgramTerms(["Go Inc"])).toEqual(["Go Inc"]);
    const res = sanitize(
      "Go to Go Inc now",
      [],
      [],
      "example.com",
      "example",
      false,
      true,
      ["Go Inc"]
    );
    expect(res.text).toBe("Go to Example now");
  });

  it("6. running sanitize twice gives the same output (idempotent)", () => {
    const first = sanitize(
      "Program: Grab Holdings\ngrab-holdings and GRAB",
      [],
      [],
      "example.com",
      "example",
      false,
      true,
      ["Grab Holdings"]
    );
    const second = sanitize(
      first.text,
      [],
      [],
      "example.com",
      "example",
      false,
      true,
      ["Grab Holdings"]
    );
    expect(second.text).toBe(first.text);
  });

  it("7. auto-fill sets field from item.program for h1 report item, but not for folder-named file item", () => {
    const h1Item: RepoReportItem = {
      kind: "h1",
      number: 123,
      title: "XSS",
      program: "Grab Holdings",
      list: "TOP",
      upvotes: 10,
      tags: [],
      body: "Program: Grab Holdings\n",
    };
    const fileItem: RepoReportItem = {
      kind: "file",
      number: 10000001,
      title: "XSS Note",
      program: "write-ups",
      list: "write-ups",
      folder: "write-ups",
      upvotes: 0,
      tags: ["write-ups"],
      body: "",
    };

    expect(shouldAutoFillProgram(h1Item)).toBe("Grab Holdings");
    expect(shouldAutoFillProgram(fileItem)).toBeNull();
  });
});
