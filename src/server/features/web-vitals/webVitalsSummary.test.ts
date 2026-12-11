import { describe, expect, it } from "vitest";
import {
  buildWebVitalsSummary,
  type CruxRow,
  type PsiRow,
} from "./webVitalsSummary";

const crux = (periodEnd: string, p75: number): CruxRow => ({
  scope: "origin",
  url: "https://example.com",
  formFactor: "PHONE",
  metric: "lcp",
  periodEnd,
  p75,
  goodShare: null,
  needsImprovementShare: null,
  poorShare: null,
});

const psi = (performance: number | null, seo = 100): PsiRow => ({
  url: "https://example.com/",
  strategy: "mobile",
  createdAt: "2026-12-07T00:30:00Z",
  errorMessage: null,
  performance,
  seo,
  accessibility: 90,
  bestPractices: 90,
});

const HOME = "https://example.com/";
const summarize = (
  input: Omit<Parameters<typeof buildWebVitalsSummary>[0], "pages" | "homeUrl">,
) =>
  buildWebVitalsSummary({
    ...input,
    pages: [{ id: null, url: HOME, source: "home" }],
    homeUrl: HOME,
  });

describe("buildWebVitalsSummary", () => {
  it("compares the latest CrUX point with the one a week earlier and flags good → needs improvement", () => {
    const summary = summarize({
      // Daily refreshes in between are skipped: 12-08 is under 6 days old.
      cruxRows: [
        crux("2026-12-01", 2300),
        crux("2026-12-08", 2400),
        crux("2026-12-09", 2700),
      ],
      latestPsi: [],
      previousPsi: [],
    });
    const [lcp] = summary.crux[0].metrics;
    expect(lcp).toMatchObject({
      p75: 2700,
      rating: "needs-improvement",
      previousP75: 2300,
      previousRating: "good",
      change: 400,
      regression: true,
    });
    expect(summary.regressions).toHaveLength(1);
    expect(summary.regressions[0].message).toContain(
      "from good to needs improvement",
    );
  });

  it("does not flag a slower metric that keeps its rating", () => {
    const summary = summarize({
      cruxRows: [crux("2026-12-01", 1000), crux("2026-12-08", 2400)],
      latestPsi: [],
      previousPsi: [],
    });
    expect(summary.crux[0].metrics[0].regression).toBe(false);
    expect(summary.regressions).toEqual([]);
  });

  it("flags a score drop of 10 points or more, not 9", () => {
    const summary = summarize({
      cruxRows: [],
      latestPsi: [psi(80, 91)],
      previousPsi: [psi(90, 100)],
    });
    const byCategory = Object.fromEntries(
      summary.psi[0].categories.map((c) => [c.category, c]),
    );
    expect(byCategory.performance).toMatchObject({
      change: -10,
      regression: true,
    });
    expect(byCategory.seo).toMatchObject({ change: -9, regression: false });
    expect(summary.regressions.map((r) => r.name)).toEqual(["Performance"]);
  });

  it("ignores a previous check that failed", () => {
    const summary = summarize({
      cruxRows: [],
      latestPsi: [psi(50)],
      previousPsi: [{ ...psi(null), errorMessage: "timeout" }],
    });
    expect(summary.psi[0].categories[0]).toMatchObject({
      previousScore: null,
      regression: false,
    });
  });

  it("reduces each page to one row with its worst core field rating", () => {
    const page = "https://example.com/pricing";
    const summary = buildWebVitalsSummary({
      cruxRows: [
        { ...crux("2026-12-09", 2000), scope: "page", url: page },
        { ...crux("2026-12-09", 0.3), scope: "page", url: page, metric: "cls" },
      ],
      latestPsi: [{ ...psi(42), url: page }],
      previousPsi: [],
      pages: [{ id: "p1", url: page, source: "sitemap" }],
      homeUrl: HOME,
    });
    expect(summary.crux).toEqual([]);
    expect(summary.pages).toEqual([
      expect.objectContaining({
        url: page,
        mobile: expect.objectContaining({ performance: 42 }),
        desktop: null,
        cruxPhone: { rating: "poor", lcp: 2000, inp: null, cls: 0.3 },
        cruxDesktop: null,
      }),
    ]);
  });
});
