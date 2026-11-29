# Sécurité

## 1. En place (Phase 1)
- Mots de passe : argon2id (m = 19 Mio, t = 2, p = 1), 12 caractères min. avec lettres et chiffres, jamais stockés en clair.
- Temps de réponse égalisé pour les e-mails inconnus (pas d'énumération de comptes).
- Verrouillage 15 min après 5 échecs ; chaque échec, verrouillage et connexion est journalisé.
- Limitation de débit par adresse IP : au-delà de 20 échecs (mot de passe ou code 2FA) en 15 minutes, l'IP est refusée 15 minutes (table `auth_throttle`). L'IP vient de `X-Forwarded-For`, réécrit par Nginx avec `$remote_addr` (non falsifiable par le client).
- Double authentification TOTP (RFC 6238, 6 chiffres, 30 s, ±1 pas) : secret de 160 bits chiffré en AES-256-GCM (`ALTAIR_ENCRYPTION_KEY`, générée sur le serveur par `deploy.sh`), activation confirmée par un premier code, anti-rejeu (dernier pas accepté mémorisé, mise à jour conditionnelle), défi de connexion haché valable 5 minutes et limité à 5 essais, 10 codes de secours à usage unique (empreinte SHA-256 seulement), activation/désactivation/régénération soumises au mot de passe actuel et journalisées. Bandeau d'alerte tant qu'elle n'est pas activée (hors démo).
- Changement de mot de passe depuis `/profil` : mot de passe actuel exigé, politique appliquée, autres sessions fermées. Liste des sessions ouvertes et fermeture des autres sessions.
- Inscription publique (`/inscription`, `src/lib/services/signup.ts`) : compte inutilisable avant confirmation de l'adresse (lien 24 h à usage unique, empreinte SHA-256 seule en base, jeton dans le fragment d'URL, confirmation avec le lien ET le mot de passe choisi à l'inscription, 5 essais par lien, sessions et liens du compte fermés à la confirmation) ; nouvelle inscription sur une adresse non confirmée = remplace l'ancienne ; inscription non confirmée libérée si une organisation invite l'adresse ; e-mail sans texte saisi par le visiteur ; limite globale de 30 e-mails d'inscription par heure et 150 par 24 h dans la boîte de la plateforme (alerte au journal) ; « mot de passe oublié » jamais envoyé par cette boîte ; 5 inscriptions par heure et par IP, 3 liens par heure et par compte, 2 avertissements par 24 h et par adresse ; champ piège, temps de saisie minimum (marque horaire chiffrée AES-256-GCM, liée à l'adresse IP), longueur maximale de chaque champ ; même réponse que l'adresse soit déjà inscrite ou non (l'adresse existante reçoit un avertissement, aucun rattachement) ; inscription fermable (`platform_settings.signup_open`) et fermée d'office sans boîte d'envoi de la plateforme ; comptes jamais confirmés effacés après 7 jours.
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
- Ventes enrichies (v0.83) : lignes de paiement immuables (trigger `sales_payments_immutable`), comme les lignes de vente. La colonne « serveur » du format v2 est une **donnée personnelle de salarié** : ventes par serveur détaillées seulement avec « team.view » (page Résultat, export « Ventes (lignes) », où le nom devient « Non communiqué ») ; reste déductible avec un seul serveur (K-114). Familles de reporting modifiables seulement par un membre sans restriction d'établissement (ADR-087) ; chaque réglage de ventes est inscrit au journal d'audit.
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
