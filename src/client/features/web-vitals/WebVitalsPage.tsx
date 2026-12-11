import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GaugeIcon, KeyIcon, WarningIcon } from "@phosphor-icons/react";
import {
  Btn,
  JobMeter,
  PageFrame,
  PageHead,
  Panel,
  PanelHead,
  SectionMessage,
  Seg,
  Spinner,
} from "@/client/components/optic";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { runWebVitalsNow } from "@/serverFunctions/webVitals";
import { FixesPanel } from "./WebVitalsFixesPanel";
import { PagesPanel } from "./WebVitalsPagesPanel";
import { OriginSummary, TrendPanel } from "./WebVitalsOrigin";
import {
  webVitalsQueryOptions,
  type Device,
  type Overview,
} from "./webVitalsQueries";

// Regressions listed before the rest are summed up.
const MAX_REGRESSIONS = 20;

export function WebVitalsPage({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const options = webVitalsQueryOptions(projectId);
  const query = useQuery(options);
  const [device, setDevice] = useState<Device>("mobile");
  const run = useMutation({
    mutationFn: () => runWebVitalsNow({ data: { projectId } }),
    onSettled: () => void queryClient.invalidateQueries(options),
    meta: { errorToast: false },
  });

  const overview = query.data;
  const running = Boolean(overview?.runProgress);
  const runMessage = run.data
    ? {
        started: null,
        key_missing: "Google API key not set.",
        no_domain: "Add the project's website first.",
        already_running: "A check is already running for this project.",
        busy: "Two checks are already running. Try again in a few minutes.",
      }[run.data.status]
    : run.isError
      ? getStandardErrorMessage(run.error, "Could not start the check.")
      : null;

  const action =
    !overview?.keyConfigured ||
    !overview.domain ? null : overview.runProgress ? (
      <JobMeter
        label="Checking"
        done={overview.runProgress.done}
        total={overview.runProgress.total}
        unit="PageSpeed checks"
        title="Chrome UX Report and PageSpeed Insights, a few minutes per project"
      />
    ) : (
      <Btn
        variant="primary"
        pending={run.isPending}
        disabled={!overview?.keyConfigured || !overview.domain}
        onClick={() => run.mutate()}
      >
        Run now
      </Btn>
    );

  return (
    <PageFrame
      head={
        <PageHead
          title="Web Vitals"
          description="Real-user speed from Google's Chrome UX Report and PageSpeed Insights scores for every live page, checked automatically every Monday."
          actions={
            <div className="o-wv-head-actions">
              {overview?.keyConfigured &&
              (overview.crux.length > 0 || overview.psi.length > 0) ? (
                <Seg
                  label="Device"
                  value={device}
                  onChange={setDevice}
                  options={[
                    { value: "mobile", label: "Mobile" },
                    { value: "desktop", label: "Desktop" },
                  ]}
                />
              ) : null}
              {action}
            </div>
          }
        />
      }
    >
      {runMessage ? (
        <p className="o-wv-run-msg" role="status">
          {runMessage}
        </p>
      ) : null}
      {query.isPending ? (
        <Panel>
          <SectionMessage icon={GaugeIcon} title="Loading Web Vitals" compact>
            <Spinner size="xs" />
          </SectionMessage>
        </Panel>
      ) : query.isError || !overview ? (
        <Panel>
          <SectionMessage
            icon={WarningIcon}
            tone="bad"
            title="Couldn't load Web Vitals"
            actions={
              <Btn
                onClick={() => void query.refetch()}
                pending={query.isFetching}
              >
                Try again
              </Btn>
            }
          >
            {getStandardErrorMessage(query.error, "Something went wrong.")}
          </SectionMessage>
        </Panel>
      ) : (
        <WebVitalsBody
          projectId={projectId}
          overview={overview}
          device={device}
          running={running}
          onRun={() => run.mutate()}
          runPending={run.isPending}
        />
      )}
    </PageFrame>
  );
}

function WebVitalsBody({
  projectId,
  overview,
  device,
  running,
  onRun,
  runPending,
}: {
  projectId: string;
  overview: Overview;
  device: Device;
  running: boolean;
  onRun: () => void;
  runPending: boolean;
}) {
  if (!overview.keyConfigured) {
    return (
      <Panel>
        <SectionMessage
          icon={KeyIcon}
          tone="warn"
          title="Google API key not set"
        >
          Add a Google API key with the PageSpeed Insights and Chrome UX Report
          APIs enabled as GOOGLE_PSI_API_KEY in .env.selfhost, then deploy
          again. The weekly check skips this project until then.
        </SectionMessage>
      </Panel>
    );
  }
  if (!overview.domain) {
    return (
      <Panel>
        <SectionMessage
          icon={GaugeIcon}
          title="Add your website first"
          actions={
            <Link
              to="/p/$projectId/settings"
              params={{ projectId }}
              className="o-btn o-btn-secondary"
            >
              Project settings
            </Link>
          }
        >
          Web Vitals checks the project's website every week.
        </SectionMessage>
      </Panel>
    );
  }
  const hasData = overview.crux.length > 0 || overview.psi.length > 0;
  if (!hasData) {
    return (
      <Panel>
        {running ? (
          <SectionMessage icon={GaugeIcon} title="Checking your pages">
            The check reads your sitemaps to find every live page, then gets
            Google's field data and a PageSpeed Insights run per page and
            device. A large site takes an hour or more; results appear here when
            it finishes.
          </SectionMessage>
        ) : (
          <SectionMessage
            icon={GaugeIcon}
            title="No speed check yet"
            actions={
              <Btn variant="primary" pending={runPending} onClick={onRun}>
                Run now
              </Btn>
            }
          >
            Every live page of {overview.domain} is found in its sitemaps and
            checked automatically each Monday. Run it now to see how fast the
            site is for real Chrome users, with six months of history.
          </SectionMessage>
        )}
      </Panel>
    );
  }
  return (
    <div className="o-wv-stack">
      {overview.regressions.length > 0 ? (
        <Panel className="o-wv-regressions">
          <PanelHead
            title="Regressions since last week"
            count={overview.regressions.length}
          />
          <ul className="o-wv-reg-list">
            {overview.regressions.slice(0, MAX_REGRESSIONS).map((r) => (
              <li key={r.message}>
                <WarningIcon aria-hidden />
                {r.message}
              </li>
            ))}
            {overview.regressions.length > MAX_REGRESSIONS ? (
              <li>
                And {overview.regressions.length - MAX_REGRESSIONS} more. Sort
                the pages table to find them.
              </li>
            ) : null}
          </ul>
        </Panel>
      ) : null}
      <OriginSummary overview={overview} device={device} />
      <TrendPanel overview={overview} device={device} />
      <PagesPanel projectId={projectId} overview={overview} device={device} />
      <FixesPanel overview={overview} device={device} />
    </div>
  );
}
