-- Audit Marketing MK-08 (v0.584) : service web Apple Wallet, la carte se met à jour sur le téléphone à chaque tampon.
CREATE TABLE "loyalty_wallet_registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"device_library_id" text NOT NULL,
	"push_token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_wallet_reg_device_ck" CHECK (length("loyalty_wallet_registrations"."device_library_id") BETWEEN 1 AND 200),
	CONSTRAINT "loyalty_wallet_reg_token_ck" CHECK (length("loyalty_wallet_registrations"."push_token") BETWEEN 1 AND 200)
);
--> statement-breakpoint
ALTER TABLE "loyalty_cards" ADD COLUMN "pass_updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_cards" ADD COLUMN "apple_auth_token" text;--> statement-breakpoint
ALTER TABLE "loyalty_wallet_registrations" ADD CONSTRAINT "loyalty_wallet_registrations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_wallet_registrations" ADD CONSTRAINT "loyalty_wallet_registrations_card_id_loyalty_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."loyalty_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_wallet_reg_uq" ON "loyalty_wallet_registrations" USING btree ("card_id","device_library_id");--> statement-breakpoint
CREATE INDEX "loyalty_wallet_reg_device_idx" ON "loyalty_wallet_registrations" USING btree ("device_library_id");--> statement-breakpoint
CREATE INDEX "loyalty_wallet_reg_org_idx" ON "loyalty_wallet_registrations" USING btree ("organization_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
