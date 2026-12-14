ALTER TABLE "checklist_runs" ADD COLUMN "client_ref" uuid;--> statement-breakpoint
ALTER TABLE "cleaning_records" ADD COLUMN "client_ref" uuid;--> statement-breakpoint
ALTER TABLE "haccp_day_settings" ADD COLUMN "default_due_by" text;--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_runs_client_ref_uq" ON "checklist_runs" USING btree ("organization_id","client_ref") WHERE "checklist_runs"."client_ref" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "cleaning_records_client_ref_uq" ON "cleaning_records" USING btree ("organization_id","client_ref","task_id") WHERE "cleaning_records"."client_ref" IS NOT NULL;