import { AppError } from "@/server/lib/errors";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import {
  FORM_FACTORS,
  PSI_STRATEGIES,
  normalizeTrackedPageUrl,
  rateMetric,
  shiftDate,
} from "@/shared/web-vitals";
import { fetchCruxRecord, fetchPsi } from "./googleSpeedClient";
import { GOOGLE_KEY_MISSING_MESSAGE, getGoogleApiKey } from "./webVitalsRun";
import { WebVitalsPageQueries } from "./webVitalsPageQueries";
import { WebVitalsRepository } from "./WebVitalsRepository";
import { summarizeCrux, type Regression } from "./webVitalsSummary";

// One page's speed: everything the weekly check stored for it (PageSpeed
// scores and fixes, CrUX metrics with their trend) and, on request, a fresh
// CrUX + PageSpeed check of the page right now. Fresh checks are not stored;
// they wait their turn in the shared Google quota like every other call.

const HISTORY_WEEKS = 26;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The URL as given plus its other trailing-slash spelling. */
function spellings(url: string): string[] {
  const parsed = new URL(url);
  if (parsed.pathname === "/" || parsed.search) return [url];
  return url.endsWith("/") ? [url, url.slice(0, -1)] : [url, `${url}/`];
}

async function liveCheck(url: string) {
  const apiKey = await getGoogleApiKey();
  if (!apiKey)
    throw new AppError("VALIDATION_ERROR", GOOGLE_KEY_MISSING_MESSAGE);
  const [crux, psi] = await Promise.all([
    Promise.all(
      FORM_FACTORS.map(async (formFactor) => {
        try {
          const points = await fetchCruxRecord(apiKey, { url }, formFactor);
          return {
            formFactor,
            periodEnd: points?.[0]?.periodEnd ?? null,
            metrics: (points ?? []).map((point) => ({
              ...point,
              rating: rateMetric(point.metric, point.p75),
            })),
            errorMessage: null,
          };
        } catch (error) {
          return {
            formFactor,
            periodEnd: null,
            metrics: [],
            errorMessage: describe(error),
          };
        }
      }),
    ),
    Promise.all(
      PSI_STRATEGIES.map(async (strategy) => {
        try {
          const result = await fetchPsi(apiKey, url, strategy);
          return { strategy, ...result, errorMessage: null };
        } catch (error) {
          return {
            strategy,
            scores: null,
            opportunities: [],
            errorMessage: describe(error),
          };
        }
      }),
    ),
  ]);
  return { checkedAt: new Date().toISOString(), crux, psi };
}

export async function getPageSpeed(
  scope: { projectId: string; organizationId: string },
  input: { url: string; live: boolean },
) {
  const project = await ProjectRepository.getProjectForOrganization(
    scope.projectId,
    scope.organizationId,
  );
  if (!project) throw new AppError("NOT_FOUND");
  if (!project.domain) {
    throw new AppError("VALIDATION_ERROR", "Add the project's website first.");
  }
  const normalized = normalizeTrackedPageUrl(project.domain, input.url);
  if ("error" in normalized) {
    throw new AppError("VALIDATION_ERROR", normalized.error);
  }
  const url = normalized.url;
  const urls = spellings(url);
  const since = shiftDate(
    new Date().toISOString().slice(0, 10),
    HISTORY_WEEKS * 7,
  );
  const [pages, psiRows, cruxRows, live] = await Promise.all([
    WebVitalsRepository.listPages(project.id),
    WebVitalsPageQueries.listPsiForUrl(project.id, urls),
    WebVitalsPageQueries.listCruxForUrl(project.id, urls, since),
    input.live ? liveCheck(url) : Promise.resolve(null),
  ]);

  const regressions: Regression[] = [];
  const crux = summarizeCrux(cruxRows, regressions);
  const psi = PSI_STRATEGIES.flatMap((strategy) => {
    const row = psiRows.find((r) => r.strategy === strategy);
    if (!row) return [];
    return [
      {
        strategy,
        checkedAt: row.createdAt,
        errorMessage: row.errorMessage,
        scores: {
          performance: row.performance,
          seo: row.seo,
          accessibility: row.accessibility,
          bestPractices: row.bestPractices,
        },
        opportunities: row.opportunities.map((o) => ({
          title: o.title,
          displayValue: o.displayValue,
          savingsMs: o.savingsMs,
        })),
      },
    ];
  });
  const tracked = pages.find((page) => urls.includes(page.url));
  return {
    url,
    domain: project.domain,
    tracked: tracked ? tracked.source : null,
    stored: {
      psi,
      crux: crux.map((target) => ({
        formFactor: target.formFactor,
        periodEnd: target.periodEnd,
        metrics: target.metrics.map(({ trend, ...metric }) => ({
          ...metric,
          trend: trend.slice(-HISTORY_WEEKS),
        })),
      })),
      regressions,
    },
    live,
  };
}
