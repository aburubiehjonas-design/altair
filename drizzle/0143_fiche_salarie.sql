-- v0.212 : fiche salarié refaite (responsable hiérarchique, mesure du temps de travail, disponibilités, mutuelle, indemnités de transport).
CREATE TABLE "employee_availabilities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"status" text NOT NULL,
	"from_time" text,
	"to_time" text,
	"note" text,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_availabilities_weekday_ck" CHECK ("employee_availabilities"."weekday" BETWEEN 1 AND 7),
	CONSTRAINT "employee_availabilities_status_ck" CHECK ("employee_availabilities"."status" IN ('disponible', 'partiel', 'indisponible')),
	CONSTRAINT "employee_availabilities_time_ck" CHECK (("employee_availabilities"."status" <> 'partiel') OR ("employee_availabilities"."from_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "employee_availabilities"."to_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "employee_availabilities"."from_time" <> "employee_availabilities"."to_time"))
);
--> statement-breakpoint
CREATE TABLE "employee_health_coverages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"contract_id" uuid,
	"kind" text NOT NULL,
	"insurer" text,
	"employer_share" numeric(19, 4),
	"employee_share" numeric(19, 4),
	"dispense_reason" text,
	"start_date" date NOT NULL,
	"end_date" date,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_health_coverages_kind_ck" CHECK ("employee_health_coverages"."kind" IN ('adhesion', 'dispense')),
	CONSTRAINT "employee_health_coverages_dates_ck" CHECK ("employee_health_coverages"."end_date" IS NULL OR "employee_health_coverages"."end_date" >= "employee_health_coverages"."start_date"),
	CONSTRAINT "employee_health_coverages_amounts_ck" CHECK (("employee_health_coverages"."employer_share" IS NULL OR "employee_health_coverages"."employer_share" >= 0) AND ("employee_health_coverages"."employee_share" IS NULL OR "employee_health_coverages"."employee_share" >= 0)),
	CONSTRAINT "employee_health_coverages_dispense_ck" CHECK ("employee_health_coverages"."kind" <> 'dispense' OR "employee_health_coverages"."dispense_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "employee_transport_allowances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"monthly_amount" numeric(19, 4) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_transport_allowances_kind_ck" CHECK ("employee_transport_allowances"."kind" IN ('transports_publics', 'mobilites_durables', 'prime_transport', 'carburant', 'autre')),
	CONSTRAINT "employee_transport_allowances_amount_ck" CHECK ("employee_transport_allowances"."monthly_amount" >= 0),
	CONSTRAINT "employee_transport_allowances_dates_ck" CHECK ("employee_transport_allowances"."end_date" IS NULL OR "employee_transport_allowances"."end_date" >= "employee_transport_allowances"."start_date")
);
--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD COLUMN "time_measure" text DEFAULT 'heures' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "manager_id" uuid;--> statement-breakpoint
ALTER TABLE "employee_availabilities" ADD CONSTRAINT "employee_availabilities_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_availabilities" ADD CONSTRAINT "employee_availabilities_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_health_coverages" ADD CONSTRAINT "employee_health_coverages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_health_coverages" ADD CONSTRAINT "employee_health_coverages_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_health_coverages" ADD CONSTRAINT "employee_health_coverages_contract_id_employee_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."employee_contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_health_coverages" ADD CONSTRAINT "employee_health_coverages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_allowances" ADD CONSTRAINT "employee_transport_allowances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_allowances" ADD CONSTRAINT "employee_transport_allowances_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_allowances" ADD CONSTRAINT "employee_transport_allowances_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_availabilities_uq" ON "employee_availabilities" USING btree ("employee_id","weekday");--> statement-breakpoint
CREATE INDEX "employee_availabilities_org_idx" ON "employee_availabilities" USING btree ("organization_id","employee_id");--> statement-breakpoint
CREATE INDEX "employee_health_coverages_emp_idx" ON "employee_health_coverages" USING btree ("employee_id","start_date");--> statement-breakpoint
CREATE INDEX "employee_health_coverages_org_idx" ON "employee_health_coverages" USING btree ("organization_id","employee_id");--> statement-breakpoint
CREATE INDEX "employee_health_coverages_contract_idx" ON "employee_health_coverages" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "employee_transport_allowances_emp_idx" ON "employee_transport_allowances" USING btree ("employee_id","start_date");--> statement-breakpoint
CREATE INDEX "employee_transport_allowances_org_idx" ON "employee_transport_allowances" USING btree ("organization_id","employee_id");--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_manager_id_employees_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employees_manager_idx" ON "employees" USING btree ("manager_id");--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_time_measure_ck" CHECK ("employee_contracts"."time_measure" IN ('heures', 'jours'));--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_manager_ck" CHECK ("employees"."manager_id" IS NULL OR "employees"."manager_id" <> "employees"."id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
