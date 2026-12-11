import { lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { googleApiUsage } from "@/db/schema";

// One quota for every call to Google's speed APIs, whichever worker or run
// makes it: the weekly Web Vitals check, Run now, the site audit's
// Lighthouse step and the MCP page check. Each call takes a slot in a shared
// per-minute counter first, and waits for the next minute when the minute is
// full, so the total never passes the key's quota however many runs overlap.
//
// Google's default quotas per Cloud project: PageSpeed Insights 240 a minute
// and 25,000 a day; Chrome UX Report 150 a minute. The limits here leave
// headroom for calls made with the same key from elsewhere.
export const GOOGLE_QUOTA = {
  psi: { perMinute: 180, perDay: 24_000 },
  crux: { perMinute: 120 },
} as const;

export type GoogleApi = keyof typeof GOOGLE_QUOTA;

export class GoogleDailyQuotaError extends Error {
  constructor() {
    super(
      `Google PageSpeed daily limit reached (${GOOGLE_QUOTA.psi.perDay} checks). Checks resume tomorrow (UTC).`,
    );
    this.name = "GoogleDailyQuotaError";
  }
}

// Usage rows older than this are deleted when a new minute starts.
const KEEP_MS = 2 * 24 * 60 * 60 * 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Adds one call to a period's counter and returns the new count. */
async function increment(api: string, period: string): Promise<number> {
  const [row] = await db
    .insert(googleApiUsage)
    .values({ api, period, count: 1 })
    .onConflictDoUpdate({
      target: [googleApiUsage.api, googleApiUsage.period],
      set: { count: sql`${googleApiUsage.count} + 1` },
    })
    .returning({ count: googleApiUsage.count });
  return row?.count ?? 1;
}

/**
 * Waits until the call fits in this minute's quota for the API, then counts
 * it. A PageSpeed call past the daily quota throws GoogleDailyQuotaError.
 */
export async function takeGoogleQuota(api: GoogleApi): Promise<void> {
  for (;;) {
    const now = new Date();
    const minute = now.toISOString().slice(0, 16);
    const count = await increment(api, minute);
    if (count === 1) {
      // First call of a new minute: drop old periods. Day periods
      // ("YYYY-MM-DD") sort before minutes of the same day, so the cutoff
      // keeps today's and yesterday's.
      const cutoff = new Date(now.getTime() - KEEP_MS).toISOString();
      await db.delete(googleApiUsage).where(lt(googleApiUsage.period, cutoff));
    }
    if (count <= GOOGLE_QUOTA[api].perMinute) break;
    const nextMinute = (Math.floor(now.getTime() / 60_000) + 1) * 60_000;
    // A little spread, so waiting calls don't all fire at the same instant.
    await sleep(nextMinute - now.getTime() + Math.random() * 2_000);
  }
  if (api === "psi") {
    const today = new Date().toISOString().slice(0, 10);
    if ((await increment("psi-day", today)) > GOOGLE_QUOTA.psi.perDay) {
      throw new GoogleDailyQuotaError();
    }
  }
}
