import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowSquareOutIcon,
  FileMagnifyingGlassIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import {
  Btn,
  JobMeter,
  PageFrame,
  PageHead,
  Panel,
  SectionMessage,
  Spinner,
} from "@/client/components/optic";
import { GoogleConnectionCard } from "@/client/features/integrations/GoogleConnectionCard";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { runIndexingCheckNow } from "@/serverFunctions/gscIndexing";
import { IndexingDrawer } from "./IndexingDrawer";
import { CrawlPanel, RichResultsPanel, SitemapsPanel } from "./IndexingDetails";
import { PagesPanel } from "./IndexingPages";
import {
  AppearancePanel,
  IndexedPanel,
  NotIndexedPanel,
} from "./IndexingReasons";
import { InsightsPanel, SummaryPanel, TrendPanel } from "./IndexingSummary";
import {
  indexingReportOptions,
  type IndexingReport,
  type PageFilter,
} from "./indexingQueries";

const RUN_MESSAGES = {
  started: null,
  not_connected: "Connect Search Console first.",
  already_running: "A check is already running for this project.",
  busy: "Many checks are running right now. Try again in a few minutes.",
} as const;

export function IndexingPage({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const options = indexingReportOptions(projectId);
  const query = useQuery(options);
  const run = useMutation({
    mutationFn: () => runIndexingCheckNow({ data: { projectId } }),
    onSettled: () =>
      void queryClient.invalidateQueries({
        queryKey: ["gscIndexing", projectId],
      }),
    meta: { errorToast: false },
  });
  const report = query.data?.connected ? query.data : null;
  const runMessage = run.data
    ? RUN_MESSAGES[run.data.status]
    : run.isError
      ? getStandardErrorMessage(run.error, "Could not start the check.")
      : null;

  const actions = report ? (
    <div className="ix-head-actions">
      <a
        className="o-btn o-btn-quiet"
        href={report.searchConsoleUrl}
        target="_blank"
        rel="noreferrer"
      >
        Search Console
        <ArrowSquareOutIcon aria-hidden />
      </a>
      {report.runProgress ? (
        <JobMeter
          label="Inspecting"
          done={report.runProgress.done}
          total={Math.max(report.runProgress.total, 1)}
          unit="pages"
          title="URL Inspection API, about 50 pages a minute"
        />
      ) : (
        <Btn
          variant="primary"
          pending={run.isPending}
          onClick={() => run.mutate()}
        >
          Check now
        </Btn>
      )}
    </div>
  ) : null;

  return (
    <PageFrame
      head={
        <PageHead
          title="Page indexing"
          description="Which of your pages Google has indexed, and why the rest aren't: every known page inspected with Search Console's URL Inspection API, checked again every day."
          actions={actions}
        />
      }
    >
      {runMessage ? (
        <p className="ix-run-msg" role="status">
          {runMessage}
        </p>
      ) : null}
      {query.isPending ? (
        <Panel>
          <SectionMessage
            icon={FileMagnifyingGlassIcon}
            title="Loading page indexing"
            compact
          >
            <Spinner size="xs" />
          </SectionMessage>
        </Panel>
      ) : query.isError || !query.data ? (
        <Panel>
          <SectionMessage
            icon={WarningIcon}
            tone="bad"
            title="Couldn't load page indexing"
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
      ) : !report ? (
        <GoogleConnectionCard
          provider="gsc"
          projectId={projectId}
          start
          footer={
            <p className="ix-connect-note">
              Once Search Console is connected, every page in your sitemaps and
              every page with impressions is inspected with Google's URL
              Inspection API, then checked again daily.
            </p>
          }
        />
      ) : (
        <IndexingBody
          projectId={projectId}
          report={report}
          onRun={() => run.mutate()}
          runPending={run.isPending}
        />
      )}
    </PageFrame>
  );
}

function IndexingBody({
  projectId,
  report,
  onRun,
  runPending,
}: {
  projectId: string;
  report: IndexingReport;
  onRun: () => void;
  runPending: boolean;
}) {
  const [filter, setFilter] = useState<PageFilter>({});
  const [openUrlId, setOpenUrlId] = useState<string | null>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const showPages = (next: PageFilter) => {
    setFilter(next);
    pagesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (report.totals.known === 0 && report.totals.inspected === 0) {
    return (
      <Panel>
        {report.runProgress || report.lastRun?.status === "running" ? (
          <SectionMessage
            icon={FileMagnifyingGlassIcon}
            title="Finding your pages"
          >
            Reading your sitemaps (including those submitted in Search Console)
            and every page Search Analytics reports impressions for. Inspection
            starts next; counts fill in as pages are checked.
          </SectionMessage>
        ) : (
          <SectionMessage
            icon={FileMagnifyingGlassIcon}
            title={
              report.lastRun?.status === "failed"
                ? "The last check didn't finish"
                : "No check yet"
            }
            tone={report.lastRun?.status === "failed" ? "warn" : "neutral"}
            actions={
              <Btn variant="primary" pending={runPending} onClick={onRun}>
                Check now
              </Btn>
            }
          >
            {report.lastRun?.errorMessage ??
              `The daily check of ${report.siteUrl} starts on its own within a few minutes. Run it now to start straight away.`}
          </SectionMessage>
        )}
      </Panel>
    );
  }

  return (
    <div className="ix-stack">
      <SummaryPanel report={report} onShow={showPages} />
      <TrendPanel report={report} />
      <NotIndexedPanel report={report} onShow={showPages} />
      <AppearancePanel report={report} onShow={showPages} />
      <IndexedPanel report={report} onShow={showPages} />
      <InsightsPanel report={report} onShow={showPages} />
      <CrawlPanel report={report} onShow={showPages} />
      <RichResultsPanel report={report} onShow={showPages} />
      <SitemapsPanel projectId={projectId} />
      <div ref={pagesRef} className="ix-anchor">
        <PagesPanel
          projectId={projectId}
          report={report}
          filter={filter}
          onFilter={setFilter}
          onOpen={setOpenUrlId}
          openUrlId={openUrlId}
        />
      </div>
      <IndexingDrawer
        projectId={projectId}
        urlId={openUrlId}
        onClose={() => setOpenUrlId(null)}
      />
    </div>
  );
}
