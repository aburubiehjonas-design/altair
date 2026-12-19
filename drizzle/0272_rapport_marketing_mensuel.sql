ALTER TABLE "reputation_settings" ADD COLUMN "monthly_report_by" uuid;--> statement-breakpoint
ALTER TABLE "reputation_settings" ADD COLUMN "monthly_report_last" text;--> statement-breakpoint
ALTER TABLE "reputation_settings" ADD CONSTRAINT "reputation_settings_monthly_report_by_users_id_fk" FOREIGN KEY ("monthly_report_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reputation_settings_monthly_report_by_idx" ON "reputation_settings" USING btree ("monthly_report_by");