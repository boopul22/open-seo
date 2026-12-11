import { sort } from "remeda";
import { z } from "zod";
import {
  CRUX_METRICS,
  type CruxMetric,
  type PsiCategory,
} from "@/shared/web-vitals";

// Parsers for the Chrome UX Report API (records:queryRecord and
// records:queryHistoryRecord) and PageSpeed Insights v5 (runPagespeed).

export type CruxPoint = {
  metric: CruxMetric;
  periodEnd: string;
  p75: number;
  goodShare: number | null;
  needsImprovementShare: number | null;
  poorShare: number | null;
};

// CrUX names, current and older (TTFB has been "experimental" for years).
const CRUX_METRIC_KEYS: Record<CruxMetric, string[]> = {
  lcp: ["largest_contentful_paint"],
  inp: ["interaction_to_next_paint"],
  cls: ["cumulative_layout_shift"],
  fcp: ["first_contentful_paint"],
  ttfb: ["time_to_first_byte", "experimental_time_to_first_byte"],
};

// CrUX sends CLS values as strings and leaves "NaN" for missing periods.
const numeric = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: "custom", message: "not a number" });
    return z.NEVER;
  }
  return n;
});
const maybeNumeric = z.unknown().transform((value) => {
  const parsed = numeric.safeParse(value);
  return parsed.success ? parsed.data : null;
});

const cruxDate = z.object({
  year: z.number(),
  month: z.number(),
  day: z.number(),
});

function toIsoDate(date: z.infer<typeof cruxDate>): string {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

const recordResponse = z.object({
  record: z.object({
    metrics: z.record(
      z.string(),
      z.looseObject({
        histogram: z.array(z.looseObject({ density: maybeNumeric })).optional(),
        percentiles: z.looseObject({ p75: maybeNumeric }).optional(),
      }),
    ),
    collectionPeriod: z.object({ lastDate: cruxDate }),
  }),
});

const historyResponse = z.object({
  record: z.object({
    metrics: z.record(
      z.string(),
      z.looseObject({
        histogramTimeseries: z
          .array(z.looseObject({ densities: z.array(maybeNumeric) }))
          .optional(),
        percentilesTimeseries: z
          .looseObject({ p75s: z.array(maybeNumeric) })
          .optional(),
      }),
    ),
    collectionPeriods: z.array(z.object({ lastDate: cruxDate })),
  }),
});

function findMetric<T>(
  metrics: Record<string, T>,
  metric: CruxMetric,
): T | undefined {
  for (const key of CRUX_METRIC_KEYS[metric]) {
    if (metrics[key]) return metrics[key];
  }
  return undefined;
}

/** One point per metric from a queryRecord response; metrics without a p75 are left out. */
export function parseCruxRecord(body: unknown): CruxPoint[] {
  const { record } = recordResponse.parse(body);
  const periodEnd = toIsoDate(record.collectionPeriod.lastDate);
  const points: CruxPoint[] = [];
  for (const metric of CRUX_METRICS) {
    const data = findMetric(record.metrics, metric);
    const p75 = data?.percentiles?.p75 ?? null;
    if (!data || p75 === null) continue;
    const bins = data.histogram ?? [];
    points.push({
      metric,
      periodEnd,
      p75,
      goodShare: bins[0]?.density ?? null,
      needsImprovementShare: bins[1]?.density ?? null,
      poorShare: bins[2]?.density ?? null,
    });
  }
  return points;
}

/** Every period with a p75, for every metric, from a queryHistoryRecord response. */
export function parseCruxHistory(body: unknown): CruxPoint[] {
  const { record } = historyResponse.parse(body);
  const periodEnds = record.collectionPeriods.map((period) =>
    toIsoDate(period.lastDate),
  );
  const points: CruxPoint[] = [];
  for (const metric of CRUX_METRICS) {
    const data = findMetric(record.metrics, metric);
    const p75s = data?.percentilesTimeseries?.p75s;
    if (!data || !p75s) continue;
    const bins = data.histogramTimeseries ?? [];
    periodEnds.forEach((periodEnd, i) => {
      const p75 = p75s[i] ?? null;
      if (p75 === null) return;
      points.push({
        metric,
        periodEnd,
        p75,
        goodShare: bins[0]?.densities[i] ?? null,
        needsImprovementShare: bins[1]?.densities[i] ?? null,
        poorShare: bins[2]?.densities[i] ?? null,
      });
    });
  }
  return points;
}

export type PsiOpportunity = {
  auditId: string;
  title: string;
  displayValue: string | null;
  savingsMs: number | null;
};

export type PsiResult = {
  scores: Record<PsiCategory, number | null>;
  opportunities: PsiOpportunity[];
};

const PSI_CATEGORY_KEYS: Record<PsiCategory, string> = {
  performance: "performance",
  seo: "seo",
  accessibility: "accessibility",
  bestPractices: "best-practices",
};

const psiAudit = z.looseObject({
  title: z.string().optional(),
  score: z.number().nullable().optional(),
  scoreDisplayMode: z.string().optional(),
  displayValue: z.string().optional(),
  metricSavings: z.record(z.string(), z.number()).optional(),
  details: z
    .looseObject({
      type: z.string().optional(),
      overallSavingsMs: z.number().optional(),
    })
    .optional(),
});

const psiResponse = z.object({
  lighthouseResult: z.looseObject({
    runtimeError: z
      .looseObject({ code: z.string(), message: z.string().optional() })
      .optional(),
    categories: z.record(
      z.string(),
      z.looseObject({
        score: z.number().nullable().optional(),
        auditRefs: z.array(z.looseObject({ id: z.string() })).optional(),
      }),
    ),
    audits: z.record(z.string(), psiAudit),
  }),
});

const TIME_SAVINGS_KEYS = ["LCP", "FCP", "TBT", "INP"];
export const MAX_OPPORTUNITIES = 5;

function savingsMs(audit: z.infer<typeof psiAudit>): number | null {
  if (audit.details?.overallSavingsMs !== undefined) {
    return audit.details.overallSavingsMs;
  }
  const values = TIME_SAVINGS_KEYS.map(
    (key) => audit.metricSavings?.[key],
  ).filter((value): value is number => value !== undefined);
  return values.length > 0 ? Math.max(...values) : null;
}

/**
 * Category scores (0–100) and the top performance fixes: failing audits that
 * estimate a speed-up (Lighthouse 13 "insights" and older "opportunities"),
 * biggest estimated savings first.
 */
export function parsePsiResult(body: unknown): PsiResult {
  const { lighthouseResult } = psiResponse.parse(body);
  if (lighthouseResult.runtimeError) {
    throw new Error(
      `Lighthouse could not check the page: ${lighthouseResult.runtimeError.message ?? lighthouseResult.runtimeError.code}`,
    );
  }
  const score = (category: PsiCategory) => {
    const value =
      lighthouseResult.categories[PSI_CATEGORY_KEYS[category]]?.score;
    return typeof value === "number" ? Math.round(value * 100) : null;
  };
  const scores: Record<PsiCategory, number | null> = {
    performance: score("performance"),
    seo: score("seo"),
    accessibility: score("accessibility"),
    bestPractices: score("bestPractices"),
  };

  const performanceAuditIds =
    lighthouseResult.categories.performance?.auditRefs?.map((ref) => ref.id) ??
    Object.keys(lighthouseResult.audits);
  const failing = performanceAuditIds.flatMap((auditId) => {
    const audit = lighthouseResult.audits[auditId];
    if (!audit?.title) return [];
    const estimatesSavings =
      audit.scoreDisplayMode === "metricSavings" ||
      audit.details?.type === "opportunity";
    if (!estimatesSavings) return [];
    if (typeof audit.score !== "number" || audit.score >= 0.9) return [];
    return [
      {
        auditId,
        title: audit.title,
        displayValue: audit.displayValue ?? null,
        savingsMs: savingsMs(audit),
        score: audit.score,
      },
    ];
  });
  const opportunities = sort(
    failing,
    (a, b) => (b.savingsMs ?? 0) - (a.savingsMs ?? 0) || a.score - b.score,
  )
    .slice(0, MAX_OPPORTUNITIES)
    .map(({ score: _score, ...opportunity }) => opportunity);

  return { scores, opportunities };
}
