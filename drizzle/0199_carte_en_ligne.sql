ALTER TABLE "menu_cards" ADD COLUMN "public_token" text;--> statement-breakpoint
ALTER TABLE "menu_cards" ADD COLUMN "sold_out" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_cards_public_token_uq" ON "menu_cards" USING btree ("public_token");