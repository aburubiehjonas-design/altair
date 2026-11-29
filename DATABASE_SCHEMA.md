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
| sales_import_batches | Lot d'import, empreinte, totaux, auteur | (établissement, SHA-256) unique |
| sales_entries | Ventes importées | (établissement, hash ligne) unique ; TTC = HT + TVA ; **UPDATE interdit** (trigger) |
| expense_entries | Charges de gestion, suppression logique avec motif | début ≤ fin ; TTC = HT + TVA ; montants/période/catégorie **non modifiables** (trigger) |
| integration_connections | État des connecteurs (aucun secret) | (org, fournisseur, établissement) unique |
| audit_log | Journal | **UPDATE/DELETE interdits** (trigger) |
| studio_brands | Charte graphique du Studio par établissement (couleurs, police, logo) | couleurs #rrggbb, police connue, logo JPEG/PNG/WebP |
| studio_visuals | Visuels du Studio (modèle, format, contenu, légende, photo) | modèle et format connus ; photo JPEG/PNG/WebP |
| payroll_parameters | Paramètres de masse salariale par établissement, versionnés (v0.82, migration 0063) : date d'effet, coefficient de charges patronales en % du brut (saisi, à valider par l'expert-comptable, aucune valeur par défaut), seuil d'alerte masse salariale / CA, origine du taux, auteur | (établissement, date d'effet) unique ; pourcentages vides ou entre 0 et 100 ; effacé avec l'établissement |
