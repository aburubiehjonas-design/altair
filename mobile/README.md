# Applications des stores ALTAIR

Cinq applications séparées, une par module (demande du porteur du 11/12/2026) :

| Store | Identifiant (définitif) | Ouvre | Pages permises |
|---|---|---|---|
| ALTAIR - HACCP | `fr.ajm.altair.haccp` | `/haccp` | HACCP, maintenance, tâches |
| ALTAIR - PLANNING | `fr.ajm.altair.planning` | `/planning` | planning, équipe, RH, espace salarié |
| ALTAIR - MARKETING | `fr.ajm.altair.marketing` | `/mes-fichiers` | fichiers (menus, affiches), Google, réseaux sociaux |
| ALTAIR - POINTEUSE | `fr.ajm.altair.pointeuse` | `/pointeuse` | pointeuse, pointage du salarié |
| ALTAIR - COMMANDE | `fr.ajm.altair.commande` | `/achats/accueil` | achats, fournisseurs, stocks, fiches techniques |

Liste unique : `src/lib/pwa/store-apps.json` (lue par le site et par le générateur).

## Fonctionnement

- Chaque application est un projet [Capacitor](https://capacitorjs.com) qui ouvre le site ALTAIR sur son module et ajoute
  `AltairApp/<code>` à son user-agent.
- Le site garde l'application dans son module (`src/proxy.ts`) : « / » ouvre la page de départ, une page d'un autre
  module ouvre `/hors-application` (explication + retour). Le menu ne montre que les pages du module ; la connexion ne
  propose ni l'inscription ni le site vitrine (Apple : pas de création de compte dans l'application).
- Bouton « Restaurant » en haut : un gérant de groupe change d'établissement (choix retenu, relu par `loadScope`) ou de
  société avec un seul compte. Un salarié ou une tablette liée n'a qu'un restaurant : pas de bouton.
- Natif : icône et écran de démarrage aux couleurs du module, barre d'état, écran « Pas de connexion » avec retour
  automatique (`mobile/www/offline.html`), appareil photo (raison affichée par l'iPhone), iPad et tablettes Android.

## Générer et compiler

Il faut Node.js 24 (Capacitor 9).

```bash
node mobile/scripts/build-app.mjs haccp            # Android + iPhone
node mobile/scripts/build-app.mjs commande --android
BUILD_NUMBER=12 node mobile/scripts/build-app.mjs planning --ios
```

Sortie : `mobile/build/<code>/` (jamais commité). La CI (`.github/workflows/mobile.yml`) compile les cinq applications
à chaque changement : APK de test Android téléchargeables dans l'onglet Actions, compilation iPhone pour le simulateur.

Dépendances figées (v0.619, ARC-22) : les versions sont dans `mobile/dependances.json` et tout l'arbre installé est
verrouillé dans `mobile/lock/<variante>/package-lock.json` (avec ou sans le module de notifications) ; `build-app.mjs`
installe avec `npm ci`. Pour changer une version : modifier `mobile/dependances.json`, lancer
`node mobile/scripts/verrouiller.mjs`, committer `mobile/lock/`.

## Comptes (vérifiés le 11/12/2026)

- Google Play : compte organisation **KLENCIO** (choix du porteur) ; pas de test fermé de 14 jours (règle réservée aux
  comptes personnels).
- Apple : équipe **AJM (FR)**.
- Diffusion : **France uniquement** sur les deux stores (porteur, 11/12/2026).

## Publier (production directe, France uniquement : choix du porteur du 11/12/2026)

Onglet Actions › « Publier les applications » › Run workflow (`.github/workflows/publish-mobile.yml`).

**Apple (équipe AJM)** — secrets `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`, `APPLE_API_KEY_P8` (contenu du .p8), `APPLE_TEAM_ID`.
1. Étape `apple-identifiants` : enregistre les 5 identifiants (`mobile/scripts/apple-register.mjs`, API App Store Connect).
2. Le porteur crée les 5 fiches dans App Store Connect (« + » › Nouvelle app, iOS, nom, français, identifiant de lot de la liste, SKU = l'identifiant).
3. Étape `apple` : compile, signe (signature gérée par Apple, clé « Admin ») et envoie chaque version vers App Store Connect.
4. Dans chaque fiche : textes de `mobile/store/<code>.md`, captures, confidentialité, disponibilité France, puis « Soumettre pour vérification ».

**Google Play (organisation KLENCIO)** — secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` (clé d'envoi, alias `upload`).
1. Étape `google` : fichiers `ALTAIR-<code>.aab` signés, téléchargeables dans l'exécution.
2. Play Console › l'application › Production › Créer une release › déposer le .aab (signature d'application par Google
   acceptée), pays : France, puis fiche, questionnaires et « Envoyer pour examen ».

Les mises à jour du site arrivent seules dans les applications ; une nouvelle version store n'est utile que si l'icône,
le nom, l'adresse, une autorisation ou un module natif change.

## Adresse (v0.414, APP-001)

Les applications ouvrent `https://altair.paris` ; `altair.klencio.fr` reste permise (`legacyHosts`). Après la mise à jour,
chacun se reconnecte une fois et un appareil partagé se réappaire une fois (témoins liés à l'adresse, K-474).

## Notifications sur le téléphone (v0.414, APP-003)

Le Web Push du navigateur ne fonctionne pas dans une application : les notifications passent par Firebase (Android) et
par le service d'Apple (iPhone), gratuits. Mise en route, une seule fois, par le porteur (aucun mot de passe à donner) :

1. **Firebase** (console.firebase.google.com, compte Google) : créer le projet « ALTAIR », y ajouter les 5 applications
   Android (identifiants de la liste), télécharger `google-services.json` (il contient les 5) ; dans Paramètres du projet ›
   Comptes de service, « Générer une nouvelle clé privée » (fichier JSON).
2. **Apple** (developer.apple.com › Certificates, Identifiers & Profiles › Keys, équipe AJM) : nouvelle clé avec « Apple
   Push Notifications service (APNs) », télécharger le `.p8` et noter son identifiant (10 caractères).
3. **GitHub** › Settings › Secrets › Actions : `ANDROID_GOOGLE_SERVICES_JSON` (contenu de google-services.json),
   `ALTAIR_FCM_SERVICE_ACCOUNT` (contenu du JSON du compte de service), `ALTAIR_APNS_KEY_P8` (contenu du .p8),
   `ALTAIR_APNS_KEY_ID`. Le déploiement suivant les écrit dans le `.env` du serveur.
4. Actions › « Publier les applications » : étape `apple-notifications` (active la capacité sur les 5 identifiants), puis
   `apple` et `google` avec « notifications : oui ».

Dans l'application, un bandeau propose une fois « Recevoir les alertes sur ce téléphone ? » ; Notifications › Préférences
a aussi « Activer sur ce téléphone ». Les sujets (HACCP en retard, planning…) se règlent dans les mêmes préférences.

## Ce qui reste

La procédure vraie est celle de « Publier » ci-dessus (audit APP-11) : Apple reçoit chaque version dans App Store Connect
(TestFlight), où le porteur la soumet ; Google reçoit un .aab signé que le porteur dépose lui-même dans Play Console. Il
reste un compte de démonstration pour les vérificateurs Apple et Google (champ « Infos de connexion » de la fiche), dans
un restaurant de test sans données réelles.

Risque connu : Apple refuse parfois les applications qui ressemblent à un site (règle 4.2) ou plusieurs applications
très proches (règle 4.3). Les ajouts natifs ci-dessus et un module distinct par application réduisent ce risque ; en
cas de refus, réponse dans App Store Connect ou regroupement en une seule application.
