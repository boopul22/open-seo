import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { account, organization, user } from "./better-auth-schema";
import { projects } from "./app.schema";

// Connected Google Search Console property per project.
// OAuth tokens live in the better-auth `account` table under providerId
// "google-search-console"; this row only records which verified property maps
// to a project and whose grant to use when calling the GSC API.
export const gscConnections = sqliteTable(
  "gsc_connections",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    // Stored verbatim from sites.list — "sc-domain:example.com" or
    // "https://example.com/". Never normalize; GSC matches it byte-for-byte.
    siteUrl: text("site_url").notNull(),
    // Whose google-search-console grant getAccessToken should use.
    connectedByUserId: text("connected_by_user_id").notNull(),
    gscAccountId: text("gsc_account_id"),
    connectedAccountEmail: text("connected_account_email"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(current_timestamp)`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`(current_timestamp)`),
  },
  (table) => [
    // One selected property per project in v1; switching replaces the row.
    uniqueIndex("gsc_connections_project_idx").on(table.projectId),
    index("gsc_connections_organization_idx").on(table.organizationId),
  ],
);

// ============================================================================
// Page indexing: Google's index status for every known page of a project's
// connected property, read one URL at a time from the URL Inspection API
// (Search Console has no API for its Page indexing report). The page list is
// rebuilt each run from the site's sitemaps (including those submitted in
// Search Console) and the pages Search Analytics reports impressions for.
// ============================================================================

const isoNow = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

export const gscIndexingUrls = sqliteTable(
  "gsc_indexing_urls",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    // Listed in one of the site's sitemaps at the last run.
    inSitemap: integer("in_sitemap", { mode: "boolean" })
      .notNull()
      .default(false),
    // Search Analytics, the last 90 days. 0 when the page had none.
    clicks: integer("clicks").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    firstSeenAt: text("first_seen_at").notNull().default(isoNow),
    // Last run whose sources listed the page; rows unseen for 30 days go.
    lastSeenAt: text("last_seen_at").notNull().default(isoNow),
    // Null until the page is first inspected.
    inspectedAt: text("inspected_at"),
    inspectError: text("inspect_error"),
    // indexStatusResult, as Google returns it.
    verdict: text("verdict"),
    coverageState: text("coverage_state"),
    robotsTxtState: text("robots_txt_state"),
    indexingState: text("indexing_state"),
    pageFetchState: text("page_fetch_state"),
    lastCrawlTime: text("last_crawl_time"),
    crawledAs: text("crawled_as"),
    googleCanonical: text("google_canonical"),
    userCanonical: text("user_canonical"),
    richResultsVerdict: text("rich_results_verdict"),
    inspectionLink: text("inspection_link"),
    // The coverage state before the last change, and when it changed.
    previousCoverageState: text("previous_coverage_state"),
    coverageChangedAt: text("coverage_changed_at"),
    // The whole inspectionResult (referring URLs, sitemaps, AMP, rich result
    // items), shown as-is on the page's detail.
    result: text("result"),
  },
  (table) => [
    uniqueIndex("gsc_indexing_urls_project_url_idx").on(
      table.projectId,
      table.url,
    ),
    index("gsc_indexing_urls_project_state_idx").on(
      table.projectId,
      table.coverageState,
    ),
    index("gsc_indexing_urls_project_inspected_idx").on(
      table.projectId,
      table.inspectedAt,
    ),
  ],
);

export const gscIndexingRuns = sqliteTable(
  "gsc_indexing_runs",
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
    // Pages known after discovery, and pages this run inspected.
    urlsKnown: integer("urls_known"),
    urlsInspected: integer("urls_inspected").notNull().default(0),
    // Pages this run means to inspect (today's quota or fewer).
    urlsPlanned: integer("urls_planned"),
    startedAt: text("started_at").notNull().default(isoNow),
    completedAt: text("completed_at"),
  },
  (table) => [
    index("gsc_indexing_runs_project_idx").on(table.projectId, table.startedAt),
  ],
);

// Pages per coverage state at the end of each day's run, for the trend.
export const gscIndexingDaily = sqliteTable(
  "gsc_indexing_daily",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // YYYY-MM-DD (UTC).
    day: text("day").notNull(),
    coverageState: text("coverage_state").notNull(),
    pages: integer("pages").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.day, table.coverageState] }),
  ],
);

// Rich result types Google found on each inspected page: one row per issue,
// or one row with no issue when the type is valid.
export const gscIndexingRichResults = sqliteTable(
  "gsc_indexing_rich_results",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    urlId: text("url_id")
      .notNull()
      .references(() => gscIndexingUrls.id, { onDelete: "cascade" }),
    richResultType: text("rich_result_type").notNull(),
    // "ERROR" or "WARNING"; null with no issue.
    severity: text("severity"),
    issueMessage: text("issue_message"),
  },
  (table) => [
    index("gsc_indexing_rich_results_project_idx").on(
      table.projectId,
      table.richResultType,
    ),
    index("gsc_indexing_rich_results_url_idx").on(table.urlId),
  ],
);

// A Google grant (Search Console or Analytics) that Google stopped honouring:
// written when a token refresh is refused, removed when the user reconnects or
// a refresh succeeds again. Drives the app banner, the MCP notice and the
// one-time email.
export const googleGrantAlerts = sqliteTable(
  "google_grant_alerts",
  {
    accountRowId: text("account_row_id")
      .primaryKey()
      .references(() => account.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    googleAccountId: text("google_account_id").notNull(),
    reason: text("reason").notNull(),
    failedAt: text("failed_at").notNull(),
    notifiedAt: text("notified_at"),
  },
  (table) => [index("google_grant_alerts_user_idx").on(table.userId)],
);
