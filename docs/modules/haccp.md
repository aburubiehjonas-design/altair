# HACCP & PMS

Relevés de températures, nettoyage, étiquettes et traçabilité, réceptions, refroidissement, huiles, nuisibles, laboratoire, plan de maîtrise sanitaire, accès du contrôleur.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/haccp`, `/haccp/actions-correctives`, `/haccp/allergenes`, `/haccp/appareils`, `/haccp/checklists`, `/haccp/checklists/[id]`, `/haccp/checklists/modeles`, `/haccp/checklists/resultats/[id]`, `/haccp/controleur`, `/haccp/decongelation`, `/haccp/dossier`, `/haccp/equipements`, `/haccp/etiquettes`, `/haccp/etiquettes/conservation`, `/haccp/heures`, `/haccp/historique`, `/haccp/huiles`, `/haccp/laboratoire`, `/haccp/nettoyage`, `/haccp/nettoyage/plan`, `/haccp/nuisibles`, `/haccp/parametres`, `/haccp/personnel`, `/haccp/pms`, `/haccp/qualite`, `/haccp/rappels`, `/haccp/receptions`, `/haccp/receptions/[id]`, `/haccp/receptions/nouvelle`, `/haccp/refroidissement`, `/haccp/refroidissement/[id]`, `/haccp/refroidissement/methodes`, `/haccp/registres`, `/haccp/releves`, `/haccp/sondes`, `/haccp/suivi`, `/haccp/temperatures`, `/haccp/temperatures-produit`, `/haccp/thermometres`, `/haccp/tracabilite`, `/haccp/tracabilite/lot`, `/haccp/visite-blanche`

## Services

`src/lib/services/haccp/allergen-matrix.ts`, `src/lib/services/haccp/haccp-a-traiter.ts`, `src/lib/services/haccp/haccp-access.ts`, `src/lib/services/haccp/haccp-activite.ts`, `src/lib/services/haccp/haccp-commun.ts`, `src/lib/services/haccp/haccp-conges-oublies.ts`, `src/lib/services/haccp/haccp-materiel.ts`, `src/lib/services/haccp/haccp-temperatures.ts`, `src/lib/services/haccp/haccp-livraisons.ts`, `src/lib/services/haccp/haccp-livraisons-lecture.ts`, `src/lib/services/haccp/haccp-cooling.ts`, `src/lib/services/haccp/haccp-corrective.ts`, `src/lib/services/haccp/haccp-corrective-auto.ts`, `src/lib/services/haccp/haccp-corrective-commun.ts`, `src/lib/services/haccp/haccp-corrective-rappels.ts`, `src/lib/services/haccp/haccp-jours-ouverts.ts`, `src/lib/services/haccp/haccp-daily.ts`, `src/lib/services/haccp/haccp-dossier.ts`, `src/lib/services/haccp/haccp-history.ts`, `src/lib/services/haccp/haccp-inspector-share.ts`, `src/lib/services/haccp/haccp-lot-search.ts`, `src/lib/services/haccp/haccp-now.ts`, `src/lib/services/haccp/haccp-opened.ts`, `src/lib/services/haccp/haccp-pannes-sonde.ts`, `src/lib/services/haccp/haccp-personnel.ts`, `src/lib/services/haccp/haccp-pms.ts`, `src/lib/services/haccp/haccp-routines.ts`, `src/lib/services/haccp/haccp-routines-commun.ts`, `src/lib/services/haccp/haccp-nettoyage-plan.ts`, `src/lib/services/haccp/haccp-nettoyage-releves.ts`, `src/lib/services/haccp/haccp-listes-controle.ts`, `src/lib/services/haccp/haccp-huiles.ts`, `src/lib/services/haccp/haccp-homonymes.ts`, `src/lib/services/haccp/haccp-seal.ts`, `src/lib/services/haccp/haccp-sensors.ts`, `src/lib/services/haccp/haccp-sorties.ts`, `src/lib/services/haccp/haccp-starter.ts`, `src/lib/services/haccp/haccp-thermometers.ts`, `src/lib/services/haccp/haccp-trace.ts`, `src/lib/services/haccp/haccp-visite-blanche.ts`, `src/lib/services/haccp/haccp-weekly.ts`, `src/lib/services/haccp/haccp.ts`, `src/lib/services/haccp/incidents.ts`, `src/lib/services/haccp/kitchen-labels.ts`, `src/lib/services/haccp/lab-sampling.ts`, `src/lib/services/haccp/pest-control.ts`, `src/lib/services/haccp/photo-proof.ts`, `src/lib/services/haccp/product-recalls.ts`, `src/lib/services/haccp/reception-haccp.ts`, `src/lib/services/haccp/staff-meals.ts`, `src/lib/services/haccp/stock-expiry-auto.ts`, `src/lib/services/haccp/stock-expiry.ts`

## Tables

Écrites : `checklist_run_photos`, `checklist_runs`, `checklist_templates`, `cleaning_record_photos`, `cleaning_records`, `cleaning_tasks`, `cleaning_zones`, `employee_files`, `employee_trainings`, `equipment`, `haccp_corrective_actions`, `hygiene_rule_signatures`, `incidents`, `kitchen_labels`, `oil_checks`, `product_temperatures`, `purchase_items`, `reception_control_lines`, `reception_control_photos`, `reception_controls`, `recipes`, `staff_meals`, `stock_expiry_lots`, `tablet_devices`, `temperature_readings`, `temperature_sensors`, `trace_label_photos`, `trace_labels`, `users`.

Lues : `allergen_pages`, `companies`, `context_sources`, `cooling_methods`, `employees`, `establishment_regulatory_profiles`, `establishments`, `haccp_day_settings`, `haccp_late_alerts`, `haccp_pms_profiles`, `haccp_sealed_exports`, `haccp_thermometers`, `inspection_shares`, `lab_contracts`, `lab_documents`, `lab_visits`, `maintenance_interventions`, `maintenance_invoices`, `maintenance_issues`, `notification_preferences`, `notifications`, `organizations`, `payroll_parameters`, `pest_control_contracts`, `pest_control_documents`, `pest_control_visits`, `product_recalls`, `product_temperature_points`, `purchase_order_lines`, `purchase_orders` et 4 autres.

## Règles

- Un relevé ne s'efface jamais : il s'annule avec un motif (déclencheurs d'annulation seule et d'interdiction de suppression).
- Le dossier pour le contrôleur est exporté et scellé (`haccp_sealed_exports`).
- Une tablette appairée ouvre directement le HACCP de son établissement, sans code ni choix de salarié.
- Les photos sont encore stockées dans la base (ARC-01).

## Tests

62 fichiers de test importent ce module, dont : `tests/integration/haccp-auto.test.ts`, `tests/integration/haccp-controleur.test.ts`, `tests/integration/haccp-cooling.test.ts`, `tests/integration/haccp-label-read.test.ts`, `tests/integration/haccp-now.test.ts`, `tests/integration/haccp-offline-routines.test.ts`, `tests/integration/haccp-offline.test.ts`, `tests/integration/haccp-personnel.test.ts`, `tests/integration/haccp-pms.test.ts`, `tests/integration/haccp-registers-immutable.test.ts`, `tests/integration/haccp-routines.test.ts`, `tests/integration/haccp-starter.test.ts`, `tests/integration/haccp-tablet.test.ts`, `tests/integration/haccp-thermometres-decongelation.test.ts`, `tests/integration/haccp-trace-photos-6-mois.test.ts` et 47 autres.
