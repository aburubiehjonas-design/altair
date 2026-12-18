CREATE TABLE "loyalty_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"code" text NOT NULL,
	"source" text NOT NULL,
	"last_stamp_at" timestamp with time zone,
	"apple_wallet_at" timestamp with time zone,
	"google_wallet_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_cards_source_ck" CHECK ("loyalty_cards"."source" IN ('inscription', 'equipe'))
);
--> statement-breakpoint
ALTER TABLE "loyalty_programs" ADD COLUMN "signup_code" text;--> statement-breakpoint
ALTER TABLE "loyalty_cards" ADD CONSTRAINT "loyalty_cards_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_cards" ADD CONSTRAINT "loyalty_cards_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_cards" ADD CONSTRAINT "loyalty_cards_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_cards_code_uq" ON "loyalty_cards" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_cards_customer_uq" ON "loyalty_cards" USING btree ("establishment_id","customer_id");--> statement-breakpoint
CREATE INDEX "loyalty_cards_customer_idx" ON "loyalty_cards" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "loyalty_cards_org_idx" ON "loyalty_cards" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_programs_signup_uq" ON "loyalty_programs" USING btree ("signup_code");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
