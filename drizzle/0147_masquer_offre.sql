ALTER TABLE "supplier_offers" ADD COLUMN "hidden_at" timestamp with time zone;--> statement-breakpoint
-- Produits déjà retirés d'une mercuriale (v0.217) : le fournisseur habituel qui n'a plus aucune offre active pour le produit
-- (mais en a eu une, archivée) n'est plus proposé dans Commandes. Commandes, réceptions et factures intactes.
UPDATE "purchase_items" i SET "default_supplier_id" = NULL, "updated_at" = now()
WHERE i."default_supplier_id" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "supplier_offers" o WHERE o."item_id" = i."id" AND o."supplier_id" = i."default_supplier_id" AND o."archived_at" IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM "supplier_offers" o WHERE o."item_id" = i."id" AND o."supplier_id" = i."default_supplier_id" AND o."archived_at" IS NULL);
