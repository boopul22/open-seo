import { describe, expect, it } from "vitest";
import {
  parseCruxHistory,
  parseCruxRecord,
  parsePsiResult,
} from "./googleSpeedParsers";

const date = (day: number) => ({ year: 2026, month: 12, day });

describe("parseCruxRecord", () => {
  it("reads p75 and good/NI/poor shares, with CLS as a string and TTFB's experimental name", () => {
    const points = parseCruxRecord({
      record: {
        metrics: {
          largest_contentful_paint: {
            histogram: [{ density: 0.8 }, { density: 0.15 }, { density: 0.05 }],
            percentiles: { p75: 2100 },
          },
          cumulative_layout_shift: {
            histogram: [{ density: "0.7" }, { density: 0.2 }, { density: 0.1 }],
            percentiles: { p75: "0.11" },
          },
          experimental_time_to_first_byte: { percentiles: { p75: 900 } },
          round_trip_time: { percentiles: { p75: 100 } },
        },
        collectionPeriod: { firstDate: date(1), lastDate: date(9) },
      },
    });
    expect(points).toEqual([
      {
        metric: "lcp",
        periodEnd: "2026-12-09",
        p75: 2100,
        goodShare: 0.8,
        needsImprovementShare: 0.15,
        poorShare: 0.05,
      },
      {
        metric: "cls",
        periodEnd: "2026-12-09",
        p75: 0.11,
        goodShare: 0.7,
        needsImprovementShare: 0.2,
        poorShare: 0.1,
      },
      {
        metric: "ttfb",
        periodEnd: "2026-12-09",
        p75: 900,
        goodShare: null,
        needsImprovementShare: null,
        poorShare: null,
      },
    ]);
  });
});

describe("parseCruxHistory", () => {
  it("returns one point per period and skips periods CrUX left as NaN", () => {
    const points = parseCruxHistory({
      record: {
        metrics: {
          interaction_to_next_paint: {
            histogramTimeseries: [
              { densities: [0.9, "NaN"] },
              { densities: [0.08, "NaN"] },
              { densities: [0.02, "NaN"] },
            ],
            percentilesTimeseries: { p75s: [180, null] },
          },
        },
        collectionPeriods: [{ lastDate: date(1) }, { lastDate: date(8) }],
      },
    });
    expect(points).toEqual([
      {
        metric: "inp",
        periodEnd: "2026-12-01",
        p75: 180,
        goodShare: 0.9,
        needsImprovementShare: 0.08,
        poorShare: 0.02,
      },
    ]);
  });
});

const audit = (overrides: Record<string, unknown>) => ({
  title: "Audit",
  scoreDisplayMode: "metricSavings",
  ...overrides,
});

describe("parsePsiResult", () => {
  it("scores categories 0–100 and ranks failing audits by estimated savings", () => {
    const result = parsePsiResult({
      lighthouseResult: {
        categories: {
          performance: {
            score: 0.87,
            auditRefs: [
              { id: "render-blocking-insight" },
              { id: "unused-css-rules" },
              { id: "image-delivery-insight" },
              { id: "cache-insight" },
              { id: "largest-contentful-paint" },
            ],
          },
          seo: { score: 1 },
          accessibility: { score: 0.92 },
          "best-practices": { score: null },
        },
        audits: {
          "render-blocking-insight": audit({
            title: "Render blocking requests",
            score: 0,
            displayValue: "Est savings of 260 ms",
            metricSavings: { LCP: 250, FCP: 260 },
          }),
          "unused-css-rules": audit({
            title: "Reduce unused CSS",
            score: 0,
            details: { type: "opportunity", overallSavingsMs: 150 },
          }),
          "image-delivery-insight": audit({
            title: "Improve image delivery",
            score: 0.5,
            metricSavings: { LCP: 0 },
          }),
          // Passing audits are not fixes.
          "cache-insight": audit({ score: 1, metricSavings: { LCP: 900 } }),
          "largest-contentful-paint": audit({
            scoreDisplayMode: "numeric",
            score: 0.4,
          }),
        },
      },
    });
    expect(result.scores).toEqual({
      performance: 87,
      seo: 100,
      accessibility: 92,
      bestPractices: null,
    });
    expect(result.opportunities.map((o) => [o.auditId, o.savingsMs])).toEqual([
      ["render-blocking-insight", 260],
      ["unused-css-rules", 150],
      ["image-delivery-insight", 0],
    ]);
  });

  it("throws Lighthouse's runtime error instead of returning empty scores", () => {
    expect(() =>
      parsePsiResult({
        lighthouseResult: {
          runtimeError: { code: "NOT_HTML", message: "The page is not HTML" },
          categories: {},
          audits: {},
        },
      }),
    ).toThrow("The page is not HTML");
  });
});
