CREATE TABLE "employee_transport_passes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"operator" text,
	"amount" numeric(19, 4) NOT NULL,
	"cover_start" date NOT NULL,
	"cover_end" date NOT NULL,
	"employer_rate_pct" numeric(5, 2) DEFAULT '50' NOT NULL,
	"file_id" uuid,
	"review" text DEFAULT 'a_verifier' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"refusal_reason" text,
	"source" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_transport_passes_kind_ck" CHECK ("employee_transport_passes"."kind" IN ('navigo_mois', 'navigo_semaine', 'navigo_annuel', 'navigo_liberte', 'imagine_r', 'train_abonnement', 'transport_mois', 'transport_annuel', 'velo_public')),
	CONSTRAINT "employee_transport_passes_amount_ck" CHECK ("employee_transport_passes"."amount" > 0),
	CONSTRAINT "employee_transport_passes_dates_ck" CHECK ("employee_transport_passes"."cover_end" >= "employee_transport_passes"."cover_start"),
	CONSTRAINT "employee_transport_passes_rate_ck" CHECK ("employee_transport_passes"."employer_rate_pct" >= 50 AND "employee_transport_passes"."employer_rate_pct" <= 100),
	CONSTRAINT "employee_transport_passes_review_ck" CHECK ("employee_transport_passes"."review" IN ('a_verifier', 'valide', 'refuse')),
	CONSTRAINT "employee_transport_passes_refusal_ck" CHECK ("employee_transport_passes"."review" <> 'refuse' OR "employee_transport_passes"."refusal_reason" IS NOT NULL),
	CONSTRAINT "employee_transport_passes_source_ck" CHECK ("employee_transport_passes"."source" IN ('salarie', 'direction'))
);
--> statement-breakpoint
CREATE TABLE "employee_transport_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"month" text NOT NULL,
	"reason" text NOT NULL,
	"sent_by" uuid,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answer" text,
	"answered_at" timestamp with time zone,
	CONSTRAINT "employee_transport_requests_month_ck" CHECK ("employee_transport_requests"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "employee_transport_requests_reason_ck" CHECK ("employee_transport_requests"."reason" IN ('manquant', 'expire_bientot', 'expire')),
	CONSTRAINT "employee_transport_requests_answer_ck" CHECK ("employee_transport_requests"."answer" IS NULL OR "employee_transport_requests"."answer" IN ('depose', 'sans_abonnement'))
);
--> statement-breakpoint
ALTER TABLE "employee_transport_passes" ADD CONSTRAINT "employee_transport_passes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_passes" ADD CONSTRAINT "employee_transport_passes_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_passes" ADD CONSTRAINT "employee_transport_passes_file_id_employee_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."employee_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_passes" ADD CONSTRAINT "employee_transport_passes_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_passes" ADD CONSTRAINT "employee_transport_passes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_requests" ADD CONSTRAINT "employee_transport_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_requests" ADD CONSTRAINT "employee_transport_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_transport_requests" ADD CONSTRAINT "employee_transport_requests_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_transport_passes_emp_idx" ON "employee_transport_passes" USING btree ("employee_id","cover_start");--> statement-breakpoint
CREATE INDEX "employee_transport_passes_org_idx" ON "employee_transport_passes" USING btree ("organization_id","cover_end");--> statement-breakpoint
CREATE INDEX "employee_transport_passes_file_idx" ON "employee_transport_passes" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "employee_transport_passes_reviewed_by_idx" ON "employee_transport_passes" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX "employee_transport_passes_created_by_idx" ON "employee_transport_passes" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_transport_requests_month_uq" ON "employee_transport_requests" USING btree ("employee_id","month");--> statement-breakpoint
CREATE INDEX "employee_transport_requests_org_idx" ON "employee_transport_requests" USING btree ("organization_id","month");--> statement-breakpoint
CREATE INDEX "employee_transport_requests_sent_by_idx" ON "employee_transport_requests" USING btree ("sent_by");
--> statement-breakpoint
-- ARC-02 : un justificatif ou une demande ne peut pas pointer vers le salarié d'un autre restaurant (liste : src/lib/db/org-keys.ts).
ALTER TABLE "employee_transport_passes" ADD CONSTRAINT "employee_transport_passes_employee_id_org_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "employee_transport_requests" ADD CONSTRAINT "employee_transport_requests_employee_id_org_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE cascade;
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
