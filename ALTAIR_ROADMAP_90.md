# ALTAIR — Feuille de route « 90/100 »

> Registre permanent de la mission de correction lancée par Jonas le 2 décembre 2026, après l'audit intégral
> (`AUDIT_ALTAIR.md`). Ce fichier est le **point de reprise** : une nouvelle conversation doit pouvoir continuer
> à partir d'ici sans autre contexte.

| Repère | Valeur |
|---|---|
| Version auditée | 0.177.0 (commit `c4f630a`, 1er décembre 2026) |
| Version actuelle | 0.177.0 (aucune correction déployée) |
| Note initiale | **54/100** (méthode : moyenne simple des 25 domaines de `AUDIT_ALTAIR.md` §2) |
| Note actuelle | 54/100 (inchangée tant qu'une correction n'est pas prouvée) |
| Objectif | **90/100 minimum**, aucun P0 ouvert, aucun domaine essentiel sous 90, même méthode de notation |
| Anomalies initiales | 109 : 7 P0, 32 P1, 49 P2, 21 P3 (après reclassements ci-dessous) |

## Règles de la mission

- **Priorité au restaurant pilote** de Jonas ; architecture conservée pour le multi-établissements. Les travaux
  purement commerciaux sont reportés (voir « Reportés »).
- **Méthode par anomalie** : cause réelle → reproduction (test qui échoue) → impacts → correction → tests de
  non-régression → exécution → vérification du comportement → documentation → mise à jour de ce registre → preuve.
- **Statuts** : ⏳ Ouvert · 🔧 En cours · ✅ Corrigé et prouvé · 🚀 Déployé · 🧾 Justifié (dépend d'un tiers,
  d'une validation juridique ou d'une décision de Jonas) · ⛔ Bloqué.
- **Aucune modification destructive** de données ; migrations additives uniquement.
- **Déploiement** : chaque fusion sur `main` déclenche aujourd'hui un déploiement automatique
  (`.github/workflows`, job `deploy`). Pendant la mission, **rien n'est fusionné sans l'accord de Jonas**, lot par lot,
  avec sauvegarde préalable et retour arrière (image précédente conservée, contrôle de rendu avant bascule).
- **Confidentialité** : le dépôt est public. Les détails des failles non corrigées restent dans les fichiers privés du
  projet (`altair-audit/securite.md`). Les messages de commit restent neutres.
- **Notation** : la méthode initiale ne change pas. Ce qui n'est pas testé, les intégrations non vérifiées et les
  validations juridiques manquantes restent signalés et plafonnent la note du domaine concerné.

## Reclassements décidés

| ID | Avant | Après | Motif |
|---|---|---|---|
| FIN-004 | P1 | **P0** | Demande de Jonas (2 décembre) : l'historique ne doit jamais changer silencieusement |
| SEC-002 | P1 | **P0** | Exploitation triviale depuis une tablette en libre accès (synthèse de l'audit) |
| MET-001 | P0 | **P1** | Contournable en tapant l'adresse (synthèse de l'audit) |

## Ordre de traitement (lots)

| Lot | Thème | Pourquoi à ce rang | État |
|---|---|---|---|
| 1 | Sécurité applicative (authentification, 2FA, tablettes, sorties de salariés, données sensibles) | Failles exploitables en production | ✅ (en cours de mise en ligne) |
| 2 | Allergènes et HACCP (alertes de température, aucune saisie perdue) | Sécurité des clients et preuves sanitaires | ✅ (en cours de mise en ligne) |
| 3 | Fiabilité financière (rapprochement Pennylane, périodicités, prime cost, shifts validés, cohérence groupe) | Chiffres faux sans signal | ✅ (branche, non déployé) |
| 4 | Clôture des périodes, instantanés, historisation (dates d'effet, motifs, impact), SMIC daté | Le passé ne doit plus changer silencieusement | ✅ branche |
| 5 | Stabilité et performance (agrégats SQL, planificateur, délais, index, concurrence) | Le serveur ne doit pas tomber | ✅ branche (TEC-001, 005, 010 partiels) |
| 6 | Base, journal d'audit inviolable, RLS effective, sauvegardes chiffrées et externalisées, reprise | Protection des données et continuité ; avancé juste après le lot 3 (le 2 décembre) | 🔧 |
| 7 | Rôles et navigation par métier | Chaque poste ne voit que ce qui le concerne | ✅ branche |
| 8 | Comptabilité de gestion (dotations, intérêts, IS, masse salariale complète, EBE, seuil) | Résultat juste | ✅ branche (FIN-019 justifié) |
| 9 | RH et planning réglementaires (pointeuse non biométrique, contrats, registre, conservation, mineurs, pauses, nuit, fériés) | Responsabilité d'employeur | ⏳ |
| 10 | Exploitation quotidienne (briefings, flash, ruptures, remplacements, accidents, écarts de caisse, débriefings) | Outil central de la journée | ✅ branche (flash : Cashpad) |
| 11 | Mode Contrôle administratif complet | Préparer tous les contrôles | ⏳ |
| 12 | Intégrations (statuts honnêtes, imports fiables, OCR, IA, Cashpad après le 04/12) | Moins de saisie, aucune corruption | ⏳ |
| 13 | Qualité, démonstration, documents éditeur | Fondations futures | ⏳ |
| 14 | Nouvel audit intégral, même exigence | Mesure finale | ⏳ |

## Registre des 109 anomalies initiales

Colonnes : identifiant · gravité · lot · problème · annexe de l'audit · statut · correction et fichiers · preuve.

| ID | Gravité | Lot | Problème | Annexe | Statut | Correction / fichiers | Preuve |
|---|---|---|---|---|---|---|---|
| SEC-002 | P0 (reclassé) | 1 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Contrôle signé côté serveur du chemin de la requête | tests/unit/trusted-path.test.ts ; sonde HTTP sur serveur de production local isolé (8 requêtes forgées refusées, accès légitimes intacts) |
| SEC-003 | P1 | 1 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Données sensibles des documents RH réservées au droit dédié | tests/integration/hr-documents.test.ts (échoue sans la correction) |
| SEC-004 | P1 | 1 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Révocation systématique à l'échéance, notification si accès conservé | tests/integration/employee-exit.test.ts (12/12, échoue sans la correction) |
| SEC-005 | P2 | 1 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Réponses identiques, verrouillage par adresse + connexion | tests/integration/login-hardening.test.ts (3/3, échoue sans la correction) |
| SEC-007 | P2 | 1 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Garde commune des routes de téléchargement | tests/integration/require-mfa.test.ts ; typecheck |
| SEC-008 | P2 | 1 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | 2FA étendue (gérant, super-administrateur, nouvelles organisations) | tests/integration/require-mfa.test.ts |
| SEC-011 | P3 | 1 | Code d'appairage de tablette sans limitation d'essais | annexe privée | ✅ Corrigé (branche, non déployé) | Essais d'appairage limités par connexion | tests/integration/tablets.test.ts |
| SEC-012 | P3 | 1 | Compteur d'essais 2FA non atomique | annexe privée | ✅ Corrigé (branche, non déployé) | Réservation atomique de l'essai | tests/integration/account.test.ts (échoue sans la correction) |
| SEC-013 | P3 | 1 | Une action visant une ressource d'une autre organisation renvoie une erreur 500 | annexe privée | ✅ Corrigé (branche, non déployé) | Ressource introuvable sans erreur 500 sur les boutons simples | tests/unit/quiet-action.test.ts |
| REG-002 | P0 | 2 | Page allergènes publique : un plat dont un produit n'a aucun allergène renseigné s'affiche « Convient » au client allergique | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Vérification des allergènes par produit ; jamais « Convient » sans vérification | tests/integration/allergen-matrix.test.ts |
| MET-004 | P1 | 2 | Température non conforme saisie à la main : personne n'est prévenu, aucune action corrective ouverte | docs/audit/metier-ux.md | ✅ Corrigé (branche, non déployé) | Action corrective suivie + notification « Hygiène » à chaque relevé hors plage | tests/integration/haccp.test.ts (échoue sans la correction) |
| MET-005 | P1 | 2 | Saisie HACCP perdue si le serveur est injoignable alors que le téléphone se croit « en ligne » | docs/audit/metier-ux.md | ✅ Corrigé (branche, non déployé) | Identifiant posé sur l'appareil, tournée gardée si l'envoi échoue, renvoi sans doublon | parcours Playwright sur serveur local isolé (coupure → gardé → envoyé une fois) ; cache de page : K-304 justifié |
| REG-011 | P2 | 2 | Seuils HACCP : une recommandation attribuée à un décret, des plages plus larges que l'arrêté, et la promesse « seuils réglementaires appliqués automatiquement » | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Seuil + source par catégorie, +3 °C préparations, huiles = recommandation | tests/unit/haccp-thresholds.test.ts |
| REG-012 | P2 | 2 | « Aucune modification ni suppression possible » imprimé sur le dossier HACCP, mais non garanti pour deux rubriques | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Déclencheurs en base sur actions correctives, passages nuisibles, pointages | tests/integration/haccp-registers-immutable.test.ts |
| FIN-001 | P0 | 3 | Une seule facture d'achat ALTAIR efface silencieusement toutes les factures Pennylane du même poste | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Rapprochement pièce à pièce, une pour une, sur toute la fenêtre des pièces étalées, avoirs signés, quasi-jumelles « à confirmer » non comptées (relecture) ; (numéro + fournisseur ou HT, sinon fournisseur + HT à 3 jours) : seule la facture jumelle d'un achat ALTAIR est écartée ; food/beverage Pennylane deviennent des achats datés du coût des marchandises | tests/unit/pennylane-categories.test.ts (8/8) ; tests/integration/pennylane-categories.test.ts |
| FIN-002 | P1 | 3 | Facture Pennylane non mensuelle (trimestrielle) + charge saisie mensuelle : double comptage | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Étalement par catégorie Pennylane (1, 3, 6 ou 12 mois), audité ; la pièce remplace les saisies du même poste sur toute la période couverte | tests/unit/pennylane-categories.test.ts ; tests/unit/finance-invariants.test.ts |
| FIN-003 | P1 | 3 | Charges annuelles Pennylane (assurance, CFE, contrats annuels) concentrées sur un mois | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Même étalement : assurance, CFE et contrats annuels répartis en 12 parts égales au centime (factures lues sur 11 mois avant la période) | tests/unit/pennylane-categories.test.ts ; tests/integration/pennylane-categories.test.ts |
| FIN-005 | P1 | 3 | Un shift validé (heures réelles de paie) peut être modifié ou supprimé sans dévalidation ni motif | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Shift validé ni modifiable ni supprimable (boutons retirés de l'écran) ; correction ou annulation de la validation avec motif écrit, journalisé avec avant/après (planning et émargement) | tests/integration/real-hours.test.ts, emargement.test.ts |
| FIN-007 | P1 | 3 | Prime cost affiché « 0,00 % » (ou partiel) quand les composantes manquent, sans avertissement | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Prime cost « Donnée manquante » sans masse salariale ou sans aucun achat food/beverage ; partiel = fiabilité faible + avertissement | tests/unit/payroll-cost.test.ts, operating-result.test.ts |
| FIN-006 | P2 | 3 | Σ des établissements ≠ total groupe pour la masse salariale (mutation le même jour) | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Le réel des mêmes salariés dans les autres établissements est lu pour écarter le planning, même sur un site seul | tests/integration/masse-salariale.test.ts (Σ sites = groupe ; échoue sans la correction) |
| FIN-010 | P2 | 3 | Taux d'IS dépendant de la fenêtre affichée | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Taux effectif calculé sur l'exercice en cours (mois de clôture de la société, civil par défaut) jusqu'à la fin de la période, affiché à l'écran ; seuls les jours couverts par ALTAIR annualisés (exercice partiel signalé), taux manquant sans vente (relecture) | tests/unit/profit.test.ts ; tests/integration/profit.test.ts |
| FIN-020 | P2 | 3 | Couverture de tests financiers : bonne sur les règles, absente sur les invariants transverses | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Tests d'invariants à graine fixe : répartition, TVA, résultat = CA − charges, Σ jours = période, étalement | tests/unit/finance-invariants.test.ts (4 invariants, ~1 100 cas) |
| FIN-004 | P0 (reclassé) | 4 | Aucun verrouillage de période : le passé change silencieusement (facture tardive, avenant rétroactif, correction d'heures) | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Table period_closes (migration 0134) : clôture d'un mois terminé avec instantané des chiffres ; écritures datées dans un mois clos refusées (factures, avoirs, charges, ventes importées, inventaires, transferts, shifts, absences, contrats, décisions Pennylane) ; réouverture avec motif obligatoire ; écart avec la clôture précédente journalisé ; écart instantané / calcul du jour affiché (Finance › Clôtures) | tests/integration/clotures.test.ts |
| REG-004 | P1 | 4 | SMIC codé en dur périmé (12,31 € alors qu'il est de 12,51 €) ; contrôle aveugle au-delà de 35 h et pour les mineurs | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | SMIC daté et sourcé (historique, 12,51 € au 01/12/2026), heures majorées au-delà de 35 h, abattements des mineurs | tests/unit/minimum-wage.test.ts |
| FIN-013 | P2 | 4 | Avenant de contrat : date d'effet libre dans le passé, sans motif ni alerte de recalcul | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Avenant daté dans le passé : motif obligatoire, effet chiffré sur la masse salariale déjà écoulée (semaines, brut / chargé) journalisé et affiché ; mois clos refusé | tests/integration/clotures.test.ts |
| FIN-014 | P2 | 4 | Coût matière des plats vendus recalculé aux prix d'achat actuels | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Chaque mois de vente chiffré au dernier prix d'achat connu à la fin de ce mois (prix actuel en secours, signalé) | tests/integration/stocks-fiches-suite.test.ts |
| FIN-018 | P3 | 4 | Pré-bilan : valorisation des stocks par défaut au « dernier prix d'achat » | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Pré-bilan : contrôle « Stock valorisé au dernier prix d'achat » à revoir avec l'expert-comptable (CUMP ou PEPS) ; méthode citée sinon. Défaut non changé pour les organisations existantes (décision comptable) | tests/integration/pre-bilan.test.ts |
| TEC-001 | P0 | 5 | Tenue en charge des écrans Ventes et du Centre de commande sur un groupe (détail dans l'annexe privée) | annexe privée | 🔧 Partiel (branche) : risque d'arrêt du serveur levé, reste une optimisation P2 | Résultat estimé (CA, couverts) et tickets du Centre de commande agrégés en base ; écrans de détail plafonnés à 80 000 lignes avec message. Reste : analyse détaillée et tickets entièrement en SQL (lot 13 ou plus tard) | tests sales-v2 « Calculs en base » (équivalence SQL = JS au centime) et garde-fou au-delà du plafond, mémoire < 200 Mo |
| TEC-002 | P1 | 5 | Une erreur dans une étape du planificateur annule toutes les étapes suivantes de la passe (e-mails, rapports, push, sorties de salariés…) | docs/audit/technique.md | ✅ Corrigé (branche) | Chaque étape du planificateur isolée, nommée, chronométrée ; étapes en échec remontées à la supervision | tests/unit/scheduler-steps.test.ts |
| TEC-003 | P1 | 5 | L'interrupteur d'urgence RLS et le signal de vie du planificateur décrits dans le RUNBOOK ne sont pas transmis au conteneur | docs/audit/technique.md | ✅ Corrigé (branche) | Interrupteurs du RUNBOOK transmis au conteneur (planificateur, envois, données publiques, signal de vie, délai de requête) | tests/unit/deploy-runbook-env.test.ts |
| TEC-004 | P1 | 5 | Aucun délai maximal de requête ni réglage PostgreSQL ; pool de 10 connexions partagé par les pages et le planificateur | docs/audit/technique.md | ✅ Corrigé (branche) | Délai maximal par requête (30 s, réglable), transaction oubliée coupée, attente de connexion bornée ; PostgreSQL réglé et requêtes lentes journalisées | tests/unit/deploy-runbook-env.test.ts ; réglages vérifiés par postgres -C |
| INT-005 | P2 | 5 | Planificateur : une étape qui échoue arrête toutes les suivantes (e-mails, push, rapports) | docs/audit/integrations.md | ✅ Corrigé (branche) | Voir TEC-002 | tests/unit/scheduler-steps.test.ts |
| TEC-005 | P2 | 5 | Requêtes en cascade (N+1) sur la liste des alertes et les tuiles du Centre de commande | docs/audit/technique.md | 🔧 Partiel (branche) | Alertes : établissements traités 4 à la fois, liste des établissements lue une fois. Reste : requêtes groupées par établissement | tests alertes existants |
| TEC-006 | P2 | 5 | Course au pointage : deux pointages « arrivée » simultanés sont enregistrés pour le même salarié | docs/audit/technique.md | ✅ Corrigé (branche) | Verrou par salarié et relecture du dernier pointage dans la transaction | tests/integration/clock.test.ts « appuis simultanés » |
| TEC-007 | P2 | 5 | Clôture d'un challenge : une erreur passagère fige définitivement un classement vide | docs/audit/technique.md | ✅ Corrigé (branche) | Erreur passagère : challenge laissé ouvert, réessai à la passe suivante | tests/integration/challenges.test.ts |
| TEC-008 | P2 | 5 | Erreurs avalées sans trace | docs/audit/technique.md | ✅ Corrigé (branche) | Erreurs journalisées ; « Donnée manquante » pour les primes, les flux entre sociétés et le parcours salarié | typecheck ; lecture |
| TEC-009 | P2 | 5 | Requêtes concurrentes sur une même connexion (avertissement pg, cassera avec pg@9) | docs/audit/technique.md | ✅ Corrigé (branche) | Lectures simultanées exécutées l'une après l'autre dans une transaction (allFor, mapLimit) ; pg figé en 8.23.1 | sonde sur la suite complète (339 appels localisés puis corrigés) |
| TEC-010 | P2 | 5 | Planificateur dans le processus web, sans verrou distribué | docs/audit/technique.md | 🔧 Partiel (branche) | Verrou PostgreSQL global : une seule passe à la fois sur plusieurs processus. Reste : processus « worker » séparé (à décider à plus de 50 restaurants) | tests/integration/scheduler-lock.test.ts |
| TEC-011 | P2 | 5 | 471 clés étrangères sans index (dont 77 vers `establishments`, 58 vers `organizations`, 230 vers `users`) | docs/audit/technique.md | ✅ Corrigé (branche) | Migration 0135 : index sur toutes les clés étrangères hors colonnes « créé par » ; test qui l'impose aux futures tables | tests/integration/foreign-key-indexes.test.ts |
| SEC-001 | P1 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Détail dans l'annexe privée | tests/integration/rls-requete.test.ts (échoue sans le correctif) ; mesure sur application complète dans l'annexe privée |
| SEC-006 | P1 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Rôle de base applicatif séparé, droits sur les lignes seulement ; propriétaire réservé aux migrations ; CI e2e sous ce rôle | 114 pages + actions parcourues sous ce rôle sur une copie de base ; refus TRUNCATE / DDL / désactivation des déclencheurs vérifiés ; CI e2e |
| SEC-009 | P1 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | ⏸️ Justifié (décision D3 du porteur, 02/12) | Copie hors serveur chiffrée prête, à activer dès que le stockage est ouvert (D3 refusé pour l'instant) ; copies locales en clair justifiées (même disque que la base vivante, ADR) | — |
| TRA-001 | P1 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Journal chaîné par organisation, vérification dans Administration, TRUNCATE refusé sur 42 registres | tests/integration/registres-inviolables.test.ts (modification et suppression détectées) ; chaînage rétroactif vérifié sur une copie de base de 766 lignes |
| SEC-010 | P2 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Identifiant de clé dans chaque secret, anciennes clés en lecture, script de rechiffrement, procédure RUNBOOK | tests/unit/secret-box.test.ts ; tests/integration/key-rotation.test.ts |
| TEC-013 | P2 | 6 | Volumétrie et sauvegardes non dimensionnées pour plusieurs dizaines de restaurants | docs/audit/technique.md | 🔧 Partiel (branche) | `pg_dump -Fc` relu en entier, restauration ancien et nouveau format ; politique d'index (CONCURRENTLY hors transaction, NOT VALID puis VALIDATE) dans RUNBOOK.md. Reste : copie hors serveur (décision D3 reportée par le porteur) et archivage WAL au-delà d'environ 50 restaurants | dump -Fc restauré dans une base vide (130 migrations, chaînes intègres) ; contrôle d'intégrité testé sur fichier tronqué |
| TRA-002 | P2 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Téléchargements et consultations en ajout seul en base (pointages : lot 2) | tests/integration/registres-inviolables.test.ts |
| TRA-003 | P2 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Détail dans l'annexe privée | tests/integration/journal-audit.test.ts ; migration rejouée sur copie (766 lignes, chaînes intègres) |
| TRA-004 | P2 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | 🔧 En cours (branche) | Données personnelles masquées à l'écriture (empreinte à clé) ; reste : lignes antérieures et durée de conservation | tests/unit/audit-masking.test.ts |
| TRA-005 | P2 | 6 | Sécurité : détail dans l'annexe privée | annexe privée | ✅ Corrigé (branche, non déployé) | Détail dans l'annexe privée | tests/unit/export-routes-traces.test.ts, tests/unit/haccp-dossier-route.test.ts |
| TRA-006 | P3 | 6 | Pièces RH supprimées physiquement | annexe privée | ⏳ Ouvert | — | — |
| MET-001 | P1 (reclassé) | 7 | Les rôles « RH et planning » et « Achats » n'ont aucun accès à leurs modules depuis le menu | docs/audit/metier-ux.md | ✅ Corrigé (branche) | Menu, espace personnel et onglets calculés depuis les droits (`src/lib/shell/navigation.ts`) : RH voit Équipe, Planning, Pointeuse ; Achats voit Achats, Fournisseurs, Stocks | tests/unit/navigation.test.ts |
| MET-002 | P1 | 7 | Le menu n'est pas filtré par droits : jusqu'à 52 % des entrées mènent à « Accès refusé » | docs/audit/metier-ux.md | ✅ Corrigé (branche) | Chaque entrée exige le droit de sa page (vérifié par test contre `requirePage`) : 0 lien vers « Accès refusé » pour les 12 rôles | tests/unit/navigation.test.ts |
| MET-011 | P2 | 7 | Pas de rôles métier fins (salle, cuisine, maintenance, marketing, paie) | docs/audit/metier-ux.md | ✅ Corrigé (branche) | 8 profils métier (maître d'hôtel, serveur, barman, commis/plongeur, réceptionnaire, maintenance, marketing, paie) appliqués en un clic sur la fiche d'accès, modifiables ensuite ; commis et maintenance sans comptage de caisse ; profil paie en lecture seule (test : aucun droit d'écriture), profil appliqué nommé au journal | tests/unit/job-profiles.test.ts, tests/integration/members.test.ts |
| UX-001 | P2 | 7 | Page « Accès refusé » technique | docs/audit/metier-ux.md | ✅ Corrigé (branche) | Accès manquant en clair (libellé du catalogue) et nom des personnes qui gèrent les accès | tests/integration/members.test.ts |
| UX-002 | P2 | 7 | Période par défaut « mois en cours » : comparaisons absurdes en début de mois | docs/audit/metier-ux.md | ✅ Corrigé (branche) | Accueil et Groupe : jours clos par défaut (du 1er à hier ; mois précédent entier jusqu'au 5), mention de la période par défaut | tests/unit/scope-default.test.ts |
| UX-003 | P2 | 7 | Accueil « par fonction » non appliqué par défaut ; tuiles hors sujet | docs/audit/metier-ux.md | ✅ Corrigé (branche) | Sans choix enregistré, l'accueil applique la fonction proposée pour le rôle (Direction, Finance, Cuisine…) | tests/unit/dashboard-layouts.test.ts (fonction par défaut), typecheck |
| UX-004 | P2 | 7 | Barre d'onglets mobile identique pour tous les rôles « bureau » | docs/audit/metier-ux.md | ✅ Corrigé (branche) | Onglets du téléphone selon la fonction choisie ou proposée (Direction : Accueil, Alertes, Résultat, Groupe, Rapports ; RH, Achats, salarié, cuisine…), filtrés par droits | tests/unit/navigation.test.ts |
| UX-005 | P2 | 7 | Navigation HACCP surchargée (18-19 onglets) et pages en doublon | docs/audit/metier-ux.md | ✅ Corrigé (branche) | 6 onglets de terrain + « Registres et réglages » (/haccp/registres) ; historique renommé « Historique des températures » | typecheck ; e2e smoke |
| UX-006 | P2 | 7 | Menu propriétaire de 54 entrées ; modules masqués encore vivants | docs/audit/metier-ux.md | 🟨 Partiel (justifié) | Finance : 16 entrées → 9 (rubriques avec onglets) ; « Mon planning » et « Pointer » seulement avec une fiche salarié reliée. Modules masqués : retirés du menu à la demande de Jonas (01/12), pages gardées car leurs calculs servent ailleurs | tests/unit/navigation.test.ts |
| UX-007 | P3 | 7 | Violations d'accessibilité sur mobile non couvertes par le test officiel | docs/audit/metier-ux.md | ✅ Corrigé (branche) | Conteneurs défilants focusables et nommés (HACCP, caisse, planning) ; test d'accessibilité étendu au téléphone et au compte gérant | tests/e2e/a11y.mjs (CI) |
| UX-008 | P3 | 7 | Vocabulaire et libellés | docs/audit/metier-ux.md | ✅ Corrigé (branche) | « Horaires types », « Rentabilité de la carte », « Listes de contrôle », « Compte cuisine partagé », « Non visible avec votre rôle » au lieu de « Donnée manquante » ; titre public /decouvrir gardé (page commerciale) | typecheck ; e2e smoke |
| FIN-008 | P1 | 8 | Achats d'équipement (immobilisations) passés intégralement en charge du jour, dotations absentes | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Bien du registre des immobilisations : sa facture (ALTAIR ou Pennylane) sort des charges du jour, remplacée par une dotation linéaire sur sa durée d'usage (au prorata, jusqu'à la cession) ; avertissement chiffré, plan officiel = expert-comptable | tests/unit/depreciation.test.ts ; tests/integration/registres-administration.test.ts |
| FIN-009 | P1 | 8 | « Bénéfice après impôt » / « Résultat net (compte 12) » sans intérêts ni dotations, IS appliqué même à une société non soumise | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Société non soumise à l'IS (réglage du calendrier fiscal) : aucun impôt estimé, dit à l'écran ; dotations comprises (FIN-008) ; pré-bilan : « Résultat estimé après impôt (hors intérêts d'emprunt et exceptionnel) » sans faux compte 12 et ligne de contrôle des intérêts. Intérêts d'emprunt non déduits (pas de source fiable avant l'import des écritures, K-108) : écrit dans le libellé | tests/unit/profit.test.ts ; tests/integration/pre-bilan.test.ts |
| FIN-011 | P1 | 8 | Masse salariale du résultat sous-estimée (majorations, congés payés, primes, repas) et coefficient unique | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Résultat : majorations HCR et complémentaires (10 %/25 %) valorisées au taux de la semaine, primes saisies, repas validés (valeur paramétrée), provision de congés payés de 10 % ; ce qui reste exclu est écrit sous le chiffre. Coefficient par catégorie de contrat non fait (justifié : la réduction générale dépend du salaire de chacun, seule l'import des bulletins, K-108, le donne juste ; coefficient à valider par le cabinet) | tests/unit/payroll-cost.test.ts ; tests/integration/payroll-bonuses.test.ts, masse-salariale.test.ts |
| FIN-012 | P2 | 8 | Préparation de paie : heures complémentaires non ventilées 10 %/25 %, heures sup calculées par établissement | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Préparation de paie : complémentaires +10 % (dixième du contrat) et +25 % en deux colonnes (écran et export) ; semaine décomptée sur tous les établissements de la même société, heures majorées attribuées à l'établissement où elles tombent. Rattachement des semaines au mois de leur lundi gardé (règle affichée, celle des cabinets) | tests/unit/payroll-rules.test.ts ; tests/integration/payroll.test.ts |
| FIN-015 | P2 | 8 | Seuil de rentabilité : commissions de plateformes et redevances classées en charges fixes | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Commissions des plateformes et redevances de franchise classées variables (seuil de rentabilité et simulateur) ; masse salariale fixe dans le point mort, convention écrite à l'écran (le budget de croissance la traite en variable, K-248, choix de présentation distinct) | tests/unit/forecast.test.ts |
| FIN-016 | P3 | 8 | Charges « prévisionnelles » (forecast) mélangées au résultat réalisé | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Une charge prévisionnelle dans la période : résultat et marge au statut « prévisionnel », part prévue chiffrée sous le résultat | tests/unit/operating-result.test.ts |
| FIN-017 | P3 | 8 | Simulations stratégiques : hypothèses par défaut silencieuses et « résultat après remboursement » | docs/audit/finance.md | ✅ Corrigé (branche, non déployé) | Hypothèses non saisies (taux, durée, part de remboursement, CA) annoncées ; « Trésorerie mensuelle disponible après échéance », avec la mention : pas un résultat (capital + intérêts, sans IS ni amortissement) | tests/unit/strategy.test.ts |
| FIN-019 | P3 | 8 | Répartition des charges fixes sur jours calendaires (jours de fermeture inclus) | docs/audit/finance.md | 🟨 Justifié | Répartition par jour calendaire gardée (convention comptable du prorata, totaux identiques sur une semaine ou un mois) ; dite dans la formule, et un jour sans vente l'annonce avec le conseil de comparer des semaines ou des mois. Option « jours d'ouverture » reportée : ALTAIR ne connaît pas encore les jours de fermeture de chaque établissement | tests/unit/profit.test.ts |
| REG-001 | P0 | 9 | La borne de pointage impose une photo et une signature à chaque pointage (pratique jugée excessive par la CNIL) | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Signature seule à la borne ; photo désactivée par défaut, option par tablette avec avertissement CNIL ; jamais bloquante (« Continuer sans photo ») | tests/integration/emargement.test.ts |
| REG-005 | P1 | 9 | Contrats générés (CDI, extra) : clauses fausses ou à risque sur la vidéosurveillance, les données personnelles et la discipline | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Article vidéosurveillance seulement si le profil de l'établissement déclare des caméras, avec finalité, base légale, durée de conservation exigée, destinataires et CNIL ; données fondées sur le contrat et la loi (plus de « consentement ») avec durées ; plus de tâches ménagères ni de dénigrement « public comme privé » sanctionné d'office ; règlement intérieur cité seulement s'il existe | tests/unit/templates.test.ts, tests/unit/hr-documents.test.ts |
| REG-006 | P1 | 9 | Temps partiel : la répartition de la durée entre les jours est renvoyée au planning (exigence de L3123-6 non respectée) | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Répartition entre les jours, cas et délai de modification, communication écrite des horaires et heures complémentaires écrits dans le contrat ; sous 24 h, motif de dérogation écrit ; contrat non généré sans ces mentions (migration 0136) | tests/unit/templates.test.ts, tests/unit/hr-documents.test.ts |
| REG-007 | P1 | 9 | CDD d'usage (extra) : mention obligatoire manquante (caisse de retraite complémentaire), dispense de mutuelle pré-rédigée, clause de prolongation floue | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Caisse de retraite et prévoyance obligatoires pour générer un extra et écrites dans le contrat ; dispense de mutuelle devenue une information (demande écrite distincte) ; durée modifiée seulement par avenant | tests/unit/templates.test.ts, tests/unit/hr-documents.test.ts |
| REG-008 | P1 | 9 | Registre unique remis au contrôleur sans titre de travail ; pas de partie stagiaires ni intérimaires | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Titre de travail (type et numéro) remis aux contrôleurs habilités (Urssaf, inspection du travail, police) même par lien externe ; registre en deux parties numérotées séparément (salariés puis stagiaires) ; intérimaires non gérés, écrit dans le dossier | tests/integration/compliance-sos.test.ts |
| REG-009 | P1 | 9 | La suppression d'un établissement efface des registres à conservation légale (HACCP, registre du personnel, DUERP, paie) | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Suppression d'un établissement ou d'une société refusée tant qu'une durée de conservation court, sauf archive de conservation téléchargée dans les 24 h (registre, DUERP, HACCP de l'année, heures de 12 mois, documents des salariés) ; téléchargement tracé au journal d'audit | tests/integration/establishment-deletion.test.ts, tests/integration/company-deletion.test.ts, tests/integration/compliance-duerp.test.ts |
| REG-010 | P1 | 9 | Planning : contrôles HCR incomplets (mineurs, pause, nuit, moyenne sur 12 semaines, jours fériés, 1er mai) | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Alertes du planning : pause (20 min dès 6 h, 30 min dès 4 h 30 pour un mineur), jeunes travailleurs (8 h/jour, 35 h/semaine, nuit, repos 12 h ou 14 h), travail de nuit adulte, moyenne de 46 h sur 12 semaines, jours fériés et 1er mai ; chaque alerte cite l'article et renvoie à l'expert-comptable | tests/unit/planning.test.ts |
| REG-016 | P2 | 9 | RGPD restaurants : modèles incomplets (photo, signature, géolocalisation, allergies), purge non garantie | docs/audit/reglementaire.md | ✅ Corrigé (branche, non déployé) | Registre des traitements et notice salariés : pointage (signature, photo optionnelle, distance seule au téléphone, 31 jours) ; photos et signatures effacées chaque jour par le planificateur ; allergies des clients enregistrées seulement avec accord explicite daté ; notice du formulaire de réservation ; délai de réponse d'un mois (art. 12.3) dans les notices et date visée par défaut | tests/unit/privacy-templates.test.ts, tests/integration/emargement.test.ts, tests/integration/live-customers.test.ts |
| MET-003 | P1 | 10 | Accident du travail / incident grave : aucune alerte, aucune notification | docs/audit/metier-ux.md | ✅ Corrigé (branche, non déployé) | Accident ou incident grave : responsables (maintenance.manage) et RH (team.sensitive) de l'établissement prévenus aussitôt (cloche et e-mail selon leurs réglages), personnes prévenues gardées sur l'incident ; champs de l'accident (victime, témoins, lésion, soins, arrêt) lus seulement par les responsables d'exploitation et les RH (le comptable, qui a le dossier sensible pour la paie, ne les voit pas), jamais copiés dans le journal ; alerte dans le centre d'alertes jusqu'à la clôture | tests/integration/service-day.test.ts |
| MET-006 | P2 | 10 | Pas de parcours « absence imprévue → remplacement » | docs/audit/metier-ux.md | ✅ Corrigé (branche, non déployé) | « Trouver un remplaçant » sur un shift : salariés de la même équipe sous contrat ce jour-là, sans absence d'une journée entière, dont la semaine reste conforme (chevauchement, repos, y compris avec le lundi suivant pour un shift du dimanche, durées, mineurs) ; classés du moins chargé au plus chargé avec les avertissements ; un clic confie le shift, mêmes contrôles qu'une modification | tests/integration/planning-remplacant.test.ts |
| MET-007 | P2 | 10 | Modifications concurrentes du planning : dernier qui enregistre gagne, sans avertissement | docs/audit/metier-ux.md | ✅ Corrigé (branche, non déployé) | Version du shift lue par le formulaire : un enregistrement fait sur une version dépassée est refusé (« modifié entre-temps ») au lieu d'écraser ; la suppression, le glisser-déposer et la suppression en masse suivent la même garde ; mise à jour conditionnelle en base, donc sûre même à la même seconde | tests/integration/planning-remplacant.test.ts |
| MET-008 | P2 | 10 | Flash de mi-journée (CA 12 h, flash 16 h, affluence) impossible aujourd'hui | docs/audit/metier-ux.md | 🧾 Justifié (dépend de Cashpad) | Aucun flux de caisse en cours de journée : Cashpad n'a pas d'API publique et Chift ne remonte que les commandes clôturées (INTEGRATION_REGISTRY). Rendez-vous Cashpad du 04/12 ; le flash à l'heure H (CA, couverts, comparaison N-1 même heure) se branche sur le flux dès qu'il existe. En attendant, le rapport de fermeture dit « provisoire » pour la journée en cours | — |
| MET-009 | P2 | 10 | Pas de briefing de service, pas de « rupture de plat » (86) vers la salle | docs/audit/metier-ux.md | ✅ Corrigé (branche, non déployé) | Page Service › Briefing générée sans IA : réservations du jour par service, clients à surveiller (VIP, allergies de fiche avec « accord à recueillir », allergies déclarées en ligne, demandes, grandes tables ; fiches clients masquées signalées), équipe au planning, consignes du cahier de liaison, incidents ouverts. Bouton « Signaler épuisé » : l'équipe au planning du jour et les responsables de salle sont prévenus ; « De nouveau disponible » de même ; trace gardée | tests/integration/briefing.test.ts |
| MET-012 | P2 | 10 | Vue groupe : finance et avis seulement, rien d'opérationnel | docs/audit/metier-ux.md | ✅ Corrigé (branche, non déployé) | Vue Groupe › Exploitation du jour : par site, relevés de température faits/attendus et non conformes, pannes (dont bloquantes), incidents (dont graves), effectif, absences, arrivées non pointées ; feu rouge/orange/vert avec raisons, sites à risque en tête ; un bloc masqué par le rôle, ou un site sans rien d'attendu ce jour-là, donne « Vue partielle », jamais vert ; un pointage annulé ne vaut pas arrivée | tests/integration/group-operations.test.ts |
| IA-001 | P3 | 10 | Aucun briefing ni débriefing de service | docs/audit/integrations.md | ✅ Corrigé (branche, non déployé) | Briefing d'avant-service (voir MET-009) ; le débriefing chiffré reste le rapport de fermeture existant | tests/integration/briefing.test.ts |
| IA-002 | P3 | 10 | L'assistant n'est disponible qu'avec une clé payante et n'est pas « par poste » | docs/audit/integrations.md | 🧾 Justifié (choix du porteur) | Le porteur refuse une clé d'IA payante (30/11) : l'assistant reste facultatif, et les fonctions du quotidien (briefing, alertes, remplaçant, recommandations) sont déterministes, sans clé. Pas d'assistant « par poste » tant qu'aucune clé n'est choisie ; le verdict ne compte pas l'IA générative comme acquise | — |
| MET-013 | P3 | 10 | Feuille de caisse / écart de caisse : pas d'alerte | docs/audit/metier-ux.md | ✅ Corrigé (branche, non déployé) | Alerte « écart de caisse » (hier et aujourd'hui) dès qu'un comptage de fermeture s'écarte de l'attendu, en danger à partir de 20 € ; visible seulement avec les droits finances et ventes (sans dépendre de la maintenance) ; jamais en rouge et dit « estimé » quand les modes de paiement ne sont que partiellement connus. L'attendu dépend des ventes importées tant que Cashpad n'est pas relié | tests/integration/service-day.test.ts |
| CTL-001 | P1 | 11 | Les dossiers URSSAF et inspection du travail ignorent les données sociales qu'ALTAIR détient | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| CTL-002 | P2 | 11 | Dossier remis au contrôleur non scellé, période non choisie, pas de sélection pièce par pièce | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| CTL-003 | P2 | 11 | Aucun registre des contrôles reçus et de leurs suites | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| REG-013 | P2 | 11 | Référentiel de conformité entièrement inactif : ALTAIR ne peut dire « ce qui manque » pour aucun contrôle | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| REG-014 | P2 | 11 | Caisse : libellé « attestation de l'éditeur » périmé ; la saisie manuelle de clôture par serveur doit être qualifiée | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| REG-015 | P2 | 11 | Origine des viandes et « fait maison » : aucune donnée structurée | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| CTL-004 | P3 | 11 | Lien contrôleur : traçabilité perfectible | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| REG-017 | P3 | 11 | Points mineurs | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| INT-001 | P1 | 12 | La lecture IA des bons de livraison échouera dès qu'une clé Anthropic sera ajoutée (`tool_choice` forcé refusé par Claude Opus 5.5) | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| INT-002 | P1 | 12 | Lecture OCR gratuite des BL : une ligne commençant par un code article numérique court est ignorée | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| INT-003 | P1 | 12 | Import des ventes : deux lignes identiques légitimes bloquent tout le fichier | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| INT-004 | P2 | 12 | La démonstration « tout relié » affiche comme synchronisés des services qui n'ont aucune API | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| INT-006 | P2 | 12 | Gmail SMTP : aucun compteur du quota journalier | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| INT-009 | P2 | 12 | Logiciels cités par le porteur absents du registre (Combo, Traqfood, Yokitup, Sunday, grossistes, énergie, Silae, PayFit) | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| INT-007 | P3 | 12 | Pennylane : relecture complète à chaque synchronisation, aucune suppression propagée | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| INT-008 | P3 | 12 | Météo : observations passées seulement, Paris seulement, non utilisées par la prévision | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| INT-010 | P3 | 12 | `AI_GOVERNANCE.md` obsolète | docs/audit/integrations.md | ⏳ Ouvert | — | — |
| REG-003 | P0 | 13 | ALTAIR en tant qu'éditeur : mentions légales, CGU et politique de confidentialité incomplètes ; pas de contrat de sous-traitance (art. 28 RGPD) | docs/audit/reglementaire.md | ⏳ Ouvert | — | — |
| MET-010 | P2 | 13 | Démo trop pauvre pour les métiers cuisine/stocks : la démonstration dessert la vente | docs/audit/metier-ux.md | ⏳ Ouvert | — | — |
| TEC-015 | P2 | 13 | Tests : pas de mesure de couverture, pas de test de volume, e2e non bloquant | docs/audit/technique.md | ⏳ Ouvert | — | — |
| TEC-012 | P3 | 13 | L'image de production embarque tout le dépôt (sources, tests, documents, scripts de déploiement) | docs/audit/technique.md | ⏳ Ouvert | — | — |
| TEC-014 | P3 | 13 | Code mort et duplications mineures | docs/audit/technique.md | ⏳ Ouvert | — | — |
| TEC-016 | P3 | 13 | 34 modules sur 50 encore « en développement » dans le registre | docs/audit/technique.md | ⏳ Ouvert | — | — |
## Nouvelles anomalies découvertes pendant les corrections

| ID | Gravité | Lot | Problème | Statut | Correction | Preuve |
|---|---|---|---|---|---|---|
| NEW-001 | P2 | 3 bis | Rapprochement Pennylane / achats ALTAIR en O(pièces × achats), recalculé pour chaque tranche de la vue Bénéfice (latent tant que Pennylane a peu de pièces) | ✅ Corrigé (branche, non déployé) | Index des achats ALTAIR par numéro et par date ; calcul fait une fois par écran et par établissement, réutilisé par chaque tranche | tests/unit/pennylane-categories.test.ts (5 000 × 5 000 pièces) |
| NEW-002 | P2 | 3 bis | Quasi-jumelles : critères trop larges (numéro seul, montant seul à 3 jours), pas une pour une, sans décision « même pièce / distincte » gardée par pièce | ✅ Corrigé (branche, non déployé) | Critères resserrés, quasi-jumelles une pour une ; décision « même pièce / pièce distincte » gardée par pièce (migration 0133), journalisée, annulable, écran Finance › Catégories Pennylane | tests/unit/pennylane-categories.test.ts, tests/integration/pennylane-jumelles.test.ts |
| NEW-003 | P2 | 3 bis | « À confirmer » signalé seulement dans la période de la date de facture, en total sans liste ; une pièce étalée manque sans avertissement dans les autres mois | ✅ Corrigé (branche, non déployé) | Signalement sur chaque mois couvert par la pièce étalée, liste nominative (5 premières) | tests/integration/pennylane-jumelles.test.ts |
| NEW-004 | P3 | 3 bis | Exercice partiel déclenché par une simple absence de ventes en début d'exercice (fermeture), alors qu'ALTAIR avait des données avant | ✅ Corrigé (branche, non déployé) | Fermeture reconnue si ventes dans les 60 jours avant l'exercice et trou d'au plus 92 jours ; sinon exercice partiel | tests/integration/profit.test.ts |
| NEW-005 | P2 | 3 bis | Avoir Pennylane reconnu par drapeau : signé pour le rapprochement mais compté positif dans le coût ; bénéfice par plat affiche 0 % d'impôt quand le taux manque | ✅ Corrigé (branche, non déployé) | Avoir signé dans le coût ; taux d'impôt par plat null si impôt inconnu ou bénéfice nul | tests/unit/pennylane-categories.test.ts, tests/unit/dish-profit.test.ts |
| NEW-006 | P2 | 3 bis | Relevé mensuel Pennylane face à des livraisons saisies une à une dans ALTAIR : compté deux fois (signalé à l'écran seulement) | ✅ Corrigé (branche, non déployé) | Relevé reconnu (≥ 2 livraisons du même fournisseur après sa pièce précédente, 35 jours au plus, ordre des dates) : toujours « à confirmer » avec livraisons, total et écart ; « même pièce » enregistre toutes les livraisons couvertes | tests/unit/pennylane-categories.test.ts, tests/integration/pennylane-jumelles.test.ts |

## Décisions nécessitant l'accord de Jonas

| # | Décision | État |
|---|---|---|
| D1 | Déploiement en production de chaque lot (sauvegarde + retour arrière) | À demander à la fin de chaque lot |
| D2 | Mode d'identification à la pointeuse sans photo systématique (badge QR personnel, code, ou photo facultative) | À demander au lot 9 |
| D3 | Stockage externe payant des sauvegardes chiffrées (≈ 0,01 €/Go/mois) | Refusé « pas maintenant » le 1er et le 2 décembre (carte du 02/12, 10:51 UTC) : SEC-009 reste ouvert et justifié par la décision du porteur ; à reproposer au re-audit (lot 14) |
| D4 | Validation juridique des modèles de contrats, CGU, confidentialité et DPA | Juriste à désigner par Jonas |
| D5 | Accès API Cashpad | Rendez-vous Cashpad le 4 décembre |

## Dépendances externes

Cashpad (API), Pennylane (jeton et données réelles), Google Cloud (OAuth, avis, Gmail lecture : repoussé à la fin par
Jonas), Meta (App Review), stockage externe des sauvegardes, juriste (contrats, RGPD), prestataire SMS éventuel.

## Reportés (commercialisation future)

Mentions légales et CGU commerciales complètes, DPA pour des clients externes, démonstration commerciale, tarification.
Ces points restent ouverts (REG-003, MET-010) et pèsent dans la note tant qu'ils ne sont pas traités.

## Notes par domaine

| Domaine | Audit initial | Actuelle | Preuve de l'évolution |
|---|---|---|---|
| Direction générale | 62 | 62 | — |
| Gestion multi-établissements | 55 | 55 | — |
| Exploitation | 55 | 55 | — |
| Salle | 48 | 48 | — |
| Cuisine | 60 | 60 | — |
| Ressources humaines | 50 | 50 | — |
| Planning | 65 | 65 | — |
| Paie | 56 | 56 | — |
| Finance | 60 | 60 | — |
| Comptabilité | 40 | 40 | — |
| Hygiène | 70 | 70 | — |
| Maintenance | 68 | 68 | — |
| Stocks | 55 | 55 | — |
| Achats | 55 | 55 | — |
| Marketing | 42 | 42 | — |
| Intelligence artificielle | 52 | 52 | — |
| Automatisations | 60 | 60 | — |
| Conformité réglementaire | 48 | 48 | — |
| Traçabilité | 64 | 64 | — |
| Expérience utilisateur | 58 | 58 | — |
| Sécurité | 55 | 55 | — |
| Architecture technique | 60 | 60 | — |
| Performance | 30 | 30 | — |
| Fiabilité des données | 50 | 50 | — |
| Capacité de déploiement à grande échelle | 25 | 25 | — |
| **Note globale** | **54** | **54** | — |

## Risques restants

Tous les risques de `AUDIT_ALTAIR.md` restent ouverts tant que les lots ne sont pas déployés.

## Journal de la mission

- **2026-12-02** : Jonas valide l'audit et fixe l'objectif 90/100. Création de ce registre, ordre des lots établi.
  Début du lot 1.
- **2026-12-02** : lot 1 corrigé sur la branche (8 anomalies sur 9 prouvées par des tests qui échouent sans la correction) ;
  SEC-002 prouvé sur un serveur de production local (base d'audit isolée). Suite ciblée : 160 fichiers, 1 123 tests verts ;
  typecheck et build verts. Aucun déploiement.
- **2026-12-02** : lot 2 (allergènes et HACCP) corrigé sur la branche : 5 anomalies sur 5, dont le P0 REG-002. Migration 0129.
- **2026-12-02** : lots 1 et 2 en production (v0.179), lot 3 en production après relecture et corrections (v0.180). Lot base et
  registres partie 1 approuvé par Jonas, corrigé après relecture (commit ca99503). D3 refusé à nouveau (« pas maintenant »).
  Partie 2 sur la branche : cloisonnement par requête, masquage des données personnelles du journal. Six suites de la
  relecture du lot 3 inscrites (NEW-001 à 006, lot « 3 bis »).
- **2026-12-02** : partie 2 complétée sur la branche : journal d'audit complet (contexte, écran filtrable, export tracé,
  migration 0132 sans changement des empreintes existantes), consultations de fiches salariés et exports tracés,
  sauvegardes au format custom et politique d'index. TEC-013 reste partiel (copie hors serveur liée à D3, WAL plus tard).
- **2026-12-02** : partie 1 du lot base en production (v0.181, main 4cf86ae) après chaînage initial rendu linéaire.
  Lot 3 bis corrigé sur la branche (NEW-001 à 006, migration 0133).

## Prochaines étapes

1. Lot 1 : corriger et prouver les anomalies de sécurité applicative ; demander l'accord de déploiement.
2. Lot 2 : allergènes et HACCP.
