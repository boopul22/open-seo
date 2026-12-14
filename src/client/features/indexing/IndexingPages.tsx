import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  DataGrid,
  ExportMenu,
  Pager,
  Panel,
  PanelHead,
  SectionMessage,
  Seg,
  fmtInt,
  type GridColumn,
} from "@/client/components/optic";
import { exportRows } from "@/client/lib/exportRows";
import { listIndexingUrls } from "@/serverFunctions/gscIndexing";
import {
  gscLabel,
  INDEXING_STATUS_LABEL,
  reasonInfo,
} from "@/shared/gsc-indexing";
import {
  PAGE_SIZE,
  indexingUrlsOptions,
  shortDate,
  urlPath,
  type IndexingReport,
  type PageFilter,
  type PageSort,
  type UrlRow,
} from "./indexingQueries";

const STATUS_TONE = {
  indexed: "ix-good",
  not_indexed: "ix-muted",
  unknown: "ix-warn",
  unchecked: "ix-muted",
  error: "ix-bad-tone",
} as const;

// Most rows one export fetches.
const EXPORT_MAX = 50_000;
const EXPORT_PAGE = 500;

function siteHost(report: IndexingReport) {
  if (report.siteUrl.startsWith("sc-domain:")) {
    return report.siteUrl.slice("sc-domain:".length);
  }
  try {
    return new URL(report.siteUrl).hostname;
  } catch {
    return null;
  }
}

export function StatusPill({ status }: { status: UrlRow["status"] }) {
  return (
    <span className={`ix-pill ${STATUS_TONE[status]}`}>
      <i className="ix-dot" />
      {INDEXING_STATUS_LABEL[status]}
    </span>
  );
}

type QuickValue = "all" | "indexed" | "not_indexed";
const QUICK: { value: QuickValue | ""; label: string }[] = [
  { value: "all", label: "All" },
  { value: "indexed", label: "Indexed" },
  { value: "not_indexed", label: "Not indexed" },
];

const SORTS: PageSort[] = [
  "impressions",
  "clicks",
  "url",
  "lastCrawlTime",
  "inspectedAt",
  "coverageChangedAt",
];
function isPageSort(field: string): field is PageSort {
  return SORTS.some((sort) => sort === field);
}

/** Every known page, filtered by whatever number was clicked above. */
export function PagesPanel({
  projectId,
  report,
  filter,
  onFilter,
  onOpen,
  openUrlId,
}: {
  projectId: string;
  report: IndexingReport;
  filter: PageFilter;
  onFilter: (filter: PageFilter) => void;
  onOpen: (urlId: string) => void;
  openUrlId: string | null;
}) {
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ field: PageSort; dir: "asc" | "desc" }>({
    field: "impressions",
    dir: "desc",
  });
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  useEffect(() => setPage(1), [filter, search, sort]);
  // Search as you type, a beat after the last key.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(draft.trim()), 300);
    return () => clearTimeout(timer);
  }, [draft]);

  const query = useQuery(
    indexingUrlsOptions(projectId, filter, search, sort, page),
  );
  const host = siteHost(report);
  const reason = filter.coverageState ? reasonInfo(filter.coverageState) : null;
  const data = query.data;
  const pageCount = data ? Math.ceil(data.total / PAGE_SIZE) : 1;
  const onlyStatus =
    Object.keys(filter).filter((k) => k !== "label").length === 1 &&
    (filter.status === "indexed" || filter.status === "not_indexed");
  const quick: QuickValue | "" =
    Object.keys(filter).length === 0
      ? "all"
      : filter.status === "indexed" || filter.status === "not_indexed"
        ? onlyStatus
          ? filter.status
          : ""
        : "";

  const columns: GridColumn<UrlRow>[] = [
    {
      id: "url",
      header: "URL",
      width: "minmax(220px, 1fr)",
      sortable: true,
      cell: (row) => (
        <div className="ix-page">
          <span className="ix-url" title={row.url}>
            {urlPath(row.url, host)}
          </span>
          <span className="ix-page-reason">
            {row.coverageState ??
              (row.inspectError
                ? INDEXING_STATUS_LABEL.error
                : INDEXING_STATUS_LABEL.unchecked)}
            {row.inSitemap ? " · Submitted" : ""}
          </span>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      width: "150px",
      cell: (row) => <StatusPill status={row.status} />,
    },
    {
      id: "lastCrawlTime",
      header: "Last crawled",
      width: "116px",
      sortable: true,
      hideBelow: 760,
      cell: (row) => shortDate(row.lastCrawlTime),
    },
    {
      id: "fetch",
      header: "Page fetch",
      width: "120px",
      hideBelow: 1100,
      cell: (row) => gscLabel("pageFetch", row.pageFetchState),
    },
    {
      id: "coverageChangedAt",
      header: "Changed",
      width: "110px",
      sortable: true,
      hideBelow: 1200,
      help: "When the page's indexing reason last changed",
      cell: (row) => shortDate(row.coverageChangedAt),
    },
    {
      id: "impressions",
      header: "Impressions",
      width: "84px",
      align: "end",
      sortable: true,
      help: "Total impressions, last 90 days",
      cell: (row) => fmtInt(row.impressions),
    },
    {
      id: "clicks",
      header: "Clicks",
      width: "76px",
      align: "end",
      sortable: true,
      hideBelow: 640,
      help: "Total clicks, last 90 days",
      cell: (row) => fmtInt(row.clicks),
    },
  ];

  const runExport = async (format: "csv" | "excel" | "sheets") => {
    if (!data) return;
    setExporting(true);
    try {
      const { label: _label, ...where } = filter;
      const rows: UrlRow[] = [];
      for (let p = 1; rows.length < Math.min(data.total, EXPORT_MAX); p++) {
        const chunk = await listIndexingUrls({
          data: {
            projectId,
            ...where,
            search: search || undefined,
            sort: sort.field,
            dir: sort.dir,
            page: p,
            size: EXPORT_PAGE,
          },
        });
        rows.push(...chunk.rows);
        if (chunk.rows.length < EXPORT_PAGE) break;
      }
      await exportRows({
        format,
        feature: "page_indexing",
        filename: `page-indexing-${host ?? "site"}`,
        headers: [
          "URL",
          "Status",
          "Reason",
          "Source",
          "URL Inspection result",
          "Submitted in a sitemap",
          "Last crawled",
          "Crawled as",
          "Page fetch",
          "Crawl allowed?",
          "Indexing allowed?",
          "Google-selected canonical",
          "User-declared canonical",
          "Enhancements",
          "Previous reason",
          "Reason changed",
          "Inspected",
          "Total clicks (90 days)",
          "Total impressions (90 days)",
        ],
        rows: rows.map((row) => [
          row.url,
          INDEXING_STATUS_LABEL[row.status],
          row.coverageState,
          row.source,
          gscLabel("verdict", row.verdict),
          row.inSitemap ? "Yes" : "No",
          row.lastCrawlTime,
          gscLabel("crawledAs", row.crawledAs),
          gscLabel("pageFetch", row.pageFetchState),
          gscLabel("robotsTxt", row.robotsTxtState),
          gscLabel("indexingState", row.indexingState),
          row.googleCanonical,
          row.userCanonical,
          row.richResultsVerdict && gscLabel("verdict", row.richResultsVerdict),
          row.previousCoverageState,
          row.coverageChangedAt,
          row.inspectedAt,
          row.clicks,
          row.impressions,
        ]),
      });
    } catch {
      toast.error("Could not export the pages");
    } finally {
      setExporting(false);
    }
  };

  return (
    <Panel>
      <PanelHead
        title="Pages"
        count={data ? fmtInt(data.total) : undefined}
        actions={
          <ExportMenu
            label={`Export ${data ? fmtInt(data.total) : ""} pages`}
            onExport={(format) => void runExport(format)}
            disabled={!data || data.total === 0 || exporting}
          />
        }
      >
        <Seg
          label="Status"
          size="sm"
          value={quick}
          onChange={(value) => {
            if (value === "all") onFilter({});
            else if (value) {
              onFilter({ status: value, label: INDEXING_STATUS_LABEL[value] });
            }
          }}
          options={QUICK}
        />
        {filter.label && !onlyStatus ? (
          <span className="o-chip ix-chip">
            <span className="max-w-72 truncate">{filter.label}</span>
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => onFilter({})}
            >
              <XIcon aria-hidden />
            </button>
          </span>
        ) : null}
        <label className="ix-search">
          <MagnifyingGlassIcon aria-hidden />
          <input
            className="o-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Filter by URL"
            aria-label="Filter pages by URL"
          />
        </label>
      </PanelHead>
      {reason ? (
        <div className="ix-explain">
          <b>{filter.coverageState}</b>
          <span>{reason.meaning}</span>
          <span>
            <b>Fix:</b> {reason.fix}
          </span>
        </div>
      ) : null}
      {query.isError ? (
        <SectionMessage title="Couldn't load pages" tone="bad" compact divider>
          Try again in a moment.
        </SectionMessage>
      ) : data && data.total === 0 ? (
        <SectionMessage title="No pages match" compact divider>
          Clear the filter or the search to see every page.
        </SectionMessage>
      ) : (
        <>
          <DataGrid
            label="Pages"
            columns={columns}
            rows={data?.rows ?? []}
            getRowId={(row) => row.id}
            sort={sort}
            onSort={(field) =>
              isPageSort(field) &&
              setSort((prev) => ({
                field,
                dir:
                  prev.field === field && prev.dir === "desc" ? "asc" : "desc",
              }))
            }
            currentRowId={openUrlId}
            onRowOpen={(row) => onOpen(row.id)}
          />
          <Pager page={page} pageCount={pageCount} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}
