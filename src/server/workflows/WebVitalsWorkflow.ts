import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { PSI_STRATEGIES } from "@/shared/web-vitals";
import {
  collectCrux,
  collectPsi,
  failRun,
  finishRun,
  planRun,
} from "@/server/features/web-vitals/webVitalsRun";
import { describeError } from "@/server/lib/errors";
import { pgStep } from "./pgStep";
import { yieldingStep } from "./yieldingStep";

export type WebVitalsPayload = {
  // One entry per project, checked in order. Run now passes the run it
  // already created; the weekly job lets each project's plan step create one.
  projects: { projectId: string; runId?: string }[];
};

// Each step catches its own call failures, so a retry only covers the engine
// itself (an evicted isolate), never a second paid call.
const ONCE = {
  retries: { limit: 1, delay: "10 seconds" as const },
  timeout: "10 minutes" as const,
};

/**
 * The Google speed check (Chrome UX Report + PageSpeed Insights) for a list of
 * projects, one call at a time in steps, so a long weekly run never sits in
 * one invocation. See webVitalsRun.ts for the rate limits.
 */
export class WebVitalsWorkflow extends WorkflowEntrypoint<
  Env,
  WebVitalsPayload
> {
  async run(event: WorkflowEvent<WebVitalsPayload>, engineStep: WorkflowStep) {
    const step = yieldingStep(engineStep);
    for (const entry of event.payload.projects) {
      const label = entry.runId ?? entry.projectId;
      const plan = await pgStep(step, `plan-${label}`, ONCE, () =>
        planRun(entry),
      );
      if (!plan) continue;
      try {
        const errors: string[] = [];
        for (const [i, origin] of plan.origins.entries()) {
          const result = await pgStep(
            step,
            `crux-origin-${plan.runId}-${i}`,
            ONCE,
            () => collectCrux({ plan, scope: "origin", url: origin }),
          );
          errors.push(...result.errors);
          if (result.hasData) break;
        }
        for (const [i, url] of plan.pages.entries()) {
          const result = await pgStep(
            step,
            `crux-page-${plan.runId}-${i}`,
            ONCE,
            () => collectCrux({ plan, scope: "page", url }),
          );
          errors.push(...result.errors);
        }
        let psiSucceeded = 0;
        const psiJobs = plan.pages.flatMap((url, i) =>
          PSI_STRATEGIES.map((strategy) => ({ url, i, strategy })),
        );
        for (const { url, i, strategy } of psiJobs) {
          const result = await pgStep(
            step,
            `psi-${plan.runId}-${i}-${strategy}`,
            ONCE,
            () => collectPsi({ plan, url, strategy }),
          );
          if (result.ok) psiSucceeded++;
          else if (result.error) errors.push(result.error);
        }
        await pgStep(step, `finish-${plan.runId}`, ONCE, () =>
          finishRun(plan.runId, psiSucceeded, errors),
        );
      } catch (error) {
        console.error(
          `[web-vitals] run ${plan.runId} failed: ${describeError(error)}`,
        );
        await pgStep(step, `fail-${plan.runId}`, ONCE, () =>
          failRun(plan.runId, describeError(error)),
        );
      }
    }
  }
}
