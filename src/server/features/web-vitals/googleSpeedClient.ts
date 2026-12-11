import type { FormFactor, PsiStrategy } from "@/shared/web-vitals";
import { takeGoogleQuota, type GoogleApi } from "./googleQuota";
import {
  parseCruxHistory,
  parseCruxRecord,
  parsePsiResult,
  type CruxPoint,
  type PsiResult,
} from "./googleSpeedParsers";

// Google's Chrome UX Report and PageSpeed Insights APIs, called with one API
// key (GOOGLE_PSI_API_KEY). Every call, retries included, first takes a slot
// in the shared per-minute quota (googleQuota.ts), and backs off and retries
// on 429 and 5xx.

const CRUX_BASE = "https://chromeuxreport.googleapis.com/v1/records";
const PSI_URL = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const CRUX_TIMEOUT_MS = 20_000;
// Lighthouse runs on Google's side and can take a minute on slow pages.
const PSI_TIMEOUT_MS = 120_000;
const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];

export class GoogleApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(response: Response, attempt: number): number {
  const retryAfter = Number(response.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1000, 60_000);
  }
  return RETRY_DELAYS_MS[attempt];
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      body &&
      typeof body === "object" &&
      "error" in body &&
      body.error &&
      typeof body.error === "object" &&
      "message" in body.error &&
      typeof body.error.message === "string"
    ) {
      // Google echoes the request URL in some messages; never log the key.
      return body.error.message.replace(/key=[^&\s]+/g, "key=***");
    }
  } catch {
    // Not JSON.
  }
  return `HTTP ${response.status}`;
}

/** Fetch JSON, retrying 429 and 5xx. Returns null on 404 (CrUX: no data). */
async function fetchGoogleJson(
  api: GoogleApi,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    await takeGoogleQuota(api);
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw new GoogleApiError(
        error instanceof Error && error.name === "TimeoutError"
          ? "Google did not answer in time"
          : "Could not reach Google",
        0,
      );
    }
    if (response.ok) return response.json();
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    const retryable = response.status === 429 || response.status >= 500;
    if (retryable && attempt < RETRY_DELAYS_MS.length) {
      const delay = retryDelay(response, attempt);
      await response.body?.cancel();
      await sleep(delay);
      continue;
    }
    throw new GoogleApiError(await errorMessage(response), response.status);
  }
}

export type CruxTarget = { origin: string } | { url: string };

async function queryCrux(
  apiKey: string,
  endpoint: "queryRecord" | "queryHistoryRecord",
  target: CruxTarget,
  formFactor: FormFactor,
): Promise<unknown> {
  return fetchGoogleJson(
    "crux",
    `${CRUX_BASE}:${endpoint}?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...target, formFactor }),
    },
    CRUX_TIMEOUT_MS,
  );
}

/** The latest 28-day CrUX record, or null when CrUX has no data for the target. */
export async function fetchCruxRecord(
  apiKey: string,
  target: CruxTarget,
  formFactor: FormFactor,
): Promise<CruxPoint[] | null> {
  const body = await queryCrux(apiKey, "queryRecord", target, formFactor);
  return body === null ? null : parseCruxRecord(body);
}

/** The last 25 weekly CrUX periods, or null when CrUX has no data. */
export async function fetchCruxHistory(
  apiKey: string,
  target: CruxTarget,
  formFactor: FormFactor,
): Promise<CruxPoint[] | null> {
  const body = await queryCrux(
    apiKey,
    "queryHistoryRecord",
    target,
    formFactor,
  );
  return body === null ? null : parseCruxHistory(body);
}

const PSI_CATEGORIES = [
  "PERFORMANCE",
  "SEO",
  "ACCESSIBILITY",
  "BEST_PRACTICES",
];

/** Raw PageSpeed Insights response (a full Lighthouse result). */
export async function fetchPsiRaw(
  apiKey: string,
  url: string,
  strategy: PsiStrategy,
  categories: readonly string[] = PSI_CATEGORIES,
): Promise<unknown> {
  const params = new URLSearchParams({ url, strategy, key: apiKey });
  for (const category of categories) params.append("category", category);
  const body = await fetchGoogleJson(
    "psi",
    `${PSI_URL}?${params.toString()}`,
    { method: "GET" },
    PSI_TIMEOUT_MS,
  );
  if (body === null) {
    throw new GoogleApiError("PageSpeed Insights could not load the page", 404);
  }
  return body;
}

export async function fetchPsi(
  apiKey: string,
  url: string,
  strategy: PsiStrategy,
): Promise<PsiResult> {
  return parsePsiResult(await fetchPsiRaw(apiKey, url, strategy));
}
