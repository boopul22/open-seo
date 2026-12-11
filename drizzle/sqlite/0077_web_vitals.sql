CREATE TABLE `web_vitals_crux_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`scope` text NOT NULL,
	`url` text NOT NULL,
	`form_factor` text NOT NULL,
	`metric` text NOT NULL,
	`period_end` text NOT NULL,
	`p75` real NOT NULL,
	`good_share` real,
	`needs_improvement_share` real,
	`poor_share` real,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `web_vitals_crux_metrics_point_idx` ON `web_vitals_crux_metrics` (`project_id`,`scope`,`url`,`form_factor`,`metric`,`period_end`);--> statement-breakpoint
CREATE TABLE `web_vitals_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`url` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `web_vitals_pages_project_url_idx` ON `web_vitals_pages` (`project_id`,`url`);--> statement-breakpoint
CREATE TABLE `web_vitals_psi_opportunities` (
	`id` text PRIMARY KEY NOT NULL,
	`result_id` text NOT NULL,
	`position` integer NOT NULL,
	`audit_id` text NOT NULL,
	`title` text NOT NULL,
	`display_value` text,
	`savings_ms` real,
	FOREIGN KEY (`result_id`) REFERENCES `web_vitals_psi_results`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `web_vitals_psi_opportunities_result_idx` ON `web_vitals_psi_opportunities` (`result_id`);--> statement-breakpoint
CREATE TABLE `web_vitals_psi_results` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`project_id` text NOT NULL,
	`url` text NOT NULL,
	`strategy` text NOT NULL,
	`performance` integer,
	`seo` integer,
	`accessibility` integer,
	`best_practices` integer,
	`error_message` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `web_vitals_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `web_vitals_psi_results_run_idx` ON `web_vitals_psi_results` (`run_id`);--> statement-breakpoint
CREATE INDEX `web_vitals_psi_results_project_idx` ON `web_vitals_psi_results` (`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `web_vitals_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`error_message` text,
	`started_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `web_vitals_runs_project_idx` ON `web_vitals_runs` (`project_id`,`started_at`);