CREATE TABLE "automation_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"rule_id" uuid,
	"rule_name" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"payload" jsonb NOT NULL,
	"source_href" text,
	"prepared_for" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"discard_reason" text,
	"result_entity_type" text,
	"result_entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_drafts_kind_ck" CHECK ("automation_drafts"."kind" IN ('purchase_order', 'credit_request', 'maintenance_request')),
	CONSTRAINT "automation_drafts_status_ck" CHECK ("automation_drafts"."status" IN ('pending', 'validated', 'discarded', 'expired')),
	CONSTRAINT "automation_drafts_validated_ck" CHECK ("automation_drafts"."status" <> 'validated' OR ("automation_drafts"."decided_by" IS NOT NULL AND "automation_drafts"."result_entity_type" IS NOT NULL)),
	CONSTRAINT "automation_drafts_discarded_ck" CHECK ("automation_drafts"."status" <> 'discarded' OR "automation_drafts"."discard_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "automation_occurrences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"occurrence_key" text NOT NULL,
	"draft_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"mime" text DEFAULT 'application/pdf' NOT NULL,
	"content" "bytea",
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_attachments_mime_ck" CHECK ("email_attachments"."mime" = 'application/pdf'),
	CONSTRAINT "email_attachments_size_ck" CHECK ("email_attachments"."size" >= 0 AND "email_attachments"."size" <= 5242880)
);
--> statement-breakpoint
ALTER TABLE "report_schedules" DROP CONSTRAINT "report_schedules_freq_ck";--> statement-breakpoint
ALTER TABLE "automation_rules" ADD COLUMN "action" text DEFAULT 'notify' NOT NULL;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD COLUMN "params" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "email_outbox" ADD COLUMN "attachment_id" uuid;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD COLUMN "name" text DEFAULT 'Rapport de gestion' NOT NULL;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD COLUMN "send_time" text DEFAULT '07:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD COLUMN "weekdays" jsonb;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD COLUMN "attach_pdf" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD COLUMN "notify_in_app" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "automation_drafts" ADD CONSTRAINT "automation_drafts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_drafts" ADD CONSTRAINT "automation_drafts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_drafts" ADD CONSTRAINT "automation_drafts_rule_id_automation_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."automation_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_drafts" ADD CONSTRAINT "automation_drafts_prepared_for_users_id_fk" FOREIGN KEY ("prepared_for") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_drafts" ADD CONSTRAINT "automation_drafts_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_occurrences" ADD CONSTRAINT "automation_occurrences_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_occurrences" ADD CONSTRAINT "automation_occurrences_rule_id_automation_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."automation_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_occurrences" ADD CONSTRAINT "automation_occurrences_draft_id_automation_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."automation_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_attachments" ADD CONSTRAINT "email_attachments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_drafts_org_idx" ON "automation_drafts" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "automation_drafts_est_idx" ON "automation_drafts" USING btree ("organization_id","establishment_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "automation_occurrences_uq" ON "automation_occurrences" USING btree ("rule_id","occurrence_key");--> statement-breakpoint
CREATE INDEX "email_attachments_org_idx" ON "email_attachments" USING btree ("organization_id","created_at");--> statement-breakpoint
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_attachment_id_email_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."email_attachments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_action_ck" CHECK ("automation_rules"."action" IN ('notify', 'draft_purchase_order', 'draft_credit_request', 'draft_maintenance_request'));--> statement-breakpoint
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_time_ck" CHECK ("report_schedules"."send_time" ~ '^(0[5-9]|1[0-9]|2[0-2]):(00|15|30|45)$');--> statement-breakpoint
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_days_ck" CHECK ("report_schedules"."frequency" <> 'daily' OR (CASE WHEN jsonb_typeof("report_schedules"."weekdays") = 'array' THEN jsonb_array_length("report_schedules"."weekdays") >= 1 ELSE false END));--> statement-breakpoint
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_freq_ck" CHECK ("report_schedules"."frequency" IN ('daily', 'weekly', 'monthly'));--> statement-breakpoint
CREATE INDEX "automation_occurrences_org_key_idx" ON "automation_occurrences" USING btree ("organization_id","occurrence_key");