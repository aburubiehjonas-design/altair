CREATE TABLE "accident_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"record_no" integer NOT NULL,
	"employee_id" uuid,
	"person_name" text NOT NULL,
	"occurred_on" date NOT NULL,
	"occurred_time" text NOT NULL,
	"place" text NOT NULL,
	"circumstances" text NOT NULL,
	"injury" text NOT NULL,
	"care" text,
	"caregiver" text,
	"witness" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	CONSTRAINT "accident_records_cancel_ck" CHECK ("accident_records"."cancelled_at" IS NULL OR ("accident_records"."cancelled_by" IS NOT NULL AND "accident_records"."cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "safety_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"location" text NOT NULL,
	"detail" text,
	"installed_on" date,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "accident_records" ADD CONSTRAINT "accident_records_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accident_records" ADD CONSTRAINT "accident_records_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accident_records" ADD CONSTRAINT "accident_records_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accident_records" ADD CONSTRAINT "accident_records_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accident_records" ADD CONSTRAINT "accident_records_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_devices" ADD CONSTRAINT "safety_devices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_devices" ADD CONSTRAINT "safety_devices_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_devices" ADD CONSTRAINT "safety_devices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accident_records_no_uq" ON "accident_records" USING btree ("establishment_id","record_no");--> statement-breakpoint
CREATE INDEX "accident_records_est_idx" ON "accident_records" USING btree ("organization_id","establishment_id","occurred_on");--> statement-breakpoint
CREATE INDEX "accident_records_employee_idx" ON "accident_records" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "accident_records_created_by_fkx" ON "accident_records" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "accident_records_cancelled_by_fkx" ON "accident_records" USING btree ("cancelled_by");--> statement-breakpoint
CREATE INDEX "safety_devices_est_idx" ON "safety_devices" USING btree ("organization_id","establishment_id","kind");--> statement-breakpoint
CREATE INDEX "safety_devices_establishment_fkx" ON "safety_devices" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "safety_devices_created_by_fkx" ON "safety_devices" USING btree ("created_by");--> statement-breakpoint
-- Clés « même restaurant » (règle de la migration 0305, src/lib/db/org-keys.ts).
ALTER TABLE "accident_records" ADD CONSTRAINT "accident_records_establishment_id_org_fk" FOREIGN KEY ("organization_id","establishment_id") REFERENCES "public"."establishments"("organization_id","id") ON DELETE cascade;--> statement-breakpoint
ALTER TABLE "accident_records" ADD CONSTRAINT "accident_records_employee_id_org_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE SET NULL ("employee_id");--> statement-breakpoint
ALTER TABLE "safety_devices" ADD CONSTRAINT "safety_devices_establishment_id_org_fk" FOREIGN KEY ("organization_id","establishment_id") REFERENCES "public"."establishments"("organization_id","id") ON DELETE cascade;--> statement-breakpoint
SELECT altair_enable_tenant_rls();
