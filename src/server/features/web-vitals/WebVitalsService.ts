import { env } from "cloudflare:workers";
import { sort } from "remeda";
import { AppError } from "@/server/lib/errors";
import { startWorkflow } from "@/server/lib/startWorkflow";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import {
  MAX_PAGES,
  homePageUrl,
  normalizeTrackedPageUrl,
  shiftDate,
  type PsiStrategy,
} from "@/shared/web-vitals";
import { WebVitalsRepository } from "./WebVitalsRepository";
import { WebVitalsPageQueries } from "./webVitalsPageQueries";
import { buildWebVitalsSummary } from "./webVitalsSummary";
import {
  GOOGLE_KEY_MISSING_MESSAGE,
  STALE_RUN_MS,
  failRun,
  getGoogleApiKey,
  staleCutoff,
} from "./webVitalsRun";

// The weekly Google speed check: Chrome UX Report field data and PageSpeed
// Insights lab scores for every live page of each project's website, found in
// its sitemaps each run. Calls only Google's APIs with GOOGLE_PSI_API_KEY;
// never DataForSEO. The checks run in WebVitalsWorkflow (webVitalsRun.ts has
// the rate limits).

// Runs allowed at once across all projects: the weekly chain (one project at a
// time) plus two Run now checks, so all of them stay inside the key's quota.
const MAX_ACTIVE_RUNS = 3;
// Field data kept for page rows: enough for this week and last week.
const PAGE_CRUX_DAYS = 45;
// Grouped fixes listed per device.
const MAX_FIXES = 15;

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

export type RunNowOutcome = {
  status: "started" | "key_missing" | "no_domain" | "already_running" | "busy";
};

async function runNow(scope: ProjectScope): Promise<RunNowOutcome> {
  const project = await loadProject(scope);
  if (!(await getGoogleApiKey())) return { status: "key_missing" };
  if (!project.domain) return { status: "no_domain" };
  const cutoff = staleCutoff();
  if (await WebVitalsRepository.getRunningRun(project.id, cutoff)) {
    return { status: "already_running" };
  }
  if ((await WebVitalsRepository.countRunningRuns(cutoff)) >= MAX_ACTIVE_RUNS) {
    return { status: "busy" };
  }
  const runId = await WebVitalsRepository.createRun(project.id, "manual");
  try {
    await startWorkflow(
      env.WEB_VITALS_WORKFLOW,
      {
        id: `web-vitals-${runId}`,
        params: { projects: [{ projectId: project.id, runId }] },
      },
      "web-vitals",
    );
  } catch (error) {
    await failRun(runId, "Could not start the check.");
    throw error;
  }
  return { status: "started" };
}

/** The weekly job: one workflow that checks every project with a website. */
async function runScheduled() {
  if (!(await getGoogleApiKey())) {
    console.warn(
      `[web-vitals] weekly check skipped: ${GOOGLE_KEY_MISSING_MESSAGE}`,
    );
    return;
  }
  const projects = await WebVitalsRepository.listProjectsWithDomain();
  if (projects.length === 0) return;
  // One chain: each instance checks one project, then starts the next.
  const id = `web-vitals-weekly-${new Date().toISOString().slice(0, 10)}`;
  await startWorkflow(
    env.WEB_VITALS_WORKFLOW,
    {
      id,
      params: {
        projects: projects.map((p) => ({ projectId: p.id })),
        chainKey: id,
      },
    },
    "web-vitals",
  );
  console.log(
    `[web-vitals] weekly check started for ${projects.length} projects`,
  );
}

const MAX_TREND_WEEKS = 52;

function groupFixes(
  rows: Awaited<ReturnType<typeof WebVitalsPageQueries.listFixes>>,
) {
  const forStrategy = (strategy: PsiStrategy) =>
    sort(
      rows.filter((row) => row.strategy === strategy),
      (a, b) => b.pages - a.pages || b.savingsMs - a.savingsMs,
    )
      .slice(0, MAX_FIXES)
      .map(({ strategy: _strategy, ...fix }) => fix);
  return { mobile: forStrategy("mobile"), desktop: forStrategy("desktop") };
}

/** Latest results, week-over-week changes, regressions and the trend. */
async function getOverview(scope: ProjectScope, weeks = 26) {
  const project = await loadProject(scope);
  const [keyConfigured, pages, runs] = await Promise.all([
    getGoogleApiKey().then(Boolean),
    WebVitalsRepository.listPages(project.id),
    WebVitalsRepository.listRecentRuns(project.id, 10),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const since = shiftDate(
    today,
    Math.min(Math.max(weeks, 1), MAX_TREND_WEEKS) * 7 + 7,
  );
  // The latest two runs that produced PageSpeed results.
  const completed = runs.filter((run) => run.status !== "running");
  const withResults = await WebVitalsPageQueries.listRunIdsWithResults(
    completed.map((run) => run.id),
  );
  const [latestRun, previousRun] = completed.filter((run) =>
    withResults.has(run.id),
  );
  const [latestPsi, previousPsi, fixRows, originCrux, pageCrux] =
    await Promise.all([
      latestRun ? WebVitalsPageQueries.listPsiScores(latestRun.id) : [],
      previousRun ? WebVitalsPageQueries.listPsiScores(previousRun.id) : [],
      latestRun ? WebVitalsPageQueries.listFixes(latestRun.id) : [],
      WebVitalsRepository.listCruxPoints(project.id, "origin", since),
      WebVitalsRepository.listCruxPoints(
        project.id,
        "page",
        shiftDate(today, PAGE_CRUX_DAYS),
      ),
    ]);
  const homeUrl = project.domain
    ? (pages.find((page) => page.source === "home")?.url ??
      homePageUrl(project.domain))
    : null;
  const pageList = homeUrl
    ? [
        {
          id: pages.find((page) => page.url === homeUrl)?.id ?? null,
          url: homeUrl,
          source: "home" as const,
        },
        ...pages.filter((page) => page.url !== homeUrl),
      ]
    : [];
  const summary = buildWebVitalsSummary({
    cruxRows: [...originCrux, ...pageCrux],
    latestPsi,
    previousPsi,
    pages: pageList,
    homeUrl,
  });
  const lastRun = runs[0] ?? null;
  const running =
    lastRun?.status === "running" &&
    Date.parse(lastRun.startedAt) >= Date.now() - STALE_RUN_MS;
  // Progress of a running check, in PageSpeed calls (two per page).
  const runProgress = running
    ? {
        done: await WebVitalsRepository.countPsiResults(lastRun.id),
        total: lastRun.checksTotal ?? Math.max(pageList.length, 1) * 2,
      }
    : null;
  return {
    runProgress,
    keyConfigured,
    domain: project.domain,
    homeUrl,
    maxPages: MAX_PAGES,
    lastRun: lastRun && {
      id: lastRun.id,
      trigger: lastRun.trigger,
      status:
        lastRun.status === "running" && !running
          ? ("failed" as const)
          : lastRun.status,
      startedAt: lastRun.startedAt,
      completedAt: lastRun.completedAt,
      errorMessage: lastRun.errorMessage,
    },
    psiCheckedAt: latestRun?.startedAt ?? null,
    previousPsiCheckedAt: previousRun?.startedAt ?? null,
    fixes: groupFixes(fixRows),
    ...summary,
  };
}

async function addPage(scope: ProjectScope, input: string) {
  const project = await loadProject(scope);
  if (!project.domain) {
    throw new AppError("VALIDATION_ERROR", "Add the project's website first.");
  }
  const normalized = normalizeTrackedPageUrl(project.domain, input);
  if ("error" in normalized) {
    throw new AppError("VALIDATION_ERROR", normalized.error);
  }
  if (normalized.url === homePageUrl(project.domain)) return;
  const pages = await WebVitalsRepository.listPages(project.id);
  if (pages.some((page) => page.url === normalized.url)) return;
  if (pages.length >= MAX_PAGES) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Up to ${MAX_PAGES} pages besides the home page.`,
    );
  }
  await WebVitalsRepository.insertPage(project.id, normalized.url);
}

async function removePage(scope: ProjectScope, pageId: string) {
  const project = await loadProject(scope);
  await WebVitalsRepository.deletePage(project.id, pageId);
}

export const WebVitalsService = {
  getOverview,
  runNow,
  runScheduled,
  addPage,
  removePage,
};
