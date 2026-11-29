# Registre des modules

Source de vérité applicative : `src/lib/modules/registry.ts` (affiché dans la barre latérale avec la phase prévue).
Statuts : **Partiel** = fondation utilisable ; **Non commencé** = page d'information uniquement, aucune action.

| Module | § spec | Phase | Statut | Contenu actuel |
|---|---|---|---|---|
| Accueil / Dashboard | 9 | 1 | Partiel | Centre de commande traçable, filtres période/établissement/groupe |
| Finance (résultat) | 10 | 2 | Partiel | Résultat opérationnel estimé, ratios |
| Budget | 10 | 2 | Opérationnel | Objectifs mensuels par établissement, budget contre réalisé estimé |
| Charges | 10 | 2 | Partiel | Saisie, suppression tracée |
| Ventes | 13 | 2 | Partiel | Import CSV ALTAIR v1, historique des lots |
| Groupe / Administration | 37 | 1 | Partiel | Sociétés, participations, établissements, membres (lecture), audit |
| Intégrations (Connect) | 38 | 1 | Partiel | Registre et états réels |
| Intelligence | 8 | 9 | Partiel (v0.33.0) | Assistant en lecture seule sur les moteurs d'ALTAIR (rapport, alertes, réservations, devis), clé Anthropic, plafond mensuel ; assistants spécialisés plus tard |
| Documents | 35 | 6 | Partiel (v0.30.0) | Documents de l'établissement, échéances et alertes, renouvellement ; OCR plus tard |
| Devis | 31 | 6 | Partiel (v0.29.0) | Devis TTC, envoi, accord en ligne, acompte ; facturation dans Pennylane |
| Comptabilité (Pennylane) | 11 | 2 | Partiel (v0.28.0) | Lecture seule : factures fournisseurs/clients, transactions, comparaison avec ALTAIR ; accès réel à confirmer avec le jeton du pilote |
| Banque | 12 | 2 | Partiel (v0.27.0) | Relevés CSV/OFX, classement, rapprochement, prévision ; connexion bancaire directe non commencée |
| Achats | 14 | 3 | Partiel | Factures et avoirs fournisseurs (lignes, TVA par taux, contrôle du TTC imprimé, annulation tracée), synthèse par fournisseur/catégorie, historique et alertes de prix, intégration au résultat estimé. Bons de commande avec conditions fournisseur (minimum, frais de port, délai), réception et facture préremplie, demandes d'avoir. Import de mercuriales Excel/CSV avec alerte de hausse > 20 % (v0.12.0). À venir : OCR, Negotiator |
| Fournisseurs | 14 | 3 | Partiel | Fiches, délais de paiement, archivage, historique des pièces. À venir : catalogues, contrats |
| Stocks | 15 | 3 | Partiel | Produits, stock en continu, seuils et alertes, pertes, export, inventaires figés, consommation réelle. Réceptions intégrées au stock. À venir : DLC, stock théorique par les ventes |
| Menus | 16 | 3 | Partiel | Fiches techniques, coût par portion, food cost, coefficient, marge. À venir : sous-recettes, allergènes structurés, menu engineering |
| RH, Planning, Pointeuse | 17–19 | 4 | Partiel (v0.34.0) | Salariés, contrats, documents, planning, heures réelles ; pointeuse sur borne avec code PIN, hors ligne, présences, écarts, report dans le planning (v0.34.0) ; badge/QR plus tard |
| HACCP | 20 | 5 | Partiel | Équipements, relevés de température, contrôles à réception, tableau de bord (v0.20.0), nettoyage, check-lists, huiles (v0.21.0), traçabilité, températures produit, dossier PDF (v0.22.0) |
| Tâches | 21 | 5 | Partiel | Tâches récurrentes, heure limite, cochées sur téléphone, retards en alerte (v0.23.0) |
| Maintenance | 22 | 5 | Partiel | Registre des équipements, pannes avec photo, interventions et coûts, échéances (v0.23.0) |
| Gmail, Commercial, Devis, Documents, Automatisations | 30–35 | 6 | Partiel (v0.38.0) | Envoi Gmail (v0.19.0), devis avec accord en ligne (v0.29.0), documents et échéances (v0.30.0), demandes commerciales avec relances et devis liés (v0.36.0), automatisations SI/ALORS avec arrêt d'urgence (v0.38.0) |
| Plan de salle | 27 | 7 | Partiel (v0.26.0) | Éditeur de salles et de tables, état en direct |
| Réservations | 27 | 7 | Partiel (v0.26.0) | Agenda, créneaux, tables, e-mails, service en direct |
| Clientèle (+ Voice) | 28–29 | 7 | Partiel (v0.26.0) | Fiches clients, consentements, export, RGPD ; téléphonie non commencée |
| Studio, Réseaux sociaux, Réputation | 24–26 | 8 | Partiel (v0.40.0) | Réputation : avis saisis ou importés, indicateurs, réponses préparées, alerte, QR code (v0.40.0) ; Studio (v0.79.0) : visuels menu du jour, plat, événement, avis aux couleurs de l'établissement, export PNG Instagram/Facebook |
| Marketing | 23 | 8 | Partiel (v0.32.0) | Campagnes e-mail segmentées aux clients d'accord, désabonnement, résultats en réservations ; réseaux sociaux, avis, SMS plus tard |
| Rapports | 34 | 9 | Partiel (v0.31.0) | Rapport de gestion PDF, exports CSV pour Excel, envoi automatique hebdomadaire ou mensuel ; pièce jointe et .xlsx plus tard |
| Investissements | 36 | 10 | Partiel (v0.37.0) | Simulations de rachat, travaux, ouverture : emprunt, amortissement, EBE retraité, DSCR, scénarios dégradés, variantes |

Les spécifications détaillées sont dans `docs/modules/`.
