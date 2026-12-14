CREATE TABLE "gsc_indexing_daily" (
	"project_id" text NOT NULL,
	"day" text NOT NULL,
	"coverage_state" text NOT NULL,
	"pages" integer NOT NULL,
	CONSTRAINT "gsc_indexing_daily_project_id_day_coverage_state_pk" PRIMARY KEY("project_id","day","coverage_state")
);
--> statement-breakpoint
CREATE TABLE "gsc_indexing_rich_results" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url_id" text NOT NULL,
	"rich_result_type" text NOT NULL,
	"severity" text,
	"issue_message" text
);
--> statement-breakpoint
CREATE TABLE "gsc_indexing_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"error_message" text,
	"urls_known" integer,
	"urls_inspected" integer DEFAULT 0 NOT NULL,
	"urls_planned" integer,
	"started_at" text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"completed_at" text
);
--> statement-breakpoint
CREATE TABLE "gsc_indexing_urls" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL,
	"in_sitemap" boolean DEFAULT false NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"first_seen_at" text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"last_seen_at" text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"inspected_at" text,
	"inspect_error" text,
	"verdict" text,
	"coverage_state" text,
	"robots_txt_state" text,
	"indexing_state" text,
	"page_fetch_state" text,
	"last_crawl_time" text,
	"crawled_as" text,
	"google_canonical" text,
	"user_canonical" text,
	"rich_results_verdict" text,
	"inspection_link" text,
	"previous_coverage_state" text,
	"coverage_changed_at" text,
	"result" text
);
--> statement-breakpoint
ALTER TABLE "gsc_indexing_daily" ADD CONSTRAINT "gsc_indexing_daily_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_indexing_rich_results" ADD CONSTRAINT "gsc_indexing_rich_results_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_indexing_rich_results" ADD CONSTRAINT "gsc_indexing_rich_results_url_id_gsc_indexing_urls_id_fk" FOREIGN KEY ("url_id") REFERENCES "public"."gsc_indexing_urls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_indexing_runs" ADD CONSTRAINT "gsc_indexing_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_indexing_urls" ADD CONSTRAINT "gsc_indexing_urls_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gsc_indexing_rich_results_project_idx" ON "gsc_indexing_rich_results" USING btree ("project_id","rich_result_type");--> statement-breakpoint
CREATE INDEX "gsc_indexing_rich_results_url_idx" ON "gsc_indexing_rich_results" USING btree ("url_id");--> statement-breakpoint
CREATE INDEX "gsc_indexing_runs_project_idx" ON "gsc_indexing_runs" USING btree ("project_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_indexing_urls_project_url_idx" ON "gsc_indexing_urls" USING btree ("project_id","url");--> statement-breakpoint
CREATE INDEX "gsc_indexing_urls_project_state_idx" ON "gsc_indexing_urls" USING btree ("project_id","coverage_state");--> statement-breakpoint
CREATE INDEX "gsc_indexing_urls_project_inspected_idx" ON "gsc_indexing_urls" USING btree ("project_id","inspected_at");