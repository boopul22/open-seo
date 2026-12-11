import { useState } from "react";
import { CheckCircleIcon, GaugeIcon, XCircleIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import {
  Panel,
  PanelHead,
  SectionMessage,
  Seg,
} from "@/client/components/optic";
import {
  CRUX_METRICS,
  formatMetricValue,
  type CruxMetric,
} from "@/shared/web-vitals";
import {
  DistributionBar,
  METRIC_NAMES,
  MetricDelta,
  RATING_LABEL,
  metricLabel,
  ratingClass,
  shortUrl,
} from "./WebVitalsParts";
import { WebVitalsTrend } from "./WebVitalsTrend";
import {
  FORM_FACTOR,
  coreWebVitalsAssessment,
  type Device,
  type MetricSummary,
  type Overview,
} from "./webVitalsQueries";

/* The Web Vitals tab's origin summary cards and six-month trend. */

function originFor(overview: Overview, device: Device) {
  return overview.crux.find(
    (t) => t.scope === "origin" && t.formFactor === FORM_FACTOR[device],
  );
}

export function OriginSummary({
  overview,
  device,
}: {
  overview: Overview;
  device: Device;
}) {
  const origin = originFor(overview, device);
  const assessment = coreWebVitalsAssessment(origin);
  return (
    <Panel labelledBy="wv-origin">
      <PanelHead
        id="wv-origin"
        title="Real-user experience"
        actions={
          origin ? (
            <span className="o-wv-meta">
              {shortUrl(origin.url)} · 28 days to {origin.periodEnd}
            </span>
          ) : null
        }
      >
        {assessment !== null ? (
          <span
            className={cn("o-wv-badge", assessment ? "o-wv-good" : "o-wv-bad")}
          >
            {assessment ? (
              <CheckCircleIcon aria-hidden weight="fill" />
            ) : (
              <XCircleIcon aria-hidden weight="fill" />
            )}
            Core Web Vitals {assessment ? "passed" : "failed"}
          </span>
        ) : null}
      </PanelHead>
      {origin ? (
        <div className="o-wv-cards">
          {CRUX_METRICS.map((metric) => {
            const m = origin.metrics.find((x) => x.metric === metric);
            return <MetricCard key={metric} metric={metric} summary={m} />;
          })}
        </div>
      ) : (
        <SectionMessage
          icon={GaugeIcon}
          title="No field data for this site"
          compact
          divider
        >
          Chrome UX Report only covers sites with enough Chrome visitors in the
          last 28 days. PageSpeed scores below still apply; field data appears
          once traffic grows.
        </SectionMessage>
      )}
    </Panel>
  );
}

function MetricCard({
  metric,
  summary,
}: {
  metric: CruxMetric;
  summary: MetricSummary | undefined;
}) {
  const core = metric === "lcp" || metric === "inp" || metric === "cls";
  return (
    <div className={cn("o-wv-card", core && "o-wv-core")}>
      <div className="o-wv-card-head">
        <span className="o-wv-card-label" title={METRIC_NAMES[metric]}>
          {metricLabel(metric)}
        </span>
        {summary?.regression ? (
          <span className="o-wv-flag" title="Rating got worse since last week">
            Regressed
          </span>
        ) : null}
      </div>
      {summary ? (
        <>
          <div
            className={cn(
              "o-wv-card-value o-tnum",
              ratingClass(summary.rating),
            )}
          >
            {formatMetricValue(metric, summary.p75)}
          </div>
          <div className="o-wv-card-rating">
            <span className={cn("o-wv-dot", ratingClass(summary.rating))} />
            {RATING_LABEL[summary.rating]}
          </div>
          <DistributionBar
            good={summary.goodShare}
            needsImprovement={summary.needsImprovementShare}
            poor={summary.poorShare}
          />
          <MetricDelta metric={metric} change={summary.change} />
        </>
      ) : (
        <div className="o-wv-card-value o-wv-none">–</div>
      )}
    </div>
  );
}

export function TrendPanel({
  overview,
  device,
}: {
  overview: Overview;
  device: Device;
}) {
  const [metric, setMetric] = useState<CruxMetric>("lcp");
  const origin = originFor(overview, device);
  const points = origin?.metrics.find((m) => m.metric === metric)?.trend ?? [];
  if (!origin) return null;
  return (
    <Panel labelledBy="wv-trend">
      <PanelHead
        id="wv-trend"
        title="Six-month trend"
        actions={
          <Seg
            size="sm"
            label="Metric"
            value={metric}
            onChange={setMetric}
            options={CRUX_METRICS.map((m) => ({
              value: m,
              label: metricLabel(m),
              disabled: !origin.metrics.some((x) => x.metric === m),
            }))}
          />
        }
      />
      {points.length > 1 ? (
        <WebVitalsTrend metric={metric} points={points} />
      ) : (
        <SectionMessage title="Not enough history yet" compact divider>
          The trend fills in as weekly checks run.
        </SectionMessage>
      )}
    </Panel>
  );
}
