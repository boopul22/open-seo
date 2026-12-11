import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import { discoverUrls } from "@/server/lib/audit/discovery";
import {
  canonicalUrlKey,
  isAuditablePageUrl,
} from "@/server/lib/audit/url-utils";
import {
  FORM_FACTORS,
  MAX_PAGES,
  homePageUrl,
  type PsiStrategy,
} from "@/shared/web-vitals";
import {
  fetchCruxHistory,
  fetchCruxRecord,
  fetchPsi,
  type CruxTarget,
} from "./googleSpeedClient";
import type { CruxPoint } from "./googleSpeedParsers";
import { WebVitalsRepository } from "./WebVitalsRepository";
import { WebVitalsPageQueries } from "./webVitalsPageQueries";

// The steps of one project's check, run by WebVitalsWorkflow. Calls only
// Google's Chrome UX Report and PageSpeed Insights APIs with
// GOOGLE_PSI_API_KEY; never DataForSEO. Every run first reads the site's
// robots.txt and sitemaps, so it checks every live page without setup.
//
// Rate limits (the key's quota: PSI 25,000 a day, CrUX 150 a minute). CrUX
// calls go one at a time, a second apart (under 60 a minute per run). PageSpeed
// checks run PSI_CONCURRENCY at once; each takes 10-40s on Google's side, so a
// run makes about 15 a minute. The weekly job checks one project at a time and
// Run now allows two more runs at once, so all runs together stay well inside
// the quota. 429s back off and retry (googleSpeedClient.ts), and a failed call
// never fails the whole run.

export const GOOGLE_KEY_MISSING_MESSAGE = "Google API key not set";
// A run still "running" after this long died without finishing. A site with
// the full MAX_PAGES takes about four hours.
export const STALE_RUN_MS = 12 * 60 * 60 * 1000;
const CRUX_GAP_MS = 1_000;
export const PSI_CONCURRENCY = 8;
// Pages per CrUX step: two calls each, so a step takes under a minute.
export const CRUX_PAGES_PER_STEP = 20;
// Runs kept per project, with their PageSpeed results.
const RUNS_KEPT = 8;
// Error lines kept per step, so a site that is down doesn't flood the run.
const ERRORS_PER_STEP = 3;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The key, or null when unset or still the .env.selfhost placeholder. */
export async function getGoogleApiKey(): Promise<string | null> {
  const key = (await getOptionalEnvValue("GOOGLE_PSI_API_KEY"))?.trim();
  if (!key || key.startsWith("PASTE_")) return null;
  return key;
}

async function requireKey(): Promise<string> {
  const key = await getGoogleApiKey();
  if (!key) throw new Error(GOOGLE_KEY_MISSING_MESSAGE);
  return key;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function staleCutoff(): string {
  return new Date(Date.now() - STALE_RUN_MS).toISOString();
}

export type RunPlan = {
  runId: string;
  projectId: string;
  origins: string[];
  pages: string[];
  knownTargets: string[];
};

/**
 * The site's live pages from robots.txt and its sitemaps (nested indexes
 * included), on the site's own host (with or without www), documents only,
 * one URL per page. Null when no sitemap could be read.
 */
async function discoverSitemapPages(domain: string): Promise<string[] | null> {
  try {
    const { urls } = await discoverUrls(`https://${domain}`, MAX_PAGES);
    const seen = new Set<string>();
    const pages: string[] = [];
    for (const url of urls) {
      if (!isAuditablePageUrl(url)) continue;
      const key = canonicalUrlKey(url);
      if (seen.has(key)) continue;
      seen.add(key);
      pages.push(url);
    }
    return pages.length > 0 ? pages : null;
  } catch (error) {
    console.warn(
      `[web-vitals] sitemap discovery failed for ${domain}: ${describe(error)}`,
    );
    return null;
  }
}

/**
 * Creates the run (unless Run now already did), refreshes the page list from
 * the site's sitemaps and lists what to check. Null when the project is gone,
 * has no website, or is already being checked.
 */
export async function planRun(input: {
  projectId: string;
  runId?: string;
}): Promise<RunPlan | null> {
  const project = await WebVitalsRepository.getActiveProject(input.projectId);
  if (!project?.domain) {
    if (input.runId) {
      await WebVitalsRepository.finishRun(
        input.runId,
        "failed",
        "The project has no website.",
      );
    }
    return null;
  }
  let runId = input.runId;
  if (!runId) {
    if (await WebVitalsRepository.getRunningRun(project.id, staleCutoff())) {
      return null;
    }
    runId = await WebVitalsRepository.createRun(project.id, "schedule");
  }
  const domain = project.domain;
  const bare = domain.replace(/^www\./, "");

  // An unreadable sitemap keeps last week's pages rather than dropping them.
  const sitemapPages = await discoverSitemapPages(domain);
  if (sitemapPages) {
    const homeKey = canonicalUrlKey(homePageUrl(domain));
    await WebVitalsPageQueries.syncDiscoveredPages({
      projectId: project.id,
      homeUrl:
        sitemapPages.find((url) => canonicalUrlKey(url) === homeKey) ??
        homePageUrl(domain),
      sitemapUrls: sitemapPages.slice(0, MAX_PAGES),
    });
  }
  const stored = await WebVitalsRepository.listPages(project.id);
  const home =
    stored.find((page) => page.source === "home")?.url ?? homePageUrl(domain);
  const pages = [
    home,
    ...stored.filter((page) => page.url !== home).map((page) => page.url),
  ].slice(0, MAX_PAGES + 1);
  await WebVitalsPageQueries.setRunChecksTotal(runId, pages.length * 2);
  return {
    runId,
    projectId: project.id,
    // CrUX keys origins exactly; a site served from www has its data there.
    origins: domain.startsWith("www.")
      ? [`https://${domain}`, `https://${bare}`]
      : [`https://${domain}`, `https://www.${domain}`],
    pages,
    knownTargets: [...(await WebVitalsRepository.listCruxTargets(project.id))],
  };
}

/**
 * Latest CrUX record for phone and desktop, plus the 25-week history the
 * first time the target has data. Errors are returned, not thrown.
 */
export async function collectCrux(input: {
  plan: RunPlan;
  scope: "origin" | "page";
  url: string;
}): Promise<{ hasData: boolean; errors: string[] }> {
  const apiKey = await requireKey();
  const target: CruxTarget =
    input.scope === "origin" ? { origin: input.url } : { url: input.url };
  let hasData = false;
  const errors: string[] = [];
  for (const formFactor of FORM_FACTORS) {
    const save = (points: CruxPoint[]) =>
      WebVitalsRepository.upsertCruxPoints({
        projectId: input.plan.projectId,
        scope: input.scope,
        url: input.url,
        formFactor,
        points,
      });
    try {
      await sleep(CRUX_GAP_MS);
      const latest = await fetchCruxRecord(apiKey, target, formFactor);
      if (!latest) continue;
      hasData = true;
      const key = `${input.scope}|${input.url}|${formFactor}`;
      if (!input.plan.knownTargets.includes(key)) {
        await sleep(CRUX_GAP_MS);
        const history = await fetchCruxHistory(apiKey, target, formFactor);
        if (history) await save(history);
      }
      await save(latest);
    } catch (error) {
      errors.push(`CrUX ${input.url} (${formFactor}): ${describe(error)}`);
    }
  }
  return { hasData, errors };
}

/** Page-level CrUX for a batch of pages, one call at a time. */
export async function collectCruxPages(input: {
  plan: RunPlan;
  urls: string[];
}): Promise<{ errors: string[] }> {
  const errors: string[] = [];
  for (const url of input.urls) {
    const result = await collectCrux({ plan: input.plan, scope: "page", url });
    errors.push(...result.errors);
  }
  return { errors: errors.slice(0, ERRORS_PER_STEP) };
}

/** One PageSpeed Insights check, stored as a result or a failed result. */
async function collectPsi(input: {
  plan: RunPlan;
  url: string;
  strategy: PsiStrategy;
}): Promise<{ ok: boolean; error: string | null }> {
  const save = (
    result: Awaited<ReturnType<typeof fetchPsi>> | null,
    errorMessage: string | null,
  ) =>
    WebVitalsRepository.insertPsiResult({
      runId: input.plan.runId,
      projectId: input.plan.projectId,
      url: input.url,
      strategy: input.strategy,
      result,
      errorMessage,
    });
  try {
    const result = await fetchPsi(
      await requireKey(),
      input.url,
      input.strategy,
    );
    await save(result, null);
    return { ok: true, error: null };
  } catch (error) {
    const message = describe(error).slice(0, 500);
    await save(null, message);
    return {
      ok: false,
      error: `PageSpeed ${input.url} (${input.strategy}): ${message}`,
    };
  }
}

/** A batch of PageSpeed checks, all at once (PSI_CONCURRENCY per batch). */
export async function collectPsiBatch(input: {
  plan: RunPlan;
  jobs: { url: string; strategy: PsiStrategy }[];
}): Promise<{ succeeded: number; errors: string[] }> {
  const outcomes = await Promise.all(
    input.jobs.map((job) => collectPsi({ plan: input.plan, ...job })),
  );
  return {
    succeeded: outcomes.filter((outcome) => outcome.ok).length,
    errors: outcomes
      .flatMap((outcome) => (outcome.error ? [outcome.error] : []))
      .slice(0, ERRORS_PER_STEP),
  };
}

export async function finishRun(
  plan: Pick<RunPlan, "runId" | "projectId">,
  psiSucceeded: number,
  errors: string[],
) {
  await WebVitalsRepository.finishRun(
    plan.runId,
    psiSucceeded === 0 ? "failed" : "completed",
    errors.length > 0 ? errors.join("\n").slice(0, 2000) : null,
  );
  await WebVitalsPageQueries.pruneOldRuns(plan.projectId, RUNS_KEPT);
}

export async function failRun(runId: string, message: string) {
  await WebVitalsRepository.finishRun(runId, "failed", message.slice(0, 2000));
}
