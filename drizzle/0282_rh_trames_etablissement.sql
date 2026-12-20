CREATE TABLE "establishment_contract_trames" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"position" text NOT NULL,
	"trame_title" text NOT NULL,
	"classification" text,
	"file_name" text NOT NULL,
	"docx" "bytea" NOT NULL,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "establishment_contract_trames" ADD CONSTRAINT "establishment_contract_trames_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_contract_trames" ADD CONSTRAINT "establishment_contract_trames_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_contract_trames" ADD CONSTRAINT "establishment_contract_trames_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "establishment_contract_trames_uq" ON "establishment_contract_trames" USING btree ("establishment_id","position");--> statement-breakpoint
CREATE INDEX "establishment_contract_trames_org_idx" ON "establishment_contract_trames" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "establishment_contract_trames_uploaded_by_idx" ON "establishment_contract_trames" USING btree ("uploaded_by");--> statement-breakpoint
-- Demande de Jonas (20/12, carte « Retirées partout ») : les trames communes de l'administration ALTAIR sont retirées.
DROP TABLE "platform_contract_trames";--> statement-breakpoint
SELECT altair_enable_tenant_rls();
