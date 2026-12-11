import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GaugeIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { Btn, JobMeter } from "@/client/components/optic";
import { DashPanel, PanelLink } from "@/client/features/dashboard/parts";
import { runWebVitalsNow } from "@/serverFunctions/webVitals";
import { formatMetricValue, type CruxMetric } from "@/shared/web-vitals";
import {
  coreWebVitalsAssessment,
  webVitalsQueryOptions,
} from "./webVitalsQueries";
import { ScoreRing, metricLabel, ratingClass } from "./WebVitalsParts";

const icon = <GaugeIcon className="o-dash-src-ic" aria-hidden />;

/** The overview's Web Vitals card: mobile Core Web Vitals and the home page score. */
export function WebVitalsDashboardCard({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const options = webVitalsQueryOptions(projectId);
  const { data } = useQuery(options);
  const run = useMutation({
    mutationFn: () => runWebVitalsNow({ data: { projectId } }),
    onSettled: () => void queryClient.invalidateQueries(options),
  });
  if (!data?.domain) return null;
  const origin = data.crux.find(
    (t) => t.scope === "origin" && t.formFactor === "PHONE",
  );
  const home = data.psi.find(
    (r) => r.url === data.homeUrl && r.strategy === "mobile",
  );
  const performance =
    home?.categories.find((c) => c.category === "performance")?.score ?? null;
  const assessment = coreWebVitalsAssessment(origin);
  const link = (
    <PanelLink to="/p/$projectId/web-vitals" params={{ projectId }}>
      Web Vitals
    </PanelLink>
  );
  // Same check as the Web Vitals tab's Run now: Google CrUX + PageSpeed only.
  const runAction = !data.keyConfigured ? null : data.runProgress ? (
    <JobMeter
      label="Checking"
      done={data.runProgress.done}
      total={data.runProgress.total}
      unit="PageSpeed checks"
    />
  ) : (
    <Btn size="sm" pending={run.isPending} onClick={() => run.mutate()}>
      Run speed check
    </Btn>
  );
  return (
    <DashPanel
      id="web-vitals"
      title="Page speed"
      icon={icon}
      meta={origin ? "Mobile · real users" : "Mobile"}
      action={
        <span className="o-wv-dash-actions">
          {runAction}
          {link}
        </span>
      }
    >
      {!data.keyConfigured ? (
        <p className="o-wv-dash-empty">Google API key not set.</p>
      ) : !origin && !home ? (
        <p className="o-wv-dash-empty">
          No speed check yet. Run one now, or wait for Monday's.
        </p>
      ) : (
        <div className="o-wv-dash">
          <ScoreRing score={performance} label="Performance" size={56} />
          <div className="o-wv-dash-body">
            {assessment !== null ? (
              <span
                className={cn(
                  "o-wv-badge",
                  assessment ? "o-wv-good" : "o-wv-bad",
                )}
              >
                Core Web Vitals {assessment ? "passed" : "failed"}
              </span>
            ) : (
              <span className="o-wv-dash-empty">
                No field data (low traffic)
              </span>
            )}
            {origin ? (
              <dl className="o-wv-dash-metrics">
                {(["lcp", "inp", "cls"] as CruxMetric[]).map((metric) => {
                  const m = origin.metrics.find((x) => x.metric === metric);
                  return (
                    <div key={metric}>
                      <dt>{metricLabel(metric)}</dt>
                      <dd
                        className={cn("o-tnum", ratingClass(m?.rating ?? null))}
                      >
                        {m ? formatMetricValue(metric, m.p75) : "–"}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            ) : null}
            {data.regressions.length > 0 ? (
              <span className="o-wv-flag">
                {data.regressions.length} regression
                {data.regressions.length === 1 ? "" : "s"} this week
              </span>
            ) : null}
          </div>
        </div>
      )}
    </DashPanel>
  );
}
