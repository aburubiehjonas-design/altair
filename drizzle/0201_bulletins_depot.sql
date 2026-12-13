-- v0.391 : bulletins en un seul dépôt (PDF de paie du mois découpé par salarié). Le PDF d'origine est effacé à la distribution.
CREATE TABLE "payslip_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"period" text NOT NULL,
	"file_name" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"page_count" integer NOT NULL,
	"data" "bytea",
	"pages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'a_verifier' NOT NULL,
	"distributed_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"distributed_by" uuid,
	"distributed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payslip_batches_status_ck" CHECK ("payslip_batches"."status" IN ('a_verifier', 'distribue', 'annule')),
	CONSTRAINT "payslip_batches_period_ck" CHECK ("payslip_batches"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "payslip_batches_size_ck" CHECK ("payslip_batches"."size" <= 5242880)
);
--> statement-breakpoint
ALTER TABLE "payslip_batches" ADD CONSTRAINT "payslip_batches_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_batches" ADD CONSTRAINT "payslip_batches_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_batches" ADD CONSTRAINT "payslip_batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_batches" ADD CONSTRAINT "payslip_batches_distributed_by_users_id_fk" FOREIGN KEY ("distributed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payslip_batches_org_idx" ON "payslip_batches" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "payslip_batches_est_idx" ON "payslip_batches" USING btree ("establishment_id","period");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
