CREATE TABLE "google_grant_alerts" (
	"account_row_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"google_account_id" text NOT NULL,
	"reason" text NOT NULL,
	"failed_at" text NOT NULL,
	"notified_at" text
);
--> statement-breakpoint
ALTER TABLE "google_grant_alerts" ADD CONSTRAINT "google_grant_alerts_account_row_id_account_id_fk" FOREIGN KEY ("account_row_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_grant_alerts" ADD CONSTRAINT "google_grant_alerts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "google_grant_alerts_user_idx" ON "google_grant_alerts" USING btree ("user_id");