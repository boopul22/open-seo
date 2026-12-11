// Web Vitals: ratings and week-over-week regression rules shared by the
// server (MCP summary) and the Web Vitals tab.

export const CRUX_METRICS = ["lcp", "inp", "cls", "fcp", "ttfb"] as const;
export type CruxMetric = (typeof CRUX_METRICS)[number];

export const FORM_FACTORS = ["PHONE", "DESKTOP"] as const;
export type FormFactor = (typeof FORM_FACTORS)[number];

export const PSI_STRATEGIES = ["mobile", "desktop"] as const;
export type PsiStrategy = (typeof PSI_STRATEGIES)[number];

export const PSI_CATEGORIES = [
  "performance",
  "seo",
  "accessibility",
  "bestPractices",
] as const;
export type PsiCategory = (typeof PSI_CATEGORIES)[number];

export type Rating = "good" | "needs-improvement" | "poor";

/** Google's Core Web Vitals thresholds, applied to the 75th percentile. */
export const METRIC_INFO: Record<
  CruxMetric,
  { label: string; unit: "ms" | ""; good: number; poor: number }
> = {
  lcp: { label: "LCP", unit: "ms", good: 2500, poor: 4000 },
  inp: { label: "INP", unit: "ms", good: 200, poor: 500 },
  cls: { label: "CLS", unit: "", good: 0.1, poor: 0.25 },
  fcp: { label: "FCP", unit: "ms", good: 1800, poor: 3000 },
  ttfb: { label: "TTFB", unit: "ms", good: 800, poor: 1800 },
};

export const PSI_CATEGORY_LABELS: Record<PsiCategory, string> = {
  performance: "Performance",
  seo: "SEO",
  accessibility: "Accessibility",
  bestPractices: "Best Practices",
};

/** A score drop of this many points (0–100) or more counts as a regression. */
export const SCORE_DROP_THRESHOLD = 10;

// Pages a project's check covers at most: its home page plus this many more,
// found in the site's sitemaps or added by hand.
export const MAX_PAGES = 2000;

export function rateMetric(metric: CruxMetric, p75: number): Rating {
  const { good, poor } = METRIC_INFO[metric];
  if (p75 <= good) return "good";
  if (p75 <= poor) return "needs-improvement";
  return "poor";
}

const RATING_RANK: Record<Rating, number> = {
  good: 0,
  "needs-improvement": 1,
  poor: 2,
};

/** A metric regressed when its rating got worse, e.g. good → needs improvement. */
export function isMetricRegression(
  metric: CruxMetric,
  previousP75: number | null,
  currentP75: number,
): boolean {
  if (previousP75 === null) return false;
  return (
    RATING_RANK[rateMetric(metric, currentP75)] >
    RATING_RANK[rateMetric(metric, previousP75)]
  );
}

export function isScoreRegression(
  previous: number | null,
  current: number | null,
): boolean {
  if (previous === null || current === null) return false;
  return previous - current >= SCORE_DROP_THRESHOLD;
}

export function formatMetricValue(metric: CruxMetric, value: number): string {
  if (metric === "cls") return value.toFixed(2);
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}

/** YYYY-MM-DD, `days` before the given YYYY-MM-DD date. */
export function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

/**
 * The CrUX point to compare the latest one with: the newest point at least six
 * days older, so a daily-refreshed 28-day window compares with last week's.
 * Points must be sorted oldest first.
 */
export function previousWeekPoint<T extends { periodEnd: string }>(
  points: T[],
): T | null {
  const latest = points.at(-1);
  if (!latest) return null;
  const cutoff = shiftDate(latest.periodEnd, 6);
  for (let i = points.length - 2; i >= 0; i--) {
    if (points[i].periodEnd <= cutoff) return points[i];
  }
  return null;
}

/** The home page every project with a website checks. */
export function homePageUrl(domain: string): string {
  return `https://${domain}/`;
}

/**
 * A page the user wants checked, as an absolute URL on the project's website
 * (the domain or one of its subdomains), or the reason it can't be used.
 */
export function normalizeTrackedPageUrl(
  domain: string,
  input: string,
): { url: string } | { error: string } {
  const trimmed = input.trim();
  if (!trimmed) return { error: "Enter a page URL." };
  let parsed: URL;
  try {
    parsed = new URL(
      /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
  } catch {
    return { error: "That is not a valid URL." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { error: "Use an http or https URL." };
  }
  const site = domain.toLowerCase().replace(/^www\./, "");
  const host = parsed.hostname.toLowerCase();
  if (host !== site && !host.endsWith(`.${site}`)) {
    return { error: `The page must be on ${site}.` };
  }
  parsed.hash = "";
  return { url: parsed.href };
}
