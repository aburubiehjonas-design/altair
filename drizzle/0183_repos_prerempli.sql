CREATE TABLE "planning_rest_prefills" (
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"outcome" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planning_rest_prefills_employee_id_date_pk" PRIMARY KEY("employee_id","date"),
	CONSTRAINT "planning_rest_prefills_outcome_ck" CHECK ("planning_rest_prefills"."outcome" IN ('pose', 'ignore'))
);
--> statement-breakpoint
ALTER TABLE "establishments" ADD COLUMN "planning_favorite_absences" text[] DEFAULT ARRAY['repos_hebdo']::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD COLUMN "meals" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "planning_rest_prefills" ADD CONSTRAINT "planning_rest_prefills_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_rest_prefills" ADD CONSTRAINT "planning_rest_prefills_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "planning_rest_prefills_org_idx" ON "planning_rest_prefills" USING btree ("organization_id","employee_id");--> statement-breakpoint
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_meals_ck" CHECK ("shift_templates"."meals" >= 0 AND "shift_templates"."meals" <= 3);--> statement-breakpoint
SELECT altair_enable_tenant_rls();
