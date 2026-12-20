# Registre de conformité (référentiel des obligations)

Source applicative : table `regulatory_obligations` (référentiel global de la plateforme, ADR-092), alimentée par la migration `drizzle/0067_conformite.sql`. Version de documentation : **v0.86**. Catalogué le **29/11/2026**.

## Règles

- ALTAIR n'invente aucune obligation, aucun délai, aucun seuil ni aucune sanction. Aucune ligne ci-dessous n'en porte.
- **Aucune URL officielle et aucune date de vérification** ne sont renseignées : aucune n'était documentée dans le dépôt et ce lot n'a fait aucune recherche sur le web (K-126). L'écran affiche « URL à documenter » et « Non vérifiée sur la source officielle ».
- **Statut de validation de toutes les lignes : « non validée » (à valider par un professionnel)**. Validateur, qualité, date de validation : aucun. **Toutes les lignes sont inactives** : aucune n'est présentée comme une exigence.
- « Documentée » signifie seulement qu'une référence de texte est **citée dans le code ou les écrans d'ALTAIR** (colonne « Origine ») ; elle n'a pas été relue sur la source officielle.
- « Source à documenter » : intitulé repris du cahier des charges (`ALTAIR_MASTER_PLAN.md`, §15), sans texte de référence.
- L'applicabilité est une **condition proposée, à confirmer** (profil réglementaire saisi par l'établissement) ; aucune condition d'effectif n'est saisie.
- Activer une ligne exige, en base (CHECK) : validation par un professionnel (nom, qualité, date), source documentée, URL officielle et date de vérification. Seul un super-administrateur peut valider ou activer (`validateObligation`, `setObligationActive`, audit sans organisation). Toute validation future doit être reportée ici (date, validateur, URL).

## Références reprises du dépôt (8)

| Code | Domaine | Intitulé | Source (référence citée) | Origine dans le dépôt | URL officielle | Vérifiée le | Validation | Active | Applicabilité proposée |
|---|---|---|---|---|---|---|---|---|---|
| CONSO-ALLERGENES | consommateurs | Information sur les allergènes | Règlement (UE) n° 1169/2011, annexe II (liste des 14 allergènes) | src/lib/recipes/allergens.ts l.2 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| HYG-HUILES-FRITURE | hygiene | Contrôle des huiles de friture | Décret n° 2008-184 | src/lib/haccp/rules.ts l.115 ; src/app/(app)/haccp/huiles/page.tsx l.28 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["fryer"]} |
| HYG-TEMP-CONSERVATION | hygiene | Températures de conservation des denrées | Arrêté du 21 décembre 2009 | src/lib/haccp/rules.ts l.4 ; src/app/(app)/haccp/equipements/page.tsx l.67 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| HYG-TEMP-PRODUITS | hygiene | Refroidissement rapide et remise en température | Arrêté du 21 décembre 2009, annexe IV | src/lib/haccp/rules.ts l.175 ; src/app/(app)/haccp/temperatures-produit/page.tsx l.37 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| HYG-TRACABILITE | hygiene | Traçabilité des denrées | Règlement (CE) n° 178/2002, art. 18 | src/app/(app)/haccp/tracabilite/page.tsx l.33 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| SOC-CERTIFICAT-TRAVAIL | social | Certificat de travail remis à la fin du contrat | Code du travail, art. L. 1234-19 et D. 1234-6 | src/lib/team/documents.ts l.193 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["employees"]} |
| SOC-DUREE-MAX-HCR | social | Durée maximale hebdomadaire (convention HCR) | Convention HCR (IDCC 1979), avenant n° 2 du 5 février 2007, art. 21 | src/lib/team/planning.ts l.4 | à documenter | non vérifiée | à valider par un professionnel | non | {"idcc": ["1979"], "requires": ["employees"]} |
| SOC-REGISTRE-PERSONNEL | social | Registre unique du personnel | Code du travail, art. L. 1221-13 et D. 1221-23 | src/lib/services/team/team.ts, commentaire de personnelRegister() ; src/app/(app)/equipe/registre/route.ts, commentaire de GET() ; ALTAIR_MASTER_PLAN.md §15.3 l.718 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["employees"]} |

## Entrées « source à documenter » (24)

| Code | Domaine | Intitulé | Source | Origine (cahier des charges) | URL officielle | Vérifiée le | Validation | Active | Applicabilité proposée |
|---|---|---|---|---|---|---|---|---|---|
| AFF-INTERDICTION-FUMER | affichage | Interdiction de fumer | à documenter | ALTAIR_MASTER_PLAN.md §15.10 l.1000 et l.1014 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| AFF-LICENCE | affichage | Affichage de la licence de débit de boissons | à documenter | ALTAIR_MASTER_PLAN.md §15.10 l.1017 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["alcohol_licence"]} |
| AFF-SALARIES | affichage | Informations à destination des salariés | à documenter | ALTAIR_MASTER_PLAN.md §15.10 l.995 à l.1009 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["employees"]} |
| CONSO-EAU | consommateurs | Information sur l'eau potable gratuite | à documenter | ALTAIR_MASTER_PLAN.md §15.7 l.916 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| CONSO-ORIGINE-VIANDES | consommateurs | Origine des viandes | à documenter | ALTAIR_MASTER_PLAN.md §15.7 l.918 ; ALTAIR_PROGRESS.md (15.6 / 15.7) | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| CONSO-PRIX | consommateurs | Affichage des prix | à documenter | ALTAIR_MASTER_PLAN.md §15.7 l.913 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| RGPD-VIDEOSURVEILLANCE | donnees_personnelles | Vidéosurveillance | à documenter | ALTAIR_MASTER_PLAN.md §15.10 l.1024 ; §15.13 l.1098 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["cameras"]} |
| ENV-BIODECHETS | environnement | Tri et collecte des biodéchets et huiles usagées | à documenter | ALTAIR_MASTER_PLAN.md §15.11 l.1047 et l.1048 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| FIS-CFE | fiscal | Cotisation foncière des entreprises (CFE) | à documenter | ALTAIR_MASTER_PLAN.md §15.5 l.807 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| FIS-JUSTIFICATIFS-CAISSE | fiscal | Justificatifs du logiciel de caisse | à documenter | ALTAIR_MASTER_PLAN.md §15.5 l.850 ; ALTAIR_PROGRESS.md (15.5 Fiscal) | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| HYG-DECLARATION-DENREES-ANIMALES | hygiene | Déclaration de manipulation de denrées animales | à documenter | ALTAIR_MASTER_PLAN.md §15.6 l.864 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| HYG-FORMATION | hygiene | Formation en hygiène alimentaire | à documenter | ALTAIR_MASTER_PLAN.md §15.6 l.866 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| HYG-PMS | hygiene | Plan de maîtrise sanitaire | à documenter | ALTAIR_MASTER_PLAN.md §15.6 l.862 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| LIC-DEBIT-BOISSONS | licences | Licence de débit de boissons et permis d'exploitation | à documenter | ALTAIR_MASTER_PLAN.md §15.8 l.938 à l.943 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["alcohol_licence"]} |
| LIC-MUSIQUE | licences | Diffusion de musique (SACEM / SPRE) | à documenter | ALTAIR_MASTER_PLAN.md §15.8 l.956 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["music"]} |
| LIC-TERRASSE | licences | Autorisation de terrasse / occupation du domaine public | à documenter | ALTAIR_MASTER_PLAN.md §15.8 l.946 et l.947 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["terrace"]} |
| SEC-ACCESSIBILITE | securite | Registre public d'accessibilité | à documenter | ALTAIR_MASTER_PLAN.md §15.9 l.966 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| SEC-REGISTRE-ERP | securite | Registre de sécurité ERP | à documenter | ALTAIR_MASTER_PLAN.md §15.9 l.965 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["erp_known"]} |
| SEC-VERIFICATIONS | securite | Vérifications périodiques (extincteurs, électricité, gaz, alarmes) | à documenter | ALTAIR_MASTER_PLAN.md §15.9 l.974 à l.977 | à documenter | non vérifiée | à valider par un professionnel | non | à documenter |
| SOC-AUTORISATION-TRAVAIL | social | Autorisation de travail des salariés concernés | à documenter | ALTAIR_MASTER_PLAN.md §15.3 l.740 et l.754 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["foreign_workers"]} ; contrôle RH `work_permit` |
| SOC-DPAE | social | Déclaration préalable à l'embauche (DPAE) | à documenter | ALTAIR_MASTER_PLAN.md §15.3 l.719 et l.753 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["employees"]} ; contrôle RH `dpae` |
| SOC-DUERP | social | Document unique d'évaluation des risques (DUERP) | à documenter | ALTAIR_MASTER_PLAN.md §15.4 l.771 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["employees"]} |
| SOC-MINEURS | social | Emploi de salariés mineurs | à documenter | ALTAIR_MASTER_PLAN.md §15.4 l.770 | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["minors"]} |
| SOC-VISITE-INFO-PREVENTION | social | Suivi médical (visite d'information et de prévention) | à documenter | ALTAIR_MASTER_PLAN.md §15.4 l.774 ; src/lib/db/schema/rh.ts (employees.medical_visit_date) | à documenter | non vérifiée | à valider par un professionnel | non | {"requires": ["employees"]} ; contrôle RH `medical_visit` |

## Historique

| Date | Événement |
|---|---|
| 29/11/2026 | Catalogue initial (v0.86, lot 11) : 32 lignes, 8 références reprises du dépôt, 24 « source à documenter » ; aucune validée, aucune active, aucune URL ni date de vérification. |
| 30/11/2026 | Lot 12 (documentation v0.87) : aucune obligation ajoutée ni modifiée. Les modèles RGPD de `/conformite/rgpd` (registre des traitements, mentions clients et salariés) sont des brouillons « à valider par un professionnel » sans base légale, durée de conservation ni délai de réponse (K-131, K-132) ; ils ne valident pas la ligne RGPD-VIDEOSURVEILLANCE. |
