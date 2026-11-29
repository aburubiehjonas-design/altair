# Schéma de base de données (v0.1)

Source de vérité : `src/lib/db/schema.ts` ; migrations SQL : `drizzle/`.

```
organizations 1─┬─n memberships n─1 users 1─n sessions
                ├─n companies 1─n establishments ─┬─n sales_import_batches 1─n sales_entries
                │      └─ company_holdings (parent → enfant, %)        └─n expense_entries
                ├─n integration_connections
                └─n audit_log (ajout seul)
memberships 1─n membership_establishments n─1 establishments   (périmètre restreint)
```

| Table | Rôle | Contraintes notables |
|---|---|---|
| organizations | Tenant SaaS ; `is_demo` isole la démonstration | slug unique |
| users | Comptes ; hash argon2id, compteur d'échecs, verrouillage | e-mail unique insensible à la casse |
| sessions | Id = SHA-256 du jeton ; organisation active | expiration |
| memberships | Rôle par organisation ; `all_establishments` | (user, org) unique |
| companies | Personne morale, SIREN, holding | SIREN 9 chiffres |
| company_holdings | Participations | 0 < % ≤ 100, pas d'autodétention, paire unique |
| establishments | Restaurant/brasserie/café/bar | société du même tenant (contrôle applicatif) |
| sales_import_batches | Lot d'import, empreinte, totaux, auteur ; `source` `csv_altair_v1` ou `csv_altair_v2`, `payment_count` (v0.83, défaut 0) | (établissement, SHA-256) unique |
| sales_entries | Ventes importées. Depuis v0.83 (migration 0064, colonnes ajoutées sans réécrire les lignes) : `format_version` (1 par défaut, 2 pour le v2), `line_ref`, `sold_time` (time), `service`, `product`, `quantity` numeric(12,3), `server_name`, `table_label`, `channel`, `discount_ttc`, `comp_ttc` ; NULL = non fourni | (établissement, hash ligne) unique ; TTC = HT + TVA ; `format_version` ∈ {1,2} ; canal ∈ {sur_place, emporter, livraison, click_collect, autre} ; remise et offert ≥ 0 ; quantité ≠ 0 ; index (établissement, date, ticket) ; **UPDATE interdit** (trigger) |
| sales_payments | Lignes de paiement d'un ticket (format v2, v0.83) : date, ticket, mode, montant TTC, lot, empreinte ; hors chiffre d'affaires | (établissement, hash) unique ; **UPDATE interdit** (trigger `sales_payments_immutable`) ; supprimées avec l'annulation du lot ou l'établissement |
| sales_families | Familles de reporting de l'organisation (v0.83) : nom, ordre, archivage | (organisation, lower(nom)) unique |
| sales_family_rules | Correspondance catégorie ou produit → famille ; clé normalisée (sans accents, casse et espaces repliés) et libellé d'origine | (organisation, type, clé) unique ; type ∈ {category, product} ; supprimées avec la famille |
| sales_service_periods | Horaires de service par établissement (v0.83) : nom, début, fin « HH:MM » (peut passer minuit) | (établissement, lower(nom)) unique ; format HH:MM, début ≠ fin ; chevauchement refusé par le service ; effacées avec l'établissement |
| sales_product_recipes | Correspondance produit vendu → fiche technique (v0.84, migration 0065, ADR-088) : clé normalisée du libellé (`match_key`, comme `sales_family_rules`), libellé d'origine, `recipe_id` (NULL = « hors stock »), `portions_per_sale` (numeric 10,4), auteur et dernier modificateur ; appliquée à la lecture | (organisation, clé) unique ; `recipe_id` NULL ⇔ `portions_per_sale` NULL, sinon > 0 ; fiche en `ON DELETE RESTRICT` |
| item_stock_settings (v0.84) | Colonne `overstock_days` ajoutée : seuil de surstock propre au produit, en jours de couverture (NULL = réglage de l'établissement) | `item_stock_settings_ck` étendu : NULL ou 1 à 365 |
| stock_rotation_settings | Réglages de rotation par établissement (v0.84, FIN-STOCK-007) : `overstock_days` (NULL = aucune alerte de surstock), `lookback_days` (fenêtre de consommation, 28 par défaut) | établissement unique ; `overstock_days` NULL ou 1 à 365 ; `lookback_days` 7 à 365 |
| expense_entries | Charges de gestion, suppression logique avec motif | début ≤ fin ; TTC = HT + TVA ; montants/période/catégorie **non modifiables** (trigger) |
| integration_connections | État des connecteurs (aucun secret) | (org, fournisseur, établissement) unique |
| audit_log | Journal | **UPDATE/DELETE interdits** (trigger) |
| studio_brands | Charte graphique du Studio par établissement (couleurs, police, logo) | couleurs #rrggbb, police connue, logo JPEG/PNG/WebP |
| studio_visuals | Visuels du Studio (modèle, format, contenu, légende, photo) | modèle et format connus ; photo JPEG/PNG/WebP |
| payroll_parameters | Paramètres de masse salariale par établissement, versionnés (v0.82, migration 0063) : date d'effet, coefficient de charges patronales en % du brut (saisi, à valider par l'expert-comptable, aucune valeur par défaut), seuil d'alerte masse salariale / CA, origine du taux, auteur | (établissement, date d'effet) unique ; pourcentages vides ou entre 0 et 100 ; effacé avec l'établissement |
