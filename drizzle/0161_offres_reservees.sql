CREATE TABLE "platform_offer_assignments" (
	"offer_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_offer_assignments_offer_id_organization_id_pk" PRIMARY KEY("offer_id","organization_id")
);
--> statement-breakpoint
ALTER TABLE "platform_catalog_offers" ADD COLUMN "net_quantity" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "platform_catalog_offers" ADD COLUMN "net_unit" text;--> statement-breakpoint
ALTER TABLE "platform_catalog_offers" ADD COLUMN "restricted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_offer_assignments" ADD CONSTRAINT "platform_offer_assignments_offer_id_platform_catalog_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."platform_catalog_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_offer_assignments" ADD CONSTRAINT "platform_offer_assignments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_offer_assignments" ADD CONSTRAINT "platform_offer_assignments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_offer_assignments_org_idx" ON "platform_offer_assignments" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "platform_catalog_offers" ADD CONSTRAINT "platform_offers_net_ck" CHECK (("platform_catalog_offers"."net_quantity" IS NULL AND "platform_catalog_offers"."net_unit" IS NULL) OR ("platform_catalog_offers"."net_quantity" > 0 AND "platform_catalog_offers"."net_unit" IN ('L', 'cl', 'kg', 'g')));--> statement-breakpoint
SELECT altair_enable_tenant_rls();
