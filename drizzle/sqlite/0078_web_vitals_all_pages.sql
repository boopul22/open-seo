ALTER TABLE `web_vitals_pages` ADD `source` text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE `web_vitals_runs` ADD `checks_total` integer;