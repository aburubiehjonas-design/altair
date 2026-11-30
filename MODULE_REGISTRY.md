# Registre des modules

Source de vérité applicative : `src/lib/modules/registry.ts` (affiché dans la barre latérale avec la phase prévue).
Statuts (v0.80, les 7 du cahier des charges, définis dans `ALTAIR_PROGRESS.md`) : **Non développée** (page d'information `/modules/[slug]` uniquement, aucune action) · **En développement** (partielle, utilisable) · **Développée** (sans vrais tests) · **En attente d'accès API** · **En attente de validation réglementaire** · **Testée** (pas encore en production) · **Opérationnelle en production**.
Correspondance avec les anciens statuts : Opérationnel → Opérationnelle en production ; Partiel → En développement ; Non commencé → Non développée ; Bloqué → En attente d'accès API.
Comptabilité (Pennylane, jamais appelé avec un vrai jeton, K-074) et Intelligence (aucune clé Anthropic, K-079) passent en « En attente d'accès API ».
La page `/modules` affiche l'état de tous les modules ; `tests/unit/registries.test.ts` vérifie que chaque lien mène à une vraie page et que chaque statut est l'un des 7.

| Module | § spec | Phase | Statut | Contenu actuel |
|---|---|---|---|---|
| Accueil / Dashboard | 9 | 1 | En développement | Centre de commande traçable, filtres période/établissement/groupe |
| Finance (résultat) | 10 | 2 | En développement | Résultat opérationnel estimé, ratios |
| Budget | 10 | 2 | Opérationnelle en production | Objectifs mensuels par établissement, budget contre réalisé estimé |
| Masse salariale | 10 | 2 | Développée (v0.82) | Masse salariale chargée estimée (planning publié, pointages, contrats × coefficient de charges patronales saisi, à valider par l'expert-comptable) dans le labor cost et le résultat, sans double comptage avec la paie saisie ; paramètres versionnés ; alerte masse salariale / CA. Estimation, pas la paie (`/finance/masse-salariale`) |
| Charges | 10 | 2 | En développement | Saisie, suppression tracée |
| Ventes | 13 | 2 | En développement | Import CSV ALTAIR v1, historique des lots |
| Groupe / Administration | 37 | 1 | En développement | Sociétés, participations, établissements, membres (lecture), audit |
| Intégrations (Connect) | 38 | 1 | En développement | Registre et états réels |
| Intelligence | 8 | 9 | En attente d'accès API (v0.33.0) | Assistant en lecture seule sur les moteurs d'ALTAIR (rapport, alertes, réservations, devis), clé Anthropic, plafond mensuel ; assistants spécialisés plus tard |
| Documents | 35 | 6 | En développement (v0.30.0) | Documents de l'établissement, échéances et alertes, renouvellement ; OCR plus tard |
| Conformité | 35 (cahier des charges §15) | 6 | En attente de validation réglementaire (v0.86) | `/conformite` : référentiel de 32 obligations sourcé (référence, origine dans le dépôt, date de vérification, statut de validation ; COMPLIANCE_REGISTER.md), toutes « à valider par un professionnel » et inactives ; profil réglementaire saisi par l'établissement ; état « non vérifiable » par défaut, vérifié avec un justificatif du module Documents ou non applicable déclaré ; suivi RH (`team.sensitive`) sur les dates saisies : titre de travail, prochaine visite médicale, DPAE. Pas de score ni de certification (K-126 à K-130) ; v0.87 : registre des demandes RGPD (dates saisies, aucun délai calculé), exports individuels salarié et client, modèles de registre et de mentions à valider par un professionnel (`/conformite/rgpd`, ADR-097) |
| Devis | 31 | 6 | En développement (v0.29.0) | Devis TTC, envoi, accord en ligne, acompte ; facturation dans Pennylane |
| Comptabilité (Pennylane) | 11 | 2 | En attente d'accès API (v0.28.0) | Lecture seule : factures fournisseurs/clients, transactions, comparaison avec ALTAIR ; accès réel à confirmer avec le jeton du pilote |
| Banque | 12 | 2 | En développement (v0.27.0) | Relevés CSV/OFX, classement, rapprochement, prévision ; connexion bancaire directe non commencée |
| Achats | 14 | 3 | En développement | Factures et avoirs fournisseurs (lignes, TVA par taux, contrôle du TTC imprimé, annulation tracée), synthèse par fournisseur/catégorie, historique et alertes de prix, intégration au résultat estimé. Bons de commande avec conditions fournisseur (minimum, frais de port, délai), réception et facture préremplie, demandes d'avoir. Import de mercuriales Excel/CSV (v0.12.0). v0.85 : seuil de hausse réglable (organisation, établissement ; défaut du cahier des charges 5 % sur 90 jours), hausse sur fenêtre glissante et impact annuel estimé, offres fournisseurs et comparatif au kg / litre / unité avec économie potentielle, contrôle commandé / reçu / facturé avec tolérance et alerte d'écart de réception. À venir : OCR, Negotiator |
| Fournisseurs | 14 | 3 | En développement | Fiches, délais de paiement, archivage, historique des pièces. À venir : catalogues, contrats |
| Stocks | 15 | 3 | En développement | Produits, stock en continu, seuils et alertes, pertes, export, inventaires figés, consommation réelle. Réceptions intégrées au stock. v0.84 : stock théorique (ventes × fiches, chiffre séparé), écart théorique / réel valorisé, rotation et alerte de surstock. v0.85 : transferts de stock entre établissements (coût de sortie de la méthode, mouvement figé et annulable, coût des marchandises du groupe inchangé). À venir : DLC |
| Menus | 16 | 3 | En développement | Fiches techniques, coût par portion, food cost, coefficient, marge, sous-recettes, allergènes. v0.84 : correspondance produits vendus ↔ fiches, menu engineering (popularité × marge, estimation de gestion). À venir : formules et menus composés (K-116), versionnement des fiches (K-115) |
| RH, Planning, Pointeuse | 17–19 | 4 | En développement (v0.34.0) | Salariés, contrats, documents, planning, heures réelles ; pointeuse sur borne avec code PIN, hors ligne, présences, écarts, report dans le planning (v0.34.0) ; badge/QR plus tard |
| HACCP | 20 | 5 | En développement | Équipements, relevés de température, contrôles à réception, tableau de bord (v0.20.0), nettoyage, check-lists, huiles (v0.21.0), traçabilité, températures produit, dossier PDF (v0.22.0) |
| Tâches | 21 | 5 | En développement | Tâches récurrentes, heure limite, cochées sur téléphone, retards en alerte (v0.23.0) |
| Maintenance | 22 | 5 | En développement | Registre des équipements, pannes avec photo, interventions et coûts, échéances (v0.23.0) |
| Gmail, Commercial, Devis, Documents, Automatisations | 30–35 | 6 | En développement (v0.38.0) | Envoi Gmail (v0.19.0), devis avec accord en ligne (v0.29.0), documents et échéances (v0.30.0), demandes commerciales avec relances et devis liés (v0.36.0), automatisations SI/ALORS avec arrêt d'urgence (v0.38.0), v0.88 : brouillons de commande, de demande d'avoir et de demande d'intervention à valider, déclencheurs financiers et de pointage (ADR-098) ; documents v0.87 : fichiers remplacés gardés, doublons exacts, date de préavis, sensibilité et journal des téléchargements, export ZIP (ADR-096, ADR-097) |
| Plan de salle | 27 | 7 | En développement (v0.26.0) | Éditeur de salles et de tables, état en direct |
| Réservations | 27 | 7 | En développement (v0.26.0) | Agenda, créneaux, tables, e-mails, service en direct |
| Clientèle (+ Voice) | 28–29 | 7 | En développement (v0.26.0) | Fiches clients, consentements, export, RGPD ; téléphonie non commencée |
| Studio, Réseaux sociaux, Réputation | 24–26 | 8 | En développement (v0.40.0) | Réputation : avis saisis ou importés, indicateurs, réponses préparées, alerte, QR code (v0.40.0) ; Studio et Réseaux sociaux non commencés |
| Marketing | 23 | 8 | En développement (v0.32.0) | Campagnes e-mail segmentées aux clients d'accord, désabonnement, résultats en réservations ; réseaux sociaux, avis, SMS plus tard |
| Rapports | 34 | 9 | En développement (v0.31.0) | Rapport de gestion PDF, exports CSV pour Excel, envoi automatique hebdomadaire ou mensuel ; v0.88 : rapport quotidien, nom, heure et jours d'envoi, PDF joint, notification dans ALTAIR (ADR-098) ; v0.89 : rapport journalier de fermeture `/rapports/fermeture` (par établissement et par jour, comparaisons J-1 / N-1, objectif du jour, PDF) et type « fermeture » des envois programmés (ADR-099) |
| Investissements | 36 | 10 | En développement (v0.37.0) | Simulations de rachat, travaux, ouverture : emprunt, amortissement, EBE retraité, DSCR, scénarios dégradés, variantes |

Les spécifications détaillées sont dans `docs/modules/`.
