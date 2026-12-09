CREATE TABLE "supplier_customer_refs" (
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"customer_ref" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_customer_refs_establishment_id_supplier_id_pk" PRIMARY KEY("establishment_id","supplier_id"),
	CONSTRAINT "supplier_customer_refs_ref_ck" CHECK (length(trim("supplier_customer_refs"."customer_ref")) BETWEEN 1 AND 60)
);
--> statement-breakpoint
ALTER TABLE "supplier_customer_refs" ADD CONSTRAINT "supplier_customer_refs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_customer_refs" ADD CONSTRAINT "supplier_customer_refs_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_customer_refs" ADD CONSTRAINT "supplier_customer_refs_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_customer_refs" ADD CONSTRAINT "supplier_customer_refs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_customer_refs_unique_ref" ON "supplier_customer_refs" USING btree ("supplier_id",lower("customer_ref"));--> statement-breakpoint
CREATE INDEX "supplier_customer_refs_org_idx" ON "supplier_customer_refs" USING btree ("organization_id");--> statement-breakpoint
-- Reprise : un compte à un seul établissement garde son numéro client actuel pour cet établissement. À plusieurs établissements, rien n'est deviné : l'administration saisit chaque numéro.
INSERT INTO "supplier_customer_refs" ("organization_id", "establishment_id", "supplier_id", "customer_ref")
SELECT s."organization_id", e."id", s."id", trim(s."customer_ref")
FROM "suppliers" s
JOIN "establishments" e ON e."organization_id" = s."organization_id"
WHERE s."customer_ref" IS NOT NULL AND length(trim(s."customer_ref")) BETWEEN 1 AND 60
  AND (SELECT count(*) FROM "establishments" e2 WHERE e2."organization_id" = s."organization_id") = 1
ON CONFLICT DO NOTHING;--> statement-breakpoint
SELECT altair_enable_tenant_rls();
