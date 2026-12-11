import { cn } from "cn";
import { ArrowDownIcon, ArrowUpIcon } from "@phosphor-icons/react";
import { cssVars } from "@/client/components/optic";
import {
  METRIC_INFO,
  formatMetricValue,
  type CruxMetric,
  type Rating,
} from "@/shared/web-vitals";

/* Small building blocks of the Web Vitals tab and its dashboard card. */

export const RATING_LABEL: Record<Rating, string> = {
  good: "Good",
  "needs-improvement": "Needs improvement",
  poor: "Poor",
};

export function ratingClass(rating: Rating | null) {
  if (rating === "good") return "o-wv-good";
  if (rating === "needs-improvement") return "o-wv-warn";
  if (rating === "poor") return "o-wv-bad";
  return "o-wv-none";
}

/** Lighthouse's bands: 90+ good, 50–89 needs improvement, under 50 poor. */
export function scoreRating(score: number | null): Rating | null {
  if (score === null) return null;
  if (score >= 90) return "good";
  if (score >= 50) return "needs-improvement";
  return "poor";
}

/** A Lighthouse score as a ring in Google's colors. */
export function ScoreRing({
  score,
  label,
  size = 40,
}: {
  score: number | null;
  label: string;
  size?: number;
}) {
  const r = 15.5;
  const length = 2 * Math.PI * r;
  const shown = score ?? 0;
  return (
    <span
      className={cn("o-wv-ring", ratingClass(scoreRating(score)))}
      style={cssVars({ "--o-wv-ring": `${size}px` })}
      role="img"
      aria-label={`${label}: ${score ?? "no score"}`}
      title={`${label}: ${score ?? "no score"}`}
    >
      <svg viewBox="0 0 36 36" aria-hidden>
        <circle className="o-wv-ring-track" cx="18" cy="18" r={r} />
        {score !== null ? (
          <circle
            className="o-wv-ring-arc"
            cx="18"
            cy="18"
            r={r}
            strokeDasharray={`${(shown / 100) * length} ${length}`}
          />
        ) : null}
      </svg>
      <span className="o-wv-ring-v o-tnum">{score ?? "–"}</span>
    </span>
  );
}

const pct = (value: number) => `${Math.round(value * 100)}%`;

/** Shares of page loads that were good, needed improvement, or were poor. */
export function DistributionBar({
  good,
  needsImprovement,
  poor,
}: {
  good: number | null;
  needsImprovement: number | null;
  poor: number | null;
}) {
  if (good === null || needsImprovement === null || poor === null) return null;
  return (
    <div
      className="o-wv-dist"
      role="img"
      aria-label={`${pct(good)} good, ${pct(needsImprovement)} needs improvement, ${pct(poor)} poor`}
      title={`${pct(good)} good · ${pct(needsImprovement)} needs improvement · ${pct(poor)} poor`}
    >
      <span className="o-wv-good" style={{ flexGrow: good }} />
      <span className="o-wv-warn" style={{ flexGrow: needsImprovement }} />
      <span className="o-wv-bad" style={{ flexGrow: poor }} />
    </div>
  );
}

/** The change since last week; lower is better for every speed metric. */
export function MetricDelta({
  metric,
  change,
}: {
  metric: CruxMetric;
  change: number | null;
}) {
  if (change === null)
    return <span className="o-delta o-flat">No earlier week</span>;
  const rounded =
    metric === "cls" ? Number(change.toFixed(2)) : Math.round(change);
  if (rounded === 0) return <span className="o-delta o-flat">No change</span>;
  const better = rounded < 0;
  const Icon = better ? ArrowDownIcon : ArrowUpIcon;
  const amount =
    metric === "cls"
      ? Math.abs(rounded).toFixed(2)
      : formatMetricValue(metric, Math.abs(rounded));
  return (
    <span
      className={cn("o-delta", better ? "o-up" : "o-down")}
      title="Change since last week"
    >
      <Icon aria-hidden />
      <span className="o-sr">{better ? "Faster" : "Slower"} by </span>
      {amount}
    </span>
  );
}

export function metricLabel(metric: CruxMetric) {
  return METRIC_INFO[metric].label;
}

export const METRIC_NAMES: Record<CruxMetric, string> = {
  lcp: "Largest Contentful Paint",
  inp: "Interaction to Next Paint",
  cls: "Cumulative Layout Shift",
  fcp: "First Contentful Paint",
  ttfb: "Time to First Byte",
};

/** Google's full PageSpeed Insights report for a page. */
export function psiReportUrl(url: string, strategy: "mobile" | "desktop") {
  return `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(url)}&form_factor=${strategy}`;
}

/** A page URL without its scheme, for tight columns. */
export function shortUrl(url: string) {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "") || url;
}
