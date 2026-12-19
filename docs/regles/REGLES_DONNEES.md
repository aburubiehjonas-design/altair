# Règles de données (audit d'architecture, lot 4, v0.624)

Ce document fixe les règles de la base et liste ce que le lot 4 a **laissé en place volontairement** (aucune suppression sans accord écrit de Jonas).

## 1. Clés « même restaurant » (ARC-02, migration 0270)

Une ligne qui cite un salarié, un fournisseur, un produit, une fiche technique, un équipement, un bon de commande, une facture d'achat ou une société doit appartenir à la **même organisation** que la ligne citée. La base l'impose désormais par une clé composée :

```sql
FOREIGN KEY (organization_id, <colonne>) REFERENCES <parent>(organization_id, id)
```

- Liste exacte (96 clés) : `src/lib/db/org-keys.ts`, nommées `<table>_<colonne>_org_fk`.
- La clé simple d'origine reste (elle porte `ON DELETE CASCADE / SET NULL / RESTRICT`). La clé composée ne fait que refuser le mélange : `CASCADE` si la clé simple cascade, sinon `NO ACTION`.
- Migration auto-adaptative : posée `NOT VALID` puis validée ; si une ligne existante mélange deux organisations, la clé n'est pas posée (message NOTICE dans le journal de migration) et rien n'est modifié ni supprimé.
- Pas encore couverts : `establishment_id` (162 relations ; les groupes lisent plusieurs organisations, à traiter dans un lot dédié), `company_holdings` et `intercompany_flows` (une participation peut viser une société d'un autre client).
- Test : `tests/integration/cles-meme-restaurant.test.ts`.

## 2. Supprimer un salarié (ARC-18)

`deleteEmployee` refuse si le salarié a un shift dans une semaine **publiée**, une prime ou retenue de paie, un ajustement de compteur (congés, heures) ou une signature de planning, en plus des blocages déjà en place. Une fiche créée par erreur (shifts seulement en brouillon) reste supprimable. Pour un salarié parti : « Fin de contrat ». Test : `tests/integration/suppression-salarie-arc18.test.ts`.

## 3. Précision des nombres (ARC-17)

| Nature | Type | Exemple dans la base |
|---|---|---|
| Montant en euros (règle par défaut) | `numeric(19,4)` (127 colonnes) | `purchase_invoice_lines.line_ht` |
| Montant saisi au centime | `numeric(19,2)` accepté | `waiter_closings.cb` |
| Prix unitaire | `numeric(19,6)` | `purchase_invoice_lines.unit_price_ht` |
| Quantité, poids, volume | `numeric(19,4)` ou `numeric(19,6)` | `purchase_invoice_lines.quantity` |
| Taux, pourcentage | `numeric(6,4)` ou `numeric(5,2)` selon l'unité (0,2 ou 20) | `purchase_invoice_lines.vat_rate` |
| Jours ou heures de compteur | `numeric(8,2)` accepté | `leave_adjustments.amount` (jours de congé, pas des euros) |

- Jamais `real`, `double precision`, `money` ; côté code, `Money` / `toDecimal` (`src/lib/finance`).
- On **élargit** la précision sans changer l'échelle (pas de réécriture, pas d'arrondi) ; réduire une échelle exige une migration en deux temps.
- v0.624 : `waiter_closings.groupe, cb, especes, autre` passent de `numeric(12,2)` à `numeric(19,2)`.

## 4. Conventions de colonnes (ARC-16)

- `created_at` : toutes les tables métier de l'organisation sans `created_at` ont déjà un autre horodatage (`signed_at`, `recorded_at`…), sauf deux compteurs journaliers (`booking_button_clicks`, `review_qr_scans`) dont la ligne est la journée (`day`). Aucune colonne ajoutée.
- Colonnes d'état en texte : CHECK posés en v0.624 sur `pennylane_records.payment_status` et `feedback_comments.from_status / to_status` (valeurs relevées dans le code). Laissés sans CHECK car la liste ne se lit pas avec certitude dans le code (valeurs venues d'API externes ou ajoutées au fil des versions) : `auth_throttle.kind` (contient aussi `booking`, `booking_cancel`), `recipe_lines.unit`, `sales_import_batches.source`, `signature_requests.kind`, `notifications.kind` et les autres colonnes listées par l'audit. À poser une par une avec `altair_try_check` (modèle : migrations 0238 et 0270).

## 5. Laissé en place, à supprimer seulement après accord (ARC-28, ARC-15)

### Index redondants (ARC-28)

Couverts par un index unique qui commence par les mêmes colonnes (64 Ko en tout sur la base de démonstration) :

| Index | Couvert par |
|---|---|
| `purchase_items_org_idx` | `purchase_items_org_id_uq` (v0.624) |
| `suppliers_org_idx` | `suppliers_org_id_uq` (v0.624) |
| `recipes_org_idx` | `recipes_org_id_uq` (v0.624) |
| `companies_org_idx` | `companies_org_id_uq` (v0.624) |
| `purchase_order_lines_order_idx` | `purchase_order_lines_item_uq` |

SQL prêt, **non appliqué** (à mettre dans une migration avec la ligne `-- deux-temps:` et à retirer de `schema.ts`) :

```sql
DROP INDEX IF EXISTS "purchase_items_org_idx";
DROP INDEX IF EXISTS "suppliers_org_idx";
DROP INDEX IF EXISTS "recipes_org_idx";
DROP INDEX IF EXISTS "companies_org_idx";
DROP INDEX IF EXISTS "purchase_order_lines_order_idx";
```

### Table obsolète `supplier_order_reminders` (ARC-15)

0 référence dans le code depuis le retrait des relances (AC-13, K-592). Avant suppression : sauvegarde, export des lignes de production (`COPY supplier_order_reminders TO …`), puis migration `DROP TABLE` en deux temps (retrait de `schema.ts` dans une version, DROP dans la suivante) et test de reconstruction.

## 6. Lignes en JSON (ARC-19)

`quotes.lines`, `set_menus.lines / courses`, `purchase_carts.lines`, `express_counts.lines`, `kitchen_labels.ingredients` restent en JSON. Règle : un **instantané figé** (étiquette imprimée, comptage clos) reste en JSON ; une liste encore **modifiable** qui cite des produits (devis, menus) passera en table de lignes avec clé vers le produit, dans un lot dédié et avec reprise des données.

## 7. Historique des migrations (ARC-20)

`drizzle/meta` garde tous ses instantanés (rien retiré). Piste : une ligne de base (baseline) figée pour les bases neuves, les migrations historiques restant pour la production ; ne garder que le dernier instantané. À décider avec Jonas (change la façon de créer une base de test).

## 8. Fichiers hors de la base (ARC-01) : prêt mais éteint

`src/lib/storage/file-store.ts` : mode `base` par défaut (les fichiers restent dans PostgreSQL, rien ne change). Mode `s3` seulement si :

```
ALTAIR_FILE_STORAGE=s3
ALTAIR_FILE_S3_ENDPOINT=https://…      # https obligatoire
ALTAIR_FILE_S3_REGION=auto             # facultatif
ALTAIR_FILE_S3_BUCKET=…
ALTAIR_FILE_S3_ACCESS_KEY=…            # dans .env.local uniquement
ALTAIR_FILE_S3_SECRET_KEY=…            # dans .env.local uniquement
```

Aucun écran ni service ne l'appelle encore ; aucune donnée déplacée. Prochaines étapes (après choix du fournisseur par Jonas) : table de métadonnées `files`, chiffrement, puis déplacement table par table en commençant par les photos d'étiquettes et de pointage. Tests : `tests/unit/file-store.test.ts` (signature vérifiée sur le vecteur officiel AWS, faux S3).
