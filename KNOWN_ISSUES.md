# Problèmes connus et limites

| Id | Gravité | Description | Contournement / plan |
|---|---|---|---|
| K-001 | Bloquant prod | Pas de double authentification | T-003 |
| K-002 | Bloquant prod | Pas de Content-Security-Policy (script d'initialisation du thème en ligne) | T-007 : CSP avec nonce |
| K-003 | Élevée | Isolation tenant applicative uniquement (pas de RLS) | Tests d'intégration en place ; T-006 |
| K-004 | Élevée | Pas de limitation de débit par IP (seulement verrouillage par compte) | T-007 |
| K-005 | Moyenne | Un lot d'import ne peut pas encore être annulé | T-008 ; en attendant, corriger via la base avec trace manuelle (RUNBOOK) |
| K-006 | Moyenne | Invitations, réinitialisation de mot de passe et gestion des rôles absentes de l'interface | Script `pnpm db:create-admin` ; T-004/T-005 |
| K-007 | Moyenne | Charges proratisées en jours calendaires uniquement ; pas de TVA non récupérable | FINANCIAL_RULES §8 |
| K-008 | Info | Format d'export Cashpad non analysé ; seul le format ALTAIR v1 est accepté | T-009 |
| K-009 | Info | Le seed démo ne se réinitialise pas (triggers d'audit) : recréer la base de dev | RUNBOOK |
| K-010 | Info | Comparaisons N-1, budget et granularité horaire non implémentées | Phase 2 |
| K-012 | Moyenne | Sauvegardes stockées sur le même VPS | Activer la sauvegarde OVH et copier vers Object Storage (T-012) |
| K-013 | Info | Pas encore de supervision externe | T-013 |
| K-011 | Info | Le texte intégral du cahier des charges n'est pas encore versionné (synthèse uniquement) | T-001 |
| K-014 | Info | Serveur partagé avec Klencio : le jeton `/installation` reste dans `.env` après création du compte (sans effet, la page se ferme) | Le retirer du `.env` après la première connexion |
| K-015 | Moyenne | `/home/altair/.ssh/authorized_keys` contient encore 2 anciennes clés de déploiement (l'une affichée dans un terminal local le 28/11, l'autre sans clé privée), restreintes au compte altair | Révocation reportée par décision du porteur ; T-014 |
| K-016 | Info | Actions GitHub sur Node 20 (déprécié) | T-015 |
