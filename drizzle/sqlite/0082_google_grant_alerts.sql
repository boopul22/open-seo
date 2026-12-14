CREATE TABLE `google_grant_alerts` (
	`account_row_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`google_account_id` text NOT NULL,
	`reason` text NOT NULL,
	`failed_at` text NOT NULL,
	`notified_at` text,
	FOREIGN KEY (`account_row_id`) REFERENCES `account`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `google_grant_alerts_user_idx` ON `google_grant_alerts` (`user_id`);