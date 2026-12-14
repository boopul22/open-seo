import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import {
  INSPECT_BATCH,
  failRun,
  finishRun,
  inspectBatch,
  planRun,
} from "@/server/features/gsc/indexing/indexingRun";
import { describeError } from "@/server/lib/errors";
import { pgStep } from "./pgStep";
import { yieldingStep } from "./yieldingStep";

export type IndexingPayload = {
  runId: string;
  projectId: string;
  domain: string | null;
};

// Each step catches its own call failures, so a retry only covers the engine
// itself (an evicted isolate).
const ONCE = {
  retries: { limit: 1, delay: "10 seconds" as const },
  timeout: "10 minutes" as const,
};

/**
 * One project's page indexing check: refresh the page list, then inspect
 * due pages in batches until the day's quota or the list runs out
 * (indexingRun.ts has the limits).
 */
export class IndexingWorkflow extends WorkflowEntrypoint<Env, IndexingPayload> {
  async run(event: WorkflowEvent<IndexingPayload>, engineStep: WorkflowStep) {
    const step = yieldingStep(engineStep);
    const { runId } = event.payload;
    try {
      const plan = await pgStep(step, "plan", ONCE, () =>
        planRun(event.payload),
      );
      if (!plan) return;
      let done = 0;
      let error: string | null = null;
      for (let i = 0; done < plan.planned; i++) {
        const result = await pgStep(step, `inspect-${i}`, ONCE, () =>
          inspectBatch({
            plan,
            limit: Math.min(INSPECT_BATCH, plan.planned - done),
          }),
        );
        done += result.inspected;
        error = result.error;
        if (result.stop || result.inspected === 0) break;
      }
      await pgStep(step, "finish", ONCE, () => finishRun(plan, error));
    } catch (error) {
      console.error(
        `[gsc-indexing] run ${runId} failed: ${describeError(error)}`,
      );
      await pgStep(step, "fail", ONCE, () =>
        failRun(runId, describeError(error)),
      );
    }
  }
}
