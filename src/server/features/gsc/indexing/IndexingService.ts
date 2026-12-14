import { env } from "cloudflare:workers";
import { AppError } from "@/server/lib/errors";
import { startWorkflow } from "@/server/lib/startWorkflow";
import { createGscClient } from "@/server/lib/gscClient";
import { GscApiError, GscTokenError } from "@/server/lib/gscErrors";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { GscConnectionRepository } from "@/server/features/gsc/repositories/GscConnectionRepository";
import {
  readUrlInspectionUsage,
  takeUrlInspectionQuota,
  URL_INSPECTION_DAILY_BUDGET,
} from "@/server/features/web-vitals/googleQuota";
import {
  indexingStatus,
  reasonInfo,
  reasonSource,
  searchConsoleIndexingUrl,
  type IndexingStatus,
  GSC_ACCESS_DENIED_MESSAGE,
  GSC_GRANT_EXPIRED_MESSAGE,
} from "@/shared/gsc-indexing";
import { IndexingRepository } from "./IndexingRepository";
import {
  buildReasonsAndTrend,
  parseResult,
  statesByStatus,
} from "./indexingReport";
import {
  IndexingReportQueries,
  type UrlListFilter,
  type UrlListSort,
} from "./indexingReportQueries";
import { failRun, STALE_RUN_MS, staleCutoff } from "./indexingRun";

// Page indexing for a project's connected Search Console property: a daily
// check (indexingRun.ts) inspects every known page through the URL
// Inspection API, and this service reads the result back as Search
// Console's Page indexing report, plus crawl, canonical and rich result
// detail the report spreads across other pages.

// Runs at once across all projects, and new daily runs started per cron
// tick (every 5 minutes).
const MAX_ACTIVE_RUNS = 10;
const STARTS_PER_TICK = 3;
// A project is checked again once its last run is this old.
const RUN_EVERY_MS = 20 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Google's own limit, shown beside ours.
const GOOGLE_DAILY_LIMIT = 2_000;
const TREND_DAYS = 90;

interface ProjectScope {
  projectId: string;
  organizationId: string;
}

async function loadProject(scope: ProjectScope) {
  const project = await ProjectRepository.getProjectForOrganization(
    scope.projectId,
    scope.organizationId,
  );
  if (!project) throw new AppError("NOT_FOUND");
  return project;
}

async function startRun(
  project: { id: string; domain: string | null },
  trigger: "schedule" | "manual",
) {
  const runId = await IndexingRepository.createRun(project.id, trigger);
  try {
    await startWorkflow(
      env.GSC_INDEXING_WORKFLOW,
      {
        id: `gsc-indexing-${runId}`,
        params: { runId, projectId: project.id, domain: project.domain },
      },
      "gsc-indexing",
    );
  } catch (error) {
    await failRun(runId, "Could not start the check.");
    throw error;
  }
}

export type IndexingRunOutcome = {
  status: "started" | "not_connected" | "already_running" | "busy";
};

async function runNow(scope: ProjectScope): Promise<IndexingRunOutcome> {
  const project = await loadProject(scope);
  if (!(await GscConnectionRepository.getByProjectId(project.id))) {
    return { status: "not_connected" };
  }
  const cutoff = staleCutoff();
  if (await IndexingRepository.getRunningRun(project.id, cutoff)) {
    return { status: "already_running" };
  }
  if ((await IndexingRepository.countRunningRuns(cutoff)) >= MAX_ACTIVE_RUNS) {
    return { status: "busy" };
  }
  await startRun(project, "manual");
  return { status: "started" };
}

/** Cron: starts the daily check for projects whose last one is a day old. */
async function runDue() {
  const now = Date.now();
  const due = (await IndexingRepository.listConnectedProjects()).filter(
    (row) =>
      !row.lastStartedAt || Date.parse(row.lastStartedAt) < now - RUN_EVERY_MS,
  );
  if (due.length === 0) return;
  const running = await IndexingRepository.countRunningRuns(staleCutoff());
  const slots = Math.min(STARTS_PER_TICK, MAX_ACTIVE_RUNS - running);
  for (const row of due.slice(0, Math.max(0, slots))) {
    const project = await ProjectRepository.getProjectById(row.projectId);
    if (!project) continue;
    try {
      await startRun(project, "schedule");
    } catch (error) {
      console.error(
        `[gsc-indexing] could not start the daily check for ${row.projectId}`,
        error,
      );
    }
  }
}

function isoDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Search Console's Page indexing report, rebuilt, with crawl detail. */
async function getReport(scope: ProjectScope) {
  const project = await loadProject(scope);
  const connection = await GscConnectionRepository.getByProjectId(project.id);
  if (!connection) {
    return { connected: false as const, domain: project.domain };
  }
  const now = Date.now();
  const cutoffs = [7, 30, 90].map((days) =>
    new Date(now - days * DAY_MS).toISOString(),
  );
  const [summary, rich, daily, runs, quotaUsed] = await Promise.all([
    IndexingReportQueries.summarize(project.id, cutoffs),
    IndexingReportQueries.summarizeRichResults(project.id),
    IndexingReportQueries.listDaily(
      project.id,
      isoDay(now - TREND_DAYS * DAY_MS),
    ),
    IndexingRepository.listRecentRuns(project.id, 5),
    readUrlInspectionUsage(connection.siteUrl),
  ]);

  const built = buildReasonsAndTrend({
    reasons: summary.reasons,
    daily,
    now,
  });
  const totals = summary.totals;
  const lastRun = runs[0] ?? null;
  const running =
    lastRun?.status === "running" &&
    Date.parse(lastRun.startedAt) >= now - STALE_RUN_MS;

  return {
    connected: true as const,
    domain: project.domain,
    siteUrl: connection.siteUrl,
    searchConsoleUrl: searchConsoleIndexingUrl(connection.siteUrl),
    lastRun: lastRun && {
      trigger: lastRun.trigger,
      status:
        lastRun.status === "running" && !running
          ? ("failed" as const)
          : lastRun.status,
      startedAt: lastRun.startedAt,
      completedAt: lastRun.completedAt,
      errorMessage: lastRun.errorMessage,
      urlsKnown: lastRun.urlsKnown,
      urlsInspected: lastRun.urlsInspected,
      urlsPlanned: lastRun.urlsPlanned,
    },
    runProgress:
      running && lastRun
        ? {
            done: lastRun.urlsInspected,
            total: lastRun.urlsPlanned ?? 0,
          }
        : null,
    quota: {
      usedToday: quotaUsed,
      budget: URL_INSPECTION_DAILY_BUDGET,
      googleLimit: GOOGLE_DAILY_LIMIT,
    },
    totals: {
      known: totals.total,
      inSitemap: totals.inSitemap,
      inspected: totals.inspected,
      unchecked: totals.total - totals.inspected,
      indexed: built.indexed,
      notIndexed: built.notIndexed,
      errors: totals.errors,
      withImpressions: totals.withImpressions,
      canonicalMismatch: totals.canonicalMismatch,
      changedThisWeek: totals.changed7d,
      oldestInspectedAt: totals.oldestInspectedAt,
      newestInspectedAt: totals.newestInspectedAt,
    },
    crawl: {
      last7Days: totals.crawled7d,
      last30Days: totals.crawled30d,
      last90Days: totals.crawled90d,
      ever: totals.crawledEver,
      fetchStates: summary.fetchStates,
      crawledAs: summary.crawledAs,
      robotsTxt: summary.robots,
      indexingAllowed: summary.indexing,
    },
    reasons: built.reasons,
    trend: built.trend,
    richResults: rich,
  };
}

export type UrlListQuery = {
  status?: IndexingStatus;
  coverageState?: string;
  pageFetchState?: string;
  richResultType?: string;
  richIssue?: string;
  canonicalMismatch?: boolean;
  changed?: boolean;
  inSitemap?: boolean;
  withImpressions?: boolean;
  search?: string;
  sort?: UrlListSort;
  dir?: "asc" | "desc";
  page?: number;
  size?: number;
};

/** The pages behind any number on the report, paged. */
async function listUrls(scope: ProjectScope, query: UrlListQuery) {
  const project = await loadProject(scope);
  const filter: UrlListFilter = {
    coverageState: query.coverageState,
    pageFetchState: query.pageFetchState,
    richResultType: query.richResultType,
    richIssue: query.richIssue,
    canonicalMismatch: query.canonicalMismatch,
    changed: query.changed,
    inSitemap: query.inSitemap,
    withImpressions: query.withImpressions,
    search: query.search?.trim() || undefined,
  };
  if (query.status === "unchecked" || query.status === "error") {
    filter.status = query.status;
  } else if (query.status) {
    const states = statesByStatus(
      await IndexingReportQueries.countByCoverageState(project.id),
    );
    filter.coverageStates = [...(states.get(query.status) ?? [])];
  }
  const size = Math.min(Math.max(query.size ?? 50, 1), 500);
  const page = Math.max(query.page ?? 1, 1);
  const { rows, total } = await IndexingReportQueries.listUrls({
    projectId: project.id,
    filter,
    sort: query.sort ?? "impressions",
    dir: query.dir ?? "desc",
    limit: size,
    offset: (page - 1) * size,
  });
  return {
    total,
    page,
    size,
    rows: rows.map((row) => ({
      ...row,
      status: indexingStatus(row),
      source: row.coverageState ? reasonSource(row.coverageState) : null,
    })),
  };
}

/** One page: every field Google returned for it. */
async function getUrl(scope: ProjectScope, urlId: string) {
  const project = await loadProject(scope);
  const found = await IndexingReportQueries.getUrl(project.id, urlId);
  if (!found) throw new AppError("NOT_FOUND");
  const { result: json, ...row } = found.row;
  const result = parseResult(json);
  return {
    ...row,
    status: indexingStatus(row),
    source: row.coverageState ? reasonSource(row.coverageState) : null,
    reason: row.coverageState ? reasonInfo(row.coverageState) : null,
    sitemaps: result?.indexStatusResult?.sitemap ?? [],
    referringUrls: result?.indexStatusResult?.referringUrls ?? [],
    amp: result?.ampResult ?? null,
    mobileUsabilityVerdict: result?.mobileUsabilityResult?.verdict ?? null,
    richResults: found.rich,
  };
}

async function clientFor(projectId: string) {
  const connection = await GscConnectionRepository.getByProjectId(projectId);
  if (!connection) return null;
  return {
    siteUrl: connection.siteUrl,
    client: createGscClient({
      userId: connection.connectedByUserId,
      gscAccountId: connection.gscAccountId ?? undefined,
    }),
  };
}

// The client only receives an AppError's code, so Google's answer comes back
// as a result the page can show.
type Failure = { ok: false; message: string };
const NOT_CONNECTED: Failure = {
  ok: false,
  message: "Connect Search Console first.",
};

function gscFailure(error: unknown): Failure {
  if (error instanceof GscTokenError) {
    return { ok: false, message: GSC_GRANT_EXPIRED_MESSAGE };
  }
  if (error instanceof GscApiError) {
    const denied =
      (error.status === 401 || error.status === 403) && !error.apiDisabled;
    return {
      ok: false,
      message: denied ? GSC_ACCESS_DENIED_MESSAGE : error.message,
    };
  }
  throw error;
}

/** Inspects one page now, outside the daily run (counts toward the quota). */
async function inspectNow(scope: ProjectScope, urlId: string) {
  const project = await loadProject(scope);
  const found = await IndexingReportQueries.getUrl(project.id, urlId);
  if (!found) throw new AppError("NOT_FOUND");
  const gsc = await clientFor(project.id);
  if (!gsc) return NOT_CONNECTED;
  if (!(await takeUrlInspectionQuota(gsc.siteUrl, GOOGLE_DAILY_LIMIT))) {
    return {
      ok: false as const,
      message:
        "Today's URL Inspection quota for this property is used up. It resets at midnight UTC.",
    };
  }
  try {
    const result = await gsc.client.inspectUrl(gsc.siteUrl, found.row.url);
    await IndexingRepository.saveInspection({
      projectId: project.id,
      urlId,
      previousCoverageState: found.row.coverageState,
      result,
      error: null,
    });
  } catch (error) {
    return gscFailure(error);
  }
  return { ok: true as const, detail: await getUrl(scope, urlId) };
}

function discovered(
  contents: { type?: string; submitted?: string }[] | undefined,
  type: string,
) {
  return (contents ?? [])
    .filter((content) => content.type === type)
    .reduce((sum, content) => sum + Number(content.submitted ?? 0), 0);
}

/** Sitemaps submitted in Search Console, read live from Google. */
async function listSitemaps(scope: ProjectScope) {
  const project = await loadProject(scope);
  const gsc = await clientFor(project.id);
  if (!gsc) return NOT_CONNECTED;
  let sitemaps;
  try {
    sitemaps = await gsc.client.listSitemaps(gsc.siteUrl);
  } catch (error) {
    return gscFailure(error);
  }
  return {
    ok: true as const,
    sitemaps: sitemaps.map((sitemap) => ({
      path: sitemap.path,
      type: sitemap.type ?? null,
      isIndex: sitemap.isSitemapsIndex ?? false,
      isPending: sitemap.isPending ?? false,
      lastSubmitted: sitemap.lastSubmitted ?? null,
      lastDownloaded: sitemap.lastDownloaded ?? null,
      warnings: Number(sitemap.warnings ?? 0),
      errors: Number(sitemap.errors ?? 0),
      // Search Console's "Discovered pages" and "Discovered videos".
      discoveredPages: discovered(sitemap.contents, "web"),
      discoveredVideos: discovered(sitemap.contents, "video"),
      contents: (sitemap.contents ?? []).map((content) => ({
        type: content.type ?? null,
        submitted: Number(content.submitted ?? 0),
      })),
    })),
  };
}

/** Search Console unlinked or switched to another property. */
async function deleteProjectData(projectId: string) {
  await IndexingRepository.deleteProjectData(projectId);
}

export const IndexingService = {
  runNow,
  runDue,
  getReport,
  listUrls,
  getUrl,
  inspectNow,
  listSitemaps,
  deleteProjectData,
};
