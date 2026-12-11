CREATE TABLE `google_api_usage` (
	`api` text NOT NULL,
	`period` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`api`, `period`)
);
