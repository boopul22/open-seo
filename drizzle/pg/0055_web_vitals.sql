CREATE TABLE "web_vitals_crux_metrics" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"scope" text NOT NULL,
	"url" text NOT NULL,
	"form_factor" text NOT NULL,
	"metric" text NOT NULL,
	"period_end" text NOT NULL,
	"p75" real NOT NULL,
	"good_share" real,
	"needs_improvement_share" real,
	"poor_share" real,
	"created_at" text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web_vitals_pages" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL,
	"created_at" text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web_vitals_psi_opportunities" (
	"id" text PRIMARY KEY NOT NULL,
	"result_id" text NOT NULL,
	"position" integer NOT NULL,
	"audit_id" text NOT NULL,
	"title" text NOT NULL,
	"display_value" text,
	"savings_ms" real
);
--> statement-breakpoint
CREATE TABLE "web_vitals_psi_results" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL,
	"strategy" text NOT NULL,
	"performance" integer,
	"seo" integer,
	"accessibility" integer,
	"best_practices" integer,
	"error_message" text,
	"created_at" text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web_vitals_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"error_message" text,
	"started_at" text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"completed_at" text
);
--> statement-breakpoint
ALTER TABLE "web_vitals_crux_metrics" ADD CONSTRAINT "web_vitals_crux_metrics_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_vitals_pages" ADD CONSTRAINT "web_vitals_pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_vitals_psi_opportunities" ADD CONSTRAINT "web_vitals_psi_opportunities_result_id_web_vitals_psi_results_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."web_vitals_psi_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_vitals_psi_results" ADD CONSTRAINT "web_vitals_psi_results_run_id_web_vitals_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."web_vitals_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_vitals_psi_results" ADD CONSTRAINT "web_vitals_psi_results_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_vitals_runs" ADD CONSTRAINT "web_vitals_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "web_vitals_crux_metrics_point_idx" ON "web_vitals_crux_metrics" USING btree ("project_id","scope","url","form_factor","metric","period_end");--> statement-breakpoint
CREATE UNIQUE INDEX "web_vitals_pages_project_url_idx" ON "web_vitals_pages" USING btree ("project_id","url");--> statement-breakpoint
CREATE INDEX "web_vitals_psi_opportunities_result_idx" ON "web_vitals_psi_opportunities" USING btree ("result_id");--> statement-breakpoint
CREATE INDEX "web_vitals_psi_results_run_idx" ON "web_vitals_psi_results" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "web_vitals_psi_results_project_idx" ON "web_vitals_psi_results" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "web_vitals_runs_project_idx" ON "web_vitals_runs" USING btree ("project_id","started_at");