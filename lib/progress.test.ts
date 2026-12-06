import { describe, it, expect } from "vitest";
import {
  computeSearchMatches,
  computeTopicProgress,
  mergeProgressData,
  migrateReadReports,
  openReportAction,
  toggleDoneAction,
  type DoneMap,
} from "./progress";
import type { RepoReportItem } from "./category";

describe("Reading Tracker & Progress", () => {
  it("32. computeTopicProgress with 50 items, 15 done -> {total:50, read:15, remaining:35, percent:30}", () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ number: i + 1 }));
    const doneMap: DoneMap = {};
    for (let i = 1; i <= 15; i++) {
      doneMap[i] = 1000 + i;
    }
    const prog = computeTopicProgress(items, doneMap, () => true);
    expect(prog).toEqual({ total: 50, read: 15, remaining: 35, percent: 30 });
  });

  it("33. report matching two topics counts in both topic cards but only once in overall total", () => {
    const items = [
      { number: 1, tags: ["xss", "idor"] },
      { number: 2, tags: ["xss"] },
      { number: 3, tags: ["idor"] },
    ];
    const doneMap: DoneMap = { 1: 1000 };

    const xssProg = computeTopicProgress(items, doneMap, (it) =>
      it.tags.includes("xss")
    );
    const idorProg = computeTopicProgress(items, doneMap, (it) =>
      it.tags.includes("idor")
    );
    const overallProg = computeTopicProgress(items, doneMap, () => true);

    expect(xssProg.total).toBe(2);
    expect(xssProg.read).toBe(1);
    expect(idorProg.total).toBe(2);
    expect(idorProg.read).toBe(1);
    expect(overallProg.total).toBe(3);
    expect(overallProg.read).toBe(1);
  });

  it('34. search "account takeover" progress counts all reports in Account Takeover folder even when titles lack the words', () => {
    const items: RepoReportItem[] = [
      { number: 1, title: "Password reset flaw", program: "P1", list: "L", upvotes: 10, tags: ["account_takeover"], body: "" },
      { number: 2, title: "OAuth token leak", program: "P1", list: "L", upvotes: 20, tags: ["account_takeover"], body: "" },
      { number: 3, title: "Reflected XSS", program: "P1", list: "L", upvotes: 30, tags: ["xss"], body: "" },
    ];
    const matches = computeSearchMatches(items, "account takeover", {
      groupBy: "bugType",
      showInAllFolders: false,
      overrides: {},
    });
    const matchIds = new Set(matches.map((m) => m.number));
    const prog = computeTopicProgress(items, { 1: 500 }, (it) =>
      matchIds.has(it.number)
    );
    expect(prog).toEqual({ total: 2, read: 1, remaining: 1, percent: 50 });
  });

  it("35. with auto-mark OFF, opening adds to opened not done; toggling Done adds timestamp; undo removes it", () => {
    const step1 = openReportAction({
      id: 42,
      autoMarkDone: false,
      openedIds: [],
      doneMap: {},
      now: 12345,
    });
    expect(step1.openedIds).toEqual([42]);
    expect(step1.doneMap).toEqual({});

    const step2 = toggleDoneAction(step1.doneMap, 42, 99999);
    expect(step2).toEqual({ 42: 99999 });

    const step3 = toggleDoneAction(step2, 42, 100000);
    expect(step3).toEqual({});
  });

  it("36. migration: existing readReports ids appear as done after migration", () => {
    const migrated = migrateReadReports([10, 20], { 20: 500 }, 2000);
    expect(migrated).toEqual({ 10: 2000, 20: 500 });
  });

  it("37. import merges progress: union of done ids, no duplicates, earliest timestamp kept", () => {
    const merged = mergeProgressData(
      {
        done: { 1: 5000, 2: 2000 },
        opened: [1, 2],
        pinnedTopics: ["xss"],
      },
      {
        done: { 1: 1000, 3: 3000 },
        opened: [2, 3],
        pinnedTopics: ["xss", "rce"],
      }
    );
    expect(merged.done).toEqual({ 1: 1000, 2: 2000, 3: 3000 });
    expect(merged.opened).toEqual([1, 2, 3]);
    expect(merged.pinnedTopics).toEqual(["xss", "rce"]);
  });

  it("38. percent rounds to nearest integer and is 0 when total is 0 (no NaN)", () => {
    const empty = computeTopicProgress([], {}, () => true);
    expect(empty).toEqual({ total: 0, read: 0, remaining: 0, percent: 0 });
    expect(Number.isNaN(empty.percent)).toBe(false);

    const rounded = computeTopicProgress(
      [{ number: 1 }, { number: 2 }, { number: 3 }],
      { 1: 100 },
      () => true
    );
    expect(rounded.percent).toBe(33);
  });
});
