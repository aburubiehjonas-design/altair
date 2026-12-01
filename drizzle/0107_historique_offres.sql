CREATE TABLE "supplier_offer_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"offer_id" uuid NOT NULL,
	"price_ht" numeric(19, 6) NOT NULL,
	"content_quantity" numeric(19, 4) NOT NULL,
	"content_unit" text NOT NULL,
	"effective_date" date NOT NULL,
	"source" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_offer_prices_source_ck" CHECK ("supplier_offer_prices"."source" IN ('manual', 'import', 'migration')),
	CONSTRAINT "supplier_offer_prices_price_ck" CHECK ("supplier_offer_prices"."price_ht" >= 0 AND "supplier_offer_prices"."content_quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "supplier_offer_prices" ADD CONSTRAINT "supplier_offer_prices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offer_prices" ADD CONSTRAINT "supplier_offer_prices_offer_id_supplier_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."supplier_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offer_prices" ADD CONSTRAINT "supplier_offer_prices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_offer_prices_offer_idx" ON "supplier_offer_prices" USING btree ("offer_id","effective_date");--> statement-breakpoint
-- Reprise : prix courant de chaque offre existante comme premier point de l'historique.
INSERT INTO "supplier_offer_prices" ("organization_id", "offer_id", "price_ht", "content_quantity", "content_unit", "effective_date", "source", "created_by", "created_at")
SELECT "organization_id", "id", "price_ht", "content_quantity", "content_unit", coalesce("price_date", "updated_at"::date), 'migration', coalesce("updated_by", "created_by"), now()
FROM "supplier_offers";
