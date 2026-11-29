# Feuille de route

| Phase | Contenu | État |
|---|---|---|
| 0 | Recherche, architecture, spécifications, vérification des API | **Largement fait** — API Pennylane/Cashpad documentées mais non vérifiées avec les accès réels |
| 1 | Infrastructure, base, authentification, permissions, multi-sociétés, design system, navigation | **Fait en grande partie** — 2FA, CSP et limitation de débit faites (v0.4.0) ; restent invitations, rôles dans l'interface, RLS |
| 2 | Moteur financier, Cashpad, Pennylane, imports, rapprochements | **Commencée** — moteur + import CSV + résultat estimé faits ; banque et trésorerie (relevés CSV/OFX, rapprochement, prévision) v0.27.0 ; Pennylane en lecture seule v0.28.0 (à confirmer avec un jeton réel) |
| 3 | Achats, fournisseurs, stocks, fiches techniques | **Partielle** — achats et fournisseurs (v0.5.0), stocks et fiches techniques (v0.6.0), produits et pertes (v0.7.0), commandes et réceptions (v0.8.0), demandes d'avoir (v0.9.0), écrans téléphone et installation sur l'écran d'accueil (v0.10.0), recettes complètes (v0.11.0), valorisation CUMP/FIFO, mercuriales et alertes (v0.12.0) livrés ; stock théorique et menu engineering à venir |
| 4 | RH, planning, pointeuse | **Commencée** — fiches salariés, contrats et avenants, registre du personnel (v0.13.0), planning avec alertes HCR (v0.14.0), heures réelles et budget vs réel (v0.15.0), contrats, avenants, attestations et certificats en PDF (v0.16.0), espace salarié, demandes d'absence et messagerie (v0.17.0), documents générés depuis les modèles du porteur : contrats par poste, extras, attestations de travail, avenants, avertissements, période d'essai, acompte (v0.18.0), e-mails depuis Gmail et signature électronique des documents (v0.19.0) : lot 4 terminé ; pointeuse sur borne avec code PIN et hors ligne (v0.34.0) |
| 5 | HACCP, tâches, maintenance | **Livrée** — relevés de température, contrôles à réception et tableau de bord HACCP sur téléphone (v0.20.0), plan de nettoyage, check-lists et huiles de friture (v0.21.0), traçabilité avec photo, températures produit et dossier HACCP en PDF (v0.22.0), tâches planifiées, maintenance et compte Cuisine (v0.23.0) |
| 6 | Gmail, documents, devis, commercial, automatisations | **Livrée** — envoi Gmail (v0.19.0), devis avec accord en ligne (v0.29.0), documents et échéances (v0.30.0), commercial (v0.36.0), automatisations (v0.38.0), formulaire public de demande (v0.60.0) |
| 7 | Réservations, plan de salle, CRM, téléphonie | **Lot 6 terminé** — plan de salle modifiable (v0.24.0), réservations avec agenda, créneaux, horaires, exceptions, provenance et e-mails (v0.25.0), service en direct sur le plan et fiches clients avec consentements et RGPD (v0.26.0) ; acomptes, réservation en ligne, plateformes et téléphonie plus tard |
| 8 | Marketing, studio IA, réseaux sociaux, réputation | **Commencée** — campagnes e-mail (v0.32.0), réputation (v0.40.0, thèmes des avis v0.46.0), Studio de visuels sans service payant (v0.79.0) ; reste Réseaux sociaux |
| 9 | Intelligence centrale, prévisions, audit | À faire |
| 10 | Consolidation groupe, investissements, commercialisation | **Commencée** — simulations d'investissement (v0.37.0) |
| 11 | Applications mobiles, partenaires, international | À faire |

## Prochaines étapes recommandées (ordre)
1. ✓ En ligne sur https://altair.klencio.fr (28/11/2026), déploiement automatique à chaque push sur `main`. Données fictives uniquement tant que K-001/K-002/K-004 ne sont pas levés.
2. ✓ Lot 1 « sécurité du compte » (v0.4.0) : profil, mot de passe, 2FA, CSP, limitation de débit. Reste de la Phase 1 : invitations, rôles dans l'interface, RLS.
3. Plan par lots validé avec le porteur le 28/11 : 2) achats et fournisseurs, 3) stocks et fiches techniques, 4) équipe et planning, 5) HACCP/tâches/maintenance, 6) réservations/plan de salle/clientèle, 7) banque et trésorerie puis Pennylane, 8) documents/devis/rapports, puis marketing et IA.
4. Obtenir un export Cashpad réel anonymisé → mappage dédié ; demander à Cashpad l'existence d'une API partenaire.
5. Connecteur Pennylane lecture seule livré (v0.28.0) : le porteur crée un jeton « Lecture seule » dans Pennylane et le colle dans `/banque/pennylane` (chiffré en base) ; confirmer les listes au premier essai réel.
6. ✓ Lot 8 terminé (v0.29.0 à v0.31.0) : devis, documents et échéances, rapports programmés. Marketing (v0.32.0) et assistant IA (v0.33.0) livrés en première étape.
7. ✓ Boîte à idées (v0.35.0) : idées, problèmes et questions depuis chaque écran, votes, statuts, notifications, idées livrées dans les Nouveautés. Lot 2 (v0.39.0) : feuille de route interne, micro-questions après usage, Testeurs ALTAIR. Lot 3 (v0.41.0) : entraide, contributeurs, ambassadeurs. Open source : décision du porteur.
8. Budgets mensuels et comparaison N-1 dans le moteur financier ; remises/annulations/avoirs.
