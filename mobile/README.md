# Applications des stores ALTAIR

Cinq applications séparées, une par module (demande du porteur du 11/12/2026) :

| Store | Identifiant (définitif) | Ouvre | Pages permises |
|---|---|---|---|
| ALTAIR - HACCP | `fr.ajm.altair.haccp` | `/haccp` | HACCP, maintenance, tâches |
| ALTAIR - PLANNING | `fr.ajm.altair.planning` | `/planning` | planning, équipe, RH, espace salarié |
| ALTAIR - MARKETING | `fr.ajm.altair.marketing` | `/ma-carte` | carte, affichage, Google, réseaux sociaux |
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

## Comptes (vérifiés le 11/12/2026)

- Google Play : compte organisation **KLENCIO** (choix du porteur) ; pas de test fermé de 14 jours (règle réservée aux
  comptes personnels).
- Apple : équipe **AJM (FR)**. Exclure la Chine continentale des pays de diffusion (déclarations AIGC et sécurité).

## Ce qui reste (lot 2, avec l'accord du porteur)

1. Le porteur crée les 5 fiches d'application dans App Store Connect (bouton « + ») et dans Play Console
   (« Créer une application »), avec les textes de `mobile/store/<code>.md`.
2. Le porteur crée lui-même les clés d'envoi et les colle dans GitHub (Settings › Secrets) : clé API App Store Connect
   (rôle « App Manager ») et compte de service Google Play. Aucun mot de passe n'est jamais demandé.
3. La CI signe et envoie les versions en **test** (TestFlight, test interne Google Play). La mise en production reste un
   clic du porteur dans chaque console.
4. Compte de démonstration pour les vérificateurs Apple et Google (identifiant à saisir dans la fiche, champ « Infos
   de connexion »), dans un restaurant de test sans données réelles.

Risque connu : Apple refuse parfois les applications qui ressemblent à un site (règle 4.2) ou plusieurs applications
très proches (règle 4.3). Les ajouts natifs ci-dessus et un module distinct par application réduisent ce risque ; en
cas de refus, réponse dans App Store Connect ou regroupement en une seule application.
