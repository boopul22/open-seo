import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { googleApiUsage } from "@/db/schema";
import {
  GOOGLE_QUOTA,
  GoogleDailyQuotaError,
  takeGoogleQuota,
} from "./googleQuota";

// Real in-memory SQLite, so the shared counter is the row itself.
const { testDb, sqlite } = await vi.hoisted(async () => {
  const { createClient } = await import("@libsql/client");
  const { drizzle } = await import("drizzle-orm/libsql");
  const memory = createClient({ url: "file::memory:" });
  await memory.execute(
    "CREATE TABLE google_api_usage (api TEXT NOT NULL, period TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (api, period))",
  );
  return { testDb: drizzle(memory), sqlite: memory };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb }));

async function seed(api: string, period: string, count: number) {
  await testDb.insert(googleApiUsage).values({ api, period, count });
}

async function countOf(api: string, period: string) {
  const [row] = await testDb
    .select({ count: googleApiUsage.count })
    .from(googleApiUsage)
    .where(and(eq(googleApiUsage.api, api), eq(googleApiUsage.period, period)));
  return row?.count ?? 0;
}

beforeEach(async () => {
  await sqlite.execute("DELETE FROM google_api_usage");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(new Date("2026-12-11T12:00:30Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

it("holds a call once the minute's quota is used, and counts it in the next minute", async () => {
  await seed("crux", "2026-12-11T12:00", GOOGLE_QUOTA.crux.perMinute);
  let done = false;
  const call = takeGoogleQuota("crux").then(() => {
    done = true;
  });

  await vi.advanceTimersByTimeAsync(20_000);
  expect(done).toBe(false);

  await vi.advanceTimersByTimeAsync(15_000);
  await call;
  expect(await countOf("crux", "2026-12-11T12:01")).toBe(1);
});

it("refuses a PageSpeed call past the daily quota", async () => {
  await seed("psi-day", "2026-12-11", GOOGLE_QUOTA.psi.perDay);
  await expect(takeGoogleQuota("psi")).rejects.toThrow(GoogleDailyQuotaError);
});
