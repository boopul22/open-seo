import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  METRIC_INFO,
  formatMetricValue,
  rateMetric,
  type CruxMetric,
} from "@/shared/web-vitals";
import { RATING_LABEL } from "./WebVitalsParts";

function day(date: string, withYear = false) {
  const [year, month, dayOfMonth] = date.split("-").map(Number);
  return new Date(year, month - 1, dayOfMonth).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: withYear ? "numeric" : undefined,
  });
}

/**
 * One metric's 75th percentile over time (Chrome UX Report, 28-day windows),
 * with Google's good and poor thresholds drawn across it.
 */
export function WebVitalsTrend({
  metric,
  points,
}: {
  metric: CruxMetric;
  points: { periodEnd: string; p75: number }[];
}) {
  const info = METRIC_INFO[metric];
  const max = Math.max(info.poor * 1.15, ...points.map((p) => p.p75 * 1.1));
  return (
    <div
      className="o-wv-chart"
      role="img"
      aria-label={`${info.label} at the 75th percentile, ${points.length} periods from ${day(points[0].periodEnd, true)} to ${day(points.at(-1)!.periodEnd, true)}.`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={points}
          margin={{ top: 12, right: 12, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--o-line)" />
          <XAxis
            dataKey="periodEnd"
            tickFormatter={(value: string) => day(value)}
            tickLine={false}
            axisLine={false}
            minTickGap={24}
            tick={{ fill: "var(--o-ink-3)", fontSize: 12 }}
          />
          <YAxis
            domain={[0, max]}
            tickLine={false}
            axisLine={false}
            width={56}
            tick={{ fill: "var(--o-ink-3)", fontSize: 12 }}
            tickFormatter={(value: number) => formatMetricValue(metric, value)}
          />
          <ReferenceLine
            y={info.good}
            className="o-wv-ref-good"
            stroke="var(--o-good)"
            strokeDasharray="4 4"
            label={{
              value: "Good",
              position: "insideTopRight",
              fill: "var(--o-good)",
              fontSize: 12,
            }}
          />
          <ReferenceLine
            y={info.poor}
            className="o-wv-ref-poor"
            stroke="var(--o-bad)"
            strokeDasharray="4 4"
            label={{
              value: "Poor",
              position: "insideTopRight",
              fill: "var(--o-bad)",
              fontSize: 12,
            }}
          />
          <Tooltip
            cursor={{ stroke: "var(--o-line)" }}
            content={({ active, label }) => {
              const point = points.find((p) => p.periodEnd === label);
              if (!active || !point) return null;
              return (
                <div className="o-wv-tip">
                  <span className="o-wv-tip-date">
                    28 days to {day(point.periodEnd, true)}
                  </span>
                  <strong className="o-tnum">
                    {formatMetricValue(metric, point.p75)}
                  </strong>
                  <span>{RATING_LABEL[rateMetric(metric, point.p75)]}</span>
                </div>
              );
            }}
          />
          <Line
            type="monotone"
            dataKey="p75"
            stroke="var(--o-accent)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
