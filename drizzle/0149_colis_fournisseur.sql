ALTER TABLE "supplier_offers" ADD COLUMN "pack_label" text;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "family" text;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "order_note" text;--> statement-breakpoint
-- Famille gardée jusqu'ici en note par l'import (« Famille : Poissons ») : reprise dans la colonne, retirée de la note.
UPDATE "suppliers" SET "family" = btrim(substring("notes" from '^Famille : ([^\n]+)')), "notes" = NULLIF(btrim(regexp_replace("notes", '^Famille : [^\n]*\n?', '')), '') WHERE "family" IS NULL AND "notes" ~ '^Famille : ';
