-- v0.461 · Lot 1 « Ranger et uniformiser » (ADR-288). Migration écrite pour la production sans la lire :
-- chaque normalisation ne touche que les valeurs reconnues, chaque contrôle n'est posé que si toutes les lignes le respectent
-- (sinon il est signalé et la page Santé du module Base de données le listera), aucune ligne n'est perdue.

-- 1. Tables mortes. haccp_access_codes (code d'établissement retiré en v0.195, ADR-209) : empreintes de codes sans usage.
DROP TABLE IF EXISTS "haccp_access_codes" CASCADE
--> statement-breakpoint
-- shift_swaps (échanges de shifts retirés en v0.149, ADR-161) : supprimée seulement si elle est vide (ADR-161 garde les données).
DO $$ BEGIN
  IF to_regclass('public.shift_swaps') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM "shift_swaps") THEN DROP TABLE "shift_swaps" CASCADE;
    ELSE RAISE NOTICE 'shift_swaps contient des lignes : table conservée (ADR-161)';
    END IF;
  END IF;
END $$
--> statement-breakpoint
-- 2. Montants : même précision partout, numeric(19,x), décimales gardées (élargissement sans perte, affichage inchangé).
--> statement-breakpoint
ALTER TABLE "cash_counts" ALTER COLUMN "counted_total" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "cash_withdrawals" ALTER COLUMN "amount" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "equipment" ALTER COLUMN "purchase_price_ht" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "maintenance_interventions" ALTER COLUMN "cost_ht" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "payroll_parameters" ALTER COLUMN "min_productivity_ht" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "payroll_parameters" ALTER COLUMN "meal_value" SET DATA TYPE numeric(19, 4);
--> statement-breakpoint
ALTER TABLE "payroll_parameters" ALTER COLUMN "max_weekly_cost" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "payroll_parameters" ALTER COLUMN "max_monthly_cost" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "payroll_parameters" ALTER COLUMN "target_weekly_sales_ht" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "payroll_parameters" ALTER COLUMN "target_monthly_sales_ht" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
-- 3. Date de création : vide pour les lignes existantes (date inconnue, jamais inventée), maintenant pour les nouvelles.
--> statement-breakpoint
ALTER TABLE "employee_skills" ADD COLUMN "created_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "employee_skills" ALTER COLUMN "created_at" SET DEFAULT now()
--> statement-breakpoint
ALTER TABLE "establishment_group_establishments" ADD COLUMN "created_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "establishment_group_establishments" ALTER COLUMN "created_at" SET DEFAULT now()
--> statement-breakpoint
ALTER TABLE "membership_establishments" ADD COLUMN "created_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "membership_establishments" ALTER COLUMN "created_at" SET DEFAULT now()
--> statement-breakpoint
ALTER TABLE "menu_card_pages" ADD COLUMN "created_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "menu_card_pages" ALTER COLUMN "created_at" SET DEFAULT now()
--> statement-breakpoint
ALTER TABLE "price_request_lines" ADD COLUMN "created_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "price_request_lines" ALTER COLUMN "created_at" SET DEFAULT now()
--> statement-breakpoint
ALTER TABLE "reception_control_lines" ADD COLUMN "created_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "reception_control_lines" ALTER COLUMN "created_at" SET DEFAULT now()
--> statement-breakpoint
-- 4. Unités : forme canonique d'une unité saisie autrement (Kg, kilo, litre, pce, u…) ; inconnue = laissée telle quelle.
CREATE OR REPLACE FUNCTION altair_canonical_unit(u text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE lower(btrim(u))
    WHEN 'kg' THEN 'kg' WHEN 'kgs' THEN 'kg' WHEN 'kilo' THEN 'kg' WHEN 'kilos' THEN 'kg' WHEN 'kilogramme' THEN 'kg' WHEN 'kilogrammes' THEN 'kg'
    WHEN 'g' THEN 'g' WHEN 'gr' THEN 'g' WHEN 'gramme' THEN 'g' WHEN 'grammes' THEN 'g'
    WHEN 'l' THEN 'L' WHEN 'lt' THEN 'L' WHEN 'litre' THEN 'L' WHEN 'litres' THEN 'L'
    WHEN 'cl' THEN 'cl' WHEN 'centilitre' THEN 'cl' WHEN 'centilitres' THEN 'cl'
    WHEN 'ml' THEN 'ml'
    WHEN 'pièce' THEN 'pièce' WHEN 'piece' THEN 'pièce' WHEN 'pièces' THEN 'pièce' WHEN 'pieces' THEN 'pièce' WHEN 'pce' THEN 'pièce' WHEN 'pc' THEN 'pièce'
    WHEN 'pcs' THEN 'pièce' WHEN 'u' THEN 'pièce' WHEN 'un' THEN 'pièce' WHEN 'unité' THEN 'pièce' WHEN 'unite' THEN 'pièce' WHEN 'unités' THEN 'pièce' WHEN 'unites' THEN 'pièce'
    WHEN 'botte' THEN 'botte' WHEN 'bottes' THEN 'botte'
    WHEN 'carton' THEN 'carton' WHEN 'cartons' THEN 'carton' WHEN 'crt' THEN 'carton'
    WHEN 'caisse' THEN 'caisse' WHEN 'caisses' THEN 'caisse'
    WHEN 'pack' THEN 'pack' WHEN 'packs' THEN 'pack'
    WHEN 'colis' THEN 'colis'
    WHEN 'bouteille' THEN 'bouteille' WHEN 'bouteilles' THEN 'bouteille' WHEN 'btl' THEN 'bouteille' WHEN 'blle' THEN 'bouteille'
    WHEN 'fût' THEN 'fût' WHEN 'fut' THEN 'fût' WHEN 'fûts' THEN 'fût' WHEN 'futs' THEN 'fût'
    WHEN 'bib' THEN 'BIB'
    WHEN 'lot' THEN 'lot' WHEN 'lots' THEN 'lot'
    WHEN 'heure' THEN 'heure' WHEN 'heures' THEN 'heure'
    WHEN 'forfait' THEN 'forfait' WHEN 'forfaits' THEN 'forfait'
    WHEN 'portion' THEN 'portion' WHEN 'portions' THEN 'portion'
    ELSE u END
$f$
--> statement-breakpoint
-- Produits : jamais deux produits du même nom et de la même unité (index unique) : en cas de doublon, l'unité reste telle quelle.
UPDATE "purchase_items" p SET "unit" = altair_canonical_unit(p."unit")
  WHERE p."unit" IS DISTINCT FROM altair_canonical_unit(p."unit") AND altair_canonical_unit(p."unit") <> 'ml' AND altair_canonical_unit(p."unit") <> 'portion'
  AND NOT EXISTS (SELECT 1 FROM "purchase_items" o WHERE o."organization_id" = p."organization_id" AND lower(o."name") = lower(p."name") AND o."unit" = altair_canonical_unit(p."unit") AND o."id" <> p."id")
--> statement-breakpoint
UPDATE "platform_catalog_items" p SET "unit" = altair_canonical_unit(p."unit")
  WHERE p."unit" IS DISTINCT FROM altair_canonical_unit(p."unit") AND altair_canonical_unit(p."unit") NOT IN ('ml', 'portion')
  AND NOT EXISTS (SELECT 1 FROM "platform_catalog_items" o WHERE lower(o."name") = lower(p."name") AND o."unit" = altair_canonical_unit(p."unit") AND o."id" <> p."id" AND o."archived_at" IS NULL)
--> statement-breakpoint
UPDATE "supplier_offer_prices" SET "content_unit" = altair_canonical_unit("content_unit") WHERE "content_unit" IS DISTINCT FROM altair_canonical_unit("content_unit") AND altair_canonical_unit("content_unit") NOT IN ('ml', 'portion')
--> statement-breakpoint
UPDATE "price_request_lines" SET "unit" = altair_canonical_unit("unit") WHERE "unit" IS DISTINCT FROM altair_canonical_unit("unit") AND altair_canonical_unit("unit") NOT IN ('ml', 'portion')
--> statement-breakpoint
UPDATE "platform_catalog_offers" SET "content_unit" = altair_canonical_unit("content_unit") WHERE "content_unit" IS DISTINCT FROM altair_canonical_unit("content_unit") AND altair_canonical_unit("content_unit") NOT IN ('ml', 'portion')
--> statement-breakpoint
-- Rendement des fiches : unités de rendement (kg, g, L, cl, pièce).
UPDATE "recipes" SET "yield_unit" = altair_canonical_unit("yield_unit") WHERE "yield_unit" IS DISTINCT FROM altair_canonical_unit("yield_unit") AND altair_canonical_unit("yield_unit") IN ('kg', 'g', 'L', 'cl', 'pièce')
--> statement-breakpoint
UPDATE "recipe_versions" SET "yield_unit" = altair_canonical_unit("yield_unit") WHERE "yield_unit" IS DISTINCT FROM altair_canonical_unit("yield_unit") AND altair_canonical_unit("yield_unit") IN ('kg', 'g', 'L', 'cl', 'pièce')
--> statement-breakpoint
-- Lignes de fiche : suivent leur produit ou leur sous-recette (sinon la conversion d'unité échouerait au calcul du coût).
UPDATE "recipe_lines" l SET "unit" = altair_canonical_unit(l."unit")
  WHERE l."unit" IS DISTINCT FROM altair_canonical_unit(l."unit")
  AND (EXISTS (SELECT 1 FROM "purchase_items" i WHERE i."id" = l."item_id" AND i."unit" <> l."unit" AND (i."unit" = altair_canonical_unit(l."unit") OR altair_canonical_unit(l."unit") IN ('kg', 'g', 'L', 'cl', 'ml')))
    OR EXISTS (SELECT 1 FROM "recipes" r WHERE r."id" = l."sub_recipe_id" AND (r."yield_unit" = altair_canonical_unit(l."unit") OR altair_canonical_unit(l."unit") IN ('portion', 'kg', 'g', 'L', 'cl', 'ml'))))
--> statement-breakpoint
-- Compositions historiques (versions) : même règle, élément par élément du tableau JSON.
UPDATE "recipe_versions" v SET "lines" = (
  SELECT jsonb_agg(CASE WHEN e ? 'unit' AND (e->>'unit') IS DISTINCT FROM altair_canonical_unit(e->>'unit')
      AND (EXISTS (SELECT 1 FROM "purchase_items" i WHERE i."id"::text = e->>'itemId' AND (i."unit" = altair_canonical_unit(e->>'unit') OR altair_canonical_unit(e->>'unit') IN ('kg', 'g', 'L', 'cl', 'ml')))
        OR EXISTS (SELECT 1 FROM "recipes" r WHERE r."id"::text = e->>'subRecipeId' AND (r."yield_unit" = altair_canonical_unit(e->>'unit') OR altair_canonical_unit(e->>'unit') IN ('portion', 'kg', 'g', 'L', 'cl', 'ml'))))
    THEN jsonb_set(e, '{unit}', to_jsonb(altair_canonical_unit(e->>'unit'))) ELSE e END ORDER BY o)
  FROM jsonb_array_elements(v."lines") WITH ORDINALITY AS x(e, o))
  WHERE jsonb_typeof(v."lines") = 'array' AND jsonb_array_length(v."lines") > 0
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(v."lines") e WHERE e ? 'unit' AND (e->>'unit') IS DISTINCT FROM altair_canonical_unit(e->>'unit'))
--> statement-breakpoint
DROP FUNCTION altair_canonical_unit(text)
--> statement-breakpoint
-- 5. Types, sources et heures : casse et espaces normalisés quand la valeur devient une valeur de la liste ; heures « 9:05 » ou « 09:05:00 » → « 09:05 ».
--> statement-breakpoint
UPDATE "establishments" SET "kind" = lower(btrim("kind")) WHERE "kind" IS NOT NULL AND "kind" <> lower(btrim("kind"))
--> statement-breakpoint
UPDATE "equipment" SET "kind" = lower(btrim("kind")) WHERE "kind" IS NOT NULL AND "kind" <> lower(btrim("kind"))
--> statement-breakpoint
UPDATE "clock_qr_settings" SET "photo_mode" = lower(btrim("photo_mode")) WHERE "photo_mode" IS NOT NULL AND "photo_mode" <> lower(btrim("photo_mode"))
--> statement-breakpoint
UPDATE "planning_absences" SET "kind" = lower(btrim("kind")) WHERE "kind" IS NOT NULL AND "kind" <> lower(btrim("kind"))
--> statement-breakpoint
UPDATE "absence_requests" SET "kind" = lower(btrim("kind")) WHERE "kind" IS NOT NULL AND "kind" <> lower(btrim("kind"))
--> statement-breakpoint
UPDATE "job_openings" SET "contract_kind" = lower(btrim("contract_kind")) WHERE "contract_kind" IS NOT NULL AND "contract_kind" <> lower(btrim("contract_kind"))
--> statement-breakpoint
UPDATE "candidates" SET "source" = lower(btrim("source")) WHERE "source" IS NOT NULL AND "source" <> lower(btrim("source"))
--> statement-breakpoint
UPDATE "reservations" SET "source" = lower(btrim("source")) WHERE "source" IS NOT NULL AND "source" <> lower(btrim("source"))
--> statement-breakpoint
UPDATE "leads" SET "source" = lower(btrim("source")) WHERE "source" IS NOT NULL AND "source" <> lower(btrim("source"))
--> statement-breakpoint
UPDATE "leads" SET "event_kind" = lower(btrim("event_kind")) WHERE "event_kind" IS NOT NULL AND "event_kind" <> lower(btrim("event_kind"))
--> statement-breakpoint
UPDATE "quotes" SET "event_kind" = lower(btrim("event_kind")) WHERE "event_kind" IS NOT NULL AND "event_kind" <> lower(btrim("event_kind"))
--> statement-breakpoint
UPDATE "lead_activities" SET "kind" = lower(btrim("kind")) WHERE "kind" IS NOT NULL AND "kind" <> lower(btrim("kind"))
--> statement-breakpoint
UPDATE "customers" SET "consent_source" = lower(btrim("consent_source")) WHERE "consent_source" IS NOT NULL AND "consent_source" <> lower(btrim("consent_source"))
--> statement-breakpoint
UPDATE "quotes" SET "event_time" = lpad(split_part(btrim("event_time"), ':', 1), 2, '0') || ':' || split_part(btrim("event_time"), ':', 2) WHERE "event_time" ~ '^\s*[0-9]{1,2}:[0-5][0-9](:[0-5][0-9])?\s*$' AND "event_time" !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
--> statement-breakpoint
UPDATE "quotes" SET "event_time" = NULL WHERE btrim("event_time") = ''
--> statement-breakpoint
UPDATE "google_posts" SET "event_start_time" = lpad(split_part(btrim("event_start_time"), ':', 1), 2, '0') || ':' || split_part(btrim("event_start_time"), ':', 2) WHERE "event_start_time" ~ '^\s*[0-9]{1,2}:[0-5][0-9](:[0-5][0-9])?\s*$' AND "event_start_time" !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
--> statement-breakpoint
UPDATE "google_posts" SET "event_start_time" = NULL WHERE btrim("event_start_time") = ''
--> statement-breakpoint
UPDATE "google_posts" SET "event_end_time" = lpad(split_part(btrim("event_end_time"), ':', 1), 2, '0') || ':' || split_part(btrim("event_end_time"), ':', 2) WHERE "event_end_time" ~ '^\s*[0-9]{1,2}:[0-5][0-9](:[0-5][0-9])?\s*$' AND "event_end_time" !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
--> statement-breakpoint
UPDATE "google_posts" SET "event_end_time" = NULL WHERE btrim("event_end_time") = ''
--> statement-breakpoint
UPDATE "reservation_waitlist" SET "offered_time" = lpad(split_part(btrim("offered_time"), ':', 1), 2, '0') || ':' || split_part(btrim("offered_time"), ':', 2) WHERE "offered_time" ~ '^\s*[0-9]{1,2}:[0-5][0-9](:[0-5][0-9])?\s*$' AND "offered_time" !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
--> statement-breakpoint
UPDATE "reservation_waitlist" SET "offered_time" = NULL WHERE btrim("offered_time") = ''
--> statement-breakpoint
UPDATE "marketing_events" SET "event_time" = lpad(split_part(btrim("event_time"), ':', 1), 2, '0') || ':' || split_part(btrim("event_time"), ':', 2) WHERE "event_time" ~ '^\s*[0-9]{1,2}:[0-5][0-9](:[0-5][0-9])?\s*$' AND "event_time" !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
--> statement-breakpoint
UPDATE "marketing_events" SET "event_time" = NULL WHERE btrim("event_time") = ''
--> statement-breakpoint
-- 6. Contrôles en base, posés seulement si toutes les lignes existantes les respectent (sinon NOTICE, rien n'est cassé).
CREATE OR REPLACE FUNCTION altair_try_check(tbl text, cname text, expr text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE bad boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = cname AND conrelid = format('public.%I', tbl)::regclass) THEN RETURN; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE (%s) IS FALSE)', tbl, expr) INTO bad;
  IF bad THEN RAISE NOTICE 'Contrôle % non posé : des lignes de % ne le respectent pas', cname, tbl;
  ELSE EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', tbl, cname, expr);
  END IF;
END $f$
--> statement-breakpoint
SELECT altair_try_check('absence_requests', 'absence_requests_kind_ck', $e$"kind" IN ('repos_hebdo', 'conge_paye', 'maladie', 'evenement_familial', 'sans_solde', 'indisponibilite', 'recuperation', 'ferie', 'formation', 'absence_injustifiee', 'absence_justifiee', 'accident_trajet', 'accident_travail', 'chomage_partiel', 'conge_parental', 'conge_maternite', 'conge_paternite', 'conge_naissance', 'examen', 'repos_comp_nuit', 'recup_ferie', 'visite_medicale', 'recup_bande', 'maladie_pro', 'temps_partiel_therapeutique', 'conge_naissance_supp', 'conge_adoption', 'enfant_malade', 'presence_parentale', 'proche_aidant', 'mise_a_pied', 'greve')$e$)
--> statement-breakpoint
SELECT altair_try_check('candidates', 'candidates_source_ck', $e$"source" IN ('indeed', 'france_travail', 'site', 'reseaux', 'cooptation', 'spontanee', 'ecole', 'autre')$e$)
--> statement-breakpoint
SELECT altair_try_check('clock_qr_settings', 'clock_qr_settings_photo_mode_ck', $e$"photo_mode" IN ('jamais', 'hasard', 'toujours')$e$)
--> statement-breakpoint
SELECT altair_try_check('customers', 'customers_consent_source_ck', $e$"consent_source" IS NULL OR "consent_source" IN ('oral', 'ecrit', 'email', 'site', 'desabonnement', 'reservation_en_ligne', 'effacement', 'retrait')$e$)
--> statement-breakpoint
SELECT altair_try_check('equipment', 'equipment_kind_ck', $e$"kind" IN ('refrigerateur', 'chambre_positive', 'congelateur', 'chambre_negative', 'vitrine', 'saladette', 'cellule', 'maintien_chaud', 'friteuse', 'four', 'cuisson', 'lave_vaisselle', 'hotte', 'machine_cafe', 'machine_glacons', 'climatisation', 'securite', 'autre')$e$)
--> statement-breakpoint
SELECT altair_try_check('establishments', 'establishments_kind_ck', $e$"kind" IN ('restaurant', 'brasserie', 'cafe', 'bar', 'autre')$e$)
--> statement-breakpoint
SELECT altair_try_check('google_posts', 'google_posts_event_start_time_ck', $e$"event_start_time" IS NULL OR "event_start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'$e$)
--> statement-breakpoint
SELECT altair_try_check('google_posts', 'google_posts_event_end_time_ck', $e$"event_end_time" IS NULL OR "event_end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'$e$)
--> statement-breakpoint
SELECT altair_try_check('job_openings', 'job_openings_contract_kind_ck', $e$"contract_kind" IN ('cdi', 'cdd', 'extra', 'saisonnier', 'apprentissage', 'professionnalisation', 'stage', 'dirigeant')$e$)
--> statement-breakpoint
SELECT altair_try_check('lead_activities', 'lead_activities_kind_ck', $e$"kind" IN ('note', 'appel', 'email', 'rendez_vous', 'etape', 'devis')$e$)
--> statement-breakpoint
SELECT altair_try_check('leads', 'leads_source_ck', $e$"source" IS NULL OR "source" IN ('telephone', 'email', 'site', 'sur_place', 'recommandation', 'plateforme', 'reseaux', 'autre')$e$)
--> statement-breakpoint
SELECT altair_try_check('leads', 'leads_event_kind_ck', $e$"event_kind" IS NULL OR "event_kind" IN ('privatisation', 'groupe', 'seminaire', 'mariage', 'traiteur', 'autre')$e$)
--> statement-breakpoint
SELECT altair_try_check('marketing_events', 'marketing_events_event_time_ck', $e$"event_time" IS NULL OR "event_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'$e$)
--> statement-breakpoint
SELECT altair_try_check('planning_absences', 'planning_absences_kind_ck', $e$"kind" IN ('repos_hebdo', 'conge_paye', 'maladie', 'evenement_familial', 'sans_solde', 'indisponibilite', 'recuperation', 'ferie', 'formation', 'absence_injustifiee', 'absence_justifiee', 'accident_trajet', 'accident_travail', 'chomage_partiel', 'conge_parental', 'conge_maternite', 'conge_paternite', 'conge_naissance', 'examen', 'repos_comp_nuit', 'recup_ferie', 'visite_medicale', 'recup_bande', 'maladie_pro', 'temps_partiel_therapeutique', 'conge_naissance_supp', 'conge_adoption', 'enfant_malade', 'presence_parentale', 'proche_aidant', 'mise_a_pied', 'greve')$e$)
--> statement-breakpoint
SELECT altair_try_check('platform_catalog_items', 'platform_catalog_items_unit_ck', $e$"unit" IN ('kg', 'g', 'L', 'cl', 'pièce', 'botte', 'carton', 'caisse', 'pack', 'colis', 'bouteille', 'fût', 'BIB', 'lot', 'heure', 'forfait')$e$)
--> statement-breakpoint
SELECT altair_try_check('platform_catalog_offers', 'platform_catalog_offers_content_unit_ck', $e$"content_unit" IN ('kg', 'g', 'L', 'cl', 'pièce', 'botte', 'carton', 'caisse', 'pack', 'colis', 'bouteille', 'fût', 'BIB', 'lot', 'heure', 'forfait')$e$)
--> statement-breakpoint
SELECT altair_try_check('price_request_lines', 'price_request_lines_unit_ck', $e$"unit" IN ('kg', 'g', 'L', 'cl', 'pièce', 'botte', 'carton', 'caisse', 'pack', 'colis', 'bouteille', 'fût', 'BIB', 'lot', 'heure', 'forfait')$e$)
--> statement-breakpoint
SELECT altair_try_check('purchase_items', 'purchase_items_unit_ck', $e$"unit" IN ('kg', 'g', 'L', 'cl', 'pièce', 'botte', 'carton', 'caisse', 'pack', 'colis', 'bouteille', 'fût', 'BIB', 'lot', 'heure', 'forfait')$e$)
--> statement-breakpoint
SELECT altair_try_check('quotes', 'quotes_event_kind_ck', $e$"event_kind" IS NULL OR "event_kind" IN ('privatisation', 'groupe', 'seminaire', 'mariage', 'traiteur', 'autre')$e$)
--> statement-breakpoint
SELECT altair_try_check('quotes', 'quotes_event_time_ck', $e$"event_time" IS NULL OR "event_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'$e$)
--> statement-breakpoint
SELECT altair_try_check('recipe_versions', 'recipe_versions_yield_unit_ck', $e$"yield_unit" IS NULL OR "yield_unit" IN ('kg', 'g', 'L', 'cl', 'pièce')$e$)
--> statement-breakpoint
SELECT altair_try_check('recipes', 'recipes_yield_unit_ck', $e$"yield_unit" IS NULL OR "yield_unit" IN ('kg', 'g', 'L', 'cl', 'pièce')$e$)
--> statement-breakpoint
SELECT altair_try_check('reservation_waitlist', 'reservation_waitlist_offered_time_ck', $e$"offered_time" IS NULL OR "offered_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'$e$)
--> statement-breakpoint
SELECT altair_try_check('reservations', 'reservations_source_ck', $e$"source" IN ('telephone', 'sur_place', 'email', 'site', 'reseaux', 'google', 'thefork', 'opentable', 'digichef', 'autre')$e$)
--> statement-breakpoint
SELECT altair_try_check('supplier_offer_prices', 'supplier_offer_prices_content_unit_ck', $e$"content_unit" IN ('kg', 'g', 'L', 'cl', 'pièce', 'botte', 'carton', 'caisse', 'pack', 'colis', 'bouteille', 'fût', 'BIB', 'lot', 'heure', 'forfait')$e$)
--> statement-breakpoint
DROP FUNCTION altair_try_check(text, text, text)
--> statement-breakpoint
-- 7. E-mails, téléphones et SIRET des fiches : même forme partout, à l'écriture (déclencheur) et pour l'existant.
-- E-mail : minuscules sans espaces. Téléphone : format international +33612345678 (affiché 06 12 34 56 78) ; numéro non reconnu
-- laissé tel quel. SIRET : chiffres seuls. Les journaux et historiques (e-mails envoyés, bons de commande) ne sont pas réécrits.
CREATE OR REPLACE FUNCTION altair_norm_email(v text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE WHEN v IS NULL OR btrim(v) = '' THEN NULL ELSE lower(btrim(v)) END
$f$
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_norm_phone(v text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE s text;
BEGIN
  IF v IS NULL OR btrim(v) = '' THEN RETURN NULL; END IF;
  s := regexp_replace(v, '[[:space:].()/-]', '', 'g');
  IF s ~ '^0[1-9][0-9]{8}$' THEN RETURN '+33' || substr(s, 2); END IF;
  IF s ~ '^\+330[1-9][0-9]{8}$' THEN RETURN '+33' || substr(s, 5); END IF;
  IF s ~ '^\+[1-9][0-9]{7,14}$' THEN RETURN s; END IF;
  IF s ~ '^00[1-9][0-9]{7,14}$' THEN RETURN '+' || substr(s, 3); END IF;
  RETURN btrim(v);
END $f$
--> statement-breakpoint
CREATE OR REPLACE FUNCTION altair_norm_siret(v text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE WHEN v IS NULL OR btrim(v) = '' THEN NULL WHEN regexp_replace(v, '[[:space:].-]', '', 'g') ~ '^[0-9]{9}([0-9]{5})?$' THEN regexp_replace(v, '[[:space:].-]', '', 'g') ELSE btrim(v) END
$f$
--> statement-breakpoint
-- Déclencheur générique : arguments « type:colonne » (email, phone, siret). Seules les colonnes changées sont réécrites.
CREATE OR REPLACE FUNCTION altair_normalize_contacts() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE r jsonb := to_jsonb(NEW); chg jsonb := '{}'::jsonb; a text; k text; c text; v text; n text;
BEGIN
  FOREACH a IN ARRAY TG_ARGV LOOP
    k := split_part(a, ':', 1); c := split_part(a, ':', 2); v := r ->> c;
    IF v IS NULL THEN CONTINUE; END IF;
    n := CASE k WHEN 'email' THEN altair_norm_email(v) WHEN 'phone' THEN altair_norm_phone(v) WHEN 'siret' THEN altair_norm_siret(v) ELSE v END;
    n := coalesce(n, v);  -- une valeur vide reste telle quelle (aucune contrainte « au moins un contact » ne casse)
    IF n IS DISTINCT FROM v THEN chg := chg || jsonb_build_object(c, n); END IF;
  END LOOP;
  IF chg <> '{}'::jsonb THEN NEW := jsonb_populate_record(NEW, chg); END IF;
  RETURN NEW;
END $f$
--> statement-breakpoint
UPDATE "users" SET "email" = coalesce(altair_norm_email("email"), "email"), "notification_phone" = coalesce(altair_norm_phone("notification_phone"), "notification_phone") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "notification_phone" IS DISTINCT FROM coalesce(altair_norm_phone("notification_phone"), "notification_phone")
--> statement-breakpoint
CREATE TRIGGER "users_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "notification_phone" ON "users" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'phone:notification_phone')
--> statement-breakpoint
UPDATE "employees" SET "email" = coalesce(altair_norm_email("email"), "email"), "phone" = coalesce(altair_norm_phone("phone"), "phone"), "emergency_phone" = coalesce(altair_norm_phone("emergency_phone"), "emergency_phone") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone") OR "emergency_phone" IS DISTINCT FROM coalesce(altair_norm_phone("emergency_phone"), "emergency_phone")
--> statement-breakpoint
CREATE TRIGGER "employees_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "phone", "emergency_phone" ON "employees" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'phone:phone', 'phone:emergency_phone')
--> statement-breakpoint
UPDATE "suppliers" SET "email" = coalesce(altair_norm_email("email"), "email"), "order_email" = coalesce(altair_norm_email("order_email"), "order_email"), "phone" = coalesce(altair_norm_phone("phone"), "phone"), "siret" = coalesce(altair_norm_siret("siret"), "siret") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "order_email" IS DISTINCT FROM coalesce(altair_norm_email("order_email"), "order_email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone") OR "siret" IS DISTINCT FROM coalesce(altair_norm_siret("siret"), "siret")
--> statement-breakpoint
CREATE TRIGGER "suppliers_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "order_email", "phone", "siret" ON "suppliers" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'email:order_email', 'phone:phone', 'siret:siret')
--> statement-breakpoint
UPDATE "platform_catalog_suppliers" SET "email" = coalesce(altair_norm_email("email"), "email"), "order_email" = coalesce(altair_norm_email("order_email"), "order_email"), "phone" = coalesce(altair_norm_phone("phone"), "phone"), "siret" = coalesce(altair_norm_siret("siret"), "siret") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "order_email" IS DISTINCT FROM coalesce(altair_norm_email("order_email"), "order_email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone") OR "siret" IS DISTINCT FROM coalesce(altair_norm_siret("siret"), "siret")
--> statement-breakpoint
CREATE TRIGGER "platform_catalog_suppliers_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "order_email", "phone", "siret" ON "platform_catalog_suppliers" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'email:order_email', 'phone:phone', 'siret:siret')
--> statement-breakpoint
UPDATE "establishments" SET "contact_email" = coalesce(altair_norm_email("contact_email"), "contact_email"), "contact_phone" = coalesce(altair_norm_phone("contact_phone"), "contact_phone"), "siret" = coalesce(altair_norm_siret("siret"), "siret") WHERE "contact_email" IS DISTINCT FROM coalesce(altair_norm_email("contact_email"), "contact_email") OR "contact_phone" IS DISTINCT FROM coalesce(altair_norm_phone("contact_phone"), "contact_phone") OR "siret" IS DISTINCT FROM coalesce(altair_norm_siret("siret"), "siret")
--> statement-breakpoint
CREATE TRIGGER "establishments_normalize_contacts" BEFORE INSERT OR UPDATE OF "contact_email", "contact_phone", "siret" ON "establishments" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:contact_email', 'phone:contact_phone', 'siret:siret')
--> statement-breakpoint
UPDATE "customers" SET "email" = coalesce(altair_norm_email("email"), "email"), "phone" = coalesce(altair_norm_phone("phone"), "phone") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone")
--> statement-breakpoint
CREATE TRIGGER "customers_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "phone" ON "customers" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'phone:phone')
--> statement-breakpoint
UPDATE "candidates" SET "email" = coalesce(altair_norm_email("email"), "email"), "phone" = coalesce(altair_norm_phone("phone"), "phone") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone")
--> statement-breakpoint
CREATE TRIGGER "candidates_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "phone" ON "candidates" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'phone:phone')
--> statement-breakpoint
UPDATE "leads" SET "email" = coalesce(altair_norm_email("email"), "email"), "phone" = coalesce(altair_norm_phone("phone"), "phone") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone")
--> statement-breakpoint
CREATE TRIGGER "leads_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "phone" ON "leads" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'phone:phone')
--> statement-breakpoint
UPDATE "quotes" SET "client_email" = coalesce(altair_norm_email("client_email"), "client_email"), "client_phone" = coalesce(altair_norm_phone("client_phone"), "client_phone") WHERE "client_email" IS DISTINCT FROM coalesce(altair_norm_email("client_email"), "client_email") OR "client_phone" IS DISTINCT FROM coalesce(altair_norm_phone("client_phone"), "client_phone")
--> statement-breakpoint
CREATE TRIGGER "quotes_normalize_contacts" BEFORE INSERT OR UPDATE OF "client_email", "client_phone" ON "quotes" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:client_email', 'phone:client_phone')
--> statement-breakpoint
UPDATE "reservations" SET "email" = coalesce(altair_norm_email("email"), "email"), "phone" = coalesce(altair_norm_phone("phone"), "phone") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone")
--> statement-breakpoint
CREATE TRIGGER "reservations_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "phone" ON "reservations" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'phone:phone')
--> statement-breakpoint
UPDATE "reservation_waitlist" SET "email" = coalesce(altair_norm_email("email"), "email"), "phone" = coalesce(altair_norm_phone("phone"), "phone") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone")
--> statement-breakpoint
CREATE TRIGGER "reservation_waitlist_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "phone" ON "reservation_waitlist" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'phone:phone')
--> statement-breakpoint
UPDATE "lab_contracts" SET "contact_email" = coalesce(altair_norm_email("contact_email"), "contact_email"), "contact_phone" = coalesce(altair_norm_phone("contact_phone"), "contact_phone") WHERE "contact_email" IS DISTINCT FROM coalesce(altair_norm_email("contact_email"), "contact_email") OR "contact_phone" IS DISTINCT FROM coalesce(altair_norm_phone("contact_phone"), "contact_phone")
--> statement-breakpoint
CREATE TRIGGER "lab_contracts_normalize_contacts" BEFORE INSERT OR UPDATE OF "contact_email", "contact_phone" ON "lab_contracts" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:contact_email', 'phone:contact_phone')
--> statement-breakpoint
UPDATE "pest_control_contracts" SET "contact_email" = coalesce(altair_norm_email("contact_email"), "contact_email"), "contact_phone" = coalesce(altair_norm_phone("contact_phone"), "contact_phone") WHERE "contact_email" IS DISTINCT FROM coalesce(altair_norm_email("contact_email"), "contact_email") OR "contact_phone" IS DISTINCT FROM coalesce(altair_norm_phone("contact_phone"), "contact_phone")
--> statement-breakpoint
CREATE TRIGGER "pest_control_contracts_normalize_contacts" BEFORE INSERT OR UPDATE OF "contact_email", "contact_phone" ON "pest_control_contracts" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:contact_email', 'phone:contact_phone')
--> statement-breakpoint
UPDATE "equipment" SET "service_phone" = coalesce(altair_norm_phone("service_phone"), "service_phone") WHERE "service_phone" IS DISTINCT FROM coalesce(altair_norm_phone("service_phone"), "service_phone")
--> statement-breakpoint
CREATE TRIGGER "equipment_normalize_contacts" BEFORE INSERT OR UPDATE OF "service_phone" ON "equipment" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('phone:service_phone')
--> statement-breakpoint
UPDATE "seo_profiles" SET "email" = coalesce(altair_norm_email("email"), "email"), "phone" = coalesce(altair_norm_phone("phone"), "phone") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email") OR "phone" IS DISTINCT FROM coalesce(altair_norm_phone("phone"), "phone")
--> statement-breakpoint
CREATE TRIGGER "seo_profiles_normalize_contacts" BEFORE INSERT OR UPDATE OF "email", "phone" ON "seo_profiles" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email', 'phone:phone')
--> statement-breakpoint
UPDATE "campaign_recipients" SET "email" = coalesce(altair_norm_email("email"), "email") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email")
--> statement-breakpoint
CREATE TRIGGER "campaign_recipients_normalize_contacts" BEFORE INSERT OR UPDATE OF "email" ON "campaign_recipients" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email')
--> statement-breakpoint
UPDATE "mail_accounts" SET "email" = coalesce(altair_norm_email("email"), "email") WHERE "email" IS DISTINCT FROM coalesce(altair_norm_email("email"), "email")
--> statement-breakpoint
CREATE TRIGGER "mail_accounts_normalize_contacts" BEFORE INSERT OR UPDATE OF "email" ON "mail_accounts" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('email:email')
--> statement-breakpoint
UPDATE "mail_documents" SET "siret" = coalesce(altair_norm_siret("siret"), "siret") WHERE "siret" IS DISTINCT FROM coalesce(altair_norm_siret("siret"), "siret")
--> statement-breakpoint
CREATE TRIGGER "mail_documents_normalize_contacts" BEFORE INSERT OR UPDATE OF "siret" ON "mail_documents" FOR EACH ROW EXECUTE FUNCTION altair_normalize_contacts('siret:siret')
--> statement-breakpoint
-- 8. Index sur chaque relation (clé étrangère) qui n'en avait pas : suppressions et recherches par relation sans lecture complète.
-- Ils ne figurent pas dans schema.ts (index techniques) ; le test db-regles impose qu'aucune relation n'en manque.
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "absence_requests_created_by_fkx" ON "absence_requests" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "absence_requests_decided_by_fkx" ON "absence_requests" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_invites_created_by_fkx" ON "account_invites" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_actions_created_by_fkx" ON "ai_actions" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_actions_decided_by_fkx" ON "ai_actions" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_conversations_user_id_fkx" ON "ai_conversations" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_reco_dismissals_dismissed_by_fkx" ON "ai_reco_dismissals" (dismissed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "allergen_pages_created_by_fkx" ON "allergen_pages" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_user_id_fkx" ON "audit_log" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_approvals_approver_id_fkx" ON "automation_approvals" (approver_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_approvals_decided_by_fkx" ON "automation_approvals" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_drafts_decided_by_fkx" ON "automation_drafts" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_drafts_prepared_for_fkx" ON "automation_drafts" (prepared_for)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_pending_user_id_fkx" ON "automation_pending" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_rules_approver_id_fkx" ON "automation_rules" (approver_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_rules_created_by_fkx" ON "automation_rules" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_runs_user_id_fkx" ON "automation_runs" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_settings_paused_by_fkx" ON "automation_settings" (paused_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bank_accounts_created_by_fkx" ON "bank_accounts" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bank_imports_created_by_fkx" ON "bank_imports" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bank_rules_created_by_fkx" ON "bank_rules" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "booking_channels_updated_by_fkx" ON "booking_channels" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "business_document_versions_replaced_by_fkx" ON "business_document_versions" (replaced_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "business_documents_created_by_fkx" ON "business_documents" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "candidates_created_by_fkx" ON "candidates" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cash_counts_cancelled_by_fkx" ON "cash_counts" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cash_counts_counted_by_fkx" ON "cash_counts" (counted_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cash_plan_items_created_by_fkx" ON "cash_plan_items" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cash_withdrawals_cancelled_by_fkx" ON "cash_withdrawals" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cash_withdrawals_recorded_by_fkx" ON "cash_withdrawals" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalog_price_changes_created_by_fkx" ON "catalog_price_changes" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checklist_runs_cancelled_by_fkx" ON "checklist_runs" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checklist_runs_recorded_by_fkx" ON "checklist_runs" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checklist_templates_created_by_fkx" ON "checklist_templates" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cleaning_records_cancelled_by_fkx" ON "cleaning_records" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cleaning_records_recorded_by_fkx" ON "cleaning_records" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clock_events_created_by_fkx" ON "clock_events" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clock_events_reviewed_by_fkx" ON "clock_events" (reviewed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clock_pins_updated_by_fkx" ON "clock_pins" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clock_qr_settings_auto_apply_by_fkx" ON "clock_qr_settings" (auto_apply_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clock_qr_settings_updated_by_fkx" ON "clock_qr_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "compliance_items_verified_by_fkx" ON "compliance_items" (verified_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cooling_methods_created_by_fkx" ON "cooling_methods" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_request_photos_created_by_fkx" ON "credit_request_photos" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_requests_closed_by_fkx" ON "credit_requests" (closed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_requests_created_by_fkx" ON "credit_requests" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "delivery_note_scans_created_by_fkx" ON "delivery_note_scans" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dish_quality_checks_checked_by_fkx" ON "dish_quality_checks" (checked_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_contracts_created_by_fkx" ON "employee_contracts" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_files_uploaded_by_fkx" ON "employee_files" (uploaded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_health_coverages_created_by_fkx" ON "employee_health_coverages" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_reviews_created_by_fkx" ON "employee_reviews" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_reviews_reviewer_id_fkx" ON "employee_reviews" (reviewer_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_reviews_reviewer_signed_by_fkx" ON "employee_reviews" (reviewer_signed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_signatures_user_id_fkx" ON "employee_signatures" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_skills_assessed_by_fkx" ON "employee_skills" (assessed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_trainings_created_by_fkx" ON "employee_trainings" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_transport_allowances_created_by_fkx" ON "employee_transport_allowances" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employees_user_id_fkx" ON "employees" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employer_signatures_updated_by_fkx" ON "employer_signatures" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "equipment_created_by_fkx" ON "equipment" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "establishment_fee_rules_created_by_fkx" ON "establishment_fee_rules" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "establishment_groups_created_by_fkx" ON "establishment_groups" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "establishment_regulatory_profiles_updated_by_fkx" ON "establishment_regulatory_profiles" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "expense_entries_created_by_fkx" ON "expense_entries" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "expense_entries_deleted_by_fkx" ON "expense_entries" (deleted_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "expense_entries_double_count_decided_by_fkx" ON "expense_entries" (double_count_decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feedback_comments_user_id_fkx" ON "feedback_comments" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feedback_items_author_id_fkx" ON "feedback_items" (author_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feedback_pulses_user_id_fkx" ON "feedback_pulses" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feedback_testers_user_id_fkx" ON "feedback_testers" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feedback_votes_user_id_fkx" ON "feedback_votes" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "file_downloads_user_id_fkx" ON "file_downloads" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixed_assets_created_by_fkx" ON "fixed_assets" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "floor_rooms_created_by_fkx" ON "floor_rooms" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "forecast_events_created_by_fkx" ON "forecast_events" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "google_post_settings_enabled_by_fkx" ON "google_post_settings" (enabled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "google_post_settings_updated_by_fkx" ON "google_post_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "google_posts_approved_by_fkx" ON "google_posts" (approved_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "google_posts_created_by_fkx" ON "google_posts" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "haccp_corrective_actions_closed_by_fkx" ON "haccp_corrective_actions" (closed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "haccp_corrective_actions_created_by_fkx" ON "haccp_corrective_actions" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "haccp_day_settings_updated_by_fkx" ON "haccp_day_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "haccp_pms_profiles_updated_by_fkx" ON "haccp_pms_profiles" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "haccp_pms_profiles_validated_by_fkx" ON "haccp_pms_profiles" (validated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "haccp_sealed_exports_created_by_fkx" ON "haccp_sealed_exports" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "haccp_thermometers_created_by_fkx" ON "haccp_thermometers" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hour_bank_adjustments_created_by_fkx" ON "hour_bank_adjustments" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hygiene_rule_signatures_user_id_fkx" ON "hygiene_rule_signatures" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incidents_closed_by_fkx" ON "incidents" (closed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incidents_reported_by_fkx" ON "incidents" (reported_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_shares_created_by_fkx" ON "inspection_shares" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "integration_sync_runs_user_id_fkx" ON "integration_sync_runs" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "intercompany_flows_cancelled_by_fkx" ON "intercompany_flows" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "intercompany_flows_created_by_fkx" ON "intercompany_flows" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventories_created_by_fkx" ON "inventories" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventories_validated_by_fkx" ON "inventories" (validated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "investment_scenarios_created_by_fkx" ON "investment_scenarios" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "investment_scenarios_updated_by_fkx" ON "investment_scenarios" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invoice_label_links_created_by_fkx" ON "invoice_label_links" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_openings_created_by_fkx" ON "job_openings" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kitchen_labels_cancelled_by_fkx" ON "kitchen_labels" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kitchen_labels_printed_by_fkx" ON "kitchen_labels" (printed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_contracts_created_by_fkx" ON "lab_contracts" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_documents_added_by_fkx" ON "lab_documents" (added_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_documents_removed_by_fkx" ON "lab_documents" (removed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_visits_cancelled_by_fkx" ON "lab_visits" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_visits_recorded_by_fkx" ON "lab_visits" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_activities_created_by_fkx" ON "lead_activities" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_created_by_fkx" ON "leads" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_owner_user_id_fkx" ON "leads" (owner_user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_adjustments_created_by_fkx" ON "leave_adjustments" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_settings_updated_by_fkx" ON "leave_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "logbook_entries_author_id_fkx" ON "logbook_entries" (author_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "logbook_entries_done_by_fkx" ON "logbook_entries" (done_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "logbook_reads_user_id_fkx" ON "logbook_reads" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "loyalty_events_created_by_fkx" ON "loyalty_events" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "loyalty_programs_updated_by_fkx" ON "loyalty_programs" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_accounts_connected_by_fkx" ON "mail_accounts" (connected_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_documents_decided_by_fkx" ON "mail_documents" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_reply_drafts_decided_by_fkx" ON "mail_reply_drafts" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_reply_templates_created_by_fkx" ON "mail_reply_templates" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_interventions_cancelled_by_fkx" ON "maintenance_interventions" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_interventions_recorded_by_fkx" ON "maintenance_interventions" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_invoices_cancelled_by_fkx" ON "maintenance_invoices" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_invoices_linked_by_fkx" ON "maintenance_invoices" (linked_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_issues_reported_by_fkx" ON "maintenance_issues" (reported_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_issues_resolved_by_fkx" ON "maintenance_issues" (resolved_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_quotes_created_by_fkx" ON "maintenance_quotes" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_quotes_decided_by_fkx" ON "maintenance_quotes" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_campaigns_created_by_fkx" ON "marketing_campaigns" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_posters_created_by_fkx" ON "marketing_posters" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_posters_updated_by_fkx" ON "marketing_posters" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_assets_created_by_fkx" ON "media_assets" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monthly_budgets_updated_by_fkx" ON "monthly_budgets" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notification_deliveries_user_id_fkx" ON "notification_deliveries" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notification_preferences_user_id_fkx" ON "notification_preferences" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notification_templates_updated_by_fkx" ON "notification_templates" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_user_id_fkx" ON "notifications" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oil_checks_cancelled_by_fkx" ON "oil_checks" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oil_checks_recorded_by_fkx" ON "oil_checks" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "onboarding_items_done_by_fkx" ON "onboarding_items" (done_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partner_booking_imports_created_by_fkx" ON "partner_booking_imports" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_bonuses_created_by_fkx" ON "payroll_bonuses" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_deductions_created_by_fkx" ON "payroll_deductions" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_deductions_decided_by_fkx" ON "payroll_deductions" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_deductions_paid_by_fkx" ON "payroll_deductions" (paid_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_month_closings_sent_by_fkx" ON "payroll_month_closings" (sent_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_parameters_created_by_fkx" ON "payroll_parameters" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payslip_batches_created_by_fkx" ON "payslip_batches" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payslip_batches_distributed_by_fkx" ON "payslip_batches" (distributed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pennylane_category_mappings_updated_by_fkx" ON "pennylane_category_mappings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pennylane_category_spreads_updated_by_fkx" ON "pennylane_category_spreads" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pennylane_match_decisions_decided_by_fkx" ON "pennylane_match_decisions" (decided_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pennylane_records_pay_decision_by_fkx" ON "pennylane_records" (pay_decision_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "period_closes_closed_by_fkx" ON "period_closes" (closed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pest_control_contracts_created_by_fkx" ON "pest_control_contracts" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pest_control_documents_added_by_fkx" ON "pest_control_documents" (added_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pest_control_documents_removed_by_fkx" ON "pest_control_documents" (removed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pest_control_visits_cancelled_by_fkx" ON "pest_control_visits" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pest_control_visits_recorded_by_fkx" ON "pest_control_visits" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_absences_created_by_fkx" ON "planning_absences" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_day_budgets_updated_by_fkx" ON "planning_day_budgets" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_day_notes_updated_by_fkx" ON "planning_day_notes" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_signature_requests_sent_by_fkx" ON "planning_signature_requests" (sent_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_signatures_user_id_fkx" ON "planning_signatures" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_weeks_published_by_fkx" ON "planning_weeks" (published_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_catalog_items_updated_by_fkx" ON "platform_catalog_items" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_catalog_offers_updated_by_fkx" ON "platform_catalog_offers" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_catalog_suppliers_updated_by_fkx" ON "platform_catalog_suppliers" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_contract_trames_uploaded_by_fkx" ON "platform_contract_trames" (uploaded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_family_icons_updated_by_fkx" ON "platform_family_icons" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_offer_account_prices_updated_by_fkx" ON "platform_offer_account_prices" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_offer_assignments_created_by_fkx" ON "platform_offer_assignments" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_offer_hidden_created_by_fkx" ON "platform_offer_hidden" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_settings_updated_by_fkx" ON "platform_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_supplier_assignments_created_by_fkx" ON "platform_supplier_assignments" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_supplier_hidden_created_by_fkx" ON "platform_supplier_hidden" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posting_records_updated_by_fkx" ON "posting_records" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posting_records_validated_by_fkx" ON "posting_records" (validated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "price_requests_created_by_fkx" ON "price_requests" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "privacy_requests_created_by_fkx" ON "privacy_requests" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "privacy_requests_handled_by_fkx" ON "privacy_requests" (handled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_temperature_points_cancelled_by_fkx" ON "product_temperature_points" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_temperature_points_recorded_by_fkx" ON "product_temperature_points" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_temperatures_cancelled_by_fkx" ON "product_temperatures" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_temperatures_completed_by_fkx" ON "product_temperatures" (completed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_temperatures_recorded_by_fkx" ON "product_temperatures" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_budgets_updated_by_fkx" ON "purchase_budgets" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_carts_updated_by_fkx" ON "purchase_carts" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_control_settings_updated_by_fkx" ON "purchase_control_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_families_updated_by_fkx" ON "purchase_families" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_invoices_cancelled_by_fkx" ON "purchase_invoices" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_invoices_created_by_fkx" ON "purchase_invoices" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_items_allergens_verified_by_fkx" ON "purchase_items" (allergens_verified_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_order_groups_created_by_fkx" ON "purchase_order_groups" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_approval_requested_by_fkx" ON "purchase_orders" (approval_requested_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_approved_by_fkx" ON "purchase_orders" (approved_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_created_by_fkx" ON "purchase_orders" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_received_by_fkx" ON "purchase_orders" (received_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_rejected_by_fkx" ON "purchase_orders" (rejected_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_supplier_gaps_ack_by_fkx" ON "purchase_orders" (supplier_gaps_ack_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "push_subscriptions_user_id_fkx" ON "push_subscriptions" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quotes_created_by_fkx" ON "quotes" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reception_controls_cancelled_by_fkx" ON "reception_controls" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reception_controls_recorded_by_fkx" ON "reception_controls" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recipe_versions_created_by_fkx" ON "recipe_versions" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recipes_created_by_fkx" ON "recipes" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "register_entries_cancelled_by_fkx" ON "register_entries" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "register_entries_created_by_fkx" ON "register_entries" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_schedules_created_by_fkx" ON "report_schedules" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reputation_policies_escalate_to_fkx" ON "reputation_policies" (escalate_to)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reputation_policies_updated_by_fkx" ON "reputation_policies" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reputation_settings_updated_by_fkx" ON "reputation_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reservation_exceptions_created_by_fkx" ON "reservation_exceptions" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reservation_settings_online_by_fkx" ON "reservation_settings" (online_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reservation_waitlist_created_by_fkx" ON "reservation_waitlist" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reservations_created_by_fkx" ON "reservations" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_autopublish_enabled_by_fkx" ON "review_autopublish" (enabled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_autopublish_updated_by_fkx" ON "review_autopublish" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_platform_ratings_created_by_fkx" ON "review_platform_ratings" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_platforms_updated_by_fkx" ON "review_platforms" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_publications_requested_by_fkx" ON "review_publications" (requested_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reviews_assigned_by_fkx" ON "reviews" (assigned_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reviews_assigned_to_fkx" ON "reviews" (assigned_to)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reviews_created_by_fkx" ON "reviews" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reviews_replied_by_fkx" ON "reviews" (replied_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_challenges_created_by_fkx" ON "sales_challenges" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_families_created_by_fkx" ON "sales_families" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_family_rules_created_by_fkx" ON "sales_family_rules" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_import_batches_imported_by_fkx" ON "sales_import_batches" (imported_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_import_batches_reverted_by_fkx" ON "sales_import_batches" (reverted_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_import_profiles_created_by_fkx" ON "sales_import_profiles" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_product_recipe_history_created_by_fkx" ON "sales_product_recipe_history" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_product_recipes_created_by_fkx" ON "sales_product_recipes" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_product_recipes_updated_by_fkx" ON "sales_product_recipes" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_server_links_created_by_fkx" ON "sales_server_links" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_service_periods_created_by_fkx" ON "sales_service_periods" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sensitive_views_user_id_fkx" ON "sensitive_views" (user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "seo_listings_checked_by_fkx" ON "seo_listings" (checked_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "seo_profiles_updated_by_fkx" ON "seo_profiles" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_impersonator_user_id_fkx" ON "sessions" (impersonator_user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "set_menus_created_by_fkx" ON "set_menus" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shift_templates_created_by_fkx" ON "shift_templates" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shifts_created_by_fkx" ON "shifts" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shifts_validated_by_fkx" ON "shifts" (validated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "signature_requests_created_by_fkx" ON "signature_requests" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_posts_approved_by_fkx" ON "social_posts" (approved_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_posts_created_by_fkx" ON "social_posts" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_settings_updated_by_fkx" ON "social_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_meals_cancelled_by_fkx" ON "staff_meals" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_meals_created_by_fkx" ON "staff_meals" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_expiry_lots_closed_by_fkx" ON "stock_expiry_lots" (closed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_expiry_lots_created_by_fkx" ON "stock_expiry_lots" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_losses_cancelled_by_fkx" ON "stock_losses" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_losses_created_by_fkx" ON "stock_losses" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_rotation_settings_updated_by_fkx" ON "stock_rotation_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_transfers_cancelled_by_fkx" ON "stock_transfers" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_transfers_created_by_fkx" ON "stock_transfers" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_brands_updated_by_fkx" ON "studio_brands" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_visuals_created_by_fkx" ON "studio_visuals" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_customer_refs_updated_by_fkx" ON "supplier_customer_refs" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_offer_prices_created_by_fkx" ON "supplier_offer_prices" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_offers_created_by_fkx" ON "supplier_offers" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_offers_updated_by_fkx" ON "supplier_offers" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suppliers_created_by_fkx" ON "suppliers" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tablet_devices_created_by_fkx" ON "tablet_devices" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tablet_devices_service_user_id_fkx" ON "tablet_devices" (service_user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_completions_cancelled_by_fkx" ON "task_completions" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_completions_done_by_fkx" ON "task_completions" (done_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_definitions_assignee_user_id_fkx" ON "task_definitions" (assignee_user_id)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_definitions_created_by_fkx" ON "task_definitions" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "temperature_readings_cancelled_by_fkx" ON "temperature_readings" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "temperature_readings_recorded_by_fkx" ON "temperature_readings" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "temperature_sensors_created_by_fkx" ON "temperature_sensors" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "thermometer_checks_cancelled_by_fkx" ON "thermometer_checks" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "thermometer_checks_recorded_by_fkx" ON "thermometer_checks" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trace_label_photos_added_by_fkx" ON "trace_label_photos" (added_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trace_label_photos_removed_by_fkx" ON "trace_label_photos" (removed_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trace_labels_cancelled_by_fkx" ON "trace_labels" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trace_labels_recorded_by_fkx" ON "trace_labels" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "treasury_settings_updated_by_fkx" ON "treasury_settings" (updated_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "waiter_closings_cancelled_by_fkx" ON "waiter_closings" (cancelled_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "waiter_closings_recorded_by_fkx" ON "waiter_closings" (recorded_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_sends_created_by_fkx" ON "whatsapp_sends" (created_by)
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_settings_updated_by_fkx" ON "whatsapp_settings" (updated_by)
