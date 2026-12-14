CREATE TABLE `gsc_indexing_daily` (
	`project_id` text NOT NULL,
	`day` text NOT NULL,
	`coverage_state` text NOT NULL,
	`pages` integer NOT NULL,
	PRIMARY KEY(`project_id`, `day`, `coverage_state`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `gsc_indexing_rich_results` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`url_id` text NOT NULL,
	`rich_result_type` text NOT NULL,
	`severity` text,
	`issue_message` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`url_id`) REFERENCES `gsc_indexing_urls`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `gsc_indexing_rich_results_project_idx` ON `gsc_indexing_rich_results` (`project_id`,`rich_result_type`);--> statement-breakpoint
CREATE INDEX `gsc_indexing_rich_results_url_idx` ON `gsc_indexing_rich_results` (`url_id`);--> statement-breakpoint
CREATE TABLE `gsc_indexing_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`error_message` text,
	`urls_known` integer,
	`urls_inspected` integer DEFAULT 0 NOT NULL,
	`urls_planned` integer,
	`started_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `gsc_indexing_runs_project_idx` ON `gsc_indexing_runs` (`project_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `gsc_indexing_urls` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`url` text NOT NULL,
	`in_sitemap` integer DEFAULT false NOT NULL,
	`clicks` integer DEFAULT 0 NOT NULL,
	`impressions` integer DEFAULT 0 NOT NULL,
	`first_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`last_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`inspected_at` text,
	`inspect_error` text,
	`verdict` text,
	`coverage_state` text,
	`robots_txt_state` text,
	`indexing_state` text,
	`page_fetch_state` text,
	`last_crawl_time` text,
	`crawled_as` text,
	`google_canonical` text,
	`user_canonical` text,
	`rich_results_verdict` text,
	`inspection_link` text,
	`previous_coverage_state` text,
	`coverage_changed_at` text,
	`result` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gsc_indexing_urls_project_url_idx` ON `gsc_indexing_urls` (`project_id`,`url`);--> statement-breakpoint
CREATE INDEX `gsc_indexing_urls_project_state_idx` ON `gsc_indexing_urls` (`project_id`,`coverage_state`);--> statement-breakpoint
CREATE INDEX `gsc_indexing_urls_project_inspected_idx` ON `gsc_indexing_urls` (`project_id`,`inspected_at`);