import { sort } from "remeda";
import { z } from "zod";
import {
  indexingStatus,
  reasonInfo,
  reasonSource,
  type IndexingStatus,
} from "@/shared/gsc-indexing";

// Turns stored counts into the report's reasons and trend: Search Console's
// "Why pages aren't indexed" table, with what each reason means, its last 30
// days and its change over the week.

const DAY_MS = 24 * 60 * 60 * 1000;
const REASON_TREND_DAYS = 30;

type ReasonCount = {
  coverageState: string | null;
  verdict: string | null;
  pages: number;
  inSitemap: number;
  withImpressions: number;
};
type DailyCount = { day: string; coverageState: string; pages: number };

function statusOfState(coverageState: string, verdict: string | null) {
  return indexingStatus({
    coverageState,
    verdict,
    inspectedAt: "inspected",
    inspectError: null,
  });
}

/** The coverage states of the project that make up each status. */
export function statesByStatus(
  rows: { coverageState: string | null; verdict: string | null }[],
) {
  const map = new Map<IndexingStatus, Set<string>>();
  for (const row of rows) {
    if (!row.coverageState) continue;
    const status = statusOfState(row.coverageState, row.verdict);
    if (!map.has(status)) map.set(status, new Set());
    map.get(status)!.add(row.coverageState);
  }
  return map;
}

/** One row per coverage state (Google may pair one state with two verdicts). */
function mergeReasons(rows: ReasonCount[]) {
  const merged = new Map<
    string,
    Omit<ReasonCount, "verdict" | "coverageState"> & {
      coverageState: string;
      status: IndexingStatus;
    }
  >();
  for (const row of rows) {
    if (!row.coverageState) continue;
    const known = merged.get(row.coverageState);
    if (known) {
      known.pages += row.pages;
      known.inSitemap += row.inSitemap;
      known.withImpressions += row.withImpressions;
    } else {
      merged.set(row.coverageState, {
        coverageState: row.coverageState,
        status: statusOfState(row.coverageState, row.verdict),
        pages: row.pages,
        inSitemap: row.inSitemap,
        withImpressions: row.withImpressions,
      });
    }
  }
  return merged;
}

export function buildReasonsAndTrend(input: {
  reasons: ReasonCount[];
  daily: DailyCount[];
  now: number;
}) {
  const merged = mergeReasons(input.reasons);
  const pagesOn = (day: string, coverageState: string) =>
    input.daily.find(
      (row) => row.day === day && row.coverageState === coverageState,
    )?.pages ?? 0;

  const days = [...new Set(input.daily.map((row) => row.day))];
  const trend = days.map((day) => {
    const point = { day, indexed: 0, notIndexed: 0, unknown: 0 };
    for (const row of input.daily) {
      if (row.day !== day) continue;
      const status =
        merged.get(row.coverageState)?.status ??
        reasonInfo(row.coverageState)?.status ??
        "not_indexed";
      if (status === "indexed") point.indexed += row.pages;
      else if (status === "unknown") point.unknown += row.pages;
      else point.notIndexed += row.pages;
    }
    return point;
  });

  const reasonDays = days.slice(-REASON_TREND_DAYS);
  // The latest snapshot at least a week old, for each reason's change.
  const weekAgo = new Date(input.now - 7 * DAY_MS).toISOString().slice(0, 10);
  const dayWeekAgo = days.filter((day) => day <= weekAgo).at(-1) ?? null;
  const reasons = sort(
    [...merged.values()].map((reason) => {
      const info = reasonInfo(reason.coverageState);
      return {
        ...reason,
        source: reasonSource(reason.coverageState),
        appearance: info?.appearance ?? false,
        meaning: info?.meaning ?? null,
        fix: info?.fix ?? null,
        trend: reasonDays.map((day) => pagesOn(day, reason.coverageState)),
        changeWeek: dayWeekAgo
          ? reason.pages - pagesOn(dayWeekAgo, reason.coverageState)
          : null,
      };
    }),
    (a, b) => b.pages - a.pages,
  );

  const pagesWith = (status: IndexingStatus) =>
    reasons
      .filter((reason) => reason.status === status)
      .reduce((sum, reason) => sum + reason.pages, 0);
  return {
    reasons,
    trend,
    indexed: pagesWith("indexed"),
    notIndexed: pagesWith("not_indexed"),
    unknown: pagesWith("unknown"),
  };
}

// The parts of a stored inspection result the page detail shows.
const issueSchema = z.object({ issueMessage: z.string().optional() });
const storedResultSchema = z.object({
  indexStatusResult: z
    .object({
      sitemap: z.array(z.string()).optional(),
      referringUrls: z.array(z.string()).optional(),
    })
    .optional(),
  ampResult: z
    .object({
      verdict: z.string().optional(),
      ampUrl: z.string().optional(),
      issues: z.array(issueSchema).optional(),
    })
    .optional(),
  mobileUsabilityResult: z
    .object({ verdict: z.string().optional() })
    .optional(),
});

export function parseResult(json: string | null) {
  if (!json) return null;
  try {
    const parsed = storedResultSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
