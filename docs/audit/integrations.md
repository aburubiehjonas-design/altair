# Audit ALTAIR v0.177.0 — Intégrations (INT) et IA / automatisations (IA)

Date : 2026-12-01 · Auditeur : agent « integrations » · Dépôt lu en lecture seule (aucun fichier modifié sous /home/user/altair).
Scripts de test : `(dossier de travail de l'audit)/integrations/` (dump.ts, dump2.ts, dup.ts, bl.ts, bl2.ts).

## 1. Périmètre

**Couvert**
- Code : `src/lib/integrations/*` (registre de 50 connecteurs, santé, DPAE, plateformes de réservation), `src/lib/pennylane/*` + `services/pennylane.ts`, `services/connect.ts`, `src/lib/google/business.ts` + `services/google-account.ts`, `src/lib/social/meta.ts`, `src/lib/mail/*` + `services/mail.ts`, `src/lib/notify/*` (SMS, push), `src/lib/ocr/*` + `services/supplier-control.ts`, `src/lib/imports/*` (ventes, réservations), `services/context-data.ts` (Météo-France, INSEE), `src/lib/scheduler.ts`, `src/lib/auth/secret-box.ts`, `src/lib/ai/provider.ts`, `services/assistant.ts`, `services/ai-budget.ts`, `src/lib/intelligence/*`, `src/lib/automations/*`, `src/lib/forecast/*`, en-têtes des services auto-planning, order-planning, closing-report, review-autopublish, kitchen-labels, theoretical-stock, payroll-cost.
- Exécutions : 9 fichiers de tests unitaires ciblés (68 tests, tous verts) ; 3 sondes `tsx` sur les analyseurs (doublons d'import de ventes, lecture OCR par règles d'un BL).
- Web : recherches et lectures datées du 2026-12-01 (URL citées en §6).

**Non couvert / limites honnêtes**
- Aucun appel réel à une API externe (aucune clé, consignes : pas de connexion de production). Tesseract n'est pas installé dans ce conteneur (`which tesseract` vide) : l'OCR sur image n'a pas été exécuté, seul l'analyseur de texte l'a été.
- Pas de revue UI navigateur ; l'UI a été lue dans le code (`src/app/(app)/connect/page.tsx`, `notifications/preferences`, `marketing`).
- Pages web non lisibles depuis le conteneur : page INSEE SDMX (erreur serveur), fiche data.gouv DPAE (erreur serveur), FAQ partenaires OpenTable (contenu vide). Pour ces trois sources, je n'ai pas pu relire les conditions moi-même.
- les logiciels de planning, HACCP et achats du marché, Sunday, Metro/Transgourmet/Promocash, Enedis/GRDF, Silae/PayFit : **absents du code et du registre** (grep à 0 résultat dans `src/`). Ils n'apparaissent que dans `ALTAIR_MASTER_PLAN.md` (l.21-26) et `ALTAIR_PROGRESS.md:177,327`.

## 2. Constats positifs (avec preuve)

1. **Le registre est honnête et daté.** 50 connecteurs, chacun avec `verification`, `source`, `checkedOn` et un mode de secours. Un seul est « vérifié par un appel réel » (Gmail en envoi SMTP, 28/11/2026). Pennylane, Google, Meta, DPAE, Anthropic sont « documentés, non vérifiés ». Cashpad, TheFork, OpenTable, Zenchef et SMS sont « non confirmés ». **TESTÉ** : `pnpm tsx dump.ts` donne la liste complète, conforme à `INTEGRATION_REGISTRY.md`.
2. **Aucun « connecté » sans appel réel (hors démonstration).** `connectionHealth` (`src/lib/integrations/health.ts:52-60`) ne met « En bonne santé » qu'après une lecture réussie. `partnerUnavailableReason` (`integrations/booking-partners.ts:23-27`) refuse la connexion TheFork, OpenTable ou Google en production. Le SMS est affiché « Simulé (aucun prestataire choisi) » (`notify/sms.ts:16-24`, `notifications/preferences/page.tsx:54`). Le marketing dit « ALTAIR n'envoie aucun SMS » (`marketing/[id]/page.tsx:48`). **LU**.
3. **Secrets chiffrés.** Jeton Pennylane, mot de passe d'application Gmail, jetons OAuth Google, clé Anthropic, jeton Meta, clé privée VAPID : tous en AES-256-GCM (`auth/secret-box.ts:16-29`, IV aléatoire de 12 octets, tag vérifié). L'enregistrement est refusé si la clé de chiffrement manque (`services/pennylane.ts:110`). Seuls les 4 derniers caractères sont affichés. Les jetons des sondes HACCP sont stockés en empreinte SHA-256. **LU**.
4. **Pennylane en lecture seule, robuste.** Uniquement des GET. Pagination par curseur avec un plafond (`MAX_PAGES=50`, drapeau `truncated` affiché). Un nouvel essai sur 429 (retry-after). Messages d'erreur 401, 403, 404 et 5xx en français. Upsert idempotent sur (établissement, type, id externe) (`services/pennylane.ts:186-194`). Historique `integration_sync_runs`, reprise exponentielle et suspension après 6 échecs (`health.ts:68-75`). La déconnexion efface les données lues dans une seule transaction. Les montants restent en décimal et les `Figure` portent le statut `real_unvalidated`. **LU + TESTÉ** (`pennylane-client.test.ts`, `connect-health.test.ts` verts).
5. **OAuth Google propre.** PKCE S256, `state` et organisation et utilisateur liés dans un cookie chiffré, durée de vie de 10 minutes, compte marqué connecté seulement après la lecture de l'identité (`services/google-account.ts:88-120`). Les appels Google sont interdits pendant les tests (`google/business.ts:36-38`).
6. **Les imports sont idempotents.** Ventes : SHA-256 du fichier, empreinte de ligne et doublons de tickets ; tout l'import est refusé en cas d'erreur (`services/sales.ts:16-54`). Relevés bancaires : empreinte avec numéro d'occurrence, donc deux opérations identiques du même jour sont conservées (`bank/statement.ts:55-63`), plus `onConflictDoNothing`. Réservations des plateformes : `external_ref` unique (`services/partner-bookings.ts`). Brouillons d'automatisation : `automation_occurrences` unique. **LU**.
7. **E-mails sortants fiables.** File `email_outbox`, 5 essais (5 min, 15 min, 1 h, 4 h), bail de réservation, purge des liens sensibles ; rien n'est envoyé depuis une organisation de démonstration ou suspendue (`services/mail.ts:20-30, 192-265`). **LU**.
8. **IA sans clé obligatoire, avec des garde-fous réels.** Les recommandations, anomalies, actions préparées, automatisations, prévisions et le tri des e-mails sont **déterministes** (`intelligence/rules.ts:1-6`, `automations/rules.ts:1-8`, `mail/classify.ts:1-4`). Le LLM ne sert qu'à l'assistant (outils en lecture seule filtrés par les droits du rôle, `assistant.ts:1-6`), à la lecture des BL et aux textes des actualités Google. Plafond mensuel en USD partagé par ces trois usages (`ai-budget.ts:25-38`). L'IA ne calcule aucun chiffre : elle recopie, puis ALTAIR compare. Les brouillons attendent toujours une validation humaine (`automation-drafts.ts`, `ai-actions.ts`). La publication automatique des avis Google exige de taper « PUBLIER AUTOMATIQUEMENT », note par note, et l'avis est relu chez Google juste avant la publication (`review-autopublish.ts`). Arrêt d'urgence disponible. **LU**.
9. **Modèle et tarif IA à jour.** `claude-opus-5-5` à 4 $ / 20 $ par million de jetons, cache à 0,20 $ / 5 $, `fallbacks: "default"` avec la beta `server-side-fallback-2026-07-01` (`ai/provider.ts:8-10, 59-66`). C'est conforme à la référence Anthropic (skill `claude-api`, données du 2026-11-03). **LU**.

## 3. Anomalies

### INT-001 — La lecture IA des bons de livraison échouera dès qu'une clé Anthropic sera ajoutée (`tool_choice` forcé refusé par Claude Opus 5.5)
- Gravité : 🟠 P1
- Module : Achats › Contrôle des livraisons ; Réputation › Actualités Google · Profils : acheteur, chef, gérant
- Description : `readDeliveryNote` et `suggestGooglePost` envoient `tool_choice: { type: "tool", name }` (`src/lib/ai/provider.ts:149` et `:207`). D'après la documentation Anthropic, Claude Opus 5.5 renvoie une **erreur 400** sur un `tool_choice` forcé de type `any` ou `tool` (« tool_choice: type "tool" and "any" are not supported for this model »).
- Reproduction : enregistrer une vraie clé, puis lire une photo de BL.
- Comportement actuel (déduit) : `AiProviderError` « Le service d'IA a répondu par une erreur (400) ». Le scan est marqué « échec » **sans basculer sur la lecture locale Tesseract** (`services/supplier-control.ts:96-108` : `useAi` décide du moteur avant l'appel, et le `catch` ne retente pas avec l'OCR). Pour les actualités Google, l'erreur est absorbée et le texte vient du modèle fixe (`google-posts.ts:573-579`) : c'est dégradé, sans être bloquant.
- Comportement attendu : `tool_choice: {type: "auto"}` et `strict: true` sur l'outil, avec une consigne qui nomme l'outil (ou des sorties structurées via `output_config.format`) ; repli sur l'OCR local quand l'IA échoue.
- Preuve : **LU** (code) + documentation Anthropic du skill `claude-api` (« Forced tool use removed (… Claude Opus 5.5 …) »). **Non TESTÉ par un appel réel** : aucune clé, et le transport `mock` ignore `tool_choice`, ce qui masque le défaut dans les tests.
- Impact : la seule fonction IA payante qui fait gagner du temps chaque jour serait inutilisable le jour où le porteur paiera une clé.
- Solution : voir ci-dessus, plus un test qui vérifie l'absence de `tool_choice` forcé. Complexité S. Dépendances : aucune. Validation : un appel réel avec une clé de test sur un BL.

### INT-002 — Lecture OCR gratuite des BL : une ligne commençant par un code article numérique court est ignorée
- Gravité : 🟠 P1
- Module : Achats › Contrôle des livraisons (moteur gratuit par défaut) · Profils : chef, réceptionnaire
- Description : `parseProductLine` (`src/lib/ocr/delivery-note-text.ts:49-56`) ne reconnaît une référence en tête de ligne que si c'est un code-barres de 8 à 14 chiffres ou un code alphanumérique. Un code numérique de 1 à 7 chiffres, format courant chez les grossistes, fait de la ligne un « nombre en tête » : la fonction renvoie `null`. Le commentaire d'en-tête annonce pourtant la reconnaissance des colonnes « Réf · Désignation · Qté… ».
- Reproduction (**TESTÉ**, `pnpm tsx …/integrations/bl.ts` puis `bl2.ts`) : avec trois lignes `123456 TOMATE GRAPPE CAT1 10 kg 2,90 29,00`, le résultat est `"lines": []`. La même ligne sans le code est bien lue (quantité 10, prix unitaire 2,9, montant 29). Effet secondaire : « BEURRE DOUX 82% 1KG » perd « 1KG » dans le libellé.
- Comportement actuel : BL « Aucune ligne de produit lue », donc saisie manuelle.
- Attendu : accepter un code numérique de 3 à 7 chiffres en tête quand il est suivi d'un mot, puis du triplet cohérent quantité × prix = montant.
- Impact : sans clé IA (choix du porteur), le contrôle automatique des livraisons échoue sur une partie des BL. **SUPPOSÉ** : je n'ai pas vu de vrais BL Metro ou Transgourmet ; le format testé est générique.
- Solution : élargir l'expression rationnelle et ajouter des cas de test à `delivery-note-text.test.ts`. Complexité S. Validation : un corpus de 10 vrais BL anonymisés.

### INT-003 — Import des ventes : deux lignes identiques légitimes bloquent tout le fichier
- Gravité : 🟠 P1 (c'est le seul chemin d'entrée des ventes tant que Cashpad n'a pas d'API)
- Module : Ventes › Import (v1, v2 et association de colonnes d'un export natif) · Profils : gérant, comptable
- Description : deux articles identiques du même ticket (même date, ticket, produit, quantité 1 et montant), sans colonne `ligne`, sont rejetés comme « ligne en double ». Comme une seule erreur bloque l'import entier, **aucune** ligne n'est importée. `convertWithMapping` (`imports/sales-mapping.ts:123-160`) n'ajoute pas de numéro d'occurrence quand l'export natif n'en fournit pas.
- Reproduction **TESTÉ** (`pnpm tsx …/integrations/dup.ts`) : 3 lignes dont 2 cafés identiques donnent `errors: [{"line":3,"message":"ligne en double (identique à la ligne 2) — utilisez « quantite » ou « ligne »…"}] rows: 0`. Même résultat en v1.
- Fichiers : `imports/sales-csv-v2.ts:407-415`, `imports/sales-csv.ts:196-198`.
- Impact : un export Cashpad « une ligne par article vendu » (format **non vérifié**, RDV le 04/12) peut devenir impossible à importer sans retoucher le fichier à la main.
- Solution : en mode « association de colonnes », sans colonne `ligne`, ajouter automatiquement un numéro d'occurrence (rang de la ligne dans le ticket) dans l'empreinte, et l'afficher dans l'aperçu. Garder le refus pour le format pivot saisi à la main. Complexité S/M. Dépendances : l'export Cashpad réel. Validation : un test avec deux lignes identiques importées, puis un ré-import du même fichier refusé par le SHA-256.

### INT-004 — La démonstration « tout relié » affiche comme synchronisés des services qui n'ont aucune API
- Gravité : 🟡 P2
- Module : ALTAIR Connect, démonstration · Profils : prospects, porteur en rendez-vous commercial
- Description : `demoConnectionView` (`services/connect.ts:88-91, 118`) applique « connecté, en bonne santé, synchronisé il y a 12 min, prochaine lecture dans 48 min » à **chacun des 50 connecteurs**, y compris Cashpad, TheFork, Zenchef, Lightspeed et SMS, qui sont au statut « API non confirmée ». Le bandeau de la page précise que c'est une démonstration (`connect/page.tsx:26`), mais la fiche affiche un état qu'aucune version d'ALTAIR ne peut atteindre.
- Impact : un prospect peut croire que la caisse ou TheFork se branchent aujourd'hui, ce qui contredit la règle « jamais de capacité présentée sans vérification ». C'est un risque commercial et contractuel.
- Solution : en démonstration, ne montrer « relié » que pour les connecteurs codés (Pennylane, Gmail, Google, Meta, Anthropic) et garder l'état réel « non disponible / mode de secours » pour les autres. Complexité S. Validation : un test e2e sur la démo showcase.

### INT-005 — Planificateur : une étape qui échoue arrête toutes les suivantes (e-mails, push, rapports)
- Gravité : 🟡 P2
- Module : `src/lib/scheduler.ts` · Profils : tous
- Description : seules certaines étapes ont un `try/catch` (actualités Google, challenges, commandes du jour, données publiques, RappelConso, nuisibles, boîtes mail, réseaux sociaux). `runHaccpAutomation` (l.61), `runAllAutomations` (l.64, protégé seulement par organisation), `runGoogleReviews` (l.68), `expireStaleDrafts`, `runPartnerBookingSyncs`, `runReservationReminders`, `runMessageReminders`, `runAutoSyncs`, `runSignatureReminders`, `deliverAllPending` et `deliverPendingPush` n'en ont pas. Une exception (base, contrainte, réseau) dans `runHaccpAutomation`, qui ne capture rien (`haccp-corrective.ts:119-145`), saute tout le reste de la passe, y compris l'**envoi des e-mails en file** et les **rapports programmés**, à chaque passe tant que la cause persiste.
- Preuve : **LU**. Non reproduit (il faudrait injecter une panne).
- Solution : entourer chaque étape d'un `step(name, fn)` qui journalise et continue, puis exposer l'échec par étape dans la supervision. Complexité S.

### INT-006 — Gmail SMTP : aucun compteur du quota journalier
- Gravité : 🟡 P2
- Module : E-mails (campagnes, automatisations, rappels, mots de passe) · Profils : gérant, marketing
- Description : le registre note « Limite Gmail d'environ 500 e-mails par jour » (fiche `gmail`). Une campagne peut viser jusqu'à 400 destinataires (`marketing/rules.ts:23`) en plus des rappels, rapports et invitations. Rien ne mesure le volume du jour ni ne fait passer les messages urgents (code de signature, lien de mot de passe, rappel de réservation) avant la campagne. Une fois le quota dépassé, les essais s'enchaînent (5 en environ 5 h 20) puis le message passe en « échec ».
- Preuve : **LU** (`services/mail.ts`, aucun compteur ni priorité). Le chiffre « environ 500 par jour » vient du registre ; je ne l'ai pas revérifié en ligne.
- Solution : compter les envois sur 24 h glissantes par organisation, plafonner les campagnes (par exemple 300 par jour) et donner la priorité aux e-mails transactionnels. Complexité M.

### INT-007 — Pennylane : relecture complète à chaque synchronisation, aucune suppression propagée
- Gravité : 🟢 P3
- Description : chaque synchronisation relit tout, jusqu'à 5 000 pièces par type (50 pages), sans filtre de date. Une pièce supprimée dans Pennylane reste dans ALTAIR (upsert uniquement). D'après la référence officielle (lue le 01/12), `GET /transactions` accepte `filter` sur `date` (opérateurs `gt`, `gteq`, …) et `sort` sur `id`, avec `-id` par défaut. La troncature garde donc les plus récentes, ce qui est un point positif.
- Solution : lecture incrémentale (`filter` date ≥ dernière lecture − 30 j), puis marquage « absent de Pennylane » des pièces non revues lors d'une relecture complète hebdomadaire. Complexité M. Preuve : **LU** + documentation.

### INT-008 — Météo : observations passées seulement, Paris seulement, non utilisées par la prévision
- Gravité : 🟢 P3 (évolution)
- Description : `syncMeteo` lit la climatologie quotidienne passée (data.gouv, département 75, station Montsouris). Elle sert à l'affichage de Finance › Bénéfice (`context-data.ts:51-66`, `readContext`). Aucune prévision météo, aucun autre département, et la prévision de CA (`forecast/adjust.ts`) ne prend pas la météo en compte. Météo-France publie des API de prévision gratuites (AROME, ARPEGE) avec un compte (data.gouv.fr, lu le 01/12).
- Solution : API AROME ou ARPEGE (compte gratuit), station ou point selon l'adresse de l'établissement, et effet météo mesuré comme les jours fériés. Complexité M/L.

### INT-009 — Logiciels cités par le porteur absents du registre (les logiciels de planning, HACCP et achats du marché, Sunday, grossistes, énergie, Silae, PayFit)
- Gravité : 🟡 P2 (la règle CLAUDE.md « Ne jamais supposer… mettre à jour INTEGRATION_REGISTRY.md » n'est pas appliquée à ces outils)
- Description : aucune fiche ni aucune ligne de code. ALTAIR_PROGRESS dit vouloir « remplacer les logiciels de planning, HACCP… », mais aucun import de reprise n'existe (historique des plannings de l'ancien logiciel, relevés HACCP l'application HACCP, fiches techniques le logiciel de stocks).
- Ce que j'ai vérifié en ligne (01/12/2026) : **un logiciel de planning** a une API partenaire surtout en lecture (shifts prévus et réels, contrats avec salaire brut, CA) ; en écriture seulement le CA et le matricule ; offre « People » ; clé dans Configuration › Intégration. **le logiciel de stocks** reçoit les ventes Cashpad « via API, with support from our team » (aucune API publique le logiciel de stocks documentée). **l'application HACCP** et **Sunday** : aucune API publique trouvée, **non vérifié**.
- Solution : créer les fiches dans le registre, puis prévoir un **import de reprise depuis un logiciel de planning** (via son API : salariés, contrats, historique des shifts), qui peut faire gagner des jours de saisie à la migration. Complexité M.

### INT-010 — `AI_GOVERNANCE.md` obsolète
- Gravité : 🟢 P3
- Description : le fichier indique « Phase 1 : aucune IA n'est intégrée. Aucun appel à un fournisseur, aucune donnée transmise », alors que l'assistant, la lecture des BL et les actualités Google envoient des données à Anthropic quand une clé est saisie. La couche « multi-fournisseur » annoncée n'existe pas : Anthropic seulement (`ai/provider.ts`). La page de confidentialité affiche encore « à compléter » pour les transferts hors UE de Google et Anthropic (`app/confidentialite/page.tsx:37`).
- Impact : documentation de conformité trompeuse. L'assistant envoie des noms de salariés (outil `planning_semaine`) et de clients (`reservations_du_jour`) à un tiers situé hors UE. **LU**.
- Solution : réécrire `AI_GOVERNANCE.md` (données envoyées par outil, rétention, plafonds, garde-fous) et compléter la mention des transferts. Complexité S.

### IA-001 — Aucun briefing ni débriefing de service
- Gravité : 🟢 P3 · `grep -ri "briefing|debrief" src` → 0 résultat. Le rapport de fermeture (`closing-report.ts`) et les rapports programmés couvrent le débriefing chiffré, mais il n'existe pas de briefing d'avant-service (réservations du service, allergies, VIP, ruptures, 86) pour la salle et la cuisine. Complexité M, déterministe possible, sans IA.

### IA-002 — L'assistant n'est disponible qu'avec une clé payante et n'est pas « par poste »
- Gravité : 🟢 P3 (choix du porteur : pas de clé obligatoire). Un seul assistant, dont les outils sont filtrés par permission. Il n'a pas de consignes par poste (cuisine, salle, achats). Sans clé, il n'existe pas : les recommandations déterministes en tiennent lieu. Le choix est cohérent ; je le signale pour que le verdict ne surestime pas l'« IA ».

## 4. Matrice des intégrations (code + web)

Légende de l'état dans le code : **Réel** = appel HTTP réel codé · **Réel non vérifié** = codé, jamais appelé en production · **Mock** = transport simulé seulement · **Fichier** = import CSV/PDF · **Lien** = simple lien · **Absent**.

| Intégration | État dans le code (preuve) | API officielle (web, 01/12/2026) | Remarques |
|---|---|---|---|
| Cashpad | Fichier (CSV pivot v1/v2, association de colonnes) ; aucun appel (`registry` unknown) | Pas d'API publique. Chift : commandes **clôturées** et clôtures seulement, 3 jours maximum par requête, identifiants délivrés sur demande (docs.chift.eu). le logiciel de stocks et Pennylane l'intègrent « avec le support » | RDV le 04/12. Voir INT-003 |
| un logiciel de planning | **Absent** | API partenaire surtout en lecture (shifts, contrats, CA) ; écriture du CA | Utile pour la reprise. INT-009 |
| l'application HACCP | **Absent** | Aucune API publique trouvée : **non vérifié** | Reprise des relevés par export ? |
| le logiciel de stocks | **Absent** | Aucune API publique documentée ; connecte Cashpad « via API » avec son équipe | Concurrent sur stock et fiches techniques |
| Pennylane | Réel non vérifié (GET v2, jeton chiffré, mock en dev) `pennylane/client.ts` | API v2 publique ; `filter` date et `sort` par id (pennylane.readme.io/reference/gettransactions) | INT-007 |
| Banques | Via Pennylane (`/transactions`, `/bank_accounts`) + import CSV/OFX (réel) | — | Conforme au choix du porteur |
| Sunday | **Absent** | Aucune API publique trouvée (apitracker : « not enough API information ») : **non vérifié** | Partenaires listés : Lightspeed, Toast, Olo |
| OpenTable | Mock + CSV pivot ; connexion refusée en production | Portail partenaires dev.opentable.com, conditions non lisibles : **non vérifié** | |
| TheFork | Mock + CSV pivot ; lien « Réserver » | Aucune documentation officielle publique ; seulement des fiches de tiers (apis.io) : **non vérifié** | |
| Zenchef | Lien seulement | **API existante** : offre Grow ou accord spécial ; lecture et écriture (réservations, clients, avis, messages, webhooks) ; doc sur demande à api-tech-help@zenchef.com (help.zenchef.com) | **Le registre dit « inconnue » : à corriger** (rattaché à INT-009) |
| Google Business Profile (avis, actualités) | Réel non vérifié (OAuth PKCE, v4 reviews et localPosts) ; accès non accordé (K-221) | Formulaire « Basic API Access » ; fiche vérifiée et **active depuis plus de 60 jours** ; site web ; quota 0 tant que ce n'est pas approuvé, 300 QPM ensuite (developers.google.com/my-business/content/prereqs) | Configuration Google repoussée par le porteur |
| Meta (Instagram, Facebook) | Réel non vérifié (Graph v23, jeton collé chiffré) ; mock en dev | `instagram_business_content_publishing` ; App Review obligatoire pour un fournisseur technique multi-entreprises (screencast, URL de confidentialité, un appel réussi) ; non requise pour ses propres comptes (developers.facebook.com/docs/instagram-platform/app-review) | Pour le seul restaurant du porteur, l'accès standard peut suffire : piste plus rapide |
| Gmail (envoi) | **Réel, vérifié** (SMTP et mot de passe d'application) | — | INT-006 |
| Gmail API (lecture, ALTAIR Mail) | Réel non vérifié ; scope `gmail.readonly` | Scope restreint, donc validation Google et évaluation de sécurité CASA annuelle (selon le registre ; non relu par moi) | Coût et délai importants |
| SMS | Mock explicite (« simulé ») | Aucun prestataire choisi | Export CSV pour un outil tiers |
| Web push | **Réel** (web-push, VAPID, clé privée chiffrée, filtre SSRF sur l'endpoint) `notify/push.ts` | Standard W3C, gratuit | Fonctionnel |
| Grossistes (Metro, Transgourmet, Promocash) | **Absent** (ni EDI ni API) ; BL par photo et OCR, prix via les lignes Pennylane | Metro échange de l'EDI (ORDERS, DESADV, INVOIC) via des opérateurs (Edicom) : **côté fournisseurs de Metro, pas côté clients restaurateurs (non vérifié)**. Transgourmet, Promocash : non vérifié | Commandes envoyées par e-mail ou PDF |
| Énergie (Enedis, GRDF) | **Absent** | Enedis Data Connect existe (consentement client) ; conditions non lues en détail : **non vérifié**. GRDF : non vérifié | Factures via Pennylane |
| Paie (Silae, PayFit) | Export CSV générique des heures (`/pointeuse/paie`) | PayFit : API clients (clé) et partenaires (OAuth, validation, **nouvelles intégrations temporairement suspendues**) (developers.payfit.io). Silae : pas de doc publique ; présent chez des agrégateurs (Apideck : salariés seulement) | Format du cabinet non produit (ALTAIR_PROGRESS:327) |
| DPAE / URSSAF | Préparation et classement de l'accusé ; dépôt manuel sur net-entreprises.fr | API DPAE à accès restreint (habilitation) selon data.gouv ; fiche non relisible depuis le conteneur, je reprends le registre (lu le 01/12) | Aucun envoi sans accord du porteur : correct |
| Météo | Réel non vérifié (data.gouv, climatologie Paris) | Météo-France : API d'observation, climatologie et prévision (AROME, ARPEGE), « ouvert avec un compte », données gratuites (data.gouv.fr/organizations/meteo-france/dataservices) | INT-008 |
| INSEE (hôtellerie) | Réel non vérifié | `https://api.insee.fr/series/BDM/V1`, accès ouvert, 30 appels par minute et par IP (data.gouv.fr/dataservices/api-series-chronologiques) : l'URL du code est confirmée | |
| OCR | **Réel local** (Tesseract et Poppler dans le Dockerfile:31) ; IA Anthropic en option | — | INT-001, INT-002 |
| IA Anthropic | Réel non vérifié (aucune clé) | Modèle et tarif confirmés | INT-001 |

Fréquences (`scheduler.ts`) : passe toutes les 15 min dans le processus Next (`instrumentation.ts`), verrou en mémoire (une seule instance déclarée dans `deploy/docker-compose.prod.yml`). Pennylane : de 1 à 168 h au choix, 24 h par défaut. Boîtes Gmail : 30 min. Plateformes de réservation : 15 min (mock seulement). Données publiques : une fois par 20 h, après 6 h. Il n'existe pas de verrou en base : deux conteneurs ouverts en même temps pendant un déploiement feraient deux planificateurs. Ce risque est atténué par les clés d'idempotence (**SUPPOSÉ**, non testé).

## 5. Partie B — IA et automatisations

| Capacité demandée | État | Moteur | Garde-fous / remarques (preuve) |
|---|---|---|---|
| Assistant par poste | Partiel | LLM (Claude), clé payante | Outils en lecture seule filtrés par permission, quota journalier par personne, plafond en USD (`assistant.ts:1-6, 40`). Pas de déclinaison par poste (IA-002) |
| Analyse des performances | Existe | Déterministe | Rapport de gestion, menu engineering, productivité des serveurs, budget comparé au réel |
| Détection d'anomalies | Partiel | Déterministe | `intelligence/rules.ts` (hausses de prix, ventes, budget), écarts de stock théorique, écarts de BL. Pas de détection statistique (CA anormal d'un jour, annulations de tickets) |
| Prévision du CA | Existe | Déterministe | Même jour N-1 ± 3 semaines, correction fériés et vacances mesurée, plancher des réservations, « Donnée manquante » sans historique (`forecast/adjust.ts`). Pas de météo (INT-008) |
| Prévision de la masse salariale | Partiel | Déterministe | Estimation depuis le planning et les pointages (`payroll-cost.ts`), « ni la paie ni la comptabilité » |
| Prévision des commandes | Existe | Déterministe | `order-planning.ts` : ventes prévues × fiches techniques − stock − en commande ; brouillon, aucun envoi |
| Optimisation du planning | Partiel | Heuristique | `auto-planning.ts` : proposition en brouillon, jamais publiée automatiquement. Pas d'optimisation sous contraintes (repos de 11 h, coût) vérifiée ici |
| Ruptures | Partiel | Déterministe | Seuils et stock théorique ; dépend des ventes importées à la main |
| Gaspillage | Partiel | Déterministe | Pertes déclarées, DLC et lots ; aucune analyse des causes |
| Lecture des factures et BL | Partiel | OCR local par règles, IA en option | BL : INT-001 et INT-002. Factures : seulement via les lignes Pennylane ; aucun OCR de facture ; ALTAIR Mail ne fait que trier les pièces jointes |
| Étiquettes | Existe | Déterministe | `kitchen-labels.ts` : DLC, INCO, lot, PDF Brother |
| Avis clients | Partiel | Modèles de réponse, LLM seulement pour les actualités | Publication automatique à double verrou ; avis Google bloqués par l'accès API ; pas d'analyse de sentiment |
| Briefings et débriefings | Débriefing chiffré seulement | — | IA-001 |
| Rapports quotidiens | Existe | Déterministe | Rapport de fermeture et rapports programmés par e-mail |
| Alertes | Existe | Déterministe | Centre d'alertes, automatisations SI/ALORS, délais, validation (AUTO-ADV-001 à 003), arrêt d'urgence |
| Recommandations | Existe | Déterministe | Avec impact (`Figure`), hypothèses et confiance ; suivi ignorer ou traiter |
| Aide aux contrôles | Existe | Déterministe | Dossier HACCP, partage de conformité, procédure « SOS contrôle » |

**Garde-fous** : pas d'invention de données (les `Figure` affichent « Donnée manquante », le prompt BL dit « pas de calcul », le prompt des actualités dit « n'utilise QUE les faits fournis ») : **conforme**. Pas de validation fictive (brouillons, actions et publication des avis toujours validés par une personne) : **conforme**. Décisions sensibles (RH, paiement, DPAE) : aucune n'est automatique : **conforme**. Données envoyées à un tiers : Anthropic (questions, résultats des outils dont noms de salariés et de clients, photos de BL) **uniquement si une clé est saisie**. La mention des transferts reste à compléter (INT-010).

**Saisies manuelles encore nécessaires (automatisables)**
1. Ventes : import CSV quotidien → API Cashpad (directe ou via Chift) ou dépôt planifié d'un export.
2. Factures d'achat sans Pennylane : saisie manuelle → OCR de facture (même moteur que les BL) ou pièces jointes d'ALTAIR Mail.
3. BL : photo à prendre (bien) ; correction d'INT-002 ; à terme, EDI DESADV des grossistes si un jour accessible.
4. Réservations TheFork et OpenTable : CSV → API partenaire. **Zenchef a une API (offre Grow) : piste réaliste.**
5. Avis Google et Tripadvisor : saisie ou CSV → API GBP une fois l'accès accordé.
6. Éléments de paie : export CSV transmis à la main → format Silae du cabinet ou API PayFit.
7. DPAE : dépôt manuel sur net-entreprises.fr → API DPAE (habilitation).
8. Relevés de température : téléphone → sondes (point d'entrée prêt, aucun matériel choisi).
9. Publication sur les réseaux : export PNG manuel → API Meta (accès standard pour ses propres comptes).
10. Historique de reprise (anciens logiciels de planning, HACCP, achats) : ressaisie → imports de reprise (un logiciel de planning a une API).

## 6. Sources web consultées (2026-12-01)
- https://docs.chift.eu/connectors/pos/cashpad (lu) · page partenaire Cashpad d'un logiciel de stocks (lu)
- Documentation API d'un logiciel de planning (lu)
- https://pennylane.readme.io/reference/gettransactions (lu)
- https://help.zenchef.com/hc/en-gb/articles/27690768125597-Zenchef-API (lu)
- https://developers.google.com/my-business/content/prereqs (lu)
- https://developers.facebook.com/docs/instagram-platform/app-review (lu)
- https://developers.payfit.io/docs/how-to-become-a-partner (lu) · https://developers.apideck.com/apis/hris/silae-fr (lu, source tierce)
- https://apitracker.io/a/sundayapp (lu, source tierce, sans contenu API)
- https://edicomgroup.com/fr/connecteurs/metro (lu)
- https://www.data.gouv.fr/organizations/meteo-france/dataservices (lu) · https://www.data.gouv.fr/dataservices/api-series-chronologiques (lu)
- Recherches sans lecture concluante : site d'une application HACCP (aucune page API trouvée) ; TheFork (seulement apis.io, tiers) ; dev.opentable.com/partner-portal/faqs (contenu vide) ; data.gouv DPAE et insee.fr/fr/information/2862759 (erreur serveur) ; Enedis Data Connect (résultats PDF non lus).

## 7. Notes /100

- **Intelligence artificielle : 52/100.** Les plus : un socle « IA niveau 1 » déterministe solide et honnête (recommandations avec impact, aucune invention, validation humaine partout), un modèle et un tarif corrects, un plafond de dépense. Les moins : un LLM limité à 3 usages et inactif sans clé ; la lecture IA des BL probablement cassée sur Opus 5.5 (INT-001) ; un OCR gratuit fragile (INT-002) ; pas d'assistant par poste, de briefing, d'analyse des avis ni de détection statistique d'anomalies ; une gouvernance IA documentaire obsolète.
- **Automatisations : 70/100.** Les plus : un moteur SI/ALORS riche (conditions, délais, validation), des brouillons idempotents, un arrêt d'urgence, des rappels (commandes, réservations, signatures, nuisibles), RappelConso, une file d'e-mails robuste. Les moins : le planificateur s'arrête en cascade (INT-005), aucun quota Gmail (INT-006), un planificateur dans le processus sans verrou en base, et l'essentiel des données d'entrée (ventes, avis, réservations des plateformes) reste manuel.
- **Intégrations : 38/100.** Les plus : un registre exemplaire d'honnêteté, des secrets chiffrés, OAuth et Pennylane bien construits, des imports idempotents, du web push réel, Gmail en envoi vérifié. Les moins : **une seule intégration vérifiée en production** (l'envoi Gmail) ; Pennylane, Google, Meta, Gmail en lecture et l'IA n'ont jamais été appelés réellement ; caisse, réservations, paie, grossistes et énergie restent manuels ou absents ; un logiciel de planning, l'application HACCP, le logiciel de stocks et Sunday ne sont pas dans le registre ; l'API Zenchef est mal renseignée ; la démo montre « tout relié » (INT-004).

## 8. Verdict : quels logiciels ALTAIR peut-il réellement remplacer, du point de vue des intégrations ?

**Remplaçables aujourd'hui (pas de dépendance à une API externe)**
- **l'application HACCP** (HACCP : relevés, nettoyage, DLC, étiquettes, plan de maîtrise, RappelConso) : les fonctions sont internes. Seule manque la reprise de l'historique l'application HACCP (aucune API publique trouvée), à conserver en archive.
- **Logiciels de planning pour le planning et la pointeuse** : c'est interne. La paie reste chez le cabinet par export CSV, comme avec un logiciel de planning aujourd'hui. Réserve : l'API d'un logiciel de planning permettrait une reprise de l'historique, qui n'est pas codée.
- **Outils de réponse aux avis et de publication, en mode manuel** (modèles, copier-coller), à condition d'accepter de publier à la main.
- **Envoi d'e-mails de campagne simple** (moins de 400 destinataires, avec la réserve du quota Gmail).

**Pas encore remplaçables**
- **Cashpad** : ALTAIR ne le remplacera jamais (caisse officielle), et ne le **lit** pas encore. Tout ce qui dépend des ventes (CA, food cost, ruptures, prévisions, commandes du jour) repose sur un import CSV quotidien manuel, fragile (INT-003).
- **le logiciel de stocks** (stocks et fiches techniques connectés à la caisse) : le logiciel de stocks lit Cashpad par API, ALTAIR non. Sans flux de ventes automatique, le stock théorique d'ALTAIR n'est pas à jour au quotidien.
- **TheFork Manager / Zenchef / OpenTable** (canal de réservation et de distribution) : aucune API connectée. ALTAIR peut servir de cahier interne avec import CSV, mais pas de gestionnaire de réservations multi-canal.
- **Pennylane** : jamais remplacé (comptabilité officielle). Le connecteur en lecture n'a jamais été validé par un appel réel.
- **Sunday** (paiement à table) : hors périmètre, pas d'API connue.
- **Logiciel de paie (Silae / PayFit) et DPAE** : préparation seulement ; dépôt et transmission manuels.
- **Outils de gestion des avis Google ou d'Instagram automatisés** : bloqués tant que les accès GBP et Meta ne sont pas obtenus.
- **Commandes fournisseurs connectées (EDI Metro, plateformes de commande)** : absentes ; les commandes partent par e-mail ou PDF.
