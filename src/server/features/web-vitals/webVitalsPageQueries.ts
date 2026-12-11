import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  notInArray,
  sql,
} from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  webVitalsCruxMetrics,
  webVitalsPages,
  webVitalsPsiOpportunities,
  webVitalsPsiResults,
  webVitalsRuns,
} from "@/db/schema";

// The all-pages side of the Web Vitals store: keeping the page list in step
// with the site's sitemaps, compact per-page reads for the overview, and
// pruning old runs. Split from WebVitalsRepository for the file-size limit.

// 5 bound values per row keeps a multi-row insert under D1's 100-value cap.
const PAGE_ROWS_PER_STATEMENT = 18;
const IDS_PER_STATEMENT = 90;

/**
 * Make the project's automatic pages match what the run found: the home page
 * plus every sitemap page. Pages added by hand are left alone, and a sitemap
 * page that was added by hand first keeps its "manual" source.
 */
async function syncDiscoveredPages(input: {
  projectId: string;
  homeUrl: string;
  sitemapUrls: string[];
}) {
  const wanted = new Map<string, "home" | "sitemap">([[input.homeUrl, "home"]]);
  for (const url of input.sitemapUrls) {
    if (!wanted.has(url)) wanted.set(url, "sitemap");
  }
  const existing = await db
    .select({
      id: webVitalsPages.id,
      url: webVitalsPages.url,
      source: webVitalsPages.source,
    })
    .from(webVitalsPages)
    .where(eq(webVitalsPages.projectId, input.projectId));
  const existingUrls = new Set(existing.map((row) => row.url));
  const stale = existing.filter(
    (row) => row.source !== "manual" && !wanted.has(row.url),
  );
  const added = [...wanted.entries()]
    .filter(([url]) => !existingUrls.has(url))
    .map(([url, source]) => ({
      id: crypto.randomUUID(),
      projectId: input.projectId,
      url,
      source,
    }));
  for (const ids of chunk(
    stale.map((row) => row.id),
    IDS_PER_STATEMENT,
  )) {
    await db.delete(webVitalsPages).where(inArray(webVitalsPages.id, ids));
  }
  for (const statements of chunk(chunk(added, PAGE_ROWS_PER_STATEMENT), 40)) {
    await runBatch((tx) =>
      statements.map((values) =>
        tx.insert(webVitalsPages).values(values).onConflictDoNothing(),
      ),
    );
  }
  return { added: added.length, removed: stale.length };
}

async function setRunChecksTotal(runId: string, checksTotal: number) {
  await db
    .update(webVitalsRuns)
    .set({ checksTotal })
    .where(eq(webVitalsRuns.id, runId));
}

/** Of the given runs, those with at least one successful PageSpeed result. */
async function listRunIdsWithResults(runIds: string[]) {
  if (runIds.length === 0) return new Set<string>();
  const rows = await db
    .selectDistinct({ runId: webVitalsPsiResults.runId })
    .from(webVitalsPsiResults)
    .where(
      and(
        inArray(webVitalsPsiResults.runId, runIds),
        isNull(webVitalsPsiResults.errorMessage),
      ),
    );
  return new Set(rows.map((row) => row.runId));
}

/** One run's PageSpeed scores, without the per-result fixes. */
async function listPsiScores(runId: string) {
  return db
    .select({
      url: webVitalsPsiResults.url,
      strategy: webVitalsPsiResults.strategy,
      createdAt: webVitalsPsiResults.createdAt,
      errorMessage: webVitalsPsiResults.errorMessage,
      performance: webVitalsPsiResults.performance,
      seo: webVitalsPsiResults.seo,
      accessibility: webVitalsPsiResults.accessibility,
      bestPractices: webVitalsPsiResults.bestPractices,
    })
    .from(webVitalsPsiResults)
    .where(eq(webVitalsPsiResults.runId, runId));
}

/** One run's fixes, grouped across pages: how many pages, the biggest saving. */
async function listFixes(runId: string) {
  return db
    .select({
      strategy: webVitalsPsiResults.strategy,
      auditId: webVitalsPsiOpportunities.auditId,
      title: sql<string>`max(${webVitalsPsiOpportunities.title})`,
      pages: sql<number>`count(*)`.mapWith(Number),
      savingsMs:
        sql<number>`coalesce(max(${webVitalsPsiOpportunities.savingsMs}), 0)`.mapWith(
          Number,
        ),
      exampleUrl: sql<string>`max(${webVitalsPsiResults.url})`,
    })
    .from(webVitalsPsiOpportunities)
    .innerJoin(
      webVitalsPsiResults,
      eq(webVitalsPsiResults.id, webVitalsPsiOpportunities.resultId),
    )
    .where(eq(webVitalsPsiResults.runId, runId))
    .groupBy(webVitalsPsiResults.strategy, webVitalsPsiOpportunities.auditId);
}

/**
 * Keep the project's newest runs and delete the rest with their results. A
 * full-site run stores two results per page, so history is bounded by runs.
 */
async function pruneOldRuns(projectId: string, keep: number) {
  const recent = await db
    .select({ id: webVitalsRuns.id })
    .from(webVitalsRuns)
    .where(eq(webVitalsRuns.projectId, projectId))
    .orderBy(desc(webVitalsRuns.startedAt))
    .limit(keep);
  const keepIds = recent.map((row) => row.id);
  if (keepIds.length < keep) return;
  const old = await db
    .select({ id: webVitalsRuns.id })
    .from(webVitalsRuns)
    .where(
      and(
        eq(webVitalsRuns.projectId, projectId),
        notInArray(webVitalsRuns.id, keepIds),
      ),
    );
  for (const runIds of chunk(
    old.map((row) => row.id),
    IDS_PER_STATEMENT,
  )) {
    const resultIds = db
      .select({ id: webVitalsPsiResults.id })
      .from(webVitalsPsiResults)
      .where(inArray(webVitalsPsiResults.runId, runIds));
    await runBatch((tx) => [
      tx
        .delete(webVitalsPsiOpportunities)
        .where(inArray(webVitalsPsiOpportunities.resultId, resultIds)),
      tx
        .delete(webVitalsPsiResults)
        .where(inArray(webVitalsPsiResults.runId, runIds)),
      tx.delete(webVitalsRuns).where(inArray(webVitalsRuns.id, runIds)),
    ]);
  }
}

/** The newest PageSpeed results stored for one page (any spelling given). */
async function listPsiForUrl(projectId: string, urls: string[]) {
  const results = await db
    .select()
    .from(webVitalsPsiResults)
    .where(
      and(
        eq(webVitalsPsiResults.projectId, projectId),
        inArray(webVitalsPsiResults.url, urls),
      ),
    )
    .orderBy(desc(webVitalsPsiResults.createdAt))
    .limit(20);
  const ids = results.map((result) => result.id);
  const opportunities =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(webVitalsPsiOpportunities)
          .where(inArray(webVitalsPsiOpportunities.resultId, ids))
          .orderBy(asc(webVitalsPsiOpportunities.position));
  return results.map((result) => ({
    ...result,
    opportunities: opportunities.filter((o) => o.resultId === result.id),
  }));
}

/** One page's stored CrUX points since a date, oldest first. */
async function listCruxForUrl(
  projectId: string,
  urls: string[],
  sinceDate: string,
) {
  return db
    .select({
      scope: webVitalsCruxMetrics.scope,
      url: webVitalsCruxMetrics.url,
      formFactor: webVitalsCruxMetrics.formFactor,
      metric: webVitalsCruxMetrics.metric,
      periodEnd: webVitalsCruxMetrics.periodEnd,
      p75: webVitalsCruxMetrics.p75,
      goodShare: webVitalsCruxMetrics.goodShare,
      needsImprovementShare: webVitalsCruxMetrics.needsImprovementShare,
      poorShare: webVitalsCruxMetrics.poorShare,
    })
    .from(webVitalsCruxMetrics)
    .where(
      and(
        eq(webVitalsCruxMetrics.projectId, projectId),
        eq(webVitalsCruxMetrics.scope, "page"),
        inArray(webVitalsCruxMetrics.url, urls),
        gte(webVitalsCruxMetrics.periodEnd, sinceDate),
      ),
    )
    .orderBy(asc(webVitalsCruxMetrics.periodEnd));
}

export const WebVitalsPageQueries = {
  listPsiForUrl,
  listCruxForUrl,
  syncDiscoveredPages,
  setRunChecksTotal,
  listRunIdsWithResults,
  listPsiScores,
  listFixes,
  pruneOldRuns,
};
