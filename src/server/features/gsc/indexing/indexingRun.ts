import { sort } from "remeda";
import { discoverUrls } from "@/server/lib/audit/discovery";
import { createGscClient } from "@/server/lib/gscClient";
import { GscApiError, GscTokenError } from "@/server/lib/gscErrors";
import { describeError } from "@/server/lib/errors";
import { GscConnectionRepository } from "@/server/features/gsc/repositories/GscConnectionRepository";
import {
  readUrlInspectionUsage,
  takeUrlInspectionQuota,
  URL_INSPECTION_DAILY_BUDGET,
} from "@/server/features/web-vitals/googleQuota";
import { urlInProperty } from "@/shared/gsc-indexing";
import { IndexingRepository, type DiscoveredUrl } from "./IndexingRepository";
import { IndexingReportQueries } from "./indexingReportQueries";

// The steps of one project's page indexing check, run by IndexingWorkflow.
// Search Console has no API for its Page indexing report, so the check
// rebuilds it: it lists the property's pages (sitemaps, including those
// submitted in Search Console, plus every page Search Analytics reports
// impressions for) and asks the URL Inspection API about each.
//
// Rate limits: URL Inspection allows 2,000 calls a day and 600 a minute per
// property. A run spends at most URL_INSPECTION_DAILY_BUDGET a day per
// property (googleQuota.ts), INSPECT_CONCURRENCY at a time (about 50 a
// minute), never-inspected pages first, then those inspected longest ago. A
// site with more pages than the budget is covered over several days.

// Pages kept per project.
export const MAX_URLS = 50_000;
// Pages per inspect step: about a minute of calls.
export const INSPECT_BATCH = 40;
const INSPECT_CONCURRENCY = 5;
// A run still "running" after this long died without finishing.
export const STALE_RUN_MS = 6 * 60 * 60 * 1000;
// Search Analytics window for each page's clicks and impressions.
const ANALYTICS_DAYS = 90;
const ANALYTICS_PAGE_SIZE = 25_000;
// Pages no source has listed for this long are dropped.
const UNSEEN_DAYS = 30;
// Trend days and runs kept per project.
const DAILY_KEPT_DAYS = 400;
const RUNS_KEPT = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export function staleCutoff(): string {
  return new Date(Date.now() - STALE_RUN_MS).toISOString();
}

function isoDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

export type IndexingPlan = {
  runId: string;
  projectId: string;
  startedAt: string;
  planned: number;
};

async function connectionFor(projectId: string) {
  const connection = await GscConnectionRepository.getByProjectId(projectId);
  if (!connection) throw new Error("Search Console is no longer connected.");
  return {
    siteUrl: connection.siteUrl,
    client: createGscClient({
      userId: connection.connectedByUserId,
      gscAccountId: connection.gscAccountId ?? undefined,
    }),
  };
}

/** Every page Search Analytics reports impressions for, last 90 days. */
async function readAnalyticsPages(
  client: ReturnType<typeof createGscClient>,
  siteUrl: string,
): Promise<Map<string, { clicks: number; impressions: number }> | null> {
  // Google's data lags two to three days.
  const end = Date.now() - 2 * DAY_MS;
  const pages = new Map<string, { clicks: number; impressions: number }>();
  try {
    for (
      let startRow = 0;
      startRow < MAX_URLS;
      startRow += ANALYTICS_PAGE_SIZE
    ) {
      const rows = await client.querySearchAnalytics(siteUrl, {
        startDate: isoDay(end - (ANALYTICS_DAYS - 1) * DAY_MS),
        endDate: isoDay(end),
        dimensions: ["page"],
        rowLimit: ANALYTICS_PAGE_SIZE,
        startRow,
      });
      for (const row of rows) {
        const url = row.keys?.[0];
        if (url) {
          pages.set(url, {
            clicks: Math.round(row.clicks),
            impressions: Math.round(row.impressions),
          });
        }
      }
      if (rows.length < ANALYTICS_PAGE_SIZE) break;
    }
    return pages;
  } catch (error) {
    if (error instanceof GscTokenError) throw error;
    console.warn(
      `[gsc-indexing] Search Analytics pages failed for ${siteUrl}: ${describeError(error)}`,
    );
    return null;
  }
}

/**
 * The property's sitemap pages: robots.txt and /sitemap.xml of each origin,
 * plus the sitemaps submitted in Search Console. Null when none was read.
 */
async function readSitemapPages(
  client: ReturnType<typeof createGscClient>,
  siteUrl: string,
  domain: string | null,
): Promise<Set<string> | null> {
  let submitted: string[] = [];
  try {
    submitted = (await client.listSitemaps(siteUrl)).map((s) => s.path);
  } catch (error) {
    if (error instanceof GscTokenError) throw error;
    console.warn(
      `[gsc-indexing] sitemaps.list failed for ${siteUrl}: ${describeError(error)}`,
    );
  }
  const byOrigin = new Map<string, string[]>();
  const addOrigin = (origin: string) => {
    if (!byOrigin.has(origin)) byOrigin.set(origin, []);
  };
  if (siteUrl.startsWith("http")) addOrigin(new URL(siteUrl).origin);
  else if (domain) addOrigin(`https://${domain}`);
  for (const path of submitted) {
    try {
      const origin = new URL(path).origin;
      addOrigin(origin);
      byOrigin.get(origin)!.push(path);
    } catch {
      // Not a URL; Google keeps what was submitted.
    }
  }
  const pages = new Set<string>();
  // A few origins at most (a domain property's www and bare host, a blog
  // subdomain); each read is bounded by discoverUrls' own limits.
  for (const [origin, extra] of [...byOrigin].slice(0, 5)) {
    try {
      const { urls } = await discoverUrls(origin, MAX_URLS / 20, null, extra);
      for (const url of urls) {
        if (pages.size >= MAX_URLS) break;
        if (urlInProperty(siteUrl, url)) pages.add(url);
      }
    } catch (error) {
      console.warn(
        `[gsc-indexing] sitemap discovery failed for ${origin}: ${describeError(error)}`,
      );
    }
  }
  return pages.size > 0 ? pages : null;
}

/**
 * Refreshes the project's page list and works out how many pages this run
 * inspects (today's remaining quota for the property, at most). Null when
 * there is nothing to do (the run is closed here).
 */
export async function planRun(input: {
  runId: string;
  projectId: string;
  domain: string | null;
}): Promise<IndexingPlan | null> {
  const run = await IndexingRepository.getRun(input.runId);
  if (!run) return null;
  const { siteUrl, client } = await connectionFor(input.projectId);

  const [sitemapPages, analyticsPages] = await Promise.all([
    readSitemapPages(client, siteUrl, input.domain),
    readAnalyticsPages(client, siteUrl),
  ]);
  const found = new Map<string, DiscoveredUrl>();
  for (const [url, metrics] of analyticsPages ?? []) {
    if (!urlInProperty(siteUrl, url)) continue;
    found.set(url, { url, inSitemap: false, ...metrics });
  }
  for (const url of sitemapPages ?? []) {
    const known = found.get(url);
    if (known) known.inSitemap = true;
    else found.set(url, { url, inSitemap: true, clicks: 0, impressions: 0 });
  }
  // The most visited pages first, if the site has more than MAX_URLS.
  const pages = sort(
    [...found.values()],
    (a, b) => b.impressions - a.impressions,
  ).slice(0, MAX_URLS);
  await IndexingRepository.syncUrls({
    projectId: input.projectId,
    found: pages,
    sitemapRead: sitemapPages !== null,
    analyticsRead: analyticsPages !== null,
  });
  await IndexingRepository.pruneUnseen(
    input.projectId,
    new Date(Date.now() - UNSEEN_DAYS * DAY_MS).toISOString(),
  );

  const [known, due, used] = await Promise.all([
    IndexingRepository.countUrls(input.projectId),
    IndexingRepository.countDue(input.projectId, run.startedAt),
    readUrlInspectionUsage(siteUrl),
  ]);
  const planned = Math.max(
    0,
    Math.min(due, URL_INSPECTION_DAILY_BUDGET - used),
  );
  await IndexingRepository.updateRun(input.runId, {
    urlsKnown: known,
    urlsPlanned: planned,
  });
  if (known === 0) {
    await IndexingRepository.finishRun(
      input.runId,
      "failed",
      "No pages found: no sitemap could be read and Search Console reports no pages with impressions.",
    );
    return null;
  }
  return {
    runId: input.runId,
    projectId: input.projectId,
    startedAt: run.startedAt,
    planned,
  };
}

/**
 * Inspects the next batch of due pages. `stop` is set when the property's
 * daily quota is spent (here or at Google); a dead grant throws.
 */
export async function inspectBatch(input: {
  plan: IndexingPlan;
  limit: number;
}): Promise<{ inspected: number; stop: boolean; error: string | null }> {
  const { siteUrl, client } = await connectionFor(input.plan.projectId);
  const due = await IndexingRepository.listDue(
    input.plan.projectId,
    input.plan.startedAt,
    input.limit,
  );
  if (due.length === 0) return { inspected: 0, stop: true, error: null };
  let inspected = 0;
  let stop = false;
  let error: string | null = null;
  let next = 0;
  const worker = async () => {
    while (!stop && next < due.length) {
      const page = due[next++];
      if (!(await takeUrlInspectionQuota(siteUrl))) {
        stop = true;
        return;
      }
      try {
        const result = await client.inspectUrl(siteUrl, page.url);
        await IndexingRepository.saveInspection({
          projectId: input.plan.projectId,
          urlId: page.id,
          previousCoverageState: page.coverageState,
          result,
          error: null,
        });
        inspected++;
      } catch (caught) {
        if (caught instanceof GscTokenError) throw caught;
        if (caught instanceof GscApiError) {
          if (caught.status === 401 || caught.status === 403) throw caught;
          if (caught.status === 429) {
            stop = true;
            error = "Google's URL Inspection quota for today is used up.";
            return;
          }
        }
        await IndexingRepository.saveInspection({
          projectId: input.plan.projectId,
          urlId: page.id,
          previousCoverageState: page.coverageState,
          result: null,
          error: describeError(caught),
        });
        inspected++;
      }
    }
  };
  await Promise.all(Array.from({ length: INSPECT_CONCURRENCY }, worker));
  await IndexingRepository.addInspected(input.plan.runId, inspected);
  return { inspected, stop, error };
}

/** Today's snapshot for the trend, cleanup, and the run's end. */
export async function finishRun(
  plan: Pick<IndexingPlan, "runId" | "projectId">,
  error: string | null,
) {
  const counts = await IndexingReportQueries.countByCoverageState(
    plan.projectId,
  );
  const merged = new Map<string, number>();
  for (const row of counts) {
    if (!row.coverageState) continue;
    merged.set(
      row.coverageState,
      (merged.get(row.coverageState) ?? 0) + row.pages,
    );
  }
  await IndexingRepository.writeDailySnapshot(
    plan.projectId,
    isoDay(Date.now()),
    [...merged].map(([coverageState, pages]) => ({ coverageState, pages })),
  );
  await IndexingRepository.pruneDaily(
    plan.projectId,
    isoDay(Date.now() - DAILY_KEPT_DAYS * DAY_MS),
  );
  await IndexingRepository.finishRun(plan.runId, "completed", error);
  await IndexingRepository.pruneOldRuns(plan.projectId, RUNS_KEPT);
}

// A step's error reaches the workflow as text ("Error: GscTokenError: …
// (remote)"), so the run's message is chosen from it.
const RECONNECT_MESSAGE =
  "Search Console stopped answering for this property: the connection expired or lost access. Reconnect it in Integrations.";

export async function failRun(runId: string, message: string) {
  const readable =
    /GscTokenError|GscApiError.*\b(401|403)\b|denied access/.test(message)
      ? RECONNECT_MESSAGE
      : message.replace(/^Error: /, "").replace(/ \(remote\)$/, "");
  await IndexingRepository.finishRun(runId, "failed", readable.slice(0, 2000));
}
