import { env } from "cloudflare:workers";
import { AppError } from "@/server/lib/errors";
import { startWorkflow } from "@/server/lib/startWorkflow";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import {
  MAX_EXTRA_PAGES,
  homePageUrl,
  normalizeTrackedPageUrl,
  shiftDate,
} from "@/shared/web-vitals";
import { WebVitalsRepository } from "./WebVitalsRepository";
import { buildWebVitalsSummary } from "./webVitalsSummary";
import {
  GOOGLE_KEY_MISSING_MESSAGE,
  STALE_RUN_MS,
  failRun,
  getGoogleApiKey,
  staleCutoff,
} from "./webVitalsRun";

// The weekly Google speed check: Chrome UX Report field data and PageSpeed
// Insights lab scores, for each project's home page plus up to five pages.
// Calls only Google's APIs with GOOGLE_PSI_API_KEY; never DataForSEO. The
// checks run in WebVitalsWorkflow (webVitalsRun.ts has the rate limits).

// Run now checks allowed at once across all projects, so manual runs plus the
// weekly job stay inside the key's per-minute quota.
const MAX_ACTIVE_RUNS = 2;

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
  const id = `web-vitals-weekly-${new Date().toISOString().slice(0, 10)}`;
  await startWorkflow(
    env.WEB_VITALS_WORKFLOW,
    { id, params: { projects: projects.map((p) => ({ projectId: p.id })) } },
    "web-vitals",
  );
  console.log(
    `[web-vitals] weekly check started for ${projects.length} projects`,
  );
}

const MAX_TREND_WEEKS = 52;

/** Latest results, week-over-week changes, regressions and the trend. */
async function getOverview(scope: ProjectScope, weeks = 26) {
  const project = await loadProject(scope);
  const [keyConfigured, pages, runs] = await Promise.all([
    getGoogleApiKey().then(Boolean),
    WebVitalsRepository.listPages(project.id),
    WebVitalsRepository.listRecentRuns(project.id, 10),
  ]);
  const since = shiftDate(
    new Date().toISOString().slice(0, 10),
    Math.min(Math.max(weeks, 1), MAX_TREND_WEEKS) * 7 + 7,
  );
  // The latest two runs that produced PageSpeed results.
  const completed = runs.filter((run) => run.status !== "running");
  const psiRows = await WebVitalsRepository.listPsiResults(
    completed.map((run) => run.id),
  );
  const runsWithResults = completed.filter((run) =>
    psiRows.some((row) => row.runId === run.id && !row.errorMessage),
  );
  const [latestRun, previousRun] = runsWithResults;
  const cruxRows = await WebVitalsRepository.listCruxPoints(project.id, since);
  const summary = buildWebVitalsSummary({
    cruxRows,
    latestPsi: latestRun ? psiRows.filter((r) => r.runId === latestRun.id) : [],
    previousPsi: previousRun
      ? psiRows.filter((r) => r.runId === previousRun.id)
      : [],
  });
  const lastRun = runs[0] ?? null;
  const running =
    lastRun?.status === "running" &&
    Date.parse(lastRun.startedAt) >= Date.now() - STALE_RUN_MS;
  // Progress of a running check, in PageSpeed calls (two per page).
  const runProgress = running
    ? {
        done: await WebVitalsRepository.countPsiResults(lastRun.id),
        total: (pages.length + 1) * 2,
      }
    : null;
  return {
    runProgress,
    keyConfigured,
    domain: project.domain,
    homeUrl: project.domain ? homePageUrl(project.domain) : null,
    pages,
    maxPages: MAX_EXTRA_PAGES,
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
  if (pages.length >= MAX_EXTRA_PAGES) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Up to ${MAX_EXTRA_PAGES} pages besides the home page.`,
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
