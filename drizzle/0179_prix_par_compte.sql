CREATE TABLE "platform_offer_account_prices" (
	"offer_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"price_ht" numeric(19, 6) NOT NULL,
	"price_date" date,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_offer_account_prices_offer_id_organization_id_pk" PRIMARY KEY("offer_id","organization_id"),
	CONSTRAINT "platform_offer_account_prices_price_ck" CHECK ("platform_offer_account_prices"."price_ht" >= 0)
);
--> statement-breakpoint
ALTER TABLE "platform_offer_account_prices" ADD CONSTRAINT "platform_offer_account_prices_offer_id_platform_catalog_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."platform_catalog_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_offer_account_prices" ADD CONSTRAINT "platform_offer_account_prices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_offer_account_prices" ADD CONSTRAINT "platform_offer_account_prices_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_offer_account_prices_org_idx" ON "platform_offer_account_prices" USING btree ("organization_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
