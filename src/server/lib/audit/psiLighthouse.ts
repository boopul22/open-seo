import { z } from "zod";
import { fetchPsiRaw } from "@/server/features/web-vitals/googleSpeedClient";
import { getGoogleApiKey } from "@/server/features/web-vitals/webVitalsRun";
import {
  buildStoredLighthouseIssues,
  buildStoredLighthouseMetrics,
  type RawLighthouseAudit,
  type RawLighthouseCategory,
  scoreToPercent,
  type StoredLighthousePayload,
  storedLighthousePayloadSchema,
} from "@/server/lib/lighthouseStoredPayload";

// The site audit's Lighthouse checks, run by Google PageSpeed Insights with
// GOOGLE_PSI_API_KEY. Owner rule: page speed never comes from DataForSEO, and
// there is no fallback to it. The stored payload keeps the shape the audit UI
// and get_audit_lighthouse read.

export const PSI_KEY_MISSING_MESSAGE =
  "Google API key not set: Lighthouse check skipped";

// PSI allows 30 calls a minute for this key. Calls start at least 3 s apart
// per isolate (20 a minute), however many pages the audit checks at once.
const PSI_START_GAP_MS = 3_000;
let nextStart = 0;
async function psiSlot() {
  const now = Date.now();
  const wait = Math.max(0, nextStart - now);
  nextStart = Math.max(now, nextStart) + PSI_START_GAP_MS;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

const psiResponseSchema = z.object({
  lighthouseResult: z.object({
    requestedUrl: z.string().optional(),
    finalUrl: z.string().optional(),
    lighthouseVersion: z.string().optional(),
    runtimeError: z
      .looseObject({ code: z.string(), message: z.string().optional() })
      .optional(),
    // Only the key map is copied; the audit bodies stay the response's own
    // objects (see dataforseoLighthousePayload.ts on memory).
    categories: z
      .record(z.string(), z.custom<RawLighthouseCategory>())
      .optional(),
    audits: z.record(z.string(), z.custom<RawLighthouseAudit>()).optional(),
  }),
});

/** A PageSpeed Insights response reduced to the stored Lighthouse payload. */
export function parsePsiLighthousePayload(
  body: unknown,
  input: { url: string; strategy: "mobile" | "desktop" },
): StoredLighthousePayload {
  const parsed = psiResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error("PageSpeed Insights returned an invalid response");
  }
  const result = parsed.data.lighthouseResult;
  if (result.runtimeError && result.runtimeError.code !== "NO_ERROR") {
    throw new Error(
      `Lighthouse could not check the page: ${result.runtimeError.message ?? result.runtimeError.code}`,
    );
  }
  const categories = result.categories ?? {};
  const audits = result.audits ?? {};
  const issueReport = buildStoredLighthouseIssues({ audits, categories });
  const payload: StoredLighthousePayload = {
    version: 2,
    source: "google-psi",
    hasIssueDetails: issueReport.hasIssueDetails,
    metadata: {
      requestedUrl: result.requestedUrl ?? input.url,
      finalUrl: result.finalUrl ?? input.url,
      strategy: input.strategy,
      fetchedAt: new Date().toISOString(),
      lighthouseVersion: result.lighthouseVersion ?? null,
      taskId: null,
      cost: null,
    },
    scores: {
      performance: scoreToPercent(categories.performance?.score),
      accessibility: scoreToPercent(categories.accessibility?.score),
      "best-practices": scoreToPercent(categories["best-practices"]?.score),
      seo: scoreToPercent(categories.seo?.score),
    },
    metrics: buildStoredLighthouseMetrics({ audits }),
    issues: issueReport.issues,
  };
  if (Object.values(payload.scores).every((score) => score == null)) {
    throw new Error("PageSpeed Insights returned no category scores");
  }
  const validated = storedLighthousePayloadSchema.safeParse(payload);
  if (!validated.success) {
    throw new Error("PageSpeed Insights returned an invalid report");
  }
  return payload;
}

/** One Lighthouse check through PageSpeed Insights; null when the key is missing. */
export async function fetchPsiLighthouse(input: {
  url: string;
  strategy: "mobile" | "desktop";
}): Promise<StoredLighthousePayload | null> {
  const apiKey = await getGoogleApiKey();
  if (!apiKey) return null;
  await psiSlot();
  const body = await fetchPsiRaw(apiKey, input.url, input.strategy);
  return parsePsiLighthousePayload(body, input);
}
