CREATE TABLE "employee_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"amends_id" uuid,
	"kind" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"trial_end_date" date,
	"position" text NOT NULL,
	"level" text,
	"step" text,
	"category" text DEFAULT 'employe' NOT NULL,
	"weekly_hours" numeric(6, 2),
	"hourly_rate_gross" numeric(12, 4),
	"monthly_gross" numeric(19, 4),
	"cdd_reason" text,
	"replaced_person" text,
	"meal_benefit" text,
	"end_reason" text,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_contracts_kind_ck" CHECK ("employee_contracts"."kind" IN ('cdi', 'cdd', 'extra', 'saisonnier', 'apprentissage', 'professionnalisation', 'stage', 'dirigeant')),
	CONSTRAINT "employee_contracts_dates_ck" CHECK ("employee_contracts"."end_date" IS NULL OR "employee_contracts"."end_date" >= "employee_contracts"."start_date"),
	CONSTRAINT "employee_contracts_category_ck" CHECK ("employee_contracts"."category" IN ('employe', 'agent_maitrise', 'cadre')),
	CONSTRAINT "employee_contracts_hours_ck" CHECK ("employee_contracts"."weekly_hours" IS NULL OR ("employee_contracts"."weekly_hours" > 0 AND "employee_contracts"."weekly_hours" <= 48)),
	CONSTRAINT "employee_contracts_rate_ck" CHECK (("employee_contracts"."hourly_rate_gross" IS NULL OR "employee_contracts"."hourly_rate_gross" >= 0) AND ("employee_contracts"."monthly_gross" IS NULL OR "employee_contracts"."monthly_gross" >= 0)),
	CONSTRAINT "employee_contracts_meal_ck" CHECK ("employee_contracts"."meal_benefit" IS NULL OR "employee_contracts"."meal_benefit" IN ('nature', 'indemnite', 'aucun'))
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"team" text NOT NULL,
	"registry_number" integer NOT NULL,
	"gender" text,
	"first_name" text NOT NULL,
	"birth_name" text NOT NULL,
	"last_name" text NOT NULL,
	"birth_date" date,
	"birth_place" text,
	"nationality" text,
	"birth_country" text,
	"family_situation" text,
	"work_permit_type" text,
	"work_permit_number" text,
	"work_permit_expiry" date,
	"social_security_enc" text,
	"iban_enc" text,
	"bic" text,
	"account_holder" text,
	"email" text,
	"phone" text,
	"address_line" text,
	"postal_code" text,
	"city" text,
	"emergency_contact" text,
	"emergency_phone" text,
	"disability" boolean DEFAULT false NOT NULL,
	"medical_visit_date" date,
	"reinforced_medical" boolean DEFAULT false NOT NULL,
	"user_id" uuid,
	"notes" text,
	"archived_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_gender_ck" CHECK ("employees"."gender" IS NULL OR "employees"."gender" IN ('F', 'M', 'X'))
);
--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_amends_id_employee_contracts_id_fk" FOREIGN KEY ("amends_id") REFERENCES "public"."employee_contracts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_contracts_emp_idx" ON "employee_contracts" USING btree ("employee_id","start_date");--> statement-breakpoint
CREATE INDEX "employees_org_idx" ON "employees" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_registry_uq" ON "employees" USING btree ("organization_id","registry_number");