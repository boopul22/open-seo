import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Panel, PanelHead, fmtInt } from "@/client/components/optic";
import {
  INDEXING_STATUS_LABEL,
  type IndexingStatus,
} from "@/shared/gsc-indexing";
import {
  shortDate,
  shortDay,
  type IndexingReport,
  type PageFilter,
} from "./indexingQueries";

type OnShow = (filter: PageFilter) => void;

const TILES: { status: IndexingStatus; label: string; tone: string }[] = [
  { status: "indexed", label: INDEXING_STATUS_LABEL.indexed, tone: "ix-good" },
  {
    status: "not_indexed",
    label: INDEXING_STATUS_LABEL.not_indexed,
    tone: "ix-muted",
  },
  { status: "unknown", label: INDEXING_STATUS_LABEL.unknown, tone: "ix-warn" },
  {
    status: "unchecked",
    label: INDEXING_STATUS_LABEL.unchecked,
    tone: "ix-muted",
  },
];

/** The headline counts, each opening its pages. */
export function SummaryPanel({
  report,
  onShow,
}: {
  report: IndexingReport;
  onShow: OnShow;
}) {
  const t = report.totals;
  const value: Record<IndexingStatus, number> = {
    indexed: t.indexed,
    not_indexed: t.notIndexed,
    unknown: t.unknown,
    unchecked: t.unchecked,
    error: t.errors,
  };
  const run = report.lastRun;
  return (
    <Panel>
      <PanelHead
        title="Page indexing"
        count={`${fmtInt(t.known)} known pages`}
      />
      <div className="ix-tiles">
        {TILES.map((tile) => (
          <button
            key={tile.status}
            type="button"
            className={`ix-tile ${tile.tone}`}
            onClick={() => onShow({ status: tile.status, label: tile.label })}
          >
            <span className="ix-tile-label">{tile.label}</span>
            <strong className="ix-tile-value o-tnum">
              {fmtInt(value[tile.status])}
            </strong>
          </button>
        ))}
      </div>
      <p className="ix-meta">
        {fmtInt(t.inSitemap)} submitted in a sitemap ·{" "}
        {fmtInt(t.withImpressions)} with impressions in the last 90 days
        {t.errors > 0 ? (
          <>
            {" · "}
            <button
              type="button"
              className="ix-link"
              onClick={() =>
                onShow({ status: "error", label: INDEXING_STATUS_LABEL.error })
              }
            >
              {fmtInt(t.errors)} inspections failed
            </button>
          </>
        ) : null}
        {" · "}Last update {shortDate(run?.completedAt ?? run?.startedAt)}
        {" · "}URL Inspection quota today {fmtInt(report.quota.usedToday)} of{" "}
        {fmtInt(report.quota.googleLimit)}
      </p>
      {run?.status === "completed" &&
      run.urlsKnown !== null &&
      t.unchecked > 0 ? (
        <p className="ix-meta">
          Google allows {fmtInt(report.quota.googleLimit)} inspections a day per
          property, so {fmtInt(t.unchecked)} pages are still waiting. They are
          checked{" "}
          {t.unchecked <= report.quota.budget
            ? "in the next daily run"
            : `over the next ${Math.ceil(t.unchecked / report.quota.budget)} days`}
          .
        </p>
      ) : null}
      {run?.errorMessage ? <p className="ix-meta">{run.errorMessage}</p> : null}
    </Panel>
  );
}

/** Indexed and not indexed pages per day, from each day's run. */
export function TrendPanel({ report }: { report: IndexingReport }) {
  const points = report.trend;
  if (points.length === 0) return null;
  return (
    <Panel>
      <PanelHead
        title="Trend"
        count={`${points.length} day${points.length === 1 ? "" : "s"}`}
      />
      {points.length < 2 ? (
        <p className="ix-meta ix-pad">
          The trend builds up from today: one point per daily check.
        </p>
      ) : null}
      <div
        className="ix-chart"
        role="img"
        aria-label={`Indexed and not indexed pages per day, ${points.length} days.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={points}
            margin={{ top: 12, right: 16, bottom: 0, left: 0 }}
          >
            <CartesianGrid vertical={false} stroke="var(--o-line)" />
            <XAxis
              dataKey="day"
              tickFormatter={(day: string) => shortDay(day)}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
              tick={{ fill: "var(--o-ink-3)", fontSize: 12 }}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={56}
              allowDecimals={false}
              tick={{ fill: "var(--o-ink-3)", fontSize: 12 }}
              tickFormatter={(n: number) => fmtInt(n)}
            />
            <Tooltip
              cursor={{ stroke: "var(--o-line)" }}
              content={({ active, label }) => {
                const point = points.find((p) => p.day === label);
                if (!active || !point) return null;
                return (
                  <div className="ix-tip">
                    <span className="ix-tip-date">{shortDay(point.day)}</span>
                    <span>
                      <i className="ix-dot ix-good" /> Indexed{" "}
                      <b className="o-tnum">{fmtInt(point.indexed)}</b>
                    </span>
                    <span>
                      <i className="ix-dot ix-muted" /> Not indexed{" "}
                      <b className="o-tnum">{fmtInt(point.notIndexed)}</b>
                    </span>
                    {point.unknown > 0 ? (
                      <span>
                        <i className="ix-dot ix-warn" /> Unknown{" "}
                        <b className="o-tnum">{fmtInt(point.unknown)}</b>
                      </span>
                    ) : null}
                  </div>
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="notIndexed"
              stackId="pages"
              stroke="var(--o-ink-3)"
              fill="var(--o-ink-3)"
              fillOpacity={0.18}
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="unknown"
              stackId="pages"
              stroke="var(--o-warn)"
              fill="var(--o-warn)"
              fillOpacity={0.18}
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="indexed"
              stackId="pages"
              stroke="var(--o-good)"
              fill="var(--o-good)"
              fillOpacity={0.22}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}

/** Findings the report spreads across pages, each a filter. */
export function InsightsPanel({
  report,
  onShow,
}: {
  report: IndexingReport;
  onShow: OnShow;
}) {
  const notIndexed = report.reasons.filter((r) => r.status === "not_indexed");
  const inSitemapNotIndexed = notIndexed.reduce((n, r) => n + r.inSitemap, 0);
  const trafficNotIndexed = notIndexed.reduce(
    (n, r) => n + r.withImpressions,
    0,
  );
  const items = [
    {
      count: inSitemapNotIndexed,
      text: "submitted pages (in a sitemap) aren't indexed. A sitemap should list only pages you want on Google.",
      filter: {
        status: "not_indexed" as const,
        inSitemap: true,
        label: "Not indexed · All submitted pages",
      },
    },
    {
      count: trafficNotIndexed,
      text: "pages had impressions in the last 90 days but aren't indexed now.",
      filter: {
        status: "not_indexed" as const,
        withImpressions: true,
        label: "Not indexed · Had impressions",
      },
    },
    {
      count: report.totals.canonicalMismatch,
      text: "pages where the Google-selected canonical differs from the user-declared canonical.",
      filter: {
        canonicalMismatch: true,
        label: "Google-selected canonical ≠ user-declared",
      },
    },
    {
      count: report.totals.changedThisWeek,
      text: "pages changed indexing reason in the last 7 days.",
      filter: { changed: true, label: "Reason changed" },
    },
  ].filter((item) => item.count > 0);
  if (items.length === 0) return null;
  return (
    <Panel>
      <PanelHead title="Worth a look" count={items.length} />
      <ul className="ix-insights">
        {items.map((item) => (
          <li key={item.filter.label}>
            <button
              type="button"
              className="ix-insight"
              onClick={() => onShow(item.filter)}
            >
              <strong className="o-tnum">{fmtInt(item.count)}</strong>
              <span>{item.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
