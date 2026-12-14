import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { account, organization, user } from "./better-auth-schema";
import { projects } from "./app.schema";

// See src/db/pg/app.schema.ts for why timestamps are ISO-8601 UTC text.
const isoNow = sql`to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

// Connected Google Search Console property per project.
// OAuth tokens live in the better-auth `account` table under providerId
// "google-search-console"; this row only records which verified property maps
// to a project and whose grant to use when calling the GSC API.
export const gscConnections = pgTable(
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
    createdAt: text("created_at").notNull().default(isoNow),
    updatedAt: text("updated_at").notNull().default(isoNow),
  },
  (table) => [
    // One selected property per project in v1; switching replaces the row.
    uniqueIndex("gsc_connections_project_idx").on(table.projectId),
    index("gsc_connections_organization_idx").on(table.organizationId),
  ],
);

// Postgres mirror of the page indexing tables. Column notes: see
// ../gsc.schema.ts.
export const gscIndexingUrls = pgTable(
  "gsc_indexing_urls",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    inSitemap: boolean("in_sitemap").notNull().default(false),
    clicks: integer("clicks").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    firstSeenAt: text("first_seen_at").notNull().default(isoNow),
    lastSeenAt: text("last_seen_at").notNull().default(isoNow),
    inspectedAt: text("inspected_at"),
    inspectError: text("inspect_error"),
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
    previousCoverageState: text("previous_coverage_state"),
    coverageChangedAt: text("coverage_changed_at"),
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

export const gscIndexingRuns = pgTable(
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
    urlsKnown: integer("urls_known"),
    urlsInspected: integer("urls_inspected").notNull().default(0),
    urlsPlanned: integer("urls_planned"),
    startedAt: text("started_at").notNull().default(isoNow),
    completedAt: text("completed_at"),
  },
  (table) => [
    index("gsc_indexing_runs_project_idx").on(table.projectId, table.startedAt),
  ],
);

export const gscIndexingDaily = pgTable(
  "gsc_indexing_daily",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    coverageState: text("coverage_state").notNull(),
    pages: integer("pages").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.day, table.coverageState] }),
  ],
);

export const gscIndexingRichResults = pgTable(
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
export const googleGrantAlerts = pgTable(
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
