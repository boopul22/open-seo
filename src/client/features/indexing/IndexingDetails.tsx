import { useQuery } from "@tanstack/react-query";
import { WarningIcon } from "@phosphor-icons/react";
import {
  DataGrid,
  Panel,
  PanelHead,
  SectionMessage,
  Spinner,
  fmtInt,
  type GridColumn,
} from "@/client/components/optic";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { gscLabel, sitemapStatus } from "@/shared/gsc-indexing";
import { safeHttpUrl } from "@/shared/safe-url";
import {
  shortDate,
  sitemapsOptions,
  type IndexingReport,
  type PageFilter,
  type Sitemap,
} from "./indexingQueries";

type OnShow = (filter: PageFilter) => void;

function Bars({
  title,
  rows,
  total,
  onPick,
}: {
  title: string;
  rows: { label: string; pages: number; key: string }[];
  total: number;
  onPick?: (key: string, label: string) => void;
}) {
  return (
    <div className="ix-bars">
      <h3 className="ix-bars-title">{title}</h3>
      {rows.length === 0 ? (
        <p className="ix-meta">No data yet.</p>
      ) : (
        <ul>
          {rows.map((row) => {
            const share = total > 0 ? row.pages / total : 0;
            const content = (
              <>
                <span className="ix-bar-label" title={row.label}>
                  {row.label}
                </span>
                <span className="ix-bar-track" aria-hidden>
                  <span
                    className="ix-bar-fill"
                    style={{ width: `${Math.max(share * 100, 1)}%` }}
                  />
                </span>
                <span className="ix-bar-value o-tnum">{fmtInt(row.pages)}</span>
              </>
            );
            return (
              <li key={row.key}>
                {onPick ? (
                  <button
                    type="button"
                    className="ix-bar"
                    onClick={() => onPick(row.key, row.label)}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="ix-bar">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** When Googlebot last came, as what, and what it got back. */
export function CrawlPanel({
  report,
  onShow,
}: {
  report: IndexingReport;
  onShow: OnShow;
}) {
  const inspected = report.totals.inspected;
  const crawl = report.crawl;
  const recency = [
    { key: "7", label: "Last 7 days", pages: crawl.last7Days },
    { key: "30", label: "Last 30 days", pages: crawl.last30Days },
    { key: "90", label: "Last 90 days", pages: crawl.last90Days },
    { key: "ever", label: "Ever crawled", pages: crawl.ever },
    {
      key: "never",
      label: "Never crawled",
      pages: Math.max(inspected - crawl.ever, 0),
    },
  ];
  const toRows = (
    kind: Parameters<typeof gscLabel>[0],
    rows: { value: string | null; pages: number }[],
  ) =>
    rows.map((row) => ({
      key: row.value ?? "",
      label: gscLabel(kind, row.value),
      pages: row.pages,
    }));
  return (
    <Panel>
      <PanelHead title="Crawl" count={`${fmtInt(inspected)} inspected`} />
      <p className="ix-meta ix-pad">
        Each page's last crawl, as URL Inspection reports it. Search Console's
        Crawl stats report (requests per day, response times, host status) has
        no API.
      </p>
      <div className="ix-bars-grid">
        <Bars title="Last crawled" rows={recency} total={inspected} />
        <Bars
          title="Page fetch"
          rows={toRows("pageFetch", crawl.fetchStates)}
          total={inspected}
          onPick={(key, label) =>
            onShow({ pageFetchState: key, label: `Page fetch · ${label}` })
          }
        />
        <Bars
          title="Crawled as"
          rows={toRows("crawledAs", crawl.crawledAs)}
          total={inspected}
        />
        <Bars
          title="Crawl allowed?"
          rows={toRows("robotsTxt", crawl.robotsTxt)}
          total={inspected}
        />
        <Bars
          title="Indexing allowed?"
          rows={toRows("indexingState", crawl.indexingAllowed)}
          total={inspected}
        />
      </div>
    </Panel>
  );
}

type RichType = IndexingReport["richResults"]["types"][number];
type RichIssue = IndexingReport["richResults"]["issues"][number];

/** Structured data Google found, per type, and its issues. */
export function RichResultsPanel({
  report,
  onShow,
}: {
  report: IndexingReport;
  onShow: OnShow;
}) {
  const { types, issues } = report.richResults;
  if (types.length === 0) return null;
  const typeColumns: GridColumn<RichType>[] = [
    {
      id: "type",
      header: "Enhancement",
      width: "minmax(180px, 1fr)",
      cell: (row) => row.type,
    },
    {
      id: "valid",
      header: "Valid",
      width: "80px",
      align: "end",
      cell: (row) => fmtInt(row.pages - row.errorPages),
    },
    {
      id: "warnings",
      header: "Non-critical issues",
      width: "150px",
      align: "end",
      cell: (row) => fmtInt(row.warningPages),
    },
    {
      id: "errors",
      header: "Invalid",
      width: "80px",
      align: "end",
      cell: (row) =>
        row.errorPages > 0 ? (
          <span className="ix-bad">{fmtInt(row.errorPages)}</span>
        ) : (
          "0"
        ),
    },
    {
      id: "pages",
      header: "Pages",
      width: "80px",
      align: "end",
      cell: (row) => <b className="o-tnum">{fmtInt(row.pages)}</b>,
    },
  ];
  const issueColumns: GridColumn<RichIssue>[] = [
    {
      id: "issue",
      header: "Issue",
      width: "minmax(220px, 1fr)",
      cell: (row) => (
        <span className={row.severity === "ERROR" ? "ix-bad" : undefined}>
          {row.message}
        </span>
      ),
    },
    {
      id: "type",
      header: "Enhancement",
      width: "180px",
      hideBelow: 720,
      cell: (row) => row.type,
    },
    {
      id: "severity",
      header: "Severity",
      width: "96px",
      cell: (row) => gscLabel("severity", row.severity),
    },
    {
      id: "pages",
      header: "Pages",
      width: "80px",
      align: "end",
      cell: (row) => fmtInt(row.pages),
    },
  ];
  return (
    <Panel>
      <PanelHead title="Enhancements" count={types.length} />
      <DataGrid
        label="Enhancements"
        columns={typeColumns}
        rows={types}
        getRowId={(row) => row.type}
        onRowOpen={(row) =>
          onShow({ richResultType: row.type, label: row.type })
        }
      />
      {issues.length > 0 ? (
        <>
          <h3 className="ix-sub">Issues</h3>
          <DataGrid
            label="Enhancement issues"
            columns={issueColumns}
            rows={issues}
            getRowId={(row) => `${row.type}|${row.severity}|${row.message}`}
            onRowOpen={(row) =>
              onShow({
                richResultType: row.type,
                richIssue: row.message ?? undefined,
                label: `${row.type}: ${row.message}`,
              })
            }
          />
        </>
      ) : null}
    </Panel>
  );
}

const sitemapColumns: GridColumn<Sitemap>[] = [
  {
    id: "path",
    header: "Sitemap",
    width: "minmax(220px, 1fr)",
    cell: (row) => {
      const href = safeHttpUrl(row.path);
      return href ? (
        <a href={href} target="_blank" rel="noreferrer" className="ix-url">
          {row.path}
        </a>
      ) : (
        <span className="ix-url">{row.path}</span>
      );
    },
  },
  {
    id: "type",
    header: "Type",
    width: "96px",
    hideBelow: 760,
    cell: (row) =>
      row.isIndex ? "Sitemap index" : gscLabel("sitemapType", row.type),
  },
  {
    id: "submitted",
    header: "Submitted",
    width: "120px",
    hideBelow: 900,
    cell: (row) => shortDate(row.lastSubmitted),
  },
  {
    id: "read",
    header: "Last read",
    width: "120px",
    cell: (row) => (row.isPending ? "Pending" : shortDate(row.lastDownloaded)),
  },
  {
    id: "status",
    header: "Status",
    width: "130px",
    cell: (row) => {
      const status = sitemapStatus(row);
      return (
        <span
          className={
            status === "Success"
              ? undefined
              : status === "Pending"
                ? "ix-dim"
                : "ix-bad"
          }
          title={
            row.errors + row.warnings > 0
              ? `${fmtInt(row.errors)} errors, ${fmtInt(row.warnings)} warnings`
              : undefined
          }
        >
          {status}
        </span>
      );
    },
  },
  {
    id: "pages",
    header: "Discovered pages",
    width: "128px",
    align: "end",
    cell: (row) => fmtInt(row.discoveredPages),
  },
  {
    id: "videos",
    header: "Discovered videos",
    width: "132px",
    align: "end",
    hideBelow: 1100,
    cell: (row) => fmtInt(row.discoveredVideos),
  },
];

/** Sitemaps submitted in Search Console, read live from Google. */
export function SitemapsPanel({ projectId }: { projectId: string }) {
  const query = useQuery(sitemapsOptions(projectId));
  return (
    <Panel>
      <PanelHead
        title="Submitted sitemaps"
        count={query.data?.ok ? query.data.sitemaps.length : undefined}
      />
      {query.isPending ? (
        <SectionMessage title="Loading sitemaps" compact divider>
          <Spinner size="xs" />
        </SectionMessage>
      ) : query.isError || !query.data.ok ? (
        <SectionMessage
          icon={WarningIcon}
          tone="bad"
          title="Couldn't load sitemaps"
          compact
          divider
        >
          {query.data && !query.data.ok
            ? query.data.message
            : getStandardErrorMessage(query.error, "Something went wrong.")}
        </SectionMessage>
      ) : query.data.sitemaps.length === 0 ? (
        <SectionMessage title="No sitemaps submitted" compact divider>
          Submit your sitemap in Search Console so Google reads it regularly.
          The check still reads sitemaps listed in robots.txt and /sitemap.xml.
        </SectionMessage>
      ) : (
        <>
          <DataGrid
            label="Sitemaps"
            columns={sitemapColumns}
            rows={query.data.sitemaps}
            getRowId={(row) => row.path}
          />
          <p className="ix-meta ix-pad">
            Google no longer reports indexed pages per sitemap. Filter the pages
            below by "All submitted pages" to see them.
          </p>
        </>
      )}
    </Panel>
  );
}
