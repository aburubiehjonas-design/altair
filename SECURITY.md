# Sécurité

## 1. En place (Phase 1)
- Mots de passe : argon2id (m = 19 Mio, t = 2, p = 1), 12 caractères min. avec lettres et chiffres, jamais stockés en clair.
- Temps de réponse égalisé pour les e-mails inconnus (pas d'énumération de comptes).
- Verrouillage 15 min après 5 échecs ; chaque échec, verrouillage et connexion est journalisé.
- Sessions : jeton aléatoire 256 bits en cookie `HttpOnly`, `SameSite=Lax`, `Secure` + préfixe `__Host-` en production ; seule l'empreinte SHA-256 est stockée ; expiration (12 h par défaut).
- CSRF : Server Actions Next.js (contrôle d'origine intégré) + SameSite.
- XSS : rendu React échappé ; aucun HTML utilisateur injecté.
- Injections SQL : requêtes paramétrées Drizzle uniquement.
- En-têtes : X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP ; `X-Powered-By` supprimé.
- Fichiers importés : 5 Mo, 50 000 lignes, extension .csv/.txt, décodage strict, jamais exécutés ni stockés.
- Autorisation côté serveur sur chaque page et action (`requirePage`, `assertPermission`, `requireEstablishment`).
- Isolation tenant : filtre `organization_id` dans tous les services ; tests d'intégration dédiés.
- Traçabilité : journal d'audit en ajout seul (trigger), ventes immuables, charges non modifiables, suppression logique avec motif.
- Secrets : `.env.local` hors Git ; `.env.example` sans valeur ; aucun secret en base dans `integration_connections`.

## 2. RBAC
| Rôle | Tableau de bord | Finance | Import ventes | Saisie charges | Suppr. charges | Structure (gérer) | Membres | Audit |
|---|---|---|---|---|---|---|---|---|
| Propriétaire, Administrateur | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Directeur | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ |
| Gérant | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| Comptable | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ |
| Chef de cuisine | ✓ | — | — | — | — | — | — | — |
| Employé | — | — | — | — | — | — | — | — |
| Lecture seule | ✓ | ✓ | — | — | — | — | — | — |
Tout rôle peut être restreint à une liste d'établissements.

## 3. Bloquants avant production (voir KNOWN_ISSUES)
Double authentification (TOTP), Content-Security-Policy avec nonce, limitation de débit par IP, Row Level Security,
chiffrement des secrets d'intégration (coffre ou KMS), sauvegardes chiffrées + test de restauration, gestion des invitations
et réinitialisation de mot de passe, politique de conservation RGPD, analyse de dépendances en CI, test d'intrusion.
