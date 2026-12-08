CREATE TABLE "employee_signatures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"png" "bytea" NOT NULL,
	"user_id" uuid,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "planning_signature_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"period" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"first_sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sends" integer DEFAULT 1 NOT NULL,
	"sent_by" uuid,
	CONSTRAINT "planning_signature_requests_period_ck" CHECK ("planning_signature_requests"."period" IN ('semaine', 'mois'))
);
--> statement-breakpoint
CREATE TABLE "platform_contract_trames" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" text NOT NULL,
	"trame_title" text NOT NULL,
	"classification" text,
	"file_name" text NOT NULL,
	"docx" "bytea" NOT NULL,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "planning_signatures_uq";--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD COLUMN "period" text DEFAULT 'semaine' NOT NULL;--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD COLUMN "period_end" date;--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD COLUMN "ip" text;--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD COLUMN "user_agent" text;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD COLUMN "resume_start" text;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD COLUMN "resume_end" text;--> statement-breakpoint
ALTER TABLE "employee_signatures" ADD CONSTRAINT "employee_signatures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_signatures" ADD CONSTRAINT "employee_signatures_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_signatures" ADD CONSTRAINT "employee_signatures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_signature_requests" ADD CONSTRAINT "planning_signature_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_signature_requests" ADD CONSTRAINT "planning_signature_requests_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_signature_requests" ADD CONSTRAINT "planning_signature_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_signature_requests" ADD CONSTRAINT "planning_signature_requests_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_contract_trames" ADD CONSTRAINT "platform_contract_trames_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_signatures_employee_uq" ON "employee_signatures" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employee_signatures_org_idx" ON "employee_signatures" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "planning_signature_requests_uq" ON "planning_signature_requests" USING btree ("employee_id","period","period_start");--> statement-breakpoint
CREATE INDEX "planning_signature_requests_org_idx" ON "planning_signature_requests" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "planning_signature_requests_est_idx" ON "planning_signature_requests" USING btree ("establishment_id","period_start");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_contract_trames_position_uq" ON "platform_contract_trames" USING btree ("position");--> statement-breakpoint
CREATE UNIQUE INDEX "planning_signatures_period_uq" ON "planning_signatures" USING btree ("employee_id","period","week_start");--> statement-breakpoint
ALTER TABLE "planning_signatures" ADD CONSTRAINT "planning_signatures_period_ck" CHECK ("planning_signatures"."period" IN ('semaine', 'mois'));--> statement-breakpoint
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_resume_ck" CHECK (("shift_templates"."resume_start" IS NULL) = ("shift_templates"."resume_end" IS NULL));--> statement-breakpoint
UPDATE "planning_signatures" SET "period_end" = "week_start" + 6 WHERE "period_end" IS NULL;--> statement-breakpoint
INSERT INTO "employee_signatures" ("organization_id", "employee_id", "png", "user_id", "created_at")
SELECT DISTINCT ON ("employee_id") "organization_id", "employee_id", "signature_png", "user_id", "signed_at" FROM "planning_signatures" ORDER BY "employee_id", "signed_at" DESC;--> statement-breakpoint
SELECT altair_enable_tenant_rls();
