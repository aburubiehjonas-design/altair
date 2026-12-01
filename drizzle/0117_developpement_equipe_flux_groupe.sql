CREATE TABLE "candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"job_opening_id" uuid,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text,
	"phone" text,
	"source" text DEFAULT 'autre' NOT NULL,
	"stage" text DEFAULT 'nouveau' NOT NULL,
	"stage_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"interview_at" timestamp with time zone,
	"rating" smallint,
	"notes" text,
	"refusal_reason" text,
	"employee_id" uuid,
	"last_contact_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidates_stage_ck" CHECK ("candidates"."stage" IN ('nouveau', 'preselection', 'entretien', 'essai', 'offre', 'embauche', 'refuse', 'desiste')),
	CONSTRAINT "candidates_rating_ck" CHECK ("candidates"."rating" IS NULL OR "candidates"."rating" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE "dashboard_layouts" (
	"user_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"preset" text NOT NULL,
	"blocks" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboard_layouts_user_id_organization_id_pk" PRIMARY KEY("user_id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "employee_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'prevu' NOT NULL,
	"scheduled_on" date,
	"done_on" date,
	"reviewer_id" uuid,
	"summary" text,
	"objectives" text,
	"training_wishes" text,
	"employee_comment" text,
	"file_id" uuid,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_reviews_kind_ck" CHECK ("employee_reviews"."kind" IN ('annuel', 'professionnel', 'etat_des_lieux', 'fin_essai')),
	CONSTRAINT "employee_reviews_status_ck" CHECK ("employee_reviews"."status" IN ('prevu', 'realise', 'annule')),
	CONSTRAINT "employee_reviews_done_ck" CHECK ("employee_reviews"."status" <> 'realise' OR "employee_reviews"."done_on" IS NOT NULL),
	CONSTRAINT "employee_reviews_planned_ck" CHECK ("employee_reviews"."status" <> 'prevu' OR "employee_reviews"."scheduled_on" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "employee_skills" (
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"level" smallint NOT NULL,
	"assessed_on" date NOT NULL,
	"assessed_by" uuid,
	CONSTRAINT "employee_skills_employee_id_skill_id_pk" PRIMARY KEY("employee_id","skill_id"),
	CONSTRAINT "employee_skills_level_ck" CHECK ("employee_skills"."level" BETWEEN 0 AND 4)
);
--> statement-breakpoint
CREATE TABLE "employee_trainings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'autre' NOT NULL,
	"provider" text,
	"status" text DEFAULT 'realisee' NOT NULL,
	"planned_on" date,
	"done_on" date,
	"valid_until" date,
	"hours" numeric(6, 2),
	"cost" numeric(19, 4),
	"funded_by" text,
	"file_id" uuid,
	"notes" text,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_trainings_status_ck" CHECK ("employee_trainings"."status" IN ('prevue', 'realisee', 'annulee')),
	CONSTRAINT "employee_trainings_done_ck" CHECK ("employee_trainings"."status" <> 'realisee' OR "employee_trainings"."done_on" IS NOT NULL),
	CONSTRAINT "employee_trainings_valid_ck" CHECK ("employee_trainings"."valid_until" IS NULL OR "employee_trainings"."done_on" IS NULL OR "employee_trainings"."valid_until" >= "employee_trainings"."done_on"),
	CONSTRAINT "employee_trainings_amounts_ck" CHECK (("employee_trainings"."hours" IS NULL OR "employee_trainings"."hours" > 0) AND ("employee_trainings"."cost" IS NULL OR "employee_trainings"."cost" >= 0))
);
--> statement-breakpoint
CREATE TABLE "intercompany_flows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"payer_company_id" uuid NOT NULL,
	"payee_company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"flow_date" date NOT NULL,
	"amount_ht" numeric(19, 4) NOT NULL,
	"vat_amount" numeric(19, 4),
	"agreement_ref" text,
	"source" text DEFAULT 'saisie' NOT NULL,
	"purchase_invoice_id" uuid,
	"bank_transaction_id" uuid,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancellation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intercompany_flows_pair_ck" CHECK ("intercompany_flows"."payer_company_id" <> "intercompany_flows"."payee_company_id"),
	CONSTRAINT "intercompany_flows_amount_ck" CHECK ("intercompany_flows"."amount_ht" > 0 AND ("intercompany_flows"."vat_amount" IS NULL OR "intercompany_flows"."vat_amount" >= 0)),
	CONSTRAINT "intercompany_flows_source_ck" CHECK ("intercompany_flows"."source" IN ('saisie', 'facture', 'banque')),
	CONSTRAINT "intercompany_flows_kind_ck" CHECK ("intercompany_flows"."kind" IN ('refacturation', 'management_fees', 'loyer', 'vente', 'interets', 'dividendes', 'pret', 'remboursement_pret', 'apport_compte_courant', 'remboursement_compte_courant', 'autre'))
);
--> statement-breakpoint
CREATE TABLE "job_openings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"title" text NOT NULL,
	"team" text NOT NULL,
	"contract_kind" text DEFAULT 'cdi' NOT NULL,
	"weekly_hours" numeric(6, 2),
	"start_wanted" date,
	"description" text,
	"status" text DEFAULT 'ouvert' NOT NULL,
	"closed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_openings_status_ck" CHECK ("job_openings"."status" IN ('ouvert', 'pourvu', 'ferme')),
	CONSTRAINT "job_openings_hours_ck" CHECK ("job_openings"."weekly_hours" IS NULL OR ("job_openings"."weekly_hours" > 0 AND "job_openings"."weekly_hours" <= 48))
);
--> statement-breakpoint
CREATE TABLE "onboarding_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"step_id" uuid,
	"label" text NOT NULL,
	"due_on" date NOT NULL,
	"auto_check" text,
	"position" integer DEFAULT 0 NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"done_how" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_items_how_ck" CHECK ("onboarding_items"."done_how" IS NULL OR "onboarding_items"."done_how" IN ('manuel', 'auto'))
);
--> statement-breakpoint
CREATE TABLE "onboarding_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"team" text,
	"label" text NOT NULL,
	"day_offset" integer DEFAULT 0 NOT NULL,
	"auto_check" text,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_steps_offset_ck" CHECK ("onboarding_steps"."day_offset" BETWEEN -60 AND 365)
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"team" text,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_job_opening_id_job_openings_id_fk" FOREIGN KEY ("job_opening_id") REFERENCES "public"."job_openings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_layouts" ADD CONSTRAINT "dashboard_layouts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_layouts" ADD CONSTRAINT "dashboard_layouts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD CONSTRAINT "employee_reviews_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD CONSTRAINT "employee_reviews_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD CONSTRAINT "employee_reviews_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD CONSTRAINT "employee_reviews_file_id_employee_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."employee_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD CONSTRAINT "employee_reviews_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_skills" ADD CONSTRAINT "employee_skills_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_skills" ADD CONSTRAINT "employee_skills_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_skills" ADD CONSTRAINT "employee_skills_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_skills" ADD CONSTRAINT "employee_skills_assessed_by_users_id_fk" FOREIGN KEY ("assessed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_trainings" ADD CONSTRAINT "employee_trainings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_trainings" ADD CONSTRAINT "employee_trainings_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_trainings" ADD CONSTRAINT "employee_trainings_file_id_employee_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."employee_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_trainings" ADD CONSTRAINT "employee_trainings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_flows" ADD CONSTRAINT "intercompany_flows_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_flows" ADD CONSTRAINT "intercompany_flows_payer_company_id_companies_id_fk" FOREIGN KEY ("payer_company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_flows" ADD CONSTRAINT "intercompany_flows_payee_company_id_companies_id_fk" FOREIGN KEY ("payee_company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_flows" ADD CONSTRAINT "intercompany_flows_purchase_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("purchase_invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_flows" ADD CONSTRAINT "intercompany_flows_bank_transaction_id_bank_transactions_id_fk" FOREIGN KEY ("bank_transaction_id") REFERENCES "public"."bank_transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_flows" ADD CONSTRAINT "intercompany_flows_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_flows" ADD CONSTRAINT "intercompany_flows_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_openings" ADD CONSTRAINT "job_openings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_openings" ADD CONSTRAINT "job_openings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_openings" ADD CONSTRAINT "job_openings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_items" ADD CONSTRAINT "onboarding_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_items" ADD CONSTRAINT "onboarding_items_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_items" ADD CONSTRAINT "onboarding_items_step_id_onboarding_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."onboarding_steps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_items" ADD CONSTRAINT "onboarding_items_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_steps" ADD CONSTRAINT "onboarding_steps_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "candidates_org_idx" ON "candidates" USING btree ("organization_id","establishment_id","stage");--> statement-breakpoint
CREATE INDEX "candidates_opening_idx" ON "candidates" USING btree ("job_opening_id");--> statement-breakpoint
CREATE INDEX "employee_reviews_emp_idx" ON "employee_reviews" USING btree ("organization_id","employee_id");--> statement-breakpoint
CREATE INDEX "employee_trainings_emp_idx" ON "employee_trainings" USING btree ("organization_id","employee_id");--> statement-breakpoint
CREATE INDEX "intercompany_flows_org_idx" ON "intercompany_flows" USING btree ("organization_id","flow_date");--> statement-breakpoint
CREATE UNIQUE INDEX "intercompany_flows_invoice_uq" ON "intercompany_flows" USING btree ("purchase_invoice_id") WHERE "intercompany_flows"."purchase_invoice_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "intercompany_flows_bank_uq" ON "intercompany_flows" USING btree ("bank_transaction_id") WHERE "intercompany_flows"."bank_transaction_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "job_openings_org_idx" ON "job_openings" USING btree ("organization_id","establishment_id","status");--> statement-breakpoint
CREATE INDEX "onboarding_items_emp_idx" ON "onboarding_items" USING btree ("organization_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "onboarding_items_step_uq" ON "onboarding_items" USING btree ("employee_id","step_id") WHERE "onboarding_items"."step_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "onboarding_steps_org_idx" ON "onboarding_steps" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "skills_name_uq" ON "skills" USING btree ("organization_id",lower("name")) WHERE "skills"."archived_at" IS NULL;