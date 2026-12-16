# Cahier des charges maître — ALTAIR Restaurant Operating System (version fondatrice 1.0)

Synthèse structurée du cahier des charges remis par le porteur du projet le 27/11/2026 (48 sections).
Le texte intégral original doit être conservé dans `docs/source/cahier-des-charges-v1.0.md` (à déposer tel quel ; voir TASKS T-001).
En cas de divergence, le texte original fait foi.

## Identité (§1–2)
ALTAIR — Restaurant Operating System. « Tout voir. Tout comprendre. Tout anticiper. » / « See everything. Understand everything. Anticipate everything. »
Logo : aigle majestueux, moderne, minimaliste, ailes déployées. Palette : noir profond, bleu nuit, bleu électrique, argent métallique, blanc ; modes sombre et clair.

## Vision et périmètre (§3–4)
Système nerveux central réunissant les fonctions de ~30 logiciels (caisse, RH, achats, comptabilité, trésorerie, marketing, réservations, CRM, GED, automatisation…),
fonctionnalités originales sans copie de code ni de marque. Web d'abord (PC/Mac), responsive, PWA, mobiles natifs ensuite ; multi-utilisateurs, multi-sociétés,
multi-restaurants, consolidation groupe, SaaS commercialisable. Pilote : un établissement parisien et la holding AJM avec ses participations. Rien de codé en dur.

## Architecture (§5) et règles absolues (§6)
Monolithe modulaire, TypeScript strict, PostgreSQL, ORM, files de tâches, API REST documentée, webhooks sécurisés, CI, tests, observabilité, hébergement UE ;
environnements dev / test / préprod / prod séparés. Interdits : inventer chiffres, données ou API ; simuler une connexion ; boutons inutilisables ; masquer les erreurs ;
mots de passe en clair ; clés exposées ; IA comme moteur comptable ; suppression financière sans trace ; déploiement non testé.
Chaque fonctionnalité : validation, erreurs, permissions, tests, documentation, historique, états chargement/vide/échec, critères d'acceptation.

## Moteur financier (§7)
Calculs déterministes en Decimal ; HT/TTC/TVA, remises, avoirs, arrondis, commissions, acomptes, paiements partiels, amortissements, provisions, marges, ratios.
Chaque chiffre : source, formule, période, date de synchro, justificatif, fiabilité, statut. Six statuts de données. Jamais d'estimation présentée comme comptable.

## Intelligence (§8, §41)
Assistant central + 20 assistants spécialisés (CEO, CFO, COO, Accountant, Controller, HR, Buyer, Negotiator, Chef, Stock, Quality, Marketing, Creative, Sales,
Reservation, Concierge, Legal, Auditor, Investment, Security). Multi-fournisseurs, RAG avec citations, outils déterministes, 4 niveaux d'autonomie,
protection contre les injections d'instructions, validation humaine des actions sensibles.

## Modules (§9–§39)
| § | Module | Points clés |
|---|---|---|
| 9 | Dashboard | KPI du jour, CA HT/TTC, résultat estimé, marges, masse salariale, coût matière, trésorerie, couverts, panier, réservations, stocks, factures, avis, alertes ; granularités minute→année ; N-1/N-2/budget ; modes directeur/gérant/comptable/chef/groupe |
| 10 | Finance | Compte de résultat analytique, budgets, écarts, seuil de rentabilité, prime/food/beverage/labor cost, rentabilités, simulations, allocations analytiques configurables |
| 11 | Pennylane | Référence comptable officielle ; synchro banques, factures, écritures, TVA ; OCR des factures avec lignes détaillées ; pas de comptabilité parallèle contradictoire |
| 12 | Banque | Comptes, soldes, prévisions 7/30/90/365 j, rapprochements, anomalies ; paiements soumis à autorisation |
| 13 | Cashpad | Caisse officielle ; tickets, TVA, paiements, remises, annulations, couverts ; import CSV/Excel à défaut d'API ; données fiscales jamais modifiées |
| 14 | Achats | Fournisseurs, prix, comparaisons à l'unité, devis, commandes, réception, litiges, avoirs, ALTAIR Negotiator ; aucun engagement sans autorisation |
| 15 | Stocks | Inventaires, DLC/DDM, FIFO/FEFO, pertes, transferts, théorique vs réel |
| 16 | Menus | Fiches techniques, coûts, allergènes, menu engineering, recalcul automatique |
| 17–19 | RH, Pointeuse, Planning | Convention HCR, contrats, variables de paie (jamais présentées comme bulletin officiel), pointage PIN/badge/QR hors ligne, planning optimisé validé par un responsable |
| 20–22 | HACCP, Tâches, Maintenance | PMS, relevés (jamais inventés), traçabilité, checklists, équipements |
| 23–26 | Marketing, Studio, Réseaux, Réputation | ROI connecté aux ventes, création IA représentative, publication multicanal avec validation, avis sans faux avis |
| 27–29 | Réservations, Voice, CRM | Moteur transactionnel sans double réservation, acomptes, no-shows, assistant téléphonique transparent, CRM avec consentements |
| 30–31 | Mail 360, Commercial | Gmail OAuth multicomptes, modèles, envois programmés côté serveur ; pipeline groupes en 16 étapes du mail au devis signé |
| 32–35 | Website, Automation, Reporting, Documents | Générateur de site, moteur SI/ALORS avec arrêt d'urgence et anti-boucles, rapports programmés, GED avec OCR |
| 36–37 | Investissements, Groupe | Simulations d'acquisition, DSCR, EBE ; centaines d'établissements, consolidation, isolation des données |
| 38 | Connect | Centre d'intégrations documenté par connecteur ; jamais d'API supposée |
| 39 | Audit | Détection d'anomalies avec dossiers ; une anomalie n'est jamais une preuve de fraude |

## Transverse (§40–47)
Sécurité (2FA, RBAC, isolation, RLS, chiffrement, audit, sauvegardes, OWASP, RGPD) ; interface à 33 univers, recherche globale, assistant permanent,
notifications, tableaux exportables, accessibilité ; stratégie de tests complète ; 21 documents permanents ; 12 phases (0 à 11) testées successivement ;
commercialisation (abonnements, quotas, marque blanche, ALTAIR Dining) ; objectifs de performance mesurés, non promis.

## Première mission (§48)
17 étapes : inspection, versions, cahier des charges et registre, architecture et modèle de données, projet et documentation, identité et logo,
design system, authentification et permissions, multi-sociétés, dashboard avec données de démo identifiées, ALTAIR Connect, moteur financier,
parcours import ventes → charges → résultat estimé, tests, lancement local, vérification, compte rendu. Aucun achat, envoi réel ou déploiement public sans autorisation.
