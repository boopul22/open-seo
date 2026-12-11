ALTER TABLE "web_vitals_pages" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "web_vitals_runs" ADD COLUMN "checks_total" integer;