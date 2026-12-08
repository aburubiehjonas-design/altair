CREATE TABLE "platform_offer_hidden" (
	"offer_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_offer_hidden_offer_id_organization_id_pk" PRIMARY KEY("offer_id","organization_id")
);
--> statement-breakpoint
ALTER TABLE "platform_offer_hidden" ADD CONSTRAINT "platform_offer_hidden_offer_id_platform_catalog_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."platform_catalog_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_offer_hidden" ADD CONSTRAINT "platform_offer_hidden_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_offer_hidden" ADD CONSTRAINT "platform_offer_hidden_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_offer_hidden_org_idx" ON "platform_offer_hidden" USING btree ("organization_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
