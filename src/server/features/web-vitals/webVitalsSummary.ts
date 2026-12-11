import {
  CRUX_METRICS,
  METRIC_INFO,
  PSI_CATEGORIES,
  PSI_CATEGORY_LABELS,
  formatMetricValue,
  isMetricRegression,
  isScoreRegression,
  previousWeekPoint,
  rateMetric,
  type CruxMetric,
  type FormFactor,
  type PsiCategory,
  type PsiStrategy,
  type Rating,
} from "@/shared/web-vitals";

// Builds the latest-results view with week-over-week changes and regression
// flags, from stored rows. Shared by the Web Vitals tab and the MCP tool.

export type CruxRow = {
  scope: "origin" | "page";
  url: string;
  formFactor: FormFactor;
  metric: CruxMetric;
  periodEnd: string;
  p75: number;
  goodShare: number | null;
  needsImprovementShare: number | null;
  poorShare: number | null;
};

export type PsiRow = {
  url: string;
  strategy: PsiStrategy;
  createdAt: string;
  errorMessage: string | null;
  opportunities: {
    auditId: string;
    title: string;
    displayValue: string | null;
    savingsMs: number | null;
  }[];
} & Record<PsiCategory, number | null>;

export type Regression = {
  source: "crux" | "psi";
  url: string;
  device: string;
  name: string;
  from: string;
  to: string;
  message: string;
};

const DEVICE_LABEL: Record<FormFactor | PsiStrategy, string> = {
  PHONE: "mobile",
  DESKTOP: "desktop",
  mobile: "mobile",
  desktop: "desktop",
};

const RATING_LABEL: Record<Rating, string> = {
  good: "good",
  "needs-improvement": "needs improvement",
  poor: "poor",
};

function cruxTargetKey(row: Pick<CruxRow, "scope" | "url" | "formFactor">) {
  return `${row.scope}|${row.url}|${row.formFactor}`;
}

function summarizeCrux(rows: CruxRow[], regressions: Regression[]) {
  // Rows arrive sorted by periodEnd, oldest first.
  const targets = new Map<
    string,
    {
      scope: CruxRow["scope"];
      url: string;
      formFactor: FormFactor;
      rows: CruxRow[];
    }
  >();
  for (const row of rows) {
    const key = cruxTargetKey(row);
    const target = targets.get(key) ?? {
      scope: row.scope,
      url: row.url,
      formFactor: row.formFactor,
      rows: [],
    };
    target.rows.push(row);
    targets.set(key, target);
  }

  return [...targets.values()].map((target) => {
    const metrics = CRUX_METRICS.flatMap((metric) => {
      const points = target.rows.filter((row) => row.metric === metric);
      const latest = points.at(-1);
      if (!latest) return [];
      const previous = previousWeekPoint(points);
      const regression = isMetricRegression(
        metric,
        previous?.p75 ?? null,
        latest.p75,
      );
      const rating = rateMetric(metric, latest.p75);
      if (regression && previous) {
        const from = rateMetric(metric, previous.p75);
        regressions.push({
          source: "crux",
          url: target.url,
          device: DEVICE_LABEL[target.formFactor],
          name: METRIC_INFO[metric].label,
          from: formatMetricValue(metric, previous.p75),
          to: formatMetricValue(metric, latest.p75),
          message: `${METRIC_INFO[metric].label} (${DEVICE_LABEL[target.formFactor]}, ${target.url}) went from ${RATING_LABEL[from]} to ${RATING_LABEL[rating]}: ${formatMetricValue(metric, previous.p75)} → ${formatMetricValue(metric, latest.p75)}`,
        });
      }
      return [
        {
          metric,
          p75: latest.p75,
          rating,
          goodShare: latest.goodShare,
          needsImprovementShare: latest.needsImprovementShare,
          poorShare: latest.poorShare,
          periodEnd: latest.periodEnd,
          previousP75: previous?.p75 ?? null,
          previousRating: previous ? rateMetric(metric, previous.p75) : null,
          change: previous
            ? Number((latest.p75 - previous.p75).toFixed(3))
            : null,
          regression,
          trend: points.map((point) => ({
            periodEnd: point.periodEnd,
            p75: point.p75,
          })),
        },
      ];
    });
    return {
      scope: target.scope,
      url: target.url,
      formFactor: target.formFactor,
      periodEnd: metrics[0]?.periodEnd ?? null,
      metrics,
    };
  });
}

function summarizePsi(
  latest: PsiRow[],
  previous: PsiRow[],
  regressions: Regression[],
) {
  return latest.map((row) => {
    const before = previous.find(
      (p) =>
        p.url === row.url && p.strategy === row.strategy && !p.errorMessage,
    );
    const categories = PSI_CATEGORIES.map((category) => {
      const score = row[category];
      const previousScore = before ? before[category] : null;
      const regression = isScoreRegression(previousScore, score);
      if (regression) {
        regressions.push({
          source: "psi",
          url: row.url,
          device: DEVICE_LABEL[row.strategy],
          name: PSI_CATEGORY_LABELS[category],
          from: String(previousScore),
          to: String(score),
          message: `${PSI_CATEGORY_LABELS[category]} score (${DEVICE_LABEL[row.strategy]}, ${row.url}) dropped ${previousScore} → ${score}`,
        });
      }
      return {
        category,
        score,
        previousScore,
        change:
          score !== null && previousScore !== null
            ? score - previousScore
            : null,
        regression,
      };
    });
    return {
      url: row.url,
      strategy: row.strategy,
      checkedAt: row.createdAt,
      errorMessage: row.errorMessage,
      categories,
      opportunities: row.opportunities.map((o) => ({
        auditId: o.auditId,
        title: o.title,
        displayValue: o.displayValue,
        savingsMs: o.savingsMs,
      })),
    };
  });
}

export function buildWebVitalsSummary(input: {
  cruxRows: CruxRow[];
  latestPsi: PsiRow[];
  previousPsi: PsiRow[];
}) {
  const regressions: Regression[] = [];
  const crux = summarizeCrux(input.cruxRows, regressions);
  const psi = summarizePsi(input.latestPsi, input.previousPsi, regressions);
  return { crux, psi, regressions };
}

export type WebVitalsSummary = ReturnType<typeof buildWebVitalsSummary>;
