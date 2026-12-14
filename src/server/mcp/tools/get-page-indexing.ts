import { z } from "zod";
import { IndexingService } from "@/server/features/gsc/indexing/IndexingService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import { buildConnectGscUrl } from "@/server/mcp/urls";
import {
  gscLabel,
  INDEXING_STATUS_LABEL,
  INDEXING_STATUSES,
} from "@/shared/gsc-indexing";

const PAGE_FETCH_STATES = [
  "SUCCESSFUL",
  "SOFT_404",
  "BLOCKED_ROBOTS_TXT",
  "NOT_FOUND",
  "ACCESS_DENIED",
  "SERVER_ERROR",
  "REDIRECT_ERROR",
  "ACCESS_FORBIDDEN",
  "BLOCKED_4XX",
  "INTERNAL_CRAWL_ERROR",
  "INVALID_URL",
] as const;

const inputSchema = {
  projectId: projectIdSchema,
  url: z
    .string()
    .max(2000)
    .optional()
    .describe(
      "One URL's full URL Inspection result as stored (Discovery, Crawl, Indexing, Enhancements, AMP), instead of the report. Must be a page the report knows.",
    ),
  status: z
    .enum(INDEXING_STATUSES)
    .optional()
    .describe(
      "List pages with this status: indexed, not_indexed, unknown ('URL is unknown to Google'), unchecked (not inspected yet) or error (inspection failed). Omit, with no other filter, for the report only.",
    ),
  reason: z
    .string()
    .max(200)
    .optional()
    .describe(
      "List pages with this exact reason, as Search Console words it (e.g. 'Crawled - currently not indexed', 'Excluded by ‘noindex’ tag').",
    ),
  pageFetch: z
    .enum(PAGE_FETCH_STATES)
    .optional()
    .describe(
      "List pages whose last crawl ended with this Page fetch result (URL Inspection's pageFetchState).",
    ),
  submitted: z
    .boolean()
    .optional()
    .describe(
      "true: All submitted pages (listed in a sitemap). false: Unsubmitted pages only.",
    ),
  withImpressions: z
    .boolean()
    .optional()
    .describe("Only pages with impressions in the last 90 days."),
  enhancement: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Only pages with this enhancement (rich result type, e.g. 'Breadcrumbs').",
    ),
  search: z
    .string()
    .max(500)
    .optional()
    .describe("Only pages whose URL contains this text."),
  canonicalMismatch: z
    .boolean()
    .optional()
    .describe(
      "Only pages whose Google-selected canonical differs from the user-declared canonical.",
    ),
  changed: z
    .boolean()
    .optional()
    .describe("Only pages whose reason changed in the last 7 days."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe("Pages to list, most impressions first. Defaults to 50."),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;
type Scope = { projectId: string; organizationId: string };

function listRequested(args: Args) {
  return (
    args.status !== undefined ||
    args.reason !== undefined ||
    args.pageFetch !== undefined ||
    args.submitted !== undefined ||
    args.withImpressions !== undefined ||
    args.enhancement !== undefined ||
    args.search !== undefined ||
    args.canonicalMismatch !== undefined ||
    args.changed !== undefined
  );
}

const day = (value: string | null | undefined) => value?.slice(0, 10) ?? "N/A";

/** One URL, laid out like Search Console's URL Inspection page. */
async function urlDetailText(scope: Scope, url: string) {
  const match = await IndexingService.listUrls(scope, {
    search: url,
    size: 20,
  });
  const row = match.rows.find((candidate) => candidate.url === url);
  if (!row) return null;
  const detail = await IndexingService.getUrl(scope, row.id);
  const lines = [
    `# URL Inspection · ${detail.url}`,
    `Page indexing: ${INDEXING_STATUS_LABEL[detail.status]}${detail.coverageState ? ` · ${detail.coverageState}` : ""}${detail.source ? ` (Source: ${detail.source})` : ""}`,
    `Result: ${gscLabel("verdict", detail.verdict)} · Inspected ${day(detail.inspectedAt)}`,
  ];
  if (detail.reason) {
    lines.push(
      `Meaning: ${detail.reason.meaning}`,
      `Fix: ${detail.reason.fix}`,
    );
  }
  if (detail.inspectError)
    lines.push(`Inspection failed: ${detail.inspectError}`);
  if (detail.previousCoverageState) {
    lines.push(
      `Previous reason: ${detail.previousCoverageState} (changed ${day(detail.coverageChangedAt)})`,
    );
  }
  lines.push(
    "",
    "## Discovery",
    `Sitemaps: ${detail.sitemaps.join(", ") || "N/A"}`,
    `Referring page: ${detail.referringUrls.join(", ") || "N/A"}`,
    "",
    "## Crawl",
    `Last crawl: ${detail.lastCrawlTime ?? "N/A"}`,
    `Crawled as: ${gscLabel("crawledAs", detail.crawledAs)}`,
    `Crawl allowed?: ${gscLabel("robotsTxt", detail.robotsTxtState)}`,
    `Page fetch: ${gscLabel("pageFetch", detail.pageFetchState)}`,
    `Indexing allowed?: ${gscLabel("indexingState", detail.indexingState)}`,
    "",
    "## Indexing",
    `User-declared canonical: ${detail.userCanonical ?? "N/A"}`,
    `Google-selected canonical: ${detail.googleCanonical ?? "N/A"}`,
    "",
    "## Performance, last 90 days",
    `Total clicks ${detail.clicks} · Total impressions ${detail.impressions} · Submitted in a sitemap: ${detail.inSitemap ? "Yes" : "No"}`,
    "",
    "## Enhancements",
    detail.richResults.length === 0
      ? "No enhancements detected"
      : detail.richResults
          .map((item) =>
            item.message
              ? `${item.type}: ${gscLabel("severity", item.severity)} · ${item.message}`
              : `${item.type}: Valid`,
          )
          .join("\n"),
  );
  if (detail.amp) {
    lines.push(
      "",
      "## AMP",
      `${detail.amp.ampUrl ?? "N/A"} · ${gscLabel("verdict", detail.amp.verdict)}`,
    );
  }
  if (detail.inspectionLink) {
    lines.push("", `Open URL Inspection: ${detail.inspectionLink}`);
  }
  return { text: lines.join("\n"), detail };
}

function breakdown(
  title: string,
  kind: Parameters<typeof gscLabel>[0],
  rows: { value: string | null; pages: number }[],
) {
  if (rows.length === 0) return [];
  return [
    "",
    `## ${title}`,
    formatMcpTable(rows, [
      { header: title.toLowerCase(), value: (r) => gscLabel(kind, r.value) },
      { header: "pages", value: (r) => r.pages },
    ]),
  ];
}

export const getPageIndexingTool = {
  name: "get_page_indexing",
  config: {
    title: "Get page indexing (Search Console)",
    description:
      "Search Console's Page indexing report for the project's connected property, rebuilt from the URL Inspection API. Returns Indexed / Not indexed / URL is unknown to Google counts, 'Why pages aren't indexed' (every reason with Source: Website or Google systems, what it means, how to fix it, and its 7-day change), 'Improve page appearance', the indexed-page reasons, the daily indexed vs not indexed trend, the Crawl breakdown (last crawl recency, Page fetch, Crawled as, Crawl allowed?, Indexing allowed?) and Enhancement issues. Pass url for one page's full URL Inspection result (Discovery, Crawl, Indexing, Enhancements). Pass status, reason, pageFetch, submitted, withImpressions, enhancement, search, canonicalMismatch or changed to list the pages behind a number. OpenSEO inspects every page from the site's sitemaps and Search Analytics once a day, up to 1,800 a day per property (Google allows 2,000), so a large site fills in over several days; run_page_indexing_check starts a check now. For a live check of specific URLs, use inspect_urls. Uses no credits.",
    inputSchema,
    outputSchema: z.looseObject({
      ok: z.boolean(),
      reason: z.string().optional(),
      connectUrl: z.string().optional(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const scope = {
      projectId: args.projectId,
      organizationId: context.auth.organizationId,
    };
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/indexing`,
    );
    const report = await IndexingService.getReport(scope);
    if (!report.connected) {
      const connectUrl = buildConnectGscUrl(
        context.baseUrl,
        args.projectId,
        Boolean(context.auth.guestClaimToken),
      );
      return mcpResponse({
        text: `Search Console is not connected for this project. Connect it here: ${connectUrl}`,
        meta,
        structuredContent: { ok: false, reason: "not_connected", connectUrl },
      });
    }

    if (args.url) {
      const found = await urlDetailText(scope, args.url.trim());
      if (!found) {
        return mcpResponse({
          text: `${args.url} isn't one of the ${report.totals.known} pages the Page indexing report knows (from sitemaps and Search Analytics). Use inspect_urls for a live check of any URL.`,
          meta,
          structuredContent: { ok: false, reason: "url_not_known" },
        });
      }
      return mcpResponse({
        text: found.text,
        meta,
        structuredContent: { ok: true, url: found.detail },
      });
    }

    const t = report.totals;
    const lines = [
      `# Page indexing · ${report.siteUrl}`,
      t.inspected === 0
        ? report.runProgress
          ? `The first check is running (${report.runProgress.done} of ${report.runProgress.total} URLs inspected).`
          : "No URLs inspected yet. The daily check starts within a few minutes of connecting Search Console."
        : `${INDEXING_STATUS_LABEL.indexed} ${t.indexed} · ${INDEXING_STATUS_LABEL.not_indexed} ${t.notIndexed} · ${INDEXING_STATUS_LABEL.unknown} ${t.unknown} · ${INDEXING_STATUS_LABEL.unchecked} ${t.unchecked} · ${INDEXING_STATUS_LABEL.error} ${t.errors} (of ${t.known} known pages; ${t.inSitemap} submitted in a sitemap). Inspected ${day(t.oldestInspectedAt)} to ${day(t.newestInspectedAt)}.`,
      `Google-selected canonical differs from user-declared: ${t.canonicalMismatch} · Reason changed in the last 7 days: ${t.changedThisWeek}`,
      `URL Inspection quota today: ${report.quota.usedToday} of ${report.quota.googleLimit} (Google's daily limit per property).`,
    ];
    if (report.lastRun) {
      lines.push(
        `Last check: ${report.lastRun.status}, started ${report.lastRun.startedAt.slice(0, 16)}${report.lastRun.errorMessage ? ` · ${report.lastRun.errorMessage}` : ""}`,
      );
    }
    for (const [title, status] of [
      ["Why pages aren't indexed", "not_indexed"],
      ["Why pages are indexed", "indexed"],
      ["URL is unknown to Google", "unknown"],
    ] as const) {
      const rows = report.reasons.filter((r) => r.status === status);
      if (rows.length === 0) continue;
      lines.push(
        "",
        `## ${title}`,
        formatMcpTable(rows, [
          { header: "reason", value: (r) => r.coverageState },
          { header: "source", value: (r) => r.source },
          { header: "pages", value: (r) => r.pages },
          { header: "7-day change", value: (r) => r.changeWeek },
          { header: "submitted", value: (r) => r.inSitemap },
          { header: "with impressions", value: (r) => r.withImpressions },
          { header: "fix", value: (r) => r.fix, format: truncatedCell(140) },
        ]),
      );
    }
    const appearance = report.reasons.filter((r) => r.appearance);
    if (appearance.length > 0) {
      lines.push(
        "",
        "## Improve page appearance",
        formatMcpTable(appearance, [
          { header: "reason", value: (r) => r.coverageState },
          { header: "pages", value: (r) => r.pages },
        ]),
      );
    }
    const trend = report.trend.filter(
      (point) => point.indexed + point.notIndexed + point.unknown > 0,
    );
    if (trend.length > 0) {
      lines.push(
        "",
        "## Trend (last 14 days with data)",
        formatMcpTable(trend.slice(-14), [
          { header: "day", value: (r) => r.day },
          { header: "indexed", value: (r) => r.indexed },
          { header: "not indexed", value: (r) => r.notIndexed },
          { header: "unknown to Google", value: (r) => r.unknown },
        ]),
      );
    }
    const c = report.crawl;
    lines.push(
      "",
      "## Crawl",
      `Last crawled: within 7 days ${c.last7Days} · 30 days ${c.last30Days} · 90 days ${c.last90Days} · ever ${c.ever}`,
      ...breakdown("Page fetch", "pageFetch", c.fetchStates),
      ...breakdown("Crawled as", "crawledAs", c.crawledAs),
      ...breakdown("Crawl allowed?", "robotsTxt", c.robotsTxt),
      ...breakdown("Indexing allowed?", "indexingState", c.indexingAllowed),
    );
    if (report.richResults.types.length > 0) {
      lines.push(
        "",
        "## Enhancements",
        formatMcpTable(report.richResults.types, [
          { header: "enhancement", value: (r) => r.type },
          { header: "valid", value: (r) => r.pages - r.errorPages },
          { header: "invalid", value: (r) => r.errorPages },
          { header: "with non-critical issues", value: (r) => r.warningPages },
        ]),
      );
    }
    if (report.richResults.issues.length > 0) {
      lines.push(
        "",
        "## Enhancement issues",
        formatMcpTable(report.richResults.issues, [
          { header: "enhancement", value: (r) => r.type },
          {
            header: "severity",
            value: (r) => gscLabel("severity", r.severity),
          },
          { header: "issue", value: (r) => r.message },
          { header: "pages", value: (r) => r.pages },
        ]),
      );
    }

    let pages = null;
    if (listRequested(args)) {
      pages = await IndexingService.listUrls(scope, {
        status: args.status,
        coverageState: args.reason,
        pageFetchState: args.pageFetch,
        inSitemap: args.submitted,
        withImpressions: args.withImpressions,
        richResultType: args.enhancement,
        search: args.search,
        canonicalMismatch: args.canonicalMismatch,
        changed: args.changed,
        size: args.limit ?? 50,
      });
      lines.push(
        "",
        `## Pages (${pages.rows.length} of ${pages.total})`,
        formatMcpTable(pages.rows, [
          { header: "url", value: (r) => r.url },
          { header: "status", value: (r) => INDEXING_STATUS_LABEL[r.status] },
          { header: "reason", value: (r) => r.coverageState },
          {
            header: "last crawled",
            value: (r) => r.lastCrawlTime?.slice(0, 10),
          },
          {
            header: "page fetch",
            value: (r) => gscLabel("pageFetch", r.pageFetchState),
          },
          {
            header: "Google-selected canonical",
            value: (r) => r.googleCanonical,
          },
          { header: "user-declared canonical", value: (r) => r.userCanonical },
          { header: "impressions", value: (r) => r.impressions },
          { header: "clicks", value: (r) => r.clicks },
        ]),
      );
    }

    return mcpResponse({
      text: lines.join("\n"),
      meta,
      structuredContent: { ok: true, ...report, pages },
    });
  }),
};
