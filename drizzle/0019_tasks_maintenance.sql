CREATE TABLE "maintenance_interventions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"issue_id" uuid,
	"performed_on" date NOT NULL,
	"kind" text NOT NULL,
	"provider" text,
	"description" text NOT NULL,
	"cost_ht" numeric(12, 2),
	"invoice_ref" text,
	"next_due_on" date,
	"recorded_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_interventions_kind_ck" CHECK ("maintenance_interventions"."kind" IN ('preventive', 'curative', 'reglementaire')),
	CONSTRAINT "maintenance_interventions_cost_ck" CHECK ("maintenance_interventions"."cost_ht" IS NULL OR "maintenance_interventions"."cost_ht" >= 0)
);
--> statement-breakpoint
CREATE TABLE "maintenance_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"severity" text NOT NULL,
	"photo" "bytea",
	"photo_mime" text,
	"status" text DEFAULT 'ouvert' NOT NULL,
	"reported_by" uuid NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_issues_severity_ck" CHECK ("maintenance_issues"."severity" IN ('bloquant', 'genant', 'mineur')),
	CONSTRAINT "maintenance_issues_status_ck" CHECK ("maintenance_issues"."status" IN ('ouvert', 'en_cours', 'resolu'))
);
--> statement-breakpoint
CREATE TABLE "task_completions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"occurrence" date NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_by" uuid NOT NULL,
	"comment" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"title" text NOT NULL,
	"instructions" text,
	"category" text DEFAULT 'autre' NOT NULL,
	"frequency" text NOT NULL,
	"weekdays" jsonb,
	"month_day" integer,
	"once_date" date,
	"due_time" text,
	"assignee_user_id" uuid,
	"starts_on" date NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_definitions_freq_ck" CHECK ("task_definitions"."frequency" IN ('once', 'daily', 'weekly', 'monthly')),
	CONSTRAINT "task_definitions_due_ck" CHECK ("task_definitions"."due_time" IS NULL OR "task_definitions"."due_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "task_definitions_month_ck" CHECK ("task_definitions"."month_day" IS NULL OR "task_definitions"."month_day" BETWEEN 1 AND 31)
);
--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "brand" text;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "serial_number" text;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "installed_on" date;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "warranty_until" date;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "service_partner" text;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "service_phone" text;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "service_every_months" integer;--> statement-breakpoint
ALTER TABLE "maintenance_interventions" ADD CONSTRAINT "maintenance_interventions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_interventions" ADD CONSTRAINT "maintenance_interventions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_interventions" ADD CONSTRAINT "maintenance_interventions_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_interventions" ADD CONSTRAINT "maintenance_interventions_issue_id_maintenance_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."maintenance_issues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_interventions" ADD CONSTRAINT "maintenance_interventions_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_interventions" ADD CONSTRAINT "maintenance_interventions_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issues" ADD CONSTRAINT "maintenance_issues_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issues" ADD CONSTRAINT "maintenance_issues_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issues" ADD CONSTRAINT "maintenance_issues_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issues" ADD CONSTRAINT "maintenance_issues_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_issues" ADD CONSTRAINT "maintenance_issues_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_task_id_task_definitions_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task_definitions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_definitions" ADD CONSTRAINT "task_definitions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_definitions" ADD CONSTRAINT "task_definitions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_definitions" ADD CONSTRAINT "task_definitions_assignee_user_id_users_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_definitions" ADD CONSTRAINT "task_definitions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_interventions_eq_idx" ON "maintenance_interventions" USING btree ("equipment_id","performed_on");--> statement-breakpoint
CREATE INDEX "maintenance_issues_est_idx" ON "maintenance_issues" USING btree ("organization_id","establishment_id","status");--> statement-breakpoint
CREATE INDEX "task_completions_est_idx" ON "task_completions" USING btree ("organization_id","establishment_id","occurrence");--> statement-breakpoint
CREATE UNIQUE INDEX "task_completions_once_uq" ON "task_completions" USING btree ("task_id","occurrence") WHERE "task_completions"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "task_definitions_est_idx" ON "task_definitions" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE TRIGGER task_completions_cancel_only BEFORE UPDATE ON task_completions
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER task_completions_no_delete BEFORE DELETE ON task_completions
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER maintenance_interventions_cancel_only BEFORE UPDATE ON maintenance_interventions
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER maintenance_interventions_no_delete BEFORE DELETE ON maintenance_interventions
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER maintenance_issues_no_delete BEFORE DELETE ON maintenance_issues
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
