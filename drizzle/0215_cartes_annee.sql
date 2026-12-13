-- Cartes de l'année (v0.404) : dates des cartes, historique des prix, lien permanent de la carte du jour, menu Google.
ALTER TABLE "establishments" ADD COLUMN "menu_token" text;--> statement-breakpoint
ALTER TABLE "establishments" ADD COLUMN "menu_google" jsonb;--> statement-breakpoint
ALTER TABLE "menu_cards" ADD COLUMN "schedule" jsonb;--> statement-breakpoint
ALTER TABLE "menu_cards" ADD COLUMN "price_history" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "establishments_menu_token_uq" ON "establishments" USING btree ("menu_token");