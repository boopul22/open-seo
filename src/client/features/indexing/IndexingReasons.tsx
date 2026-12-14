import {
  DataGrid,
  Panel,
  PanelHead,
  SectionMessage,
  fmtInt,
  type GridColumn,
} from "@/client/components/optic";
import { CheckCircleIcon } from "@phosphor-icons/react";
import type { IndexingReport, PageFilter, Reason } from "./indexingQueries";

type OnShow = (filter: PageFilter) => void;

/** The last 30 days of one reason, as a line. */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="ix-dim">—</span>;
  const max = Math.max(...values, 1);
  const width = 72;
  const height = 20;
  const points = values
    .map(
      (v, i) =>
        `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`,
    )
    .join(" ");
  return (
    <svg
      className="ix-spark"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden
    >
      <polyline points={points} fill="none" strokeWidth="1.5" />
    </svg>
  );
}

function Change({ value }: { value: number | null }) {
  if (value === null || value === 0) return <span className="ix-dim">—</span>;
  return (
    <span className={value > 0 ? "ix-up" : "ix-down"}>
      {value > 0 ? "+" : "−"}
      {fmtInt(Math.abs(value))}
    </span>
  );
}

function reasonColumns(
  withSource: boolean,
  withHistory: boolean,
): GridColumn<Reason>[] {
  return [
    {
      id: "reason",
      header: "Reason",
      width: "minmax(240px, 1fr)",
      cell: (row) => (
        <span className="ix-reason-name" title={row.meaning ?? undefined}>
          {row.coverageState}
        </span>
      ),
    },
    ...(withSource
      ? [
          {
            id: "source",
            header: "Source",
            width: "120px",
            hideBelow: 720,
            cell: (row: Reason) => row.source,
          },
        ]
      : []),
    // Trend and weekly change need more than one daily check.
    ...(withHistory
      ? ([
          {
            id: "trend",
            header: "Trend",
            width: "96px",
            hideBelow: 860,
            help: "Affected pages per day, last 30 days",
            cell: (row) => <Sparkline values={row.trend} />,
          },
          {
            id: "change",
            header: "7 days",
            width: "72px",
            align: "end",
            hideBelow: 640,
            help: "Change in affected pages since a week ago",
            cell: (row) => <Change value={row.changeWeek} />,
          },
        ] satisfies GridColumn<Reason>[])
      : []),
    {
      id: "sitemap",
      header: "Submitted",
      width: "88px",
      align: "end",
      hideBelow: 960,
      cell: (row) => fmtInt(row.inSitemap),
    },
    {
      id: "pages",
      header: "Pages",
      width: "80px",
      align: "end",
      cell: (row) => <b className="o-tnum">{fmtInt(row.pages)}</b>,
    },
  ];
}

function ReasonGrid({
  label,
  rows,
  withSource,
  withHistory,
  onShow,
}: {
  label: string;
  rows: Reason[];
  withSource: boolean;
  withHistory: boolean;
  onShow: OnShow;
}) {
  return (
    <DataGrid
      label={label}
      columns={reasonColumns(withSource, withHistory)}
      rows={rows}
      getRowId={(row) => row.coverageState}
      onRowOpen={(row) =>
        onShow({ coverageState: row.coverageState, label: row.coverageState })
      }
    />
  );
}

/** "Why pages aren't indexed", as Search Console shows it. */
export function NotIndexedPanel({
  report,
  onShow,
}: {
  report: IndexingReport;
  onShow: OnShow;
}) {
  const rows = report.reasons.filter((r) => r.status === "not_indexed");
  return (
    <Panel>
      <PanelHead
        title="Why pages aren't indexed"
        count={fmtInt(rows.reduce((n, r) => n + r.pages, 0))}
      />
      {rows.length === 0 ? (
        <SectionMessage
          icon={CheckCircleIcon}
          title="Every inspected page is indexed"
          compact
          divider
        />
      ) : (
        <ReasonGrid
          label="Reasons pages aren't indexed"
          rows={rows}
          withSource
          withHistory={report.trend.length > 1}
          onShow={onShow}
        />
      )}
    </Panel>
  );
}

/** Indexed, but Search Console flags how the result shows. */
export function AppearancePanel({
  report,
  onShow,
}: {
  report: IndexingReport;
  onShow: OnShow;
}) {
  const rows = report.reasons.filter((r) => r.appearance);
  if (rows.length === 0) return null;
  return (
    <Panel>
      <PanelHead
        title="Improve page appearance"
        count={fmtInt(rows.reduce((n, r) => n + r.pages, 0))}
      />
      <ReasonGrid
        label="Indexed pages whose appearance can improve"
        rows={rows}
        withSource
        withHistory={report.trend.length > 1}
        onShow={onShow}
      />
    </Panel>
  );
}

/** How the indexed pages got there. */
export function IndexedPanel({
  report,
  onShow,
}: {
  report: IndexingReport;
  onShow: OnShow;
}) {
  const rows = report.reasons.filter(
    (r) => r.status === "indexed" && !r.appearance,
  );
  if (rows.length === 0) return null;
  return (
    <Panel>
      <PanelHead
        title="Indexed pages"
        count={fmtInt(rows.reduce((n, r) => n + r.pages, 0))}
      />
      <ReasonGrid
        label="Indexed pages"
        rows={rows}
        withSource={false}
        withHistory={report.trend.length > 1}
        onShow={onShow}
      />
    </Panel>
  );
}
