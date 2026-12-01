CREATE TABLE "automation_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"approver_id" uuid NOT NULL,
	"day" date NOT NULL,
	"item_key" text NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"href" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"reason" text,
	"delivered" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_approvals_status_ck" CHECK ("automation_approvals"."status" IN ('pending', 'approved', 'rejected')),
	CONSTRAINT "automation_approvals_reason_ck" CHECK ("automation_approvals"."status" <> 'rejected' OR "automation_approvals"."reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "automation_pending" (
	"organization_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"item_key" text NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "automation_pending_rule_id_user_id_item_key_pk" PRIMARY KEY("rule_id","user_id","item_key")
);
--> statement-breakpoint
CREATE TABLE "sales_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"preset" text DEFAULT 'perso' NOT NULL,
	"metric" text NOT NULL,
	"keywords" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"rewards" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"target_value" numeric(14, 3),
	"results" jsonb,
	"closed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_challenges_metric_ck" CHECK ("sales_challenges"."metric" IN ('quantite', 'ca_ht', 'ca_heure')),
	CONSTRAINT "sales_challenges_range_ck" CHECK ("sales_challenges"."to_day" >= "sales_challenges"."from_day" AND "sales_challenges"."to_day" - "sales_challenges"."from_day" <= 366),
	CONSTRAINT "sales_challenges_target_ck" CHECK ("sales_challenges"."target_value" IS NULL OR "sales_challenges"."target_value" > 0)
);
--> statement-breakpoint
ALTER TABLE "automation_rules" ADD COLUMN "conditions" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD COLUMN "delay_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD COLUMN "approver_id" uuid;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD COLUMN "indicators" jsonb;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD COLUMN "audience" text;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD COLUMN "send_condition" jsonb;--> statement-breakpoint
ALTER TABLE "automation_approvals" ADD CONSTRAINT "automation_approvals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_approvals" ADD CONSTRAINT "automation_approvals_rule_id_automation_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."automation_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_approvals" ADD CONSTRAINT "automation_approvals_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_approvals" ADD CONSTRAINT "automation_approvals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_pending" ADD CONSTRAINT "automation_pending_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_pending" ADD CONSTRAINT "automation_pending_rule_id_automation_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."automation_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_pending" ADD CONSTRAINT "automation_pending_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD CONSTRAINT "sales_challenges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD CONSTRAINT "sales_challenges_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD CONSTRAINT "sales_challenges_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "automation_approvals_once_uq" ON "automation_approvals" USING btree ("rule_id","day","item_key");--> statement-breakpoint
CREATE INDEX "automation_approvals_org_idx" ON "automation_approvals" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "automation_pending_org_idx" ON "automation_pending" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "sales_challenges_org_idx" ON "sales_challenges" USING btree ("organization_id","establishment_id","to_day");--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_delay_ck" CHECK ("automation_rules"."delay_minutes" >= 0 AND "automation_rules"."delay_minutes" <= 10080);--> statement-breakpoint
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_audience_ck" CHECK ("report_schedules"."audience" IS NULL OR "report_schedules"."audience" IN ('proprietaire', 'direction', 'comptable', 'equipe', 'cuisine'));--> statement-breakpoint
-- Isolation RLS (ADR-180) : nouvelles tables avec organization_id.
SELECT altair_enable_tenant_rls();
