CREATE TABLE "platform_supplier_assignments" (
	"organization_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_supplier_assignments_organization_id_supplier_id_pk" PRIMARY KEY("organization_id","supplier_id")
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "platform_suppliers_restricted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_supplier_assignments" ADD CONSTRAINT "platform_supplier_assignments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_supplier_assignments" ADD CONSTRAINT "platform_supplier_assignments_supplier_id_platform_catalog_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."platform_catalog_suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_supplier_assignments" ADD CONSTRAINT "platform_supplier_assignments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_supplier_assignments_supplier_idx" ON "platform_supplier_assignments" USING btree ("supplier_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
