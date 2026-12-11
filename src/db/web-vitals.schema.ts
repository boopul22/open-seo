import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { projects } from "./app.schema";

// ============================================================================
// Web Vitals: a weekly Google speed check per project, from the Chrome UX
// Report (real-user field data) and PageSpeed Insights (a Lighthouse run on
// Google's servers). Uses a Google API key, never DataForSEO credit, and is
// separate from the site audit's Lighthouse results.
// ============================================================================

const isoNow = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

// Every page the check covers. Each run reads the site's sitemaps first:
// "home" and "sitemap" rows are kept in step with them automatically (a page
// that leaves the sitemap is dropped), "manual" rows are pages added by hand.
export const webVitalsPages = sqliteTable(
  "web_vitals_pages",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    source: text("source", { enum: ["home", "sitemap", "manual"] })
      .notNull()
      .default("manual"),
    createdAt: text("created_at").notNull().default(isoNow),
  },
  (table) => [
    uniqueIndex("web_vitals_pages_project_url_idx").on(
      table.projectId,
      table.url,
    ),
  ],
);

export const webVitalsRuns = sqliteTable(
  "web_vitals_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    trigger: text("trigger", { enum: ["schedule", "manual"] }).notNull(),
    status: text("status", { enum: ["running", "completed", "failed"] })
      .notNull()
      .default("running"),
    errorMessage: text("error_message"),
    // PageSpeed checks the run will make (pages x 2), set once pages are found.
    checksTotal: integer("checks_total"),
    startedAt: text("started_at").notNull().default(isoNow),
    completedAt: text("completed_at"),
  },
  (table) => [
    index("web_vitals_runs_project_idx").on(table.projectId, table.startedAt),
  ],
);

// One row per CrUX collection period, metric, device and target. The target is
// the origin (url = the origin, e.g. https://example.com) or one page. Weekly
// runs and the first run's 25-week history upsert into the same rows, keyed by
// the period's last day.
export const webVitalsCruxMetrics = sqliteTable(
  "web_vitals_crux_metrics",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: ["origin", "page"] }).notNull(),
    url: text("url").notNull(),
    formFactor: text("form_factor", { enum: ["PHONE", "DESKTOP"] }).notNull(),
    metric: text("metric", {
      enum: ["lcp", "inp", "cls", "fcp", "ttfb"],
    }).notNull(),
    // YYYY-MM-DD, the last day of the 28-day collection period.
    periodEnd: text("period_end").notNull(),
    p75: real("p75").notNull(),
    // Shares of page loads, 0–1. Null when CrUX left the histogram out.
    goodShare: real("good_share"),
    needsImprovementShare: real("needs_improvement_share"),
    poorShare: real("poor_share"),
    createdAt: text("created_at").notNull().default(isoNow),
  },
  (table) => [
    uniqueIndex("web_vitals_crux_metrics_point_idx").on(
      table.projectId,
      table.scope,
      table.url,
      table.formFactor,
      table.metric,
      table.periodEnd,
    ),
  ],
);

export const webVitalsPsiResults = sqliteTable(
  "web_vitals_psi_results",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => webVitalsRuns.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    strategy: text("strategy", { enum: ["mobile", "desktop"] }).notNull(),
    // Lighthouse category scores, 0–100. Null when the check failed.
    performance: integer("performance"),
    seo: integer("seo"),
    accessibility: integer("accessibility"),
    bestPractices: integer("best_practices"),
    errorMessage: text("error_message"),
    createdAt: text("created_at").notNull().default(isoNow),
  },
  (table) => [
    index("web_vitals_psi_results_run_idx").on(table.runId),
    index("web_vitals_psi_results_project_idx").on(
      table.projectId,
      table.createdAt,
    ),
  ],
);

export const webVitalsPsiOpportunities = sqliteTable(
  "web_vitals_psi_opportunities",
  {
    id: text("id").primaryKey(),
    resultId: text("result_id")
      .notNull()
      .references(() => webVitalsPsiResults.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    auditId: text("audit_id").notNull(),
    title: text("title").notNull(),
    displayValue: text("display_value"),
    savingsMs: real("savings_ms"),
  },
  (table) => [
    index("web_vitals_psi_opportunities_result_idx").on(table.resultId),
  ],
);

// Calls made to Google's speed APIs, per API and per minute or day, shared by
// every worker and run so the total stays inside the key's quota
// (googleQuota.ts). Old periods are deleted as new ones start.
export const googleApiUsage = sqliteTable(
  "google_api_usage",
  {
    // "psi" or "crux" per minute, "psi-day" per day.
    api: text("api").notNull(),
    // YYYY-MM-DDTHH:MM for a minute, YYYY-MM-DD for a day (UTC).
    period: text("period").notNull(),
    count: integer("count").notNull(),
  },
  (table) => [primaryKey({ columns: [table.api, table.period] })],
);
