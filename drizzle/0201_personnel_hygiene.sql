CREATE TABLE "hygiene_rule_signatures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"rules_version" text NOT NULL,
	"rules_text" text NOT NULL,
	"signature_png" "bytea" NOT NULL,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	"ip" text,
	"user_agent" text
);
--> statement-breakpoint
ALTER TABLE "hygiene_rule_signatures" ADD CONSTRAINT "hygiene_rule_signatures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_rule_signatures" ADD CONSTRAINT "hygiene_rule_signatures_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_rule_signatures" ADD CONSTRAINT "hygiene_rule_signatures_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_rule_signatures" ADD CONSTRAINT "hygiene_rule_signatures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hygiene_rule_signatures_emp_idx" ON "hygiene_rule_signatures" USING btree ("employee_id","signed_at");--> statement-breakpoint
CREATE INDEX "hygiene_rule_signatures_org_idx" ON "hygiene_rule_signatures" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "hygiene_rule_signatures_est_idx" ON "hygiene_rule_signatures" USING btree ("establishment_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
