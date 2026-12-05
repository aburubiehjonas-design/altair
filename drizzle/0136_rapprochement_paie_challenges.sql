CREATE TABLE "shift_time_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"field" text NOT NULL,
	"old_source" text NOT NULL,
	"old_value" text,
	"new_value" text,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shift_time_adjustments_field_ck" CHECK ("shift_time_adjustments"."field" IN ('start', 'end', 'break', 'no_show')),
	CONSTRAINT "shift_time_adjustments_source_ck" CHECK ("shift_time_adjustments"."old_source" IN ('valide', 'pointage', 'prevu')),
	CONSTRAINT "shift_time_adjustments_reason_ck" CHECK (length(btrim("shift_time_adjustments"."reason")) >= 3)
);
--> statement-breakpoint
ALTER TABLE "sales_challenges" DROP CONSTRAINT "sales_challenges_metric_ck";--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD COLUMN "staff_visible" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD COLUMN "validated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD COLUMN "validated_by" uuid;--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD COLUMN "validation_note" text;--> statement-breakpoint
ALTER TABLE "shift_time_adjustments" ADD CONSTRAINT "shift_time_adjustments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_time_adjustments" ADD CONSTRAINT "shift_time_adjustments_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_time_adjustments" ADD CONSTRAINT "shift_time_adjustments_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_time_adjustments" ADD CONSTRAINT "shift_time_adjustments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_time_adjustments" ADD CONSTRAINT "shift_time_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shift_time_adjustments_shift_idx" ON "shift_time_adjustments" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "shift_time_adjustments_org_idx" ON "shift_time_adjustments" USING btree ("organization_id","establishment_id","created_at");--> statement-breakpoint
CREATE INDEX "shift_time_adjustments_employee_id_fk_idx" ON "shift_time_adjustments" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "shift_time_adjustments_establishment_id_fk_idx" ON "shift_time_adjustments" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "shift_time_adjustments_created_by_fk_idx" ON "shift_time_adjustments" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD CONSTRAINT "sales_challenges_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_challenges_validated_by_fk_idx" ON "sales_challenges" USING btree ("validated_by");--> statement-breakpoint
ALTER TABLE "sales_challenges" ADD CONSTRAINT "sales_challenges_metric_ck" CHECK ("sales_challenges"."metric" IN ('quantite', 'ca_ht', 'ca_heure', 'ticket_moyen'));--> statement-breakpoint
-- Les challenges déjà clôturés avant la validation finale gardent leur résultat tel qu'il a été notifié.
UPDATE "sales_challenges" SET "validated_at" = "closed_at" WHERE "closed_at" IS NOT NULL;--> statement-breakpoint
SELECT altair_enable_tenant_rls();
