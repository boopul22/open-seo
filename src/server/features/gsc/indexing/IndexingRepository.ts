import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { db } from "@/db";
import { executeInBatches, runBatch } from "@/db/runBatch";
import {
  gscConnections,
  gscIndexingDaily,
  gscIndexingRichResults,
  gscIndexingRuns,
  gscIndexingUrls,
  projects,
} from "@/db/schema";
import type { UrlInspectionResult } from "@/server/lib/gscClient";

const urls = gscIndexingUrls;

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

async function createRun(projectId: string, trigger: "schedule" | "manual") {
  const id = crypto.randomUUID();
  await db.insert(gscIndexingRuns).values({
    id,
    projectId,
    trigger,
    startedAt: new Date().toISOString(),
  });
  return id;
}

async function getRun(runId: string) {
  const [row] = await db
    .select()
    .from(gscIndexingRuns)
    .where(eq(gscIndexingRuns.id, runId))
    .limit(1);
  return row ?? null;
}

async function getRunningRun(projectId: string, startedAfter: string) {
  const [row] = await db
    .select({ id: gscIndexingRuns.id })
    .from(gscIndexingRuns)
    .where(
      and(
        eq(gscIndexingRuns.projectId, projectId),
        eq(gscIndexingRuns.status, "running"),
        gt(gscIndexingRuns.startedAt, startedAfter),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function countRunningRuns(startedAfter: string) {
  const [row] = await db
    .select({ n: count() })
    .from(gscIndexingRuns)
    .where(
      and(
        eq(gscIndexingRuns.status, "running"),
        gt(gscIndexingRuns.startedAt, startedAfter),
      ),
    );
  return row?.n ?? 0;
}

async function listRecentRuns(projectId: string, limit: number) {
  return db
    .select()
    .from(gscIndexingRuns)
    .where(eq(gscIndexingRuns.projectId, projectId))
    .orderBy(desc(gscIndexingRuns.startedAt))
    .limit(limit);
}

async function updateRun(
  runId: string,
  set: Partial<
    Pick<
      typeof gscIndexingRuns.$inferInsert,
      "urlsKnown" | "urlsPlanned" | "urlsInspected"
    >
  >,
) {
  await db
    .update(gscIndexingRuns)
    .set(set)
    .where(eq(gscIndexingRuns.id, runId));
}

async function addInspected(runId: string, n: number) {
  if (n === 0) return;
  await db
    .update(gscIndexingRuns)
    .set({ urlsInspected: sql`${gscIndexingRuns.urlsInspected} + ${n}` })
    .where(eq(gscIndexingRuns.id, runId));
}

async function finishRun(
  runId: string,
  status: "completed" | "failed",
  errorMessage: string | null,
) {
  await db
    .update(gscIndexingRuns)
    .set({ status, errorMessage, completedAt: new Date().toISOString() })
    .where(eq(gscIndexingRuns.id, runId));
}

/** Projects with Search Console connected and the start of their last run. */
async function listConnectedProjects() {
  const lastRuns = db
    .select({
      projectId: gscIndexingRuns.projectId,
      lastStartedAt: sql<string>`max(${gscIndexingRuns.startedAt})`.as(
        "last_started_at",
      ),
    })
    .from(gscIndexingRuns)
    .groupBy(gscIndexingRuns.projectId)
    .as("last_runs");
  return db
    .select({
      projectId: gscConnections.projectId,
      lastStartedAt: lastRuns.lastStartedAt,
    })
    .from(gscConnections)
    .innerJoin(projects, eq(projects.id, gscConnections.projectId))
    .leftJoin(lastRuns, eq(lastRuns.projectId, gscConnections.projectId))
    .where(isNull(projects.archivedAt));
}

async function pruneOldRuns(projectId: string, keep: number) {
  // OFFSET without LIMIT is invalid in SQLite, and a project holds only a
  // few dozen runs (pruned after each), so the cut is made here.
  const runs = await db
    .select({ id: gscIndexingRuns.id })
    .from(gscIndexingRuns)
    .where(eq(gscIndexingRuns.projectId, projectId))
    .orderBy(desc(gscIndexingRuns.startedAt));
  const old = runs.slice(keep);
  if (old.length === 0) return;
  await db.delete(gscIndexingRuns).where(
    inArray(
      gscIndexingRuns.id,
      old.map((row) => row.id),
    ),
  );
}

// ---------------------------------------------------------------------------
// Page list
// ---------------------------------------------------------------------------

export type DiscoveredUrl = {
  url: string;
  inSitemap: boolean;
  clicks: number;
  impressions: number;
};

/**
 * Records this run's pages: new ones are added, known ones get today's
 * sitemap flag and Search Analytics numbers. A source that couldn't be read
 * this run leaves its old values in place.
 */
async function syncUrls(input: {
  projectId: string;
  found: DiscoveredUrl[];
  sitemapRead: boolean;
  analyticsRead: boolean;
}) {
  const now = new Date().toISOString();
  const reset: Partial<typeof urls.$inferInsert> = {};
  if (input.sitemapRead) reset.inSitemap = false;
  if (input.analyticsRead) Object.assign(reset, { clicks: 0, impressions: 0 });
  if (Object.keys(reset).length > 0) {
    await db.update(urls).set(reset).where(eq(urls.projectId, input.projectId));
  }
  await executeInBatches(input.found, (tx, page) =>
    tx
      .insert(urls)
      .values({
        id: crypto.randomUUID(),
        projectId: input.projectId,
        url: page.url,
        inSitemap: page.inSitemap,
        clicks: page.clicks,
        impressions: page.impressions,
        firstSeenAt: now,
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: [urls.projectId, urls.url],
        set: {
          lastSeenAt: now,
          ...(input.sitemapRead ? { inSitemap: page.inSitemap } : {}),
          ...(input.analyticsRead
            ? { clicks: page.clicks, impressions: page.impressions }
            : {}),
        },
      }),
  );
}

/** Drops pages no source has listed since `before`. */
async function pruneUnseen(projectId: string, before: string) {
  await db
    .delete(urls)
    .where(and(eq(urls.projectId, projectId), lt(urls.lastSeenAt, before)));
}

async function countUrls(projectId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(urls)
    .where(eq(urls.projectId, projectId));
  return row?.n ?? 0;
}

/** Pages not yet inspected by the run that started at `runStartedAt`. */
async function countDue(projectId: string, runStartedAt: string) {
  const [row] = await db
    .select({ n: count() })
    .from(urls)
    .where(
      and(
        eq(urls.projectId, projectId),
        or(isNull(urls.inspectedAt), lt(urls.inspectedAt, runStartedAt)),
      ),
    );
  return row?.n ?? 0;
}

/**
 * The next pages to inspect: never inspected first (most impressions, then
 * sitemap pages), then those inspected longest ago.
 */
async function listDue(projectId: string, runStartedAt: string, limit: number) {
  return db
    .select({
      id: urls.id,
      url: urls.url,
      coverageState: urls.coverageState,
    })
    .from(urls)
    .where(
      and(
        eq(urls.projectId, projectId),
        or(isNull(urls.inspectedAt), lt(urls.inspectedAt, runStartedAt)),
      ),
    )
    .orderBy(
      sql`case when ${urls.inspectedAt} is null then 0 else 1 end`,
      asc(urls.inspectedAt),
      desc(urls.impressions),
      desc(urls.inSitemap),
      asc(urls.url),
    )
    .limit(limit);
}

/** Saves one inspection, its coverage change and its rich result rows. */
async function saveInspection(input: {
  projectId: string;
  urlId: string;
  previousCoverageState: string | null;
  result: UrlInspectionResult | null;
  error: string | null;
}) {
  const now = new Date().toISOString();
  const index = input.result?.indexStatusResult;
  const coverageState = index?.coverageState ?? null;
  const changed =
    input.previousCoverageState !== null &&
    coverageState !== null &&
    coverageState !== input.previousCoverageState;
  const richRows = (input.result?.richResultsResult?.detectedItems ?? [])
    .filter((item) => item.richResultType)
    .flatMap((item) => {
      const issues = (item.items ?? []).flatMap((entry) => entry.issues ?? []);
      const unique = new Map(
        issues.map((issue) => [
          `${issue.severity}|${issue.issueMessage}`,
          issue,
        ]),
      );
      const base = {
        projectId: input.projectId,
        urlId: input.urlId,
        richResultType: item.richResultType!,
      };
      return unique.size === 0
        ? [
            {
              ...base,
              id: crypto.randomUUID(),
              severity: null,
              issueMessage: null,
            },
          ]
        : [...unique.values()].map((issue) => ({
            ...base,
            id: crypto.randomUUID(),
            severity: issue.severity ?? null,
            issueMessage: issue.issueMessage?.slice(0, 500) ?? null,
          }));
    })
    .slice(0, 50);

  await runBatch((tx) => [
    tx
      .update(urls)
      .set(
        input.error
          ? { inspectedAt: now, inspectError: input.error.slice(0, 500) }
          : {
              inspectedAt: now,
              inspectError: null,
              verdict: index?.verdict ?? null,
              coverageState,
              robotsTxtState: index?.robotsTxtState ?? null,
              indexingState: index?.indexingState ?? null,
              pageFetchState: index?.pageFetchState ?? null,
              lastCrawlTime: index?.lastCrawlTime ?? null,
              crawledAs: index?.crawledAs ?? null,
              googleCanonical: index?.googleCanonical ?? null,
              userCanonical: index?.userCanonical ?? null,
              richResultsVerdict:
                input.result?.richResultsResult?.verdict ?? null,
              inspectionLink: input.result?.inspectionResultLink ?? null,
              result: input.result ? JSON.stringify(input.result) : null,
              ...(changed
                ? {
                    previousCoverageState: input.previousCoverageState,
                    coverageChangedAt: now,
                  }
                : {}),
            },
      )
      .where(eq(urls.id, input.urlId)),
    ...(input.error
      ? []
      : [
          tx
            .delete(gscIndexingRichResults)
            .where(eq(gscIndexingRichResults.urlId, input.urlId)),
          ...richRows.map((row) =>
            tx.insert(gscIndexingRichResults).values(row),
          ),
        ]),
  ]);
}

// ---------------------------------------------------------------------------
// Daily snapshot
// ---------------------------------------------------------------------------

async function writeDailySnapshot(
  projectId: string,
  day: string,
  rows: { coverageState: string; pages: number }[],
) {
  await runBatch((tx) => [
    tx
      .delete(gscIndexingDaily)
      .where(
        and(
          eq(gscIndexingDaily.projectId, projectId),
          eq(gscIndexingDaily.day, day),
        ),
      ),
    ...rows.map((row) =>
      tx.insert(gscIndexingDaily).values({ projectId, day, ...row }),
    ),
  ]);
}

async function pruneDaily(projectId: string, beforeDay: string) {
  await db
    .delete(gscIndexingDaily)
    .where(
      and(
        eq(gscIndexingDaily.projectId, projectId),
        lt(gscIndexingDaily.day, beforeDay),
      ),
    );
}

/** Removes every page indexing row of a project (Search Console unlinked). */
async function deleteProjectData(projectId: string) {
  await runBatch((tx) => [
    tx.delete(urls).where(eq(urls.projectId, projectId)),
    tx
      .delete(gscIndexingDaily)
      .where(eq(gscIndexingDaily.projectId, projectId)),
    tx.delete(gscIndexingRuns).where(eq(gscIndexingRuns.projectId, projectId)),
  ]);
}

export const IndexingRepository = {
  createRun,
  getRun,
  getRunningRun,
  countRunningRuns,
  listRecentRuns,
  updateRun,
  addInspected,
  finishRun,
  listConnectedProjects,
  pruneOldRuns,
  syncUrls,
  pruneUnseen,
  countUrls,
  countDue,
  listDue,
  saveInspection,
  writeDailySnapshot,
  pruneDaily,
  deleteProjectData,
};
