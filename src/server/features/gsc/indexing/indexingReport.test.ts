import { describe, expect, it } from "vitest";
import { buildReasonsAndTrend } from "./indexingReport";

const now = Date.parse("2026-12-14T12:00:00Z");
const crawled = "Crawled - currently not indexed";

describe("buildReasonsAndTrend", () => {
  it("merges a reason Google pairs with two verdicts and counts its week", () => {
    const report = buildReasonsAndTrend({
      now,
      reasons: [
        {
          coverageState: crawled,
          verdict: "NEUTRAL",
          pages: 3,
          inSitemap: 1,
          withImpressions: 0,
        },
        {
          coverageState: crawled,
          verdict: "FAIL",
          pages: 2,
          inSitemap: 2,
          withImpressions: 1,
        },
        {
          coverageState: "Submitted and indexed",
          verdict: "PASS",
          pages: 10,
          inSitemap: 10,
          withImpressions: 8,
        },
      ],
      daily: [
        { day: "2026-12-07", coverageState: crawled, pages: 1 },
        { day: "2026-12-07", coverageState: "Submitted and indexed", pages: 9 },
        { day: "2026-12-14", coverageState: crawled, pages: 5 },
        {
          day: "2026-12-14",
          coverageState: "Submitted and indexed",
          pages: 10,
        },
      ],
    });
    const reason = report.reasons.find((r) => r.coverageState === crawled);
    expect(reason).toMatchObject({
      pages: 5,
      inSitemap: 3,
      source: "Google systems",
      changeWeek: 4,
    });
    expect(report.notIndexed).toBe(5);
    expect(report.indexed).toBe(10);
    expect(report.trend.at(-1)).toEqual({
      day: "2026-12-14",
      indexed: 10,
      notIndexed: 5,
      unknown: 0,
    });
  });
});
