import { useMemo, useState } from "react";
import { sort as sortBy } from "remeda";
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  MagnifyingGlassIcon,
} from "@phosphor-icons/react";
import { cn } from "cn";
import {
  Btn,
  DataGrid,
  Panel,
  PanelHead,
  SectionMessage,
  Seg,
  type GridColumn,
  type GridSort,
} from "@/client/components/optic";
import { PSI_CATEGORY_LABELS, formatMetricValue } from "@/shared/web-vitals";
import {
  RATING_LABEL,
  ScoreRing,
  psiReportUrl,
  ratingClass,
  shortUrl,
} from "./WebVitalsParts";
import { AddPageForm, RemovePage } from "./WebVitalsPageEdit";
import type { Device, Overview } from "./webVitalsQueries";

/* The Web Vitals tab's table of every checked page. */

const PAGE_SIZE = 50;

function fmtDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export type Page = Overview["pages"][number];
type Filter = "all" | "slow" | "poor-field" | "failed";
type ScoreKey = "performance" | "seo" | "accessibility" | "bestPractices";

const RATING_ORDER = { good: 0, "needs-improvement": 1, poor: 2 } as const;

function pageScores(page: Page, device: Device) {
  return device === "mobile" ? page.mobile : page.desktop;
}

function pageField(page: Page, device: Device) {
  return device === "mobile" ? page.cruxPhone : page.cruxDesktop;
}

/** Sort value: unchecked pages last whichever way the column is sorted. */
function sortValue(page: Page, device: Device, field: string): number | null {
  if (field === "crux") {
    const crux = pageField(page, device);
    return crux ? RATING_ORDER[crux.rating] : null;
  }
  const scores = pageScores(page, device);
  if (!scores || scores.errorMessage) return null;
  return scores[field as ScoreKey];
}

function matches(page: Page, device: Device, filter: Filter) {
  const scores = pageScores(page, device);
  if (filter === "failed") return Boolean(scores?.errorMessage);
  if (filter === "slow") {
    return (
      scores?.performance !== null &&
      scores?.performance !== undefined &&
      scores.performance < 50
    );
  }
  if (filter === "poor-field")
    return pageField(page, device)?.rating === "poor";
  return true;
}

export function PagesPanel({
  projectId,
  overview,
  device,
}: {
  projectId: string;
  overview: Overview;
  device: Device;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<GridSort>({
    field: "performance",
    dir: "asc",
  });
  const [shown, setShown] = useState(PAGE_SIZE);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const rows = overview.pages.filter(
      (page) =>
        matches(page, device, filter) &&
        (!query || page.url.toLowerCase().includes(query)),
    );
    const dir = sort.dir === "asc" ? 1 : -1;
    return sortBy(rows, (a, b) => {
      const va = sortValue(a, device, sort.field);
      const vb = sortValue(b, device, sort.field);
      if (va === null && vb === null) return a.url.localeCompare(b.url);
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * dir || a.url.localeCompare(b.url);
    });
  }, [overview.pages, device, filter, search, sort]);

  const counts = useMemo(
    () => ({
      slow: overview.pages.filter((p) => matches(p, device, "slow")).length,
      poorField: overview.pages.filter((p) => matches(p, device, "poor-field"))
        .length,
      failed: overview.pages.filter((p) => matches(p, device, "failed")).length,
    }),
    [overview.pages, device],
  );

  const columns = pageColumns(device);
  const hasManual = overview.pages.some((p) => p.source === "manual");

  return (
    <Panel labelledBy="wv-pages">
      <PanelHead
        id="wv-pages"
        title="Pages"
        count={overview.pages.length}
        actions={
          overview.psiCheckedAt ? (
            <span className="o-wv-meta">
              Every page in the sitemap · PageSpeed {device}, checked{" "}
              {fmtDate(overview.psiCheckedAt)}
            </span>
          ) : (
            <span className="o-wv-meta">Every page in the sitemap</span>
          )
        }
      />
      <div className="o-wv-pages-tools">
        <label className="o-wv-search">
          <MagnifyingGlassIcon aria-hidden />
          <input
            className="o-input"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setShown(PAGE_SIZE);
            }}
            placeholder="Filter by URL"
            aria-label="Filter pages by URL"
          />
        </label>
        <Seg
          label="Show"
          size="sm"
          value={filter}
          onChange={(value) => {
            setFilter(value);
            setShown(PAGE_SIZE);
          }}
          options={[
            { value: "all", label: `All ${overview.pages.length}` },
            { value: "slow", label: `Slow ${counts.slow}` },
            { value: "poor-field", label: `Poor field ${counts.poorField}` },
            { value: "failed", label: `Failed ${counts.failed}` },
          ]}
        />
      </div>
      {filtered.length === 0 ? (
        <SectionMessage icon={CheckCircleIcon} title="No pages" compact divider>
          No page matches this filter.
        </SectionMessage>
      ) : (
        <DataGrid
          label="Checked pages"
          columns={columns}
          rows={filtered.slice(0, shown)}
          getRowId={(row) => row.url}
          sort={sort}
          onSort={(field) =>
            setSort((current) => ({
              field,
              dir:
                current.field === field && current.dir === "asc"
                  ? "desc"
                  : "asc",
            }))
          }
          rowActions={
            hasManual
              ? (row) => <RemovePage projectId={projectId} page={row} />
              : undefined
          }
          actionsWidth="44px"
        />
      )}
      {filtered.length > shown ? (
        <div className="o-wv-more">
          <Btn size="sm" onClick={() => setShown((n) => n + PAGE_SIZE * 4)}>
            Show more ({filtered.length - shown} left)
          </Btn>
        </div>
      ) : null}
      <AddPageForm projectId={projectId} overview={overview} />
    </Panel>
  );
}

function pageColumns(device: Device): GridColumn<Page>[] {
  const scoreColumn = (category: ScoreKey): GridColumn<Page> => ({
    id: category,
    header: PSI_CATEGORY_LABELS[category],
    width: "minmax(84px, 110px)",
    align: "end",
    sortable: true,
    hideBelow: category === "performance" ? undefined : 760,
    cell: (row) => {
      const scores = pageScores(row, device);
      if (scores?.errorMessage)
        return category === "performance" ? (
          <span className="o-wv-err" title={scores.errorMessage}>
            Failed
          </span>
        ) : null;
      const change =
        category === "performance" ? scores?.performanceChange : null;
      return (
        <span className="o-wv-score-cell">
          {change ? (
            <span
              className={cn("o-wv-mini-delta", change > 0 ? "o-up" : "o-down")}
            >
              {change > 0 ? `+${change}` : change}
            </span>
          ) : null}
          <ScoreRing
            score={scores?.[category] ?? null}
            label={PSI_CATEGORY_LABELS[category]}
            size={34}
          />
        </span>
      );
    },
  });
  return [
    {
      id: "url",
      header: "Page",
      width: "minmax(160px, 1fr)",
      cell: (row) => (
        <span className="o-wv-page">
          <span className="o-wv-page-url" title={row.url}>
            {shortUrl(row.url)}
          </span>
          {row.source === "home" ? (
            <span className="o-wv-tag">Home</span>
          ) : row.source === "manual" ? (
            <span className="o-wv-tag">Added</span>
          ) : null}
        </span>
      ),
    },
    scoreColumn("performance"),
    scoreColumn("seo"),
    scoreColumn("accessibility"),
    scoreColumn("bestPractices"),
    {
      id: "crux",
      header: "Field data",
      help: "Core Web Vitals for this page from real Chrome users (LCP, INP, CLS at the 75th percentile). Pages with little traffic have none.",
      width: "minmax(150px, 210px)",
      sortable: true,
      hideBelow: 560,
      cell: (row) => {
        const field = pageField(row, device);
        if (!field) return <span className="o-wv-none">No data</span>;
        const detail = [
          field.lcp !== null
            ? `LCP ${formatMetricValue("lcp", field.lcp)}`
            : null,
          field.inp !== null
            ? `INP ${formatMetricValue("inp", field.inp)}`
            : null,
          field.cls !== null
            ? `CLS ${formatMetricValue("cls", field.cls)}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <span className="o-wv-status" title={detail}>
            <span className={cn("o-wv-dot", ratingClass(field.rating))} />
            {RATING_LABEL[field.rating]}
          </span>
        );
      },
    },
    {
      id: "report",
      header: "",
      width: "44px",
      align: "end",
      cell: (row) => (
        <a
          className="o-btn o-btn-quiet o-sm o-icon-btn"
          href={psiReportUrl(row.url, device)}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open the PageSpeed Insights report for ${row.url}`}
          title="Full PageSpeed Insights report"
        >
          <ArrowSquareOutIcon aria-hidden />
        </a>
      ),
    },
  ];
}
