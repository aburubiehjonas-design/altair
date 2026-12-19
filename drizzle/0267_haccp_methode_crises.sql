-- Lot 3 HACCP (audit v0.610) : HX-06 familles de production et réponses à l'arbre de décision CCP (haccp_pms_profiles, table
-- déjà isolée par RLS) ; HX-09 sources d'écart « rappel_fournisseur » et « tiac » au registre des actions correctives.
ALTER TABLE "haccp_corrective_actions" DROP CONSTRAINT "haccp_corrective_actions_source_ck";--> statement-breakpoint
ALTER TABLE "haccp_pms_profiles" ADD COLUMN "production_families" text[];--> statement-breakpoint
ALTER TABLE "haccp_pms_profiles" ADD COLUMN "ccp_answers" jsonb;--> statement-breakpoint
ALTER TABLE "haccp_corrective_actions" ADD CONSTRAINT "haccp_corrective_actions_source_ck" CHECK ("haccp_corrective_actions"."source" IN ('sonde_hors_plage', 'sonde_muette', 'releves_manquants', 'nettoyage_manquant', 'date_limite', 'manuel', 'rappel_produit', 'nuisibles', 'releve_hors_plage', 'thermometre', 'reception', 'laboratoire', 'rappel_fournisseur', 'tiac'));