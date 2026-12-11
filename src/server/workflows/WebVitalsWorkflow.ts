import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { chunk } from "remeda";
import { PSI_STRATEGIES } from "@/shared/web-vitals";
import {
  CRUX_PAGES_PER_STEP,
  PSI_CONCURRENCY,
  collectCrux,
  collectCruxPages,
  collectPsiBatch,
  failRun,
  finishRun,
  planRun,
} from "@/server/features/web-vitals/webVitalsRun";
import { describeError } from "@/server/lib/errors";
import { startWorkflow } from "@/server/lib/startWorkflow";
import { pgStep } from "./pgStep";
import { yieldingStep } from "./yieldingStep";

export type WebVitalsPayload = {
  // Checked in order: this instance checks the first project, then starts a
  // new instance for the rest, so each instance's step count stays bounded
  // however many projects and pages there are. Run now passes the run it
  // already created; the weekly job lets each project's plan step create one.
  projects: { projectId: string; runId?: string }[];
  // Names the weekly chain's instances (e.g. the date it started).
  chainKey?: string;
};

// Each step catches its own call failures, so a retry only covers the engine
// itself (an evicted isolate), never a second paid call.
const ONCE = {
  retries: { limit: 1, delay: "10 seconds" as const },
  timeout: "10 minutes" as const,
};

/**
 * The Google speed check (Chrome UX Report + PageSpeed Insights) of every
 * live page of a project, in batched steps, so a long run never sits in one
 * invocation. See webVitalsRun.ts for the rate limits.
 */
export class WebVitalsWorkflow extends WorkflowEntrypoint<
  Env,
  WebVitalsPayload
> {
  async run(event: WorkflowEvent<WebVitalsPayload>, engineStep: WorkflowStep) {
    const step = yieldingStep(engineStep);
    const [entry, ...rest] = event.payload.projects;
    if (entry) await this.checkProject(step, entry);
    if (rest.length > 0) {
      const chainKey = event.payload.chainKey ?? event.instanceId;
      await step.do(`next-${rest[0].projectId}`, ONCE, () =>
        startWorkflow(
          this.env.WEB_VITALS_WORKFLOW,
          {
            id: `${chainKey}-${rest[0].projectId}`.slice(0, 100),
            params: { projects: rest, chainKey },
          },
          "web-vitals",
        ),
      );
    }
  }

  private async checkProject(
    step: WorkflowStep,
    entry: WebVitalsPayload["projects"][number],
  ) {
    const label = entry.runId ?? entry.projectId;
    const plan = await pgStep(step, `plan-${label}`, ONCE, () =>
      planRun(entry),
    );
    if (!plan) return;
    try {
      const errors: string[] = [];
      for (const [i, origin] of plan.origins.entries()) {
        const result = await pgStep(step, `crux-origin-${i}`, ONCE, () =>
          collectCrux({ plan, scope: "origin", url: origin }),
        );
        errors.push(...result.errors);
        if (result.hasData) break;
      }
      for (const [i, urls] of chunk(
        plan.pages,
        CRUX_PAGES_PER_STEP,
      ).entries()) {
        const result = await pgStep(step, `crux-pages-${i}`, ONCE, () =>
          collectCruxPages({ plan, urls }),
        );
        errors.push(...result.errors);
      }
      let psiSucceeded = 0;
      const psiJobs = plan.pages.flatMap((url) =>
        PSI_STRATEGIES.map((strategy) => ({ url, strategy })),
      );
      for (const [i, jobs] of chunk(psiJobs, PSI_CONCURRENCY).entries()) {
        const result = await pgStep(step, `psi-${i}`, ONCE, () =>
          collectPsiBatch({ plan, jobs }),
        );
        psiSucceeded += result.succeeded;
        errors.push(...result.errors);
      }
      await pgStep(step, `finish-${plan.runId}`, ONCE, () =>
        finishRun(plan, psiSucceeded, errors.slice(0, 20)),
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
