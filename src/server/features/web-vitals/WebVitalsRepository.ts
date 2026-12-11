import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  projects,
  webVitalsCruxMetrics,
  webVitalsPages,
  webVitalsPsiOpportunities,
  webVitalsPsiResults,
  webVitalsRuns,
} from "@/db/schema";
import type { FormFactor, PsiStrategy } from "@/shared/web-vitals";
import type { CruxPoint, PsiResult } from "./googleSpeedParsers";

type CruxScope = "origin" | "page";

async function listPages(projectId: string) {
  return db
    .select({ id: webVitalsPages.id, url: webVitalsPages.url })
    .from(webVitalsPages)
    .where(eq(webVitalsPages.projectId, projectId))
    .orderBy(asc(webVitalsPages.createdAt));
}

async function insertPage(projectId: string, url: string) {
  await db
    .insert(webVitalsPages)
    .values({ id: crypto.randomUUID(), projectId, url })
    .onConflictDoNothing();
}

async function deletePage(projectId: string, pageId: string) {
  await db
    .delete(webVitalsPages)
    .where(
      and(
        eq(webVitalsPages.projectId, projectId),
        eq(webVitalsPages.id, pageId),
      ),
    );
}

/** Projects the weekly job checks: not archived, with a website. */
async function listProjectsWithDomain() {
  return db
    .select({ id: projects.id, domain: projects.domain })
    .from(projects)
    .where(and(isNull(projects.archivedAt), isNotNull(projects.domain)));
}

async function getActiveProject(projectId: string) {
  const [row] = await db
    .select({ id: projects.id, domain: projects.domain })
    .from(projects)
    .where(and(eq(projects.id, projectId), isNull(projects.archivedAt)))
    .limit(1);
  return row ?? null;
}

/** Running runs across every project, for the global Run now limit. */
async function countRunningRuns(startedAfter: string) {
  const rows = await db
    .select({ id: webVitalsRuns.id })
    .from(webVitalsRuns)
    .where(
      and(
        eq(webVitalsRuns.status, "running"),
        gt(webVitalsRuns.startedAt, startedAfter),
      ),
    );
  return rows.length;
}

async function getRunningRun(projectId: string, startedAfter: string) {
  const [row] = await db
    .select({ id: webVitalsRuns.id })
    .from(webVitalsRuns)
    .where(
      and(
        eq(webVitalsRuns.projectId, projectId),
        eq(webVitalsRuns.status, "running"),
        gt(webVitalsRuns.startedAt, startedAfter),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function createRun(
  projectId: string,
  trigger: "schedule" | "manual",
): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(webVitalsRuns).values({
    id,
    projectId,
    trigger,
    startedAt: new Date().toISOString(),
  });
  return id;
}

async function finishRun(
  runId: string,
  status: "completed" | "failed",
  errorMessage: string | null,
) {
  await db
    .update(webVitalsRuns)
    .set({ status, errorMessage, completedAt: new Date().toISOString() })
    .where(eq(webVitalsRuns.id, runId));
}

async function listRecentRuns(projectId: string, limit: number) {
  return db
    .select()
    .from(webVitalsRuns)
    .where(eq(webVitalsRuns.projectId, projectId))
    .orderBy(desc(webVitalsRuns.startedAt))
    .limit(limit);
}

/** Targets (scope|url|formFactor) that already have CrUX rows. */
async function listCruxTargets(projectId: string): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({
      scope: webVitalsCruxMetrics.scope,
      url: webVitalsCruxMetrics.url,
      formFactor: webVitalsCruxMetrics.formFactor,
    })
    .from(webVitalsCruxMetrics)
    .where(eq(webVitalsCruxMetrics.projectId, projectId));
  return new Set(rows.map((r) => `${r.scope}|${r.url}|${r.formFactor}`));
}

// 12 bound values per row keeps a multi-row insert under D1's 100-value cap.
const CRUX_ROWS_PER_STATEMENT = 8;
const STATEMENTS_PER_BATCH = 40;

async function upsertCruxPoints(input: {
  projectId: string;
  scope: CruxScope;
  url: string;
  formFactor: FormFactor;
  points: CruxPoint[];
}) {
  const rows = input.points.map((point) => ({
    id: crypto.randomUUID(),
    projectId: input.projectId,
    scope: input.scope,
    url: input.url,
    formFactor: input.formFactor,
    ...point,
  }));
  for (const statements of chunk(
    chunk(rows, CRUX_ROWS_PER_STATEMENT),
    STATEMENTS_PER_BATCH,
  )) {
    await runBatch((tx) =>
      statements.map((values) =>
        tx
          .insert(webVitalsCruxMetrics)
          .values(values)
          .onConflictDoUpdate({
            target: [
              webVitalsCruxMetrics.projectId,
              webVitalsCruxMetrics.scope,
              webVitalsCruxMetrics.url,
              webVitalsCruxMetrics.formFactor,
              webVitalsCruxMetrics.metric,
              webVitalsCruxMetrics.periodEnd,
            ],
            set: {
              p75: sql`excluded.p75`,
              goodShare: sql`excluded.good_share`,
              needsImprovementShare: sql`excluded.needs_improvement_share`,
              poorShare: sql`excluded.poor_share`,
            },
          }),
      ),
    );
  }
}

async function listCruxPoints(projectId: string, sinceDate: string) {
  return db
    .select({
      scope: webVitalsCruxMetrics.scope,
      url: webVitalsCruxMetrics.url,
      formFactor: webVitalsCruxMetrics.formFactor,
      metric: webVitalsCruxMetrics.metric,
      periodEnd: webVitalsCruxMetrics.periodEnd,
      p75: webVitalsCruxMetrics.p75,
      goodShare: webVitalsCruxMetrics.goodShare,
      needsImprovementShare: webVitalsCruxMetrics.needsImprovementShare,
      poorShare: webVitalsCruxMetrics.poorShare,
    })
    .from(webVitalsCruxMetrics)
    .where(
      and(
        eq(webVitalsCruxMetrics.projectId, projectId),
        gte(webVitalsCruxMetrics.periodEnd, sinceDate),
      ),
    )
    .orderBy(asc(webVitalsCruxMetrics.periodEnd));
}

async function insertPsiResult(input: {
  runId: string;
  projectId: string;
  url: string;
  strategy: PsiStrategy;
  result: PsiResult | null;
  errorMessage: string | null;
}) {
  const resultId = crypto.randomUUID();
  const opportunities = input.result?.opportunities ?? [];
  await runBatch((tx) => [
    tx.insert(webVitalsPsiResults).values({
      id: resultId,
      runId: input.runId,
      projectId: input.projectId,
      url: input.url,
      strategy: input.strategy,
      ...input.result?.scores,
      errorMessage: input.errorMessage,
      createdAt: new Date().toISOString(),
    }),
    ...(opportunities.length > 0
      ? [
          tx.insert(webVitalsPsiOpportunities).values(
            opportunities.map((opportunity, position) => ({
              id: crypto.randomUUID(),
              resultId,
              position,
              ...opportunity,
            })),
          ),
        ]
      : []),
  ]);
}

async function listPsiResults(runIds: string[]) {
  if (runIds.length === 0) return [];
  const results = await db
    .select()
    .from(webVitalsPsiResults)
    .where(inArray(webVitalsPsiResults.runId, runIds));
  const resultIds = results.map((r) => r.id);
  const opportunities =
    resultIds.length === 0
      ? []
      : await db
          .select()
          .from(webVitalsPsiOpportunities)
          .where(inArray(webVitalsPsiOpportunities.resultId, resultIds))
          .orderBy(asc(webVitalsPsiOpportunities.position));
  return results.map((result) => ({
    ...result,
    opportunities: opportunities.filter((o) => o.resultId === result.id),
  }));
}

async function countPsiResults(runId: string) {
  const rows = await db
    .select({ id: webVitalsPsiResults.id })
    .from(webVitalsPsiResults)
    .where(eq(webVitalsPsiResults.runId, runId));
  return rows.length;
}

export const WebVitalsRepository = {
  countPsiResults,
  listPages,
  insertPage,
  deletePage,
  listProjectsWithDomain,
  getActiveProject,
  countRunningRuns,
  getRunningRun,
  createRun,
  finishRun,
  listRecentRuns,
  listCruxTargets,
  upsertCruxPoints,
  listCruxPoints,
  insertPsiResult,
  listPsiResults,
};
