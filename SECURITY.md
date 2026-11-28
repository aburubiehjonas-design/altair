# Sécurité

## 1. En place (Phase 1)
- Mots de passe : argon2id (m = 19 Mio, t = 2, p = 1), 12 caractères min. avec lettres et chiffres, jamais stockés en clair.
- Temps de réponse égalisé pour les e-mails inconnus (pas d'énumération de comptes).
- Verrouillage 15 min après 5 échecs ; chaque échec, verrouillage et connexion est journalisé.
- Limitation de débit par adresse IP : au-delà de 20 échecs (mot de passe ou code 2FA) en 15 minutes, l'IP est refusée 15 minutes (table `auth_throttle`). L'IP vient de `X-Forwarded-For`, réécrit par Nginx avec `$remote_addr` (non falsifiable par le client).
- Double authentification TOTP (RFC 6238, 6 chiffres, 30 s, ±1 pas) : secret de 160 bits chiffré en AES-256-GCM (`ALTAIR_ENCRYPTION_KEY`, générée sur le serveur par `deploy.sh`), activation confirmée par un premier code, anti-rejeu (dernier pas accepté mémorisé, mise à jour conditionnelle), défi de connexion haché valable 5 minutes et limité à 5 essais, 10 codes de secours à usage unique (empreinte SHA-256 seulement), activation/désactivation/régénération soumises au mot de passe actuel et journalisées. Bandeau d'alerte tant qu'elle n'est pas activée (hors démo).
- Changement de mot de passe depuis `/profil` : mot de passe actuel exigé, politique appliquée, autres sessions fermées. Liste des sessions ouvertes et fermeture des autres sessions.
- Sessions : jeton aléatoire 256 bits en cookie `HttpOnly`, `SameSite=Lax`, `Secure` + préfixe `__Host-` en production ; seule l'empreinte SHA-256 est stockée ; expiration (12 h par défaut).
- CSRF : Server Actions Next.js (contrôle d'origine intégré) + SameSite.
- XSS : rendu React échappé ; aucun HTML utilisateur injecté.
- Injections SQL : requêtes paramétrées Drizzle uniquement.
- En-têtes : X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP, HSTS (1 an, sous-domaine seul) ; `X-Powered-By` supprimé.
- Content-Security-Policy avec nonce unique par requête (`src/proxy.ts`) : `script-src 'self' 'nonce-…' 'strict-dynamic'`, `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self'`, `base-uri 'self'`. Styles en ligne autorisés (attributs `style` de React ; aucune exécution de code possible). Vérifiée sans violation par le test e2e.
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
Row Level Security,
chiffrement des secrets d'intégration (coffre ou KMS), sauvegardes chiffrées + test de restauration, gestion des invitations
et réinitialisation de mot de passe, politique de conservation RGPD, analyse de dépendances en CI, test d'intrusion.
