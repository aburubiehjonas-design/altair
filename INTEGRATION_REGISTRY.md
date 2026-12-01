# Registre des intégrations

Règle : aucune capacité n'est considérée comme disponible sans vérification datée. Code : `src/lib/integrations/registry.ts`.
Légende vérification : **V** vérifiée par un appel réel · **D** documentée publiquement, accès non vérifié · **?** non confirmée.

| Connecteur | Priorité | Phase | API officielle | Vérif. | Authentification | Mode de secours | État |
|---|---|---|---|---|---|---|---|
| Pennylane | 1 | 2 | API publique v2 avec scopes (pennylane.readme.io), lue le 28/11/2026 | D | Jeton d'entreprise « Lecture seule » saisi dans ALTAIR (chiffré) | — | **Connecteur lecture seule livré (v0.28.0)**, accès réel à confirmer |
| Cashpad | 1 | 2 | Aucune API publique trouvée ; intégrations tierces (Pennylane, agrégateurs type Chift) | ? | Inconnue | **Import CSV ALTAIR v1 ou v2 enrichi, ou export de caisse tel quel avec association de colonnes mémorisée (opérationnel ; aucune hypothèse sur l'export natif)** | Non configuré |
| Gmail (envoi) | 1 | 6 | SMTP smtp.gmail.com:465 avec mot de passe d'application (support.google.com/mail/answer/185833 lu le 28/11/2026 : 16 caractères, validation en deux étapes obligatoire, révoqué au changement de mot de passe, « non recommandé » par Google ; hôte et port SMTP absents des pages d'aide lues, confirmés par le test réel) | **V** (28/11/2026, e-mail de test reçu depuis la production) | Mot de passe d'application chiffré dans ALTAIR | Liens copiables | **Opérationnel** (Équipe › E-mails et signature) |
| Google Calendar / Drive | 2 | 6 | API Google | D | OAuth 2.0 | — | Non configuré |
| Google Business Profile | 1 | 8 | Business Profile APIs : avis v4 (`accounts.locations.reviews` list, get, updateReply sur mybusiness.googleapis.com/v4), actualités v4 (`accounts.locations.localPosts` create, list, get, delete, v0.133), comptes (mybusinessaccountmanagement v1), établissements (mybusinessbusinessinformation v1, `readMask` obligatoire) | D | Compte Google relié par l'unique connexion « Se connecter avec Google » (`google_account`, scope `business.manage`), jetons chiffrés, renouvelés et ré-enregistrés chiffrés ; aucun flux OAuth propre (ADR-142) | Saisie ou import CSV dans /reputation (toujours disponible) ; connexion, synchronisation et publication automatique par note livrées en v0.132 (`/reputation/google`, `/reputation/reponses`) ; actualités Google livrées en v0.133 (`/reputation/actualites`), jamais appelées | Documentation officielle lue le 30/11/2026 (sources ci-dessous) ; **accès API non accordé** (quota 0 jusqu'à acceptation du formulaire « Application for Basic API Access », puis 300 QPM) ; jamais appelé réellement ; à vérifier au premier appel réel (K-221 à K-223) |
| Google Analytics / Search Console | 3 | 8 | GA4 Data API / Search Console API | D | OAuth 2.0 | — | Non configuré |
| Meta (Instagram, Facebook) | 2 | 8 | Graph API v23.0 (publication Instagram et page Facebook, statistiques), revue d'application | D | Jeton de page (OAuth 2.0) | Export PNG et partage depuis le Studio ; avis Facebook saisis ou importés dans /reputation | Connecteur prêt à s'activer (v0.124, `/reseaux-sociaux/reglages`) ; application Meta à créer par le porteur, toujours demandée (30/11/2026) : aucun appel réel, rien n'est publié (K-207) |
| WhatsApp Business | 2 | 7 | Cloud API | D | Jeton système | — | Non configuré |
| TikTok / YouTube | 3 | 8 | Content Posting API (audit) / Data API | D | OAuth 2.0 | Export manuel | Non configuré |
| Stripe ou équivalent | 2 | 7 | API Stripe | D | Clés serveur | — | Non choisi |
| TheFork | 2 | 7 | Accès partenaire agréé (à confirmer) ; aucune documentation officielle publique trouvée (recherche du 30/11/2026, seulement des fiches de tiers) | ? | Inconnue | **Fichier CSV pivot (v0.128)** | Connecteur prêt, « API non confirmée » (30/11/2026) |
| OpenTable | 3 | 7 | Portail partenaires dev.opentable.com (trouvé le 30/11/2026, conditions non lues) | ? | Inconnue | **Fichier CSV pivot (v0.128)** | Connecteur prêt, « API non confirmée » (30/11/2026) |
| Réserver avec Google | 2 | 7 | Google Actions Center, verticale Reservations, réservée aux plateformes agréées (pages trouvées le 30/11/2026, non relues en détail) | ? | Inconnue | Fichier CSV pivot (v0.128) | Connecteur prêt, « API non confirmée » ; ALTAIR n'est pas plateforme partenaire |
| Digichef | 3 | 7 | Inconnue | ? | Inconnue | Import de fichier (à créer) | Non vérifié (28/11/2026) |
| Banque (connexion directe) | 2 | 7 | Agrégateur DSP2 à choisir | ? | — | **Import des relevés CSV/OFX (opérationnel, /banque/import)** | Aucun agrégateur choisi ni contacté au 29/11/2026 (K-072) |
| Uber Eats / Deliveroo | 3 | 7 | Inconnue (accès partenaire, à confirmer) | ? | Inconnue | — | Non vérifié au 29/11/2026 : aucune documentation consultée, aucun appel |
| Logiciel de paie / cabinet de paie | 2 | 2 | Aucun éditeur choisi ni documentation consultée | ? | — | Charge « salaires et cotisations » saisie dans Finance › Charges ; masse salariale chargée estimée depuis le planning, la pointeuse et les contrats (v0.82, FIN-PAYROLL-003) | Non intégré : aucun import de paie, constaté le 29/11/2026 (aucun appel, K-108) |
| SMS | 3 | 7 | Adaptateur prêt (`src/lib/notify/sms.ts`), aucun prestataire choisi (le porteur refuse les services payants au 30/11/2026) | ? | — | **SMS simulés** dans le centre de notifications : rien n'est envoyé ni facturé, l'historique dit « simulé » ; cloche, e-mail et push à la place | Aucun prestataire choisi ni contacté au 30/11/2026, aucun appel (K-218) |
| Notifications push (Web Push) | 2 | 7 | Norme W3C Push API + VAPID (RFC 8292, RFC 8291), bibliothèque `web-push` 3.6.7 ; service de notification du navigateur (Google FCM, Mozilla, Apple), gratuit | D | Clés VAPID créées par ALTAIR, clé privée chiffrée en base ; abonnement accordé par chaque personne dans son navigateur | Cloche et e-mail | Normes lues, testé avec un transport simulé le 30/11/2026 ; aucun envoi réel vers un service de notification depuis la production à cette date (K-219) |
| Téléphonie, signature | 3 | 6–7 | Prestataire à choisir | ? | — | — | Non choisi |
| IA : Claude (Anthropic) | 2 | 9 | Messages API (`@anthropic-ai/sdk` 1.14), modèle `claude-opus-5-5`, outils ALTAIR en lecture seule ; vérification de clé par la fiche du modèle | D | Clé API collée dans ALTAIR (chiffrée), plafond mensuel | Assistant désactivé | Documentation lue le 28/11/2026 (modèle, tarif 4 $/20 $ par million de jetons, repli automatique en cas de refus) ; aucun appel réel depuis la production tant que le porteur n'a pas ajouté de clé |
| IA : Claude (Anthropic) | 2 | 9 | Messages API (`@anthropic-ai/sdk` 1.14), modèle `claude-opus-5-5`, outils ALTAIR en lecture seule ; vérification de clé par la fiche du modèle | D | Clé API collée dans ALTAIR (chiffrée), plafond mensuel | Assistant désactivé | Documentation lue le 28/11/2026 (modèle, tarif 4 $/20 $ par million de jetons, repli automatique en cas de refus) ; aucun appel réel depuis la production tant que le porteur n'a pas ajouté de clé. Depuis v0.103, la même clé lit aussi les photos de bons de livraison (image ou PDF, outil imposé, même plafond mensuel) |
| Lightspeed, Zelty, L'Addition, Tiller, Square, SumUp, Innovorder (caisses) | 2–3 | 2 | Inconnue | ? | Inconnue | Import CSV pivot ALTAIR (opérationnel) | Ajoutées le 30/11/2026, aucune documentation consultée, aucun appel (K-178) |
| Logiciel de paie, facturation électronique, expert-comptable | 2 | 6 | À choisir | ? | — | Export des éléments de paie, rapports PDF | Ajoutés le 30/11/2026, aucun prestataire choisi |
| Tripadvisor, RedNote | 2–3 | 8 | Inconnue | ? | Inconnue | Avis saisis ou importés (Tripadvisor) | Ajoutés le 30/11/2026, non vérifiés |
| Outlook (Microsoft 365) | 2 | 6 | Microsoft Graph (à vérifier) | ? | OAuth 2.0 (à vérifier) | Gmail en envoi | Ajouté le 30/11/2026, non vérifié |
| Réserver avec Google | 2 | 7 | Programme partenaire Google (plateformes agréées) | ? | Inconnue | Lien de réservation de la fiche Google vers le bouton « Réserver » d'ALTAIR (v0.125) | Ajouté le 30/11/2026, non vérifié |
| Just Eat, Zenchef | 2–3 | 7 | Inconnue | ? | Inconnue | Réservations saisies dans ALTAIR (Zenchef) | Ajoutés le 30/11/2026, non vérifiés |
| Site internet du restaurant | 1 | 7 | Page de réservation publique d'ALTAIR | ? (pas de connecteur externe) | Lien public avec jeton | Réservation en ligne ALTAIR (opérationnelle) | Pas de widget |
| Compte Google (connexion en un clic) | 1 | 8 | OAuth 2.0 web (code + PKCE), openid email profile business.manage | ? documenté, jamais appelé (30/11/2026) : application Google d'ALTAIR à créer (K-210) | OAuth 2.0, jetons chiffrés | Avis importés (CSV) | Bouton « en attente » tant que GOOGLE_OAUTH_CLIENT_ID/SECRET absents ; seule connexion Google d'ALTAIR : sert aussi à lire les avis et, seulement par la publication automatique activée note par note, à publier les réponses (v0.132, ADR-142) ; source developers.google.com/identity/protocols/oauth2/web-server |
| Annuaire des entreprises (SIRET) | 1 | 1 | API Recherche d'entreprises recherche-entreprises.api.gouv.fr/search?q=SIRET | ? structure relevée sur un appel réel le 30/11/2026 ; jamais appelée depuis la production (K-211) | Aucune (service public) | Saisie de la fiche | Seul le SIRET est envoyé ; champs vides seulement |
| Météo-France (données climatologiques quotidiennes) | 3 | 2 | Jeu de données data.gouv.fr « Données climatologiques de base - quotidiennes » (CSV compressés par département, quotidien pour les deux dernières années), Licence Ouverte 2.0 ; page lue le 01/12/2026 | D | Aucune | — | **Lecture automatique quotidienne (v0.140)**, station Paris-Montsouris ; jamais appelé depuis le développement (proxy), à confirmer en production (K-240). Open-Meteo écarté (non commercial uniquement) |
| INSEE BDM (occupation des hôtels à Paris) | 3 | 2 | Service web SDMX `https://api.insee.fr/series/BDM/V1/data/SERIES_BDM/{idbank}`, accès ouvert, 30 appels/min/IP (fiche data.gouv.fr lue le 01/12/2026) ; série 010599005 | D | Aucune | — | **Lecture automatique quotidienne (v0.140)** ; aucun appel réel, chemin et fréquence à confirmer en production (K-240) |

## Bouton « Réserver » (v0.125, 30/11/2026)
Un lien ALTAIR par emplacement (Instagram, Google, site) redirige vers la page ALTAIR, TheFork, OpenTable ou Zenchef selon le choix du restaurant (ADR-135). Ce n'est pas une intégration : aucune réservation n'est lue chez ces plateformes (K-209).

## Centre des connexions (v0.101, 30/11/2026)
Chaque service a une fiche `/connect/[service]`. Santé calculée à l'affichage (non connecté, déconnecté, jamais synchronisé, en bonne santé, données anciennes, en erreur avec nouvel essai, reprise suspendue) : jamais « en bonne santé » sans lecture réelle réussie. Historique `integration_sync_runs` (compteurs et erreurs seulement). Synchronisation automatique désactivée par défaut, seulement pour Pennylane, reprise 15 min × 2ⁿ puis suspension après 6 échecs (ADR-112). Déconnexion : accès, pièces lues et historique effacés, rien n'est supprimé chez l'éditeur.

## Réservations des plateformes (v0.128, 30/11/2026)
Connecteur par plateforme (`src/lib/integrations/booking-partners.ts`, service `partner-bookings.ts`) : il ne s'active qu'avec un accès vérifié ; aucun appel n'est fait aujourd'hui. Transport simulé `ALTAIR_BOOKING_PARTNERS_TRANSPORT=mock` pour les tests uniquement.

## Source et date de vérification (depuis le 29/11/2026)
Chaque fiche de `registry.ts` porte `source` (ce qui a été consulté : documentation officielle, appel réel, ou constat qu'aucune source n'a été consultée) et `checkedOn` (date de la dernière vérification, AAAA-MM-JJ), affichés sur chaque carte de /connect. `tests/unit/registries.test.ts` refuse une fiche sans source, sans date valide ou datée dans le futur. Les connecteurs jamais étudiés (Google Calendar, Drive, Analytics, Search Console, Meta, WhatsApp, TikTok, YouTube, SMS, téléphonie, signature) portent la date du 29/11/2026 avec la mention « Aucune documentation relue » : cette date est celle du constat « non configuré », pas d'une vérification de l'API.

## État affiché dans /connect (depuis le 29/11/2026)
Filtre par famille (`family` dans `registry.ts`) : caisse, comptabilité, banque et paiement, e-mail et messages, réservation et livraison, réseaux sociaux et avis, autres.
État de chaque carte (`connectorAvailability`) : **Vérifié** = appel réel réussi (V) ; **À vérifier** = documenté, connexion possible mais jamais testée (D) ;
**Accès requis** = documenté, accès à demander à l'éditeur (application OAuth, revue Meta, compte Stripe : `accessRequired`) ; **Non disponible** = API non confirmée (?).
Le badge de connexion n'apparaît que pour une connexion enregistrée, et « Connexion testée » seulement après un test réel réussi.

## Pennylane — à vérifier avec l'abonnement réel
Lu le 28/11/2026 (pennylane.readme.io : generating-my-api-token, v2-scopes, using-cursor-based-pagination, rate-limiting-1, 2026-api-changes-guide) :
jeton d'entreprise créé dans Paramètres › Connectivité › Développeurs (abonnement Essentiel ou plus, rôle administrateur), droits API V2 « Lecture seule » ou « Lecture et écriture »,
durée 1, 6, 12 mois ou illimitée, affiché une seule fois ; `Authorization: Bearer` ; base `https://app.pennylane.com/api/external/v2` ; `GET /me` pour tout jeton valide ;
scopes `supplier_invoices:readonly`, `customer_invoices:readonly`, `transactions:readonly`, `bank_accounts:readonly` ; pagination `limit`/`cursor` → `items`, `has_more`, `next_cursor` ;
25 requêtes / 5 s par jeton (429 + retry-after). Non confirmé : chemins exacts des listes et noms des champs (lecture tolérante dans `src/lib/pennylane/client.ts`).
Depuis v0.103 (contrôle des prix commandés), les lignes des factures fournisseurs des 120 derniers jours sont lues avec `GET /supplier_invoices/{id}/invoice_lines` (100 factures par synchronisation, une requête toutes les 220 ms) quand la pièce ne les inclut pas : chemin et champs (`label`, `quantity`, `unit`, `raw_currency_unit_price`, `currency_amount_before_tax`) **non confirmés par un appel réel** (aucun jeton), lecture tolérante, un refus arrête seulement cette lecture (vérifié le 30/11/2026 : non vérifiable sans jeton).
Depuis v0.136 (catégories, lu le 01/12/2026 : pennylane.readme.io/reference/getsupplierinvoicecategories, gettransactioncategories, gettransactions, getcategories, getcategorygroups) : `GET /supplier_invoices/{id}/categories` (scopes `supplier_invoices:readonly`) → `items` : `id`, `label`, `weight` (chaîne, part de la pièce), `category_group` {`id`}, `analytical_code`, `ledger_account` ; les transactions de `GET /transactions` embarquent `categories` (mêmes champs) ; une facture fournisseur ne donne qu'une URL `categories.url`. Lu pour les factures des 13 derniers mois (150 par synchronisation, 220 ms entre deux requêtes), relu tant que « Non catégorisé ». Montant HT : `currency_amount_before_tax`, sinon `amount` − `tax`, sinon non compté. Incohérence relevée dans la documentation : le schéma de sécurité cite le scope « ledger » à côté des scopes `categories:*` / `supplier_invoices:*` ; **à confirmer au premier jeton réel**, aucun appel effectué.
Sources consultées le 27/11/2026 : https://pennylane.readme.io/docs/v2-scopes, guides « Import a Supplier Invoice via API », changelog « V2 - New Scope : Transactions & Bank accounts ».
Questions ouvertes : type d'accès disponible avec l'abonnement du pilote (jeton entreprise ou application partenaire), scopes accordés,
limites de débit, webhooks, coût éventuel, accès lecture seule possible, accès expert-comptable.

## Cashpad — à vérifier
Sources consultées le 27/11/2026 : page d'intégration Cashpad sur pennylane.com ; documentation Chift « connectors/pos/cashpad » (agrégateur tiers, payant, non évalué).
Mise à jour le 29/11/2026 (docs.chift.eu/help/connectors/pos/cashpad, docs.chift.eu/connectors/pos/cashpad, help.zenchef.com « Cashpad ») : toujours aucune documentation d'API publique ni d'adresse d'API. Les identifiants (identifiant d'installation, serveur, jeton) s'obtiennent auprès du support Cashpad (support@cashpad.fr) ou du revendeur, pas dans le back-office. D'après Chift : seules les commandes clôturées et les clôtures de journée sont lisibles, par périodes de 3 jours au plus. Rien n'est branché tant que le restaurant n'a pas de caisse Cashpad.
Questions à poser à Cashpad : existe-t-il une API partenaire ? conditions et coût ? format exact des exports de clôture et de tickets (CSV/Excel) ?
Action immédiate possible sans API : fournir un export réel anonymisé pour créer un mappage dédié vers le format ALTAIR.
Mise à jour le 29/11/2026 (v0.83) : aucun changement d'état pour Cashpad (aucun appel, aucun compte). ALTAIR accepte en plus le **format pivot ALTAIR v2** (heure, service, produit, serveur, canal, remises, offerts, lignes de paiement) ; il ne repose sur aucune hypothèse sur l'export natif Cashpad, dont le mappage reste à faire sur un export réel (K-008, K-113).

Mise à jour le 30/11/2026 (v0.102) : aucun changement d'état (aucun compte, aucun appel). L'import accepte désormais un export de caisse quelconque : l'utilisateur valide une fois l'association de ses colonnes (suggestion d'après les noms de colonnes, sans hypothèse sur un format de logiciel), ALTAIR la mémorise par signature d'en-têtes et importe ensuite les fichiers du même format sans saisie. Le fichier converti passe par tous les contrôles du format v2.

## Pour chaque futur connecteur, documenter
API, conditions d'accès, permissions, authentification, coûts, limites, données accessibles, actions autorisées, fréquence de synchronisation,
gestion d'erreurs, webhooks, déduplication, dernière synchronisation, statut, mode de secours.

### Google Business Profile : publications (v0.133)

Relevé le 2026-11-30 **sans relecture depuis le conteneur** (réseau vers developers.google.com bloqué) : structure connue de la référence v4, aucun appel réel, accès API non accordé (K-221, K-230). Pages à relire au premier appel :

- Ressource et méthodes : https://developers.google.com/my-business/reference/rest/v4/accounts.locations.localPosts (`create` : `POST /v4/{parent=accounts/*/locations/*}/localPosts` ; `list` : `GET …/localPosts?pageSize≤100&pageToken=` ; `get` / `delete` : `{name=accounts/*/locations/*/localPosts/*}` ; `patch` non utilisé en v1 ; `reportInsights` non utilisé).
- Contenu : https://developers.google.com/my-business/content/posts-data (`summary` 1 500 caractères au plus, `topicType` STANDARD / EVENT / OFFER, `callToAction` {actionType, url} sans url pour CALL, `event.schedule`, `offer`, `media` [{mediaFormat PHOTO, sourceUrl}], retour `name`, `state`, `searchUrl`).
- Prérequis d'accès : https://developers.google.com/my-business/content/prereqs.

À vérifier au premier appel réel : forme exacte du `parent` (même chemin reconstitué que les avis, K-222), refus pour règles de contenu (code 400), passage `PROCESSING` → `LIVE` (non relu en v1, K-231), lecture de l'image par Google à l'adresse publique (K-233).

### Google Business Profile (v0.132)

Vérifié le 2026-11-30 (documentation officielle seulement, aucun appel réel) :

- Prérequis et demande d'accès : https://developers.google.com/my-business/content/prereqs (projet Google Cloud, formulaire « Application for Basic API Access », fiche vérifiée et active depuis plus de 60 jours, site web renseigné ; quota 0 QPM tant que l'accès n'est pas accordé, 300 QPM ensuite).
- Liste des avis : https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/list (`GET /v4/{parent}/reviews`, `pageSize` ≤ 50, `orderBy` `updateTime desc` par défaut ; établissement vérifié seulement).
- Ressource avis : https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews (`reviewId`, `reviewer`, `starRating` ONE…FIVE, `comment`, `createTime`, `updateTime`, `reviewReply` ; réponse de 4096 octets au plus).
- Réponse : https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/updateReply (`PUT …/reply`, **crée ou remplace** : ALTAIR relit l'avis juste avant et ne publie jamais s'il existe déjà une réponse).
- Comptes : https://developers.google.com/my-business/reference/accountmanagement/rest/v1/accounts/list (`pageSize` ≤ 20).
- Établissements : https://developers.google.com/my-business/reference/businessinformation/rest/v1/accounts.locations/list (`readMask` obligatoire, `pageSize` ≤ 100, `name` = `locations/{id}` sans le compte).
- Accès : jetons de la connexion « Compte Google » (`google_account`, google-account.ts : OAuth 2.0 web, code + PKCE, retour `/connect/oauth/google/retour`) ; renouvellement `grant_type=refresh_token` sur oauth2.googleapis.com/token, https://developers.google.com/identity/protocols/oauth2/web-server (vérifié le 2026-11-30 sur la documentation seulement).

À vérifier au premier appel réel : chemin v4 reconstitué `{compte}/locations/{id}` (K-222), paramètres du rafraîchissement (K-223), interprétation de `reviewReplyState` et `policyViolation` (K-227). Aucune variable propre : application Google d'ALTAIR (`GOOGLE_OAUTH_CLIENT_ID` / `_SECRET`), voir `DEPLOYMENT.md`.
