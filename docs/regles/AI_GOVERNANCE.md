# Gouvernance de l'IA

**Phase 1 : aucune IA n'est intégrée.** Aucun appel à un fournisseur, aucune donnée transmise.

## Principes retenus pour la Phase 9
- L'IA ne calcule jamais un chiffre financier : elle appelle les outils déterministes (`src/lib/finance`) et cite les `Figure` retournées.
- Quatre niveaux d'autonomie : 1 observation, 2 recommandation/brouillon, 3 exécution après validation humaine, 4 exécution automatique dans un périmètre explicitement autorisé (plafonds, liste blanche d'actions).
- Les permissions de l'utilisateur s'appliquent à l'assistant (même `AccessContext`).
- Contenus externes (e-mails, factures, pages web) = données, jamais instructions ; aucun outil d'action n'est accessible depuis un contenu externe sans validation.
- Chaque recommandation : données, sources, hypothèses, impact estimé, niveau de confiance.
- Couche d'abstraction fournisseur (Claude, OpenAI, Gemini…), budgets et quotas par organisation, journalisation des appels.
- Décisions RH, contractuelles, comptables et paiements : validation humaine obligatoire, sans exception.
