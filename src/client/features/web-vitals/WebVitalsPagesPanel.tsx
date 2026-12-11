import { useState } from "react";
import { sort } from "remeda";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  PlusIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { cn } from "cn";
import {
  Btn,
  DataGrid,
  Panel,
  PanelHead,
  SectionMessage,
  type GridColumn,
} from "@/client/components/optic";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  addWebVitalsPage,
  removeWebVitalsPage,
} from "@/serverFunctions/webVitals";
import {
  PSI_CATEGORY_LABELS,
  formatMetricValue,
  normalizeTrackedPageUrl,
  type CruxMetric,
  type PsiStrategy,
  type Rating,
} from "@/shared/web-vitals";
import {
  RATING_LABEL,
  ScoreRing,
  psiReportUrl,
  ratingClass,
  shortUrl,
} from "./WebVitalsParts";
import {
  FORM_FACTOR,
  webVitalsQueryOptions,
  type CruxTarget,
  type Device,
  type Overview,
} from "./webVitalsQueries";

/* The Web Vitals tab's pages table and its top fixes. */

function fmtDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

type PageRow = {
  id: string;
  pageId: string | null;
  url: string;
  psi: Overview["psi"][number] | undefined;
  crux: CruxTarget | undefined;
};

function cruxStatus(target: CruxTarget | undefined): Rating | null {
  if (!target) return null;
  const core = target.metrics.filter((m) =>
    (["lcp", "inp", "cls"] as CruxMetric[]).includes(m.metric),
  );
  if (core.length === 0) return null;
  if (core.some((m) => m.rating === "poor")) return "poor";
  if (core.some((m) => m.rating === "needs-improvement"))
    return "needs-improvement";
  return "good";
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
  const queryClient = useQueryClient();
  const options = webVitalsQueryOptions(projectId);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (url: string) => addWebVitalsPage({ data: { projectId, url } }),
    onSuccess: () => {
      setDraft("");
      void queryClient.invalidateQueries(options);
    },
    meta: { errorToast: false },
  });
  const remove = useMutation({
    mutationFn: (pageId: string) =>
      removeWebVitalsPage({ data: { projectId, pageId } }),
    onSettled: () => void queryClient.invalidateQueries(options),
  });

  const strategy: PsiStrategy = device;
  const urls = [
    { id: "home", pageId: null, url: overview.homeUrl ?? "" },
    ...overview.pages.map((p) => ({ id: p.id, pageId: p.id, url: p.url })),
  ];
  const rows: PageRow[] = urls.map((page) => ({
    ...page,
    psi: overview.psi.find(
      (r) => r.url === page.url && r.strategy === strategy,
    ),
    crux: overview.crux.find(
      (t) =>
        t.scope === "page" &&
        t.url === page.url &&
        t.formFactor === FORM_FACTOR[device],
    ),
  }));

  const scoreColumn = (
    category: "performance" | "seo" | "accessibility" | "bestPractices",
  ): GridColumn<PageRow> => ({
    id: category,
    header: PSI_CATEGORY_LABELS[category],
    width: "minmax(84px, 110px)",
    align: "end",
    hideBelow: category === "performance" ? undefined : 760,
    cell: (row) => {
      const c = row.psi?.categories.find((x) => x.category === category);
      if (row.psi?.errorMessage)
        return category === "performance" ? (
          <span className="o-wv-err" title={row.psi.errorMessage}>
            Failed
          </span>
        ) : null;
      return (
        <span className="o-wv-score-cell">
          {c?.change ? (
            <span
              className={cn(
                "o-wv-mini-delta",
                c.change > 0 ? "o-up" : "o-down",
              )}
            >
              {c.change > 0 ? `+${c.change}` : c.change}
            </span>
          ) : null}
          <ScoreRing
            score={c?.score ?? null}
            label={PSI_CATEGORY_LABELS[category]}
            size={34}
          />
        </span>
      );
    },
  });

  const columns: GridColumn<PageRow>[] = [
    {
      id: "url",
      header: "Page",
      width: "minmax(160px, 1fr)",
      cell: (row) => (
        <span className="o-wv-page">
          <span className="o-wv-page-url" title={row.url}>
            {shortUrl(row.url)}
          </span>
          {row.pageId === null ? <span className="o-wv-tag">Home</span> : null}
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
      help: "Core Web Vitals for this page from real Chrome users. Pages with little traffic have none.",
      width: "minmax(150px, 190px)",
      hideBelow: 560,
      cell: (row) => {
        const status = cruxStatus(row.crux);
        return status ? (
          <span className="o-wv-status">
            <span className={cn("o-wv-dot", ratingClass(status))} />
            {RATING_LABEL[status]}
          </span>
        ) : (
          <span className="o-wv-none">No data</span>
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
          href={psiReportUrl(row.url, strategy)}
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

  const full = overview.pages.length >= overview.maxPages;
  const submit = () => {
    if (!overview.domain) return;
    const normalized = normalizeTrackedPageUrl(overview.domain, draft);
    if ("error" in normalized) {
      setDraftError(normalized.error);
      return;
    }
    setDraftError(null);
    add.mutate(normalized.url);
  };

  return (
    <Panel labelledBy="wv-pages">
      <PanelHead
        id="wv-pages"
        title="Pages"
        count={`${rows.length} of ${overview.maxPages + 1}`}
        actions={
          overview.psiCheckedAt ? (
            <span className="o-wv-meta">
              PageSpeed {device}, checked {fmtDate(overview.psiCheckedAt)}
            </span>
          ) : null
        }
      />
      <DataGrid
        label="Checked pages"
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        rowActions={
          overview.pages.length === 0
            ? undefined
            : (row) =>
                row.pageId ? (
                  <button
                    type="button"
                    className="o-btn o-btn-quiet o-sm o-icon-btn"
                    aria-label={`Stop checking ${row.url}`}
                    title="Stop checking this page"
                    onClick={() => remove.mutate(row.pageId!)}
                  >
                    <TrashIcon aria-hidden />
                  </button>
                ) : null
        }
        actionsWidth="44px"
      />
      {full ? (
        <p className="o-wv-foot">
          Checking the home page and {overview.maxPages} more, the most a
          project can have.
        </p>
      ) : (
        <form
          className="o-wv-add"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <input
            className="o-input"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setDraftError(null);
            }}
            placeholder={`https://${overview.domain}/pricing`}
            aria-label="Page URL to check"
            aria-invalid={draftError ? true : undefined}
          />
          <Btn
            type="submit"
            icon={<PlusIcon aria-hidden />}
            pending={add.isPending}
            disabled={!draft.trim()}
          >
            Add page
          </Btn>
          {draftError || add.isError ? (
            <p className="o-wv-add-error" role="alert">
              {draftError ??
                getStandardErrorMessage(add.error, "Could not add the page.")}
            </p>
          ) : (
            <p className="o-wv-add-hint">
              Up to {overview.maxPages} pages besides the home page. New pages
              are checked from the next run.
            </p>
          )}
        </form>
      )}
    </Panel>
  );
}

export function FixesPanel({
  overview,
  device,
}: {
  overview: Overview;
  device: Device;
}) {
  const fixes = new Map<
    string,
    {
      title: string;
      savingsMs: number;
      pages: string[];
      displayValue: string | null;
    }
  >();
  for (const result of overview.psi) {
    if (result.strategy !== device) continue;
    for (const o of result.opportunities) {
      const fix = fixes.get(o.auditId) ?? {
        title: o.title,
        savingsMs: 0,
        pages: [],
        displayValue: null,
      };
      fix.pages.push(result.url);
      if ((o.savingsMs ?? 0) >= fix.savingsMs) {
        fix.savingsMs = o.savingsMs ?? 0;
        fix.displayValue = o.displayValue;
      }
      fixes.set(o.auditId, fix);
    }
  }
  const sorted = sort(
    [...fixes.entries()],
    ([, a], [, b]) =>
      b.savingsMs - a.savingsMs || b.pages.length - a.pages.length,
  );
  return (
    <Panel labelledBy="wv-fixes">
      <PanelHead
        id="wv-fixes"
        title="Top fixes"
        count={sorted.length || undefined}
      />
      {sorted.length === 0 ? (
        <SectionMessage
          icon={CheckCircleIcon}
          title="Nothing to fix"
          compact
          divider
        >
          PageSpeed Insights found no speed improvements on {device}.
        </SectionMessage>
      ) : (
        <ol className="o-wv-fixes">
          {sorted.map(([id, fix]) => (
            <li key={id}>
              <div className="o-wv-fix-main">
                <span className="o-wv-fix-title">{fix.title}</span>
                <span className="o-wv-fix-pages" title={fix.pages.join("\n")}>
                  {fix.pages.length === 1
                    ? shortUrl(fix.pages[0])
                    : `${fix.pages.length} pages`}
                </span>
              </div>
              <span className="o-wv-fix-save o-tnum">
                {fix.savingsMs > 0
                  ? `~${formatMetricValue("lcp", fix.savingsMs)}`
                  : (fix.displayValue ?? "")}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
