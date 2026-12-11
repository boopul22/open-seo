CREATE TABLE "google_api_usage" (
	"api" text NOT NULL,
	"period" text NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "google_api_usage_api_period_pk" PRIMARY KEY("api","period")
);
