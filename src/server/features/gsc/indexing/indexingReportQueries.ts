import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";
import { db } from "@/db";
import {
  gscIndexingDaily,
  gscIndexingRichResults,
  gscIndexingUrls,
} from "@/db/schema";

// Reads behind the Page Indexing report and its pages table.

const urls = gscIndexingUrls;

async function summarize(projectId: string, crawlCutoffs: string[]) {
  const scope = eq(urls.projectId, projectId);
  const n = (condition: SQL) =>
    sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(
      Number,
    );
  const [totals] = await db
    .select({
      total: count(),
      inSitemap: n(eq(urls.inSitemap, true)),
      inspected: n(sql`${urls.inspectedAt} is not null`),
      errors: n(
        sql`${urls.inspectError} is not null and ${urls.coverageState} is null`,
      ),
      withImpressions: n(sql`${urls.impressions} > 0`),
      canonicalMismatch: n(
        sql`${urls.googleCanonical} is not null and ${urls.userCanonical} is not null and ${urls.googleCanonical} <> ${urls.userCanonical}`,
      ),
      changed7d: n(
        sql`${urls.coverageChangedAt} is not null and ${urls.coverageChangedAt} >= ${crawlCutoffs[0]}`,
      ),
      crawled7d: n(sql`${urls.lastCrawlTime} >= ${crawlCutoffs[0]}`),
      crawled30d: n(sql`${urls.lastCrawlTime} >= ${crawlCutoffs[1]}`),
      crawled90d: n(sql`${urls.lastCrawlTime} >= ${crawlCutoffs[2]}`),
      crawledEver: n(sql`${urls.lastCrawlTime} is not null`),
      oldestInspectedAt: sql<string | null>`min(${urls.inspectedAt})`,
      newestInspectedAt: sql<string | null>`max(${urls.inspectedAt})`,
    })
    .from(urls)
    .where(scope);
  const [reasons, fetchStates, crawledAs, robots, indexing] = await Promise.all(
    [
      db
        .select({
          coverageState: urls.coverageState,
          verdict: urls.verdict,
          pages: count(),
          inSitemap: n(eq(urls.inSitemap, true)),
          withImpressions: n(sql`${urls.impressions} > 0`),
        })
        .from(urls)
        .where(and(scope, isNotNull(urls.coverageState)))
        .groupBy(urls.coverageState, urls.verdict),
      groupCount(projectId, urls.pageFetchState),
      groupCount(projectId, urls.crawledAs),
      groupCount(projectId, urls.robotsTxtState),
      groupCount(projectId, urls.indexingState),
    ],
  );
  // An aggregate without GROUP BY always returns its one row.
  if (!totals) throw new Error("Page indexing totals query returned no row");
  return {
    totals,
    reasons,
    fetchStates,
    crawledAs,
    robots,
    indexing,
  };
}

async function groupCount(
  projectId: string,
  column:
    | typeof urls.pageFetchState
    | typeof urls.crawledAs
    | typeof urls.robotsTxtState
    | typeof urls.indexingState,
) {
  return db
    .select({ value: column, pages: count() })
    .from(urls)
    .where(and(eq(urls.projectId, projectId), isNotNull(column)))
    .groupBy(column)
    .orderBy(desc(count()));
}

async function summarizeRichResults(projectId: string) {
  const rich = gscIndexingRichResults;
  const [types, issues] = await Promise.all([
    db
      .select({
        type: rich.richResultType,
        pages: sql<number>`count(distinct ${rich.urlId})`.mapWith(Number),
        errorPages:
          sql<number>`count(distinct case when ${rich.severity} = 'ERROR' then ${rich.urlId} end)`.mapWith(
            Number,
          ),
        warningPages:
          sql<number>`count(distinct case when ${rich.severity} = 'WARNING' then ${rich.urlId} end)`.mapWith(
            Number,
          ),
      })
      .from(rich)
      .where(eq(rich.projectId, projectId))
      .groupBy(rich.richResultType)
      .orderBy(asc(rich.richResultType)),
    db
      .select({
        type: rich.richResultType,
        severity: rich.severity,
        message: rich.issueMessage,
        pages: sql<number>`count(distinct ${rich.urlId})`.mapWith(Number),
      })
      .from(rich)
      .where(and(eq(rich.projectId, projectId), isNotNull(rich.issueMessage)))
      .groupBy(rich.richResultType, rich.severity, rich.issueMessage)
      .orderBy(desc(sql`count(distinct ${rich.urlId})`))
      .limit(50),
  ]);
  return { types, issues };
}

export type UrlListFilter = {
  status?: "indexed" | "not_indexed" | "unknown" | "unchecked" | "error";
  coverageStates?: string[];
  coverageState?: string;
  pageFetchState?: string;
  richResultType?: string;
  richIssue?: string;
  canonicalMismatch?: boolean;
  changed?: boolean;
  inSitemap?: boolean;
  withImpressions?: boolean;
  search?: string;
};

export type UrlListSort =
  | "impressions"
  | "clicks"
  | "url"
  | "lastCrawlTime"
  | "inspectedAt"
  | "coverageChangedAt";

function filterWhere(projectId: string, filter: UrlListFilter) {
  const parts: (SQL | undefined)[] = [eq(urls.projectId, projectId)];
  if (filter.coverageState) {
    parts.push(eq(urls.coverageState, filter.coverageState));
  }
  if (filter.coverageStates) {
    // A status: the coverage states (from the report) that make it up.
    parts.push(
      filter.coverageStates.length > 0
        ? inArray(urls.coverageState, filter.coverageStates)
        : sql`1 = 0`,
    );
  }
  if (filter.status === "unchecked") {
    parts.push(isNull(urls.inspectedAt));
  }
  if (filter.status === "error") {
    parts.push(and(isNotNull(urls.inspectError), isNull(urls.coverageState)));
  }
  if (filter.pageFetchState) {
    parts.push(eq(urls.pageFetchState, filter.pageFetchState));
  }
  if (filter.canonicalMismatch) {
    parts.push(
      and(
        isNotNull(urls.googleCanonical),
        isNotNull(urls.userCanonical),
        ne(urls.googleCanonical, urls.userCanonical),
      ),
    );
  }
  if (filter.changed) parts.push(isNotNull(urls.coverageChangedAt));
  if (filter.inSitemap !== undefined) {
    parts.push(eq(urls.inSitemap, filter.inSitemap));
  }
  if (filter.withImpressions) parts.push(gt(urls.impressions, 0));
  if (filter.search) {
    parts.push(like(urls.url, `%${filter.search.replace(/[%_]/g, "")}%`));
  }
  if (filter.richResultType) {
    const rich = gscIndexingRichResults;
    parts.push(
      inArray(
        urls.id,
        db
          .select({ id: rich.urlId })
          .from(rich)
          .where(
            and(
              eq(rich.projectId, projectId),
              eq(rich.richResultType, filter.richResultType),
              filter.richIssue
                ? eq(rich.issueMessage, filter.richIssue)
                : undefined,
            ),
          ),
      ),
    );
  }
  return and(...parts);
}

const SORT_COLUMNS = {
  impressions: urls.impressions,
  clicks: urls.clicks,
  url: urls.url,
  lastCrawlTime: urls.lastCrawlTime,
  inspectedAt: urls.inspectedAt,
  coverageChangedAt: urls.coverageChangedAt,
} as const;

async function listUrls(input: {
  projectId: string;
  filter: UrlListFilter;
  sort: UrlListSort;
  dir: "asc" | "desc";
  limit: number;
  offset: number;
}) {
  const where = filterWhere(input.projectId, input.filter);
  const column = SORT_COLUMNS[input.sort];
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: urls.id,
        url: urls.url,
        inSitemap: urls.inSitemap,
        clicks: urls.clicks,
        impressions: urls.impressions,
        inspectedAt: urls.inspectedAt,
        inspectError: urls.inspectError,
        verdict: urls.verdict,
        coverageState: urls.coverageState,
        pageFetchState: urls.pageFetchState,
        robotsTxtState: urls.robotsTxtState,
        indexingState: urls.indexingState,
        lastCrawlTime: urls.lastCrawlTime,
        crawledAs: urls.crawledAs,
        googleCanonical: urls.googleCanonical,
        userCanonical: urls.userCanonical,
        richResultsVerdict: urls.richResultsVerdict,
        previousCoverageState: urls.previousCoverageState,
        coverageChangedAt: urls.coverageChangedAt,
        firstSeenAt: urls.firstSeenAt,
      })
      .from(urls)
      .where(where)
      .orderBy(
        // Empty values last whichever way the column sorts.
        sql`case when ${column} is null then 1 else 0 end`,
        input.dir === "asc" ? asc(column) : desc(column),
        asc(urls.url),
      )
      .limit(input.limit)
      .offset(input.offset),
    db.select({ n: count() }).from(urls).where(where),
  ]);
  return { rows, total: total?.n ?? 0 };
}

async function getUrl(projectId: string, urlId: string) {
  const [row] = await db
    .select()
    .from(urls)
    .where(and(eq(urls.projectId, projectId), eq(urls.id, urlId)))
    .limit(1);
  if (!row) return null;
  const rich = await db
    .select({
      type: gscIndexingRichResults.richResultType,
      severity: gscIndexingRichResults.severity,
      message: gscIndexingRichResults.issueMessage,
    })
    .from(gscIndexingRichResults)
    .where(eq(gscIndexingRichResults.urlId, urlId));
  return { row, rich };
}

async function countByCoverageState(projectId: string) {
  return db
    .select({
      coverageState: urls.coverageState,
      verdict: urls.verdict,
      pages: count(),
    })
    .from(urls)
    .where(and(eq(urls.projectId, projectId), isNotNull(urls.coverageState)))
    .groupBy(urls.coverageState, urls.verdict);
}

async function listDaily(projectId: string, sinceDay: string) {
  return db
    .select({
      day: gscIndexingDaily.day,
      coverageState: gscIndexingDaily.coverageState,
      pages: gscIndexingDaily.pages,
    })
    .from(gscIndexingDaily)
    .where(
      and(
        eq(gscIndexingDaily.projectId, projectId),
        gte(gscIndexingDaily.day, sinceDay),
      ),
    )
    .orderBy(asc(gscIndexingDaily.day));
}

export const IndexingReportQueries = {
  countByCoverageState,
  listDaily,
  summarize,
  summarizeRichResults,
  listUrls,
  getUrl,
};
