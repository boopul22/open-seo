import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import {
  FORM_FACTORS,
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

// The steps of one project's check, run by WebVitalsWorkflow. Calls only
// Google's Chrome UX Report and PageSpeed Insights APIs with
// GOOGLE_PSI_API_KEY; never DataForSEO.
//
// Rate limits (the key's quota: PSI 30 a minute and 25,000 a day, CrUX 150 a
// minute). A workflow instance makes its calls one at a time, spaced so one
// instance stays under 10 PSI and 50 CrUX calls a minute; the weekly job is a
// single instance, and Run now allows at most two checks at once, so all runs
// together stay under 20 PSI and 100 CrUX calls a minute. 429s back off and
// retry (googleSpeedClient.ts) and a failed call never fails the whole run.

export const GOOGLE_KEY_MISSING_MESSAGE = "Google API key not set";
// A run still "running" after this long died without finishing.
export const STALE_RUN_MS = 60 * 60 * 1000;
const CRUX_GAP_MS = 1_200;
const PSI_MIN_STEP_MS = 6_000;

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
 * Creates the run (unless Run now already did) and lists what to check. Null
 * when the project is gone, has no website, or is already being checked.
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
  const extraPages = await WebVitalsRepository.listPages(project.id);
  return {
    runId,
    projectId: project.id,
    // CrUX keys origins exactly; a site served from www has its data there.
    origins: domain.startsWith("www.")
      ? [`https://${domain}`, `https://${bare}`]
      : [`https://${domain}`, `https://www.${domain}`],
    pages: [homePageUrl(domain), ...extraPages.map((p) => p.url)],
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

/** One PageSpeed Insights check, stored as a result or a failed result. */
export async function collectPsi(input: {
  plan: RunPlan;
  url: string;
  strategy: PsiStrategy;
}): Promise<{ ok: boolean; error: string | null }> {
  const startedAt = Date.now();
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
  let outcome: { ok: boolean; error: string | null };
  try {
    const result = await fetchPsi(
      await requireKey(),
      input.url,
      input.strategy,
    );
    await save(result, null);
    outcome = { ok: true, error: null };
  } catch (error) {
    const message = describe(error).slice(0, 500);
    await save(null, message);
    outcome = {
      ok: false,
      error: `PageSpeed ${input.url} (${input.strategy}): ${message}`,
    };
  }
  // Space PSI calls: a fast answer still waits out the minimum.
  const remaining = PSI_MIN_STEP_MS - (Date.now() - startedAt);
  if (remaining > 0) await sleep(remaining);
  return outcome;
}

export async function finishRun(
  runId: string,
  psiSucceeded: number,
  errors: string[],
) {
  await WebVitalsRepository.finishRun(
    runId,
    psiSucceeded === 0 ? "failed" : "completed",
    errors.length > 0 ? errors.join("\n").slice(0, 2000) : null,
  );
}

export async function failRun(runId: string, message: string) {
  await WebVitalsRepository.finishRun(runId, "failed", message.slice(0, 2000));
}
