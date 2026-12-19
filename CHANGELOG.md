# Journal des modifications

## [0.635.2] — 19/12/2026 — Caisse Cashpad reliée à ALTAIR

### Ajouté (demande de Jonas du 19/12 : accès Cashpad de chaque établissement saisis par le client, chiffres reliés à tous les modules)
- **Ventes › Caisse Cashpad** (`/ventes/caisse`) : accès par établissement (identifiant d'installation, e-mail de l'utilisateur API, clé API chiffrée AES-256-GCM, adresse du serveur facultative limitée aux noms `*.cashpad.net|fr|io` en https). Test réel aussitôt ; « En attente » tant que Cashpad n'a pas répondu (rien n'est simulé).
- **Unité des montants confirmée par le restaurant** : ALTAIR montre un vrai total (dernière clôture ou journée en cours) lu de deux façons (euros / centimes) ; aucun import avant ce choix (`confirmCashpadUnit`).
- **Lecture des clôtures** (`runCashpadSync`, `src/lib/services/finance/cashpad.ts`) : liste `archives` depuis le dernier numéro lu, contenu `archive_content` converti au format ALTAIR v2 (`src/lib/cashpad/convert.ts`) puis enregistré par le même chemin qu'un import de fichier (`importParsedSales`, extrait de `importSalesFile`) : contrôles TVA, doublons de ligne et de ticket, mois clôturé. Lot `source = "cashpad"`. Première lecture : 60 derniers jours ; 40 clôtures au plus par passage ; planificateur toutes les heures (`runAutoSyncs`).
- Conversion : tickets annulés ignorés ; lignes gardées si leur total égale le ticket (montant de ligne ou prix unitaire × quantité), sinon un article par taux depuis le récapitulatif de TVA ; paiements gardés si leur somme égale le ticket ; taux 10 / 0,1 / 1000 ramenés au taux connu.
- **Journée en cours** (`live_data`) affichée en `Figure` provisoires (ventes TTC/HT, tickets, couverts, ticket moyen, couvert moyen, encaissements par moyen ; mêmes chiffres que la « Synthèse » du back-office Cashpad), jamais enregistrée.
- Centre des connexions : Cashpad par établissement (synchronisation, lecture automatique, déconnexion : clé et historique effacés, ventes gardées). Bouton « Caisse Cashpad » en tête de Ventes.
- Tests : `tests/unit/cashpad-convert.test.ts`, `tests/integration/cashpad.test.ts` (faux Cashpad, aucun réseau). Aucune migration (table `integration_connections` existante).

### À vérifier au premier appel réel (K-671)
- API sans documentation publique : routes et champs relevés dans le connecteur libre tap-cashpad (lu le 19/12/2026, aucun code repris) et les pages d'aide Chift, Skello, Belorder. `INTEGRATION_REGISTRY.md` et `registry.ts` mis à jour.
## [0.635.0] — 19/12/2026 — Marketing : une seule saisie, des chiffres justes (audit Marketing, lot 2)

### Ajouté (audit Marketing du 19/12, MKX-10, 12, 14 et 16)
- **Horaires saisis une seule fois (MKX-12)** : Référencement › horaires de la fiche Google, case « Mettre les mêmes horaires sur la page Facebook » (cochée si la page est reliée) ; seuls les horaires partent sur Facebook, audit `social.page_hours_sync` (`syncFacebookHours`, `pageHoursFromWeek`). La page Facebook renvoie vers Référencement.
- **Rapport du mois (MKX-14)** : Marketing › Aujourd'hui › Rapport du mois (`/marketing-aujourdhui/rapport`) : avis (nombre, comparaison, note, réponses, 1-2 ★), fiche Google (vues, appels, itinéraires, site, réservations ; « Donnée manquante » si Google n'a pas relevé le mois), Instagram et Facebook (parues, en échec), clients (nouvelles fiches, accords e-mail), chaque partie selon ses droits, imprimable. Envoi par e-mail le 1er du mois à partir de 8 h, seulement à la personne qui l'a demandé (bouton « Le recevoir chaque mois »), avec ses droits, un mois une fois ; jamais pour une organisation de démonstration.
- **Avis par mois expliqués (MKX-16)** : carte « Avis par mois » sur Aujourd'hui (6 mois) qui compare les avis lus par ALTAIR au total annoncé par Google : lecture incomplète (comparaison pas fiable) ou complète (la baisse est réelle, sans cause inventée) (`src/lib/reputation/trend.ts`).

### Corrigé
- **Score de référencement contradictoire (MKX-10)** : téléphone, site, description et horaires présents sur la fiche Google reliée (dernière lecture) comptent dans le score, même s'ils ne sont pas recopiés dans la fiche Référencement.
- **Compteurs de photos (MKX-12)** : l'idée « photos jamais publiées » comptait toute la médiathèque (photos de produits et fichiers compris, 484) ; elle compte maintenant les mêmes photos que « Mes photos » d'Instagram et Facebook. Une seule photothèque rappelée sur Mes photos et Mes fichiers.

### Technique
- Migration `0272_rapport_marketing_mensuel` (colonnes `reputation_settings.monthly_report_by`, `monthly_report_last`). Étape du planificateur « rapport marketing du mois ».
- Tests : `tests/unit/marketing-lot2.test.ts`, `tests/integration/rapport-marketing.test.ts`, `tests/integration/social.test.ts`.

## [0.634.10] — 19/12/2026 — Finance : les chiffres Pennylane enfin justes

### Corrigé (captures de Jonas du 19/12 : ALTAIR 517 655 € à payer, Pennylane 67 468 €)
- **Factures « payée hors Pennylane » et « paiement trouvé »** (`payment_status` paid_offline, payment_found) : payées, même quand `paid` vaut false et que le reste n'est pas remis à zéro (`PAID_PAYMENT_STATUSES`, `mapRecord`). Vraies données : 416 factures comptées à tort à payer, ~220 000 €.
- **Factures « à traiter »** (to_be_processed, ~370 factures dont beaucoup de 2025) : hors « À payer », hors prévision de trésorerie et hors total « fournisseurs à payer », comme dans Pennylane (209 factures à payer, toutes to_be_paid) ; comptées à part en haut de « À payer » (`unprocessedPayables`). Elles restent dans la TVA et les charges.
- **Pièces anciennes** (plus de 400 jours, plus relues après la première lecture complète) : leur état payé est recalculé depuis la pièce gardée à chaque lecture (`settleStoredPaid`), sans migration.
- **Opérations « à justifier »** : justificatif exigé ET montant pas couvert par une facture (`outstanding_balance` ≠ 0, `transactionToJustify`) ; avant, `attachment_required` seul (3 440 contre ~80 dans Pennylane).
- **Avis de paiement aux fournisseurs** : les factures rangées payées par cette correction (paid_offline / payment_found modifiées avant le 20/12/2026) sont de l'historique, aucun e-mail ne part d'un coup (`reclassifiedHistoric`).
- Aucune migration. Test : `tests/unit/pennylane-statuts-paiement.test.ts`.


## [0.634.9] — 19/12/2026 — Aide › Applications refaite autour des boutiques

### Changé (demande de Jonas du 19/12 : « refaire cet espace, vu que j'ai les applications sur Play Store et App Store, mieux présenter et plus simple »)
- **`/aide/applications`** : n'explique plus l'installation par le navigateur en premier. Une carte par application des boutiques (PLANNING, POINTEUSE, HACCP, COMMANDE, MARKETING) : icône de la boutique, pour qui, à quoi elle sert, mode de connexion, boutons « App Store » / « Google Play » vers les vraies fiches (les 10 fiches ouvertes et vérifiées le 19/12/2026, éditeur KLENCIO) et, sur ordinateur, un QR code « Scanner avec le téléphone ».
- Connexion en deux encadrés : compte (accès ouvert dans Équipe) ou appareil du restaurant (« Ajouter un appareil » dans Pointeuse / HACCP / Achats › Tablettes et téléphones, puis « Appairer avec un QR code ou un code » dans l'appli). Conseils tablette regroupés ; installation par le navigateur repliée en bas.

### Ajouté
- **`/appli/<code>`** (public, sans base) : iPhone / iPad → App Store, Android → Google Play, ordinateur ou code inconnu → `/decouvrir#applications`. `storeForUserAgent` et `storeUrlFor` dans `src/lib/site/stores.ts`. Ajouté à la surface publique relue (`tests/unit/surface-publique.test.ts`).
- Tests : `tests/unit/site-stores.test.ts`. Pas de migration.

## [0.634.8] — 19/12/2026 — Réponses aux avis : tout corriger en un appui, menu Marketing gardé

### Corrigé (demandes de Jonas du 19/12)
- **Tout corriger en un appui** : « Tout corriger sur Google » met en file **toutes** les réponses publiées avec « @[Prénom] » (la lecture était limitée à 2 000, les suivantes apparaissaient petit à petit). Envoi en arrière-plan, 40 par minute, seulement de 8 h à 22 h (la suite reprend le lendemain à 8 h), à la suite des corrections déjà en file (`correctPublishedReplies`, `inPublishWindow`).
- **Avancement visible** : à envoyer, en cours d'envoi (avec l'heure de fin prévue), à réécrire sur Google ; la carte disparaît quand tout est corrigé (`correctionProgress`).
- **Menu Marketing gardé** : la page « Réponses aux avis » est de nouveau sous Marketing › Google (`/reputation/reponses`) ; l'ancienne adresse de Réglages y renvoie, le lien de Réglages › Modules aussi.
- Test : `tests/integration/google-reviews-anciens.test.ts` (45 réponses : 40 à 21 h 59, 5 le lendemain à 8 h). Pas de migration. K-670.

## [0.634.6] — 19/12/2026 — Réglages Achats séparés par établissement

### Corrigé (demande de Jonas du 19/12 : « Chaque établissement est séparé, seul le gérant du groupe a accès à ça »)
- **Achats › Réglages** montre seulement l'établissement choisi (bouton « Restaurant » ou `?e=`). Le bloc « Organisation » devient « Tous les établissements » et n'apparaît qu'au gérant du groupe : accès à tous les établissements, au moins deux établissements, vue « tous » choisie. Un compte avec un seul restaurant ne le voit plus.
- Origine affichée « tous les établissements » au lieu de « organisation » (Réglages, Prix, Hausses).
- Côté serveur, inchangé : le niveau « tous les établissements » reste refusé à un compte limité à certains établissements (`savePurchaseControl`). Pas de migration.

## [0.634.2] — 19/12/2026 — Connexions : tous les comptes au même endroit

### Changé (demande de Jonas du 19/12 : « c'est vraiment sur cette page qu'on lie tout », au plus simple et propre)
- **Réglages › Connexions** : une liste, une ligne par compte (icône, nom, usage en une ligne, état « Connecté », « À relier », « 1 sur 2 », « En erreur »). Google, Facebook et Instagram, Club des groupes s'ouvrent sur place (`<details>`) ; boîte Gmail d'envoi et Pennylane mènent à leur page de réglage. Textes de la partie Google raccourcis ; Facebook et Instagram : choix de l'établissement seul, sans période.
- **Compte du Club des groupes** relié dans Connexions, établissement par établissement (`src/components/groups/club-connection-view.tsx`, mêmes actions et mêmes droits). La page **Groupes** n'a plus le formulaire : elle dit seulement si le compte est relié, avec un lien vers Connexions.
- Aucune connexion existante touchée, pas de migration.

## [0.634.0] — 19/12/2026 — Marketing : l'appli devient le poste de pilotage (audit Marketing, lot 1)

### Ajouté (audit Marketing du 19/12, MKX-07 et MKX-17)
- **Marketing › Aujourd'hui** (`/marketing-aujourdhui`, `src/lib/services/marketing/today.ts`) : page d'accueil de l'application MARKETING et du module. Alertes (fiche Google non reliée, réponses publiées avec « @[Prénom] », Instagram / Facebook non reliés ou en erreur), trois gros boutons (Publier une photo, Avis, Ma fiche Google), avis à relire (réponses retenues et avis 1-2 ★ du mois sans réponse), note Google (toutes et 90 jours), avis de la semaine, vues de la fiche sur 28 jours (« Donnée manquante » sans relevé Google), prochaines publications et publications à valider. Chaque partie suit son droit (Avis, Marketing).
- **Application MARKETING** : s'ouvre sur Aujourd'hui (au lieu de Mes fichiers), barre du bas Aujourd'hui · Avis · Instagram · Fichiers ; Réglages › Connexions et Réponses aux avis s'ouvrent maintenant dans l'application (avant : « Cette page appartient à un autre module »). Aucune nouvelle version des stores nécessaire (page de départ lue par le serveur).

### Changé
- Cibles tactiles d'au moins 44 px au téléphone (Apple, 44 pt) : filtres en pastilles, boutons Copier, pagination des avis et du référencement, choix du nombre d'avis par page, lignes d'avis du panneau. Mesure locale (390 px, écran tactile) : Avis 0 cible trop petite sur 32 (31 sur 43 avant), Référencement 14 sur 297, toutes des liens dans le texte (112 sur 142 avant), Connexions, Mes fichiers et Aujourd'hui 0.
- Accès salarié « Marketing » et compte Marketing seul : arrivée sur Aujourd'hui.
- Aucune migration. Tests : `tests/integration/marketing-aujourdhui.test.ts`, `tests/unit/access-parts.test.ts`, `tests/unit/redirect.test.ts`.

## [0.633.3] — 19/12/2026 — Groupes du Club : motif d'une fiche absente

### Ajouté (retour de Jonas le 19/12 : fiches lues sur FCSOLEIL, pas sur un autre établissement)
- **Page d'un groupe sans fiche PDF** : elle donne le motif de la dernière lecture du compte du Club de cet établissement : fiche pas encore déposée par le Club (la ligne du Club porte `pdf: false` ; son site affiche alors « Document PDF absent »), fiche refusée (code), fiche illisible ; plus l'heure de la dernière lecture, l'erreur éventuelle, ou le fait que la lecture automatique est arrêtée. Motifs gardés dans la configuration publique de la connexion (`pdfMissing`, remplacés à chaque lecture), jamais l'identifiant.
- Aucune migration. Tests : `tests/unit/groups-club.test.ts`, `tests/integration/group-bookings.test.ts`.

## [0.633.2] — 19/12/2026 — Planning : dévalider un shift

### Ajouté (demande de Jonas du 19/12 : « la possibilité aussi de dévalider le shift »)
- **Bouton « Dévalider »** dans la petite fenêtre d'un shift validé (`quickUnvalidateShift`, grille du planning) : heures réelles effacées, le planning montre de nouveau les heures pointées ; repas prévus du shift gardés. Sans motif, comme la modification directe d'un shift validé (choix du 06/12) ; journal `shift.unvalidate` (`{ quick: true }`, avant complet).
- Mois clôturé (Finance) ou verrouillé (RH › Fin de mois) : refusé (`loadShift` → `openPeriod`).
- `unvalidateShift(ctx, id, null)` = annulation sans motif ; avec un texte, l'annulation motivée de « Plus d'options » et de l'émargement ne change pas.
- Test : `tests/integration/real-hours.test.ts` (sans motif, repas gardés, journal, refus salarié, refus mois verrouillé). Aucune migration.

## [0.633.1] — 19/12/2026 — Ma fiche Google : tout se modifie depuis ALTAIR

### Ajouté (demande de Jonas du 19/12 : « changer tout ce qu'il y a sur une fiche Google depuis ALTAIR »)
- **Référencement › Fiche publique** (fiche Google reliée) : nom, statut et date d'ouverture, adresse, catégories (principale + secondaires choisies dans la liste officielle de Google par recherche), description, téléphones (principal + 2 autres), site, horaires, **horaires exceptionnels**, **attributs** (Wi-Fi, terrasse, paiements, liens… liste proposée par Google pour la catégorie de la fiche) et libellés internes. Chaque partie garde son propre bouton ; seule cette partie part chez Google (`updateMask` ou `attributeMask` limité, rien si inchangé).
- Nom, adresse, catégories et statut : avertissement « peut déclencher une nouvelle vérification de votre fiche par Google » et case « J'ai compris » obligatoire (vérifiée aussi par le serveur).
- « Google contrôle encore une modification » affiché quand la fiche a des modifications en attente (`metadata.hasPendingEdits`).

### Changé
- Téléphones envoyés ensemble (`phoneNumbers`, principal + autres) comme l'exige Google, au lieu de `phoneNumbers.primaryPhone`.
- Tests : `tests/integration/fiche-google-parties.test.ts` (faux Google : chaque partie seule, refus sans « J'ai compris », recherche de catégories, attributs modifiés seuls) et `tests/unit/fiche-google-tout.test.ts`. Pas de migration. Documentation Google vérifiée le 19/12/2026. Rien essayé sur une vraie fiche (K-669).

## [0.633.0] — 19/12/2026 — RH lot 4 : trouver un remplaçant pour un shift

### Ajouté (audit RH approfondi du 19/12, lot 4 choisi par Jonas)
- **« Trouver un remplaçant »** dans la fenêtre d'un shift du planning (shift pas encore validé) : collègues sous contrat ce jour, de l'établissement et des autres restaurants de la même société (prêt), essayés « comme si » le shift leur était donné. Pour chacun : les alertes que ce shift ajouterait (48 h, 11 h de repos, 6 jours, chevauchement, temps partiel, titre de travail, mineur, disponibilités), en vert / orange / rouge, et ses heures de la semaine. Ordre : sans alerte, même équipe, pas de prêt, moins d'heures. Absent toute la journée ou autre société : écarté. « Lui donner » déplace le shift avec les contrôles habituels. Proposition seulement, rien n'est bloqué.
- `src/lib/team/replacement.ts` (`rankReplacements`), `suggestReplacements` (`src/lib/services/team/planning.ts`, droit `team.manage`, lecture seule), action `replacementsDnd`.
- Pas compté dans l'essai : la moyenne de 44 h sur 12 semaines (l'alerte reste sur la grille après le choix).
- Aucune migration. Test : `tests/integration/rh-lot4-remplacant.test.ts`.

## [0.632.0] — 19/12/2026 — RH lot 3 : applis salarié (agenda du téléphone, salarié prêté)

### Ajouté et corrigé (audit RH approfondi du 19/12, lot 3 choisi par Jonas)
- **Mon planning dans l'agenda du téléphone** : lien « Ajouter mes shifts à l'agenda du téléphone » sous la semaine (Mon espace et appli PLANNING). Fichier `.ics` (`/mon-planning/agenda`, `src/lib/team/my-calendar.ts`) : semaine en cours et 4 suivantes, semaines publiées seulement, un événement par shift en UTC (changement d'heure compris, `shiftInstants`), UID = shift (réimporter met à jour au lieu de doubler), rappel 1 h avant, lieu = restaurant. Rien sur les collègues, ni taux, ni note de la direction. Dans les applis des stores, ouvert dans le navigateur du téléphone par lien signé (`APP_FILE_ROUTES`).
- **Salarié prêté** (suite du lot 2) : ses shifts dans l'autre restaurant de la même société apparaissent dans Mon planning (« En prêt : Resto ») dès que ce restaurant publie la semaine, et comptent dans le total. La borne de ce restaurant le propose le jour de son shift et accepte son pointage (`kioskBoard`, `punch` : shift du jour ou de la veille dans cet établissement) ; sans shift, refusé comme avant.
- **Stores** : `mobile/store/confidentialite.md`, données à déclarer (position au pointage, photo, jeton de notification) pour App Store Connect et Google Play.
- **Notifications des applis** : le code d'envoi (Firebase pour Android, Apple pour iPhone) et le déploiement des clés sont en place depuis v0.414 ; il manque seulement les clés de Jonas (secrets GitHub `ALTAIR_FCM_SERVICE_ACCOUNT`, `ALTAIR_APNS_KEY_P8`, `ALTAIR_APNS_KEY_ID`, `APPLE_TEAM_ID` ; `ANDROID_GOOGLE_SERVICES_JSON` pour les applis Android).
- Pas fait : pointage par téléphone d'un salarié prêté dans la zone de l'autre restaurant (K-668).
- Aucune migration. Tests : `tests/unit/my-calendar.test.ts`, `tests/integration/rh-lot3-pret-agenda.test.ts`.

## [0.631.0] — 19/12/2026 — RH lot 2 : conformité, prêt entre restaurants, vitesse (audit RH approfondi)

### Ajouté et corrigé (audit RH approfondi du 19/12, lot 2 choisi par Jonas)
- **Temps partiel** (`checkEmployeeWeek`, `src/lib/team/planning.ts`) : heures complémentaires au-delà du dixième du contrat (orange, possible avec accord), au-delà du tiers (rouge), et rouge dès 35 h (L3123-9, L3123-20, L3123-28). Avant : 35 h planifiées pour un contrat de 24 h sans alerte.
- **Titre de travail** : alerte rouge si un shift tombe après la fin de validité du titre en cours, ou si le titre est attendu mais pas reçu (L8251-1). Le message ne montre pas la date (donnée réservée, ADR-095).
- **Amplitude** au-delà de 13 h dans la journée (orange), **demi-journée d'absence + shift** le même jour (orange), **réception 12 h** par jour (HCR).
- **Prêt entre restaurants de la même société** (`loadEmployeeIn`, `getWeek().loanable`) : un salarié se planifie dans un autre établissement de la même société ; il apparaît « (prêt · restaurant) » en fin de liste. Entre deux sociétés : refusé (prêt de main-d'œuvre, convention écrite, L8241-2). La paie répartissait déjà ces heures (RH-13).
- **Registre unique du personnel** (`personnelRegister`) : une ligne par embauche ET par établissement ; mutation dans le même compte relue au journal (`employee.transfer`) : sortie la veille dans l'ancien établissement (« (mutation) »), entrée à la date dans le nouveau. CSV, dossier de contrôle et PDF utilisent la date d'entrée dans l'établissement.
- **Fin de mois** : contrôles « Extras : 60 jours par trimestre » (orange dès 50 j, rouge au-delà de 60, HCR avenant n° 2 art. 14) et « Contingent d'heures supplémentaires » (heures au-delà de 35 h depuis le 1er janvier, orange dès 300 h, rouge au-delà de 360 h, HCR art. 5.3 ; estimation à confirmer par la comptable).
- **Vitesse** : `parisOffsetMin` créait un `Intl.DateTimeFormat` à chaque appel (20 s sur 23) : règle européenne de l'heure d'été depuis 1996 (vérifiée à la minute contre Intl sur 1996-2040), formateur en cache avant. `detectPayrollOverlap` recopiait la liste des jours à chaque journée (22 s) : ensemble par établissement. Contrats indexés par salarié dans `payrollCostInputs`. Mesures locales (données fictives) : masse salariale 1 mois × 3 000 salariés 22,9 s → 1,9 s ; 12 mois × 300 salariés 55,3 s → 1,4 s ; semaine de planning 300 salariés 270 → 150 ms.
- **Appli salarié** (Mon espace, applis PLANNING) : libellés de la barre du bas sur une ligne (« AbsencesDocuments » se touchaient sur iPhone 13) ; onglet « Pointer » caché quand ni le téléphone ni le QR code de la borne ne servent à pointer.
- Pas fait dans ce lot : valeur du repas HCR proposée par défaut, report de 15 mois des congés acquis pendant la maladie (K-667).
- Aucune migration. Tests : `tests/unit/planning-audit-rh-lot2.test.ts`, `tests/integration/planning-pret-salarie.test.ts`.

## [0.630.0] — 19/12/2026 — RH : verrou du mois sans le pack Finance (audit RH lot 1)

### Corrigé (audit RH approfondi du 19/12, RHA-P0-2, lot 1 choisi par Jonas : « Les 4 lots, un par un »)
- **Mois RH verrouillable sans Finance** : `src/lib/services/team/rh-lock.ts` (`lockRhMonth`, `unlockRhMonth`, `rhMonthLock`) écrit la même clôture que Finance › Clôtures (`period_closes`, instantané `{ source: "rh" }`). Tous les gardes existants (shifts, pointages, absences, contrats, transferts, planning automatique) refusent alors une écriture datée dans ce mois. Droits : `clock.manage` + `team.sensitive` (direction, RH). Mois terminé seulement ; déverrouiller exige un motif (5 caractères), journal `period.reopen`. Un mois clôturé dans Finance ne se déverrouille pas depuis RH sans `budget.manage`.
- **RH › Fin de mois** : bandeau « 🔒 verrouillé le … par … » ou « ouvert », bouton « Verrouiller le mois » (confirmation) et « Déverrouiller » avec motif.
- **Paramètres de paie** : la garde des mois clôturés (ARC-32, v0.620) s'applique aussi aux mois verrouillés depuis RH (même table `period_closes`).
- **Suppression d'une fiche** : bloquée dès qu'un shift validé existe (heures faites = donnée de paie) ; avant, les shifts validés partaient avec la fiche.
- Finance › Clôtures : un verrou posé depuis RH n'affiche pas d'écart (pas d'instantané Finance).
- Message des mois clos : « déverrouillez le mois (RH › Fin de mois ou Finance › Clôtures, avec un motif) ».
- Non fait, volontairement : motif obligatoire à chaque modification d'un shift validé (choix de Jonas du 06/12 : modification directe ; le verrou protège les mois envoyés).
- Aucune migration. Test : `tests/integration/rh-verrou-mois.test.ts` (exemple de l'audit : janvier à 18 €/h ne passe plus à 25 €/h une fois verrouillé).
## [0.629.3] — 19/12/2026 — Groupes du Club : fiche PDF reçue

### Corrigé (signalé par Jonas le 19/12 sur un compte client : menu, infos, TVA et fiche PDF absents)
- **Fiche PDF du Club jamais téléchargée** : ALTAIR la demandait avec l'en-tête « Accept: application/json » seul, alors que le site du Club la demande comme un fichier (en-tête d'axios « application/json, text/plain, */* », relu dans son code public le 19/12). La fiche est maintenant demandée comme un PDF ; le menu, la nationalité, les infos, le tarif par personne, la TVA 10/20 %, les divers, le mode de facturation et le lien « Voir la fiche PDF du Club » se remplissent à la lecture suivante (toutes les 15 minutes) pour les groupes déjà reçus.
- Une fiche refusée ou illisible n'est plus ignorée en silence : son motif s'ajoute aux lignes écartées de la lecture. Une ligne où le Club indique « pas de PDF » n'est plus demandée. Fiche acceptée aussi si le Club l'envoie en base64.
- La première fiche reçue pour un groupe déjà connu complète le groupe sans être notée « Modifié par le Club » dans l'historique.
- Page du groupe : tant que la fiche n'est pas reçue, la page le dit (au lieu d'un simple « Donnée manquante »).
- Aucune migration. Chaque établissement garde son propre compte du Club (rappel de Jonas). Tests : `tests/unit/groups-club.test.ts`, `tests/integration/group-bookings.test.ts`.

## [0.629.2] — 19/12/2026 — Architecture : suppressions validées (ARC-15, ARC-28)

### Retiré (accord de Jonas du 19/12, carte « Oui, supprimer »)
- Migration 0271 : `supplier_order_reminders` supprimée seulement si vide (sinon conservée, message au journal) ; plus lue depuis v0.588.
- 5 index en double : `companies_org_idx`, `purchase_items_org_idx`, `recipes_org_idx`, `suppliers_org_idx` (retirés seulement si l'index unique `*_org_id_uq` de 0270 existe) et `purchase_order_lines_order_idx` (couvert par `purchase_order_lines_item_uq`).
- `schema.ts`, `docs/regles/REGLES_DONNEES.md` et `docs/donnees/` à jour. Sauvegarde avant mise en ligne = copie.

## [0.629.1] — 19/12/2026 — Ma fiche Google : une partie à la fois

### Corrigé (demande de Jonas du 19/12)
- **Ma fiche Google partie par partie** (`/referencement`) : description, téléphone, site web et horaires ont chacun leur formulaire et leur bouton « Enregistrer … sur Google ». Seule la partie enregistrée part chez Google (masque de mise à jour limité à ce champ, `saveGoogleSectionAction`) ; une partie inchangée n'envoie rien. Avant, un seul bouton renvoyait description, téléphone, site et horaires ensemble.
- Le formulaire ALTAIR (mots-clés, quartier, liens…) n'envoie plus rien à Google et ne réécrit plus description, téléphone ni site quand une fiche Google est reliée (`saveSeoProfile` avec champs gardés, `saveSeoProfileField`).
- Test `tests/integration/fiche-google-parties.test.ts` (Google simulé : description seule, horaires puis téléphone séparés, formulaire ALTAIR sans envoi, lecteur refusé). Pas de migration. Non essayé sur la vraie fiche.

## [0.629.0] — 19/12/2026 — Audit UX, lot 5 « Briefing du jour »

### Ajouté (audit UX et design du 19/12, lot 5 choisi par Jonas)
- **Briefing du service (F1)** : en tête de l'accueil « À faire », un encadré « Aujourd'hui » dit en deux lignes l'équipe prévue (shifts du midi, du soir, à pourvoir) et les livraisons attendues (fournisseurs du jour, commandes en retard depuis 14 jours au plus). Chaque ligne mène au planning ou aux réceptions. Une lecture impossible affiche « Donnée manquante », jamais 0 ; une ligne n'apparaît qu'avec le droit et le module ouvert. Lecture seule. `serviceBriefing` (`src/lib/services/steering/service-briefing.ts`), `splitServices` (`src/lib/home/briefing.ts`). Les tâches HACCP du jour restent dans « À faire » (fil HACCP).

### Non fait, et pourquoi
- **F2 Assistant sans clé** : la page Intelligence fait partie du côté Pilotage, masqué par Jonas ; à reprendre quand il le réactive.
- **F3 Lecture d'étiquettes** et **G1 natif (vibrations, widgets, raccourcis)** : demandent de nouveaux modules dans les applications des stores, donc une nouvelle version et un nouvel examen Apple et Google. Le bouton retour d'Android est déjà géré par Capacitor (retour dans l'historique, sinon fermeture).
- **F4** : les quantités proposées existent déjà dans Commander (stock et habitude, v0.551) ; le classement multi-sites dépend de la page Groupe, masquée avec le Pilotage.
- Aucune migration. Test : `tests/unit/audit-ux-lot5.test.ts`.

## [0.628.0] — 19/12/2026 — Audit UX, lot 4 « Moins de texte »

### Changé (audit UX et design du 19/12, lot 4 choisi par Jonas)
- **Site public (D3)** : plus aucun texte sous 12 px (« Bientôt », appareils des boutiques, barre d'adresse des captures) ; « Bientôt » n'est plus répété sur chaque module à venir, une seule pastille à côté de « Et ce n'est que le début ».
- **Moins de texte au téléphone (D2)** : la phrase d'en-tête des pages tient en deux lignes au plus sous 640 px (HACCP garde son réglage : aucune phrase au téléphone).

### Déjà en place (constats de l'audit trop larges, vérifiés dans le code)
- **E1 Saisir une fois** : l'établissement choisi est déjà mémorisé d'un module à l'autre (cookie, `scope-data.ts`) ; la réception HACCP propose déjà les commandes attendues (v0.262) ; le remplaçant proposé est fait au lot 2.
- **E2 Bien démarrer** : la liste « Bien démarrer » de l'accueil coche déjà seule ses étapes d'après les données saisies (`getting-started.ts`).
- **D1 Design system** : la règle de lint refuse déjà couleurs, tailles et rayons hors jetons (v0.518). La réduction des 48 nuances d'état à 12 et le passage des 639 boutons bruts au composant restent à faire en dehors des heures de travail des autres fils (beaucoup de fichiers communs) : K-643.
- Aucune migration.

## [0.627.0] — 19/12/2026 — Audit UX, lot 3 « Un geste »

### Ajouté (audit UX et design du 19/12, lot 3 choisi par Jonas)
- **Bouton « + » au téléphone (C2)** : au centre de la barre du bas, il ouvre les gestes de terrain permis au compte : relevé de température, réception de livraison, panne avec photo, absence d'un salarié, commande. Chaque raccourci exige le droit de sa page (test) et disparaît si son module est fermé. `src/lib/shell/quick-actions.ts`. Avec ce bouton, la barre montre deux modules (celui de la page toujours présent). « Rupture de produit » n'a pas de page aujourd'hui : pas de raccourci.
- **Notifications à deux niveaux (C3)** : hygiène (températures, sondes), sécurité du compte et pannes partent en priorité haute, avec son, « urgentes » (time-sensitive) sur iPhone ; résumés, rapports, avis, idées et messages d'ALTAIR partent sans son ni écran allumé (priorité normale Android, « passive » sur iPhone), rangés dans le centre de notifications. Le reste ne change pas. `pushLevel` (`src/lib/notify/native-push.ts`). Le droit iOS « Time Sensitive » n'est pas demandé (il faudrait l'activer chez Apple) : sans lui l'iPhone traite l'alerte comme une notification normale avec son.

### Non fait, et pourquoi
- **C1 (centre « Aujourd'hui » avec tâches cochées « Fait »)** : l'accueil « À faire » rassemble déjà les sources et filtre par rôle de module (v0.448), et le fil HACCP rend l'accueil cohérent avec le HACCP du jour (son lot 4). Une case « Fait » contredirait la règle de Jonas du 14/12 (« les tâches disparaissent seules quand c'est réglé, pas de case à cocher »).
- Aucune migration. Tests : `tests/unit/audit-ux-lot3.test.ts`.

## [0.626.0] — 19/12/2026 — Audit UX, lot 2 « Un seul téléphone »

### Changé (audit UX et design du 19/12, lot 2 choisi par Jonas)
- **Une seule barre en bas au téléphone et à la tablette (B1)** : dans l'application web, un compte qui a un accueil voit partout la même barre, Accueil puis ses modules (trois au plus ; celui de la page en cours est toujours présent) puis « Plus ». Avant, la barre changeait à chaque module (HACCP, RH, Achats, Finance, Marketing, Réglages : 7 barres différentes). Les pages d'un module se choisissent en haut (« Page ▾ »). Les applications des stores, les tablettes liées et les comptes de terrain (cuisine, salarié) gardent leur barre. `moduleBar` / `UnifiedTabBar` (`src/components/shell/tab-bar.tsx`).
- **Planning du jour au téléphone : remplaçants proposés (B2)** : sous une absence et sous un shift « À pourvoir », « Libres : » propose jusqu'à trois salariés de la même équipe, sans shift ni absence ce jour-là, le moins chargé de la semaine d'abord ; un geste ouvre l'ajout de son shift. Rien n'est affecté sans le responsable. `replacementCandidates` (`src/lib/team/planning.ts`). La vue Jour par défaut au téléphone existait déjà (RH-005).
- **Au doigt (B3)** : cloche des notifications et lignes des menus « ⋯ » à 44 px. La mesure de l'audit (31 % de cibles sous 44 px dans les applis Pointeuse et Planning) avait été faite avec un navigateur à souris : au doigt, les règles existantes (UX-12/13) agrandissent déjà champs, boutons et cases ; il restait ces deux cas.
- **Tablette en pleine largeur (B4)** : relevés de température (deux colonnes d'équipements à partir de 768 px), plan de nettoyage, contrôle à réception et listes de contrôle n'utilisent plus une colonne de téléphone sur iPad.
- Aucune migration. Tests : `tests/unit/audit-ux-lot2.test.ts`, parcours e2e 05 mis à jour (barre unique).

## [0.625.0] — 19/12/2026 — Audit UX, lot 1 « Plus d'impasse »

### Corrigé (audit UX et design du 19/12, lot 1 choisi par Jonas)
- **Rôle « RH et planning » bloqué (A1, P0)** : sans tableau de bord, ce rôle arrivait sur « Mon espace » (« Votre compte n'est relié à aucune fiche salarié ») et « Mes autres outils » renvoyait vers son propre espace ; Équipe et Planning n'étaient joignables qu'en tapant l'adresse. `landingFor` (`src/lib/shell/navigation.ts`) n'envoie plus vers `/moi` un compte qui a `team.view` : il arrive sur Équipe. `otherToolsHref` (`src/lib/team/my-space.ts`) renvoie vers `/equipe`. Test dans `tests/unit/navigation.test.ts`.
- **Liens vers « Accès refusé » (A2)** : « Accès contrôleur » n'est plus proposé dans Tout le HACCP aux comptes qui ne gèrent pas le HACCP (tablette cuisine) ; « Envoyer à la comptable (Fin de mois) » n'apparaît plus dans le menu du planning pour qui ne lit pas la paie (chef).
- **Applis iPhone et iPad en français (A5)** : la fiche App Store indiquait « Langue : anglais » (modèle Capacitor). `mobile/scripts/build-app.mjs` déclare le français (`CFBundleDevelopmentRegion`, `CFBundleLocalizations`, `developmentRegion` du projet). Pris en compte à la prochaine publication des applis. Le nom du vendeur, le site et l'adresse d'assistance des fiches se changent dans App Store Connect et la Play Console (Jonas).
- A3 (accueil et HACCP d'accord) et A4 (signe « − » du congélateur) sont confiés au fil HACCP, qui corrige ces écrans.
- Aucune migration.

## [0.624.0] — 19/12/2026 — Architecture, lot 4 : données

### Corrigé (audit d'architecture du 19/12, lot 4, migration 0270)
- **Clés « même restaurant » (ARC-02)** : 96 clés composées `(organization_id, colonne) → parent(organization_id, id)` vers salariés, fournisseurs, produits, fiches techniques, équipements, bons de commande, factures d'achat et sociétés (`src/lib/db/org-keys.ts`). La base refuse une ligne qui cite la fiche d'une autre organisation. Migration auto-adaptative : posée `NOT VALID` puis validée, jamais posée si une ligne existante mélange deux organisations (rien modifié ni supprimé). Les clés simples restent. Test `tests/integration/cles-meme-restaurant.test.ts`. L'explorateur de base de l'administration ne les affiche pas en double, et la règle « chaque clé étrangère a son index » compte l'index de la colonne (sans organization_id) pour elles.
- **Supprimer un salarié (ARC-18)** : refusé aussi s'il a un shift dans une semaine publiée, une prime ou retenue de paie, un ajustement de compteur (congés, heures) ou une signature de planning. Une fiche créée par erreur (brouillon seulement) reste supprimable. Test `tests/integration/suppression-salarie-arc18.test.ts`.
- **Clôtures de serveur (ARC-17)** : `waiter_closings` (groupe, cb, espèces, autre) passe de `numeric(12,2)` à `numeric(19,2)`, même échelle, sans réécriture.
- **États contrôlés (ARC-16)** : CHECK sur `pennylane_records.payment_status` et `feedback_comments.from_status / to_status`, posés seulement si toutes les lignes existantes les respectent.

### Ajouté
- **Stockage des fichiers hors de la base (ARC-01), prêt mais éteint** : `src/lib/storage/file-store.ts` (mode `base` par défaut ; `s3` seulement avec `ALTAIR_FILE_STORAGE=s3` et ses réglages). Utilisé par aucun écran, aucune donnée déplacée. Signature AWS v4 sans dépendance, testée sur le vecteur officiel (`tests/unit/file-store.test.ts`).
- **Règles de données** : `docs/regles/REGLES_DONNEES.md` (précision des montants, clés même restaurant, conventions de colonnes, JSON, historique des migrations).

### Laissé en place (suppression seulement après accord de Jonas)
- 5 index redondants (ARC-28) et la table `supplier_order_reminders` (ARC-15) : liste et SQL dans `docs/regles/REGLES_DONNEES.md`, non appliqués. Lignes en JSON (ARC-19) et instantanés `drizzle/meta` (ARC-20) : documentés, rien retiré.

## [0.623.2] — 19/12/2026 — RH : dirigeant non salarié, pays proposés pendant la frappe

### Ajouté (demandes de Jonas du 19/12)
- **Dirigeant non salarié dans « Nouveau salarié »** : le type de contrat existait (pas de DPAE, de congés ni de contrôle du minimum) mais l'embauche rapide le cachait. Il y est proposé ; le poste devient un mandat (`DIRIGEANT_ROLES` : Gérant, Co-gérant, Président, Directeur général), heures et taux ne sont plus demandés, l'équipe est « Direction » (présent au planning). Même liste de mandats dans la fiche complète et les avenants (`PositionSelect`).
- **Pays de naissance et nationalité** : champ avec propositions pendant la frappe (`src/components/ui/country-field.tsx`, `countrySuggestions`) : « ban » → Bangladesh, sans accents ni majuscules, France et Espagne en tête. La nationalité reste enregistrée au féminin (« bangladaise »). La commune de naissance remplit toujours « France ».
- **Mon espace › compléter sa fiche** : commune de naissance et adresse proposées pendant la frappe (même source IGN/BAN, action `lookupMyAddressAction`, droit `self.view`), nationalité avec propositions.
- Aucune migration. Tests : `tests/unit/country-suggestions.test.ts`, `tests/integration/dirigeant-non-salarie.test.ts`.
## [0.623.1] — 19/12/2026 — Photos des produits dans Commander sur téléphone

### Corrigé (bug de Jonas du 19/12, capture iPhone de l'application COMMANDE)
- **Photothèque ALTAIR refusée dans l'application et sur l'appareil appairé** : `/produits/phototheque/<id>` manquait aux pages communes des applications des stores (`src/lib/pwa/store-apps.json`, le proxy renvoyait l'image vers `/hors-application`) et aux pages de l'appareil Achats appairé (`TABLET_PATHS.achats`, réponse 401). `ProductThumb` passait alors à l'illustration de secours : Coca, coupes, couverts… s'affichaient en dessin. Tests : `store-apps`, `tablets`.
- **Illustration de secours des couverts** : « Cuillère à café » tombait sur le mot « café » (tasse) ; cuillère, fourchette, couteau et couvert ont maintenant l'illustration couverts. Test : `product-images`.
- Aucune migration.

## [0.623.0] — 19/12/2026 — Architecture, lot 6 : tâches planifiées dans un conteneur à part

### Ajouté (audit d'architecture du 19/12, lot 6, ARC-25)
- **Conteneur `worker` facultatif** (`deploy/docker-compose.prod.yml`, profil `worker`) : même image et mêmes variables que l'application (ancre YAML), une seule copie du serveur, aucun port publié, 768 Mo et 0,5 vCPU par défaut. Il fait tourner le planificateur pendant que l'application ne sert que les pages : une tâche lourde de la nuit ne ralentit plus les clics, et plusieurs serveurs web ne multiplient plus les tentatives.
- **Interrupteur réversible** `deploy/worker.sh on|off` (sans argument : applique `ALTAIR_WORKER` de `.env`). Sans `ALTAIR_WORKER=on`, rien ne change. `deploy.sh` démarre l'application avec le bon réglage et relance le worker sur la nouvelle image après le contrôle de santé ; si le worker ne démarre pas, le planificateur est remis dans l'application. Copie et droits d'exécution ajoutés au déploiement (`ci.yml`).
- `src/lib/scheduler-placement.ts` décide où tourne le planificateur (ici, worker, coupé), utilisé par `src/instrumentation.ts` et la console de supervision (qui dit « dans le conteneur worker » au lieu d'une fausse panne).
- Tests : `tests/unit/worker-taches.test.ts` (interrupteur, service compose sans port, `worker.sh` avec docker simulé, mode partagé), cas ajouté à `tests/integration/supervision.test.ts`.
- Rien n'est activé en production par cette version. Aucune migration.

## [0.622.0] — 19/12/2026 — Architecture, lot 5 : tests et documentation

### Ajouté (audit d'architecture du 19/12, lot 5, choix de Jonas « Les 6 lots, un par un »)
- **Dictionnaire des données généré (ARC-05)** : `pnpm db:dictionnaire` (`scripts/dictionnaire-donnees.ts`) lit une base migrée et écrit `docs/donnees/DICTIONNAIRE.md` (296 tables en 8 domaines, ceux d'Admin ALTAIR › Base de données : rôle tiré du commentaire de `schema.ts`, colonnes, type, vide permis, défaut, classe personnelle ou secrète, clés étrangères avec la règle de suppression, index, contrôles, déclencheurs, isolation) et un schéma des relations Mermaid par domaine dans `docs/donnees/erd/`. Le test `tests/integration/dictionnaire-donnees.test.ts` régénère sur la base de test et échoue si le dépôt n'est plus à jour. DATABASE_SCHEMA.md et DATA_DICTIONARY.md (v0.1) renvoient vers lui.
- **Une fiche par module (ARC-05)** : 16 fiches dans `docs/modules/` (périmètre, écrans, services, tables écrites et lues, règles, tests), relevées dans le code.
- **Tests des cas limites (ARC-24)** : documents RH (`tests/unit/documents-rh-cas.test.ts` : chaque nature de contrat, genre non renseigné, mentions absentes, avenants, attestation, certificat, rédaction conforme ; branches de `src/lib/team/documents.ts` 62,6 % → 93,4 % par les tests unitaires), suivi RH (`tests/integration/rh-overview-cas.test.ts` : établissement vide, entrées et sorties du mois, embauche à venir sans DPAE, absentéisme, données sensibles selon le rôle), minimum de commande et heure limite des Achats (`tests/unit/order-progress-cas.test.ts`).

### Non fait
- **Couverture des parcours e2e (ARC-33)** : essayée (cartes de source serveur + `NODE_V8_COVERAGE` + c8) : avec la construction Turbopack, les fichiers sources ne gardent pas leurs fonctions après conversion (pages jamais ouvertes comptées à 100 %) ; mesure non fiable, donc non branchée. Voir K-639.
- Aucune migration.

## [0.621.0] — 19/12/2026 — Architecture, lot 3 : découpage

### Changé (refactoring pur : aucun changement de comportement ni de rendu, aucune migration)
- **Gros écrans découpés (ARC-03)** : `planning/page.tsx` (1 799 lignes) passe à 86 lignes ; les données sont lues par `loadPlanningView` (`planning/view-data.tsx`) et l'affichage est réparti en 15 fichiers voisins (barre d'outils, vue semaine, jour, heures, panneau, cartes de shift…). Même découpage pour la fiche salarié `equipe/[id]/page.tsx` (808 → 179 lignes, `loadEmployeeView` + en-tête, messages, onglets Informations et Accès) et le bon de commande `achats/commandes/[id]/page.tsx` (737 → 110 lignes, `loadOrderView` + messages, actions du brouillon, détail). Code déplacé tel quel ; HTML des écrans comparé avant/après.
- **Centre d'alertes (ARC-03)** : `listAlerts` (`core/alerts.ts`, fonction de 600 lignes) appelle une fonction par famille d'alertes (`core/alerts-operations.ts` : HACCP, tâches, registres, documents, avis ; `core/alerts-supply.ts` : prix, stock, péremption, surstock, commandes, marges). Mêmes droits, même ordre des alertes. Types et petits formats dans `core/alerts-common.ts`.
- **Fiches techniques sorties de stock.ts (ARC-23)** : les fiches techniques, le coût matière, les versions et le plan de production passent dans `purchasing/recipes.ts` (stock.ts : inventaires et consommation, 1 646 → 747 lignes). Les imports sont réécrits ; aucune fonction modifiée.
- **Carte des modules (ARC-23)** : tableau « Module ↔ dossiers » dans `ARCHITECTURE.md` (écrans, services, règles pures par module).

### Non fait dans ce lot (voir K-640)
- Découpage de `src/lib/db/schema.ts` (ARC-06) et de `src/lib/releases.ts` (ARC-31), dédoublonnage HACCP labo/nuisibles et réservations de groupe (ARC-27), composants d'interface partagés (ARC-13).

## [0.620.0] — 19/12/2026 — Architecture, lot 2 : règles et couplage

### Corrigé (audit d'architecture du 19/12, lot 2)
- **Paramètres de paie et mois clôturés (ARC-32)** : enregistrer ou supprimer une version des paramètres de paie est refusé si la période où elle s'applique (de sa date d'effet jusqu'à la version suivante) touche un mois clôturé dans Finance › Clôtures. Le message propose une date d'effet après le mois clôturé. Test `tests/integration/parametres-paie-mois-clos.test.ts`.

### Changé (sans changement de règle métier, aucune migration)
- **Type de la base (ARC-12)** : `DB` accepte une transaction ; les 79 conversions forcées `tx as unknown as DB` sont retirées.
- **Couplage entre modules (ARC-09)** : outils partagés sortis des écrans d'un module (`src/lib/format/date-heure.ts`, `src/lib/quotes/affichage.ts`, `EstablishmentSelect`, `EstablishmentPicker`, `BigLink`, `Stars` dans `src/components/ui`). Test : un module n'importe plus l'écran « ui » d'un autre.
- **Cycles d'imports (ARC-08)** : 0 cycle. Envoi des e-mails de la plateforme dans `core/mail.ts`, place libérée sur liste d'attente dans `reservations/waitlist-offer.ts`, résumé HACCP de période dans `haccp/haccp-period-summary.ts`, `core/scope.ts` ne dépend plus de `account/structure`. Test d'architecture sans cycle.
- **Création de compte (ARC-26)** : un seul endroit insère un utilisateur (`insertUser`, `core/auth.ts`), utilisé par l'inscription, l'espace salarié, l'accès HACCP, la configuration, les groupes, les tablettes et les membres. Test d'architecture.
- **Échecs avalés (ARC-11)** : 62 `.catch(() => valeur)` des services et écrans remplacés par `logged("scope", valeur)` (`src/lib/fallback.ts`) : même valeur de repli, l'échec est écrit au journal. Restent silencieux, volontairement, les nettoyages (fermeture de flux, fichiers temporaires, plein écran, son). Test d'architecture.
- **Erreurs métier (ARC-10)** : base `DomainError` (`src/lib/errors.ts`, code `refus`, `introuvable` ou `mois_clos`) dont héritent toutes les erreurs des services, `PermissionDeniedError` et `PennylaneError` ; `NotFoundError` pour une ressource absente. `quietAction` reconnaît une ressource introuvable par son code, plus par le texte `/introuvable/` ; helper `refusalState` vers le retour de formulaire (devis). Tests `tests/unit/quiet-action.test.ts` et d'architecture.

## [0.619.0] — 19/12/2026 — Architecture, lot 1 : garde-fous

### Corrigé (trouvé par la nouvelle sonde)
- **Routes sans cloisonnement de base** : les routes `route.ts` connectées (téléchargements, exports, PDF, fichiers) tournaient avec le rôle applicatif au lieu de `altair_tenant`. Next.js compile pages et routes dans des paquets séparés, chacun avec sa copie de `src/lib/db/tenant.ts`, alors que le pool est unique : la route liait l'organisation dans sa copie, le pool lisait l'autre. L'état de l'isolation est maintenant partagé par toutes les copies (`Symbol.for("altair.tenant.state")` sur globalThis). Le filtrage `organization_id` des services restait en place : aucune fuite constatée, mais la seconde barrière manquait. Vérifié sur l'application construite (sonde : rôle et organisation sur une route et sur une page) ; parcours e2e 99/99.

### Ajouté (audit d'architecture du 19/12, lot 1, choix de Jonas « Les 6 lots, un par un »)
- **Étiquette de version (ARC-04)** : chaque mise en ligne réussie pose l'étiquette `vX.Y.Z` sur son commit (job `etiquette` de `ci.yml`, seul job autorisé à écrire dans le dépôt). La protection de la branche main est faite par le lot 1 de l'audit de cybersécurité (v0.616).
- **Isolation par restaurant vérifiée sur le serveur construit (ARC-07)** : `tenant.ts` lit un module interne de Next.js ; le parcours e2e « Droits » appelle la sonde `/api/diag/isolation` après connexion et exige le rôle `altair_tenant` et l'organisation de la session sur deux connexions en parallèle. Sonde introuvable (404) hors de la CI (`ALTAIR_ENV=test` et `ALTAIR_E2E_DIAG=1`), refusée sans session. `src/lib/db/isolation-check.ts`, tests `tests/unit/isolation-probe.test.ts`.
- **Migrations en deux temps (ARC-21)** : règle écrite (CONTRIBUTING, `docs/exploitation/DEPLOYMENT.md`) et test `tests/unit/migrations-deux-temps.test.ts` : après la migration 0264, un DROP TABLE, DROP COLUMN, RENAME ou changement de type doit porter `-- deux-temps: <raison>`, parce que l'ancienne image reste en ligne sur le schéma migré si la nouvelle échoue.
- **Applications des stores reproductibles (ARC-22)** : versions dans `mobile/dependances.json`, arbre complet verrouillé dans `mobile/lock/` (avec et sans notifications), `build-app.mjs` installe par `npm ci` au lieu de `npm install`. Régénération : `node mobile/scripts/verrouiller.mjs`.

### Changé
- **Mises à jour mineures (ARC-29)** : nodemailer 10.6.8, lucide-react 1.94.0, @anthropic-ai/sdk 1.23.0, papaparse 5.7.2, vitest et couverture 5.1.2, knip 6.56.2, tsx 4.23.16, types papaparse et react. Next.js 16.5.3 venu de main. Laissés pour plus tard : onnxruntime-node 1.31 (moteur natif du détourage), axe-core 4.14 (nouvelles règles d'accessibilité), playwright (lié au navigateur installé), eslint 10 et @types/node 26 (majeures).
## [0.618.2] — 19/12/2026 — Tablette HACCP : prénom obligatoire (audit HACCP, HX-10)

### Modifié (audit HACCP du 19/12, HX-10, choix de Jonas par carte le 19/12)
- Tablette ou téléphone HACCP appairé : tant que personne n'est choisi, la page affiche « Qui êtes-vous ? » (`HaccpWhoGate`, src/app/tablette/haccp-who-bar.tsx) : un appui sur son prénom, sans code, personnes prévues au planning du jour d'abord. Les relevés sont ensuite signés à son nom (compte technique « Prénom N. · Tablette », A-08). Le bouton « Personne » devient « Changer ».
- Garde serveur : `requirePage` refuse une action serveur d'enregistrement (droit autre que `.view`) sur une tablette HACCP sans prénom et renvoie à la page (`needsTabletPerson`, src/lib/auth/session.ts). Les envois hors ligne passent toujours (`{ horsLigne: true }`), pour ne jamais perdre un relevé fait sans réseau. Sans salarié dans l'établissement, rien n'est demandé.
- e2e 05 : la tablette HACCP montre « Qui êtes-vous ? » avant l'accueil.
- Aucune migration. Suivi : K-637 mis à jour, ADR-343.

## [0.618.0] — 19/12/2026 — Cybersécurité, lot 3

### Sécurité (audit cyber global v0.610, lot 3, carte de Jonas « Les 3 lots, un par un »)
- **CY-09 Motif d'assistance obligatoire** : sur la fiche d'un client (Admin ALTAIR), « Se connecter » demande un motif de 5 caractères au moins, écrit au journal du restaurant. Le sélecteur de restaurants du menu écrit « Ouvert depuis le sélecteur de restaurants ». Toujours aucun e-mail au client (choix de Jonas du 06/12). Tests dans `tests/integration/platform-admin.test.ts`.
- **CY-16 Tableau de bord sécurité** : Admin ALTAIR › Technique › Sécurité (`/plateforme/securite`) : connexions et codes à 6 chiffres refusés (1 h, 24 h), 11 événements sensibles des 7 derniers jours avec un repère « À regarder », 10 dernières assistances avec leur motif, version de Next.js. Lecture seule, super-administrateur seulement. Test `tests/integration/securite-plateforme.test.ts`.
- **CY-07 Documents RGPD** : liste complète des sous-traitants ultérieurs sur `/sous-traitance` (Backblaze, Firebase et Apple pour les notifications, Google Wallet, surveillance sans donnée personnelle) ; nouveaux modèles `docs/rgpd/` (registre des traitements art. 30.2, analyse d'impact du pointage avec photo et position, procédure de violation de données 72 h) à relire par Jonas.
- **CY-05 Copies hors serveur non effaçables** : réglage à faire par Jonas dans Backblaze (verrouillage d'objet de 14 jours sur le bucket) ; `deploy/backup.sh` le supporte déjà (le nettoyage distant n'est pas bloquant).
- Restent pour plus tard (K-645) : chiffrement des allergies et du numéro de titre de travail (CY-08), antivirus sur les fichiers déposés (CY-14).
- Aucune migration dans ce lot (la migration 0265 est celle du lot 2).

## [0.617.0] — 19/12/2026 — Cybersécurité, lot 2

### Sécurité (audit cyber global v0.610, lot 2, carte de Jonas « Les 3 lots, un par un »)
- **CY-04 Journal d'audit cloisonné** : sous le rôle `altair_tenant`, `audit_log` n'est plus lisible d'une organisation à l'autre (les valeurs avant/après d'une autre société restaient lisibles en cas de faille d'injection). Écriture permise pour l'organisation liée ou sans organisation (événements de compte). Migration `0269_cyber_journal_cloisonne` (politique RLS dédiée, la table reste exclue de `altair_enable_tenant_rls()`). Test dans `tests/integration/rls-isolation.test.ts`.
- **CY-06 Sessions des applications plafonnées** : toujours 30 jours prolongés à l'usage (ADR-331), mais jamais plus de 90 jours après la connexion (`APP_SESSION_MAX_DAYS`, `appSessionExpiry`). La page Confidentialité dit maintenant la vérité (12 h dans un navigateur, 30 jours glissants et 90 jours au plus dans les applis). Test dans `tests/integration/app-session.test.ts`.
- **CY-12 Android** : les applis se construisent avec `android:allowBackup="false"` (`mobile/scripts/build-app.mjs`) : le témoin de session ne part plus dans la sauvegarde du téléphone. Effet à la prochaine version publiée sur Google Play.
- Restent pour plus tard (K-644) : colonnes secrètes de `users` sous le rôle de cloisonnement (CY-04), refus de permission rendus en 500 (CY-11), en-tête `x-middleware-rewrite` (CY-13, réglage Nginx), entrées malformées des actions serveur (CY-17).

## [0.615.0] — 19/12/2026 — HACCP : finitions (audit HACCP, lot 5)

### Corrigé (audit HACCP du 19/12, lot 5 sur 5, + point A4 de l'audit UX)
- UX-A4 : `TemperatureInput` prend `defaultNeg` (plage négative) ; `typedTemperature()` (pure) garde le « − » à la frappe, à l'effacement et au remplacement ; seul ± le retire. Placeholder « 3,5 » retiré de round-form.
- HX-29 : `heure()` (src/lib/haccp/now.ts) avec espaces insécables, utilisé par dueLabel, titres de relevés, now-card, heures, nettoyage (formulaire + plan) ; pluriels calculés (`pluriel`) pour les tuiles (unités au singulier), thermoHint, envois hors ligne, personnelHint ; sélecteur d'établissement borné par son conteneur (`max-w-full` au lieu de `max-w-[80vw]`).
- HX-30 : /haccp/registres au téléphone : phrases d'aide et sous-titres de groupe masqués (`max-sm:hidden`, phrase gardée en `title` et dans la recherche), description raccourcie : 67 mots visibles (avant 321), 24 pages toujours listées.
- HX-32 : `sealVerifyUrl()` (haccp-seal.ts) : en production, QR et adresse imprimée = https://altair.paris quel que soit APP_URL ; ancienne adresse (altair.klencio.fr) remplacée partout ; en local/test l'adresse du serveur reste. `OFFICIAL_URL` exporté de src/lib/site/url.ts.
- HX-33 : carte « Nouveau salarié » (3 gestes, `newcomerSteps()`), colonne « Accueil (règles signées) » : la date de signature sert de date d'accueil.
- Tests : tests/unit/haccp-lot5.test.ts (12 tests) ; haccp-now.test.ts adapté (espaces insécables).
- Aucune migration. Reste : voir K-643.

## [0.614.0] — 19/12/2026 — HACCP : terrain et groupe (audit HACCP, lot 4)

### Corrigé (audit HACCP du 19/12, lot 4 sur 5, + points A3 de l'audit UX)
- HX-21 / UX-A3 : `calmBanner` (src/lib/haccp/now.ts) — bandeau neutre « Rien d'urgent · N tâches à faire · la première avant HH h » au lieu du vert « Rien à faire maintenant » ; vert réservé à « Tout est fait ». Tuiles : `lateModules` + `tileTone` (module-tiles.tsx), rouge seulement si une tâche du module a dépassé son heure limite, sinon orange. Accueil général (`fromHaccpNow`, src/lib/home/todo.ts) : les tâches HACCP dues plus tard dans la journée apparaissent (niveau « semaine », ambre, « avant HH:MM »), plus seulement « en retard » / « dans l'heure ».
- HX-27 : page Sondes, les 4 encadrés gardés (structure du texte de Jonas du 11/12) mais seulement ce que le logiciel fait réellement ; retirés « Branchez, c'est parti », « Pas de technicien, pas de câblage », « installation en quelques minutes », « 24/7 », « par notification et par e-mail ».
- HX-28 : page PMS, liens « compléter » des sections en boutons 44 px (min-h-11), puces « à compléter » 40 → 44 px.
- HX-17 : `updateProduct` remet la vérification des allergènes à zéro quand le fournisseur principal change (vers un autre fournisseur), même si la case reste pré-cochée ; motif au journal d'audit ; aide du formulaire produit complétée.
- HX-16 : `recordCleaning` refuse de revalider le même jour un poste déjà validé (sauf 2e passage du soir ≥ 17 h pour « après chaque service ») ; renvoi (même clientRef) ou file hors ligne : 0 sans erreur ; le poste est enregistré à l'heure de référence (`doneAt` explicite).
- HX-18 : contrôles d'huile dans la file hors ligne (`OfflineOil`, `oilFromForm`, sync dans `syncOfflineHaccpAction`, repli dans `OilForm`) ; `recordOilCheck` accepte `offline` (heure de l'appareil, refus futur / > 72 h) et ne crée jamais de doublon (migration 0268 : `oil_checks.client_ref` + index unique partiel).
- HX-20 : `haccpGroupBoard` (src/lib/services/haccp/haccp-group.ts), 4 requêtes groupées quel que soit le nombre de sites ; page /haccp/groupe (lecture seule) ; lien depuis Suivi par jour (≥ 2 établissements) et entrée dans les sections HACCP. 50 sites : 7 ms mesurés en test (base locale).
- Migration `0268_haccp_huiles_hors_ligne`. Reste : voir K-642.

## [0.613.0] — 19/12/2026 — HACCP : méthode HACCP et crises (audit HACCP, lot 3)

### Ajouté et corrigé (audit HACCP du 19/12, lot 3 sur 5)
- HX-06 : diagrammes de fabrication par famille de production (déduites des équipements : cellule/méthode de refroidissement → liaison froide, maintien au chaud → liaison chaude, congélateur → décongelé ; choix du responsable prioritaire) et arbre de décision CCP à 4 questions (BPH / PRPo / CCP, justification), dangers B/C/P/A, limites et surveillance reliées aux registres. Réponses types « À valider » tant que non confirmées. Section 3 du PMS (page et PDF) ; revue annuelle datée (dernière validation + 1 an, « en retard ») sur la page et dans le PDF. Nouveaux services `savePmsFamilies`, `savePmsCcpAnswers` (haccp.manage, audit). Fichiers : `src/lib/haccp/ccp.ts`, `ccp-tree.ts`.
- HX-07 : `searchLot` retrouve les étiquettes cuisine (n° de lot interne, lot fournisseur noté) et, pour chaque lot trouvé par son n°, les préparations du même site fabriquées pendant la vie du lot dont les ingrédients contiennent le produit (ou dont le nom est la production notée sur la photo) — affichées « à vérifier » ; liste des sites concernés ; bouton « Lancer un rappel ».
- HX-09 : page `/haccp/alerte` : rappel/retrait fournisseur (un écart par site concerné, idempotent par lot) et suspicion de TIAC (un écart par site et date de repas, plats témoins et préparations des 3 jours précédents listés). Démarches officielles rappelées, aucun envoi externe. Nouvelles sources d'écart `rappel_fournisseur`, `tiac` (CORRECTIVE_SOURCES + CHECK).
- HX-13 : arrêté du 5 octobre 2011 (abrogé) remplacé par l'arrêté du 12 février 2024 (Code rural L233-4, D233-12) dans le PMS et l'écran Personnel.
- HX-14 : refroidissement 63 → 10 °C en 2 h : « obligatoire en restauration collective (arrêté du 21/12/2009, annexe IV), repère du guide de bonnes pratiques sinon » (refroidissement, températures produit, équipements, PMS, dossier HACCP, guide du site). Constante `COOLING_RULE_SCOPE`.
- PDF : la flèche « → » s'imprime « -> » (police standard).
- Migration 0267 `haccp_methode_crises` : `haccp_pms_profiles.production_families text[]`, `haccp_pms_profiles.ccp_answers jsonb`, CHECK `haccp_corrective_actions_source_ck` étendu.
- Migration `0267_haccp_methode_crises`. Reste : voir K-639.

## [0.612.0] — 19/12/2026 — HACCP : registres qu'on ne peut pas contester (audit HACCP, lot 2)

### Corrigé (audit HACCP du 19/12, lot 2 sur 5)
- HX-02 : saisie hors ligne limitée à 12 h (72 h avec haccp.manage) pour relevés, nettoyage, listes de contrôle, refroidissements (`src/lib/haccp/offline-time.ts`) ; heure de réception serveur gardée (`created_at`) à côté de l'heure déclarée ; mention « saisi en retard » au-delà de 15 min (registre des températures, PDF du dossier, CSV : colonnes « Reçu le », « Saisi en retard ») ; notification `releve_saisi_en_retard` aux responsables au-delà d'1 h. Dédoublonnage clientRef inchangé.
- HX-05 : `validatePms` refuse un plan avec section « Donnée manquante » (tout en une transaction : rien n'est écrit en cas de refus) ; nouvelle table `haccp_pms_versions` (ajout seul, copie figée JSON + empreinte, numéro de version) ; liste « Versions validées » sur /haccp/pms et PDF d'une version (/haccp/pms/version?v=…) ; bouton « Valider » masqué tant que le plan est incomplet.
- HX-08 : `registerCompleteness` (`src/lib/services/haccp/haccp-completeness.ts`) ; le dossier PDF ajoute « Registres attendus et faits » (attendus, faits, en retard, manquants), jours fermés exclus (même règle `openOnDay`), « N jours incomplets : dates » et tableau des jours incomplets avec l'action corrective liée.
- HX-15 : `stock_expiry_lots` en ajout seul (déclencheur `altair_expiry_lot_guard` : seule la clôture change ; réouverture seulement par annulation de la perte ; pas de suppression hors purge ; TRUNCATE interdit) ; clé `item_id` passée de CASCADE à NO ACTION (un produit avec lots ne s'efface plus).
- HX-22 : avant la suppression d'un établissement ou d'une société, le dossier HACCP est figé en PDF par tranches de 6 mois (tranches vides ignorées) dans `haccp_establishment_archives` (ajout seul, SHA-256) ; page /haccp/archives (lecture seule, réservée à l'accès à tous les établissements) ; si l'archive échoue, rien n'est effacé.
- HX-23 : contrôle `registryGuardProblems` (déclencheur de garde ALTAIR désactivé, registre sans garde) à chaque passe du planificateur (étape « gardes des registres » : échec = signal de vie en échec) et dans la garde de nuit ; test : `ALTER TABLE … DISABLE TRIGGER` refusé sous le rôle des pages (`altair_tenant`).
- HX-24 : motif obligatoire au changement de plage (table `equipment_threshold_changes`, ajout seul), historique sur la fiche ; colonne `equipment.food_category` ; libellés « repères » et texte corrigé (l'arrêté fixe des maximums par denrée).
- Migration `drizzle/0266_haccp_registres_incontestables.sql`.
- Reste : voir K-638.
## [0.611.5] — 19/12/2026 — Documents RH réservés à la direction, la RH et la comptable

### Corrigé (audit RH approfondi du 19/12, RHA-P0-1, correctif urgent hors lots)
- **Documents sensibles lisibles par chef, manager et contrôleur** : `FILE_SENSITIVITY` (`src/lib/team/file-rules.ts`) passe bulletin, identité, contrat, DPAE (préparée et accusé) et fin de contrat de « confidentiel » à « restreint » : lecture, liste et doublons réservés à `team.sensitive` (direction, RH, comptable). Le relevé d'heures reste confidentiel.
- **Dépôt sans relecture** : un manager (`team.manage`) range toujours un contrat, une DPAE ou une pièce dans le dossier (`uploadEmployeeFileDetailed`), sans pouvoir la relire ; seule la catégorie santé reste refusée au dépôt.
- **RQTH et suivi médical renforcé** : masqués (`false`) pour les rôles sans `team.sensitive` dans `getEmployee` et les listes (`hideHrSensitive`), non réécrits par leurs formulaires (`withoutHrSensitive`), cases et lignes cachées sur la fiche.
- **Dossier de contrôle URSSAF** (`rhInspectionDossier`) : contrats, DPAE et pièces d'identité seulement si l'auteur a `team.sensitive`.
- Montants des contrats : traités par la v0.610.1 (audit cyber CY-02), pas de doublon ici.
- Aucune migration. Test : `tests/integration/rh-documents-roles.test.ts`.

## [0.611.4] — 19/12/2026 — Réponses aux avis sûres (audit Marketing, lot 0)

### Corrigé (audit Marketing du 19/12, MKX-01 à 04, choix de Jonas « Tous les lots, dans l'ordre »)
- **« Bonjour @[Prénom] » publié sur Google (MKX-01)** : le contrôle des modèles ne connaissait que les marqueurs entre accolades. Un marqueur resté tel quel (`@[…]`, `[Nom]`, `{{…}}`, `{…}`) est refusé à l'enregistrement du modèle, à la préparation, à la modification et revérifié juste avant l'envoi (`src/lib/reputation/reply-safety.ts`).
- **Réponses déjà publiées avec le marqueur** : Réglages › Modules › Réponses aux avis les liste avec la version corrigée (prénom du client, ou marqueur retiré ; réponse refaite si elle cite une autre note). « Corriger ces réponses sur Google » les remplace (40 par minute, de 8 h à 22 h). Seule exception à « jamais d'écrasement » : la réponse lue chez Google doit encore contenir le marqueur, et la correction est demandée par une personne. Envoi public : seulement sur son geste.
- **Une case « Automatique » pour toutes les notes (MKX-02)** : une case « Publier toute seule » par note, pour 3, 4 et 5 ★. Les avis 1 et 2 ★ ne partent jamais seuls : ALTAIR prépare la réponse, prévient, et une personne la valide (« J'ai relu : publier »). Les réglages enregistrés avant gardent 3-5 ★ ; 1-2 ★ sont coupés. Une réponse 1-2 ★ déjà prévue est retenue.
- **Modèle qui cite une autre note** (« merci pour vos 3 étoiles » sur un avis 2 ★) : refusé à l'enregistrement et jamais publié seul.
- **Réponse en français à un avis en anglais (MKX-03)** : sans modèle, ALTAIR répond dans la langue de l'avis ; avec un modèle dans une autre langue, la réponse attend une personne.
- **Plaintes sensibles (MKX-04)** : avis 1 à 3 ★ qui parlent de facturation, d'hygiène ou d'intoxication, d'allergie, de malaise, de conflit ou de plainte : jamais de réponse automatique, alerte « Avis à relire ».
- **« Répondre à tous les anciens avis » sans aperçu** : le bouton ouvre d'abord `/reputation/anciens-avis` (réponses prêtes et à relire, avec la raison), puis « Publier les N réponses prêtes ».
- Aucune migration. Tests : `tests/unit/reponses-sures.test.ts`, `tests/integration/google-reviews-anciens.test.ts`, `tests/integration/google-reviews.test.ts`.

## [0.611.3] — 19/12/2026 — Codage des lots plus rapide

### Ajouté (demande de Jonas du 19/12 : « améliorer le temps du codage »)
- **`pnpm prep`** (`scripts/prep-dev.sh`) : une commande idempotente au début d'un lot (PostgreSQL démarré, `max_locks_per_transaction` 1024, rôle et bases de test, `.env.local` de test s'il manque, avec clé de chiffrement aléatoire, dépendances). Refusée si `ALTAIR_ENV=production`. Mesuré : 5 s la première fois, 0,3 s ensuite (au lieu de 5 à 15 min de réglages à la main par fil).
- **`pnpm test:touche`** : seulement les tests liés aux fichiers modifiés depuis `origin/main` (graphe d'imports de Vitest). Mesuré : un fichier de Marketing modifié → 2 fichiers de tests en 6,6 s au lieu de la suite complète (638 fichiers). Un fichier très partagé (pointage) relance encore ~285 fichiers : la CI reste la référence.
- **`pnpm renumeroter <provisoire> <attribué>`** (`scripts/renumeroter.mjs`) : change le numéro de version partout (package.json, releases.ts, CHANGELOG, mentions dans ROADMAP/TASKS/KNOWN_ISSUES/DECISIONS/docs/suivi) quand la file attribue un autre numéro.
- `vitest.config.mts` : `forceRerunTriggers` limité à la config des tests, pour qu'un changement de version dans package.json ne relance pas toute la suite.
- `CLAUDE.md` : section « Finir un lot vite » (5 étapes). Aucune migration, rien ne change pour les utilisateurs.

## [0.611.0] — 19/12/2026 — HACCP : écarts validés par un responsable (audit HACCP, lot 1)

### Corrigé (audit HACCP du 19/12, lot 1 sur 5, choix de Jonas « Les 5 lots, un par un »)
- **Écart clos par n'importe qui avec « vu. » (HX-01, P0)** : un salarié choisit en un geste ce qui a été fait (8 mesures : jetés, autre froid, isolés, rendus, technicien, réglé, refait, vérifié) et le précise en quelques mots ; l'écart passe « à valider » et le responsable HACCP (`haccp.manage`) le valide ou le refuse avec un motif (l'auteur est prévenu). Un responsable clôt directement. Textes vides de sens (« ok », « vu », « rien », « fait », « RAS », moins de 10 caractères ou d'un mot) refusés partout : relevé hors plage, réception, écart (`src/lib/haccp/corrective-text.ts`).
- **Hors plage clos sans retour dans la plage** : la clôture exige un relevé conforme du même équipement après l'écart, sauf « Produits jetés » ou « Produits mis dans un autre froid ».
- **Livraison non conforme sans écart (HX-03)** : réserves ou refus ouvrent un écart (source `reception`) et préviennent les responsables.
- **Analyse non conforme sans suite (HX-04)** : un résultat non conforme ouvre un écart (source `laboratoire`) et prévient responsables et direction ; un résultat déjà rendu ne se corrige que par un responsable avec un motif, imposé aussi par la base.
- **Aucune relance (HX-11)** : passe du planificateur « écarts HACCP ouverts » : relance à 2 h (responsables), 24 h et 72 h (direction aussi), une fois par palier (`runCorrectiveReminders`).
- Migration `0265_haccp_ecarts_maitrises` : colonnes de proposition sur `haccp_corrective_actions`, `result_correction_reason` sur `lab_visits`, gardes base mises à jour. Tests : `tests/unit/haccp-corrective-text.test.ts`, `tests/integration/haccp-ecarts-lot1.test.ts`.
- Reste : auteur des relevés sur tablette (HX-10), voir K-637.

## [0.610.4] — 19/12/2026 — Mise en ligne encore plus rapide

### Changé (demande de Jonas du 19/12 : « diviser encore les temps », en restant sur les machines gratuites de GitHub)
- **Images** : cache Docker en `mode=min`. Mesuré le 19/12 : l'image était envoyée en 16 s, puis le job passait encore 1 min 45 à exporter vers le cache des couches refaites à chaque commit (node_modules, construction). Seules les couches de l'image finale (dont apt) restent en cache. Gain attendu : ~1,5 à 2 min par mise en ligne.
- **Parcours e2e** : accessibilité dans un 4e morceau à part (1 min 30 retirée du morceau le plus long).
- Mesuré sur la v0.610.2 (première fusion avec la voie rapide) : tests non refaits sur main, « déjà testé » trouvé en 7 s.
- Aucune migration. Garde-fous inchangés (verify = tout, deploy attend code testé + images, deploy.sh).

## [0.610.2] — 19/12/2026 — Mise en ligne plus rapide, même sécurité

### Changé (demande de Jonas du 19/12 : « accélérer un maximum la finition des lots et la mise en ligne », « SÛR ET RAPIDE »)
- **Tests non refaits sur main quand le code est identique** : nouveau job « déjà testé ? » (`scripts/ci-deja-teste.mjs`). Une fusion « squash » d'une branche à jour donne sur main le même arbre git que la tête de la branche, déjà passée par toute la CI. Si une exécution verte (pull_request ou lancement manuel) a exactement le même contenu, tests, contrôles, couverture et e2e ne sont pas refaits. Règle stricte : même arbre git ; pour une pull_request, l'ancien main doit en plus être un ancêtre de la branche (la fusion testée par GitHub avait alors ce contenu). Dans le doute ou en cas d'erreur d'API : tout est retesté. Vérifié sur les 4 dernières fusions (#600 à #603) : même arbre à chaque fois.
- **Images construites en parallèle des tests** sur main ; `deploy` exige images + verify + e2e verts, ou « même code déjà testé ». Plus d'étiquette `latest` (le serveur tire par empreinte depuis SEC-11).
- **Tests de chaque lot plus courts** (PR comprises) : Vitest en 5 morceaux au lieu de 4 ; parcours e2e en 3 morceaux parallèles, chacun sur sa base neuve (`E2E_ONLY` / nouveau `E2E_SKIP` dans `tests/e2e/smoke.mjs`), 03→05,12 et 04→06,13 gardés ensemble (dépendances cachées trouvées et déclarées dans `tests/e2e/lib.mjs`, attente d'une minute entre deux pointages du même salarié), le 3e morceau prend tout le reste (un nouveau module y tombe tout seul), accessibilité dans le 3e. Job `e2e` gardé comme synthèse (vert si les 3 morceaux le sont). Attendu : ~10 min → ~6-7 min par PR.
- **`verify` = tout** : il attend aussi les parcours e2e. Un seul contrôle vert dit que tout est vert ; c'est celui que la protection de main exige, ce qui permet la fusion automatique dès que la CI est verte (sans attendre qu'un fil repasse).
- Inchangés : file d'attente sur main (une mise en ligne à la fois), sauvegarde, migrations et contrôle du journal, vérification d'affichage avant bascule et retour à l'ancienne version si elle échoue.
- Mesures (19/12) : sur main ~18-23 min par mise en ligne (5 min d'attente de la précédente + 10 min de tests + 6 min d'images + 2 min de déploiement) → ~8 min (images + déploiement). Test `tests/unit/ci-mise-en-ligne-rapide.test.ts`, ADR-337, K-636. Aucune migration.
## [0.610.1] — 19/12/2026 — Cybersécurité, lot 1 (urgence)

### Sécurité (audit cyber global v0.610, lot 1, carte de Jonas « Les 3 lots, un par un »)
- **CY-01 Next.js 16.4.6 → 16.5.3** (et `eslint-config-next`) : corrige les failles de l'avis de sécurité Next.js du 15/12/2026 (déni de service de l'optimiseur d'images TIFF et PNG, requêtes HEAD sur les routes en streaming, redirection d'action serveur, XSS au préchargement). L'optimiseur d'images est coupé (`images.unoptimized`, aucun motif local ni distant dans `next.config.ts`) : ALTAIR n'utilise pas `next/image` (`src/components/ui/img.tsx`).
- **Plancher de version en CI** : `pnpm audit` ne connaissait pas encore ces failles. Nouveau test `tests/unit/versions-securite.test.ts` qui bloque la CI si `next` descend sous 16.5.2 ; à relever à chaque nouvel avis.
- **CY-02 Salaires sur la fiche salarié** : le chef de cuisine et le contrôleur de gestion voyaient le brut horaire ou mensuel des collègues (onglet Contrats). `getEmployee` ne renvoie plus les montants qu'à ceux qui lisent la paie (`canReadPayroll` : direction, RH, responsable, comptable) ; les autres voient « Réservée à la direction, aux RH et à la paie ». Test dans `tests/integration/team.test.ts`.
- **CY-03 Branche main protégée** (réglage GitHub, pas de code) : passage obligatoire par une PR avec le contrôle « verify » vert, sans approbation humaine obligatoire (les fils fusionnent eux-mêmes), poussée forcée et suppression interdites.
- Aucune migration.

## [0.610.0] — 19/12/2026 — Photo de profil Instagram visible

### Corrigé
- **Photo de profil Instagram cassée** (Marketing › Instagram › Profil) : la politique de sécurité n'autorise que les images d'ALTAIR (`img-src 'self'`), donc l'adresse fbcdn de Meta ne s'affichait pas. `inlineMetaPicture` (`src/lib/social/meta.ts`) la lit côté serveur et l'affiche en `data:` : hôtes Meta seulement (fbcdn.net, cdninstagram.com), https, JPEG/PNG/WebP, 300 Ko et 5 s au plus, sinon la carte s'affiche sans photo. La CSP reste inchangée. Test `tests/unit/meta-picture.test.ts`.
- Aucune migration.

## [0.609.0] — 19/12/2026 — Achats : plus de brouillon fantôme sur l'accueil

### Corrigé (demande de Jonas du 19/12 : « pourquoi 1 brouillon, j'ai rien »)
- **Brouillon fantôme** : la tuile Commander comptait tous les bons au statut brouillon, y compris un bon ouvert puis abandonné sans aucun produit (« Nouvelle commande » puis retour). Elle ne compte plus que les brouillons qui ont au moins un produit (`draftsToFinish`, `src/lib/services/purchasing/orders.ts`), hors bons d'une commande groupée.
- **Brouillon introuvable** : la tuile ouvre le catalogue, où les brouillons ne se voient pas. Chaque vrai brouillon a maintenant sa ligne « Finir la commande <fournisseur> » dans « À faire maintenant », avec un lien direct vers le bon (3 au plus). Les bons vides restent visibles dans l'onglet Brouillons de l'historique.
- Sans migration. Test : `tests/integration/achats-brouillons-accueil.test.ts`.

## [0.608.0] — 19/12/2026 — Réponses automatiques aux avis faciles à retrouver

### Changé (demande de Jonas du 19/12 : « je n'ai plus la partie où je pouvais mettre mes réponses avis et mettre automatique »)
- La page des réponses aux avis (une réponse par note + interrupteur « Automatique ») était seulement dans Réglages › Modules depuis la v0.569. Elle est de nouveau dans Marketing › Google : onglet « Réponses automatiques » du sous-menu et bouton sur la page Avis ; la page renvoie aux avis (« Voir les avis »).
- Aucune migration.

## [0.607.0] — 19/12/2026 — Sécurité des données, lot 3

### Vérifié et verrouillé (audit sécurité du 18/12, lot 3, choix de Jonas)
- **Newsletters depuis la boîte du restaurant seulement (N-04)** : Jonas a choisi « Seulement sa propre boîte ». Le code le faisait déjà (campagnes et e-mails de test passent par `activeMailConfig`, jamais par la boîte ALTAIR de secours) : le constat de l'audit était trop large. Nouveau test dans `tests/integration/mail-platform-fallback.test.ts` pour que cela ne change pas.
- **Clé Apple Wallet (N-14) et clé de chiffrement (N-15)** : rangées par Jonas dans son gestionnaire de mots de passe, fichier `pass.pem` effacé de son PC (19/12). La clé de chiffrement reste aussi dans la sauvegarde chiffrée (K-577), seule façon de relire une sauvegarde si le serveur est perdu.
- Aucune migration.

## [0.606.0] — 19/12/2026 — Sécurité des données, lot 2 (serveur)

### Changé (audit sécurité du 18/12, lot 2 choisi par Jonas ; appliqué sur le serveur le 19/12 depuis son PC, carte « Oui, tout appliquer »)
- **En-têtes en double (N-11)** : `deploy/durcir-nginx.sh` ajoute `proxy_hide_header X-Content-Type-Options` et `Referrer-Policy` (marqués « ALTAIR-DURCI ») : Nginx les envoie une seule fois. Appliqué sur le serveur, sites Klencio non touchés.
- **SSH sans transfert X11 (N-05)** : `/etc/ssh/sshd_config.d/10-altair-durci.conf` (`X11Forwarding no`) ; `deploy/bootstrap-server.sh` le pose aussi sur un nouveau serveur.
- **Serveur relu et à jour (N-05)** : 68 paquets mis à jour (6 paquets graphiques mesa restent, sans enjeu), aucun redémarrage demandé ; `wtmpdb` installé pour retrouver `last`.
- **Clé d'administration (N-03)** : la clé « klencio » est celle du PC de Jonas, elle a maintenant une phrase de passe (agent SSH de Windows). La clé de sauvegarde du PC reste limitée à sa commande côté serveur.
- **Clé de déploiement sans commande imposée (N-07)** : gardée telle quelle, décision ADR-336.
- Aucune migration. K-633, ADR-336.

## [0.605.0] — 18/12/2026 — Conditions d'utilisation renforcées, aucun nom de concurrent sur le site

### Modifié (Jonas, 18/12 : « rien mettre sur moi », « plateforme d'entraide », « me protéger »)
- **CGU** : ALTAIR présenté comme plateforme d'entraide gratuite fournie telle quelle ; contrat avec AJM seule (dirigeants et équipe non parties) ; réservé aux professionnels ; statut d'hébergeur (LCEN art. 6) pour les fichiers et contenus des membres, retrait sur signalement ; garantie du client contre les réclamations de tiers ; services tiers hors responsabilité ; aucun engagement de disponibilité ; arrêt du service possible à tout moment ; aucun conseil juridique, comptable, social ou sanitaire, calculs et IA indicatifs ; sécurité des appareils et copies des données à la charge du client ; licence d’utilisation gratuite et révocable ; aucun lien de travail, mandat ni partenariat ; responsabilité plafonnée à 100 € par client (attaques informatiques et force majeure exclues), réclamation écrite puis action sous un an, sauf faute lourde ou intentionnelle et cas interdits par la loi ; clauses indépendantes.
- **Mentions légales** : « Le logo, les textes et le logiciel ALTAIR appartiennent à l'éditeur » (le nom n'est plus revendiqué : marques ALTAIR antérieures pour des logiciels, recherche TMview du 18/12).

### Retiré (Jonas, 18/12 : « jamais leurs noms aux sociétés »)
- Site public : pages « Alternative gratuite à … » (5 pages), comparateur de prix, calculateur d'économies, bloc « Pourquoi continuer à payer autant de logiciels ? » de l'accueil et bloc « logiciels comparables » des pages modules. Fichiers `competitors.ts`, `alternatives.ts`, `savings.ts` supprimés (`formatEuros` déplacé dans `src/lib/site/format.ts`). Anciennes adresses redirigées (301) vers `/decouvrir`. Menu « Comparer » renommé « Essayer ». Un test interdit les noms d'éditeurs concurrents dans le site public.

### Ajouté (audit juridique du 18/12)
- **RH › Affichage obligatoire** : nouvelle fiche « Pointeuse : information des salariés » (signature, photo au hasard si activée, position seulement au pointage, 31 jours, droits CNIL ; sources CNIL ; CSE à consulter).
- **Générer un document** (fiche salarié) : « Modèle à vérifier avant signature ».
- **Textes repris d'autres logiciels réécrits** (comparaison avec les captures de référence) : fiche salarié (onglets « Heures et disponibilités », « Absences et congés », « Accès à ALTAIR » ; « Responsable de N personnes » ; documents « Aucun document pour l'instant », « Chercher un document ») ; planning (« Mêmes horaires sur d'autres jours », « Notes du jour », « Chercher un salarié », aussi à l'émargement).
- **Trames de CDI de l'avocat réservées** aux organisations du porteur (un membre super-administrateur, ou `TRAMES_AVOCAT_ORGANISATIONS`) tant que l'avocat n'a pas donné son accord écrit ; les autres restaurants gardent le modèle de contrat d'ALTAIR (J-03).
- `docs/juridique/` : registre des traitements d'AJM (RGPD art. 30) et procédure en cas de fuite de données (art. 33-34).
- Aucune migration. `LEGAL_VERSION` inchangé ici (passé au 18/12 par la v0.585).
## [0.603.0] — 18/12/2026 — Administration ALTAIR : assistance plus discrète et ménage

### Changé (audit du compte administrateur du 18/12, lot 3 « Assistance et ménage », choix de Jonas)
- **Données sensibles masquées en assistance (AA-05)** : sur la fiche d'un salarié, NIR, IBAN, titre de séjour, visites médicales et RQTH restent masqués pendant une assistance ALTAIR, même avec le droit « données sensibles » ; « Afficher en clair » les montre et s'inscrit au journal du restaurant. Le formulaire enregistré en assistance ne réécrit jamais ces champs.
- **Plus de « responsable des achats de la plateforme » (AA-09)** : seul le super-administrateur gère la Base Achats (éteinte depuis la v0.336) ; la case pour donner ce rôle est retirée et la migration retire ce droit à tout compte qui l'avait. La colonne reste pour les parcours de test.
- **Menu du compte ALTAIR épuré (AA-10)** : sans restaurant, il n'affiche plus Mes restaurants, Connexions ni Modules.
- **Suspension avec motif et e-mail (AA-12)** : motif facultatif écrit au journal du client ; case « Prévenir le propriétaire par e-mail » (cochée par défaut), e-mail sans lien, texte validé par Jonas.
- **Liste des clients par pages de 50 et motif depuis la liste (AA-13)**.
- Migration 0264_retrait_responsable_achats. K-632.

## [0.602.0] — 18/12/2026 — Administration ALTAIR : gestes sensibles protégés

### Changé (audit du compte administrateur du 18/12, lot 2 « Gestes sensibles », choix de Jonas)
- **Groupes d'établissements, accès demandé et prévenu (AA-02)** : dès qu'un gérant de groupe reçoit ou élargit un accès Administrateur dans un compte client, l'administrateur indique « Demandé par » (qui, quand, comment) ; sans cela rien n'est enregistré. La demande est écrite au journal de chaque compte touché et le propriétaire reçoit un e-mail (qui, quels établissements, à la demande de qui ; sans lien). Phrase ajoutée aux CGU (§ 8).
- **Supprimer un client = effacement à J+30 (AA-03)** : comme la fermeture par le propriétaire, la suppression depuis l'administration suspend le client tout de suite et programme l'effacement 30 jours plus tard (planificateur existant). « Annuler la suppression » sur sa fiche jusque-là ; « Réactiver » refusé tant qu'elle est prévue. Badge « Effacé le … ».
- **Pendant une assistance, pas de geste durable (AA-04)** : inviter un membre, changer un rôle ou des droits, donner un lien de mot de passe, transférer la propriété, créer ou changer l'accès Mon planning d'un salarié (dont son mot de passe), télécharger tout le compte et demander sa fermeture sont refusés : « À faire par le restaurant lui-même ».
- **Session de l'administrateur ALTAIR 1 h sans activité, 8 h au plus (AA-07)**, gardée pendant une assistance ; **code à 6 chiffres redemandé** pour supprimer ou suspendre un client, ouvrir ou fermer les inscriptions, changer la boîte d'envoi, donner des établissements ou un gérant à un groupe. Code faux : rien n'est fait, essai compté et inscrit au journal.
- **Journal : « Équipe ALTAIR (pour …) » (AA-08)** : une écriture faite en assistance (source « assistance ») est attribuée à l'équipe ALTAIR à l'écran et dans l'export CSV ; la ligne enregistrée et la chaîne d'intégrité ne changent pas.
- Pas de migration. K-631.

## [0.601.0] — 18/12/2026 — Finance : accès justes, écrans plus simples (audit Finance lot 3)

### Corrigé (audit Finance du 18/12, carte de Jonas « Les 3 lots, un par un »)
- **FI-03 · Droit « Comptabilité »** (`accounting.view`) : écritures, journaux et Chiffres du comptable ne sont plus lus avec le simple « voir la Finance ». Propriétaire, administrateur, direction, comptable et contrôleur de gestion l'ont ; Responsable et Lecture seule non (modifiable membre par membre ; rôle par module Finance en modification). Les exports FEC et grand livre suivent le lot 1 de l'audit sécurité.
- **FI-10 · Deux résultats en tête** : sous Mon argent, seulement Mon argent (estimation) et Chiffres du comptable (officiel), plus « Détail » qui ouvre Bénéfice, Résultat, Masse salariale et Commissions. Une phrase sur Mon argent explique l'écart entre les deux.
- **FI-11 · Jeton en lecture seule par défaut** : le guide du jeton Pennylane met tout en « Lecture seule » ; l'écriture (payée, rapprocher, déposer, relier) devient une option expliquée.
- **FI-12 · Relecture légère** : un changement Pennylane ne relit plus que la liste concernée (factures fournisseurs, factures client ou opérations et soldes), les autres gardent leur dernier résultat.
- Tests : `tests/unit/finance-acces-simplicite.test.ts`, `tests/integration/pennylane-changes.test.ts`, `tests/unit/pennylane-diagnostic.test.ts`. Pas de migration. Limites : K-630.

## [0.600.0] — 18/12/2026 — Finance : écrire dans Pennylane sans risque (audit Finance lot 2)

### Corrigé (audit Finance du 18/12, carte de Jonas « Les 3 lots, un par un »)
- **FI-02 · Confirmer avant d'écrire** : Payée, À payer, Rapprocher, Défaire, Valider la comptabilité, Relier dans Pennylane, Finaliser, Envoyer, Payée (factures client), Payée hors Pennylane et Retirer la contestation ouvrent une fenêtre qui dit ce qui change. Le serveur refuse le geste sans cette confirmation (`ConfirmForm`, `src/components/finance/confirm-form.tsx` ; code `non_confirme`).
- **FI-07 · Ranger une facture ventilée** : si le comptable a réparti une facture sur plusieurs catégories, « Ranger » demande une confirmation avant de la remettre sur une seule (`replaceSplit`).
- **FI-08 · Double clic** : le contrôle « déjà envoyée ? » et l'inscription de la tentative se font sous un verrou par clé (`pg_advisory_xact_lock`) ; la facture fournisseur porte la clé dans Pennylane (`external_reference = altair-…`).
- **FI-14** : un libellé vidé l'est aussi dans ALTAIR. **FI-15** : « Défaire » le dernier paiement retire la marque « rapprochée ». **FI-16** : une facture client garde les montants rendus par Pennylane (arrondi de TVA sur le total). **FI-18** : après un import refusé, le fichier déjà déposé chez Pennylane est réutilisé au nouvel essai (jamais celui d'une facture créée).
- Tests : `tests/integration/finance-ecrire-sans-risque.test.ts`. Pas de migration. FI-04 (essai sur le vrai Pennylane) : à faire avec Jonas, geste par geste. Limites : K-629.

## [0.599.0] — 18/12/2026 — Finance : des chiffres vrais (audit Finance lot 1)

### Corrigé (audit Finance du 18/12, carte de Jonas « Les 3 lots, un par un »)
- **FI-06 · CA du comptable par mois entier** : le comptable donne un montant par mois. ALTAIR ne le répartit plus jour par jour : un mois ne compte que s'il est entièrement dans la période (vue jour, semaine, heure ou de date à date : « Donnée manquante » pour les mois coupés, avec un avertissement qui les nomme). Le mois en cours, pas encore fini, est « provisoire ». `booksSales` (`src/lib/services/steering/reporting.ts`), champ `revenueFromBooks` du résultat.
- **Charges fixes** : sans caisse, la grille jour par jour est remplacée par « chiffre d'affaires du comptable, mois entier » ; sans aucun chiffre d'affaires, « Donnée manquante » au lieu de « Aucune vente » chaque jour ; textes « CA de caisse » corrigés.
- **FI-17 · Mois anciens relus** : une fois par semaine, 15 mois de balance sont relus (corrections de clôture du comptable), sinon les 3 derniers (`booksMonthsToRead`, `src/lib/pennylane/trial-balance.ts`).
- **FI-13 · Avoirs** : les avoirs fournisseurs pas encore utilisés apparaissent dans « À payer » (« Avoirs à déduire ») et le total « Bon à payer » montre le montant après avoirs (`supplierCredits`, `payables.ts`).
- **FI-09 · Une société Pennylane, un établissement** : relier une société Pennylane déjà reliée à un autre établissement est refusé avec un message clair (ses factures et ce qui reste à payer seraient comptés deux fois). Une liaison en double déjà en base reste lue (le comptable et le CA ne sont comptés qu'une fois).
- FI-05 (CA par établissement en vue « Tous ») corrigé dans la v0.572.1. Tests : `tests/unit/finance-chiffres-vrais.test.ts`, `tests/integration/finance-chiffres-vrais.test.ts`, `tests/integration/books-revenue.test.ts`. Pas de migration. Limites : K-628.

## [0.598.0] — 18/12/2026 — RH : une seule application salarié (audit RH du 18/12, lot 3)

### Corrigé (audit RH & Planning v0.571, lot 3)
- **RHP-07 Une seule application salarié** : « Mon espace » gagne l'onglet **Pointer** (pointage au téléphone et QR code de la borne) et la page **L'équipe** (planning publié de l'équipe, jour ou semaine, et annuaire des collègues). Dans un navigateur, `/moi`, `/moi/pointer` (adresse du QR, lien gardé) et `/moi/equipe` mènent à Mon espace ; les applications PLANNING et POINTEUSE des stores, qui n'ouvrent pas Mon espace, gardent leurs pages. Écrans partagés dans `src/components/team/my-space/`.
- **RHP-11 Code PIN retiré du serveur** : `punch()` exige toujours la signature (photo selon le réglage) ; `setPin`, `setPinPolicy`, `myPinStatus`, `setOwnPin`, `pinList`, `kioskRoster`, `verifyEmployeePin` et `pinProblem` supprimés ; plus de code PIN dans la démo ni dans l'étape d'intégration par défaut ; textes (sortie d'un salarié, fiche du module, droits) mis à jour. Les anciens codes restent effacés à la sortie et rendus dans l'export RGPD.
- **RHP-12** : la date de retour du planning après un enregistrement est celle de Paris (plus la veille entre minuit et 2 h).
- **RHP-17** : index alphabétique de la borne en cibles de 44 px.
- **RHP-18** : lecture des contrats d'un salarié filtrée par organisation (shift).
- **RHP-19** : plus de jointure sur les codes PIN dans l'émargement.
- **RHP-20** : « Échange de shift (fonction retirée) » dans le journal des e-mails.
- **RHP-23** : pointage oublié saisi la nuit du changement d'heure : une heure qui n'existe pas (mars) est refusée ; une heure vécue deux fois (octobre) demande « avant » ou « après » le changement (choix affiché seulement cette nuit-là).
- **RHP-24** : alerte dans le planning pour un shift qui commence avant 5 h (la pointeuse le compte dans la nuit de la veille).
- Aucune migration. ADR-335. K-627.

## [0.597.0] — 18/12/2026 — RH : preuves et droit (audit RH du 18/12, lot 2)

### Corrigé (audit RH & Planning v0.571, lot 2)
- **RHP-04 Dossiers chiffrés** : en plus du chiffrement de toutes les pièces du dossier (N-06, v0.593), le PDF déposé des bulletins avant distribution et les PDF envoyés en signature (d'origine et signé) sont chiffrés dans la base ; ceux d'avant sont rechiffrés par le planificateur (`sealLegacySignaturePdfs`), empreintes inchangées. Le n° de titre de séjour reste réservé aux rôles « données sensibles » (ADR-095).
- **RHP-05 Signature** : un mot de passe fixé par le responsable (accès ou « Nouveau mot de passe ») doit être remplacé par le salarié avant de signer d'un clic un planning ou un contrat (`users.password_must_change`) ; bandeau « Choisissez votre propre mot de passe » dans Mon espace. Le code reçu par e-mail reste possible.
- **RHP-08 Contrats** : alerte non bloquante sur la fiche (onglet Contrats) pour un CDD de plus de 18 mois, une période d'essai au-delà du maximum (CDI 2/3/4 mois selon le statut, CDD 1 jour par semaine), un temps partiel sous 24 h (`src/lib/team/contract-checks.ts`).
- **RHP-09 Congés payés** : absence injustifiée, mise à pied, grève et congé parental ne donnent plus de CP (comme le sans solde) ; accident du travail, maladie professionnelle, maternité restent assimilés (`CP_NOT_ACCRUING`, à valider par le cabinet).
- **RHP-10 Délai de prévenance** : alerte dans le planning quand l'horaire d'un salarié à temps partiel est changé après publication moins de 7 jours avant (3 avec son accord), sans bloquer.
- **RHP-21 DPAE** : sans réglage, le code envoie en essai ; seul `DPAE_URSSAF_TEST=non` (posé par le déploiement quand le secret `DPAE_URSSAF_MODE` vaut « reel ») envoie pour de vrai.
- **RHP-22** : `PAID_ABSENCE_KINDS` devient `CONTRACT_EXEMPT_ABSENCE_KINDS` (la liste contient aussi des absences non payées).
- Migration 0263_rh_mot_de_passe_salarie. ADR-334. K-626.

## [0.596.0] — 18/12/2026 — RH : paie sans ambiguïté (audit RH du 18/12, lot 1)

### Corrigé (audit RH & Planning v0.571, choix de Jonas « Les 3 lots, un par un »)
- **RHP-01 Heures du contrat à part** : les colonnes « Sup. +10/+20/+50 % » de la Fin de mois (Excel), de la Préparation de la paie et du CSV ne contiennent plus que les heures au-delà de la durée du contrat. Les heures majorées prévues au contrat (39 h : 36e à 39e heure), déjà payées dans le salaire mensuel, vont dans « Majorées du contrat (déjà dans le salaire) » (dernière colonne du CSV pour ne pas décaler un import). Avant : un 39 h qui faisait 39 h envoyait 16 h ou 20 h « Sup. +10 % » par mois. `splitBeyondContract` (`src/lib/team/payroll.ts`), `PayrollRow.contractOt`.
- **RHP-03 Borne** : un shift passé sans aucun pointage (service du matin manqué un jour de coupure) donne « Pas venu » au lieu de « À venir », compté dans l'onglet « Pas pointé » (ex-« En retard ») et dans la liste « n'a pas enregistré son arrivée », comme l'Émargement.
- **RHP-06 Un seul endroit pour envoyer** : Pointeuse › « Détail de la paie » (ex-« Paie du mois ») renvoie à RH › Fin de mois pour l'envoi ; le menu « ⋯ » du planning propose « Envoyer à la comptable (Fin de mois) » ; l'export du planning s'appelle « Planning du mois (tableau) ».
- **RHP-13 à 16** : planning au téléphone, le prénom reste lisible ; ligne salarié « Prévu · Fait · écart · Cumul » au lieu de barres ; recherche « Chercher un salarié » ; sous-onglet « Vérifier et envoyer » (plus « Fin de mois » deux fois) ; colonnes vides masquées à l'écran dans les variables du mois.
- Aucune migration. K-610.
## [0.593.0] — 18/12/2026 — Sécurité des données, lot 1

### Corrigé (audit sécurité du 18/12, lot 1 choisi par Jonas)
- **Toutes les pièces des salariés chiffrées (N-06)** : contrats, bulletins, attestations, « Autre »… sont chiffrés dans la base comme les pièces d'identité et de santé (AES-256-GCM, `ALTAIR_ENCRYPTION_KEY`) ; les pièces déjà déposées sont chiffrées par le planificateur, 50 à chaque passage. Le changement de clé (`scripts/rotate-encryption-key.ts`) rechiffre aussi ces pièces.
- **Export « Tout télécharger » lisible (N-19)** : les pièces chiffrées (identité, santé depuis v0.558) sortaient chiffrées, donc illisibles, dans l'archive ZIP ; elles sont maintenant rendues en clair au propriétaire.
- **Export FEC et grand livre réservés (N-09)** : il faut le droit « Documents restreints (banque, impôts) » (direction, comptable) ; un responsable ou un compte « lecture » voit la page avec « Réservé à la direction et au comptable ».
- **Vraies pages 404 (N-10)** : un numéro de carte de fidélité ou un lien d'inscription inconnu répond 404 (même message qu'avant).
- **Compteurs de newsletter plafonnés (N-12)** : 50 ouvertures et 50 clics au plus par destinataire, le lien continue de fonctionner.
- **Pages publiques relues (N-08)** : nouveau test `tests/unit/surface-publique.test.ts`, toute page ou route ouverte sans compte doit être listée avec la raison qui la rend sûre.
- Nom du restaurant pilote retiré des commentaires du code public (N-13).
- Aucune migration. K-625, ADR-333.

## [0.592.0] — 19/12/2026 — Nouvelle version des 5 applis

### Corrigé (audit des applis du 18/12, lot 3 sur 3 : nouvelle version à publier sur l'App Store et Google Play)
- **Position pour pointer (AP-03)** : POINTEUSE et PLANNING déclarent la position (Android `ACCESS_FINE/COARSE_LOCATION`, iPhone `NSLocationWhenInUseUsageDescription`, texte `location` de `store-apps.json`) ; avant, la vue web refusait toute demande et le pointage limité au restaurant échouait. Les 3 autres applis ne demandent rien.
- **Version dans l'empreinte (AP-07)** : `AltairApp/<code> AltairAppVersion/<x.y.z>` ; `minAppVersion` (store-apps.json, vide pour l'instant) fait afficher « Mettre à jour » avec le lien App Store ou Google Play à une appli plus ancienne (ou sans version). À régler sur 0.592.0 une fois la nouvelle version disponible dans les deux stores.
- **iPhone : glisser depuis le bord pour revenir (AP-14)** : sous-classe `AltairBridgeViewController` créée par `CapacitorView.swift` (`allowsBackForwardNavigationGestures`).
- **Zoom à deux doigts (AP-15)** : `zoomEnabled` dans la configuration Capacitor (le site le bloque toujours sur une tablette appairée).
- **Tirer pour actualiser (AP-19)** : en haut d'une page d'une appli des stores (jamais depuis un champ, une fenêtre, une zone qui défile ou la borne).
- **Essais (AP-13)** : émulateur Android pour les 5 applis sur Android 15 (API 35), POINTEUSE aussi sur Android 10 (API 29) ; droit de position vérifié dans le manifeste.
- Aucune migration. ADR-332, K-618.

## [0.591.0] — 19/12/2026 — Applis : rester connecté et prévenu

### Corrigé (audit des applis du 18/12, lot 2 sur 3)
- **Session de 30 jours dans les applis (AP-05, choix de Jonas)** : une connexion depuis une application des stores (`AltairApp/…`) dure 30 jours et se prolonge à chaque usage (au plus une écriture par jour, `getSession`) ; navigateur inchangé (12 h, `SESSION_TTL_HOURS`) ; jamais pour une session d'assistance. Le témoin de session d'une appli dure 400 jours, la date en base fait foi.
- **Wi-Fi partagé du restaurant (AP-05)** : quand l'adresse IP est bloquée par les erreurs d'autres personnes, un appareil déjà utilisé par le compte (témoin « appareil ») se connecte encore ; un appareil inconnu reste bloqué.
- **Notifications dans Mon espace (AP-04)** : l'appli PLANNING propose et enregistre enfin les notifications (pont `AppPushBridge` monté dans `/mon-planning`).
- **Accès « Pointeuse » (AP-08)** : plus l'onglet ni la page « Semaine » (heures de toute l'équipe) sans le droit `team.view` ; il garde la borne et les présents du jour.
- **Borne (AP-12)** : un shift déjà fini sans aucun pointage est signalé (« n'a pas pointé pour le service de 11 h 00 ») même quand un autre shift est encore à venir ; plus de « Tout le monde attendu est arrivé » à tort.
- **Déconnexion de l'appareil (AP-18)** : le bouton rouge se maintient 2 secondes au doigt, sans code ; au clavier, activation directe.
- Aucune migration. ADR-331, K-617.

## [0.590.0] — 19/12/2026 — Applis : fichiers et documents qui s'ouvrent

### Corrigé (audit des applis du 18/12, lot 1 sur 3, choix de Jonas « Lots 1 à 3, un par un »)
- **Fichiers dans les applis (AP-01, AP-02)** : la vue web des applications (Capacitor 9) ne sait ni enregistrer un fichier ni passer la session à Safari. Dans une application des stores, un lien vers un fichier ALTAIR (PDF, export Excel, fiche de paie, document, registre : liste `APP_FILE_ROUTES` dans `src/lib/pwa/app-files.ts`, un test vérifie qu'aucune route qui renvoie un fichier n'est oubliée) ouvre le navigateur du téléphone par un lien signé de 5 minutes (`/ouvrir/<jeton>`, HMAC dérivé de `ALTAIR_ENCRYPTION_KEY`). Le jeton fixe la personne, l'organisation, l'adresse exacte du fichier et le restaurant choisi ; la route ouvre une session de 2 minutes au nom de la personne, rejoue la page du fichier avec ses droits du moment, renvoie seulement le fichier (jamais une page) puis ferme la session. Refusé sur une tablette partagée et pendant une assistance. Formulaires d'export (GET) et « Aperçu » des documents salariés compris ; étiquettes Brother ouvertes par leur lien signé existant.
- **POINTEUSE, « Planning seul » (AP-09)** : plus de cloche ni de « Mon compte / Aide » qui menaient à une page refusée.
- **HACCP en lecture seule (AP-10)** : la tâche du moment, les tuiles Températures et Livraisons, le suivi par jour et l'onglet « Relevés » mènent aux pages de consultation au lieu de « Accès refusé ».
- **Tâches du jour (AP-11)** : la tuile n'apparaît plus tant que le module Tâches est masqué.
- **Fiche POINTEUSE des stores (AP-16)** : photo de contrôle de temps en temps, plus « photo obligatoire » ; à recopier dans les consoles. Fiche MARKETING déjà réécrite par l'audit Marketing (v0.584).
- **COMMANDE (AP-17)** : « Fournisseurs et prix » n'est plus coupé sur téléphone.
- Aucune migration. ADR-330, K-616.
## [0.589.0] — 19/12/2026 — Achats : stock juste et terrain sans réseau

### Corrigé (audit Achats du 18/12, lot 3 sur 3 : AC-08, AC-09, AC-16 à AC-21)
- **Inventaire sans réseau (AC-08)** : un envoi du comptage qui échoue alors que le téléphone se croit en ligne (Wi-Fi sans Internet, cave, chambre froide) garde le comptage sur l'appareil au lieu de la page d'erreur, puis le renvoie tout seul (nouvel essai toutes les 30 s et au retour du réseau). La page d'un inventaire ouverte une fois se rouvre sans réseau (service worker, comme Mon planning ; copie effacée à la connexion).
- **Rotation et consommation (AC-09)** : les réceptions de commande sans facture reliée comptent dans les achats entre deux inventaires, au prix livré (une facture issue d'une réception n'est pas comptée deux fois). La rotation du stock d'un restaurant n'est plus « non calculable » faute de facture.
- **Pertes (AC-16)** : refusées dans un mois clos (déclaration et annulation) ; déclarables en cl, ml ou L d'une bouteille, en g d'une barquette, ou au colis (« carton de 6 »), ramenées exactement à l'unité de stock (`src/lib/purchasing/loss-units.ts`).
- **Franco en bouteilles (AC-17, règle validée)** : une bouteille fait 1,5 L au plus ; un fût, un BIB ou un jerrican ne compte pas ; les colis sont déjà convertis en bouteilles.
- **TVA proposée (AC-18)** : bière et vin sans alcool, désalcoolisés ou « 0,0 % » à 5,5 %.
- **Lectures sans contrôle de droits (AC-19)** : `lastPrices`, `stockLots`, `purchasedQuantities` et `purchaseControlFor` renommées `…Unchecked`, comme la règle du projet.
- **Volume (AC-20, AC-21)** : test d'intégration à 30 fournisseurs et 600 produits fictifs (deux offres chacun) : Commander et l'inventaire doivent tenir sous 3 s et les données de Commander sous 1 Mo, sinon la CI échoue. Commander garde tout le catalogue d'un coup (recherche instantanée), voir K-593.
- Sans migration. K-593.

## [0.588.0] — 19/12/2026 — Achats : plus d'impasse ni de message trompeur

### Corrigé (audit Achats du 18/12, lot 2 sur 3 : AC-04 à AC-07, AC-10 à AC-15)
- **Autre établissement (AC-04)** : un gérant qui ouvre une commande, un bon ou un inventaire d'un établissement qui n'est pas le sien voit « Ce bon de commande appartient à un autre établissement » et un retour vers sa liste, au lieu de la page d'erreur ; le PDF répond 403 au lieu de 500 (`OtherEstablishment`, `unlessOtherEstablishment`).
- **Dates de commande (AC-05)** : création, brouillon et envoi d'une commande faite à la main refusent une date passée ou un jour où le fournisseur ne livre pas (jours, délai, heure limite), avec la première date possible, comme le panier (`assertDeliveryDate`). Champs date avec minimum aujourd'hui.
- **Avoirs et demandes de prix (AC-06)** : envoyés par la boîte ALTAIR quand le restaurant n'a pas relié sa boîte, comme les commandes (`teamMailConfig`).
- **Premier inventaire (AC-07)** : le message « prix d'achat inconnu » ne demande plus une facture que le restaurant ne peut pas saisir ; il explique d'où vient le prix et comment valider tout de suite.
- **Un seul nom, « Fiches techniques » (AC-10)** : menu (au lieu de « Recettes ») et sur-titre des 10 pages (au lieu de « ALTAIR Menus »).
- **Liens (AC-11, AC-12)** : /stocks/produits mène à Mercuriales (Produits et stock pour l'administration), /achats/factures à Avoirs (Factures et avoirs pour l'administration) ; lien de Nouveautés corrigé ; module Stocks, page d'erreur, brouillons d'automatisation et alerte de surstock ne pointent plus vers des pages réservées.
- **Rappel « à commander » supprimé du code (AC-13)** : `runOrderReminders` et `ORDER_REMINDER_HOUR` retirés (décision de Jonas du 15/12) ; table `supplier_order_reminders` gardée, inutilisée.
- **Textes (AC-14, AC-15)** : « Inventaire › Dates limites » au lieu de « Stocks › … », plus de « l'onglet Stock » ; prix de réception toujours à 2 décimales (4,60 €) ; page « Réglages Achats » (au lieu de « Seuils d'achat ») ; un seul retour « Commandes » au téléphone.
- Sans migration. K-592.

## [0.587.0] — 19/12/2026 — Achats : le fournisseur reçoit vraiment la commande

### Corrigé (audit Achats du 18/12, lot 1 sur 3 : AC-01, AC-02, AC-03)
- **Plus de commande « envoyée » qui n'est jamais partie (AC-01)** : après le panier, chaque bon dit ce qui s'est vraiment passé : « E-mail en route », « À transmettre » (fournisseur sans e-mail, boîte d'envoi absente ou à sa limite), « À valider », « Restée en brouillon ». Un bon à transmettre montre la raison, le bouton « Appeler » (téléphone de la fiche fournisseur) et le bon de commande à télécharger. Le message du haut compte séparément les bons partis par e-mail et ceux à transmettre soi-même.
- **État réel de l'e-mail (AC-02)** : `purchase_orders.email_outbox_ids` garde les e-mails mis en file ; la commande lit la file d'envoi (`src/lib/purchasing/order-mail-state.ts`) : « E-mail en cours d'envoi » (avec l'erreur et le prochain essai), « E-mail parti » (heure et adresse), « E-mail non parti » (tous les essais échoués), « À transmettre ». Badge dans la liste des commandes et sur la fiche, encadré avec « Appeler » et « E-mail depuis ma messagerie », et une ligne « Transmettre à … » dans « À faire maintenant » de l'accueil Achats tant que le fournisseur n'a pas confirmé (14 derniers jours). La boîte ALTAIR de secours au bout de sa limite est dite « limite d'envoi atteinte », plus « pas d'adresse » ni « adresse invalide » (`mailLimitReached`).
- **Panier qui s'arrête au milieu (AC-03, ACH-15)** : un bon refusé à l'envoi (budget, franco, panne) reste en brouillon avec son message ; les bons des autres fournisseurs partent quand même, sans renvoyer deux fois le premier.
- Migration 0262_achats_etat_email_commande (colonne seule). K-599.

## [0.586.0] — 19/12/2026 — Site vitrine : vitesse et finitions (audit SV, lot 2)

### Amélioré (audit du site vitrine du 18/12, choisi par Jonas)
- **SV-07 · Images** : chaque capture existe en largeurs réduites (640/960, 480/800, 280 px, `scripts/site-variantes.mjs`, sharp de Next) ; `srcset` + `sizes` dans les cadres ordinateur, tablette, téléphone et l'explorateur. Un téléphone télécharge environ quatre fois moins d'image.
- **SV-08 · Accueil sur téléphone** : la démonstration interactive ne se monte qu'à l'approche de l'écran (`WhenVisible`). Lighthouse téléphone (local, devtools) : 79 → 88, temps de blocage 590 → 320 ms ; ordinateur 91 → 96.
- **SV-11** : un bouton de moins dans le haut de l'accueil (« Découvrir ALTAIR »).
- **SV-13 · Google** : titres ≤ 65 caractères et descriptions ≤ 160 sur les modules, guides, alternatives et pages principales (`seoDescription` des modules) ; un test l'impose.
- **SV-15, SV-16 · Accessibilité** : ordre des titres de l'accueil et de la démonstration ; tableaux défilants atteignables au clavier. Lighthouse accessibilité 100 sur l'accueil téléphone.
- **SV-17** : captures `/site/` mises en cache 30 jours.
- **SV-21** : page 404 titrée « Page introuvable » et non indexée.
- **SV-22** : image de partage JPEG 1200 × 630 par module (`-og.jpg`), lue par tous les réseaux.
- **SV-23** : liens du pied de page plus faciles à toucher (36 px).
- **SV-09 · Mentions légales** : numéro de TVA intracommunautaire d'AJM (FR56980376040, clé vérifiée par un test) et e-mail de contact contact@klencio.com au lieu du Gmail (donnés par Jonas le 18/12).
- **SV-03** : texte de la fiche store MARKETING à jour (`mobile/store/marketing.md`) ; Jonas le colle dans Play Console et App Store Connect.
- Sans changement, documenté : SV-19 (en-têtes doublés par Nginx, côté serveur), SV-20 (plan des pages restaurants vide mais valide).

## [0.585.0] — 18/12/2026 — Site vitrine : dire vrai partout (audit SV, lot 1)

### Corrigé (audit du site vitrine du 18/12, choisi par Jonas)
- **SV-01 · Finance** : nouvelle page `/decouvrir/modules/finance` (captures réelles de l'organisation de démonstration : Mon argent, Bénéfice), Finance dans l'accueil, l'Écosystème (« Achats → Finance »), le menu, l'inscription, les métiers (responsable financier, comptable), la FAQ, le comparateur et les données structurées. « Caisse et comptabilité · Bientôt » devient « Caisse · Bientôt ». Un test vérifie que chaque pack ouvert a sa page.
- **SV-02 · Sauvegardes** : la page Sécurité annonce les sept derniers jours conservés (script `deploy/backup.sh`) au lieu de quatorze ; un test relie les deux.
- **SV-04 · CGU** : « option payante » retirée, remplacée par « ALTAIR est gratuit : aucun abonnement, aucune option payante, aucune carte bancaire demandée ». Version des textes juridiques : 18/12/2026.
- **SV-05 · Marketing** : la page du module présente aussi les réservations Google, Instagram et Facebook, la newsletter avec accord de mesure et la carte de fidélité Wallet.
- **SV-06 · Confidentialité** : cartes de fidélité Google Wallet (prénom, nom du restaurant, tampons) et Apple Wallet (fichier gardé par le client).
- **SV-10 · Prix** : l'accueil ne dit plus « publié par l'éditeur » ; un prix relevé sur un comparateur est marqué « Comparateur ».
- **SV-14** : description et adresse canonique des pages CGU, Confidentialité, Mentions légales, Sous-traitance et Connexion.

## [0.584.0] — 18/12/2026 — Audit Marketing, lot 4 : fidélité complète

### Corrigé (audit Marketing du 18/12, lot 4)
- **MK-08 — Apple Wallet à jour** : la carte Apple Wallet se met à jour toute seule à chaque tampon ou récompense. Service web Apple (`/api/wallet/apple/ws/v1/…` : inscription et désinscription du téléphone, cartes changées, carte à jour, journal) avec un jeton par carte, puis notification APNs (HTTP/2, certificat de la carte, contenu vide) ; les téléphones refusés par Apple sont oubliés. Une carte ajoutée avant la v0.584 se met à jour après un nouvel ajout depuis sa page.
- **MK-09 — Scanner une carte** : bouton « Scanner une carte » dans Clients › Fidélité (appareil photo du téléphone ou de la tablette, dans ALTAIR ou l'application MARKETING) qui ouvre la carte du client, prête à tamponner ; `/carte` fait partie de l'application MARKETING.
- **MK-14 — WhatsApp** : liste des clients d'accord (un par numéro) et fichier de contacts `.vcf` à importer dans le téléphone du restaurant, pour que la liste de diffusion WhatsApp Business les atteigne ; téléchargement journalisé, réservé aux personnes qui voient les clients.
- Migration 0261_wallet_apple_mises_a_jour (`loyalty_wallet_registrations`, `loyalty_cards.pass_updated_at`, `apple_auth_token`). K-615, ADR-327.

## [0.583.0] — 18/12/2026 — Audit Marketing, lot 3 : rapide et léger

### Corrigé (audit Marketing du 18/12, lot 3)
- **MK-10 — Avis** : la page Avis ne charge plus tous les avis du restaurant : chiffres calculés sur des colonnes légères, page d'avis tirée par la base (filtre, limite, décalage), texte lu seulement pour la page affichée et les thèmes des 12 derniers mois. Plus de plafond silencieux à 300 avis : tous les avis sont atteignables page par page.
- **MK-11 — Export clients** : une seule requête pour toutes les fiches (avant : 200 pages de 50 au plus, coupées sans prévenir).
- **MK-13 — Newsletter et Gmail** : la limite de 450 par jour compte toute la file d'e-mails de la boîte du restaurant sur 24 h (confirmations de réservation, bons de commande…), pas seulement les campagnes ; une réserve reste pour les e-mails de service. Le message dit combien sont déjà partis.
- **MK-17 — Réservations** : la page de réservation ne s'ouvre plus tant qu'un service actif n'a pas de capacité (risque de surbooking par le bouton Google) ; « Créer Midi et Soir » demande les couverts par service.
- **MK-27 — QR d'avis** : une même connexion compte au plus 3 scans par heure (le client est toujours renvoyé vers la plateforme).
- **MK-12 — Mes fichiers** : miniature WebP (480 px) créée au dépôt, ou au premier affichage pour les fichiers déjà déposés ; la liste ne charge plus les fichiers d'origine (jusqu'à 25 Mo chacun).
- **MK-15 — WhatsApp** : les identifiants Meta de l'ancien envoi payant (retiré en v0.477) et l'historique des envois sont effacés de la base.
- MK-28 (cibles tactiles de Référencement) : déjà couvert par la règle 44 px au doigt (UX-12) ; la mesure de l'audit était faite à la souris.
- Démonstration : les services Midi et Soir de la brasserie ont une capacité (60 couverts), désormais obligatoire pour ouvrir la réservation en ligne.
- Migration 0260_audit_marketing_lot3. K-614.

## [0.582.0] — 18/12/2026 — Audit Marketing, lot 2 : rien de mort à l'écran

### Corrigé (audit Marketing du 18/12, lot 2)
- **MK-05 — Studio** : les options « Image / Visuel du Studio » (actualité Google), « Menu du jour (Studio) » et « Événements (Studio) » (actualités automatiques) et « Menu du jour » (Instagram / Facebook automatique) sont retirées ; elles menaient à un module masqué. Les publications partent d'une photo de Mes photos (choix de Jonas du 17/12).
- **Instagram / Facebook — bloc « Automatique » retiré** (Jonas, 18/12 : « ça sert à rien, mettre direct dans le module pour poster ») : plus de menu du jour, événements, fermetures, beaux avis ni réglages automatiques. L'écran « Programmer » garde le choix Instagram / Facebook et reçoit un champ « Hashtags » ajoutés à la fin de la légende ; réseaux et hashtags choisis sont gardés pour la prochaine fois. Le moteur ne prépare plus que les photos de « Publier seul » (Mes photos) ; d'anciens réglages cochés en base sont ignorés.
- **MK-06 — Beaux avis sur Instagram / Facebook** : couvert par le retrait ci-dessus (plus aucun avis repris seul) ; l'extrait anonymisé reste pour les actualités Google.
- **MK-19 — Chiffres de la page Avis** : note moyenne, note des 90 jours, taux de réponse et avis négatifs en attente sont des chiffres traçables (source « avis enregistrés dans ALTAIR » avec les plateformes, formule, période).
- **MK-20 — Registres** : Google Business Profile note le bouton « Réserver » posé le 15/12 ; Studio, Réseaux sociaux, Instagram et Facebook décrits tels qu'ils sont (Studio masqué, examen Meta pas encore envoyé).
- **MK-21 — Menu** : « Réservations » et « Clients » au lieu de libellés coupés.
- **MK-22 / MK-30 — Réservations** : titre « Réservations » (la liste montre Google, le site et le téléphone), filtre « Venues de Google », heure sur une seule ligne.
- **MK-23 — Fidélité** : texte juste (tampons par la carte et réservations honorées) ; sur-titre « Marketing · Clients » sur les pages Clients.
- **MK-24 — Connexion Google** : « Ce qu'ALTAIR lit et écrit » en mots simples, détails techniques repliés.
- **MK-29 — Démonstration** : le bandeau ne dit plus que tous les comptes sont reliés.
- **CI** : le parcours e2e ne franchit plus minuit à Paris (données de démo datées du jour de Paris, vérifiées après minuit : 07 et 09 rouges le 18/12 à 23 h 58, déploiement de la v0.581 sauté). De 23 h 20 à minuit, la CI attend minuit passé avant de créer les données.
- **Accessibilité** : les tableaux à défilement horizontal de Finance › Résultat se parcourent au clavier (contrôle axe-core rouge la nuit du 18/12).
- Pas de migration. K-613, ADR-326.

## [0.581.0] — 18/12/2026 — Audit Marketing, lot 1 : fiches clients sûres

### Corrigé (audit Marketing du 18/12, lot 1 choisi par Jonas)
- **MK-02 — Réservation en ligne** : une réservation faite par le client (page publique, bouton Google ou Instagram) ne reprend une fiche que si le téléphone et l'e-mail tapés sont tous les deux les siens, et n'y ajoute plus rien. Avant, le téléphone d'un client suivi d'un autre e-mail inscrivait cet e-mail sur sa fiche, puis l'accord e-mail. Sinon une fiche séparée est créée, à fusionner par l'équipe (doublons proposés sur la fiche).
- **MK-25 — Doublons** : l'e-mail est retrouvé sans tenir compte des majuscules à la saisie d'une réservation ; les fiches anonymisées ne sont jamais reprises.
- **MK-16 — Preuve des accords** : date et origine gardées pour chaque canal (e-mail, SMS, WhatsApp), affichées sur la fiche client et dans l'export ; un désabonnement e-mail ne touche plus la preuve de l'accord WhatsApp. Reprise des accords en cours depuis la dernière date connue.
- **MK-26 — Double scan** : deux scans de la même carte au même instant ne donnent qu'un tampon (mise à jour conditionnelle).
- **MK-07 — Conservation** : un tampon ou une récompense de fidélité compte comme une visite ; un habitué qui vient sans réserver n'est plus anonymisé au bout de 36 mois.
- MK-01 (carte de fidélité rendue à qui tape le téléphone d'un client) corrigé dans la discussion « Simplifier Marketing, avis et réglages ».
- Migration 0259_preuve_accords_par_canal. K-612, ADR-325.

## [0.580.0] — 18/12/2026 — Administration ALTAIR : plus rien de personnel des restaurants

### Changé (audit du compte administrateur du 18/12, lot 1 « Confidentialité », choix de Jonas)
- **Base de données › aperçu des lignes en liste blanche (AA-01)** : la base ne renvoie plus que les nombres, dates, oui/non, identifiants, valeurs codées (statut, type, unité, source…) et le nom des choses (fournisseur, produit, établissement). Tout autre texte ou JSON (avis et nom du client, corps d'e-mail, e-mails ALTAIR Mail, résumé d'entretien, libellé bancaire, note de planning, conversation…) n'apparaît que « [texte] » ou « — » : la valeur ne quitte jamais la base. `previewShowsValue` (`src/lib/platform/db-catalog.ts`).
- **« Qui a fait quoi » sans nom (AA-06)** : la page et le bas de chaque fiche de table indiquent le rôle de l'auteur dans son compte (Propriétaire, Gérant…, « Équipe ALTAIR »), jamais le nom d'un salarié.
- **Console invisible des autres comptes (AA-11)** : le titre d'onglet des pages `/plateforme` (`platformMetadata`) n'est donné qu'au super-administrateur ; un autre compte lit « Page introuvable », comme le contenu. Le code de réponse reste 200 comme partout sur le site (S-14, rendu en flux de Next.js).
- Pas de migration.

## [0.578.0] — 18/12/2026 — DPAE : chaque société relie son propre espace urssaf.fr

### Ajouté (choix de Jonas du 18/12 : « ALTAIR apporte le bouton, chaque société déclare elle-même », option « Mot de passe gardé chiffré »)
- **Envoi des DPAE à l'URSSAF** dans Administration › établissement › Employeur (et Équipe › Mentions employeur) : SIRET, nom, prénom et mot de passe de l'abonné urssaf.fr de la société. Mot de passe chiffré (secret-box) dans `integration_connections` (fournisseur `urssaf_dpae`, par établissement employeur), jamais réaffiché ni journalisé ; champ vide = mot de passe gardé ; bouton « Effacer ces identifiants ».
- **Essai par défaut** (indicateur 1 : l'URSSAF contrôle sans enregistrer) ; la société passe elle-même en « Réel » (indicateur 120).
- « Envoyer la DPAE » et la lecture des accusés (planificateur) utilisent les identifiants de la société du salarié ; repli sur ceux du serveur (DPAE_URSSAF_*, v0.565) si la société n'a rien saisi. Service `src/lib/services/team/dpae-login.ts` (team.manage, établissement vérifié, audit `dpae.login.save` / `dpae.login.delete` sans secret).
- Aucune migration. K-611.

## [0.577.0] — 18/12/2026 — Achats : notifications de livraison et inventaire express (lot 3 de l'audit Achats)

### Ajouté (audit Achats A-19 et A-21, carte de Jonas du 18/12 « Oui, lancer le lot 3 »)
- **Sujet de notifications « Achats »** (cloche et téléphone activés d'office, e-mail au choix) : `livraison_du_jour`, `livraison_en_retard`, `ecart_fournisseur` (rangé jusqu'ici dans « Tests et messages »), `commande_a_valider`, `commande_validee`, `commande_refusee`.
- **Livraisons** (`src/lib/services/purchasing/delivery-alerts.ts`, étape « livraisons achats » du planificateur) : à partir de 7 h (Paris), une notification par établissement pour les commandes envoyées ou confirmées attendues aujourd'hui, puis le lendemain (jusqu'à 3 jours) pour celles pas reçues ; une seule fois par commande (`purchase_orders.delivery_due_alert_at`, `delivery_late_alert_at`, réservées avant l'envoi). Jamais pour une démonstration. Aucun rappel de commande (Jonas, 15/12).
- **Validations** : demande de validation → personnes qui peuvent valider dans l'établissement ; validation ou refus (avec le motif) → la personne qui a passé la commande.
- **Inventaire express de la semaine** (`/stocks/inventaires/express`, A-21) : les 20 produits les plus lourds (valeur du stock attendu, sinon valeur achetée), comptés puis comparés au stock attendu, écarts en quantité et en euros (« Donnée manquante » si non chiffrable). Table `express_counts`, lignes figées, audit `express_count.create`. Pas un inventaire validé : stock, valorisation et coût matière inchangés. Ligne « Inventaire express » dans « À faire maintenant » de l'accueil Achats tant qu'il n'est pas fait (après une première commande), bouton sur la page Inventaires.
- **Mes notifications** : chaque appareil indique un refus d'envoi plus récent que le dernier envoi réussi, ou une clé Firebase / Apple absente du serveur.
- Vérifié : les notifications HACCP en retard (H-13) et oubli de pointage (R-19) passent déjà par le téléphone (sujets « Hygiène » et « Planning »).
- Migration 0258_achats_livraisons_inventaire_express. K-598.
## [0.576.0] — 18/12/2026 — Vitesse lot 3 : sauvegardes rapides, photos d'étiquettes plafonnées

### Amélioré (test de charge 20 restaurants × 20 salariés, base d'un an ; Jonas, carte « Les 4 lots, un par un »)
- Sauvegarde (`deploy/backup.sh`) : `pg_dump -Fc --compress=zstd:3` au lieu de gzip 6. Mesuré sur une base de 3,9 Go : 40 s au lieu de 4 min 26 d'un cœur plein, 0,8 Go au lieu de 2,4 Go (gzip recompressait pour rien les photos JPEG, pendant le service quand une mise en ligne tombe en journée). Repli automatique sur gzip 1 si le pg_dump du conteneur ne connaît pas zstd. Restauration inchangée (pg_restore du même conteneur). Copie hors serveur non modifiée.
- Photos d'étiquettes (traçabilité) : 1,5 Mo au plus côté serveur au lieu de 5 Mo (`MAX_PHOTO_BYTES`, `haccp-trace.ts`) ; l'application les réduit déjà à 1 200 px (130 à 450 Ko). Une photo non réduite pesait 10 fois plus pendant ses 6 mois de conservation. Test dans `tests/integration/haccp-trace.test.ts`. ADR-324. Sans migration.
## [0.575.0] — 18/12/2026 — Instagram retrouvé seul après la liaison

### Corrigé (Jonas, 18/12 : page « Profil » Instagram vide)
- Quand le compte Instagram professionnel est rattaché à la page Facebook **après** la liaison Meta, ALTAIR le retrouve seul (nouvelle recherche au plus toutes les 5 minutes, à l'affichage du Profil ou à la publication), sans « Relier de nouveau ». Audit `social.meta_instagram_found`.
- La page Instagram › Profil n'est plus blanche quand aucun compte Instagram n'est rattaché : elle explique où le rattacher dans Facebook.

## [0.574.0] — 18/12/2026 — Finance : importer un relevé depuis la Trésorerie

### Ajouté (Jonas, 15/12 et 18/12 : « si j'ai pas accès Pennylane avoir l'option importer les relevés bancaires »)
- **Finance › Trésorerie** : pour un établissement sans Pennylane connecté, bouton « Importer un relevé » à côté de « Connecter Pennylane » (vers `/banque/import`, réservé à `bank.manage`). Le solde se calcule alors sur les relevés importés, comme avant. Avec Pennylane connecté, le bouton n'apparaît pas.
- Aucune migration.

## [0.573.2] — 18/12/2026 — Correctif : groupes du Club « à valider » et scanner de carte de fidélité

### Corrigé (signalé par Jonas le 18/12)
- **Marketing › Groupes** : une fiche validée (« OK ») sur le site du Club restait comptée « à valider sous 48 h » dans ALTAIR. L'indicateur n'était pas suivi d'une lecture à l'autre : sans autre changement, la nouvelle lecture ne le mettait pas à jour. Il suit maintenant toujours la dernière lecture (sans ligne d'historique). Les fiches déjà en base se corrigent à la lecture suivante (15 minutes).
- **Fidélité › Scanner une carte** (avancé du lot 4 Marketing, MK-09 ; Jonas, 18/12 : « je suis sur l'application MARKETING mais j'ai pas pour scanner ») : bouton « Scanner une carte » dans « Tamponner une carte » (Clients › Fidélité), qui lit le QR de la carte du client avec l'appareil photo du téléphone ou de la tablette et remplit son numéro. Le lecteur de QR des tablettes passe dans `src/components/scan/qr-scanner.tsx`. L'application MARKETING permet aussi les pages `/carte` (carte du client ouverte au comptoir).
- Aucune migration.

## [0.573.1] — 18/12/2026 — Mes notifications : enregistrement visible

### Corrigé (retour de Jonas)
- **Réglages › Mon compte › Mes notifications** : il n'y avait pas de bouton d'enregistrement, et rien ne montrait que le choix était gardé. Chaque case est toujours enregistrée tout de suite, mais affiche maintenant « Enregistrement… » puis « Enregistré ». Une phrase sous le titre l'explique.
- **Google Wallet** : un espace ou un retour à la ligne copiés avec `GOOGLE_WALLET_ISSUER_ID` décalaient la lecture du compte de service, et le serveur ignorait Google Wallet. L'ID (et le Pass Type ID Apple) est maintenant nettoyé avant l'envoi, et le journal de déploiement dit lequel des deux secrets ne va pas.

## [0.573.0] — 18/12/2026 — Onglets de l'application plus rapides

### Amélioré (Jonas, 18/12 : « que tout s'ouvre plus vite, le moins de latence entre chaque ouverture d'onglet »)
- **Changement d'onglet** : l'écran « Chargement… » (logo et barre, `loading.tsx` de l'application et de l'Admin ALTAIR) est retiré. React garde un écran d'attente affiché au moins 300 ms : une page prête en 30 ms s'ouvrait donc en 330 ms. L'ancienne page reste maintenant en place jusqu'à ce que la nouvelle soit prête, et une fine barre bleue en haut de l'écran montre que le clic est pris en compte (seulement si l'ouverture dépasse 120 ms). Mesuré en local, connecté : 0,32-0,44 s par clic → 0,04-0,12 s pour la plupart des onglets.
- **Moins de travail pour le serveur** : sans écran d'attente, chaque page affichée ne déclenche plus 10 à 20 préchargements des liens du menu (chacun recalculait l'en-tête et le menu du compte).
- **Planning** : les 12 lectures de la semaine partent ensemble (avant : 4 vagues l'une après l'autre) ; les signatures de la semaine sont lues en 2 requêtes au lieu de 2 par salarié.
- **Ajouter, déplacer, supprimer un shift** : le planning n'est plus recalculé deux fois (l'action renvoie déjà la page à jour ; le rafraîchissement ajouté ensuite par le navigateur est retiré).
- **Commander et envoyer une commande** : le stock n'est plus relu une seconde fois pour les quantités proposées ; prix, quantités proposées et habitudes de commande sont lus ensemble (catalogue 140 → 100 ms).
- **Mon argent** : le taux d'impôt de l'an passé (comparaison) est gardé 10 minutes au lieu de relire toute une année à chaque ouverture ; les lectures partent ensemble (≈ 0,31 → 0,26 s en local).
- **Test de charge** (local, 3 restaurants vieillis d'un an, rush ×10, appli sur 2 cœurs comme le serveur, même charge avant/après) : p95 Planning 2,9 → 1,1 s, Commander 2,3 → 1,0 s, envoyer la commande 2,6 → 1,3 s, ajouter un shift 1,7 → 1,0 s, toutes requêtes 1,1 → 0,7 s.
- Aucune migration. K-591, ADR-324.

## [0.572.1] — 18/12/2026 — Pennylane : vos vraies données, chiffres justes

### Corrigé (premier essai avec de vraies données Pennylane, 18/12/2026 ; accord permanent)
- **Reste à payer à l'envers** : Pennylane donne le reste à payer d'une facture fournisseur en négatif. ALTAIR le prenait tel quel, la trésorerie ajoutait donc les factures à payer au lieu de les retirer (solde prévu bien au-dessus du solde en banque). Le reste prend maintenant le signe du montant (un avoir reste négatif) ; corrigé à la prochaine lecture.
- **Trésorerie** : « Fournisseurs à payer sous 30 j » et « Clients à encaisser sous 30 j » (la page Pennylane montre tout le reste à payer, sans limite de date : les deux montants ne comptent pas la même chose).
- **Page Pennylane** : « factures absentes d'ALTAIR » retiré (Pennylane est la source des factures, ce n'est pas un écart) ; la carte « Écarts avec ALTAIR » ne s'affiche que s'il y a un vrai désaccord.
- **Relecture automatique** : activée d'office dès que le jeton est enregistré (chaque jour), et pour les connexions déjà en place (migration 0257). La dernière lecture ne reste plus figée au jour du jeton.

### Ajouté
- **Chiffre d'affaires du comptable** : sans fichier de caisse, le chiffre d'affaires HT vient des comptes 70 de la balance Pennylane (`GET /trial_balance` mois par mois : 36 mois la première fois, puis les 3 derniers à chaque lecture), réparti au prorata des jours. Mon argent, Charges fixes et le bénéfice estimé l'utilisent, avec la mention « saisi par le comptable » ; ni TTC, ni détail par jour. Établissement par établissement : dans la vue « Tous », celui qui n'a pas de caisse ajoute son CA du comptable à la caisse des autres (audit Finance du 18/12) ; une vente de caisse sur la période reprend la main pour son établissement. Tests : `tests/unit/pennylane-vraies-donnees.test.ts`, `tests/integration/books-revenue.test.ts`. Limites : K-597.

## [0.572.0] — 18/12/2026 — Copie de sauvegarde sur Backblaze B2

### Changé (Jonas, 18/12 : Backblaze B2 plutôt que Cloudflare R2, qui demande un moyen de paiement)
- **Copie hors serveur (OPS-03)** : `deploy/deploy.sh` reconnaît une adresse Backblaze B2 (`https://s3.<région>.backblazeb2.com`) et règle `BACKUP_REMOTE_REGION` sur cette région (signature S3), au lieu de la laisser vide. Mêmes 4 secrets GitHub `BACKUP_R2_*` ; un autre stockage compatible S3 remet la région à vide. Cloudflare R2 inchangé.
- Côté Backblaze : bucket privé avec la règle « Keep only the last version », sinon les copies effacées après 14 jours restent stockées en versions cachées.
- Aucune migration. ADR-319 complété.

## [0.571.1] — 18/12/2026 — Carte de fidélité protégée

### Corrigé (audit Marketing MK-01)
- **Inscription par le QR** : taper l'e-mail ou le téléphone d'un client déjà connu ne montre plus jamais sa carte (avant : on recevait sa carte, ses tampons et sa récompense). Le lien de la carte part à l'adresse e-mail de la fiche, sinon le client la demande à l'équipe ; même message dans les deux cas. L'accord e-mail d'une fiche existante n'est plus modifié depuis cette page. E-mail du lien effacé du journal une fois envoyé. Sans migration.

## [0.571.0] — 18/12/2026 — Cartes de fidélité ALTAIR et Wallet

### Ajouté (liste de Jonas du 18/12, lot C)
- **Cartes de fidélité faites par ALTAIR** (`loyalty_cards`) : une carte par client et par établissement, tampons = visites du programme existant (récompense toutes les N). Inscription libre par le QR du restaurant (`/fidelite/[code]`, fiche client retrouvée par e-mail ou téléphone, sinon créée ; accord e-mail facultatif ; 5 inscriptions par connexion en 10 min ; champ piège) ; carte du client `/carte/[numéro]` avec tampons, récompense à prendre et QR.
- **Tamponner en scannant** : le personnel connecté (droit clientèle) qui ouvre la carte voit « Ajouter un tampon » et « Remettre la récompense » ; aussi par numéro dans Clients › Fidélité, et « Créer sa carte » sur la fiche client. Pas deux tampons en moins de 2 h ; pas de tampon si la visite du jour est déjà comptée par une réservation honorée.
- **Statistiques** (Clients › Fidélité) : cartes (dont ce mois-ci), actives sur 90 jours, revenues au moins 2 fois, tampons et récompenses du mois, cartes ajoutées à un Wallet.
- **Apple Wallet et Google Wallet** : `.pkpass` signé (PKCS #7, `node-forge`) et lien « Ajouter à Google Wallet » (JWT RS256), carte Google mise à jour à chaque tampon. Boutons affichés seulement quand les identifiants du porteur sont dans les secrets GitHub (`APPLE_WALLET_*`, `GOOGLE_WALLET_*`, écrits dans `.env` au déploiement).
- Migration 0256_cartes_fidelite. K-590, ADR-323.

## [0.570.0] — 18/12/2026 — Newsletter : ouvertures, clics et réservations, aux normes CNIL

### Ajouté (liste de Jonas du 18/12, lot B)
- **Résultats de chaque newsletter** : destinataires mesurés, ouvertures, clics, réservations prises après un clic dans l'e-mail (fenêtre de 30 jours), en plus des réservations des destinataires et des désabonnements ; résumé dans la liste des campagnes.
- **Accord séparé pour la mesure** (recommandation CNIL sur les pixels de suivi, délibération 2026-042 du 12/03/2026) : `customers.consent_email_tracking` (+ date), case facultative non cochée sur la réservation en ligne et sur la fiche client, seulement avec l'accord e-mail. Sans cet accord : e-mail sans pixel ni lien suivi. Avec : pixel d'ouverture (`/api/campagne/ouverture/[jeton]`) et liens suivis (`/api/campagne/lien/[jeton]/[n]`, renvoi vers le n-ième lien du message d'origine, jamais une adresse de la requête), mention en pied d'e-mail.
- **Retrait aussi simple que l'accord** : la page de désabonnement propose « Garder les e-mails, sans mesure » ; un désabonnement retire aussi la mesure ; plus rien n'est noté après un retrait, même pour d'anciens e-mails. Page Confidentialité complétée. Export clients : colonne « Mesure des ouvertures ».
- Migration 0255_mesure_newsletter. K-589, ADR-322.

## [0.569.0] — 18/12/2026 — Marketing, avis et réglages simplifiés

### Changé (liste de Jonas du 18/12)
- **Avis (Marketing › Google)** : description et détail Tripadvisor / TheFork retirés ; les 5 derniers avis par défaut, réglable 5 / 10 / 20 / 50 / 100 (`?n=`) ; « Analyse des notes » (courbe sur 12 mois) à gauche de « Répartition », comparatif des établissements en bas en vue « Tous » ; « Ce dont parlent vos clients » : positifs au-dessus des négatifs.
- **Sous-menu Google** : « Mes notes partout », « Analyse », « Visible partout », « Règles de réponses » et « Connexion Google » retirés (anciennes adresses redirigées, données gardées). Référencement : « Balisage pour Google » et « Fiche à copier » retirés.
- **Réponses aux avis** : publication automatique 1 h après l'arrivée de l'avis chez Google (`AUTO_REPLY_DELAY_MINUTES`, un délai réglé plus long reste appliqué) ; chaque réponse reçoit une phrase personnalisée selon l'avis (`src/lib/reputation/personal-touch.ts` : thèmes cités, compliment ou reproche passage par passage, tournure stable par avis, sans IA payante), glissée après la première phrase du texte du porteur ou à la place du nouveau marqueur `{perso}`. Page déplacée dans Réglages › Modules › Réponses aux avis.
- **Réglages › Connexions** (`/administration/connexions`) : Google (fiche, avis), Facebook et Instagram (et publications automatiques), Pennylane si la Finance est ouverte. Onglets « Connexion » d'Instagram et de Facebook retirés ; retours OAuth Google et Meta sur cette page.
- **Réseaux sociaux** : statistiques Instagram et Facebook réunies sur `/reseaux-sociaux/statistiques` (total des deux puis détail par réseau).
- **Notifications** : « Mes notifications » rangées dans Mon compte (onglet), entrée « Notifications » retirée du menu Réglages ; « Historique des envois » et « Modèles » retirés, les modèles déjà enregistrés ne sont plus utilisés (texte par défaut).
- **Clients** : « Nouveau client » retiré (fiches créées à chaque réservation).
- Code mort retiré (actions des pages retirées, statistiques d'envoi). Migration 0254_reponses_avis_une_heure (délais de réponse automatique sous 1 h portés à 1 h). K-588, ADR-321.
## [0.568.0] — 18/12/2026 — Finance : charges fixes et résultat du mois

### Ajouté (Jonas, 18/12 : « mettre mon bail, charges, électricité, eau, gaz… pour avoir les charges fixes et le résultat chaque mois, au plus simple »)
- **Finance › Charges fixes** (`/finance/charges-fixes`) : le mois en trois chiffres (CA HT de caisse, charges, résultat estimé), le CA jour par jour, puis les charges fixes poste par poste (loyer et charges locatives, énergie, assurance, télécoms et logiciels, honoraires, banque, entretien, impôts et taxes, autres).
- Pennylane d'abord : les factures rangées par poste (Loyers, Énergie, Eau…, rangement automatique existant) apparaissent seules avec leur fournisseur, badge « Pennylane ». Lien « Relier Pennylane » si rien n'est relié.
- Saisie de secours en quatre champs : quoi (bail, charges locatives, électricité, gaz, eau, assurance…), montant HT, fréquence (mois, trimestre, an), à partir du ; précision facultative. Elle devient une charge récurrente du bon poste avec son taux de TVA habituel, remplacée par Pennylane sur les jours couverts (jamais en double). Retrait tracé dans l'audit.
- Service `fixedChargesOfMonth` (lecture seule, `finance.view`, établissements vérifiés), fonctions pures `src/lib/finance/fixed-charges.ts`.
- Aucune migration. K-587.

## [0.567.0] — 18/12/2026 — Audit ChatGPT : les derniers points

### Corrigé (points gardés pour plus tard dans K-583, lancés à la demande de Jonas)
- **Changement d'heure (PEO-18)** : des heures réelles validées comptent le temps réellement écoulé ; un shift de nuit fin mars dure une heure de moins, fin octobre une heure de plus.
- **Tout le HACCP (OPS-07)** : vue « Tous les établissements » : pour chaque registre, l'état le plus grave parmi les sites avec le site en cause, sites non évalués nommés, heure du calcul ; le nom du site reste visible au téléphone.
- **Mercuriale en photo ou PDF (OPS-18)** : une ligne à plusieurs prix (kilo et colis) est signalée ; choix de la colonne lue et case « j'ai vérifié » obligatoire avant d'appliquer.
- **Pennylane (OPS-20)** : chaque création de facture (client ou fournisseur) est notée avant l'envoi ; si l'envoi est coupé après la création chez Pennylane, le même envoi est refusé 24 h (« peut-être déjà chez Pennylane, synchronisation en attente ») au lieu de partir en double ; miroir, journal et fin de tentative enregistrés ensemble.
- **Serveur** : images de base (Node, PostgreSQL, Caddy) épinglées par leur empreinte ; Dependabot propose chaque mois la nouvelle empreinte.
- Aucune migration. K-586.

## [0.566.0] — 18/12/2026 — Site vitrine : affichage plus rapide sur téléphone et ordinateur

### Corrigé (Jonas, 18/12 : « le site vitrine prend du temps à s'afficher sur mobile et sur le web »)
- Accueil : l'introduction animée (voile marine + logo, 1,7 s) est retirée. Elle recouvrait la page à chaque visite, même quand tout était déjà chargé.
- Les blocs qui « apparaissent » au défilement ne sont plus masqués en attendant le script : la page s'affiche entière dès la réception du HTML ; seul ce qui est plus bas que l'écran apparaît en glissant (classe `site-js` posée par `SiteMotion`, plus par un script en ligne ; le filet de 4 s de WEB-08 devient inutile et part avec lui).
- Téléphones et tablettes (écran < 1024 px ou sans survol) : grand flou d'arrière-plan figé et réduit, verre dépoli remplacé par un fond simple, reflets du texte et étoiles figés. Même dessin, environ 3 fois moins de travail du processeur pendant la visite.
- La capture d'écran du haut de l'accueil n'est plus chargée en priorité haute (elle passait avant la feuille de style sur un téléphone, où elle est sous l'écran).
- Mesures (Lighthouse, téléphone simulé en 4G lente, processeur ×4, 3 passages) : indice de vitesse 3,3-3,4 s → 2,4-2,6 s ; plus rien ne cache la page après son premier affichage (avant : +1,2 s de voile). Ordinateur : la page était déjà prête en ~0,2 s, l'introduction ajoutait 1,7 s.
- Aucune migration. K-585.

## [0.565.0] — 18/12/2026 — DPAE : identifiants URSSAF par les secrets GitHub

### Corrigé
- **DPAE** : les identifiants de l'abonné urssaf.fr n'arrivaient pas jusqu'à l'application (absents du fichier de lancement), le bouton « Envoyer la DPAE » ne pouvait donc jamais s'activer. Ils passent maintenant par 4 secrets GitHub (DPAE_URSSAF_SIRET, _NOM, _PRENOM, _MOTDEPASSE), gardés en base64 sur le serveur ; mode essai par défaut, envoi réel seulement si le secret DPAE_URSSAF_MODE vaut « reel ».
- Aucune migration. K-584.

## [0.564.0] — 18/12/2026 — Audit ChatGPT : la deuxième vague de corrections

### Corrigé (points restés ouverts après la v0.563)
- **RGPD (JUR-11)** : délai légal d'un mois calculé pour chaque demande (art. 12.3), colonne « Délai légal » et badge « Dépassé ». **JUR-09** : allergies d'un client enregistrées seulement avec son accord explicite (case à cocher, tracée).
- **Planning et paie (PEO-02, PEO-09, PEO-10, PEO-16, PEO-20, PEO-21, JUR-04)** : « Valider tel que prévu » n'écrase plus les journées déjà pointées ; journée en partie validée marquée comme telle ; repos hebdomadaire de 35 h d'affilée contrôlé ; colonne « Repos équivalent à créditer » dans l'export de paie ; banque d'heures répartie entre établissements sans double compte ; note légale sur la bande d'heures ; planning automatique appliqué sous verrou (deux clics simultanés ne doublent rien).
- **Salariés (PEO-14)** : Mon planning › Moi : « Demander une correction » de sa fiche, transmise aux responsables.
- **HACCP (OPS-05)** : une formation hygiène déclarée sans attestation est signalée « attestation à joindre ».
- **Achats (OPS-14, OPS-21)** : un avis de paiement fournisseur ne s'appuie que sur un virement dont le libellé cite le numéro de facture ; import d'un paquet fournisseurs : fournisseur reconnu d'abord par son SIRET.
- **Assistant (IA-02, IA-03)** : budget réservé avant chaque question (plus de dépassement par questions simultanées) ; le stock donné est marqué « théorique ».
- **Sécurité (SEC-08, SEC-10, SEC-11, SEC-12, SEC-14)** : un téléphone passé à une autre société quitte l'ancienne ; garde base de données plus stricte (politique modifiée, fonction changée, contrôle refait après un échec) ; images déployées par leur empreinte exacte ; un nouveau choix de page Facebook ne coupe plus la page en service (choix réservé à la personne, valable une heure) ; sauvegardes signées (HMAC) et vérifiées avant déchiffrement.
- **Site (WEB-04, WEB-09)** : comparateur et calculatrice : prix de référence du concurrent principal, HT/TTC précisé.
- **Accueil (TECH-02)** : au-delà de 6 établissements, « 6 établissements sur N lus ici ».
- Aucune migration. K-583.

## [0.563.0] — 18/12/2026 — Audit ChatGPT (82 constats) : les vrais corrigés

### Corrigé (second audit externe de la v0.545, 82 constats vérifiés un par un sur la v0.562)
- **Achats › Réception (OPS-01, OPS-02, OPS-19)** : contrôle visuel (emballages, étiquettes : conforme / non conforme / non vérifié) versé au registre HACCP avec les températures, à l'heure réelle de la réception ; un problème d'écriture HACCP est signalé au lieu d'être ignoré ; action corrective « à compléter selon le PMS ».
- **OPS-08** : un produit à DDM (date de durabilité minimale) n'est plus refusé comme « périmé » ; **OPS-12** : une réception dans une période de stock clôturée est refusée ; **OPS-17** : « conforme » exige un bon de livraison lu et vérifié ; **OPS-15** : un envoi groupé interrompu se relance sans renvoyer les bons déjà partis ; **OPS-09** : un article retiré du panier sur un appareil ne revient plus par la synchronisation.
- **Pointeuse (PEO-01)** : file hors réseau envoyée par lots de 200, rien n'est retiré avant l'accusé du serveur, refus affichés ; **PEO-04** : photos et signatures de pointage effacées chaque nuit après 31 jours (comme annoncé).
- **Planning (JUR-13, JUR-14, PEO-06)** : durées maximales HCR par métier (cuisinier 11 h, veilleur de nuit 12 h, administratif hors site 10 h, autres 11 h 30) ; travailleur de nuit contrôlé à 44 h en moyenne sur 12 semaines ; pause de 20 min signalée dès 6 h atteintes. **PEO-22** : mutation entre deux établissements du même compte uniquement le jour même (elle prend effet tout de suite). **PEO-15** : fin de mois, un contrôle en échec n'affiche plus « Le mois est prêt ».
- **Sécurité (SEC-01, SEC-02, SEC-06, SEC-13)** : Mon planning hors ligne ne garde plus que la page du planning (plus Moi, Documents, Absences) et l'ancienne copie est effacée ; une session d'assistance reste liée à la société ouverte ; texte des documents confidentiels corrigé ; téléchargement des pièces Pennylane arrêté à la taille maximale.
- **Pennylane (OPS-11)** : la lecture en temps réel n'écrase plus le résultat de la synchronisation, n'avance son repère qu'après une lecture réussie et rattrape tout quand le repère a expiré.
- **HACCP (OPS-04, OPS-06)** : une liste qui exige une photo n'est plus mise en file hors réseau (elle aurait été refusée) ; un PMS validé avec des manques s'affiche « Validé, N points à compléter ».
- **Site (WEB-01, WEB-03, WEB-05, WEB-06, WEB-08)** : Finance listée parmi les modules ouverts ; montant « 19,90 » collé lu 19 € ; onglets de l'explorateur au clavier (flèches) ; zoom rendu dans les applications des stores ; filet si le code de la page ne démarre pas.
- **Juridique (JUR-10, JUR-12, IA-01)** : confidentialité (écritures Pennylane demandées par le restaurant), contrat de sous-traitance (violation signalée dans les meilleurs délais, au plus tard 48 h ; assistant d'IA avec la clé du restaurant).
- Aucune migration. K-582.

## [0.562.0] — 18/12/2026 — Audit 60 métiers : la mise en place calculée

### Ajouté (audit « 60 métiers et 25 concurrents », A-45, fonction 9 des concurrents)
- **A-45** : Fiches techniques › « Mise en place » : le chef saisit les couverts prévus par plat ; ALTAIR calcule les préparations de base à faire et les produits à sortir (sous-recettes déroulées quand leur rendement est connu, pertes de préparation comprises). Liste imprimable et cochable sur tablette.
- Aucune migration, aucune écriture (calcul à la demande). K-581.

## [0.561.0] — 18/12/2026 — Audit 60 métiers : allergènes, chaque restaurant ses plats

### Corrigé (audit « 60 métiers et 25 concurrents », A-20)
- **A-20** : Menus › Matrice des allergènes : « Plats servis à <établissement> » : décochez les plats qu'un restaurant ne sert pas, ils disparaissent de sa page publique (QR en salle). Un nouveau plat apparaît par défaut, pour ne jamais être oublié.
- La page publique se met à jour dès qu'une fiche technique ou un produit change (plus d'attente de 60 secondes).
- Migration 0253_allergenes_par_etablissement (colonne `hidden_recipe_ids`). K-580.

## [0.560.0] — 18/12/2026 — Audit 60 métiers : la photo de pointage tirée au sort par le serveur

### Corrigé (audit « 60 métiers et 25 concurrents », A-28)
- **A-28** : en mode « Au hasard », c'est le serveur qui tire au sort la photo (environ 1 pointage sur 5), plus la tablette. Le tirage est figé jusqu'au pointage suivant : redemander ne change rien. Une photo tirée mais absente (caméra en panne, tablette modifiée) n'empêche pas de pointer mais s'écrit dans le journal (« clock.photo_missing »). Hors ligne, la tablette tire elle-même comme avant.
- Aucune migration. K-579.

## [0.559.0] — 18/12/2026 — Audit 60 métiers : le salarié déclare ses disponibilités

### Ajouté (audit « 60 métiers et 25 concurrents », A-15 ; Jonas, 18/12 : « Lance tout les lots… »)
- **A-15** : dans « Mon espace » (onglet Moi), « Mes disponibilités » : le salarié dit lui-même, jour par jour, s'il est disponible, disponible sur un créneau ou indisponible. Son responsable les voit sur la fiche (mêmes données qu'avant).
- Planning : un rappel orange s'affiche quand un shift tombe sur un jour déclaré indisponible ou déborde du créneau. Jamais bloquant (règle du porteur : il planifie librement).
- Aucune migration (table `employee_availabilities` existante). K-578.

## [0.558.0] — 18/12/2026 — Audit 60 métiers : pièces d'identité et de santé chiffrées

### Corrigé (audit « 60 métiers et 25 concurrents », A-06 ; Jonas, 18/12 : « Lance tout les lots… »)
- **A-06** : pièces d'identité, titres de séjour et documents de santé des salariés sont chiffrés dans la base (AES-256-GCM, clé du serveur), comme le NIR et l'IBAN ; ils se relisent en clair au téléchargement, dans le dossier du contrôleur et dans « Mes données ». Les pièces d'avant sont chiffrées par paquets de 50 à chaque passage du planificateur.
- Aucune migration. K-577.

## [0.557.0] — 18/12/2026 — Audit 60 métiers : le nom de la personne sur la tablette HACCP

### Corrigé (audit « 60 métiers et 25 concurrents », A-08 ; Jonas, 18/12 : « Lance tout les lots… valide ce qui est recommandé »)
- **A-08** : sur la tablette HACCP, un bandeau « Qui enregistre ? » montre les prénoms de l'établissement (prévus aujourd'hui en premier). Un appui suffit, sans code : les relevés, nettoyages, réceptions et refroidissements sont signés « Prénom N. · Tablette HACCP <appareil> » pendant 30 minutes, prolongées à chaque page. Sans choix, la tablette signe comme avant. La tablette s'ouvre toujours directement (règle du porteur).
- Aucune migration (colonnes de la personne déjà présentes sur l'appareil). K-576.

## [0.556.0] — 18/12/2026 — Audit 60 métiers, lot 8 : finitions

### Corrigé (audit « 60 métiers et 25 concurrents », lot 8 ; Jonas, 18/12 : « Lance tout les lots… »)
- **A-11** : le document unique (DUERP) s'ouvre dans RH › Contrôle › DUERP (Conformité reste masquée) : obligatoire dès le premier salarié.
- **A-18** : le titre, le texte et les boutons du haut de l'accueil du site s'affichent tout de suite, sans attendre le script.
- **A-33** : « Sirop de rose », « Poivre rose », « Eau de rose » ne sont plus classés en vin (TVA proposée 5,5 %) ; les rosés de Provence, Tavel et Bandol restent à 20 %.
- **A-34** : une commande en retard de plus de 14 jours dit quoi faire : la réceptionner si elle est arrivée, sinon l'annuler.
- **A-36** : commentaire de la DPAE à jour (l'envoi réel existe, verrouillé).
- **A-37** : un code UPC-E lu par la caméra est développé en UPC-A avant le contrôle de la clé.
- **A-41** : les identifiants de l'ancien envoi WhatsApp par Meta (jeton chiffré compris) sont effacés ; le numéro du bouton WhatsApp reste. Migration 0252.
- Migration 0252. K-575.

## [0.555.0] — 18/12/2026 — Audit 60 métiers, lot 5 : Finance

### Corrigé (audit « 60 métiers et 25 concurrents », lot 5 ; Jonas, 18/12 : « Lance tout les lots… »)
- **A-21** : « Déposer une facture » accepte une facture à deux taux de TVA (« Facture à deux taux de TVA » : part TTC au second taux) ; Pennylane reçoit une ligne par taux, HT et TVA au centime.
- Reste pour le porteur : A-09 (essai réel de chaque écriture avec l'expert-comptable). Reste à faire : A-22 (écran « Facturation électronique : êtes-vous prêt ? »), A-26 (CA de la balance Pennylane en secours).
- Aucune migration. K-574.

## [0.554.0] — 18/12/2026 — Audit 60 métiers, lot 4 : RH légal

### Corrigé (audit « 60 métiers et 25 concurrents », lot 4 ; Jonas, 18/12 : « Lance tout les lots… »)
- **A-13** : planning d'un salarié à temps partiel (contrat de moins de 35 h) : alerte si la journée a plus d'une coupure ou une coupure de plus de 2 h (C. trav. L3123-30, à défaut d'accord), avec la bulle « ? ». Alerte seulement, jamais de blocage.
- **A-14** : « Photo à chaque pointage » demande un motif écrit (10 caractères au moins), gardé au journal ; « Au hasard » reste le réglage par défaut.
- Non repris : A-12 (entretiens professionnels masqués par choix du porteur), A-31 (les 2 jours de repos HCR, déjà contrôlés, couvrent les 35 h), A-32 (payer le SMIC plein à un mineur reste permis).
- Aucune migration. K-573.

## [0.553.0] — 18/12/2026 — Audit 60 métiers, lot 3 : HACCP prêt pour l'inspecteur

### Corrigé (audit « 60 métiers et 25 concurrents », lot 3 ; Jonas, 18/12 : « Lance tout les lots… »)
- **A-10** : la tablette HACCP partagée ne peut plus ouvrir les attestations de formation ni les signatures des salariés, même par leur adresse directe (refus 403) ; la liste « formé / signé » reste visible.
- **A-17** : boutons de la page Sondes à 44 px de haut et texte lisible, comme le reste du HACCP.
- **A-38** : nouvelle durée de conservation « Photos HACCP (réception, nettoyage) » : 3 ans, préavis de 30 jours comme les autres ; le relevé reste. Migration 0251.
- **A-07** : déjà couvert depuis la v0.546 (HACCP-05 : poisson et viande hachée d'une commande demandent leur propre température, 2 °C).
- Migration 0251. K-572.

## [0.552.0] — 18/12/2026 — Audit 60 métiers, lot 2 : arrivée de 20 restaurants

### Corrigé (audit « 60 métiers et 25 concurrents », lot 2 ; Jonas, 18/12 : « Lance tout les lots… tu met direct tout en ligne »)
- **A-03** (partiel) : un restaurant inscrit depuis moins de 7 jours peut envoyer 20 e-mails par heure et 60 par jour par la boîte ALTAIR (au lieu de 5 et 10) : une équipe de 20 reçoit ses invitations le premier jour. La limite de 450 par jour pour toute la plateforme (Gmail) reste : un service d'envoi depuis altair.paris demande un compte que seul le porteur peut ouvrir.
- **A-23** : l'inscription ne montre plus que les champs obligatoires ; les informations facultatives de la société, le code APE et la convention collective sont repliées (toujours remplies par le SIRET).
- **A-27** : la page Assistance explique pourquoi les stores affichent l'éditeur « KLENCIO » (compte développeur d'AJM).
- Aucune migration. K-571.

## [0.551.0] — 18/12/2026 — Audit 60 métiers, lot 1 : exploitation

### Corrigé (audit « 60 métiers et 25 concurrents » du 17/12/2026, lot 1 ; Jonas, 18/12 : « commence »)
- **A-04** : le site public ne donne plus le nombre d'erreurs ni la durée de blocage à la connexion (SECURITY.md §1 : seuils non publiés) ; un test refuse tout chiffre dans ce paragraphe.
- **A-39** : 11 actions GitHub mises à jour, toujours épinglées par empreinte (reprise de la PR Dependabot #538).
- A-05 et A-40 étaient déjà en ligne avec la v0.550. A-02 (copie hors serveur) attend le stockage et les 4 secrets à poser par Jonas.
- Aucune migration. K-570.

## [0.550.0] — 17/12/2026 — Audit complet, lot 7 : finitions

### Corrigé (audit complet du 17/12/2026, lot 7 ; Jonas, 17/12 : « Je veux que tu met tout les lots aujourd'hui »)
- **IA-01** : la lecture des bons de livraison et la suggestion d'actualités Google n'imposent plus l'outil (`tool_choice` libre) : `claude-opus-5-5` refusait la demande (400).
- **IA-02** : si l'IA échoue (clé refusée, refus, réseau), la lecture locale du bon prend le relais au lieu de tout faire ressaisir.
- **A11Y-01** : contour visible au clavier sur les listes « Restaurant » et « Établissement » et sur les quantités et prix de la commande.
- **A11Y-02** : lien « Aller au contenu », premier arrêt du clavier dans l'application.
- **A11Y-04** : la zone de réponse à un avis a un nom pour les lecteurs d'écran.
- **TXT-03**, **TXT-04**, **TXT-06**, **TXT-08** : titre d'onglet en français, « Fiches techniques » partout (« Fiches » dans la barre du bas), « Clients », « Notifications » pour le réglage des notifications ; la borne garde « Pointer » dans la barre du bas d'un compte de cuisine (plus clair au doigt).
- **SITE-07** (carte de Jonas, 17/12) : 12 caractères minimum pour tout nouveau mot de passe, au lieu de 6 ; les comptes existants ne changent pas. ADR-320.
- Aucune migration. K-569.

## [0.549.0] — 17/12/2026 — Audit complet, lot 6 : exploitation

### Corrigé (audit complet du 17/12/2026, lot 6 ; Jonas, 17/12 : « Je veux que tu met tout les lots aujourd'hui »)
- **OPS-02**, **OPS-08** : la relance automatique (`watchdog.sh`) trouve le Docker sans droits root sous cron et lit la santé dans le conteneur ; elle voyait jusqu'ici un conteneur absent.
- **OPS-09** : un retour arrière remet aussi l'image des outils (migrations).
- **OPS-05** : les filtres « jour de Paris » du HACCP comparent la date aux bornes du jour (`src/lib/db/paris-day.ts`) et gardent l'index ; même résultat, sans relire tout l'historique.
- **OPS-07** : les copies des e-mails envoyés sont effacées après 12 mois (nouvelle règle « E-mails envoyés par ALTAIR », préavis de 30 jours comme les autres) ; index partiel de la file d'envoi. Migration 0250.
- **OPS-06** : mémoire par copie du serveur portée à 700 Mo (recommandation du test de charge).
- **OPS-01**, **OPS-04**, **OPS-12** : règles écrites dans le RUNBOOK (heures de mise en ligne, migrations compatibles avec la version précédente, sonde extérieure).
- **APP-06** à **APP-12** : 2e essai de compilation Android si Maven refuse, jeton de notification mal formé retiré, cache de Mon planning limité, écran gardé allumé sur la borne et les tablettes, textes des stores en français, README mobile sans contradiction, secrets Canva retirés de la CI et du serveur.
- **OPS-03** (choix de Jonas, 17/12) : copie chiffrée de la base hors du serveur chaque nuit, vers Cloudflare R2, réglée par 4 secrets GitHub `BACKUP_R2_*` ; 14 jours gardés là-bas.
- Migration 0250. K-568.

## [0.548.0] — 17/12/2026 — Audit complet, lot 5 : Marketing et site

### Corrigé (audit complet du 17/12/2026, lot 5 ; Jonas, 17/12 : « Je veux que tu met tout les lots aujourd'hui »)
- **MKT-03** : une publication Instagram ou Facebook part d'une photo (Mes fichiers, Mes photos) ; plus aucun lien vers le Studio (choix de Jonas, 17/12).
- **MKT-13** : la page de réservation donne le lien vers vos droits et la durée de conservation ; la page Confidentialité précise la durée des fiches clients.
- **MKT-17** : la connexion Facebook et Instagram dit qu'elle attend l'accord de Meta ; plus de « jeton de page ».
- **MKT-01**, **MKT-18** à **MKT-21** : registres des intégrations à jour (accès Google accordé le 10/12, menu de la fiche retiré), mots de fonctions retirées enlevés, anciens liens des Nouveautés retirés.
- **MKT-22** : sur-titres « Marketing · … » partout, boutons de rangement à 44 px au doigt.
- **SITE-01** à **SITE-06** : captures du module Marketing refaites (sans Ma carte ni Affichage), FAQ, données structurées et phrases du site à jour, « Bientôt » corrigé, une seule liste d'applications.
- **SITE-08** à **SITE-14**, **SITE-16** : cookies et données clients dans Confidentialité, formulaire d'inscription, lien vers le contrat de sous-traitance, plan du site, test SEO.
- Aucune migration. K-567.

## [0.547.0] — 17/12/2026 — Audit complet, lot 4 : Finance et Pennylane

### Corrigé (audit complet du 17/12/2026, lot 4 ; Jonas, 17/12 : « Je veux que tu met tout les lots aujourd'hui »)
- **FIN-02** : sans fichier de caisse, Mon argent renvoie vers le chiffre d'affaires saisi par le comptable (Chiffres du comptable).
- **FIN-03** : une lecture Pennylane manuelle de plus de 40 s continue en arrière-plan (plus d'erreur technique) ; jamais deux lectures en même temps pour un établissement.
- **FIN-04** : une liste de plus de 5 000 pièces ne force plus une relecture complète à chaque fois.
- **FIN-07** : « Plat chaud », « Jus de viande », « Café gourmand », « Le bar à huîtres » restent en nourriture.
- **FIN-08** : pas d'impôt estimé sur une tranche en perte (avec la mention).
- **FIN-09** : la formule du bénéfice après impôt suit les réglages d'impôt de la société.
- **FIN-10**, **FIN-22** : « Perte de … avant impôt » ; « autant qu'en 2025 » quand l'écart est nul.
- **FIN-11** : « Coût nourriture », « Coût boissons », « Coût du personnel », « Coûts principaux » au lieu de l'anglais.
- **FIN-12** : TVA estimée : les factures Pennylane sans TVA lue sont signalées (jamais comptées 0 en silence).
- **FIN-13** : boutons affichés selon les droits de la personne (droits ajoutés ou retirés compris), plus seulement selon le rôle.
- **FIN-14** : fichier de caisse ou relevé de plus de 5 Mo refusé clairement dans le navigateur ; envois jusqu'à 6 Mo acceptés par le serveur.
- **FIN-15** : « Ventes détaillées » trop volumineuses : filtres gardés, raccourcis « 7 derniers jours » et « un établissement ».
- **FIN-16** : météo et hôtels de Paris affichés seulement pour des restaurants d'Île-de-France.
- **FIN-17**, **FIN-21** : entrée de Finance et noms des fournisseurs en une requête.
- **FIN-18** : surtitres harmonisés, « fichier de caisse simple » au lieu de « v1 ».
- **FIN-20** : un montant illisible de la balance comptable n'est plus lu comme 0.
- Aucune migration. K-566.

## [0.546.0] — 17/12/2026 — Audit complet, lot 3 : HACCP sans fausses alertes

### Corrigé (audit complet du 17/12/2026, lot 3 ; carte de Jonas : « Les 7 lots, un par un »)
- **HACCP-01** : fermetures exceptionnelles (congés, travaux) dans Réglages › Heures : pas d'alerte ni de case rouge ces jours-là (92 jours au plus par période, sans chevauchement).
- **HACCP-02** : chaque jour rouvert (« Ouvert aujourd'hui ») est gardé, pas seulement le dernier.
- **HACCP-03** : un nettoyage « après chaque service » est attendu le midi puis le soir (soir seulement si un service du soir est planifié).
- **HACCP-04** : la DLC d'une livraison est jugée au jour de la livraison, pas au jour de la saisie.
- **HACCP-05** : viande hachée et poisson d'une commande reliée : contrôle complémentaire obligatoire (2 °C au plus).
- **HACCP-06** : dossier PDF : lignes de toutes les livraisons lues en une requête.
- **HACCP-07** : dossier PDF : relevés conformes des sondes résumés par jour (écarts toujours détaillés).
- **HACCP-08** : nettoyage gardé sur l'appareil si l'envoi échoue (Wi-Fi sans Internet), envoyé ensuite sans doublon.
- **HACCP-09** : refroidissement mesuré sans réseau : point ou fin gardés avec l'heure de l'appareil (72 h au plus, jamais avant le départ ni dans le futur), marqués « saisi hors ligne », jamais comptés deux fois.
- **HACCP-10** : page publique des allergènes gardée 60 s par société ; lignes de fiches regroupées en une passe.
- **HACCP-11** : la tablette HACCP partagée n'ouvre plus les attestations de formation, les signatures ni le dossier PDF ; l'équipe y signe toujours les règles d'hygiène.
- **HACCP-13** : photos de réception et de listes de contrôle réduites dans le navigateur (~300 Ko).
- **HACCP-14** : délai de refroidissement jugé à la seconde ; le PMS dit « en moins de 2 h ».
- **HACCP-15** : un refroidissement passé sous la cible dans le délai affiche « Mesure de fin à prendre » et non « hors délai ».
- **HACCP-16** : code mort des compteurs de la tablette retiré.
- **HACCP-19** : dossier : « Nombre » sans les annulés (dits à part) ; registre des actions correctives jamais tronqué en silence.
- **VIS-06** : historiques HACCP et des températures par pages de 100.
- Migration 0249_haccp_fermetures (jours ouverts, fermetures, identifiant d'appareil des points de refroidissement). ADR-318, K-565.

## [0.545.0] — 17/12/2026 — Audit complet, lot 2 : paie juste

### Corrigé (audit complet du 17/12/2026, lot 2 ; carte de Jonas : « Les 7 lots, un par un »)
- **RH-01** : le repos compensateur ne crédite que les heures au-delà de 35 h ou de la durée du contrat si elle est plus longue (un 39 h qui fait 40 h acquiert 1 h majorée, plus 5 h) : `overtimeRestMinutes(worked, contractWeek)`.
- **RH-02** : avec « heures sup converties en repos », ces heures sortent des colonnes payées de la paie du mois et de l'export (colonne « Heures sup converties en repos (non payées) ») ; nouvelle variable de fin de mois « Sup. converties en repos ».
- **RH-03** : la bande d'heures compte les absences rémunérées à 7 h par jour ouvré, 35 h au plus par semaine, dimanche exclu (`paidAbsenceTenths`).
- **RH-04** : les absences de la paie sont lues au mois civil (et non aux semaines entamées) ; la fin de mois affiche leurs dates (« Maladie 1 j (le 12/11) »).
- **RH-05** : un service de nuit (22 h → 6 h) ou une arrivée avant 5 h reste sur une seule journée : le pointage rejoint la période ouverte de la veille (moins de 16 h) (`resolvePunchDay`).
- **RH-06** : hors ligne, la borne garde la signature avec le pointage ; anti-doublon sur salarié + type à 2 minutes près.
- **RH-07** : décision de Jonas (carte du 17/12) : photo au hasard, une fois sur cinq, par défaut (ADR-317).
- **RH-08** : le pointage par QR code et par téléphone exige aussi une signature.
- **RH-13** : les alertes du planning (48 h, amplitude, chevauchement) comptent les shifts de la semaine dans les autres restaurants.
- **RH-14** : signatures du planning chargées en deux requêtes au lieu d'une par salarié et par semaine.
- **RH-15** : « heures réalisées » suivent la même règle partout (planning, bande d'heures, paie : validé, sinon pointé, sinon prévu).
- **RH-16** : une arrivée pointée sans départ est signalée en rouge avant l'envoi (fin de mois et Paie du mois, lien vers l'émargement).
- **FIN-06** : une seule masse salariale : Masse salariale compte la provision de congés payés de 10 % et les repas par leurs seules cotisations patronales, comme Mon argent et Bénéfice (test qui compare les deux moteurs).
- Aucune migration. ADR-317, K-564.

## [0.544.0] — 17/12/2026 — Pennylane dans ALTAIR, lots 2 à 6 : fournisseurs, banque, ventes, comptabilité, temps réel

### Ajouté (Jonas, 17/12/2026 : « toutes les fonctionnalités de Pennylane sur ALTAIR » ; carte « Tous, lots 2 à 6 dans l'ordre » ; accord permanent pour le module Finance)
- **Finance › Factures › Déposer une facture** (`/finance/factures/deposer`) : PDF ou photo (5 Mo au plus, type reconnu aux premiers octets), fournisseur Pennylane (ou nouveau fournisseur créé dans Pennylane, `POST /suppliers`), montant TTC, TVA, date, échéance, numéro. Le fichier part dans Pennylane (`POST /file_attachments`) et la facture est importée sur une ligne (`POST /supplier_invoices/import`, HT et TVA calculés au centime depuis le TTC) ; elle s'ouvre aussitôt dans ALTAIR.
- **Une facture › Comptabilité** : catégorie Pennylane lue en direct (`GET /categories`, dépenses seulement, gardée 10 minutes) et **Ranger** (`PUT …/categories`, toute la facture) ; **Valider la comptabilité** (`PUT …/validate_accounting`) ; état Brouillon / À valider / Validée.
- **Paiement en banque** : **Défaire** un rapprochement (`DELETE …/matched_transactions/{id}`).
- **Finance › Trésorerie › Opérations** (`/banque/mouvements`, lot 3) : les opérations bancaires lues dans Pennylane, « À justifier » d'abord (`attachment_required`), recherche, 50 par page. Une opération (`/banque/mouvements/[id]`) : factures déjà reliées lues en direct (`GET /transactions/{id}/matched_invoices`) avec **Défaire** ; factures candidates au même montant (fournisseur pour une sortie, client pour une entrée, à 2 % près, 90 jours avant à 10 jours après) avec **Justifier** (`POST /{supplier|customer}_invoices/{id}/matched_transactions`) ; **Ajouter le justificatif** : le dépôt de facture reprend montant et date, puis relie la facture à l'opération ; **Ranger** dans une catégorie Pennylane (`PUT /transactions/{id}/categories`). Tests : `tests/integration/pennylane-bank.test.ts`.
- **Finance › Factures › Clients** (`/finance/factures/clients`, lot 4) : factures client lues dans Pennylane (Brouillon, À encaisser, En retard, Payée ; total à encaisser), nom du client lu en direct (`GET /customers`). **Nouvelle facture** : client Pennylane ou nouveau client (entreprise ou particulier, adresse, `POST /customers`), date, échéance, objet, jusqu'à 5 lignes (quantité, prix HT, TVA), totaux au centime ligne par ligne ; **Enregistrer en brouillon** ou **Créer et finaliser** (`POST /customer_invoices`). Gestes : **Finaliser** (`PUT …/finalize`), **Envoyer** au client par Pennylane, après confirmation et une seule fois (`POST …/send_by_email`, refusé si déjà envoyée), **Payée** (`PUT …/mark_as_paid`). Tests : `tests/integration/pennylane-sales.test.ts`.
- **Finance › Mon argent › Écritures** (`/finance/comptable/ecritures`, lot 5) : écritures comptables lues en direct dans Pennylane (`GET /ledger_entries`, filtre période et journal, 50 par page), lignes au clic (compte, libellé, débit, crédit ; `GET /ledger_entries/{id}/ledger_entry_lines`), journaux (`GET /journals`). **Exports** (`/finance/comptable/exports`) : « Préparer le FEC » ou « le grand livre » sur une période (`POST /exports/fecs|general_ledgers`), puis « Télécharger » (lien Pennylane de 30 minutes, relu à chaque clic). ALTAIR ne passe aucune écriture comptable. Tests : `tests/integration/pennylane-accounting.test.ts`.
- **Temps réel** (lot 6) : quand la relecture automatique est active, ALTAIR regarde toutes les 5 minutes le journal des changements de Pennylane (`GET /changelogs/supplier_invoices|customer_invoices|transactions`, depuis la dernière lecture) et ne relit Pennylane que si une facture ou une opération a changé. Les webhooks Pennylane ne couvrent que 3 événements (facturation électronique, fichiers) : non utilisés. Tests : `tests/integration/pennylane-changes.test.ts`.
- Guide du token : « Transactions », « Factures client » et « Clients » passent en « Lecture et écriture » ; cases « Export FEC » et « Export grand livre ».
- **Corrigé** : relire Pennylane gardait mal les liens posés par ALTAIR (rapprochements, commande reliée, v0.540) ; les clés `altair_*` survivent maintenant à chaque relecture.
- Toujours sur un clic (droit « pennylane.write »), une seule écriture, journalisée. Tests : `tests/integration/pennylane-suppliers.test.ts`. Limites : K-562.

## [0.543.0] — 17/12/2026 — Site : les 5 applications sur l'App Store

### Modifié
- **Liens App Store** sur le site public (accueil, partie Applications, pied de page, FAQ) : les 5 applications sont acceptées par Apple (« Prête pour la distribution », 17/12/2026). `src/lib/site/stores.ts` : `APPLE_APP_IDS` (identifiants App Store Connect), adresse `https://apps.apple.com/fr/app/id<identifiant>`. Bouton texte « Disponible sur l'App Store » (pas de badge officiel déposé).
- Test : `tests/unit/site-stores.test.ts`. Aucune migration.


## [0.542.0] — 17/12/2026 — Sécurité, lot 3 : domaine, base et dossier pour l'expert

### Sécurité (audit cybersécurité du 17/12/2026, lot 3, le dernier ; carte de Jonas : « Les 3 lots, un par un »)
- **S-13** : HSTS 2 ans, sous-domaines compris (sans « preload ») ; ne vise que l'adresse servie, jamais Klencio.
- **S-11** : `SECURITY.md` remis à jour (double authentification réservée à l'admin plateforme, inscription sans confirmation, serveur vérifié, choix assumés du porteur, consignes pour l'expert) ; `/.well-known/security.txt` (RFC 9116) pour signaler une faille.
- **RH-12** (audit global) : double clic sur « Envoyer la DPAE » : un seul envoi à l'URSSAF (verrou par contrat), l'autre clic est refusé.
- **S-08** : cloisonnement mesuré (260 tables sur 293), K-284 précisé. **S-18**, **S-20** documentés comme choix assumés. DMARC, CAA et DNSSEC à poser par le porteur chez OVH.
- Tests : `tests/integration/dpae-api-test.test.ts` (double envoi). Aucune migration. K-561.
## [0.541.0] — 17/12/2026 — Audit complet, lot 1 : applis et impasses

### Corrigé (audit complet du 17/12/2026, lot 1 ; carte de Jonas : « Les 7 lots, un par un »)
- **APP-02** : un salarié « planning seul » n'est plus bloqué dans l'appli POINTEUSE : il y arrive sur le pointage par téléphone (`/moi/pointer`) au lieu d'être renvoyé vers « Mon planning », hors de l'appli.
- **APP-01** : les documents du salarié (`/fichiers` : fiches de paie, contrats, DPAE) s'ouvrent dans toutes les applis des stores ; `/produits/credits` aussi.
- **MKT-05** : l'appli MARKETING ouvre toutes les pages du pack Marketing (Instagram, Facebook, réservations Google, groupes, clients, WhatsApp) ; un test vérifie que chaque module d'un pack s'ouvre dans l'appli du même module.
- **APP-04** : dans une appli des stores, un lien vers une page hors de l'appli est masqué (ou laissé en texte dans une phrase) au lieu de mener à une impasse.
- **UI-01** : au téléphone, la barre du bas HACCP s'affiche dès que l'accueil n'est pas déjà le HACCP (plus de raccourcis « Résultat », « Inventaire » pour un compte HACCP + autres modules).
- **ACH-01/02** : une page Achats réservée à l'administration ALTAIR renvoie vers la page la plus proche du compte (Avoirs, Inventaires ou Accueil Achats) avec un message, au lieu de « Page introuvable » ; « Dates limites » est ouverte aux restaurants (onglet Inventaire).
- **MKT-02** : les pages Réseaux sociaux (nouvelle publication, idées, réglages, détail) s'ouvrent avec le pack Marketing : à longueur égale, la règle d'un pack l'emporte sur le module du registre.
- **MKT-04** : les notifications de réservation en ligne et d'annulation mènent à Réservations Google quand le module Réservations est masqué ; la fiche client ne propose plus « Nouvelle réservation » ni de lien vers une réservation dans ce cas.
- **APP-05** : un téléphone déconnecté (ou appairé en tablette) ne reçoit plus les notifications du compte quitté : son jeton est oublié (journalisé).
- Aucune migration. ADR-316, K-560.

## [0.540.0] — 17/12/2026 — Finance : la facture comme dans Pennylane

### Ajouté (Jonas, 17/12/2026 16:49-16:51 : voir les factures, zoomer, changer, à payer, rapprocher commandes et factures dans Pennylane ; accord permanent pour le module Finance)
- **Finance › Factures › une facture** (`/finance/factures/[id]`, en cliquant sur le fournisseur) : le fichier de la facture affiché en grand (zoom du navigateur, plein écran, téléchargement), relu chez Pennylane à chaque ouverture (lien valable 30 minutes) et servi par ALTAIR (`/finance/factures/[id]/fichier`, PDF, PNG ou JPEG reconnus à leurs premiers octets). Seule page qu'ALTAIR affiche dans un cadre, et seulement depuis ALTAIR (`frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN` sur ce chemin).
- Gestes dans Pennylane, toujours sur un clic (droit « pennylane.write »), journalisés : **modifier** numéro, date, échéance et libellé (`PUT /supplier_invoices/{id}`) ; **Payée** ou **À payer** (`PUT …/payment_status`) ; **rapprocher un paiement bancaire** proposé au même montant (à 2 % près, 10 jours avant à 90 jours après la facture) (`POST …/matched_transactions`) ; **Relier dans Pennylane** : le bon de commande PDF est envoyé (`POST /file_attachments`), la commande devient une demande d'achat validée (`POST /purchase_requests/imports`) puis est reliée à la facture (`POST …/linked_purchase_requests`).
- Montants et lignes de la facture restent ceux de Pennylane (comptabilité officielle). « En attente » et « Archiver » n'existent pas dans l'API Pennylane (lu le 17/12/2026).
- Guide du token : « Fichiers » coché et « Demandes d'achat » en « Lecture et écriture ».
- Tests : `tests/integration/pennylane-invoice-actions.test.ts`, `tests/unit/invoice-frame.test.ts`. Limites : K-559.


## [0.539.0] — 17/12/2026 — Finance : créer son token Pennylane, pas à pas

### Modifié (Jonas, 17/12/2026 16:43 : « change pour que les clients se retrouvent, comment activer la clé Pennylane »)
- **Finance › Pennylane** (`/banque/pennylane`) : le guide de création du token reprend mot pour mot la page Pennylane en français (« Générez un nouveau Token API ») : les autorisations choisies par Jonas le 17/12 : Balance générale et Exercices fiscaux cochés, « Lecture seule » sur les autres données (clients, banque, comptes, écritures, factures client, journaux, transactions…), « Lecture et écriture » sur Catégories, Factures fournisseurs et Fournisseurs, AFNOR Flows en lecture seule, rien en API V1, validité la plus longue. Le contrôle « Ce que Pennylane envoie » nomme la case à cocher en français. Fini les noms techniques (`supplier_invoices:all`…).
- `TOKEN_GUIDE_FR`, `SCOPE_LABELS_FR` et `scopeHintFr()` dans `src/lib/pennylane/diagnostic.ts` ; test dans `tests/unit/pennylane-diagnostic.test.ts`.


## [0.538.0] — 17/12/2026 — Sécurité, lot 2 : le serveur et la mise en ligne

### Sécurité (audit cybersécurité du 17/12/2026, lot 2 ; carte de Jonas : « Les 3 lots, un par un » ; serveur lu en lecture seule le 17/12 avec son accord)
- **S-04 / S-12** : `deploy/durcir-nginx.sh` (à lancer une fois avec l'accord du porteur) : version de Nginx cachée et limites de débit par IP sur les seuls sites ALTAIR (30 requêtes/s avec réserve, 10 envois/min sur connexion, inscription, mot de passe, tablette, signature, contrôleur), réponse 429. Klencio non touché.
- **Seuils de connexion secrets** : `deploy.sh` tire une fois au hasard, dans des plages sûres, les seuils `ALTAIR_LOGIN_*` et les garde dans `.env` (lus par l'application, absents du dépôt public).
- **S-05** : toutes les actions GitHub épinglées par empreinte de commit (Dependabot les met à jour).
- **S-09** : serveur vérifié (SSH par clé, pare-feu, fail2ban, mises à jour automatiques, Docker sans root, `.env` en 600).
- **S-01** : 2 anciennes clés de déploiement retirées du serveur (17/12, accord du porteur) ; **S-04 / S-12** appliqués sur le serveur le 17/12 (tous les sites répondent comme avant). **S-06** gardé (voir K-558).
- Aucune migration. ADR-315, K-558.

## [0.537.0] — 17/12/2026 — Confidentialité : données reçues de Google

### Ajouté (validation de l'application Google d'ALTAIR demandée par Jonas le 17/12)
- Section « 4. Données reçues de Google » sur `/confidentialite` (ancre `#donnees-google`) : droits demandés (openid, email, profile, business.manage), ce qu'ALTAIR lit et en fait, ce qu'il ne fait jamais, jetons chiffrés, déconnexion qui révoque l'accès et efface les avis lus, et la déclaration exigée par Google (« Google API Services User Data Policy, including the Limited Use requirements »). Sections suivantes renumérotées. Aucune migration.

## [0.536.0] — 17/12/2026 — Sécurité, lot 1 : fermer les portes de l'appli

### Sécurité (audit cybersécurité du 17/12/2026, lot 1 ; carte de Jonas : « Les 3 lots, un par un » ; retour du test d'intrusion du 17/12)
- **Connexion** : un seul message pour mot de passe faux, compte verrouillé ou protégé et connexion bloquée (aucun seuil affiché) ; **enlisement** des réponses (0, 0, 1 s, 2 s, 4 s, puis 8 s) selon les échecs récents de l'IP ou du compte ; blocage de l'IP tous identifiants confondus abaissé (20 → 10 en 15 min) avec un plafond sur 24 h, les essais sur un identifiant verrouillé comptent aussi ; seuils réglables sur le serveur (`ALTAIR_LOGIN_*`).
- **S-02** : un compte visé depuis plusieurs adresses IP n'accepte plus qu'un appareil déjà utilisé ; le lien « Mot de passe oublié » rouvre le compte et lève ses verrous. Le titulaire est prévenu (catégorie Sécurité).
- **S-10** : rafale d'échecs de connexion sur ALTAIR → e-mail au fondateur, une fois par heure au plus.
- **S-03** : boîte d'envoi ALTAIR limitée pour un compte de moins de 7 jours (5 par heure, 10 par jour) ; nom d'expéditeur nettoyé (pas d'adresse, de lien ni de caractères trompeurs).
- **S-16** : logo d'un fournisseur lu en se connectant à l'adresse vérifiée (plus de fenêtre de « DNS rebinding »).
- **S-17** : capteurs connectés : la taille réelle du corps est limitée, pas celle annoncée.
- Adresse IP : dernier élément de `X-Forwarded-For` partout (`clientIpFrom`).
- **MKT-06** (audit global) : réserver en ligne avec le téléphone d'un client existant n'inscrit plus son adresse aux e-mails ; chaque accord ne vaut que pour la coordonnée tapée.
- Tests : `login-hardening`, `mail-platform-fallback`, `reservations-google-whatsapp`, `tests/unit/limited-body.test.ts`. Aucune migration. ADR-314, K-557.

## [0.535.0] — 17/12/2026 — Groupes du Club : menu, tarif et TVA lus dans la fiche PDF

### Ajouté (Jonas, 16/12/2026 : « je souhaite avoir aussi le menu, créneaux d'arriver, TVA et le pdf »)
- **Lecture de la fiche PDF du Club** (`src/lib/groups/club-pdf.ts`) : la fiche de chaque groupe (récupérée sur le compte du Club) est lue à partir de la position des mots (mise en page relevée le 17/12/2026 sur une fiche réelle, jamais versionnée) : nationalité, formule, menu plat par plat, prix par personne, part TTC à TVA 10 % et 20 %, enfants, divers 10 / 20 %, infos, mode de facturation, arrivées échelonnées (« GRP 1 : 20 PAX ARRIVEE 11H45 DEPART 13H15 »). Un bloc introuvable reste « Donnée manquante ».
- La fiche reçue l'emporte ; sans nouvelle fiche, les champs déjà lus sont gardés (pas de faux changement). Les fiches gardées avant cette version sont lues une fois, sans historique.
- **Fiche du groupe** : synthèse comptable recalculée (TTC à 10 %, TTC à 20 %, montant HT, total TVA), réservée à `reservations.manage` ; parts TVA suivies dans l'historique.
- Tests : `tests/unit/groups-club-pdf.test.ts`, 3 cas de plus dans `tests/integration/group-bookings.test.ts`, fiche fictive `tests/fixtures/club-sheet.ts`.
## [0.534.0] — 17/12/2026 — Gérant de groupe en Administrateur

### Modifié (choix de Jonas du 17/12 : « sur le rôle il y a écrit Directeur, faut que ce soit écrit Administration »)
- `GROUP_MANAGER_ROLE` passe de `director` à `admin` : le gérant d'un groupe d'établissements (Admin ALTAIR › Groupes) est Administrateur dans chaque compte client du groupe, limité aux établissements cochés (`membership_establishments`, inchangé).
- `syncManager` remet le rôle d'un accès `via_group` qui n'est pas celui des gérants (journal `platform.group_access_update`, sessions du compte fermées) ; migration `0248_gerants_groupe_admin` : accès `via_group` en `director` passés `admin`. Un accès donné par le restaurant lui-même n'est jamais touché.
- Texte de la carte « Gérants » : « en Administrateur ». Test : `tests/integration/establishment-groups.test.ts`.

## [0.532.0] — 17/12/2026 — Admin ALTAIR, lot 3 : ranger l'espace du fondateur

### Modifié (audit de l'espace administrateur du 16/12/2026, lot 3, le dernier ; carte de Jonas du 17/12 : « Les 3 lots, un par un »)
- **AD-16 Accueil du fondateur** : en tête de `/plateforme`, restaurants inscrits (avec établissements et suspendus), nouveaux cette semaine, santé du site (supervision, lien vers Site), inscriptions ouvertes ou fermées, et nombre de clients par module choisi. Des nombres seulement ; le compte de démonstration et le compte ALTAIR ne comptent pas. Règle pure `src/lib/platform/founder-summary.ts`.
- **AD-17 Cinq onglets** : Clients · Groupes · Contenus partagés (Photothèque, Trames de contrat) · Site · Technique (Développeurs, Base de données et ses pages). Les adresses ne changent pas.
- **AD-18 Groupe depuis la fiche client** : chaque établissement montre ses groupes (lien vers le groupe) avec une croix pour l'en retirer, et un choix « Ajouter au groupe ». Service `setEstablishmentInGroup` (même contrôle, même journal `platform.group_establishments` et même mise à jour des accès du gérant que la page du groupe). Refusé pour le compte de démonstration.
- **AD-19 Sélecteur sous le logo** : le groupe « Clients ALTAIR » devient « Aider un restaurant » ; une recherche (sans accents ni majuscules) apparaît à partir de 6 restaurants ; le restaurant ouvert reste toujours dans la liste.
- **AD-20 Finitions** : « Nouveautés » n'est plus coupé dans la colonne (une pastille signale une nouvelle version, le numéro est dans l'infobulle) ; la carte Établissements de la fiche compte les établissements (les sociétés sont dans « Qui appeler » depuis le lot 2). L'alerte « Nouvelle connexion » ne part déjà que pour un navigateur inconnu du compte (cookie de 400 jours) : celles vues pendant l'audit venaient des navigateurs neufs des captures, rien à changer.
- Tests : `tests/unit/platform-lot3.test.ts`, `tests/integration/platform-groupe-fiche.test.ts`. Aucune migration. Limites : K-556.

## [0.531.0] — 17/12/2026 — Lien d'invitation d'un gérant de groupe

### Corrigé (captures de Jonas du 17/12 : lien de « Ajouter un gérant » refusé)
- Le gérant d'un groupe d'établissements reçoit un accès Directeur dans chaque compte client du groupe ; la règle « compte déjà utilisé dans une autre organisation » refusait donc toujours son lien /bienvenue. Les accès ouverts par un groupe (`viaGroup`) ne comptent plus dans cette règle pour le lien d'invitation (`hasOwnMembershipOutside`) ; un accès propre à un autre restaurant la déclenche toujours.
- Test : `tests/integration/establishment-groups.test.ts` (le lien du gérant est valable). Aucune migration.

## [0.530.0] — 17/12/2026 — Lien d'accès à l'espace salarié sans impasse

### Corrigé (capture de Jonas du 17/12 : « Ce lien n'est plus valable » en ouvrant un lien /bienvenue)
- **Lien remplacé** : renvoyer l'accès ou changer les modules d'un salarié pas encore connecté créait un nouveau lien et annulait le précédent ; le premier e-mail reçu menait à « Ce lien n'est plus valable ». Un lien remplacé reste utilisable (jusqu'à son expiration, 7 jours) tant qu'un lien plus récent du même compte et de la même organisation est encore ouvert. Retirer l'accès, fixer le mot de passe à la place du salarié ou la première connexion ferment tous les liens.
- **Un seul mot de passe** : choisir son mot de passe consomme d'un coup tous les liens d'invitation du compte dans l'organisation, sous verrou du compte (deux liens ouverts en même temps ne fixent pas deux mots de passe).
- **Plus d'impasse** : `inviteLinkStatus` dit `ok`, `active`, `expired` ou `invalid`. Accès déjà créé → page de connexion avec « Votre accès est déjà créé » (`/login?acces=actif`) ; lien expiré, annulé, incomplet ou inconnu → explication + « Se connecter » + « Mot de passe oublié ».
- **Messagerie retirée (05/12)** : « messages » enlevé du sous-titre de /bienvenue (« planning et documents ») et de l'e-mail d'invitation.
- Tests : `tests/integration/employee-space.test.ts` (lien remplacé encore bon, tous les liens fermés après le mot de passe, retrait d'accès). Aucune migration.

## [0.528.0] — 17/12/2026 — Admin ALTAIR, lot 2 : aider un restaurant vite

### Ajouté (audit de l'espace administrateur du 16/12/2026, lot 2 ; carte de Jonas du 17/12 : « Les 3 lots, un par un »)
- **AD-09** : liste des clients au téléphone en cartes (nom, ville, modules, groupe) avec « Se connecter » toujours visible ; plus de tableau coupé à droite.
- **AD-10** : colonnes Ville, Modules et Groupe ; recherche par nom, e-mail du propriétaire, ville ou groupe ; les compteurs ne comptent plus le compte de démonstration ni le compte ALTAIR.
- **AD-11** : fiche client « Qui appeler » : propriétaire et son e-mail, sociétés avec SIREN, groupe d'établissements (lien vers Groupes) ; chaque établissement montre son SIRET, son téléphone et son e-mail de contact, et ses groupes.
- **AD-12** : carte « Assistances » sur la fiche : les 20 dernières, relues dans le journal du client (date, durée, administrateur, compte ouvert, motif) ; une session fermée par l'expiration est marquée « Fermée au bout de 2 h ».
- **AD-13** : le bandeau d'assistance affiche le temps restant (« 1 h 42 restantes »), en rouge sous 10 minutes.
- **AD-14** : champ « Motif (facultatif) » à côté de « Se connecter » sur la fiche ; écrit au journal du client avec le début de l'assistance (200 caractères, une ligne). Aucun e-mail au client.
- **AD-15** : CGU (article 8) et contrat de sous-traitance (article 3) : l'équipe ALTAIR n'ouvre un compte que pour aider, à la demande du client ou pour corriger un problème sur son compte ; 2 h au plus, chaque connexion au journal.
- Règles pures `src/lib/platform/assistance.ts`, service `assistanceHistory`. Tests : `tests/unit/platform-assistance.test.ts`, `platform-admin`, `platform`. Aucune migration. Limites : K-555.

## [0.527.0] — 17/12/2026 — Réglages, lot 3 de l'audit : un journal qui se lit

### Modifié (audit du module Réglages v0.499 ; choix de Jonas par carte : « Les 3 lots, un par un »)
- **RG-15 Journal en français simple** : chaque événement dit ce qui s'est passé (« Commande fournisseur envoyée », « Fournisseur : modification · Modifié : nom, franco ») au lieu du code `purchase_order.send` ; l'objet est nommé (salarié, membre, établissement, société, fournisseur, produit, fiche technique, équipement, ou le nom porté par l'événement) au lieu de son identifiant. Le code, l'identifiant, l'avant / après et l'adresse IP restent dans « Détail technique », replié. Libellés dans `src/lib/compliance/journal-labels.ts` (plus de 90 % des 714 codes d'action du code source, le reste affiché « autre action » avec son code).
- **Filtre par module** : pastilles Tout, Compte et accès, HACCP, Achats, RH et Planning, Pointeuse, Réservations et clients, Marketing, Finance et pilotage, Administration ALTAIR, Autres (adresse `?module=`). L'objet se choisit par son nom en français ; le champ « Action commençant par » disparaît de l'écran (l'adresse `?action=` marche toujours). Les filtres sont rangés sous « Filtrer ou exporter », ouvert quand un filtre est actif.
- **Export CSV** : colonnes « Module », « Ce qui s'est passé » et « Nom de l'objet » à côté du code d'origine.
- **RG-16 Téléphone** : le journal passe en cartes (ce qui s'est passé, qui, quand, où, module), sans tableau à faire défiler de côté ; les pastilles de modules défilent sur une ligne.
- **Barre du bas** : l'onglet « Restaurants » ne s'allume plus sur le Journal, les Modules ou les accès d'un membre.
- **RG-18 Tests** : parcours e2e Pilotage « Réglages : gérant limité au Café, lecture seule, téléphone, tablette en portrait » ; `tests/integration/journal-lisible.test.ts` (libellés, module, nom, filtre, cloisonnement, export) ; `tests/unit/reglages-lot3.test.ts` (couverture des libellés, chaque code rangé dans un module, onglet actif).
- Aucune migration. Limites : K-554.

## [0.526.0] — 17/12/2026 — Réglages, lot 2 de l'audit : un vrai module Réglages

### Modifié (audit du module Réglages v0.499 ; choix de Jonas par carte : « Les 3 lots, un par un »)
- **RG-09 Menu Réglages en 6 entrées** : Mon compte, Mes restaurants, Équipe et accès, Notifications, Modules (« Réglages des modules »), Journal et données (`reglagesEntries` dans `src/lib/shell/categories.ts`, selon les droits `members.manage` et `audit.view`). Aucune adresse ne change.
- **RG-09b Réglages des modules** (`/administration/modules`) : une carte par module ouvert (HACCP, Achats, Planning, Pointeuse) avec les liens vers ses réglages existants, selon les droits (`src/lib/shell/module-settings.ts`). Les tablettes restent une page par module (choix de la v0.202).
- **RG-10 Pages courtes** : Administration devient « Mes restaurants » (sociétés et établissements seulement, 950 px au lieu de 3 909 px sur ordinateur) ; « Nouvelle société », « Nouvel établissement », « Nouvelle participation » derrière un bouton « + » ; suppression d'une société en bas de « Modifier la société », d'un établissement en bas de sa fiche, dans une zone à part. Les membres ont leur page `/administration/membres` ; « Mes données » passe dans Journal et données.
- **RG-11 Un seul Mon compte** : la page `/profil` s'appelle « Mon compte » ; la carte en double en bas d'Administration est retirée.
- **RG-12 Un seul écran d'accès par personne** (`/administration/membres/[id]`) : rôles par module et établissements en haut, « Réglage fin » replié dessous (propriétaire, modules ouverts, nombre de différences avec le rôle ; ouvert s'il y en a), transfert de direction et suppression dans une zone à part. Dans la liste, un seul bouton « Gérer l'accès » ; l'invitation est derrière « + Inviter un membre ».
- **RG-13 Fiche établissement en 3 onglets** (Identité, Employeur, Signature ; `?onglet=`), un point orange sur l'onglet à compléter. Les liens « Compléter les mentions employeur » ouvrent l'onglet Employeur.
- **RG-17** : « Ouvrir l'Équipe » sous l'invitation, pour l'accès d'un salarié.
- Téléphone : barre du bas Réglages = Restaurants, Accès, Mon compte, Alertes (Journal à la place d'Accès sans gestion des membres).
- Aucune migration. Tests : `tests/unit/reglages-lot2.test.ts` ; parcours e2e Pilotage, Équipe, RH mis à jour (invitation, accès d'un membre, onglets de la fiche). Limites : K-553.

## [0.525.0] — 17/12/2026 — Admin ALTAIR, lot 1 : le fondateur aide, il ne surveille plus

### Retiré (audit de l'espace administrateur du 16/12/2026, lot 1 ; Jonas : « je ne suis pas là pour suivre les établissements, je suis juste le fondateur », carte du 17/12 : « Les 3 lots, un par un »)
- **AD-01 à AD-06** : les 13 pages de surveillance de l'Admin ALTAIR qui montraient les salariés, pointages, relevés HACCP, commandes, avoirs, fiches techniques, inventaires, clients et avis de tous les restaurants (`/plateforme/haccp`, `plannings`, `salaries`, `pointages`, `commandes`, `avoirs`, `fiches`, `inventaires`, `marketing`, `marketing/avis`) et leurs services (`platform-oversight`, `platform-supervision`, `platform-inventories`). Elles contredisaient la page sous-traitance (accès « sur instruction du restaurant », RGPD art. 28.3).
- **AD-07** : l'équipe ALTAIR par pôle (HACCP, RH, Marketing, clients attribués) : page `/plateforme/equipe`, service `platform-team`, colonnes `users.platform_haccp`, `platform_rh`, `platform_marketing`, `platform_clients` (migration 0247_retrait_poles_admin). Seul le super-administrateur entre dans l'Admin ALTAIR.
- **AD-08** : le cube de données ne garde que l'activité du journal (écritures, personnes) ; « Achats commandés », « Relevés HACCP » et « Heures planifiées » retirés. Un ancien lien retombe sur l'activité.
- Les actions des fonds d'affiche (déjà sans écran depuis le retrait d'Affichage) sont retirées.

### Gardé
- **« Se connecter »** sur la fiche d'un client (assistance de 2 h, bandeau, « Quitter », journal), le changement de restaurant en assistance, la liaison et la séparation des groupes d'établissements, les contenus partagés (photothèque, trames de contrat), le site, les pages Développeurs et Base de données.
- Menu Admin : Clients (Clients, Groupes d'établissements) · Contenus partagés · Site · Développeurs · Base de données. En console de plateforme, seule la catégorie Réglages reste dans le menu du haut et la barre du bas du téléphone ne montre plus de raccourcis de restaurant.
- Tests mis à jour : `platform-switcher`, `contract-trames`, `db-cube`, `navigation`, `org-switcher`. Décision : ADR-312. Limites : K-552.

## [0.524.0] — 17/12/2026 — Audit du code, lot 4 : un code rangé et formaté

### Modifié (audit du code du 15/12/2026, lot 4 sur 6, le dernier ; « moment calme » donné par le coordinateur)
- **C-05 Rangement par domaine** : les 275 services de `src/lib/services/` sont rangés dans 11 dossiers : `core` (journal, droits, périmètre, notifications, e-mail), `account` (compte, structure, inscription), `haccp`, `purchasing` (achats, stocks, fournisseurs, fiches techniques), `team` (équipe, planning, paie), `finance` (banque, Pennylane, caisse, bénéfice), `marketing` (Google, réseaux, avis, affiches), `reservations`, `compliance` (registres, RGPD, maintenance), `steering` (accueil, rapports, automatisations) et `platform` (Admin ALTAIR). Imports réécrits partout (`@/lib/services/<domaine>/<nom>`, plus aucun import relatif entre services).
- `scripts/ranger-services.mjs` (tableau des domaines + réécriture) : une branche ouverte avant ce lot se met à jour avec `node scripts/ranger-services.mjs --imports` après avoir fusionné main. Un test impose qu'aucun service ne reste à plat, qu'aucun nom n'existe en double et que le tableau suive les fichiers.
- **C-04 Formateur** : Prettier (largeur 120, virgules finales) sur tout le code TypeScript et JavaScript ; `pnpm format` corrige, `pnpm format:check` tourne en CI et bloque la mise en ligne. Le schéma de la base (`src/lib/db/schema.ts`) reste au chantier Base de données. Plus aucune ligne de code de plus de 200 caractères hors textes longs.
- **C-06 Exceptions de lint** : les 9 dernières exceptions ESLint écrivent leur raison (`-- pourquoi`) ; un test l'impose désormais partout.
- **C-20 Tests** : les 4 derniers services sans test direct sont testés (`tests/integration/services-derniers-sans-test.test.ts` : mouvements des transferts de stock, déclencheurs calculés des automatisations, fin de l'accès Google, fiches de la base fournisseurs).
- Note de qualité du code (Admin ALTAIR › Développeurs) : 86/100 (67 au départ). Aucune migration, rien ne change à l'écran. Décision : ADR-313. Limites : K-552.

## [0.523.0] — 17/12/2026 — Marketing : Ma carte, Affichage et Calendrier retirés, « Mes fichiers » à la place

### Retiré (demande de Jonas du 16/12/2026 : « ALTAIR ne remplacera jamais Canva ou un modificateur d'images »)
- **Ma carte** (`/ma-carte`, carte PDF modifiable, cartes de l'année, carte en ligne `/carte/[jeton]` et QR des tables, épuisés, menu envoyé à la fiche Google, chat de la carte), **Affichage** (`/affichage`, éditeur d'affiches, modèles, phrase de description, formats réseaux, PDF imprimeur, Ma charte `/affichage/charte`, fonds d'affiche d'Admin ALTAIR `/plateforme/affichage`) et **Calendrier marketing** (`/calendrier-marketing`, préparation automatique des événements par le planificateur) : pages, actions, services, règles, étapes du planificateur (« menu Google », « calendrier marketing »), entrées de menu, onglets de l'application MARKETING, textes du site public et du comparateur, tests.
- **Canva** : connexion OAuth, designs reliés, entrée du registre des intégrations (les variables `CANVA_CLIENT_*` du déploiement ne sont plus lues, K-546).
- Les anciennes adresses (`/ma-carte`, `/affichage`, `/calendrier-marketing`, `/canva`) ouvrent « Mes fichiers ». Les QR codes de carte en ligne déjà imprimés ne mènent plus à rien (K-546).
- Le type de restaurant choisi par Admin ALTAIR (ton des actualités Google) reste, déplacé dans `src/lib/etablissement/style.ts` ; la typographie de la carte d'avis Google passe dans `src/lib/typo/`.

### Ajouté
- **Marketing › Mes fichiers** (`/mes-fichiers`, module `mes-fichiers`, entrée du pack Marketing et page de départ de l'application MARKETING) : dépôt d'un ou plusieurs PDF ou images (25 Mo au plus, envoi en morceaux de 3 Mo), rangement Menus / Affiches / Événements / Autres (deviné d'après le nom si non choisi), date facultative, recherche, ouverture pour imprimer, téléchargement, nom/rangement/date modifiables, retrait (gardé en base, plus montré). Droits `marketing.view` / `marketing.manage`, établissement vérifié, chaque écriture auditée. Admin ALTAIR › Marketing compte les fichiers rangés (au lieu des cartes et affiches).

### Base de données
- Migration 0246 (`retrait_carte_affichage`) : table `marketing_files` (RLS) ; les PDF d'origine de Ma carte (`menu_card_sources`, titre de la dernière version) et les derniers PDF récupérés de Canva y sont recopiés ; puis suppression de `menu_cards`, `menu_card_pages`, `menu_card_sources`, `marketing_posters`, `marketing_events`, `marketing_calendar_settings`, `poster_backgrounds`, `canva_designs` et des colonnes `establishments.menu_token`, `establishments.menu_google` (choix de Jonas par carte : « Supprimer les tables »). Les affiches dessinées dans ALTAIR n'existaient pas en fichier : non recopiées.
- Tests : `tests/integration/mes-fichiers.test.ts`, `tests/unit/mes-fichiers.test.ts`, parcours e2e « Mes fichiers ». Décision : ADR-311. Limites : K-546.

## [0.522.0] — 17/12/2026 — Réglages, lot 1 de l'audit : corriger et nettoyer

### Corrigé (audit du module Réglages v0.499, 65/100 ; choix de Jonas par carte : « Les 3 lots, un par un »)
- **RG-01 Confidentialité** : un accès limité à certains établissements ne voit que les sociétés qui les exploitent, sans les participations du groupe (`listCompanies`) ; il ne modifie pas une autre société (`updateCompany`) ni ne crée de participation (`createHolding`) ; la carte « Nouvelle participation » lui est cachée.
- **RG-02 Tablette** : sous 1 280 px, le bouton « Module ▾ » remplace la bande des catégories, qui glissait sous le choix du restaurant (Réglages invisible en portrait).
- **RG-03 Téléphone** : rôles par module en cartes, 3 gros boutons par module (avant : tableau plus large que l'écran, seule la colonne « Aucun » visible). Pastille du Marketing ajoutée.
- **RG-04 / RG-05** : barre du bas propre à Réglages (Réglages, Journal, Mon compte, Alertes) ; Mon compte et Mes préférences de notification rangés dans Réglages (la colonne de gauche montrait HACCP) — `categoryOfPath`.

### Modifié
- **RG-06** : la page « Ajouter ou retirer des accès » ne propose que les droits des modules ouverts (`modules` dans `permission-catalog.ts`, `visiblePermissionGroups`) ; boîte à idées jamais proposée ; « codes PIN » retiré du libellé. Un droit masqué déjà accordé est gardé à l'enregistrement. Préférences de notification : sujets des modules ouverts seulement (`topicShown`), « Mes idées » et « Idées de l'équipe » retirés, colonne et carte SMS cachées tant qu'aucun prestataire réel n'existe.
- **RG-07** : en-tête d'Administration au nom du client (avant « ALTAIR Groupe ») et phrase simple ; fiche établissement sans la phrase « sans consulter le répertoire Sirene » ; Mon profil : « Gratuit » et lien vers les applications à télécharger ; exemples neutres.
- **RG-08** : carte « Double authentification obligatoire » et bandeau d'activation retirés pour les clients (aucune 2FA depuis le 04/12/2026) ; le code du compte administrateur ALTAIR reste.
- Aucune migration. Tests : `tests/unit/reglages-lot1.test.ts`, `tests/integration/reglages-perimetre.test.ts`. Limites : K-551.


## [0.520.0] — 17/12/2026 — « Tout le HACCP » clair et visuel

### Modifié (demande de Jonas, 16/12/2026 : « un beau visuel clair et net, pour bien se situer »)
- **`/haccp/registres` refaite en cartes** : une icône par page, la phrase d'explication visible (avant : au survol seulement), trois parties de couleur douce (Registres vert HACCP, Dossier de contrôle bleu, Réglages gris) avec leur rôle en une ligne, 1 colonne au téléphone, 2 sur tablette, 3 à l'ordinateur.
- **Recherche dans la page** : sans accents, par nom, phrase ou mot du métier (`keywords` dans `src/lib/haccp/sections.ts` : « friteuse » → Huiles, « inspecteur » → Dossier PDF et Accès contrôleur) ; Entrée ouvre la première page trouvée, Échap efface.
- **Vues** : Tout, Registres, Dossier, Réglages et « À reprendre » (seulement s'il y a quelque chose), gardées sur l'appareil.
- **Pastilles d'état** tirées de la visite blanche (30 jours, mêmes règles, rien de recalculé : `src/lib/haccp/hub.ts`) : Urgent, À reprendre, Conseil, À jour seulement pour un registre réellement vérifié ; niveau estimé sur « Visite blanche ». La page s'affiche tout de suite, les pastilles arrivent juste après (Suspense).
- **« Dernière ouverte »** : la dernière page ouverte depuis cette page est entourée, pour se resituer en revenant.
- Aucune migration, aucun composant partagé modifié. Tests : `tests/unit/haccp-hub.test.ts`.

## [0.519.0] — 16/12/2026 — Marketing › Groupes : les groupes du Club des restaurants

### Ajouté (Jonas, 15/12/2026 : « que ça transmette la même chose chez moi », sans e-mail, sans changement pour le Club ; carte : « Lire ton compte du Club (auto) »)
- **Marketing › Groupes** (`/groupes`) : groupes à venir par mois (agence, groupe, formule, personnes et gratuités, état Option / Réservé / Annulé, pastilles « Nouveau » et « Modifié » jusqu'à l'ouverture, « À valider » sous 48 h). Fiche du groupe (`/groupes/[id]`) : personnes, gratuités, total TTC, fiche PDF du Club, historique ; menu, arrivées échelonnées, prix par personne et TVA prévus (lus dans la fiche PDF au lot suivant) ; tarif confidentiel (prix par personne, parts TVA 10/20 %, personnes facturées, divers, total annoncé et contrôle du calcul, fiche PDF d'origine) réservé à `reservations.manage`, historique des changements (champ, avant, après, motif du Club).
- **Compte du Club** : identifiant et mot de passe saisis par le restaurant, chiffrés (AES-256-GCM, `integration_connections.secret_enc`), jamais réaffichés ; lecture seule toutes les 15 minutes (étape « groupes du Club » du planificateur, au nom de la personne qui a relié, reprise progressive après échec) ; « Lire maintenant », « Arrêter la lecture » (identifiant effacé, groupes gardés). La validation « OK » reste sur le site du Club.
- **Planning RH** : badge « 44 midi · 12 soir » sous chaque jour (grille, vue jour, téléphone), détail au survol ; annulés non comptés (`groupCoversForPlanning`, `team.view`, aucun prix).
- Format pivot et règles pures (`src/lib/groups/club.ts`) : montants du Club en décimal (« 1 428,00 € » et « 1,428.00 € »), dates (« 16-Dec-2026 », « MAJ le 15/12/26 »), différences entre deux lectures, couverts par jour. Tables `group_bookings`, `group_booking_changes` (migration 0245, RLS).
- **Lecture du Club** (`src/lib/integrations/club-groupes.ts`) : le site du Club s'appuie sur son propre service de données (relevé le 16/12/2026 sur le compte de FCSOLEIL, porteur connecté) ; ALTAIR s'y connecte avec l'identifiant du restaurant, lit le planning et les annulations, puis la fiche PDF des groupes nouveaux ou mis à jour. Trois adresses seulement (liste fermée, testée) : jamais la validation « OK », le pointage ni les règlements. Lignes illisibles écartées avec leur motif. Registre : « Club des restaurants (groupes) », vérifié le 16/12/2026.
- Tests : `tests/unit/groups-club.test.ts`, `tests/integration/group-bookings.test.ts`. Décision : ADR-310. Limites : K-544.
## [0.518.0] — 16/12/2026 — Expérience utilisateur, lot 3 : un design system verrouillé

### Modifié (audit UX/UI du 15/12/2026, lot 3, dernier lot ; autorisation totale de Jonas pour les lots UX)
- **UX-18 Jetons** : plus aucune taille de texte, aucun rayon ni aucune couleur hexadécimale écrits en dur dans les classes des écrans (405 fichiers) : échelle `text-body`/`lead`/`h3`/`h2`/`h1`/`display`/`hero`, rayons `rounded-btn`/`tile`/`panel`/`card`/`sheet`, palette d'état nommée (`ok`, `ko`, `wait`, `navy-*`, `sky`, `coal`…) avec les mêmes valeurs. Règle de lint qui refuse `text-[15px]`, `rounded-[10px]`, `bg-[#…]`.
- **UX-19 Confirmation unique** : `askConfirm` / `confirmSubmit` / `confirmClick` (`src/components/ui/confirm-dialog.tsx`) remplacent la boîte du navigateur dans 18 écrans (suppressions, retraits, coupures de lien) ; « Annuler » a le focus, l'action est à droite ; `window.confirm` refusé par le lint.
- **UX-20 Pluriels** : `pluriel(n, "alerte")` (`src/lib/format/pluriel.ts`) dans 177 fichiers d'écrans : « 4 alertes », « 1 ligne importée » au lieu de « alerte(s) ».
- **UX-21 Icônes** : émojis 🍽 ✍ 📎 📌 ⚠ ✓ remplacés par les icônes lucide (repas, signature, pièce jointe, note, alerte, validé).
- **UX-22 Accusé de réception** : quand le message d'une action est hors de l'écran, il s'affiche aussi en bas de l'écran 5 s (`showToast`, au-dessus de la barre du téléphone).
- **UX-23 Filtres** : 29 filtres s'appliquent dès le choix (`SubmitOnChange`) ; le filtre de période propose « Ce mois · Mois dernier · 30 jours · Cette année ».
- **UX-24 Dates** : la période choisie est écrite en toutes lettres à côté des champs date (« Du mar. 1 déc. au mar. 15 déc. 2026 »).
- **UX-17** : `DESIGN_SYSTEM.md` réécrit depuis les jetons réels ; un test vérifie que chaque couleur citée existe dans `globals.css`.
- Tests : `tests/unit/design-system-doc.test.ts` ; parcours e2e mis à jour (confirmation ALTAIR, pluriels, filtres sans bouton). Aucune migration. Décision : ADR-310. Limites : K-545.

## [0.517.0] — 16/12/2026 — Achats : exporter ses fournisseurs vers un autre établissement

### Ajouté (demande de Jonas du 16/12/2026 : « exporter les fournisseurs ou planning fournisseurs, au cas où un autre établissement du groupe ouvre un nouveau restaurant… bien sûr changer le numéro de client », « avec logo aussi et images »)
- **Fournisseurs › Exporter** : un fichier `altair-fournisseurs-AAAA-MM-JJ.zip` avec les fournisseurs actifs du compte : fiche (contact, e-mails des commandes, adresse, SIRET), planning fournisseurs (jours de livraison, délai J+n, heure limite, franco en € ou en bouteilles/litres, cas particulier), frais de livraison, logos, produits et prix (mercuriale active, masqués compris), catégories de produits avec leur ordre, icône et image. Aussi `fournisseurs.xlsx` et `mercuriale.xlsx` lisibles dans Excel. Jamais les numéros client ni les fournisseurs archivés ou supprimés.
- **Fournisseurs › Importer › « Depuis un autre établissement ALTAIR »** : déposer le .zip, relire (nouveaux / déjà présents, planning, nombre de prix), cocher, **saisir le numéro client de chaque fournisseur** pour l'établissement choisi, reprendre ou non la mercuriale, importer.
- Règles : un fournisseur déjà présent (même nom) n'est jamais dupliqué ni écrasé (champs vides complétés, logo ajouté s'il n'en a pas) ; produit repris par nom et unité ; prix ajouté seulement s'il n'existe pas déjà chez ce fournisseur ; catégorie déjà réglée gardée. Un second import ne crée rien. Les photos des produits ne voyagent pas : ALTAIR les retrouve d'après le nom.
- Fichier contrôlé à l'import (format, doublons, prix sans produit, images reconnues par leur contenu, 5 Mo au plus). Journal : `supplier.package_export`, `supplier.package_import`, puis une ligne par fiche, logo, produit, prix, catégorie et numéro client.
- Aucune migration. Tests : `tests/unit/supplier-package.test.ts`, `tests/integration/supplier-package.test.ts`. Limites : K-544.

## [0.512.0] — 16/12/2026 — Site public : « Connexion » en haut à droite de nouveau lisible

### Corrigé (signalé par Jonas, 16/12/2026, capture sur ordinateur Windows)
- **« Connexion » brouillé en haut à droite du site public** (`/` et `/decouvrir`) : à partir de 1536 px de large, les marges « 2xl » du menu (`src/components/site/header.tsx`) l'élargissaient de 54 px alors que la colonne du site reste à 1240 px ; le lien « FAQ » s'affichait sous « Connexion ». Le menu garde maintenant les mêmes marges à toutes les largeurs, et « FAQ » quitte la barre du haut (elle reste dans le menu du téléphone et le pied de page) : sur le serveur de tests, le rendu des polices laissait encore « Démonstration… Pourquoi ALTAIR ? » toucher « Connexion » à 1280 px. Écart avant « Connexion » : 69 px. Tablette et téléphone (tiroir) inchangés.
- Test : parcours e2e « Accès » vérifie à 1280, 1440, 1536 et 1920 px que le dernier lien du menu finit avant « Connexion ».
- Aucune migration.

## [0.508.0] — 16/12/2026 — Plus de numéro de version en bas des pages

### Modifié (demande de Jonas, 16/12/2026 : « ne jamais afficher la version en bas des pages »)
- **Logiciel et applications des stores** : le pied de page « ALTAIR v… » est supprimé (`src/app/(app)/layout.tsx`, l'espace sous le contenu est gardé pour la barre d'onglets).
- **Site public** : « version … » retiré du bas de page (`src/components/site/footer.tsx`).
- La version reste visible uniquement pour le super-admin, dans le menu « Nouveautés ».
- Test : `tests/unit/no-version-footer.test.ts` (aucun pied de page ne cite la version). Aucune migration. Version provisoire (0.501 à 0.507 réservées).

## [0.506.0] — 16/12/2026 — HACCP Rappels : rappels alimentaires 5 par page

### Modifié (demande de Jonas, 16/12/2026)
- **`/haccp/rappels`** : la liste « Rappels alimentaires des 30 derniers jours » s'affiche par pages de 5, les plus récents d'abord, avec « ← Précédent · 1 / 12 · Suivant → » (composant `Pager`, comme Commander). La page suivante garde l'établissement et la recherche (`?page=`), et revient directement sur la liste (ancre `#rappels-recents`). Le bloc « Pour vous » n'est pas paginé.
- **CI** : l'image PostgreSQL des tests vient du miroir `mirror.gcr.io` (Docker Hub refusait les téléchargements, erreur 429, sur toutes les branches le 16/12/2026).
- Aucune migration.

## [0.499.0] — 16/12/2026 — Applications des stores : écran blanc après la connexion corrigé, page Assistance

### Corrigé (refus Apple 2.1(a) d'ALTAIR - COMMANDE sur iPad Air, 16/12/2026)
- **Écran blanc après la connexion dans les 5 applications des stores** : depuis la v0.471, le proxy (`src/proxy.ts`) renvoyait une redirection relative (`redirectTo`) ; Next.js relit l'en-tête Location d'un proxy avec `new URL()` sans base, d'où « Invalid URL » et une réponse 500 « Internal Server Error » (texte caché sous la barre d'état de l'iPad). Toute ouverture de « / » ou d'une page d'un autre module dans une application tombait dessus, dont l'arrivée après la connexion. Nouveau `proxyRedirectTo` (adresse absolue construite sur la requête, que Next.js remet en chemin relatif : jamais 0.0.0.0).
- **Connexion dans une application** : sans page demandée, elle ouvre directement la page de départ du module (plus « / »).
- Tests : `tests/unit/redirect.test.ts` (le proxy n'utilise jamais `redirectTo`, « / » des 5 applications) ; parcours e2e « iPad » : chaque application se connecte, ouvre son module, « / » et une page d'un autre module sans erreur 500.

### Ajouté (refus Apple 1.5, 2.3 et 3.1.1, 16/12/2026)
- **Page `/assistance`** (publique, aussi ouverte dans les applications) : e-mail et téléphone de contact, les 5 applications, questions fréquentes (connexion, mot de passe oublié, hors connexion, suppression du compte). Adresse « Support URL » des 5 fiches.
- **Fiches des stores** (`mobile/store/*.md`) : adresses sur altair.paris, plus aucun lien de création de compte (« Connectez-vous avec le compte ALTAIR de votre restaurant »).
- **Pages juridiques dans une application** : le lien « Créer un compte » n'est plus affiché ; lien « Assistance » ajouté partout.
- Aucune migration. Limites : K-543.

## [0.498.0] — 16/12/2026 — Journal « qui a fait quoi » : adresse IP effacée après 1 an

### Modifié (choix de Jonas par carte, 16/12/2026 : « Ne plus la garder après 1 an »)
- **Adresse IP du journal d'audit effacée 1 an après l'action**, chaque nuit avec les durées de conservation (20 000 lignes au plus par nuit). Le reste de la ligne (qui, quoi, quand, avant/après, navigateur) est gardé comme preuve.
- **Le journal reste inviolable** : la seule modification permise en base est « IP → vide » sur une ligne de plus d'un an, intacte, toutes les autres colonnes inchangées (garde `altair_audit_log_guard`, durée inscrite en base). L'empreinte de la ligne sans l'IP (`content_hash`) est calculée avant l'effacement ; la vérification de nuit du journal la contrôle, le chaînage des lignes ne change pas.
- **Durées de conservation** (Administration › Mes données) : la règle est écrite sur la page.
- Migration 0244 (`audit_log.ip_erased_at`, `audit_log.content_hash`, fonctions `altair_audit_erase_ips` et `altair_audit_verify`). Tests : `tests/integration/journal-ip.test.ts`. Décision : ADR-309. Limites : K-542.

## [0.497.0] — 16/12/2026 — Base de données, lot 6 : renforts de sécurité

### Ajouté (chantier Base de données, lot 6 sur 6, dernier lot)
- **Garde de la base chaque nuit** (à partir de 4 h, étape « garde de la base » du planificateur) :
  - **Cloisonnement des restaurants** : chaque table qui porte `organization_id` (sauf les 4 tables partagées) doit avoir la sécurité par ligne active, la politique `tenant_isolation` intacte (rôle `altair_tenant`, filtre `altair_current_org()`) et aucune autre politique ; le rôle `altair_tenant` ne doit pas pouvoir contourner le cloisonnement. Un écart fait échouer l'étape : le signal de vie extérieur (Healthchecks.io) passe en échec et prévient par e-mail, la supervision l'affiche en panne.
  - **Délai des requêtes** vérifié (30 s par défaut, 2 min au plus).
  - **Taille et croissance de chaque table** mesurées chaque jour (`db_table_stats`, gardées 400 jours) ; avertissement si une table prend plus de 1 Go en 7 jours ou triple au-delà de 100 Mo.
- **Supervision** (Admin ALTAIR › Site) : ligne « Cloisonnement et croissance de la base ».
- **Admin ALTAIR › Base de données › Santé** : dernier contrôle de la nuit, problèmes, avertissements, tables qui grossissent le plus sur 7 et 30 jours.
- **SECURITY.md** : les 4 tables partagées hors cloisonnement et pourquoi, délai des requêtes, garde de nuit.
- Migration 0243 (`db_guard_runs`, `db_table_stats`, tables de la plateforme). Tests : `tests/integration/db-guard.test.ts`. Décision : ADR-308. Limites : K-541.
## [0.496.0] — 16/12/2026 — Expérience utilisateur, lot 5 : plus vite pour les pros

### Ajouté (audit UX/UI du 15/12/2026, lot 5 ; autorisation totale de Jonas pour les lots UX, recherche acceptée le 15/12)
- **UX-05 Recherche discrète** : une loupe dans l'en-tête (ordinateur et tablette) et **Ctrl K** (⌘ K sur Mac) ou **/** ouvrent une fenêtre qui cherche les pages du menu, puis salariés, fournisseurs, produits, fiches techniques… avec les mêmes droits que `/recherche` (action serveur `quickSearchAction`) ; flèches, Entrée, Échap ; « Tous les résultats » mène à `/recherche`. Aucun résultat ne mène à une page masquée ni, pour un restaurant, aux écrans de la centrale d'achat (`openSearchGroups`, aussi appliqué à `/recherche`). Rien pour un salarié, une tablette ou une application des stores.
- **UX-33 Raccourcis clavier** (facultatifs, inactifs pendant la saisie) : N = le bouton « Nouveau… » de la page, G puis G/H/R/A/F/M = Accueil, HACCP, RH & Planning, Achats, Finance, Marketing, ? = aide des raccourcis.
- **UX-34 « Vos pages »** : sur l'accueil, sous « À faire », les 4 dernières pages du menu ouvertes (gardées sur l'appareil, par personne, sans réglage ; une page dont le droit a été retiré disparaît).
- **UX-35 Accueil selon l'heure** : à niveau égal, les tâches utiles au moment passent devant (avant 11 h réceptions et relevés ; 11-15 h et 18-23 h HACCP et équipe ; sinon équipe et finance). La règle est écrite sous le titre (« Trié pour le service du midi : HACCP et équipe d'abord ») ; « Urgent » reste en tête, aucune tâche masquée.
- Tests : `tests/unit/plus-vite.test.ts`, `tests/unit/home-todo.test.ts` (ordre selon l'heure). Aucune migration. Décision : ADR-307. Limites : K-540.

## [0.495.0] — 16/12/2026 — Expérience utilisateur, lot 4 : écrans de terrain au téléphone

### Modifié (audit UX/UI du 15/12/2026, lot 4 ; autorisation totale de Jonas pour les lots UX)
- **UX-25 Équipe au téléphone** : la recherche puis un bouton « Filtres · n » (les 5 listes s'ouvrent dessous), une carte par salarié (initiales, nom, établissement et équipe, accès, invitation), « Ajouter » flottant au-dessus de la barre du bas ; Registre et Importer sous la liste. Tableau inchangé à l'ordinateur.
- **UX-31 Alertes du planning** : « ⚠ 4 alertes » à côté de « Publier la semaine », vers la liste des alertes (rappel, jamais bloquant : le porteur planifie librement).
- **UX-38 Boutons du planning** : « Envoyer à signer » avec un pictogramme au lieu de l'émoji ; « Chiffres » et « Imprimer » écrits en toutes lettres sur grand écran.
- **UX-28 Accueil** : la même tâche dans plusieurs restaurants tient sur une ligne (« Brasserie Démo (2), Café Démo »), durées additionnées, échéance la plus proche (`groupAcrossPlaces`).
- **UX-30 Mon argent** : bénéfice et chiffre d'affaires en grand, les autres chiffres en cartes compactes ; « Liquide » devient « Boissons (coût) ». Calculs inchangés.
- **UX-32 Accueil Achats** : « Bonjour. » en 28 px au téléphone.
- **UX-27 Opérations bancaires** : 50 opérations par page au lieu de 100.
- Déjà en place, vérifié : le planning au téléphone s'ouvre sur la vue Jour (RH-005) ; « Démarrer » disparaît après la première commande.
- Tests : `tests/unit/home-todo.test.ts` (regroupement). Décision : ADR-300. Limites : K-532.
## [0.494.0] — 16/12/2026 — RH : plus d'entretiens

### Retiré (Jonas, 15/12/2026 : « Entretiens tu peux enlever ces des choses inutile et pas obligatoire »)
- Onglet RH › Contrôle › Entretiens retiré ; `/rh/entretiens` renvoie au suivi RH (`src/app/(app)/rh/entretiens/layout.tsx`). Code, services et entretiens déjà saisis gardés.
- Plus d'alerte « Entretien professionnel » dans RH › À surveiller ni dans « À faire » de l'accueil (`watchItems`, `src/lib/team/rh.ts`).
- Type de document « Compte rendu d'entretien » retiré de la liste d'ajout de la fiche salarié (les documents déjà classés gardent leur libellé).
- Rappel donné au porteur : l'entretien de parcours professionnel reste une obligation de l'employeur (C. trav. L6315-1, loi 2025-989) ; la décision de ne plus le suivre dans ALTAIR est la sienne.

## [0.493.0] — 16/12/2026 — Base de données, lot 5 : cube de données

### Ajouté (chantier Base de données, lot 5 sur 6)
- **Admin ALTAIR › Base de données › Cube** (`/plateforme/base-de-donnees/cube`, super-administrateur seulement) : croise deux dimensions au choix sur un sujet, toutes organisations, sur 1 à 24 mois, avec filtre par client.
  - **Activité (journal)** : client, restaurant, mois, jour de la semaine, domaine, action, type de fiche, canal, rôle ; écritures ou personnes.
  - **Achats commandés** : client, restaurant, mois, jour, fournisseur, statut ; montant HT en € ou nombre de commandes (annulées exclues).
  - **Relevés HACCP** : client, restaurant, mois, jour, équipement, conforme, sonde ou à la main ; relevés ou non conformes.
  - **Heures planifiées** : client, restaurant, mois, jour, équipe ; heures (pause déduite) ou shifts.
- Totaux de ligne, de colonne et général calculés par PostgreSQL (GROUPING SETS), au centime près ; écran limité à 300 × 24, **export Excel** complet (journalisé, `platform.db_cube_export`).
- Lecture seule (transaction READ ONLY), aucune donnée personnelle (ni salarié, ni client du restaurant), organisations de démonstration exclues.
- Tests : `tests/integration/db-cube.test.ts`. Aucune migration. Décision : ADR-306. Limites : K-538.

## [0.492.0] — 16/12/2026 — Fournisseurs prévenus quand leur facture est payée

### Ajouté (demande de Jonas du 16/12/2026 : « ça envoie un mail au fournisseur que la facture a été payée », ALTAIR complète Pennylane)
- **Finance › À payer › Fournisseurs prévenus** (`/finance/a-payer/fournisseurs-prevenus`) : interrupteur général (éteint par défaut, droit `pennylane.write`), exemple de l'e-mail, liste des fournisseurs avec l'adresse utilisée (e-mail de la fiche Achats, sinon celui des commandes) et « Exclure / Inclure », journal des 200 dernières factures payées vues avec l'état de l'e-mail.
- **Détection** (`src/lib/services/supplier-payment-notices.ts`, étape du planificateur « avis de paiement fournisseurs » juste après la lecture de Pennylane) : facture Pennylane passée « payée » (dans Pennylane ou virement rapproché) ; virement sortant lu dans les transactions Pennylane qui règle exactement une facture encore à payer (montant au centime, nom du fournisseur dans le libellé, après la date de facture, sans ambiguïté) ; établissement sans Pennylane : facture d'achat ALTAIR marquée payée (relevé importé ou à la main).
- **Garde-fous** : une ligne par facture (index unique), donc jamais deux e-mails ; factures d'un même fournisseur regroupées dans un e-mail ; à l'activation et pour chaque nouvel établissement, l'historique est rangé « Payée avant l'activation » sans e-mail ; facture de plus de 180 jours jamais prévenue ; même numéro déjà prévenu par une autre source ignoré ; fournisseur inconnu, exclu ou sans e-mail : rien ne part, la raison est au journal. L'e-mail part de la boîte du restaurant, sinon de la boîte d'envoi d'ALTAIR (« <Restaurant> via ALTAIR », quotas existants).
- Tables `supplier_payment_notice_settings` et `supplier_payment_notices`, colonne `suppliers.payment_notice_enabled` (migration 0241, RLS).
- Tests : `tests/integration/avis-paiement-fournisseurs.test.ts`, `tests/unit/avis-paiement.test.ts` (transport « log » : aucun e-mail réel). Décision : ADR-305. Limites : K-537.

## [0.491.0] — 16/12/2026 — Base de données, lot 4 : module Base de données dans l'Admin ALTAIR

### Ajouté (chantier Base de données, lot 4 sur 6 ; « Garder ma base, lancer les 6 lots », Jonas, 15/12/2026)
- **Admin ALTAIR › Base de données** (`/plateforme/base-de-donnees`, super-administrateur seulement, 404 sinon) :
  - **Vue d'ensemble** : taille de la base, tables, liens, colonnes personnelles ; **carte** en 8 domaines (Comptes et sécurité, Structure, RH et planning, HACCP et hygiène, Achats et stocks, Finance et ventes, Clients et marketing, Outils) avec leurs plus grosses tables et les liens entre domaines ; liste des tables filtrable (domaine, nom, données personnelles) et triable.
  - **Fiche d'une table** : colonnes (type, obligatoire, lien, donnée personnelle ou secret), tables qui en dépendent, index et contrôles, déclencheurs, aperçu des 20 dernières lignes, derniers événements du journal.
  - **Sources** : connecteurs par logiciel (clients, connectés, erreurs, dernière lecture) et canaux d'écriture des 30 derniers jours.
  - **Qui a fait quoi** : journal de toutes les organisations, filtre par client et par action, état des chaînes contrôlées chaque nuit.
  - **Santé** : les règles du test `db-regles` mesurées en direct sur la base en ligne (index, flottants, argent, fuseau, dates, cloisonnement, domaines), journal intact, conservation appliquée ; dernières fiches ouvertes.
- **Lecture seule garantie par PostgreSQL** : chaque lecture est une transaction `READ ONLY` (toute écriture refusée par la base), 5 s au plus.
- **Données personnelles jamais lues** : pour une colonne personnelle ou secrète, la base ne renvoie que « rempli ou vide » (catalogue `src/lib/platform/db-catalog.ts`, 284 colonnes personnelles et 45 secrètes repérées).
- **Chaque fiche ouverte est inscrite au journal** de la plateforme (`platform.db_view`, une fois par heure et par table).
- Tests : `tests/integration/db-explorer.test.ts`, `tests/unit/db-catalog.test.ts`. Aucune migration. Décision : ADR-304. Limites : K-536.

## [0.489.0] — 16/12/2026 — Base de données, lot 3 : durées de conservation (RGPD)

### Ajouté (chantier Base de données, lot 3 sur 6 ; durées validées par Jonas le 16/12/2026 : « Oui, ces durées »)
- **Durées de conservation appliquées chaque nuit** (à partir de 2 h, une fois par 20 h par organisation) : 13 règles (`src/lib/privacy/retention.ts`). Ancien salarié 5 ans après la sortie puis anonymisé (fichiers et signatures effacés) ; IBAN et n° de sécurité sociale effacés 6 ans après la sortie ; pointages 3 ans ; signatures de planning et du règlement 5 ans ; candidats 2 ans ; clients 3 ans sans visite puis anonymisés ; prospects 3 ans ; devis acceptés 10 ans puis anonymisés, autres devis 3 ans ; réservations 3 ans puis anonymisées ; liste d'attente 3 mois ; destinataires marketing et envois WhatsApp 3 ans ; téléchargements 1 an. Appareils connus 12 mois et limites de connexion 24 h nettoyés.
- **Préavis de 30 jours** : rien n'est effacé sans que les membres qui gèrent la vie privée aient été prévenus au moins 30 jours avant (centre de notifications, sujet « Sécurité du compte », rappel chaque semaine ou si le nombre augmente).
- **Administration › Mes données › Durées de conservation** (`/administration/donnees/conservation`) : chaque règle, sa durée, sa source, ce qui part bientôt, le dernier passage ; « Garder cette fiche » avec une raison (litige, contrôle) et « Ne plus garder ».
- Chaque application, chaque fiche gardée ou relâchée est écrite au journal (nombre et identifiants, jamais de donnée personnelle). Le journal lui-même n'est jamais touché.
- Tables `retention_holds` et `retention_states`, colonne `employees.anonymized_at` (migration 0240, RLS).
- Tests : `tests/integration/retention.test.ts`. Décision : ADR-302. Limites : K-534.

## [0.488.0] — 16/12/2026 — Audit du code, lot 6 : tests et applications

### Modifié (audit du code du 15/12/2026, C-19, C-20, C-23, C-24)
- **C-19 Parcours de bout en bout par module** : le script unique de 3 893 lignes devient 13 fichiers dans `tests/e2e/parcours/` (accès, pilotage, achats et stocks, équipe et planning, appareils, HACCP, salle et réservations, banque, commercial, marketing, droits, studio et conformité, service et RH), les mêmes 94 scénarios dans le même ordre. `tests/e2e/smoke.mjs` les lance, affiche un bilan par module, écrit un tableau par module dans la page du run de la CI et un rapport JUnit (`E2E_JUNIT`). Relance ciblée : `E2E_ONLY=06-haccp pnpm test:e2e` (les modules dont il dépend sont ajoutés tout seuls). Outils communs dans `tests/e2e/lib.mjs`.
- **C-20 Couverture des tests** : mesurée à chaque CI (`@vitest/coverage-v8`) sur les 4 morceaux puis fusionnée par un travail « couverture » ; résumé dans la page du run et plancher vérifié (`scripts/coverage-floor.mjs`) : un recul bloque la mise en ligne. Première mesure en CI (16/12) : lignes 63,78 %, instructions 61,06 %, fonctions 54,31 %, branches 47,87 % ; planchers fixés 1 à 2 points en dessous (62 / 60 / 53 / 46). En local : `pnpm test:coverage`. 8 services sans test direct sont maintenant testés (`tests/integration/services-sans-test.test.ts`) : garde des mois clos, articles connus, rôle centrale d'achat, compte technique des appareils HACCP, changement de société, mots-clés des réponses aux avis, photo de preuve, accueil « À faire ».
- **C-23 Applications dans l'émulateur** : les applications HACCP et POINTEUSE sont installées et lancées dans un émulateur Android à chaque changement des applications et chaque lundi : ouverture d'ALTAIR sur le module (page de connexion du site), page « Pas de connexion » en mode avion, aucun plantage (`tests/mobile/emulateur.sh`, travail « Émulateur Android » de `mobile.yml`).
- **C-24 Notifications Apple** : le correctif de la PR #449 (paramètre `limit` refusé par App Store Connect) est repris dans `mobile/scripts/apple-register.mjs`.
- Admin ALTAIR › Développeurs : nouvelle évaluation de la note après le lot 6.
- Décision : ADR-303. Limites : K-535.

## [0.485.0] — 15/12/2026 — Audit du code, lot 5 : accueil du développeur

### Ajouté (audit du code du 15/12/2026, C-03, C-04, C-16, demande de Jonas du 15/12 : « accueil du développeur à intégrer pour admin aussi comme module »)
- **Admin ALTAIR › Développeurs** (`/plateforme/developpeurs`, super-administrateur seulement, 404 sinon) : « Par où commencer » (README, Architecture, Contribuer, règles), note de qualité du code par axe (audit 67/100 → 78/100 après les lots 1, 2, 3 et 5), mesures du code de la version en ligne (fichiers, lignes, pages, services, cas de test, migrations, `any`, exceptions de lint sans raison, gros fichiers), carte du code par bloc avec son rôle, taille de chaque module, plus gros services, liste de tous les documents avec lien vers le dépôt.
- **Carte du code** : `pnpm code:map` (`scripts/code-map.ts`, `src/lib/platform/code-map-build.ts`) mesure le dépôt ; lancée dans le Dockerfile après le build, jamais commitée (`code-map.json`). Absente : la page affiche « Donnée manquante ».
- **CONTRIBUTING.md** : branche, règles d'écriture, vérifications, fichiers à mettre à jour à chaque version, suivi du déploiement.

### Modifié
- **C-03 README** réécrit : ce que fait ALTAIR aujourd'hui, démarrage, commandes, où trouver quoi (il décrivait encore la « Phase 0 + 1 » et la double authentification).
- **ARCHITECTURE.md** à jour : schéma des couches, carte des dossiers, versions, flux d'une requête, RLS et journal.
- **C-16 Documentation rangée** : 28 documents à la racine → 16 ; produit, règles, exploitation et historique dans `docs/` (`docs/README.md`), liens corrigés partout (un test vérifie chaque lien relatif).
- **C-04 AGENTS.md** : plus d'« accord permanent » de mise en ligne pour Codex ; la règle est la même pour tous les agents (accord du porteur pour chaque lot, depuis le 2 décembre).
- Tests : `tests/unit/developer-docs.test.ts`. Décision : ADR-301. Limites : K-533.

## [0.483.0] — 15/12/2026 — Audit du code, lot 3 : écrans React propres

### Modifié (audit du code du 15/12/2026, C-06, C-12, C-14, C-15, C-25)
- **C-06 Écrans React** : les 127 avertissements ESLint corrigés (état recopié dans un effet, refs lues à l'affichage, heure lue au rendu, dépendances manquantes). Règles React et Next.js remises en **erreur**, `pnpm lint` à `--max-warnings 0`. Outils partagés dans `src/lib/react/` : `useChanged` (remise à zéro quand une valeur change), `useStored`/`writeStored` (réglages gardés sur l'appareil, mis à jour dans tous les onglets), `useClientValue`/`useNowSecond` (valeurs du navigateur sans second rendu), `useUrlToken` (jeton des liens reçus par e-mail), `useLatest`, `useLoadedImage`, `useRevokeDropped`, `downloadFile`. 7 effets de synchronisation externe (envois hors ligne, panier partagé, lecture d'étiquette) gardés avec leur raison écrite sur la ligne.
- **C-15 Images** : une seule balise `Img` (`src/components/ui/img.tsx`) documente pourquoi ALTAIR n'utilise pas l'optimiseur d'images (images privées, aperçus locaux, captures déjà en WebP) ; liens internes en `Link`, modèles CSV en `download`.
- **C-12** : plus aucun écran ne lit ni n'écrit la base directement : opération bancaire (`getBankTransaction`), sondes (`sensorsDemoMode`), changement de société (`moveSessionToOrganization`, membre vérifié en base). Liste d'exceptions du test d'architecture vide.
- **C-25 Erreurs** : page d'erreur par module (HACCP, Achats, Planning, Équipe, Pointeuse, Finance, Banque, Stocks, Fiches techniques, Réservations, RH, Admin ALTAIR, Marketing, Affichage, Ma carte) avec « Réessayer » et « Retour au module », et dernier filet `global-error.tsx`.
- **C-14 Journal** : en production, chaque message du serveur est une ligne JSON (`t`, `level`, `scope` tiré de « [module] », `msg`, `err`) ; `src/lib/log.ts`, branché au démarrage.

### Corrigé
- Plan de salle, Ma carte, borne de pointage : plus d'écriture de référence pendant l'affichage (`useLatest`). Ma carte : l'indicateur « modifications non enregistrées » suit un état, plus une référence.
- Décision : ADR-299. Limites : K-531.
## [0.482.0] — 15/12/2026 — Expérience utilisateur, lot 2c : un seul choix du restaurant, fil d'Ariane, sommaire de l'administration

### Modifié (audit UX/UI du 15/12/2026, lot 2 « Une seule navigation », dernière étape ; autorisation totale de Jonas pour les lots UX)
- **UX-10 Un seul choix du restaurant** : le bouton « Restaurant » des applications est aussi dans l'en-tête du site (ordinateur et tablette). L'en-tête montre le restaurant de la page ouverte ; un restaurant choisi avec le sélecteur d'une page devient le choix retenu par tous les modules (`src/proxy.ts`, `establishmentFromQuery`, « choix=1 »), un simple lien ne change rien ; quand l'en-tête montre un restaurant précis, le choix répété dans la page disparaît. Au téléphone, le choix fait dans une page suit d'un module à l'autre. Le choix n'est lu que s'il s'agit d'un établissement accessible au compte (inchangé).
- **UX-09 Fil d'Ariane** : sur une page de détail (une commande, un salarié, un fournisseur ouverts…), « Module › Page › Sous-page » au-dessus du titre, tiré de la navigation (`Breadcrumbs`) ; au téléphone, « ‹ page parente » en 44 px.
- **UX-08 Administration** : la page commence par un sommaire de 6 cartes (Sociétés, Établissements, Membres et accès, Journal d'audit, Mes données, Mon compte) ; « Mon compte » passe en bas de la page (il est aussi dans le menu de la pastille).
- Tests : `tests/unit/choix-restaurant.test.ts`. Décision : ADR-298. Limites : K-530.

## [0.480.0] — 15/12/2026 — Expérience utilisateur, lot 2b : les pages du module dans la colonne de gauche

### Modifié (audit UX/UI du 15/12/2026, lot 2 « Une seule navigation », deuxième étape ; autorisation totale de Jonas pour les lots UX)
- **UX-01 Plus d'onglets dans la page** : à l'ordinateur, les pages d'un module (HACCP, Pointeuse, RH, Inventaire, Fournisseurs et prix, Suivi, Recettes, Mon argent, Trésorerie, Google, Instagram, Facebook…) s'affichent dans la colonne de gauche, sous l'entrée ouverte (`SubPagesList`, `src/components/shell/sub-pages.tsx`). Les onglets ne restent dans la page que si la colonne est repliée en icônes. Au téléphone et sur tablette en portrait, un seul bouton « Page ▾ » ouvre la liste des pages du module (`SubNav`). RH : les 5 groupes puis leurs pages dans la colonne, toutes les pages RH dans le bouton du téléphone.
- **7 entrées au plus par module** : Marketing passe de 12 à 7 (« Clients et newsletter », « Réseaux sociaux » avec Instagram, Facebook, WhatsApp ; Référencement rangé dans Google), Achats regroupe « Réglages » et « Tablettes et téléphones », Finance range Pennylane dans Trésorerie (`groupEntries`, `src/lib/shell/categories.ts`).
- **UX-06 Filtres en pastilles** : « Toutes 12 · À recevoir 4… » (Réceptions, Commandes, Inventaires, Pertes, Fournisseurs, Mercuriales, Meilleur prix), filtres des factures, des avis Google et des clients : une seule forme, des pastilles avec leur nombre (`FilterChips`), distinctes des pages.
- **UX-07 Doublons** : Trésorerie et Pennylane n'apparaissent plus à la fois à gauche et en onglets ; Référencement n'a plus deux entrées.
- Aucune adresse ne change, aucun droit ne change : la liste vient toujours de `navigationFor`.
- Tests : `tests/unit/une-seule-navigation.test.ts`. Décision : ADR-297. Limites : K-529.

## [0.479.0] — 15/12/2026 — Expérience utilisateur, lot 2a : une seule navigation (en-tête et barre du bas)

### Modifié (audit UX/UI du 15/12/2026, lot 2 « Une seule navigation », première étape ; autorisation totale de Jonas)
- **UX-04 Accueil dans le menu** : « Accueil » en tête des catégories (ordinateur) et du menu (téléphone) ; sur l'accueil, la colonne de gauche liste « Mes modules » au lieu des pages HACCP.
- **UX-03 Module en cours ▾** : au téléphone et sur tablette en portrait, la bande de catégories qui défilait (« ning », « nats ») est remplacée par un bouton au nom du module, qui ouvre la liste des modules (lignes de 56 px).
- **UX-02 Une barre du bas par module** : HACCP (Aujourd'hui, Relevés, Livraisons, Nettoyage) et Marketing (ses 4 premières pages) ont leur barre, comme RH, Achats et Finance ; une fonction de terrain dont la barre contient déjà HACCP (cuisine) garde la sienne. Le dernier onglet s'appelle « Plus » partout et ouvre le menu ; dans Achats, l'onglet central s'appelle « Achats » et « Plus » est ajouté. Largeur des onglets selon leur libellé (plus de « Comma… »).
- **UX-29 Menu du compte** : la pastille aux initiales ouvre « Mon compte », « Aide » et « Se déconnecter » en toutes lettres ; l'icône de déconnexion collée à la pastille disparaît de l'en-tête (au téléphone, la déconnexion reste aussi en bas du menu).
- Décision : ADR-296. Limites : K-528.

## [0.477.0] — 15/12/2026 — WhatsApp : annonces gratuites seulement

### Retiré (Jonas, 15/12/2026 : « je veux que le META gratuit des 500 messages par mois max », « du coup enlève les messages promotionnels »)
- Marketing › WhatsApp : l'envoi automatique par l'API Cloud de Meta (payant à chaque message promotionnel) est retiré : connexion du compte Meta, choix du modèle, plafond mensuel, derniers envois, action d'envoi, étape « WhatsApp » du planificateur, `src/lib/whatsapp/cloud.ts`. ALTAIR n'envoie plus rien sur WhatsApp.
- Restent : l'annonce préparée (aussi depuis un événement du calendrier) ouverte dans l'application WhatsApp Business, le bouton « Écrire sur WhatsApp » de la page de réservation, et le nombre de clients d'accord.
- Données gardées : tables `whatsapp_settings` et `whatsapp_sends` inchangées (aucune migration), export RGPD et effacement du client inchangés. ADR-293, K-523.
- Tests : `tests/unit/whatsapp-rules.test.ts`, `tests/integration/reservations-google-whatsapp.test.ts`.
## [0.476.0] — 15/12/2026 — Vitesse lot 2 : des pages qui ne ralentissent pas avec l'historique

### Amélioré (test de charge 20 restaurants × 20 salariés, base vieillie de 12 mois ; Jonas, carte « Les 4 lots, un par un »)
- Planning : compteurs d'heures depuis le 1er janvier et moyenne sur 12 semaines calculés en un passage par salarié (et non un parcours de toute l'année par salarié et par semaine), seules les colonnes utiles lues (`cumulativeBalances`, `src/lib/services/planning.ts`). Page à vide 650 → 250 ms.
- Commandes : 100 plus récentes par défaut, « Voir toutes les commandes » ou une recherche les affiche toutes (`listOrders` accepte `limit`) ; page 4,6 Mo → 0,4 Mo. Formateurs de dates créés une fois.
- Réceptions : une commande jamais réceptionnée depuis plus de 60 jours quitte la page et est comptée, avec un lien vers Commandes « À recevoir » (`STALE_DAYS`, `receptionsByDate`).
- Accueil Achats : plus de lecture de tout l'historique des commandes (compteurs par statut).
- Stock en continu (Commander, Stocks) : entrées totalisées par produit dans la base (`purchaseMovementTotals`) au lieu de relire toutes les lignes reçues.
- Derniers prix (Commander, accueil) : un seul prix par produit et par source (`DISTINCT ON`, `lastPrices`).
- Bénéfice, Mon argent : masse salariale lue une seule fois par page (`payrollCostInputs` mis en cache le temps de la requête), colonnes utiles seulement.
- Mesure en plein service (220 appareils) : clic médian 1,9 s → 0,12 s, clics > 2 s 49 % → 5 %, 0 erreur. Sans migration. Test ajouté dans `tests/integration/achats-module.test.ts`.

## [0.475.0] — 15/12/2026 — Expérience utilisateur, lot 1 : lisible et touchable

### Modifié (audit UX/UI du 15/12/2026, 63/100 ; Jonas : « Les 5 lots, un par un », puis autorisation totale de mise en ligne)
- **UX-11 Plus rien sous 12 px** : 685 tailles écrites en dur (9, 10, 11, 12 px) passent à `text-xs` (12 px), 519 `text-[13px]` au nouveau jeton `text-meta` (13 px). Sur ordinateur, le zoom de densité ne réduit plus les petits textes : `text-xs`, `text-meta` et `text-sm` s'affichent à 12, 12,5 et 13 px réels (`globals.css`). Pastilles de nombre agrandies (20 px). Libellés des graphiques (banque, chiffre d'affaires, refroidissement, avis) à 12.
- **UX-12 / UX-13 Au doigt** (`@media (pointer: coarse)`, téléphone et tablette quelle que soit la largeur, iPad paysage compris) : boutons 48 px (petits 44), champs 48 px, tout bouton, lien-bouton, liste, onglet et repli au moins 44 × 44 px, cases à cocher 24 px, liens texte isolés (« ← Retour ») avec une zone de 44 px sans changer la mise en page. Souris inchangée ; une grille dense peut s'exclure (`data-dense`).
- **UX-14 Zoom rendu au site** (accord de Jonas du 15/12, revient sur le 07/12) : pincement possible dans le navigateur ; toujours bloqué sur les tablettes appairées et dans les applications des stores (`generateViewport`, `src/app/layout.tsx`).
- **UX-16** : la pastille « ? » (`Hint`) fait 24 px avec une zone de toucher de 44 px ; le planning explique ses compteurs (planifiées | réalisées | écart, Bande/Cpt, RC, ⚠) par une pastille « ? » et des libellés lus par les lecteurs d'écran.
- **UX-15 Accessibilité** : tableaux qui défilent atteignables au clavier (`ScrollRegions`, seulement s'ils débordent), photo du bon de réception nommée, bouton Fournisseurs et Imprimante nommés, contraste « majeur » de la visite blanche, des affichages non applicables et de la carte de chaleur des ventes, liste de définitions de la masse salariale, liens soulignés dans l'aide des applications, cibles des permissions et du commentaire de relevé.

### Ajouté
- **UX-36 Contrôle automatique** : `pnpm test:a11y` échoue aussi sur un texte affiché sous 12 px et, au téléphone, sur une cible sous 24 px ; règles WCAG 2.2 AA et `meta-viewport` réactivées ; 16 pages de plus à l'ordinateur, 6 au téléphone. Contrôle complet chaque nuit (`.github/workflows/ux-nuit.yml`, `A11Y_FULL=1` : toutes les pages atteintes par les liens, ordinateur et téléphone), sans mise en ligne.
- Mesures avant/après sur 253 pages : texte sous 12 px affichés 31,2 % → 0,5 % (ordinateur), 22,3 % → 0,2 % (téléphone), le reste dans des miniatures d'affiches (SVG) ; cibles sous 44 px au téléphone 75,6 % → 6,3 % ; 0 débordement horizontal avant comme après. Décision : ADR-291. Limites : K-525.
## [0.473.0] — 15/12/2026 — Achats : lecture des bons de livraison, unités et fûts en litres

### Corrigé (Jonas, 15/12/2026 : « il lit mal le bon, il différencie pas les unités de mesure » ; « 90 litres pour 3 fûts » ; priorité absolue)
- Lecture du bon (`src/lib/ocr/delivery-note-text.ts`) : unité collée ou non au nombre (« 90L », « 3 fûts », « 2 sacs », « 500 g »), nouvelles unités (fût, BIB, caisse, pack, sac, seau, bidon, boîte, barquette, plateau, filet, lot, sachet), contenance gardée dans le libellé (« FUT BIERE 30L », « FARINE 25KG », « COCA 6X1,5L »).
- Conversion vers l'unité de stock (`toStock`, `src/lib/finance/document-match.ts`) : g→kg, cl→L ; colis, carton, fût, sac… × le conditionnement ; à défaut × la contenance du libellé ; L ou kg ÷ la contenance d'un produit compté au fût ; sans unité écrite, 3 lu pour 90 L attendus en fûts de 30 L = 3 fûts. Poids ↔ volume jamais deviné.
- Contrôle : la quantité lue sur le bon s'affiche sous la quantité convertie.
- « Retirer ce bon de livraison » sur la commande (photo ratée, mauvais document), inscrit au journal.

### Ajouté
- « Compter en L » (ou en kg) sur la fiche d'un produit compté au fût, au BIB, au sac… dont la contenance est connue : unité de stock L, conditionnement « Fût » de 30 L, offres et commandes pas encore reçues converties au même montant (`src/lib/services/product-content-unit.ts`). Une offre déjà au colis de 30 n'est pas multipliée deux fois. Inventaires et réceptions passés inchangés.
- Tests : `tests/unit/bon-unites.test.ts`, `tests/integration/futs-en-litres.test.ts`. Sans migration.

## [0.472.0] — 15/12/2026 — Achats : plus de rappels « à commander »

### Retiré (Jonas, 15/12/2026 : « tout ce qui est lié à commandes ça sert à rien, on sait ce qu'on doit commander et quand »)
- Accueil « À faire » : plus de tâche « Commander <fournisseur> » (`src/lib/services/home-todo.ts`).
- Accueil Achats « À faire maintenant » : plus de « Commander <fournisseur> » ni de bouton « Comme d'habitude » ; restent les livraisons du jour et en retard.
- Notification du matin « fournisseurs à commander aujourd'hui » : retirée du planificateur (la catégorie garde les commandes récurrentes).
- Restent : « Recevoir <fournisseur> », avoirs à relancer, hausses de prix, commandes à valider ; « D'habitude » dans Commander.
- Aucune migration.
## [0.471.0] — 15/12/2026 — Audit du code, lot 2 : grand ménage

### Corrigé
- **Redirections internes** : les retours de connexion Google, Meta, Canva et Gmail, le bouton « Réserver » de Google et la sortie du proxy construisaient l'adresse depuis la requête, ce qui donnait `http://0.0.0.0:3000/…` sur le serveur autonome. Nouveau `redirectTo` (`src/lib/http/redirect.ts`) : adresse relative ; un test empêche le retour de l'ancien motif.
- **C-21 SQL** : les dates et identifiants d'organisation passent en paramètres dans l'export d'organisation et le partage contrôleur HACCP (plus de valeur interpolée dans `sql.raw`).

### Modifié
- **C-05 Serveur allégé** : 551 → 268 Mo (traçage limité aux fichiers réellement servis, `turbopackIgnore` sur les chemins lus à l'exécution), 0 avertissement de traçage au build.

### Ajouté
- **C-07 Code mort contrôlé** : knip (`knip.json`, `pnpm lint:dead`) en CI après ESLint.

### Retiré
- 5 fichiers inutilisés (`bulk-access.tsx`, `header-buttons.tsx`, `pulse.tsx`, `getting-started.tsx`, `tests/e2e/zz-home.mjs`), plus de 150 fonctions et actions serveur jamais appelées, environ 130 exports inutiles.
- Avertissements ESLint plafonnés à 127. Décision : ADR-292. Limites : K-522.
## [0.468.0] — 15/12/2026 — Vitesse lot 1 : Finance rapide avec 20 restaurants

### Modifié (test de charge du 15/12/2026, 20 restaurants × 20 salariés, base vieillie de 12 mois ; Jonas : « Les 4 lots, un par un »)
- **Contrôle des commandes, Factures, À payer** : les lignes attendues (lignes, alias, références) et le dernier bon de livraison de toutes les commandes du tableau sont lus en 4 requêtes groupées (`prefetchExpected`, `prefetchLatestScans`) au lieu de 4 requêtes par commande (jusqu'à ~1 200 requêtes par page avec 300 commandes). Mesuré sur la base de 12 mois : Factures 1 s → 0,25 s au repos ; en plein service, À payer 30 s → 3,8 s et Factures 45 s → 5,8 s (95 % des clics).
- **À payer** : 50 factures par échéance, « Voir les N factures » pour le reste ; seul le statut brut Pennylane est lu (plus la pièce entière). Page 2,2 Mo → 0,45 Mo.
- **Bénéfice** : les deux années de comparaison se calculent en même temps.
- Outils du test de charge par rôle dans `loadtest/` (`seed-20.ts`, `load-20.mjs`, `vieillir-12-mois.py`), base locale uniquement.
- Limites : K-520.

## [0.463.0] — 15/12/2026 — Audit du code, lot 1 : filets de sécurité

### Ajouté (audit du code du 15/12/2026, 67/100 ; Jonas : « Les 6 lots, un par un »)
- **C-01 Règles de code** : ESLint 9 avec `eslint-config-next` (Core Web Vitals, React, hooks React, TypeScript), `eslint.config.mjs`. `pnpm lint` tourne en CI (job `checks`) : 0 erreur, avertissements plafonnés à 129 (`--max-warnings`) ; les règles des écrans React en avertissement sont la dette du lot 3, puis repassent en erreur. Apostrophes françaises du JSX autorisées.
- **C-12 / C-13 Règles d'architecture** vérifiées sur le code (`tests/unit/architecture.test.ts`) : chaque service qui écrit vérifie un droit et filtre par organisation (exceptions écrites avec leur raison) ; les écrans ne lisent ni n'écrivent la base directement (3 fichiers en écart listés, la liste ne peut que rétrécir).
- **C-18 Outils** : `.nvmrc` (Node 24), `.editorconfig`, Dependabot une fois par mois (mises à jour mineures regroupées, 2 propositions ouvertes au plus, majeures exclues).

### Modifié
- **C-22 Node 24 partout** : site, CI, image Docker (`node:24-bookworm-slim`) et applications des stores lisent la même version (`node-version-file: .nvmrc`) ; `/node` 24.
- Fonction serveur `useSupplierForAccount` renommée `linkSupplierToAccount` (ce n'est pas un hook React) ; variables nommées `module` renommées (réservé par Node).

### Retiré
- 77 imports, variables et paramètres inutilisés (code et tests), 4 directives ESLint devenues inutiles, une fonction TOTP morte du parcours e2e.
- Décision : ADR-290. Limites : K-519.

## [0.462.0] — 15/12/2026 — Base de données, lot 2 : qui a fait quoi, partout

### Ajouté (Jonas, 15/12/2026 : « savoir qui a fait quoi » ; lots un par un, chacun avec son feu vert)
- **Historique d'une fiche** : sous le titre d'un salarié, d'un fournisseur, d'une commande, d'un client, d'un équipement ou d'un devis, « Créé par … le … · modifié par … le … · Historique (n) » ; le lien ouvre le journal d'audit filtré sur cette seule fiche (`?ligne=`). Visible avec le droit « Journal d'audit » seulement (`RowHistory`, `rowHistory` dans `src/lib/services/audit-journal.ts`, index `audit_log_entity_idx`).
- **Contrôle du journal chaque nuit** (à partir de 3 h) : la chaîne d'empreintes de chaque organisation est recalculée et sa fin comparée au contrôle précédent (lignes supprimées ou réécrites à la fin = échec). Un échec prévient aussitôt les membres qui voient le journal (sujet « Sécurité du compte ») ; le dernier contrôle s'affiche en haut du journal. Table `audit_chain_checks` (migration 0239, RLS).
- **Journal partout** : le compte technique créé pour une tablette HACCP ou Achats (et son changement de nom) est inscrit au journal. Un test (`tests/unit/audit-coverage.test.ts`) refuse tout nouveau service qui écrit sans journal, sauf exception écrite avec sa raison (données publiques en cache, traces techniques).
- Tests : `tests/integration/audit-lot2.test.ts`, `tests/unit/audit-coverage.test.ts`. Décision : ADR-289. Limites : K-518.

## [0.461.0] — 15/12/2026 — Base de données, lot 1 : une base rangée et homogène

### Modifié (Jonas, 15/12/2026 : « Garder ma base, lancer les 6 lots », PostgreSQL gardé, pas de Supabase)
- **Listes fermées** (`src/lib/db/value-lists.ts`) : types d'établissement, d'équipement, d'absence, de contrat, sources (réservation, candidature, prospect, consentement), types d'événement, photo à la pointeuse, unités d'achat et de rendement. Colonnes typées (`$type`) et contrainte CHECK posée par la migration 0238 seulement si toutes les lignes existantes sont conformes (sinon un avis, rien de cassé).
- **Valeurs rangées avant les contrôles** : unités réécrites (Kg → kg, u → pièce, litre → L…) dans les produits, offres, demandes de prix, fiches techniques et leurs versions ; statuts en minuscules sans espaces ; heures « 9:05 » ou « 09:05:00 » → « 09:05 ».
- **Coordonnées sous une seule forme**, imposées par la base (déclencheur `altair_normalize_contacts`) : e-mail en minuscules, téléphone international (+33612345678), SIRET en chiffres. L'écran affiche toujours « 06 12 34 56 78 » (`formatPhone`, `src/lib/contact.ts`) ; la DPAE repasse au format national.
- **286 index** sur les clés étrangères qui n'en avaient pas (liens suivis sans relire toute la table).
- **Argent** : 10 colonnes passées à 19 chiffres (décimales gardées) (paramètres de masse salariale, retraits et comptages de caisse, coût des interventions et prix d'achat des équipements).
- **Date de création** ajoutée à 6 tables de liens ou de lignes (lignes déjà présentes : date vide, jamais inventée).
- **Tables mortes supprimées** : `haccp_access_codes` ; `shift_swaps` seulement si vide (échanges retirés le 01/12).
- Tests : `tests/integration/db-regles.test.ts` (clés indexées, aucun flottant, argent en 19 chiffres, dates avec fuseau, chaque table datée, contrôles présents, coordonnées rangées), `tests/unit/value-lists.test.ts`, `tests/unit/contact.test.ts`. Décision : ADR-288. Limites : K-517.

## [0.460.0] — 15/12/2026 — Audit Finance, lot 3 : directeur en 10 secondes

### Corrigé (audit Finance du 15/12/2026 ; Jonas : « Les 3 lots, un par un »)
- **F-11** : sur téléphone, dans Finance et Trésorerie, la barre du bas devient Mon argent · Factures · À payer · Trésorerie (`financeTabs` dans `src/components/shell/tab-bar.tsx`).
- **F-20** : Mon argent sur téléphone : cartes deux par ligne (chiffres plus petits), puis une ligne par jour avec CA et bénéfice ; le détail (masse salariale, coût d'achat, pertes) en touchant.
- **F-21** : 9e carte « Bénéfice après impôt » (bénéfice de la carte − impôt estimé de la période) et encadré « En bref » en 4 phrases au plus.
- **F-22** : tableau des factures : connexions, factures Pennylane, numéros et fournisseurs lus en une fois pour toutes les commandes (`prefetchPennylaneInvoices`).
- **F-23** : Mon argent garde 10 minutes les deux années passées ; **F-25** : cache de la balance borné, entrées expirées retirées (`src/lib/cache/ttl.ts`).
- **F-28** : carte Marketing : « Donnée manquante » pour les tickets quand la caisse envoie des ventes regroupées (ticket moyen au-delà de 300 € TTC).
- Tests : `tests/unit/finance-directeur.test.ts`, `tests/integration/my-money.test.ts`. Limites : K-516.

## [0.459.0] — 15/12/2026 — Audit Finance, lot 2 : une seule vérité

### Corrigé (audit Finance du 15/12/2026 ; Jonas : « Les 3 lots, un par un », et « le moins d'import dans ALTAIR »)
- **F-01, F-16, F-30** : une seule **Trésorerie** (`/banque`), lue dans Pennylane (solde, échéancier, TVA, transactions) ; l'ancienne page « Prévision et échéances » y renvoie. Les relevés importés à la main passent en secours (`/banque/releves`) : quand Pennylane répond, le menu n'a plus que Trésorerie, Flux prévus et Pennylane (plus d'« Importer un relevé », d'« Opérations » ni de « Comptes et règles »). Titre « Finance » au lieu de « ALTAIR Banque ».
- **F-09** : Chiffres du comptable : ALTAIR est comparé sur les seuls établissements reliés à Pennylane ; écart écrit en phrase (« ALTAIR compte 500 € de moins que le comptable »).
- **F-10** : nouveau droit « Écrire dans Pennylane » (`pennylane.write`) : propriétaire, administrateur et directeur ; plus le rôle Comptable ni le rôle module Finance. Peut être donné à une personne.
- **F-12** : Mon argent : une colonne au même montant chaque jour (charge du mois répartie) est marquée « moyenne ».
- **F-13** : le total du tableau reprend les cartes du haut, au centime.
- **F-14** : au-delà de +200 %, l'évolution s'écrit « × 4 » (jamais sur une base négative).
- **F-15** : food cost en % du CA nourriture et liquide en % du CA boissons quand la caisse donne les catégories (au moins 95 % du CA rangé), sinon en % du CA total.
- **F-17** : plus de lien « Saisir dans ALTAIR » sur les factures Pennylane absentes d'ALTAIR.
- Tests : `tests/unit/finance-une-verite.test.ts`, `tests/integration/accounting-balance.test.ts`, `pennylane-write.test.ts`. Limites : K-515.

## [0.458.0] — 15/12/2026 — Audit Finance, lot 1 : brancher le vrai Pennylane

### Corrigé (audit Finance du 15/12/2026, 62/100 ; Jonas : « Les 3 lots, un par un »)
- **F-02** : la facture Pennylane ne donne que `{ id, url }` pour le fournisseur ; son nom est lu une fois par fournisseur (`GET /suppliers/{id}`, `syncSupplierNames` dans `src/lib/services/pennylane.ts`), gardé dans la connexion, puis reporté sur les factures.
- **F-03** : Pennylane fictif aligné sur la documentation relue le 15/12/2026 (fournisseur `{id, url}`, lignes sans quantité ni prix unitaire, `invoice_lines` en `{url}`, `archived_at`, `e_invoicing`, `GET /suppliers/{id}`).
- **F-04** : guide du jeton avec les droits exacts (lecture + `supplier_invoices:all` pour contester ou marquer payée) ; badge « Connecté, lecture seule » seulement si Pennylane refuse vraiment une écriture (403).
- **F-05, F-29** : doublon = même numéro chez le même fournisseur seulement (le même montant à quelques jours ne bloque plus une facture légitime).
- **F-06, F-07** : contestation seulement pour une facture électronique ; deux étapes avec confirmation ; « Refuser dans Pennylane » pour un doublon (`refused` + `duplicate_invoice`) ; « Retirer la contestation » (`approved`) ; facture papier : message clair.
- **F-08** : la première lecture après le collage du jeton tourne en arrière-plan (plus de page coupée à 60 s).
- **F-18** : après une lecture complète, factures et transactions relues sur 400 jours seulement (`filter` date `gteq`).
- **F-19** : facture archivée dans Pennylane (`archived_at`) jamais à payer, ni comptée dans les charges, les factures, les prix ou le contrôle des commandes.
- **F-24** : rappel 30 jours avant l'année du jeton.
- **F-26** : balance lue par curseur seulement (plus de paramètre `page` inventé).
- **F-27** : pièce téléchargée seulement depuis une adresse https publique, chaque redirection revérifiée.
- Tests : `tests/integration/pennylane-vraie-api.test.ts`, `pennylane-write`, `pennylane-diagnostic`, `tests/unit/pennylane-client`, `invoice-board`. Limites : K-514.

## [0.457.0] — 15/12/2026 — Finance lot 6 : écrire dans Pennylane, sur un clic

### Ajouté (Jonas, 14/12/2026 18:43 : lots 0 à 6 avec l'écriture dans Pennylane ; accord permanent pour le module Finance)
- **Finance › Factures** : « Contester dans Pennylane » sur une facture en écart ou en doublon, avec le motif proposé (prix, quantité, article facturé…) ; la facture électronique passe « contestée » chez Pennylane (`PUT /supplier_invoices/{id}/e_invoice_status`).
- **Finance › À payer** : « Payée hors Pennylane » pour une facture réglée autrement (`PUT /supplier_invoices/{id}/payment_status`).
- Toujours un clic d'une personne qui a le droit « Banque : gérer », tracé dans le journal ; jamais automatique. `pennylanePut` dans `src/lib/pennylane/client.ts`, service `src/lib/services/pennylane-write.ts` ; registre des intégrations mis à jour (lu le 15/12/2026).
- Tests : `tests/integration/pennylane-write.test.ts`. Limites : K-513.

## [0.456.0] — 15/12/2026 — Finance lot 5 : pertes, marketing et plats en euros

### Ajouté (Jonas, 14/12/2026 : tous les modules reliés entre eux ; accord permanent pour le module Finance)
- **Finance › Mon argent**, trois cases en bas d'écran (`moneyLinks` dans `src/lib/services/my-money.ts`) : pertes par motif en euros face à l'an dernier ; dépenses marketing face au chiffre d'affaires et au nombre de tickets sur trois ans ; cinq plats à revoir après une hausse d'achat (liens vers la fiche technique et les hausses de prix).
- Le coût marketing de chaque année est gardé avec le résultat (`MoneyYear.marketingHt`).
- Tests : `tests/integration/my-money.test.ts` (dépense marketing et liens). Limites : K-512.

## [0.455.0] — 15/12/2026 — Finance lot 4 : chiffres du comptable

### Ajouté (Jonas, 14/12/2026 : SIG et pré-bilan sans attendre le comptable ; accord permanent pour le module Finance)
- **Finance › Chiffres du comptable** (`/finance/comptable`, onglet à côté de Mon argent) : balance comptable lue dans Pennylane (`GET /trial_balance`, lecture seule, une fois par société même si plusieurs établissements partagent le jeton, gardée 10 minutes), soldes intermédiaires de gestion calculés selon le plan comptable (`src/lib/finance/sig.ts` : marge commerciale, valeur ajoutée, EBE, résultat d'exploitation, financier, courant avant impôt, exceptionnel, impôt, résultat net).
- Quatre cases (CA, EBE, résultat avant impôt, résultat net) avec les deux années précédentes ; tableau des SIG face à l'an dernier ; encadré « Comptable et ALTAIR » : CA, matières, personnel et résultat d'exploitation du comptable face aux estimations ALTAIR, avec l'écart.
- Pennylane fictif (développement et CI) : balance de restaurant plus complète, un peu plus basse chaque année passée.
- Tests : `tests/unit/sig.test.ts`, `tests/integration/accounting-balance.test.ts`. Limites : K-511.

## [0.454.0] — 15/12/2026 — Finance lot 3 : Mon argent

### Ajouté (Jonas, 14/12/2026 18:48 : « CA, MS, coût d'achat, food cost et liquide, pertes, bénéfice avant impôt, par heure, jour, semaine, mois » ; accord permanent pour le module Finance)
- **Finance › Mon argent** (`/finance/mon-argent`, `src/lib/services/my-money.ts`, `src/lib/finance/my-money.ts`) : un seul écran avec huit cases (chiffre d'affaires HT, bénéfice avant impôt, marge brute, masse salariale, coût d'achat, food cost, liquide, pertes), chacune en euros et en part du CA, avec les deux années précédentes et l'évolution en couleur (comparaison à date pour des mois entiers, sinon au même jour de la semaine).
- Détail par heure, jour, semaine ou mois (CA, masse salariale, coût d'achat, pertes, bénéfice avant impôt avec la part du CA et l'évolution sur l'an dernier). Pertes = pertes déclarées en stock, hors retours fournisseur et pertes annulées (droit « stock.view »).
- Menu Finance : « Mon argent » remplace « Bénéfice » (Bénéfice reste en onglet) ; `/finance` ouvre Mon argent. Carte de chiffre : part du CA à côté de la valeur (`share`).
- Tests : `tests/unit/my-money.test.ts`, `tests/integration/my-money.test.ts`. Limites : K-510.

## [0.453.0] — 15/12/2026 — Finance lot 2 : À payer

### Ajouté (Jonas, carte du 14/12/2026 « Tous les lots 0 à 6 » ; accord permanent pour le module Finance le 14/12 à 22:19)
- **Finance › À payer** (`/finance/a-payer`, `src/lib/services/payables.ts`) : factures fournisseurs Pennylane non payées (ou payées en partie) rangées par échéance : en retard, cette semaine, plus tard, sans échéance. Tuiles En retard, Cette semaine, Bloqué, Total bon à payer.
- Chaque facture est proposée **Bon à payer** ou **Ne pas payer** : une facture en écart ou en doublon (Finance › Factures) est bloquée toute seule, avec la raison. La direction (droit « bank.manage ») change la décision en un clic (« Bloquer » / « Débloquer »), tracée dans le journal ; « Auto » revient à la proposition d'ALTAIR.
- État du paiement relu dans Pennylane à chaque synchronisation (programmé, en cours, émis, trouvé…). « Payer dans Pennylane » ouvre Pennylane : l'API ne paie pas les fournisseurs (vérifié le 14/12/2026).
- Migration `0236_finance_a_payer` : `pennylane_records.pay_decision`, `pay_decision_reason`, `pay_decision_by`, `pay_decision_at`.
- Tests : `tests/unit/payables.test.ts`, `tests/integration/payables.test.ts`. Limites : K-509.

## [0.452.0] — 14/12/2026 — Achats sur téléphone : photos, prix au pack, affichage et fluidité

### Corrigé (Jonas, 14/12/2026, capture iPhone : photos « ? » de Coca cola, « 1,56 € / bouteille » pour un pack de 6 ; « améliore-moi tout ça sans bug, rapidité, fluidité »)
- Photos cassées : `ProductThumb` passe côté client (`src/components/purchasing/product-thumb.tsx`) et remplace une image qui ne se charge pas par l'illustration du produit. Cause probable côté serveur : l'index de la photothèque était gardé 5 minutes dans chaque processus (serveur en grappe) ; une photo supprimée, déplacée ou renommée dans l'un restait proposée par les autres (route 404). L'index compare maintenant une empreinte légère (nombre + hachage des noms, sans lire les images) à chaque lecture.
- Pack lu dans le nom : `namePackSize` (`src/lib/purchasing/pack-count.ts`) : un produit compté à l'unité (bouteille, pièce…), sans colis saisi sur l'offre ni sur la fiche, dont le nom dit « 6×1.5L », se commande par pack de 6 (catalogue, bon de commande, réception). Jamais pour kg/L.
- Commander : prix du colis en premier (« 9,36 € / pack de 6 »), l'unité dessous ; ligne produit compacte sur téléphone (vignette 64 px, prix et bouton sur une ligne), `content-visibility: auto` sur les lignes (défilement plus fluide sur longue liste).
- En-tête du module : titre jamais coupé (« Comma… »), sélecteur d'établissement réduit sur téléphone.
- Réception et inventaire : barre d'action collante alignée sur la carte (débordait de 4 px), « Tout est conforme » pleine largeur sur téléphone, compteur d'inventaire sur une ligne.
- Fiche technique : boutons (Modifier, Fiche de fabrication, Repas du personnel, Imprimer, Dupliquer) sur une ligne défilante au lieu de trois lignes.
- Tests : `tests/integration/pack-from-name.test.ts`. Limites : K-507.

## [0.451.0] — 15/12/2026 — Finance lot 1 : chaque facture reliée à sa commande

### Ajouté (Jonas, carte du 14/12/2026 « Tous les lots 0 à 6 » ; accord permanent pour le module Finance le 14/12 à 22:19)
- **Finance › Factures** (`/finance/factures`, `src/lib/services/invoice-board.ts`) : chaque facture fournisseur Pennylane de la période reliée à sa commande et à son bon de livraison, sans rien saisir. États : Écart (prix, quantités, ou frais de port alors que le franco en euros est atteint), Doublon ? (même numéro chez le même fournisseur, ou même montant à 3 jours), Sans commande, À vérifier, Avoir demandé, Traité, Conforme. Tuiles À récupérer, Écarts, Sans commande, Conformes ; « Demander l'avoir » ouvre la demande d'avoir de la commande.
- **Lignes lues dans le fichier de la facture** (`src/lib/pennylane/invoice-file.ts`) quand Pennylane ne donne ni quantité ni prix unitaire (documentation des lignes v2 lue le 14/12/2026) : facture électronique Factur-X (XML CII, exact) d'abord, sinon texte du PDF (mêmes règles que les bons de livraison). PDF scanné : « illisible », rien deviné. Frais de port lus à part. Fichier lu une fois à la synchronisation (`syncInvoiceFiles`), lien expiré réessayé ensuite. Le contrôle des commandes, la fiche commande et les prix tirés de Pennylane utilisent ces lignes (`effectiveLines`).
- Menu Finance : Bénéfice, Factures, Trésorerie, Ventes, Pennylane (Résultat passe dans les onglets du Bénéfice). Rôle par module Finance : lecture des achats en plus.
- Migration `0235_finance_factures` : `pennylane_records.file_lines`, `file_source`, `file_read_at`, `delivery_fee_ht`.
- Tests : `tests/unit/invoice-file.test.ts`, `tests/unit/invoice-board.test.ts`, `tests/integration/invoice-board.test.ts`. Limites : K-508.

## [0.450.0] — 14/12/2026 — Audit Achats, lot 2 : commander comme d'habitude, panier partagé, hors ligne, scan sur iPhone

### Ajouté (audit Achats v0.429, A-14 à A-18, choix de Jonas « Les 3 lots »)
- A-14 Quantités sans réglage : `src/lib/purchasing/order-habits.ts` (règle pure) et `src/lib/services/order-habits.ts` lisent les bons envoyés, confirmés ou reçus des 8 dernières semaines de l'établissement. Habituel = au moins 2 bons ; quantité = médiane (colis de la fiche, sinon unité de stock) ; à recommander quand l'intervalle médian entre deux commandes est atteint (à 1 jour près). Le stock cible réglé passe toujours d'abord. Commander affiche « D'habitude : … » (`suggestedFrom`).
- A-15 « Comme d'habitude » : sur l'accueil Achats, sous « Commander <fournisseur> » du jour, un bouton remplit le panier avec ses produits habituels (`/achats/catalogue?habitude=<fournisseur>`), le panier s'ouvre pour relire et envoyer.
- A-16 Panier partagé : table `purchase_carts` (un panier par établissement, RLS), `src/lib/services/purchase-cart.ts` (version = updated_at, une version dépassée renvoie le panier le plus récent ; fusion des lignes, les nôtres gagnent sur un même produit), relu au retour sur l'onglet et toutes les 20 s. Migration `0234_panier_partage`.
- A-17 Sans réseau : le panier reste sur l'appareil et part au retour du réseau (« Sans réseau · gardé sur l'appareil ») ; comptage d'inventaire et réception gardés sur l'appareil (champs, pas les photos) et envoyés tout seuls au retour du réseau (`src/components/purchasing/offline-queue.tsx`, « 1 en attente d'envoi »).
- A-18 Scan sur iPhone et iPad : quand le navigateur n'a pas de lecteur de codes (Safari), ZXing en WebAssembly (`barcode-detector` 3.2.6 / `zxing-wasm` 3.1.9, MIT), chargé à l'ouverture du scan et servi par ALTAIR (`public/vendor/zxing_reader.wasm`, copié au build par `scripts/copy-zxing-wasm.mjs`, jamais de CDN). CSP : `'wasm-unsafe-eval'` (compilation WebAssembly seulement).
- Tests : `tests/unit/order-habits.test.ts`, `tests/integration/achats-lot2.test.ts`. Limites : K-505.

## [0.449.0] — 14/12/2026 — Marketing : Instagram et Facebook sous Google

### Ajouté (Jonas, 14/12/2026 : « en dessous de google, mettre Instagram, Facebook, Whatsapp » ; lier les comptes, publication automatique comme Google, base de photos, profil, stats)
- Deux entrées du menu Marketing après Google : **Instagram** (`/instagram`) et **Facebook** (`/facebook`), modules `instagram` et `facebook` du pack Marketing. Onglets : Publications, Programmer, Mes photos, Statistiques, Profil (Instagram, lecture) ou Ma page (Facebook, modifiable), Connexion. WhatsApp : module du fil « réservations Google, OpenTable » (placé après).
- Connexion en un clic « Relier Facebook et Instagram » (Facebook Login, `src/app/(app)/connect/oauth/meta/` : état scellé 10 min dans un témoin, code échangé contre un jeton long, jeton de page sans expiration chiffré) ; choix de la page quand le compte en gère plusieurs. Le jeton collé à la main reste en recours.
- Programmer depuis la photothèque (la même que Google, hors photos de produits) : Photo, Carrousel (2 à 10) ou Story (sans légende), en plus des visuels du Studio (désormais aussi au format story).
- « Publier seul » : 1 à 7 photos par semaine à l'heure choisie, prises dans l'ordre des moins récemment publiées (jamais deux fois avant d'avoir tout publié), à valider ou directes selon les réglages.
- Ma page Facebook : À propos, téléphone, site, e-mail et horaires jour par jour modifiés depuis ALTAIR (`POST /{page-id}`, journal `social.page_update`). Profil Instagram en lecture (l'API ne modifie ni la bio ni la photo).
- Secrets `META_APP_ID` / `META_APP_SECRET` (GitHub) transmis au serveur au déploiement (lignes 11 et 12 de l'entrée standard de `deploy/deploy.sh`, forme contrôlée).

### Modifié
- Graph API v25.0 (documentation relue le 14/12/2026). Instagram n'accepte que le JPEG : l'image publique est convertie en JPEG (1440 px de large au plus) au moment où Meta la lit. Portée Facebook lue sur `post_total_media_view_unique` (`post_impressions_unique` retiré en juin 2026) ; vues Instagram (`views`) ajoutées.
- `/reseaux-sociaux`, `/reglages`, `/statistiques` redirigent vers les pages Instagram ; la cloche « à valider » mène à `/instagram`. L'étape « réseaux sociaux » du planificateur dépend du module `instagram` (le module reseaux-sociaux étant masqué, elle était suspendue).

### Corrigé
- Une image tronquée faisait planter le processus du serveur au décodage (@napi-rs/canvas, SIGSEGV, non rattrapable) : `imageLooksWhole` vérifie PNG, JPEG et WebP avant tout décodage (conversion JPEG et dessin des visuels).

### Technique
- Migration `0233_reseaux_meta` : `social_posts.kind`, `media_ids`, source `photo`, format `story`, légende vide permise (story) ; `social_settings.auto_photos`, `photos_per_week`, `photo_time`.
- Tests : `tests/unit/social-rules.test.ts` (carrousel, story, Facebook multi-photos, connexion, page, portée, image entière), `tests/integration/social.test.ts` (connexion en un clic, choix de page, photothèque, JPEG, photos automatiques), smoke e2e.

## [0.448.0] — 14/12/2026 — Accueil « À faire » par priorité

### Modifié (Jonas, 14/12/2026 : « au lieu de mes modules, ça met les tâches à effectuer par importance […] quand il a 2 h de temps libre il voit ce qu'il doit faire » ; maquette validée par carte)
- Accueil (`src/app/(app)/packs-home.tsx`) : « À faire » remplace les grandes cartes « Mes modules ». Trois niveaux (Urgent : la loi ou de l'argent ; Cette semaine : une échéance arrive ; Quand vous avez le temps), puis date la plus proche, puis plus gros montant (`rankTodos`, `src/lib/home/todo.ts`). Durée estimée fixe par type de tâche. Filtre « J'ai 15 min / 30 min / 1 h / Tout » (`?temps=`, `fitInTime`). État vide « Rien à faire ».
- Sources réutilisées sans nouvelle donnée (`src/lib/services/home-todo.ts`) : RH `rhWatch` (+ fin de mois à envoyer du 1er au 10, `monthAlreadySent`), HACCP `haccpNow` (en retard / maintenant, regroupés par type), Achats `orderPlan`, `receptionsByDate`, `pendingApprovals`, `pendingCredits`, `priceRiseAlerts`, avis `listReviews` (à répondre). Seulement les modules cochés et les droits de modification de chaque module (`team.manage`, `haccp.record`, `purchases.manage`/`approve`, `reviews.manage`, `clock.manage`). Une source en erreur est sautée.
- « Mes modules » : rangée de tuiles (nombre de tâches par module) ; cases des modules sous « Gérer mes modules » (`#gerer-modules`).
- Factures à payer : branchées quand le lot Finance « À payer » sera en ligne.
- Test : `tests/unit/home-todo.test.ts`.
## [0.447.0] — 14/12/2026 — Marketing : réservations Google, newsletter et WhatsApp

### Ajouté (Jonas, 14/12/2026 : « met Google, bouton « Réserver » de la fiche, Onglet Newsletter, Envoi des e-mails, WhatsApp : annonces sans frais, WhatsApp : envois automatiques depuis ALTAIR je vais pas depasser 500 par mois »)
- Marketing › Réservations Google (`/reservations-google`) : page de réservation en ligne ouverte en un clic (services Midi et Soir créés si besoin, horaires modifiables), bouton « Poser le bouton sur Google » qui crée ou remet le lien préféré « Réserver une table » de la fiche (API Place Actions v1, `src/lib/google/place-actions.ts`, service `google-booking-button.ts`), liens des autres plateformes affichés, couverts réservés par jour sur 14 jours avec Confirmer/Refuser, nombre de clients d'accord.
- Page de réservation : deux cases non cochées « Par e-mail » et « Par WhatsApp » ; cochées, l'accord est enregistré sur la fiche client (origine « Case cochée en réservant en ligne »). Lien « Écrire sur WhatsApp » quand le restaurant a donné son numéro. Fiche client et export CSV : accord WhatsApp.
- Marketing › Newsletter : les envois d'e-mails (module « marketing », masqué depuis le 05/12) reviennent sous ce nom, aux clients d'accord pour l'e-mail ; environ 500 e-mails par jour avec un Gmail personnel.
- Marketing › WhatsApp (`/whatsapp`) : annonce sans frais (texte préparé, repris d'un événement du calendrier marketing, ouvert dans l'application WhatsApp par lien wa.me) ; envoi automatique optionnel par l'API WhatsApp Cloud avec le compte Meta du restaurant (modèle validé par Meta, prénom de chaque client, plafond mensuel réglable, 500 par défaut), file envoyée par le planificateur (`deliverWhatsappPending`), déconnexion qui annule la file. Jeton chiffré.
- Calendrier marketing : bouton « WhatsApp » sur les événements à venir.
- Migration `0232_reservations_google_whatsapp` (customers.consent_whatsapp, booking_channels.google_link_name/at, tables whatsapp_settings et whatsapp_sends avec RLS). ADR-286. Limites : K-504 à K-506.
- Tests : `tests/unit/whatsapp-rules.test.ts`, `tests/unit/google-place-actions.test.ts`, `tests/integration/reservations-google-whatsapp.test.ts`.

## [0.446.0] — 14/12/2026 — Planning : la météo de chaque jour

### Ajouté (Jonas, 14/12/2026 : « dans module RH & Planning, Planning avoir la météo de chaque jour réel », maquette validée par carte)
- Vue Semaine : pictogramme, maxi (gras) et mini (gris) sous chaque jour, pluie en mm à partir de 1 mm ; vue Jour (ordinateur et téléphone) : même ligne à droite du titre. Prévision légèrement atténuée ; source au survol. Jour inconnu : rien (jamais de valeur inventée). `src/components/planning/day-weather.tsx`.
- Planificateur, étape « météo du planning » (`src/lib/services/weather.ts`, `runWeatherSync`), sans clé ni compte : position de chaque établissement depuis son adresse (Géoplateforme IGN, une fois par adresse, relancée si l'adresse change) ; prévisions MET Norway Locationforecast 2.0 (CC BY 4.0, usage commercial permis, User-Agent identifié, Expires et If-Modified-Since respectés, 4 décimales) ; chaque jour à partir de 8 h, observation de la station Météo-France la plus proche (40 km au plus) qui remplace la prévision des jours passés en gardant son pictogramme. Lecture pure : `src/lib/weather/parse.ts`.
- Tables `weather_places` et `weather_days` (données publiques, sans organization_id), colonnes `establishments.weather_place` / `weather_address`, migration 0231_meteo_planning.
- Constat : l'ancienne lecture météo (v0.143, Finance › Bénéfice) est suspendue en production depuis que Finance est masqué (étape du planificateur liée au module « benefice ») et n'a jamais été confirmée ; Paris seulement. La météo du planning est indépendante.
- Open-Meteo écarté : offre gratuite réservée au non commercial (une application gratuite éditée par une société n'y entre pas, conditions lues le 14/12/2026).
- Tests : `tests/unit/weather-parse.test.ts`, `tests/integration/weather.test.ts`. Limites : K-503.

## [0.445.0] — 14/12/2026 — Finance avec Pennylane, lot 0 : brancher le vrai Pennylane

### Ajouté (Jonas, carte du 14/12/2026 : « Tous les lots 0 à 6 » ; Finance réactivée avec Pennylane comme seule source)
- Module **Finance** à cocher dans Mes modules (5e pack, `src/lib/modules/packs.ts`) : Pennylane, Trésorerie, Bénéfice, Ventes, Résultat. Le Pilotage (centre de commande, rapports, groupe) reste masqué. Entrée `/finance` : Pennylane tant qu'il n'est pas branché, sinon le bénéfice. Rôle par module « Finance » à l'invitation (lecture : finances, banque, ventes).
- Menu Finance réduit à 5 entrées (Bénéfice, Résultat, Trésorerie, Ventes, Pennylane) ; Budget, Charges et Clôtures restent dans les onglets de la Finance.
- **Ce que Pennylane envoie** (`/banque/pennylane`) : vérification complète du jeton, lancée seule après la connexion puis au bouton « Vérifier » ; 14 données demandées une fois (une pièce), pastille verte, orange, rouge ou grise, et le droit à cocher quand Pennylane refuse (`src/lib/pennylane/diagnostic.ts`, `src/lib/services/pennylane-diagnostic.ts`). Seuls l'état et les noms des champs reçus sont gardés, jamais les valeurs. GET uniquement.
- Liste des droits à cocher à la création du jeton affichée sur la page (lecture seule).
- Retours de Jonas sur les captures (14/12) : Mes modules sur une ligne de 5 cartes compactes (bouton « Ouvrir »), note « Finance et pilotage masqués » retirée. Bénéfice : en-tête court ; cartes avec deux lignes année N-1 et N-2 et évolution en couleur ; « Comparer avec » déplacé dans le filtre des dates (les pastilles disparaissent) ; « En clair » devient « En bref », 4 phrases courtes (`explainProfit`). Toutes les cartes chiffrées (`FigureCard`) : statut, fiabilité et avertissements rangés dans « D'où vient ce chiffre ? ».
- Tests : `tests/unit/pennylane-diagnostic.test.ts`, `tests/integration/pennylane-diagnostic.test.ts`, packs et rôles par module mis à jour. Limites : K-502.
## [0.444.0] — 14/12/2026 — Unité de stock jamais figée ; unités BIB, caisse, pack

### Modifié (Jonas, 14/12/2026 : « ne jamais figé toujours la possibilité de modifier » ; « rajouter BIB, caisses, packs »)
- `updateProduct` : l'unité d'un produit déjà utilisé change toujours (plus d'erreur « ne peut plus changer ») ; les nombres enregistrés (stock, commandes, prix, seuils) restent les mêmes et les offres fournisseurs suivent la nouvelle unité.
- Fiche produit : liste complète des unités, avertissement `unitChangeWarning` quand une mesure change (« 2 kg deviennent 2 g ») ; plus de « Figée : produit déjà utilisé ».
- `PURCHASE_UNITS` et `COUNT_UNITS` : + `caisse`, `pack`, `BIB` (BIB dosable en L/cl comme un fût) ; import d'inventaire reconnaît caisse(s), pack(s), BIB.
- Migration `0230_unite_stock_bib_caisse_pack` : contrainte `supplier_offers_unit_ck` élargie.
- Tests : `tests/unit/count-units.test.ts`, `tests/integration/products.test.ts`, `tests/integration/offer-pack-size.test.ts` (changement d'unité accepté, nombres inchangés, offre en BIB).

## [0.443.0] — 14/12/2026 — Site public : icônes des applications, slogan en haut de l'inscription

- Modifié (Jonas, 14/12/2026 : « Met le texte en haut ! ») : panneau marine des pages d'inscription et de connexion (`src/app/inscription/shell.tsx`), slogan et 3 points juste sous le logo au lieu du bas, panneau fixe à la hauteur de l'écran pendant le défilement du formulaire.
- Modifié (Jonas, 14/12/2026 : « met logo des application devant les texte pas les point en couleurs ») : l'encart « applications » de l'accueil affiche l'icône publiée de chaque application devant son nom, à la place du point de couleur. Icônes 144 px dans `public/brand/apps/store/` (copie des icônes des boutiques).
- Test : chaque application de `store-apps.json` a son icône.

## [0.442.0] — 14/12/2026 — Réception dans le conditionnement commandé

### Corrigé (Jonas, 14/12/2026 : « 90 fût commandés alors que 3 fût commandés »)
- La fenêtre de réception affichait la quantité en unités de stock (colis × contenu : 3 colis de 30 → 90) avec le prix unitaire. Une ligne commandée en colis se reçoit maintenant en colis, au prix du colis ; `src/lib/purchasing/reception-packs.ts` (`inPacks`, `stockQuantity`, `stockUnitPrice`) renvoie les unités de stock à l'enregistrement (prix inchangé = prix commandé exact). Prérempli du bon de livraison converti de la même façon.
- Test : `tests/unit/reception-packs.test.ts`.

## [0.441.0] — 14/12/2026 — Achats : télécharger le bon de commande

### Corrigé (Jonas, 14/12/2026 : « quand je télécharge un bon de commande de ma commande cela ne fonctionne pas »)
- Le bouton « Bon de commande PDF » ouvrait le PDF dans un nouvel onglet (`target="_blank"`). Dans les applications des stores (Capacitor 9), ça ne pouvait pas marcher : sur Android la vue web ne sait ni afficher un PDF ni enregistrer un fichier (aucun gestionnaire de téléchargement dans Capacitor), sur iPhone le nouvel onglet part dans Safari, qui n'a pas la session (« Non authentifié »). Dans une application web installée sur l'écran d'accueil d'un iPhone, même effet (témoins séparés de Safari).
- Nouveau bouton « Télécharger le bon de commande » : dans un navigateur (ordinateur, tablette, téléphone), téléchargement direct dans la même page (`?dl=1`, `Content-Disposition: attachment`) ; dans une application des stores, le bon s'ouvre dans le navigateur du téléphone par un lien signé de 10 minutes (`/api/achats/bon-de-commande/<jeton>`, HMAC, organisation + commande + périmètre d'établissements de la personne, lecture seule ; `src/lib/purchasing/order-pdf-link.ts`). Le lien passe par www.altair.paris, que l'application confie au navigateur et que le serveur renvoie vers altair.paris.

### Modifié
- Nom du fichier (demande de Jonas) : numéro du bon + fournisseur + date de commande, « BC-2026-0012-Metro-2026-12-14.pdf », pour le téléchargement et pour la pièce jointe de l'e-mail au fournisseur. En-tête `filename*` UTF-8 (accents gardés) avec un nom ASCII de secours. La date du bon (PDF et nom) est le jour de Paris (avant : jour UTC).
- « Bon imprimable » (retiré en v0.433) : le message après validation dit « bon de commande à télécharger ».
- Tests : `tests/unit/order-pdf-link.test.ts`, `tests/integration/order-pdf-download.test.ts`, `achats-module.test.ts` (nom de la pièce jointe). Limites : K-501.

## [0.440.0] — 14/12/2026 — Photothèque produits : gestion et autres noms

### Ajouté (Jonas, 14/12/2026 : déplacer un ou plusieurs produits vers une autre catégorie, créer ou supprimer produits et catégories, photo liée automatiquement aux produits sans photo)
- Administration ALTAIR › Photothèque produits : cases à cocher sur chaque photo et « Tout cocher » par catégorie ; barre « N cochées » avec « Déplacer » vers une catégorie et « Supprimer » (`moveLibraryPhotos`, `deleteLibraryPhotos`).
- Catégories : « Catégorie » crée une catégorie vide ; crayon pour renommer ; corbeille pour supprimer en choisissant où vont ses photos (jamais perdues) (`createLibraryFolder`, `renameLibraryFolder`, `deleteLibraryFolder`). Table `product_photo_folders` (plateforme, sans organization_id). Migration `0229_phototheque_categories`.
- Produits : « Produit » ajoute une photo avec son nom et sa catégorie (réduite à 800 px dans le navigateur, mêmes contrôles de doublon que le ZIP) ; un clic sur une photo ouvre « Modifier le produit » (nom, autres noms, catégorie, supprimer) (`addLibraryProduct`, `updateLibraryPhoto`).
- Autres noms (`product_photo_library.aliases`) : rapprochés comme le nom (tous les mots dans le nom du produit) ; un nom déjà porté par une autre photo est refusé. Deux entrées de la même photo ne comptent jamais comme une égalité.
- « Produits sans photo » : produits des comptes réels (hors démonstration) sans photo du restaurant ni de la photothèque, groupés par nom, triés par nombre de restaurants (`missingLibraryPhotos`, `withoutTenant`, seuls des noms de produits et des nombres sortent).
- Liaison automatique : inchangée et déjà active depuis la v0.368 (à l'affichage, rien copié chez les restaurants) ; les mercuriales déjà importées en profitent sans rattrapage ; la photo du restaurant passe toujours avant et « Revenir à la photo automatique » reste sur la fiche produit.
- Tests : `tests/unit/product-photo-library.test.ts`, `tests/integration/product-photo-library.test.ts`. Limites : K-499.
## [0.439.0] — 14/12/2026 — Site public : applications sur Google Play, bientôt sur l'App Store

- Ajouté : `src/lib/site/stores.ts`, réglage unique par boutique (`appUrl: null` = « Bientôt », sans lien). Google Play publié : lien `details?id=<bundleId>` pour les 5 applications (fiches vérifiées le 14/12/2026). App Store : « Bientôt ». Le badge officiel n'est utilisé que pour une boutique publiée et une fois son fichier déposé dans `public/stores/` (règles Apple et Google lues le 14/12/2026).
- Ajouté : `StoreBadges` / `StoreAppsPanel` (`src/components/site/stores.tsx`) sur l'accueil (accroche + section Applications), le pied de page et une question de la FAQ (texte calculé depuis le réglage).
- Tests : `tests/unit/site-stores.test.ts`.

## [0.438.0] — 14/12/2026 — RH & Planning lot 3 : le mois prêt, l'équipe en un fichier

### Ajouté (audit RH & Planning v0.430, lot 3 ; Jonas, carte du 14/12/2026 : « Les 3 lots, un par un »)
- R-20 RH › Fin de mois : quand il ne reste aucun point rouge ou orange ni journée pointée à valider, grand bandeau vert « Le mois est prêt » avec « Télécharger l'Excel » et « C'est envoyé » (enregistre l'envoi, comme avant). Rien ne part tout seul à la comptable.
- R-22 Équipe › Importer (`/equipe/importer`) : toute l'équipe depuis un fichier CSV ou Excel, aperçu puis import tout ou rien, modèle téléchargeable (`/equipe/importer/modele`, ligne d'exemple fictive). Nouvelles colonnes reconnues : Poste, Type de contrat, Date d'entrée, Date de fin, Motif du CDD, Heures par semaine, Taux horaire brut. Avec poste, type et entrée, le contrat est créé (validé par `contractSchema`, poste de la liste HCR reconnu sans accents ni casse, classification imposée) et l'équipe suit le poste ; sans ces colonnes, fiche seule comme avant. Lien aussi depuis Nouveau salarié.
- R-21 Planning › Jour : ligne « Présents par heure » de 6 h à 2 h (couverte au moins 30 min, équipes affichées), plus foncée quand il y a plus de monde, détail par équipe au survol, « +N » pour les shifts à pourvoir ; version courte sur téléphone (`staffByHour`, `src/lib/team/planning.ts`).
- R-19 Notifications : une demande de signature d'un document RH (contrat, avenant…) prévient aussi le salarié qui a Mon planning (cloche et téléphone, sujet « Bulletins de paie et documents », sans second e-mail). Planning publié ou modifié, planning à signer et oubli de pointage passaient déjà par la cloche et le téléphone. L'envoi sur le téléphone attend toujours le projet Firebase et la clé Apple (K-496).

## [0.437.0] — 14/12/2026 — Recherche au fil de la frappe dans Mercuriales et Fournisseurs

### Modifié (Jonas, 14/12/2026 : « dans Mercuriales et fournisseur sur la barre recherche même chose que commande »)
- `LiveSearchInput` (`src/components/purchasing/live-search.tsx`) : la case de recherche met à jour `?q=` à chaque lettre (150 ms, `router.replace`, sans défilement, page remise à 1) ; elle suit l'adresse quand un lien change la recherche.
- Mercuriales et Fournisseurs filtrent avec `searchRank` (début de mot, accents ignorés, tous les mots tapés), comme Commander (v0.420) ; les noms qui commencent par la saisie passent en premier.
- Test : `tests/e2e/smoke.mjs` (Fournisseurs : « cav » garde la cave, « cavx » la retire, sans Entrée).

## [0.436.0] — 14/12/2026 — RH & Planning lot 2 : moins de saisie

### Ajouté (audit RH & Planning v0.430, lot 2 ; Jonas, carte du 14/12/2026 : « Les 3 lots, un par un »)
- R-13 Équipe › Nouveau salarié : embauche en 8 champs par défaut (prénom, nom, poste, contrat, date d'entrée, heures, taux horaire proposé au minimum du poste, e-mail ; date de fin si CDD). Équipe et classification HCR tirées du poste. Avec un e-mail, l'accès Mon planning part tout de suite (`quickHire`, `src/lib/services/onboarding.ts`). « Saisir toute la fiche moi-même » garde l'ancien formulaire (`?complet=1`).
- R-13 Mon espace › Moi : carte « Complétez votre fiche » avec seulement ce qui manque (naissance, nationalité, adresse, personne à prévenir, sécurité sociale, IBAN). Jamais d'écrasement d'un champ rempli ; NIR et IBAN vérifiés et chiffrés comme à la saisie du responsable ; responsables prévenus (« fiche complétée, à vérifier »), audit `employee.self_complete` (`completeMyFile`).
- R-15 Mon espace › Heures : tant que rien n'est publié dans le mois, « Prévu au contrat ce mois-ci » (heures du contrat) au lieu de « 0 h ».
- R-16 Mon planning sans réseau : le service worker garde les pages de `/mon-planning` (réseau d'abord, copie en secours) et les fichiers qu'elles chargent ; bandeau « Hors connexion : dernier planning enregistré ». Copie effacée à la page de connexion (déconnexion, session expirée). Aucune autre page d'ALTAIR n'est gardée.
- R-17 RH › Fin de mois : « N journées pointées comme prévu » + « Tout valider » : valide d'un coup les shifts dont l'arrivée et le départ pointés sont à un quart d'heure du planning, avec les heures pointées (`matchingShifts`, `validateMatching`, chaque shift par `validateShift`). Les journées sans pointage restent à confirmer.
- R-18 Oubli de pointage : un quart d'heure après le début d'un shift publié sans aucun pointage (et jusqu'à 2 h), rappel au salarié (cloche, téléphone) et ligne aux responsables de la pointeuse ; une seule fois par shift. Seulement dans les établissements qui pointent (un pointage sur 30 jours), jamais en démonstration (`runMissedClockAlerts`, planificateur « oublis de pointage »). Migration `0228_rh_oubli_pointage` (`shifts.missed_clock_alert_at`).
- R-14 Affichage obligatoire par code postal : déjà en place depuis la v0.409 (annuaire de l'administration) ; l'audit l'avait compté manuel car l'annuaire n'était pas joignable depuis l'environnement de mesure.
- Tests : `tests/unit/rh-lot2.test.ts`, `tests/integration/rh-lot2.test.ts`. Limites : K-497.

## [0.435.0] — 14/12/2026 — HACCP lot 3 : la référence (audit v0.429)

### Ajouté (Jonas, 14/12/2026 : « Les 3 lots, un par un » ; lot 3 de l'audit HACCP, H-15, H-16, H-17, H-23)
- H-23 « Tout est fait » : quand rien n'est en retard ni à faire dans l'heure, À faire maintenant devient un grand écran vert (coche, « Rien à faire maintenant », « Prochaine : … à 15 h 00 » ; « Tout est fait » quand plus rien n'est attendu dans la journée), lisible de loin sur la tablette ; les tâches suivantes restent en dessous (« Plus tard »). En fin de journée : nombre d'enregistrements du jour. `HaccpNow.doneToday`.
- H-17 Plats témoins en option : cachés par défaut dans Étiquettes ; « Proposer les plats témoins » dans HACCP › Heures et jours (traiteur, banquets). Les établissements qui en ont déjà imprimé gardent l'option (migration). Le serveur accepte toujours ce type (anciens enregistrements intacts). Colonne `haccp_day_settings.witness_samples`, audit `haccp_day_settings.witness_samples`.
- H-15 Dossier de contrôle complet : nouvelle rubrique « Personnel : formation à l'hygiène et règles d'hygiène signées » dans le dossier HACCP (PDF et lien contrôleur) : formation la plus récente, échéance, attestation déposée, date de signature des règles. Le plan de maîtrise sanitaire (PDF) est scellé par QR code comme le dossier (`sealedHaccpPms`, `haccp_sealed_exports.kind = 'pms'`), vérifiable sur /verifier.
- H-16 Code-barres en traçabilité (Avec le produit et complétion) : bouton « Scanner » (caméra quand le navigateur sait lire les codes, sinon saisie ou douchette), le produit de l'organisation qui porte ce code remplit le champ Produit (`traceItemByBarcode`, droit HACCP suffisant).
- Migration `0227_haccp_lot3_reference`.
- Tests : `tests/integration/haccp-now.test.ts` (plats témoins), `haccp-trace.test.ts` (PMS scellé), `haccp-label-read.test.ts` (code-barres).

### Limites
- H-13 (notifications sur le téléphone) attend le projet Firebase et la clé Apple de Jonas. Code-barres : la caméra ne lit pas les codes sur Safari (iPhone, iPad) : saisie du code ou douchette. Photos non intégrées au PDF (consultables dans ALTAIR et par le lien contrôleur).

## [0.434.0] — 14/12/2026 — RH & Planning lot 1 : plus court, plus clair

### Modifié (audit RH & Planning v0.430, 69/100 ; Jonas, carte du 14/12/2026 : « Les 3 lots, un par un »)
- R-01 Barre du bas sur téléphone : dans Planning, Pointeuse, Équipe et RH, elle montre Planning, Pointeuse (si droit), Équipe et RH au lieu des onglets Achats (`rhTabs`, `src/components/shell/tab-bar.tsx`, test `tests/unit/rh-tabs.test.ts`).
- R-02 Pointeuse › Borne : bouton « Mode borne » (`?plein=1`) qui ouvre la borne en plein écran, avec « Quitter le mode borne ».
- R-03 Plus aucun code PIN (pointeuse sans PIN depuis le 01/12, tablette HACCP sans PIN depuis le 05/12) : la page « Codes PIN » devient « Réglages de la borne » (`/pointeuse/reglages` : photo de contrôle + QR code ; `/pointeuse/codes` y renvoie), carte « Mon code à 4 chiffres » retirée du profil, actions PIN retirées, textes corrigés (pointeuse, aide, Pointer, fiche salarié, téléphone). Les codes déjà enregistrés restent en base, inutilisés. Sans migration.
- R-04 RH : 13 onglets regroupés en 5 (À faire, Fin de mois, Congés et absences, Contrôle, Masse salariale ou Objectifs) avec une seconde ligne pour le détail (`rh-shell.tsx`).
- R-05 Établissement, mois, jour, semaine appliqués dès le choix (`SubmitOnChange`, `src/components/ui/submit-on-change.tsx`) : émargement, préparation de la paie, fin de mois, masse salariale, congés, proposition de planning ; le bouton « Afficher » ne reste que s'il y a un champ texte.
- R-06 Planning plus dense : cellule salarié sur une ligne (heures, écart, compteur, alertes, badge « Signé »), lignes plus basses, ligne « Non assignés » réduite quand elle est vide.
- R-07 Tablette (1024-1279 px) : menu en rail pour le planning, la semaine entière tient (lundi → dimanche).
- R-08 Téléphone : barre du planning compacte (semaine en dessous, « Publier »).
- R-09 Fiche salarié sur téléphone : en-tête deux fois plus court (avatar 48 px, informations en 2 colonnes), « Retour », bouton flottant « Modifier » à droite qui ne cache plus le texte.
- R-10 Un seul nom de module : « RH & Planning » partout (au lieu d'« ALTAIR Équipe », « ALTAIR Pointeuse »).
- R-11 Fiche salarié : Équipe choisie dans une liste (équipes existantes + Cuisine, Salle, Bar, Accueil, Plonge, Direction), plus de faute de frappe qui crée une équipe fantôme ; filtre Équipe : « Tous les établissements (17 salariés) » au lieu de « (17) ».
- R-12 Émargement : plus de sabliers ; « Pas encore pointé » si rien, sinon photo, signature ou « Pas de départ ».
- Limites : K-495.

## [0.433.0] — 14/12/2026 — Audit Achats, lot 1 : simplifier et raccourcir (A-01 à A-13)

### Modifié (Jonas, 14/12/2026 : audit du module Achats, carte « Les 3 lots »)
- A-01 : menu Achats d'un restaurant en 6 entrées (`purchasingEntries`, branche `!central`) + onglets de groupe `PurchasingGroupTabs` (Inventaire, Fournisseurs et prix, Suivi des achats) dans les layouts `/achats`, `/stocks`, `/fournisseurs`. Corrige le menu HACCP affiché sur `/achats/accueil` (aucune entrée ne correspondait).
- A-02 : accueil « À faire maintenant » (`orderPlan` : à commander avant l'heure limite, livraisons du jour ou en retard), 4 tuiles, plus de « Dernière activité ».
- A-03 : `AutoForm` (les listes s'appliquent au changement) sur Commander, Réceptions, Tableau de bord, Meilleur prix, Contrôle.
- A-04 : Commander sur téléphone plus compact (en-tête, recherche, filtres) : premier produit à 443 px au lieu de ~625 px (iPhone 13).
- A-05 : réception en premier sur la commande (`#reception`), date/heure/BL repliés, lignes conformes par défaut, bouton « Tout est conforme » sans écart.
- A-06/A-09/A-10 : plus d'alerte « pas encore confirmée », badge neutre ; TVA manquante et numéro client manquant pour les responsables seulement (hors tablette) ; « Bon imprimable » retiré (le PDF reste).
- A-07 : fiche technique en lecture (4 chiffres + « Plus de détails »), édition sur `?modifier=1` (et après duplication) ; après enregistrement, retour à la fiche (`?enregistree=1`).
- A-08 : inventaire, « Je compte dans… » une fois en haut (zone posée à l'enregistrement sur les produits sans zone comptés) au lieu d'une liste par ligne ; pas d'écart ni de « Théorique : inconnu » quand le théorique est inconnu ou nul.
- A-11 : planning fournisseurs sur téléphone en liste (un fournisseur par ligne, jours de livraison, lien vers sa fiche `#modifier`), tableau gardé sur tablette/ordinateur.
- A-12/A-13 : champ fichier masqué de l'import de tarifs sans largeur (débordement 390 px) ; opérateur tablette sans « Tablette Tablette » (même correction que le lot HACCP) ; pastilles d'état des réceptions pleines.
- Test : `tests/unit/navigation.test.ts` (menu restaurant et entrées actives).

## [0.432.0] — 14/12/2026 — HACCP lot 2 : zéro saisie (audit v0.429)

### Ajouté (Jonas, 14/12/2026 : « Les 3 lots, un par un » ; lot 2 de l'audit HACCP, H-11, H-12, H-14, H-20)
- H-20 Heures par défaut : plus de « Dès que possible » toute la journée. Une tâche de nettoyage ou une liste sans heure est due avant 15 h (réglable dans HACCP › Heures et jours, « Nettoyage et listes sans heure : avant »), une liste ou tâche « ouverture / mise en place » avant 11 h, « fermeture / fin de service / soir » avant 23 h 30. Règle pure `effectiveDueBy` (`src/lib/haccp/now.ts`). Les rappels « HACCP en retard » s'appliquent donc aussi à ces tâches. Colonne `haccp_day_settings.default_due_by`.
- H-12 Sans réseau : le nettoyage (page Nettoyage et « C'est fait » de À faire maintenant) et les listes de contrôle se valident aussi sans réseau, comme les températures depuis v0.172. Gardés sur l'appareil (`src/lib/haccp/offline-actions.ts`, localStorage) avec l'heure réelle et un identifiant d'appareil, envoyés au retour du réseau (bandeau `data-haccp-offline` en haut des pages HACCP, toutes les minutes ou au retour du réseau). Côté serveur : `recordCleaning` / `submitChecklist` acceptent `offline { at, clientRef }` (72 h au plus, pas dans le futur), colonnes `client_ref` + index uniques : un renvoi n'est jamais compté deux fois. Les photos ne sont pas gardées hors ligne.
- H-14 Résumé HACCP du lundi : à partir du lundi 8 h, une fois par organisation et par semaine, chaque responsable HACCP reçoit par e-mail (et dans la cloche) ce qui a été fait sur ce qui était attendu la semaine écoulée, par établissement et par module, avec les jours incomplets. Activé d'office, désactivable dans Notifications (« Résumé HACCP du lundi »). Rien pour une organisation sans réglage HACCP ni de démonstration. `src/lib/haccp/weekly.ts`, `src/lib/services/haccp-weekly.ts`, étape du planificateur.
- H-11 Lot et DLC lus sur la photo : dans Traçabilité › Avec le produit et à la complétion d'une étiquette prise en rafale, le n° de lot et la DLC (ou DDM) sont lus sur la photo (Tesseract local, gratuit) et pré-remplis si les champs sont vides ; « Lu sur la photo : vérifiez ». Rien n'est enregistré sans l'équipe. Règles `src/lib/haccp/label-text.ts` (« LOT », « L: », « À consommer jusqu'au », « DLC », « DDM »…).
- Migration `0226_haccp_lot2_zero_saisie`.
- Tests : `tests/unit/haccp-now.test.ts` (heures par défaut), `haccp-offline-actions`, `haccp-weekly`, `haccp-label-text` ; intégration `haccp-offline-routines`, `haccp-weekly`, `haccp-label-read`.

### Limites
- Lecture de l'étiquette : texte imprimé net seulement (pas d'écriture à la main, photo floue = champs vides) ; vérifiée par les tests avec le transport simulé, pas sur de vraies étiquettes dans le conteneur (Tesseract installé seulement sur le serveur). Hors ligne : la page doit être ouverte avant la coupure (pas de cache des pages).

## [0.431.0] — 14/12/2026 — HACCP lot 1 : plus court, plus clair (audit v0.429)

### Modifié (Jonas, 14/12/2026 : « minimalist… rapide simple et complet… racourcire, et le visuel aussi » ; lot 1 de l'audit HACCP, H-01 à H-10, H-18, H-19, H-21, H-22)
- Accueil HACCP (ordinateur, téléphone, tablette) : en-tête sans description, « À faire maintenant » ou « Pour démarrer », 6 tuiles, un repli « Plus ». Retirés de l'accueil : bandeau du jour, liste de nettoyage, alerte relevés, tableau d'état (déplacé dans Suivi, `data-haccp-freshness`), boutons du bas. Ordinateur : 504 → 145 mots ; tablette 122 mots ; téléphone 104 mots.
- Tuiles : titres courts (Températures, Livraisons, Nettoyage, Traçabilité, Contrôles, Huiles), une seule pastille HACCP, couleurs franches (bord 2 px vert/orange/rouge, pastille pleine). Huiles cachée sans friteuse ni relevé, Contrôles cachée sans liste (`unusedTiles`).
- Nettoyage : la tuile compte les tâches dues aujourd'hui, hebdomadaires et mensuelles comprises (`cleaningDueOn`) : même total que la page (avant 0/10 contre 14). Plus de « Jamais fait : donnée manquante » sur chaque ligne ; deux colonnes sur grand écran.
- Choix de l'établissement : liste qui s'applique toute seule (plus de bouton « Afficher », gardé sans JavaScript), 44 px.
- Traçabilité : « Rafale » par défaut, photo en haut. Registres renommé « Tout le HACCP », une ligne par lien ; onglet « Réceptions » → « Livraisons » ; libellés raccourcis.
- Tablette : onglets Accueil / Historique / Suivi / Plus ; page Plus avec liens terrain, réglage de l'appareil en bas ; plus de « Tablette Tablette cuisine ».
- Descriptions de page sur une ligne (cachées sur téléphone et tablette) ; zones tactiles de 44 px minimum sous `[data-haccp]` sur écran tactile.

### Ajouté
- HACCP › Heures et jours : jours de fermeture fixes (ou « Selon le planning », par défaut) et bouton « On est ouvert » sur la carte « Fermé aujourd'hui » (responsable ou tablette). Migration `0225_haccp_jours_ouverture` (`haccp_day_settings.closed_weekdays`, `open_on`). Règle pure `src/lib/haccp/opening.ts` ; `openOnDay` lit d'abord ces réglages, puis le planning. Audits `haccp_day_settings.closed_days` et `haccp_day_settings.open_today`. Corrige « Fermé aujourd'hui » affiché alors que la page demandait des relevés.
- Tests : `tests/unit/haccp-opening.test.ts`, `tests/integration/haccp-now.test.ts` (jours fermés, « On est ouvert », isolation). E2E : `pickBrasserie` (choix par `?e=`).

### Limites
- H-09 en partie : « Tâches du jour » reste dans « Plus » (affiché seulement s'il y en a), pas encore fondu dans « À faire maintenant ». Heures par défaut des tâches (H-20) au lot 2.

## [0.430.0] — 14/12/2026 — Mes notes partout : pages retrouvées toutes seules

### Ajouté (Jonas, 14/12/2026 : « la possibilité de retrouver la page de tout et note car fiche google lié […] avec le nom et adresse ? pour éviter de mettre les infos »)
- Marketing › Google › Mes notes partout : chaque plateforme sans page enregistrée propose sa page retrouvée sur la fiche Google reliée (liens mis par le restaurant : réseaux sociaux, réservation TheFork…) ou la page Facebook déjà reliée dans Réseaux sociaux, avec un bouton « C'est ma page » (un clic).
- Sinon : « Trouver ma page » ouvre une recherche Google déjà remplie (nom de la fiche, code postal et ville, `site:` de la plateforme) et un champ « Coller le lien de la page ». L'adresse doit être une page de restaurant de cette plateforme (domaine et forme vérifiés) ; le lien « laisser un avis » en est déduit (Tripadvisor `UserReviewEdit-g…-d…`, Facebook `/reviews`), donc le QR équilibré marche sans autre saisie.
- Lecture Google (`fetchProfileLinks`, `src/lib/google/insights.ts`) : Business Information `locations/{id}/attributes` (uriValues) et Place Actions `locations/{id}/placeActionLinks`, avec les chiffres de la fiche (toutes les 12 h, relue tout de suite une fois) ; une erreur (API Place Actions non activée) donne seulement moins de pages retrouvées. Règles pures `src/lib/reputation/find-page.ts`, service `confirmPage()` (audit `review_platform.page`). Aucune lecture des sites eux-mêmes ; l'API Tripadvisor Content n'est pas utilisée (ses conditions interdisent l'affichage à côté d'avis d'autres sites). ADR-285, K-491.

### Retiré (Jonas, 14/12/2026 : « Uber eat et deliveroo a enlever »)
- Uber Eats et Deliveroo ne sont plus dans Mes notes partout (ni note globale, ni avis à coller). Anciennes notes gardées en base, non affichées. Sans migration.
## [0.429.0] — 14/12/2026 — Planning fournisseurs : cas particulier écrit dans le tableau, franco en bouteilles ou en litres

### Ajouté (Jonas, 13/12/2026 : « des fois sur un fournisseur c'est minimum franco en bouteilles ou litres et quand je fais la commande bien faire le franco avec le panier »)
- Migration `0224_franco_bouteilles_litres` : `suppliers.min_order_quantity` + `min_order_unit` (`bouteille` ou `L`, contrôle en base). Renseignés, ils l'emportent sur `min_order_ht` (vidé à la saisie).
- `src/lib/purchasing/franco.ts` : `francoOf`, `lineFrancoQuantity` (bouteilles : produit à la bouteille, ou pièce/fût avec contenance liquide ; litres : produit en L/cl, sinon contenance × quantité), `francoStatus`, libellés. Décimal uniquement.
- Fiche fournisseur et planning : unité du franco (€ HT, bouteilles, litres) à côté du montant ; `setSupplierPlanningTerms` et `supplierSchema` acceptent `minOrderUnit`.
- Panier (Commander), bon de commande (brouillon) et envoi : franco compté dans l'unité du fournisseur (barre, « encore 2 bouteilles », produits sans contenance signalés non comptés) ; `assertFranco` refuse l'envoi sous le franco en bouteilles/litres comme en euros. `getOrder` renvoie `franco` et `francoReached`.
- Limites : « qui commander aujourd'hui » et le conseil « ajouter chez un autre fournisseur » ne regardent que les francos en euros ; la base Achats commune garde un franco en euros.
- Tests : `tests/unit/franco.test.ts`, `tests/integration/achats-module.test.ts` (bouteilles, litres, retour en euros).

### Modifié (Jonas, 13/12/2026 : « dans cas particulier dans planning fournisseur possibilité d'écrire directement dessus »)
- Fournisseurs › Le planning : la case « Cas particulier » devient une zone de texte dans la ligne (`data-planning-note`, 300 caractères, Entrée ou sortie de la case = enregistré, Maj+Entrée = retour à la ligne effacé à l'enregistrement, Échap = annuler). Même champ `suppliers.order_note` que la fiche et Commander, sans migration.
- `setSupplierPlanningTerms` accepte `orderNote` (espaces resserrés, vide = aucun cas particulier), audit `supplier.planning_terms` avec l'ancienne valeur ; `savePlanningTermsAction` accepte le champ `orderNote`.
- Lecture seule inchangée pour les membres sans droit de gestion des achats.
- Test : `tests/integration/purchases.test.ts` (cas particulier : enregistrement, vidage, longueur, isolation, audit).

## [0.428.0] — 14/12/2026 — Surveillance : contrôle du site depuis le serveur

### Corrigé
- Les exécutions planifiées de `surveillance.yml` ne partaient jamais (aucune en 5 h, même après cron décalé et réactivation) : fausses alertes « altair-site ».
- `deploy/watchdog.sh` ouvre l'adresse publique (`APP_URL/api/health`) toutes les 5 min et prévient `altair-site` (`/fail` si échec) ; `deploy.sh` écrit `SITE_HEARTBEAT_URL` avec les autres signaux de vie (ADR-284).

## [0.427.0] — 14/12/2026 — Achats : importer une mercuriale depuis Mercuriales

### Ajouté (Jonas, 13/12/2026 : « Dans mercuriale la possibilité d'ajouter une mercuriale par import »)
- Mercuriales : bouton « Importer » (remplace la liste « Fournisseur… » + « Déposer une mercuriale ») vers `/achats/mercuriales/importer` : Excel, CSV, photo ou PDF, fournisseur choisi dans la liste ou « Reconnaître tout seul » (le fournisseur filtré est présélectionné). L'ancienne adresse `/achats/mercuriales/deposer` y renvoie.
- Reconnaissance du fournisseur (`recognizeSupplier`, `src/lib/imports/price-list-text.ts`) : son nom, sans accents ni majuscules, en mots entiers dans le nom du fichier ou dans le document (40 premières lignes d'un tableau, texte lu sur une photo ou un PDF) ; le nom le plus long l'emporte, égalité ou rien trouvé : « Fournisseur non reconnu : choisissez-le dans la liste. ». L'aperçu affiche « Fournisseur reconnu : … » et applique au fournisseur reconnu.
- Boutons « Tout cocher » et « Tout décocher » dans l'aperçu d'une mercuriale (prix et nouveaux produits) et dans l'import des fournisseurs (Fournisseurs › Importer) ; le bouton d'import est grisé quand rien n'est coché (Jonas, 13/12/2026 : « je souhaite de tout décocher direct aussi »).
- Même aperçu et même application que Fournisseurs › Tarifs (`PriceImportForm`, option `suppliers`). Retrait de l'`encType` du formulaire (avertissement React).
- Sans migration. K-490. Tests : `tests/unit/price-list-text.test.ts`, étape e2e « Mercuriales › Importer ».
## [0.426.0] — 13/12/2026 — HACCP : rafale de photos visible et modifiable avant l'enregistrement

### Modifié (Jonas, 13/12/2026 : « quand je mets rafale de photos […] ça met les photos prises et ensuite je peux supprimer ou pas »)
- Traçabilité en rafale (`src/app/(app)/haccp/tracabilite/burst-form.tsx`) : les photos ne sont plus enregistrées une à une dès la prise. Chaque photo (réduite dans le navigateur, `LABEL_PHOTO`) s'ajoute à une bande de vignettes 96 px avec une croix de 44 px ; bouton « Tout retirer » ; bouton « Enregistrer les N étiquettes » qui appelle `recordTraceQuickAction` photo par photo (en cas d'erreur, les photos non enregistrées restent). Tuile « Galerie » pour en choisir plusieurs. 40 photos au plus par série. Avertissement en quittant la page avec des photos en attente. Les enregistrements HACCP restent non supprimables une fois enregistrés (annulation seulement).
- Seule saisie « en rafale » du site ; la saisie détaillée (`photo-picker.tsx`) avait déjà ce fonctionnement. Nettoyage : croix de retrait de la photo portée à 44 px.
- Sans migration.
## [0.425.0] — 13/12/2026 — Achats : références fournisseurs en lot

### Ajouté (Jonas, 13/12/2026 : « dans Références fournisseurs, la possibilité de cocher des produits et de supprimer, changer de familles, changer de catégories… ou de masquer »)
- Mercuriales › Références fournisseurs : mode « Sélectionner » (cases par ligne, Tout cocher / Tout décocher sur la page, cocher toutes les références du filtre sur toutes les pages) et barre d'actions : Masquer, Afficher, Catégorie (famille des pastilles), Type (catégorie de la fiche produit : boissons, alimentaire, ménager, autre), Supprimer (confirmation).
- Service `bulkOffers()` (`src/lib/services/supplier-offers.ts`) : une transaction, filtrage `organization_id`, un audit `supplier_offer.bulk_*` par lot ; masquer/supprimer = `purchases.manage`, catégorie/type = `stock.manage` ou `purchases.manage`. Suppression = offres archivées + fournisseur habituel retiré comme `archiveOffer`. Catégorie ramenée à une catégorie existante (`orgFamily`, exportée de `products.ts`). Au plus 5 000 références par lot.
- Composant `src/components/purchasing/offer-bulk.tsx`, action `src/app/(app)/achats/mercuriales/actions.ts`, test `tests/integration/offer-bulk.test.ts`. Pas de migration.

## [0.424.0] — 13/12/2026 — Adresses proposées dans les fiches société et établissement

### Ajouté (Jonas, 13/12/2026 : « dans coordonnées fiche établissement ou société pareille recherche prédéfinie des adresses »)
- Administration › fiche établissement (création et modification) : le champ Adresse reprend `AddressField` (Base Adresse Nationale via la Géoplateforme IGN, sans clé) et remplit code postal et ville.
- Fiche société (création et modification) : Siège social avec suggestions, adresse complète sur une ligne (`oneLine`, `oneLineAddress` dans `src/lib/structure/address-directory.ts`).
- Mentions employeur (fiche complète) : même recherche d'adresse.
- Action serveur `lookupStructureAddressAction` (`structure.manage`, seul le texte tapé est envoyé). Pas de migration.
- Tests : `tests/unit/address-directory.test.ts`.
## [0.423.0] — 13/12/2026 — Notifications en une ligne, transfert de la direction, bulles « ? »

### Modifié (audit 360° du 13/12/2026 validé par Jonas ; UX-001, UX-002, AUTONOMIE-005)
- UX-001 : Mes préférences de notification (`/notifications/preferences`) : une ligne par sujet, la description dans une bulle « ? », « Réglé ailleurs » au lieu de la phrase complète, textes raccourcis (≈ 180 mots visibles au lieu de 915). Modèles (`/notifications/modeles`) : une ligne par notification, « Modifier » ouvre les textes ; variables repliées (≈ 110 mots au lieu de 685).
- UX-002 : Administration › Membres : « Lui transférer la direction » (propriétaire seulement, membre déjà connecté) : le membre devient propriétaire de tous les établissements, l'ancien propriétaire administrateur, les deux sont déconnectés pour reprendre leurs nouveaux droits (`transferOwnership`, audit `member.transfer_ownership`).
- AUTONOMIE-005 : bulle « ? » (`src/components/ui/hint.tsx`) d'une phrase avec sa source officielle (`src/lib/help/rules.ts`, sources relues le 13/12/2026 : service-public F990, F2327, F18205 ; fiche HCR de la DREETS Grand Est). Posée sur les alertes HCR du planning (48 h, 11 h/11 h 30 par jour, repos de 11 h, 2 jours de repos), le champ Pause des shifts et les majorations de la paie ; les longs textes de la paie et de la bande d'heures sont repliés.
- Notifications (`/notifications`) : bouton « Tout supprimer » (confirmation, efface seulement mes notifications, audit `notification.clear_all`), demandé par Jonas le 13/12.
- Sans migration. Tests : `tests/integration/transfer-ownership.test.ts`, `tests/integration/notifications-clear.test.ts`, `tests/unit/help-rules.test.ts`.

## [0.422.0] — 13/12/2026 — Planning : « Valider le shift » dans la petite fenêtre de la grille

### Ajouté (Jonas, 13/12/2026 : « à côté rajoute valider shift au lieu de cliquer sur plus d'options pour éviter de faire trop de manipulations »)
- Fenêtre rapide d'un shift (`ShiftPopover`, `src/app/(app)/planning/grid.tsx`) : bouton « ✓ Valider le shift » entre Enregistrer et Supprimer, affiché seulement pour un shift affecté, du jour ou passé, pas encore validé (mêmes conditions que « Plus d'options »).
- Action `quickValidateShift` (`src/app/(app)/planning/actions.ts`) : si les horaires, la pause, le nom ou les repas ont été changés dans la fenêtre, ils sont d'abord enregistrés (`updateShift`), puis le shift est validé par le même service que « Plus d'options » (`validateShift` : `team.manage`, journal `shift.validate`), heures réelles = horaires du shift, repas de la fenêtre. Pour corriger des heures réelles différentes du prévu ou « N'est pas venu(e) », « Plus d'options » reste là. Aucune migration.
- Parcours e2e : validation du shift du 24/11 depuis la petite fenêtre.

## [0.421.0] — 13/12/2026 — Hébergement : relance automatique après la panne du soir

### Corrigé (Jonas, 13/12/2026 20 h 11 : « le site n'ai pas accessible normal ? »)
- Panne 20 h 09-20 h 39 puis 20 h 50 : chaque déploiement se figeait dans `deploy.sh` au contrôle de la clé Firebase (`[[ =~ ^[A-Za-z0-9+/=]{100,12000}$ ]]`, première clé réelle), saturant le VPS ; deux redémarrages depuis OVH (K-482). Contrôle remplacé par `b64_ok` (longueur bash + `tr`, linéaire) pour Firebase et APNs.
- `deploy/watchdog.sh` (ADR-283) : chaque minute, relance l'application après 3 échecs de `/api/health`, puis la base si besoin ;
  au plus 3 relances par heure, rien pendant un déploiement. Posé dans la crontab altair par `deploy.sh`, copié par la CI.
- Mémoire du conteneur application 1,5 → 2 Go (`ALTAIR_APP_MEM`, plafond ALTAIR de 6 Go inchangé).
- Sonde `surveillance.yml` : minutes décalées (`7-59/10`), aucune exécution automatique n'avait eu lieu avec `*/10`.

## [0.420.0] — 13/12/2026 — Achats : colis des anciennes saisies, recherche au fil de la frappe

### Corrigé (Jonas, 13/12/2026 19 h 23 : « je change mais fonctionne pas sur celui que j'avais mis à 20 avant »)
- `offerPackSize()` : une offre au prix unitaire avec un nom de colis libre ne force plus un colis de 1. Le nombre lu dans le nom (« x20 », « Caisse de 20 ») donne le colis, sinon le conditionnement de la fiche produit s'applique (avant : « 0,56 € / x20 » au lieu de 11,20 € / Caisse). Aucune migration : les anciennes saisies sont reprises à la lecture.

### Modifié
- Commander : recherche au fil de la frappe par début de mot, accents ignorés, noms qui commencent par la saisie en premier (`src/lib/purchasing/product-search.ts`).
- Tests : `tests/unit/product-search.test.ts`, cas « ancienne saisie » dans `tests/integration/offer-pack-size.test.ts`.

## [0.419.0] — 13/12/2026 — Achats : bouton Catégories de Mercuriales toujours visible, Vins et champagne et Consommables

### Corrigé (Jonas, 13/12/2026 : « dans Mercuriales on ne voit plus les catégories à déplacer, modifier, supprimer et même changer les icônes »)
- Cause : le crayon vers `/achats/mercuriales/categories` (v0.356) était dans la rangée de pastilles, affichée seulement avec au moins deux catégories parmi les lignes filtrées (un fournisseur choisi, une recherche ou des produits sans famille la faisaient disparaître), et réservé à `stock.manage` alors que l'écran Catégories accepte aussi `purchases.manage`. Aucun lot récent n'a modifié la page (dernière modification v0.367).
- Le bouton devient « Catégories » (crayon + texte), toujours affiché pour qui a `stock.manage` ou `purchases.manage`. Test `tests/unit/mercuriales-categories-bouton.test.ts`.

### Ajouté (Jonas, 13/12/2026 : « ajoute vins et champagne dans les catégories, consommables aussi »)
- `CATEGORY_PRESETS` / `missingCategoryPresets` (`src/lib/purchasing/family-settings.ts`) : catégories proposées en un clic dans l'écran Catégories (celles déjà présentes, même écrites autrement, ne sont pas reproposées). « Vins et champagne » → icône bouteille de champagne ; « Consommables » → rouleau de papier (n'emprunte plus l'image Hygiène et entretien). Aucune migration : une catégorie vide = une ligne `purchase_families` (v0.366).

## [0.418.0] — 13/12/2026 — RH : corrections de l'audit 360° (RH-001, RH-003, RH-004, RH-005, RH-007, REG-008)

### Modifié (Jonas, 13/12/2026 : « fait tout ce que tu as proposer », audit v0.410)
- RH-001 Planning : contrôles légaux en alertes (jamais bloquants) dans `checkEmployeeWeek` (`src/lib/team/planning.ts`) : mineurs 16-17 ans (8 h/jour, 35 h/semaine, 12 h de repos, 2 jours consécutifs, pause 30 min dès 4 h 30, nuit 22 h-6 h interdite sauf 22 h-23 h 30 avec dérogation HCR, C. trav. L3162-1, L3164-1/2, L3163-2, R3163-2) et moins de 16 ans (7 h, 14 h de repos, nuit 20 h-6 h) ; adulte : pause 20 min dès 6 h (L3121-16) ; 1er mai payé double (L3133-6) ; travailleur de nuit HCR art. 12 ; 46 h en moyenne sur 12 semaines (HCR avenant 19 art. 4) à partir des 11 semaines précédentes (`getWeek`). Sources vérifiées le 13/12/2026 (service-public F2216, A18232, code.travail.gouv.fr). Test `tests/unit/planning-legal.test.ts` (dont la reproduction de l'audit : né en 2010, 18 h-23 h).
- RH-005 Planning sur téléphone : vue Jour par défaut sur téléphone, cartes par équipe (`PhoneDay`), zones tactiles de 44 px, contrôles secondaires masqués ; plus de débordement à 320 px ; page ≈ 180 Ko hors scripts communs en cache.
- RH-007 Fin de mois : lecture pour le rôle Comptable (`canReadPayroll` / `assertPayrollRead`, clock.view + team.sensitive) ; l'envoi reste à la direction (clock.manage). Test `tests/integration/month-close.test.ts`.
- RH-003 Contrats : temps partiel avec répartition des heures par jour obligatoire et cas de modification (L3123-6, L3123-11) ; CDD/extra : caisse de retraite complémentaire et prévoyance (L1242-12) ; clause vidéo retirée quand l'employeur répond « Caméras : non » (Administration › établissement ; sans réponse elle reste, comme avant). Rédaction conforme au droit français (Jonas, 13/12/2026 : « prends ceux légal en France, pas besoin d'avocat, secteur HCR ») : `legalWording` (`src/lib/team/documents.ts`) réécrit, dans les modèles ALTAIR et dans les trames Word de l'avocat, la clause données personnelles (RGPD art. 6.1 b et c), les fautes graves qualifiées d'avance, le dénigrement (liberté d'expression), les « tâches ménagères », la clause caméras (« Sans objet » si non) ; extra : dispense de mutuelle demandée par écrit par le salarié, vacation prolongée avec son accord ; avertissements sans renvoi au règlement intérieur. Détail et sources : `docs/rh-conformite-contrats.md`.
- RH-004 Registre unique du personnel : partie « Stagiaires » séparée (tuteur demandé dans le formulaire, « À compléter » s'il manque ; lieu de présence) dans le CSV et le PDF (L1221-13 à 15, D1221-23 à 27).
- REG-008 Affichage obligatoire : « Imprimer en A4 », bouton « C'est au mur » (date de pose, `markPostingsPosted`, journal `posting.posted`), badge « Au mur depuis » / « À afficher » ; une affiche modifiée repasse « À afficher ».
- Migration 0223 (`0223_contrats_stagiaires_temps_partiel`) : `employee_contracts.part_time_schedule`, `intern_tutor`, `intern_place`.

## [0.417.0] — 13/12/2026 — Achats : prix du colis au panier (conditionnement saisi sur l'offre)

### Ajouté (Jonas, 13/12/2026 : « Eau gazeuse 50clx20, prix à la bouteille 0,56 €… quand j'ajoute au panier faut le vrai prix x20 »)
- Cause : le champ « Conditionnement » d'une offre sur la fiche produit n'était qu'un libellé ; le nombre (x20) n'était jamais lu. Pire, un libellé sur une offre d'une unité forçait un colis de 1 et masquait le conditionnement de la fiche produit.
- `supplier_offers.order_pack_size` (migration 0222, `0222_conditionnement_offres`) : unités de stock par colis chez ce fournisseur. `offerPackSize()` le retient en priorité, sinon la règle d'import v0.225. Le panier, le bon, les totaux et le franco utilisent déjà prix par unité de stock × colis : aucun changement de calcul, seulement la bonne taille de colis.
- Fiche produit › Offres fournisseurs : « Ce prix est » à l'unité / au colis entier / pour une autre quantité + « Conditionnement (unités par colis) » + nom du colis, aperçu « 20 × 0,56 € = 11,20 € HT » ; suggestion lue dans le nom (`src/lib/purchasing/pack-count.ts`). Au colis, le contenu de l'offre = colis (prix unitaire = prix ÷ colis) : jamais de double multiplication. Sans mode (imports, autres formulaires) : conditionnement inchangé.
- Jonas (13/12, 18 h 31) : unité de stock corrigible sur un produit déjà utilisé entre unités de comptage (pièce, bouteille, fût, carton, colis, lot, botte, `src/lib/purchasing/count-units.ts`) : même nombre, autre nom ; offres et historique de prix de l'offre suivent. Kg, L, heure, forfait restent figés.
- Chaque offre affiche le prix de son colis (« Colis x20 : 11,20 € HT »).
- Tests : `tests/unit/pack-count.test.ts`, `tests/integration/offer-pack-size.test.ts`.

## [0.416.0] — 13/12/2026 — Mes données : export complet, fermeture du compte, archive avant suppression

### Ajouté (audit 360° du 13/12/2026 validé par Jonas : « fait tout ce que tu as proposé » ; AUTONOMIE-001, AUTONOMIE-004, REG-013)
- Administration › Mes données : « Tout télécharger (ZIP) » (`/administration/donnees/export`, `src/lib/services/organization-export.ts`). Un CSV par table qui porte `organization_id` (lue dans le catalogue PostgreSQL : une table future est exportée sans changer le code), rangé par thème avec les libellés de la suppression d'établissement, plus Compte/Organisation.csv, Compte/Membres.csv et LISEZ-MOI.txt. Fichiers (colonnes bytea) dans « Fichiers/… », extension devinée des premiers octets, chemin noté dans le CSV. Valeurs en texte PostgreSQL (aucun flottant), décimales à virgule. Jamais exportés : sessions, invitations, abonnements push, colonnes de secret (mot de passe, jeton, code, clé chiffrée) ; IBAN et n° de sécurité sociale des salariés déchiffrés. Propriétaire avec accès complet seulement ; export tracé (audit `organization.export` + `file_downloads` source `organization_export`).
- Fermer mon compte (`/administration/fermer`, `src/lib/services/account-closure.ts`) : archive des 7 derniers jours + nom du compte retapé ; effacement programmé à 30 jours, annulable ; bandeau rouge pour le propriétaire ; étape du planificateur « fermetures de compte » qui efface comme la suppression par la plateforme (`eraseOrganization`, extrait de `platform-admin.ts`). Refusée pour la société de test interne et si un administrateur ALTAIR est membre.
- REG-013 : suppression d'un établissement ou d'une société refusée sans archive complète téléchargée dans les 7 derniers jours (`src/lib/services/export-archive-gate.ts`) ; l'écran de suppression devient « 1. Gardez une archive · 2. Confirmer ».
- Migration 0221 (`0221_fermeture_compte`) : `organizations.closure_requested_at` / `closure_requested_by`, source `organization_export` dans `file_downloads`.
- Tests : `tests/integration/organization-export.test.ts` ; les tests de suppression marquent l'archive comme prise (`markArchivesTaken`).

## [0.415.0] — 13/12/2026 — Hébergement plus fiable (audit à 360°, TECH-001 à TECH-007)

### Modifié (Jonas, 13/12/2026 : « fait tout ce que tu as proposé », audit à 360° de la v0.410)
- TECH-002 : les tests de bout en bout (parcours navigateur et accessibilité) bloquent la mise en ligne : le job `images` attend `verify` et `e2e` (ADR-280, remplace la réserve d'ADR-080). Environ 5 minutes de plus par mise en ligne.
- TECH-003 : sonde extérieure `.github/workflows/surveillance.yml` (toutes les 10 min, depuis GitHub, `https://altair.paris/api/health`, 3 essais), résultat envoyé au contrôle Healthchecks `altair-site` (`/fail` si le site répond mal). `deploy.sh` reçoit le secret `HEALTHCHECKS_PING_KEY` (6e ligne de l'entrée standard), contrôle sa forme et écrit les 3 signaux de vie du serveur dans `.env` (planificateur, sauvegarde, restauration), contrôles créés au premier appel (ADR-281). Rien n'est appelé sans ce secret.
- TECH-004 : supervision, ligne « Taille de la base » (`pg_database_size`, alerte au-delà de 20 Go, `DB_SIZE_ALERT_GB`) qui annonce le moment de sortir les fichiers de la base (ADR-282).
- TECH-006 : les étapes du planificateur des modules masqués pour tout le monde sont suspendues, pas supprimées : réservations des plateformes, rappels de réservation, challenges, boîtes mail, réseaux sociaux, rapports programmés, données publiques de Finance (`SchedulerStep.module`, `activeSchedulerSteps`, `moduleOfferedAnywhere` dans `src/lib/modules/packs.ts`). Réactiver le côté les relance.
- TECH-001 : PostgreSQL démarre avec `max_locks_per_transaction=512` (production et développement) : une base neuve accepte toutes les migrations d'un coup. Le déploiement qui l'apporte redémarre le conteneur de la base quelques secondes. README, RUNBOOK.
- TECH-005 : `ALTAIR_ROADMAP_90.md` à jour (71 lignes vérifiées passées « en production », note 68/100, correspondance avec l'audit du 13/12).
- TECH-007 : coût de la copie hors serveur chiffré (INTEGRATION_REGISTRY.md) ; Jonas a choisi le 13/12/2026 de garder seulement la copie chiffrée quotidienne sur son PC (K-481, justifié par sa décision).
- Tests : `tests/unit/scheduler-steps.test.ts`, `tests/integration/supervision.test.ts`.
## [0.414.0] — 13/12/2026 — Applications des stores : altair.paris, notifications natives, nouvelle version iOS

### Modifié (audit 360° du 13/12/2026, propositions APP-001 à APP-004 validées par Jonas : « fait tout ce que tu as proposé »)
- APP-001 : `src/lib/pwa/store-apps.json` → `host` = `https://altair.paris`, `legacyHosts` = `["altair.klencio.fr"]` ; `mobile/scripts/build-app.mjs` met les deux adresses dans `server.allowNavigation` (une ancienne adresse reste dans l'application). Témoins liés à l'adresse : reconnexion (et réappairage d'un appareil partagé) une fois après la mise à jour (K-474). K-414 soldé côté applications à la publication.
- APP-002 : la nouvelle version reprend le correctif K-432 (`mobile/www/offline.html`, v0.376) ; publication par `publish-mobile.yml` (étapes `apple` et `google`), soumission aux stores sur accord de Jonas.
- APP-003 : notifications des applications des stores. Le Web Push ne marche pas dans la vue web d'une application (WKWebView, WebView Android) : module natif `@capacitor/push-notifications` 9.0.2, ajouté seulement si configuré (`ANDROID_GOOGLE_SERVICES_JSON` pour Android, `ALTAIR_PUSH_IOS=oui` pour iPhone : droit `aps-environment` dans `App.entitlements`, `AppDelegate.swift` qui transmet le jeton, archive signée « - » pour garder le droit jusqu'à la signature d'Apple). Envoi serveur `src/lib/notify/native-push.ts` : Firebase Cloud Messaging HTTP v1 (compte de service, jeton OAuth RS256) et APNs HTTP/2 (jeton ES256 de la clé .p8), jeton périmé = appareil retiré. Appareils enregistrés dans `push_subscriptions` avec une adresse `fcm:<jeton>` ou `apns:<identifiant>:<jeton>` (sans migration). `saveNativePushSubscription` + action `saveNativePushAction` (application lue dans l'identité du navigateur), bandeau « Recevoir les alertes sur ce téléphone ? » (`src/components/shell/app-push.tsx`, une fois), bouton « Activer sur ce téléphone » dans Notifications, lien de la notification limité aux pages internes. Clés : secrets GitHub `ALTAIR_FCM_SERVICE_ACCOUNT`, `ALTAIR_APNS_KEY_P8`, `ALTAIR_APNS_KEY_ID` (+ `APPLE_TEAM_ID`) passés par le déploiement dans `.env` (base64). `apple-register.mjs --push` / étape `apple-notifications` active la capacité chez Apple. CI : jobs « avec notifications » (Firebase factice, contrôle du droit `aps-environment` dans l'archive).
- APP-004 : grille de test sur vrais appareils pour Jonas (document partagé dans le fil).
- Registre : connecteur `notifications_apps` (documenté, jamais appelé). Tests : `tests/unit/native-push.test.ts`, cas ajouté à `tests/integration/notification-center.test.ts`.
## [0.413.0] — 13/12/2026 — Achats et Affichage : corrections de l'audit 360°

### Corrigé (Jonas, 13/12/2026 : « fait tout ce que tu as proposé », audit 360° v0.410, points ACHATS-001, -002, -003, -005 et MKT-001 ; ACHATS-004 attend Pennylane)
- ACHATS-001 : accueil Achats, carte « Démarrer » en 3 étapes cochées toutes seules (Mes fournisseurs : Importer / Ajouter ; Leurs prix : Photo ou fichier ; 1re commande : Commander), visible jusqu'à la première commande envoyée, pour qui a `purchases.manage` et `stock.manage`. Mercuriale d'un fournisseur (`/fournisseurs/[id]/tarifs`) en photo ou en PDF en plus d'Excel/CSV : OCR locale existante (`ocrDocument`, Tesseract + pdftotext, gratuite) puis `priceRowsFromText` (`src/lib/imports/price-list-text.ts`, dernier prix à centimes de chaque ligne produit, sans flottant) et le même aperçu avant application. Photo réduite dans le navigateur (2 000 px, JPEG) sous la limite de 5 Mo.
- ACHATS-002 : accueil Achats sans débordement à 320 px (liste d'administration en `grid-cols-1`, liens `min-w-0`) ; barre du bas du module avec libellés courts entiers (Commande, Réception, Menu, Inventaire, Recettes) ; applications des stores : logo masqué sur téléphone, bouton Restaurant d'au moins 6,5 rem et choix « Tous » au lieu de « Tous les restaurants » (plus de « T » seul).
- ACHATS-003 : scénario de bout en bout `tests/integration/chaine-colis-kilo.test.ts` (mercuriale au carton → prix au kilo → commande en cartons → réception au kilo → inventaire au kilo et fiche technique en grammes ; mercuriale en photo par le même aperçu). Aucun écart trouvé.
- ACHATS-005 : tableau de bord des achats, pastille « Calculé sur les commandes reçues » toujours visible, même quand la description est coupée sur téléphone.
- MKT-001 : Affichage sur téléphone, une famille de modèles à la fois (Événements, Menus, Infos pratiques, `?modeles=`), carte « Pour une date précise » réservée à la tablette et à l'ordinateur, textes raccourcis (574 → 165 mots, 27 → 13 éléments touchables à 390 px).
- Sans migration. K-473. Tests : `tests/unit/price-list-text.test.ts`, `tests/integration/chaine-colis-kilo.test.ts`, étape e2e « téléphone 320 px ».
## [0.412.0] — 13/12/2026 — Audit 360° lot 1 : photo de pointage au choix, textes juridiques, mots de passe

### Modifié (Jonas, 13/12/2026 : « fait tout ce que tu as proposer », audit 360° v0.410, vague P0)
- RH-002 / REG-004 : réglage « Photo à la borne » par établissement (`clock_qr_settings.photo_mode` : `jamais`, `hasard` par défaut, `toujours` ; migration 0220). La signature reste obligatoire ; la photo n'est exigée par le serveur qu'en mode `toujours` ; en mode `hasard` la borne photographie environ 1 pointage sur 5 et propose « Continuer sans photo » si la caméra ne répond pas. Réglage dans Pointeuse › Codes PIN (`setPhotoMode`, journal `clock.photo_mode`). Source : CNIL, photographie systématique jugée excessive (mises en demeure du 27/08/2020).
- REG-001 : page `/mentions-legales` (LCEN art. 1-1 et 6) depuis `src/lib/site/legal.ts` : éditeur AJM SAS (Annuaire des entreprises, vérifié le 13/12/2026 ; capital, téléphone et e-mail donnés par Jonas), hébergeur OVH SAS (mentions légales d'OVHcloud). Liens dans le pied du site, la connexion et les pages juridiques ; ajoutée aux chemins communs des applications.
- REG-002 / REG-003 : CGU, politique de confidentialité et nouveau contrat de sous-traitance (`/sous-traitance`, RGPD art. 28.3) réécrits sur le service réel (gratuit, compte actif tout de suite, photo au choix, durées de conservation, bases légales, transferts) ; bandeau « Projet de texte » retiré, remplacé par la date de version. L'inscription fait accepter les trois textes et inscrit la version (`termsAccepted`) au journal. Relecture par un avocat recommandée.
- SEC-001 / REG-005 : `validatePasswordPolicy` refuse les mots de passe les plus courants (liste locale SecLists, MIT, + mots français), un caractère répété et les suites simples ; la longueur minimale reste 6 (décision du 05/12/2026).
- BUG-001 : conseil « adresse » du référencement vers `/administration/etablissements/<id>`.
- BUG-002 : avis et actualités Google d'un autre établissement → « Page introuvable » (comme une autre organisation).
- BUG-004 : sans clé de chiffrement valide, l'inscription affiche « indisponible : clé de chiffrement » au lieu de « page trop ancienne ».
- Tests : `tests/integration/emargement.test.ts`, `tests/integration/require-mfa.test.ts`, `tests/e2e/smoke.mjs`.
## [0.411.0] — 13/12/2026 — HACCP : points HACCP-001 à 004 de l'audit 360° (v0.410)

### Modifié (Jonas, 13/12/2026 : « fait tout ce que tu as proposer », audit 360° section 10)
- HACCP-001 : accueil HACCP sur téléphone (moins de 640 px) = « À faire maintenant », les 6 tuiles, les contrôles en alerte, puis « Autres contrôles » replié (`more-links.tsx`). Onglets du haut masqués sur l'accueil téléphone seulement (`SubNav` `phoneHiddenAt`), bandeau du jour, nettoyage, alertes détaillées et tableau d'état réservés à l'ordinateur et à la tablette. Mesure iPhone 13 (démo) : 400 → 55 mots. Même principe sur l'accueil de l'appareil HACCP appairé.
- HACCP-002 : compte neuf, « Pour démarrer » (`starter-card.tsx`, `src/lib/haccp/starter.ts`, `src/lib/services/haccp-starter.ts`) à la place de « Tout est à jour » : frigos, plan de nettoyage, attestation hygiène, tablette, premier relevé, cochés d'après les enregistrements. Affiché tant que frigos, nettoyage ou premier relevé manquent.
- HACCP-003 : zones tactiles d'au moins 44 px sur la traçabilité (allergènes, retrait de photo, Compléter, Retrouver un lot, Fermer, détails), l'annulation HACCP, le choix d'établissement HACCP et les onglets de module sur téléphone. Mesure iPhone 13 : 16 → 0 zone trop petite sur `/haccp/tracabilite`.
- HACCP-004 : HACCP › Personnel affiche « Formation hygiène · Obligation remplie » dès une personne formée ou dispensée (`trainingObligationMet`, Code rural art. L233-4) ; les autres salariés sont « Pas obligatoire » au lieu de « Non formé ».
- Sans migration. Tests : `tests/unit/haccp-starter.test.ts`, `tests/integration/haccp-starter.test.ts`, étape e2e « HACCP sur téléphone » (mots, onglets).

## [0.410.0] — 13/12/2026 — HACCP : photos d'étiquettes gardées 6 mois

### Modifié (Jonas, 13/12/2026 : « donc 6 mois ensuite supprimé », suite du test de charge 18 restaurants)
- Planificateur : étape « photos d'étiquettes de plus de 6 mois » (`purgeOldTracePhotos`, `src/lib/services/haccp-trace.ts`) qui efface les photos de `trace_label_photos` de plus de 6 mois (marge d'un jour), par lots de 500, avec une ligne au journal par organisation (`haccp.trace_photos_expired`). Le texte de l'étiquette (`trace_labels`) reste.
- Migration 0219 (`0219_photos_etiquettes_6_mois`) : déclencheur `altair_trace_photo_guard` sur `trace_label_photos` (effacement permis seulement après 6 mois ; avant, seul le retrait reste possible) et index sur `created_at`.
- Test `tests/integration/haccp-trace-photos-6-mois.test.ts`.

## [0.409.0] — 13/12/2026 — RH : affichage obligatoire rempli tout seul

### Modifié (Jonas, 13/12/2026 : « RH · Affichage obligatoire à générer automatiquement pour le lieu, pour tous les documents faisables »)
- RH › Affichage obligatoire (`/rh/affichages`) suit la liste officielle de service-public.gouv.fr (fiche F23106, vérifiée le 08/07/2026) : 12 affiches obligatoires (inspection du travail, médecine du travail, numéros d'urgence, horaires collectifs, congés payés, convention collective, égalité de rémunération, harcèlement, discriminations, DUERP, tabac et vapotage, organisations syndicales), consignes incendie selon les locaux, CSE dès 11 salariés et règlement intérieur dès 50 (« Non concernée » sous le seuil, effectif ALTAIR). Chaque affiche porte ses articles (liens Légifrance) et son mode : « Au mur » ou « Au mur ou dans l'appli ».
- Remplissage automatique : inspection du travail et service de santé au travail cherchés dans l'API Annuaire de l'administration (DILA, `src/lib/structure/labour-directory.ts`, seul le département et le nom du service saisi sont envoyés, mémoire 7 jours) ; horaires et pauses depuis les modèles de shift ; intitulé de la convention depuis l'IDCC (base KALI) ; signataire depuis les mentions employeur ; numéros nationaux d'urgence ; contacts de l'affiche Harcèlement composés depuis les affiches Médecine et Inspection + Défenseur des droits ; propositions ALTAIR marquées (période de congés légale par défaut, consultation du DUERP et de la convention, consignes incendie types).
- Textes de loi : les articles L3221-1 à L3221-7 du Code du travail sont reproduits mot pour mot depuis la base LEGI (`src/lib/compliance/legal-texts.ts`, @socialgouv/legi-data 2.587.0) ; le Code pénal (222-33, 222-33-2, 225-1 à 225-4) est donné par QR code vers la version à jour sur Légifrance. Points à faire valider par un professionnel affichés sous chaque affiche.
- Un seul encadré « À compléter » regroupe ce qu'aucune source ne donne (nom de l'inspecteur, point de rassemblement…) en un envoi (`fillPostingFields`, rien d'autre n'est effacé). Une affiche remplie toute seule est « Prête » sans enregistrement.
- PDF : texte long sur plusieurs pages (plus rien de coupé), taille ajustée pour tenir sur une page, références légales en pied de page, QR codes, ligne « Date et signature de l'employeur » pour l'horaire collectif. « Tout imprimer » laisse de côté les affiches non concernées.
- Mon espace › Documents : les affiches remplies toutes seules sont lisibles par les salariés, avec les liens vers les textes officiels.
- Sans migration. ADR-AFFICHAGES-AUTO, K-452. Tests : `tests/unit/postings-rules.test.ts`, `tests/integration/compliance-postings.test.ts`, `tests/integration/rh-inspection.test.ts`.
## [0.408.0] — 13/12/2026 — Objectifs du planning remplis depuis le CA visé et le % de masse salariale

### Ajouté (Jonas, 13/12/2026 : « je vise 15000 € de CA HT la semaine et 25 % de masse salariale et ça remplit auto toutes les autres cases, même chose pour le mois 100000 € »)
- RH › Objectifs : cases « CA HT visé » semaine et mois (`payroll_parameters.target_weekly_sales_ht` / `target_monthly_sales_ht`, migration 0218, versionnées comme les autres objectifs). Avec la masse salariale max en %, le formulaire remplit coût max (CA × %), heures max (coût ÷ coût horaire moyen chargé, arrondi à l'heure inférieure) et productivité minimale (CA ÷ heures) ; les cases calculées restent modifiables (`src/components/planning/objectives-fields.tsx`).
- Moteur pur `src/lib/finance/planning-objectives.ts` (`averageHourlyRate`, `objectivesFromTarget`) : taux brut des contrats en cours de l'établissement (dernier avenant) pondéré par la durée hebdomadaire, extras seulement à défaut, × (1 + charges patronales). Majorations non comprises (estimation). Sans coefficient de charges, seul le coût est rempli. Taux renvoyé seulement avec « team.sensitive » ou « finance.view ».
- Planning : sans CA tapé pour la semaine, le CA visé de la semaine sert de ventes budgétées (réparti par jour comme le CA prévu) ; sans budget du mois, le CA visé du mois sert de budget du mois.
- Tests : `tests/unit/planning-objectives.test.ts`, cas ajouté à `tests/integration/planning-strip.test.ts`.

## [0.407.0] — 13/12/2026 — Achats : tableau de bord des dépenses

### Ajouté (Jonas, 13/12/2026 : « pense comme … un patron qui regarde les chiffres des achats, inventaires, comme un directeur d'exploitation » ; lot Achats 1 choisi sur carte, « tous les lots en parallèle »)
- Page `/achats/tableau-de-bord`, ouverte à toute personne qui voit les achats (`purchases.view`, restaurants compris : hors `isCentralPurchasingPath`) : achats de la semaine (lundi → aujourd'hui) contre les mêmes jours de la semaine d'avant et les mêmes jours 52 semaines avant (N-1), achats du mois contre les mêmes jours du même mois N-1, achats depuis le 1er janvier contre la même période N-1, commandes envoyées pas encore reçues, douze derniers mois, répartition du mois par fournisseur (frais de livraison compris) et par famille, les 10 produits qui coûtent le plus (quantité reçue, fournisseurs, part du mois) ; chaque fournisseur, famille et produit avec son montant N-1 et l'évolution (si le même mois N-1 est couvert). Téléphone : top 10 en liste, sans défilement de côté. Choix de l'établissement ou du groupe.
- Source unique : bons réceptionnés (`receivedLineHt`, `deliveryFeeHt`) ; factures saisies et factures Pennylane non ajoutées (mêmes achats, sinon double compte). Chiffres `Figure` « réel non validé », « Donnée manquante » sans réception ; une comparaison (semaine d'avant, N-1) n'est affichée que si ALTAIR recevait déjà au premier jour de la période, sinon « Donnée manquante » ; période entamée signalée « Période incomplète ».
- Calculs purs en décimal exact `src/lib/purchasing/dashboard.ts` (périodes, totaux, parts, top produits) ; service `src/lib/services/purchase-dashboard.ts` (permission, `organization_id`, `requireEstablishment`, aucune écriture).
- Avoirs et factures sans commande non retranchés ni ajoutés : une réception enregistre déjà la quantité et le prix réellement livrés (un manquant vaut 0), retrancher l'avoir d'écart le compterait deux fois ; le rapprochement commande, bon de livraison, facture et avoir relève du lot Achats 3.
- `FigureCard` : libellé de la seconde comparaison réglable (`previous2Label`, « N-2 » par défaut).
- Menu Achats : entrée « Tableau de bord » (section Achats) ; accueil du module : tuile « Tableau de bord ».
- Tests : `tests/unit/purchase-dashboard.test.ts`, `tests/integration/purchase-dashboard.test.ts`, `navigation.test.ts` ajusté. Pas de migration.
## [0.406.0] — 13/12/2026 — Tenir 18 restaurants (test de charge)

### Modifié (Jonas, 13/12/2026 : « esque ALTAIR peut supporter 18 restaurants », carte « Oui, les 4 correctifs »)
- Test de charge local (18 restaurants fictifs × 20 salariés, outils `loadtest/`, jamais en production) : vitesse correcte en plein service, cœur unique de l'application saturé en rush ×2, disque menacé par les sauvegardes et les photos d'étiquettes.
- `deploy/backup.sh` : conservation des 3 dernières sauvegardes d'avant mise en ligne (au lieu de 14 jours), quotidiennes 7 jours (au lieu de 14), manuelles 14 jours. Mesure du 13/12 : 22 Go de sauvegardes pour une base de 0,5 Go.
- Application sur 2 copies du serveur (`scripts/cluster-server.cjs`, copié en `cluster.cjs` dans l'image, `ALTAIR_APP_WORKERS` défaut 2, `ALTAIR_APP_WORKER_HEAP_MB` défaut 512) ; conteneur 2 vCPU / 1,5 Go (`docker-compose.shared.yml`, `deploy.sh` met à jour les anciennes valeurs 1g / 1.0 de `.env`), dans le plafond de 3 vCPU / 6 Go d'ALTAIR. Planificateur : verrou PostgreSQL inchangé, état de la passe relayé entre copies (`receiveSchedulerTick`) pour la console. ADR-277.
- Photos d'étiquettes HACCP (traçabilité, rafale) réduites à 1 200 px, qualité 70 % (`LABEL_PHOTO`, `shrinkPhoto` accepte des options) : 430 → 133 Ko mesurés.
- Page Planning : formateurs de date de Paris créés une seule fois (`src/lib/team/clock.ts`, `src/lib/web/scope.ts`, `src/lib/services/leave.ts`).
- Mesures (rush ×2, 126 appareils) : Planning p95 5,8 s → 0,9 s, pointage 1 s → 0,17 s, 0 erreur. Test `tests/unit/cluster-scheduler.test.ts`. Pas de migration.

## [0.405.0] — 13/12/2026 — Ma charte : logo, couleurs et polices partout, un visuel en tous formats, retouche photo naturelle

### Ajouté (Jonas, 13/12/2026, lot Marketing 5 : « pense comme un graphiste… », puis « minimaliste, moins d'étapes possible, un serveur peut le faire, automatisé à fond »)
- Ma charte (`/affichage/charte`, bouton « Ma charte » d'Affichage) : logo, 3 couleurs, police des titres et des textes (polices gratuites d'Affichage), nom, Instagram, contact. Le logo ajouté sur une charte jamais réglée donne ses couleurs tout seul (`paletteFromLogo`, `src/lib/charte/rules.ts`) ; bouton « Couleurs du logo ». Aperçu story, carré et A4. `/studio/charte` renvoie ici (une seule charte). Migration `0217_charte_polices` (`studio_brands.poster_font`, `poster_font_titre`).
- Affiches à la charte : `createPoster` pose couleurs, polices et logo de la charte dès qu'elle est enregistrée (`withBrand` : texte forcé en noir ou blanc sous 4,5 : 1, accent invisible remplacé) ; modèles de la galerie montrés aux couleurs de la charte ; bouton « Ma charte » dans l'onglet Style (affiché seulement si l'affiche s'en écarte), « Créer ma charte » sinon. Logo des affiches : celui de la charte d'abord, puis celui de la carte d'avis.
- Tous les formats (`/affichage/[id]/formats`, bouton de l'éditeur, enregistre avant) : story 1080 × 1920, carré 1080 × 1080, portrait 1080 × 1350, Facebook 1200 × 630, Google 1200 × 900 au pixel près, A4 et A6 (PNG 150 ppp et PDF imprimeur) ; « Tout télécharger » ; « Vers Google » range l'image dans Mes photos Google (actualités).
- Retouche photo naturelle (`src/lib/images/retouche.ts`, sans IA ni service payant) : niveaux 0,5 % plafonnés à × 1,6, balance des blancs « monde gris » ± 10 %, tons moyens relevés si sombre (gamma ≤ 1,15), vibrance douce, netteté 3 × 3. Automatique à l'ajout d'une photo d'affiche (« Photo d'origine » renvoie l'originale) et dans Google › Mes photos (case « Retouche auto » cochée).
- Ma carte : pastilles des couleurs de la charte pour les textes et les formes.
- Tests : `tests/unit/charte.test.ts` ; étape e2e Studio mise à jour, étape e2e « Ma charte ».

## [0.404.0] — 13/12/2026 — Ma carte : cartes de l'année, carte du jour, menu sur Google

### Ajouté (Jonas, 13/12/2026 : lot Marketing 1 « Cartes de l'année » — un directeur qui change ses cartes et ses prix sur l'année, événements, cartes pré-enregistrées ; tout minimaliste et automatique)
- Dates des cartes (`menu_cards.schedule`, `src/lib/carte/schedule.ts`) : raccourcis d'une touche (Été, Automne, Hiver, Printemps, Saint-Valentin, Fêtes), dates tapées une seule fois ou chaque année ; une carte avec une saison et sans dates suit sa saison. Onglet « Dates » de l'éditeur.
- Carte du jour : la carte datée la plus courte du jour gagne, sinon la carte sans dates. Lien permanent par établissement (`establishments.menu_token`, même adresse /carte/[jeton]) et planche « QR des tables » (`/ma-carte/qr-tables`) : un QR imprimé une fois montre toujours la carte du jour. Les QR des cartes (v0.379) gardent leur carte.
- « Sur Google » (`src/lib/services/menu-google.ts`, `src/lib/google/food-menus.ts`) : la carte du jour envoyée au menu de la fiche Google (rubriques, plats, prix, description, allergènes vérifiés), puis renvoyée par le planificateur seulement quand elle change ; état dans `establishments.menu_google`. Plats sans prix non envoyés.
- Prix : hausse ou baisse limitée à une rubrique (`changePrices`) ; historique des prix changés à chaque enregistrement (`menu_cards.price_history`, 100 au plus) affiché dans l'onglet Prix.
- Ma carte : bandeau « Aujourd'hui » (carte du jour, QR des tables, interrupteur Sur Google), badge « Aujourd'hui » et dates sur les vignettes.
- Migration 0216_cartes_annee. ADR-275, K-449. Le calendrier marketing (v0.402) passe devant les dates : un événement qui porte une carte la met en carte du jour.

## [0.403.0] — 13/12/2026 — RH : Fin de mois pour la comptable

### Ajouté (Jonas, 13/12/2026 : « pour le module RH pense comme un comptable, pense comme un RH… », lot A choisi sur la carte avec les 5 autres en parallèle)
- Onglet RH › Fin de mois (`/rh/fin-de-mois`, droit `clock.manage`) : tout ce que la comptable reçoit pour établir les bulletins, au même endroit. ALTAIR ne fait pas la paie.
- Contrôle avant l'envoi (`monthChecks`, `src/lib/team/month-close.ts`) : heures comptées d'après le planning seul, pointages hors ligne à valider, heures sans contrat, durée du contrat manquante, demandes d'acompte sans réponse, absences injustifiées, entrée sans DPAE, arrêts de travail à joindre, sorties du mois (documents de fin de contrat). Rouge, orange, bleu ; rien n'empêche l'envoi.
- Variables de paie par salarié (`services/month-close.ts`) : contrat, entrée / avenant / sortie du mois, heures et majorations HCR (préparation de la paie existante, semaines dont le lundi tombe dans le mois), repas, absences (hors repos), absences injustifiées ; avec `team.sensitive` : acompte, saisie sur salaire, primes du mois, transport pris en charge, mutuelle (adhésion, dispense, « Non renseignée »). Excel `/rh/fin-de-mois/variables` (données du jour ou `version=N` telle qu'envoyée), liens vers le planning du mois (PDF, Excel) et la feuille de présence.
- Bouton « C'est envoyé à la comptable » (`closeMonth`, `team.sensitive`) : nouvelle table `payroll_month_closings` (une ligne par envoi, version 1, 2…, photo des variables, points rouges ou orange encore ouverts, note), audit `payroll.month.close`. Rien n'est verrouillé : les corrections faites ensuite sont listées (« Envoyé » barré / « Aujourd'hui ») par `diffVariables`, puis un nouvel envoi crée la version suivante.
- Migration `0215_fin_de_mois` (RLS). Tests : `tests/unit/month-close.test.ts`, `tests/integration/month-close.test.ts`.
## [0.402.0] — 13/12/2026 — Marketing : calendrier marketing automatique

### Ajouté (Jonas, 13/12/2026 : lot 3 « calendrier marketing auto » ; « automatise à fond », « minimaliste, le moins d'étapes possible, même un serveur peut le faire »)
- Page `/calendrier-marketing` (Marketing › Calendrier, module `calendrier-marketing` dans le pack Marketing) : un type, une date, « Ajouter » ; options repliées (heure, fin, titre, jours de préparation, carte, canaux). Moments de l'année à venir avec un bouton « Ajouter » chacun, interrupteur « Automatique ».
- Règles pures `src/lib/marketing-calendar/rules.ts` : 5 types à date libre (match, karaoké, brunch, happy hour, soirée) et 13 moments de l'année (dates calculées : Pâques, fête des mères avec la règle de la Pentecôte, fête des pères, beaujolais…), textes Google et légende Instagram/Facebook par modèle (aucune IA), affiche remplie sans « [à remplacer] ».
- Service `src/lib/services/marketing-calendar.ts` : `createEvent`, `prepareEvent` (affiche A4 + image 1080 × 1350 avec le fond ALTAIR du thème, légende, actualité Google « Événement » via `createCalendarGooglePost` : brouillon à valider, ou planifiée si la publication automatique Google est active), `archiveEvent`, `setAutoMoments`, `runMarketingCalendar` (étape « calendrier marketing » du planificateur, à partir de 6 h), crochet `scheduledMenuCard` pour les cartes de l'année.
- Migration `0214_calendrier_marketing` : tables `marketing_events` et `marketing_calendar_settings`, isolation RLS.
- Instagram et Facebook : image à télécharger et légende à copier ; rien n'est publié ni simulé tant que l'accès Meta n'est pas accordé (K-448).
- Tests : `tests/unit/marketing-calendar.test.ts`, `tests/integration/marketing-calendar.test.ts`.

## [0.401.0] — 13/12/2026 — Achats : postes, budgets de la semaine et commandes à valider

### Ajouté (Jonas, 13/12/2026, lot 2 Achats : « pense comme un contrôleur de gestion … un chef de cuisine qui commande, un directeur qui commande pour la salle » ; minimaliste, automatisé, faisable par un serveur)
- Poste sur chaque commande : `purchase_orders.cost_center` (cuisine, bar, salle, entretien ; vide = commande d'avant). Deviné d'après les familles des produits, au poids en euros (`src/lib/purchasing/cost-centers.ts`, `guessCostCenter`) : au panier (4 boutons, poste deviné présélectionné) et à l'envoi d'un brouillon sans poste.
- Budget HT par semaine (lundi → dimanche, Paris), par poste et par établissement : table `purchase_budgets` (RLS), page `/achats/budgets` (4 montants), `saveBudgets` (droit `purchases.approve` ou `budget.manage`), audit `purchase_budget.save`.
- Jauge (`BudgetBar`) : engagé de la semaine (commandes envoyées, confirmées, reçues ; montant reçu si connu) + panier, orange dès 80 %, rouge au-delà ; au panier, sur le côté de Commander, dans le bandeau « Voir mon panier » du téléphone et de l'appli COMMANDE, sur l'accueil Achats.
- Commande à valider : nouvelle permission `purchases.approve` (direction, manager, achats ; propriétaire). `sendOrder` refuse (`ApprovalRequiredError`) l'envoi d'une commande qui dépasse le budget de son poste par quelqu'un sans ce droit ; `sendOrRequestApproval` la marque alors « à valider » (`approval_requested_at/by`). Panier et brouillon passent par là ; bouton « Envoyer pour validation ».
- Validation en un clic (`approveOrder`, audit `purchase_order.approve`) : la commande part (numéro, e-mail au fournisseur s'il a une adresse). Refus avec motif (`rejectOrder`) : elle redevient un brouillon, motif affiché. Section « À valider » sur l'accueil Achats, bandeau sur la fiche commande, badge dans l'historique.
- Migration `0213_budgets_postes`. Tests : `tests/unit/cost-centers.test.ts`, `tests/integration/purchase-budgets.test.ts`.

## [0.400.0] — 13/12/2026 — Bulletins de paie en un seul dépôt (lot RH B)

### Ajouté (Jonas, 13/12/2026 : penser le module RH comme comptable, RH, salarié, directeur, patron, contrôleur URSSAF ; « minimaliste, le moins d'étapes possible », « automatisé à fond »)
- RH › Bulletins de paie (`/rh/bulletins`, team.sensitive) : dépôt d'UN PDF de paie (5 Mo, 400 pages max). `src/lib/team/payslip-split.ts` (pur, testé) reconnaît chaque page par le NIR imprimé (déchiffré en mémoire seulement), sinon prénom + nom (nom de naissance accepté) ; page sans nom après une page reconnue = « suite » à vérifier ; homonymes jamais devinés ; mois lu dans le PDF (`detectPeriod`).
- Tout reconnu avec certitude (NIR ou nom, mois lu) : distribution immédiate, sans écran de vérification. Sinon `/rh/bulletins/[id]` montre d'abord les pages à classer (aperçu d'une page `/rh/bulletins/[id]/page/[n]`, consultation auditée).
- Distribution (`services/payslip-batches.ts`) : un PDF par salarié (pdf-lib), `employee_files` catégorie « bulletin », visible dans Mon planning › Documents ; notification « Votre bulletin de paie de … est disponible » (nouvelle catégorie `documents_rh`, sans montant, e-mail coupé par défaut). Salariés sortis inclus. Bulletin déjà présent pour le mois : signalé, le nouveau s'ajoute.
- Le PDF groupé est effacé à la distribution ou à l'annulation (seule l'empreinte SHA-256 reste). Audit `payslip_batch.upload|distribute|cancel|view_page`.
- Suivi du mois : salariés sous contrat, bulletin déposé ou manquant, lu ou non par le salarié (journal `file_downloads`).
- Migration `0212_bulletins_depot` (table `payslip_batches`, RLS). Tests `tests/unit/payslip-split.test.ts`, `tests/integration/bulletins-depot.test.ts`.
- ALTAIR ne fait pas la paie et ne lit aucun montant.
## [0.399.0] — 13/12/2026 — HACCP : registre de décongélation, vérification mensuelle des thermomètres, DDM sur les entamés

### Ajouté (Jonas, 13/12/2026, lot F des améliorations HACCP : « pense à l'équipe qui UTILISE HACCP », « minimaliste, le moins d'étapes possible, même un serveur peut le faire »)
- Décongélation : nouveau type d'étiquette cuisine `decongelation` (étiqueteuse `/haccp/etiquettes?type=decongelation`, tuile « Décongélation » sur l'accueil HACCP et la tablette). Produit de la base, préparateur, imprimer : date limite = jour de mise en décongélation + J+n réglé par produit (`purchase_items.thawed_shelf_life_days`, carte « Produits décongelés » de Durées de conservation), plafonnée à la date d'origine ; mention « Décongélation au froid (0 à +4 °C). Ne jamais recongeler. » Étiquette de traçabilité `usage = decongelation` (rappel des dates de l'accueil). Registre `/haccp/decongelation` (recherche, réimpression, annulation avec motif).
- Thermomètres : tables `haccp_thermometers` et `thermometer_checks` (ajout seul, annulation motivée, jamais supprimées : déclencheurs `altair_haccp_cancel_only`, `altair_forbid_mutation`, `altair_forbid_truncate`). Page `/haccp/thermometres` : une carte colorée par thermomètre (à jour, bientôt, à vérifier, non fiable), bouton « Vérifier » (geste de l'eau glacée, valeur, prénom). Écart > 1 °C : action obligatoire (retiré, recalé, remplacé), action corrective `thermometre` inscrite et close avec ce geste ; « remplacé » crée le neuf à vérifier. Règles pures `src/lib/haccp/thermometers.ts`.
- Rappel mensuel : étape « thermomètres » du planificateur (`runThermometerReminders`), notification `thermometre_a_verifier` (catégorie Hygiène) aux responsables HACCP, au plus une fois par semaine et par thermomètre.
- Entamés : nature de la date d'origine (`kitchen_labels.original_date_kind`, DLC ou DDM). DDM : mention « Après ouverture · à consommer de préférence avant », une DDM dépassée n'interdit plus l'étiquette ni ne plafonne la date ; DLC dépassée toujours refusée. Date d'origine imprimée sur l'étiquette.
- Dossier HACCP PDF : sections « Décongélation » et « Vérification des thermomètres », lignes dans la synthèse.
- Migration `0211_thermometres_decongelation`. Tests : `tests/unit/haccp-thermometres.test.ts`, `tests/integration/haccp-thermometres-decongelation.test.ts`.


## [0.398.0] — 13/12/2026 — Marketing : visible partout (cohérence des fiches, page publique du restaurant, à faire de la semaine)

### Ajouté (Jonas, 13/12/2026 : « penser comme une société de référencement… avoir de la visibilité sur internet pour son restaurant » ; lot 4 « Visible partout »)
- Onglet « Visible partout » (`/referencement/partout`, sous-menu Google) : trois blocs courts, boutons explicites (consigne du porteur : faisable par un serveur).
- Cohérence nom, adresse, téléphone, site et horaires (`src/lib/seo/consistency.ts`) : fiche Google relue en direct et comparée champ par champ (adresses normalisées, « bd » = boulevard, téléphones +33/0, sites sans www), jours d'horaires différents nommés, lien « Corriger sur Google ». Autres sites présents : « Identique » ou « Différent » (cases Nom, Adresse, Téléphone, Site, Horaires) via `checkListing` ; une fiche repasse « À vérifier » quand le nom, l'adresse, le téléphone, le site ou les horaires changent. Aucune lecture des autres sites (Apple Business Connect : API réservée aux partenaires ; Bing Places : import depuis Google ; TheFork, Tripadvisor : pas d'API propriétaire).
- Page publique du restaurant `/restaurant/[adresse]` (indexée, `robots` ouvre `/restaurant/`, plan `/restaurant/sitemap.xml` déclaré dans robots.txt) : description, horaires (services de réservation, sinon fiche Google relevée par la synchronisation), adresse et itinéraire, appel, réservation en ligne, carte en ligne (pages + texte), allergènes, réseaux. Balisage schema.org « Restaurant » sans note ni avis. Mise en ligne d'un bouton (`setPublicPage`, adresse unique créée une fois depuis le nom et la ville). Démonstration, test, organisation suspendue ou supprimée : jamais servie.
- À faire de la semaine (`src/lib/seo/weekly.ts`) : recherches Google du mois (hors recherches sur le nom) absentes de la description, jour cherché mais fermé, actualité Google sur le thème le plus cherché, avis sans réponse, fiches à corriger, page à mettre en ligne, site indispensable manquant ; « Fait » gardé pour la semaine ISO (`seo_profiles.weekly_done`).
- Synchronisation Google : la fiche relevée garde aussi les horaires détaillés (`FicheInfo.week`).
- Migration `0210_visible_partout` : `seo_profiles.public_slug` (index unique), `public_enabled`, `weekly_done` ; `seo_listings.hours_hash`, `mismatches`.
- Tests : `tests/unit/seo-visible-partout.test.ts`, `tests/integration/visible-partout.test.ts`.
## [0.397.0] — 13/12/2026 — Achats : alertes de hausse de prix, impact sur les plats, brouillon de négociation

### Ajouté (Jonas, 13/12/2026, lot Achats 5 : « pense comme un contrôleur de gestion, un responsable des achats… » ; règles : minimaliste, peu de texte, automatisé)
- Page `/achats/prix/hausses` (menu Achats › « Hausses de prix », lien depuis Historique des prix et depuis le centre d'alertes) : surcoût annuel total (Figure estimée), une carte par produit en hausse au-delà du seuil réglé, triée par surcoût.
- Par produit : fiches techniques et plats touchés, coût par portion avant/après, marge HT par portion et coût matière avant/après (coût calculé deux fois par `costRecipeGraph`, le produit remis à P0 puis à P1 ; sous-recettes comprises) ; fournisseur moins cher connu (`cheaperSupplier` : autre fournisseur, offre commandable, même base kg/L) avec économie sur 12 mois (`potentialSaving`).
- Brouillon d'e-mail de négociation (`negotiationEmail`, + phrase « offre équivalente » sans nommer le concurrent) : modifiable, « Ouvrir ma messagerie » (mailto) ou « Copier ». ALTAIR n'envoie rien, aucune écriture (pas d'audit nécessaire).
- Service `services/price-rise-alerts.ts` (purchases.view ; fiches seulement avec recipes.view), `offerComparisons` (comparatif de plusieurs produits), calculs purs `finance/price-rise-impact.ts`. Tests unitaires et d'intégration, étape e2e.
- Pas de migration.

## [0.396.0] — 13/12/2026 — Marketing : mes notes partout

### Ajouté (Jonas, 13/12/2026 : « un restaurant qui veut avoir les meilleures notes partout », lier TheFork et d'autres sites que Google)
- Marketing › Google › **Mes notes partout** (`/reputation/partout`) : note globale pondérée par le nombre d'avis, une tuile par plateforme (Google, Tripadvisor, TheFork, Facebook, Yelp, Uber Eats, Deliveroo) avec note, nombre d'avis, tendance sur une semaine, « À mettre à jour » après 7 jours, boutons « Répondre » (espace pro de la plateforme) et « Ma page ». Google : lu automatiquement (API Business Profile, relevé du jour gardé à chaque synchronisation) ; autres : deux chiffres recopiés, aucune lecture des sites.
- « Un avis à répondre ailleurs que sur Google ? » : avis collé → page de l'avis avec la réponse de sa note prête à copier et bouton « Ouvrir TheFork / Tripadvisor… ».
- QR code d'avis « équilibré » (par défaut) : dès que deux plateformes ont leur lien « laisser un avis », le QR (page Lien et QR code, carte d'avis imprimée) devient `/avis/<jeton>` et envoie chaque client vers la plateforme qui a le moins d'avis (TheFork, Yelp, Uber Eats et Deliveroo exclus : avis réservés à leurs clients ou sollicitation interdite). Choix « Toujours Google ». Scans comptés par plateforme (30 jours).
- Migration `0209_notes_partout` : tables `review_platforms`, `review_platform_ratings`, `review_qr_scans` (RLS), colonnes `reputation_settings.qr_mode` / `qr_token`, sources d'avis `yelp`, `ubereats`, `deliveroo`. ADR-272, K-445.

## [0.395.0] — 13/12/2026 — Mon planning : mes heures, compteurs et alerte de planning modifié (lot RH E)

### Ajouté (Jonas, 13/12/2026 : « pense comme un salarié … », lot E choisi parmi les 6 lots RH ; « minimaliste, moins d'étapes, automatisé à fond »)
- Onglet « Heures » de l'application salarié (`/mon-planning/heures`, navigation par mois) : heures du mois (validées = heures réelles, sinon prévues), jours travaillés, contrat mensualisé (base × 52 / 12) en repère, absences du mois, semaine par semaine avec écart au contrat ; compteur de bande d'heures (si activée pour l'établissement, 8 dernières semaines) ; congés payés et repos compensateur. Uniquement les semaines publiées pour l'équipe du salarié, jamais un brouillon. Service `src/lib/services/my-counters.ts` (`myMonthHours`, `myCounters`) ; `myHourBank` dans `hour-bank.ts` (sa fiche seule, sans `team.view`).
- Accueil de l'application : trois tuiles (heures du mois, bande d'heures, congés) qui mènent à l'onglet Heures.
- Alerte « mes horaires ont changé » : table `planning_notices` (migration `0208_mes_heures_alertes`, numéro provisoire) = version envoyée à chaque salarié par semaine. Étape du planificateur « alertes de planning modifié » (`runPlanningNotices`) : semaine publiée, pas terminée, modifiée sans nouvelle modification depuis 10 min → seuls les salariés dont les lignes ont changé sont prévenus (centre de notifications : cloche, push, e-mail selon préférences ; e-mail de la fiche sans compte si Gmail de l'organisation relié). Pas de SMS. Modifier puis revenir en arrière : aucune alerte. Semaine publiée avant cette version : sert d'abord de référence, sans alerte. Audit `planning.change_notice`.
- Dans l'application, les jours changés sont marqués « Modifié » et l'en-tête donne la date du changement (remplace l'ancien bandeau « Planning modifié » commun à toute l'équipe).

### Modifié
- Republier une semaine déjà publiée : seuls les salariés dont les horaires ont changé reçoivent « Planning modifié » (avant : toute l'équipe). Lien des alertes vers `/mon-planning`. E-mail : jours changés suivis de « (modifié) », jour retiré = « plus de shift ».
- Tests : `tests/integration/mes-heures-alertes.test.ts`.
## [0.394.0] — 13/12/2026 — RH : dossier contrôle URSSAF / inspection du travail, affichage obligatoire

### Ajouté (Jonas, 13/12/2026 : « pense comme un contrôleur d'URSSAF et un contrôleur des salariés » ; lot RH D)
- `src/lib/team/inspection-pack.ts` (règles pures, testées) : pièces par salarié (registre, DPAE, contrat signé, planning signé, feuille de présence, autorisation de travail hors UE/EEE/Suisse, visite d'information et de prévention), état prêt / à vérifier / manquant / réservé / sans objet, résumé en %, liste « À faire ». Liste ALTAIR et repères d'articles « à valider par un professionnel ».
- `src/lib/services/rh-inspection.ts` : `rhInspectionCheck` (team.view, salariés sous contrat sur la période, 1 à 12 mois), `rhInspectionDossier` (team.manage, ZIP en flux : sommaire, registre PDF + CSV, accusés DPAE, contrats signés, feuilles de présence du mois, copies des titres si team.sensitive, affiches salariés et dates de visite pour l'inspection du travail ; jamais de bulletin, NIR, IBAN ni fichier de santé ; audit `rh.inspection_dossier` + `file_downloads` avant envoi).
- Lien contrôleur RH : `inspection_shares.scope = 'rh'` (migration `0207_controle_rh`), `createRhShare` / `listRhShares` / `revokeRhShare`, page publique `/controle` (vue « Dossier du personnel ») et ZIP `/controle/rh` en POST ; sommaire sans suivi interne ; lien inopérant si l'auteur perd team.manage. Audits `rh.share_create`, `rh.share_revoke`, `rh.share_access`.
- Pages `/rh/controle` (organisme et période en pastilles, % prêt, « À faire » avec « Corriger », tableau par salarié, lien + QR) et `/rh/affichages` (affiches salariés du générateur Conformité avec les droits RH : `listPostings` / `savePosting` / `postingsPdf` acceptent `{ rh: true }`), route `/rh/affichages/pdf`, `/rh/controle/dossier`.
- Affichage numérique : `myEstablishmentPostings` (self.view), section « Affichage du restaurant » dans Mon espace › Documents (affiches remplies seulement).
- Tests : `tests/unit/inspection-pack.test.ts`, `tests/integration/rh-inspection.test.ts`.

## [0.393.0] — 13/12/2026 — Inventaire par zone, valeur du stock, ratio matière réel (lot 4 Achats)

### Ajouté (Jonas, 13/12/2026 : « pense comme un contrôleur de gestion… un patron qui regarde les chiffres des achats, inventaires » ; lot 4 choisi par carte)
- Zones de stockage (`src/lib/stock/storage-zones.ts`) : Chambre froide, Congélateur, Réserve, Bar, Cave proposées d'office, zones libres gardées ; valeur par zone (ligne sans prix exclue, zone sans valeur = Donnée manquante).
- Comptage (`count-form.tsx`) : pastilles par zone avec « comptés / total » dès qu'un produit a une zone (sinon par catégorie) ; sélecteur « ranger dans… » sur un produit sans zone (`setProductZone`, audit `product.update`) ; textes raccourcis.
- `saveInventoryCounts(…, { merge: true })` : seuls les produits touchés sur l'appareil sont envoyés et remplacés, deux personnes comptent deux zones sans s'écraser. Retourne le nombre total de lignes.
- Page `/stocks/ratio-matiere` + `src/lib/services/food-cost.ts` / `src/lib/stock/food-cost.ts` : entre deux inventaires validés, stock début/fin par zone, consommation réelle par groupe (alimentaire, boissons ; non alimentaire hors ratio), théorique (ventes × fiches, `theoreticalGap`), écart inexpliqué, ratio matière réel et théorique sur le CA HT de caisse, écart en points, produits qui expliquent l'écart. Aucune vente : CA et ratios « Donnée manquante » (Cashpad pas encore branché). CA lu seulement avec `sales.view`.
- Inventaire validé : valeur par zone et lien « Ratio matière ».

### Modifié
- `/stocks/pertes`, `/stocks/ecarts` et `/stocks/ratio-matiere` rouverts aux restaurants (`CLIENT_OPEN_PATHS`, layouts réservés supprimés) ; entrée « Ratio matière » dans le menu Achats (Opérations).
- Tests : `tests/unit/food-cost.test.ts`, `tests/integration/food-cost.test.ts`, navigation et e2e ajustés. Pas de migration.

## [0.392.0] — 13/12/2026 — Achats : contrôle des commandes (lot Achats 3)

### Ajouté (Jonas, 13/12/2026 : « pense comme un contrôleur de gestion, un contrôleur de commande, un responsable des achats… » ; lot 3 choisi par carte)
- Page `/achats/controle` (menu Achats et accueil du module, ouverte aux restaurants) : par commande envoyée, confirmée ou reçue de la période (30 derniers jours par défaut), commande (commandé / reçu HT), bon de livraison lu et facture Pennylane (lecture seule) côte à côte, empilés sur téléphone. Onglets Écarts à réclamer / Avoir demandé / À compléter / Conformes / Traitées.
- `src/lib/services/order-control.ts` : `orderControlBoard` réutilise `supplier-control.ts` (même rapprochement ligne à ligne) ; écart = somme des seules lignes payées en trop (`overchargedHt`, une ligne moins chère ne compense pas) ; facture Pennylane prioritaire, sinon bon de livraison ; une même facture n'est rattachée qu'à une commande (la reçue, puis la plus proche en date) ; « Donnée manquante » quand un document manque. `pendingCredits` (demandes à envoyer ou envoyées sans réponse depuis plus de 7 jours, comptés depuis la dernière relance), `recoveredCredits` (avoirs obtenus soldés dans la période), `boardTotals`.
- Relance en un clic : `remindCreditRequest` (`credit-auto.ts`) renvoie la demande depuis la boîte d'envoi du restaurant, objet « Relance : … », audit `credit_request.remind` ; une demande encore à envoyer part pour la première fois. Rien ne part sans clic.
- Bouton « Demander l'avoir » (demande préremplie depuis la commande) sur chaque écart d'une commande reçue.
- Migration `0206_avoirs_relances` : `credit_requests.last_reminded_at`, `credit_requests.reminder_count`.
- Tests : `tests/integration/order-control.test.ts`.

## [0.391.0] — 13/12/2026 — HACCP : écran « À faire maintenant » (lot A)

### Ajouté (Jonas, 13/12/2026 : « on va faire module par module dans le HACCP », « pensé comme un contrôleur d'hygiène / formateur d'hygiène », « surtout pense à l'équipe qui UTILISE HACCP » ; lot A choisi parmi les 7 proposés)
- `src/lib/haccp/now.ts` (pur) : tâches du jour dans l'ordre (en retard, maintenant = dans l'heure ou sans heure, plus tard), une tournée de relevés par heure regroupant les équipements (le k-ième relevé du jour couvre la k-ième heure), postes de nettoyage dus, listes de contrôle non faites, livraisons attendues non contrôlées (jamais « en retard », pas d'heure de livraison connue). Heures par défaut selon le nombre de relevés par jour (1 : 11 h ; 2 : 11 h et 19 h ; 3 ; 4).
- `src/lib/haccp/why.ts` : le « pourquoi » et « quoi faire si ça ne va pas » par type de tâche et d'équipement (frigo, congélateur, maintien au chaud, nettoyage, liste, réception), textes fixes sans IA.
- `src/lib/services/haccp-now.ts` : `haccpNow`, `getHaccpDaySettings`, `saveHaccpDaySettings` (haccp.manage, audit `haccp_day_settings.save`), `runHaccpLateAlerts` (planificateur, étape « HACCP en retard », toutes les 15 min) : rappel unique par tâche, établissement et jour aux responsables HACCP de l'établissement (notification `haccp_en_retard`, sujet Hygiène : cloche, téléphone, e-mail selon préférences), rien les jours fermés d'après le planning.
- Carte `NowCard` en haut de la tablette HACCP et de l'accueil HACCP : tâche du moment en grand, bandeau rouge si retard, « C'est fait » pour un poste de nettoyage (ou « Avec une photo »), « Ensuite » (4 suivantes).
- Page `/haccp/heures` « Heures et rappels » (Registres et réglages › Réglages) : 4 heures de tournées, délai du rappel (15 min à 2 h, ou aucun), aperçu par équipement, liste des postes et listes sans heure limite.
- Migration `0205_haccp_a_faire_maintenant` : tables `haccp_day_settings` et `haccp_late_alerts` (RLS).

### Modifié
- Registres et réglages : « Tablettes et téléphones » et « Heures et rappels » montrés aux seuls responsables HACCP.
- Tests : `tests/unit/haccp-now.test.ts`, `tests/integration/haccp-now.test.ts`.
## [0.390.0] — 13/12/2026 — HACCP : plan de maîtrise sanitaire rédigé par ALTAIR

### Ajouté (Jonas, 13/12/2026 : lot C des améliorations HACCP, « pensé comme un contrôleur d'hygiène / formateur d'hygiène », « pense à l'équipe qui UTILISE HACCP »)
- `src/lib/haccp/pms.ts` (`buildPms`, fonction pure) : plan en 8 sections (présentation, personnel, locaux et équipements, nettoyage, nuisibles, eau et déchets, approvisionnement, plan HACCP, traçabilité et durées de vie, enregistrements). Chaque section est « Renseigné », « À valider » (texte type à adopter par le responsable) ou « Donnée manquante » (avec le lien vers la page où la régler). Une obligation n'est citée qu'avec son texte (règlement (CE) 852/2004 et 178/2002 art. 18, arrêté du 21/12/2009, décret 2011-731) ; le reste est « À valider ». Consignes « Pour l'équipe » dans chaque section.
- `services/haccp-pms.ts` : données lues dans les réglages existants (équipements, sondes, plan de nettoyage, listes de contrôle, méthodes de refroidissement, durées de conservation, fournisseurs, contrats nuisibles et laboratoire) et compteurs des 30 derniers jours ; réglages du plan (responsable, activité, eau, déchets) ; validation avec empreinte SHA-256 du plan : « À revalider » dès qu'un réglage repris change ; PDF avec cadre de signature. Aucune donnée salarié.
- Page `/haccp/pms` (Registres et réglages › Suivi et dossier) et `/haccp/pms/pdf` ; accès contrôleur : bouton « Télécharger le plan de maîtrise sanitaire » (`/controle/pms`, POST, consultation tracée `kind: pms`).
- Migration `0204_plan_maitrise_sanitaire` : table `haccp_pms_profiles` (RLS).
## [0.389.0] — 13/12/2026 — RH : entretiens professionnels (rappel, fiche simple, signature à l'écran, dossier)

### Ajouté (Jonas, 13/12/2026 : « pense comme un comptable, un RH, un salarié, un directeur, un patron, un contrôleur URSSAF » ; lot F des améliorations RH)
- Onglet RH › Entretiens (`/rh/entretiens`, droit `team.manage`) : une ligne par salarié avec le prochain entretien de parcours professionnel (ou état des lieux à 8 ans) calculé par `reviewsDue`, retards, planifiés, dernier PDF ; boutons « Commencer » (`startReviewNow`) et « Planifier ».
- Fiche `/rh/entretiens/[id]` : les 5 points du compte rendu (C. trav. L6315-1, loi 2025-989 : compétences, parcours, besoins de formation, souhaits d'évolution, information CPF/CEP), cases de l'état des lieux, formations déjà enregistrées rappelées. `saveReviewSheet` (brouillon) et `signReviewSheet` : points obligatoires, signatures tracées du salarié et du responsable (`parseDrawnSignature`), entretien réalisé, PDF signé (`reviewReportPdf` avec images et horodatage) rangé dans les documents du salarié (catégorie « entretien », visible dans son espace). Une fiche signée ne se modifie plus (aussi `recordReview`).
- Migration `0203_entretiens_signes` : colonnes `competences`, `career`, `evolution_wishes`, `checks`, signatures et dates de signature sur `employee_reviews`, contrainte de cohérence et de taille.

### Corrigé
- « À surveiller » utilisait encore l'ancienne règle « tous les 2 ans » : même règle que la page Entretiens (premier dans l'année de l'embauche, puis tous les 4 ans, loi 2025-989, à faire valider), lien vers RH › Entretiens.
- Tests : `tests/unit/review-sheet.test.ts`, `tests/unit/rh-suivi.test.ts`, `tests/integration/team-development.test.ts`.
## [0.388.0] — 13/12/2026 — Achats : comparer les établissements et résumé du lundi

### Ajouté (Jonas, 13/12/2026, lot 6 Achats : « pense comme un directeur d'exploitation »)
- Page `/achats/etablissements` (menu Achats › Comparer les établissements, ouverte aux restaurants) : établissements classés par ratio matière (résultat estimé, droit Finance), puis pertes / CA et écart de stock ; colonnes CA HT, achats de marchandises HT (factures − avoirs, à défaut réceptions), pertes déclarées (hors retours fournisseur), pertes / CA, écart de stock inexpliqué (deux derniers inventaires validés), écarts de livraison non traités (30 jours), avoirs en attente. Meilleur en vert, moins bon en rouge (`rankFlags`). Périodes : semaine passée, ce mois, mois passé. Donnée absente = « Donnée manquante », jamais classée.
- Résumé Achats du lundi : sujet `resume_achats` du centre de notifications, désactivé par défaut (sur demande) ; bouton « Recevoir chaque lundi » sur la page. Planificateur : à partir du lundi 8 h (rattrapé dans la semaine), une fois par organisation et par semaine (`purchasing_weekly_digests`), contenu établi avec les droits de chaque destinataire, envoyé par la boîte Gmail de l'organisation. Démonstration exclue.
- Modules : `src/lib/purchasing/establishment-ranking.ts` (pur), `src/lib/services/establishment-comparison.ts`.
- Migration `0202_resume_achats_lundi`, RLS. Tests : `tests/unit/establishment-ranking.test.ts`, `tests/integration/establishment-comparison.test.ts`.

## [0.387.0] — 13/12/2026 — HACCP › Personnel : formation hygiène, attestations, règles signées

### Ajouté (Jonas, 13/12/2026 : lot D des améliorations HACCP, « pensé comme un contrôleur d'hygiène, formateur d'hygiène », « pense à l'équipe qui UTILISE HACCP »)
- Page `/haccp/personnel` : état de l'établissement (rouge si personne n'est formé, orange s'il reste des signatures, une attestation ou un rappel), tableau de l'équipe (formation, attestation, rappel, signature), liste « À signer » en grands boutons pour la tablette.
- Attestation (photo réduite dans le navigateur ou PDF) : `addHygieneProof` (`haccp.manage`) enregistre une formation `employee_trainings` catégorie `hygiene` et le fichier dans `employee_files` (catégorie `formation`) : réutilise le module Équipe, aucun doublon. Trois preuves : formation 14 h, diplôme dispensant, 3 ans d'expérience.
- Rappel de recyclage au choix du restaurant (aucun, 3 ans, 5 ans, date), modifiable : les textes ne fixent aucune durée de validité (« à faire valider »).
- Règles d'hygiène du personnel (8 règles, version `2026-12`) signées au doigt (`haccp.record`, tablette HACCP comprise) : table `hygiene_rule_signatures` (texte signé, PNG, IP, appareil), audit `haccp.hygiene_rules.sign`. Changer la version demande de signer à nouveau.
- Accueil HACCP : lien « Personnel et hygiène » (rouge si personne n'est formé) ; tablette : tuile « Règles d'hygiène » avec le nombre de signatures à faire ; Registres et réglages : entrée Personnel et hygiène.
- Migration `0201_personnel_hygiene` (RLS). Tests : `tests/unit/haccp-personnel.test.ts`, `tests/integration/haccp-personnel.test.ts`.
## [0.386.0] — 13/12/2026 — RH › Masse salariale

### Ajouté (Jonas, 13/12/2026 : « pense comme un patron qui regarde les chiffres MASSE SALARIALE », lot C des lots RH)
- Page `/rh/masse-salariale` (onglet « Masse salariale » du sous-menu RH, visible avec `team.sensitive` ou `finance.view`) : chiffres clés (réel chargé, % des ventes, paie déclarée ou prévu, projection) avec N-1, tableau « Comparé à l'an dernier » (chargé, brut, paie déclarée, heures, CA HT, ratio en points, productivité), carte « Bulletins et estimation » (écart une fois la période terminée), puis le détail prévu / réel existant et le coefficient de charges + primes.
- Moteur pur `src/lib/finance/rh-payroll.ts` : `minusOneYear` (29/02 → 28/02), `bookedPayroll` (charges « salaires et cotisations » au prorata des jours, « Donnée manquante » sans charge, statut le plus faible), `compareYears`, `productivity`, `bookedGap`. Service `src/lib/services/rh-payroll.ts` (`getRhPayroll`) qui réutilise `getPayrollTracking` pour N et N-1.
- `computePayrollTracking` : regroupement `positions` (poste du contrat en vigueur le jour travaillé, « Poste non renseigné » à la fin) et totaux `plannedMinutes` / `actualMinutes`.

### Modifié
- `getPayrollTracking` accepte aussi `team.sensitive` (rôle RH sans Finance) ; ventes toujours soumises à `sales.view`.
- Vue du suivi et réglages (coefficient versionné, primes, paramètres) extraits de la page Finance en composants partagés `src/components/finance/payroll-tracking-view.tsx` et `payroll-settings.tsx` (aucune copie) ; période commune `src/lib/web/payroll-period.ts`. La Finance gagne le tableau « Par poste ».
- Liens « masse salariale » du planning et de la proposition de planning vers RH (la Finance est masquée dans les packs).
- Tests : `tests/unit/rh-payroll.test.ts`, `tests/integration/rh-payroll.test.ts`. Pas de migration.
## [0.385.0] — 13/12/2026 — HACCP : rappels de produits réaffichés, alertes claires pour l'équipe

### Modifié (Jonas, 13/12/2026 : lot G des améliorations HACCP, « Commence les 7 lot en même temps »)
- `src/lib/haccp/sections.ts` : onglet de terrain « Rappels produits » (`/haccp/rappels`) réaffiché (retiré en v0.249). Tuile « Rappels produits » sur l'accueil HACCP (ordinateur et tablette), rouge avec le nombre à traiter.
- `RecallBanner` (nouveau) : bandeau rouge « Produit rappelé dans vos achats : ne pas servir » (orange « à vérifier » si seul un rapprochement marque + nom) en haut de l'accueil HACCP et de la tablette, tant que l'action corrective n'est pas close. Service `openRecallAlerts` (permission `haccp.view`, `requireEstablishment`, filtrage `organization_id`).
- Page Rappels, minimaliste (règle de Jonas du 13/12 : « moins d'étapes possible », un serveur doit pouvoir le faire) : textes courts, force en pastille, 3 étapes de 5 mots, 4 boutons en un toucher (« Pas chez nous », « Trouvé : rendu au fournisseur », « Trouvé : jeté », « Déjà consommé », texte complet gardé au registre) + « Autre » replié (`closeCorrectiveActionAction`, audit inchangé).

### Corrigé
- `parseRecall` : « tous les lots » / « tous lots » / « l'ensemble des lots » n'est plus pris pour un numéro de lot (fiches réelles du 12/12/2026) ; un même code-barres donne alors « Concerné » au lieu de « Probablement concerné ». Les fiches déjà lues gardent l'ancien lot jusqu'à leur mise à jour.
- API RappelConso revérifiée le 13/12/2026 (navigateur) : 14 244 fiches, dernière publiée le 12/12/2026. Pas de migration.

## [0.384.0] — 13/12/2026 — HACCP : visite blanche

### Ajouté (Jonas, 13/12/2026 : lot B des améliorations HACCP, « pensé comme un contrôleur d'hygiène / formateur d'hygiène », « surtout pense à l'équipe qui UTILISE HACCP »)
- Grille `src/lib/haccp/visite-blanche.ts` (règles, sans IA ni service payant) : 7 domaines (chaîne du froid, réception, nettoyage, traçabilité et DLC, cuisson/refroidissement/huiles, nuisibles, autocontrôles et actions correctives). Écarts « urgent » (risque client aujourd'hui), « majeur » (relevé par écrit), « mineur », « conseil » (sans effet sur le niveau). Niveau = écart le plus grave, sur les 4 niveaux publics d'Alim'confiance. Registres : < 80 % fait = majeur, < 95 % = mineur, un relevé de trop ne compense pas un oubli.
- Service `haccpVisiteBlanche` (`src/lib/services/haccp-visite-blanche.ts`) : 30 jours ouverts jusqu'à hier, à partir de `haccpDailyGrid`, `haccpDashboard`, `routineStats`, `traceStats`, `openedProductsWatch`, `openCorrectiveCount`, `pestOverview`, `labOverview`. Lecture seule, `haccp.view` + `requireEstablishment`.
- Page `/haccp/visite-blanche`, textes courts (Jonas : « évite les grosses phrases, le texte des boutons suffit ») : niveau estimé avec l'échelle des 4 niveaux, points à reprendre (titre + bouton vers la page qui corrige, « Pourquoi ? » repliable), points en ordre, conseils. Mention « estimation, pas la note officielle ». Liens depuis l'accueil HACCP et « Registres et réglages › Suivi et dossier ».
- Tests : `tests/unit/haccp-visite-blanche.test.ts`, `tests/integration/haccp-visite-blanche.test.ts`. Pas de migration.

## [0.383.0] — 13/12/2026 — HACCP : allergènes pour l'équipe et dans le dossier

### Ajouté (Jonas, 13/12/2026, lot E des améliorations HACCP : « pense à l'équipe qui UTILISE HACCP »)
- Page `/haccp/allergenes` (droit `haccp.view`, donc ouverte au salarié et à la tablette HACCP sans accès aux fiches techniques) : 14 grandes touches « Le client ne mange pas », recherche de plat, bouton « Nouveau client » ; chaque plat affiche Convient / Traces possibles / Ne pas servir / Ne pas garantir avec la phrase à dire. Liens depuis l'accueil HACCP, l'accueil tablette et « Registres et réglages ».
- `haccpAllergens(ctx)` (`services/allergen-matrix.ts`) : même calcul que la matrice des fiches techniques, sous le droit HACCP. Logique de réponse pure dans `src/lib/haccp/allergens.ts`.
- Dossier HACCP PDF : rubrique « Allergènes de la carte » (`allergenDossierBlocks`), plats à compléter en tête ; `haccpDossier` renvoie `allergens: { dishes, toComplete }`.

### Corrigé
- Une fiche technique vendue sans aucun ingrédient apparaissait « sans allergène » (matrice, page publique) : elle est désormais « à vérifier » (« fiche technique sans ingrédient »).
- Tests : `tests/unit/haccp-allergens.test.ts`, `tests/integration/allergen-matrix.test.ts` complété. Pas de migration.

## [0.382.0] — 12/12/2026 — Planning : panneau heures et coûts sans défilement

### Modifié (Jonas, 12/12/2026 : « heures et coût sur une même page, enlève que je dois descendre avec la souris »)
- `PlanningStatsDock` : plus de hauteur maximale avec défilement vertical ; lignes resserrées (`RowHead` compact : libellé court et case d'objectif sur la même ligne, valeur dessous ; « / max » sur la même ligne que la valeur), cases plus basses. Libellés : « Ventes HT », « Heures », « Productivité », « Coût des shifts », « % des ventes ».
- Étape e2e du panneau mise à jour. Pas de migration.

## [0.381.0] — 12/12/2026 — Application Commande sans cloche

### Modifié (Jonas, 12/12/2026 : « dans application commande enlever notification en haut à droite », capture de l'app COMMANDE)
- Bandeau des pages (`src/app/(app)/layout.tsx`) : dans l'application des stores COMMANDE (`AltairApp/commande`), la cloche « Notifications » et sa pastille ne s'affichent plus en haut à droite ; restent la pastille du profil et la déconnexion. Navigateur, ordinateur et autres applications inchangés.
- Pas de migration.

## [0.380.0] — 12/12/2026 — Code à 6 chiffres obligatoire pour le compte administrateur ALTAIR

### Ajouté (Jonas, 12/12/2026 : « double authentification obligatoire … code à 6 chiffres à chaque connexion … c'est le compte ADMIN » ; il a choisi l'application d'authentification gratuite plutôt que le SMS payant ou l'e-mail)
- `mfaAvailableFor(platformAdmin)` (`src/lib/auth/permissions.ts`) : la double authentification TOTP existante est proposée et imposée au compte administrateur de la plateforme même avec `ALTAIR_MFA` coupé ; tous les autres comptes restent sans code (DEC-2FA-OFF inchangée pour eux).
- Connexion (`services/auth.ts`), activation et vérification du code (`services/account.ts`), page `/login/verification` et carte « Double authentification » de Mon profil suivent cette règle. Tant que le code n'est pas activé, toute page renvoie à `/profil?2fa=obligatoire`.
- Secours : 10 codes à usage unique ; « Changer de téléphone » (désactiver puis rescanner, le code redevient aussitôt obligatoire).
- Migration `0200_double_auth_admin` : remet à zéro un éventuel ancien secret des seuls administrateurs de la plateforme (activé avant v0.191), pour éviter un blocage au premier déploiement.
- Tests : `tests/integration/admin-mfa.test.ts`, `require-mfa.test.ts` ajusté.

## [0.379.0] — 12/12/2026 — Ma carte : carte en ligne (QR code), plats épuisés du jour, mentions obligatoires, nouveau visuel

### Ajouté (Jonas, 12/12/2026 : « améliore le visuel de Ma carte et ajoute d'autres choses que les restaurants ont vraiment besoin, sans superflu »)
- Carte en ligne : colonnes `menu_cards.public_token` (index unique) et `menu_cards.sold_out` (migration `0199_carte_en_ligne`, numéro provisoire). `setMenuCardOnline` (jeton aléatoire de 24 caractères ; retirer puis remettre en ligne = nouveau jeton), audit `menu_card.online` / `menu_card.offline`. Page publique `/carte/[jeton]` (noindex) : pages du PDF final (textes modifiés compris) rendues en JPEG par `renderPdfPages` (`pdf-read.ts`), gardées en mémoire tant que la carte ne change pas (`publicMenuCardPage`), bouton « Allergènes » si la page publique des allergènes de l'établissement est ouverte. Carte retirée ou archivée : plus rien n'est servi.
- Planche A4 de 4 chevalets A6 à découper (`src/lib/carte/qr-sheet.ts`, route `/ma-carte/[id]/qr`) : nom, « Notre carte », QR code vectoriel, rappel allergènes et « carte imprimée disponible sur demande » (le QR code ne peut pas être le seul accès, DGCCRF).
- Plats épuisés du jour (`src/lib/carte/sold-out.ts`, `setMenuCardSoldOut`) : `{ day, ids }` au jour de Paris, oubliés le lendemain sans tâche planifiée ; un prix seul ne peut pas être marqué ; barrés avec « Épuisé » sur la carte en ligne et dans l'éditeur. Audit `menu_card.sold_out` / `menu_card.back_in_stock`. Le PDF imprimé n'est jamais touché.
- Mentions obligatoires (`src/lib/carte/mentions.ts`, règles sans IA) : prix service compris, prix TTC (pas de « HT »), origine des viandes (décret 2002-1465), boisson comprise ou non sur les menus, allergènes (décret 2015-447), mention « maison ». Sources : fiche DGCCRF « Restaurants » du 10/02/2025. Bouton « Ajouter la mention » : texte centré en italique en bas de la dernière page, dans la couleur la plus courante de la carte.

### Modifié
- `/ma-carte` : grille de vignettes (page 1), badges En ligne / épuisés ; le dépôt d'une autre carte se replie quand des cartes existent.
- Éditeur : panneau droit en onglets (Message, Mentions, En ligne, Prix, Changements) ; enregistrement et PDF toujours en haut.
- Tests : `tests/unit/carte-en-ligne.test.ts`, `tests/integration/ma-carte.test.ts`.

## [0.378.0] — 12/12/2026 — Affichage : galerie par usage, affiches de tous les jours, QR code et logo

### Ajouté (Jonas, 12/12/2026 : « améliore le visuel … et ajoute d'autres choses que les restaurants ont vraiment besoin sans superflu », « pareil dans Affichage »)
- 6 modèles de tous les jours : Horaires d'ouverture, Nous recrutons, Code Wi-Fi, Laissez-nous un avis, Allergènes (Infos pratiques) et Vente à emporter (Menus et formules). Textes entre crochets, aucun fait inventé. La phrase les reconnaît (« nous recrutons », « wifi », « allergènes », « à emporter », « horaires d'ouverture », « avis Google »).
- QR code sur l'affiche (`style.qr` : avis Google, page allergènes publique, Instagram, site, Wi-Fi lu dans le détail « Réseau | … » / « Mot de passe | … », ou lien libre https), vectoriel (`qrModules`), sur fond blanc avec légende, en bas à droite. Lien validé (`https?://`, 500 caractères). Adresses proposées par `posterLinks` (marketing.view, organisation, établissement).
- Logo du restaurant (`style.logo`) en bas à gauche : logo de la carte d'avis, sinon de la charte ; posé d'office à la création s'il existe. Route `/affichage/logo?e=` (`posterLogo`). PDF (WebP converti en PNG), aperçu, PNG et vignettes.
- Le QR code et le logo se déplacent sur l'aperçu comme les textes (`MOVABLE` + `qr`, `logo`). Le pied se loge entre le logo et le QR code.

### Modifié
- `/affichage` : « Décrire en une phrase » et « Pour une date précise » côte à côte ; « Mes affiches » en vignettes (événements à venir d'abord) ; galerie « Nouvelle affiche » rangée en Événements, Menus et formules, Infos pratiques (`TEMPLATE_GROUPS`).
- Éditeur : grand aperçu (jusqu'à 80 % de la hauteur d'écran) et un seul panneau à onglets Textes / Style / QR et logo / Imprimer, avec Enregistrer et Télécharger le PDF toujours visibles.
- Tests : `tests/unit/affichage-qr.test.ts`, `tests/integration/affichage-qr-logo.test.ts`. Pas de migration (réglages dans `marketing_posters.style`).
## [0.377.0] — 12/12/2026 — Pages « alternative gratuite à … »

### Ajouté (Jonas, 12/12/2026 : référencer le site pour que les restaurants s'inscrivent face aux logiciels payants du marché)
- `/decouvrir/alternatives` + `/decouvrir/alternatives/[slug]` (cinq logiciels du marché), contenu dans `src/lib/site/alternatives.ts` : tableau besoin par besoin, « ce que X propose et qu'ALTAIR ne fait pas », ce qu'ALTAIR ajoute, passage sans rupture, FAQ (JSON-LD FAQPage + fil d'Ariane), sources et date de relevé (12/12/2026), mention de marque et de non-affiliation. Publicité comparative factuelle (art. L122-1 C. conso.) : aucun logo, aucun avis, aucun dénigrement.
- Un nom de logiciel HACCP dicté approximativement a été rapproché du logiciel existant le plus proche.
- Comparateur : un logiciel HACCP supplémentaire (14,90 € HT/mois avec engagement d'un an, source tierce) dans la catégorie HACCP ; il devient la référence la plus basse du calculateur (estimation plus prudente).
- `ALT_LINKS` (nav.ts) dans le menu Comparer, le pied de page, le plan du site (priorité 0,8) et `/llms.txt`.
- Tests : `tests/unit/site-seo.test.ts` (correspondance menu/pages, titres uniques, sources, honnêteté, aucun dénigrement), `tests/unit/site-public.test.ts`. Pas de migration.

## [0.376.0] — 12/12/2026 — Accès refusé sans impasse, mot de passe oublié pour les salariés

### Corrigé (Jonas, 12/12/2026, iPhone, application PLANNING : « je quitte l'application et reviens, pareil » ; « je suis salarié et je teste l'application Planning »)
- `/acces-refuse` : le compte connecté est nommé (nom, e-mail) et « Se déconnecter et changer de compte » (`logoutAction`, retour à la connexion de l'application des stores) est proposé ; « Voir mon planning » pour un compte qui a `self.view`. Dans une application des stores, « Retour à l'accueil » est retiré : « / » y rouvre la page de départ du module, donc le même refus (boucle).
- `requirePage("team.view")` sur `/planning` pour un salarié qui a `self.view` sans `team.view` (accès salarié avec Mon planning et un autre module) : redirection vers `/mon-planning` au lieu du refus. C'est la page de départ de l'application PLANNING.
- Applications des stores, `mobile/www/offline.html` : Capacitor affiche cette page à CHAQUE chargement interrompu (annulé, site en cours de mise à jour), pas seulement sans internet. La page vérifie d'abord `/api/health` et revient toute seule (3 fois par minute au plus) ; « Pas de connexion internet » seulement hors ligne, sinon « ALTAIR ne répond pas pour le moment » avec nouvel essai automatique. Effet à la prochaine version publiée sur les stores (page intégrée à l'application).

### Modifié (Jonas : « pour les salariés, dans connexion, la possibilité de modifier leur mot de passe avec un lien reçu par e-mail »)
- Mot de passe oublié (`platformResetMailbox`) : un restaurant sans boîte Gmail à lui fait partir le lien par la boîte de la plateforme pour tout compte qui lui appartient (créé par lui, aucune autre organisation) et déjà utilisé (une connexion, ou adresse confirmée à l'inscription), plus seulement pour le compte d'inscription ; tout restaurant (plus seulement `created_via = 'inscription'`), ni démonstration ni suspendu. Nouvelle limite : 10 liens par heure et par restaurant (`PLATFORM_RESET_MAX_PER_ORG_HOUR`), en plus des 30 par heure en tout et 3 par compte. E-mail sans aucun texte du restaurant (« Bonjour, »). ADR-268, K-090 mis à jour.
- Tests : `tests/integration/password-reset.test.ts` (salarié couvert, limite par restaurant, restaurant suspendu refusé), `tests/e2e/smoke.mjs` (boutons de l'écran Accès refusé). Pas de migration.

## [0.375.0] — 12/12/2026 — Planning : objectifs de la semaine ou du mois, cases dans le panneau, onglet RH

### Modifié (Jonas, 12/12/2026 : « je souhaite avoir les cases où moi je mets mon montant » pour les objectifs de la semaine)
- Panneau du planning (`PlanningStatsDock`) : le bouton « Objectifs » et son formulaire sont remplacés par une case par ligne dans la colonne de la semaine (`GoalInput`, enregistrée à la sortie du champ ou Entrée) : ventes de la semaine (€, `planning_weeks.sales_forecast_ht`, réparties sur les jours non saisis, heures budgétées gardées), heures max, productivité minimale, coût max (€), masse salariale max (%).
- Nouvel objectif « coût max de la semaine » : colonne `payroll_parameters.max_weekly_cost` (migration `0198_objectifs_semaine_mois`), `overCost` sur la cellule de la semaine (coût en rouge au-dessus).
- `savePlanningObjectives` accepte `maxWeeklyCost` et `weekSalesHt` (droit `team.manage`, audit `planning.objectives`).
- Objectifs à la semaine ou au mois (Jonas, 12/12 : « objectif aussi du mois, choisir entre semaine ou mois ») : `payroll_parameters.objective_period` (`semaine` | `mois`), `max_monthly_hours`, `max_monthly_cost` (migration `0198_objectifs_semaine_mois`, qui porte aussi `max_weekly_cost`). Panneau : bouton « Semaine N / Mois » en tête de la colonne de gauche ; au mois, totaux du mois civil (jeudi de la semaine affichée) prévus et réels (`planningMonthTotals`, majorations calculées semaine par semaine), cases heures max et coût max du mois.
- RH › Objectifs du planning (`/rh/objectifs`, nouvel onglet de `RhShell`) : objectifs en vigueur, formulaire « à partir de la semaine du » (`saveObjectivesFormAction`, droit `team.manage`), historique des changements (`planningObjectives`). Un objectif reste valable les semaines suivantes tant qu'il n'est pas changé ; les ventes de la semaine restent propres à chaque semaine.
- Tests : `tests/integration/planning-strip.test.ts`, étape e2e du panneau.
## [0.374.0] — 12/12/2026 — Actualités Google : textes plus riches, sans nom de fichier

### Corrigé (Jonas, 12/12/2026 : actualité publiée avec « Unnamed (1) : à découvrir chez LE SOLEIL D'OR (Paris) » ; « plus de mots clés et texte, sans erreur, avec des émoticônes en rapport avec le texte »)
- `photoSubject` écarte aussi les noms de fichiers génériques (« Unnamed (1) », « Untitled », « Sans titre », « téléchargement (2) », « image (4) », « Copie de IMG_… », suffixes « (n) » et « copie »).
- Une photo sans vrai titre n'est plus sautée : elle part avec un texte général (« 📸 Un petit aperçu de ce qui vous attend chez … »), jamais le nom du fichier. Page « Mes photos » : badge « Texte général » au lieu de « Image seulement ».
- Brouillons par modèle (`templateDraft`) réécrits : nom en capitales remis en forme (`displayName` : « LE SOLEIL D'OR » → « Le Soleil d'Or »), lieu avec arrondissement d'après le code postal (`placeName` : Paris, Lyon, Marseille), genre d'établissement d'après le style choisi dans Affichage (« votre brasserie à Paris 11e »), émoji par plat (`foodEmoji`), par source et par moment de l'année, un plat par ligne, 2 ou 3 formulations stables par source, mots-dièse locaux (genre + lieu + jusqu'à 3 recherches Google qui ont fait apparaître la fiche, `cleanKeywords`, lues dans `publicConfig.insights.keywords`).
- Accords corrigés (« Les fêtes de fin d'année approchent », « L'été est là ») ; extrait d'avis : espace gardée avant « ! ? ; : ».
- Tests : `tests/unit/google-photo-subject.test.ts`, `tests/unit/google-posts-rules.test.ts`, `tests/integration/google-photos.test.ts`. Pas de migration.

## [0.373.0] — 12/12/2026 — Mes modules plus clair

### Modifié (Jonas, 12/12/2026 : « Mes modules ameliorer le visuel », capture de l'accueil)
- `src/app/(app)/packs-home.tsx` : grille 1 / 2 / 4 colonnes (plus de carte seule sur une deuxième ligne), carte à filet supérieur et pastille à la couleur du module (`--mod-*`), nombre d'écrans sous le titre, description limitée à 3 lignes (texte entier au survol), écrans en lignes séparées avec puce de couleur et chevron, bouton « Ouvrir … » pleine largeur en bas, cartes de même hauteur.
- « Modules de votre compte » : tuiles à cocher (icône, Affiché/Masqué, rond coché à la couleur du module, case native gardée pour le clavier et les lecteurs d'écran), bouton principal « Enregistrer les modules », mention Finance et pilotage avec cadenas.
- Aucun changement de droits ni de données. Pas de migration.

## [0.372.0] — 12/12/2026 — « Se déconnecter » du menu sur téléphone seulement

### Modifié (Jonas, 12/12/2026 : « bouton en bas à gauche déconnexion c'est pas bien fait sur pc, je l'ai déjà en haut à droite, c'est pour mobile qu'il faut le mettre sur toutes les app »)
- `(app)/layout.tsx` : bas du menu (nom, rôle, « Se déconnecter ») en `lg:hidden` ; à l'ordinateur, seule l'icône en haut à droite. Pas de migration.

## [0.371.0] — 12/12/2026 — Familles : « Poissons » n'est plus changé en « Boissons »

### Corrigé
- `similarFamily` (`src/lib/purchasing/families.ts`, familles de fournisseurs v0.362 et de produits v0.259) : une faute de frappe n'est corrigée que si la première lettre est la même. Avant, « Poissons » (une lettre de différence) était ramené à la famille prédéfinie « Boissons ».
- Famille prédéfinie « Poissons » ajoutée (à côté de « Marée »).
- Les fournisseurs déjà enregistrés en « Boissons » à la place de « Poissons » ne sont pas changés automatiquement (impossible de distinguer une vraie famille Boissons) : « Changer de famille » permet de les corriger.
- Tests : `tests/unit/families.test.ts`, `tests/unit/supplier-families.test.ts`. Pas de migration.

## [0.370.0] — 12/12/2026 — Comparatif fournisseurs plus clair et plus juste

### Corrigé (audit du 12/12/2026, Jonas : « améliorer la page pour avoir un meilleur visuel et surtout des bonnes infos et détails », maquette validée « parfait »)
- `offersOverview` : un produit n'entre au comparatif qu'avec au moins deux fournisseurs actifs distincts (offres non masquées) ; avant, deux références d'un même fournisseur suffisaient.
- `compareItems` : les offres masquées et celles d'un fournisseur archivé restent listées sur la fiche prix (badge) mais ne sont jamais la meilleure offre ; écart négatif affiché avec son signe.
- `comparisonBaseForItem` / `quantityInBase` (`src/lib/finance/supplier-offers.ts`) : produit au compte (bouteille, pièce…) dont la contenance est connue (`net_quantity` ou nom) comparé au L ou au kg ; une offre exprimée dans l'unité du produit est convertie par la contenance (avant : offre en L et offre à la bouteille « non comparables »).
- Prix payés et quantités sur 12 mois limités à l'établissement choisi (`loadScope`, `establishmentIds` contrôlés), au lieu de tous les établissements accessibles.

### Modifié
- `/achats/comparatif` refait d'après la maquette : chiffres clés, onglets « Par fournisseur » / « Par produit » (pagination 50, recherche, famille), sélecteur d'établissement.
- `supplierComparison` (service) et `supplierPriceStats` (calcul pur) : par fournisseur, références actives, produits en concurrence, produits au meilleur prix, écart moyen (moyenne simple en %), frais de livraison, franco (`min_order_ht`), jours de livraison, heure limite, date du dernier prix (orange au-delà de `MERCURIALE_STALE_DAYS` = 30), économies des produits achetés chez lui en dernier. Total des économies en `Figure` estimée. Achat lu dans Pennylane (sans fournisseur relié) : compté dans le total, pas dans une ligne fournisseur.
- Tests : `tests/unit/supplier-offers.test.ts`, `tests/integration/supplier-offers.test.ts`. Pas de migration.

## [0.369.0] — 12/12/2026 — Fournisseurs › Le planning : franco, délai et heure limite modifiables dans le tableau

### Ajouté (Jonas, 12/12/2026 : « Fournisseurs > Le planning > possibilité de changer franco direct et mise à jour sur la fiche fournisseur + commande J+1 aussi »)
- Colonne Commande : délai en liste (Jour même, J+1 … J+7) et heure limite en liste (sans, ou de 5 h à 23 h 30 toutes les 30 minutes). Colonne Franco : montant HT saisi en français (« 150,50 »), enregistré en quittant la case ou avec Entrée ; vide = sans franco.
- `setSupplierPlanningTerms` (`purchases.ts`) : champ absent = inchangé, mêmes règles que la fiche, ligne verrouillée, `organization_id`, fournisseur archivé refusé, audit `supplier.planning_terms` (avant/après). Action `savePlanningTermsAction`.
- Mêmes colonnes `suppliers.min_order_ht`, `lead_time_days`, `order_cutoff` : la fiche fournisseur, Commander (dates livrables, minimum) et « qui commander aujourd'hui » reprennent les nouvelles valeurs. Les « Cde » du planning suivent le nouveau délai sans recharger.
- `PlanningRowCells` (`planning-days.tsx`) remplace `PlanningDayCells`. Lecture seule sans `purchases.manage`.
- Tests : `tests/integration/purchases.test.ts`. Pas de migration.

## [0.368.0] — 12/12/2026 — Photothèque ALTAIR des produits

### Ajouté (Jonas, 12/12/2026 : « fait pareille pour les images des produits aussi » ; ses lots ChatGPT 01 à 12, 327 images)
- Table de plateforme `product_photo_library` (sans organization_id, migration `0197_phototheque_produits`) : nom, clé de mots (`nameWords` triés), dossier de catégorie, image en base. Index uniques sur la clé et l'empreinte SHA-256 : aucun doublon.
- `/plateforme/phototheque` (super-administrateur, onglet Achats › Photothèque produits) : dépôt d'un ZIP ouvert dans le navigateur, envoi par parties de 3,5 Mo, rapport ajoutées / doublons / refusées, vignettes par dossier, retrait d'une photo (journal `platform.product_photo_add` / `_delete`).
- `itemDisplayPhotos` (`product-photo-library.ts`) remplace `itemPhotos` pour l'affichage (Mercuriales, Stock, Pertes, Commander, fiche produit) : photo du restaurant, sinon `lib:<id>` de la photothèque (mots de la photo tous dans le nom du produit, la plus précise ; égalité = aucune), sinon photo Wikipédia, sinon illustration. `productImage` sert `lib:` par `/produits/phototheque/<id>` (utilisateur connecté, cache 7 jours). Index des mots gardé 5 minutes en mémoire, relu à chaque ajout ou retrait.
- Rien n'est copié dans les comptes : un produit créé plus tard prend aussi la photo. Tests `tests/unit/product-photo-library.test.ts`, `tests/integration/product-photo-library.test.ts` (images fictives).

## [0.367.0] — 12/12/2026 — Images des catégories

### Ajouté (Jonas, 12/12/2026 : « voici les images à stocker pour ceux qui auront des catégories et pourront les utiliser, et mises automatiquement », 11 images WebP 800 px)
- `public/produits/categories/*.webp` : les 11 images du porteur réduites à 256 × 256 (8 à 20 Ko chacune). Originaux dans le dossier du projet (`achats/images-categories-jonas/`).
- `categoryImageIcon` / `CATEGORY_IMAGE_ICONS` / `iconSrc` (`src/lib/purchasing/product-images.ts`) : nom d'icône `categorie-<fichier>` ; une famille de ce nom ou d'un nom proche (liste d'alias : Produits laitiers, Viandes, Légumes, Surgelés, Pâtisserie…) reçoit l'image d'office, avant l'icône commune choisie par l'administration (v0.308) ; le choix propre au restaurant (v0.356) passe toujours avant.
- Choix d'icône (`IconPicker`, `FAMILY_ICON_CHOICES`) : les 11 images en tête ; `ProductThumb` les affiche en photo (plein cadre).
- Tests : `tests/unit/product-images.test.ts`, `tests/unit/family-settings.test.ts`, `tests/integration/platform-family-icons.test.ts`. Pas de migration.

## [0.366.0] — 12/12/2026 — Ajouter et supprimer des catégories

### Ajouté (Jonas, 12/12/2026 : « possibilité d'ajouter des catégories ou supprimer, ceux qui sont sur une catégorie que je supprime passent sur une autre »)
- Mercuriales › Catégories : champ « Nouvelle catégorie » + « Ajouter » (`createFamily`) : la catégorie existe par sa seule ligne `purchase_families`, placée après les catégories rangées (avant « Autres ») ; doublon (même clé, casse, accents, pluriel) ou nom « Autres » refusés.
- Corbeille par catégorie (`deleteFamily`) : on choisit la catégorie qui reçoit ses produits (une autre, ou « Autres » = sans catégorie) ; tous ses produits, archivés compris, y passent dans une transaction, puis son réglage (ordre, icône, image) est effacé. Catégorie vide : suppression directe. Journal `purchase_family.create` / `purchase_family.delete`.
- Une catégorie vide apparaît dans l'écran Catégories (0 produit) et dans le choix de famille des fiches produit (`productVocabulary`, `orgFamily`) ; elle s'affiche dans Commander et Mercuriales dès qu'un produit y est rangé. Renommer, icône, image et ordre fonctionnent aussi sur une catégorie vide.
- Test : `tests/integration/purchase-families.test.ts`. Pas de migration.

## [0.365.0] — 12/12/2026 — Applications plus simples sur téléphone

### Modifié (Jonas, 12/12/2026 : « améliore la fluidité et minimaliste avec les options quelque chose de propre sur mobile pour tous les modules et super simple à prendre en main », capture de l'app Pointeuse : onglets coupés, grosses cartes, tableau trop large)
- `SubNav` (onglets de chaque module) : pastilles arrondies défilant au doigt sur téléphone, l'active en couleur ; onglets soulignés inchangés à partir de 640 px.
- `PageHeader` sur téléphone : sans surtitre, titre 22 px, description limitée à 2 lignes ; `Card` : marge intérieure 16 px sur téléphone.
- Barre du bas des applications des stores (`src/lib/pwa/store-tabs.ts`) : écrans du module selon les droits (Pointeuse, HACCP, Planning, Marketing) ; COMMANDE garde sa barre Achats. Avant, la barre filtrée ne laissait souvent que « Menu ».
- `/pointeuse` : trois chiffres côte à côte, une carte par salarié sur téléphone (prévu, pointé, écart, pointages, points d'attention), tableau inchangé à l'ordinateur.
- Applications des stores sur téléphone : le sélecteur « Établissement + Afficher » (`EstablishmentPicker`) est masqué, le bouton « Restaurant » du bandeau choisit déjà (même témoin `altair_etablissement`). Bouton « Restaurant » sans débordement.
- Test : `tests/unit/store-tabs.test.ts`. Pas de migration.

## [0.364.0] — 12/12/2026 — Déconnexion dans chaque application

### Ajouté (Jonas, 12/12/2026 : « surtout avoir la possibilité de se déconnecter de chaque application car là impossible », capture de l'app Pointeuse sur iPhone)
- Cause : dans les applications des stores sur iPhone (`viewport-fit=cover`, `contentInset: never`), le bandeau du haut passait sous la barre d'état : profil et bouton de déconnexion cachés. Le tiroir du menu n'avait aucun bas de compte (`account` jamais transmis à `Sidebar`).
- `(app)/layout.tsx` : bandeau à `h-[calc(4rem+env(safe-area-inset-top))]` + `pt-[env(safe-area-inset-top)]` ; bas du menu (tiroir téléphone et colonne ordinateur) avec nom, rôle et « Se déconnecter ». `Sidebar` : marges encoche haut et bas. Même correction de hauteur pour « Mon espace » (le bandeau `h-14` + encoche écrasait son contenu) et l'écran d'appairage.
- Appareils appairés (HACCP, Achats, borne de pointage) : bouton « Déconnexion » en haut (`DeviceLogout`, confirmation) → `unpairDeviceAction` : seul l'appairage de ce module est retiré (témoin du module, ou ancien témoin unique s'il ouvrait ce module), les autres modules appairés sur le même téléphone restent ; `unpairOwnDevice` efface le jeton en base (tablette « non appairée », réappairable avec un nouveau code), journal `tablet.unpaired_on_device`. Retour sur `/tablette?deconnecte=1`.
- `logoutAction` : dans une application des stores (`AltairApp/<code>`), retour à la connexion de l'application (avant : site public si l'application n'était pas détectée comme installée). « Mon espace » transmet aussi le champ « installé ».
- Test : `tests/integration/tablets.test.ts` (déconnexion par l'appareil). Pas de migration.

## [0.363.0] — 12/12/2026 — Photos en lot : dimensions gardées dans les noms

### Corrigé (ZIP des lots 01 à 12 envoyé par Jonas le 12/12/2026 : 327 images)
- `nameWords` (`product-photo-lot-rules.ts`) n'ignore plus que les quantités (`5kg`, `500g`, `75cl`, nombres seuls) ; une dimension (`200x300`, `20x20`) reste un mot. Avant, « sac-sous-vide-200x300 » et « sac-sous-vide-300x400 » (de même « serviette-20x20 » / « 38x38 ») étaient vus comme le même nom et le second n'était pas posé.

## [0.362.0] — 12/12/2026 — Fournisseurs : familles prédéfinies, changement en lot, liste compacte par famille

### Modifié (Jonas, 12/12/2026 : « dans fournisseur > fiche fournisseur avoir les familles predefini et la possibilite d'en crée une aussi », « changer de familles des fournisseurs en cochant ceux que je veux », « reduits les cases et met plus d'infos par fournisseur et meme fait les familles pour avoir moins sur la page »)
- Fiche fournisseur : champ « Famille » en liste (`FamilyPicker`) : 19 familles prédéfinies (`SUPPLIER_FAMILY_PRESETS`, `src/lib/purchasing/supplier-families.ts`) + familles déjà utilisées par les fournisseurs et les produits du compte (`listSupplierFamilies`, filtrage `organization_id`), et « + Nouvelle famille… ». Une saisie qui ressemble à une famille existante (casse, accents, pluriel, une lettre) est ramenée à celle-ci, à l'écran et côté serveur (`resolveSupplierFamily`, création et modification).
- Liste « Les fournisseurs » : mode « Sélectionner » → « Changer de famille » (`setSuppliersFamily` : permission `purchases.manage`, ligne verrouillée, fournisseurs du compte non supprimés seulement, journal `supplier.family` par fournisseur) ; famille vide = retirer. « Cocher la famille » par section. Cases cochées en bleu (plus en rouge) puisqu'il y a deux actions.
- Liste rangée par famille : pastilles de filtre (`?famille=`, avec le nombre), sections repliables, « Sans famille » en dernier. Cartes plus petites (jusqu'à 4 par ligne) avec téléphone, contact, ville, délai et heure limite, franco, jours de livraison (aucun jour coché = tous), nombre de références ; la note fournisseur n'y figure que si elle existe (détail sur la fiche).
- Tests : `tests/unit/supplier-families.test.ts`, `tests/integration/supplier-families.test.ts` (isolation entre deux comptes, droits, journal). Pas de migration.

## [0.361.0] — 12/12/2026 — Planning : panneau heures, coûts et productivité sous la grille, objectifs

### Modifié (Jonas, 12/12/2026 : « quand je clique sur le bouton Heures, coûts et productivité · semaine 50 pas en pop-up, quelque chose qui s'ouvre vers le bas pour voir en même temps que le planning et si j'enlève des heures etc changement en temps réel avec des couleurs etc et la possibilité de mettre des objectifs par exemple MAX : 25 % masse salariale à la semaine »)
- `/planning` : l'icône statistiques (`StatsDockToggle`) ouvre un panneau collé en bas de l'écran (`PlanningStatsDock`, `src/components/planning/stats-dock.tsx`, `position: sticky`) au lieu de la fenêtre par-dessus la grille (`StatsDrawer` et `CostStrip` retirés). Colonnes alignées sur les jours de la grille, défilement horizontal synchronisé ; état ouvert / réduit / fermé gardé d'une page à l'autre (stockage local du navigateur). Réduit : une ligne de totaux de la semaine.
- Temps réel : toute modification de shift rafraîchit la page (déjà le cas), la valeur changée clignote ; couleurs vert (objectif tenu) / rouge (dépassé) sur heures, productivité et % des ventes, pastille rouge « supp. » pour les heures et le coût au-delà des contrats.
- Ventes budgétées saisies directement dans la case du jour (Entrée ou sortie du champ), vide = calcul automatique affiché en gris (semaine, prévision, mois, N-1). Action `saveDayBudgetValuesAction` (l'ancien formulaire `saveDayBudgetsAction` est retiré).
- Vue « Réel » (`planningRealStrip`) : ventes HT de la caisse importée (jamais modifiées), heures des shifts validés, sinon pointées (rôles qui voient la pointeuse), même moteur de coût ; jours à venir grisés.
- Objectifs (`savePlanningObjectives`, droit `team.manage`, audit `planning.objectives`) : masse salariale max (% des ventes, `labor_alert_pct`), productivité minimale (`min_productivity_ht`), heures max de la semaine (nouvelle colonne `payroll_parameters.max_weekly_hours`, migration `0196_objectifs_planning`). Version des paramètres datée du lundi de la semaine affichée : les semaines passées gardent leurs objectifs ; un champ vide garde l'objectif en vigueur. Heures max de la semaine = le plus petit entre ventes ÷ productivité minimale et l'objectif (`maxWeekMinutes` de `computeShiftCostStrip`).
- Tests : `tests/unit/shift-cost.test.ts`, `tests/integration/planning-strip.test.ts` (vue Réel, objectifs, droits, isolation, audit), étape e2e du bandeau mise à jour.
## [0.359.0] — 12/12/2026 — Application plus compacte sur ordinateur

### Modifié (Jonas, 12/12/2026 : « Sur un pc le navigateur quand je suis à 100 % sur google chrome j'ai l'impression trop grand, améliore ça pour chaque taille d'écran pour avoir un peu plus de visuel sur les modules »)
- `globals.css` : zoom CSS de l'application connectée (`:root:has(.app-grid)`) uniquement avec souris (`hover: hover` et `pointer: fine`) et à partir de 1024 px : 85 % jusqu'à 1439 px, 87,5 % jusqu'à 1919 px, 90 % au-delà (`--app-zoom`). Un même facteur pour tout (les nombreuses tailles en px, `text-[13px]`…, rendaient une réduction de la taille de base `rem` inégale). Téléphones, tablettes tactiles, tablettes appairées, site public, connexion et « Mon planning » inchangés.
- Hauteurs plein écran compensées (`min-h-dvh`, `h-dvh`, `lg:h-dvh`, borne pointeuse) : le menu de gauche occupe toute la hauteur et son bouton « replier » redevient visible sans défiler.
- `src/lib/web/page-zoom.ts` (`pageZoom()`) : conversion écran ↔ pixels CSS pour les gestes à la souris (pavé de signature, emplacement signature/tampon des contrats, fenêtre flottante et étirement des shifts du planning).
- Contenu : largeur maximale 1440 → 1600 px pour profiter de la place gagnée.
- Test : `tests/unit/app-zoom.test.ts`. Pas de migration.

## [0.358.0] — 12/12/2026 — Photos en lot : choix à la main et aucun doublon

### Ajouté (Jonas, 12/12/2026 : « avoir option deposer comme meme ou changer et la possibilite d'importer », « et surtout si doublon ne pas le mettre »)
- Aperçu de `/achats/mercuriales/photos` : par image « Changer » (produit tapé, liste des produits du restaurant), « Déposer quand même » (photo du restaurant), « Ne pas poser », « Annuler ». Un produit déjà visé par une autre image est refusé avec un message.
- `applyPhotoLot` : `overrides` (fichier → produit ou `skip`) vérifiés côté serveur (organisation, produit actif) ; choix manuels d'abord, puis rapprochement ; un produit ne reçoit qu'une image du lot.
- Doublons : empreinte SHA-256 calculée dans le navigateur pour l'aperçu et recalculée sur le serveur ; statuts « En double : pas posée » (même nom ou même image) et « Déjà en place : pas reposée » ; une image déjà photo d'un autre produit n'est jamais déplacée.
- Bouton « Photos en lot » sur `/achats/comparatif`. Tests unitaires et d'intégration complétés.

## [0.357.0] — 12/12/2026 — Mercuriales : fiche produit complète au clic

### Modifié (Jonas, 12/12/2026 : « dans Mercuriales > Produits ou Référence fournisseur, quand je clique sur un produit ajouter tout le produit en détails pour avoir la fiche produit et tout modifier dessus »)
- `/achats/mercuriales` : onglet Produits, le nom mène à `/stocks/produits/[id]` (avant : historique des prix) ; onglet Références fournisseurs, le libellé mène à `/stocks/produits/[id]?offre=<id>#offre-<id>` (offre dépliée et encadrée).
- Fiche produit réorganisée : photo + « Fiche produit » (formulaire complet, archiver) en haut, puis « Offres fournisseurs » (`product-offers.tsx`), puis stock, mouvements, perte.
- Offres fournisseurs : prix ramené au kg/L/pièce, meilleur prix, masqué ; « Modifier cette offre » (fournisseur, référence, libellé, conditionnement, prix HT, contenu, unité, date), « Masquer/Afficher dans Commandes », « Supprimer l'offre », « Ajouter une offre ». Droit `purchases.manage`, services existants (`saveOffer`, `setOfferHidden`, `archiveOffer`, filtrage `organization_id`, audit).
- `offerSchema.packLabel` (optionnel ; absent = inchangé, vide = effacé) ; `saveOfferAction` ne l'envoie que si le champ est présent. Revalidation de `/stocks/produits` après écriture d'offre.
- Tests : `tests/integration/supplier-offers.test.ts` (conditionnement). Pas de migration.
## [0.356.0] — 12/12/2026 — Achats : catégories de produits personnalisées par restaurant

### Ajouté (Jonas, 12/12/2026 : « dans mercuriales, catégories : la possibilité de modifier, déplacer droite gauche, renommer, changer icônes et surtout importer icône par une image qui sera de la même taille que icône »)
- `/achats/mercuriales/categories` (crayon au bout des pastilles des Mercuriales, droits `stock.manage` ou `purchases.manage`) : une carte par catégorie, flèches gauche/droite, renommer, choix d'icône (`IconPicker`), import d'image, retour à l'icône automatique.
- Image : recadrée en carré et réduite à 128 × 128 px dans le navigateur (canvas, WebP sinon PNG) ; le serveur refuse tout fichier qui n'est pas PNG/JPEG/WebP, de plus de 200 Ko ou de plus de 256 px de côté (dimensions lues dans l'en-tête). Servie par `/achats/mercuriales/categories/image/[id]` (organisation de la session seulement).
- `purchase_families` (migration `0195_categories_restaurant`, RLS) : ordre, icône, image par organisation et clé de famille (`familyKey`). Service `src/lib/services/purchase-families.ts` (permission, filtrage `organization_id`, audit `purchase_family.order|rename|icon|image`) ; règles pures `src/lib/purchasing/family-settings.ts`.
- Renommer : la famille de tous les produits du restaurant (toutes écritures de la même clé) change ; un nom déjà pris regroupe les produits et garde les réglages de la catégorie d'arrivée. « Autres » (produits sans famille) reste à la fin et ne se renomme pas.
- Appliqué dans Commander (pastilles et sections dans l'ordre du restaurant) et Mercuriales. Priorité de la vignette : image du restaurant › icône du restaurant › icône commune (`platform_family_icons`) › icône déduite du nom.
- Tests : `tests/unit/family-settings.test.ts`, `tests/integration/purchase-families.test.ts` (noms fictifs, isolation entre deux restaurants).

## [0.355.0] — 12/12/2026 — Fournisseurs : fiche remplie par le SIRET, le nom ou l'adresse

### Modifié (Jonas, 12/12/2026 : « dans Fournisseur quand je modifie un fournisseur ou ajoute pareille trouver aussi par rapport au siret . adresse qui recherche pour moi etc comme les salarié »)
- Fiche fournisseur (création `/fournisseurs?nouveau=1` et modification `/fournisseurs/[id]`) : taper ou coller un SIRET valide dans le champ SIRET cherche l'entreprise dans l'annuaire public (`SiretLookup`, même recherche `lookupSupplierAction` que « Trouver la fiche du fournisseur ») et remplit nom, TVA, adresse, code postal et ville. Le SIRET déjà enregistré n'est pas relu à l'ouverture.
- Champ Adresse : suggestions de la Base Adresse Nationale (IGN) comme la fiche salarié (`AddressField`, nouvelle action `lookupSupplierAddressAction`, droit `purchases.manage`) ; le choix remplit code postal et ville.
- Règle de remplissage (`src/lib/purchasing/supplier-fill.ts`, `planSupplierFill`) : un champ vide est rempli ; un champ déjà saisi et différent n'est jamais écrasé, il est proposé (« Remplacer », « Tout remplacer », « Garder ma saisie »). Avant, en modification, les champs déjà remplis étaient ignorés sans rien dire.
- `AddressField` : prop `lookup` (recherche à utiliser), remis à zéro avec le formulaire, une valeur posée par le programme ne relance pas les suggestions.
- Tests : `tests/unit/supplier-fill.test.ts`. Pas de migration.

## [0.354.0] — 12/12/2026 — Fournisseurs : suppression d'un ou plusieurs fournisseurs avec leurs données

### Ajouté (Jonas, 12/12/2026 : « dans Fournisseurs la possibilité de supprimer un ou plusieurs fournisseurs avec les données en cochant »)
- `/fournisseurs` (vue « Les fournisseurs », droit `purchases.manage`) : « Sélectionner » → cartes à cocher, « Tout cocher », barre du bas « Supprimer » (`supplier-select.tsx`). Fenêtre de confirmation avec les totaux (prix de mercuriale et leur historique, numéros client, commandes types, logos) et la liste par fournisseur ; bouton « Supprimer définitivement ».
- `src/lib/services/supplier-deletion.ts` : `previewSupplierDeletion` (rien n'est changé) et `deleteSuppliers` (transaction, lignes verrouillées `FOR UPDATE`, filtrage `organization_id`, `requireEstablishment` sur chaque établissement : un fournisseur sert à toute la société, donc un responsable limité à certains établissements est refusé ; nombre de prix annoncé revérifié). Effacés : `supplier_offers` (+ `supplier_offer_prices`), `catalog_price_changes`, `supplier_customer_refs`, `order_templates`, `supplier_logos`, fournisseur par défaut des produits. Audit `supplier.delete` par fournisseur (compteurs avant, mode après).
- Historique gardé (ADR-265) : un fournisseur qui a des factures, commandes, réceptions, avoirs, demandes de prix, commandes groupées, écritures de registre, immobilisations ou documents mail reste comme nom seul « Nom (supprimé le JJ/MM/AAAA) », archivé, `deleted_at` renseigné, coordonnées et planning vidés (SIRET et adresse gardés pour les pièces). Sans historique : ligne effacée. Le nom est libéré pour un nouveau fournisseur.
- Migration `0194_suppression_fournisseurs` (`suppliers.deleted_at`). `listSuppliers` exclut les supprimés (option `includeDeleted` pour les filtres des avoirs) ; un fournisseur supprimé ne peut être ni modifié ni réactivé ; sa fiche l'indique.
- Tests : `tests/integration/supplier-deletion.test.ts` (aperçu, isolation société et établissement, droits, confirmation, historique gardé, audit, nom libéré).

## [0.353.0] — 12/12/2026 — Achats : photos des produits en lot (ZIP)

### Ajouté (Jonas, 12/12/2026 : « chatgpt me fait les LOT d'image pour les produits tu pourra les mettre sur chaque produit tout seul ? »)
- `/achats/mercuriales/photos` (bouton « Photos en lot » des Mercuriales, droits `stock.manage` ou `purchases.manage`) : le ZIP est ouvert dans le navigateur (fflate), seuls les noms des images partent pour l'aperçu ; les images sont envoyées par parties de 3,5 Mo au plus (limite de 5 Mo des actions serveur).
- `src/lib/services/product-photo-lot-rules.ts` (règles pures) : mots du nom sans accents, casse, mots vides, quantités, au singulier ; une image va sur le produit dont le nom contient tous ses mots, le moins de mots en plus d'abord ; une image et un produit ne servent qu'une fois (empreinte unique de la médiathèque) ; égalité = « Plusieurs produits possibles », rien n'est posé.
- `src/lib/services/product-photo-lot.ts` : aperçu (`planPhotoLot`) et pose (`applyPhotoLot`, rapprochement refait côté serveur, jamais d'identifiant de produit venu du navigateur), mot-clé `photo en lot` sur la photo, journal `product.photo_lot`. Une photo mise par le restaurant n'est remplacée que sur demande ; celle d'un lot précédent l'est.
- Tests : `tests/unit/product-photo-lot.test.ts`, `tests/integration/product-photo-lot.test.ts` (noms fictifs). Aucune image ni donnée réelle dans le dépôt.

## [0.352.0] — 12/12/2026 — Achats : export des mercuriales (Excel, CSV, PDF)

### Ajouté (Jonas, 12/12/2026 : « exporter une mercuriale d'un fournisseur ou exporter produits par catégorie etc, minimaliste »)
- Mercuriales : bouton « Exporter » (`src/components/purchasing/mercuriale-export.tsx`), panneau Quoi (tout / un fournisseur / une catégorie) × Détail (toutes les références / meilleur prix par produit) × Format (Excel / CSV / PDF), prérempli avec les filtres de la page (fournisseur, catégorie, onglet, recherche).
- Route `GET /achats/mercuriales/export` (`purchases.view`) : offres du compte seulement (`listAllOffers`, filtre organisation), fournisseur d'un autre compte → 404, téléchargement inscrit au journal des fichiers générés (`data_export`).
- `src/lib/purchasing/mercuriale-export.ts` : tableau pur (décimaux en chaînes, jamais de flottant ; prix comparé absent → « Donnée manquante »), mercuriale d'un fournisseur sans colonne Fournisseur (nom dans le titre), meilleur prix = offre visible la moins chère comme l'onglet Produits ; PDF A4 paysage aux couleurs du logo, paginé. Excel via `xlsxDoc` (prix en euros, filtres), CSV via `csvTable` (anti-injection de formules).
- Sans migration. Tests : `tests/unit/mercuriale-export.test.ts`.

## [0.351.0] — 12/12/2026 — Fournisseurs › Le planning : jours de livraison à cocher

### Ajouté (Jonas, 12/12/2026 : « dans Fournisseurs planning, la possibilité d'avoir les jours de la semaine et aussi cocher ou décocher directement pour avoir le planning inscrit et enregistré pour après les commandes ou la fiche fournisseur »)
- `/fournisseurs?vue=planning` : chaque jour (lun. → dim.) est une case à cocher par fournisseur (`planning-days.tsx`), enregistrée au clic (`toggleDeliveryDayAction` → `setSupplierDeliveryDay`, ligne verrouillée `FOR UPDATE`, audit `supplier.delivery_days`, filtrage `organization_id`). Lecture seule sans `purchases.manage`.
- Aucune nouvelle donnée : c'est `suppliers.delivery_days` (déjà lu par Commander/dates livrables, la fiche fournisseur, « qui commander aujourd'hui » et les commandes récurrentes). Liste vide = tous les jours : décocher part des 7 jours ; le dernier jour coché ne peut pas être décoché.
- « Cde » sous la case : jour où commander, déduit du délai (`orderWeekdays`).

### Corrigé
- En-tête sombre des tableaux du planning et des numéros client invisible (classe `bg-side-bg` inexistante → `bg-side`).
- Tests : `tests/unit/order-day.test.ts`, `tests/integration/purchases.test.ts`. Pas de migration. Version 0.351.0.

## [0.350.0] — 12/12/2026 — HACCP : réception de marchandises simplifiée en 2 étapes

### Modifié (Jonas, 12/12/2026 : cahier « Refonte et simplification de la réception de marchandises », captures de l'appli HACCP actuelle et de son outil de référence)
- `/haccp/receptions/nouvelle` (`reception-form.tsx` réécrit) : étape 1 = n° de BL + bouton photo (`capture="environment"`, aperçu), fournisseur (« Ajouter » / « Modifier »), tuiles Frais / Surgelé / Sec / Autres (choix multiple), Conforme / Non conforme, commentaire ; problème + action corrective + décision affichés seulement si non conforme. Étape 2 = une température par catégorie (boutons − / + par 0,5 °C, signe ±, décimales), contrôles complémentaires facultatifs (Frais, Surgelé, Poisson, Viande hachée), case « Ma réception est terminée » obligatoire, Valider.
- Retirés du parcours : produit obligatoire (« Produit obligatoire »), saisie produit par produit, DLC/DDM, n° de lot, liste réglementaire de 10 catégories, propreté du camion, cases emballage/étiquetage, action corrective systématique. Les contrôles d'avant v0.350 restent lisibles tels quels.
- `receptionSchema` : `goods`, `declaredConform`, `problem`, `temperatures` (frais, surgele, autres), `replacesId` + `correctionReason` ; `lines` facultatif (label facultatif, nommé d'après la catégorie). Frais/surgelé cochés = température obligatoire ; non conforme déclaré = problème obligatoire ; non-conformité = action corrective + décision ≠ acceptée (inchangé). Nouvelles catégories `frais_global` (4 °C, référence) et `autres` (sans seuil) dans `rules.ts`, `RECEPTION_GOODS`.
- Correction historisée : « Corriger cette réception » (droit `haccp.record`, motif obligatoire) crée la nouvelle version (`replaces_id`, même heure de réception, photo copiée si aucune nouvelle) et annule l'originale « Corrigé : motif » dans la même transaction, journal `reception_control.correct`.
- Fournisseur ajouté depuis la réception : avec `purchases.manage`, fiche créée ou retrouvée par son nom (`findOrCreateSupplierByName`) ; sinon nom gardé sur le contrôle et proposé aux réceptions suivantes (`receptionChoices().otherSuppliers`).
- Historique, fiche, export CSV et dossier PDF du contrôleur : catégories livrées, état déclaré, problème, photo du BL, lien vers la version d'origine / corrigée ; une réception sans température garde sa ligne dans l'export.
- Migration `0193_reception_simplifiee` (colonnes `goods`, `declared_conform`, `problem`, `replaces_id` sur `reception_controls`). Tests : `tests/integration/reception-simplifiee.test.ts` (frais, surgelé, sec, autres, mixte, conforme, non conforme, correction, isolation).

## [0.349.0] — 12/12/2026 — Site public : en-tête et titre d'accueil à la bonne taille

### Corrigé (Jonas, 12/12/2026 : « sur le navigateur le site s'affiche en trop gros regarde tout à droite »)
- En-tête du site (`src/components/site/header.tsx`) : à 1280 px de large (écran 1920 px avec zoom Windows 150 %), le contenu demandait 1282 px dans une zone de 1240 px et le bouton « Inscription gratuite » sortait de l'écran (bord droit à 1302 px). Espacements des liens réduits entre 1280 et 1535 px (`px-2.5`, d'origine dès `2xl`), bloc des boutons `shrink-0`. Bord droit du bouton à 1228 px.
- Titre d'accueil (`.st-display`, `site.css`) : `clamp(2.3rem, min(6.2vw, 10.5vh), 5.25rem)` au lieu de `clamp(2.6rem, 8.2vw, 6.6rem)` ; borné aussi par la hauteur de l'écran (105 px → 65 px à 1280 × 620, le titre tient en 3 lignes). Grand « 0 » (`.st-zero`) borné de même. Marge haute de l'accroche réduite.
- Vérifié sans défilement horizontal à 360, 390, 768, 1024, 1280 et 1366 px sur l'accueil, les 11 pages `/decouvrir`, `/inscription` et `/login`.

## [0.348.0] — 12/12/2026 — Inscription par SIRET, modules choisis à la première connexion

### Modifié (Jonas, 12/12/2026 : « module à enlever, quand il se connecte ils auront le choix ; demande de SIRET et automatiquement les infos complètes de la société »)
- `/inscription` : le SIRET d'abord ; `SiretAutofill` (option `lookup`) remplit raison sociale, forme juridique, TVA, siège, dirigeant et qualité, URSSAF déduite, enseigne, adresse, code postal, ville, code APE, IDCC, et le prénom/nom du compte quand le dirigeant est une personne physique. Cases remplies marquées « auto », toutes modifiables ; saisie à la main possible sans SIRET.
- Recherche publique `lookupSiretForSignup` (lecture seule de recherche-entreprises.api.gouv.fr, 30 recherches par adresse IP et par heure, `auth_throttle` kind `signup_siret`, fermée quand l'inscription l'est).
- `signupSchema` : champs de la fiche facultatifs et vérifiés (SIRET clé de Luhn, APE, IDCC, code postal, TVA, e-mail et téléphone de la société) ; `modulePacks` retiré. SIREN tiré du SIRET, représentant, siège et URSSAF dans `companies.hr_settings`.
- E-mail et téléphone de la société : non publiés par l'annuaire ; l'e-mail reprend l'e-mail de connexion tant qu'il n'est pas changé. Nouvelles colonnes `establishments.contact_email` / `contact_phone`, modifiables dans Administration › établissement.
- Modules : `organizations.modules_chosen_at` (nul = pas encore choisis ; comptes existants renseignés par la migration). L'accueil d'un compte de direction sans choix montre « Quels modules voulez-vous utiliser ? » (`module-chooser.tsx`, rien de coché d'avance) ; `setModulePacks` enregistre la date.
- Migration `0192_inscription_siret` (numéro provisoire, à renuméroter à la fusion). Tests : `tests/integration/signup.test.ts`, `tests/unit/module-packs.test.ts`.
## [0.347.0] — 12/12/2026 — Applications des stores : appairer par QR code ou code (POINTEUSE, COMMANDE, HACCP)

### Ajouté (Jonas, 12/12/2026 : « avoir l'option de lier avec le QR code ou code appairage aussi non ? pour pointeuse, commande, haccp ? sauf planning […] et marketing avec le compte »)
- `storeAppPairingMode` (`src/lib/pwa/store-apps.ts`) : pointeuse → `pointeuse`, haccp → `haccp`, commande → `achats` ; planning et marketing → null (compte seulement).
- `/login` dans ces trois applications : bouton secondaire « Appairer avec un QR code ou un code » sous la connexion par compte, qui reste en premier (applications en cours d'examen chez Apple et Google : parcours de connexion inchangé).
- `/tablette` : lecteur de QR code dans la page (`qr-scanner.tsx`, caméra arrière + `jsqr`, chargé à la demande), le code lu remplit le champ et l'envoie ; `codeFromQr` n'accepte qu'un lien `/tablette?code=` ou un code au bon alphabet. Dans PLANNING et MARKETING, `/tablette` renvoie à `/login`.
- `pairTablet(…, expectedMode)` : dans une application, un code d'un autre module est refusé sans être consommé ni compté comme essai raté, avec le nom de l'application à ouvrir (`pairingModeMismatch`).
- Côté responsable : le bloc du code (Tablettes et téléphones de chaque module) nomme l'application et le bouton à toucher.

### Corrigé
- Les photos `/produits/photo/…` et `/media/…` étaient renvoyées vers `/hors-application` dans les applications des stores (images cassées dans COMMANDE) : ajoutées aux pages communes.
- Tests : `tests/unit/store-apps.test.ts`, `tests/integration/tablets.test.ts`. Pas de migration. Dépendance ajoutée : `jsqr` 1.4.0 (Apache-2.0).
## [0.346.0] — 12/12/2026 — E-mails d'ALTAIR au propre : expéditeur « ALTAIR », mise en page aux couleurs du logo, liens altair.paris

### Modifié (Jonas, 12/12/2026 : « mettre mon email aburubiehaltair@gmail.com au propre pour mon site avec signature etc, car il sera l'adresse du site et surtout celui qui envoie toutes les notifs »)
- `src/lib/mail/layout.ts` : chaque e-mail part en texte brut (inchangé) ET en HTML : en-tête (logo ALTAIR pour la boîte de la plateforme, nom du restaurant sinon), carte blanche sur fond ivoire, liens cliquables, lien seul sur sa ligne rendu en bouton « Ouvrir le lien » avec l'adresse visible dessous, pied de page « Envoyé avec ALTAIR · Le logiciel gratuit pour les restaurants · altair.paris · © 2021 ALTAIR ». Mode clair forcé (`color-scheme: light only`). Texte échappé (aucune injection HTML possible).
- `public/brand/altair-logo-email.png` (128 px, 7 Ko) : logo carré servi par altair.paris pour l'en-tête.
- `src/lib/services/mail.ts` : les e-mails de la boîte d'envoi d'ALTAIR (organisation choisie dans Admin ALTAIR) partent au nom « ALTAIR », quel que soit le nom saisi ; e-mails de secours inchangés (« <Restaurant> via ALTAIR »). `mailAppUrl` : une adresse de liens enregistrée sur l'ancienne adresse (altair.klencio.fr) est remplacée par l'adresse officielle (APP_URL, sinon https://altair.paris) ; les autres sont gardées.
- Test : `tests/unit/mail-layout.test.ts`. Pas de migration.

### Corrigé
- `CHANGELOG.md` et `TASKS.md` : marqueurs de conflit de fusion restés dans main (fusion v0.342/v0.343) retirés, les deux côtés gardés.

## [0.344.0] — 12/12/2026 — Planning : déplacer à gauche, dupliquer à droite

### Modifié (Jonas, 12/12/2026 : « soit à gauche c'est déplacer, soit à droite dupliquer sans avoir le pop-up » ; « couper en deux la case avec les deux options quand je glisse »)
- `src/app/(app)/planning/grid.tsx` : pendant le glisser d'un shift ou d'une absence, la case visée affiche deux moitiés (« Déplacer » à gauche, « Dupliquer » à droite), la moitié sous le doigt ou la souris est colorée ; au dépôt l'action suit la moitié. Le choix « Déplacer / Dupliquer » au dépôt (`DropChoice`, v0.220) est retiré. Alt / Ctrl / Cmd duplique toujours, quelle que soit la moitié. Sur sa propre case, rien ne s'affiche. Horaires types et absences favorites gardent le simple contour (ils créent toujours).
- Test e2e : les dépôts visent la moitié gauche.
- Pas de migration.

## [0.343.0] — 12/12/2026 — Groupes d'établissements (Admin ALTAIR) et transfert de salarié dans le groupe

### Ajouté (Jonas, 11/12/2026 : « la possibilité à l'admin de lier des établissements sous un même groupe d'établissements », « et surtout aussi de donner des accès au gérant de ce groupe même », « aussi le transfert d'un salarié vers un autre établissement possible du même groupe »)
- Admin ALTAIR › Clients › Groupes d'établissements (super-administrateur) : créer, renommer, supprimer un groupe ; cocher ses établissements parmi tous les comptes clients ; ajouter ou retirer ses gérants (nom + e-mail).
- `src/lib/services/establishment-groups.ts` : un gérant reçoit un seul compte (créé et invité si l'adresse est inconnue, lien affiché et envoyé si une boîte est prête) et, dans chaque compte client du groupe, un accès « Directeur » limité aux établissements de ses groupes (`memberships.via_group`). Accès recalculés à chaque changement (`syncManager`), sessions fermées dans les comptes modifiés, journal de la plateforme et du client. Un accès donné par le restaurant lui-même n'est jamais touché.
- Sélecteur sous le logo : le nom du groupe au-dessus des restaurants du gérant.
- `src/lib/services/employee-transfer.ts` + fiche salarié › Effectifs « Transférer » : vers un établissement d'un groupe commun, avec « team.manage » des deux côtés. Même compte : établissement changé (shifts déjà posés signalés). Autre compte : fiche + contrat recopiés à la date choisie (DPAE à faire, rien n'est envoyé), contrat d'origine terminé la veille, motif « Mutation dans le groupe » ; NIR/IBAN/titre de séjour recopiés seulement avec « team.sensitive » des deux côtés.
- Migration `0191_groupes_etablissements` (tables `establishment_groups`, `establishment_group_establishments`, `establishment_group_managers`, sans organization_id : niveau plateforme ; colonne `memberships.via_group`). ADR-263, K-416 à K-418.
- Test : `tests/integration/establishment-groups.test.ts`.
## [0.342.0] — 12/12/2026 — Nouvelle adresse : altair.paris

### Modifié (Jonas, 12/12/2026 : « j'ai pris altair.paris »)
- `src/lib/site/url.ts` : adresse par défaut `https://altair.paris` ; `LEGACY_HOSTS` (altair.klencio.fr) et `legacyRedirect`.
- `src/proxy.ts` : sur altair.klencio.fr, une lecture (GET/HEAD) d'un navigateur sans session ni tablette appairée reçoit une redirection 301 vers la même page sur altair.paris. Restent sur l'ancienne adresse : les applications des stores (agent `AltairApp/`, adresse inscrite dans leur code), les comptes connectés et les tablettes appairées (témoins `__Host-` liés à l'adresse), les envois de formulaire et `/api` (hors du proxy). Sans effet tant qu'APP_URL désigne encore l'ancienne adresse.
- `deploy/add-domain.sh` : ajoute le site Nginx `altair-altair.paris` (sans default_server, `nginx -t` avant rechargement), certificat Let's Encrypt pour altair.paris et www.altair.paris seuls (`certbot certonly`, aucun fichier Nginx touché par certbot), www et http renvoyés vers https://altair.paris, `APP_URL=https://altair.paris` dans `/opt/altair/.env`, contrôles avant/après de Klencio. `--retirer` pour revenir en arrière. Le site `altair` (altair.klencio.fr) n'est pas modifié.
- Textes : aide « Applications », résumé de groupe, RUNBOOK (surveillance), DEPLOYMENT (adresses Canva), KLENCIO-COHABITATION.
- À faire par le porteur : zone DNS OVH, adresses de retour Google et Canva pour altair.paris, propriété Search Console. Les applications des stores gardent altair.klencio.fr jusqu'à leur prochaine mise à jour.
- Pas de migration.

## [0.341.0] — 11/12/2026 — Référencement du site public (altair.paris)

### Ajouté (Jonas, 11/12/2026 : « tu fais tout et le référencement à fond du site ! altair.paris »)
- `src/lib/site/guides.ts` + `/decouvrir/solutions/[slug]` : 6 pages « Solutions » par requête visée (logiciel restaurant gratuit, logiciel HACCP, planning, pointeuse, commandes fournisseurs, fiches techniques). Contenu limité aux fonctions déjà décrites dans `catalog.ts` et à des repères réglementaires cités (règlement (CE) 852/2004, arrêté du 21/12/2009, art. D3171-8). FAQ + `FAQPage` par page. Liens dans le menu Solutions, le pied de page et les pages modules (« Pour aller plus loin »).
- `src/lib/site/schema.ts` : graphe schema.org Organization + WebSite (alternateName « ALTAIR restaurant », « ALTAIR logiciel restaurant ») + SoftwareApplication (gratuit, featureList) ; BreadcrumbList et WebPage sur les modules. Aucun `aggregateRating` ni `review` (test).
- `/llms.txt` (résumé du site public pour les assistants), ouvert dans robots.txt.
- Sitemap : `lastModified` = date de la version en ligne ; solutions en priorité 0,8.

### Modifié
- Titres : accueil « ALTAIR, logiciel de restaurant gratuit : HACCP, planning, pointeuse, achats » ; `seoTitle` par module.
- CORRECTION : `src/app/decouvrir/layout.tsx` déclarait `alternates.canonical: "/"`, hérité par toute page publique sans canonical propre ; retiré (chaque page déclare la sienne, test).
- Canonical, sitemap et robots suivent `siteUrl()` (altair.paris via APP_URL, fil « Passer ALTAIR sur altair.paris »).
- Tests : `tests/unit/site-seo.test.ts`. Pas de migration.

## [0.339.0] — 11/12/2026 — Accès salarié : ancienne case « Espace salarié » retirée

### Modifié (Jonas, 11/12/2026 : « dans accès salarié fiche du salarié enlève Espace salarié (ancien accès) si il sert à rien »)
- `visibleParts` n'affiche plus jamais la case `espace` ; `formParts` la présente comme « Mon planning » coché (tâches, caisse et pannes sont des modules masqués). Les droits d'un ancien accès ne changent qu'à l'enregistrement (K-412). Le service accepte toujours `espace` (anciens appels, tests).
- Pas de migration.

## [0.338.0] — 11/12/2026 — DPAE : un seul bouton « Envoyer la DPAE » par l'API URSSAF

### Ajouté (Jonas, 11/12/2026 : « je souhaite avoir le bouton seulement d'envoyer la DPAE, vu que j'ai l'API, et que la DPAE se met direct sur le dossier du salarié concerné »)
- Documentation de l'API lue le 10/12/2026 : les 3 PDF de https://www.dpae-edi.urssaf.fr/, le guide de l'API DSN v6.9 (net-entreprises.fr) et le format XML de https://www.due.urssaf.fr/declarant/upload.jsf (DUE_Upload.xsd).
- `src/lib/team/dpae-xml.ts` : fichier DPAE au format XML 120 (ordre et longueurs du schéma, ISO-8859-1), contrôles de norme de l'URSSAF avec leurs codes, clé du NIR.
- `src/lib/integrations/dpae.ts` : client de l'API DPAE (jeton https://mon.urssaf.fr/authentifier_dpae, service 25, dépôt, retours, téléchargement limité au domaine de l'URSSAF), lecture de l'accusé de réception (codes Error1/Error2, référence du dossier). Identifiants de l'abonné urssaf.fr uniquement dans `.env.local` (`DPAE_URSSAF_SIRET`, `DPAE_URSSAF_NOM`, `DPAE_URSSAF_PRENOM`, `DPAE_URSSAF_MOTDEPASSE`) ; `DPAE_URSSAF_TEST=oui` envoie des DPAE d'essai (indicateur 1).
- Fiche salarié › Contrats › DPAE : un seul bouton « Envoyer la DPAE » (avec confirmation) à la place de « Déclarer la DPAE » et « Ranger l'accusé de réception ». La DPAE envoyée est rangée dans le dossier (non visible du salarié) ; l'accusé de réception est rangé en PDF (visible du salarié) et la DPAE passe à « enregistrée » avec la référence du dossier. Un second envoi est refusé tant qu'un accusé est attendu ou que la DPAE est enregistrée. « Saisir à la main ou corriger » reste disponible.
- Planificateur : étape « accusés DPAE » (toutes les 10 minutes, envois des 30 derniers jours).
- Mentions employeur : « Code URSSAF (DPAE) » et « Code du service de santé au travail (DPAE) » (réglages RH de la société).
- Tests : `tests/unit/dpae-xml.test.ts`, `tests/integration/dpae-api-test.test.ts` (URSSAF simulée). Aucune migration. Aucun appel réel fait à l'URSSAF pendant le développement.

## [0.337.0] — 11/12/2026 — Accès salarié : modules exacts à cocher

### Modifié (Jonas, 11/12/2026 : « Accès salarié à remodifier justement pour mettre les modules exacts à cocher pour les salariés et pour leur donner accès à un ou plusieurs modules »)
- Fiche salarié › Planification et accès : cases par module, en tuiles aux couleurs des applications (HACCP, Mon planning, Pointeuse, Commande, Marketing, RH et planning), chacune avec le lien de son application.
- `src/lib/team/access-parts.ts` : nouvelles cases `pointeuse` (clock.view + clock.kiosk), `commande` (purchases.view/manage, stock.view/manage, recipes.view), `marketing` (marketing.view/manage). Hors RH, le rôle « Salarié » part de zéro et ne reçoit que les droits des cases ; HACCP seul garde le rôle « Compte cuisine » ; RH comprend la pointeuse.
- L'ancien « Espace salarié » n'est plus proposé ; il reste reconnu et affiché (« ancien accès ») pour les comptes qui l'ont, pour pouvoir le retirer (K-412).
- Modules fermés pour l'organisation (packs, `pathHidden`) non proposés, sauf case déjà cochée (`visibleParts`).
- E-mail d'installation : Pointeuse → `/pointeuse`, Commande → `/achats/accueil`, Marketing → `/ma-carte`.
- `landingFor` : un compte Marketing seul arrive sur « Ma carte » au lieu de son profil.
- Pas de migration.
## [0.336.0] — 11/12/2026 — Achats : chaque restaurant autonome, Base Achats ALTAIR retirée

### Modifié (Jonas, 11/12/2026 : « je veux que chaque établissement gère sa propre mercuriale, fiche technique, fournisseurs, meilleurs prix, en total indépendance (depuis leur compte) » ; carte : « Aucune base, départ vide » ; « ALTAIR ne gère aucune Base Achats, il voit seulement tout quand il se connecte à tel compte »)
- Inverse v0.233/v0.235 : `/fournisseurs`, `/achats/mercuriales`, `/achats/prix`, `/achats/comparatif`, `/achats/reglages` et `/stocks/produits` ouverts à chaque compte (`SELF_MANAGED_PURCHASING_PATHS`, gardes de mise en page supprimées). Restent hors du menu d'un restaurant : tableau de bord `/achats`, factures, `/stocks` (sauf inventaires et fiches produit).
- Inscription et ajout du pack Achats : plus aucune copie de la Base Achats (départ vide). Les restaurants déjà inscrits gardent leurs données, désormais les leurs.
- Base Achats ALTAIR masquée (`BASE_ACHATS_ACTIVE = false`) : page `/plateforme/achats`, onglet, menu « Centrale d'achat », actions serveur, cartes « Fournisseurs du compte » et « Numéros client » de la fiche client. Aucune donnée effacée ; la supervision en lecture (commandes, avoirs, fiches, inventaires) reste.
- Numéros client par établissement saisis par le restaurant sur la fiche fournisseur (`supplierCustomerRefs`, `setSupplierCustomerRefs` : `purchases.manage`, `requireEstablishment`, doublon refusé, journal `source: restaurant`).
- Mercuriales : boutons « Nouveau produit » et « Créer un fournisseur ». Commander : franco, e-mail et numéro client manquants renvoient à la fiche du fournisseur. Liens vers les factures affichés seulement à l'administration.
- Correction : un restaurant dont le fournisseur venait de la base ne pouvait pas importer sa mercuriale (« Réservé à l'administration ALTAIR »).
- Aucune migration. Tests : menu, numéros client (restaurant), inscription et ajout d'Achats sans copie, e2e.


## [0.335.0] — 11/12/2026 — Ma carte : éditeur libre (zoom, déplacer, ajouter)

### Ajouté (Jonas, 11/12/2026 : « dans Ma carte, possibilité de zoomer, déplacer les textes, ajouter etc… tout pour modifier ma carte comme je le souhaite directement sur ALTAIR »)
- Zoom de 50 à 300 % (boutons, « Ajuster », Ctrl + molette), la carte défile dans son cadre.
- Un clic choisit un texte, on le glisse à la souris (au doigt : une fois choisi) pour le déplacer librement, en hauteur et en largeur ; flèches du clavier au point près (Maj : 10 points) ; un second clic ou un double clic change le texte.
- Panneau « Texte choisi » : changer le texte, taille −/+, gras, italique, couleur, dupliquer, remettre d'origine, supprimer.
- Ajouter un texte (police et couleur du texte choisi), un trait ou un rectangle plein (pour cacher une zone de la carte) ; largeur, épaisseur ou hauteur et couleur réglables.
- Mise en page de la version : `layout.dx` (déplacement horizontal), `layout.style` (taille, couleur, gras, italique d'un texte d'origine), `layout.shapes` (100 au plus), même rendu à l'écran et dans le PDF (`drawOps` renvoie les formes, dessinées entre les pastilles et les textes). Gras ou italique changé : police standard la plus proche (la police d'origine n'a qu'une graisse). Aucune migration (colonne `menu_cards.layout` existante). Test `carte-editeur-libre`.
## [0.334.0] — 11/12/2026 — Applications des stores : une par module

### Ajouté (Jonas, 11/12/2026 : « plusieurs applications téléchargeables sur Play Store et Apple Store : ALTAIR - HACCP, ALTAIR-PLANNING, ALTAIR-MARKETING, ALTAIR-POINTEUSE, ALTAIR-COMMANDE pour bien différencier et ne pas interférer sur les modules » ; « lier les mêmes restaurants d'un seul groupe pour leurs gérants »)
- **Liste unique** `src/lib/pwa/store-apps.json` (nom store, identifiant `fr.ajm.altair.<code>`, page de départ, pages permises, couleurs, raison de l'appareil photo) et règles pures `src/lib/pwa/store-apps.ts` (`storeAppFromUserAgent`, `storeAppAllows`, `storeAppRedirect`).
- **Dossier `mobile/`** : générateur `mobile/scripts/build-app.mjs <code>` (Capacitor 9, Node 24) qui crée les projets Android et iOS dans `mobile/build/<code>/` (non commité) : site ouvert sur le module (`server.url`), user-agent `AltairApp/<code>`, icônes et écran de démarrage aux couleurs du module à partir de l'emblème, écran « Pas de connexion » (`mobile/www/offline.html`, retour automatique), permission appareil photo (Android `CAMERA`, iOS `NSCameraUsageDescription` par application), `ITSAppUsesNonExemptEncryption = false`, numéros de version depuis `APP_VERSION`/`BUILD_NUMBER`. Fiches store en français `mobile/store/<code>.md`, guide `mobile/README.md`.
- **CI** `.github/workflows/mobile.yml` : les 5 applications compilées à chaque changement (APK de test Android téléchargeable, compilation simulateur iOS sans signature). Rien n'est envoyé aux stores.
- **Bouton « Restaurant »** (`RestaurantSwitcher`, `switchRestaurantAction`) dans l'en-tête des applications : établissements de la société en cours (« Tous » s'il y en a plusieurs) et autres sociétés du compte ; l'établissement choisi est retenu (témoin `altair_etablissement`, relu par `loadScope` quand l'adresse ne précise pas `e`, seulement parmi les établissements accessibles). Un seul restaurant : pas de bouton.
- Page `/hors-application` : page d'un autre module demandée dans une application.

### Modifié
- `src/proxy.ts` : requête GET d'une application des stores hors de son module → « / » vers la page de départ, autre page vers `/hors-application` (303). Le site dans un navigateur ne change pas.
- Mise en page de l'application (`(app)/layout.tsx`) dans une application des stores : menu et onglets limités aux pages du module, pastille du module et bouton « Restaurant » à la place des catégories.
- Connexion dans une application : ni « Créer un compte » ni « Retour au site » (l'inscription reste sur le site : Apple impose la suppression de compte dans l'application si on peut en créer un).
- Aucune migration. Test `store-apps`.

## [0.333.0] — 11/12/2026 — RH : feuille de présence (mois, semaine, jour) et PDF de contrôle

### Ajouté (Jonas, 11/12/2026 : « dans RH, ajouter feuille de présence, mois par mois et sous semaine ou jour pour avoir les données et preuve des signatures présence du planning »)
- Onglet **RH › Feuille de présence** (`/rh/presence`, droit `team.view`) : vues Mois (tableau salariés × jours, heures réalisées en gras ou prévues en gris, codes d'absence, pastille de preuve, totaux prévu / réalisé / jours émargés, signature du planning), Semaine (prévu, arrivée → départ, icônes photo et signature, heures, signature de la semaine) et Jour (miniatures photo et signature de la borne, pause, heures, validé). Navigation ← →, clic sur un jour ou une semaine du mois.
- Service `presenceSheet` (`src/lib/services/presence-sheet.ts`), lecture seule : shifts, absences et pointages « ok » de l'établissement ; heures réalisées = heures validées à l'émargement, sinon sessions pointées (`buildSessions`) ; preuve du jour `dayProof` (émargé = arrivée avec photo **et** signature, pointé, validé, pas venu, prévu sans pointage, à venir, absence). Signature du planning reprise de `monthSignatures` (mois) ou `weekSignatures` (semaine, jour), avec l'image apposée. Photos et signatures de borne visibles avec `clock.manage` seulement (comme l'émargement).
- PDF `/rh/presence/pdf?e=&vue=&d=` (`renderPresenceSheetPdf`, A4 portrait) : une partie par salarié (une page chacun en vue mois), une ligne par jour non vide, signature de borne à l'arrivée quand elle est encore gardée, cadre « Signature du planning par le salarié » (image, date et heure). Téléchargement journalisé (`logGeneratedDownload`).
- `cleaner` et `fit` exportés de `planning-month-pdf.ts`. Aucune migration. Test `presence-sheet`. K-405.

## [0.332.0] — 11/12/2026 — Compte ALTAIR : vue globale de tous les clients, module par module

### Ajouté (Jonas, 11/12/2026 : « sur le compte ALTAIR admin le BUT c'est qu'il contrôle tout et voit tout, donc pas besoin d'avoir un planning ou la section d'ajout salarié, mais il voit toutes les catégories avec la totalité de tous dans chaque catégorie, en dehors qu'il peut se connecter à leurs comptes »)
- Service `platform-oversight` (lecture seule, `withoutTenant`, accès relu en base : super-administrateur ou pôle du module, restaurants confiés respectés) : `haccpOverview` (7 derniers jours par établissement : relevés, non conformes, dernier relevé, nettoyages, réceptions et refus, actions correctives ouvertes), `listAllReadings`, `listAllCorrectiveActions`, `listAllEmployees` (contrat en cours ; aucune donnée sensible), `allWeekPlannings` (une ligne par salarié, shifts non attribués à part, absences), `listAllClockEvents` (journée de service), `marketingOverview` (cartes, affiches, avis et note moyenne calculée en base, sans réponse, posts Google), `listAllReviews`.
- Pages `/plateforme/haccp`, `/plateforme/haccp/releves`, `/plateforme/haccp/actions`, `/plateforme/plannings` (semaine précédente/suivante), `/plateforme/salaries`, `/plateforme/pointages` (jour précédent/suivant), `/plateforme/marketing`, `/plateforme/marketing/avis`, toutes filtrables par client ou établissement.
- Onglets de la console rangés par module (Clients · HACCP · RH & Planning · Achats · Marketing · Site · Équipe), puis les pages du module ouvert.

### Modifié
- Menu du compte ALTAIR (société de test, hors assistance) : chaque catégorie de module ne montre que la supervision de tous les clients (`platformEntries`), selon les pôles du compte (`platformPoles` dans la session) ; Pilotage, Finance et Salle & clients disparaissent ; Réglages inchangé. Le menu d'un restaurant client ne change pas.
- « / » sur le compte ALTAIR ouvre toujours la console, même si ce compte garde un établissement.
- Aucune migration. Test `platform-oversight`, test de menu.

## [0.331.0] — 11/12/2026 — Planning : pastille verte « shift validé »

### Modifié (Jonas, 11/12/2026 : « quand je valide un shift faut un petit logo minuscule en validation vert, sans toucher à la couleur du shift »)
- Grille de la semaine : le « ✓ » texte des shifts validés devient une pastille verte de 12 px avec coche blanche (`ValidatedMark`, `src/app/(app)/planning/validated-mark.tsx`, `role="img"`, « Shift validé »), à droite du nom du poste. La couleur de la carte (poste ou équipe) est inchangée ; « absent » reste en rouge pour un shift validé absent.
- Vue Jour : la même pastille sur la barre d'un shift validé (`TimelineBar` prop `validated`).
- Étape e2e « planning » : attend `[data-shift-validated-mark]`. Aucune migration.

## [0.330.0] — 11/12/2026 — Fiches techniques : import depuis Excel ou CSV

### Ajouté (Jonas, 11/12/2026 : « importer aussi des fiches techniques si déjà fait ultérieurement (Excel à importer) »)
- **Page `/menus/importer`** (bouton « Importer (Excel) » sur les fiches techniques, droit `recipes.manage`) et **modèle** `/menus/importer/modele` (exemples fictifs).
- **Lecture** (`src/lib/imports/recipe-file.ts`) : colonnes reconnues par leur titre (Fiche, Portions, Prix de vente TTC, Catégorie, Rendement, Unité de rendement, Ingrédient, Quantité, Unité, Perte %), titre au-dessus de l'en-tête toléré, une ligne sans nom de fiche continue la fiche du dessus, unités ramenées à celles d'ALTAIR (litre → L, gr → g, pce → pièce…), ligne illisible signalée.
- **Aperçu puis création** (`src/lib/services/recipe-import.ts`) : ingrédient relié à un produit (nom identique, sinon début de nom unique), à une fiche existante ou à une préparation du même fichier (créée d'abord) ; contenance et règle « jamais kg ↔ L sans densité » de v0.327 ; fiche déjà présente ignorée (ré-import sans doublon) ; produits manquants créés sur demande (droit `stock.manage`, prix à compléter). Chaque fiche passe par `saveRecipe` (droits, organisation, audit) ; un audit `recipe.import` résume l'import.
- Tests `recipe-file` (modèle relu, titres variés, unités, type de plat) et `recipe-import` (aperçu, préparations, kg ↔ L bloqué, produits créés, autre organisation).

## [0.329.0] — 11/12/2026 — Avis Google : répondre à tous les anciens avis d'un coup ; règles de réponses simplifiées

### Ajouté (Jonas, 11/12/2026 : « un bouton pour répondre automatiquement aux anciens avis pas répondus d'un seul coup », « pas d'aperçu, réponse automatiquement », « je mets 1 réponse aux avis par étoile 5 à 1 et je valide et si je décide de mettre en auto tu réponds avec mes réponses […] directement à la publication de l'avis »)
- Page Avis (`/reputation`) : carte « N anciens avis Google sans réponse » avec le bouton « Répondre à tous les anciens avis » (confirmation simple, sans aperçu). `replyToOldReviews` prépare la réponse de chaque avis Google sans réponse (ni réponse prévue ou publiée ; une publication annulée ou abandonnée est reprise) et la confie à la file de publication : 40 par minute au plus (`BULK_PER_MINUTE`, 2 appels Google chacune, quota 300/min), de 8 h à 22 h, relecture chez Google avant chaque réponse (jamais par-dessus une réponse existante), au nom de la personne qui a appuyé (`review_publications.requested_by`, droits relus à chaque passe). `oldReviewsState` affiche l'avancement. Audit `review.bulk_reply`.
- Règles de réponses (`/reputation/reponses`) : une réponse par note (5 ★ à 1 ★), bouton « Valider », interrupteur « Automatique » (toutes les notes, sans délai : chaque nouvel avis reçoit la réponse de sa note dès sa lecture, relevé chaque minute). Le texte écrit est publié tel quel (marqueurs {prenom}, {etablissement}… remplacés), sans salutation ni signature ajoutées ; vide = réponse écrite par ALTAIR. `saveReplyTexts` n'écrit que les textes.

### Retiré
- Cartes « Ton, langue et mots interdits », « Alertes et transmission » et choix d'action par note de la page Règles de réponses (réglages déjà enregistrés conservés).
- Alertes 1 ★ et transmissions 2 ★ à l'arrivée d'un avis (cloche, e-mail, responsable désigné, automatisation « avis négatif ») : `reviewAlertsEnabled()`, rétablies par `ALTAIR_REVIEW_ALERTS=1`.

### Corrigé
- Désactiver la publication automatique d'une note annulait aussi les réponses demandées par « anciens avis » : seules les publications automatiques sont annulées.
- Migration `0190_reponses_anciens_avis`. Test `google-reviews-anciens`.
## [0.328.0] — 11/12/2026 — HACCP : « Sonde connectée » ou « Manuel » dans les relevés de température

### Ajouté (Jonas, 11/12/2026 : « Dans Relevés de température, je souhaite une case aussi pour les sondes […] automatique quand je mettrais les sondes connectées, mais toujours la possibilité de choisir manuellement »)
- `/haccp/releves` : sur chaque équipement, choix « Sonde connectée » / « Manuel » (`RoundForm`, `role="radiogroup"`). Sonde active reliée et non muette : « Sonde connectée » par défaut, dernière mesure reçue affichée (valeur telle qu'envoyée, « Donnée manquante » si aucune), rien n'est saisi ni envoyé pour cet équipement (la sonde enregistre elle-même ses relevés). Sonde muette : « Manuel » par défaut avec un avertissement. Sans sonde : l'option explique comment en relier une (lien vers Sondes pour `haccp.manage`). « Manuel » reste toujours possible et fonctionne comme avant (hors plage, action corrective, hors ligne).
- Étape e2e « HACCP sur téléphone » : vérifie le choix et le message sans sonde. Aucune migration.

## [0.327.0] — 11/12/2026 — Fiches techniques : L, cl, ml et contenance des produits achetés à l'unité

### Ajouté (Jonas, 11/12/2026 : « Nouvelle fiche technique : ajouté L et cl dans Unité et faire le calcul tout seul »)
- **Unités d'une ligne de fiche** : l'unité d'achat du produit puis L, cl, ml, kg, g pour tout produit (`recipeUnitChoices`). `ml` ajouté aux conversions (`FACTORS`) et au rendement des préparations.
- **Contenance d'une unité achetée au compte** : `purchase_items.net_quantity` / `net_unit` (migration `0189_contenance_produits`, contrôle `purchase_items_net_ck`). 4 cl d'une bouteille de 70 cl = 4/70 de bouteille (`convertToItemUnit`, décimal exact). Saisie sur la fiche produit (« 1 bouteille = 75 cl ») ou directement sous la ligne de la fiche technique (`setProductContent`, droit `stock.manage`, audité).
- **Lecture dans le nom** quand rien n'est saisi (`contentFromName`) : « 75cl », « 1 L », « 1,5 kg », « 6x33 cl » (33 cl la bouteille ou la pièce, 198 cl le carton ou le lot). Affiché « lu dans le nom du produit ».
- **Jamais de conversion poids ↔ volume sans densité** (`conversionIssue` : density, content, unit) : la ligne est signalée avec la marche à suivre, son coût reste « Donnée manquante » (`RecipeCost.unconvertible`), l'enregistrement est refusé avec le même message.
- Même conversion dans le coût des fiches (sous-recettes comprises), le stock théorique (ventes × fiches) et le coût des fiches à date (menu engineering).
- Tests `recipe-units` (unités, contenance, nom, densité, graphe, stock théorique) et `recipe-content-units` (intégration : lu dans le nom, saisie, autre organisation refusée, kg ↔ L refusé).

## [0.326.0] — 11/12/2026 — RH : autorisations de travail (plusieurs documents, liste officielle)

### Ajouté (Jonas, 11/12/2026 : « Quand je crée un salarié je dois avoir ces options et sur menu déroulant », captures d'une autre application RH, mise en page seulement)
- Bloc « Autorisation de travail » dans le formulaire salarié (création et modification, rôles `team.sensitive`) : cartes repliables, « Type de document » en liste déroulante avec recherche (accents ignorés, mots-clés : APS, récépissé, algérien…), numéro, début de validité, expiration, date d'autorisation de travail, interrupteur « L'autorisation n'a pas encore été reçue », « Supprimer ce document », « + Ajouter une autorisation de travail » (10 au plus). Rappel des conditions d'emploi sous certains types (étudiant 964 h, récépissé avec mention, carte salarié = autorisation ANEF).
- Liste `WORK_PERMIT_TYPES` (`src/lib/team/work-permits.ts`, 43 intitulés) d'après l'article R. 5221-3 du Code du travail et la fiche Service-Public F2734 (vérifiées le 11/12/2026), plus les intitulés anciens encore présentés (« Compétences et talents », « Étudiant Algérien »).
- Colonne `employees.work_permits` (jsonb, migration `0188_autorisations_travail`, reprise de l'ancien titre unique). Les colonnes `work_permit_type/number/expiry` reprennent l'autorisation en cours (reçue, expiration la plus lointaine) : contrats, registre, conformité, DPAE et alertes inchangés. Masquée au journal d'audit, réservée à `team.sensitive` (ADR-095).
- Fiche salarié : une ligne par autorisation. `/rh` À surveiller : « Autorisation de travail non reçue » (rouge) tant qu'aucun document reçu n'est valable.
- Tests `work-permits` (unitaires) et `team` (intégration).

## [0.325.0] — 11/12/2026 — HACCP : refroidissement rapide tracé, avec la courbe

### Ajouté (Jonas, 11/12/2026 : « Refroidissement rapide : temps et température tracés. Début, points intermédiaires, fin : la courbe de refroidissement est explicite, pas supposée […] Cellule de refroidissement, bain glacé, refroidissement par paliers […] L'inspecteur a sa réponse »)
- **Page `/haccp/refroidissement`** : départ (produit, méthode, quantité, contenant, T°), points intermédiaires (heure serveur, auteur, étape facultative) et fin depuis un seul champ « Ajouter le point / Terminer » ; chrono, barre de délai et rappel « prochaine mesure vers… » en direct ; courbe SVG (zone de danger, ligne du délai, point de sortie) ; registre 30 jours ; fiche détail `/haccp/refroidissement/[id]` avec la réponse « zone de danger quittée en … (à HH:MM) ».
- **Règle** (`src/lib/haccp/cooling.ts`) : sortie de zone de danger = première MESURE sous la cible, sans interpolation ; non conforme si fin ≥ cible, sortie au-delà du délai ou jamais mesuré sous la cible ; départ sous 63 °C et mesures trop espacées notés en remarque. Le refroidissement en deux mesures de « Températures produit » passe par la même analyse (`finishProductTemperature` → `finishCooling`).
- **Méthodes** (`/haccp/refroidissement/methodes`, haccp.manage) : table `cooling_methods` (cellule reliée à un équipement « cellule », bain glacé, paliers, autre ; quantité max., contenant, T° cible ≤ 10 °C, délai ≤ 120 min, rappel, étapes). Seuils copiés sur chaque refroidissement au départ.
- **Registre inviolable** : table `product_temperature_points` (ajout seul, annulation motivée par un responsable tant que le refroidissement est en cours, ni suppression ni TRUNCATE) ; colonnes `danger_exit_at`/`danger_minutes` posées une seule fois à la fin (garde `altair_product_temp_guard` étendue).
- **Contrôle et exports** : section dédiée dans le dossier HACCP PDF (chaque mesure, heure, auteur), rubrique « Refroidissements rapides » et encadré « en combien de temps… » (médiane, maximum, hors délai) dans l'accès contrôleur `/controle`, module « Refroidissement rapide » dans l'historique et l'export Excel ; tuiles accueil HACCP et tablette, alertes « en cours » et « hors délai ».
- Migration `0187_refroidissement_rapide`. Tests `haccp-cooling` (unitaire et intégration).

## [0.324.0] — 11/12/2026 — Site public : chargement allégé, apparence inchangée

### Modifié (Jonas, 11/12/2026 : « le site vitrine rame, accélérer sans rien changer au site »)
- **Préchargements** : les liens du site passent par `SiteLink` (`src/components/site/link.tsx`). Le menu et le pied de page faisaient précharger 26 pages à chaque visite, soit 26 rendus serveur ; la page n'est plus préchargée qu'au survol, au focus ou au doigt posé. Accueil : 65 requêtes → 31.
- **Images et logos** (`/site/`, `/brand/`) : gardés un jour par le navigateur (`Cache-Control: public, max-age=86400, stale-while-revalidate=604800`) au lieu de `max-age=0`.
- **Inscriptions ouvertes ?** : réponse gardée 20 s en mémoire pour les boutons du site (`src/lib/site/signup.ts`) au lieu de deux requêtes en base par page. Le formulaire d'inscription vérifie toujours en direct.
- **Animations en boucle** : en pause quand leur section est hors de l'écran (`data-rest`, posé par `SiteMotion`).
- Mesuré sur un build de production, 10 captures pleine page avant/après : 0 pixel différent. Fluidité du défilement inchangée dans la mesure (elle dépend des effets de lumière eux-mêmes ; `will-change` essayé puis retiré, il la dégradait). Aucune migration, aucune dépendance.

## [0.323.0] — 11/12/2026 — E-mails d'équipe envoyés par la boîte ALTAIR sans Gmail relié ; signature du salarié dans l'export du mois

### Ajouté (Jonas, 11/12/2026 : « une case à la fin avec la signature du salarié s'il a signé tout le mois, pour preuve de contrôle chez un contrôleur URSSAF »)
- Export du mois (PDF et Excel) : dernière colonne « Signature salarié ». PDF : la signature tracée si le mois est signé (mois signé tel quel, ou chaque semaine travaillée du mois signée et à jour), sinon « Partiel 2/4 sem. », « À re-signer » (planning modifié après signature) ou « Non signé ». Nouvelle page « Signatures des salariés » : état, périodes signées avec date et heure, signature. Excel : même colonne en texte et liste des périodes signées. Service `monthSignatures` (planning-signatures.ts). Test `planning-export-signature`.

### Ajouté (Jonas, 11/12/2026 : « Envoyer à signer j'ai rien reçu par email » ; choix « Oui, boîte ALTAIR en secours »)
- `teamMailConfig` (mail.ts) : boîte du restaurant si elle est active, sinon boîte d'envoi de la plateforme (celle de l'exploitant, organisation de test), au nom du restaurant (« <Restaurant> via ALTAIR »). Utilisée pour les notifications (dont « Envoyer à signer »), les plannings publiés ou retirés, les invitations et accès salariés, les réponses aux absences, les documents à signer (demande, code, rappel, copie signée au salarié) et les bons de commande fournisseurs. Campagnes, réservations, devis, avis et réponses aux clients restent réservés à la boîte du restaurant ; un e-mail adressé à la boîte du restaurant elle-même n'est jamais envoyé à la boîte ALTAIR.
- Garde-fous : 40 e-mails par heure et 150 par jour et par restaurant (vérifié à chaque e-mail), 450 envois par jour pour toute la plateforme (au-delà, les e-mails attendent en file) ; jamais pour une démonstration ou un restaurant suspendu ; pied de message « Merci de ne pas répondre » et pas d'adresse de réponse.
- `email_outbox.via` (« plateforme » ou vide) : `deliverOutbox` envoie chaque e-mail par la bonne boîte ; un refus d'identification de la boîte ALTAIR ne met pas la boîte du restaurant en erreur.
- Équipe › E-mails : encadré « En attendant, ALTAIR envoie pour vous » tant que la boîte n'est pas reliée.
- Migration `0186_boite_secours`. Test `mail-platform-fallback`.

## [0.322.0] — 11/12/2026 — Export du mois : absences courantes en colonnes ; envoi automatique à signer

### Ajouté (Jonas, 11/12/2026 : « Export du mois pour la comptable dans les cases tout à droite rajouter les autres accident de travail, maladie… » et « dans Envoyer à signer avoir aussi une option qui envoie automatiquement chaque semaine ou une fois par mois »)
- Export du mois (PDF et Excel) : colonnes fixes `ALWAYS_COUNTED` (R, CP, AM, AT, ATJ, MP, MAT, PAT, SS, AI), même à zéro, puis les autres codes présents ; légende complète ; règles de paie limitées aux codes du mois. Colonnes plus étroites (12 à 19 pt) et texte des cases réduit au besoin pour garder les jours lisibles.
- Envoyer à signer : carte « Envoi automatique » (à la main, chaque semaine, une fois par mois). `establishments.planning_signature_auto` et `planning_signature_auto_last` ; étape de planificateur « planning à signer » (`runPlanningSignatureAuto`, dès 9 h Paris, au nom d'un responsable du planning, salariés « non envoyé » ou « à re-signer », une fois par période, organisations de démonstration exclues). La période déjà terminée au moment du réglage n'est pas envoyée d'office. Audit `planning.signature_auto`.
- Migration `0185_signature_auto`. Test `planning-signature-auto`.

## [0.321.0] — 11/12/2026 — HACCP Sondes : présentation des capteurs connectés, alerte immédiate sur écart

### Ajouté (Jonas, 11/12/2026 : textes « Relevés 24/7, même fermé », « Branchez, c'est parti », « Alerte en cas d'écart », « Registres HACCP automatiques » pour /haccp/sondes)
- `/haccp/sondes` : 4 blocs de présentation sous le titre « Capteurs connectés 24/7 » et sa phrase sur les huiles et les frigos (texte exact de Jonas, icônes, thème du logo) en haut de page, puis « Exporter les relevés (CSV) » (`/haccp/temperatures/export`, relevés des sondes compris), « Dossier HACCP en PDF » et « Choisir où recevoir les alertes » (`/notifications/preferences`). L'encadré honnête « aucun fabricant vérifié » est conservé.

### Corrigé
- Une mesure de sonde hors plage ouvrait une action corrective mais ne prévenait personne (le relevé à la main, lui, notifiait). `ingestForSensor` envoie maintenant la notification `hygiene` / `temperature_hors_plage` aux membres `haccp.manage` de l'établissement (cloche, e-mail via la boîte Gmail connectée de l'organisation, push, selon préférences), une seule fois par épisode. Test `haccp-auto`. Aucune migration.

## [0.320.0] — 11/12/2026 — Site public : quatre situations de terrain sur la page HACCP

### Ajouté (Jonas, 11/12/2026 : quatre blocs « Le coup de feu », « Une équipe qui tourne », « Le contrôle sans prévenir », « Les papiers qui s'empilent »)
- Page `/decouvrir/modules/haccp` : section « Sur le terrain » (champ `moments` de `src/lib/site/catalog.ts`), textes reformulés.
- Chaque affirmation vérifiée dans l'application et ajustée : « hors connexion » limité à ce qui existe (tournée des températures gardée sur l'appareil puis envoyée au retour du réseau, page déjà ouverte) ; « export PDF » = dossier HACCP PDF par période + export Excel de l'historique ; « fiches techniques » retiré (ce n'est pas un document HACCP joint par photo) ; aucun plafond de membres dans le code. Test `site-public`. Aucune migration.
## [0.319.0] — 11/12/2026 — HACCP : étiqueteuse DLC (produit, vérifier, imprimer), Brother en direct

### Ajouté (Jonas, 11/12/2026 : « Étiqueteuse alimentaire DLC, DDM, préparateur : tout en 2 secondes. Sélectionnez votre produit, appuyez, c'est imprimé […] Une Brother pro »)
- **Étiquettes DLC de retour dans le HACCP** (retirées des menus en v0.197, pages gardées) : tuile « Étiquettes DLC » sur l'accueil HACCP (ordinateur, tablette, téléphone), entrées « Étiquettes DLC » et « Durées de conservation » dans Registres et réglages.
- **Écran en tuiles** (`/haccp/etiquettes`) : Préparations (fiches techniques), Produits entamés (base produit), Plat témoin ; recherche ; produits imprimés récemment sur l'appareil en premier ; pastille J+n ou « Durée à indiquer ». Un toucher ouvre « Vérifier et imprimer » : DLC en gros (jour de la semaine), préparateur, allergènes et traces, nombre d'étiquettes, format ; dates, DLC d'origine, lot fournisseur et quantité repliés dans « Plus d'options ». « Autre produit / plat » pour ce qui n'est pas dans la base.
- **Préparateur** : `kitchen_labels.prepared_by` (migration `0184_etiquettes_preparateur`), imprimé « Préparé par Max F. » (aussi sur la petite 62 × 29). Salariés actifs de l'établissement, ceux du planning du jour en premier (`labelPreparers`), le dernier choisi mémorisé sur l'appareil ; sur la tablette HACCP partagée, le préparateur est obligatoire (sinon « Tablette HACCP » serait imprimé).
- **Impression directe Brother** (réglage « Imprimante de cet appareil », gardé dans le navigateur) : « Brother en direct » ouvre l'application gratuite Brother Smooth Print (`brotherwebprint://print`, `src/lib/haccp/brother.ts`) qui télécharge le PDF par un lien signé de 10 minutes (`src/lib/haccp/print-link.ts`, route `/api/haccp/etiquettes/brother/<jeton>/etiquette.pdf`, organisation et étiquettes fixées par le jeton, étiquette annulée jamais servie). « Par le PDF » (défaut) garde l'AirPrint. Rouleau prédécoupé ou continu, format par défaut. Réimpressions par le même réglage. Registre des intégrations mis à jour (jamais essayé sur une vraie imprimante, K-394).
- Tests `etiqueteuse-brother` (jeton, rouleaux, URL) et `etiquettes-repas` (préparateur, équipe du jour, jeton d'une autre organisation refusé).

## [0.318.0] — 11/12/2026 — Planning : repos hebdomadaire en favori et prérempli, repas sur place compris

### Ajouté (Jonas, 11/12/2026 : « possibilité de mettre en favoris Repos hebdomadaire et surtout dans disponibilité fiche salarié si indisponible sur planning mettre repos hebdomadaire directement sur les jours mis […] Shift avec repas sur place compris »)
- **Absences en favori** : `establishments.planning_favorite_absences` (défaut `{repos_hebdo}`), étoiles dans Horaires types (`/planning/modeles`, `FavoriteAbsenceToggle`), pastilles « ★ Repos hebdomadaire » glissables au-dessus de la grille (`DraggableAbsence`, dépôt sur la case d'un salarié = `setAbsence`), boutons « En un clic » dans le volet « + ». Services `planningFavoriteAbsences`, `setPlanningFavoriteAbsence` (audit `planning.favorite_absences`).
- **Repos prérempli** : `prefillWeeklyRest`, appelé à l'ouverture du planning (gestionnaire seulement, semaine en cours et suivantes, mois ouvert) : chaque jour « indisponible » des disponibilités, sous contrat, sans shift ni absence, reçoit un « Repos hebdomadaire » (note « Prérempli selon les disponibilités »). Table `planning_rest_prefills` (RLS) : un jour n'est traité qu'une fois, donc un repos déplacé ou supprimé n'est jamais reposé ; un jour déjà occupé est noté « ignore ». Audit `absence.prefill_rest`. Rappel sous Disponibilités sur la fiche salarié.
- **Repas sur place compris** : case à cocher dans le volet « + » et la fenêtre d'un shift (nombre de repas si plus d'un) ; `shift_templates.meals` (case dans Horaires types, 🍽️ sur la pastille) reporté par `addShiftFromTemplate` et par le choix de l'horaire type. Le repas était déjà compté dans l'export du mois (colonne Repas AN, v0.267).
- Migration `0183_repos_prerempli`. Test `planning-repos-prerempli`.

## [0.317.0] — 11/12/2026 — L'adresse du site n'enferme plus sur la connexion

### Corrigé (Jonas, 11/12/2026 : « altair.klencio.fr est encore sur le login, impossible de changer »)
- Un navigateur qui gardait un témoin de session périmé (session expirée ou fermée ailleurs, appareil désappairé) était pris pour un compte connecté par le proxy : « / » partait vers l'application, qui renvoyait à `/login`, et `/login` ne proposait aucun chemin vers le site public. Désormais `requirePage` envoie « / » sans session valide vers `/decouvrir` (`STALE_HOME`) ; les autres pages gardent le retour vers la connexion (`/login?suite=…`).
- Page de connexion : lien « ← Retour au site ALTAIR ».
- Vérifié sur un build de production : témoin périmé sur « / » → site public ; sur `/haccp` → connexion avec retour ; sans témoin → site public. Aucune migration.

## [0.316.0] — 10/12/2026 — Site public : Google peut lire le plan du site

### Corrigé (Jonas, 10/12/2026 : Search Console « Impossible de récupérer le sitemap »)
- `robots.txt` interdisait `/sitemap.xml` (règle « Disallow: / » sans exception) : Google ne pouvait pas le lire. Ajout de `Allow: /sitemap.xml`.
- Ajout de `Allow: /_next/static/` et `/_next/image` : sans eux Google ne chargeait ni les styles ni les scripts des pages publiques. L'application reste interdite aux moteurs. Test `site-public`. Aucune migration.

## [0.315.0] — 10/12/2026 — Base Achats : familles en lot, « Tout afficher »

### Ajouté (Jonas, 10/12/2026 : « dans base achat la possibilité de mettre plusieurs produits dans une seule et même famille en cochant les produits et surtout à côté des numéros de page et flèches pages à chaque fois mettre un bouton tout afficher »)
- Admin ALTAIR › Base Achats : une case par produit, « Tout cocher » / « Tout décocher » ; dès un produit coché, barre en bas « N produits cochés · Famille · Ranger dans cette famille » (`bulk-family.tsx`). Service `setCatalogItemsFamily` : même règle qu'une modification une à une (famille ramenée à l'existante, report chez les restaurants qui n'ont pas changé le champ, audit par produit) ; vide = Sans famille.
- **Tout afficher** à côté des pages, partout où une liste est paginée : Base Achats (pages en haut et en bas, flèches ← → ajoutées), Commander, mercuriales, avis Google, Nouveautés (`?page=tout` ou bouton). « Par pages » revient à la pagination. `ShowAllLink` et option `all` de `Pager`.
- Test d'intégration `platform-bulk-family`. Aucune migration.
## [0.314.0] — 10/12/2026 — Site public : vérification Google Search Console, page d'accueil publique rétablie

### Corrigé
- **Pages publiques en erreur 500 quand `APP_URL` est vide** : `docker-compose.prod.yml` passe `APP_URL: ${APP_URL:-}`, donc une chaîne vide et non une variable absente ; `siteUrl()` la renvoyait telle quelle et `new URL("")` (metadataBase) faisait tomber `/` et toutes les pages `/decouvrir` (« TypeError: Invalid URL »), alors que `/login`, `robots.txt` et l'application répondaient. Reproduit en local avec la v0.313 (`APP_URL=` → 500), corrigé : `siteUrl()` retombe sur `https://altair.klencio.fr` si la variable est vide ou invalide. C'est l'explication la plus probable du « Votre site est introuvable » de Google Search Console (non constatable depuis l'atelier : le site en ligne n'y est pas joignable).
- **Contrôle d'affichage du déploiement** (`deploy/render-check.js`) : il n'ouvrait que des pages connectées. Il ouvre maintenant aussi `/` et `/sitemap.xml` sans session et refuse la mise en ligne si elles ne répondent pas 200.

### Ajouté (Jonas, 10/12/2026 : balise `google-site-verification` transmise pour déclarer le site)
- Balise `<meta name="google-site-verification">` sur les pages du site public (`src/app/decouvrir/layout.tsx`, donc aussi sur `/`), pour valider la propriété « https://altair.klencio.fr/ » dans Google Search Console. Valeur publique, pas un secret.
- `sitemap.xml` inchangé : il liste déjà l'accueil et toutes les pages publiques. Test `site-public`. Aucune migration.

## [0.313.0] — 10/12/2026 — Affichage : 20 polices de plus en liste déroulante, modèles avec vos fonds

### Modifié (Jonas, 10/12/2026 : « dans Affichage : les polices dans menu déroulant et ajouter 20 polices de plus » ; « dans Affichage modèles mettre un aperçu des images mises sur chaque catégorie pour déjà afficher mes images »)
- **Polices** : « Police des textes » et « Police du titre » deviennent deux listes déroulantes rangées en Standard, Avec empattement, Sans empattement et Manuscrites ; chaque nom est écrit dans sa police (le choix aussi).
- **20 polices gratuites de plus** (Google Fonts, licence SIL OFL 1.1, Satisfy et Permanent Marker en Apache 2.0 ; détail dans `public/fonts/affichage/LICENCES.txt`) : Romaine (Cinzel), Nette (Poppins), Douce (Nunito), Carnet (Caveat), Calligraphie (Great Vibes), Enseigne (Bungee), Ludique (Fredoka), Grasse (Archivo Black), Technique (Space Grotesk), Signature (Satisfy), Feutre (Permanent Marker), Mode (Bodoni Moda), Bistrot (Playball), Titre (DM Serif Display), Pinceau (Kaushan Script), Arcade (Righteous), Western (Alfa Slab One), Gourmande (Lilita One), Boudoir (Yeseva One), Fine (Sacramento). Intégrées au PDF comme les 10 premières ; chasses générées depuis les fichiers (`src/lib/affichage/fonts.ts`). Les polices à nom réservé sont fournies telles quelles (non réduites). La phrase les reconnaît aussi (« police calligraphie »).
- **Modèles avec vos fonds** : chaque vignette de modèle montre le fond d'affiche le plus récent de sa catégorie (déposé dans Admin ALTAIR › Affichage, destiné à l'établissement), textes du modèle par-dessus ; « N fonds » quand il y en a plusieurs. Choisir la vignette crée l'affiche directement sur ce fond (les autres fonds restent au choix dans l'éditeur). Sans fond pour la catégorie : vignette dessinée comme avant.
- Aucune migration. Tests : `affichage-phrase` (polices, liste), `affichage-fonds` (affiche créée sur un fond, fond d'un autre restaurant refusé).

## [0.312.0] — 10/12/2026 — Ma carte : la police d'origine est gardée, boutons Annuler et Rétablir

### Modifié (Jonas, 10/12/2026 : « dans Ma carte quand je modifie ma carte, il ne garde pas la police de base, avoir aussi les boutons retour en arrière et devant pour si je veux retourner avec une modif »)
- **Police d'origine** : un texte modifié, déplacé ou ajouté reprend la police de la carte déposée (extraite du PDF : polices TrueType et OpenType embarquées, `src/lib/carte/fonts.ts`), dans l'éditeur comme dans le PDF à imprimer. Si la police d'origine n'a pas un caractère (les PDF n'embarquent que les lettres utilisées), ALTAIR prend une autre police de la même famille dans le PDF qui l'a (Canva coupe une même police en plusieurs morceaux), sinon la police standard la plus proche comme avant (K-392).
- Les cartes déjà déposées retrouvent leur police à la première ouverture (relecture du PDF d'origine, sans rien redéposer).
- **Annuler / Rétablir** au-dessus de la carte (et Ctrl+Z, Ctrl+Y ou Ctrl+Maj+Z) : 50 retours en arrière, et Rétablir remet ce qui vient d'être annulé tant qu'aucune nouvelle modification n'est faite. Valable pour les textes, le chat, les prix.
- Police de l'éditeur servie par `/ma-carte/[id]/police` (droit `marketing.view`, même organisation). Aucune migration.
- Tests : `carte-polices` (unitaires), `ma-carte` (intégration : police retenue, servie, reprise dans le PDF, relecture des cartes anciennes).

## [0.311.0] — 10/12/2026 — Mon compte (e-mail, nom d'utilisateur, mot de passe) et suppression d'un membre

### Ajouté (Jonas, 10/12/2026 : « Membres possibilité de supprimer un membre, et surtout modifier mon email de mon compte administrateur et mot de passe » ; « et le choix aussi de se connecter avec un nom utilisateur au lieu de l'email »)
- **Structure et administration › Mon compte** (`/administration`, carte `data-my-account`) : e-mail de connexion, nom d'utilisateur facultatif et mot de passe ; le mot de passe actuel est redemandé, aucun lien de validation (décision du porteur, v0.201), 6 caractères minimum. Même formulaire dans Mon profil.
- **Connexion par nom d'utilisateur** : le champ de connexion accepte « E-mail ou nom d'utilisateur » (sans « @ » = nom d'utilisateur). Nom : 3 à 30 caractères, minuscules, chiffres, point, tiret, souligné ; unique sans tenir compte de la casse.
- Service `changeLogin` (`src/lib/services/account.ts`) : refuse un e-mail ou un nom déjà pris, journal `account.login_changed` (avant/après).
- Migration 0182 : colonne `users.username` + index unique `lower(username)` (pas d'`organization_id`, pas de RLS).
- **Membres** : bouton « Supprimer le membre » visible sur chaque ligne modifiable (confirmation), au lieu de « Retirer l'accès » caché dans « Modifier l'accès ». Garde-fous inchangés : jamais soi-même, jamais le propriétaire, un administrateur ne supprime pas un autre administrateur. L'historique est conservé.
- Message d'échec de connexion : « Identifiant ou mot de passe incorrect. » Tests d'intégration `account-login`.

## [0.310.0] — 10/12/2026 — Refonte intégrale du site public

### Ajouté (Jonas, 10/12/2026 : « refonte intégrale du site vitrine », « ouvrir à Google pour avoir des membres », « ALTAIR ne sera jamais payant », modules masqués « avec la mention Bientôt »)
- Site public refait de zéro sous `/decouvrir` (affiché sur `/` pour un visiteur sans session) : accueil, `/ecosysteme`, une page produit par module (`/modules/haccp`, `rh-planning`, `achats`, `marketing`, `multi-etablissements`), `/metiers` (16 métiers), `/groupes`, `/comparateur`, `/calculateur`, `/demonstration`, `/securite`, `/pourquoi`, `/faq`.
- Menu fixe avec mega menu (Écosystème, Solutions, Comparer) et tiroir plein écran sur téléphone et tablette ; pied de page avec le plan complet.
- Captures RÉELLES de l'application (organisation de démonstration `seed-demo`, données fictives) dans des cadres ordinateur, tablette et téléphone : `public/site/*.webp`.
- Comparateur : prix publics relevés le 10/12/2026, chacun avec source et conditions (`src/lib/site/competitors.ts`) ; « sur devis » jamais chiffré ; ce qu'ALTAIR ne couvre pas est écrit.
- Calculateur d'économies en centimes entiers (`src/lib/site/savings.ts`) : restaurants, salariés, référence de prix ou montant saisi ; totaux par mois, 1, 5 et 10 ans.
- Démonstration publique : bac à sable dans la page (HACCP, planning, commande, pointeuse), données fictives, aucune requête ni écriture. Ce n'est pas le mode « Démonstration » de l'application, qui reste retiré.
- Modules masqués (Finance, Pilotage, Réservations, Clientèle, Service du jour, Maintenance, Documents, Automatisations, caisse et comptabilité) présentés avec « Bientôt », jamais comptés dans une économie.
- Référencement : le site public lève le `noindex` (ses pages seulement), `robots.txt`, `sitemap.xml`, titres et descriptions par page, données structurées (logiciel à 0 €, FAQ). L'application reste `noindex`.
- Mouvement sans bibliothèque ajoutée (CSS + un observateur) : introduction au logo, apparitions au défilement, profondeur de la scène d'accueil, reflets au survol, compteurs. Tout est coupé sous « réduire les animations ».

### Retiré
- Ancienne page `/decouvrir` et `src/components/site/product-preview.tsx` (elle citait la double authentification, retirée, et des modules masqués comme disponibles).

### Inchangé
- Aucune migration, aucune page de l'application modifiée, aucune dépendance ajoutée.

## [0.309.0] — 10/12/2026 — Déconnexion : retour à la page d'accueil publique

### Modifié (Jonas, 10/12/2026 : « quand je me déconnecte de mon compte dans altair je reste sur /login »)
- `logoutAction` redirige vers `/` (le proxy y affiche le site public à un visiteur sans session) au lieu de `/login`. Règle pure `logoutDestination` (`src/lib/auth/return-path.ts`).
- Exceptions conservées : application de module installée (champ caché `installe`, `display-mode: standalone`, composant `InstalledAppField`) → connexion du module ; Mon espace salarié (`/mon-planning`) → toujours sa connexion ; assistance de l'administrateur ALTAIR (« Quitter ») → `/plateforme` comme avant.
- La session est toujours supprimée en base et le témoin effacé avant la redirection. Test unitaire `logout-destination`. Aucune migration.

## [0.308.0] — 10/12/2026 — Admin ALTAIR : icônes des familles de produits

### Ajouté (Jonas, 10/12/2026 : « Administration ALTAIR possibilité de changer les icônes des catégories »)
- Admin ALTAIR › Base Achats : chaque pastille de famille montre son icône ; lien **Changer les icônes** → carte « Icônes des familles » (une ligne par famille, « Sans famille » comprise). Touchée, l'icône ouvre la grille d'illustrations (celles des fiches techniques et des produits, `FAMILY_ICON_CHOICES`) ; le choix est enregistré aussitôt, la flèche ramène l'icône automatique.
- L'icône choisie remplace l'icône déduite du nom partout où la famille s'affiche : pastilles de Commander (`/achats/catalogue`), mercuriales, Base Achats. Clé = nom de famille normalisé (casse, accents).
- Migration 0181 : table de plateforme `platform_family_icons` (sans organisation, donc sans RLS). Écriture réservée au super-administrateur et au responsable des achats de la plateforme (relu en base), au journal d'audit (`platform.family_icon`) ; icône hors liste refusée.
- Sélecteur d'icônes partagé (`src/components/ui/icon-picker.tsx`), repris par l'éditeur des catégories de fiches techniques. Test d'intégration `platform-family-icons`.

## [0.307.0] — 10/12/2026 — Admin ALTAIR : sélecteur de restaurant sous le logo, restaurants confiés à l'équipe

### Ajouté (Jonas, 10/12/2026 : « la possibilité de switch de restaurant avec la molette en dessous de ALTAIR […] je vois tous les sociétés créées […] RH et planning, achat et HACCP aussi » ; « le compte ALTAIR voit tout et contrôle ce qu'il veut » ; équipe : « chacun son module choisi […] jamais le côté ADMINISTRATEUR »)
- **Sélecteur sous le logo** (`OrgSwitcher`, `switch-groups.ts`) : le choix s'applique aussitôt (plus de bouton « Changer »). Super-administrateur : groupe « Clients ALTAIR » avec tous les restaurants inscrits (établissements en clair, client suspendu ou sans propriétaire actif « indisponible »).
- **Changement de restaurant = assistance existante** (ADR-249) : choisir un client ouvre la session d'assistance auditée (v0.219, bandeau, « Quitter », aucun e-mail au client) ; d'un client à l'autre, la nouvelle s'ouvre puis l'ancienne se ferme (journal `assistance_start` / `assistance_end` des deux clients) ; « Mon compte » reprend la session de l'administrateur. On reste sur la rubrique en cours (`/planning`, `/haccp`, `/achats`…), sans identifiant ni paramètres (`switchBack`).
- **Équipe Admin ALTAIR** : pôle **Marketing** (`users.platform_marketing`) ; **restaurants confiés** par membre (`users.platform_clients`, null = tous ceux de ses pôles) dans l'onglet Équipe ; retrait = sessions et assistances du membre fermées, journal `platform.team_clients`. Liste des clients, fiche, assistance, supervision et inventaires respectent la sélection (`clientInScope(access, packs, orgId)`).
- **Assistance d'un membre de pôle** : seuls les modules du client qui sont dans ses pôles sont visibles, sans l'Administration du client (`viewOf`, `ModuleView.core`) ; le choix des modules du client lui est refusé ; un client qui ne lui est plus confié ferme la session.
- Migration 0180 (`platform_marketing`, `platform_clients`, colonnes de `users`, pas de nouvelle table). Tests : `platform-switcher` (intégration), `org-switcher` (unitaire).

## [0.306.0] — 10/12/2026 — RH & Planning : la ligne RH tout en bas

### Modifié (Jonas, 10/12/2026 : « RH & Planning, ligne RH tout en bas »)
- Menu de la catégorie RH & Planning (`src/lib/shell/categories.ts`) : l'entrée « RH » (module `rh-suivi`, `/rh`) passe en dernière position. Ordre : Planning, Équipe, Pointeuse, (Challenges), RH. Aucune migration.

## [0.304.0] — 10/12/2026 — Référencement : la fiche publique modifie votre fiche Google

### Ajouté (Jonas, 10/12/2026 : « dans Fiche publique, mettre la fiche Google avec les infos mises sur Google, à moi de modifier, et si j'enregistre ça change sur la fiche Google directement »)
- **Référencement › Fiche publique**, établissement relié à une fiche Google : description, téléphone, site internet et **horaires** sont lus en direct chez Google (`readFiche`, Business Information `locations.get`) ; nom, adresse et catégories Google affichés en lecture.
- **Horaires sur Google** : 2 plages par jour (midi et soir), jour vide = fermé, fermeture après minuit = le lendemain, minuit = 24:00.
- **Enregistrer et mettre à jour Google** : la fiche ALTAIR est enregistrée, puis seuls les champs modifiés par rapport à la fiche Google (relue juste avant) partent chez Google (`locations.patch`, masque `profile.description`, `phoneNumbers.primaryPhone`, `websiteUri`, `regularHours`). Refus de Google : message clair, rien de changé chez Google. Audit `google.fiche_update` (avant / après). « Ma fiche » relit la fiche à la synchronisation suivante.
- Sans fiche Google reliée : page inchangée. Organisation de démonstration : aucun appel.
- Services `src/lib/google/fiche-edit.ts`, `src/lib/services/google-fiche-edit.ts` ; tests `google-fiche-edit` (unitaires et intégration, faux Google). Aucune migration.

## [0.303.0] — 10/12/2026 — Avis Google : réponses à la minute, lien d'avis automatique, tous les anciens avis

### Modifié (Jonas, 10/12/2026 : accès Google Business Profile accordé, fiche Le Soleil d'Or reliée, 1 000 avis lus à la première lecture ; « Réputation mettre en page de 20 pour éviter d'avoir une grosse page »)
- **Reprise des anciens avis** (`syncGoogleReviews`, `listReviews` avec `pageToken`) : une lecture s'arrête à 1 000 avis (20 pages de 50) ; le jeton de page Google est gardé (`backfillToken` dans la connexion de l'établissement) et chaque synchronisation suivante (environ toutes les 30 minutes, ou « Synchroniser maintenant ») lit 1 000 avis plus loin, jusqu'au dernier (`backfillDone`). Les nouveaux avis restent lus à chaque passage.
- Fiche lue avant cette version (moins d'avis dans ALTAIR que le total donné par Google, sans jeton) : relue une fois depuis le début pour obtenir le jeton, puis reprise. Jeton refusé : nouvel essai aux lectures suivantes, arrêt après 3 échecs (message « Import des anciens avis interrompu »).
- Pas de réponse automatique sur un ancien avis : la publication automatique ne vise que les avis postérieurs à son activation (inchangé).
- **Réputation** : 20 avis par page, « Avis 1 à 20 sur N » et boutons Précédent / Suivant (comme Commander) ; filtres et thème gardés d'une page à l'autre.
- **Réponses à la minute** (Jonas : « je reçois un avis, répond automatiquement à la minute près ») : délai avant publication réglé en **minutes** (0 à 10 080, 0 = sans attendre), par note ; les avis Google sont lus et les réponses dues publiées **chaque minute** (boucle `googleReviewsTick` à part du planificateur de 15 minutes, verrou PostgreSQL propre) au lieu de toutes les 30 minutes. Réglages enregistrés avant (en heures) relus en minutes. Plage de publication 8 h – 22 h inchangée.
- **Lien et QR code d'avis** (Jonas : « mettre directement le lien car je t'ai partagé ma fiche au lieu de recopier ») : le lien « laisser un avis » est repris de la fiche Google reliée (Business Information, `metadata.newReviewUri`), au choix de la fiche puis à chaque relecture ; il passe avant un lien collé à la main (gardé pour une fiche non reliée). Carte d'avis et PDF utilisent le même lien.
- Connexion Google : la liste « Fiche Google » montre la fiche enregistrée (elle repassait à « Aucune » après Enregistrer).
- Tests : `google-reviews-reprise` (intégration, faux Google paginé, 2 300 avis), e2e Réputation. Aucune migration.

## [0.302.0] — 10/12/2026 — Base Achats : fournisseurs, mercuriales et prix par établissement

### Ajouté (Jonas, 10/12/2026 : « différencier les établissements inscrits avec chacun sa mercuriale et ses fournisseurs et prix » ; maquette validée, choix « Oui, prix copiés au départ »)
- Produits : catalogue commun inchangé (sans doublon). Fournisseurs, mercuriales et prix : par établissement inscrit (compte abonné à Achats).
- Admin ALTAIR › Base Achats › Fournisseurs et prix : pastilles **Établissement** en haut (Tous / chaque établissement) ; sur chaque fournisseur, une pastille par établissement pour l'ajouter ou le retirer (retiré = masqué pour ce compte, comme « Masquer pour… » v0.288, historique gardé) ; établissement choisi : chaque prix affiche le prix de cet établissement (« propre à … » ou « prix de la base ») et **Prix pour …** l'enregistre (vide = revenir au prix de la base).
- Migration 0179 : table `platform_offer_account_prices` (RLS). Absent = prix de la base, copié au départ pour chaque établissement (rien ne change le jour de la mise en ligne). Quand la base change, un établissement qui a son propre prix le garde ; la référence et le conditionnement suivent.
- **Mercuriale par établissement** (Fournisseur › Importer une mercuriale, fournisseur de la base) : cases « Pour quel(s) établissement(s) ? ». Cochés : seuls leurs prix changent (ramenés au conditionnement de la base), un nouveau prix leur est réservé, un nouveau produit entre dans le catalogue commun ; les établissements cochés utilisent ce fournisseur. Aucun coché : comme avant, prix de la base pour tous.
- Services `setSupplierForAccount`, `setAccountOfferPrice`, `supplierAccounts`, `accountsBySupplier` (`src/lib/services/platform-catalog-suppliers.ts`) ; tests `platform-account-prices` (intégration).
- Limite : l'unité est le compte ; deux établissements d'un même compte partagent fournisseurs et prix (numéros client déjà séparés, v0.296).
## [0.301.0] — 10/12/2026 — Achats : panier tout dans l'écran du téléphone

### Modifié (Jonas, 10/12/2026 : « mettre réception avec bouton pas afficher comme ça et rendre tout sur l'écran du mobile pour minimaliste et éviter d'avoir à bouger »)
- **Date de livraison du panier** (`/achats/catalogue`, `shop.tsx`) : un seul bouton « Livraison ven. 11/12 » ; touché, il ouvre seulement les jours livrables du fournisseur (4 par ligne), le choix le referme. La grille de 14 jours avec jours barrés et la phrase d'aide disparaissent.
- **Plus de défilement horizontal** : la grille du panier passe en `grid-cols-1` (minmax(0,1fr)) avec `min-w-0` ; un nom long (fournisseur ou récapitulatif, en `truncate`) élargissait toute la colonne au-delà de l'écran.
- Ligne produit : nom et prix en haut, conditionnement · prix unitaire sur une ligne, boutons − / + dessous (tient dans 375 px).
- Un seul en-tête « ← Mon panier » : le titre « Commander » est masqué quand le panier est ouvert (`:root:has([data-cart]) [data-module-header]`).
- Messages raccourcis (numéro client manquant, « Ajouter un commentaire ») ; l'encart Recommandation n'apparaît que s'il manque un produit proposé.
- e2e : panier au téléphone sans défilement horizontal avec un nom très long, jours fermés tant que le bouton n'est pas touché. Aucune migration.

## [0.300.0] — 10/12/2026 — Achats : frais de livraison par fournisseur et TVA 20 %

### Ajouté (Jonas, 10/12/2026 : « 20% mais me laisser choisir pour chaque fournisseur si oui ou non frais de livraison et combien »)
- Admin ALTAIR › Base Achats › fiche fournisseur : frais de livraison **Aucun**, **Montant fixe** ou **Montant fixe, offerts à partir de…** (champ « Offerts dès (€ HT) », enregistré en deux paliers : le montant puis 0 € dès le seuil). Les paliers importés restent modifiables tels quels. Propagation aux restaurants inchangée (champ par champ).
- **TVA des frais de livraison à 20 %** (`DELIVERY_FEE_VAT_RATE`, `orderVat(lignes, frais)`) : ajoutée au taux 20 % sur la commande et sur le bon PDF ; le TOTAL TTC s'affiche et s'imprime maintenant aussi quand il y a des frais.
- Tests unitaires `product-vat` (TVA des frais, formulaire `feeForm` dans `src/lib/purchasing/delivery-fee-form.ts`). Aucune migration.

## [0.299.0] — 09/12/2026 — ALTAIR, idée originale de Jonas depuis 2021

### Modifié (Jonas, 09/12/2026 : « ALTAIR c'est une idée originale de Jonas depuis 2021 […] pas mettre de 2026, seulement 2021 »)
- Mentions de marque centralisées dans `src/components/brand/origin.ts` (`ALTAIR_COPYRIGHT` = « © 2021 ALTAIR », `ALTAIR_ORIGIN`).
- Page publique (`/decouvrir`) : le pied de page n'affiche plus l'année en cours (`new Date().getFullYear()`, donc 2026) mais « © 2021 ALTAIR », avec la ligne d'origine sous le slogan.
- Connexion, inscription et mot de passe (`AuthShell`) : « © 2021 ALTAIR » et la ligne d'origine (panneau marine sur grand écran, sous le formulaire sur téléphone).
- CGU et confidentialité (`LegalPage`) : même mention en pied de page.
- Inchangé, volontairement : les dates réelles (versions et Nouveautés, documents, contrats, date du projet de texte juridique, comptabilité). Aucune mention 2026 de marque n'existait dans les PDF.
- Test : `tests/unit/brand-origin.test.ts`. Aucune migration.

## [0.298.0] — 09/12/2026 — Contrats remplis depuis Structure et administration

### Corrigé (Jonas, 09/12/2026 : « quand je veux générer un contrat, toutes ces infos doivent être mises dans Structure et administration pour avoir les infos »)
- **Générer un document** : chaque information « À compléter » est un lien qui mène à l'endroit où elle se saisit : mentions employeur de l'établissement (représentant, URSSAF, numéro de cotisant), fiche de l'établissement (SIRET, adresse), contrat (« Corriger la saisie » pour la durée hebdomadaire ou la rémunération) ou fiche du salarié.
- **Structure et administration** : chaque établissement affiche « Pour remplir les contrats, il manque : … » avec le lien « Compléter » ; la fiche de l'établissement le rappelle en haut avec le bouton « Compléter les mentions employeur ». URSSAF de rattachement et numéro de cotisant marqués obligatoires (`contractMentionsMissing`).
- **URSSAF de rattachement** déduite du code postal de l'établissement tant qu'elle n'est pas saisie (`loadEmployer`, table par département déjà utilisée par l'autoremplissage SIRET).
- **Durée hebdomadaire** obligatoire à la saisie d'un contrat (sauf extra, stage, dirigeant) : elle vient du contrat lui-même. Un contrat existant sans durée se corrige par « Corriger la saisie ».
- Test : `tests/integration/contrat-mentions.test.ts`. Aucune migration.

## [0.297.0] — 09/12/2026 — Achats : icône du téléphone sans « Page introuvable »

### Corrigé (Jonas, 09/12/2026 : « J'ai ajouté l'app Achats, j'ai eu ça », capture 404 sur « Tablette Jonas · Le Soleil d'Or »)
- L'application installable Achats (manifeste `/api/pwa/achats`) avait pour page de départ `/achats`, tableau de bord réservé à l'administration ALTAIR depuis v0.236 (`isCentralPurchasingPath`) : un compte restaurant ou une tablette voyait « Page introuvable », onglet Menu actif. Page de départ : `/achats/accueil` (onglet Menu du module) ; champ `prefix` dans `MODULE_APPS` pour garder `/achats/…` comme adresses du module (connexion, appareils appairés).
- `/achats` redirige un compte restaurant vers `/achats/accueil` au lieu de « Page introuvable » : les icônes déjà installées marchent sans réinstallation.
- Vérifié pour les autres icônes : HACCP (`/haccp`), Planning (`/planning`), Pointeuse (`/pointeuse`) et Mon espace (`/mon-planning`) ouvrent des pages accessibles aux restaurants. Test : aucune page de départ d'application n'est réservée à la centrale d'achat.

## [0.296.0] — 09/12/2026 — Achats : numéro client par établissement et franco minimum

### Ajouté (Jonas, 09/12/2026 : « les fournisseurs de tous mais pas oublié que chaque établissement a ces propre numéro client […] pour pas faire d'erreur » ; maquette validée, choix « Prévenir, envoi possible » ; « impossible de commander si pas franco effectué au minimum […] prévenir avec un bouton pour continuer à valider la commande possible et l'autre en attente »)
- **Numéros client par établissement** : Admin ALTAIR › fiche client › carte « Numéros client » (fournisseur × établissement), cases vides en rouge « À saisir », badge du nombre manquant. Un même numéro chez un même fournisseur pour deux établissements est refusé. Migration 0178 : table `supplier_customer_refs` (RLS), reprise de l'ancien numéro pour les comptes à un seul établissement.
- Le bon de commande PDF n'imprime que le numéro de l'établissement qui commande ; sans numéro : « À communiquer » et avertissement rouge dans le panier et sur la commande (envoi possible). Le champ numéro client disparaît de la fiche fournisseur du restaurant.
- **Franco minimum** : une commande sous le franco du fournisseur ne peut plus être envoyée (message avec le montant manquant), elle reste en brouillon. Panier multi-fournisseurs : un encart prévient et propose « Valider les N commandes au franco » ; les autres restent dans le panier, en attente.
- Tests `supplier-customer-refs` (intégration), `orders` et `achats-module` mis à jour.

## [0.295.0] — 08/12/2026 — RH & Planning : sous-menu RH (5 onglets)

### Ajouté (Jonas, 08/12/2026 : « une catégorie RH & Planning avec sous-menu RH et dessus onglet CP voir en temps réel, données sur les mois précédents, en cours etc., plusieurs infos importantes pour un RH, lissage voir leur bande d'heures en cours, possible aussi de modifier ou reporter après l'année décembre » ; « les demandes d'acompte aussi à traiter etc. et suivi » ; maquette validée « Oui, code comme ça »)
- Nouvelle entrée **RH** dans RH & Planning (`/rh`, module `rh-suivi` du pack RH, droit team.view) avec 5 onglets en pastilles : À surveiller, Congés payés, Bande d'heures, Acomptes (team.sensitive), Absences. Pastilles rouges : nombre d'alertes et de demandes d'acompte à traiter.
- **À surveiller** : chiffres clés (salariés en contrat, entrées / sorties du mois, absentéisme du mois AM/AT, heures planifiées de la semaine) et alertes rangées par urgence : fin de période d'essai (15 j), titre de séjour (60 j, données sensibles), fin de CDD (30 j), DPAE non enregistrée (contrat récent ou à venir), visite médicale à convoquer (sensible), CP N-1 à solder avant le 31/05, bande d'heures ≠ 0 au 31/12 (à partir du 1er novembre), entretien professionnel tous les 2 ans, documents non signés (`src/lib/team/rh.ts` `watchItems`, service `src/lib/services/rh-overview.ts`). Une alerte n'empêche rien.
- **Congés payés en temps réel** : mois par mois (3 mois passés, mois en cours, jusqu'au 31/05) : solde N-1, acquis N à la fin du mois, pris dans le mois, posés à venir, solde total, projeté au 31/05. Mois passé = réel à la fin du mois ; mois en cours et à venir = projection avec les CP déjà posés (`cpMonthRow`).
- **Bande d'heures** : solde au jour et « avec le planning jusqu'au 31/12 », en heures et en journées de 8 h ; **Corriger** (heures + / −, date, motif obligatoire) et **Reporter sur l'année suivante** (le solde quitte l'année au 31/12 et ouvre le compteur au 1er janvier) ; lignes annulables. Migration 0177 : table `hour_bank_adjustments` (RLS), prise en compte dans `hourBankBalances` (planning, export comptable).
- **Acomptes** : toutes les demandes et acomptes (filtres à traiter, acceptés, versés, refusés, par mois) ; Accepter, Refuser avec motif (montré au salarié), **Marquer versé** (date), **Attestation** PDF de versement à remettre au salarié. Colonnes `decision_note`, `paid_on`, `paid_by` sur `payroll_deductions`. La demande d'un salarié mène maintenant à RH › Acomptes ; le salarié voit « Versé le … » et le motif dans Mon planning › Acompte.
- **Absences** : demandes d'absence en attente (vers Équipe › Demandes) et absences du mois par salarié et par code (hors repos hebdomadaire), mois précédent / suivant.
- Tests : `tests/unit/rh-suivi.test.ts`, `tests/integration/rh-suivi.test.ts`.

## [0.294.0] — 08/12/2026 — Ma carte : modifier la carte par message

### Ajouté (Jonas, 08/12/2026 : « Ma carte je souhaite que je peux modifier ma carte que j'ai mis enlevant un plat ou ajouter etc tout les modifs via un chat et ia fait automatiquement » ; maquette validée)
- **Ma carte › Modifier par message** : « Enlève le tartare » (nom, prix et description retirés, les plats du dessous remontent), « Ajoute burger du chef 18 € dans les plats, bœuf, cheddar » (en fin de rubrique, dans la police, la taille et la couleur des autres plats, prix écrit comme les autres ; refusé s'il n'y a plus de place), « Renomme X en Y », « croque à 13,50 », « +1 € sur les desserts » ou « +3 % sur tous les prix », « Déplace X après Y », « en premier », « dans les desserts », « Description de X : … ». Plusieurs consignes dans un message ; choix proposés quand un nom correspond à plusieurs plats ; bouton Annuler.
- Lecture de la carte en lignes, rubriques (titres en capitales ou mots connus : Entrées, Plats…) et plats (ligne avec prix, puis description plus petite ou en italique) : `src/lib/carte/chat.ts`, par règles, sans IA payante.
- Mise en page de la version (`menu_cards.layout`, migration 0176_carte_mise_en_page) : textes déplacés et textes ajoutés (`src/lib/carte/layout.ts`). Aperçu et PDF dessinent la même chose (`drawOps`) : pastilles de fond sur les anciens textes, puis textes modifiés, déplacés et ajoutés. Surlignage bleu (modifié) et vert (ajouté) à l'écran seulement, jamais dans le PDF. La version copiée (été/hiver) garde la mise en page ; une carte reprise de Canva repart à zéro.
- Tests `carte-chat` (unitaire) et `ma-carte` (intégration : retrait, ajout, enregistrement, export PDF, contrôles).

## [0.293.0] — 08/12/2026 — Google : onglet « Ma fiche »

### Ajouté (Jonas, 08/12/2026 : onglet Google « clair et minimaliste » validé sur maquette ; « une case avec le nombre d'avis pris sur le dernier mois vs mois en cours » ; « une case avec nombre d'avis pour augmenter à la note suivante, une estimation avec compteur qui baisse ou non »)
- **Marketing › Google › Ma fiche** (`/reputation/fiche`, premier onglet du sous-menu Google) : note Google, vues de la fiche, interactions, appels, itinéraires, clics vers le site, réservations (28 derniers jours, évolution face aux 28 jours d'avant) ; vues par mois (Maps / Recherche) ; recherches qui ont affiché la fiche ; infos de la fiche ; liste « fiche complète ».
- **Avis reçus ce mois-ci** face au mois dernier (entier, et à la même date) ; **Vers la note suivante** : avis 5 ★ encore nécessaires pour que la note affichée passe au dixième suivant, et l'écart depuis le 1er du mois (baisse avec des 5 ★, remonte avec un avis faible), durée estimée au rythme des 30 derniers jours.
- Synchronisation Google : relève au plus toutes les 12 h l'API Performance (vues, appels, itinéraires…), les recherches du mois et les infos de la fiche (`src/lib/google/insights.ts`), plus la note exacte et le total d'avis (`listReviews`). Une erreur est gardée et affichée sans bloquer les avis.
- Calculs purs `src/lib/reputation/fiche.ts`, service en lecture seule `src/lib/services/google-fiche.ts` (Figures, « Donnée manquante » sans accès Google). Tests `google-fiche` (unitaire et intégration). Aucune migration.
## [0.292.0] — 08/12/2026 — Carte d'avis à imprimer, modifiable par message

### Ajouté (Jonas, 08/12/2026 : « Lien et QR code d'avis crée une belle carte de visite imprimable avec le logo du restaurant et infos etc […] modifiable via un chat en temps réel » ; « possible aussi de le télécharger pour imprimer »)
- **Marketing › Google › Lien et QR code** : section « Carte d'avis à imprimer ». Recto : logo, nom, phrase, étoiles et QR code vers « Laisser un avis » (vectoriel, `qrPath`) ; verso : adresse, téléphone, horaires, site, Instagram (vides : non imprimés ; verso seulement s'il a une info). Formats carte de visite 85 × 55, chevalet A6, autocollant 10 × 10 cm, taille libre (40 à 300 mm).
- **Chat** (`applyCardMessage`, `src/lib/reputation/review-card.ts`) : messages compris par des règles, sans IA payante (couleurs nommées ou #hex, « écris : … », « téléphone : … », ajouter/retirer étoiles, logo, verso et infos, QR plus grand/petit ou en mm avec conseil 20 mm, police, format, « couleurs de ma charte », remise à zéro) ; plusieurs consignes d'un coup ; chaque réponse a « Annuler » ; enregistrement à chaque changement.
- **PDF** (`/reputation/lien/carte-pdf`, `review-card-pdf.ts`) : même mise en page que l'aperçu, fond perdu 3 mm, traits de coupe, TrimBox/BleedBox, ou planche A4 (10 cartes de visite, verso en miroir pour l'impression recto verso bord long).
- Valeurs de départ : nom et adresse de l'établissement, téléphone, site et Instagram de la fiche Référencement, couleurs de la charte Studio si elle existe ; logo propre à la carte (PNG/JPEG/WebP, 2 Mo) ou celui de la charte Studio.
- Migration 0174 : colonnes `review_card`, `card_logo`, `card_logo_mime` sur `reputation_settings`. Tests `review-card` (unitaire et intégration) et parcours e2e (message puis PDF).

## [0.291.0] — 08/12/2026 — L'équipe suit le poste du contrat

### Corrigé (Jonas, 08/12/2026 : « j'étais salarié premier contrat en équipe Cuisine, j'ai fait un nouveau contrat Serveur : du coup faut que ça change automatiquement en Salle »)
- L'équipe du salarié (Salle, Bar, Accueil, Cuisine) suit le poste du contrat en cours : nouveau contrat, avenant, correction ou rectification d'un poste de la liste HCR (`syncTeamsFromContracts`, audit `employee.team_from_contract`). Un contrat ou un avenant qui commence plus tard change l'équipe le jour venu (passage quotidien du planificateur). Une équipe hors de ces pôles (Plonge, Direction…) n'est changée que par un contrat qui commence ; un poste hors liste laisse l'équipe choisie. Les fiches existantes sont remises en ordre au premier passage après la mise en ligne.

## [0.290.0] — 08/12/2026 — Achats : TVA par produit (0 / 5,5 / 10 / 20 %)

### Ajouté (Jonas, 08/12/2026 : « pour les produits dans achat mettre les TVA en % car certains produits à 0, 5,5, 10, 20 »)
- Migration 0174 : `vat_rate` (fraction, null = à choisir) sur `platform_catalog_items` et `purchase_items`, contrainte 0 / 0,055 / 0,10 / 0,20. Aucune valeur inventée : un produit sans taux reste « TVA à choisir ».
- `src/lib/purchasing/product-vat.ts` : liste des 4 taux, `normalizeProductVat` (« 5,5 », « 5,5 % », « 0.055 »), `suggestProductVat` (alimentaire 5,5 %, boisson alcoolisée 20 %, autre boisson 5,5 %, autres 20 %), `orderVat` (TVA par taux au centime via `fromHT`, lignes sans taux comptées).
- Menu **TVA** sur le produit de la Base Achats et sur la fiche produit du restaurant ; « TVA x % » / « TVA à choisir » dans la liste de la base. Le taux de la base est reporté chez les restaurants qui ont encore l'ancien taux ou aucun (`propagateVat`), jamais sur un taux choisi par le restaurant ; un produit ajouté chez un abonné reçoit le taux de la base.
- **Base Achats › TVA des produits** : « Proposer la TVA des produits sans taux » (`fillCatalogVat`, audit `platform.catalog_vat_fill`).
- **Bon de commande** (écran et PDF) : TVA par taux et total TTC sous le total HT, calculés d'après le taux actuel de chaque produit. TTC affiché « hors TVA des frais de livraison » quand il y a des frais (non imprimé sur le PDF dans ce cas) ; « Donnée manquante » si un produit n'a pas de taux.
- Tests : `tests/unit/product-vat.test.ts`, `tests/integration/platform-vat.test.ts`.

## [0.289.0] — 08/12/2026 — Corriger ou supprimer un contrat saisi par erreur

### Corrigé (Jonas, 08/12/2026 : « j'ai créé un contrat mais je me suis trompé sur la date, j'ai mis demain et c'était aujourd'hui : impossible de changer ? »)
- Fiche salarié › Contrats : **« Corriger la saisie »** sur chaque contrat et avenant (menu Actions et liste « Tous les contrats et avenants ») : tous les champs, dates comprises, avec un motif. La correction remplace la saisie (pas d'avenant) ; l'avant, l'après et le motif sont au journal (`correctContract`, audit `contract.correct`). Un avenant corrigé déplace la fin de la version précédente à la veille. Refusé si le contrat est signé par le salarié (le terminer ou faire un avenant), ou sur un mois clôturé ; une demande de signature en attente est annulée.
- **« Supprimer (saisi par erreur) »** : la dernière version seulement, jamais signée, sans DPAE enregistrée ; un avenant supprimé rend à la version précédente sa date de fin (`deleteContract`, audit `contract.delete`).
- Un contrat qui commence plus tard (ex. demain) s'affiche « Contrat à venir » avec ses actions, au lieu de « Aucun contrat en cours » sans moyen d'agir.

## [0.288.0] — 08/12/2026 — Fournisseurs : masquer par restaurant ; « Trouver les logos » retiré

### Ajouté (Jonas, 08/12/2026 : « avoir option sur chaque fournisseur si masquée pour un restaurant ou non ou plusieurs »)
- **Fournisseurs** (administration ALTAIR) : sur la carte de chaque fournisseur relié à la Base Achats, « Masquer… » / « Masqué pour n/N » ouvre la liste des restaurants abonnés à Achats (Tous / Aucun). Même composant que « Masquer… » des références (`OfferHiddenRestaurants`, `kind="supplier"`).
- Migration 0173 : table `platform_supplier_hidden` (fournisseur de la base × restaurant), RLS (`altair_enable_tenant_rls`). Services `supplierHiddenRestaurants` / `setSupplierHiddenRestaurants` (`withoutTenant`, `assertCatalogManager`, audit `platform.catalog_supplier_hidden` et `supplier.platform_hide` / `supplier.platform_show` chez chaque restaurant).
- Masqué : la fiche reliée du restaurant est archivée (commandes, factures et prix gardés ; plus proposée dans Commander). `addSuppliersAndOffers` ignore les fournisseurs masqués : ni nouveau prix ni retour à l'import tant que le restaurant reste coché. Démasqué : la même fiche est désarchivée et les prix manquants ajoutés (sauf compte limité à des fournisseurs qui ne l'a pas coché).
- Test d'intégration `platform-supplier-hidden.test.ts`.

### Retiré (Jonas, 08/12/2026 : « Fournisseurs enlever l'option trouver logo »)
- Bouton **« Trouver les logos »** de la page Fournisseurs et son action `fetchLogosAction`. La recherche automatique du logo à l'import des fournisseurs est gardée ; le logo se dépose toujours sur la fiche.

## [0.287.0] — 08/12/2026 — Avis Google : réponses automatiques riches en mots-clés

### Modifié (Jonas, 08/12/2026 : « Importer des avis pas besoin, Ajouter un avis pas besoin, Règles de réponse aux avis je souhaite des avis remplis de mots-clés et des réponses générées automatiquement sans voir les exemples »)
- **Deux mots-clés par réponse positive** (`keywordsFor`, rotation stable par avis) : « Au plaisir de vous retrouver pour …, et à très vite pour … ! ». Jamais sur un avis négatif.
- **Mots-clés par défaut** (`src/lib/services/reply-keywords.ts`) : règle de la note vide → mots-clés de la fiche Référencement de l'établissement, sinon « restaurant + ville » et « cuisine + ville » ; mots interdits écartés. Utilisés par la fiche de l'avis et par la publication automatique.
- **Règles de réponse** : aperçus d'exemples retirés (par note et publication automatique) ; le badge « Bloquée » (mot interdit, trop longue) reste.
- **Avis** : cartes « Ajouter un avis » et « Importer des avis » retirées de la page (les actions serveur restent, sans bouton). Test e2e adapté. Aucune migration.

## [0.286.0] — 08/12/2026 — Signature, paraphe et tampon ; mentions employeur dans la fiche de l'établissement

### Ajouté (Jonas, 08/12/2026 : « la signature la première qui s'enregistre pour toutes les autres démarches c'est où ? je souhaite aussi les paraphes […] le nom du président qui signe […] son tampon de société […] et pouvoir déplacer le tampon et la signature sur les documents » ; maquette validée « Oui, code comme ça »)
- **Administration › établissement › Signataire** : président ou gérant qui signe, signature tracée une fois, paraphe automatique (initiales, « DUPONT Jean » → J.D.) modifiable, tampon de la société (image PNG ou JPEG, 300 Ko au plus, vérifiée par ses octets). Migration 0172 : `employer_signatures.png` facultatif, colonnes `initials`, `stamp`, `stamp_mime` ; `employee_signatures.initials`.
- **Générer un document** : la signature et le tampon se glissent dans la zone « Pour la Société » (souris, doigt ou flèches du clavier), puis « ✍️ Signer et tamponner » ; case « Apposer le tampon ». Décalages envoyés en points PDF (`sigDx`, `sigDy`, `stampDx`, `stampDy`, `noStamp`), bornés côté PDF (±120 × ±40). « Envoyer au salarié pour signature » reprend le même emplacement.
- **Paraphes** en bas de chaque page des contrats et avenants : « Paraphes : J.D. · L.M. » (employeur puis salarié).
- **Mon espace › Moi › Ma signature** (`/mon-planning/signature`) : le salarié trace sa signature une fois (ou la refait) et règle son paraphe ; elle sert au planning et à tous ses documents. « Je signe avec ma signature » signe un document depuis son compte, sans code (`signWithMySignature`, audit `proof: "compte"`) ; un document ouvert depuis le lien reçu par e-mail se signe toujours avec le code.

### Modifié (Jonas, 08/12/2026 : « normalement toutes les infos de la société qui emploie c'est celles de l'établissement »)
- Les **mentions employeur** (représentant, organismes, URSSAF…) sont sur la fiche de l'établissement (Administration › établissement), sous son identité ; SIRET, APE et adresse ne se saisissent plus qu'une fois (`updateEmployer(…, { keepEstablishment: true })`). L'ancienne page Équipe › Employeur y renvoie ; les messages « à compléter » des contrats et de la DPAE disent « (Administration › établissement) ».

## [0.285.0] — 08/12/2026 — Planning : modifier les shifts en glissant

### Ajouté (Jonas, 08/12/2026 : « dans planning : glisser sur la grille possible de les modifier directement »)
- **Grille de la semaine** : poignées sur les bords gauche et droit de chaque shift (visibles au survol, toujours sur écran tactile). Tirer = changer le début ou la fin par pas de 15 min (10 px par pas), bulle « 9h30 - 15h15 · 5h45 » pendant le geste (durée hors pause), enregistrement au lâcher par `moveShiftDnd` (mêmes contrôles serveur qu'un déplacement : droits, établissement, mois clos, alertes HCR non bloquantes). Le glisser-déposer vers un autre jour ou salarié et le clic (petite fenêtre) restent inchangés (`useEdgeResize`, `src/app/(app)/planning/grid.tsx`).
- **Vue Jour** : une ligne par salarié de l'équipe (même sans shift ce jour-là, repos/absence affiché en clair), une ligne par shift à pourvoir et une ligne « + Shift à pourvoir » ; repères toutes les 2 h. Glisser sur une zone vide dessine un shift (pas de 15 min, `quickSaveShift`), un simple clic ouvre le volet « Nouveau shift » (`DayTrack`). Les barres gagnent une poignée de début (en plus de la fin) et affichent les heures au format 9h30.
- Les shifts validés se modifient en glissant dans la vue Jour comme ailleurs depuis v0.243 (ils étaient figés dans la frise).
- Message « Horaires modifiés. » quand seul l'horaire change. Parcours e2e : dessiner un shift, tirer son bord droit (vue Jour), tirer le bord droit d'un shift de la semaine.

## [0.284.0] — 08/12/2026 — Connexion Google : attente de l'accès Google expliquée

### Modifié (Jonas, 08/12/2026 : « Accès API non accordé par Google (quota 0…) » et « Le Soleil d'Or : aucune fiche Google » alors qu'il gère bien la fiche)
- Compte Google relié mais API Business Profile pas encore ouvertes par Google (quota 0 ou API non activées) : la page Connexion Google affiche « Compte Google relié · Accès Google en attente » avec une explication simple (rien à faire pour le restaurant), au lieu de l'erreur brute ; les établissements montrent « Fiche à choisir dès que Google ouvre l'accès » et le tutoriel « choisir la fiche » est masqué.
- Pour l'administration ALTAIR seulement : marche à suivre de la demande d'accès (numéro de projet Google Cloud, formulaire « Application for Basic API Access », conditions de Google, contrôle du quota 0 → 300 requêtes par minute, API à activer ensuite). Aucune migration.

## [0.283.0] — 08/12/2026 — Réembaucher un salarié sorti, nouveau contrat après un contrat terminé

### Corrigé (Jonas, 08/12/2026 : « j'ai terminé un contrat, mais je peux plus en refaire un autre » ; « même s'il est sorti je décide de le remettre, j'ai pour créer un contrat »)
- Fiche d'un salarié sorti des effectifs : l'onglet Contrats propose à nouveau « Nouveau contrat ». Le nouveau contrat (pas un avenant) réintègre le salarié (`addContract`, audit `employee.rehire`) ; les anciens contrats restent dans l'historique et le registre du personnel ajoute une ligne. Les accès (Mon planning, pointeuse) se rouvrent depuis la fiche, comme pour une embauche.
- Contrat terminé à une date à venir : menu Actions › « Nouveau contrat après celui-ci ».

### Ajouté (Jonas, 08/12/2026 : « quand je termine un contrat faut que sur le planning aussi y ait écrit le jour terminé et impossible de mettre un shift le jour d'après »)
- Planning : « Fin de contrat » sur le dernier jour du contrat (hors avenant) ; un shift après cette date est refusé (création, déplacement, copie) tant qu'aucun nouveau contrat ne couvre le jour (`resolveShift`). Exception voulue au principe « planning libre ».
- Fiche salarié : l'aide du responsable hiérarchique dit où voir « Supervise N personnes » (sous le nom du responsable, cliquable).

### Modifié (Jonas, 08/12/2026 : « Nationalité : mettre directement les pays et à sélectionner pour pas d'erreur »)
- Fiche salarié : la nationalité se choisit dans la liste des pays (France en premier) ; elle est gardée au féminin, comme dans les contrats (« de nationalité française »). Une saisie libre hors liste est refusée ; une ancienne valeur s'affiche « (à corriger) » (`src/lib/team/nationalities.ts`).

## [0.282.0] — 08/12/2026 — Société et établissement remplis depuis le SIRET

### Ajouté (Jonas, 08/12/2026 : « dans Structure et administration quand je mets le SIRET il me met toutes les infos automatiquement sur la société »)
- **Remplissage au SIRET** (`SiretAutofill`, `src/components/structure/siret-autofill.tsx`) : dès qu'un SIRET valide (ou un SIREN pour une société) est tapé, l'annuaire public des entreprises (recherche-entreprises.api.gouv.fr, gratuit, sans clé) renvoie la fiche et le navigateur remplit les champs ; tout reste modifiable, rien n'est enregistré avant le bouton du formulaire. Un encadré résume la fiche : SIREN, SIRET, TVA, date de création, tranche d'effectif, APE, IDCC, représentant, siège, URSSAF, et signale un établissement fermé ou une société cessée.
- **Société** (Nouvelle société et nouveau « Modifier la société ») : raison sociale, forme juridique (codes INSEE → SAS, SARL, EURL…), SIREN, TVA intracommunautaire (publiée par l'annuaire, sinon calculée depuis le SIREN), représentant légal (jamais le commissaire aux comptes ; une holding présidente est reprise par sa dénomination), siège social. Service `updateCompany` (droits, organisation, audit `company.update`).
- **Établissement** (création et modification) : nom (seulement s'il est vide, d'après l'enseigne), adresse, code postal, ville, code APE, convention collective. Le bloc SIRET passe en tête du formulaire de création.
- **Mentions employeur** : représentant et qualité, code APE, adresse, code postal, ville, URSSAF de rattachement déduite du département (22 URSSAF régionales, CCSS de la Lozère, caisses d'outre-mer ; liste vérifiée le 08/12/2026).
- Non publiés par l'annuaire, donc jamais inventés : capital social, ville du RCS, civilité du représentant.

### Corrigé
- `updateEmployer` remplaçait tout `hr_settings` : l'adresse du siège (utilisée sur les bons de commande) disparaissait. Les clés hors du formulaire sont maintenant conservées.
- Aucune migration (la colonne `companies.vat_number` existait déjà).

## [0.281.0] — 08/12/2026 — Ma carte : changer les prix en euros

### Ajouté (Jonas, 08/12/2026 : « ajouter aussi la possibilité de mettre en € l'ajout, genre une case hausse en euros 1, 2, 3 € partout en + ou − »)
- **Changer tous les prix › En €** : un montant ajouté ou retiré à chaque prix reconnu de la carte (de −100 à +100 €, ex. 1, +2, −0,50), dans le même format que l'original, arrondi comme pour le %, jamais sous 0 €. Le choix « En % » reste. `adjustPrice` / `parseEuroChange` dans `src/lib/carte/rules.ts`, calcul en centimes entiers. Aucune migration.

## [0.280.0] — 08/12/2026 — Marketing › Google (lot M2)

### Ajouté (Jonas, 08/12/2026 : Google = réponses 100 % automatiques aux avis avec mots-clés par étoile et prénom, actualités automatiques à la fréquence choisie avec ses photos, score de référencement + à faire sur 50 sites et plus ; tutoriel pour que chaque client relie lui-même sa fiche Google, masqué une fois relié)
- **Sous-menu Google** dans le module Marketing (pack `marketing` : `reputation` et `referencement` en plus d'Affichage et Ma carte) : Avis, Analyse, Règles de réponse, Lien et QR code, Actualités Google, Mes photos, Référencement, Connexion Google (`src/components/google/google-sub-nav.tsx`). Référencement n'a plus d'entrée séparée dans la colonne de gauche.
- **Tutoriel de connexion Google Business Profile** (`src/components/google/google-connect-tutorial.tsx`) sur Connexion Google : avoir une fiche (business.google.com/create), la revendiquer et la valider, « Se connecter avec Google », choisir la fiche de chaque établissement. Masqué une fois tout relié ; retour sur cette page après la connexion Google (cookie `altair_google_back`, seule cette adresse est acceptée). Tant que l'application Google d'ALTAIR n'est pas configurée : « Bientôt disponible » (les étapes Google Cloud ne sont montrées qu'à l'administrateur ALTAIR).
- **Mots-clés par note** dans les règles de réponse : jusqu'à 5 par note (40 caractères), mot interdit refusé ; le texte de réponse les reprend via `{motcle}` (rotation stable par avis) ou, sans modèle, ajoute « Au plaisir de vous retrouver pour … ! » aux avis positifs. Le prénom (`{prenom}`) était déjà repris.
- **Actualités Google avec mes photos** : réglage « Mes photos » (colonne `google_post_settings.src_photos`, activé par défaut) ; une actualité sans visuel du Studio part avec une photo de la photothèque de l'établissement, jamais deux fois la même avant que toutes aient servi (colonne `google_posts.photo_media_id`, migration 0171) ; une photo au vrai titre (« Burger maison », pas « IMG_1234 ») peut devenir le sujet d'une actualité (source `photo`). WebP et photos de plus de 2 000 px ou 5 Mo convertis en JPEG ; photos de moins de 250 px et photos de produits du catalogue d'achats écartées ; aucune retouche automatique.
- **Page Mes photos** (`/reputation/photos`) : envoi de plusieurs photos d'un coup (une par requête, 5 Mo au plus chacune), ordre de passage (« Prochaine n° 1, 2, 3 »), nombre d'utilisations et date de la dernière actualité, renommer, ne plus utiliser.
- **Référencement : 51 sites** (36 avant) : Lonely Planet, La Liste, HappyCow, Mapstr, LinkedIn, YouTube, Justacote, Telephone.fr, Annuaire des Entreprises, et nouvelle catégorie « Titres-restaurant et événements » (Ticket Restaurant/Edenred, Pluxee, Swile, Up Déjeuner, Eventbrite, Privateaser). Le score de visibilité et la liste « À faire » existaient déjà.

## [0.279.0] — 08/12/2026 — Canva dans Ma carte et Affichage

### Ajouté (Jonas, 08/12/2026 : « lier Canva à cette section […] chacun a sa partie » ; « l'intégrer directement au module Ma carte pour modifier sa carte, et au module Affichage quand je crée mes affichages avec mes modèles » ; « ou même en créer d'autres »)
- **Compte Canva par établissement** (gratuit possible, jamais de compte partagé) : « Relier mon compte Canva » dans Ma carte et Affichage (OAuth 2.0 code + PKCE, `src/lib/services/canva.ts`), tutoriel en 4 étapes affiché tant que le compte n'est pas relié, puis nom du compte et « Délier ». Jetons chiffrés dans `integration_connections` (fournisseur `canva`, une ligne par établissement), rafraîchis au besoin (un jeton de rafraîchissement Canva ne sert qu'une fois) ; accès retiré = message « reliez de nouveau ».
- **Ma carte › Modifier dans Canva** : le PDF de la version (textes modifiés compris) est importé chez Canva comme design modifiable (`POST /imports`), puis rouvert les fois suivantes. Le bouton **Retour** de l'éditeur Canva (jeton RS256 vérifié avec les clés publiques de Canva, `src/lib/canva/rules.ts`) ramène sur ALTAIR, qui exporte le design en PDF et en fait la nouvelle base de la carte : chaque texte et chaque prix redevient modifiable dans ALTAIR. « Récupérer depuis Canva » fait la même chose à la demande.
- **Affichage › Modifier dans Canva** sur une affiche (PDF de l'affiche importé), et **Créer dans Canva** : design vierge au format choisi (A4, A3, carte DL, Instagram carré et portrait, story, Facebook, actualité Google). Au retour, le PDF et l'image PNG sont gardés (« Version Canva » avec aperçu et téléchargements ; liste « Créations Canva »). Une carte créée dans Canva devient une nouvelle carte de Ma carte.
- Table `canva_designs` (migration 0170, cloisonnée par organisation). Identifiants de l'application Canva d'ALTAIR par secrets GitHub `CANVA_CLIENT_ID` / `CANVA_CLIENT_SECRET`, écrits dans `.env` au déploiement ; guide pas à pas dans DEPLOYMENT.md. Sans eux : « La liaison avec Canva arrive bientôt ».

## [0.278.0] — 08/12/2026 — Ma carte : dépôt des cartes lourdes et des cartes Canva

### Corrigé (Jonas, 08/12/2026 : « erreur à l'ajout de ma carte dans Ma carte », message « Une erreur est survenue »)
- **Cartes de plus de 5 Mo** : le PDF partait d'un seul envoi, refusé par la limite des actions serveur (5 Mo) et du proxy du site (6 Mo) avant même d'être lu, d'où la page d'erreur générale. Le navigateur l'envoie maintenant en morceaux de 3 Mo (`src/lib/carte/upload-staging.ts`, dossier temporaire du serveur, au nom de l'utilisateur et de l'organisation, effacé après réassemblage ou au bout d'une heure), puis la carte est lue. Taille maximale portée à **25 Mo** ; progression affichée (« Envoi de la carte… 33 % », « Lecture de la carte… ») et message d'erreur clair sur la page.
- **Cartes avec fondus, ombres ou calques** (exports Canva) : pdf.js a besoin de toiles intermédiaires pour ces groupes de transparence et la copie embarquée par unpdf ne trouvait pas @napi-rs/canvas. La lecture lui fournit sa fabrique de toiles ; une page qui ne se dessine pas est retentée plus petite, sinon un message dit laquelle réenregistrer.
- Vérifié en local sur la carte de Jonas (4 pages, 1 010 textes, jamais versée au dépôt) et par des tests sur cartes fictives. Aucune migration.

## [0.277.0] — 08/12/2026 — Affichage : vignettes des modèles

### Modifié (Jonas, 08/12/2026 : « dans Affichage puis Modèles, dans les cases avec les thèmes, faire les petits visuels pour avoir déjà le thème avec le texte au lieu des couleurs »)
- Les tuiles **Modèles** montrent une vraie vignette de l'affiche (fond, titre, textes d'exemple, offre, cadre de la photo) au lieu d'une pastille de couleur ; la liste des affiches enregistrées montre aussi une petite vignette.
- Composant `src/components/affichage/poster-thumb.tsx` : la mise en page de l'éditeur (`layoutPoster`) dessinée en SVG côté serveur, sans image ni JavaScript. Aucune migration.

## [0.276.0] — 08/12/2026 — « Mon espace » : l'espace salarié et Mon planning réunis, adaptés au téléphone et à la tablette

### Modifié (Jonas, 08/12/2026 : « Espace salarié + Mon planning à relier et adapter sur mobile et tablette » ; maquette validée par carte)
- **Une seule application salarié, « Mon espace »** (`/mon-planning`, icône « Mon espace ») avec quatre onglets : Planning, Absences, Documents, Moi. Barre d'onglets en bas sur téléphone, menu à gauche sur tablette (`MyAppTabs`, variantes `bar` et `rail`), déconnexion dans l'en-tête ou en bas du menu.
- **Planning** : semaine en sept colonnes sur tablette ; lien « Voir le planning de l'équipe » pour les comptes « Espace salarié ». `/moi` (vue « Mes shifts ») renvoie vers `/mon-planning` en gardant la date ; les vues Jour et Semaine de l'équipe restent.
- **Absences** (`/mon-planning/absences`) : solde de congés, demande d'acompte, demande d'absence et suivi des demandes (annulation).
- **Documents** : documents à signer en tête (pastille rouge sur l'onglet, signature dans `/mon-planning/documents/signer/[id]`), attestation employeur et certificat de travail à générer.
- **Moi** (`/mon-planning/moi`) : contrat, identité, coordonnées modifiables, visite médicale, mot de passe, lien « Mes autres outils » (accueil, HACCP ou pointage selon les droits). `/moi/profil` renvoie vers `/mon-planning/moi`.
- La case d'accès « Mon planning » s'appelle « Mon espace ». Pas de migration.

## [0.275.0] — 08/12/2026 — Affichage : formats Instagram, Facebook et Google ; polices au choix

### Ajouté (Jonas, 08/12/2026 : « dans affichage Format mettre ceux de Instagram, Facebook et actualité Google dans la liste » ; « avoir plusieurs polices d'écriture à choisir et changer en temps réel pour voir le style »)
- **Formats des réseaux** dans la liste Format (éditeur et création) : Instagram publication carrée (1080 × 1080 px) et portrait (1080 × 1350 px), story Instagram et Facebook (1080 × 1920 px), Facebook publication (1200 × 630 px) et couverture d'événement (1920 × 1005 px), Google actualité de la fiche (1200 × 900 px), d'après les guides publics des tailles consultés le 08/12/2026. Enregistrés comme taille libre en pixels (`SOCIAL_FORMATS`), image PNG au pixel près ; la phrase comprend « instagram en carré », « facebook », « couverture d'événement facebook », « actualité Google ».
- **Polices au choix** : 10 polices gratuites en plus de Moderne et Classique (Élégante Cormorant, Géométrique Montserrat, Condensée Oswald, Affiche Bebas Neue, Impact Anton, Chic Abril Fatface, Rétro Lobster, Manuscrite Dancing Script, Décontractée Pacifico, Ardoise Amatic SC), licence SIL OFL 1.1 (`public/fonts/affichage/`, LICENCES.txt). Boutons écrits dans leur police ; l'aperçu change dès le clic. **Police du titre** à part (`style.fontTitre`, « Comme les textes » par défaut). La phrase comprend « police manuscrite », « écriture ardoise »…
- Mise en page identique à l'aperçu et au PDF : chasses des caractères tirées des fichiers (`src/lib/affichage/fonts.ts`), polices intégrées au PDF en sous-ensemble (`@pdf-lib/fontkit`, crénage et ligatures coupés), chargées par le navigateur pour l'aperçu et l'image PNG. Aucune migration.

## [0.274.0] — 08/12/2026 — Marketing › Ma carte : la carte du restaurant déposée en PDF, modifiée dans ALTAIR

### Ajouté (Jonas, 08/12/2026 : « il mettront leur carte de base en PDF, les établissements, et ensuite ils auront accès à la modification directement sur ALTAIR » ; demande du matin : « garder le format de base, modifier les textes et les prix, des versions hiver/été »)
- **Ma carte** (`/ma-carte`, pack Marketing) : dépôt du PDF de la carte par établissement (8 pages, 4,5 Mo au plus). Lecture page par page (`src/lib/carte/pdf-read.ts`, pdf.js via unpdf, rendu @napi-rs/canvas) : image de chaque page (fond verrouillé) et chaque texte avec sa position, sa taille, sa police (avec ou sans empattement, gras, italique, d'après le nom de la police) et ses couleurs (texte et fond lus sur le rendu). Les morceaux d'une même ligne sont regroupés ; colonnes de prix calées à droite et titres centrés reconnus ; place libre de chaque texte jusqu'au voisin de la ligne ou la marge.
- **Éditeur** : clic sur un texte de la carte pour le changer à sa place (Entrée / Échap) ; le texte modifié reprend la même taille et la même couleur sur une pastille de la couleur du fond, avec la police standard la plus proche, réduit (jusqu'à 60 %) seulement s'il dépasse la place libre. Liste « Textes modifiés » avec retour au texte d'origine. Nom et saison de la carte.
- **Changer tous les prix** : hausse ou baisse en % (au dixième), arrondie au-dessus au centime, aux 10 ou aux 50 centimes, au même format (virgule, « € »), calculée en centimes entiers (`bumpPrice`).
- **Versions** : « Créer une version » (été, hiver, printemps, automne ou copie) sur le même PDF d'origine, onglets pour passer d'une version à l'autre, suppression (archivage).
- **PDF à imprimer** (`/ma-carte/[id]/pdf`) : le PDF d'origine (vectoriel, polices et images intactes) avec seulement les textes modifiés réécrits par-dessus (`src/lib/carte/pdf-write.ts`).
- Un PDF scanné ou photographié (sans texte) est refusé avec une explication (lecture des cartes scannées prévue plus tard).
- Tables `menu_card_sources` (PDF d'origine, pages, textes lus), `menu_card_pages` (image des pages) et `menu_cards` (versions : textes modifiés, saison) avec isolation par organisation ; service `src/lib/services/menu-cards.ts` (droits `marketing.view` / `marketing.manage`, établissement vérifié, audit). Migration `0169_ma_carte`.

## [0.273.0] — 08/12/2026 — Coupure dans les shifts prédéfinis, couleur gardée en ajoutant un repas

### Ajouté (Jonas, 08/12/2026 : « Nouveau shift prédéfini : coupure mettre heure commencer fin et reprise et fin »)
- **Shift prédéfini avec coupure** (Planning › Horaires types) : bloc « Coupure (facultatif) » avec reprise et fin ; affiché « 10:00–14:30 / 18:30–23:00 » avec le total des deux services. Glissé ou choisi sur le planning, il pose deux shifts le même jour, créés ensemble ou pas du tout (`createSplitShift`) ; pause et repas restent sur le premier service. Colonnes `resume_start`, `resume_end` (migration `0168_trames_signature_coupure`).
- **Nouveau shift** (volet « + ») : bouton « Ajouter une coupure » (reprise, fin), rempli par l'horaire type choisi.

### Corrigé (Jonas, 08/12/2026 : « quand j'ajoute un repas pas modifier la couleur du shift »)
- La fenêtre d'un shift sur la grille (repas, horaires) remettait la couleur de l'équipe et effaçait la note : couleur et note non transmises sont désormais gardées.

## [0.272.0] — 08/12/2026 — Signature du planning par semaine ou par mois, signature gardée

### Ajouté (Jonas, 08/12/2026 : « je pourrais envoyer à signer la semaine le lundi d'après […] ils recevront un e-mail pour signer directement la semaine et l'option aussi par mois […] en une seule fois » ; « il signe qu'une fois on garde leur signature et à chaque signature il y aura juste le bouton cliqué » ; « dans les documents signés en bas de la signature mettre la date et heure automatique » ; maquette validée par carte)
- **Envoyer à signer** (`/planning/signatures`, bouton « ✍️ Envoyer à signer » du planning) : période « Une semaine » (lundi → dimanche) ou « Un mois » (1er → fin du mois), liste des salariés qui ont travaillé avec leur état (nouveau, à signer · envoyé, à re-signer, déjà signé, pas d'e-mail) ; chaque salarié coché reçoit une notification et un e-mail avec le lien direct (`planning_signature_requests`, `sendForSignature`). Renvoyer = relancer.
- **Mon planning › Signer mes horaires** (`/mon-planning/signer`) : horaires jour par jour et total de la période ; première signature tracée au doigt puis gardée (`employee_signatures`) ; ensuite un seul bouton « Je signe mes horaires » appose la même signature.
- **Preuve** : chaque signature garde le compte, la date et l'heure, l'adresse IP, l'appareil et l'empreinte des horaires signés ; journal visible sur la fiche salarié (onglet Documents › Signatures de planning) et dans l'export RGPD du salarié.
- **Documents signés** : « Signé le jj/mm/aaaa à hh:mm:ss (heure de Paris) » sous chaque signature (employeur et salarié).

### Modifié
- `planning_signatures` : colonnes `period` (semaine | mois), `period_end`, `ip`, `user_agent` ; une semaine est couverte par sa signature ou par celle du mois (des deux mois) qui la contient ; un changement d'horaires repasse en « À re-signer ». Migration `0168_trames_signature_coupure` (signatures v0.268 reprises comme semaines, dernière signature tracée gardée).
- Le planning montre par salarié : ✓ Signé, ✓ Signé (mois), ⏳ Envoyé · à signer, ⚠ À re-signer ou Pas encore envoyé, et une alerte « N salariés n'ont pas encore signé… Relancer ».
- La signature de la semaine en cours depuis « Mon planning » sans envoi (v0.268) est remplacée par l'envoi du responsable.

## [0.271.0] — 08/12/2026 — Contrats CDI remplis depuis les trames de l'avocat

### Ajouté (Jonas, 08/12/2026 : « les trames de contrats CDI pour l'ensemble des 21 postes du groupe (hors cadres) basées sur 42 heures, adaptables à 35 ou 39 heures […] les informations en rouge sont à compléter pour chaque embauche »)
- **Administration ALTAIR › Contrats** (`/plateforme/contrats`, super-administrateur et pôle RH & Planning) : dépôt du zip de l'avocat ou de fichiers .docx ; chaque trame est reconnue par le poste écrit à l'article 2, reliée à la liste des 21 postes (« Chef hôtesse » → « Responsable hôtesse ») et refusée si une zone rouge est inconnue. Les 21 trames de l'avocat sont **intégrées** à ALTAIR (dossier `trames/cdi`, copié dans l'image ; Jonas, 08/12 : « pose directement les trames, pas besoin d'être privées ») ; une trame déposée (table de plateforme `platform_contract_trames`, migration `0168_trames_signature_coupure`) remplace celle du poste (ADR-237).
- **Contrat CDI** (fiche salarié › Documents) : pour un poste de la liste à 35, 39 ou 42 h, ALTAIR remplit la trame (`src/lib/team/contract-trames.ts`) : société, enseigne, adresse, RCS/SIREN, représentant et sa civilité, URSSAF et numéro de cotisant, salarié (nom, adresse, naissance, nationalité, NIR), date d'entrée, poste, niveau-échelon, salaire brut mensuel ; 42 h → 39 h (169 h) ou 35 h (151,67 h, sans la clause d'heures supplémentaires incluses) ; nom de l'ancien logiciel de planning → « ALTAIR » ; « JBG » → enseigne de l'établissement ; signatures en deux colonnes avec la signature de l'employeur. PDF pour la signature électronique et bouton « Word (.docx) » avec la trame d'origine remplie, zones repassées en noir.
- Une information absente bloque la génération et est listée (« 0 faute ») ; sans trame (ou hors 35/39/42 h), le modèle ALTAIR reste utilisé.

### Modifié
- Chef de rang : Niveau II, Échelon 1 (comme la trame ; choix du porteur du 08/12).
## [0.270.0] — 08/12/2026 — Affichage : fonds d'affiche partagés par ALTAIR, textes déplaçables

### Ajouté (Jonas, 08/12/2026 : « je vais créer des photos d'affiche sur l'administrateur Altaïr pour que tout le monde les utilise comme fond et eux rajouteront leurs textes où ils le souhaitent […] choisir pour quel restaurant ou pour tout le monde […] gastronomiques, fast-food, brasseries » ; « plusieurs fonds, par exemple pour la Saint-Valentin il y aura 10 modèles »)
- **Admin ALTAIR › Fonds d'affiche** (`/plateforme/affichage`, super-administrateur) : dépôt de plusieurs images d'un coup par événement (ou « tous les événements »), destinataires « tous les restaurants », « certains types de restaurant » ou « certains restaurants » (recherche), modification et retrait. Vignette 480 px calculée au dépôt ; images au-delà de 4,8 Mo réduites dans le navigateur (5 000 px). Table de la plateforme `poster_backgrounds` (`src/lib/services/poster-backgrounds.ts`), journal d'audit.
- **Type de restaurant** par établissement (`establishments.restaurant_style` : gastronomique, bistronomique, brasserie, bistrot, café-bar, pizzeria, fast-food, salon de thé, autre), réglé sur la fiche client d'Admin ALTAIR.
- **Éditeur d'affiche** : choix du fond parmi ceux destinés à l'établissement pour l'événement de l'affiche, voile de couleur réglable (0 à 80 %) pour lire les textes, et **textes déplaçables** en les faisant glisser sur l'aperçu (photo comprise), toujours gardés dans l'affiche ; « Replacer les textes ». Le PDF imprimeur et l'image PNG reprennent le fond.
- Un fond retiré par l'admin n'est plus proposé ; les affiches déjà faites le gardent.
- Migration `0167_fonds_affiche`.

## [0.269.0] — 08/12/2026 — Affichage : décrire l'affiche en une phrase, taille libre, texte justifié

### Ajouté (Jonas, 08/12/2026 : « possible de mettre mes textes justement, et la taille choisie en pixel ou en centimètres pour les largeurs et longueur et surtout possible de mettre un prompt et que ça génère par rapport à mon prompt et que je peux modifier en instantané mon prompt »)
- **Phrase de description** (`src/lib/affichage/prompt.ts`) : `readPrompt` lit la phrase par règles, sans IA payante ni envoi (modèle, équipes « X contre Y », date « demain / dans 2 jours / samedi / 12 décembre », heure et plage « de 18 h à 20 h », récurrence, période « du … au … », prix en offre ou en lignes « Nom | prix », textes « titre : … », couleurs « fond / texte / accent », police, alignement, photo, format A2-A6, 40 × 60, 50 × 70, taille « 30 x 80 cm » ou « 1080 x 1350 px », Instagram et story). `applyPrompt` l'applique sur l'affiche de départ : l'aperçu change à chaque frappe, les retouches faites à la main restent, le bas de l'affiche et les tailles réglées sont gardés. Ce qui est compris s'affiche en étiquettes. Pas de dessin d'image (la photo vient de la médiathèque).
- **Créer une affiche depuis une phrase** sur `/affichage` (le modèle est déduit de la phrase).
- **Taille libre** : format « libre » avec largeur × hauteur en cm, mm ou pixels (pixels comptés à 300 points par pouce pour le PDF, image PNG au pixel près), changement d'unité sans changer la taille, bornes 2 cm à 2 m. PDF, fond perdu, traits de coupe et planche A4 suivent la taille libre.
- **Alignement** : à droite et justifié en plus de centré et à gauche (justifié : lignes pleines étirées d'un bord à l'autre, dernière ligne d'un paragraphe à gauche ; pastille d'offre, colonne de prix et photo suivent l'alignement).
- Colonnes `marketing_posters.custom_size` et `prompt`, format `libre` autorisé (contrôle : taille libre obligatoire) ; migration `0166_affichage_taille_libre`.

## [0.268.0] — 08/12/2026 — Acomptes, saisies sur salaire, repas dans l'export, signature hebdomadaire du planning

### Ajouté (Jonas, 08/12/2026 : « dans export ajouter acompte, et un autre saisie sur salaire, rajouter aussi avantage en nature à la journée et une case pour le nombre par mois » ; « demande d'acompte peut être faite par le salarié » ; « signature chaque semaine pour signer leurs plannings, alerte si non signé » ; « dans le planning rajouter en dessous des jours et dates notes ou événements » ; « avoir un émoticône dans le shift pour avantage en nature » ; maquette validée par carte)
- **Acomptes et saisies sur salaire** (`payroll_deductions`, migration `0165_acomptes_signatures`, `src/lib/services/payroll-deductions.ts`) : demande d'acompte par le salarié (onglet « Acompte » de « Mon planning »), notification à la direction, acceptation ou refus (`decideAdvance`) ; acompte versé ou saisie sur salaire (créancier, période) saisis par la direction dans Préparation de la paie (bloc `#acomptes`). Droit `team.sensitive`, audit de chaque écriture, cumuls en centimes entiers.
- **Export du mois** (PDF et Excel) : point orange (PDF) ou 🍽 (Excel) les jours avec repas pris sur place, colonnes « Repas AN » (nombre du mois), « Acompte » et « Saisie sur salaire » (direction et comptable seulement), règles de paie correspondantes en dernière page.
- **Planning** : 🍽️ sur un shift avec repas (`shifts.meals`), nombre de repas réglable dans la fenêtre du shift ; ligne « Notes et événements » de retour sous les dates (les notes déjà saisies réapparaissent).
- **Signature du planning** (`planning_signatures`, `src/lib/services/planning-signatures.ts`) : le salarié signe au doigt sa semaine publiée dans « Mon planning » ; une empreinte des horaires fait repasser la signature en « À signer à nouveau » si le planning change. Le planning montre « ✓ Signé » ou « ⚠ Non signé » par salarié et le total des plannings non signés d'une semaine commencée.

## [0.267.0] — 08/12/2026 — Une connexion par application sur le même téléphone

### Corrigé (Jonas, 08/12/2026 : « /mon-planning ça se connecte sur HACCP […] la possibilité de se connecter ou déconnecter sur chaque app »)
- **Appareil appairé et autres applications** : `currentSession` ne renvoie la session de l'appareil que sur les pages de son module ; ailleurs, le compte connecté prend le relais. Sans compte, une page d'une autre application de module (`moduleAppForPath`) mène à `/login?suite=<page>` au lieu de `/tablette` ; les autres pages et les pages du module de l'appareil (`tabletOwnsPath`) gardent le retour à `/tablette`.
- **Connexion sur un appareil appairé** : n'est plus refusée (« tablette verrouillée ») ; la page de connexion ne renvoie plus vers `/tablette`.
- **Déconnexion** depuis une application de module : retour à `/login?suite=<page de départ de l'application>`.

## [0.266.0] — 08/12/2026 — Marketing : Affichage, affiches à imprimer

### Ajouté (Jonas, 08/12/2026 : « Affichage : toutes les affichages du restaurant comme les petit déjeuner, tea times, happy hour, Soirée match, soirée karaoké, brunch, formule du jour, menu du jour, plat du jour, st valentin […] modifier ce que je veux sur l'image et le générer pour imprimer et l'ajout d'option repère et fond perdu […] j'ai un match dans 2 jours que je crée mon affiche automatiquement avec mes texte avec mes tailles et cela ajusté au taille près à imprimer » ; plan validé par carte « Affichage + Ma carte »)
- **Module Marketing en offre à part** (`PACK_CODES` + `marketing`, `src/lib/modules/packs.ts`) : coché dans « Modules de votre compte » ou à l'inscription ; rôle par module « Marketing » (lecture / modification) à l'invitation. Les anciens écrans marketing (campagnes, Studio, Réseaux sociaux, Réputation, Référencement) restent masqués et reviendront lot par lot (Ma carte, Google, Instagram).
- **Affichage** (`/affichage`) : 13 modèles (`src/lib/affichage/rules.ts`), création depuis un événement daté (« Jeudi 10 décembre · 21 h » posé sur l'affiche, bas repris de la charte du Studio), textes, couleurs (ou couleurs de la charte), police, alignement, taille de chaque texte (50 à 160 %), photo de la médiathèque ou envoyée depuis l'éditeur (en cadre ou en fond), repères « [à remplacer] » signalés, alerte sous 150 points par pouce.
- **Mise en page unique** (`layoutPoster`) : millimètres, polices standard du PDF mesurées avec les mêmes métriques à l'écran et au PDF (`@pdf-lib/standard-fonts`), textes ajustés par dichotomie, prix alignés en colonne avec pointillés (« Nom | prix »).
- **PDF imprimeur** (`src/lib/affichage/pdf.ts`, `/affichage/[id]/pdf`) : A6, A5, A4, A3, A2, 40 × 60, 50 × 70 cm, portrait ou paysage, fond perdu 0/3/5 mm, traits de coupe, TrimBox et BleedBox ; planche A4 à découper (4 × A6, 2 × A5) ; WebP converti en JPEG ; image PNG à 150 points par pouce. Rien n'est envoyé.
- Table `marketing_posters` (migration `0164_affichage_marketing`, RLS).
## [0.264.0] — 08/12/2026 — Postes HCR verrouillés, règles de paie par absence, bande d'heures jour par jour

### Ajouté (Jonas, 08/12/2026 : liste des postes avec pôle, statut et niveau-échelon ; « que tout se pré-remplisse et impossible à changer quand je crée un contrat pour avoir 0 faute »)
- **Poste en liste déroulante** (`PositionSelect`, `src/app/(app)/equipe/contract-fields.tsx`) à la création d'un salarié, d'un contrat, d'un avenant et à la rectification : 21 postes groupés par pôle (`HCR_POSITIONS`, `src/lib/team/hr.ts`), sans les postes cadres barrés par le porteur. Le poste choisi affiche pôle, statut et niveau-échelon en lecture seule et propose le taux minimum (SMIC ou minimum HCR) si le taux est vide.
- **Contrôle serveur** : `contractSchema` (`services/team.ts`) et `rectifySchema` (`services/employee-file.ts`) imposent la classification du poste de la liste, quoi qu'envoie le formulaire. Un poste hors liste déjà enregistré reste affiché (« poste actuel ») et garde sa saisie.

### Ajouté (Jonas, 08/12/2026 : « export comptable : rajouter toutes les règles AT, AM etc. dans l'export »)
- **Codes d'absence** : AM (arrêt maladie, anciennement MA), MP maladie professionnelle, TPT temps partiel thérapeutique, CSN congé supplémentaire de naissance (depuis le 01/07/2026), ADO adoption, CEM enfant malade, CPP présence parentale, CPAI proche aidant, MAP mise à pied, GR grève (`ABSENCE_KINDS`, `GRID_CODES`).
- **Règles de paie** (`src/lib/team/absence-rules.ts`) : une règle par code (carence, maintien de salaire, déclaration AT sous 48 h, CP acquis…), vérifiée le 08/12/2026 sur service-public.gouv.fr et code.travail.gouv.fr. Dernière page du PDF « Règles de paie des absences du mois » (code, jours du mois, règle) et même bloc dans l'Excel. Repères, le gestionnaire de paie confirme.

### Modifié (Jonas, 08/12/2026 : « bande d'heures : plus précis sur les heures, une journée c'est 8 h »)
- **Bande d'heures** : détail jour par jour de chaque semaine (heures à la minute, code d'absence), solde converti en journées de 8 h (« soit 1 j 1h »), jours de RB à poser calculés sur 8 h par journée (`HOUR_BANK_DAY_MINUTES`, `asBankDays`, `HourBankWeek.days`). Le crédit d'une absence payée reste 1/5 de la base hebdomadaire du contrat.

### Retiré (Jonas, 08/12/2026 : « enlever en bas note »)
- **Notes internes** : bloc retiré de la fiche salarié et champ retiré du formulaire ; une note existante est conservée en base.

## [0.263.0] — 08/12/2026 — HACCP : contrôle à réception sur l'accueil, photo au nettoyage, accès contrôleur

### Ajouté (Jonas, 08/12/2026 : « Dans partie nettoyage : mettre la possibilité facultative photo » ; « mettre contrôle à réception aussi en gros sur l'accueil comme les cases température, plan de nettoyage » ; question sur le contrôleur d'hygiène)
- **Tuile « Contrôle à réception »** sur l'accueil HACCP (ordinateur, tablette, téléphone), au même format que Températures et Plan de nettoyage. Le suivi jour par jour (`haccp-daily.ts`, module `receptions`) compte les contrôles faits et, comme objectif, les livraisons attendues ce jour-là d'après les bons de commande Achats (envoyés ou confirmés à la date prévue, reçus à la date de réception). Sans commande attendue : pas d'objectif, seul le nombre de contrôles s'affiche. Les petits liens « Contrôler une livraison » / « Réception » de l'accueil sont retirés (doublon).
- **Photo facultative au nettoyage** : sur chaque poste coché, un bouton « Photo (facultatif) » (appareil photo du téléphone ou de la tablette), photo réduite avant l'envoi. Table `cleaning_record_photos` (une photo par enregistrement, 5 Mo, JPEG/PNG/WebP reconnus par leur signature, ajout seul), servie par `/haccp/nettoyage/photo/[id]` ; lien « photo » dans l'historique et mention dans le dossier HACCP PDF.
- **Accès contrôleur HACCP** (`/haccp/controleur`, droit `haccp.manage`, rubrique « Suivi et dossier ») : période des relevés, durée (1 h, 4 h, 24 h, 3 jours), destinataire facultatif ; lien et QR code montrés une seule fois. Le contrôleur, sans compte, voit sur `/controle` la synthèse HACCP de la période (enregistrements, non-conformités, actions correctives) et télécharge le dossier HACCP scellé (POST `/controle/haccp`). Rien d'autre : ni planning, ni paie, ni fiche salarié, ni photo ou signature du personnel. Chaque consultation est tracée ; l'accès se coupe à tout moment. Même table que le lien Conformité (`inspection_shares.scope = 'haccp'`, `period_from`, `period_to`) : un lien HACCP n'ouvre jamais le dossier Conformité, et inversement (`haccp-inspector-share.ts`).
- Migration `0163_haccp_controleur_photos_nettoyage`.

### Vérifié
- Relevés infalsifiables : heure du serveur et auteur sur chaque enregistrement, annulation seulement (avec motif, reste visible), aucune suppression (déclencheurs), action corrective obligatoire sur tout écart (températures, réceptions, huiles, températures produit ; commentaire obligatoire sur un « Non » de liste de contrôle). Rien à changer.

## [0.262.0] — 08/12/2026 — Masquer une référence fournisseur restaurant par restaurant

### Ajouté (Jonas, 08/12/2026 : « Référence fournisseur quand je masque je souhaite mettre pour quel restaurant et sélectionner ceux à qui c'est masqué et ceux à qui c'est pas masqué »)
- **Mercuriales › Références fournisseurs** : pour un prix venu de la Base Achats, « Masquer… » ouvre la liste des restaurants abonnés à Achats, chacun « Masqué » ou « Visible » (cases à cocher, « Tous » / « Aucun »), puis « Enregistrer ». Le bouton indique ensuite « Masqué pour n/N ». Le prix reste dans la mercuriale du restaurant (« Masqué dans Commandes ») ; seul Commander ne le propose plus.
- Le choix est gardé dans la base (`platform_offer_hidden`, migration `0162_offres_masquees_restaurants`) : un restaurant qui reçoit le prix plus tard (nouvel abonné, prix rendu après une restriction) le reçoit déjà masqué s'il est coché. Mise à jour d'un prix de la base : l'état masqué de chaque restaurant ne change pas.
- Réservé à l'administration ALTAIR (super-administrateur ou responsable des achats, `setOfferHiddenRestaurants`), audit dans le journal de chaque restaurant et dans celui de la plateforme. Un prix propre au compte (non relié à la base) garde le simple « Masquer / Afficher ».

## [0.261.0] — 07/12/2026 — Réception produit par produit, écarts envoyés dans la demande d'avoir

### Ajouté (Jonas, 07/12/2026 : « en cliquant sur chaque produit livré reçu […] petit pop-up au centre […] quantité commandée à côté reçue […] + ou − […] prix commandé et à côté prix reçu […] commentaire facultatif […] enregistrer » ; « si moins ou pas bon mettre en rouge » ; maquette validée par carte)
- **Fenêtre de réception** : chaque produit de la réception s'ouvre dans une fenêtre au centre (`data-reception-modal`) : quantité commandée et reçue (préremplie, boutons − et +), prix commandé et prix reçu, température, commentaire facultatif, DLC et lot repliés, « Enregistrer ». Quantité en moins ou prix différent : en rouge avec ⚠ et l'écart chiffré (« 1 kg en moins », « 4,18 € de plus par kg »). La ligne passe « Conforme » ou « Écart ».
- **Écarts dans la demande d'avoir** : à la validation de la réception, les écarts partent dans la demande d'avoir créée automatiquement (v0.250), avec le commentaire saisi sur chaque ligne (`credit-auto.ts`) ; elle se valide et s'envoie en un clic comme avant, jamais d'e-mail automatique.

## [0.260.0] — 07/12/2026 — Commander : seulement les jours où le fournisseur peut livrer

### Ajouté (Jonas, 07/12/2026 : « bien mettre en évidence A pour B […] quand je sélectionne le jour, j'ai bien ce jour-là c'est sûr je reçois la commande, et impossible si je clique sur un jour où ce n'est pas possible »)
- **Panier** : pour chaque fournisseur, « Commande lun. pour mar. · jeu. pour ven. · avant 21 h » calculé depuis ses jours de livraison, son délai et son heure limite (`orderForDeliveryLabel`).
- **Date de livraison** : un calendrier des 14 prochains jours remplace le champ date ; seuls les jours réellement livrables si l'on commande maintenant (jour de livraison, délai, heure limite passée ou non) sont cliquables, les autres sont barrés et désactivés (`deliveryCalendar`, `isDeliverable` dans `src/lib/purchasing/order-day.ts`).
- **Contrôle à l'enregistrement** : une date impossible est refusée par le serveur avec la première livraison possible (« Primeur ne peut pas livrer le dimanche 6 décembre : première livraison possible le lundi 7 décembre »). Fournisseur sans jours, délai ni heure limite renseignés : toute date à partir de demain.

## [0.259.0] — 07/12/2026 — Base Achats : détail de chaque prix, restaurants autorisés, familles sans doublon

### Ajouté (Jonas, 07/12/2026 : « la possibilité de modifier chaque produit de la mercuriale du fournisseur avec des détails : prix HT, contenance, poids, unité […] et la possibilité de choisir quels restaurants peuvent utiliser tel et tel produit chez le fournisseur »)
- **Admin ALTAIR › Base Achats** : chaque prix d'un fournisseur se modifie en détail (« Modifier ») : prix HT, conditionnement (Colis, Carton, Pack de 6, 12, 24, Pièce, Kg, Bouteille, Litre, Fût, Botte, Paquet), contenu, poids ou volume d'une unité avec son unité (L, cl, kg, g), référence et libellé fournisseur. Depuis « Fournisseurs et prix » comme depuis la fiche d'un produit (« Prix chez les fournisseurs »). « Pack de 6 » sans contenu saisi = 6 unités. Colonnes `platform_catalog_offers.net_quantity` / `net_unit` (migration `0161_offres_reservees`).
- **Restaurants autorisés, prix par prix** : « Restaurants : tous » ou « Seulement ceux cochés » (comptes abonnés Achats). Un restaurant coché reçoit aussitôt le prix (et le fournisseur, le produit s'il ne les a pas) ; un restaurant décoché le perd. Les nouveaux abonnés et l'attribution des fournisseurs par compte respectent ce choix (`platform_offer_assignments`, `platform_catalog_offers.restricted`).

### Ajouté (Jonas, 07/12/2026 : « mettre un menu avec les familles déjà proposées pour éviter d'en ajouter d'autres avec des fautes d'orthographe ou doublons »)
- **Familles** : un menu des familles existantes à la création et à la modification d'un produit (Base Achats, fiche produit du restaurant) et d'un fournisseur de la base ; « Nouvelle famille… » reste possible, mais une saisie qui ressemble à une famille existante (majuscules, accents, pluriel, une ou deux lettres de différence) est ramenée à celle-ci (`src/lib/purchasing/families.ts`).

## [0.258.0] — 07/12/2026 — Zoom impossible sur téléphone et tablette

### Modifié (demande de Jonas du 07/12/2026 : « sur toutes les applications mobiles et tablettes, impossible à zoomer »)
- **Viewport** (`src/app/layout.tsx`) : `maximum-scale=1, user-scalable=no` (bloque aussi l'agrandissement automatique de Safari quand on touche un champ).
- **Double-tap** : `html { touch-action: manipulation; }` (globals.css).
- **Pincement sur Safari iPhone et iPad** (qui ignore `user-scalable`) : `NoZoom` (`src/components/shell/no-zoom.tsx`, dans la mise en page racine) annule les gestes `gesture*` et les `touchmove` à deux doigts ; un seul doigt (défilement, signature, glisser-déposer) n'est pas touché.

## [0.257.0] — 07/12/2026 — Commander sur téléphone : panier visible, pages de 50, photos sur la tablette

### Corrigé (Jonas, 07/12/2026, capture iPhone : « Voir mon panier […] il est derrière » ; « j'ai l'impression ça bug et long »)
- **« Voir mon panier » au-dessus de la barre du bas** : sur iPhone, la zone du geste (safe area) était comptée deux fois par la barre flottante du module Achats, qui recouvrait le panier. La barre fait maintenant 4,5 rem fixes et, quand elle est affichée, `--tabbar-h` vaut son bord haut (`:root:has([data-module-tabbar])`, `globals.css`) : le panier et les barres d'action collées en bas (réception, inventaire) passent au-dessus. Vérifié au navigateur (iPhone 13 simulé, sans zone de geste) ; la zone du geste d'un vrai iPhone reste à confirmer sur l'appareil.
- **Photos « ? » sur la tablette Achats** : une tablette appairée n'avait pas le droit d'ouvrir `/produits/photo/…` ni `/media/…` (photos des produits), d'où des images cassées. Ajoutés aux pages de la tablette Achats (`tablets.ts`, test).

### Ajouté (Jonas, 07/12/2026 : « mettre sur chaque catégorie des pages […] 50 produits suffit par page avec des boutons avant et arrière et au milieu le numéro de la page » ; « dans Mercuriales aussi […] par page de 50 »)
- **Commander par pages de 50** : la catégorie choisie (ou Tous) se lit page par page, « Précédent · n / N · Suivant », retour en haut de la liste ; la page revient à 1 quand on change de catégorie, de recherche, de fournisseur ou de favoris.
- **Onglet Commandes lent ou qui « ne marche pas »** (Jonas, 07/12 : « quand je clique sur Commandes ça fonctionne pas […] très long à afficher ») : la barre « Voir mon panier » recouvrait le haut de la barre du bas, un appui sur Commandes ouvrait donc le panier (corrigé ci-dessus). Les prix de tous les fournisseurs se chargent en une requête au lieu d'une par fournisseur (`offerPricesForSuppliers`, 47 requêtes chez le pilote), et la page n'envoie au téléphone que les champs affichés (`ShopItem`) : environ un tiers de données en moins.
- **Commander plus rapide** : 50 lignes dessinées au lieu de 906 ; recherche qui ne bloque plus la frappe (`useDeferredValue`) ; liste filtrée et compteurs recalculés seulement quand un filtre change, plus à chaque « + ».
- **Mercuriales** : catégories (familles des produits, avec leur image, « Autres » pour les produits sans famille) dans Produits et dans Références fournisseurs, et pages de 50 lignes (paramètres `famille` et `page`, gardés avec le fournisseur et la recherche).

## [0.256.0] — 07/12/2026 — Un e-mail par accès salarié avec l'application à installer

### Ajouté (Jonas, 07/12/2026 : « quand j'ajoute un Accès salarié sur sa fiche quil recois un email pour chaque accés pour quil telecharge a chaque fois l'application pour tel et tel module » ; « a cote de chaque module mettre le lien aussi au lieu du descriptif »)
- **Un e-mail par accès ajouté** (`kind: app_install`, boîte d'envoi de l'organisation) à l'ouverture de l'accès (`grantEmployeeAccess`, aussi en lot) et à la modification des cases (`setEmployeeAccessParts`) : lien de l'application du module (Mon planning → `/mon-planning`, Espace salarié → `/moi`, HACCP → `/haccp`, RH et planning → `/planning` et `/pointeuse`, icônes par module de la v0.224), marche à suivre iPhone et Android, et comment se connecter (mot de passe à choisir avec l'invitation, donné par le responsable, ou habituel). Un accès déjà ouvert ou retiré n'envoie rien. Règles `src/lib/team/app-install.ts` ; nombre d'e-mails inscrit à l'audit (`appMails`). Envoi immédiat après l'action.
- **Fiche salarié › Accès donnés** : le lien complet de l'application (adresse du site) remplace le descriptif à côté de chaque case.

## [0.255.0] — 07/12/2026 — Inventaire chiffré par groupe : liquide, solide alimentaire, solide non alimentaire

### Ajouté (Jonas, 07/12/2026 : « bien mettre les catégories par rapport aux fiches produit pour bien distinguer le chiffrage de l'inventaire complet, celui du liquide, celui solide alimentaire et solide non alimentaire »)
- **Chiffrage par groupe** (`src/lib/stock/inventory-groups.ts`) tiré de la catégorie de la fiche produit : Liquide (boissons), Solide alimentaire (denrées), Solide non alimentaire (produits ménagers, entretien, emballages, tout le reste). Inventaire validé : quatre totaux (complet + trois groupes) en tête, tableau rangé par groupe avec sous-total ; liste des inventaires : les trois montants sous le total.
- **Pendant le comptage** : filtres Tout / Liquide / Solide alimentaire / Solide non alimentaire et chiffrage estimé en direct au dernier prix connu (la valeur définitive reste calculée à la validation).
- **Fiche produit** : le champ Catégorie ne propose plus que Boissons (liquide), Alimentaire (solide), Produits ménagers et entretien (non alimentaire), Autre non alimentaire ; une ancienne catégorie reste proposée pour ne pas la perdre.
- **Import d'inventaire** : un produit d'entretien ou ménager (colonne catégorie ou libellé : liquide vaisselle, javel, sacs poubelle…) est créé en non alimentaire, plus en alimentaire.


## [0.254.0] — 07/12/2026 — Nouveautés par palier et par page

### Modifié (Jonas, 07/12/2026 : « /nouveautes pareille par page et 10 par page et regroupe par palier comme ça moins de page »)
- **Page Nouveautés** (`/nouveautes`, super-administrateur) : versions regroupées par palier de dix versions mineures (`groupReleasesByTier`, `src/lib/releases.ts`), un bloc repliable par palier (le plus récent ouvert), 10 paliers par page (`paginateReleaseTiers`, `?page=N`, page hors bornes ramenée entre 1 et la dernière).
- **Pagination « ← Précédent · 1 / 3 · Suivant → »** comme Commander : composant réutilisable `src/components/ui/pager.tsx`.
- Bloc « Vos idées devenues réalité » retiré du code (boîte à idées supprimée le 05/12, il était toujours vide).
## [0.253.0] — 07/12/2026 — Icônes des modules vraiment séparées

### Corrigé (signalé par Jonas le 07/12/2026 : « quand je veux scanner celui HACCP il me renvoie sur le site commande »)
- **Un appairage par module sur le même navigateur** : le témoin de tablette devient un témoin par module (`<témoin>_haccp`, `_achats`, `_pointeuse`, `tabletCookieName`), l'ancien témoin unique reste lu. `currentTablet` choisit l'appairage dont le module ouvre la page demandée (`tabletTokenOrder`, `tabletAllowedPath`). `/tablette?code=` affiche le formulaire même si l'appareil est déjà lié à un autre module ; après l'appairage, redirection directe vers l'accueil du module (`TABLET_HOME`). Le proxy reconnaît les nouveaux témoins pour la page d'accueil.
- **Manifeste du bon module** (`ManifestSync`, mises en page HACCP, Achats, Planning, Pointeuse) : sur téléphone et tablette hors application installée, une page de module atteinte par navigation interne se recharge une fois, pour que Safari et Chrome lisent son manifeste (sinon l'icône ajoutée était celle de la page précédente).

## [0.252.0] — 07/12/2026 — HACCP : prélèvements laboratoire

### Ajouté (Jonas, 07/12/2026 : « rajouter Prélèvement laboratoire, et pareil dates, transmettre un dossier du passage, et aussi le contrat comme les nuisibles »)
- **Prélèvements laboratoire** (`/haccp/laboratoire`, dans Registres et réglages, sur le modèle des Nuisibles) : registre des passages du laboratoire (date, technicien, prélèvements, résultat « En attente / Conforme / Non conforme » avec remarque, à noter plus tard quand les analyses reviennent), rapport ou dossier du passage joint (photo ou PDF, en notant le passage ou ensuite), contrat du laboratoire (prestataire, contact, dates, passages par an) avec le document du contrat. Prochain passage attendu calculé, retard et contrat échu signalés. Tables `lab_contracts`, `lab_visits`, `lab_documents` (migration `0160_prelevements_laboratoire`) : passage jamais effacé (annulation motivée, garde `altair_lab_visit_guard`), document retiré masqué et gardé. Composant de documents partagé avec les Nuisibles (`src/components/haccp/doc-strip.tsx`).
## [0.251.0] — 07/12/2026 — Rôles par module pour les membres invités

### Ajouté (Jonas, 07/12/2026 : « quand Inviter un membre […] mettre le ROLE ou plusieurs a une seule personne il aura vu et lecture et modification juste sur les modules concernés » ; maquette validée par carte)
- **Rôles par module** à l'invitation et dans « Modifier l'accès » (Administration › Membres) : une ligne par module du compte (packs HACCP, RH & Planning, Achats), niveau « Aucun », « Lecture seule » ou « Lecture et modification », plusieurs modules possibles. Catalogue `src/lib/auth/module-roles.ts` (lecture seule = droits `.view` seulement, vérifié par un test ; aucun droit de direction, tableau de bord, finances ou membres).
- **Pas de second système de droits** : nouveau rôle de base `module` (« Rôles par module », aucun droit propre, migration `0159_role_par_module` : valeur ajoutée à l'énumération `member_role`), les droits des modules choisis sont enregistrés dans `memberships.permissions_added` comme les accès personnalisés. Menu, onglets du téléphone, page d'arrivée et contrôles serveur suivent ces droits réels (navigation existante). Changer vers un rôle complet efface les droits de module ; l'inverse remplace les accès personnalisés.
- Liste des membres : pastilles de couleur « HACCP · lecture et modification », « Achats · lecture » ; e-mail d'invitation : modules et niveaux. Audit `member.invite` / `member.update` avec les droits donnés.
- Rôle complet (directeur, administrateur, comptable…) toujours disponible dans le volet replié « Ou donner un rôle complet ».

## [0.250.0] — 07/12/2026 — Réception automatique : avoir créé tout seul, écart de prix calculé, températures HACCP

### Ajouté (Jonas, 07/12/2026 : « crée automatiquement l'avoir et envoi automatique » ; choix « Créé seul, envoyé en 1 clic »)
- **Avoir automatique** : à la validation d'une réception qui garde un écart (produit manquant, prix du BL au-dessus du prix commandé), la demande d'avoir est créée toute seule (`credit-auto.ts`, règles `suggestionsFromOrder` déjà en place), avec la photo du bon de livraison jointe, et s'ouvre pour relecture. Jamais deux demandes pour la même commande ; un manquant livré plus tard (reliquat) n'en crée pas.
- **Envoyer au fournisseur** (un clic) : e-mail depuis la boîte d'envoi du restaurant (adresse de la fiche, sinon boîte « commandes »), BL joint (photo ou PDF), demande passée « Envoyée ». Sans boîte ou sans adresse : message clair, e-mail prérempli toujours possible.
- **Erreur de prix** (Jonas : « prix mercuriale, prix du BL et automatiquement le calcul de la différence ») : chaque ligne porte prix mercuriale, prix du BL et différence calculée par ALTAIR (`credit_request_lines.expected_unit_price_ht` / `delivered_unit_price_ht`, migration `0158_avoir_ecart_prix`), sur l'avoir automatique comme sur l'avoir créé à la main (prix mercuriale prérempli depuis la mercuriale du fournisseur), dans l'e-mail et le document imprimable.
- **Températures à la réception** : pour chaque produit frais ou surgelé (catégorie devinée par le nom et la famille, `reception-category.ts`), un champ température dans la réception de la commande ; les relevés partent au registre HACCP des contrôles à réception, rattachés à la commande (au-dessus du seuil : « acceptée avec réserves » et action corrective). Pas de température du camion (Jonas).
- Pièces jointes d'e-mail : images JPEG, PNG, WebP acceptées en plus du PDF.

## [0.249.0] — 07/12/2026 — HACCP : plusieurs photos, documents nuisibles, module allégé

### Ajouté (Jonas, 07/12/2026)
- **Traçabilité : plusieurs photos par étiquette** (« je peux envoyer plusieurs photos, modifier, ajouter autant que je veux ») : nouvelle table `trace_label_photos` (migration `0157_photos_documents_haccp`, photos d'origine recopiées). Saisie : appareil photo ou galerie (plusieurs à la fois, 8 par envoi, réduites dans le navigateur) ; sur chaque étiquette, « + Photo » ajoute, « × » retire (30 au plus). Une photo retirée est masquée, jamais effacée (qui, quand ; garde `altair_removal_only_guard`). Compléter une étiquette en rafale reprend toutes ses photos. Anciens liens `/haccp/tracabilite/photo/<étiquette>` : première photo.
- **Nuisibles : bon de passage et contrat** (« ajouter le bon du passage », « mettre mon contrat des nuisibles ») : table `pest_control_documents` (photo ou PDF, type lu dans le fichier, 5 Mo chacun, 20 par passage ou contrat). Bon joint en notant le passage ou ensuite sur le passage (droit d'enregistrer) ; contrat déposé dans « Contrat du prestataire » (droit de gérer). Retrait masqué, gardé en base. Envoi d'un fichier par requête (limite serveur 5 Mo).

### Retiré (Jonas, 07/12/2026 : « ça sert à rien », « à enlever »)
- **Actions correctives** (onglet, tuiles de l'accueil et de la tablette, bandeau, lien des paramètres et des températures, alerte), **Rappels de produits** et **Qualité des plats** (registres) : plus aucun lien. Pages et données gardées. La notification d'un relevé hors plage mène désormais à l'historique des températures.
- **T° du camion** au contrôle à réception : champ retiré ; les contrôles passés la gardent (affichée seulement si renseignée).
## [0.248.0] — 07/12/2026 — Pointeuse : la caméra n'est plus redemandée à chaque photo

### Corrigé (Jonas, 07/12/2026 : « à chaque fois ça redemande d'accepter l'allumage de la caméra pour la photo »)
- **Borne de pointage** : la caméra est ouverte une seule fois puis gardée en veille entre deux pointages (pistes désactivées, aucune image transmise), au lieu d'être rouverte et refermée à chaque photo, ce qui faisait redemander l'autorisation sur tablette (Safari sur iPad, application installée, navigateur réglé sur « Demander »). Elle est fermée en quittant la page et rouverte si l'appareil l'a coupée ; « Réessayer » la rouvre. Message d'aide si elle reste refusée : réglage « Autoriser » de Safari (iPad) ou de Chrome (Android).

## [0.247.0] — 07/12/2026 — Export PDF et Excel dans la préparation de la paie, fériés et dates importantes au planning

### Ajouté (Jonas, 07/12/2026)
- **Préparation de la paie** (« mettre l'export PDF ou Excel même format qu'on avait créé ») : boutons « Export PDF » et « Export Excel » du mois choisi, même tableau que l'export du mois pour la comptable ; le CSV détaillé reste. Excel (`src/lib/team/planning-month-xlsx.ts`, sans dépendance de tableur) : salariés groupés par poste, heures du contrat, une colonne par jour avec les mêmes couleurs et codes, trait marqué entre les semaines, Heures / Jours trav. / Bande d'heures / jours par type, ligne TOTAL, légende, colonnes figées, impression A4 paysage sur une largeur. Demi-journée : la case prend la couleur de l'absence avec « ½ ». `/planning/export-mois?format=xlsx`, bouton « Excel » aussi dans le menu « ⋯ » du planning. Totaux et légende partagés avec le PDF (`gridSummary`).
- **Planning, en-tête des jours** (« tous les jours fériés et vacances etc. en France et dates importantes jusqu'en 2030 ») : jour férié (rouge), vacances scolaires de la zone de l'établissement (déduite du code postal ; Paris = zone C), dates importantes pour un restaurant (Épiphanie, Chandeleur, Saint-Valentin, Mardi gras, fête des grands-mères, des mères, des pères, Pâques, Pentecôte, fête de la musique, Halloween, Beaujolais nouveau, réveillons, changements d'heure), calculées pour toute année (`notableDates`). Vacances 2027-2028 ajoutées (arrêté du 21/07/2026) ; 2028-2029 et après : pas encore publiées par le ministère, à ajouter dès leur parution (K-289).

### Retiré (Jonas, 07/12/2026 : « dans plannings : enlever Notes et événements »)
- Ligne « Notes et événements » de la grille du planning. Les notes déjà saisies restent en base (et sur l'application salarié si elles existent).

## [0.244.0] — 06/12/2026 — Températures négatives sur iPhone

### Corrigé (Jonas, 06/12/2026 : « je peut pas mettre la température en - »)
- **Clavier numérique de l'iPhone sans touche « − »** : le bouton de signe affichait l'état (« − » ou « + ») et se lisait comme une touche à presser, ce qui repassait le congélateur en positif (35 au lieu de −35, compté hors plage). Nouveau champ commun `src/components/haccp/temperature-input.tsx` : le signe s'écrit dans le champ (« −21,5 »), d'office pour un équipement dont la plage est négative, il reste quand on tape les chiffres, et le bouton s'appelle « ± » (surligné quand la valeur est négative). Avertissement si une valeur positive est saisie pour un froid négatif. Appliqué à la tournée des températures, au contrôle à réception (camion, produits) et aux températures produit (départ et fin, valeur envoyée par un champ caché au signe ASCII). Test e2e : le champ du congélateur affiche « − » puis « −19 ».

## [0.243.0] — 06/12/2026 — Modifier le planning des jours et mois passés

### Modifié (Jonas, 06/12/2026 : « La possibilité dans planning de modifier les jours et mois précédents » ; choix « Directement, comme les autres »)
- **Shifts validés modifiables directement** : sur la grille, un shift déjà validé se modifie (fenêtre du shift ou « Plus d'options »), se glisse vers un autre jour ou un autre salarié et se coche pour suppression, comme un shift planifié. Ses heures réelles sont remplacées par les nouveaux horaires et il reste validé (un « non venu » garde son statut ; passé « à pourvoir », il perd sa validation). Journal : `shift.update_validated` / `shift.delete_validated` avec l'avant/après ; suppression groupée : nombre de shifts validés supprimés. Remplace le blocage « annulez d'abord la validation » (ADR-233, révise FIN-005). La correction et l'annulation motivées restent disponibles.
- **Choisir une date** : un clic sur la semaine affichée ouvre un calendrier pour aller directement à n'importe quel jour, passé ou à venir (`WeekPicker`).
- Un mois clos reste verrouillé. Compteurs, bande d'heures, paie et export du mois se recalculent d'eux-mêmes (calcul à la volée).

## [0.242.0] — 06/12/2026 — Base Achats qui s'ouvre tout de suite, Achats de tous les établissements dans Admin

### Corrigé (Jonas, 06/12/2026 : « Base achat non disponible, quand je clique rien ne se passe »)
- **Admin ALTAIR › Base Achats** : avec ~900 produits, la page envoyait 12 Mo (un formulaire de modification par produit) et le clic semblait ne rien faire. Maintenant 20 produits par page (pages 1, 2, 3…, à la demande de Jonas) et une rangée de catégories (familles, avec leur nombre de produits) pour naviguer d'un clic, un seul formulaire « Modifier » ouvert à la fois ; vue Fournisseurs et prix : la fiche et les prix d'un seul fournisseur ouverts à la fois. Écran de chargement entre deux onglets de l'administration (`plateforme/loading.tsx`).

### Ajouté (Jonas, 06/12/2026 : « pour ADMIN rien ne sert d'avoir commandes […] avoir dans le module toutes les commandes de tous les établissements, avoirs, fiches techniques, inventaires »)
- **Admin ALTAIR › Commandes, Avoirs, Fiches techniques** (nouveaux onglets, à côté d'Inventaires) : toutes les commandes (détail ligne par ligne, quantités reçues), demandes d'avoir et fiches techniques (ingrédients, étapes) de tous les établissements inscrits, EN LECTURE SEULE, filtre par client ou par établissement, et par état. Inventaires : même filtre par établissement. Service `platform-supervision.ts` (accès relu en base : super-administrateur, ou pôle Achats pour les clients Achats hors test et démonstration ; `withoutTenant`).
- **Menu Achats du compte ALTAIR** (super-administrateur ou responsable des achats, société de test) : Établissements (Commandes, Demandes d'avoir, Fiches techniques, Inventaires) puis Centrale d'achat (Base Achats, Mercuriales, Fournisseurs, Meilleur prix). Plus de Commander, Réceptions ni Tablettes pour l'administration (`platformPurchasingEntries`). Les comptes de démonstration (restaurants avec droits de centrale pour les tests) gardent le menu complet.

## [0.241.0] — 06/12/2026 — Bande d'heures (lissage annuel)

### Ajouté (demande de Jonas du 06/12/2026, maquette validée)
- **Réglage par établissement** `establishments.hour_bank` (migration `0156_bande_heures`), page `/planning/bande-heures` (lien dans le menu « ⋯ » du planning) : interrupteur (droit `team.manage`, audité `hour_bank.enable/disable`), solde de chaque salarié, et pour le salarié choisi un tableau semaine par semaine : base du contrat (au prorata des jours sous contrat), heures réalisées (validées, sinon planifiées ; absences qui dispensent du contrat = 1/5 de la base par jour), écart, solde cumulé depuis le 1er janvier (`src/lib/services/hour-bank.ts`, ADR-232).
- **Récupération bande d'heures** (`recup_bande`, code « RB ») : nouvelle absence qui ne dispense pas du contrat, donc fait baisser le solde. À partir du 1er novembre, alerte : jours de RB à poser pour revenir à 0 avant le 1er janvier (arrondi à la demi-journée).
- **Planning** : avec la bande activée, le compteur à côté du nom devient « Bande ±Xh » et ouvre le détail du salarié.
- **Préparation de la paie** (`/pointeuse/paie` et export CSV) : bande activée, chaque semaine sous contrat compte les seules heures sup structurelles du contrat (39 h : 4 h à +10 %), sans heures sup au-delà ; un encadré l'explique.
- **Export du mois pour la comptable** : colonne « Bande d'heures » (solde à la fin de la semaine du dernier jour du mois) quand elle est activée. Test `tests/integration/bande-heures.test.ts` (exemple du porteur : +3, +9, +5, 0, +5, +6, 0). K-363.

## [0.240.0] — 06/12/2026 — Export du mois pour la comptable : un tableau sur une page

### Modifié (demande de Jonas du 06/12/2026, maquette validée)
- **Export mensuel du planning** (`/planning/export-mois`, v0.222) refait en tableau A4 paysage : salariés groupés par poste (intitulé du contrat, sinon l'équipe) à gauche, une colonne par jour (numéro + initiale, week-ends grisés, fériés en rouge), totaux heures et jours travaillés à droite. Case : heures du jour (pauses déduites, réelles si le shift est validé), « R » repos hebdomadaire (jour sans shift ni absence pendant le contrat), code coloré par type d'absence (MA, CP, AT, RC, FO…, table `GRID_CODES`), « NV » non venu, « - » hors contrat ; demi-journée d'absence avec travail : moitié de case colorée. Légende des seuls codes présents en bas de chaque page ; pagination si l'équipe dépasse une page. Heures du contrat (h/sem) à côté du nom ; colonnes de totaux en jours par type (R, CP, MA toujours, puis les codes présents ; demi-journée = 0,5), ligne TOTAL ; quadrillage complet, trait marqué entre les semaines. Remplace le récapitulatif + une page par salarié (K-354 mis à jour).

## [0.239.0] — 06/12/2026 — Photos des produits sans fond

### Ajouté (demande de Jonas du 06/12/2026 : « mettre toutes les photos sans fond de chaque produit » ; choix « détourer les photos actuelles »)
- **Admin ALTAIR › Base Achats › Photos des produits sans fond** : le bouton cherche la photo de chaque produit de la base qui n'en a pas, puis retire le fond des photos gardées, par lots d'environ 45 s (relancer tant qu'il en reste). Compteur détourées / gardées telles quelles / à faire.
- Détourage sur le serveur ALTAIR, sans service extérieur : modèle U²-Netp (Apache-2.0, 4,6 Mo) exécuté par onnxruntime-node (MIT) ; modèle téléchargé à la construction de l'image Docker, empreinte SHA-256 vérifiée (`scripts/fetch-cutout-model.mjs`), jamais commité. PNG transparent recadré sur le produit ; produit mal reconnu = photo originale gardée.
- Photo originale gardée en base (`product_photos.cutout`, `cutout_at`, migration `0155_photos_sans_fond`) ; même photo retrouvée sur Wikipédia = détourage gardé. Vignettes : photo entière sur fond blanc ; adresse `?v=2` pour remplacer les photos déjà gardées par les navigateurs. Page des crédits : photos modifiées par ALTAIR, même licence.
- Tests : unitaire (masque, entrée du modèle, vrai détourage d'une photo de test), intégration (lots, photo gardée, erreurs, même photo retrouvée). K-362.

## [0.238.0] — 06/12/2026 — Mercuriales déposées dans la Base Achats, sans doublon

### Modifié (question de Jonas du 06/12/2026 : « demain j'ai les mercuriales de chaque fournisseur à jour, je les transfère, cela se met à jour sans doublon ni bug ? »)
- **Fournisseur relié à la Base Achats** (fiche fournisseur › mercuriale, Importer des tarifs, Mercuriales › Déposer) : pour l'administration ALTAIR, la mercuriale met à jour les prix de la Base Achats et les reporte chez tous les restaurants (sauf un prix qu'un restaurant a changé lui-même) ; nouveaux prix et nouveaux produits ajoutés aux restaurants (`src/lib/services/platform-price-list.ts`, audit `platform.catalog_price_list`). Avant : seul le compte connecté était mis à jour.
- **Sans doublon** : rapprochement par la référence de CE fournisseur (offres), puis par la désignation exacte ; référence changée par le fournisseur = son prix unique pour ce produit est repris (référence mise à jour) au lieu d'un second prix ; produit inconnu créé une seule fois (nom + unité). Même fichier déposé deux fois : rien ne change.
- Même correction pour un fournisseur hors Base Achats (compte seul) : la référence portée par l'offre du fournisseur sert au rapprochement, une référence changée reprend l'offre existante.
- Tests d'intégration : ré-import sans doublon, référence changée, nouveau produit, report chez un restaurant.

## [0.237.0] — 06/12/2026 — « Mon planning » : les documents du salarié

### Ajouté (demande de Jonas du 06/12/2026 : « voir ses documents, mettre un document (arrêt maladie etc.) et surtout télécharger son contrat et ses fiches de paie »)
- **Onglet Documents** dans l'application salarié (`/mon-planning/documents`, barre du bas Planning / Documents) : « Mon contrat », « Mes fiches de paie » (par mois), « Autres documents », chacun avec Voir et Télécharger (`/fichiers/[id]`, seulement ses fichiers visibles, téléchargements confidentiels journalisés comme avant).
- **Envoyer un document** : arrêt maladie ou justificatif médical, pièce d'identité, autre justificatif ; PDF ou photo, 5 Mo au plus (`uploadMyFile`, audit `file.self_upload`). Le fichier arrive sur la fiche du salarié ; la direction est prévenue sans le motif (pour un document de santé, seulement les rôles qui voient les données sensibles).
- Tests d'intégration (ses fichiers seulement, pas ceux d'un collègue ni les masqués ; dépôt, formats, notification sans motif). Aucune migration.

## [0.236.0] — 06/12/2026 — Achats des restaurants : juste la base

### Modifié (décision de Jonas du 06/12/2026 : « les restaurants c'est juste la base : commandes, voir leurs commandes, réception commande + BL photo contrôle, fiche technique, demande d'avoir, inventaires et leurs historiques d'inventaire »)
- **Compte restaurant** (hors administration ALTAIR) : menu Achats réduit à Commander, Réceptions, Inventaires, Commandes, Demandes d'avoir (nouvelle entrée), Fiches techniques, Tablettes et téléphones. Retirés : Déclarations, Produits et stock, Factures et avoirs, Réglages, Accueil du module (la page reste l'écran d'accueil des tablettes).
- Pages « Page introuvable » pour un restaurant : tableau de bord `/achats`, `/achats/factures`, `/achats/reglages`, tout `/stocks` sauf `/stocks/inventaires` (`isCentralPurchasingPath`, `src/lib/purchasing/central-guard.ts`). Inventaires sans onglets vers le stock ; commande reçue et demande d'avoir sans lien vers les factures ; accueil du module et accueil des packs filtrés (raccourci Inventaires ajouté).
- Tests : unitaire (menu restaurant exact, chemins) et e2e (compte client).
## [0.235.0] — 06/12/2026 — Application « Mon planning » pour les salariés

### Ajouté (demande de Jonas du 06/12/2026 : « une application pour les salariés pour les plannings seulement et rien d'autre », accès par e-mail et mot de passe créés par le responsable)
- **Application `/mon-planning`** hors de l'application générale (aucun menu) : en-tête logo + « Déconnexion », semaine publiée du salarié jour par jour (horaires, équipe, durée, pause, étiquette, note du jour, absences, shift validé), total de la semaine, semaines précédente/suivante. Ni collègues, ni documents, ni messages (`myPlanningWeek`, ne renvoie que ses propres shifts).
- **Icône installable « Mon planning »** (bleu `#1d5fa6`, manifeste `/api/pwa/mon-planning`, même mécanisme que v0.224).
- **Case d'accès « Mon planning »** (cochée par défaut, fiche salarié et ouverture groupée) : rôle Salarié réduit au seul droit `self.view`. Un tel compte est ramené sur `/mon-planning` depuis toute autre page (`isPlanningOnly`, `requirePage`) et y arrive après connexion (`landingFor`).
- **Mot de passe choisi par le responsable** à l'ouverture de l'accès (6 caractères au moins) : connexion immédiate, pas de lien d'invitation ; laissé vide, le lien d'invitation reste proposé. **« Changer le mot de passe »** sur la fiche pour un salarié qui l'a oublié (sessions fermées, audit `employee.password_set`). Jamais sur un compte créé par une autre organisation, ayant un accès ailleurs, administrateur ALTAIR ou responsable (ADR-231).
- Guide « Installer ALTAIR » mis à jour. Tests unitaires et d'intégration (droits, connexion, planning limité à soi, garde-fous du mot de passe). Aucune migration.

## [0.234.0] — 06/12/2026 — Admin ALTAIR : équipe par module et inventaires de tous les comptes

### Ajouté (vision de Jonas du 06/12/2026 : « ALTAIR ADMIN comme une équipe de 3 personnes », une par module)
- **Pôles** HACCP, RH & Planning, Achats (`users.platform_haccp`, `users.platform_rh`, et `platform_purchasing` de la v0.226 pour Achats). Migration `0154_equipe_admin`. `platformAccess()` (src/lib/services/platform.ts) relit les droits en base.
- **Onglet Équipe** (`/plateforme/equipe`, super-administrateur seulement) : liste de l'équipe, pôles cochés par personne (aucun = retiré), invitation par nom + e-mail + pôles. Adresse inconnue : compte créé dans la société ALTAIR en « Lecture seule » et lien d'invitation habituel par e-mail ; adresse connue : pôles ajoutés à son compte. Journal `platform.team_poles`, sessions du membre fermées à chaque changement.
- **Périmètre d'un pôle** : lien « Admin ALTAIR » dans le menu ; onglet Clients limité aux clients ayant son module (jamais la société ALTAIR ni la démonstration), fiche client, « Se connecter » (assistance tracée) ; le pôle Achats a aussi la Base Achats. Ni Site, ni Équipe, ni renommer, suspendre ou supprimer. Une assistance tombe si la personne perd ses pôles.
- Le lien « Base Achats ALTAIR » du menu devient « Admin ALTAIR » pour le pôle Achats. Tests `tests/integration/platform-team.test.ts`, ADR-230.

### Ajouté (demande de Jonas du 06/12/2026 : « dans ADMIN avoir les inventaires de tous les comptes », « ADMIN n'a pas de restaurant »)
- **Onglet Inventaires** (`/plateforme/inventaires`, super-administrateur et pôle Achats) : inventaires de tous les comptes (date, client, établissement, libellé, nombre de produits, valeur HT, état), filtres client et état ; détail en lecture seule (`/plateforme/inventaires/[id]` : produit, famille, quantité, prix unitaire, valeur). Valeurs telles qu'enregistrées par le restaurant, aucune écriture. Pôle Achats : clients Achats seulement ; client supprimé masqué. Service `src/lib/services/platform-inventories.ts` (withoutTenant), tests `tests/integration/platform-inventories.test.ts`.
- **Administrateur sans restaurant** : l'accueil `/` ouvre `/plateforme` pour un membre de l'équipe ALTAIR (super-administrateur ou pôle) dont le compte ouvert n'a aucun établissement.

## [0.233.0] — 06/12/2026 — Achats des clients : commander, recevoir, inventorier, sans gérer les fournisseurs

### Modifié (décision de Jonas du 06/12/2026 : « pour tous les autres comptes à part ADMIN, pas besoin d'afficher Meilleur prix, Mercuriales, Fournisseurs »)
- **Fournisseurs, Mercuriales, Historique des prix et Meilleur prix** sont réservés à l'administration ALTAIR (super-administrateur et pôle Achats), qui les gère depuis la Base Achats : retirés du menu, de l'accueil du module, des onglets et de la tablette des comptes clients ; « page introuvable » si l'adresse est tapée (`src/lib/purchasing/central.ts`, gabarits de ces pages).
- Les clients gardent Commander, Réceptions, Commandes, Inventaires, Déclarations, Fiches techniques, Produits et stock, Factures et avoirs, Réglages et Tablettes et téléphones. Dans Commander, le nom du fournisseur n'est plus un lien vers sa fiche ; un fournisseur sans e-mail de commande indique que l'équipe ALTAIR doit le renseigner.
- Pendant une assistance (« Se connecter » sur un compte client), l'administrateur voit le compte comme le client. Tests unitaire (menu) et e2e (tablette).

## [0.232.0] — 06/12/2026 — Site plus rapide

### Modifié (question de Jonas du 06/12/2026 : « comment je peux accélérer le site ? »)
- **Photos des produits gardées en base** (table commune `product_photos`, migration `0153_photos_produits`, sans `organization_id`) : elles ne sont plus retéléchargées depuis Wikipédia après chaque mise en ligne. Une même photo demandée plusieurs fois en même temps n'est téléchargée qu'une fois ; Wikipédia injoignable : l'ancienne photo reste servie, rien n'est écrit. L'absence de photo libre est gardée un jour. Page des crédits lue depuis la base. ADR-229.
- **Lecture de l'établissement mémorisée pour l'affichage en cours** (`requireEstablishment`, hors transaction) : page HACCP 90 → 69 requêtes SQL (24 → 3 lectures de l'établissement), Planning 55 → 48, catalogue Achats 68 → 64.
- **Page HACCP** : les lectures (routines, traçabilité, tâches du jour, actions correctives, grille du jour) partent en même temps au lieu de l'une après l'autre.
- **Animations d'ouverture raccourcies** : entrée de page 360 → 160 ms (fondu sans déplacement), cascade des cartes 0,8 s → 0,3 s au plus, barres des graphiques 620 → 360 ms. « Réduire les animations » du système les coupe toujours.

## [0.231.0] — 06/12/2026 — Fournisseurs de la Base Achats choisis par compte client

### Ajouté (demande de Jonas du 06/12/2026 : « attribuer des fournisseurs au compte sélectionné pour avoir que ce sélectionné pour le compte »)
- **Admin ALTAIR › fiche client › Fournisseurs du compte** (clients Achats) : « Tous les fournisseurs » (par défaut, comme avant) ou « Seulement ceux cochés », liste rangée par famille.
- En mode « cochés », le compte ne reçoit que ces fournisseurs, leurs prix et les produits qu'ils vendent ; un nouveau fournisseur de la base ne lui arrive plus. Un fournisseur décoché est retiré : ses prix non modifiés, puis sa fiche et ses produits s'ils n'ont jamais servi (commande, facture, inventaire, fiche technique). Retour à « tous » : tout ce qui manque arrive.
- Table `platform_supplier_assignments`, colonne `organizations.platform_suppliers_restricted`, migration `0152_attribution_fournisseurs` (RLS), ADR-228, K-359. Test d'intégration (droits, retrait, nouveau fournisseur, retour à « tous »).

## [0.230.0] — 06/12/2026 — Compte administrateur ALTAIR

### Modifié (demande de Jonas du 06/12/2026 : « Propriétaire · ALTAIR », le compte qui gère tout ALTAIR)
- **Renommer un client** depuis sa fiche (`/plateforme/[id]`, crayon à côté du nom) : 2 à 80 caractères, journalisé (`platform.client_rename`), adresse interne (slug) inchangée. Sert à renommer la société « TEST » de l'administrateur en « ALTAIR ».
- **Profil** : ligne « ALTAIR · Administrateur : tous les clients, tous les accès » pour le super-administrateur. Menu : « Compte ALTAIR » remplace « Société de test » et le suffixe « (test) » disparaît du sélecteur ; badge « ALTAIR » dans la liste des clients.
- Accès vérifiés : rôle Propriétaire = tous les droits (`hasPermission`), plus la console et les droits de suppression du super-administrateur dans sa société (ADR-133, ADR-222). Les modules masqués pour tous (Finance, Pilotage…) le restent, choix du porteur.

## [0.229.0] — 06/12/2026 — Famille du produit en un geste, logos fournisseurs expliqués

### Ajouté (demande de Jonas du 06/12/2026 : « sur la fiche produit la possibilité de changer la famille »)
- **Fiche produit** : liste « Famille » sous la photo (familles existantes, « Sans famille », « Nouvelle famille… »), enregistrée dès le choix ; Commandes et Stocks rangent aussitôt le produit dans sa famille (`setProductFamily`, audit `product.update`).

### Corrigé (signalé par Jonas le 06/12/2026 : « Trouver des logos dans Fournisseurs ne fonctionne pas »)
- **Trouver les logos** affiche un compte rendu : logos trouvés, sites consultés, fournisseurs sans adresse e-mail à leur nom (Gmail, Orange… ou vide : rien à chercher, logo à déposer sur la fiche), fournisseurs restants à relancer. Avant, le bouton ne disait rien.
- Recherche élargie sur le site du fournisseur : image de partage de la page d'accueil (og:image), `/apple-touch-icon-precomposed.png`, `/favicon.png` ; en-tête de navigateur compatible. Accès des sites depuis la production toujours non vérifié (K-351).

## [0.228.0] — 06/12/2026 — Meilleure offre toujours en premier

### Modifié (demande de Jonas du 06/12/2026 : « dans Offres fournisseurs, toujours mettre la meilleure offre en 1er »)
- **Offres fournisseurs** (fiche prix d'un produit) et **Comparatif** : les offres sont triées par prix ramené à l'unité de base (€/kg, €/L, €/pièce), la meilleure en premier ; les offres non comparables (unité incompatible) viennent à la fin. Avant, l'ordre était alphabétique par fournisseur. Test unitaire. Commandes triait déjà ainsi.

## [0.227.0] — 06/12/2026 — Base Achats commune : fournisseurs et prix partagés aussi

### Ajouté (décision de Jonas du 06/12/2026 : « Partage tout »)
- **Admin ALTAIR › Base Achats › Fournisseurs et prix** : la base partage aussi les fiches fournisseurs (famille, catégorie, e-mails des commandes, téléphone, franco, heure limite, délai, jours de livraison, frais, cas particulier) et leurs prix par produit (référence, prix HT, contenu du colis). Ajouter, modifier, masquer, supprimer un fournisseur ; ajouter, modifier, retirer un prix.
- **Import** : l'export fournisseurs, le planning fournisseurs et les exports références / articles remplissent aussi les fournisseurs et les prix de la base (« remplacer » retire les prix absents des fournisseurs présents dans les fichiers ; un fournisseur absent des fichiers est gardé).
- **Copie de départ** : à l'inscription avec Achats (ou Achats ajouté), les fournisseurs visibles et leurs prix arrivent après les produits ; un fournisseur ou un prix de même nom déjà présent est relié sans être modifié ; un produit sans fournisseur habituel prend le moins cher comme fournisseur et prix catalogue.
- **Mises à jour pour tous les abonnés** : une fiche modifiée est reportée champ par champ, seulement là où le restaurant a encore l'ancienne valeur (son franco négocié reste le sien) ; un prix modifié suit tant que le restaurant ne l'a pas changé (historique de prix et prix catalogue suivent) ; un prix retiré l'est chez ceux qui ne l'avaient pas changé ; un fournisseur supprimé est archivé chez ceux qui n'ont ni commande, ni facture, ni autre prix chez lui. Numéro client, contact et notes ne sont jamais partagés.
- Tables `platform_catalog_suppliers` et `platform_catalog_offers`, colonnes `suppliers.platform_supplier_id` et `supplier_offers.platform_offer_id`, migration `0151_base_achats_fournisseurs_prix`, ADR-227, K-358. Tests d'intégration avec des données fictives (propagation champ par champ, prix négocié gardé, historique, inscription, masqué, suppression, import).

## [0.226.0] — 06/12/2026 — Base Achats commune (centrale d'achat) dans l'Admin ALTAIR

### Ajouté (demande de Jonas du 06/12/2026 : « tous les nouveaux entrants ont la même chose de base, ensuite eux modifieront »)
- **Admin ALTAIR › Base Achats** (`/plateforme/achats`) : la liste de produits de départ de chaque nouvel abonné Achats, rangée par famille (recherche, filtre par famille). Ajouter, modifier (nom, unité, famille, catégorie, colis), masquer, supprimer ; mettre à jour depuis les exports produits / références / articles, avec « remplacer l'ancienne base ».
- **Copie de départ** : à l'inscription avec Achats, ou quand Achats est ajouté à un compte, les produits visibles de la base sont copiés dans le restaurant (sans doublon nom + unité).
- **Mises à jour pour tous les abonnés** : un ajout arrive chez chacun ; une modification aussi, tant que le restaurant n'a pas changé ce produit (unité seulement s'il n'a jamais servi) ; une suppression le retire chez ceux qui ne l'ont ni modifié, ni utilisé, ni relié à un prix fournisseur. Masquer : n'est plus proposé aux nouveaux.
- **Responsable des achats de la plateforme** (`users.platform_purchasing`) : désigné par le super-administrateur depuis cette page, il ne voit que la base Achats (lien « Base Achats ALTAIR » dans le menu), rien d'autre de l'administration.
- Table `platform_catalog_items`, colonne `purchase_items.platform_item_id`, migration `0150_base_achats_commune`, ADR-226, K-357. Produits seulement : fournisseurs et prix pourront s'ajouter. Tests d'intégration (droits, ajout, modification non écrasante, masquer, supprimer, inscription, ajout d'Achats, import) et e2e (page introuvable pour un compte ordinaire).

## [0.225.0] — 06/12/2026 — Import : bonnes unités, colis, planning fournisseurs et nouveau bon de commande

### Corrigé (signalé par Jonas le 06/12/2026 : « quand je commande c'est écrit par pièce tout »)
- **Exports « produits » et « références fournisseurs »** d'un autre logiciel d'achats lus correctement (Fournisseurs › Importer, jusqu'à quatre fichiers avec l'export des fournisseurs) : prix à l'unité de base (€/kg, €/L, €/pièce, €/bouteille pour vins et alcools) et colis (« 1 pièce = 2,8 kg » → colis de 2,8 kg ; « Caisse », 6 → caisse de 6 bouteilles). Avant, tout devenait « pièce ».
- **Colis propre à chaque fournisseur** : le même produit peut être en colis de 40 chez l'un et de 20 chez l'autre ; Commandes affiche le prix à l'unité en gros et le prix du colis du fournisseur choisi, le panier et le bon comptent dans ce colis. Colonne `supplier_offers.pack_label`, migration `0149_colis_fournisseur`, ADR-225.
- **Réimport** : un produit déjà importé avec une mauvaise unité et sans historique est corrigé (unité, colis), ses anciens prix incompatibles retirés ; le compte rendu indique les unités corrigées.
- **Remplacer l'ancienne mercuriale** (case cochée par défaut à l'import) : les prix d'un fournisseur absents des nouveaux fichiers sont retirés de Commandes (comme une suppression, historique intact ; `replaceSupplierOffers`, audit `supplier_offer.replace`). Tests unitaires (formats) et d'intégration (deux colis, commande dans le bon colis, correction), données fictives. K-356.

### Ajouté (demandes de Jonas du 06/12/2026)
- **Planning fournisseurs importable** (Fournisseurs › Importer, avec les autres fichiers ou seul) : pour chaque fournisseur, règle de commande « A/B · 21 h » (délai et heure limite), franco, cas particulier et jours de livraison Lun → Dim. Ces informations remplacent celles de la fiche. Nouvelles colonnes `suppliers.family` et `suppliers.order_note` (famille et cas particulier, modifiables sur la fiche).
- **Le planning** (Fournisseurs › Le planning) est regroupé par pôle (Cuisine, Boisson, Divers) puis par famille, cas particulier en rouge.
- **Nouveau bon de commande PDF** pour toutes les commandes envoyées par ALTAIR, aux couleurs et au logo ALTAIR : bandeau « Bon de commande » + numéro, date de commande / livraison souhaitée / code client, blocs Livré à / Facturé à (raison sociale, SIREN, TVA) / Fournisseur (e-mail des commandes), tableau Référence-Désignation | Qté | Colisage | Qté fact. | Unité fact. | P.U. HT | Total HT, pied « établi via ALTAIR » et pagination.

## [0.224.0] — 06/12/2026 — Une icône par module sur l'écran d'accueil

### Ajouté (demande de Jonas du 06/12/2026 : « avoir les modules séparés sur son écran d'accueil »)
- **Applications installables par module** (`src/lib/pwa/module-apps.ts`) : HACCP, Achats, Planning et Pointeuse ont chacun leur manifeste (`/api/pwa/<module>`, identifiant `/app/<module>` distinct de l'application générale, page de départ du module, portée `/`) et leurs icônes (`public/brand/apps/`, emblème ALTAIR sur la couleur de la catégorie, générées par `scripts/generate-module-icons.mjs`). Les mises en page des quatre modules exportent ces métadonnées (nom court sous l'icône sur iPhone). L'application générale (`/manifest.webmanifest`) ne change pas.
- **Retour après connexion** (`src/lib/auth/return-path.ts`) : une page protégée ouverte sans session renvoie vers `/login?suite=<chemin>` ; après connexion, retour sur ce chemin (chemin interne simple uniquement, jamais une autre adresse ni une page de connexion).

## [0.223.0] — 06/12/2026 — Mercuriale : retiré partout, masquer le plus cher

### Ajouté (demande de Jonas du 06/12/2026)
- **Masquer une ligne de mercuriale** (Achats › Mercuriales, vue Références : boutons « Masquer » / « Afficher ») : la ligne reste dans la mercuriale avec le badge « Masqué dans Commandes », mais Commandes ne propose plus ce produit chez ce fournisseur ; s'il est vendu ailleurs, seul l'autre fournisseur reste. Vue Produits : « 2 offres » mène aux offres du produit. Colonne `supplier_offers.hidden_at`, migration `0148_masquer_offre`, ADR-224.

### Corrigé
- **Produit retiré de la mercuriale (ou mercuriale entière) encore proposé dans Commandes** : le fournisseur habituel du produit le gardait visible au dernier prix ou au prix catalogue. Il est maintenant retiré quand ce fournisseur n'a plus d'offre active pour le produit, y compris pour les suppressions déjà faites (migration). Commandes, réceptions et factures passées intactes. Tests d'intégration (masquer, retirer) et étape e2e (masquer puis afficher).

## [0.222.0] — 06/12/2026 — Planning : export du mois pour la comptable

### Ajouté (demande de Jonas du 06/12/2026)
- **Export mensuel du planning** (menu « ⋯ » du planning, champ mois + « PDF » ; route `/planning/export-mois?e=&mois=AAAA-MM`, permission `team.view`, téléchargement journalisé) : PDF A4 portrait, page de récapitulatif (salarié, équipe, contrat, jours travaillés, heures, repos, absences en jours) puis une page par salarié avec les 28 à 31 jours du mois (horaires, pause, heures, repos ou absence, week-ends et jours fériés marqués, « Hors contrat » avant/après le contrat). Heures réelles pour un shift validé (marquées *), planifiées sinon. Exportable en cours de mois : le PDF indique « jours à venir selon le planning prévu ». Service `monthPlanningData` / `monthPlanningPdf`, rendu `src/lib/team/planning-month-pdf.ts`. Test `tests/integration/planning-export-mois.test.ts` et étape e2e (K-354).

## [0.221.0] — 06/12/2026 — Fiches techniques par catégorie avec icônes, photo dès la création

### Ajouté (demande de Jonas du 06/12/2026 : « placer les fiches techniques avec des catégories… tout d'un restaurant avec des icônes », « la possibilité de mettre la photo »)
- **Catégories des fiches techniques** (table `recipe_categories`, colonne `recipes.category_id`, migration `0147_categories_fiches`, RLS) : 30 catégories d'un restaurant créées d'office pour chaque organisation au premier affichage (apéritifs, entrées, soupes, salades, plats, viandes, volailles, poissons, burgers, sandwichs, pizzas, pâtes, riz, végétarien, accompagnements, crêpes, brunch, fromages, desserts, pâtisseries, glaces, viennoiseries, pains, boissons chaudes et fraîches, cocktails, vins, bières, sauces et condiments, préparations de base), chacune avec une icône Fluent Emoji (MIT, 27 illustrations ajoutées dans `public/produits`).
- **Rangement automatique** (`guessRecipeCategoryKey`, `src/lib/recipes/categories.ts`) : sans catégorie choisie, une fiche se range d'après les mots de son nom (le premier mot reconnu l'emporte : « Sauce bolognaise » → Sauces, « Pâtes sauce tomate » → Pâtes), sinon d'après son type. Choix possible sur le formulaire (« Automatique : Pizzas » ou une catégorie), gardé à la copie d'une fiche.
- **Page Fiches techniques** (`/menus`) : bandeau de catégories (icône, nom, nombre de fiches, défilable au téléphone) qui filtre ; tableau (ordinateur) et cartes (tablette, téléphone) groupés par catégorie, miniature de la photo du plat dans le tableau.
- **Gérer les catégories** (`/menus/categories`, droit `recipes.manage`) : renommer, choisir l'icône dans une grille, monter/descendre, ajouter, supprimer (les fiches de la catégorie redeviennent automatiques) ; chaque changement journalisé (`recipe_category.*`).
- **Photo du plat dès la création** : vignette « Photo du plat » en tête du formulaire de nouvelle fiche, réduite dans le navigateur et envoyée avec la fiche (même rangement dans la médiathèque que la photo posée depuis la fiche). Une photo refusée n'empêche pas la création (message sur la fiche).
## [0.220.0] — 06/12/2026 — Planning : déplacer ou dupliquer au glisser-déposer

### Modifié (demande de Jonas du 06/12/2026)
- **Planning de la semaine** : au dépôt d'un shift, d'un repos ou d'un congé sur une autre case, un petit choix « Déplacer » / « Dupliquer » s'ouvre à l'endroit du dépôt (Échap ou clic ailleurs : rien ne change). Alt ou Ctrl enfoncé : duplication directe, sans question. Un dépôt sur la case de départ ne fait rien. Les horaires types glissés sur la grille s'ajoutent toujours directement.


## [0.219.0] — 06/12/2026 — Espace administrateur ALTAIR

### Ajouté (demande de Jonas du 06/12/2026 : « tout ce qu'il faut à l'administrateur, minimaliste »)
- **Admin ALTAIR** (`/plateforme`, lien « Admin ALTAIR » sous le logo, super-administrateur seulement) : onglets **Clients** et **Site**. Clients : 4 chiffres (clients, établissements, comptes actifs, suspendus), recherche par nom ou adresse, tableau Client / Propriétaire / Établ. / Comptes / Créé / Dernière connexion / État, bouton « Se connecter ». Site : supervision, inscriptions, boîte d'envoi (déplacés depuis l'ancienne page, textes raccourcis).
- **Fiche client** (`/plateforme/[id]`) : packs, établissements (ville, société), comptes (rôle, dernière connexion), actions Se connecter, Suspendre / Réactiver, Supprimer.
- **Assistance (se connecter sur le compte d'un client)** : session sur le compte du propriétaire (ou d'un membre choisi), 2 h au plus, `sessions.impersonator_user_id` ; la session de l'administrateur est gardée dans un cookie de retour. Bandeau bleu « Assistance · client · compte » avec **Quitter** (la déconnexion fait de même). Début et fin au journal d'audit du client (`platform.assistance_start/_end`), chaque écriture faite pendant l'assistance marquée source « assistance ». Aucune « dernière connexion » ni alerte d'appareil pour le client. Refusée sur un client suspendu et sur un compte administrateur ALTAIR ; la session tombe si l'administrateur perd son droit.
- **Supprimer un client** (`/plateforme/[id]/supprimer`, nom retapé) : toutes les données de l'organisation effacées dans une transaction (graphe des clés étrangères lu en base), gardes « ajout seul » levées pour cette seule organisation (`altair.purge_organization`) ; journal d'audit intact, la ligne de l'organisation reste marquée `deleted_at` et disparaît de la console ; comptes sans autre société anonymisés et désactivés (adresse libérée). Refusée pour une organisation de test ou dont un administrateur ALTAIR est membre.
- Migration `0146_administration_altair` (`organizations.deleted_at`, `sessions.impersonator_user_id`, fonctions `altair_purge_allows` / `altair_purge_covers`). ADR-222. Tests `tests/integration/platform-admin.test.ts`.
## [0.217.0] — 06/12/2026 — Supprimer la mercuriale d'un fournisseur depuis sa fiche

### Ajouté (demande de Jonas du 06/12/2026)
- **Fiche fournisseur** (`/fournisseurs/[id]`) : la carte « Offres » devient « Mercuriale (n) » et porte le bouton « Supprimer toute la mercuriale » (droit `purchases.manage`, confirmation). Il réutilise `archiveSupplierOffersAction` (v0.214) : les offres sont archivées, les commandes, réceptions et factures passées restent intactes. Jusqu'ici le bouton n'apparaissait que sur `/achats/mercuriales` après filtrage par fournisseur. Étape e2e : bouton présent après l'import CSV.
- **Achats › Mercuriales** : choisir un fournisseur dans la liste relance aussitôt la page (avant il fallait appuyer sur Entrée, sinon le bouton « Supprimer toute la mercuriale » n'apparaissait jamais, signalé par Jonas le 06/12) ; sans fournisseur choisi, une phrase indique comment faire. Étape e2e : choix du fournisseur puis bouton visible.

## [0.216.1] — 06/12/2026 — Correction : onglet Congés de la fiche salarié

### Corrigé (erreur signalée par Jonas, référence 2482472772)
- **Fiche salarié, onglet « Congés et Absences »** (`/equipe/[id]?onglet=conges`, v0.211) : la mise en rouge des soldes négatifs appelait `isNegative` sur le libellé affiché (« 16 j », « 0 h ») au lieu de la valeur brute ; Decimal le refusait et tout l'onglet tombait sur « Une erreur est survenue ». La couleur est maintenant calculée sur la valeur brute (jours décimaux, minutes). Test unitaire `tests/unit/fiche-salarie-conges.test.ts` et étape e2e (ouverture de l'onglet sur la fiche créée).

## [0.216.0] — 05/12/2026 — Bon de commande PDF, import des fournisseurs et des articles, logos

### Ajouté (demandes de Jonas du 05/12/2026)
- **Bon de commande en PDF** (`src/lib/purchasing/order-pdf.ts`), mise en page du modèle envoyé par le porteur : numéro et date de commande, date de livraison souhaitée, numéro client, adresse du fournisseur, adresse de livraison (l'établissement), tableau Article (référence dessous) / Conditionnement / Prix HT / Quantité / Total HT, frais de livraison, total HT, commentaire. **Joint à l'e-mail** envoyé au fournisseur à la validation ; bouton « Bon de commande PDF » sur la commande (`/achats/commandes/[id]/pdf`).
- **E-mails des commandes** sur la fiche fournisseur (une à cinq adresses, chacune reçoit le bon ; sinon l'e-mail de la fiche) et **numéro client** imprimé sur le bon. Migration `0145_bon_commande_fournisseur`.
- **Importer mes fournisseurs et mes articles** (`/fournisseurs/importer`, bouton « Importer » sur Fournisseurs) : déposer l'export d'un ancien logiciel d'achats (onglets Fournisseurs, Profils, Sites, Contacts ; fichier d'articles) ou un simple tableau. Aperçu, cases à décocher, puis création des fournisseurs (adresses qui reçoivent les bons, minimum, frais de livraison offerts dès le minimum, numéro client du site), des produits (unité, conditionnement lu : « Bocal x1,7kg », « Sac 5kg », « Colis x24 »), de leurs prix et offres. Un fournisseur ou produit de même nom est repris, jamais dupliqué ; une fiche existante n'est complétée que dans ses champs vides.
- **Logos des fournisseurs automatiques** : cherchés sur le propre site de chaque fournisseur (domaine de son e-mail de commande, hors messageries grand public) à l'import et par « Trouver les logos » ; initiales sinon, dépôt manuel toujours possible.

## [0.215.0] — 05/12/2026 — Planning de la semaine simplifié, tout se fait sur la grille

### Modifié (demandes de Jonas du 05/12/2026, d'après ses captures : mise en page seulement, couleurs ALTAIR v4)
- **Grille de la semaine** (`/planning`) : barre unique (établissement, recherche d'un collaborateur sans rechargement, semaine « 30 nov. - 6 déc. 2026 », Aujourd'hui, Semaine/Jour, Sélectionner, statistiques, impression, menu ⋯, Publier/Dépublier) ; S. n° dans l'en-tête, jour courant en pastille ; par équipe : bandeau avec publication de l'équipe, ligne « Shifts non assignés », puis une ligne par collaborateur (initiales, nom, heures prévues | réalisées | écart au contrat, compteur, RC si l'établissement convertit les heures supplémentaires en repos).
- **Cartes de shift** : nom (Matin, Fermeture…), horaires prévus et pause, heures réelles (validées, sinon pointées) avec l'écart en minutes (« +03mn », « -1h14 ») ; bandes de repos et d'absence continues sur plusieurs jours.
- **Heures, coûts et productivité** (ancien bandeau) : dans un volet ouvert par l'icône statistiques, sans longs textes (explications au survol).
- Les fenêtres « Plus d'options » (couleur, note, validation des heures réelles) s'ouvrent par-dessus la grille, sans remonter la page.

### Ajouté
- **Glisser-déposer des repos et absences** (`moveAbsences`) : tout le bloc de jours suit, vers un autre jour et/ou un autre collaborateur du même établissement (Alt ou Ctrl : copier), remplace l'absence du jour d'arrivée, journalisé (`absence.move` / `absence.copy`).
- **Édition rapide** : clic sur un shift = petite fenêtre (horaires, pause, nom, supprimer).
- **Volet « Créer un shift / Créer une absence »** (bouton + ou clic sur une case) : collaborateurs multiples ou non assigné, répétition sur plusieurs jours de la semaine, horaire type, horaires, pauses rémunérées ou non, repas (avantage en nature, nouvelle option `meals` du shift), notes ; absences avec recherche, « les plus utilisées » en tête puis la liste complète (13 nouveaux types : absence justifiée/injustifiée, accidents de trajet et du travail, chômage partiel, congés parental, maternité, paternité, naissance, examen, repos compensateur de nuit, récupération jour férié, visite médicale), jusqu'au, durée, notes.
- **Sélection de plusieurs shifts** sur la grille et suppression en une fois (`deleteShiftsById`, les shifts validés sont gardés).

### Retiré de l'écran
- Long texte d'introduction, carte de synthèse et filtres d'équipe sous la barre (filtre d'équipe et « Supprimer sur plusieurs jours » dans le menu ⋯).

## [0.214.0] — 05/12/2026 — Module Achats : catalogue, panier et menu comme sur les captures

### Modifié (demandes de Jonas du 05/12/2026, captures = mise en page seulement, thème ALTAIR v4)
- **Menu du module Achats en sections** (`purchasingEntries`, `src/lib/shell/categories.ts`) : Opérations (Commander, Réceptions, Inventaires, Déclarations), Achats (Commandes, Mercuriales, Fournisseurs), Recettes (Fiches techniques), Paramètres (Accueil du module, Produits et stock, Meilleur prix, Factures et avoirs, Réglages). L'ancienne barre d'onglets Achats disparaît.
- **Commander sur ordinateur** : bouton « Fournisseurs » ouvrant un volet (cases à cocher, recherche, « Tout effacer », « Afficher N produits »), recherche, favoris, grille ou liste, familles avec **icône** et nombre de produits (Boissons, Viandes et volailles, Charcuterie, Poissons, Crèmerie, Boulangerie, Surgelés, Épicerie, Fruits et légumes, Hygiène), grandes images, prix « / kg » et prix au colis, panier « Votre panier » toujours visible à droite.
- **Panier** : une carte par fournisseur avec franco (ou lien pour le renseigner), barre du minimum, **date de livraison modifiable avant de valider** (proposée d'après les jours de livraison et l'heure limite, date passée refusée, alerte si jour non livré), recommandation (produits suggérés manquants à ajouter), commentaire envoyé avec le bon, alerte si le fournisseur n'a pas d'e-mail ; récapitulatif à droite (envoi par e-mail, « Valider et envoyer », brouillon, « Ajouter d'autres produits »).
- **Réceptions** en tableau sur ordinateur (commandée le, livraison prévue, statut, montant HT). **Inventaires** et **Déclarations** (ex-Pertes) : bouton « Nouvel inventaire » / « Nouvelle déclaration » en fenêtre, onglets à compteurs (Brouillons, Terminés ; Casse, DLC dépassée, Repas personnel, Offert client), progression « N / M produits comptés ».

### Ajouté
- **Photo propre d'un produit** : sur sa fiche (`/stocks/produits/[id]`), « Mettre ma photo » (réduite sur l'appareil) ou « Revenir à la photo automatique » ; elle passe avant la photo automatique partout (catalogue, panier, stocks, mercuriales). Migration `0144_photo_produit` (`media_assets.item_id`, source `produit`).
- **Supprimer une ligne de mercuriale** (bouton par ligne) ou **toute la mercuriale d'un fournisseur** (filtre fournisseur, confirmation) : les offres sont archivées, l'historique des commandes et des prix est gardé.

### Corrigé
- Mercuriales : prix affiché « € € » remplacé par « / kg ». Redirection de la photo automatique vers l'illustration en adresse relative.

## [0.213.0] — 05/12/2026 — Chaque tablette reste dans son module

### Modifié
- **Une tablette par module, sans lien vers les autres** (demande du porteur) : une tablette ou un téléphone lié à HACCP, à la Pointeuse ou aux Achats n'ouvre que ce module. Les liens restants vers d'autres modules sont masqués sur l'appareil (« Voir les alertes » après une mercuriale, « Importer des ventes » dans Recettes, « Connexions » et « Connecter Pennylane » dans les Achats) ; une adresse tapée à la main ramène toujours à l'accueil du module.

### Sécurité
- **Gestion des appareils fermée aux appareils liés** : `/tablettes`, `/haccp/appareils`, `/pointeuse/appareils` et `/achats/appareils` ne s'ouvrent plus sur une tablette ou un téléphone lié (la tablette Achats, qui a le droit de gérer les achats, pouvait ouvrir sa page « Tablettes et téléphones »), et les actions d'ajout, de réappairage ou de retrait refusent un appareil lié. Lien retiré de la barre Achats sur l'appareil. Tests : `tablets.test.ts` et parcours e2e HACCP et Achats.

## [0.212.0] — 05/12/2026 — Fiche salarié refaite : contrats, temps de travail, documents

### Modifié
- **Fiche salarié** (`/equipe/[id]`, demande du porteur avec ses captures d'un autre logiciel RH, mise en page seulement) : retour « à la liste des collaborateurs », en-tête en carte (initiales, nom, rôle, « Supervise N personnes », début et fin du contrat, type, établissement, équipe, responsable hiérarchique), six onglets en pilule : Informations personnelles, Contrats, Temps de travail et disponibilités, Congés et Absences, Documents, Planification et accès ; bouton flottant « Modifier les informations personnelles ». Les fenêtres et le volet de détail sont des états de l'adresse (`fenetre=`), sans JavaScript.
- **Contrats** : carte « Contrat en cours » (type, poste, mesure du temps de travail, rémunération, début) avec menu Actions : Afficher le détail (volet à droite, champs verrouillés : contrat, emploi et qualification, catégorie, rattachement), Déclarer un changement (Créer un avenant ou Rectifier des informations, puis Suivant), Terminer le contrat (date de fin et motif obligatoires). « Tous les contrats et avenants » en frise avec la DPAE de chaque contrat. Cartes **Mutuelle** (contrat en cours / futur / passé, adhésion ou dispense motivée, cotisations employeur et salarié) et **Indemnités de transport mensuelles** (abonnement, forfait mobilités durables, prime…).
- **Temps de travail et disponibilités** : heures travaillées par mois (shift validé, sinon pointage, sinon planning, comme le relevé d'heures et la paie ; « Voir l'historique » sur 24 mois) et disponibilités du lundi au dimanche (disponible, créneau, indisponible, remarque).
- **Congés et Absences** : soldes de congés payés, absences récentes et repos compensateur sur la fiche ; détail complet inchangé dans Équipe › Congés.
- **Documents** : un seul tableau (document, type, signature, date, actions) avec filtre par type et recherche ; « Ajouter un document » → Générer (modèle recherchable rempli avec la fiche et le contrat, nom, type, aperçu, envoi pour signature ; le PDF est rangé dans le dossier) ou Importer ; carte **Bulletins de paie** à part ; dossier salarié numérique en bas.

### Ajouté
- **Responsable hiérarchique** (onglet Planification et accès), sans boucle possible.
- **Rectifier un contrat sans avenant** : intitulé du poste, classification, statut, avantage repas, mesure du temps de travail (forfait jours réservé aux cadres), motif de CDD ; rétroactif, motif obligatoire, avant / après au journal, refusé sur un mois clôturé.
- Migration `0143_fiche_salarie` (provisoire, à renuméroter à la fusion) : `employees.manager_id`, `employee_contracts.time_measure`, tables `employee_availabilities`, `employee_health_coverages`, `employee_transport_allowances` (isolation par organisation).
- Service `src/lib/services/employee-file.ts`, tests `tests/integration/employee-file.test.ts`.


## [0.211.0] — 05/12/2026 — Nouveau salarié : suggestions d'adresses, salaire mensuel automatique, bouton SMIC

### Ajouté
- **Suggestions d'adresses** (`src/lib/structure/address-directory.ts`, `src/app/(app)/equipe/address-field.tsx`, action `lookupAddressAction`) : dans la fiche salarié, l'adresse propose les adresses de la Base Adresse Nationale (géocodage de la Géoplateforme IGN, `data.geopf.fr/geocodage/search`, gratuit, sans clé) et remplit voie, code postal et ville ; la commune de naissance propose les communes et remplit le département de naissance et le pays. Appel côté serveur (CSP inchangée, `team.manage`), seul le texte tapé est envoyé, 5 s maximum ; sans réponse, saisie libre avec un message (K-344). Clavier : flèches, Entrée, Échap.
- **Bouton « SMIC »** du contrat (`minimumHourlyOn`, `hcrMinimumOn`, `HCR_GRID_HISTORY` dans `src/lib/team/minimum-wage.ts`) : écrit le plus élevé du SMIC et du minimum HCR du niveau et de l'échelon à la date de début (grille de l'avenant n° 36, en vigueur le 1er novembre 2026 ; tout le niveau I est sous le SMIC de 12,51 € depuis le 1er décembre 2026), puis recalcule le salaire mensuel.

### Modifié
- **Heures du contrat** placées juste au-dessus du taux horaire, avec choix rapides 35 h, 39 h, 42 h (ou autre durée) ; changer les heures recalcule le salaire mensuel. Taux saisi sans durée : 35 h par défaut. Texte d'explication sous le salaire retiré (porteur, 05/12/2026).
- SMIC de 12,51 € au 1er décembre 2026 revérifié le 05/12/2026 (service-public.gouv.fr, décret n° 2026-1082).

## [0.210.0] — 05/12/2026 — La page ne remonte plus en haut à chaque clic

### Corrigé (signalé par Jonas le 05/12/2026)
- Un clic qui reste sur la même page (semaine suivante du planning, filtres, onglets en « ?… », filtres en formulaire) ramenait tout en haut : la position est gardée (`src/components/shell/keep-scroll.tsx`, aussi après le rechargement d'un formulaire de filtres). Une nouvelle page s'ouvre toujours en haut.

## [0.209.0] — 05/12/2026 — Photo facultative au contrôle à réception

### Ajouté
- **Contrôle à réception (HACCP) : photo facultative** (demande du porteur) : bon de livraison, produit ou camion, prise avec l'appareil photo de la tablette ou du téléphone. Gardée avec le contrôle dans une table à part (`reception_control_photos`, migration 0142, RLS), jamais modifiable ni supprimable comme le reste du registre, visible sur la fiche du contrôle. 5 Mo, JPEG, PNG ou WebP.

## [0.208.0] — 05/12/2026 — Tablettes et téléphones dans chaque module

### Modifié
- **Une seule page « Tablettes et téléphones » par module** (demande du porteur) : HACCP (`/haccp/appareils`), Pointeuse (`/pointeuse/appareils`) et Achats (`/achats/appareils`). Chacune ajoute, renouvelle ou retire uniquement les appareils de son module. L'ancienne page générale « Tablettes de l'établissement » renvoie vers celle du module géré. Les appareils déjà liés restent liés.

### Ajouté
- **Tablette ou téléphone Achats** : une fois lié, il s'ouvre directement sur l'accueil Achats de l'établissement (commander, réceptions, inventaires, recettes), sans code ni salarié, avec son propre compte technique limité aux achats et aux stocks (ADR-216, migration 0141).

## [0.207.0] — 05/12/2026 — Équipe simplifiée et colonne plus étroite

### Modifié (demandes de Jonas du 05/12/2026)
- **Page Équipe** (`/equipe`) refaite d'après sa capture (mise en page seulement, couleurs v4) : titre, « Registre Unique du Personnel », « Ajouter un collaborateur », recherche, 5 filtres (établissement avec nombre, rôle, type de contrat, actifs/sortis, tri nom/prénom/matricule, relance automatique) et tableau Collaborateur / Rôle / Email / Mobile / Rattachement / Invitation (Acceptée, Envoyée, Non envoyée avec bouton d'envoi). Les autres raccourcis (congés, demandes, mentions employeur, e-mails, accès groupés) ne sont plus sur cette page ; leurs pages restent.
- **Colonne des pages** réduite de 20 % (264 → 212 px).

### Masqué (réactivable, données gardées)
- Recrutement, Intégration des nouveaux, Formations, Entretiens, Compétences (onglets et carte « Parcours ») et le réglage « Pointage par téléphone » : côté `outils-secondaires` de `src/lib/modules/packs.ts`.

## [0.206.0] — 05/12/2026 — Mercuriale déposée sur la fiche fournisseur, produits créés automatiquement

### Ajouté
- **Mercuriale sur la fiche fournisseur** : à la création (et tant que le fournisseur n'a aucune offre), un encadré « Mercuriale de … » sur sa fiche ; zone où déposer le fichier Excel ou CSV à la souris, lu dès qu'il est déposé ou choisi (aussi sur `/fournisseurs/[id]/tarifs`).
- **Produits absents créés depuis la mercuriale** (`createItemsFromPriceList`) : à l'aperçu, chaque ligne non reconnue est proposée « Nouveau produit » avec sa famille et sa catégorie devinées d'après le nom, son unité lue dans la colonne « Unité » (KG, Lt, Pce, Btl…) ou devinée, et son prix ; cochée par défaut. Un bouton enregistre les nouveaux produits (fournisseur habituel, référence du fichier) puis tous les prix et offres. Un produit de même nom et même unité est repris, jamais dupliqué.
## [0.205.0] — 05/12/2026 — Installer ALTAIR en un geste, une administration allégée
### Modifié
- **Administration** : blocs « Journal d'audit — 30 derniers événements », « Consultations sensibles — 30 dernières » et « Fichiers générés téléchargés — 30 derniers » retirés à la demande de Jonas (la journalisation serveur continue) ; bouton « Journal d'audit » vers la page complète, qui reçoit « Vérifier l'intégrité du journal ». Sociétés, établissements et formulaires en deux colonnes indépendantes, sans vide.
- **Mon profil** : la carte « ALTAIR sur mon téléphone » passe en tête de page et remplace la liste d'étapes par un bouton « Installer sur mon téléphone » (invite d'installation du navigateur : Chrome, Edge, Samsung Internet), une seule consigne sur iPhone (Apple n'autorise pas de bouton) et, sur ordinateur, un QR code vers Mon profil. « Installé » s'affiche quand ALTAIR est déjà ouvert depuis son icône.

## [0.204.0] — 05/12/2026 — Plan de nettoyage : modifier, supprimer, réordonner

### Ajouté
- **Modifier le plan de nettoyage** (demande du porteur) : pour chaque zone et chaque poste, boutons monter / descendre (ordre suivi au nettoyage et sur la tablette), « Modifier » (poste : zone, nom, fréquence, méthode, heure limite ; zone : nom) et « Supprimer ». Un poste jamais nettoyé est effacé ; un poste déjà nettoyé est retiré du plan et ses passages restent au registre. Une zone est effacée avec ses postes vides, ou retirée si l'un d'eux a un historique. Les éléments retirés sont masqués, visibles et réactivables via « Retirés (n) ».

## [0.203.0] — 05/12/2026 — Module Achats : écrans tablette et téléphone refaits, image automatique des produits

### Ajouté
- **Vraie photo de chaque produit, automatiquement** (`src/lib/purchasing/product-images.ts`, `src/lib/services/product-photos.ts`, route `/produits/photo/<mot>`) : le mot reconnu dans le nom (« tomate », « carpaccio ») est cherché sur Wikipédia et la photo de l'article est servie par ALTAIR (7 jours en mémoire). Seules les photos du domaine public, CC0, CC BY ou CC BY-SA sont gardées ; auteur et licence sur la page « Crédits des photos » (`/produits/credits`). Seul ce mot part, jamais le nom du produit. Sans réponse, une des 87 illustrations livrées avec ALTAIR (`public/produits/`, Microsoft Fluent Emoji, licence MIT). Aucune saisie ; au catalogue, au panier, dans les stocks, les mercuriales et les fiches techniques sans photo.
- **Barre du bas du module Achats** (téléphone et tablette) : flottante et arrondie, Commandes · Réceptions · Menu (au centre, logo) · Inventaires · Recettes.
- **Commander** : onglets Commander / Panier / Réception, recherche large, bascule liste ou grille (gardée sur l'appareil), favoris (cœur, gardés sur l'appareil), pastilles de familles avec image et compteur, produits regroupés par famille, prix au kilo ou au litre et prix du colis, bouton « + Ajouter », barre « Voir mon panier » (références, fournisseurs, total).
- **Recettes** sur téléphone et tablette : cartes avec photo du plat (ou illustration), « Entièrement chiffrée » ou prix manquants, nombre d'ingrédients, coût par portion ; onglets Tout / Préparations / Recettes.

### Modifié
- **Réceptions** et **Inventaires** : grandes cartes classées par date (logo ou initiales avec pastille, montant, nombre de références, état « Prévue le … » en couleur) ; onglets Tous / Brouillons / Terminés pour les inventaires.
- **Accueil du module** : date du jour et « Bonjour. » en tête, tuiles inchangées.

### Retiré (porteur, 05/12/2026)
- Encadré « Installez ALTAIR sur votre iPhone » en haut des pages (l'aide reste dans Aide › Applications et dans le profil).
- En-têtes des écrans du module : flèche retour, grand titre, loupe et bouton « + ».

## [0.202.0] — 05/12/2026 — Design v4 « Aigle tricolore » avec le logo du porteur

### Modifié
- **Logo** : le logo fourni par Jonas (aigle blanc au trait rouge dans un carré bleu marine, mot « ALTAIR ») redessiné en vectoriel (`public/brand/altair-mark.svg`, `altair-wordmark.svg`, `altair-logo.svg`) et utilisé partout ; favicon (`src/app/favicon.ico`, `icon.svg`), icônes de l'application (192, 512, masquable, Apple) régénérés.
- **Couleurs et typographie** (DESIGN_SYSTEM.md v4) : ivoire `#F4F0E6` (cadre) et `#FBF9F4` (contenu), bleu marine `#0C3974` (actions), rouge `#C42F33` (rares repères), encre marine `#13213F` ; titres, menu et boutons en Outfit, texte et chiffres en Inter ; Instrument Serif et Plus Jakarta Sans retirés. Mode clair seul.
- **Navigation** : catégories en haut (Mon espace, Pilotage, HACCP, RH & Planning, Achats, Finance, Salle & clients, Marketing, Réglages, selon les droits et les offres), pages de la catégorie dans la colonne de gauche (téléphone : toutes, dans le tiroir), outils sous le logo (organisation ; nouveautés et plateforme pour le super-administrateur seulement), en haut à droite seulement une cloche de notifications, la pastille du compte (nom et rôle en infobulle) et la déconnexion. Plus rien en haut à droite. Une couleur discrète par catégorie (`--mod-*`) sur les pictogrammes. Règles : `src/lib/shell/categories.ts`.
- **Un compte ne voit que ses modules** (demandes de Jonas du 05/12/2026) : socle réduit à l'Administration ; Automatisations, Conformité, Documents, Maintenance, Intégrations et Configuration guidée sous le nouvel interrupteur `SIDES["outils-secondaires"]` (`src/lib/modules/packs.ts`, masqués sans rien supprimer). « Mon profil » et la catégorie « Mon espace » retirés du menu (profil par le compte en bas de la colonne ; planning et pointage du salarié dans les onglets du téléphone). Menus : la carte (rentabilité de la carte, ventes ↔ fiches, menus et événements) masquée ; les fiches techniques restent dans Achats (entrée renommée « Fiches techniques »). « Bien démarrer avec ALTAIR » retiré. Nouveautés réservées au super-administrateur du site.
- **Retirés du site** : boîte à idées (« Idées et suggestions », lien « Une idée ? Un souci ? », micro-question après usage, alerte des idées en retard), recherche sous le logo, configuration guidée (pages `/idees` et `/configuration` renvoyées à l'accueil ; code et données conservés), slogan en bas à gauche.
- **Chargement** : écran avec le logo et une barre de progression quand une page de l'application tarde (`src/app/(app)/loading.tsx`), coupé si « réduire les animations ». Pas d'écran de chargement à la racine : il ferait passer les redirections (connexion) après l'affichage.

## [0.201.0] — 05/12/2026 — Inscription immédiate

### Modifié
- **Inscription** : société, établissement et compte propriétaire créés et activés immédiatement, puis connexion automatique ; plus d'e-mail de confirmation ni de lien, plus besoin d'une boîte d'envoi de la plateforme pour ouvrir l'inscription. Une adresse déjà utilisée est refusée avec un message clair (connexion ou mot de passe oublié). Une inscription d'avant jamais confirmée est reprise par la nouvelle ; un compte encore « en attente » est activé à sa première connexion réussie.

## [0.200.0] — 05/12/2026 — Un profil plus simple
### Supprimé
- **Mon profil** : sections « Sessions ouvertes » et « Appareils connus » retirées à la demande de Jonas (affichage et actions « Fermer les autres sessions » / « Oublier »). Côté serveur, rien ne change : appareils mémorisés, alerte de nouvel appareil, fermeture des autres sessions au changement de mot de passe.
- **Alerte de nouvel appareil** : renvoie vers Mon profil pour changer le mot de passe (qui ferme les autres connexions) au lieu de la liste des appareils.

## [0.199.0] — 05/12/2026 — Retrait du mode démonstration

### Retiré (demande du porteur, 05/12/2026)
- **Bouton « Démonstration » / « Quitter la démonstration »** du bandeau (super-administrateur), ses actions et `src/lib/demo/demo-mode.ts`.
- **Contenu « tout relié »** (`src/lib/demo/showcase.ts`, `showcase-slug.ts`) : Comptes à relier et Intégrations affichent toujours l'état réel.
- Migration 0140 : les organisations de démonstration créées par ce bouton (`altair-demo-u-…`, données fictives) sont suspendues, sans accès ni session ; aucune donnée effacée.

### Conservé
- Base de test `pnpm db:seed-demo` (organisation `altair-demo`, refusée en production) utilisée par la CI et les tests e2e, et les garde-fous `is_demo` (aucun envoi depuis une organisation de démonstration).
## [0.198.0] — 05/12/2026 — Supprimer un équipement HACCP

### Ajouté
- **Équipements HACCP : bouton « Supprimer »** (demande du porteur). Un équipement sans aucun historique (relevé, sonde, contrôle d'huile, panne, intervention, facture) est effacé ; sinon il est retiré de la liste et ses enregistrements restent dans les registres (un registre HACCP ne s'efface jamais). Les équipements retirés sont masqués, consultables et réactivables via « Retirés (n) ».

## [0.197.0] — 05/12/2026 — HACCP sans étiquettes, QR code des tablettes corrigé

### Retiré
- **Étiquettes** retirées du module HACCP (demande du porteur) : onglet « Étiquettes », tuile de l'accueil tablette et bouton « Étiquette » des fiches techniques. Les pages `/haccp/etiquettes` et les données restent en place, sans lien.

### Corrigé
- **QR code des tablettes** : il pointait vers un lien relatif (« /tablette?code=… ») quand `APP_URL` était vide en production, d'où une erreur au scan. L'adresse publique vient maintenant de `APP_URL`, sinon `https://ALTAIR_DOMAIN`, sinon de la requête (`src/lib/http/public-origin.ts`) ; même correction pour la pointeuse, les liens de réservation, le dossier HACCP, la page allergènes et le référencement.

## [0.196.0] — 05/12/2026 — Module Achats autonome sur tablette et téléphone, commandes envoyées par e-mail (V2 §6 et §10)

### Ajouté
- **Accueil du module Achats** (`/achats/accueil`) : dernière activité, grandes tuiles avec compteur (Commander, Réceptions, Inventaire, Pertes), puis l'administration (historique, fournisseurs, mercuriales, meilleur prix, fiches techniques, produits). Sur tablette et téléphone, dans les pages Achats, Stocks et Fournisseurs, les onglets du bas deviennent ceux du module (Accueil, Commander, Réceptions, Inventaire, Fournisseurs).
- **Commander** (`/achats/catalogue`) : catalogue en cartes (recherche, filtres Proposés, Sur la carte, familles), prix de chaque fournisseur ramené au kg, au litre ou à l'unité (mercuriale, offre, sinon dernier prix payé), fournisseur le moins cher qui livre proposé (FIN-PURCH-012), plats de la carte qui utilisent le produit, quantité proposée. Panier gardé sur l'appareil, regroupé par fournisseur avec prochaine livraison, heure limite, barre du minimum et conseil « déplacer ce produit chez un fournisseur déjà au minimum ». Validation : un bon par fournisseur, au prix recalculé par le serveur.
- **Commande envoyée par e-mail au fournisseur** : à la validation (case cochée par défaut, au panier comme dans le bon), le bon part à l'adresse de la fiche fournisseur par la boîte d'envoi de l'organisation (référence de sa mercuriale) ; adresse et heure gardées sur le bon (migration 0139). Sans boîte reliée ou sans adresse : rien ne part et c'est dit.
- **Réceptions** (`/achats/receptions`) : commandes attendues jour par jour avec onglets à compteurs (à recevoir, prévues aujourd'hui, en retard, livrées sur 14 jours).
- **Fournisseurs** : cartes avec logo et nombre de références, onglet **Planning** (délai, heure limite, franco, jours de livraison). À la création, **fiche suggérée** depuis l'annuaire public des entreprises en tapant le nom ou le SIRET (SIRET, TVA calculée, adresse). **Logo** déposé par le restaurant (PNG, JPEG, WebP, 300 Ko, table `supplier_logos`), initiales sinon.
- **Mercuriales** (`/achats/mercuriales`) : onglets Produits (meilleur prix) et Références fournisseurs, « Déposer une mercuriale » par fournisseur.
- **Historique des commandes** : toutes les commandes classées par date, onglets Toutes, Brouillons, À recevoir, Livrées, Annulées, Récurrentes, recherche.
- **Inventaires en cartes** ; **réception partielle** avec reliquat (bon « envoyée » rattaché, `backorder_of_id`) ; **commandes récurrentes** préparées en brouillon ; **import d'inventaire** Excel, CSV ou PDF texte avec aperçu.

### Retiré (décisions du porteur, 05/12/2026)
- **Demandes de prix** : menu et écrans retirés, anciens liens renvoyés vers les commandes (données conservées).
- **Écran « Commandes du jour »** : remplacé par Commander (même rythme fournisseur au panier) et l'historique par date ; le rappel du matin mène à Commander.

## [0.195.0] — 05/12/2026 — Tablette HACCP ouverte directement

### Modifié
- **Tablettes et téléphones HACCP** : un appareil appairé en mode HACCP ouvre directement l'HACCP de son établissement, sans code d'établissement ni choix de salarié (demande du porteur après essai). Il agit avec son compte technique, désactivé pour la connexion et limité à `haccp.view` et `haccp.record` ; les enregistrements sont signés « Tablette HACCP · nom de l'appareil ». Retirer l'appareil coupe l'accès aussitôt.

### Retiré
- Code HACCP de l'établissement (v0.193), identification par salarié et code PIN sur la tablette HACCP, bouton « Verrouiller » et verrouillage après inactivité. La table `haccp_access_codes` reste en base, inutilisée (ADR-209).

## [0.194.0] — 05/12/2026 — Inscription par module

### Ajouté
- **Packs de modules** (`src/lib/modules/packs.ts`) : HACCP (HACCP, maintenance), RH & Planning (équipe, planning, pointeuse), Achats (achats, fournisseurs, stocks, fiches techniques), plus un socle commun (documents, conformité, automatisations, configuration, intégrations, administration). Colonne `organizations.module_packs` (migration 0138_packs_modules ; comptes existants : les trois packs).
- **Inscription** : choix d'un ou plusieurs packs (au moins un), enregistré sur l'organisation et dans l'audit.
- **Accueil « Mes modules »** : un bloc par pack choisi avec son tableau de bord et ses écrans, filtrés par droits ; la direction change ses packs depuis l'accueil (`structure.manage`, tracé `organization.module_packs`).

### Modifié
- **Finance et Pilotage masqués** par un interrupteur unique (`SIDES["finance-pilotage"] = false`) : menu, onglets, accueil et pages (redirection vers l'accueil). Modules hors packs (réservations, clientèle, marketing, service du jour…) masqués de la même façon (`SIDES["autres-modules"]`). Rien n'est supprimé : pages, calculs et données restent en place.

## [0.193.0] — 05/12/2026 — HACCP plus clair, tablettes et téléphones avec un code

### Ajouté
- **HACCP, tablettes et téléphones** (`/haccp/appareils`) : code HACCP unique fixé par l'établissement (4 à 8 chiffres, empreinte argon2, codes trop simples refusés, blocage 10 min après 8 erreurs). Une tablette ou un téléphone appairé s'ouvre avec ce code, sans salarié à choisir, et n'ouvre que l'HACCP. Ajout, remplacement et retrait des appareils depuis le module HACCP, avec QR code.
- **Signature des enregistrements** : un appareil ouvert avec le code signe avec son propre compte technique (« Tablette HACCP · Cuisine »), désactivé pour la connexion. Changer ou supprimer le code verrouille aussitôt les appareils ouverts.

### Modifié
- **Accueil HACCP** (ordinateur, tablette, téléphone) : tuiles en couleurs d'état (vert fait, orange commencé, rouge à faire, gris rien de prévu) et bandeau du jour avec pourcentage. Les autres contrôles sont regroupés en liens compacts, en rouge quand un écart attend.
- **Tablette** : pavé numérique plus grand (clavier physique accepté), verrouillage après 5 minutes sans toucher l'écran en mode code, bouton « Verrouiller ». Sans code d'établissement, l'identification par salarié et son code PIN reste possible.

## [0.192.0] — 05/12/2026 — Retrait de la messagerie entre membres

### Retiré
- **Messagerie d'équipe** : pages `/messages`, entrée « Messages » du menu et de la barre d'onglets mobile, pastille de non-lus, bouton « Écrire » de l'annuaire, rappel e-mail des messages non lus (tâche planifiée), droit `messages.use`, préférence `users.message_emails`, fichier `messages.csv` de l'export RGPD. Tables `conversations`, `conversation_members`, `messages` supprimées (migration 0136).
- **Entraide** (forum interne de la boîte à idées) : pages `/idees/entraide`, ambassadeurs, notifications `forum_*`. Tables `forum_topics`, `forum_replies`, `feedback_ambassadors` supprimées. Les points de contribution ne comptent plus que les idées, les idées livrées et les voix reçues.

### Conservé
- Boîte à idées (idées, votes, commentaires et réponses de la direction sur une idée), cahier de liaison du service, notifications et e-mails automatiques d'ALTAIR, assistant.

## [0.191.0] — 05/12/2026 — Double authentification retirée et mot de passe de 6 caractères (décisions du porteur)
### Supprimé
- **Double authentification** : plus de code demandé à la connexion, plus d'obligation pour les rôles de direction ni pour le super-administrateur, plus de bandeau ni de carte de réglage (profil, administration). L'étape `/login/verification` renvoie vers la connexion. Décision de Jonas du 04/12/2026 (D6, ADR-205), réversible sans migration par la variable d'environnement `ALTAIR_MFA=on`.
### Modifié
- **Mot de passe** : 6 caractères minimum, sans obligation de lettres et de chiffres (décision de Jonas du 05/12/2026), partout où un mot de passe se choisit (installation, inscription, invitation, réinitialisation, profil).
### Conservé
- Mot de passe argon2id, verrouillage après échecs, limitation par adresse IP, alerte à chaque connexion depuis un nouvel appareil, liste des appareils et fermeture des autres sessions dans Mon profil.

## [0.190.0] — 04/12/2026 — Premiers parcours du restaurant pilote

### Ajouté
- **Commercial** : vue des encaissements à vérifier et montants prévus sur les devis acceptés. Le solde réellement encaissé reste à rapprocher dans Pennylane.
- **Flash de fermeture** : aperçu mobile en lecture seule depuis le rapport de fermeture, limité aux données agrégées accessibles et avec leur provenance.

### Corrigé
- **Caisse** : l'import par association de colonnes accepte les articles identiques sans référence de ligne avec un avertissement. Les contrôles de doublons et de chevauchement sont sérialisés par établissement.

## [0.189.0] — 04/12/2026 — Un nouvel emblème pour Altaïr

### Modifié
- **Identité visuelle** : nouvel aigle bordeaux et rose avec étoile à quatre branches, repris dans le site, le favicon et les icônes de l'application installable.

## [0.188.0] — 04/12/2026 — Première étape V2

### Modifié
- **Apparence** : fonds ivoire et tons chauds, sélections et pictogrammes rouge pâle, actions bordeaux et focus clavier renforcé.

### Corrigé
- **Gmail** : une réponse illisible ou incohérente met la lecture en erreur et déclenche une nouvelle tentative. La progression de lecture est conservée.

## [0.187.0] — 02/12/2026 — Un bénéfice estimé plus juste (lot 8 du plan 90/100)
### Modifié
- **Immobilisations** : un bien inscrit au registre des immobilisations n'est plus compté en charge le jour de son achat ; son coût est réparti sur sa durée d'usage (dotation estimée, jusqu'à sa cession). Le plan officiel reste celui de l'expert-comptable.
- **Impôt** : une société déclarée non soumise à l'impôt sur les sociétés n'a plus d'impôt estimé. Le pré-bilan parle de « résultat estimé après impôt (hors intérêts d'emprunt et exceptionnel) » et ne se présente plus comme le compte 12.
- **Masse salariale du résultat** : majorations des heures supplémentaires (barème HCR) et complémentaires (10 % puis 25 %), primes saisies, repas validés et provision de congés payés de 10 % sont maintenant compris ; ce qui reste exclu est écrit sous le chiffre.
- **Préparation de la paie** : heures complémentaires en deux colonnes (+10 % et +25 %) ; une semaine faite dans plusieurs établissements de la même société est décomptée en entier.
- **Seuil de rentabilité** : commissions des plateformes et redevances de franchise comptées comme charges variables.
- **Charges prévisionnelles** : un résultat qui en contient passe au statut « prévisionnel » et chiffre la part prévue.
- **Simulation d'un deuxième restaurant** : hypothèses par défaut annoncées ; « Trésorerie mensuelle disponible après échéance » remplace « Résultat après remboursement ».
- **Jours sans vente** : la répartition des charges fixes par jour calendaire est écrite, et un jour sans vente le signale.
- **Semaine à cheval sur deux mois** : ses heures supplémentaires sont comptées une fois, dans le mois de son dernier jour travaillé (novembre + décembre = la plage entière).
- **Repas** : la nourriture étant déjà dans le coût des marchandises, seules les cotisations sur l'avantage en nature s'ajoutent à la masse salariale.
- **Immobilisations** : un bien lié à sa pièce Pennylane retire aussi la facture d'achat jumelle ; un bien sans pièce liée est amorti et le résultat le signale ; sa facture d'achat ou sa pièce Pennylane se lie ensuite dans le registre (choix de l'utilisateur, rien n'est rapproché d'office) ; pas d'inscription, de lien ni de sortie dans un mois clôturé.
- **Préparation de la paie** : seules les heures validées ou pointées des autres établissements comptent pour le seuil des heures supplémentaires (le planning non validé est signalé) ; un même jour dans deux établissements partage les heures majorées au prorata ; nouvelles colonnes de l'export ajoutées en fin de fichier.
- **Clôtures** : l'écart de masse salariale dû au nouveau calcul est expliqué.

## [0.186.0] — 02/12/2026 — Chaque métier voit ce qui le concerne (lot 7 du plan 90/100)
### Modifié
- **Menu selon les droits** : le menu, l'espace personnel et les onglets du téléphone ne proposent plus que les pages ouvertes au compte. Les rôles « RH et planning » et « Achats » retrouvent leurs modules ; un chef ne voit plus la finance ; plus aucun lien ne mène à « Accès refusé ».
- **Onglets du téléphone par fonction** : direction (accueil, alertes, résultat, groupe, rapports), finance, salle, cuisine, RH, achats, marketing ou salarié.
- **Accueil** : sans réglage personnel, le centre de commande s'ouvre sur la fonction proposée pour le rôle. La période par défaut ne compte que les jours terminés (le mois précédent entier jusqu'au 5 du mois), pour éviter les comparaisons absurdes en début de mois ; même chose sur la page Groupe.
- **« Accès refusé »** : l'accès manquant est écrit en clair, avec le nom des personnes qui peuvent l'accorder.
- **HACCP** : six onglets de terrain (aujourd'hui, relevés, réceptions, nettoyage, étiquettes, actions correctives) et une page « Registres et réglages » pour le reste.
- **Finance** : 9 entrées dans le menu au lieu de 16 ; chaque rubrique (résultat, budget et prévisions, clôtures et bilan) a ses onglets.
- **Profils métier** : maître d'hôtel, serveur, barman, commis ou plongeur, réceptionnaire, maintenance, marketing, gestionnaire de paie, appliqués en un clic sur la fiche d'accès d'un membre puis modifiables.
- **Libellés** : « Horaires types », « Rentabilité de la carte », « Listes de contrôle », « Compte cuisine partagé » ; un montant caché par le rôle s'affiche « Non visible avec votre rôle ».
- **Accessibilité sur téléphone** : tableaux défilants accessibles au clavier et nommés ; contrôle automatique étendu au format téléphone.
- **Relecture d'intégration** : le profil « Gestionnaire de paie » ne garde que des droits de lecture (vérifié par un test pour tout profil annoncé ainsi) ; le profil Marketing perd achats, devis, stock et fiches techniques ; le maître d'hôtel n'a plus la borne de pointage ; le journal nomme le profil appliqué ; « Accès refusé » ne cite que des comptes déjà connectés, propriétaire en premier ; une adresse avec une seule date est complétée sans la règle des jours clos ; deux onglets du téléphone ne portent jamais le même nom ; l'accueil « Direction » montre les factures à payer ; « check-list » devient « liste de contrôle » partout ; mise en page et accueil lisent une seule fois la disposition et la fiche salarié. Seconde relecture : le profil paie dit clairement qu'il lit contrats, salaires et pièces (sauf santé) et n'a plus d'espace salarié (« Mon compte » reste accessible) ; l'indication du réceptionnaire correspond à ses droits ; une règle d'automatisation enregistrée avec le mot « check-list » continue de se déclencher ; une fonction d'accueil choisie suit sa définition actuelle (Direction gagne « Factures à payer ») ; le lien « mois en cours » garde l'établissement choisi. Troisième relecture : un compte sans centre de commande arrive toujours sur une page qui lui est ouverte (le gestionnaire de paie sur l'équipe) ; le mot-clé d'une règle est comparé au texte de la même façon (pluriels, « (s) ») ; un compte cuisine sans borne garde ses onglets.

## [0.185.0] — 02/12/2026 — Stabilité et tenue en charge (lot 5 du plan 90/100)
### Modifié
- **Centre de commande et résultat estimé** : chiffre d'affaires, couverts, tickets et ticket moyen calculés directement par la base (mêmes chiffres au centime, vérifiés par des tests), au lieu de charger chaque ligne de vente. Un groupe de plusieurs restaurants sur une année ne met plus le serveur en difficulté.
- **Écrans de détail des ventes** : au-delà de 80 000 lignes de vente sur la période choisie, un message demande de réduire la période ou le nombre d'établissements.
- **Envois automatiques** : une étape du planificateur qui échoue (HACCP, avis, réseaux sociaux…) n'empêche plus les suivantes (e-mails, rapports, sorties de salariés) ; la supervision nomme l'étape en échec. Une seule passe à la fois, même avec plusieurs processus.
- **Pointeuse** : deux appuis simultanés (borne et téléphone) n'enregistrent plus deux arrivées.
- **Challenges** : une coupure passagère de la base ne fige plus un classement vide ; le challenge est clôturé à la passe suivante. Le classement est calculé par la base, donc sans limite de volume, même sur une longue période.
- **Base de données** : délai maximal par requête, réglages de mémoire, requêtes lentes journalisées sans les valeurs des paramètres, journal du conteneur borné, index ajoutés (migration qui abandonne en 10 s si une table est occupée) sur les liens entre tables ; les interrupteurs d'urgence de la procédure d'exploitation sont bien transmis à l'application.
- **Lectures en échec** : primes, flux entre sociétés et parcours d'un salarié affichent « Donnée manquante » au lieu d'une liste vide.

## [0.184.0] — 02/12/2026 — Le passé ne change plus en silence (lot 4 du plan 90/100)
### Ajouté
- **Clôtures** (Finance › Clôtures) : un mois terminé se clôture établissement par établissement. Ses chiffres (chiffre d'affaires, coût des marchandises, marge, masse salariale, charges, résultat estimé) sont figés. Ensuite, aucune facture, avoir, charge, vente importée, inventaire, transfert, shift, absence ou contrat ne peut être saisi ou modifié dans ce mois sans le rouvrir avec un motif. La nouvelle clôture chiffre ce qui a changé, et l'écran montre l'écart entre les chiffres figés et le calcul du jour (données Pennylane ou caisse arrivées après).
- **Mois clos, écritures indirectes** : la publication d'une semaine de planning, le planning proposé, les pointages saisis, annulés ou validés à la main, l'annulation d'un rapprochement Pennylane et la décision de double comptage d'une charge respectent aussi la clôture. Une facture ou un inventaire est contrôlé sur toute la période entre deux inventaires qu'il modifie, et un avenant sur chaque établissement où le salarié a travaillé.
### Modifié
- **SMIC** : montant daté et sourcé (12,51 € de l'heure depuis le 1er décembre 2026), heures majorées prises en compte au-delà de 35 h, abattements des salariés mineurs.
- **Avenant rétroactif** : un avenant qui prend effet dans le passé demande un motif ; son effet sur la masse salariale déjà écoulée est chiffré, affiché et inscrit au journal.
- **Marge par plat** : chaque mois de vente est chiffré aux prix d'achat connus à la fin de ce mois ; une hausse de prix de novembre ne change plus la marge de juin.
- **Pré-bilan** : la méthode de valorisation du stock est rappelée ; le « dernier prix d'achat » est signalé, à revoir avec l'expert-comptable.

## [0.183.0] — 02/12/2026 — Chiffres financiers : suites de la relecture (lot 3 bis du plan 90/100)
### Modifié
- **Factures Pennylane « à confirmer »** (Finance › Catégories Pennylane) : nouvelle liste avec, pour chaque facture, l'achat ALTAIR qui lui ressemble et deux boutons, « Même pièce » (non comptée) ou « Pièce distincte, à compter ». La décision est gardée, journalisée et annulable. Les critères de ressemblance sont resserrés : un numéro seul ou un montant seul à plusieurs jours ne suffisent plus, et un achat ALTAIR ne retient qu'une seule facture Pennylane.
- **Relevé mensuel d'un fournisseur** : une facture Pennylane qui récapitule des livraisons déjà saisies une à une dans ALTAIR passe « à confirmer » (jamais exclue d'office sur une somme) : l'écran montre les livraisons concernées, leur total et l'écart. Seules les livraisons postérieures à la pièce précédente du fournisseur sont prises en compte. « Même marchandise » enregistre toutes les livraisons couvertes.
- **Export du journal d'audit plafonné** : au-delà de 20 000 événements, l'écran prévient et le nom du fichier indique qu'il est tronqué.
- **Signalements** : une facture « à confirmer » étalée sur plusieurs mois est signalée dans chacun d'eux, avec son fournisseur, sa date et son montant.
- **Avoirs Pennylane** : déduits du coût au lieu d'y être ajoutés.
- **Bénéfice par plat** : sans taux d'impôt connu, l'impôt et le bénéfice après impôt affichent « Donnée manquante » (et non 0 %).
- **Impôt estimé** : une fermeture en début d'exercice (après des ventes en décembre) n'est plus prise pour un « exercice partiel ».
- **Rapidité** : le rapprochement Pennylane / ALTAIR est indexé et calculé une seule fois par écran.
### Base de données
- Migration 0133 (`drizzle/0133_decisions_jumelles.sql`) : table des décisions « même pièce / pièce distincte », isolée par restaurant.
### Tests
- Mis à jour : `tests/unit/pennylane-categories.test.ts` (dont 5 000 × 5 000 pièces), `tests/unit/dish-profit.test.ts`, `tests/integration/pennylane-jumelles.test.ts`, `tests/integration/profit.test.ts`.

## [0.182.0] — 02/12/2026 — Base de données et registres renforcés (lot 6 du plan 90/100, partie 2)
### Modifié
- **Cloisonnement entre restaurants dans la base** : renforcé pour chaque page, action et téléchargement d'une personne connectée (détail dans l'annexe privée de l'audit).
- **Journal d'audit complet** (Administration › « Journal complet, filtres et export ») : chaque événement note désormais l'établissement concerné, le motif saisi, le canal (écran ou automatique), l'adresse IP et le navigateur. Écran filtrable par période, établissement, auteur, objet et action, paginé, avec les valeurs avant et après ; export CSV, lui-même tracé. Un directeur limité à certains établissements ne voit que les leurs. Les données personnelles restent masquées dans le journal.
- **Consultations et exports tracés** : l'ouverture d'une fiche salarié par une personne qui voit les données RH sensibles est inscrite au journal des consultations ; les exports HACCP (relevés, contrôles à réception, historique, dossier PDF), l'agenda des échéances (.ics), l'export du stock, le planning, les devis et le DUERP en PDF sont inscrits au journal des fichiers générés.
- **Sauvegardes** : format compressé de PostgreSQL (plus rapide, restauration sélective possible), relu en entier après chaque sauvegarde ; les anciennes sauvegardes restent restaurables. Règle des index et contraintes dans les migrations documentée (RUNBOOK.md).
### Base de données
- Migration 0132 (`drizzle/0132_journal_contexte.sql`) : quatre colonnes ajoutées au journal (vides pour les lignes existantes, dont l'empreinte ne change pas) et un index.
### Tests
- Nouveaux : `tests/integration/journal-audit.test.ts`, `tests/unit/export-routes-traces.test.ts`. Migrations rejouées sur une copie de base avec journal (766 lignes, chaînes intègres après la migration). Sauvegarde au nouveau format restaurée dans une base vide.
- Nouveau : `tests/integration/rls-requete.test.ts`. Mesure sur une copie de base, application complète parcourue (116 pages et actions) : toutes les requêtes faites pour une personne connectée sont cloisonnées, hors ouverture de session et connexion.

## [0.181.0] — 02/12/2026 — Base de données et registres renforcés (lot 6 du plan 90/100, partie 1)
### Modifié
- **Journal d'audit infalsifiable** : chaque ligne porte l'empreinte de la précédente ; une modification ou une suppression faite hors de l'application devient détectable. Bouton « Vérifier l'intégrité du journal » dans Administration.
- **Registres protégés** : le vidage complet est refusé sur le journal et sur tous les registres protégés (HACCP, ventes, pointages…). Les journaux des téléchargements et des consultations sensibles sont en ajout seul en base.
- **Compte de base dédié à l'application** : droits limités à la lecture et à l'écriture des lignes ; les opérations d'administration de la base restent réservées aux mises à jour. Créé automatiquement au déploiement.
- **Clé de chiffrement des secrets** : la clé peut désormais être changée sans perte (anciennes clés acceptées en lecture, rechiffrement outillé, procédure dans RUNBOOK.md). Cette version écrit encore l'ancien format, pour qu'un retour à la version précédente reste possible.
- **Relecture avant mise en ligne** : le contrôle des migrations de la mise à jour fonctionne avec le compte de l'application ; interrupteur d'urgence durable pour revenir au compte propriétaire ; identifiants du compte écrits seulement après une migration réussie ; migration ordonnée pour ne pas bloquer l'application en service (abandon au bout de 10 s d'attente) ; vérification du journal qui signale aussi une ligne non chaînée et affiche la dernière ligne et son empreinte ; rôle d'isolation recréé après une restauration sur un nouveau serveur.
### Base de données
- Migration 0131 (`drizzle/0131_registres_inviolables.sql`) : colonnes de chaînage du journal (rétroactives pour les lignes existantes), fonctions de vérification, gardes.
### Tests
- Nouveaux : `tests/integration/registres-inviolables.test.ts`, `tests/integration/key-rotation.test.ts`, `tests/integration/db-roles.test.ts`, `tests/unit/secret-box.test.ts`. Migration rejouée sur une copie de base qui avait déjà un journal (766 lignes chaînées, chaîne intègre). Chaînage des lignes existantes en un seul parcours linéaire (`tests/integration/registres-chainage-initial.test.ts` : plusieurs organisations, lignes sans organisation, horodatages égaux ; 50 000 lignes en 1,9 s, 200 000 lignes d'une même chaîne en 6,1 s). Parcours e2e exécuté avec le compte de base de l'application.

## [0.180.0] — 02/12/2026 — Fiabilité des chiffres financiers (lot 3 du plan 90/100)
### Modifié
- **Factures Pennylane et achats ALTAIR** : une facture d'achat saisie dans ALTAIR n'écarte plus toutes les factures Pennylane du même poste ; seule sa jumelle (même numéro et même fournisseur ou montant, sinon même fournisseur et même HT à 3 jours près) est écartée et signalée. Les achats de marchandises lus dans Pennylane entrent dans le coût des marchandises comme des achats datés.
- **Étalement des factures Pennylane** (Finance › Catégories Pennylane) : chaque catégorie peut être étalée sur 1, 3, 6 ou 12 mois (loyer trimestriel, assurance annuelle, CFE). Les parts mensuelles sont égales au centime et remplacent les charges saisies du même poste sur toute la période couverte. Réglage journalisé ; effacé à la déconnexion de Pennylane.
- **Prime cost** : affiché « Donnée manquante » si la masse salariale manque ou si aucun achat food ni beverage n'existe sur la période ; partiel, il est signalé avec une fiabilité faible.
- **Shift validé** : il ne peut plus être modifié ni supprimé. Corriger les heures validées ou annuler la validation (planning et émargement) demande un motif écrit, conservé au journal avec les valeurs avant et après.
- **Masse salariale par établissement** : un salarié planifié dans un établissement et pointé le même jour dans un autre n'est plus compté sur le premier, qu'on regarde un site seul ou le groupe (la somme des établissements égale le total groupe).
- **Impôt sur les sociétés estimé** : le taux effectif se calcule sur l'exercice en cours (mois de clôture de la société, exercice civil par défaut) jusqu'à la fin de la période affichée ; il ne varie plus selon qu'on regarde un jour ou un mois. L'exercice retenu est affiché. Seuls les jours où ALTAIR a des ventes sont ramenés à une année : un exercice commencé avant l'arrivée des données est signalé « exercice partiel » (fiabilité basse). Sans aucune vente sur l'exercice, le taux et l'impôt restent « Donnée manquante », jamais 0.
- **Relecture du lot 3** : la jumelle ALTAIR d'une facture Pennylane étalée est cherchée sur toute la période de la pièce (une facture d'assurance saisie en janvier écarte aussi les parts de février à décembre). Rapprochement une pour une, avoirs distingués des factures. Une facture Pennylane qui ressemble à un achat ALTAIR sans correspondre exactement est mise « à confirmer » et n'est pas comptée (la marchandise n'est jamais comptée deux fois). Un shift validé n'affiche plus les boutons « Enregistrer » et « Supprimer ». Les étalements effacés à la déconnexion de Pennylane sont gardés au journal.
### Base de données
- Migration 0130 (`drizzle/0130_etalement_pennylane.sql`) : table `pennylane_category_spreads` (isolation par organisation activée).
### Tests
- Nouveau : `tests/unit/finance-invariants.test.ts` (répartition, TVA, résultat = CA − charges, Σ jours = période, étalement, à graine fixe). Nouveau : `tests/integration/pennylane-jumelles.test.ts`. Complétés : `pennylane-categories` (unitaire et intégration), `payroll-cost`, `profit` (unitaire et intégration), `masse-salariale`, `real-hours`, `emargement`.

## [0.179.0] — 02/12/2026 — Allergènes et HACCP fiabilisés (lot 2 du plan 90/100)
### Modifié
- **Page allergènes publique** : un plat dont un ingrédient n'a pas d'allergènes vérifiés (même si certains sont déjà cochés) n'est plus jamais présenté « Convient » ni « Aucun des 14 allergènes » ; il affiche « Demandez au personnel ». Un composant introuvable compte comme non vérifié. La matrice imprimée signale aussi « à vérifier ».
- **Produits** : nouvelle case « J'ai vérifié les allergènes sur l'étiquette ou la fiche technique du fournisseur » (date et auteur enregistrés). Modifier les allergènes sans cocher à nouveau annule la vérification.
- **Température hors plage saisie à la main** : une action corrective suivie est ouverte (à clôturer après retour dans la plage) et les responsables HACCP reçoivent une notification « Hygiène » (nouvelle catégorie de source : relevé hors plage).
- **Tournée des températures** : chaque relevé reçoit son identifiant sur l'appareil avant l'envoi. Si le serveur ne répond pas (Wi-Fi sans Internet, réseau saturé), la tournée est gardée sur l'appareil au lieu d'afficher une page d'erreur, puis renvoyée automatiquement (nouvel essai chaque minute), sans doublon. Une erreur de saisie laisse le formulaire rempli.
- **Seuils de réception** : chaque catégorie indique sa source (arrêté du 21 décembre 2009, valeur de référence, ou étiquette du fabricant). Nouvelle catégorie « Plats cuisinés et préparations élaborés à l'avance » à +3 °C ; produits laitiers : température de l'étiquette (8 °C par défaut). Les 180 °C des huiles sont présentés comme une recommandation. Les équipements rappellent la plage selon le contenu.
- **Registres infalsifiables en base** : actions correctives HACCP (seule la clôture, une fois), passages du prestataire nuisibles signés (annulation motivée seule) et pointages (validation ou annulation motivée seule) ne peuvent plus être réécrits ni supprimés, même par un accès direct à la base.
### Base de données
- Migration 0129 (`drizzle/0129_allergenes_et_releves.sql`) : colonnes `purchase_items.allergens_verified_at` / `allergens_verified_by`, source `releve_hors_plage`, déclencheurs `haccp_corrective_actions_guard`, `pest_control_visits_guard`, `clock_events_guard` (purge d'établissement toujours permise).
### Tests
- Nouveaux : `tests/integration/haccp-registers-immutable.test.ts`, `tests/unit/haccp-thresholds.test.ts` ; complétés : `allergen-matrix`, `haccp`, `haccp-auto`. Parcours navigateur (serveur local, base isolée) : coupure serveur → relevé gardé puis envoyé une seule fois.

## [0.178.0] — 02/12/2026 — Sécurité : durcissement de l'authentification et des accès (lot 1 du plan 90/100)
### Modifié
- **Double authentification** : toujours obligatoire pour les rôles de direction (propriétaire, administrateur, directeur, gérant, comptable, RH, contrôleur) de toute organisation réelle, sans réglage permettant de la retirer, et pour le super-administrateur de la plateforme ; elle s'applique désormais aussi aux téléchargements (PDF, exports, photos). Seule l'organisation de démonstration en est dispensée.
- **Chemin de la requête** : les contrôles d'accès des pages ne font plus confiance à une information transmise par le navigateur (contrôle signé côté serveur).
- **Connexion** : même réponse et même durée de traitement quelle que soit l'adresse saisie ; le verrouillage après plusieurs échecs ne touche plus que la connexion qui échoue (un tiers ne peut plus verrouiller un compte).
- **Double authentification à la connexion** : nombre d'essais par code strictement plafonné, même avec des envois simultanés.
- **Tablettes** : nombre d'essais de code d'appairage limité par connexion.
- **Sortie d'un salarié** : à l'échéance, le planificateur retire toujours l'accès et ferme les sessions (sauf propriétaire) ; si un accès est conservé faute de droits suffisants, les responsables des membres reçoivent une notification « Accès à retirer ».
- **Contrats et avenants** : le numéro de sécurité sociale et le titre de travail n'apparaissent que pour les personnes ayant le droit « données sensibles » (ou le salarié lui-même).
- **Boutons simples** : une ressource introuvable n'affiche plus de page d'erreur technique ; l'événement est journalisé sobrement.
### À savoir
- Après la mise en ligne, tout compte de direction ou super-administrateur sans double authentification est dirigé vers `/profil` pour l'activer avant toute autre page.
### Tests
- Nouveaux : `tests/integration/login-hardening.test.ts`, `tests/unit/trusted-path.test.ts`, `tests/unit/quiet-action.test.ts` ; complétés : `account`, `tablets`, `employee-exit`, `hr-documents`, `require-mfa`.

## [0.177.0] — 01/12/2026 — Nouvelle direction artistique : ivoire, bordeaux et nouvel emblème
### Modifié
- **Design system v3 « Ivoire et bordeaux »** (`DESIGN_SYSTEM.md`, demande du porteur) : palette ivoire (`#FAF7F2`), bordeaux (`#9B1C31`), anthracite (`#1F1A1B`) et or (`#B8862F`) à la place du bleu et du marine ; tout passe par les jetons de `src/app/globals.css`, aucun écran réécrit. Erreurs en rouge orangé pour rester distinctes du bordeaux de la marque.
- **Menu latéral clair** (blanc, page active en bordeaux léger) : esprit des outils de planning modernes. Les bandeaux d'accueil (centre de commande, page publique, connexion) passent en anthracite.
- **Coins plus doux** : cartes 20 px, champs et boutons 12 px.
- **Nouvel emblème** (`src/components/brand/logo.tsx`, `public/brand/*`, `src/app/icon.svg`) : dessin original, un aigle en vol portant une étoile à quatre branches (Altaïr, étoile de la constellation de l'Aigle). Icônes d'application régénérées (aigle ivoire, étoile or, fond bordeaux), couleur de thème du navigateur et du manifeste en ivoire.
### Technique
- Aucun logo, insigne, police ni élément d'une marque tierce n'est repris. Aucune fonctionnalité, route, API ni donnée modifiée.

## [0.176.0] — 01/12/2026 — Pointeuse sur tablette et émargement
### Ajouté
- **Borne « shifts du jour »** (`src/app/(app)/pointeuse/borne/shift-kiosk.tsx`, `kioskBoard` dans `src/lib/services/emargement.ts`), sur la tablette appairée et sur `/pointeuse/borne` : à gauche date, grande horloge, consigne photo, liste « X n'a pas enregistré son arrivée », état en ligne / dernière synchronisation / actualiser ; à droite onglets « Tous les shifts » / « En retard (n) », une carte par salarié prévu (initiales, nom, « Planifié : 11:00 - 22:00 | Pause : 30 min », statut À venir / En retard / En cours / En pause / Terminé / Pas venu), index alphabétique, autres salariés actifs sans shift prévu à part. Toucher une carte ouvre **Détails du shift** (horaire planifié et émargé, repas avantage en nature, pauses planifiées et émargées) avec « Commencer mon shift », « Commencer ma pause », « Reprendre après la pause », « Terminer mon shift » ; au départ, case « J'ai pris mon repas sur place ».
- **Sans code, comme la pointeuse du restaurant** (demande du porteur) : **contrôle de photo** automatique obligatoire (compte à rebours 3, 2, 1, caméra frontale, JPEG 320 px ; sans caméra, « Réessayer » et pas de pointage) puis **signature au doigt** obligatoire ; « Signer » enregistre le pointage. `punch` sans code exige photo et signature (« Photo et signature obligatoires pour pointer. »), avec code (API, tests) inchangé. Les options photo et signature par tablette disparaissent du menu Tablettes (toujours actives). Le code personnel ne sert plus qu'à ouvrir la tablette HACCP (textes de `/pointeuse/codes` et de l'aide ajustés). Fenêtre refermée seule après 60 s d'inactivité. File hors ligne inchangée (sans photo ni signature).
- **Émargement** (`/pointeuse/emargement`, `emargementDay` / `validateEmargement`) : sélecteur d'établissement, jour et semaine précédents / suivants, date, recherche d'un collaborateur ; tableau Collaborateur, Planifié, Émargé (rouge au-delà de 5 min d'écart, « Aucun »), Contrôle (photos d'arrivée et de départ), Réel renseigné (heures et pause modifiables, case repas, « Pas venu ? »), Durée, Statut (À traiter, En cours, À venir, Validé, Absence validée, Sans shift), bouton Voir (pointages, photos, signatures, rouvrir), cases à cocher et **Valider** en lot. Journées en coupure : chaque période pointée est rattachée au shift qui la recouvre.
- Signatures servies au responsable seulement (`/pointeuse/signature/[id]`, droit `clock.manage`).
### Modifié
- Heures réelles proposées : arrivée et départ pointés ; pause pointée, sinon pause prévue (signalée « pause prévue »). La validation écrit les heures réelles du shift (`validateShift`) : la préparation de la paie et la masse salariale les prennent en priorité (déjà le cas pour les shifts validés).
- `SignaturePad` accepte un rappel `onChange` et une hauteur.
### Technique
- Migration 0128 : table `clock_event_signatures` (PNG ≤ 60 Ko, RLS), colonnes `clock_events.meal_taken` et `tablet_devices.signature_on_punch`. Photos et signatures effacées après 31 jours (purge à chaque pointage). Ancienne borne par équipes (`kiosk.tsx`) retirée.

## [0.175.0] — 01/12/2026 — Mode clair partout
### Supprimé
- **Mode sombre** retiré à la demande du porteur : un seul thème, clair, sur tous les écrans, quel que soit le réglage de l'appareil ou un ancien choix mémorisé. Le bouton lune / soleil disparaît de l'en-tête et de la page publique. Le menu latéral et les bandeaux d'accueil restent marine (c'est le dessin, pas un thème).
### Technique
- Jetons du thème sombre supprimés de `src/app/globals.css`, variante `dark:` retirée, couleurs du manifeste en clair, contrôle d'accessibilité et parcours e2e adaptés (le parcours vérifie qu'un ancien choix « sombre » n'a plus d'effet).

## [0.174.0] — 01/12/2026 — Refonte graphique, suite : écrans arrivés en v0.169 à v0.172
### Modifié
- Alignement sur le design system v2 (classes uniquement, aucune fonction touchée) des écrans livrés pendant la refonte : étiquettes de cuisine et durées de conservation, nuisibles et rappels HACCP, allergènes, repas du personnel, commandes du jour, réponses automatiques aux e-mails, pages publiques (annulation de réservation, allergènes, passage du prestataire nuisibles, vérification d'un document), et les blocs fusionnés à la main (file hors ligne des relevés, dossier scellé, jours de livraison, annulation par le client, composition de formule).

## [0.173.0] — 01/12/2026 — Refonte graphique complète : design system v2, site public, tous les écrans
### Ajouté
- **Page de présentation publique** (`/decouvrir`, servie sur `/` pour un visiteur non connecté par `src/proxy.ts`) : en-tête, accroche, aperçu du produit, fonctionnalités, bénéfices, appels à l'action, pied de page. À la place des témoignages : trois cas d'usage signalés « exemples fictifs » (aucun avis inventé, aucun nom de restaurant réel) ; de vrais avis les remplaceront. Page encore en `noindex`.
- Connexion et inscription en deux volets (`AuthShell`), page 404 redessinée.
### Modifié
- **Tous les écrans** (198 pages) alignés sur le design system, par familles (achats, stocks, équipe, HACCP, finance, ventes, réservations, clients, réglages, pages publiques) : boutons, champs, cartes d'indicateurs, filtres, tableaux, panneaux. Classes uniquement : aucune route, action, API, formulaire ni donnée modifiés. Les bornes tablette gardent leur organisation.
- **Cases à cocher et boutons radio** dessinés par le design system (même rendu en clair et en sombre).
- **Téléphone** : tableaux larges lisibles (colonnes non écrasées, défilement dans la carte), bande d'onglets fondue à droite et centrée sur l'onglet actif, plus de débordement horizontal (198 pages contrôlées à 390 px), plus d'ombre du menu fermé.
- **Planning** : la palette des shifts prédéfinis reste visible sous l'en-tête pendant le défilement (on peut glisser un shift vers une ligne lointaine).
- Cartes d'indicateurs de même hauteur ; « Donnée manquante » en taille de texte et non en taille de chiffre clé.
- **Design system v2 « Ciel d'encre, papier clair »** (`DESIGN_SYSTEM.md`) : nouveaux jetons (papier clair chaud, encre marine, bleu Altaïr, or de l'étoile), ombres, rayons, typographies Plus Jakarta Sans / Inter / Instrument Serif, mouvements discrets coupés par « réduire les animations ».
- **Composants de base** redessinés (boutons, cartes, pastilles, champs, alertes avec pictogramme, états vides, en-têtes de page, tableaux à en-têtes teintés) ; les champs écrits à la main héritent du même dessin (fond, focus, flèche des listes).
- **Menu latéral** en encre marine dans les deux thèmes, 216 px, **repliable en rail d'icônes** (choix mémorisé), page active repérée d'un trait or ; tiroir et barre d'onglets revus sur téléphone.
- **En-tête** : sélecteur d'organisation et recherche en pilule, pastille d'initiales, notifications.
- **Centre de commande** : bandeau d'accueil (salutation, date, filtre), sections titrées, cartes d'indicateurs (évolutions N-1 / N-2 en pastilles fléchées), graphique des ventes en dégradé, tuiles avec pictogramme et survol.
### Technique
- `text-accent` et les aplats d'état (`bg-danger`…) passent par des jetons distincts pour tenir le contraste AA dans les deux thèmes ; transition de page par `src/app/(app)/template.tsx`. Aucune route, action, API ni donnée modifiée.
## [0.172.0] — 01/12/2026 — Hygiène : rappels de produits, allergènes, nuisibles, dossier scellé, relevés hors ligne
### Ajouté
- **Veille RappelConso** (`/haccp/rappels`, `src/lib/haccp/recalls.ts`, `src/lib/services/product-recalls.ts`) : fiches de rappel alimentaires lues par le planificateur (API publique data.economie.gouv.fr, au plus toutes les 20 h, 3 h après une erreur, 90 jours au premier passage) et croisées avec les étiquettes de traçabilité (120 jours), les lots en stock et les codes-barres du catalogue. Trois niveaux : « concerné » (GTIN + lot, ou GTIN sans lot au rappel), « probablement concerné » (GTIN ou lot seul), « à vérifier » (même marque et un mot commun, étiquette sans code). Action corrective HACCP (source `rappel_produit`, une par rappel et par établissement) et notification « Hygiène ». Page : rappels qui vous concernent avec clôture, rappels récents, recherche, état de la veille, bouton « Comparer maintenant ».
- **Matrice des allergènes** (`/menus/allergenes`, `src/lib/services/allergen-matrix.ts`) : 14 allergènes plat par plat (contient / traces), impression paysage, alerte sur les ingrédients sans allergène déclaré. **Page client publique** `/allergenes/<jeton>` avec QR code (activer, désactiver, nouvelle adresse ; droit `recipes.manage`, audité) et filtre « Je ne mange pas » : Convient / Traces possibles / Contient.
- **Nuisibles** (`/haccp/nuisibles`, `src/lib/services/pest-control.ts`) : contrat du prestataire (n° Certibiocide, contact, dates, passages par an, plan des pièges JPEG/PNG/WebP/PDF jusqu'à 5 Mo ; un seul contrat actif, le précédent archivé), registre des passages (contrat ou curatif, activité, nuisibles, constat, actions, recommandations, produits). **Lien de signature du technicien** `/nuisibles/<jeton>` (7 jours, empreinte seule en base, une seule utilisation, renouvelable) : il complète son constat et signe à l'écran. Activité constatée → action corrective (`nuisibles`) et notification ; passage en retard de plus de 15 jours ou contrat échu → action corrective une fois par mois (planificateur).
- **Dossier HACCP scellé** (`src/lib/services/haccp-seal.ts`) : chaque dossier PDF porte un numéro et un QR code de vérification ; ALTAIR garde l'empreinte SHA-256 du fichier remis. Page publique `/verifier/<numéro>` : l'inspecteur dépose le PDF, l'empreinte est calculée dans son navigateur (le fichier n'est pas envoyé) et comparée. Dernières éditions listées sur la page Dossier. Le dossier inclut désormais les passages nuisibles et signale les relevés saisis hors ligne.
- **Relevés de température hors ligne** (`src/lib/haccp/offline-queue.ts`, tournée `/haccp/releves`) : sans réseau, la tournée est gardée sur l'appareil avec l'heure réelle du relevé et envoyée dès le retour du réseau ; identifiant par relevé (`client_ref`) : jamais enregistré deux fois. Serveur : heure de l'appareil acceptée sur 72 h au plus, jamais dans le futur ; relevé marqué « saisi hors ligne » avec l'heure de réception.
### Technique
- Migration 0127 (`hygiene_rappels_nuisibles`) : tables `product_recalls` (globale, sans organisation), `pest_control_contracts`, `pest_control_visits`, `haccp_sealed_exports`, `allergen_pages` (RLS activée), colonnes `temperature_readings.client_ref` (unique par organisation) et `entered_offline` ; sources d'action corrective `rappel_produit` et `nuisibles`. Bloc PDF `seal` (QR + texte). Registre des intégrations : RappelConso (appel réel le 01/12/2026).
### Tests
- Unitaires `recalls`, `offline-queue`, `haccp-dossier-route` ; intégration `product-recalls`, `allergen-matrix`, `pest-control`, `haccp-offline`, `haccp-trace` (dossier scellé, retouche détectée).

## [0.171.0] — 01/12/2026 — Coût des formules à choix, commandes du jour, annulation de réservation par le client
### Ajouté
- **Formules à choix** (`/commercial/menus`, FIN-MENU-001, `src/lib/set-menus/costing.ts`) : étapes (entrée, plat, dessert…), plusieurs plats au choix par étape, supplément TTC par plat. Coût matière par personne du choix le moins cher au plus cher, moyenne pondérée par les portions vendues des 90 derniers jours (sinon parts égales), marge brute HT et food cost de la combinaison la moins et la plus rentable (supplément HT compris), plat « le moins rentable » signalé. Aperçu en direct dans le formulaire, détail par plat sur la fiche du menu, fourchette dans la liste. Menus d'avant : chaque fiche liée devient une étape. Une fiche sans coût rend la fourchette « Donnée manquante ».
- **Commandes du jour** (`/achats/commandes/du-jour`, FIN-PURCH-010, `src/lib/purchasing/order-day.ts`, `src/lib/services/order-planning.ts`) : jours de livraison sur la fiche fournisseur ; aujourd'hui est le dernier jour pour une livraison quand la commande de demain arriverait plus tard. Quantités = consommation prévue (consommation théorique des 28 derniers jours ÷ CA de la fenêtre × CA moyen du même jour de la semaine, jours fermés à zéro) jusqu'à la livraison suivante + stock minimum − stock − déjà commandé, arrondies au colis ; sinon stock cible. Montant estimé, alerte « sous le minimum de commande », « Préparer le bon » crée un brouillon (jamais envoyé). Rappel du matin (à partir de 7 h, une fois par jour et par établissement) dans le nouveau sujet de notification « Commandes du jour » (cloche, e-mail, téléphone).
- **Annulation par le client** (`/ma-reservation/<jeton>`, `src/lib/services/reservation-self-service.ts`) : lien personnel (64 caractères aléatoires) dans les e-mails de confirmation, d'accusé de réception et de rappel ; le client voit sa réservation et l'annule jusqu'au délai réglé (2 h avant par défaut, Réservations › Horaires) ; tables libérées, équipe prévenue (« Réservation annulée par le client »), place proposée à la liste d'attente, e-mail de confirmation ; audit sans auteur, limite de 10 annulations par heure et par connexion. Lien visible sur la fiche de réservation.
### Technique
- Migration 0126 (`formules_commandes_annulation`) : `set_menus.courses`, `suppliers.delivery_days`, `reservations.manage_token` (unique), `reservation_settings.self_cancel_enabled / self_cancel_minutes`, table `supplier_order_reminders` (RLS). Planificateur : rappel des commandes du jour.
### Tests
- Unitaires `order-day`, `formula-costing`, `self-cancel` ; intégration `order-planning`, `reservation-self-cancel`, `set-menus` (formule à choix).

## [0.170.0] — 01/12/2026 — Étiquettes cuisine et repas du personnel
### Ajouté
- **Étiquettes cuisine** (`/haccp/etiquettes`, HACCP-LABEL-001 à 004, `src/lib/haccp/kitchen-labels.ts`, `src/lib/haccp/label-pdf.ts`, `src/lib/services/kitchen-labels.ts`) : préparation maison (DLC = fabrication + J+n de la fiche, composition INCO dans l'ordre décroissant des quantités, sous-recettes détaillées, allergènes en gras, consigne de conservation), produit entamé (DLC secondaire plafonnée à la DLC d'origine, lot fournisseur), plat témoin (5 jours, service midi / soir). N° de lot interne automatique `L-AAMMJJ-NN` par établissement et par jour (verrou transactionnel). PDF au format exact du rouleau (62 × 29, 62 × 100, 102 × 152 mm), une page par exemplaire, QR code vers la recherche du lot, ouvert dans le navigateur pour AirPrint. Réimpression, réimpression des étiquettes du jour, annulation avec motif (`haccp.manage`). Production et entame créent l'étiquette de traçabilité (`trace_labels`) : rappel des DLC des entamés et recherche de lot sans ressaisie. Tuile « Étiquettes » sur la tablette HACCP, bouton « Étiquette » sur la fiche technique.
- **Durées de conservation** (`/haccp/etiquettes/conservation`) : J+n et consigne par fiche, J+n après ouverture par produit, ou mémorisées depuis l'impression (`haccp.manage`). Rien n'est inventé : sans durée, elle est demandée à l'impression.
- **Repas du personnel** (`/menus/repas-personnel`, TEAM-MEAL-001 à 003, `src/lib/services/staff-meals.ts`) : saisie depuis la fiche du plat pour un ou plusieurs salariés (ceux au planning en un clic) ou un bénéficiaire hors équipe ; offert, au coût de revient (coût matière par portion au dernier prix d'achat) ou à prix libre ; valeur du repas des paramètres de masse salariale figée à la saisie. Récapitulatif mensuel par bénéficiaire : repas, coût matière, payé, avantage en nature estimé (valeur du repas − participation, jamais négatif), comparaison avec les repas cochés sur les shifts validés (base de l'export de paie, inchangée), plats les plus servis. Droits `stock.manage` (saisie, annulation) et `team.view` (récapitulatif) ; audité.
### Technique
- Migration 0125 (`etiquettes_repas_personnel`) : `recipes.shelf_life_days / storage_note`, `purchase_items.opened_shelf_life_days`, tables `kitchen_labels` et `staff_meals` (annulation seule, suppression interdite, RLS). Suppression d'établissement : tables ajoutées au résumé. ADR-195.
### Tests
- Intégration `etiquettes-repas` (DLC, INCO, lot, plafonnement, traçabilité, PDF au format, annulation, isolation ; repas offert / au coût / prix libre, avantage en nature, annulation, isolation).

## [0.169.0] — 01/12/2026 — Réponses automatiques aux e-mails (brouillons à valider)
### Ajouté
- **Réponses à relire** (`/boite-mail/reponses`, MAIL-REPLY-001 à 003, `src/lib/mail/replies.ts`, `src/lib/services/mail-replies.ts`) : modèles par catégorie d'e-mail (réservation, facture, devis, attestation, commande, autre) avec mot-clé facultatif, 4 modèles proposés ; après chaque lecture d'une boîte, brouillon préparé pour les e-mails des 7 derniers jours qui correspondent (champs {prenom}, {expediteur}, {objet}, {etablissement}, {signature}) ; jamais pour une adresse automatique, une liste de diffusion, la boîte elle-même, ni deux fois dans une conversation. Notification « réponse prête à relire » (sujet Boîte mail). Envoi seulement sur clic « Envoyer » (droit `mail.manage`), après correction éventuelle, par la boîte d'envoi d'ALTAIR ; écarter possible ; audité ; jamais d'envoi en démonstration.
### Technique
- Migration 0124 (`reponses_mail`) : tables `mail_reply_templates`, `mail_reply_drafts` (un brouillon par e-mail), RLS activée.
### Tests
- Unitaire `mail-replies` ; intégration `mail-replies` (modèles, droits, isolation, adresses automatiques, conversation, envoi unique, démonstration).

## [0.168.0] — 01/12/2026 — Menu de gauche plus étroit
### Modifié
- Menu latéral sur ordinateur : 208 px au lieu de 248 px (`src/app/(app)/layout.tsx`, grille `208px / minmax(0,1fr)`), pour laisser plus de place au contenu sur un portable.
- En-tête : la recherche se rétrécit (176 px jusqu'à 1280 px de large, puis 288 px) au lieu de faire déborder la page ; plus de défilement horizontal à 1024 px (vérifié sur l'accueil, le planning et l'équipe).

## [0.167.0] — 01/12/2026 — Challenges serveurs, rapports personnalisables, éditeur d'automatisations avancé, abonnements
### Ajouté
- **Challenges commerciaux des serveurs** (`/ventes/challenges`, SALES-CHALLENGE-001 à 003, `src/lib/team/challenges.ts`, `src/lib/services/challenges.ts`) : modèles (doubles, desserts, apéritifs, digestifs, vins, meilleur CA, meilleur CA par heure, personnalisé), mots-clés produits (mots entiers, pluriel accepté) et familles, quantité, CA HT ou CA HT par heure travaillée (heures de `/ventes/serveurs`), classement en direct avec ex æquo, objectif collectif et progression, récompenses saisies (traitement social à valider par l'expert-comptable). Clôture automatique le lendemain de la fin : classement figé, notification au créateur et aux salariés classés ayant un compte (sujet « Challenges des serveurs »), tableau des records. Droits `sales.view` + `team.view`, `team.manage` pour créer ou supprimer ; audité. Lien depuis `/ventes/serveurs`.
- **Rapports personnalisables** (REPORT-CUSTOM-001 à 003, `src/lib/reports/custom.ts`) : carte « Personnaliser le rapport » sur `/rapports` (indicateurs cochés et rang, public), la page devient l'aperçu exact ; PDF et envoi programmé reprennent la personnalisation. Public « Responsables de salle et serveurs » et « Cuisine » : jamais de résultat, charges ni trésorerie, même cochés. Condition d'envoi « indicateur sous / au-dessus de valeur » évaluée sur la valeur brute du rapport complet ; non remplie ou donnée manquante : rien ne part, période marquée traitée, journal `report.skipped_condition`.
- **Éditeur d'automatisations avancé** (AUTO-ADV-001 à 003, `src/lib/automations/advanced.ts`) : jours et plage horaire de Paris (plage de nuit acceptée), mot-clé dans le titre ou le détail, délai (la situation doit durer, table `automation_pending`), validation avant de prévenir par une personne désignée (`/automatisations/validations`, sujet de notification « Situations à valider », refus motivé, validation recalculée avec les droits de chaque destinataire, arrêt d'urgence respecté, audit `automation.approve` / `automation.reject`).
- **Abonnements payés** (`/finance/abonnements`, FIN-SUBS-001 à 003, `src/lib/finance/subscriptions.ts`) : paiements réguliers d'un même fournisseur (factures d'achat, Pennylane compris) ou d'une même charge sur 26 mois, montant stable à ±20 % ; charges récurrentes saisies reprises ; coût mensuel et annuel estimé, prochaine échéance, hausse de prix, « à vérifier » 15 jours après l'échéance manquée. Module « Abonnements » au registre.
### Technique
- Migration 0123 (`automatisations_avancees`) : `report_schedules.indicators / audience / send_condition`, `automation_rules.conditions / delay_minutes / approver_id`, tables `automation_pending`, `automation_approvals`, `sales_challenges`. Planificateur : clôture des challenges.
### Tests
- Unitaires `challenges`, `subscriptions` ; intégration `challenges`, `rapports-personnalises`, `automatisations-avancees`, `abonnements`.

## [0.166.0] — 01/12/2026 — Prévisions avec le calendrier, planning proposé, simulations stratégiques
### Ajouté
- **Prévisions corrigées du calendrier** (FIN-FORECAST-005, `src/lib/forecast/calendar.ts`, `src/lib/forecast/adjust.ts`, `src/lib/services/forecast-calendar.ts`) : jours fériés de métropole calculés, vacances scolaires des zones A, B, C (2024-2025 à 2026-2027, zone déduite du code postal de l'établissement), événements saisis avec un effet attendu en % (ou seulement signalés). Effet des fériés et des vacances **mesuré sur l'historique** de l'établissement (rapport au même jour de semaine ordinaire des 4 semaines autour ; 2 fériés ou 5 jours de vacances minimum) ; coefficient = effet du jour ÷ effet moyen des jours de référence. Page Prévisions : colonnes « Sans calendrier » et « Calendrier », carte « Calendrier et événements » (effets mesurés, zone, ajout et retrait d'événements, droit « budget.manage », audité).
- **Planning proposé** (`/planning/proposition`, TEAM-AUTO-001, `src/lib/team/auto-planning.ts`, `src/lib/services/auto-planning.ts`) : heures nécessaires = ventes budgétées du jour, sinon CA prévu corrigé du calendrier, ÷ productivité minimale (paramètres de masse salariale), sinon productivité des 8 dernières semaines ; forme de la journée = shifts habituels de ce jour de semaine mis à l'échelle ; attribution aux salariés de l'équipe sous contrat, sans absence ni chevauchement, dans les limites HCR (durée par jour, 48 h, 11 h de repos, 5 jours au plus), préférence aux habitudes puis aux heures de contrat restantes ; sinon « à pourvoir ». Les shifts déjà posés comptent et ne sont jamais modifiés ; ajout en brouillon (jamais publié), chaque shift audité. Lien « Planning proposé » sur le planning.
- **Simulations stratégiques** (`/finance/simulations`, FIN-STRATEGY-001 à 003, `src/lib/finance/strategy.ts`) : embauche (coût chargé, résultat après, CA et couverts à ajouter, masse salariale / CA), deuxième restaurant (résultat prévu du site aux ratios actuels, mensualité d'emprunt, retour sur investissement, capacité d'investissement), objectif de bénéfice (+5 000 € par défaut, effort levier par levier). Base : moyenne mensuelle des 3 derniers mois complets ; module « Simulations » au registre.
### Technique
- Migration 0122 (`evenements_previsions`) : table `forecast_events` (période de 93 jours au plus, effet entre −100 et +500 %). Registre des intégrations : « Vacances scolaires et jours fériés » (table recopiée, API jamais appelée, K-289).
### Tests
- Unitaires `forecast-calendar` (Pâques, fériés, zones, vacances, effets mesurés, correction), `auto-planning` (forme habituelle, hausse d'activité, contrats, absences, jours fermés, à pourvoir, HCR), `strategy` ; intégration `previsions-avancees` (calendrier, événements : droits, isolation, audit ; proposition et ajout en brouillon ; base des simulations).

## [0.165.0] — 01/12/2026 — Fondations P0 : isolation dans la base, alerte de connexion, supervision, sauvegardes
### Ajouté
- **Isolation des restaurants dans la base (Row Level Security, K-003)** : seconde barrière derrière le filtrage `organization_id` des services. Dès qu'une personne est connectée, chaque requête SQL de sa page ou de son action passe sous le rôle PostgreSQL `altair_tenant` avec son organisation (`app.org_id`) : les politiques `tenant_isolation` (171 tables) ne laissent voir, modifier, effacer ou créer **que** les lignes de cette organisation, même si une requête oublie son filtre. Planificateur, scripts, migrations, inscription et pages publiques gardent le rôle propriétaire (comportement inchangé). Console de la plateforme, bouton « Démonstration » et boîte d'envoi de la plateforme passent explicitement par `withoutTenant`. Tables communes hors RLS : `memberships`, `sessions`, `audit_log`, `account_invites`. Interrupteur d'urgence `ALTAIR_RLS=off`.
- **Alerte de connexion depuis un nouvel appareil** : cookie « appareil » (jeton aléatoire, empreinte seule en base), notification « Sécurité du compte » (cloche toujours ; e-mail et téléphone selon les préférences) avec l'appareil (« Chrome sur Windows »), l'heure de Paris et l'adresse IP. Le tout premier appareil d'un compte est appris sans alerte. Nouvelle section **Profil › Appareils connus** (oublier un appareil).
- **Journal des consultations sensibles** : chaque page protégée par un droit sensible (finances, banque, salaires et données RH, investissements, budget, documents confidentiels, RGPD) est tracée (qui, quelle page, quand ; une ligne par personne et par page et par heure). Carte « Consultations sensibles » dans Administration (droit `audit.view`).
- **Journal des synchronisations et nouvel essai espacé pour les réservations des plateformes** (TheFork, OpenTable, Google) : une ligne d'historique par lecture, nouvel essai à 15 min, 30 min, 1 h, 2 h, 4 h puis reprise suspendue après 6 échecs (relancée par une lecture manuelle réussie ou une nouvelle connexion), comme Pennylane. Historique visible sur la fiche du connecteur.
- **Supervision** : section « Supervision du site » dans la console de la plateforme (base, migrations, planificateur, e-mails bloqués, connecteurs en échec, surveillance extérieure). **La sonde `/api/health` vérifie désormais que toutes les migrations de l'image sont appliquées** (incident du 30/11) : sinon le déploiement garde l'ancienne version. Signal de vie facultatif vers un service gratuit (`ALTAIR_HEARTBEAT_URL`, ex. Healthchecks.io) à chaque passe du planificateur.
- **Sauvegardes** : vérification de l'archive, **test de restauration hebdomadaire** (`deploy/restore-test.sh`, dimanche 4 h 30, dans une base temporaire), tâches planifiées installées par le déploiement. **Copie hors serveur prête mais inactive** : chiffrement hybride (AES-256 + RSA-OAEP 4096, clé privée hors du serveur), base + `.env` (clé de chiffrement des secrets), envoi par rclone vers un stockage S3 au choix du porteur, 30 jours gardés ; `deploy/backup-decrypt.sh` pour la reprise après sinistre. Rien n'est envoyé tant que `BACKUP_REMOTE_*` n'est pas réglé (stockage payant : accord du porteur).
- **Contrôle d'accessibilité automatique** : `pnpm test:a11y` (axe-core, WCAG 2.1 A et AA, pages principales en clair et en sombre), lancé dans le job e2e de la CI.
### Technique
- Migration 0121 (`isolation_appareils`) : tables `known_devices`, `sensitive_views` ; rôle `altair_tenant`, fonctions `altair_current_org()` et `altair_enable_tenant_rls()` (à rappeler à la fin de toute migration qui crée une table avec `organization_id` ; un test l'impose). `src/lib/db/tenant.ts`, pool `TenantPool` (`src/lib/db/pool.ts`), `src/lib/services/{login-devices,sensitive-views,sync-journal,supervision}.ts`. ADR-180 à ADR-186, K-284 à K-288.
### Tests
- Intégration `rls-isolation` (couverture de toutes les tables, lecture et écriture refusées par la base, transactions, pool, parallélisme, interrupteur), `login-devices`, `sensitive-views`, `sync-journal`, `supervision` ; e2e complet relancé en local avec l'isolation active ; `pnpm test:a11y`.
## [0.164.0] — 01/12/2026 — Rentabilité (P1) et marketing (P4) : la suite
### Ajouté
- **Tuile « Activité »** de l'accueil : présents / prévus (pointeuse), livraisons attendues et en retard (commandes), tâches faites / prévues ; chaque bloc selon les droits.
- **Pertes de préparation par ligne de fiche technique** (épluchage, parage, cuisson) : quantité saisie nette, coût, stock théorique et commandes sur la quantité brute = nette ÷ (1 − perte). Versionnée et copiée avec la fiche.
- **Photo du plat et médiathèque** (`/studio/mediatheque`) : photo posée sur la fiche technique, images dédoublonnées par empreinte, étiquettes, compteur d'emploi ; le Studio propose la photo du plat et les photos les moins utilisées.
- **Note automatique des fournisseurs** sur 5 (ponctualité 35, conformité des livraisons 35, stabilité des prix 20, demandes d'avoir 10, pondération recalculée sur les critères mesurables, 180 jours) dans la liste et la fiche fournisseur ; indicative sous 5 commandes reçues.
- **Commissions des plateformes et redevances de franchise** (`/finance/commissions`) : règles par établissement (taux sur TTC ou HT, canal, moyen de paiement, forfait mensuel), charge « estimée » quotidienne dans le résultat, le bénéfice et le pré-bilan ; une charge réelle du même poste remplace l'estimation des jours couverts ; plateformes repérées seules dans les ventes des 90 derniers jours. Catégories Pennylane « Commissions des plateformes » et « Redevances de franchise ».
- **Réseaux sociaux : idées et horaires** (`/reseaux-sociaux/idees`) : meilleur horaire par jour (statistiques Meta dès 8 publications, sinon 2 h avant le pic des ventes, sinon 11 h), option « horaires automatiques » pour les publications automatiques ; idées (moments de l'année, plats les plus vendus, nouveautés de la carte, avis 5 ★, photos jamais publiées, rythme) ; **anti-répétition** : au plus N publications par jour (les automatiques glissent au lendemain, jamais le menu du jour ni une annonce de fermeture après la fermeture) et alerte « même sujet à X jours d'écart » dans le calendrier.
- **Demandes de prix à plusieurs fournisseurs** (`/achats/demandes-de-prix`, numéro DP-AAAA-NNNN) : produits sous le stock cible et fournisseurs qui les vendent cochés seuls, lien personnel par fournisseur (`/demande-de-prix`, empreinte seule gardée), réponse en ligne ligne par ligne ou saisie de l'acheteur, comparatif frais de livraison compris (moins cher par ligne ou un seul fournisseur, conseil), bons de commande en brouillon en un clic et offres fournisseurs mises à jour (source « demande de prix »). E-mail par la boîte d'envoi seulement à la demande de l'utilisateur, sinon e-mail prérempli.
- **Commandes groupées multi-établissements** (`/achats/commandes-groupees`, numéro GC-AAAA-NNNN) : un bon par établissement prérempli (quantités recommandées, prix de l'offre ou dernier prix), frais de livraison de la commande unique répartis au prorata au centime, envoi consolidé (bons vides retirés) et e-mail unique avec adresse et liste par établissement puis total par produit.
### Technique
- Migration 0120 (`rentabilite_marketing`) : `recipe_lines.waste_pct`, `media_assets`, `establishment_fee_rules`, réglages `social_settings` (publications par jour, écart de répétition, horaires automatiques), `price_requests` et tables liées, `purchase_order_groups`, `purchase_orders.price_request_id` et `group_id`, source « demande_prix » des offres. ADR-176 à ADR-179, K-280 à K-283.
### Tests
- Unitaires `supplier-score`, `fee-estimates`, `social-insights` ; intégration `rentabilite-marketing`, `price-requests` (demandes de prix et commandes groupées), `social` adapté au plafond quotidien.
## [0.163.0] — 01/12/2026 — Tablettes verrouillées, accueil HACCP en tuiles, accès salarié multiples
### Ajouté
- **Tablette verrouillée** : une tablette appairée (borne de pointage ou tablette HACCP) l'emporte sur tout compte du même navigateur, la page de connexion renvoie vers `/tablette` et la connexion y est refusée. Pour s'en servir autrement : la retirer depuis `/tablettes` sur un autre appareil (ADR-175).
- **Accueil de la tablette HACCP** (`/haccp` sur la tablette) : nom de l'établissement, compteurs Aujourd'hui / Semaine (depuis lundi) / Mois du fait sur l'attendu (jours ouverts, modules avec objectif, d'après le suivi par jour), grandes tuiles Traçabilité, Températures, Plan de nettoyage, Checklist, Huiles avec l'avancement du jour, raccourcis Réception, T° produit, Actions correctives. Barre d'onglets en bas : Accueil, Historique, Tâches (`/haccp/suivi`), Paramètres (`/haccp/parametres` : tablette, salarié identifié, « Terminer », listes de référence). Le sous-menu HACCP est masqué sur la tablette. Présentation ALTAIR, inspirée de l'organisation des applications HACCP sur tablette, sans en reprendre le nom ni l'apparence.
- **Code à 4 chiffres au choix** (`/pointeuse/codes`) : « Je fixe les codes moi-même » (par défaut) ou « Chaque salarié choisit son code » ; le salarié le choisit alors dans Mon profil (espace salarié ou accès HACCP seul). Le responsable garde la main pour le remplacer ou le supprimer ; le code n'est jamais journalisé (`clock.pin_self_set`, `clock.pin_policy`). Colonne `clock_qr_settings.pin_by_employee` (migration 0119).
- **Accès salarié cumulables** : cases « Espace salarié », « HACCP », « RH et planning » (une, deux ou les trois) sur la fiche ; traduites en rôle de base (rh, staff ou cuisine) plus accès ajoutés / retirés sur l'adhésion, sans nouveau modèle de droits. Les anciens choix uniques donnent exactement les mêmes droits qu'avant. On ne donne ni ne retire des droits qu'on n'a pas soi-même.
- **Accès en groupe** (`/equipe`) : colonne « Accès », case à cocher pour chaque salarié présent avec un e-mail et sans accès, mêmes cases d'accès pour tous ; chaque salarié est traité séparément (lien d'invitation à transmettre ou e-mail envoyé, refus expliqué sans bloquer les autres).
### Tests
- `staff-access-multi.test.ts` (cases cumulables, droits du donneur, accès en groupe, code fixé ou choisi), `access-parts.test.ts` (traduction en droits, compteurs de l'accueil).
## [0.162.0] — 01/12/2026 — Registres sans papier, calendrier fiscal et social, qualité des plats, liste d'attente
### Ajouté
- **Registres** (`/conformite/registres`) : EPI remis (salarié, quantité, taille), exercices incendie (participants, durée, résultat), contrôles réglementaires réels, attestations de vigilance. **Contrôles remplis tout seuls** depuis les rapports datés rangés dans Documents (lignes « Sécurité et contrôles », dératisation, analyses, catégorie « Contrôles réglementaires »), une seule fois par document. **Vigilance** : fournisseurs dont les achats HT des 12 derniers mois (factures moins avoirs) atteignent 5 000 € HT repérés automatiquement, état de la dernière attestation URSSAF (6 mois). Prochaine échéance proposée selon une périodicité sourcée (R4227-39, règlement ERP, D8222-5), modifiable, **à valider par un professionnel**. Jamais supprimé : annulation avec motif.
- **Immobilisations et crédit-bail** (onglet des registres, `finance.view`, écriture `purchases.manage`) : factures d'au moins 500 € HT sans denrées ni boissons (Achats) et factures Pennylane rangées dans une catégorie d'immobilisation **proposées automatiquement** ; amortissement linéaire indicatif (prorata 30/360, par exercice), valeur nette, dotation de l'exercice, loyers restants et option d'achat ; sortie du registre avec motif.
- **Calendrier fiscal et social** (`/conformite/calendrier`) : TVA (régime et jour de Banque › Trésorerie), DSN et cotisations (le 5 ou le 15 selon l'effectif), acomptes et solde d'impôt sur les sociétés, CFE, comptes annuels, sur 12 mois ; réglages par société (mois de clôture, IS, jour de DSN) ; « Donnée manquante » quand un réglage manque ; export **.ics** avec rappel 3 jours avant. Effectif calculé depuis Équipe (hors dirigeants et stagiaires), seuils CSE (11), OETH (20), règlement intérieur, DSN le 5, participation, BDESE (50), durées de conservation (14 familles de documents). Toutes les règles citent leur référence et sont **à faire valider**.
- **Contrôle qualité des plats** (`/haccp/qualite`, saisie `haccp.record` donc cuisiniers et tablette HACCP) : poids pesé, dressage, température, photo ; verdict calculé contre le poids de portion de la fiche (tolérance 5 % par défaut, réglable par plat, `recipes.manage`) ; régularité par plat sur 30 jours.
- **Liste d'attente des réservations** (`/reservations/attente`) : inscription (jour, plage horaire, couverts, téléphone ou e-mail) ; **à chaque annulation, la place est proposée par e-mail** à la première inscription qui convient (ordre d'inscription), réglable par établissement ; places encore libres signalées ; réservation en un clic.
- **Alertes** : registres (exercice d'évacuation à refaire, contrôle échu, attestation de vigilance à obtenir) et échéances fiscales et sociales des 7 prochains jours. Synthèse des registres sur la page Conformité.
### Technique
- Migration 0118 (`registres_administration`) : tables `register_entries`, `fixed_assets`, `dish_quality_checks`, `reservation_waitlist` ; colonnes `companies.calendar_settings`, `recipes.portion_weight_g`, `quality_tolerance_pct`, `plating_standard`, `reservation_settings.waitlist_auto_offer`. Règles pures `src/lib/admin/` (registres, immobilisations, calendrier) et `src/lib/quality/dish.ts`. ADR-173, ADR-174, K-275 à K-277.
- Les formations par salarié restent au module Équipe (fil « recrutement et tableaux de bord ») : l'onglet des registres y renvoie.
### Tests
- Unitaires `admin-registers` (périodicités, vigilance, amortissement au centime, crédit-bail, échéances, seuils, .ics, grammage, liste d'attente) ; intégration `registres-administration` (droits et isolation, contrôles depuis Documents, vigilance depuis les achats, immobilisations proposées, calendrier, alertes, qualité, place proposée à l'annulation).

## [0.161.0] — 01/12/2026 — Équipe (recrutement, intégration, formations, entretiens, compétences), flux entre sociétés, accueil par fonction
### Ajouté
- **Recrutement** (`/equipe/recrutement`) : postes à pourvoir, candidats par étape (nouvelle, présélection, entretien, essai, proposition, embauché, non retenu, a renoncé), entretien daté, appréciation, notes, source ; indicateurs (en cours, embauches, délai moyen d'embauche, « Donnée manquante » sans embauche). **Embaucher** = fiche salarié créée (identité et contact repris), poste « pourvu », parcours d'intégration démarré à la date d'arrivée. Effacement à la demande ; candidatures non retenues signalées après 2 ans sans contact (référentiel CNIL recrutement) avec effacement groupé.
- **Intégration** (`/equipe/integration`) : modèle d'étapes de l'organisation (12 étapes proposées, modifiables, par équipe, délai en jours), parcours par salarié avec retards ; **contrôles automatiques** : DPAE enregistrée, contrat signé (signature électronique ou contrat déposé), espace salarié ouvert, code de pointage, visite d'information et de prévention renseignée, formation hygiène enregistrée (jamais décochés automatiquement, audit « auto »). Nouveaux arrivants des 60 derniers jours sans parcours listés « à démarrer ».
- **Formations** (`/equipe/formations`) : par salarié, prévues ou réalisées, catégorie, organisme, durée, coût, financement, **attestation rangée dans les documents du salarié** (nouvelle catégorie « Attestation de formation ») ; échéance proposée quand une règle publique existe (SST 24 mois, permis d'exploitation 10 ans), états à jour / à renouveler (60 j) / expirée ; un recyclage remplace l'ancienne pour les alertes. Le fil Administration y renvoie pour son registre (`trainingsRegister`).
- **Entretiens** (`/equipe/entretiens`, droit `team.manage`) : échéances par salarié selon la loi n° 2025-989 du 24/10/2025 (entretien de parcours professionnel dans l'année de l'embauche puis tous les 4 ans, état des lieux tous les 8 ans), entretien annuel proposé si l'organisation en pratique ; planification, compte rendu, **PDF remis au salarié** (catégorie « Compte rendu d'entretien »).
- **Compétences** (`/equipe/competences`) : référentiel proposé (12 compétences salle et cuisine), grille salariés × compétences (0 à 4), couverture et **postes fragiles** (moins de 2 personnes autonomes).
- Fiche salarié : carte **Parcours** (intégration, formations, prochain entretien, postes tenus). Onglets Équipe.
- **Flux entre sociétés liées** (`/groupe/flux`) : refacturations, prestations de direction, loyers, ventes, intérêts, dividendes, prêts, comptes courants ; **repérage automatique** des factures d'achat dont le fournisseur est une société du groupe (SIREN, TVA ou nom) et des opérations bancaires qui en nomment une, acceptées ou ignorées d'un clic ; montants internes à éliminer (chiffre d'affaires et charges internes, dividendes internes) et encours prêts / comptes courants, **à valider par l'expert-comptable** ; carte sur `/groupe`. Droits : lecture `finance.view`, écriture `bank.manage`, accès à tous les établissements.
- **Centre de commande par fonction et personnalisable** (`/tableau-de-bord`) : Complet (défaut, inchangé), Direction, Finance, Exploitation, Cuisine, RH, Marketing ; blocs affichés et ordre par personne ; seuls les blocs permis par le rôle s'affichent ; tuile **Équipe**.
### Technique
- Migration 0117 (`developpement_equipe_flux_groupe`) : `job_openings`, `candidates`, `onboarding_steps`, `onboarding_items`, `employee_trainings`, `employee_reviews`, `skills`, `employee_skills`, `intercompany_flows`, `dashboard_layouts`. Services `team-development.ts`, `intercompany.ts`, `dashboard-layout.ts` ; règles `src/lib/team/development.ts`, `src/lib/group/intercompany.ts`, `src/lib/dashboard/layouts.ts`. ADR-170 à ADR-172, K-271 à K-274.
### Tests
- Unitaires `team-development`, `intercompany`, `dashboard-layouts` ; intégration `team-development`, `intercompany`, `dashboard-layout`.
## [0.160.0] — 01/12/2026 — ALTAIR Mail : boîtes Gmail reliées, boîte de réception commune, factures reçues
### Ajouté
- **Boîtes Gmail reliées par OAuth** (`/boite-mail/boites`, `/connect/oauth/gmail`) : une ou plusieurs boîtes par organisation, boîte d'un établissement ou de toute l'organisation, code d'autorisation + PKCE, scope `gmail.readonly` (lecture seule), même adresse de retour que la connexion Google (`/connect/oauth/google/retour`, reconnue par le cookie et l'état) : aucune nouvelle adresse à déclarer chez Google. Jetons chiffrés, renouvelés et ré-enregistrés chiffrés. Lecture des 30 derniers jours à la connexion, puis toutes les 30 minutes par le planificateur (40 e-mails par passage), reprise espacée après une erreur, accès retiré = boîte « en échec » et direction prévenue une fois. Déconnexion : accès révoqué chez Google puis boîte, e-mails et pièces effacés d'ALTAIR (les copies classées restent).
- **Boîte de réception centralisée** (`/boite-mail`) : toutes les boîtes visibles, filtre par boîte et par type, pagination, non lus dans ALTAIR ; e-mail affiché en texte seulement (HTML réduit au texte, jamais interprété) ; spam, corbeille, brouillons et envoyés ignorés.
- **Tri par règles fixes** (`src/lib/mail/classify.ts`, sans IA) : facture, devis, attestation ou rapport, réservation ou groupe, commande ou livraison.
- **Factures et pièces reçues** (`/boite-mail/factures`) : PDF et photos de factures, devis et attestations gardés (4,5 Mo au plus, logos et signatures ignorés), lus par le lecteur de la maintenance (Factur-X puis texte du PDF) ; rapprochement avec Pennylane (même numéro, sinon même tiers + même TTC + date à 15 jours, une seule possible), fournisseurs ALTAIR (SIRET ou nom) et pannes dont le devis validé attend sa facture. Vérification par une personne (établissement, type, fournisseur, numéro, date, HT, TTC), **classement dans Documents**, **rattachement à une panne**, ignorer ou remettre à vérifier. Rien n'est écrit dans Pennylane.
- **Déclencheurs** : facture reçue → notification « à vérifier » ; attestation reçue → « à classer dans Documents » ; boîte en échec → alerte. Nouveau sujet « Boîte mail » du centre de notifications (cloche, e-mail, push). Au-delà de 5 pièces d'un coup, une seule notification récapitulative.
- Droits `mail.view` (propriétaire, administrateur, directeur, comptable, responsable) et `mail.manage` (propriétaire, administrateur, directeur, comptable) ; une boîte d'organisation n'est visible que des personnes ayant accès à tous les établissements.
- « Comptes à relier » : ligne « Boîte mail (factures reçues) » ; centre des intégrations : connecteur `gmail_inbox` documenté et daté (01/12/2026).
- Migration `0116_courrier_gmail` (tables `mail_accounts`, `mail_messages`, `mail_documents`).
### En attente
- Validation de l'application Google pour le scope restreint `gmail.readonly` (vidéo, justification, évaluation de sécurité CASA annuelle) : en mode test, adresses testeuses seulement et accès valable 7 jours (K-270).
- Outlook (Microsoft Graph), réponses et modèles d'e-mails, envois programmés, réponses par IA, transmission à Pennylane (écriture non ouverte).
### Tests
- `tests/unit/mail-gmail.test.ts` (analyse MIME Gmail, tri), `tests/integration/mailbox.test.ts` (connexion, lecture, rapprochements, notifications, vérification, classement, rattachement, accès retiré, déconnexion, droits).

## [0.159.0] — 01/12/2026 — HACCP : suivi par jour, rafale, historique
### Ajouté
- **Suivi par jour** (`/haccp/suivi`) : sur 7 jours (navigation semaine par semaine), fait / prévu par module, calculé sans saisie : relevés de température (comptés jusqu'au nombre prévu par équipement), nettoyage quotidien (« chaque jour » et « après chaque service »), check-lists ; contrôles d'huile et étiquettes en nombre (aucun objectif paramétré). Jour sans personne au planning (alors que l'établissement en a un) marqué fermé.
- **Traçabilité en rafale** : mode « Rafale » sur `/haccp/tracabilite`, chaque photo d'étiquette est enregistrée aussitôt sans choisir le produit (« Étiquette à identifier ») ; bouton « Compléter » : un enregistrement détaillé reprend la photo d'origine et l'étiquette en rafale est annulée avec le motif « Complétée » (aucune modification d'un enregistrement HACCP). Ouvert au rôle Cuisine (`haccp.record`).
- **Historique** (`/haccp/historique`) : un module à la fois (relevés, traçabilité, nettoyage, check-lists, huiles, températures produit), période, recherche sans accents, export Excel (CSV « ; », UTF-8).
- **Filtre par zone** sur la tournée des relevés (zone = emplacement de l'équipement, ex. Cuisine, Sous-sol) ; une saisie hors plage reste affichée tant que l'action corrective n'est pas notée.
### Non repris
- Modifier l'historique ou les dates de saisie : un enregistrement HACCP ALTAIR ne se modifie jamais, il s'annule avec un motif (preuve en cas de contrôle).
### Tests
- `haccp-tablet.test.ts` (historique, suivi par jour, rafale complétée) ; scénario e2e « HACCP comme sur tablette ».
## [0.158.0] — 01/12/2026 — Cycle complet d'une panne et coûts de maintenance
### Ajouté
- **Panne signalée = responsables prévenus** : la direction (droit « valider les devis ») et les responsables maintenance de l'établissement reçoivent une notification (nouveau sujet « Pannes et réparations » du centre de notifications : cloche, e-mail, téléphone ; SMS désactivé par défaut). La personne qui a signalé est prévenue quand la panne est réparée.
- **Devis du réparateur** (fiche de la panne) : PDF ou photo déposé, **PDF lu automatiquement sur le serveur** (facture électronique Factur-X intégrée, sinon texte du PDF : totaux HT, TVA, TTC, numéro, date, SIRET), la saisie l'emporte toujours ; plusieurs devis possibles. **Validation ou refus par la direction** (nouveau droit `maintenance.approve`, propriétaire, administrateur et directeur) : valider un devis refuse les autres devis en attente ; refus avec motif. Devis à valider sur `/maintenance` et dans les Alertes.
- **Facture rattachée automatiquement** : après chaque lecture Pennylane et à la validation d'un devis, la facture fournisseur Pennylane du **même réparateur** dont le montant est **à 10 % près du devis validé** est rattachée à la panne, **seulement s'il n'y en a qu'une** (sinon proposée en un clic avec la raison). Sinon : PDF de la facture déposé et lu, ou montant saisi. Une mauvaise facture se détache avec un motif et n'est plus jamais rattachée automatiquement.
- **Étapes de la panne** : signalée → devis reçu → devis validé → réparée → facture rattachée (clôturée) ; « réparée, facture attendue » tant qu'un devis validé n'a pas sa facture.
- **Coûts de maintenance** (`/maintenance/couts`) : total de l'année comparé à la même période N-1, mois en cours, réparations engagées (devis validés sans facture), part du chiffre d'affaires HT ; par mois (graphique et tableau avec N-1), par type (réparations, entretien, contrôles), par réparateur, par équipement et par mois. Avec le droit « finance.view » : écart avec les charges « Nettoyage et maintenance » du résultat estimé.
- Fiche équipement : factures de l'équipement et ajout d'une facture d'entretien ou de contrôle.
### Modifié
- Coût sur 12 mois (registre, fiche équipement, page Maintenance) : factures rattachées + interventions chiffrées dont la panne n'a pas de facture (**la facture fait foi**, jamais de double comptage).
### Technique
- Migration 0115 (`maintenance_devis_factures`) : tables `maintenance_quotes` (un seul devis validé par panne, jamais supprimé) et `maintenance_invoices` (une pièce Pennylane rattachée une seule fois à la fois ; détachement avec motif ; une facture lue dans Pennylane disparaît avec les pièces à la déconnexion). Dépendance `unpdf` (pdf.js, licence Apache 2.0) pour lire les PDF sans service externe. `src/lib/maintenance/` (lecture des montants, rapprochement, tableau des coûts), `src/lib/services/maintenance-repairs.ts`, route `/maintenance/document/[devis|facture]/[id]`. ADR-150, K-265 à K-267.
### Tests
- Unitaires `maintenance-repairs-rules` (montants à la française, texte de PDF, Factur-X, étapes, rapprochement, tableau des coûts) ; intégration `maintenance-repairs` (notifications, PDF généré lu, droits et isolation, validation, rattachement automatique unique et idempotent, détachement, Factur-X, gardes de suppression, coûts avec N-1, déconnexion Pennylane).
## [0.157.0] — 01/12/2026 — Bouton « Démonstration » : ALTAIR tout relié
### Ajouté
- **Bouton « Démonstration » / « Quitter la démonstration »** dans le bandeau (demande du porteur), réservé au super-administrateur (`users.platform_admin`) : ouvre une organisation de démonstration personnelle (`is_demo = true`, adresse `altair-demo-u-<utilisateur>-<jour>-…`), créée et remplie au premier clic du jour (environ 20 s), réutilisée ensuite ; « Quitter » revient à la société de test (sinon la première organisation réelle). Bandeau « Environnement de démonstration » mis à jour.
- **Tout affiché relié** en démonstration : « Comptes à relier » (8 comptes « Relié ») et centre des intégrations (chaque service relié et synchronisé, sans action de synchronisation ni de déconnexion). Affichage seulement : aucune connexion n'est enregistrée, aucun jeton.
- **Contenu de démonstration complet** (`src/lib/demo/showcase.ts`) : ventes au ticket format v2 (produits, serveurs, services, moyens de paiement, remises, offerts) sur les 45 derniers jours et la même période N-1, une ligne par catégorie et par service ailleurs, du 1er janvier N-2 à aujourd'hui inclus ; 9 salariés de plus, plannings validés depuis janvier N-2 et semaines publiées, pointages des 14 derniers jours, coefficient de charges ; factures fournisseurs mensuelles sur 14 mois (6 fournisseurs, 21 produits, hausse de prix), réglées à l'échéance, et leurs copies « Pennylane » ; factures clients ; 20 fiches techniques reliées aux produits vendus ; pertes ; environ 130 avis sur deux ans avec réponses ; publications Instagram et Facebook publiées (statistiques fictives) et planifiées ; tâches cochées ; demandes commerciales gagnées et perdues ; toutes les familles de charges ; relevé bancaire jusqu'au jour même.
### Modifié
- **Démonstration de la CI et du poste local** (`pnpm db:seed-demo`) : même contenu de base déplacé dans `src/lib/demo/build.ts` ; historique des ventes, charges, budgets et banque étendu du 1er janvier N-2 au jour même (les ventes ne couvraient que 95 jours : les comparaisons N-1 et le mois en cours étaient vides le 1er du mois).
### Sécurité
- Aucun e-mail ne part d'une organisation de démonstration (`mail.ts`, comme une organisation suspendue) et aucune notification push (`notification-center.ts`), en plus des refus existants (publications Google, Meta, avis, campagnes).
- Démonstration du jour précédent effacée par le parcours de suppression des sociétés (`purgeScope`), accès retirés et organisation suspendue ; journal d'audit conservé. Démonstration incomplète (erreur pendant le remplissage) : suspendue, jamais ouverte.
### Tests
- Intégration `demo-mode` (refus hors super-administrateur, isolement, historique N-2 → jour, données de chaque module, aucun accès enregistré, tout affiché relié, e-mails coupés, réutilisation le même jour, effacement de la veille, entrée et sortie de session).

## [0.156.0] — 01/12/2026 — Suppression de la dernière société et du dernier établissement
### Modifié
- **Administration** (demande du porteur, qui ne pouvait pas supprimer sa seule société et son seul établissement) : la dernière société d'une organisation, la société qui porte tous ses établissements et le dernier établissement peuvent être supprimés. La règle « jamais le dernier » (v0.122) devient un **avertissement** sur l'écran de confirmation (`data-deletion-last`) ; la confirmation forte (nom exact retapé, puis boîte de confirmation), la liste de ce qui sera effacé, l'effacement en une transaction et l'audit sont inchangés. Droits inchangés : propriétaire avec accès complet, ou super-administrateur de la plateforme dans une organisation de test.
- **Compte sans établissement** : l'organisation, les comptes et les accès restent. `loadScope` conduit la direction (`structure.manage`) vers `/administration?vide=1` (bandeau « Votre compte n'a plus aucun établissement ») et les autres vers leur profil ; l'accueil garde son état vide « Créer une société et un établissement ».
### Tests
- Intégration `establishment-deletion` et `company-deletion` : le dernier établissement et la dernière société sont signalés (`isLast`) puis effacés avec toutes leurs données, l'organisation, les membres et l'organisation voisine restent, une nouvelle société peut être créée.

## [0.155.0] — 01/12/2026 — Documents : la liste des pièces est prête
### Ajouté
- **Pièces de l'établissement** en tête de `/documents` : 31 lignes en 6 rubriques (société, licences, sécurité et contrôles, hygiène, personnel, caisse et impôts), reprises du cahier des charges et des rubriques de contrôle, **à valider par un professionnel** (ni officielles ni exhaustives, aucune déclarée obligatoire, aucune périodicité inventée). Barre « N / M pièces fournies », état par ligne (à fournir, fourni, échéance proche, échu, fichier manquant).
- **Dépôt par glisser-déposer** (ou choix du fichier, appareil photo sur téléphone) : le document est créé avec sa catégorie et son intitulé, ou mis à jour (nouvelle version du fichier), ou renouvelé si l'échéance est plus lointaine (l'ancien est archivé).
- **Échéance lue dans le PDF** (`date-detect.ts`) quand un mot l'annonce (« valable jusqu'au », « prochaine vérification », « échéance »…), notée « à vérifier » ; date du document lue de même. Une date isolée n'est jamais prise pour une échéance ; photos et scans non lus (pas d'OCR). Les rappels existants s'appliquent.
- **Lien avec la conformité** : une ligne qui correspond au référentiel (licence, terrasse, Sacem, registre de sécurité, vérifications, accessibilité, PMS, formation hygiène, déclaration sanitaire, biodéchets, caisse, CFE, vidéoprotection) range le fichier comme justificatif quand l'utilisateur gère la conformité ; résumé « Pièces de l'établissement » sur `/conformite` ; les pièces sont dans le dossier S.O.S. contrôle par leur catégorie. Pièces produites par ALTAIR (DUERP, registre du personnel, affichages, HACCP) : lien vers leur module.
### Sécurité
- `documents.view` / `documents.manage`, catégories à accès restreint réservées (banque, impôts) ; écritures auditées par les services Documents et Conformité. Un seul document en cours par ligne et par établissement (index unique partiel).
### Technique
- Migration 0114 (`business_documents.checklist_code`). ADR-166, K-262.
### Tests
- `document-checklist.test.ts`, `document-checklist-rules.test.ts`, scénario e2e « pièces de l'établissement ».

## [0.154.0] — 01/12/2026 — Tablettes de l'établissement : borne de pointage et tablette HACCP
### Ajouté
- **Tablettes** (`/tablettes`, demande du porteur : une tablette de pointage, une tablette HACCP, pour chaque restaurant inscrit) : création par un responsable (`clock.manage` pour la borne, `haccp.manage` pour la tablette HACCP), code d'appairage de 8 caractères à usage unique valable 15 minutes, avec lien et QR code ; liste des tablettes (appairée, vue le…, code en attente ou expiré), « Réappairer » (l'ancienne tablette est déconnectée), « Retirer » (accès coupé aussitôt). Liens depuis la Pointeuse et l'HACCP.
- **Écran `/tablette`** (sans compte connecté) : appairage par code ; **borne de pointage** plein écran (code PIN, file hors ligne et QR code de la v0.101 inchangés) ; **tablette HACCP** : choix du nom, code PIN, puis l'HACCP seul avec un bandeau « Terminer » et fermeture automatique après 3 minutes sans toucher l'écran.
- **Photo au pointage** (facultative, par borne) : caméra frontale pendant la saisie du code, JPEG réduit à 320 px (300 Ko au plus, type vérifié sur le contenu), visible du responsable depuis la pointeuse du jour (`/pointeuse/photo/[id]`), effacée après 31 jours. Aucune reconnaissance faciale. Sans caméra, le pointage se fait sans photo.
- **Guide d'installation** (`/aide/applications`) : application salarié sur chaque téléphone (accès salarié, icône sur l'écran d'accueil, notifications), borne et tablette HACCP pas à pas (appairage, plein écran, Accès guidé sur iPad, épinglage sur Android). Bouton « Installer l'application » quand le navigateur le propose (Chrome, Edge).
### Sécurité
- La tablette garde un jeton dans un cookie `HttpOnly` (seule son empreinte est en base) ; l'appairage ferme le compte éventuellement ouvert sur le navigateur. Une session de tablette n'existe que sur ses pages (`/tablette`, et `/haccp` une fois un salarié identifié) : partout ailleurs, aucune session.
- Borne : droits de la personne qui l'a créée **réduits au seul pointage** dans son établissement. Tablette HACCP : aucun droit sans salarié identifié ; ensuite les droits **du compte du salarié**, réduits à `haccp.view` et `haccp.record` dans l'établissement de la tablette, pendant 10 minutes glissantes. Un salarié sans accès ALTAIR (compte relié à sa fiche) ne peut pas s'identifier : ses relevés ne porteraient pas son nom.
- Si la personne qui a créé la tablette perd le droit de la gérer (départ, rôle changé, établissement retiré), la tablette cesse de fonctionner. Code PIN : même blocage après 5 erreurs que la borne (vérification extraite dans `verifyEmployeePin`).
### Technique
- Migration 0113 (`tablettes`) : tables `tablet_devices` et `clock_event_photos`. `src/lib/services/tablets.ts`, `currentTablet` / `tabletAsSession` dans `src/lib/auth/session.ts`. ADR-165, K-259 à K-261.
### Tests
- Intégration `tablets` : droits et isolation, code à usage unique et expiré, réappairage et retrait, créateur privé de ses droits, droits réduits de la borne, photo (type, taille, lecture réservée au responsable), tablette HACCP (aucun droit sans salarié, salarié sans compte refusé, droits du salarié réduits, fenêtre de 10 minutes glissante, « Terminer »), pages ouvertes.
## [0.153.0] — 01/12/2026 — Référencement : catalogue de 36 sites, paginé
### Ajouté
- **Référencement › Où inscrire le restaurant** (`/referencement#sites`, demande du porteur) : catalogue de 36 sites vérifiés sur le web le 01/12/2026 (`src/lib/seo/directories.ts`), en 7 catégories (moteurs et cartes, avis et guides, réservation, livraison et anti-gaspi, réseaux sociaux, annuaires, presse et sorties à Paris). Liste au format existant, **paginée par 10** (page 1, 2, 3, 4), filtres par catégorie et par état.
- Par site : utilité, coût (gratuit, gratuit + options, abonnement, commission, sélection par la rédaction), étapes d'inscription, lien officiel, état de l'API, et **informations de la fiche prêtes à copier** (champs demandés par le site ; « Donnée manquante » si absente).
- **État suivi automatiquement** : « Inscrit (détecté) » quand un autre module le prouve (lien enregistré dans la fiche, lien TheFork/OpenTable/Zenchef du bouton Réserver, avis reçus de ce site, fiche Google reliée, page Facebook reliée) ; « Fiche à mettre à jour » dès que nom, adresse, téléphone ou site changent après une confirmation ; nouvel état « Non concerné ». Les présences détectées comptent dans le score de visibilité.
### Technique
- Migration 0112 (`referencement_non_concerne`) : statut `non_concerne` sur `seo_listings`. `DIRECTORIES` (rules.ts) = catalogue complet. Composant `CopyButton`. ADR-164, K-257, K-258.
### Tests
- Unitaires `seo-directories` (catalogue, pagination, états, détection) ; intégration `seo` (détection, non concerné, droits) ; e2e : libellés, page 2, filtre « Livraison ».

## [0.152.0] — 01/12/2026 — Menu : « Intelligence », « Tâches » et « Marketing » retirées
### Modifié
- **« Intelligence » n'apparaît plus dans le menu** ni dans la liste des modules (demande du porteur). Les calculs restent en place pour les autres modules : recommandations lues par l'assistant, propositions de prix et e-mails de négociation déjà préparés, lecture des bons de livraison et textes des actualités Google avec la clé Anthropic. Les écrans existants restent ouverts par leur adresse et depuis Connexions (réglage de la clé), rien n'est supprimé.
- **« Tâches » n'apparaît plus dans le menu** (Opérations) ni dans la liste des modules (demande du porteur). Les tâches continuent de fonctionner là où elles servent : « Tâches du jour » dans l'espace des employés et du compte Cuisine, carte « Tâches du jour » de l'HACCP, « Mon service », alertes de tâches en retard (qui mènent toujours à la page).
- **« Marketing » (campagnes e-mail) n'apparaît plus dans le menu** (Croissance) ni dans la liste des modules (demande du porteur). Studio, Réseaux sociaux, Réputation (avis Google) et Référencement restent dans le menu : ils n'en dépendent pas. Les campagnes restent ouvertes depuis Clients (fidélité, analyse : « Préparer une campagne ») et par leur adresse.
- Technique : champ `hidden` dans `src/lib/modules/registry.ts` (`visibleModules()` pour le menu et la liste des modules) ; les modules masqués restent connus pour les pages, les retours d'usage et les idées.

## [0.151.0] — 01/12/2026 — Supprimer un relevé bancaire
### Ajouté
- **Supprimer un relevé importé** (Banque › Importer un relevé › « Relevés importés ») : ses opérations disparaissent de la trésorerie, du tableau de bord, des rapports et des exports ; une facture que ce relevé avait marquée payée par rapprochement redevient à payer (une facture marquée payée à la main n'est pas touchée) ; le fichier peut être réimporté.
- **Supprimer un compte bancaire** avec ses relevés et ses opérations (Comptes et règles, confirmation demandée).
### Corrigé
- Signalé par le porteur : des chiffres d'un relevé « supprimé » restaient visibles. Les opérations d'un compte archivé ne comptent plus dans la liste des opérations, la répartition par catégorie, l'estimation des encaissements, le rapport de gestion ni l'export bancaire.
### Sécurité
- Suppressions réservées au droit « bank.manage », limitées à l'organisation et aux établissements de la personne, tracées à l'audit (`bank.import_delete`, `bank_account.delete`) avec le fichier, son empreinte et les montants retirés.
### Tests
- `bank-delete.test.ts` (intégration : solde, tableau de bord, facture remise à payer, réimport, compte archivé, suppression du compte, droits).
- e2e : le message « Relevé supprimé » est affiché par la page (la ligne supprimée emportait son message).

## [0.150.0] — 01/12/2026 — Clôture de caisse par serveur ; plus de check-lists d'ouverture et de fermeture
### Ajouté (demande du porteur : « comptage de caisse juste chaque soir »)
- **Clôture des caisses serveurs** (Service › Caisse) : un serveur par ligne avec sa caisse par catégorie **Groupe, CB, Espèces** (et « Autres » s'il y en a) et son **total**, puis la ligne **« Total clôture caisse »** qui additionne automatiquement tout le monde. Montants en décimal exact ; un serveur sans caisse connue affiche « Donnée manquante », jamais 0. Pas de fond de caisse.
- **Rempli tout seul depuis la caisse** : chaque ticket des ventes importées est rangé sous son serveur et son mode de paiement (lignes de paiement v2 si présentes, sinon mode de paiement de chaque ligne). Quand Cashpad sera relié, ses ventes arriveront par le même chemin : plus rien à noter à la clôture. Cashpad n'est jamais appelé ni modifié.
- **Saisie de secours** par serveur (droit « Compter la caisse ») tant que la caisse n'est pas reliée : une ressaisie remplace la précédente ; si la caisse a aussi les ventes du serveur, l'écart saisie − caisse s'affiche. Annulation par la direction avec motif, jamais de modification ni de suppression (triggers).
- Les serveurs de salle au planning du jour apparaissent même sans vente, pour ne pas oublier une caisse.
- **Rapport de fermeture** : nouvelle ligne « Total clôture caisse (tous les serveurs) ».
### Retiré (demande du porteur : « ça ne sert à rien »)
- **Check-lists d'ouverture et de fermeture** : plus de check-lists types (cuisine et salle), plus d'attribution par le planning dans « Mon service », plus de rappels dans la cloche, plus de lignes « ouverture / fermeture non faites » dans le rapport de fermeture. Les modèles existants d'ouverture ou de fermeture sont **archivés** (jamais supprimés, restaurables depuis HACCP › Check-lists ; l'historique des passages reste consultable).
- Champs « Moment du service » et « Équipe du planning » retirés du formulaire des check-lists ; le moteur de check-lists HACCP (check-lists libres, photo de preuve sur un point) reste disponible.
### Inchangé
- « Mon service » garde les tâches attribuées par le planning, le comptage de caisse (sans fond de caisse), les sorties d'espèces, le cahier de liaison et les incidents.
### Technique
- Migration 0111 : table `waiter_closings` (saisie de secours, triggers annulation seule et sans suppression). Service `src/lib/services/waiter-closings.ts`, règles pures `tillBucket`, `tillsByWaiter`, `tillRecap` dans `src/lib/ops/service.ts`. Montants issus des ventes visibles avec « ventes » et « équipe » (détail par serveur, comme le reporting). ADR-163.
- Migration 0110 (archivage des modèles d'ouverture et de fermeture). Colonnes `moment` / `team` des check-lists conservées sans usage (pas de migration destructive). Démo : une check-list « Contrôles cuisine (démo) » remplace les check-lists types. ADR-162.
### Tests
- Clôture des caisses serveurs : `service-day.test.ts` (caisses depuis les ventes, saisie de secours, récapitulatif, droits, triggers, rapport) et `service-rules.test.ts` (catégories, sommes exactes).
- `service-day.test.ts`, `haccp-routines.test.ts` mis à jour ; `service-reminders.test.ts` supprimé avec le service.

## [0.149.0] — 01/12/2026 — Planning : notes du jour, publication par équipe, échanges de shift retirés
### Ajouté
- **Notes et événements** (table `planning_day_notes`) : une note par jour (livraison, privatisation, événement…) sur une ligne en haut du planning, saisie directement dans la case ; reprise dans le PDF et, une fois la semaine publiée, dans l'espace salarié.
- **Publication par équipe** (`planning_weeks.published_teams`) : « Publier Cuisine » ou « Dépublier Salle » depuis le bandeau de chaque équipe ; les salariés d'une équipe non publiée ne voient pas encore la semaine ; seuls les salariés de l'équipe concernée reçoivent l'e-mail. « Publier la semaine » publie toujours tout.
- **PDF de la version publiée** (`planning_weeks.published_pdf`) : archivé à chaque publication (seulement les équipes publiées), téléchargeable par « PDF publié » ; effacé si la semaine est entièrement dépubliée.
### Retiré
- **Échanges de shift** (v0.121), à la demande du porteur : page `/moi/echanges` et entrée du menu, lien « Échanger » sous chaque shift, alerte « proposition d'échange » de l'espace salarié, section « Échanges de shift » de `/equipe/demandes` (la page devient « Demandes d'absence »), compteur du menu Équipe, e-mails d'échange et expiration automatique du planificateur. Seul le responsable modifie le planning. La table `shift_swaps` est gardée telle quelle (aucune donnée supprimée, ADR-161).
### Sécurité
- `team.manage` pour écrire, `team.view` pour le PDF archivé ; établissement vérifié ; audit `planning.note`, `planning.note_delete`, `planning.publish` / `planning.unpublish` avec l'équipe.
### Technique
- Migration 0109. ADR-160, ADR-161, K-255 ; K-203 clos.
### Tests
- `planning-equipes.test.ts` ; tests des échanges de shift retirés (`staff-app.test.ts`, `geofence.test.ts`) ; scénario e2e « notes du jour, publication par équipe, PDF publié archivé ».
## [0.148.0] — 01/12/2026 — Coût des fiches techniques tiré des factures Pennylane
### Ajouté
- **Prix des articles depuis les factures Pennylane, sans saisie** : chaque ligne des factures fournisseurs lues dans Pennylane est reliée à un article (correspondance déjà confirmée, référence, ou libellé très ressemblant sans concurrent proche), son prix est ramené à l'unité de stock (kg, g, L, pièce, colis via le conditionnement) et devient le dernier prix connu de l'article (source « facture Pennylane »). Le coût de chaque fiche technique suit ainsi chaque nouvelle facture, au jour le jour ; recalcul à chaque synchronisation.
- Page **Achats › Historique des prix › Prix depuis Pennylane** : libellés à confirmer une seule fois (article suggéré, « pas un produit stocké », ou création de l'article en un clic), puis appliqués à toutes les factures suivantes du fournisseur ; dernier prix tiré des factures pour chaque article.
- Historique des prix d'un article et alertes de hausse : les factures Pennylane y figurent.
### Technique
- Migration 0108 (`pennylane_item_prices`, `invoice_label_links`). Règles pures `src/lib/stock/invoice-line-pricing.ts` ; service `pennylane-prices.ts` (appelé par `runPennylaneSync`) ; `lastPrices` et `firstPricesInWindow` lisent la nouvelle source ; à date égale, la facture ou la réception saisie dans ALTAIR l'emporte. Avoirs, frais de port, consignes et remises écartés. ADR-159, K-254.
### Tests
- `invoice-line-pricing.test.ts`, `pennylane-prices.test.ts`.

## [0.147.0] — 30/11/2026 — Références apprises des bons de livraison
### Ajouté
- **Références apprises sans saisie** : à la lecture d'un bon de livraison, une ligne rapprochée par son libellé (ressemblance ≥ 0,85) d'un produit commandé enregistre sa référence sur la fiche si elle y manque : code-barres (EAN/UPC/GTIN, clé de contrôle vérifiée) ou référence fournisseur (fiche sans fournisseur habituel ou chez ce fournisseur). Le bon suivant est reconnu par sa référence, même si le libellé change ; le scan à l'inventaire retrouve aussi le produit.
- Carte « Contrôle fournisseur » : « Appris pour les prochains bons : … ».
### Technique
- Règles pures `src/lib/stock/reference-learning.ts` (rien n'est écrasé ; code déjà porté par un autre produit ou lu sur deux lignes : ignoré). Audit `purchase_item.references_learned`, liste gardée sur la lecture (`extracted.learned`, sans migration). ADR-158.
### Tests
- `reference-learning.test.ts`, `delivery-note-learning.test.ts`.

## [0.146.0] — 30/11/2026 — Historique des prix d'offre (K-120)
### Ajouté
- **Historique des prix d'offre** (`supplier_offer_prices`) : un point à la création, à chaque changement de prix ou de contenu (saisie ou mercuriale importée), reprise du prix courant des offres existantes à la migration ; affiché sous chaque offre (page de prix d'un article) avec la variation en %.
- **Offre modifiée à la main chez le fournisseur habituel** : le prix ramené à l'unité de stock devient le prix catalogue et un changement `manual` est tracé ; la hausse est mesurée et alertée comme une mercuriale importée. Offre d'un autre fournisseur, d'une autre référence ou au contenu non convertible : historique seulement.
### Technique
- Migration 0107 (table et reprise). ADR-157 ; K-120 résolu.
### Tests
- `offer-price-history.test.ts`.

## [0.145.0] — 30/11/2026 — Bon de livraison lu sur le serveur, sans clé d'IA
### Modifié
- **Lecture locale et gratuite par défaut** : la photo ou le PDF du bon de livraison est lu par Tesseract 5 (français + anglais) installé dans l'image du serveur ; un PDF produit par un logiciel est lu directement (`pdftotext -layout`), un PDF scanné est converti en images (`pdftoppm`, 200 dpi, 3 pages au plus). Aucun service externe, aucun coût.
- **Découpage par règles** (`src/lib/ocr/delivery-note-text.ts`) : numéro et date du bon, référence en tête de ligne, libellé (les « 82% » restent dans le nom), unité, et colonnes reconnues par cohérence quantité × prix unitaire = montant au centime ; sinon quantité seule et montant s'il a des centimes. Totaux, TVA, en-têtes et mentions légales écartés ; une ligne sans prix cohérent n'est gardée que si son libellé ressemble à un produit de la commande.
- **Clé Anthropic facultative** : utilisée seulement si elle est active et sous son plafond mensuel ; démonstration, clé absente ou plafond atteint → lecture locale. Le moteur utilisé est enregistré (`extracted.engine`, audit) et affiché sur la commande.
- Rapprochement des libellés : « Œ » et « Æ » ramenés à « oe » et « ae » (« Œufs » ↔ « Oeufs plein air »).
### Technique
- Image Docker : paquets `tesseract-ocr`, `tesseract-ocr-fra`, `tesseract-ocr-eng`, `poppler-utils`. Transport simulé `ALTAIR_OCR_TRANSPORT=mock` (tests, CI). ADR-156 ; K-184 mis à jour.
### Tests
- `delivery-note-text.test.ts` (texte réel d'une photo lue par Tesseract), `delivery-note-ocr.test.ts` (vraie lecture d'une photo de test quand Tesseract est installé), `supplier-control.test.ts` (lecture sans clé), e2e (bon lu sans clé).
## [0.144.0] — 01/12/2026 — Trésorerie automatique depuis Pennylane
### Ajouté
- **Prévision et échéances** (`/banque/tresorerie`) : tout est lu dans Pennylane, en lecture seule, sans saisie. Solde des comptes bancaires Pennylane (nouvelle liste `GET /bank_accounts`, droit « bank_accounts:readonly ») ; secours signalé : relevés importés dans ALTAIR.
- **Classement automatique** des transactions Pennylane des 90 derniers jours : catégorie posée dans Pennylane reconnue, sinon règles ALTAIR (mot du libellé → catégorie).
- **Rapprochement automatique** : transaction ↔ facture fournisseur ou client Pennylane (montant exact, numéro ou nom dans le libellé, échéance) et remise carte ou dépôt d'espèces ↔ journée de ventes de la caisse (exact = sûr ; carte à 3 % près = « commission ? »). Recalculé à chaque affichage, rien n'est écrit dans Pennylane.
- **Prévision 30, 60 ou 90 jours** : solde + factures à payer et à encaisser à leur échéance (retards comptés le premier jour) + flux prévus + encaissements de ventes estimés (moyenne par jour de la semaine) + **TVA estimée** à son échéance.
- **Échéancier** fournisseurs, clients, TVA et flux prévus ; **TVA estimée** par période (collectée : caisse + factures clients ; déductible : factures fournisseurs ; extrapolée si la période est en cours) d'après le régime et le jour d'échéance réglés une fois (à confirmer avec l'expert-comptable).
- **Alertes « Trésorerie »** (centre d'alertes, tableau de bord, automatisations) : passage sous le seuil dans les 30 jours, factures fournisseurs ou clients en retard, TVA à payer sous 10 jours, Pennylane non relu depuis 3 jours, 10 transactions ou plus non classées.
### Corrigé
- Une facture client Pennylane en brouillon, annulée, en devis ou en bon de commande n'est plus comptée comme une somme à encaisser.
### Technique
- Migration 0106 (`treasury_settings`, colonnes `tax` et `bank_account_ref` de `pennylane_records`, sorte `bank_account`). `src/lib/bank/cash-rules.ts`, `src/lib/services/cash-position.ts`. Champs Pennylane relus le 30/11/2026 sur la référence officielle. ADR-155, K-252, K-253.
### Tests
- `cash-rules.test.ts` (unitaires), `cash-position.test.ts` (intégration : solde, classement, rapprochements, échéancier, TVA, prévision, alertes, droits, déconnexion).
## [0.143.0] — 01/12/2026 — Météo et occupation hôtelière de Paris
### Ajouté
- **Contexte à Paris** dans Finance › Bénéfice (demande du porteur) : météo du jour (température maximale, pluie) sous chaque jour et son jour comparé ; encadré température maximale moyenne, jours de pluie (≥ 1 mm) et taux d'occupation des hôtels à Paris par mois, pour la période et la période comparée. « Donnée manquante » tant qu'une valeur n'est pas publiée.
- Lecture automatique par le planificateur, au plus une fois par 20 heures après 6 h (nouvel essai 3 heures après un échec) : Météo-France « Données climatologiques de base - quotidiennes » (data.gouv.fr, Licence Ouverte 2.0, station Paris-Montsouris 75114001) et INSEE BDM SDMX (série 010599005). Sans clé ni compte ; Open-Meteo écarté (gratuit seulement hors usage commercial). Désactivable par `ALTAIR_CONTEXT_SYNC=off`.
### Technique
- Migration 0105 (`contexte_meteo_hotels`) : tables `context_observations` et `context_sources`, données publiques communes sans `organization_id` (ADR-154). `src/lib/context/parsers.ts` (pur), `src/lib/services/context-data.ts`. Registre des intégrations : deux fiches « Données publiques » (documentation lue le 01/12/2026, aucun appel réel, K-251).
### Tests
- Unitaires `context-parsers` (SDMX, CSV Météo-France, choix du fichier, résumé) ; intégration `context-data` (lecture simulée, cadence, erreur conservée, aucun appel réseau en test).

## [0.142.0] — 01/12/2026 — Explications en langage simple et pré-bilan
### Ajouté
- **« En clair »** sur Bénéfice et Pré-bilan (FIN-EXPLAIN-001, demande du porteur) : phrases générées par des règles, sans clé d'IA : bénéfice après impôt et part gardée par euro vendu, causes de l'écart avec la période comparée triées par effet (CA, marchandises, masse salariale, autres charges), repères usuels de la restauration (matière 30 %, masse salariale 35 %, prime cost 65 %), meilleure et moins bonne tranche, plat qui rapporte le plus, plat à perte, écart matière > 10 %. Une donnée absente fait taire la phrase.
- **Finance › Pré-bilan** (`/finance/pre-bilan`, FIN-PREBILAN-001) : compte de résultat estimé de l'exercice civil (à date pour l'année en cours) par rubriques du plan comptable (70, 60-603, 61-62 détaillé, 63, 64, résultat d'exploitation, 695, résultat net) avec l'année précédente à date égale et la variation ; mois par mois ; contrôles avant clôture (mois sans vente, postes essentiels vides, inventaire de clôture validé, paramètres d'IS) ; rappel de ce qui reste à l'expert-comptable (amortissements, provisions, financier, exceptionnel, bilan, liasse).
### Technique
- `src/lib/finance/explain.ts` (pur), `src/lib/services/pre-bilan.ts` (réutilise `getOperatingResult` et `getProfitBreakdown`). Pas de migration.
### Tests
- Unitaires `explain` ; intégration `pre-bilan` (rubriques cohérentes au centime, N−1 à date, contrôles, refus).

## [0.141.0] — 01/12/2026 — Bénéfice par plat vendu
### Ajouté
- **Finance › Bénéfice › Ce que rapporte chaque plat vendu** (demande du porteur) : par plat de la carte vendu sur la période (ou le jour en vue heure), quantité, prix moyen HT, CA HT, coût matière d'après la fiche technique (version en vigueur le jour de la vente, derniers prix d'achat connus), marge matière, part de la masse salariale et des autres charges au prorata du CA HT, bénéfice avant impôt, impôt estimé au taux effectif de la période (rien sur une perte), bénéfice après impôt au total et par plat (FIN-PROFIT-005). Écart entre coût théorique des fiches et coût des marchandises réel ; produits vendus sans fiche signalés. Droits : `finance.view`, `sales.view`, `recipes.view`.
- Le coût des fiches suit les factures Pennylane dès que la source « pennylane » des derniers prix (fil stocks et fiches techniques, PR #117) est intégrée : aucune saisie.
### Technique
- `src/lib/finance/dish-profit.ts` (pur), `getDishProfits` dans `src/lib/services/profit.ts` (réutilise `menuEngineering`). Pas de migration.
### Tests
- Unitaires `dish-profit` (entrecôte-frites, impôt nul sur une perte, écart matière, Donnée manquante) ; intégration dans `theoretical-stock`.

## [0.140.0] — 01/12/2026 — Objectifs du budget calculés depuis l'historique
### Ajouté
- **Finance › Budget › Objectifs automatiques depuis l'historique** (demande du porteur) : base au choix (même mois de l'année précédente ou mois précédent) et évolution en % (−90 à +500) ; CA HT et couverts × facteur jours × (1 + g), food, beverage et labor cost au ratio de la base, charges = charges fixes de la base × facteur jours + charges variables × facteur jours × (1 + g) (FIN-BUDGET-002). Aperçu sans enregistrement, puis enregistrement du mois ou de chaque mois jusqu'en décembre depuis son propre mois N−1 (`budget.manage`, audit `budget.from_history`) ; une valeur sans base garde l'objectif déjà saisi.
- **Objectif jour par jour** : CA du même jour de la semaine 364 jours plus tôt × (1 + g) ; un jour sans vente l'an dernier reste « Donnée manquante ».
### Technique
- `src/lib/finance/budget-growth.ts` (pur), `budgetFromHistory` et `applyBudgetFromHistory` dans `src/lib/services/budget.ts` (une lecture de l'enveloppe via `loadOperatingInputs`). Pas de migration.
### Tests
- Unitaires `budget-growth` ; intégration `budget-history` (aperçu N−1 + 10 %, J−364, droits, valeurs sans base conservées, jusqu'en décembre, audit).

## [0.139.0] — 01/12/2026 — Catégories Pennylane rangées automatiquement
### Ajouté
- **Finance › Catégories Pennylane** (`/finance/categories-pennylane`, demande du porteur) : chaque catégorie lue dans Pennylane (factures fournisseurs et opérations bancaires, 12 derniers mois) avec son poste ALTAIR, rangée **automatiquement par son nom** (Food → achats alimentaires, Beverage → boissons, Loyers → loyer, Energie → énergie, Assurance, Logiciels / Abonnement / PTT → télécoms et logiciels, Maintenance / Petit Matériel / Consommable → nettoyage et maintenance, Comptable / Juridique / Prestataire externe → honoraires, Marketing, Amende → autres, rh → personnel), choix manuel en secours (`budget.manage`, audit `pennylane.category.map`) ; « Non catégorisé » et catégories sans poste signalés avec la liste des factures non comptées (FIN-PENNY-001, FIN-PENNY-003).
- **Résultat et bénéfice alimentés par Pennylane** (FIN-PENNY-002) : HT de chaque facture fournisseur ventilé selon les poids de ses catégories ; achats alimentaires et boissons au jour de la facture, autres charges sur le mois de la facture ; jamais en double avec les factures d'achat ou les inventaires ALTAIR ; une charge saisie du même poste et de la même période est remplacée (conservée) ; personnel non ajouté (la masse salariale vient du planning et des contrats) ; avertissement chiffré pour les factures non comptées.
### Modifié
- Synchronisation Pennylane : lecture des catégories des factures fournisseurs (`GET /supplier_invoices/{id}/categories`, 13 mois, 150 par passage, relues tant que « Non catégorisé ») et des catégories embarquées dans les transactions. Déconnexion : correspondances effacées quand plus aucun Pennylane n'est relié dans l'organisation.
### Technique
- `src/lib/pennylane/categories.ts` (pur), `src/lib/services/pennylane-categories.ts`, `pennylaneChargeInputs` dans `reporting.ts`, source de charge `pennylane`. Migration 0104 (`categories_pennylane`) : colonne `pennylane_records.categories`, table `pennylane_category_mappings`. Registre des intégrations mis à jour (documentation lue le 01/12/2026, aucun appel réel). ADR-150, K-247.
### Tests
- Unitaires `pennylane-categories` (18 catégories du pilote, lecture tolérante, HT jamais remplacé par le TTC, poids, Non catégorisé, charges, remplacement) ; intégration `pennylane-categories` (lecture simulée, résultat, choix manuel audité, droits, remplacement d'une charge saisie, déconnexion).

## [0.138.0] — 01/12/2026 — Bénéfice avant et après impôt par heure, jour, semaine et mois
### Ajouté
- **Finance › Bénéfice** (`/finance/benefice`, demande du porteur) : bénéfice avant impôt estimé (CA HT − coût des marchandises − masse salariale chargée − autres charges proratisées), impôt sur les sociétés estimé et bénéfice après impôt, par **heure** (un jour choisi), **jour**, **semaine ISO** ou **mois**, avec total de la période et marge nette. Aucune saisie : tout vient des ventes importées de la caisse, des achats et inventaires, du planning, des pointages et contrats, et des charges (FIN-PROFIT-001).
- **Comparaison au choix** à chaque ligne et sur les cartes : même jour de semaine un an avant (J − 364), même date un an avant, période précédente (mois complet : mois précédent complet) ; écart en euros et en % (FIN-PROFIT-004). Une période sans vente reste « Donnée manquante ».
- **Impôt sur les sociétés estimé** par société (FIN-PROFIT-002) : taux effectif = IS annuel du bénéfice de la période ramené à 365 jours (15 % jusqu'à 42 500 € puis 25 %, art. 219 CGI, valeurs par défaut) ÷ ce bénéfice ; paramètres modifiables (éligibilité au taux réduit, taux, plafond, origine) avec le droit « budget.manage », audités (`company.tax_settings.save` / `reset`), « à valider par l'expert-comptable ».
- **Heure par heure** (FIN-PROFIT-003) : CA de l'heure d'après l'heure des tickets, masse salariale au prorata de la présence de l'équipe (shifts, heures réelles si validées), coût des marchandises au prorata du CA, autres charges réparties sur les heures ouvertes (5 h → 4 h, un service après minuit reste sur son jour), au centime par la méthode du plus fort reste ; ventes sans heure signalées.
### Technique
- `src/lib/finance/profit.ts` (moteur pur), `src/lib/services/profit.ts` ; `getOperatingResult` découpé en `loadOperatingInputs` (une lecture par fenêtre) + `operatingResultFromInputs` (calcul pur d'une sous-période), résultats inchangés ; `listSalesTotals` renvoie l'établissement. Migration 0103 (`benefice_impot`) : colonne `companies.tax_settings`. Module « Bénéfice » au registre. 120 tranches au plus par affichage.
### Tests
- Unitaires `profit` (IS, taux effectif, tranches, semaines ISO, comparaisons, 29 février, ligne de bénéfice, somme de sociétés, présence par heure, répartition au centime, Donnée manquante) ; intégration `profit` (égalité avec le résultat estimé, N-1, heure par heure, limite de tranches, paramètres d'impôt audités et isolés, droits).

## [0.137.0] — 01/12/2026 — DPAE en un clic depuis la fiche salarié
### Ajouté
- **Bouton « Déclarer la DPAE »** (fiche salarié › Contrats, contrat initial, demande du porteur) : la DPAE est préparée depuis la fiche salarié, le contrat et les mentions employeur, **sans ressaisie**, en PDF (rubriques employeur, salarié, embauche, marche à suivre), puis **rangée automatiquement dans le dossier du salarié** (nouvelle catégorie de fichier « DPAE préparée par ALTAIR », confidentielle, non visible du salarié). Le document dit qu'il n'est pas un accusé de réception.
- **Rubriques manquantes listées** avant toute préparation (SIRET, code APE, adresse, service de prévention et de santé au travail, sexe, date, commune et département de naissance, heure d'embauche, date de fin d'un CDD) ; une rubrique vide s'affiche « Donnée manquante », jamais inventée. Le NIR absent ne bloque pas (la date et le lieu de naissance suffisent, à confirmer au dépôt). Stage et dirigeant : « pas de DPAE ».
- **« Ranger l'accusé de réception »** : l'accusé (PDF ou photo) est classé dans le dossier du salarié (catégorie DPAE, visible du salarié) et la DPAE passe à « enregistrée » sur le contrat (date de l'accusé, n° facultatif) ; le dossier numérique passe de « manquant » à « à surveiller » (DPAE préparée) puis « présent ».
- Fiche salarié : **département de naissance** (2 chiffres, 2A/2B, outre-mer, 99 né à l'étranger) ; contrat : **heure d'embauche** (aussi saisissable au moment du clic).
### Sécurité
- **Aucun envoi à l'URSSAF** : branchement « API DPAE » préparé (`src/lib/integrations/dpae.ts`), toujours en mode préparation, même avec des identifiants ; l'envoi réel demandera l'habilitation URSSAF, la lecture du guide d'implémentation et l'accord explicite du porteur. Audit `dpae.prepare` (avec `sentToUrssaf: false`) et `contract.hire_time`, permissions `team.manage`, isolation par organisation et établissement.
### Technique
- Migration 0102 (`dpae_un_clic`) : `employees.birth_department`, `employee_contracts.hire_time` (contraintes de format). `src/lib/team/dpae.ts` (fonctions pures), `src/lib/services/dpae.ts`, `src/app/(app)/equipe/dpae-actions.ts`. Registre des intégrations : « URSSAF : API DPAE » documentée, non vérifiée (fiche data.gouv.fr lue le 01/12/2026). ADR-148, K-243 à K-245.
### Tests
- Unitaires `dpae` (rubriques, manquants, né à l'étranger, nature du contrat, durée d'essai, départements, document, aucun envoi, dossier) ; intégration `dpae` (refus incomplet, droits et isolation, préparation rangée dans le dossier, audit sans envoi, accusé rangé et DPAE enregistrée, avenant et stage).

## [0.136.0] — 30/11/2026 — HACCP automatique
### Ajouté
- **Sondes de température connectées** (`/haccp/sondes`) : une sonde par équipement suivi, jeton propre montré une seule fois (empreinte SHA-256 seule en base), point d'entrée `POST /api/haccp/sondes` (`Authorization: Bearer`, JSON `{ "temperature": "3.4", "measuredAt"? }`). Chaque mesure conservée devient un relevé HACCP signé « Sonde … » (une mesure conforme par intervalle réglable, toute mesure hors plage et tout retour dans la plage gardés). Mesure de démonstration réservée à l'organisation de démonstration. Aucun fabricant intégré ni vérifié (INTEGRATION_REGISTRY).
- **Registre des actions correctives** (`/haccp/actions-correctives`) : ouvert automatiquement par le planificateur (sonde muette depuis 2 h, relevés de température et nettoyage quotidien de la veille incomplets, lot à DLC dépassée encore ouvert sur 60 jours) et par les sondes (une action par épisode hors plage), ou signalé par l'équipe ; clos avec l'action menée (`haccp.record`, donc aussi le rôle « Cuisine »). Jamais supprimé ; repris dans les alertes HACCP (et donc les automatisations) et dans le dossier HACCP en PDF.
- **Planning** : un jour sans personne au planning (alors que l'établissement en a un dans les 7 jours autour) n'ouvre pas d'écart ; le nettoyage dû du jour est réparti entre les personnes de cuisine ou de plonge présentes (tour de rôle, heure limite respectée), « mes postes » sur `/haccp`.
- **Traçabilité reliée au stock** : un contrôle à réception avec produit, DLC et quantité crée le lot à date limite (Stocks › Dates limites) ; pour une commande, le lot déjà créé par la réception de la commande est repris ; ligne non conforme ou livraison refusée : aucun lot. Recherche **« Retrouver un lot »** (`/haccp/tracabilite/lot`) : livraisons, étiquettes et lots du stock par n° de lot ou produit.
- **DLC des produits entamés et des préparations maison** : tirée des étiquettes de traçabilité « Ouverture / entame » ou « Utilisé en production » (champ « DLC après ouverture ») ; carte « Entamés et préparations à DLC » sur `/haccp` (DLC hier, aujourd'hui ou demain) et alerte HACCP (dépassée : danger, du jour : à surveiller), donc reprise par les automatisations. La durée de conservation après ouverture reste celle notée par l'équipe (K-060).
### Technique
- Migration 0101 : `temperature_sensors`, `haccp_corrective_actions` (`dedup_key` unique par organisation), `temperature_readings.sensor_id` (auteur facultatif pour une sonde, contraintes adaptées), `reception_control_lines.quantity` et `stock_lot_id`. ADR-147, K-240 à K-242.
### Tests
- `haccp-auto.test.ts` (intégration : sondes, point d'entrée HTTPS, registre, détection, planning, lots, entamés et préparations), `haccp-automation.test.ts` (règles).
## [0.135.0] — 01/12/2026 — Masse salariale : primes et repas comptés
### Ajouté
- **Primes** dans Finance › Masse salariale (FIN-PAYROLL-014) : salarié, date, libellé, montant brut ; suppression avec motif. Chaque prime s'ajoute au prévu et au réel de son jour, chargée avec le coefficient en vigueur ; une prime à venir entre dans la projection.
- **Repas pris sur place** (avantage en nature) valorisés sans saisie : repas validés au planning × valeur d'un repas, nouveau paramètre versionné « à valider par l'expert-comptable » (aucune valeur par défaut ; sans elle, avertissement avec le nombre de repas non valorisés).
- Figure « Primes et avantages en nature » ; les primes apparaissent dans l'export RGPD du salarié (`primes.csv`).
### Sécurité
- Primes sous « team.sensitive » (direction, comptable) en lecture comme en écriture, audit `payroll.bonus.create` / `payroll.bonus.delete`, organisation et établissement filtrés.
### Technique
- Migration 0100 (`payroll_bonuses`, `payroll_parameters.meal_value`), service `src/lib/services/payroll-bonuses.ts`, `ExtraItem` dans `computePayrollTracking`. K-239.
### Tests
- Unitaires (`payroll-tracking.test.ts`), intégration `payroll-bonuses.test.ts` (repas, primes, projection, audit, droits, isolation), étape e2e.

## [0.134.0] — 01/12/2026 — Masse salariale : prévu et réel, bandeau du planning, salaire calculé, heures majorées
### Ajouté
- **Bandeau du planning** (FIN-PAYROLL-009 à 011), par jour et pour la semaine, recalculé à chaque affichage (donc à chaque modification de shift) : ventes budgétées HT, heures planifiées / heures max (ventes ÷ productivité minimale), heures au-delà du contrat, productivité €/h / minimum, coût estimé des shifts (contrat de chaque salarié, majorations temps partiel +10 % / +25 % et HCR +10 % / +20 % / +50 %, coefficient de charges) et coût des heures supp., coût en % des ventes / maximum (seuil d'alerte).
- **Ventes budgétées sans saisie** : jour saisi, sinon CA prévu de la semaine réparti selon les ventes N-1 du même jour de semaine (à parts égales à défaut), sinon prévision ALTAIR du jour (module Prévisions), sinon budget du mois ÷ jours, sinon ventes N-1 ; saisie par jour facultative dans le bandeau.
- **Productivité minimale** (€ HT / heure) dans les paramètres versionnés de Finance › Masse salariale.
- **Salaire mensuel ⇄ taux horaire** dans la fiche contrat (FIN-PAYROLL-012) : remplir l'un calcule l'autre ; heures payées = durée × 52 ÷ 12 avec heures au-delà de 35 h majorées HCR (35 h = 151,67 h, 39 h = 170,73 h, 42 h = 186,33 h). La conversion d'un salaire mensuel en taux horaire (masse salariale estimée) applique la même règle.
### Sécurité
- Bandeau sous « team.view », ventes N-1 seulement avec « sales.view », saisie des ventes du jour sous « team.manage » avec audit `planning.day_budgets` ; organisation et établissement filtrés.
### Technique
- Migration 0100 (`planning_day_budgets`, `payroll_parameters.min_productivity_ht`). Moteur `src/lib/finance/shift-cost.ts`, service `src/lib/services/planning-strip.ts`, `src/lib/team/salary.ts`, composant `src/components/planning/cost-strip.tsx`. ADR-146, K-237, K-238.
### Tests
- `shift-cost.test.ts` (majorations, temps partiel, 39 h, heures max, productivité, % des ventes, conversions), `planning-strip.test.ts` (intégration : ventes budgétées, audit, droits, isolation) et un scénario e2e.

### Ajouté (suivi prévu / réel)
- **Suivi de la masse salariale** (`/finance/masse-salariale`, §8 « masse salariale prévisionnelle et réelle », FIN-PAYROLL-005 à 008) : masse salariale chargée **prévue** (planning, semaines publiées ou non) et **réelle estimée** (heures validées, sinon pointées, jamais le planning, arrêtée à aujourd'hui), **écart** réel − prévu sur les seuls jours réalisés, **projection** fin de période (réel + planning restant, statut prévisionnel), CA HT importé, **ratio masse salariale / CA** réel et planning, seuil d'alerte, jours au-dessus du seuil. Toutes ces valeurs sont des Figures ; un jour passé sans validation ni pointage n'a pas de réel (« Non confirmé », jamais 0).
- Détail **jour par jour**, **par équipe** (équipe du shift) et **par semaine** ; périodes rapides (cette semaine, semaine prochaine, ce mois, mois précédent) et période libre de 93 jours au plus.
- **Coût chargé sur `/planning`** (K-038) : à côté du coût brut, avec le coefficient en vigueur « à valider par l'expert-comptable », sinon « Donnée manquante ».
### Sécurité
- Droit « finance.view » ; le détail par jour, semaine et équipe exige en plus « team.view » (un montant journalier pourrait révéler un salaire, K-109). Organisation et établissement filtrés (`requireEstablishment`). Lecture seule, aucune écriture.
### Technique
- Moteur pur `src/lib/finance/payroll-tracking.ts`, service `src/lib/services/payroll-tracking.ts`, `weekPerformance().loaded`. Aucune migration. ADR-145, K-235, K-236.
### Tests
- `payroll-tracking.test.ts` (unitaires : prévu, réel, écart, projection, coefficient versionné, taux manquant, brouillon, ratio, seuil, équipes, semaines ; intégration : lecture en base, droits, isolation, coût chargé du planning) et un scénario e2e.

### Modifié (majorations)
- **Majorations dans le suivi prévu / réel** (`/finance/masse-salariale`, FIN-PAYROLL-013) : le coût prévu et le coût réel appliquent désormais les majorations des heures au-delà du contrat, comme le bandeau du planning (temps partiel +10 % / +25 %, HCR +10 % / +20 % / +50 %, heures structurelles 39 h et 42 h), selon la position de chaque heure dans la semaine du salarié. Avertissement avec le nombre d'heures majorées, taux à valider par l'expert-comptable. K-107 réduit.
### Technique (majorations)
- `premiumSegments` partagé entre `shift-cost.ts` et `payroll-tracking.ts` ; le service lit les semaines entamées en entier. Aucune migration.
### Tests (majorations)
- `payroll-tracking.test.ts` : 35 h avec 45 h travaillées, période commencée en milieu de semaine, temps partiel et extra.

- Migration 0084 (valeurs `rh`, `controller`, `purchasing` du type `member_role` ; colonnes `memberships.permissions_added` et `permissions_removed`). Catalogue des libellés `src/lib/auth/permission-catalog.ts`. ADR-124, K-194.

## [0.133.0] — 30/11/2026 — Actualités Google programmées et suggérées par l'IA
### Ajouté
- **Réputation › Actualités Google** (`/reputation/actualites`, demande du porteur) : actualités publiées sur la fiche Google Business Profile de chaque établissement **aux jours choisis** (jours précis de la semaine) **ou N fois par semaine** (jours répartis par ALTAIR), à l'heure choisie. Calendrier des 14 prochains jours, file « à valider », « en échec ou bloquées », publiées des 30 derniers jours ; bandeau d'état honnête (en attente de l'accès API Google, compte Google non relié, fiche non choisie, démonstration, arrêt d'urgence).
- **Préparation automatique** quelques heures avant chaque créneau (12 à 168 h, 48 h par défaut), à partir de faits réels : menu du jour et événements du Studio, fermetures et services modifiés du calendrier des réservations, plats les plus vendus sur 4 semaines, moments de l'année (calendrier fixe), beaux avis récents (extrait sans nom). Sources par rotation (une fermeture passe en premier) ; une source sans donnée est ignorée, rien n'est inventé.
- **Textes proposés par l'IA** (clé Anthropic de l'organisation, plafond mensuel commun à l'assistant et à la lecture des bons de livraison, coût compté) avec la raison de la proposition ; **repli sur les modèles d'ALTAIR** sans clé, en cas d'erreur, de sortie inutilisable ou de plafond atteint. Bouton « Régénérer le texte ».
- **Éditeur** (`/reputation/actualites/[id]`) : type (nouveauté, événement, offre), texte avec compteur sur 1 500 caractères, bouton d'action (Réserver par défaut vers le lien de réservation ALTAIR s'il existe), dates d'événement ou d'offre, code promo, image dessinée depuis un visuel du Studio, aperçu ; Valider, Publier maintenant, Annuler, Nouvel essai, Retirer de Google. Saisie à la main (`/reputation/actualites/nouvelle`).
- **Publication automatique** (`/reputation/actualites/reglages`) : **désactivée par défaut**, activable seulement avec le compte Google relié, la fiche choisie, une organisation réelle et le texte « PUBLIER AUTOMATIQUEMENT » ; la désactiver remet « à valider » les actualités planifiées sans validation.
- Cloche : « N actualités Google à valider » (sujet « Avis clients ») ; alertes en cas de mot interdit ou d'échec définitif.
### Sécurité
- Rien n'est publié : pour une organisation de démonstration ou suspendue, pendant l'arrêt d'urgence des automatisations (relu avant chaque envoi), hors 8 h – 22 h, avec un mot interdit (revérifié juste avant l'envoi), sans application Google configurée, sans compte relié ou sans fiche choisie (« en attente d'accès », aucun essai consommé). 5 essais au plus (15 min, 1 h, 4 h, 12 h), réservation atomique, rapprochement d'une publication interrompue chez Google : jamais de doublon. Audit de chaque action et de chaque essai (au nom de la personne qui a validé ou activé, dont les droits sont relus).
- **Jamais de publication périmée ni non voulue** (revue) : une actualité planifiée ou en échec dont le créneau est dépassé de plus de 24 h, ou dont le jour des faits est passé (menu du jour, fermeture, moment de l'année, fin d'événement), expire avec une alerte au lieu de partir le jour où l'accès Google revient ; un refus Google 403 « droits insuffisants » est un échec avec alerte (seul le quota 0 reste « en attente d'accès ») ; préparation automatique coupée : plus aucune actualité automatique ne part sans validation (et les planifiées repassent « à valider ») ; sources, bouton ou langue changés : idem ; rythme changé : actualités automatiques non validées hors du nouveau rythme annulées ; **une seule actualité par jour** et par établissement (un brouillon déplacé n'est pas doublé) ; une actualité annulée pendant l'envoi (fiche changée, compte déconnecté) le reste et n'est jamais relancée (créée chez Google malgré tout : enregistrée « publiée » pour pouvoir la retirer).
- Préparation : chaque créneau est préparé **au moins** le délai choisi avant lui (la passe quotidienne de 6 h prépare ce qui tomberait avant la passe suivante), y compris pour un créneau du soir avec 12 h de délai.
- Déconnexion ou changement du compte Google, changement de fiche : actualités ouvertes annulées et publication automatique coupée dans la même transaction ; rythme, sources et historique publié conservés.
### Technique
- Migration 0099 (`actualites_google`) : tables `google_post_settings`, `google_posts`. `src/lib/google/business.ts` (localPosts : création, liste, lecture, suppression ; méthodes PATCH et DELETE), `src/lib/google/publishing.ts` (règles communes avec les réponses aux avis), `src/lib/google-posts/rules.ts`, `src/lib/services/google-posts.ts`, `suggestGooglePost` (`src/lib/ai/provider.ts`, transport simulé), passe `runGooglePosts` du planificateur, image servie à Google `/api/google-posts/image/[token]`. ADR-144, K-230 à K-233. Registre des intégrations : publications « documentées, jamais appelées ».
- Suppression d'un établissement ou d'une société : nouvelles tables libellées (et `social_settings`, `social_posts`, jusque-là sans libellé).
### Tests
- Unitaires `google-posts-rules` (créneaux, heure d'été et d'hiver, contrôles, modèles, extrait anonyme, rotation, moments de l'année, lecture de la suggestion) et `google-business-client` (corps LocalPost, appels simulés, erreurs) ; intégration `google-posts` (droits et isolation, verrous de la publication automatique, modèle et IA simulée avec coût, sortie inutilisable, plafond, mots interdits, arrêt d'urgence, démonstration, en attente d'accès sans essai consommé, quota 0, essais et échec final, rapprochement sans doublon, hors horaires, expiration, fin d'accès Google, libellés de suppression, audit) ; e2e : page des actualités et bandeau « en attente d'accès ».

## [0.132.0] — 30/11/2026 — Réponses automatiques aux avis Google
### Ajouté
- **Réputation › Google** (`/reputation/google`) : avec le compte Google relié par le bouton existant « Se connecter avec Google » (Comptes à relier, **une seule connexion Google dans ALTAIR**), choix de la fiche Google par établissement, synchronisation des avis environ toutes les 30 minutes (idempotente, rattachement des avis saisis à la main, réponse Google recopiée, alertes 1 ★ et transmissions 2 ★ de la v0.90 appliquées aux nouveaux avis). Sans compte Google relié, la page renvoie vers ce bouton ; tant que Google n'a pas accordé l'accès, elle affiche « En attente d'accès Google » et les étapes à suivre.
- **Publication automatique des réponses par note** (section « Publication automatique sur Google » de `/reputation/reponses`) : désactivée par défaut, activée par établissement et par note après confirmation saisie (« PUBLIER AUTOMATIQUEMENT »), nouveaux avis seulement, délai réglable par note, publication entre 8 h et 22 h, relecture de l'avis chez Google avant envoi, cinq essais au plus, arrêt d'urgence. Une réponse contenant un mot interdit est bloquée, jamais publiée. Rien n'est publié dans une organisation de démonstration ou suspendue.
- Badges et actions (modifier, annuler, publier au prochain passage) sur `/reputation` et la fiche d'un avis ; « Comptes à relier » renvoie vers `/reputation/google` une fois le compte Google relié.
### Modifié
- **Déconnexion du compte Google** (centre des connexions) : dans la même transaction que l'effacement de l'accès, les réponses prévues sont annulées, les réglages de publication automatique supprimés et les avis lus chez Google retirés d'ALTAIR (avis saisis à la main conservés, détachés). Réservée à une personne ayant accès à tous les établissements.
- **Remplacer le compte Google relié** sans le déconnecter (« Se connecter avec Google » avec un autre compte) : réservé, comme la déconnexion, à une personne ayant accès à tous les établissements ; si le compte change, mêmes effacements que la déconnexion, dans la même transaction (une nouvelle confirmation est exigée). Le même compte relié de nouveau garde ses réglages.
- Comptes Google reliés avant cette version : jamais mis en erreur par le planificateur tant qu'aucune fiche Google n'est choisie ; la personne qui a relié le compte est retrouvée dans le journal.
- `google-account.ts` : la personne qui relie le compte est retenue (`connectedBy`) ; jeton d'accès renouvelé par le jeton de rafraîchissement et ré-enregistré chiffré (`googleAccountAccessToken`) ; le registre indique que les réponses aux avis ne sont publiées que par la publication automatique explicitement activée.
### Sécurité
- Aucun flux OAuth propre à la Réputation (ADR-142) : pas de route de retour ni de table d'états supplémentaire, CSP inchangée. Réglages et publications filtrés par organisation et établissement, chaque écriture journalisée (`writeAudit`) ; le planificateur relit les droits de la personne qui a relié le compte (avis et tous les établissements) et parcourt chaque organisation réelle dont le compte Google est relié.
### Technique
- Migration 0098 (`avis_google_auto`) : colonnes `reviews.external_id/external_name/external_updated_at/reply_origin`, tables `review_autopublish`, `review_publications`. `src/lib/google/business.ts` (client sans OAuth), `src/lib/services/google-business.ts`, `google-connection.ts`, `google-review-cleanup.ts`, `review-autopublish.ts`, passe `runGoogleReviews` du planificateur. Registre des intégrations daté du 30/11/2026. ADR-141 à ADR-143, K-221 à K-229.
### Tests
- Unitaires `google-business-client` ; intégration `google-reviews` (Google toujours simulé ; compte relié par le flux « Se connecter avec Google » : renouvellement du jeton enregistré chiffré, idempotence, alertes, publication par note, mots interdits, arrêt d'urgence, démonstration, nouveaux essais, organisation sans compte Google ignorée, deux organisations isolées, déconnexion qui annule les publications et efface les réglages, audit).
## [0.131.0] — 30/11/2026 — Résumé du groupe par SMS
### Ajouté
- **Résumé du groupe par SMS et sur le téléphone** (demande du porteur) : nouveau sujet « Résumé du groupe » du centre de notifications (cloche, push, **SMS activé par défaut**). À chaque envoi programmé du résumé, les membres de l'équipe destinataires reçoivent, selon leurs choix, un SMS court : chiffre d'affaires HT de l'ensemble et son évolution, alertes urgentes, lien vers le tableau de bord (« Donnée manquante » si le CA n'est pas connu). L'e-mail reste réglé par la liste des destinataires.
- `dispatchNotification` accepte un modèle de SMS préparé par le module (un modèle personnalisé par l'organisation l'emporte).
### Notes
- SMS toujours simulés (aucun prestataire choisi) : rien n'est envoyé ni facturé, l'historique l'indique « Simulé ». Les adresses saisies hors équipe ne reçoivent que l'e-mail.

## [0.130.0] — 30/11/2026 — Centre de notifications
### Ajouté
- **Centre de notifications unique** pour tous les modules (`dispatchNotification`) : cloche, e-mail (file Gmail existante), **push** sur téléphone et ordinateur (application installée ou navigateur, Web Push) et **SMS** par adaptateur de prestataire. Sujets : planning, congés et absences, alertes et automatisations, rapports programmés, réservations en ligne, avis clients, mes idées, idées et entraide, tests.
- **Mes préférences** (`/notifications/preferences`) : interrupteur par sujet et par canal, pour soi seulement ; canaux réglés ailleurs signalés avec leur lien (e-mails des automatisations, des rapports, des alertes d'avis). Activation du push sur l'appareil, liste et retrait des appareils, numéro de portable pour les SMS, notification d'essai.
- **Historique des envois** (`/notifications/historique`) : chaque notification canal par canal (envoyé, en attente, échec, simulé, désactivé, canal indisponible), filtre par canal ; vue de toute l'équipe et compteurs sur 30 jours pour la direction. Le texte complet n'est pas conservé ; effacé après 180 jours.
- **Modèles** (`/notifications/modeles`, droit « members.manage ») : objet et texte de l'e-mail, du push et du SMS par sujet, variables `{{prenom}}`, `{{titre}}`, `{{message}}`, `{{lien}}`, `{{organisation}}`, `{{expediteur}}`, aperçu, retour au texte par défaut.
- Modules branchés : idées, entraide, réservations en ligne, avis, automatisations (signalements et brouillons), rapports programmés, publication du planning (salariés avec un accès ALTAIR), demandes d'absence (responsables prévenus dans la cloche) et réponses.
### SMS
- Aucun prestataire choisi (pas de service payant) : seul le prestataire **simulé** existe. Rien n'est envoyé ni facturé ; l'historique indique « simulé » avec le numéro masqué. Brancher un prestataire = une implémentation de `SmsProvider` (K-218).
### Sécurité
- Push : clés VAPID créées par ALTAIR, clé privée chiffrée AES-256-GCM ; adresses d'envoi https publiques seulement ; appareil supprimé quand le service de notification le dit désinscrit ; service worker `/sw.js` qui n'ouvre que des liens internes. Destinataires filtrés sur les membres actifs de l'organisation. Préférences, numéro, appareils, modèles et essais tracés à l'audit.
### Technique
- Migration 0097 : `notification_preferences`, `notification_templates`, `push_subscriptions`, `notification_deliveries`, `users.notification_phone`, `platform_settings.vapid_*`. `src/lib/notify/{catalog,push,sms}.ts`, `src/lib/services/notification-center.ts`, `enqueueMailId`. Envoi des push 2 s après la transaction puis par le planificateur (nouvel essai 1, 5, 30 min, abandon après 24 h). Dépendance `web-push` 3.6.7. ADR-140, K-218 à K-220.
### Tests
- `notify-catalog.test.ts` (unitaires), `notification-center.test.ts` (préférences, modèles, push simulé, SMS simulé, isolation, droits, purge), scénario e2e « centre de notifications ».

## [0.129.0] — 30/11/2026 — Documents RH sans papier
### Ajouté
- **Signature de l'employeur** (`/equipe/employeur`) : tracée une fois au doigt ou à la souris (PNG vérifié côté serveur, 100 Ko au plus), apposée automatiquement dans la colonne « Pour la Société » / « L'Employeur » de tous les documents RH générés ; remplaçable et supprimable.
- **Signature tracée du salarié** sur la page `/signer` (recommandée, facultative) : reproduite en bas de la dernière page de l'exemplaire scellé et sur le certificat de signature, en plus du code à usage unique et du nom saisi.
- **Reçu pour solde de tout compte** : proposé dès qu'une date de fin de contrat existe ; montants bruts repris du dernier bulletin (salaire, congés payés, fin de contrat, rupture, autres), total exact en décimal et en toutes lettres ; sans montant, projet à compléter ; signable, rangé en « Documents de fin de contrat ». Mention de l'article L1234-20 ; modèle à valider par un professionnel.
- **Relevé d'heures mensuel** par salarié : jour par jour, planifié, pointé, absence et heures retenues (shift validé, sinon pointage, sinon planning, même règle que la préparation de paie), totaux par semaine et du mois ; signable mois par mois, rangé en « Relevé d'heures signé ».
- **Relances automatiques** des signatures en attente : 3 puis 7 jours après l'envoi ou le dernier renvoi, entre 9 h et 20 h, nouveau lien sans prolonger l'échéance, jamais pour une organisation de démonstration.
- **Dossier salarié numérique** (onglet Documents) : contrat signé, DPAE, pièce d'identité, titre de travail (alerte 60 jours avant l'échéance), NIR, coordonnées bancaires, e-mail, contact d'urgence, visite d'information et de prévention (réservée à team.sensitive), solde de tout compte après le départ ; taux de complétude. Liste indicative, à valider par un professionnel.
- Catégories de fichiers « DPAE », « Documents de fin de contrat », « Relevé d'heures signé » (confidentielles).
### Technique
- Migration 0096 (`employer_signatures`, colonnes `drawn_signature`, `reminders_sent`, `last_reminder_at` sur `signature_requests`). `src/lib/documents/drawn-signature.ts`, `src/lib/team/dossier.ts`, `src/lib/team/timesheet.ts`, `src/components/ui/signature-pad.tsx`, `runSignatureReminders` dans le planificateur. Bloc PDF `signatures` avec image. ADR-139, K-215 à K-217.
### Tests
- `hr-zero-papier.test.ts` (unitaires : reçu, signature tracée, relances, dossier, relevé) et intégration (signature employeur, relevé et remplacement par mois, solde signé avec tracé, relances, dossier, droits et isolation).

## [0.128.0] — 30/11/2026 — Réservations des plateformes dans l'agenda
### Ajouté
- **Réservations › Plateformes** (`/reservations/plateformes`) : TheFork, OpenTable et Réserver avec Google, une connexion par plateforme et par établissement, lue toutes les 15 minutes par le planificateur interne.
- **Rapprochement** : création, modification (table gardée si le créneau ne change pas), annulation, non-venue et réouverture ; clé = référence de la plateforme (aucun doublon) ; un client arrivé ou parti n'est jamais modifié ; fiche client retrouvée ou créée ; aucun e-mail envoyé par ALTAIR (la plateforme confirme elle-même). Historique des lectures sans donnée client.
- **« API non confirmée »** : tant que l'accès partenaire n'est pas obtenu et vérifié, « Relier » est refusé avec ce motif ; rien n'est simulé en production. Transport simulé (`ALTAIR_BOOKING_PARTNERS_TRANSPORT=mock`, références « DEMO ») pour les tests uniquement.
- **Secours fichier** : CSV au format pivot ALTAIR (plateforme, reference, statut, date, heure, couverts, nom…), tout ou rien, relecture sans doublon. Formats natifs des plateformes non vérifiés.
- Registre : TheFork et OpenTable revérifiés le 30/11/2026 (recherche web, sources notées) ; « Réserver avec Google » (Google Actions Center) ajouté ; tous « API non confirmée ». Origine de réservation « Google ».
### Technique
- Migration 0095 : `reservations.external_ref` (index unique établissement + origine + référence), `partner_booking_imports`. ADR-138, K-214.
### Tests
- `partner-bookings` (unitaire : rapprochement, fichier, connecteur indisponible ; intégration : droits, cloisonnement, doublons, modification, annulation, salle prioritaire, fichier, planificateur). Parcours e2e « plateformes ».

## [0.127.0] — 30/11/2026 — Service du jour sans papier
### Ajouté
- **Mon service** (`/service`, menu « Mon espace » et onglet « Service » sur téléphone, comptes Employé et Cuisine compris) : ce qui revient à la personne connectée aujourd'hui, **attribué automatiquement depuis le planning du jour** : check-lists d'ouverture (à qui commence le plus tôt dans l'équipe), de fermeture (à qui finit le plus tard, shifts après minuit compris), de service (toute l'équipe présente, à l'heure limite si elle est fixée), tâches d'équipe, nettoyages dus du plan HACCP, comptage de caisse pour qui ferme ; reste de l'équipe et « qui est de service ».
- **Check-lists par moment et par équipe** (logique HACCP existante, rien de dupliqué) : champs « Moment du service » et « Équipe du planning » ; check-lists types Ouverture et Fermeture (cuisine) plus Ouverture salle et Fermeture salle.
- **Photo de preuve** : un point de check-list marqué « [photo] » l'exige (prise avec le téléphone) ; photo facultative sur tout point ; une tâche peut exiger une photo pour être cochée. Photos figées, servies seulement aux personnes de l'établissement.
- **Tâches d'équipe** : « Pour » accepte une équipe du planning (la tâche revient chaque jour à qui y travaille) ; une personne désignée prime.
- **Comptage de caisse** (`/service/caisse`) : billets et pièces, total en décimal exact, photo du ticket Z. **Pas de fond de caisse** (la caisse part de zéro chaque jour, demande du porteur) : attendu = espèces des ventes importées − sorties d'espèces du jour. La direction (finance.view) voit les espèces des ventes importées, l'attendu et l'écart (estimation de contrôle) ; l'équipe compte « à l'aveugle ». Annulation avec motif, jamais de modification.
- **Cahier de liaison** (`/service/liaison`) : message daté et signé, type (information, à traiter, client, livraison, équipe), équipe visée, important, photo ; « lu par » automatique à l'ouverture ; un message « à traiter » se clôt avec ce qui a été fait ; jamais supprimé.
- **Registre des incidents** (`/service/incidents`) : client, accident, casse, vol, sécurité, hygiène, livraison ; gravité, heure, mesures prises, photo ; clôture par un responsable avec la suite donnée ; pannes d'équipement en cours rappelées (module Maintenance). Rappel : ce registre ne remplace pas la déclaration officielle d'un accident du travail.
- **Sorties d'espèces** (`/service/caisse`) : fournisseur payé en liquide, dépôt en banque, pourboires reversés, avance, autre ; montant, motif, photo du reçu facultative ; notées par l'équipe, annulées avec motif par la direction, jamais supprimées ; déduites de l'attendu et reprises dans le rapport de fermeture.
- **Rapport de fermeture** : nouvelle section « Service » (check-lists d'ouverture et de fermeture non faites avec qui devait les faire, incidents, messages du cahier, photos de preuve, caisse comptée, espèces attendues et écart pour la direction, comparés à la veille).
- **Rappels automatiques des check-lists en retard** (planificateur, toutes les 15 minutes) : dès l'heure limite passée, notification dans la cloche à la personne désignée par le planning ; 30 minutes plus tard, toujours pas faite, relance aux responsables de l'établissement (droit « haccp.manage », accès personnalisés compris). Personne de l'équipe au planning : responsables prévenus tout de suite. Établissement sans personne au planning ce jour-là : aucun rappel. Une seule notification par personne, par check-list et par jour.
### Sécurité
- Nouveaux droits « logbook.use » (direction, gérant, chef, employé, cuisine) et « cash.count » (direction, gérant, employé) ; incidents sur « maintenance.report » / « maintenance.manage » ; annulation d'un comptage : « finance.view ». Écritures auditées (sans recopier les photos) ; photos limitées à 5 Mo, type reconnu par signature.
### Technique
- Migration 0094 (`cash_counts`, `cash_withdrawals`, `checklist_run_photos`, `logbook_entries`, `logbook_reads`, `incidents` ; colonnes `moment`, `team`, `photo_items` des check-lists, `team`, `photo_required` des tâches, photo des tâches cochées) ; gardes en base : comptages annulables seulement, photos de check-list immuables, messages et incidents jamais supprimés. `src/lib/ops/service.ts` (règles pures), services `service-day`, `cash-counts`, `logbook`, `incidents`, `photo-proof`. ADR-137, K-212, K-213.
### Tests
- `service-rules.test.ts` (unitaires : attribution, caisse en décimal, écart inconnu jamais 0, rappel puis relance) ; `service-reminders.test.ts` (intégration : rappel à la personne désignée, relance aux responsables, sans doublon, établissement fermé) ; `service-day.test.ts` (intégration : attribution par le planning, photos obligatoires, comptage à l'aveugle et écart, cahier de liaison, incidents, section du rapport de fermeture, droits et isolation).

## [0.126.0] — 30/11/2026 — Comptes à relier : la mise en route sans saisie
### Ajouté
- **Comptes à relier** (`/connect/comptes`) : écran unique de mise en route, une ligne par source (entreprise par SIRET, Pennylane, caisse, banque, compte Google, Gmail d'envoi, Meta, TheFork / OpenTable / Zenchef). État réel : relié (test réussi), en échec, à relier, en attente de l'éditeur, ou secours actif (données déjà reçues par fichier ou lien en attendant l'accès). Pour chacune : comment la relier et ce qu'elle remplit toute seule. Progression « sources de données actives ».
- **Fiche remplie depuis le SIRET** : API publique Recherche d'entreprises (gratuite, sans clé ; seul le SIRET est envoyé). Remplit les champs vides de l'établissement (adresse, code postal, commune, APE, IDCC hors 9999), le SIREN et la raison sociale d'une société sans SIREN, et le représentant légal s'il manque. Établissement fermé signalé. Rien de déjà saisi n'est remplacé.
- **Connexion Google en un clic** (OAuth 2.0, code d'autorisation + PKCE S256, état vérifié dans un cookie chiffré de 10 min) : `/connect/oauth/google` puis retour sur `/connect/oauth/google/retour`. Connexion enregistrée seulement après lecture réelle de l'identité du compte ; jetons chiffrés ; droits openid, email, profile, business.manage. Déconnexion depuis le centre : jeton révoqué chez Google (au mieux) et accès effacé. Inactive (« en attente ») tant que `GOOGLE_OAUTH_CLIENT_ID` et `GOOGLE_OAUTH_CLIENT_SECRET` ne sont pas déclarés sur le serveur.
- « Bien démarrer » : première étape « Relier vos comptes », bouton direct vers l'écran.
- Registre : `google_account` et `sirene_public` (documentés, non vérifiés depuis la production).
### Technique
- `src/lib/structure/company-directory.ts`, `src/lib/services/company-autofill.ts`, `src/lib/services/google-account.ts`, `src/lib/services/accounts-setup.ts`. Aucune migration (connexion Google dans `integration_connections`). ADR-136, K-210 et K-211.
### Tests
- Unitaires `company-directory` (lecture de l'annuaire, PKCE RFC 7636, configuration) ; intégration `accounts-setup` (états, SIRET sans écrasement, droits, cloisonnement, flux Google complet avec état, expiration, refus, échange raté, déconnexion).
## [0.125.0] — 30/11/2026 — Bouton « Réserver » au choix
### Ajouté
- **Bouton « Réserver » par emplacement** (Réservations › Horaires et capacité) : un lien ALTAIR fixe pour Instagram, un pour la fiche Google et un pour le site (`/reserver/<jeton>/bouton/<emplacement>`), à coller une seule fois. Chacun mène au canal choisi dans ALTAIR : page de réservation ALTAIR, TheFork, OpenTable ou Zenchef. Changer de canal ne demande aucune retouche sur Instagram ou Google.
- **Liens des pages du restaurant** chez TheFork, OpenTable et Zenchef (https et domaine de la plateforme vérifiés). Repli automatique si le canal choisi n'est plus disponible : page ALTAIR si elle est ouverte, sinon la première plateforme renseignée.
- **Réservations marquées par origine** : une réservation prise sur la page ALTAIR depuis le bouton Google arrive dans l'agenda avec l'origine « Google », depuis Instagram avec « Réseaux sociaux ». Clics par emplacement et réservations par origine sur 30 jours.
- Registre : « Réserver avec Google » ajouté (programme partenaire, non vérifié) ; TheFork, OpenTable et Zenchef ont pour mode de secours le bouton « Réserver ». Leurs réservations restent chez eux tant qu'aucun accès partenaire n'est vérifié.
### Technique
- Migration 0093 : `booking_channels` (canal par emplacement, liens), `booking_button_clicks` (compteurs journaliers, aucune donnée personnelle). Origine de réservation `google`. ADR-135, K-209.
### Tests
- `booking-channels` (unitaire : domaines, repli, origine ; intégration : droits, cloisonnement, redirection, clics, repli page fermée, origine des réservations). Parcours e2e « bouton Réserver ».
## [0.124.0] — 30/11/2026 — Réseaux sociaux : publication planifiée et automatique
### Ajouté
- **Réseaux sociaux** (`/reseaux-sociaux`, §25, module passé de « non développé » à « en attente d'accès API ») : calendrier de la semaine des publications Instagram et Facebook, à partir des visuels du Studio. Programmer un visuel (réseaux, date et heure de Paris, légende reprise du Studio avec les hashtags de l'établissement), modifier, valider, annuler, nouvel essai après un échec. Bouton « Programmer la publication » sur chaque visuel du Studio.
- **Préparation automatique** par établissement (`/reseaux-sociaux/reglages`, tout désactivé au départ) : menu du jour enregistré dans le Studio publié à l'heure choisie ; nouveau visuel « Événement » publié au créneau du soir ; fermeture exceptionnelle d'une journée entière notée dans le calendrier des réservations annoncée N jours avant (visuel créé tout seul) ; beaux avis de Réputation (note minimale 4 ou 5 ★, texte d'au moins 20 caractères, prénom et initiale seulement, un par jour au plus). Mode « à valider » par défaut ou publication directe. Jamais deux publications pour la même origine.
- **Images dessinées par le serveur**, avec la même mise en page que le Studio et aux couleurs de la charte, dès la programmation et à chaque passe du planificateur : personne n'a besoin d'ouvrir ALTAIR. PNG à la taille exacte du format, vérifiée sur les octets. Le navigateur reste le recours si le dessin serveur est indisponible.
- **Cloche « publications à valider »** pour les personnes qui peuvent valider, à chaque passe qui en prépare ; **tuile de l'accueil** « Réseaux sociaux » (publications des 7 prochains jours, nombre à valider, prochaine publication).
- **Statistiques** (`/reseaux-sociaux/statistiques`) : personnes touchées, réactions, commentaires, partages et enregistrements par réseau et par publication, en Figures (« Donnée manquante » tant que Meta n'a rien rendu, total partiel signalé).
- **Connexion Meta** : identifiant de page et jeton de page collés dans l'application (chiffrés, 4 derniers caractères affichés), vérifiés aussitôt auprès de Meta ; retrait de la connexion. Fiche « Gérer la connexion » du centre des connexions vers ce réglage.
### Sécurité
- **Rien n'est publié sans accès Meta vérifié** : sans connexion, une publication due reste « planifiée, en attente d'accès ». Aucune publication pour une organisation de démonstration ou suspendue. Image servie à Meta par une adresse publique non devinable, seulement pour une publication planifiée ou publiée. Droits : `marketing.view`, `marketing.manage`, `connect.manage` (connexion). Programmation, modification, validation, annulation, image, publication et connexion tracées à l'audit.
### Technique
- Migration 0092 (`social_settings`, `social_posts`). `src/lib/social/rules.ts` (heure de Paris, légendes, contenus automatiques, Figures), `src/lib/social/meta.ts` (client Graph API v23.0 prêt à s'activer, transport fictif `ALTAIR_META_TRANSPORT=mock`), `src/lib/social/render.ts` (dessin serveur avec @napi-rs/canvas, polices libres Liberation et DejaVu ajoutées à l'image Docker), `src/lib/services/social.ts` ; génération, publication (3 essais au plus) et relecture des statistiques (toutes les 6 heures pendant 30 jours) dans le planificateur. ADR-134, K-207, K-208.
### Tests
- `social-rules.test.ts` (unitaires : heure d'été, créneaux, hashtags, limites Instagram, Figures, client Meta et ses erreurs) et `social.test.ts` (intégration : programmation, image, attente d'accès, publication simulée, statistiques, échecs et essais, génération automatique, validation, droits, isolation, démonstration) ; scénario e2e.

## [0.123.0] — 30/11/2026 — Résumé du groupe envoyé par e-mail
### Ajouté
- **Résumé du groupe par e-mail** (`/groupe/resume`, à la demande du porteur le 30/11/2026) : envoi automatique programmé par le propriétaire, la direction ou un gérant, chaque semaine au **jour et à l'heure choisis** (semaine écoulée), le 1er du mois (mois écoulé) ou les jours cochés (la veille), jusqu'à 10 destinataires cochés parmi les membres de l'équipe (propriétaire, direction, gérants, comptable) ou saisis en adresses, par la boîte Gmail de l'organisation ; période comparée à la précédente, ensemble puis chaque établissement, lien vers le tableau de bord. Nouveau type « groupe » des envois programmés de Rapports (même planificateur, même arrêt d'urgence, une seule fois par période, droits de la personne qui programme relus à chaque envoi). Aperçu de la semaine dernière sur la page. SMS : à brancher sur le centre de notifications (K-199).
- Migration 0091 (`report_schedules_kind_ck` accepte « groupe »). `src/lib/group/consolidation.ts` (classement, plus bas score, texte du résumé), `src/lib/services/group-dashboard.ts` (aucun recalcul : `getOperatingResult` et `budgetVsActual` appelés par établissement, par société et pour l'ensemble, `treasury` par établissement ; `reputationComparison` accepte des sous-totaux `groups`). Registre des modules : « Groupe » pointe vers `/groupe`. ADR-128, K-199.

## [0.122.0] — 30/11/2026 — Suppression d'une société, d'une participation et d'une idée
### Ajouté
- **Supprimer une idée** (`/idees/[id]`, et lien dans `/idees/gestion`) : la direction (propriétaire, administrateur, directeur) et l'auteur peuvent supprimer, après confirmation ; votes, commentaires, capture, doublons regroupés et notifications liées partent dans la même transaction ; le sujet d'entraide lié est conservé, détaché. Audit `feedback.delete`. Auparavant aucune suppression n'existait.
- **Retirer une participation** entre sociétés (Administration, bouton « Retirer » avec confirmation) : propriétaire ou administrateur avec accès à tous les établissements. Audit `holding.delete`.
- **Administrateur fondateur** : dans l'organisation de test de la plateforme (`is_test`), le super-administrateur peut supprimer établissements, sociétés, participations et idées quel que soit son rôle ; ailleurs, il n'a que les droits de son rôle.
- Administration : quand la suppression est impossible (dernier établissement, seule société, société qui porte tous les établissements), la page explique pourquoi et quoi faire, au lieu de masquer le lien.
- **Supprimer une société** (Administration › Société › « Supprimer cette société… ») : réservé au propriétaire ayant accès à tous les établissements. La page liste tout ce qui sera effacé (établissements, participations, données par thème, accès retirés) avec les liens d'export, puis demande de retaper le nom exact.
- L'effacement se fait en une seule transaction : établissements de la société et toutes leurs données (y compris connexions Pennylane et jetons, DUERP, affichages, liens contrôleur, lots DLC), participations, puis la société. Le journal d'audit est conservé.
- Refus clair pour la dernière société de l'organisation, ou si un transfert de stock la relie à une autre société.
### Technique
- Le parcours de suppression d'un établissement est réutilisé pour un ensemble d'établissements. Migration 0090 (gardes de purge multi-établissements, y compris les versions publiées du DUERP). ADR-133, K-204, K-205.
### Tests
- `company-deletion` (intégration, avec des lignes des tables v0.91 à v0.96, participations, super-administrateur en organisation de test et refusé en organisation réelle), `establishment-deletion` (super-administrateur), `feedback-delete` (auteur, direction, doublons, autre organisation).
## [0.121.0] — 30/11/2026 — Application salarié : pointage par téléphone, zone GPS, échanges de shift
### Ajouté
- **Pointage depuis le téléphone** (`/moi/pointer`) : le salarié connecté à son espace pointe arrivée, pauses et départ sans passer par la borne, heure du serveur, source « Téléphone ». Activation par établissement dans `/pointeuse/telephone` (clock.manage). La page garde le parcours QR (`?b=…&t=…`).
- **Zone de pointage facultative** (géorepérage) : centre (bouton « Utiliser la position de cet appareil » ou saisie) et rayon de 30 m à 2 km (150 m par défaut). Hors zone, sans position ou avec une précision au-delà de 500 m : pointage refusé avec la distance, tentative tracée (`clock.phone_refused`). Seules la distance et la précision sont gardées avec le pointage, jamais la position ; le responsable voit « Téléphone · à N m » dans la pointeuse.
- **Report automatique des heures pointées** : chaque matin à partir de 6 h, le planificateur valide les shifts de la veille avec les heures pointées (mêmes règles que « Reporter les heures pointées » : journées complètes et sans anomalie seulement), avec les droits de la personne qui l'a activé ; s'ils ont disparu, rien n'est reporté (`clock.auto_apply_skipped`). Les heures réelles alimentent ainsi les compteurs et la masse salariale sans saisie.
- **Échanges de shift** (`/moi/echanges`, lien « Échanger » sous chaque shift à venir) : cession à un collègue ou échange contre un de ses shifts publiés (28 jours), message facultatif ; le collègue accepte ou refuse, puis un responsable valide dans `/equipe/demandes`. Le planning change seulement à la validation, après revérification (shifts inchangés depuis la demande, à venir, non validés, aucun chevauchement créé) ; la semaine publiée passe « modifiée ». E-mails au collègue, à la direction et aux deux salariés par la boîte Gmail de l'organisation si elle est connectée (type « Échange de shift »). Demandes ouvertes expirées par le planificateur si un shift a changé ou est passé.
- **Application installable** : barre d'onglets salarié Planning, Pointer, Échanges, Messages, Profil (HACCP et équipe dans le menu) ; raccourcis « Pointer » et « Mon planning » sur l'icône de l'application.
### Corrigé
- `publishedWeek` ne renvoie plus les heures réelles (pointées, validées) des collègues : seulement celles du salarié connecté.
### Sécurité
- `Permissions-Policy` : `geolocation=(self)` (au lieu de `()`), nécessaire au contrôle de zone ; aucun site tiers.
- Pointage par téléphone : fiche du compte connecté seulement (self.view), dans son établissement. Échanges : le salarié n'agit que sur ses shifts et ses demandes ; validation team.manage avec filtrage organisation et établissement ; tout est audité.
### Technique
- Migration 0089 (`shift_swaps` ; `clock_qr_settings` : `phone_enabled`, `geo_lat`, `geo_lng`, `geo_radius_m`, `auto_apply`, `auto_apply_by`, `auto_applied_day` ; `clock_events` : source `telephone`, `geo_distance_m`, `geo_accuracy_m`). `src/lib/team/geofence.ts`, `src/lib/team/swaps.ts`, `src/lib/services/shift-swaps.ts`. ADR-130, K-202, K-203.
### Tests
- Unitaires `geofence.test.ts` (distance, zone, précision, saisie, chevauchements) ; intégration `staff-app.test.ts` (pointage téléphone avec et sans zone, droits, report automatique et droits perdus, échanges : publication, compte du collègue, acceptation, validation, chevauchement, shift modifié et expiration, annulation) ; scénario e2e sur iPhone (onglets, refus hors zone, pointage sur place, distance vue du responsable).

## [0.120.0] — 30/11/2026 — Compteurs de congés payés et repos compensateur
### Ajouté
- **Compteurs de congés payés** (`/equipe/conges`) : par salarié, Acquis / Pris / Solde N-1 et N, solde total, CP posés à venir et solde prévisionnel, repos compensateur ; filtres établissement, contrats en cours / terminés / tous, recherche ; soldes négatifs en rouge avec alerte ; export CSV (journal des fichiers générés).
- **Détail** (`/equipe/conges/[id]`) : périodes d'acquisition mois par mois (jours retenus, jours réduits), arrondi légal, report, congés et absences comptés, semaines créditées en repos, reprises et corrections (secours, motif obligatoire, audit).
- **Calcul automatique** (`src/lib/team/leave.ts`) : période du 1er juin au 31 mai, 2,5 jours ouvrables par mois terminé (30 max) ou 25/12 en jours ouvrés (25 max) selon le réglage de l'établissement, prorata des jours sous contrat, extras / stagiaires / dirigeants exclus, sans solde non acquis, maladie à 2 jours ouvrables par mois, arrondi à l'entier supérieur à la clôture, CP pris imputés sur N-1 puis N (dimanche, ou samedi et dimanche en ouvrés, non décomptés).
- **Repos compensateur** : réglage « heures supplémentaires converties en repos » ; chaque semaine terminée crédite les heures au-delà de 35 h majorées (+10/+20/+50 %, HCR) d'après les shifts validés ou la pointeuse ; un jour « Repos compensateur » décompte 1/5 des heures hebdomadaires du contrat.
- Solde CP ou RC affiché sur chaque demande d'absence en attente ; carte « Mon solde de congés » dans l'espace salarié (`myLeaveBalance`).
### Technique
- Migration 0088 : tables `leave_settings` (par établissement) et `leave_adjustments`. Service `leave.ts` (team.view / team.manage / self.view, filtrage organisation et établissement, audit). ADR-129, K-200 et K-201.
### Tests
- `tests/unit/leave.test.ts` (règles d'acquisition, imputation, négatif, maladie, sans solde, plafond, RC) et `tests/integration/leave.test.ts` (droits, cloisonnement, filtres, réglages, reprises auditées, RC sur heures validées, demande acceptée, solde du salarié). Scénario e2e « compteurs de congés ».

## [0.119.0] — 30/11/2026 — Tableau de bord groupe
### Ajouté
- **Tableau de bord groupe** (`/groupe`, module « Groupe » du menu Pilotage) : une ligne par établissement, regroupées par société, avec le total de chaque société de plusieurs établissements et de l'ensemble. Indicateurs : CA HT, couverts, ticket moyen, marge brute, marge opérationnelle, food cost, masse salariale / CA (résultat estimé), note moyenne des avis de la période (Réputation), objectif de CA du mois atteint (Budget, au prorata des jours écoulés), solde bancaire à aujourd'hui (Banque ; total = somme des soldes connus, établissement sans compte signalé, jamais compté 0), score de préparation administrative (Conformité ; total = le plus bas, jamais une moyenne), alertes du jour urgentes et à surveiller (centre d'alertes).
- Comparaison avec la période précédente ou la même période N-1 (évolution en % ou en points, couleur selon le sens favorable) ; meilleur et moins bon établissement signalés par indicateur (au moins deux valeurs connues et différentes ; une valeur manquante n'est jamais classée).
- Détail : nom de l'établissement vers son centre de commande, chaque cellule vers le module (ventes, résultat, masse salariale, analyse des avis, conformité, alertes), même période ; carte des 3 alertes principales par établissement.
- **Résumé hebdomadaire** (`/groupe/resume`) : semaine écoulée (lundi → dimanche) comparée à la précédente, texte de l'e-mail du lundi (objet, ensemble puis chaque établissement, lien vers le tableau de bord). **Aperçu seulement : aucun e-mail mis en file ni envoyé** (K-199).
### Sécurité
- Page sous « dashboard.view » ; chaque bloc suit le droit de son module (finance.view, bank.view, reviews.view, compliance.view ; alertes filtrées par le centre d'alertes). Établissements filtrés par organisation et par périmètre de l'utilisateur. Lecture seule.
### Technique
- `src/lib/group/consolidation.ts` (classement, plus bas score, texte du résumé), `src/lib/services/group-dashboard.ts` (aucun recalcul : `getOperatingResult` et `budgetVsActual` appelés par établissement, par société et pour l'ensemble, `treasury` par établissement ; `reputationComparison` accepte des sous-totaux `groups`). Registre des modules : « Groupe » pointe vers `/groupe`. ADR-128, K-199. Aucune migration.
### Tests
- `group-consolidation.test.ts` (unitaires), `group-dashboard.test.ts` (intégration : sociétés et totaux identiques au moteur, Donnée manquante, classement, avis, conformité non vérifiable, N-1, périmètre limité, rôle sans finance, isolation, résumé sans e-mail), scénario e2e (comparaison N-1, résumé, détail).
## [0.118.0] — 30/11/2026 — Suivi des recommandations : ignorées et traitées
### Ajouté
- **Ignorer une recommandation** avec une raison, pendant 7, 30 ou 90 jours : elle quitte la liste et le total des gains, apparaît dans « Ignorées » (raison, auteur, échéance) et revient à l'échéance si les chiffres la justifient toujours. « Rétablir » la fait revenir tout de suite.
- **Recommandations traitées** : quand l'action préparée est envoyée, appliquée ou marquée traitée hors ALTAIR, la recommandation passe dans « Traitées récemment » pendant 30 jours. Une action en attente est signalée sur la recommandation (« Action préparée, à valider »), et le bouton de préparation disparaît.
- L'assistant voit les recommandations actives, les traitées récemment et les ignorées (avec la raison).
### Sécurité
- Ignorer ou rétablir demande « ai.use » et les droits d'action du domaine : achats « purchases.manage », carte « recipes.manage » + « sales.view », ventes et budget « finance.view ». Une recommandation ignorée qui n'apparaît plus n'est montrée qu'aux rôles qui peuvent agir sur son domaine. Audit `ai.reco_dismiss` et `ai.reco_restore`.
### Technique
- Migration 0087 (`ai_reco_dismissals`, une ligne par recommandation et par organisation). Règles pures dans `src/lib/intelligence/follow-up.ts`. ADR-127, K-198.
### Tests
- `intelligence-follow-up.test.ts` (répartition, échéances, action la plus récente), `reco-follow-up.test.ts` (intégration : ignorer, remplacer, échéance, droits, rétablir, action en attente puis appliquée) et une étape e2e (ignorer puis rétablir).

## [0.117.0] — 30/11/2026 — Nouveau prix d'un plat proposé par ALTAIR
### Ajouté
- **« Préparer le nouveau prix »** sur une recommandation de carte « très vendu mais peu rentable » (cheval de labour, 90 derniers jours) : ALTAIR recalcule côté serveur le prix moyen HT qui rejoint la marge moyenne du groupe, le convertit en TTC avec la TVA de la fiche et l'arrondit aux 10 centimes supérieurs.
- Dans **Actions à valider** : chiffres utilisés (vendus, prix moyen encaissé, coût matière, marge du groupe, prix actuel et proposé), prix modifiable, « Appliquer à la fiche », « Traité hors ALTAIR » ou « Écarter ». Rappel : la caisse n'est pas modifiée, le prix est à changer aussi dans Cashpad.
### Sécurité
- Préparer et appliquer demandent « ai.use », « recipes.manage » et « sales.view » (les marges révèlent le chiffre d'affaires) ; la liste des actions n'affiche que les types que le rôle peut voir. Seulement quand une vente correspond à une portion de fiche. Ancien et nouveau prix tracés à l'audit (`recipe.price_update`).
### Technique
- Migration 0086 (types et états de `ai_actions` : `price_change`, `applied`). ADR-126, K-197.
### Tests
- `ai-price-change.test.ts` (intégration : recommandation, calcul serveur, refus, droits, application, audit) et `intelligence-actions.test.ts` (arrondi, saisie du prix).

## [0.116.0] — 30/11/2026 — Masquer ou supprimer un salarié
### Ajouté
- **Masquer du planning** (`setEmployeePlanningHidden`, colonne `employees.planning_hidden`) : un salarié qui reste dans les effectifs (direction non planifiée, absence longue) n'apparaît plus au planning, sauf s'il a un shift ou une absence la semaine affichée ; ligne « Masqués du planning » sous chaque équipe avec un lien vers la fiche, badge dans la liste de l'équipe, « Dupliquer la semaine » ne le replanifie pas.
- **Supprimer une fiche créée par erreur** (`deleteEmployee`) : seulement sans contrat (registre du personnel), pointage, document, signature, demande RGPD ni accès ALTAIR relié ; la fiche affiche ce qui bloque. Sinon, la sortie des effectifs reste la voie normale (fiche conservée).
### Sécurité
- `team.manage`, établissement vérifié, audit `employee.planning_hide` / `employee.planning_show` / `employee.delete` (matricule et équipe seulement, sans nom).
### Technique
- Migration 0085 (`employees.planning_hidden`). K-196.
### Tests
- `employee-hide-delete.test.ts` ; scénario e2e « masquer du planning, supprimer une fiche créée par erreur ».

## [0.115.0] — 30/11/2026 — Planning plus rapide
### Ajouté
- **Glisser-déposer** (`planning/dnd.tsx`) : un shift se dépose sur une autre case (salarié ou « à pourvoir », autre jour) ; Alt / Ctrl = copie ; vue Jour : la barre se décale par pas de 15 min, le bord droit change la fin. Chaque dépôt passe par `moveShift` (mêmes contrôles qu'une modification ; un shift validé ne bouge pas).
- **Shifts prédéfinis** (`/planning/modeles`, table `shift_templates`) : nom, équipe, horaires, pause, étiquette, couleur ; palette à glisser au-dessus du planning et ajout en un clic dans le panneau « Nouveau shift ». Suggestions automatiques : horaires posés au moins 3 fois sur 8 semaines, gardés d'un clic.
- **Couleurs** : palette de 8 couleurs par shift (`shifts.color`), sinon couleur de l'équipe (cuisine orange, salle bleu) ; bandeau d'équipe coloré qui sépare salle et cuisine dans la même vue, filtre par équipe.
- **Colonne salarié** : heures planifiées, heures du contrat, écart de la semaine (pastille colorée) et cumul d'écart depuis la première semaine planifiée de l'année (`cumulativeBalances`, heures validées sinon planifiées ; un jour de congé, maladie, formation… posé au planning dispense d'1/5 de l'horaire hebdomadaire ; indicateur de gestion). Numéro de semaine ISO. Shifts affichés « Matin · 7h00 - 17h00 (30mn) ». Repos et congés en bandeaux continus (« Congé payé (5 jours) »).
- **Suppression en masse** (`deleteShifts`) : plusieurs salariés et/ou shifts à pourvoir, jours cochés ; les shifts validés restent.
- **Impression** (`/planning/pdf`) : planning de la semaine en PDF A4 paysage, toutes équipes ou une seule, équipes séparées et shifts colorés, sans coûts ni heures pointées.
- **Dépublier** : bouton renommé ; les salariés qui avaient reçu le planning reçoivent « Planning retiré » ; à la publication, le message indique si aucun e-mail n'est parti.
- **Heures pointées sous le planning** (`clockedTimesForWeek`) : horaires réels de la pointeuse sous chaque journée, vues Semaine et Jour, seulement avec `clock.view`.
### Sécurité
- Toutes les écritures : `team.manage`, établissement vérifié, audit (`shift.bulk_delete`, `shift_template.*`, `shift.update` pour un déplacement).
### Technique
- Migration 0084 (`shift_templates`, `shifts.color`). ADR-125, K-195.
### Tests
- `planning-rapide.test.ts` ; scénario e2e « planning rapide ».

## [0.114.0] — 30/11/2026 — Rôles et accès personnalisés
### Ajouté
- **Trois nouveaux rôles** : `rh` (« RH et planning » : équipe y compris données sensibles, planning, pointeuse, documents RH ; ni finances ni achats), `controller` (« Contrôleur de gestion » : ventes, achats, stocks, banque, budget et rapports en lecture, sans gérer l'équipe ni les achats) et `purchasing` (« Achats » : commandes, réceptions, fournisseurs, stocks et fiches techniques). Libellés revus : `manager` = « Responsable », `staff` = « Salarié ».
- **Accès personnalisés par personne** (`/administration/membres/[id]`, propriétaire seulement) : chaque droit coché ou décoché, regroupé par module, avec l'écart au rôle signalé (« ajouté », « retiré »). Retour aux droits du rôle en un clic. Pastille « accès personnalisés +n −n » dans la liste des membres.
- **Accès salarié** : trois types sur la fiche (espace salarié complet, HACCP seulement, RH et planning), avec un sélecteur pour changer le type.
### Sécurité
- Les droits effectifs (rôle + ajouts − retraits) sont relus à chaque requête et vérifiés côté serveur (`assertPermission`, `hasPermission(ctx, …)`) ; le propriétaire garde toujours tous les droits ; personne ne personnalise ses propres accès ni ceux d'un propriétaire.
- Un responsable ne donne, ne change ni ne retire un accès salarié qui porte des droits qu'il n'a pas lui-même (ex. RH sans `team.sensitive`).
- Destinataires des notifications (avis, réservations en ligne, boîte à idées) calculés sur les droits effectifs. Double authentification imposable aussi aux rôles RH et contrôleur de gestion.
- Chaque changement d'accès est audité (`member.permissions`).
### Technique
- Migration 0084 (valeurs `rh`, `controller`, `purchasing` du type `member_role` ; colonnes `memberships.permissions_added` et `permissions_removed`). Catalogue des libellés `src/lib/auth/permission-catalog.ts`. ADR-124, K-194.
### Tests
- `roles-custom.test.ts`, `roles-access.test.ts` ; tests existants adaptés aux nouveaux rôles et libellés.

## [0.113.0] — 30/11/2026 — Menus prédéfinis et menus d'événement
### Ajouté
- **Menus prédéfinis** (`/commercial/menus`, aussi accessibles depuis Menus › « Mes menus et événements ») en trois catégories : **Mes menus** (formules de la carte), **Menus de groupe**, **Menus d'événement** (Noël, Nouvel An, Saint-Valentin, Pâques, fêtes des mères et des pères, Beaujolais, autre). Lignes TTC par personne (menu, forfait boissons, accord vins, TVA par ligne), convives minimum et maximum, composition visible des clients, dates de début et de fin (obligatoires pour un menu d'événement, **proposées automatiquement** pour les occasions à date fixe), état calculé à la date : toute l'année, à venir, en cours, terminé, désactivé.
- **Coût matière estimé** par menu depuis les fiches techniques liées (une portion par personne) et food cost rapporté au HT des lignes repas, pour qui voit les fiches ; « Donnée manquante » si une fiche n'a pas de coût.
- **Demande de groupe** : carte « Menus proposés » choisis tout seuls selon la date, le nombre de personnes et le budget annoncé (événement du jour d'abord, puis dans le budget, puis prix le plus proche), avec total et raisons ; bouton « Retenir » (noté dans l'historique) et « Devis avec ce menu ».
- **Devis pré-rempli** : `/devis/nouveau?lead=…&menu=…` reprend les lignes du menu, quantité = personnes de la demande ; « Créer le devis » reprend le menu retenu.
- **Formulaire public de demande de groupe** : les menus de groupe et d'événement en cours ou à venir y sont présentés ; le client peut en choisir un (contrôlé : actif, servi à la date demandée, dans la fourchette de convives). La demande arrive avec le menu retenu et la relance « Envoyer le devis du menu choisi ».
### Technique
- Migration 0083 (`set_menus`, `leads.set_menu_id`). Règles pures `src/lib/set-menus/rules.ts` (montants en `Money`), service `set-menus.ts` (droits `quotes.view` / `quotes.manage`, audit `set_menu.*` et `lead.set_menu`). ADR-123, K-193.
### Tests
- `set-menu-rules.test.ts` (unitaires : dates d'occasion, disponibilité, correspondance, lignes de devis), `set-menus.test.ts` (intégration : droits, validation, isolement, coût matière, menus proposés, menu retenu, formulaire public), scénario e2e « menus prédéfinis ».

## [0.112.0] — 30/11/2026 — Référencement
### Ajouté
- **Module Référencement** (`/referencement`, §10 « Référencement local et SEO ») : fiche par établissement (description, cuisines, gamme de prix, téléphone, e-mail, site, carte, réseaux, mots-clés) ; nom et adresse repris de l'établissement, **horaires déduits des services de réservation actifs**, lien de réservation en ligne ajouté s'il est actif.
- **Balisage schema.org `Restaurant`** (JSON-LD) à coller sur le site, aussi inséré dans la page publique de réservation (non indexée) ; **aucune note d'avis** (auto-attribution interdite par Google).
- **Fiche texte** identique pour chaque annuaire et lisible par les assistants IA ; **description et mots-clés locaux proposés** à partir de la ville et des cuisines (à relire).
- **Score de visibilité** (Figure estimée) sur 16 critères pondérés, avec conseil et lien pour chacun (complétude, horaires, réservation en ligne, avis récents et taux de réponse issus de Réputation, annuaires).
- **Annuaires** (Google, Apple Plans, Bing Places, Tripadvisor, TheFork, PagesJaunes, Facebook, Instagram) : vérification par l'équipe, empreinte nom/adresse/téléphone/site, passage automatique « À corriger » quand une information change.
### Technique
- Migration 0083 (`seo_profiles`, `seo_listings`). Règles pures `src/lib/seo/rules.ts`, service `seo.ts`. Aucune API de moteur ni d'annuaire appelée (Google Business Profile et Search Console toujours en attente d'accès). ADR-122, K-192.
### Tests
- `seo-rules.test.ts` (unitaires), `seo.test.ts` (intégration : droits, validation, horaires, annuaire à corriger, balisage public, isolement), scénario e2e « référencement ».

## [0.111.0] — 30/11/2026 — Campagnes suggérées et version SMS
### Ajouté
- **Campagnes suggérées** sur `/marketing` : modèles (`CAMPAIGN_TEMPLATES` : à faire revenir, anniversaire, récompense fidélité, à une visite, nouveaux clients) proposés quand leur segment compte au moins un client d'accord, le plus grand public d'abord ; `/marketing/nouvelle?modele=…` ouvre la campagne pré-remplie (titre, segment, objet, message, SMS). Rien ne part sans action humaine.
- **Version SMS** facultative (306 caractères au plus, nombre de SMS affiché) : **aucun envoi par ALTAIR** ; export CSV (`/marketing/[id]/sms`) des numéros des clients d'accord SMS du segment avec le message personnalisé, tracé `campaign.sms_export`.
- **Chiffre estimé généré** par une campagne envoyée (droit finance) : couverts des réservations honorées des destinataires dans les 30 jours × panier moyen TTC par couvert de la fenêtre, Figure estimée de fiabilité faible ; « Donnée manquante » sans ventes.
### Technique
- Migration 0083 (`marketing_campaigns.sms_text`). Audience par canal (e-mail ou SMS) dans `marketing.ts`. ADR-121, K-191.
### Tests
- `marketing-templates.test.ts` (unitaires), `marketing-sms.test.ts` (intégration : version SMS, export, droits, isolement, aucun e-mail mis en file, chiffre estimé), scénario e2e étendu.

## [0.110.0] — 30/11/2026 — Analyse de la clientèle
### Ajouté
- **`/clients/analyse`** (§13 « Historique des visites », §10 « Analyse ») sur 365 jours, un ou tous les établissements, en Figures (statut estimé, formule, sources) : clients venus, nouveaux clients, taux de retour (≥ 2 visites ÷ clients venus), visites par client, jours moyens entre deux visites, taux de non-venue.
- **Croisement avec les ventes** (droit `finance.view` seulement) : part des couverts identifiés (couverts des réservations honorées rattachées à une fiche ÷ couverts des ventes importées, plafonné à 100 %) et chiffre estimé des clients identifiés (couverts × panier moyen TTC par couvert du résultat estimé). Sans ventes ni couverts : « Donnée manquante ».
- Tableau mensuel sur 12 mois (nouveaux, revenus, visites), **habitués à faire revenir** (≥ 3 visites, absents depuis plus de 90 jours, joignables ou non par e-mail) et **meilleurs clients**.
### Technique
- Calcul pur `src/lib/customers/analytics.ts` (entiers), service `customer-analytics.ts` ; fiches anonymisées exclues. Pas de migration. K-190.
### Tests
- `customer-analytics.test.ts` (unitaires et intégration : Figures, périmètre, droits finance, isolement), scénario e2e étendu.

## [0.109.0] — 30/11/2026 — Programme de fidélité
### Ajouté
- **Programme de fidélité** (`/clients/fidelite`, §13 « Fidélisation ») par établissement : une récompense (libellé, jamais un montant) toutes les N visites (2 à 50), visites comptées **automatiquement** sur les réservations « arrivée » ou « terminée » depuis la date de départ (date passée = reprise de l'historique), jamais les non-venues, annulations ni réservations futures. Pause possible.
- Tableau des membres (visites, progression, récompenses à offrir, remise en un geste) et totaux : membres, récompenses à offrir, à une visite, remises sur 30 jours.
- **Carte de fidélité sur la fiche client** : progression, « Remettre », ajustement manuel borné (± 20 visites, motif obligatoire, jamais de solde négatif) en secours, historique des mouvements.
- **Segments de campagne** « Récompense de fidélité à offrir » et « À une visite d'une récompense » (programme actif, clients d'accord e-mail seulement).
### Sécurité
- Droits `customers.view` / `customers.manage`, périmètre d'établissement, filtrage par organisation ; remise sous verrou du programme (deux remises simultanées ne consomment pas la même récompense) ; audit `loyalty.program.*`, `loyalty.redeem`, `loyalty.adjust`.
- RGPD : `fidelite.csv` dans l'export d'un client ; fiche anonymisée sortie du programme ; mouvements repris lors d'une fusion de fiches ; tables effacées avec l'établissement.
### Technique
- Migration 0083 (`loyalty_programs`, `loyalty_events`). Règles pures `src/lib/loyalty/rules.ts`, service `loyalty.ts`. ADR-120, K-189.
### Tests
- `loyalty-rules.test.ts` (unitaires), `loyalty.test.ts` (intégration : comptage, segments, remise, ajustements, pause, fusion, anonymisation, isolement), scénario e2e « fidélité ».

## [0.108.0] — 30/11/2026 — Configuration guidée, sans saisie
### Ajouté
- **Carte depuis les ventes** (`/configuration/carte`, §20 étape 13) : chaque produit vendu des fichiers de caisse déjà importés (format v2) est proposé avec son dernier prix TTC vendu (montant ÷ quantité, numérique PostgreSQL), son taux de TVA et un type deviné de la catégorie (boisson, dessert, entrée, accompagnement, plat, modifiable). Une case cochée crée la fiche **et** la correspondance produit vendu → fiche (stock théorique, menu engineering). Prix absent : vide, jamais 0. Fiches sans ingrédients : coût matière « Donnée manquante » jusqu'à complément.
- **Fournisseurs depuis Pennylane** (`/configuration/fournisseurs`, étape 14) : tiers des factures fournisseurs synchronisées, regroupés sans tenir compte de la casse ni des accents, sans doublon avec les fournisseurs existants.
- **Import en masse par fichier** CSV ou Excel (.xlsx) des salariés (`/configuration/salaries`, étape 12) et des fournisseurs : en-tête reconnu par ses libellés usuels, aperçu sans écriture (« à créer », « déjà présent », « erreur »), puis import tout ou rien. Dates JJ/MM/AAAA, ISO ou série Excel ; civilité ; équipe par défaut. NIR et IBAN jamais lus depuis un fichier ; aucun contrat créé.
- Carte « Remplissage automatique » sur `/configuration` quand ALTAIR a trouvé des produits ou des fournisseurs à reprendre ; les étapes 12 à 14 mènent à ces pages.
### Technique
- `src/lib/services/setup-autofill.ts`, `src/lib/imports/setup-files.ts` (réutilise la lecture CSV/XLSX des mercuriales). Création par les services existants (`saveRecipe`, `setProductMapping`, `createSupplier`, `createEmployee`) : droits, audit et versions inchangés ; audit de synthèse `onboarding.menu_from_sales`, `onboarding.employees_import`, `onboarding.suppliers_import`. Aucune migration. ADR-119, K-188.
### Tests
- `setup-files.test.ts` (unitaires), `setup-autofill.test.ts` (carte, Pennylane, fichiers, doublons, tout ou rien, droits, isolation), scénario e2e d'import de salariés.
### Ajouté (parcours guidé)
- **Configuration guidée** (`/configuration`, cahier §20) : les 20 étapes du cahier (société, établissement, SIRET, activité, convention collective, Cashpad, Pennylane, banque, réseaux sociaux, Gmail, WhatsApp, salariés, carte, fournisseurs, charges fixes, documents, obligations, objectifs, rapports, collaborateurs) plus le représentant légal, les horaires et le premier import des ventes, regroupées en 5 phases. Chaque étape se coche d'après les données réellement saisies ; jamais à la main.
- **Informations manquantes** établissement par établissement (« Bistrot : SIRET manquant », « aucun horaire de service »…) et **prochaine étape** mise en avant avec son bouton.
- **Réglage express** par établissement : type (restaurant, brasserie, café, bar, autre) et horaires du midi et du soir en un formulaire (crée les services de réservation s'il n'y en a aucun, ne remplace jamais des horaires existants).
- **« Pas concerné »** sur les étapes qui peuvent ne pas s'appliquer (salariés, carte, fournisseurs, Pennylane, banque, Gmail, documents, rapports, collaborateurs) : compté comme terminé, réversible, tracé dans l'audit.
- Cashpad, réseaux sociaux et WhatsApp restent « en attente d'accès », les obligations réglementaires « en attente de validation » : jamais cochés, jamais comptés.
- Lien vers la configuration guidée depuis la liste « Bien démarrer » et dans le menu (Système).
### Technique (parcours guidé)
- Service `src/lib/services/setup-guide.ts`, migration 0082 (`organizations.onboarding_skipped`). ADR-118, K-187.
### Tests (parcours guidé)
- `setup-guide.test.ts` (20 étapes présentes, informations manquantes, réglage express, isolation, droits, « pas concerné »).
## [0.107.0] — 30/11/2026 — Pages plus rapides sur de gros volumes
### Amélioré
- Tableau de bord 5 s → 2,3 s, Résultat 1,4 s → 0,6 s, nouvelle simulation d'investissement 3,2 s → 1 s, mesurés sur une base de 550 000 lignes de ventes (2 établissements, 2 ans) et 214 000 lignes d'audit.
### Technique
- `ExactSum` (`src/lib/finance/exact-sum.ts`) : somme exacte en BigInt à l'échelle 10⁻⁴ des chaînes NUMERIC(19,4), repli decimal.js sinon ; utilisée par les indicateurs de ventes (TVA par taux, modes de paiement, répartitions, totaux). Aucun flottant.
- `toDecimal` garde en mémoire (20 000 entrées au plus) les chaînes déjà analysées : les Decimal sont immuables.
- Résultat estimé : lecture des 7 colonnes de ventes utiles (`listSalesTotals`) au lieu des 28.
- Tableau de bord : résultats N, N-1, N-2, indicateurs de ventes, alertes, tuiles et budget lancés en parallèle.
- Dépendances : `esbuild` forcé en 0.25.12 sous drizzle-kit (alerte Dependabot n° 1, serveur de développement seulement). `pnpm audit` : aucune faille.
### Tests
- `exact-sum.test.ts` : même total que `Money.sum`, valeur absolue, refus d'une chaîne invalide.
## [0.106.0] — 30/11/2026 — Inventaire : attendu selon les ventes
### Ajouté
- **Inventaire en cours : attendu selon les ventes** : à côté du théorique (inventaire + achats − pertes), le stock attendu après les ventes × fiches pour les produits couverts ; l'écart affiché se mesure alors à cet attendu.
### Tests
- `account.test.ts` : le test de rejeu TOTP rejoue le code réellement accepté (il échouait parfois au changement de fenêtre de 30 s).

## [0.105.0] — 30/11/2026 — Correspondances Ventes ↔ fiches datées
### Ajouté
- **Historique des correspondances** (`sales_product_recipe_history`) : changer la fiche, les portions par vente, déclarer « hors stock » ou supprimer une correspondance existante s'applique par défaut à partir d'aujourd'hui (ou d'une date passée) ; l'association d'avant reste valable jusqu'à la veille. « Toutes les ventes (correction) » réécrit le passé et efface l'historique du produit. Une nouvelle correspondance vaut pour toutes les ventes non couvertes par l'historique.
- Consommation théorique, écart théorique / réel et menu engineering découpent la période aux dates de changement (comme les versions de fiches, K-115).
### Sécurité
- Mêmes droits qu'avant (`recipes.manage`, membres sans restriction d'établissement) ; date d'effet jamais dans le futur ni avant un changement déjà daté ; changements audités (`previousValidUntil`).
### Technique
- Migration 0081 (même migration que la v0.103). ADR-117 ; K-115 mis à jour.
### Tests
- `mapping-history.test.ts`.

## [0.104.0] — 30/11/2026 — Demande d'avoir préremplie depuis Pennylane
### Ajouté
- `suggestionsFromOrder` reprend les écarts de la facture Pennylane rapprochée : erreur de prix (prix facturé au centime au-dessus du prix commandé, sur la quantité facturée) et erreur de quantité (facturé au-delà du reçu), avec la référence de la facture ; jamais en double d'une proposition déjà issue de la réception ou d'une facture ALTAIR.
### Tests
- `supplier-control.test.ts` (demande d'avoir).

## [0.103.0] — 30/11/2026 — Contrôle fournisseur au détail près, dates limites automatiques
### Ajouté
- **Bon de livraison photographié** depuis une commande envoyée, confirmée ou reçue (photo réduite dans le navigateur à 2 000 px, ou PDF ≤ 4,5 Mo) : lecture automatique par le modèle Claude avec la clé Anthropic de l'organisation (outil imposé, contenu recopié tel qu'écrit, nombres en chaînes décimales), même plafond mensuel que l'assistant. Lecture échouée conservée avec son motif.
- **Comparaison ligne à ligne** (`matchDocument`) : appariement par référence (code-barres, référence fournisseur) puis par libellé (nom du produit, libellés déjà vus sur ses factures, offres fournisseur) ; quantité exacte en unité de stock (g→kg, cl→L, colis × conditionnement), prix unitaire HT au centime ; états manquant, quantité différente, prix différent, produit non commandé, à vérifier ; incidence HT.
- **Réception préremplie** avec les quantités, prix et n° du bon lu.
- **Facture Pennylane** retrouvée pour une commande reçue (numéro d'une facture ALTAIR liée, sinon même fournisseur et date de −7 à +45 jours, meilleure correspondance des lignes) et comparée aux prix commandés et aux quantités reçues. Lignes des factures des 120 derniers jours lues à chaque synchronisation (`pennylane_records.lines`).
- **Alerte immédiate** : notification aux personnes qui gèrent les achats de l'établissement dès la lecture d'un bon en écart ; alerte « Écarts fournisseur » (30 jours) ; déclencheur d'automatisation `ecart_fournisseur` ; bouton « Écarts vus et traités ».
### Sécurité
- `purchases.manage` pour photographier et marquer traité, `purchases.view` pour lire ; organisation de démonstration non reliée au service d'IA ; fichiers servis en `no-store`, `nosniff` ; lecture et marquage audités.
### Technique
- Migration 0081 (`delivery_note_scans`, `pennylane_records.lines`, `purchase_orders.supplier_gaps_ack_*`). `ai-budget.ts` (clé et dépense partagées). ADR-116, K-184, K-185.
### Tests
- `document-match.test.ts`, `supplier-control.test.ts` ; `pennylane.test.ts` mis à jour.

### Également : clôture automatique des lots à date limite
#### Ajouté
- **Perte « péremption »** : les lots ouverts du produit déjà périmés à la date de la perte (DLC atteinte ou dépassée, DDM dépassée) sont clos « perte » d'eux-mêmes, du plus ancien au plus récent, jusqu'à épuisement de la quantité jetée ; lien `stock_expiry_lots.loss_id`. Annuler la perte rouvre ces lots. Aucun lot périmé : rien n'est clos.
- **Inventaire validé** : le stock compté de chaque produit est réparti sur ses lots ouverts reçus au plus tard le jour du comptage (premier entré, premier sorti) ; les lots qui ne reçoivent plus rien sont clos « écoulé ». Un produit non compté n'est pas touché.
#### Sécurité
- Clôtures et réouvertures dans la transaction de la perte ou de l'inventaire, auditées (`stock.expiry_lot.auto_close`, `stock.expiry_lot.reopen`), filtrées par organisation et établissement.
#### Technique
- Migration 0081 (`loss_id`), module `stock-expiry-auto.ts` sans dépendance de service. ADR-115, K-155 mis à jour.
#### Tests
- `stock-expiry-auto.test.ts`.
## [0.102.0] — 30/11/2026 — Ventes détaillées, tickets, import automatique et serveurs reliés aux salariés
### Ajouté — serveurs reliés aux salariés
- **Serveurs et productivité** (`/ventes/serveurs`, FIN-SALES-010) : chaque nom de serveur de la caisse est relié à une fiche salarié de l'établissement, automatiquement si un seul salarié correspond (prénom + nom, « Prénom N. », ou prénom unique), sinon choisi une fois par la direction et mémorisé pour tous les imports suivants ; « pas un salarié » possible. Classement par CA HT par heure travaillée, avec CA HT, tickets, ticket moyen, heures et tickets par heure. Heures lues dans le module Équipe (validées, sinon pointées, sinon planning publié), sans saisie.
- Lien depuis le tableau « Par serveur » de `/ventes/analyse`.
### Sécurité — serveurs
- Lecture : droits `sales.view` et `team.view` ; association : `team.manage`, auditée (`sales.server_link`, `sales.server_unlink`). Les noms de caisse associés figurent dans l'export RGPD du salarié (`noms_de_caisse.csv`). Organisation et établissement contrôlés ; un salarié d'un autre établissement est refusé.
### Technique — serveurs
- `src/lib/finance/server-productivity.ts`, `src/lib/services/server-productivity.ts`. Migration 0080 (`sales_server_links`). ADR-114, K-183 ; K-182 résolu.
### Tests — serveurs
- Unitaires et intégration `server-productivity`, étape e2e « serveurs reliés ».
### Ajouté
- **Ventes détaillées** (`/ventes/analyse`, FIN-SALES-006 à 009) : indicateurs (CA, tickets, ticket moyen, couverts, dépense par couvert, articles par ticket, remises, offerts) comparés à la période précédente ou à N-1 ; classement des produits (quantité, CA, part, prix moyen encaissé, tickets, taux de présence, offerts, rang et évolution, produits disparus) avec tri ; grille jours × heures (CA HT moyen par jour de vente) ; tableaux par service, serveur (remises, taux de remise, offerts, lignes négatives ; droit « Équipe »), table (services occupés, rotation) et canal. Filtres service, jour, canal, serveur, table appliqués ligne à ligne. Toutes les valeurs sont des Figures ; un champ absent reste « Donnée manquante » avec le motif v2.
- **Tickets** (`/ventes/tickets`, `/ventes/tickets/detail`) : liste paginée, recherche par numéro, produit ou code article, tri (récents, montant, remises et offerts), signaux « à vérifier » (ligne négative, ticket à 0, remise, offert, paiements ≠ total, plusieurs serveurs) ; fiche ticket avec articles, TVA, remises, offerts, paiements et fichier d'import d'origine.
- **Import automatique des fichiers de caisse** : un export d'un autre format est associé une seule fois aux colonnes ALTAIR (suggestion d'après les noms de colonnes, prix unitaire × quantité, date et heure dans une colonne, taux de TVA en pourcentage ou en fraction, taux unique au choix), l'association est mémorisée par signature des en-têtes, puis les fichiers suivants du même format s'importent sans saisie. Le fichier converti passe par tous les contrôles v2. Un fichier lisible en v1 qui porte des colonnes de détail (produit, quantité, serveur, heure…) passe aussi par cette conversion pour ne pas perdre le détail. Liste « Formats de caisse mémorisés » avec suppression tracée.
- Tickets de caisse dans la **recherche globale** ; lien « Ventes détaillées » sur la page Résultat et la page Ventes.
### Technique
- `src/lib/finance/sales-detail.ts`, `src/lib/services/sales-detail.ts`, `src/lib/imports/sales-mapping.ts` (+ `sales-mapping-targets.ts`), `src/lib/services/sales-import-profiles.ts`. Migration 0080 (`sales_import_profiles`). `FigureCard` accepte un libellé de comparaison. ADR-113, K-179 à K-182.
### Tests
- `sales-detail.test.ts` et `sales-mapping.test.ts` (unitaires), `sales-detail.test.ts` et `sales-import-profiles.test.ts` (intégration : droits, isolation, recherche, annulation d'import, profils), 2 scénarios e2e.

## [0.101.0] — 30/11/2026 — Centre des connexions
### Ajouté
- **Fiche par connecteur** (`/connect/[service]`, §2) : statut et santé de chaque connexion (une par établissement pour Pennylane), dernière synchronisation réussie, prochaine synchronisation, erreurs détectées, échecs consécutifs, autorisations, données récupérées (nombre de pièces conservées), données manquantes (listes non lues et droit requis), paramètres de correspondance des champs, historique des 50 dernières synchronisations.
- **Santé** calculée sans rien supposer : non connecté, déconnecté, jamais synchronisé, en bonne santé, données anciennes (plus de 2 intervalles, ou 7 jours sans automatique), en erreur avec nouvel essai prévu, reprise suspendue.
- **Synchronisation manuelle** depuis la fiche et **synchronisation automatique** réglable (1 h à 1 semaine) par le planificateur interne, avec **reprise automatique** après une erreur (15 min, 30 min, 1 h, 2 h… plafonné à l'intervalle) puis suspension après 6 échecs consécutifs ; une lecture manuelle réussie ou une réactivation relance.
- **Déconnexion avec effacement complet** depuis le centre : accès, données lues et historique des synchronisations de l'établissement effacés dans une seule transaction ; rien n'est supprimé chez l'éditeur. Gmail et la clé d'IA se déconnectent aussi depuis leur fiche.
- **Catalogue complété** selon le cahier des charges : Lightspeed, Zelty, L'Addition, Tiller, Square, SumUp, Innovorder, logiciel de paie, facturation électronique, expert-comptable, Tripadvisor, RedNote, Outlook, Just Eat, Zenchef et site internet (39 services). Tous marqués « API non confirmée » au 30/11/2026, avec leur mode de secours quand il existe ; aucune connexion simulée.
- Vue d'ensemble de `/connect` : services connectés, en bonne santé et à surveiller ; bouton « Gérer la connexion » ou « Voir la fiche » sur chaque carte.
### Technique
- Migration 0079 : table `integration_sync_runs` (compteurs et messages d'erreur seulement, jamais de donnée lue), colonnes `auto_sync`, `sync_interval_hours`, `next_sync_at`, `consecutive_failures` sur `integration_connections`. Service `connect.ts`, règles pures `integrations/health.ts`, `runPennylaneSync` utilisable sans personne connectée (planificateur). ADR-112, K-176 à K-178.
### Tests
- `connect-health.test.ts` (santé, calendrier de reprise, catalogue du §2) et `connect-center.test.ts` (historique, santé, droits, cloisonnement entre établissements et clients, planificateur, suspension, déconnexion avec effacement). Parcours e2e « centre des connexions ».
## [0.100.0] — 30/11/2026 — Actions à valider : e-mail de négociation fournisseur
### Ajouté
- **Actions à valider** (`/intelligence/actions`, §16 niveau 2 « préparation avec validation humaine ») : depuis une recommandation d'achat (hausse de prix ou offre moins chère), bouton « Préparer l'e-mail au fournisseur ». ALTAIR rédige l'e-mail par modèle (sans service d'IA) avec les chiffres qu'il a calculés : prix avant / après et hausse, ou meilleure offre ramenée au kg ou au litre (sans nommer le concurrent), volumes annuels ; destinataire et interlocuteur repris de la fiche fournisseur.
- Relecture : destinataire, objet et texte modifiables ; « Valider et envoyer » met l'e-mail dans la file Gmail de l'organisation, « Envoyé hors ALTAIR » ou « Écarter » (motif obligatoire). Chiffres utilisés affichés à côté. Une seule action en attente par recommandation ; historique des actions traitées.
### Sécurité
- Préparer et décider demandent « ai.use » et « purchases.manage » ; consulter « purchases.view ». Rien n'est envoyé sans validation ; refus si aucune hausse ou offre ne le justifie. Préparation, validation (texte corrigé ou non), traitement hors ALTAIR et rejet tracés à l'audit.
### Technique
- Migration 0078 (`ai_actions`, index unique partiel sur les actions en attente). `src/lib/intelligence/actions.ts` (modèle d'e-mail, validation), `src/lib/services/ai-actions.ts`. ADR-111, K-175.
### Tests
- `intelligence-actions.test.ts` (unitaires), `ai-actions.test.ts` (intégration : préparation, doublon, refus sans chiffre, file Gmail, décisions uniques, droits, isolation), scénario e2e (préparer puis écarter).

## [0.99.0] — 30/11/2026 — Qualité continue
### Ajouté
- **Suppression d'un plan de salle** (`deleteRoom`, bouton « Supprimer le plan ») : salle et éléments effacés définitivement, audit conservé ; refusée si une réservation a utilisé ses tables (archiver le plan dans ce cas).
- **Pastille des brouillons** (K-144) : l'entrée Automatisations du menu affiche le nombre de brouillons à valider (selon les droits et les établissements, 99+) et mène à `/automatisations/brouillons`.
### Corrigé
- **Transfert avant inventaire refusé** (K-123) : un transfert daté du jour ou d'avant le dernier inventaire validé de l'établissement de départ ou d'arrivée est refusé, avec la première date possible.
- **Prix des offres dans les bons de commande** (K-122, FIN-PURCH-006) : prix prérempli à l'offre active du fournisseur de la commande (par unité de stock), sinon dernier prix connu ; aussi pour « Commander à nouveau ».
- **Rattrapage d'un rapport quotidien manqué** (K-142) : la dernière occurrence manquée des 7 derniers jours est envoyée une fois, à partir de 5 h, marquée « (envoi rattrapé) ».
- **Journal des fichiers générés** (K-135, en partie) : rapports PDF, rapport de fermeture, exports CSV / Excel, documents RH confidentiels, export de paie, registre du personnel et export clients inscrits au journal des téléchargements avant leur remise (empreinte SHA-256) ; carte « Fichiers générés téléchargés » dans Administration.
### Technique
- Migration 0077 (`0077_qualite` : nouvelles sources de `file_downloads`). ADR-109, ADR-110 ; K-172, K-173, K-174.
### Tests
- Unitaires `supplier-offers`, `report-schedule`, `generated-downloads-routes` ; intégration `stock-transfers`, `order-offer-prices`, `automation-drafts`, `reports`, `closing-report`, `file-downloads`, `floor-plan`.
## [0.98.0] — 30/11/2026 — Recommandations ALTAIR et assistant élargi
### Ajouté
- **Recommandations** (`/intelligence/recommandations`, §16 niveau 1 « analyse et recommandations ») : actions concrètes calculées par ALTAIR **sans service d'IA ni clé**, à partir des données déjà reliées (factures, mercuriales, offres fournisseurs, ventes importées, fiches techniques, budget du mois). Chaque recommandation porte le constat chiffré, l'action proposée, l'impact estimé (Figure « estimée », jamais un résultat comptable), les hypothèses, la confiance, les sources et l'écran où agir.
- Sources : hausses de prix au-delà du seuil réglé (impact annuel à volume constant), offres moins chères que le dernier prix payé (économie sur 12 mois), « chevaux de labour » (prix moyen HT qui rejoint la marge moyenne du groupe, gain sur 12 mois) et « poids morts » sur 90 jours de ventes, jours de ventes ≥ 20 % sous la moyenne des 4 mêmes jours de semaine précédents ou sans vente importée, CA HT par jour nécessaire pour atteindre l'objectif du mois, food / beverage / labor cost à 2 points ou plus au-dessus de l'objectif.
- Classement par gravité puis par impact ; total des gains estimés (achats et carte) ; filtre par établissement ; sources non accessibles au rôle listées sans être lues.
- **Assistant** : trois outils de plus (`recommandations`, `budget_du_mois`, `carte`) ; consigne d'appeler d'abord les recommandations pour « comment gagner plus » ; deux nouvelles questions d'exemple. Sans clé, la page de l'assistant renvoie vers les recommandations.
### Technique
- `src/lib/intelligence/rules.ts` (règles pures, sans flottant), `src/lib/services/recommendations.ts` (lecture seule, droits par source, une source en erreur n'empêche pas les autres). Aucune migration. ADR-108, K-170, K-171.
### Tests
- `intelligence-rules.test.ts` (unitaires : anomalies de ventes, rythme, prix conseillé, annualisation, classement, Figures) et `recommendations.test.ts` (intégration : hausse, baisse, objectif, droits, isolation, outils de l'assistant) ; `assistant.test.ts` mis à jour.

## [0.97.0] — 30/11/2026 — Prévisions et simulateur
### Ajouté
- **Finance › Prévisions** (`/finance/previsions`) : CA HT prévu jour par jour sur 7, 14 ou 31 jours, par établissement ou consolidé. Moyenne du même jour de semaine un an avant (J − 364 et les 3 semaines avant et après), plancher = couverts réservés (hors annulées et non-venues) × CA HT moyen par couvert de ces jours, fermeture exceptionnelle à zéro, fourchette = moyenne ± écart type (FIN-FORECAST-001). Statut « Donnée prévisionnelle », fiabilité au plus moyenne ; sans historique, « Donnée manquante ».
- **Seuil de rentabilité et point mort** du mois choisi, depuis le résultat opérationnel estimé : charges fixes ÷ taux de marge sur coûts variables (achats alimentaires, boissons et commissions bancaires variables ; le reste fixe, hypothèse à valider), marge de sécurité, jour où le seuil est atteint au rythme moyen (FIN-FORECAST-002).
- **Simulateur « et si »** : prix, couverts, food cost visé, masse salariale, autres charges ; actuel, simulé et écart pour le CA, les achats, le food cost, la masse salariale, le résultat, la marge et le seuil (FIN-FORECAST-003). Rien n'est enregistré.
### Sécurité
- Droit `finance.view`, organisation et établissements contrôlés ; les réservations ne sont lues qu'en couverts agrégés par jour (aucune donnée client). Lecture seule, sans écriture ni journal d'audit.
### Technique
- `src/lib/finance/forecast.ts` (Decimal, aucun flottant), `src/lib/services/forecast.ts`, module « Prévisions » au registre. Pas de migration. ADR-107, FIN-FORECAST-001 à 004, K-166 à K-169.
### Tests
- Tests unitaires `forecast` et d'intégration `forecast`, scénario e2e « prévisions ».

## [0.96.0] — 30/11/2026 — Conformité plus automatique
### Ajouté
- **Affiches reliées à la carte** : « Prix des consommations » (prix TTC par rubrique) et « Allergènes » (nouveau champ « allergènes par plat », contient / traces possibles, sous-recettes comprises) calculés depuis les fiches techniques vendues non archivées. Un plat sans allergène renseigné est signalé « à vérifier », jamais « sans allergène ».
- **Champs automatiques** : un champ enregistré à l'identique de la valeur tirée d'ALTAIR n'est pas figé et suit les données (prix, licence, IDCC…) ; seule une saisie différente le fige. État et validation se calculent sur les valeurs à jour.
- **Justificatif proposé** sur `/conformite` : document déjà rangé qui ressemble à l'obligation (mots communs, catégorie liée au domaine, non échu), présélectionné et signalé « proposé » ; l'obligation ne passe « vérifiée » qu'après confirmation du responsable.
### Corrigé
- PDF des affiches : les retours à la ligne des champs longs s'imprimaient « ? ».
### Technique
- Aucune migration. ADR-106, K-165 ; K-163 mis à jour.
### Tests
- `compliance-postings.test.ts` (carte, champ automatique), `postings-rules.test.ts` (rapprochement des justificatifs, textes de la carte), e2e affichages.

## [0.95.0] — 30/11/2026 — Lien temporaire pour le contrôleur
### Ajouté
- **Lien en lecture seule pour le contrôleur** (§15.6) depuis la fiche d'un organisme du mode S.O.S. : durée au choix (1 h, 4 h, 24 h, 3 jours ; choix ALTAIR, pas une règle légale), destinataire facultatif, révocation, nombre de consultations et dernière consultation.
- **Page publique `/controle`** (sans compte, non indexée) : établissement, organisme, échéance du lien, pièces transmises, téléchargement du dossier ZIP (même contenu que le mode S.O.S.).
### Sécurité
- Jeton de 32 octets aléatoires, **seule son empreinte SHA-256 est conservée** ; il voyage dans le fragment de l'adresse (`#jeton=`) et le ZIP se demande en POST (jamais dans une URL ni un journal serveur). Réponse identique pour un lien faux, expiré ou révoqué ; limitation par adresse IP des jetons invalides.
- Droits de l'auteur relus à chaque consultation : auteur retiré de l'organisation, de l'établissement ou privé des droits Conformité/Documents = lien inopérant. 10 liens actifs au plus par établissement.
- Sommaire transmis **sans suivi interne** (manques, référentiel à valider) ; registre du personnel sans données sensibles. Création, révocation et chaque consultation auditées (`compliance.share_*`), téléchargements des documents confidentiels inscrits au journal.
### Technique
- Migration 0076 (`inspection_shares`). ADR-105, K-164 ; K-158 mis à jour.
### Tests
- `compliance-share.test.ts`, scénario e2e « lien contrôleur » (téléphone sans compte, ZIP, révocation).

## [0.94.0] — 30/11/2026 — Affichages à imprimer
### Ajouté
- **Générateur d'affichages** (`/conformite/affichages`, §15.10) : 12 affiches salariés et 10 affiches clients reprises du cahier des charges, marquées « à valider par un professionnel » (ni officielles ni exhaustives, aucune déclarée obligatoire).
- **Champs personnalisables**, préremplis seulement depuis les données saisies (nom de l'établissement, IDCC, service de santé au travail, licence du profil réglementaire) ; un champ vide s'imprime « À compléter ». Aucun texte de loi ni modèle officiel reproduit : l'affiche le signale et laisse le texte validé à coller.
- **PDF A4 ou A3**, une affiche ou toutes (« Télécharger tous mes affichages », ou par public), avec date de mise à jour, emplacement, photo de l'installation (JPEG, PNG, WebP vérifiés, 5 Mo) et validation par le responsable (photo et champs exigés ; toute modification la retire).
### Sécurité
- `compliance.view` pour lire et imprimer, `compliance.manage` pour écrire ; écritures auditées ; contrainte en base sur la photo et la validation.
### Technique
- Migration 0075 (`posting_records`). ADR-104, K-162 et K-163.
### Tests
- `compliance-postings.test.ts`, `postings-rules.test.ts`, scénario e2e affichages.

## [0.93.0] — 30/11/2026 — Document unique (DUERP)
### Ajouté
- **DUERP** (`/conformite/duerp`, §15.4) par établissement : unités de travail, risques (famille de danger, situation, mesures existantes), cotation saisie gravité × probabilité de 1 à 4 (priorité faible / moyenne / élevée, méthode proposée par ALTAIR), actions de prévention (responsable, échéance, état).
- **Modèle restaurant** : 6 unités et 24 dangers génériques proposés, sans cotation ni mesure présumée, marqués « proposé par le modèle ». Aucune périodicité légale, aucun seuil, aucune sanction.
- **Versions publiées** : instantané figé et numéroté avec motif, PDF (mention « modèle à valider par un professionnel », signatures de l'employeur et du professionnel consulté), historique.
- Le dossier S.O.S. de l'**inspection du travail** emporte la dernière version publiée.
### Sécurité
- `compliance.view` pour lire, `compliance.manage` pour écrire ; chaque écriture auditée ; versions en ajout seul en base (trigger), effacées seulement avec leur établissement.
### Technique
- Migration 0074 (`duerp_units`, `duerp_risks`, `duerp_versions`). ADR-103, K-160 et K-161.
### Tests
- `compliance-duerp.test.ts`, `duerp-rules.test.ts`, scénario e2e DUERP.

## [0.92.0] — 30/11/2026 — Score de préparation et mode S.O.S. contrôle
### Ajouté
- **Score de préparation administrative sur 100** (§15.1) par établissement, en Figure : (2 × vert + orange) × 100 ÷ (2 × obligations retenues), sur les seules obligations validées par un professionnel et activées, hors « non applicable ». Sans obligation retenue : « Non vérifiable » (valeur manquante, jamais 0 ni 100). Jamais présenté comme une certification.
- **Code couleur** vert / orange / rouge / gris / bleu sur les obligations activées, et nouvel état **« en cours de traitement »** (note obligatoire).
- **Mode S.O.S. contrôle** (`/conformite/sos`, §15.2) : bouton « Un contrôleur est dans mon établissement », 18 organismes, fiche par organisme (documents disponibles, pièces manquantes parmi les obligations validées, pièces susceptibles d'être demandées reprises du cahier des charges et marquées « à valider »), droits, délais et sanctions laissés « à documenter par un professionnel ».
- **Dossier ZIP** avec `00-sommaire.pdf`, documents en cours des seules catégories de l'organisme, dossier HACCP (90 derniers jours par défaut) et registre du personnel selon les droits.
### Sécurité
- Le dossier respecte la sensibilité des documents et les droits (documents.view, haccp.view, team.view, team.sensitive). Préparation tracée au journal d'audit (liste des pièces) et chaque pièce confidentielle ou restreinte inscrite au journal des téléchargements (`sos_zip`) avant l'envoi.
### Technique
- Migration 0073 (`compliance_items` : état `en_cours` et contrainte de note ; `file_downloads.source` : `sos_zip`). Registre du personnel CSV extrait dans `src/lib/team/register-csv.ts`. ADR-102, K-157 à K-159.
### Tests
- `compliance-sos.test.ts` (score, couleurs, S.O.S., dossier, droits, sensibilité) et extension de `compliance-rules.test.ts`.

## [0.91.0] — 30/11/2026 — Stocks et fiches : versions, code article, dates limites
### Ajouté
- **Fiches techniques versionnées** (K-115) : changer les ingrédients, les quantités, les portions ou le rendement crée une version datée (« Nouvelle composition à partir du », aujourd'hui par défaut, jamais dans le futur ni avant la version précédente). Historique « Versions de la composition » sur la fiche. Stock théorique, écart théorique / réel et menu engineering appliquent à chaque jour de vente la version en vigueur.
- **Code article** (K-117) : colonne facultative `code_article` du format de ventes v2 (alias `code_produit`, `sku`, `plu`, `ref_article`) et code saisi sur la correspondance (`/menus/correspondances`) : une vente portant ce code reste associée à sa fiche même renommée en caisse ; un code ne peut servir qu'à une correspondance.
- **Base du stock** (K-118, Stocks › Seuils de stock) : réglage par établissement, stock compté par défaut ; en option, états « rupture » / « sous le minimum », quantités à commander, alertes et bons de commande préparés suivent le stock théorique quand il est calculable (marqué « théo. »). La valeur du stock reste au compté.
- **Dates limites** (`/stocks/dates-limites`) : DLC ou DDM (ex-DLUO) et n° de lot à la réception d'une commande ou saisis à la main ; reste estimé premier entré, premier sorti ; états « dépassée », « à surveiller », « probablement écoulé » ; clôture tracée (écoulé, jeté, rendu, erreur) et lien « Déclarer une perte ». Préavis réglable (2 jours par défaut, 0 à 30).
- **Alerte « Dates limites »** dans le centre d'alertes (DLC dépassée = urgente) et déclencheur d'automatisation « Produit périmé ou proche de sa date limite (DLC / DDM) ».
### Technique
- Migration 0072 : `recipe_versions` (version d'origine remplie pour les fiches existantes), `stock_expiry_lots`, `sales_entries.product_code`, `sales_product_recipes.match_code`, `stock_rotation_settings.level_basis` et `expiry_alert_days`. ADR-101, K-155, K-156 ; K-115, K-117, K-118 mis à jour.
### Tests
- `recipe-versions` (unitaires : versions, tranches, fusion, code article v2), `stocks-fiches-suite` (intégration : versions, code article, base du stock, dates limites, alertes, droits et isolation).

## [0.90.0] — 30/11/2026 — Réputation : règles de réponse et analyse
### Ajouté
- **Règles par note** (`/reputation/reponses`) : 5 ★ remercier, 4 ★ remercier et inviter, 3 ★ demander un retour, 2 ★ transmettre à un responsable, 1 ★ alerte immédiate. Réglables par organisation, surchargées par établissement.
- **Alerte 1 ★** dans l'application (propriétaire, administrateurs, direction ayant accès), e-mail en option via la file d'envoi (jamais en démonstration, sans texte ni auteur de l'avis). **Transmission 2 ★** au responsable désigné, « Je m'en occupe », « Transmettre à… », filtre « Transmis à moi ». Seuls les avis des 7 derniers jours déclenchent alerte et transmission.
- **Brouillons de réponse par modèle** (jamais d'IA, indiqué à l'écran) : ton, langue (fr/en), signature, modèles personnalisés, mots interdits bloquants (avertissement et refus à l'enregistrement). Rien n'est publié sur Google, Meta ou Tripadvisor.
- **Analyse** (`/reputation/analyse`) : courbe mensuelle de la note et comparatif entre établissements (moyenne, nombre, taux et délai de réponse) en Figures, « Donnée manquante » sans avis.
- Déclencheur d'automatisation « Nouvel avis 1 ou 2 étoiles ».
### Technique
- Migration 0071. ADR-100, K-151 à K-154.
### Tests
- `reputation-rules` (unitaires et intégration), `automation-rules`.

## [0.89.0] — 30/11/2026 — Rapport journalier de fermeture
### Ajouté
- **Rapport de fermeture** (`/rapports/fermeture`, PDF) par établissement et par jour : ventes importées, signaux de stock, HACCP, tâches, pointage, masse salariale estimée, avis, échéances de documents et brouillons d'automatisation en attente. Chaque valeur est une Figure ; une donnée extérieure absente s'affiche « Donnée manquante ».
- **Comparaisons** J-1, même jour de semaine N-1 et même date N-1 (ventes), objectif du jour issu du budget mensuel réparti (prévision). Le jour en cours est marqué provisoire ; une date future est refusée.
- **Envoi quotidien** : nouveau type « Rapport de fermeture » dans les rapports programmés, envoyé pour la veille avec PDF joint et notification.
### Sécurité
- Chaque section dépend du droit correspondant (euros masqués sans `finance.view`, pointage sans droit équipe). Établissements restreints respectés, y compris à l'envoi.
### Technique
- Migration 0070 (`report_schedules.kind`). ADR-099, FIN-CLOSE-001 à 003, K-145 à K-150.
### Tests
- Tests unitaires et d'intégration `closing-report`, extension de `reports`.

## [0.88.0] — 30/11/2026 — Automatisations qui préparent
### Ajouté
- **Brouillons d'actions** (`/automatisations/brouillons`) : une règle peut préparer un bon de commande au seuil de stock, une demande d'avoir sur écart de réception ou une demande d'intervention. Rien n'est créé ni envoyé sans validation par un rôle autorisé (`purchases.manage`, `maintenance.manage`) ; le bon validé reste un brouillon de commande ; la demande d'intervention donne un texte à copier et un lien `mailto:`. Un brouillon non traité expire après 14 jours.
- **Nouveaux déclencheurs** : ratio de masse salariale, coût matière au-dessus de la cible, écart de stock inexpliqué (calculs Decimal, « Donnée manquante » si la cible manque) ; retard de pointage, sortie non pointée, heures au-delà du planning.
- **Rapports programmés** quotidiens, hebdomadaires ou mensuels, avec nom, heure d'envoi, jours de la semaine, PDF joint (5 Mo au plus) et notification dans l'application. Les envois passent par la file d'envoi existante et ses garde-fous.
### Sécurité
- Clé d'idempotence par occurrence (jamais deux brouillons pour la même situation, même via deux règles). Droits du créateur relus à chaque passage. L'arrêt d'urgence couvre aussi brouillons et rapports programmés.
### Technique
- Migration 0069. ADR-098, K-139 à K-144.
### Tests
- Tests unitaires (`clock-plan-gaps`, `report-schedule`, `automation-rules`) et d'intégration (`automation-drafts`, `automation-triggers`, `reports`).

## [0.87.0] — 30/11/2026 — Coffre documentaire et RGPD
### Ajouté
- **Niveaux de sensibilité** des documents (normal, confidentiel, restreint), minimum fixé par catégorie ; les documents restreints sont masqués partout aux rôles sans droit.
- **Versions** : remplacer un fichier garde l'ancien dans un historique non modifiable, toujours téléchargeable.
- **Doublons exacts** signalés par empreinte SHA-256 (jamais bloquants).
- **Date de préavis** saisie, avec alerte et déclencheur d'automatisation.
- **Journal des téléchargements** des fichiers confidentiels et restreints (qui, quand, quel fichier), y compris contrats signés et fichiers de santé.
- **Export ZIP du coffre** (`/documents/export`), limité aux fichiers visibles, 200 Mo au plus, tracé.
- **RGPD** (`/conformite/rgpd`) : registre des demandes (accès, rectification, effacement, opposition), export individuel d'un salarié ou d'un client, modèles de registre des traitements et de mentions d'information « à valider par un professionnel ». Aucun délai légal calculé.
### Technique
- Migration 0068. Droits `documents.sensitive`, `privacy.view`, `privacy.manage`. Constructeur CSV protégé contre l'injection de formules. ADR-096, ADR-097, K-131 à K-138.
### Tests
- Tests unitaires (`zip`, `privacy-templates`, documents, permissions) et d'intégration (`privacy`, documents, espace salarié, isolation, conformité).

## [0.86.0] — 30/11/2026 — Socle de conformité
### Ajouté
- **Catalogue d'obligations** (`regulatory_obligations`, `COMPLIANCE_REGISTER.md`) : 32 obligations, toutes « non validée » et inactives. 8 citent la source déjà documentée dans le dépôt, 24 sont « source à documenter ». Aucun délai, seuil ou sanction n'est inscrit. La base refuse d'activer une obligation sans validation professionnelle, source officielle et date de vérification.
- **Page Conformité** (`/conformite`) : statut par établissement « non vérifiable » par défaut ; « vérifié » seulement avec un justificatif du module Documents ; « non applicable » déclaré avec motif. Profil réglementaire de l'établissement (`/conformite/profil`), champs facultatifs.
- **Suivi RH** (`/conformite/rh`, alertes « Conformité RH ») : titres de travail, visites médicales et DPAE d'après les dates saisies, formulation neutre (« date saisie dépassée »). Réservé aux rôles qui ont le droit sensible de l'équipe.
- DPAE sur la fiche du salarié (contrat initial), modifications tracées.
### Sécurité
- Titres de travail et visites médicales ne sont plus visibles des rôles sans droit sensible (fiche, liste, registre du personnel). Ces rôles ne peuvent plus les effacer en enregistrant la fiche (K-125).
### Technique
- Migration 0067. Droits `compliance.view` / `compliance.manage`. ADR-092 à ADR-095, K-125 à K-130.
### Tests
- Tests unitaires (`compliance-rules`) et d'intégration (`compliance`, isolation, suppression d'établissement, permissions).

## [0.85.0] — 29/11/2026 — Achats rentables
### Ajouté
- **Seuil de hausse de prix unique et réglable** (`/achats/reglages`, FIN-PURCH-004) : établissement, sinon organisation, sinon valeur du cahier des charges (plus de 5 % sur 90 jours). Il remplace les anciens seuils fixes (20 % sur 60 jours) des prix, des alertes et de l'import de mercuriale.
- **Impact annuel d'une hausse** (FIN-PURCH-005) : hausse × quantité achetée sur 12 mois, en estimation.
- **Comparatif fournisseurs** (`/achats/comparatif`, FIN-PURCH-006) : plusieurs offres par produit, prix au kg, au litre ou à l'unité, économie possible ; l'import d'une mercuriale met l'offre à jour.
- **Contrôle à réception** (FIN-PURCH-007) : commandé, reçu et facturé comparés ligne à ligne avec une tolérance, alerte « Écarts de réception », suggestion d'avoir « erreur de quantité ».
- **Transferts entre établissements** (`/stocks/transferts`, FIN-STOCK-008) : valorisés selon la méthode de l'organisation, annulables une fois avec motif, accès aux deux établissements exigé ; le coût des marchandises du groupe ne change pas.
### Technique
- Migration 0066. ADR-090, ADR-091, K-120 à K-124.
### Tests
- Tests unitaires (hausses, offres, contrôle à réception, valorisation, coût des marchandises) et d'intégration (réglages, offres, réception, transferts, alertes, isolation).

## [0.84.0] — 29/11/2026 — Stock théorique et menu engineering
### Ajouté
- **Correspondances produits vendus → fiches techniques** (`/menus/correspondances`, FIN-STOCK-004) : liste des produits vendus sans fiche, portions par vente, état « hors stock » ; couverture des ventes affichée avec sa fiabilité.
- **Stock théorique** (FIN-STOCK-005) : ventes × fiches (sous-recettes comprises), chiffre séparé qui ne modifie jamais le stock compté ; colonne « Théorique » sur la page Stocks.
- **Écarts théorique / réel** (`/stocks/ecarts`, FIN-STOCK-006) entre deux inventaires, valorisés selon la méthode de l'organisation.
- **Rotation et surstock** (`/stocks/rotation`, FIN-STOCK-007) : jours de couverture, rotation, alerte de surstock quand un seuil est réglé et que la couverture des ventes atteint 80 %.
- **Menu engineering** (`/menus/engineering`, FIN-MENU-001) : popularité × marge (étoiles, chevaux de labour, énigmes, poids morts), méthode et seuils affichés.
### Modifié
- Masse salariale : le total reste affiché aux rôles finance même pour un établissement d'un seul salarié (choix du porteur, K-109) ; le détail par salarié reste réservé au droit Équipe.
### Technique
- Migration 0065. ADR-088, ADR-089, K-115 à K-119.
### Tests
- Tests unitaires (`theoretical-stock`, `menu-engineering`) et d'intégration (`theoretical-stock.test.ts` : écart CUMP au centime, surstock, isolation, droits, audit).

## [0.83.0] — 29/11/2026 — Format de ventes enrichi
### Ajouté
- **Format de ventes ALTAIR v2** (`csv_altair_v2`, FIN-SALES-002) : heure, service, produit, quantité, serveur, table, canal, remises, offerts, numéro de ticket et lignes de paiement (un ticket payé avec plusieurs moyens). Modèle v2 téléchargeable et colonnes documentées sur `/ventes`, choix du format (détection automatique, v1, v2), erreurs numérotées par ligne, doublon par ticket. Le format v1 et les ventes déjà importées sont inchangés.
- **Réglages des ventes** (`/ventes/reglages`) : familles de reporting (catégorie ou produit → famille) et horaires de service par établissement, appliqués à la lecture et inscrits au journal.
- **Finance › Résultat** : ventes par famille, catégorie, service, heure, canal, serveur (droit Équipe) et 20 premiers produits ; remises, offerts et taux de remise ; ticket moyen sur numéros de ticket réels (FIN-SALES-003 à 005). Les données v1 restent « Donnée manquante » pour ces champs.
- Export « Ventes (lignes) » : colonnes v2 en fin de ligne ; nouvel export « Paiements de tickets ».
### Technique
- Migration 0064 (`ventes_enrichies`) : colonnes ajoutées à `sales_entries` sans réécriture, tables `sales_payments` (immuable), `sales_families`, `sales_family_rules`, `sales_service_periods`. ADR-086, ADR-087, K-110 à K-114 ; K-103 et K-104 résolus pour le v2, K-010 partiellement.
### Tests
- `sales-csv-v2.test.ts` (fixture v2), `sales-metrics.test.ts` (non-régression v1), `service-periods.test.ts`, `sales-v2.test.ts` (import, doublons, annulation, droits, isolation, indicateurs de bout en bout).

## [0.82.0] — 29/11/2026 — Masse salariale estimée
### Ajouté
- **Masse salariale chargée estimée** (`/finance/masse-salariale`, règles FIN-PAYROLL-001 à 004) : heures du jour (shifts validés, sinon pointages, sinon planning publié) × taux du contrat en vigueur × (1 + coefficient de charges patronales saisi par établissement, versionné, « à valider par l'expert-comptable »). Aucun taux par défaut : sans coefficient, le brut est affiché et rien n'est ajouté au résultat.
- Injectée dans le labor cost et le résultat estimé. Une charge « salaires et cotisations » saisie fait foi sur les jours qu'elle couvre (choix « S'ajoute à l'estimation » ou « Exclure la charge », audités) ; une facture d'intérim n'est jamais traitée comme un doublon.
- **Alerte masse salariale / CA** : seuil paramétré, sinon objectif du budget du mois.
- Détail par salarié réservé aux rôles qui voient l'équipe ; paramètres sous « budget.manage ».
### Technique
- Migration 0063 (`payroll_parameters`). Calcul des heures du jour partagé avec la préparation de paie (`src/lib/team/day-hours.ts`). ADR-085, K-107 à K-109.
### Tests
- Tests unitaires (`payroll-cost.test.ts`) et d'intégration (`masse-salariale.test.ts`, isolation entre organisations, suppression d'établissement).

## [0.81.0] — 29/11/2026 — Résultat estimé fiable
### Ajouté
- **Coût des marchandises par variation de stock** (règle FIN-RESULT-001, K-019 résolu) : quand des inventaires validés encadrent la période, le résultat estimé utilise stock initial + achats − stock final, proratisé si les inventaires débordent ; sinon il reprend les achats à la date de facture, et la raison est affichée. Méthode indiquée sur le résultat et l'accueil.
- **Double comptage charges / factures** (FIN-RESULT-002, K-020 résolu) : une charge alimentaire ou boissons qui correspond à une facture de la même catégorie et période est exclue du résultat estimé (« certain » ou « probable »), jamais supprimée ; boutons « Garder » et « Exclure » tracés au journal.
- **Marge brute** et taux de marge (FIN-MARGIN-001), « Donnée manquante » sans ventes ou sans coût des marchandises.
- **Ventes** (FIN-SALES-001) : TVA collectée par taux (contrôle de gestion, pas la déclaration), nombre de tickets, ticket moyen HT et TTC, répartition par mode de règlement. Comparaison N-2 sur l'accueil.
- Heure, service, canal, serveur, remises et offerts : « Donnée manquante » jusqu'au format de ventes enrichi.
### Sécurité
- `getOperatingResult` vérifie désormais chaque établissement demandé (`requireEstablishment`).
### Technique
- Migration 0062 (décision de double comptage sur `expense_entries`). ADR-084, K-103 à K-106.
### Tests
- Tests unitaires (coût des marchandises, double comptage, indicateurs de ventes, N-2) et d'intégration (`resultat-fiable.test.ts`, isolation entre organisations).

## [0.80.0] — 29/11/2026 — Mise en route complète et garde-fous
### Ajouté
- **Fiche de l'établissement** (`/administration/etablissements/[id]`) : SIRET contrôlé par la clé de Luhn, code APE au format officiel NN.NNL (les codes « 5610A » existants sont convertis en « 56.10A »), convention collective (IDCC) à confirmer avec l'expert-comptable. Mêmes champs à la création.
- **Charges fixes récurrentes** (mensuelle, trimestrielle, annuelle, avec date de fin) proratisées par le moteur de résultat estimé (règle FIN-ALLOC-003), avec un avertissement quand une charge ressemble à une facture d'achat déjà saisie (double comptage, K-020).
- **« Bien démarrer » complet** : établissement, logiciels, charges récurrentes, budget, rapport programmé, invitation d'un collaborateur, chaque étape calculée sur les vraies données.
- **Connect** : filtre par catégorie (caisse, comptabilité, banque, e-mail, réservation et livraison, réseaux sociaux) et état honnête de chaque connecteur.
- **Page `/modules`** : état de tous les modules avec les 7 statuts du cahier des charges.
- **Sortie d'un salarié** : son accès ALTAIR et son code PIN sont retirés, avec audit et garde-fous (propriétaire jamais retiré). Une fin saisie à l'avance est appliquée par le planificateur (K-101).
### Sécurité
- Le seed de démonstration refuse de s'exécuter en production, sur une base « prod » ou dans une organisation qui n'est pas de démonstration (`src/lib/demo/seed-guard.ts`).
### Technique
- Migration 0061 (identité de l'établissement, récurrence des charges, étapes de mise en route). Registres des modules et des intégrations vérifiés par `tests/unit/registries.test.ts`. Parcours e2e lancé en CI (job `e2e`, non bloquant pour l'instant, K-100). ADR-080 à ADR-083, K-093, K-094, K-100, K-101 ; l'entrée Studio K-089 en double devient K-102.
### Tests
- Tests unitaires (identifiants, récurrence, registres, garde-fou démo) et d'intégration (mise en route, sortie d'un salarié, garde-fou démo).

## [0.79.0] — 29/11/2026 — Studio de visuels
### Ajouté
- **Studio** (`/studio`, module passé de « non commencé » à « partiel ») : visuels prêts à publier dessinés dans le navigateur (`<canvas>`), sans service externe ni payant. Quatre modèles : menu du jour (lignes, formules, mention), plat à la une (photo cadrée automatiquement, bandeau, prix), événement (photo de fond assombrie, bouton), avis client (étoiles, prénom et initiale seulement). Quatre formats : Instagram carré 1080×1080, portrait 1080×1350, story 1080×1920, Facebook 1200×630. Export PNG à la taille exacte, partage direct (feuille de partage du téléphone ou de l'iPad), légende proposée et modifiable.
- **Charte graphique** (`/studio/charte`) par établissement : trois couleurs (palettes de départ, alerte de contraste WCAG), police (classique, moderne, élégant), nom affiché, compte Instagram, contact, logo ; aperçu en direct.
- Reprise en un geste des plats des fiches techniques (prix de vente TTC) et des avis 4-5 ★ de Réputation, selon les droits de chacun.
- Visuels enregistrés, modifiables, dupliqués (par exemple le menu de la veille) et supprimés, avec journal d'audit. La légende est gardée pour servir de brouillon au module Réseaux sociaux.
- Un visuel incomplet (plat sans nom, événement sans date…) ne s'exporte pas : les textes d'exemple de l'aperçu n'apparaissent jamais sur l'image. Prix saisis en décimal (`Money`), jamais en flottant.
### Technique
- Tables `studio_brands` et `studio_visuals` (photo et logo en base, 5 Mo au plus, type vérifié sur les octets). Droits `marketing.view` / `marketing.manage`. Mise en page pure et testée (`src/lib/studio/rules.ts`), peinture sur canvas (`src/lib/studio/paint.ts`).
### Tests
- Tests unitaires de mise en page (tous les modèles dans tous les formats restent dans l'image), d'intégration (droits, cloisonnement, photo, audit) et parcours e2e (export PNG 1080×1920 vérifié).

## [0.78.0] — 29/11/2026 — Inscription des restaurants
### Ajouté
- **Inscription publique** (`/inscription`, lien depuis la connexion) : société, premier établissement et compte du propriétaire créés ensemble.
  - Confirmation de l'adresse par un lien e-mail et le mot de passe choisi.
  - Protections contre les abus : limites par adresse IP et par e-mail, champ piège, temps minimal de saisie, plafond d'e-mails par heure, réponses identiques que l'adresse existe ou non.
  - Liste « Bien démarrer » calculée sur les vraies données.
  - CGU et politique de confidentialité en projet, à faire valider par un professionnel.
- **Société TEST et console du site** (`/plateforme`, réservée à l'administrateur de la plateforme) :
  - La société d'origine devient « TEST » (migration 0058, seulement s'il n'existe qu'une société hors démonstration) et son propriétaire administre le site.
  - Liste des sociétés (métadonnées seulement, aucune donnée métier), ouverture ou fermeture des inscriptions, suspension et réactivation d'une société, choix de la boîte d'envoi de la plateforme.
- **Plusieurs établissements par compte** : un restaurant inscrit peut en ajouter. Un membre limité voit l'établissement qu'il crée.
- **Suppression d'un établissement** : propriétaire seulement, nom à retaper, jamais le dernier. Liste de ce qui sera effacé et liens pour exporter d'abord. Fichiers supprimés, trace gardée au journal.
- **Déconnexion de Pennylane** : le jeton et toutes les données lues depuis Pennylane sont effacés.
### Sécurité
- **Isolation entre restaurants revue avant l'ouverture** (`tests/integration/tenant-isolation.test.ts`) :
  - Un compte n'est plus partagé entre deux sociétés (`users.created_by_organization_id`, `assertAttachable`).
  - Un lien de mot de passe ne passe jamais par la boîte Gmail d'une autre société.
  - Une société suspendue ne peut plus se connecter ni envoyer d'e-mails.
- **Mot de passe oublié** pour un restaurant inscrit sans Gmail : le lien passe par la boîte de la plateforme (société TEST). Il est réservé au compte qui a fait et confirmé l'inscription, et masqué dans la file d'envoi après l'envoi.
### Documentation
- `ALTAIR_PROGRESS.md` : état des lieux complet du cahier des charges (434 points), à mettre à jour à chaque version.
- KNOWN_ISSUES K-089 à K-092, DECISIONS ADR-070 et ADR-071.

## [0.77.0] — 29/11/2026 — L'assistant lit les stocks, le planning et les achats
### Ajouté
- **Assistant** : trois nouveaux outils en lecture seule, avec les mêmes droits que les écrans :
  - « Stocks » (`stock.view`) : stock estimé, produits sous le minimum, valeur.
  - « Planning de la semaine » (`team.view`) : heures par salarié, absences sans motif détaillé, coût brut estimé, budget.
  - « Achats et commandes » (`purchases.view`) : achats HT de la période par catégorie et fournisseur, commandes en cours et en retard.
- Un outil n'est proposé au modèle que si le rôle y a accès (`toolsFor`). Les suggestions de la page Intelligence suivent aussi les droits.
### Sécurité
- Planning : aucune donnée personnelle ni salaire individuel n'est transmis. Pour un rôle sans accès aux données sensibles, le coût n'est pas communiqué quand moins de deux salariés sont planifiés, car le taux horaire de la personne se déduirait sinon.
- Les dates impossibles (ex. 30 février) sont refusées par tous les outils.
### Documentation
- `ALTAIR_MASTER_PLAN.md` : cahier des charges complet transmis par le porteur le 29/11/2026.
- `ROADMAP.md` : phase 6 marquée livrée, phase 8 mise à jour.

## [0.76.0] — 29/11/2026 — Fiabilité et sécurité (audit complet)
### Corrigé
- **Réservations** : deux réservations simultanées ne peuvent plus dépasser la capacité d'un service (verrou par jour de service, contrôle dans la transaction) ; un client sans réservation installé après minuit compte dans le service de la veille ; contrôles de table et du lien public limités à l'organisation et à l'établissement.
- **Stocks et produits** : l'unité d'un produit ne change plus s'il figure dans une commande, un seuil ou un historique de prix ; valorisation d'inventaire à la date de l'inventaire (prix du catalogue en vigueur ce jour-là) ; changements de statut d'inventaire verrouillés.
- **Achats** : statuts de commande, facture et demande d'avoir protégés contre deux validations simultanées ; jours d'attente calculés à la date de Paris.
- **Rapports et budget** : les rapports programmés respectent les droits de leur créateur (et s'arrêtent s'il est désactivé) ; réalisé du mois en cours proratisé ; périodes à la date de Paris.
- **Paie et planning** : contrat pris semaine par semaine ; salariés ayant changé d'établissement bien comptés.
- **Pointeuse et signatures** : compteurs d'essais de code PIN et de code de signature atomiques ; refus et annulation de signature protégés.
- **Comptes** : pas de lien d'invitation ou de réinitialisation pour un compte partagé avec une autre organisation ; un responsable limité à certains établissements ne peut plus donner accès à tous ; décisions d'absence atomiques.
- **HACCP et documents** : périodes trop longues refusées pour le dossier et les exports (erreur claire au lieu d'une erreur serveur) ; renouvellement de document protégé.
- **Automatisations et e-mails** : aperçu et historique limités aux établissements de l'utilisateur ; un e-mail en file n'est plus envoyé deux fois.
- **Devis, idées, assistant** : réponse et renvoi de devis protégés ; recherche avec `%` ou `_` correcte ; regroupement d'idées vérifié ; votes, suppressions de conversation et réponses aux devis inscrits au journal ; le lien public d'un devis ne dépend plus de l'adresse demandée.
### Tests
- Nouveaux tests d'intégration sur ces cas (réservations simultanées, route du dossier HACCP, comptes partagés…).

## [0.75.0] — 29/11/2026 — Saisie conservée en cas d'erreur
### Corrigé
- **Formulaires** : quand l'enregistrement est refusé (champ invalide, doublon, droit manquant…), ce qui a été tapé reste à l'écran pour être corrigé, au lieu d'être effacé. Après un succès, le formulaire se vide comme avant. Concerne une quarantaine de formulaires (fiches, HACCP, achats, équipe, planning, réservations, devis…), via `useKeptSubmit` (`src/components/ui/kept-submit.ts`) et le composant commun `ActionForm`. Le bouton utilisé pour envoyer (par exemple « Enregistrer » ou « Valider ») est toujours transmis. Les champs secrets restent vidés après une erreur : mots de passe, codes de double authentification et de signature, codes PIN de la pointeuse, jetons et clés d'API (la connexion, la double authentification et la création ou réinitialisation de mot de passe gardent leur comportement d'origine). Les formulaires continuent de fonctionner même si la page n'a pas fini de charger (l'action serveur reste branchée sur le formulaire).
- Administration : les fiches société et établissement ne se vident plus pendant l'envoi après un premier enregistrement réussi.
- Fournisseur : après l'enregistrement, la liste « Frais de livraison » garde le mode choisi (elle revenait à l'ancien mode à l'écran).
### Tests
- e2e : saisie de la fiche produit conservée après un code-barres refusé ; formulaire rendu par le serveur toujours relié à son action serveur.

## [0.74.0] — 29/11/2026 — Codes-barres produits
### Ajouté
- **Code-barres sur la fiche produit** (EAN-13, EAN-8, UPC-A, GTIN-14) : clé de contrôle GS1 vérifiée, forme unique (UPC-A et GTIN-14 ramenés à l'EAN-13), unique par organisation (index partiel `purchase_items_org_barcode_uq`, migration `0055_product_barcode`).
- **Scanner à l'inventaire** : bouton « Scanner » sur la saisie du comptage. La caméra du téléphone lit le code quand le navigateur le permet (BarcodeDetector, Chrome Android). Sinon, on tape les chiffres ou on utilise une douchette. Le produit trouvé est affiché seul, prêt à être compté. Un code inconnu est signalé.
- Recherche globale et liste des stocks : un code-barres retrouve son produit.
### Sécurité
- `Permissions-Policy` : caméra autorisée pour le seul domaine d'ALTAIR (`camera=(self)`), toujours interdite aux sites tiers ; micro et géolocalisation restent interdits.
### Corrigé
- Fiche produit : une erreur à l'enregistrement (code-barres invalide, nom déjà pris…) ne vide plus le formulaire.
### Documentation
- K-032 mis à jour (scan livré ; commande multi-fournisseurs restante).
### Tests
- Unitaires (clé GS1, normalisation, refus) ; intégration (unicité par organisation, scan, recherche, retrait) ; e2e (code invalide refusé, scan tapé à l'inventaire, recherche par code).

## [0.73.0] — 29/11/2026 — Commander à nouveau
### Ajouté
- **Commander à nouveau** depuis une commande envoyée, confirmée, reçue ou annulée : nouveau brouillon chez le même fournisseur et pour le même établissement, avec les mêmes produits et quantités (en colis si le conditionnement n'a pas changé, sinon arrondi au colis supérieur), aux derniers prix connus (prix de la commande d'origine à défaut), commentaire repris. Les produits archivés sont ignorés. Le brouillon reste à vérifier et à valider ; rien n'est envoyé au fournisseur.
- Journalisé (`purchase_order.reorder`, avec la commande d'origine) ; droit `purchases.manage` ; date de livraison passée refusée.
### Documentation
- K-032 : modèles de commande couverts par « Commander à nouveau ».
### Tests
- Intégration (lignes, colis, prix, produits archivés, refus) et e2e (depuis la commande reçue).

## [0.72.0] — 29/11/2026 — Photos sur les demandes d'avoir
### Ajouté
- **Photos jointes à une demande d'avoir** (produit abîmé, colis, étiquette) : 4 au maximum par demande, prises directement à l'appareil photo sur téléphone et réduites avant l'envoi ; affichées sur la fiche et sur le document imprimable. Table `credit_request_photos` (migration `0054_credit_photos`), images JPEG/PNG/WebP vérifiées sur leurs premiers octets, 5 Mo au maximum.
- Ajout et retrait seulement tant que la demande est à envoyer ou envoyée (droit `purchases.manage`), journalisés (`credit_request.photo_add`, `credit_request.photo_remove`) ; consultation réservée aux personnes qui ont accès à l'établissement (`/achats/avoirs/photo/[id]`).
### Documentation
- K-029 résolu.
### Tests
- Intégration (ajout, lecture, retrait, format refusé, limite de 4, lecture seule, cloisonnement, demande soldée) et e2e (photo jointe depuis la fiche).

## [0.71.0] — 29/11/2026 — Recherche globale
### Ajouté
- **Recherche globale** (`/recherche`, champ dans l'en-tête sur ordinateur, lien « Rechercher » dans le menu sur téléphone) : clients, équipe, fournisseurs, produits, fiches techniques, réservations (à venir d'abord), devis, demandes commerciales et documents, 6 résultats par famille.
- Chaque famille n'est cherchée que si le rôle peut la consulter ; filtrage par organisation et par établissements accessibles (mêmes règles que les listes) ; lecture seule ; jokers SQL échappés.
### Tests
- Intégration (familles, casse, longueur minimale, jokers, rôle chef, périmètre d'établissement, cloisonnement) et e2e (recherche depuis l'en-tête).

## [0.70.0] — 29/11/2026 — Nouveautés vues par compte
### Modifié
- La pastille « Nouveautés » de la barre latérale suit le **compte** (colonne `users.seen_release`, migration `0053_seen_release`) et non plus seulement le navigateur : une version lue sur un appareil ne s'affiche plus comme nouvelle sur un autre. Une écriture et une ligne de journal (`user.release_seen`) par version.
### Documentation
- K-028 résolu.
### Tests
- Intégration (une écriture par version, propre à chaque compte, version invalide ignorée) et e2e (nouvelle connexion sans pastille).

## [0.69.0] — 29/11/2026 — Exports Excel mis en forme
### Modifié
- **Exports Excel (.xlsx)** des rapports : colonnes HT, TVA, TTC, Montant et Acompte au format euros (« 1 234,56 € »), dates en vraies dates Excel (format JJ/MM/AAAA, triables), filtres automatiques sur la ligne d'en-tête. Les valeurs restent écrites sans passer par un nombre JavaScript.
### Documentation
- K-077 mis à jour.
### Tests
- Unitaires (numéros de série des dates, dates impossibles, format euros, filtres).

## [0.68.0] — 29/11/2026 — Contrôle du SMIC
### Ajouté
- **Alerte « taux horaire sous le SMIC »** (centre d'alertes, section Équipe, droit `team.manage`) et avertissement sur l'onglet Contrats de la fiche salarié, pour le contrat en cours : taux horaire saisi, ou salaire mensuel ramené à l'heure (h × 52 / 12), comparé au SMIC horaire brut.
- Montant de référence daté et sourcé dans `src/lib/team/minimum-wage.ts` : 12,31 € (métropole, salarié majeur), vérifié le 29/11/2026 sur service-public.gouv.fr (fiche F2300). Pas de contrôle pour un mineur, l'apprentissage, la professionnalisation, un stage ou un dirigeant. Aide non bloquante : les minima de la grille HCR ne sont pas contrôlés.
### Modifié
- Démonstration : taux horaires des contrats fictifs à 12,40 € (au-dessus du SMIC).
### Documentation
- K-037 mis à jour.
### Tests
- Unitaires (taux saisi, salaire mensuel, arrondi, exclusions) et intégration (contrat en cours seulement, mineur, apprenti, CDD terminé, droits, cloisonnement).

## [0.67.0] — 29/11/2026 — Étiquettes clients
### Ajouté
- **Étiquettes libres sur les fiches clients** (« amateur de vin », « entreprise », « famille »…) : 10 par fiche, 30 caractères chacune, en minuscules et sans doublon ; suggestions des étiquettes déjà utilisées.
- **Liste des clients filtrée par étiquette** (avec le nombre de fiches), étiquettes visibles sur la liste et sur la fiche, colonne « Étiquettes » dans l'export.
- **Campagne ciblée sur une étiquette** : un segment par étiquette portée par des clients d'accord (20 au plus, les plus fréquentes d'abord), toujours limité aux clients qui ont donné leur accord e-mail.
- Fusion de fiches : étiquettes réunies ; anonymisation : étiquettes effacées. Le journal d'audit note qu'elles ont changé, sans leur contenu.
- Migration `0052_customer_tags` (`customers.tags`).
### Documentation
- K-071 mis à jour.
### Tests
- Unitaires (normalisation, limites, fusion, segment) et intégration (filtre, cloisonnement, périmètre d'établissement, droits, modification, campagne, fusion, anonymisation) ; e2e (saisie, export, filtre).

## [0.66.0] — 29/11/2026 — Renvoi automatique des e-mails
### Ajouté
- **Nouvel essai espacé** après une erreur d'envoi : 5 min, 15 min, 1 h puis 4 h (5 essais en tout), par le planificateur interne ; un passage trop tôt ne retente plus l'e-mail. La page Équipe › E-mails affiche l'heure du prochain essai.
- **Bouton « Renvoyer »** sur un e-mail en échec de moins de 7 jours, et « Renvoyer les N e-mails en échec » (droit `connect.manage`, boîte connectée ; journal d'audit `mail.retry`). Les codes de signature (expirés entre-temps) et les e-mails de test ne sont pas renvoyés. Utile après une coupure de la boîte : les e-mails mis en échec à la désactivation repartent.
- Migration `0051_mail_retry` (`email_outbox.next_attempt_at`).
### Documentation
- K-053 résolu.
### Tests
- Intégration (attente entre essais, planificateur, échec après 5 essais, renvoi, droits, cloisonnement, types non renvoyables, boîte coupée) et e2e (renvoi d'un clic).

## [0.65.0] — 29/11/2026 — Préparation de la paie
### Ajouté
- **Pointeuse › Paie du mois** (droit `clock.manage`) : pour chaque salarié de l'établissement, heures travaillées du mois, heures complémentaires (temps partiel, jusqu'à 35 h) et supplémentaires par tranche de la convention HCR (36e à 39e heure +10 %, 40e à 43e +20 %, au-delà +50 %), repas pris sur place, absences par motif (journées et demi-journées), absences injustifiées.
- Source des heures, jour par jour : shift validé, sinon pointage, sinon planning (signalé « prévu » en orange) ; les pointages hors ligne à valider sont signalés et non comptés. Semaines rattachées au mois par leur lundi (règle affichée).
- **Export CSV pour le cabinet de paie** (une ligne par salarié, heures en décimal). Aide à la saisie : aucun montant calculé, le bulletin reste établi par le cabinet.
### Documentation
- K-080 et K-010 mis à jour.
### Tests
- Unitaires (tranches HCR, temps partiel, extra, semaines du mois) et intégration (droits, cloisonnement, sources des heures, repas, absences, pointages à valider) ; e2e (page et export).

## [0.64.0] — 29/11/2026 — Double authentification obligatoire pour la direction
### Ajouté
- **Administration › Double authentification obligatoire** : le propriétaire ou l'administrateur peut l'imposer aux comptes de direction (propriétaire, administrateur, directeur, comptable). Un compte concerné qui ne l'a pas encore activée est redirigé vers « Mon profil » (message explicatif) et ne voit rien d'autre tant qu'il ne l'a pas activée.
- Garde-fous : impossible à imposer sans l'avoir soi-même activée, ni sans clé de chiffrement sur le serveur (personne n'est enfermé) ; sans effet dans l'organisation de démonstration ; journal d'audit `org.require_mfa`.
- La liste des membres indique qui a activé la double authentification, avec le nombre de comptes de direction qui ne l'ont pas.
- Migration `0050_require_mfa` (`organizations.require_mfa`).
### Tests
- Intégration (règle par rôle, démonstration, droits, refus sans double authentification personnelle, journal) et e2e (refus explicite depuis un compte sans double authentification).

## [0.63.0] — 29/11/2026 — Pointage par QR code
### Ajouté
- **Pointage avec son téléphone** : quand la direction l'active (Pointeuse › Codes PIN, carte « Pointage par QR code », droit `clock.manage`), la borne affiche un QR code qui change toutes les 30 secondes. Le salarié le scanne, connecté à son espace ALTAIR, et choisit Arrivée, Pause ou Départ, sans code PIN (page `/moi/pointer`).
- Le code est signé par établissement (clé propre, jamais affichée) et accepté 2 minutes au plus : une photo du code ne sert pas plus tard ni dans un autre établissement. Heure du serveur, même enchaînement imposé qu'à la borne, source « QR code (téléphone) » dans les présences, journal d'audit `clock.punch_qr` et `clock.qr_settings`.
- Le compte doit être relié à la fiche salarié de l'établissement (espace salarié) ; sinon le pointage est refusé avec un message clair.
- Migration `0049_clock_qr` (réglages par établissement, source `qr` acceptée).
### Documentation
- K-080 mis à jour.
### Tests
- Intégration (désactivé par défaut, droits, rotation et durée de validité, autre établissement, compte sans fiche, enchaînement, désactivation) et e2e (activation, QR sur la borne, pointage depuis le téléphone du salarié).

## [0.62.0] — 29/11/2026 — Budget mensuel
### Ajouté
- **Budget** (`/finance/budget`, menu Finance) : objectifs par établissement et par mois (CA HT, couverts, charges HT, food cost, beverage cost, labor cost), avec recopie possible jusqu'en décembre. Saisie réservée au propriétaire, à l'administrateur, au directeur et au comptable (nouveau droit `budget.manage`) ; lecture pour les rôles qui voient la finance.
- **Budget contre réalisé** du mois choisi : réalisé estimé d'ALTAIR, pourcentage de l'objectif atteint (montants et couverts) ou écart en points (ratios), en vert quand l'objectif est tenu. Mois en cours : objectif ramené au prorata des jours écoulés. Plusieurs établissements : cumul et ratios pondérés par le CA visé, et aucun objectif affiché si un établissement n'en a pas (cumul non comparable).
- Tuile « Budget du mois (CA HT) » sur le centre de commande.
- Budget fictif dans l'organisation de démonstration uniquement.
- Migration `0048_monthly_budgets` ; journal d'audit `budget.save`, `budget.delete`.
### Tests
- Intégration (droits, validation, recopie, mois terminé et en cours, cumul partiel, pondération, suppression, cloisonnement) et e2e (saisie, tuile, lecture seule).

## [0.61.0] — 29/11/2026 — Centre de commande : comparaison N-1
### Ajouté
- Sur le centre de commande, chaque indicateur (CA TTC et HT, couverts, ticket moyen, résultat d'exploitation estimé, marge, charges, ratios de coût) affiche la **même période un an avant** et l'évolution (en % ; en points pour les ratios). Vert quand c'est favorable : hausse du CA ou du résultat, baisse d'une charge ou d'un ratio de coût.
- Sans données l'an dernier, la ligne indique « N-1 : Donnée manquante » (jamais 0) ; pas d'évolution calculée sur une base nulle.
- Calcul en décimal exact (`figureChange`, `src/lib/finance/compare.ts`).
### Tests
- Unitaires (évolution, résultat négatif, points, donnée manquante) et e2e (démo sans historique : « Donnée manquante »).

## [0.60.0] — 29/11/2026 — Demandes de groupe en ligne
### Ajouté
- **Formulaire public de demande de groupe, privatisation, séminaire, fête ou traiteur** (`/reserver/<jeton>/groupe`), proposé depuis la page de réservation en ligne quand la case « Accepter aussi les demandes de groupe et de privatisation » est cochée (Réservations › Horaires). Type d'événement, date souhaitée, nombre de personnes, contact (téléphone ou e-mail), société et message.
- La demande arrive dans **Commercial** à l'étape « Nouveau », source « Site internet », avec une relance le jour même ; l'équipe commerciale est prévenue dans la cloche et le client reçoit un accusé de réception si la boîte Gmail est configurée. Rien n'est réservé ni chiffré automatiquement.
- Mêmes garde-fous que la réservation en ligne (champ piège, 5 demandes par heure et par connexion, lien renouvelable) ; fermé si le compte qui a ouvert la page n'a plus le droit de gérer les devis.
- Migration `0047_online_groups`.
### Documentation
- K-082 : formulaire public disponible ; la demande n'est toujours pas créée depuis un e-mail reçu.
### Tests
- Intégration (option fermée par défaut, demande créée dans Commercial, cloche, garde-fous) et e2e (demande depuis un téléphone, visible dans Commercial).

## [0.59.0] — 29/11/2026 — Réservation en ligne
### Ajouté
- **Réservation en ligne par les clients** : dans Réservations › Horaires, une carte « Réservation en ligne » active un lien public personnel (`/reserver/…`) avec son QR code, à mettre sur le site, Google ou les réseaux. Le client choisit le jour, le nombre de couverts et un créneau réellement libre (services ouverts, capacité, délai minimal et horizon réglables), puis laisse ses coordonnées.
- Demande « en attente » par défaut (e-mail « demande reçue » au client si la boîte Gmail est configurée) ou confirmation automatique au choix ; l'équipe est prévenue dans la cloche.
- Garde-fous : nombre de couverts maximum, champ piège anti-robots, 5 demandes par heure et par connexion, lien renouvelable (l'ancien cesse de fonctionner), page fermée si la personne qui l'a activée perd le droit de gérer les réservations.
- Migration `0046_online_booking`.
### Documentation
- K-068 : la réservation en ligne existe ; toujours ni acompte, ni empreinte bancaire, ni SMS.
### Tests
- Intégration (créneaux proposés, demande en attente, confirmation automatique, garde-fous).

## [0.58.0] — 29/11/2026 — Messages non lus signalés par e-mail
### Ajouté
- **Rappel par e-mail des messages d'équipe non lus** : quand un message attend depuis plus de 30 minutes, un e-mail part (une fois par lot de nouveaux messages, de 7 h à 22 h, heure de Paris) avec le nombre de messages et les expéditeurs, jamais le contenu. Passage du planificateur toutes les 15 minutes ; rien sans boîte Gmail configurée ni pour l'organisation de démonstration.
- Chacun peut désactiver ou réactiver ces e-mails en bas de la page Messages.
- Migration `0045_message_emails` : `conversation_members.notified_at`, `users.message_emails`.
### Documentation
- K-047 : notification e-mail ajoutée ; la messagerie reste rafraîchie toutes les 8 à 15 s (pas de temps réel).
### Tests
- Intégration (sans boîte, délai de 30 min, horaires, un seul rappel, relance sur nouveau message, lu, désactivé, contenu jamais envoyé).

## [0.57.0] — 29/11/2026 — Mot de passe oublié
### Ajouté
- **« Mot de passe oublié ? »** sur la page de connexion (`/mot-de-passe-oublie`) : lien personnel valable 1 heure, à usage unique, envoyé par la boîte Gmail de l'organisation. Même réponse que l'adresse existe ou non, limitation par adresse IP et 3 demandes par heure et par compte ; une nouvelle demande annule le lien précédent.
- Page `/reinitialiser` : nouveau mot de passe (mêmes règles), toutes les sessions fermées, verrouillage levé ; on se reconnecte ensuite (double authentification comprise), sans connexion automatique.
- **Lien de nouveau mot de passe** donné par la direction dans Administration › Membres (24 heures), pour un membre déjà connecté quand l'e-mail n'est pas configuré.
- Migration `0044_password_reset` : `account_invites.purpose` (`invite` ou `reset`) ; un lien d'invitation ne sert pas à réinitialiser, et inversement.
- Journal d'audit : `auth.reset_request`, `auth.password_reset`, `member.reset_link`.
### Documentation
- K-006 résolu (invitations v0.56.0, rôles et mot de passe oublié).
### Tests
- Intégration (sans boîte d'envoi, compte inconnu, lien unique, sessions fermées, limite horaire, lien de la direction, garde-fous) et e2e (parcours « mot de passe oublié », lien invalide).

## [0.56.0] — 29/11/2026 — Inviter les membres de la direction
### Ajouté
- **Membres** dans `/administration` (droit `members.manage`, propriétaire et administrateur) : inviter un gérant, directeur, comptable, chef, lecteur… avec son rôle et ses établissements (tous ou une sélection). Lien personnel de 7 jours à usage unique vers `/bienvenue` (envoyé par e-mail si la boîte Gmail est configurée, sinon à transmettre), nouveau lien si besoin, modification du rôle et du périmètre (sessions fermées pour appliquer les nouveaux droits), retrait de l'accès (historique conservé).
- Garde-fous : jamais sur son propre compte ; le rôle Propriétaire ne se donne ni ne se retire ici ; seul le propriétaire gère un administrateur ; un compte existant déjà utilisé garde son mot de passe (aucun lien de prise en main).
- Journal d'audit : `member.invite`, `member.update`, `member.reinvite`, `member.remove`.
### Corrigé
- La carte « Membres » renvoyait encore vers un script en ligne de commande (« invitation ajoutée en phase 6 »).
### Tests
- Intégration (invitation, lien unique, périmètre, changement de rôle, garde-fous, cloisonnement, retrait) et e2e (invitation depuis l'administration).

## [0.55.0] — 29/11/2026 — Centre de commande relié aux modules
### Corrigé
- Le centre de commande affichait encore « Trésorerie : source non connectée », « Réservations prévu en phase 7 » et « Avis clients prévu en phase 8 », avec des liens vers des pages « à venir », alors que ces modules existent.
### Ajouté
- **Tuiles réelles** (selon les droits du rôle, sur l'établissement ou le groupe choisi) : solde bancaire (relevés importés), factures fournisseurs à payer sous 30 jours (et en retard), réservations et couverts du jour (à confirmer), note moyenne des avis et avis négatifs sans réponse. Chaque tuile ouvre son module ; une donnée absente s'affiche « Donnée manquante ».
- Les tuiles sont aussi visibles des rôles sans accès aux chiffres financiers (selon leurs droits).
- Service `src/lib/services/dashboard.ts` (`dashboardTiles`), qui réutilise les services de chaque module.
### Tests
- Intégration (tuiles, droits, périmètre vide) et e2e (tuiles visibles, aucun lien « module à venir »).

## [0.54.0] — 29/11/2026 — Rapports : comparaison avec l'année précédente (N-1)
### Ajouté
- **Colonne « N-1 »** dans la section « Ventes et résultat estimé » du rapport de gestion (`/rapports`, PDF, e-mail des envois automatiques) : même période un an plus tôt (mois entier → même mois de l'année d'avant ; un 29 février devient le 28). « — » quand il n'y a pas de données l'année d'avant.
- `sameLastYear(period)` dans `src/lib/reports/period.ts`.
### Documentation
- K-010 : la comparaison N-1 est faite dans les rapports ; budget et granularité horaire restent à faire.
### Tests
- Unitaires (`sameLastYear`) et intégration (valeur N-1 du rapport).

## [0.53.0] — 29/11/2026 — Coût de maintenance par équipement
### Ajouté
- **Coût sur 12 mois par équipement** : colonne « Coût 12 mois HT » dans le registre `/maintenance` et carte « Coût sur 12 mois » sur la fiche (coût HT, nombre d'interventions, réparations de pannes, interventions sans coût). Somme Decimal des interventions non annulées.
- **Prix d'achat HT** (facultatif) dans la fiche équipement ; quand les réparations de l'année atteignent 50 % du prix d'achat, ALTAIR suggère de comparer avec un appareil neuf (« à remplacer ? », indicatif). Sans prix d'achat : « Donnée manquante ».
- Migration `0043_equipment_price` : colonne `equipment.purchase_price_ht`.
### Tests
- Unitaires (`repairVerdict`) et intégration (coût 12 mois, prix invalide refusé, avis de remplacement).

## [0.52.0] — 29/11/2026 — Heure limite du plan de nettoyage
### Ajouté
- **« À faire avant »** (facultatif) sur chaque poste du plan de nettoyage (`/haccp/nettoyage/plan`, à la création ou directement sur un poste existant) : passé l'heure (Paris), le jour où le poste est à faire, il est marqué « En retard » sur l'écran du cuisinier et une alerte importante remplace l'alerte « à faire » ; reprise par les automatisations HACCP.
- Migration `0042_cleaning_due` : colonne `cleaning_tasks.due_by`.
### Tests
- Intégration (saisie invalide refusée, retard selon l'heure, effacement).

## [0.51.0] — 29/11/2026 — Annuler un import de ventes
### Ajouté
- **« Annuler l'import »** dans l'historique de `/ventes` (droit `sales.import`) : après confirmation et avec un motif obligatoire, les lignes du lot sont retirées d'ALTAIR (chiffre d'affaires, rapports, résultat estimé), le lot reste dans l'historique avec la date d'annulation, et le journal d'audit garde le nombre de lignes, les totaux d'avant et le motif (`sales.revert`). Cashpad n'est jamais modifié.
- Le même fichier (ou une version corrigée) peut ensuite être réimporté.
### Documentation
- K-005 résolu ; T-008 fait.
### Tests
- Intégration (motif obligatoire, droits, autre organisation, lignes retirées, lot conservé, journal, double annulation refusée, réimport).

## [0.50.0] — 29/11/2026 — Créneaux : tables réellement libres
### Ajouté
- **Formulaire de réservation** : chaque créneau indique, d'après le plan de salle et les tables déjà attribuées, s'il n'y a « Aucune table libre » pour ce nombre de couverts sur toute la durée du repas, ou s'il faut « Tables à rapprocher » (assez de places libres, mais pas sur une seule table).
- Indicatif : la capacité réglée par créneau et par service reste la règle de refus ; sans plan de salle, rien n'est affiché.
### Tests
- Unitaire (une table, tables à rapprocher, aucune, table qui se libère) ; intégration (indication par créneau selon les tables prises).

## [0.49.0] — 29/11/2026 — Service en direct : client qui reste plus longtemps
### Ajouté
- **Alerte « table encore occupée »** dans `/reservations/service` : à partir de 10 minutes avant la fin prévue d'un client installé, si la réservation suivante sur la même table arrive dans les 45 minutes (ou est déjà là), un bandeau le signale avec le nom et l'heure.
- Le bandeau propose jusqu'à trois tables assez grandes et libres jusqu'à la fin de la réservation (plus petites d'abord) et un bouton « Changer de table » qui ouvre directement le déplacement.
### Tests
- Unitaires (conflit selon l'heure, tables proposées) ; intégration (conflit détecté, pas d'alerte avant l'heure, table proposée).

## [0.48.0] — 29/11/2026 — Désabonnement en un clic dans les campagnes
### Ajouté
- **En-têtes `List-Unsubscribe` et `List-Unsubscribe-Post`** (RFC 8058) sur chaque e-mail de campagne : Gmail, Apple Mail ou Outlook affichent leur bouton « Se désabonner », qui retire l'accord e-mail de la fiche client comme le lien du message. Repli par réponse à la boîte d'envoi. Meilleure délivrabilité (exigence de Gmail pour les envois en nombre).
- Route publique `/api/desabonnement` : POST = désabonnement en un clic (réponse identique que le jeton soit valide ou non) ; GET = renvoi vers la page de désabonnement habituelle.
- Migration `0041_list_unsubscribe` : colonne `email_outbox.list_unsubscribe` (seulement pour les campagnes, adresse https).
### Tests
- Unitaire (en-têtes) ; intégration (adresse enregistrée pour l'envoi réel et pas pour l'essai, POST et GET, jeton inconnu).

## [0.47.0] — 29/11/2026 — Automatisations sur événements
### Ajouté
- **Trois déclencheurs « événement »** dans `/automatisations` : réservation du jour ou du lendemain annulée (urgente si c'est pour aujourd'hui : la table se libère), nouvelle réservation de groupe (8 couverts ou plus), devis accepté par un client (en ligne ou à la main).
- Un événement est signalé **une seule fois** par personne et par règle (cloche, e-mail si demandé), repris s'il date de moins de 24 h ; chacun ne reçoit que ce que son rôle lui permet de voir.
- Liste des déclencheurs séparée entre « situations » (signalées chaque jour tant qu'elles durent) et « événements ».
### Tests
- Intégration (fenêtre de 24 h, annulations trop anciennes ou lointaines ignorées, droits, pas de deuxième signalement le lendemain) ; parcours e2e (déclencheur proposé).

## [0.46.0] — 29/11/2026 — Thèmes des avis clients
### Ajouté
- **« Ce dont parlent vos clients »** sur `/reputation` : service et accueil, attente, plats, prix, portions, ambiance, propreté, réservation, repérés par mots-clés dans le texte des avis des 12 derniers mois (sans IA, rien ne sort d'ALTAIR). Pour chaque thème : nombre d'avis, dont négatifs et positifs ; les plus critiqués en haut. Indicatif, présenté comme tel.
- Filtre par thème (`/reputation?t=attente`), thèmes affichés sur chaque avis et sur la fiche.
- Le brouillon de réponse à un avis négatif cite les thèmes relevés (« vos remarques sur le service et l'attente »).
### Tests
- Unitaires (repérage sans accents, mots entiers, statistiques, brouillon) ; intégration (filtre, statistiques) ; parcours e2e (thèmes, filtre, brouillon).

## [0.45.0] — 29/11/2026 — Export Excel natif des rapports
### Ajouté
- **Classeurs Excel (.xlsx)** pour chaque export de `/rapports` (ventes, achats, banque, devis…) : bouton « Excel » à côté de « CSV ». Une feuille, ligne d'en-tête en gras et figée, largeur des colonnes ajustée ; les montants sont de vrais nombres (somme possible directement dans Excel), convertis depuis le texte sans passer par un nombre JavaScript. Dates, numéros de téléphone et codes restent du texte.
- Mêmes droits, même cloisonnement et même journal d'audit (`report.export`) que le CSV.
### Tests
- Unitaires (détection des nombres, contenu du classeur, échappement) ; intégration (export .xlsx, droits, autre organisation) ; parcours e2e (téléchargement Excel).

## [0.44.0] — 29/11/2026 — Rappel des réservations la veille
### Ajouté
- **Rappel par e-mail la veille** (`/reservations/horaires`, droit `reservations.settings`) : désactivé par défaut, heure de départ au choix (7 h – 21 h, heure de Paris). Le planificateur envoie un rappel à chaque réservation confirmée du lendemain qui a un e-mail, une seule fois (`reservations.reminder_sent_at`) ; sans boîte Gmail configurée, rien ne part et l'écran le signale ; jamais d'envoi pour l'organisation de démonstration.
- Fiche réservation : date d'envoi du rappel.
- Migration `0040_reservation_reminders` : table `reservation_settings`, colonne `reservations.reminder_sent_at`.
### Tests
- Intégration (réglages et droits, cloisonnement, pas d'envoi sans boîte ni avant l'heure, un seul rappel, réservations à confirmer et sans e-mail exclues) ; parcours e2e (réglage, lecture seule).

## [0.43.0] — 29/11/2026 — Fusion des fiches clients en double
### Ajouté
- **Doublons possibles** sur la fiche client (même nom de famille, sans tenir compte des accents ni des majuscules) et bouton « Fusionner dans cette fiche » (`customers.manage`).
- La fusion rattache réservations, devis, demandes commerciales et envois marketing à la fiche gardée, complète ses champs vides, met bout à bout notes, préférences et allergies (aucune allergie perdue), garde le consentement le plus récent, supprime l'autre fiche et l'inscrit au journal (`customer.merge`).
- Démo : un doublon « C. Lefèvre (démo) » à fusionner.
### Tests
- Intégration (doublons, refus entre organisations, fusion, allergies conservées, journal) ; parcours e2e de fusion sur téléphone.

## [0.42.0] — 29/11/2026 — Améliorations : check-lists, commercial, investissements
### Ajouté
- **Heure limite des check-lists** (« À faire avant », facultative) : badge « En retard » sur `/haccp/checklists` et alerte importante passé l'heure (heure de Paris) ; reprise par les automatisations HACCP. Migration `0039_checklist_due` (colonne `checklist_templates.due_by`).
- **Commercial en colonnes** (`/commercial?vue=colonnes`) : une colonne par étape, montant du devis ou budget annoncé, relances en retard signalées.
- **Investissements** : en choisissant un établissement suivi, ALTAIR affiche le CA HT et le résultat estimé des 12 derniers mois complets et propose « Reprendre ces chiffres » (estimation de gestion, réservé à qui voit la finance).
### Documentation
- KNOWN_ISSUES : K-035, K-040 et K-041 marqués résolus ; K-062, K-064, K-082 et K-083 mis à jour ; doublon K-080 renuméroté K-086.
### Tests
- Règle d'heure limite ; intégration (saisie, retard selon l'heure, effacement) ; période des 12 derniers mois et droits ; parcours e2e (colonnes, reprise des chiffres).

## [0.41.0] — 29/11/2026 — Entraide et ambassadeurs (boîte à idées, lot 3)
### Ajouté
- **Entraide** (`/idees/entraide`, droit `feedback.use`) : forum interne à l'organisation (pas de page publique) ; sujets numérotés en trois catégories (question, astuce, discussion), partie d'ALTAIR facultative, recherche, filtres « sans réponse », « résolus », « mes sujets » ; épinglés en tête puis par dernière activité.
- **Réponses et solution** : l'auteur du sujet et les personnes qui ont déjà répondu sont prévenus ; sur une question, l'auteur (ou un ambassadeur) marque la réponse qui l'a aidé, son auteur est remercié dans la cloche.
- **Sujet → idée** : l'auteur ou un ambassadeur transforme un sujet en idée de la boîte à idées (texte repris, lien retour, une seule fois).
- **Modération** : direction et ambassadeurs épinglent, ferment aux réponses, masquent une réponse (retirée comme solution) ; la direction masque un sujet (l'auteur le voit encore). Nouveaux sujets notifiés à la direction et aux ambassadeurs.
- **Contributeurs** (`/idees/contributeurs`) : points entiers (idée 2, idée livrée 10, voix reçue d'un collègue 1, sujet 1, réponse 1, solution 5), niveaux, badges Ambassadeur et Testeur ; la direction nomme ou retire les ambassadeurs (la personne est prévenue).
- Navigation commune de la boîte à idées : Idées, Feuille de route, Entraide, Contributeurs, À trier.
- Migration `0038_entraide` : tables `forum_topics`, `forum_replies`, `feedback_ambassadors`. Journal : `forum.topic`, `forum.reply`, `forum.solution`, `forum.moderate`, `forum.hide_reply`, `forum.to_idea`, `forum.ambassador_add`, `forum.ambassador_remove`.
### Tests
- Règles (barème et niveaux) ; intégration (numérotation, cloisonnement, notifications, solution réservée à l'auteur ou aux ambassadeurs, fermeture, masquage, sujet devenu idée, points sans se compter soi-même) ; e2e (question, réponse de la direction, ambassadeur nommé, solution, sujet devenu idée).

## [0.40.0] — 29/11/2026 — Réputation
### Ajouté
- **Avis clients** (`/reputation`, permissions `reviews.view` : direction, gérant, comptable, lecture seule ; `reviews.manage` : direction, gérant) : Google, Tripadvisor, TheFork, Facebook, en direct, autre ; saisie en quelques secondes ou import CSV (date, note, auteur, texte, plateforme), doublons ignorés, erreurs ligne par ligne.
- **Indicateurs** : note moyenne exacte (décimal), moyenne des 90 derniers jours et évolution, répartition par étoiles, moyenne par plateforme, taux de réponse, avis négatifs sans réponse depuis plus de 2 jours (aussi dans les alertes et comme déclencheur d'automatisation).
- **Réponse** : brouillon préparé selon la note, au prénom de l'auteur et signé, à relire, copier puis publier soi-même ; enregistrée avec sa date ; note interne (cause, geste commercial).
- **Lien et QR code** « laisser un avis » (`/reputation/lien`) à imprimer pour la salle.
- ALTAIR ne lit ni ne publie rien sur Google : l'accès à l'API Business Profile doit être accordé par Google (registre des intégrations mis à jour).
- Migration `0037_reputation` : tables `reviews` (unicité par empreinte) et `reputation_settings`. Démo : cinq avis fictifs.
### Tests
- Règles (moyennes, réponses, retard, brouillon, import) ; intégration (saisie, doublon, droits, cloisonnement, alerte, réponse, import, journal) ; e2e sur téléphone.

## [0.39.0] — 29/11/2026 — Feuille de route et Testeurs ALTAIR (boîte à idées, lot 2)
### Ajouté
- **Feuille de route** (`/idees/feuille-de-route`, droit `feedback.use`) : colonnes Prévu, En cours, Livré récemment (90 jours, avec la version), triées par soutien ; vote possible sur ce qui n'est pas livré ; jamais les problèmes signalés. Interne à l'organisation (pas de page publique : ALTAIR reste sans inscription publique).
- **Micro-questions après usage** : encart discret « Cela vous a fait gagner du temps ? » (oui / non + commentaire facultatif) après 3 visites d'une même partie et 20 secondes sur la page ; une fois par partie et par version, au plus une fois toutes les 20 heures (contrôlé côté serveur), « Ne plus me poser de question » ; jamais sur l'accueil, les idées, les notifications, les nouveautés, le profil.
- **Résultats pour la direction** (`/idees/gestion`) : par partie, oui / non / part de oui (calcul entier), derniers commentaires anonymes, 90 jours ; avertissement sous 5 réponses.
- **Testeurs ALTAIR** : chacun rejoint ou quitte le programme depuis la feuille de route ; la direction est prévenue et voit la liste (rôle, date, idées et commentaires) ; quand une idée passe « En cours », les testeurs qui ne la suivent pas déjà reçoivent une invitation dans la cloche.
- Migration `0036_feedback_lot2` : tables `feedback_pulses` (une réponse par personne, partie et version) et `feedback_testers`. Journal : `feedback.pulse`, `feedback.tester_join`, `feedback.tester_leave`.
### Tests
- Règles (partie concernée, part de oui arrondie) ; intégration (feuille de route et cloisonnement, fréquence des questions, résultats réservés à la direction, testeurs et invitations sans doublon) ; e2e (feuille de route, devenir testeur, micro-question).

## [0.38.0] — 29/11/2026 — Automatisations
### Ajouté
- **Règles SI/ALORS** (`/automatisations`, permission `automations.manage` : propriétaire, administrateur, direction) : SI une situation apparaît (HACCP, tâches en retard, panne ou entretien, stock, commande en retard, avoir sans réponse, hausse de prix, marge, fiche incomplète, document à renouveler, relance commerciale), gravité au choix, un ou tous les établissements, ALORS prévenir des membres choisis.
- **Prévenir sans trop prévenir** : cloche de l'application, et e-mail récapitulatif si demandé et si la boîte d'envoi est configurée (jamais depuis la démonstration) ; chaque destinataire ne reçoit que ce qu'il a le droit de voir ; une situation une fois par jour et par personne ; au plus 10 messages par passe, puis un récapitulatif ; de 7 h à 22 h, toutes les 15 minutes (planificateur interne).
- **Aperçu** (« Voir ce qu'elle signalerait »), pause d'une règle, modification, suppression, journal des signalements.
- **Arrêt d'urgence** avec motif obligatoire : plus rien ne tourne, y compris une passe déjà commencée ; reprise en un clic. Tout est journalisé.
- Aucune règle ne modifie de données : les actions automatiques (commande, message client) viendront plus tard.
- Migration `0035_automations` : tables `automation_rules`, `automation_runs` (unicité par règle, personne, jour et situation), `automation_settings`. Démo : une règle fictive.
### Tests
- Règles (gravité, clé, heures) ; intégration (droits, destinataires, une fois par jour, droits de chaque destinataire, heures, arrêt d'urgence, pause, journal) ; e2e sur téléphone.

## [0.37.0] — 29/11/2026 — Investissements
### Ajouté
- **Simulations** (`/investissements`, permissions `investments.view` : direction et comptable ; `investments.manage` : direction) : rachat d'un fonds ou de parts, travaux, équipement, ouverture ; rattachées à l'organisation ou à un établissement (masquées hors périmètre).
- **Saisie avec résultat en direct** : prix, frais, travaux, stock et trésorerie de départ, apport, taux, durée, chiffre d'affaires, EBE, retraitements, rémunération du dirigeant, renouvellement du matériel ; montants à la française (« 250 000 », « 4,5 »).
- **Résultats** : besoin total, part de l'apport, emprunt, mensualité (prêt amortissable), intérêts et coût total du crédit, tableau d'amortissement annuel au centime, EBE retraité et marge, disponible pour rembourser, couverture de la dette (DSCR) avec repère usuel de 1,25 à confirmer avec la banque, reste après remboursement, rendement de l'apport, prix rapporté à l'EBE, emprunt possible à ce taux ; scénarios dégradés (EBE −10 %, −20 %, taux +1 point).
- **Variantes** : copie d'une simulation pour comparer ; statuts À l'étude, Retenu, Abandonné, Réalisé ; tout est journalisé. EBE non saisi : « Donnée manquante », jamais zéro.
- Migration `0034_investments` : table `investment_scenarios`. Démo : une simulation de rachat fictive.
### Tests
- Règles (mensualité, amortissement au centime, DSCR, multiple, capacité d'emprunt, EBE manquant) ; intégration (saisie, droits, périmètre, variante, statut, journal) ; e2e sur téléphone (calcul en direct, enregistrement, variante, refus au gérant).

## [0.36.0] — 29/11/2026 — Commercial
### Ajouté
- **Demandes commerciales** (`/commercial`, droits des devis : `quotes.view` en lecture, `quotes.manage` pour agir) : groupes, privatisations, séminaires, mariages, traiteur ; objet, date, convives, budget annoncé, contact, origine, notes.
- **Étapes** : Nouvelle demande, Contacté, Devis envoyé, En discussion, Gagné, Perdu (raison obligatoire : prix, date, capacité, sans réponse, autre lieu, annulé, autre) ; chaque changement est noté dans l'historique.
- **Historique et relances** : appel, e-mail, rendez-vous ou note ; prochaine relance datée avec ce qu'il faut faire ; relances en retard en rouge, filtre « À relancer » ; un premier appel fait passer la demande en « Contacté ».
- **Devis depuis la demande** : « Créer le devis » préremplit objet, type, date, convives et contact ; ou rattachement d'un devis existant du même établissement. Un devis lié envoyé fait passer la demande en « Devis envoyé », accepté en « Gagné », refusé en « En discussion » (jamais de retour en arrière ni de « Perdu » automatique). Lien vers la demande depuis le devis.
- **Indicateurs** : demandes en cours, devis en attente (TTC), budgets annoncés à part et marqués comme estimation, signé sur 12 mois (devis acceptés), taux de transformation (« Donnée manquante » sans demande clôturée).
- Migration `0033_commercial` : tables `leads` et `lead_activities`, colonne `quotes.lead_id`. Démo : deux demandes fictives, dont une liée au devis de démonstration et une relance en retard.
### Tests
- Règles (relances, avancement par le devis, indicateurs sans flottant) ; intégration (création, droits, cloisonnement, relance, devis envoyé puis accepté, perte avec raison, journal) ; e2e sur téléphone (demande, appel, devis créé depuis la demande, lecture seule).

## [0.35.0] — 29/11/2026 — Boîte à idées
### Ajouté
- **« Une idée ? Un souci ? »** dans l'en-tête de chaque écran (`/idees/nouvelle?depuis=<page>`) : idée, problème ou question, titre, détails, partie d'ALTAIR (déduite de la page), capture facultative (image réduite dans le navigateur, 5 Mo au plus) ; page, rôle, version et navigateur joints automatiquement ; doublons probables proposés pendant la saisie (mots communs sans accents ni mots vides).
- **Tableau des idées** (`/idees`) : onglets par statut avec compteurs, recherche (texte ou n°), filtres type/partie/« celles que je suis », tri par soutien ou date ; une voix par personne, l'auteur d'une idée la soutient d'office ; commentaires ; un problème n'est visible que par son auteur et la direction (capture comprise).
- **Fiche** (`/idees/[id]`) : statut et mot de la direction, fil (commentaires, réponses officielles, historique des statuts, regroupements), contexte joint ; direction : changement de statut (raison obligatoire pour « pas pour l'instant », version de livraison), regroupement d'un doublon par son n° (voix transférées sans double compte).
- **À trier** (`/idees/gestion`) : retours sans première réponse, les plus anciens d'abord, retard au-delà de 7 jours ; alerte « Boîte à idées » sur `/alertes`.
- **Notifications** (`/notifications`, cloche dans l'en-tête avec compteur) : nouveau retour (direction), réponse, commentaire, changement de statut, livraison, regroupement ; e-mail aux auteurs et votants à chaque changement de statut quand la boîte Gmail est configurée.
- **Nouveautés** : encart « Vos idées devenues réalité » avec l'auteur et le nombre de soutiens.
- Migration `feedback` : tables `feedback_items`, `feedback_votes`, `feedback_comments`, `notifications`. Permissions `feedback.use` (tous les rôles) et `feedback.manage` (propriétaire, administrateur, direction).
### Tests
- Règles (module d'une page, chemin d'origine sûr, ressemblance) ; intégration (contexte, numérotation, visibilité des problèmes, isolation, votes, regroupement, notifications, livraison, file de tri et alerte, audit) ; scénario e2e de bout en bout.

## [0.34.0] — 29/11/2026 — Pointeuse
### Ajouté
- **Borne de pointage** (`/pointeuse/borne`, permission `clock.kiosk` : direction, gérant, chef, compte Cuisine) : écran tactile partagé, nom du salarié puis Arrivée, Début de pause, Fin de pause ou Départ, code PIN personnel ; heure posée par le serveur ; enchaînement imposé ; double appui refusé ; plein écran.
- **Hors ligne** : sans réseau, la borne garde le pointage sur la tablette (sans code, rien de secret n'est stocké) et l'envoie au retour du réseau ; il arrive « à valider » et ne compte qu'après validation du responsable ; plus de 24 h ou dans le futur : refusé.
- **Codes PIN** (`/pointeuse/codes`, `clock.manage`) : 4 à 6 chiffres, codes trop simples refusés, haché argon2id, jamais relisible ni journalisé ; blocage 5 minutes après 5 erreurs.
- **Présences du jour** (`/pointeuse`, `clock.view` : direction, gérant, comptable, chef) : état de chacun, pointages, heures pointées (pauses déduites), écart avec le planning, retards et départs anticipés (tolérance 5 min), départ non pointé, présence hors planning ; journée de service jusqu'à 5 h du matin.
- **Corrections** : pointage oublié saisi avec motif, annulation avec motif (le pointage reste visible), validation des pointages hors ligne ; tout est journalisé.
- **Report dans le planning** : valide les shifts de la journée avec les heures pointées quand la journée est complète ; les autres sont listés pour être faits à la main.
- **Semaine** (`/pointeuse/semaine`) : heures pointées et prévues par salarié et par jour, totaux.
- Migration `0031_clock` : tables `clock_pins` et `clock_events`. Démo : trois codes fictifs et des pointages de la veille.
### Tests
- Règles (journée de service, codes, périodes, pauses, coupure, service de nuit, écarts) ; intégration (code, borne, blocage, hors ligne sans doublon, corrections, report dans le planning, cloisonnement) ; e2e sur téléphone avec le compte Cuisine.
## [0.33.0] — 28/11/2026 — IA, étape 1 : assistant
### Ajouté
- **Assistant** (`/intelligence`) : conversations en français ; réponses appuyées sur quatre outils en lecture seule qui reprennent les moteurs d'ALTAIR avec les droits de la personne (rapport de gestion d'une période, alertes, réservations du jour, devis) ; sources affichées sous chaque réponse ; historique par personne, suppression.
- Modèle Claude (`claude-opus-5-5`, effort moyen) par la Messages API (`@anthropic-ai/sdk`), repli automatique côté Anthropic en cas de refus ; consignes : aucun chiffre inventé, statut des données repris, estimation jamais présentée comme comptable, textes saisis traités comme des données.
- **Réglages** (`/intelligence/reglages`, `connect.manage`) : clé Anthropic collée dans ALTAIR, chiffrée, vérifiée sans frais ; plafond mensuel en dollars ; coût estimé de chaque réponse au tarif public ; 60 questions par personne et par jour ; jamais relié pour l'organisation de démonstration.
- Migration `0030_ai_assistant` : tables `ai_conversations` et `ai_messages` (outils utilisés, jetons, coût). Permission `ai.use` (direction, gérant, comptable).
### Tests
- Coût sans flottant ; intégration avec un transport simulé (clé refusée ou vérifiée, outil avec les droits, isolation entre personnes et organisations, plafond, suppression de la clé) ; scénario e2e.

## [0.32.0] — 28/11/2026 — Marketing, étape 1 : campagnes e-mail
### Ajouté
- **Campagnes** (`/marketing`, `/marketing/nouvelle`, `/marketing/[id]`, `/marketing/[id]/modifier`) ; migration `0029_marketing_campaigns` : tables `marketing_campaigns` et `campaign_recipients` (destinataires figés à l'envoi, empreinte du jeton de désabonnement).
- Segments sur l'historique des réservations de l'établissement, toujours limités aux fiches avec accord e-mail, adresse et non anonymisées : tous, VIP, habitués (3 visites), à faire revenir (plus de 90 jours), nouveaux (moins de 60 jours), anniversaires (30 jours) ; une adresse ne reçoit qu'un e-mail par campagne.
- `{prénom}` dans l'objet et le message ; pied de page avec le nom de l'établissement et un lien de désabonnement personnel ; aperçu, e-mail de test, envoi unique (réservation atomique), 400 destinataires au plus par campagne et 450 par 24 h (limite de Gmail).
- **Désabonnement** public (`/desabonnement`, jeton dans l'ancre de l'URL) : retire l'accord e-mail de la fiche (origine « désabonnement », date), journalisé.
- **Résultats** : réservations prises par les destinataires dans les 30 jours suivant l'envoi (honorées, couverts), désabonnements.
- Le planificateur renvoie aussi les e-mails restés en file (lots de 50) ; l'envoi après une action enchaîne jusqu'à 10 lots.
- Permissions `marketing.view` (direction, gérant, lecture seule) et `marketing.manage` (direction, gérant). Aucun envoi pour l'organisation de démonstration. Démo : une campagne en brouillon, un client d'accord.
### Tests
- Règles (personnalisation, anniversaires, segments) ; intégration (segments, droits et isolation, envoi unique personnalisé, résultats, désabonnement, démo) ; scénario e2e sur iPhone.

## [0.31.0] — 28/11/2026 — Lot 8, étape 3 : rapports
### Ajouté
- **Rapports** (`/rapports`, PDF `/rapports/pdf`, exports `/rapports/export/[code]`) : rapport de gestion d'une période (mois dernier, ce mois-ci, semaine dernière, cette semaine ou dates choisies, un an au plus) pour un établissement ou le groupe.
- Sections selon les droits du rôle, chiffres repris des moteurs existants avec leur statut : ventes et résultat estimé comparés à la période précédente, charges par catégorie, trésorerie et mouvements bancaires par catégorie (un établissement), devis envoyés et acceptés, échéances à surveiller.
- **Exports CSV pour Excel** (séparateur « ; », montants à virgule, BOM UTF-8, formules neutralisées) : ventes, factures d'achat, opérations bancaires, devis ; chaque export est journalisé.
- **Envoi automatique** : migration `0028_report_schedules` ; chaque lundi (semaine écoulée) ou le 1er du mois (mois écoulé), à partir de 7 h, jusqu'à 10 destinataires ; une seule fois par période (réservation atomique) ; rapport établi avec les droits de la personne qui l'a programmé ; jamais pour l'organisation de démonstration ni sans boîte d'envoi.
- Planificateur interne (`src/instrumentation.ts`, toutes les 15 minutes, serveur de production uniquement, désactivable par `ALTAIR_SCHEDULER=off`).
- Permission `reports.manage` (direction, comptable).
### Tests
- Périodes, CSV, planificateur ; intégration (sections, comparaison, PDF, exports et droits, programmation, envoi unique par période) ; scénario e2e.

## [0.30.0] — 28/11/2026 — Lot 8, étape 2 : documents et échéances
### Ajouté
- **Documents** (`/documents`, `/documents/nouveau`, `/documents/[id]`, fichier `/documents/[id]/fichier`) ; migration `0027_business_documents` : table `business_documents` (catégorie, organisme, référence, date, échéance, délai de rappel, coût annuel TTC, notes, fichier en base avec empreinte SHA-256, version suivante, archivage).
- 10 catégories (assurances, bail, licences, contrôles réglementaires, hygiène, contrats, banque, société, impôts, autre) avec un délai de rappel par défaut ; fichier PDF, JPEG, PNG ou WebP (type vérifié sur le contenu, 4,5 Mo au plus), photo directe sur téléphone.
- **Échéances** : « Échue depuis… », « Échéance dans… » ; nouvelle section « Documents et échéances » du centre d'alertes (rouge si dépassée, orange dans le délai de rappel).
- **Renouvellement** : nouvelle version liée, ancienne archivée et consultable ; archivage et rétablissement ; filtre par catégorie, archives, coût annuel total.
- Permissions `documents.view` (direction, gérant, comptable, lecture seule) et `documents.manage` (direction, gérant, comptable). Démo : trois documents fictifs.
### Tests
- Échéances (états, libellés) ; intégration (fichier contrôlé, rappel par défaut, droits et isolation, alertes, archivage, renouvellement, modification) ; scénario e2e sur iPhone.

## [0.29.0] — 28/11/2026 — Lot 8, étape 1 : devis
### Ajouté
- **Devis** (`/devis`, `/devis/nouveau`, `/devis/[id]`, `/devis/[id]/modifier`, PDF `/devis/[id]/pdf`) ; migration `0026_quotes` : table `quotes` (numéro DEV-AAAA-0001 unique par organisation, événement, client, lignes TTC, totaux HT/TVA/TTC, acompte, statut, lien d'acceptation par empreinte de jeton, acceptation horodatée).
- **Saisie sur téléphone** : lignes en prix TTC (taux 10, 20, 5,5 ou 0 %), lignes types (menu, boissons, vins, privatisation) à la quantité du nombre de personnes, quantité −/+, TVA ventilée par taux (HT arrondi, TVA = TTC − HT), prix par personne et acompte calculés en direct ; conditions par défaut modifiables.
- **Envoi** : e-mail au client depuis la boîte Gmail d'ALTAIR avec un lien personnel (`/devis-client`, jeton dans l'ancre de l'URL, seule son empreinte en base), sinon lien à copier ; chaque renvoi invalide l'ancien lien.
- **Côté client** : lecture du devis, PDF, « Bon pour accord » (nom + case cochée, IP et navigateur notés) ou refus avec un mot ; e-mail au restaurant ; un devis expiré ne s'accepte plus en ligne.
- **Suivi** : brouillon, envoyé (ouvert par le client), accepté (en ligne ou à la main), refusé, annulé, expiré ; acompte reçu ; duplication ; retour en brouillon pour modifier ; « Réserver la date » ; « Nouveau devis » depuis une fiche client ; montants en attente et acceptés du mois.
- Permissions `quotes.view` (direction, gérant, comptable, lecture seule) et `quotes.manage` (direction, gérant). Démo : un devis fictif envoyé.
### Tests
- Calculs (ventilation de TVA, remise, acompte, numérotation, expiration, statuts, document) ; intégration (droits et isolation, envoi par e-mail, lien et PDF client, accord et refus en ligne, ancien lien invalidé, statuts manuels, acompte, duplication, liste) ; scénario e2e sur iPhone (création, envoi, accord du client, acompte).

## [0.28.0] — 28/11/2026 — Lot 7, étape 2 : Pennylane en lecture seule
### Ajouté
- **Pennylane** (`/banque/pennylane`, onglet « Pennylane » de la banque, lien depuis ALTAIR Connect) ; migration `0025_pennylane_readonly` : table `pennylane_records` (copie des factures fournisseurs, factures clients et transactions, pièce brute conservée, unique par établissement, type et identifiant Pennylane).
- **Connexion** par jeton d'entreprise Pennylane « Lecture seule » (API v2), un par établissement, saisi par le propriétaire, chiffré AES-256-GCM, jamais réaffiché (4 derniers caractères seulement) ; test par `GET /me` (nom de la société) ; déconnexion avec ou sans effacement de la copie.
- **Lecture** : uniquement des requêtes GET, pagination par curseur (100 par page, 50 pages au plus), un nouvel essai après un 429, erreurs expliquées en français ; un droit manquant sur une liste (403) n'empêche pas de lire les autres ; lecture tolérante des champs (montants en chaînes décimales, jamais de flottant).
- **Comparaison** avec les factures d'achat d'ALTAIR (numéro, sinon même TTC à 5 jours près) : absente d'ALTAIR, payée dans Pennylane mais à payer dans ALTAIR (bouton « Marquer payée dans ALTAIR »), montant différent, facture d'ALTAIR introuvable dans Pennylane ; chiffres « Reste à payer fournisseurs » et « Reste à encaisser clients » selon Pennylane (donnée réelle non validée, « Donnée manquante » sans lecture).
- `ALTAIR_PENNYLANE_TRANSPORT=mock` : aucune requête réseau (tests, e2e, développement).
### Tests
- Client (pagination, jeton, erreurs, lecture des champs) ; intégration (droits, jeton refusé, chiffrement, droit manquant par liste, mise à jour sans doublon, comparaison, chiffres, déconnexion) ; scénario e2e.

## [0.27.0] — 28/11/2026 — Lot 7, étape 1 : banque et trésorerie
### Ajouté
- **Banque** (`/banque`, `/banque/operations`, `/banque/operations/[id]`, `/banque/import`, `/banque/previsions`, `/banque/comptes`) ; migration `0024_bank_treasury` : tables `bank_accounts` (solde d'ouverture daté, seuil d'alerte, 4 derniers caractères de l'IBAN seulement), `bank_imports`, `bank_transactions` (montant signé, empreinte de ligne unique par compte), `bank_rules`, `cash_plan_items` ; colonne `purchase_invoices.paid_at`.
- **Import des relevés** CSV (en-têtes des banques françaises, Débit/Crédit ou Montant, libellés joints, lignes d'en-tête et de total ignorées, UTF-8 ou Windows-1252) et OFX (FITID) ; un réimport n'ajoute aucun doublon (deux opérations identiques le même jour restent distinctes) ; refus si trop de lignes illisibles ; empreinte du fichier dans l'audit.
- **Classement** : 19 catégories, règles « mot du libellé → catégorie » (le plus long l'emporte, sens entrée/sortie, accents ignorés), règles courantes proposées, application aux opérations à classer ; classement en une touche sur téléphone.
- **Rapprochement** avec les factures fournisseurs (montant TTC exact, avoir en entrée, date, nom du fournisseur) : automatique à l'import s'il n'y a qu'un candidat sûr, sinon proposé ; la facture est marquée payée à la date de l'opération ; retrait possible ; « Payée » à la main pour un chèque ou des espèces. La fiche facture affiche son paiement.
- **Prévision de trésorerie** 7/30/90/365 jours : solde des relevés + factures à payer à leur échéance (ou date + délai du fournisseur) + flux prévus (une fois, chaque semaine, mois, trimestre ; fin de mois respectée) + encaissements de ventes estimés (moyenne par jour de la semaine sur 8 semaines, seulement avec 4 semaines d'historique) ; courbe, point le plus bas, alerte sous le seuil ; chiffres traçables (solde = donnée réelle non validée, prévision = donnée prévisionnelle) ; écart signalé avec le solde imprimé sur le relevé.
- Permissions `bank.view` (direction, comptable, lecture seule) et `bank.manage` (direction, comptable). Démo : compte fictif, relevé de 70 jours, flux prévus.
### Tests
- Lecture des relevés (montants, dates, CSV, OFX, empreintes), règles, rapprochement, récurrences, courbe ; intégration (solde, doublons, rapprochement automatique et manuel, règles, factures payées, prévision, alerte, droits) ; scénario e2e sur iPhone.

## [0.26.0] — 28/11/2026 — Lot 6, étape 3 : service en direct et fiches clients
### Ajouté
- **Service en direct** (`/reservations/service`) : plan de la salle avec l'état de chaque table à l'instant (libre, réservée plus tard, attendue dans les 45 min, en retard de plus de 15 min, occupée), heure de la prochaine arrivée ou durée d'installation sur la table, légende avec les compteurs, mise à jour toutes les 30 secondes ; panneau de la table touchée : client, couverts, allergies et préférences de la fiche, demande, note, boutons Arrivée / Non venue / Partie ; réservations du jour sans table, placées en deux touches.
- **Client sans réservation** : installé sur une table libre (couverts −/+, nom facultatif, durée), réservation « Sur place » déjà « Arrivée » ; durée raccourcie automatiquement si la table est réservée plus tard, refus à moins de 20 minutes.
- **Changement de table** d'une réservation ou d'un client installé (l'ancienne table est libérée, la nouvelle prise à partir de maintenant ; la contrainte d'exclusion reste la garantie).
- **Fiches clients** (`/clients`, `/clients/nouveau`, `/clients/[id]`, export `/clients/export`) ; migration `0023_customers_crm` (préférences, anniversaire, consentements e-mail/SMS avec date et origine, date d'anonymisation) : liste avec recherche (nom, téléphone, e-mail) et filtres (VIP, habitués, allergies, déjà non venus, accord e-mail), visites, réservations, dernière visite et prochaine réservation ; fiche avec statistiques, table habituelle, historique, modification (doublon de téléphone ou d'e-mail refusé), consentements datés, nouvelle réservation préremplie.
- **RGPD** : anonymisation irréversible (fiche et réservations : nom, coordonnées, demandes, notes, allergies, préférences effacés ; chiffres conservés) après saisie de « ANONYMISER » ; le journal d'audit ne recopie pas les données personnelles des fiches ; export CSV tracé.
- Permissions `customers.view` (direction, gérant, chef) et `customers.manage` (direction, gérant). Démo : un habitué VIP avec allergie et deux visites passées (numéro fictif).
### Tests
- Règles du service en direct (états, durée d'un client sans réservation) et intégration (états à différentes heures, client sans réservation, placement et changement de table, liste et filtres clients, doublons, consentements, anonymisation, droits et isolation) ; scénario e2e sur iPhone (installation, changement de table, départ, fiche client, export, lecture seule).

## [0.25.0] — 28/11/2026 — Lot 6, étape 2 : réservations
### Ajouté
- **Réservations** (`/reservations`, `/reservations/nouvelle`, `/reservations/[id]`, `/reservations/[id]/modifier`, `/reservations/horaires`) ; migration `0022_reservations` : tables `reservation_services`, `reservation_exceptions`, `customers`, `reservations`, `reservation_tables`, extension `btree_gist`.
- **Anti double réservation** : contrainte d'exclusion `reservation_tables_no_overlap` (même table, créneaux `[début, fin)` qui se chevauchent, attribution non libérée) ; message clair avant l'insertion, la base reste la garantie finale.
- **Services** par jour de la semaine (première et dernière arrivée, service après minuit possible, créneaux 15/30/60 min, couverts par créneau et par service, durée d'occupation d'une table) ; **exceptions** (fermeture du jour ou d'un service, capacité différente) ; services Midi/Soir proposés au démarrage.
- **Prise de réservation** au téléphone : couverts −/+, bandeau de 62 jours, service, créneaux avec places restantes ou « Complet », table la plus petite suffisante proposée, plusieurs tables possibles, client connu retrouvé (nom, téléphone, e-mail), provenance, statut « À confirmer », demande, note interne ; dépassement de capacité ou service fermé seulement en cochant « Accepter quand même » (tracé dans l'audit).
- **Statuts** : à confirmer, confirmée, arrivée (heure posée), partie (tables libérées), non venue, annulée (motif obligatoire, tables libérées) ; retour en confirmée avec reprise des tables si elles sont libres ; historique sur la fiche ; visites et non-venues du client.
- **Heure de Paris** convertie en instant UTC (heure d'été comprise) ; téléphones normalisés (+33).
- **E-mails** de confirmation, modification et annulation (file Gmail existante, envoyés après la réponse), uniquement sur demande.
- Permissions `reservations.view` (direction, gérant, chef, lecture seule), `reservations.manage` et `reservations.settings` (direction, gérant). Démo : services et réservations fictives.
### Tests
- Règles (créneaux, minuit, heure d'été, téléphones, statuts) et intégration (capacité, exceptions, contrainte d'exclusion en base, statuts, modification, droits et isolation) ; 2 scénarios e2e (réservation sur iPhone, horaires et lecture seule).

## [0.24.0] — 28/11/2026 — Lot 6, étape 1 : plan de salle
### Ajouté
- **Plan de salle** (`/salle`, `/salle/[id]`, tables `floor_rooms`, `floor_items`, migration `0021_floor_plan`) : salles par établissement (nom, largeur et profondeur en cm, ordre) ; éléments positionnés par leur centre en cm avec rotation : tables `round`/`square`/`rect` (numéro libre de 24 caractères, 1 à 40 couverts, chaises dessinées), murs, bar, portes, fenêtres, piliers, plantes, zones colorées, textes.
- **Éditeur** (SVG, pointeurs souris et tactiles) : ajout depuis une barre d'outils, glisser avec aimantation 5 cm, poignées agrandir et tourner (pas de 15°), panneau de propriétés (numéro, forme, couverts, dimensions, rotation, couleur), dupliquer, retirer, annuler/rétablir (80 pas, Ctrl+Z/Ctrl+Y), flèches du clavier, zoom, alerte avant de quitter sans enregistrer ; doublons et chevauchements signalés.
- **Enregistrement** du plan complet en une transaction : numéro de table unique dans l'établissement (index unique partiel, insensible à la casse, échanges 1 ⇄ 2 possibles), éléments hors de la salle refusés, version de la salle vérifiée sous verrou (pas d'écrasement d'un plan modifié ailleurs), éléments retirés archivés et jamais supprimés, audit. Duplication et archivage d'une salle.
- Permissions `floor.view` (direction, gérant, chef, lecture seule) et `floor.manage` (direction, gérant) ; la lecture seule voit le plan et la liste des tables.
- Intégrations : TheFork, OpenTable et Digichef ajoutés au registre, non vérifiés (aucun appel).
### Tests
- Règles du plan (numéro libre, doublons, capacité, chevauchement après rotation) et intégration (formes, renumérotation, version périmée, doublons entre salles, contrôles, duplication, archivage, droits et isolation) ; scénario e2e sur iPhone.

## [0.23.0] — 28/11/2026 — Lot 5, étape 4 : tâches planifiées, maintenance, compte Cuisine
### Ajouté
- **Compte « Cuisine : HACCP seulement »** (rôle `cuisine`, migration `0020_role_cuisine`) : `haccp.view/record`, `tasks.view/do`, `maintenance.view/report`, rien d'autre (ni planning, ni RH, ni messages, ni chiffres) ; choisi sur la fiche salarié à l'ouverture de l'accès, modifiable ensuite (Employé ⇄ Cuisine) ; arrivée directe sur `/haccp`, barre d'onglets HACCP · Relevés · Tâches · Panne · Compte.
- **Tâches planifiées** (`/taches`, tables `task_definitions`, `task_completions`) : tous les jours, certains jours de la semaine, un jour du mois (31 = dernier jour), une seule fois ; heure limite, catégorie, personne désignée, consignes ; « Fait » au doigt (heure et auteur posés par le serveur, une fois par jour, jamais antidaté), retard après l'heure limite ; historique 30 jours ; annulation tracée.
- **Maintenance** (`/maintenance`, tables `maintenance_issues`, `maintenance_interventions`, colonnes de fiche sur `equipment`) : registre (marque, modèle, n° de série, mise en service, garantie, société d'entretien, périodicité) ; pannes signalées par l'équipe avec gravité et photo ; prise en charge, réparation ; interventions (entretien, réparation, contrôle réglementaire) avec prestataire, coût HT en décimal, facture, prochaine échéance (calculée avec la périodicité si absente) ; coût sur 12 mois (« Donnée manquante » sans intervention chiffrée).
- **Types d'équipement** : four, piano/plaques, lave-vaisselle, hotte, machine à café, machine à glaçons, climatisation, sécurité (sans relevé de température par défaut).
- **Alertes** : tâches en retard, pannes en cours ou bloquantes, entretiens en retard. **Page HACCP** : accès aux tâches du jour et au signalement de panne.
- Migration `0019_tasks_maintenance` : tâches cochées et interventions non modifiables ni supprimables (annulation avec motif), pannes non supprimables.
### Tests
- 298 tests unitaires et d'intégration, 28 scénarios e2e (compte Cuisine sur iPhone : tâche faite, panne avec photo, réparation par la direction).

## [0.22.0] — 28/11/2026 — Lot 5, étape 3 : traçabilité, températures produit, dossier HACCP
### Ajouté
- **Traçabilité** (`/haccp/tracabilite`, table `trace_labels`) : photo de l'étiquette prise au téléphone (réduite à 1 600 px en JPEG dans le navigateur, 5 Mo max., type vérifié par signature, stockée en base), produit (suggestions des articles), lot, DLC/DDM, moment (réception, ouverture, production avec la préparation concernée), fournisseur, marque, poids, 14 allergènes ; sans photo, lot ou DLC obligatoire ; recherche par produit, lot, marque, fournisseur ou préparation (3 ans) ; photo servie seulement aux personnes ayant accès à l'établissement.
- **Températures produit** (`/haccp/temperatures-produit`, table `product_temperatures`) : refroidissement rapide (63 °C → moins de 10 °C en 2 h au plus) et remise en température (63 °C au moins en 1 h au plus) en deux temps, durée calculée par le serveur ; contrôles à cœur chaud (≥ 63 °C) et froid (≤ 3 °C) ; action corrective obligatoire si non conforme ; liste « En cours » avec minuteur ; historique 30 jours.
- **Dossier HACCP en PDF** (`/haccp/dossier`) : établissement et période (un an max.), synthèse, équipements, relevés, réceptions, températures produit, huiles, nettoyage, check-lists et traçabilité ; enregistrements annulés présents avec leur motif. Bloc « tableau » ajouté au moteur PDF (en-tête répété à chaque page).
- **Tableau de bord HACCP et Alertes** : accès rapides températures produit et traçabilité, fraîcheur des 7 registres, refroidissements à terminer, non-conformités des températures produit.
- Migration `0018_haccp_traceability` : étiquettes et températures produit non modifiables ni supprimables ; seule la mesure de fin d'un contrôle en cours s'ajoute une fois (déclencheur `altair_product_temp_guard`).
### Tests
- 285 tests unitaires et d'intégration, 27 scénarios e2e (étiquette photographiée, recherche par lot, refroidissement et dossier PDF sur iPhone).

## [0.21.0] — 28/11/2026 — Lot 5, étape 2 : plan de nettoyage, check-lists, huiles de friture
### Ajouté
- **Plan de nettoyage** (`/haccp/nettoyage`, tables `cleaning_zones`, `cleaning_tasks`, `cleaning_records`) : zones, postes, fréquence (après chaque service, jour, semaine, mois), méthode et produit ; plan type en un clic (cuisine, plonge, salle et bar, sanitaires) ; sur téléphone, les postes à faire se cochent au doigt et se valident en une fois ; historique 14 jours ; modification du plan (`/haccp/nettoyage/plan`), archivage.
- **Check-lists** (`/haccp/checklists`, tables `checklist_templates`, `checklist_runs`) : modèles Ouverture et Fermeture proposés, modèles libres (un point par ligne) ; remplissage avec trois gros boutons Oui / Non / Non évalué, « Tout le reste en Oui », commentaire obligatoire sur « Non » ; réponses et libellés figés à la validation ; fiche résultat imprimable ; historique 30 jours.
- **Huiles de friture** (`/haccp/huiles`, table `oil_checks`) : bacs = équipements de type « Friteuse » ; contrôle (température ≤ 180 °C, composés polaires ≤ 25 %, décret n° 2008-184), filtrage, changement d'huile ; action corrective obligatoire si non conforme ; historique 60 jours.
- **Tableau de bord HACCP** : accès rapides nettoyage, check-lists, huiles ; fraîcheur des 5 registres par établissement ; non-conformités des check-lists et huiles. **Alertes** : check-lists du jour, postes de nettoyage à faire, non-conformités.
- Migration `0017_haccp_cleaning_checklists_oils` : actes, check-lists et contrôles d'huile non modifiables ni supprimables, seulement annulables avec motif.
### Tests
- 274 tests unitaires et d'intégration, 26 scénarios e2e (nettoyage, check-list avec un « Non » et contrôle d'huile sur iPhone).

## [0.20.0] — 28/11/2026 — Lot 5, étape 1 : HACCP, relevés de température et contrôles à réception
### Ajouté
- **Équipements** (`/haccp/equipements`, table `equipment`) : frigos, chambres froides, congélateurs, vitrines, saladettes, cellules, maintien au chaud ; plage proposée par type (arrêté du 21/12/2009 : 0 à 4 °C, ≤ −18 °C, ≥ 63 °C…), modifiable ; relevés attendus par jour (1 à 4) ; archivage sans perte d'historique.
- **Tournée des températures sur téléphone** (`/haccp/releves`) : un grand champ par équipement, signe − prérempli pour le froid négatif (bouton ±), conformité affichée en direct, action corrective obligatoire hors plage (suggestions), commentaire. Heure et auteur enregistrés automatiquement, aucune saisie antidatée.
- **Historique des relevés** (`/haccp/temperatures`) : filtres période, établissement, équipement, hors plage ; export CSV ; annulation tracée avec motif (relevé barré, jamais supprimé).
- **Contrôles à réception** (`/haccp/receptions`) : fournisseur (liste ou saisie libre), bon de livraison, température du camion, propreté, produits contrôlés (catégorie avec seuil réglementaire, température, DLC/DDM, lot, emballage, étiquetage), décision acceptée / avec réserves / refusée, action corrective obligatoire en cas de non-conformité ; fiche imprimable ; export CSV ligne par produit.
- **Tableau de bord HACCP** (`/haccp`) : relevés du jour faits / attendus, équipements restant à relever, non-conformités des 7 derniers jours, fraîcheur du dernier enregistrement par établissement (vert < 2 jours, orange < 4 jours, rouge au-delà, « Donnée manquante » sinon).
- **Alertes** : section HACCP (non-conformités, relevés du jour manquants).
- **Droits** `haccp.view`, `haccp.record`, `haccp.manage` ; le compte « Employé » fait les relevés et contrôles (onglet HACCP sur téléphone et dans « Mon espace »).
- Base : migration `0016_haccp_temperatures` ; relevés et contrôles non modifiables ni supprimables (déclencheurs), seulement annulables avec motif.
### Modifié
- Gmail (envoi) passe à « vérifié » dans ALTAIR Connect : e-mail de test reçu depuis la production le 28/11/2026 (K-051 levé).
### Tests
- 263 tests unitaires et d'intégration (règles de température, seuils à réception, tournée, annulation, garde en base, isolation), 25 scénarios e2e (tournée et contrôle à réception sur iPhone).

## [0.19.0] — 28/11/2026 — Lot 4, étape 6 : e-mails Gmail et signature électronique
### Ajouté
- **Boîte d'envoi Gmail** (`/equipe/emails`) : adresse, nom d'expéditeur, mot de passe d'application Google (16 lettres) chiffré AES-256-GCM (`integration_connections.secret_enc`, jamais réaffiché), test de connexion avec e-mail de test, désactivation (mot de passe effacé), historique des 30 derniers e-mails. Droit `connect.manage`.
- **File d'e-mails** `email_outbox` : écrite avec l'action, envoyée juste après la réponse (`after()`), 5 essais, erreurs Gmail expliquées en français. `ALTAIR_MAIL_TRANSPORT=log` : aucun envoi réseau (tests, e2e).
- **Notifications** : lien d'invitation à l'espace salarié, planning publié (horaires de la semaine de chaque salarié ; « Planning modifié » à la republication), demande d'absence (à la direction), réponse (au salarié). Sans NIR, IBAN ni salaire.
- **Signature électronique simple** (`signature_requests`) des contrats, avenants, avertissements, fin et renouvellement de période d'essai : document figé (SHA-256), lien personnel par e-mail valable 14 jours (`/signer#jeton=…`, seul le SHA-256 est stocké), code à 6 chiffres par e-mail (15 min, 5 codes, 5 essais), saisie du nom et consentement ; signature aussi possible depuis l'espace salarié (`/moi/signer/[id]`). PDF scellé (mention sur chaque page + certificat avec empreinte, IP, appareil, journal), rangé dans les fichiers du salarié et envoyé aux deux parties ; refus motivé ; renvoi d'un nouveau lien ; annulation.
- Fiche salarié › Documents : « Envoyer pour signature » et suivi des signatures ; espace salarié : « Documents à signer ».
- Migration `0015_mail_signatures`. Dépendance `nodemailer` 10.4.1 ; `fflate` 0.8.3 (correctif de sécurité).
### Tests
- 243 tests unitaires et d'intégration (boîte Gmail, notifications, signature de bout en bout, isolation), 24 scénarios e2e (configuration Gmail, signature d'un contrat sur téléphone, exemplaire scellé).

## [0.18.0] — 28/11/2026 — Lot 4, étape 4 bis : modèles de documents du porteur
### Ajouté
- **Modèles réécrits** (`src/lib/team/templates.ts`) d'après les 20 documents fournis par le porteur, sans aucune donnée de l'ancienne société : société, établissement, représentant, salarié, poste et rémunération viennent de la fiche et des mentions employeur.
- **CDI** en 17 articles (temps plein 35 h, au-delà de 35 h avec heures majorées, temps partiel), missions selon la famille de poste (salle, cuisine, polyvalent), congés, mobilité, outils numériques et signature électronique (ALTAIR).
- **CDD d'usage (extra)** avec missions selon le poste (serveur, chef de rang, commis, chef de partie).
- **Attestation de travail** choisie automatiquement : période d'essai en cours, essai terminé ou salarié parti.
- **Avenants** : durée du travail et rémunération (quand seules les heures ou le salaire changent), intitulé de poste (quand seul le poste change), sinon l'avenant général.
- **Courriers** : avertissement (retard, vol, autre ; 1er, 2e, 3e), notification de fin de période d'essai, renouvellement de la période d'essai, demande d'acompte sur salaire (montant en lettres) — aussi générable par le salarié depuis son profil.
- **Mentions employeur** : civilité du représentant, ville du RCS, numéro de cotisant URSSAF, secteur de mobilité. La ville de l'établissement est requise pour un contrat ou un avenant.
### Corrigé
- Bloc de signatures du PDF : les lignes longues passent à la ligne dans leur colonne au lieu de chevaucher la suivante.
### Tests
- 234 tests unitaires et d'intégration (modèles : familles de poste, variantes de durée, attestation, avertissement, acompte), 23 scénarios e2e (avertissement et acompte en PDF, date des faits obligatoire).

## [0.17.0] — 28/11/2026 — Lot 4, étape 5 : espace salarié et messagerie
### Ajouté
- **Accès salarié** depuis la fiche : compte « Employé » limité à l'établissement de la fiche, lien d'invitation à usage unique valable 7 jours (`/bienvenue#jeton=…`, jeton dans le fragment, seul son SHA-256 est stocké), retrait de l'accès (sessions fermées). Un compte existant déjà utilisé n'obtient jamais de lien (pas de prise de contrôle d'un autre compte). Table `account_invites`.
- **Espace salarié** (`/moi`, `/moi/equipe`, `/moi/profil`) : planning publié seulement (Mes shifts, Jour, Semaine ; sans taux ni coût), annuaire sans coordonnées personnelles, profil masqué (NIR, IBAN), coordonnées modifiables par le salarié (audit `employee.self_update`), attestation employeur (et certificat après départ) générée par le salarié lui-même.
- **Fichiers du salarié** (`employee_files`, contenu en base, 5 Mo, type vérifié sur les premiers octets : PDF, JPEG, PNG, WebP) : bulletins de paie par mois, contrats signés, pièces ; visibles ou non par le salarié ; téléchargement `/fichiers/[id]`.
- **Demandes d'absence** (`absence_requests`) : demande et annulation par le salarié, acceptation (pose l'absence au planning) ou refus motivé par la direction (`/equipe/demandes`).
- **Messagerie d'équipe** (`/messages`) : conversations à deux (réutilisées) ou en groupe, non-lus, rafraîchissement automatique, quitter un groupe ; l'audit trace l'envoi sans le contenu. Tables `conversations`, `conversation_members`, `messages`.
- Permissions `self.view` et `messages.use` (tous les rôles) ; le rôle « Employé » est redirigé vers son espace, menu et barre d'onglets réduits.
- Migration `0014_employee_space`.
### Tests
- 226 tests unitaires et d'intégration, 23 scénarios e2e (invitation, planning publié sur téléphone, bulletin, demande d'absence acceptée, message).

## [0.16.0] — 28/11/2026 — Lot 4, étape 4 : documents RH
### Ajouté
- **Documents RH générés en PDF** à la demande depuis la fiche salarié (onglet « Documents », `/equipe/[id]/document?type=…`) : contrat de travail (CDI, CDD avec motif, extra, saisonnier ; essai, durée, temps partiel, heures supplémentaires, rémunération, précarité, repas, protection sociale), avenant n° (liste des changements par rapport à la version précédente), attestation employeur, certificat de travail (mention de portabilité). Accords selon le genre.
- Apprentissage, professionnalisation, stage et dirigeant refusés avec explication (Cerfa, convention de stage, pas de contrat).
- **Mentions employeur** (`/equipe/employeur`) : représentant, siège, URSSAF, caisses, prévoyance, mutuelle, médecine du travail (`companies.hr_settings`), SIRET et code APE de l'établissement. Migration `0013_hr_documents`.
- Génération refusée tant qu'une information requise manque, avec la liste et un lien pour la compléter ; audit `document.generate`.
- `src/lib/documents/pdf.ts` : rendu PDF A4 par blocs (pdf-lib), coupure de page, pied de page numéroté.
### Tests
- 213 tests unitaires et d'intégration, 22 scénarios e2e (mentions employeur, contrat et avenant en PDF).

## [0.15.0] — 28/11/2026 — Lot 4, étape 3 : heures réelles et budget
### Ajouté
- **Validation des shifts** : heures réelles (arrivée, départ, pause), repas pris (avantage en nature), « n'est pas venu(e) » ; annulation possible ; validation d'une journée passée « telle que prévue ». Jamais de validation d'un jour futur ni d'un shift à pourvoir. Audit `shift.validate`, `shift.unvalidate`, `planning.validate_day`.
- **Budget de la semaine** (`planning_weeks.sales_forecast_ht`, `hours_budget`) et vue **« Heures et budget »** du planning : CA HT importé par jour (si le rôle voit les ventes, sinon « Donnée manquante »), heures planifiées/réelles, coût brut estimé, productivité (CA HT / heure) et coût en % du CA, prévu vs réel, détail par salarié (heures validées, repas).
- `realWorkedMinutes`, `productivity`, `costPct` (décimal) dans `src/lib/team/planning.ts` ; `weekPerformance` dans le service planning.
- Migration `0012_real_hours`.
### Tests
- 203 tests unitaires et d'intégration, 21 scénarios e2e (validation d'un shift, budget de la semaine).

## [0.14.0] — 28/11/2026 — Lot 4, étape 2 : planning
### Ajouté
- **Planning** (`/planning`, module « Planning » passé en partiel) : grille semaine par équipe avec ligne « À pourvoir », vue jour en frise (6 h → 2 h), navigation par semaine, panneau d'édition par paramètres d'URL.
- Tables `shifts` (fin avant début = après minuit, pause, étiquette, shift sans salarié), `planning_absences` (repos, congés, absences ; journée ou demi-journée) et `planning_weeks` (publication, « modifié depuis publication »). Migration `0011_planning`.
- Règles pures `src/lib/team/planning.ts` : durées, semaines, contrôles HCR (48 h/semaine, 11 h par jour en cuisine et 11 h 30 sinon, 11 h de repos entre deux journées hors coupure, 2 jours de repos, chevauchement, shift sur absence), taux horaire (taux ou mensuel / (h × 52 / 12)) et coût brut estimé en décimal.
- Service `src/lib/services/planning.ts` : création/modification/suppression de shift, absences sur période, duplication de semaine avec conflits ignorés, publication, « qui travaille ».
- Démo : semaine type pour les salariés fictifs en CDI.
### Tests
- 197 tests unitaires et d'intégration, 21 scénarios e2e (shift, alertes HCR, repos, publication, vue jour).

## [0.13.0] — 28/11/2026 — Lot 4, étape 1 : équipe
### Ajouté
- **Fiches salariés** (`/equipe`, `/equipe/nouveau`, `/equipe/[id]`) : affectation établissement + équipe, identité et situation, titre de séjour, coordonnées, BIC et titulaire, santé (RQTH, suivi renforcé, visite médicale), contact d'urgence, notes. Matricule automatique par organisation (verrou consultatif).
- **NIR et IBAN** contrôlés (clé NIR mod 97 avec Corse, IBAN mod 97) et chiffrés (AES-256-GCM, `secret-box`) ; affichage masqué, en clair uniquement avec `team.sensitive` (direction, comptable), consultation auditée ; jamais dans le journal d'audit ni dans le registre.
- **Contrats et avenants** (`employee_contracts`) : CDI, CDD (motif, personne remplacée), extra, saisonnier, apprentissage, professionnalisation, stage, dirigeant ; classification HCR niveau/échelon, statut, durée ≤ 48 h, rémunération, repas. Un avenant clôt la version précédente la veille ; chevauchements refusés ; fin de contrat avec motif, sortie des effectifs automatique.
- **Registre unique du personnel** (`/equipe/registre`, CSV) : une ligne par embauche, sortie = fin de la dernière version.
- Permissions `team.view`, `team.manage`, `team.sensitive` ; module « Équipe » (slug `rh`) passé en partiel.
- Données de démonstration : 5 salariés fictifs.
- Migration `0010_team`.
### Tests
- 188 tests unitaires et d'intégration, 20 scénarios e2e (création avec contrat, NIR affiché en clair, avenant, registre sans NIR).

## [0.12.0] — 28/11/2026 — Lot 3 bis, étape 5 : valorisation, tarifs fournisseurs, alertes
### Ajouté
- **Méthode de valorisation du stock** par organisation (`organizations.stock_valuation`) : dernier prix, CUMP ou FIFO (`src/lib/finance/valuation.ts`, FINANCIAL_RULES §15). Appliquée au stock en continu et à la validation des inventaires (coût unitaire figé) ; réservée au dirigeant, auditée. Les fiches techniques restent au dernier prix.
- **Import de mercuriale** (`/fournisseurs/[id]/tarifs`) : .xlsx (lecteur interne sur `fflate`) ou CSV (séparateur et encodage détectés), en-tête repéré dans les 15 premières lignes, prix par unité ou par colis, rapprochement par référence fournisseur puis par désignation, aperçu avec variations et alerte > 20 %, application auditée qui renseigne le prix catalogue, le fournisseur et la référence manquants. Historique dans `catalog_price_changes` (y compris les changements manuels de prix catalogue).
- Le coût des fiches techniques retient un prix catalogue plus récent que le dernier achat (`lastPrices(..., { preferNewerCatalog })`).
- **Page Alertes** (`/alertes`, module « Alertes ») et tuile sur l'accueil à la place de « Stocks critiques — phase 3 ».
- Migration `0009_valuation_prices`.
### Tests
- 175 tests unitaires et d'intégration, 19 scénarios e2e (mercuriale CSV avec hausse signalée, alerte, changement de méthode).

## [0.11.0] — 28/11/2026 — Lot 3 bis, étape 4 : recettes complètes
### Ajouté
- **Sous-recettes** : une ligne de fiche utilise un produit ou une autre fiche (préparation). Unité « portion », ou unité compatible avec le **rendement** de la préparation (ex. 2 L de fond → L ou cl). Coût propagé sans arrondi intermédiaire ; boucles refusées, 5 niveaux au maximum ; changement de rendement refusé s'il casse une fiche qui l'utilise. Section « Utilisée dans ».
- **Allergènes** : 14 allergènes réglementaires (UE 1169/2011) « contient » / « traces » sur la fiche produit, fusionnés dans les fiches (produits, préparations, ajouts à la main). Colonne dans la liste des fiches.
- **Étapes de fabrication** ordonnées et **fiche de fabrication** imprimable (`/menus/[id]/fabrication?portions=`), quantités mises à l'échelle et lisibles (g/kg, cl/L), lien vers la fiche de chaque préparation.
- **Coût** : part de chaque ligne (%), marge brute, **marge brute minimum** par fiche (70 % par défaut), **prix conseillé** TTC arrondi aux 10 centimes supérieurs, alerte si la marge est sous l'objectif.
- **Dupliquer** une fiche (« (copie) », « (copie 2) »…).
- Impression : jetons de couleur clairs forcés en impression, quel que soit le thème.
- Migration `0008_recipes_full`.
### Tests
- 155 tests unitaires et d'intégration, 18 scénarios e2e (fabrication à 4 portions, duplication, préparation utilisée dans une autre fiche).

## [0.10.0] — 28/11/2026 — Lot 3 bis, étape « téléphone »
### Ajouté
- **Installation sur l'écran d'accueil** (PWA, sans App Store) : icônes PNG 180/192/512 et masquable, `apple-touch-icon`, `appleWebApp`, raccourcis du manifeste (commande, stock, inventaires, pertes), bandeau d'aide sur iPhone (masquable) et étapes sur `/profil`.
- **Barre d'onglets** en bas sur téléphone (Accueil, Stock, Inventaire, Commandes, Menu), avec marge de sécurité iOS (`safe-area-inset`).
- Composant `Stepper` (boutons − / + de 44 px, calcul decimal.js) et utilitaires `src/lib/ui/quantity-input.ts`.
- **Inventaire** réécrit : cartes par produit, comptage colis + détail quand le produit a un conditionnement, stock théorique à la date du comptage et écart, filtres par catégorie, recherche, « non comptés », regroupement par famille ou zone, progression par groupe et globale, barre d'actions fixe en bas, sauvegarde locale de secours de la saisie, alerte des commandes en retard.
- **Commande, réception, demande d'avoir** : lignes en cartes sur téléphone, `Stepper` sur les quantités, résumé (total, minimum, manque, heure limite) fixé en bas de l'écran.
- **Pertes** : formulaire en tête sur téléphone, quantité avec − / +.
### Corrigé
- Les champs avec une largeur fixée (`w-…`) gardent cette largeur (conflit avec `w-full`).
- Plus de zoom automatique d'iOS sur les champs (police 16 px sur téléphone).
### Tests
- 142 tests unitaires et d'intégration, 18 scénarios e2e (dont un parcours iPhone : installation, inventaire et commande sans défilement horizontal).

## [0.9.0] — 28/11/2026 — Lot 3 bis, étape 3 : demandes d'avoir
### Ajouté
- **Demandes d'avoir** (`/achats/avoirs`, onglet des achats) : numéro `DA-AAAA-NNNN`, lignes avec motif (manquant, abîmé, non conforme, erreur de prix, erreur de quantité, date courte, autre), quantité × prix HT arrondi au centime. Création depuis une commande réceptionnée (écarts proposés : manquant au prix commandé, hausse de prix sur la quantité livrée), depuis une facture (`?facture=`) ou à la main.
- Suivi : à envoyer → envoyée → avoir reçu, ou refusée / annulée (motif obligatoire). Montant en attente, demandes sans réponse depuis 7 jours.
- Document imprimable (`/achats/avoirs/[id]/imprimer`) et e-mail prérempli (`mailto:`) ; aucun envoi automatique.
- « Saisir l'avoir reçu » : avoir prérempli (`/achats/factures/nouvelle?demande=`) qui solde la demande et affiche l'écart obtenu ; annuler l'avoir rouvre la demande. Un avoir lié à une livraison réceptionnée ne modifie pas le stock.
- Option « retirer du stock / renvoyer au fournisseur » : perte au motif « retour fournisseur » (nouveau motif) liée à la demande, annulée automatiquement si la demande est annulée.
- Liens « Demander un avoir » sur la commande réceptionnée et sur la facture.
- Migration `0007_credit_requests` (2 tables ; lignes jamais modifiées, demande refusée ou annulée figée, aucune suppression).
### Tests
- 138 tests unitaires et d'intégration, 17 scénarios e2e.

## [0.8.0] — 28/11/2026 — Lot 3 bis, étape 2 : commandes fournisseurs et réceptions
### Ajouté
- **Conditions fournisseur** (`/fournisseurs/[id]`) : minimum de commande HT, heure limite, délai de livraison, frais de port fixes, en pourcentage ou par paliers (seuil inclus).
- **Bons de commande** (`/achats/commandes`) : brouillon par fournisseur et établissement, quantités proposées d'après le stock, le minimum et la cible (en colis si le produit a un conditionnement, arrondi au colis supérieur), filtre, ajout d'un autre produit, frais de port et minimum calculés en direct. Validation avec numéro `BC-AAAA-NNNN`, confirmation, annulation avec motif, suppression d'un brouillon.
- Bon imprimable (`/achats/commandes/[id]/bon`, impression ou PDF) et e-mail prérempli (`mailto:`) : ALTAIR n'envoie rien lui-même.
- **Réception** : quantités et prix livrés, n° de bon de livraison, heure, commentaire par ligne, écarts surlignés. Le stock augmente à la date de réception ; le prix de réception devient le dernier prix connu s'il est plus récent que la dernière facture.
- Facture préremplie depuis une commande réceptionnée (`/achats/factures/nouvelle?commande=`), une seule facture par commande. Une facture liée à une commande ne recompte pas les quantités dans le stock.
- Commandes en retard signalées (date souhaitée dépassée et non réceptionnées).
- **Page « Nouveautés »** (`/nouveautes`, lien en haut du menu avec pastille tant que la dernière version n'a pas été vue) : notes de version en langage simple (`src/lib/releases.ts`). Un test bloque toute version de `package.json` sans note.
- Migration `0006_purchase_orders` (2 tables, triggers : commande figée une fois envoyée, réceptionnée ou annulée).
### Tests
- 131 tests unitaires et d'intégration, 17 scénarios e2e.

## [0.7.0] — 28/11/2026 — Lot 3 bis, étape 1 : produits, stock en continu et pertes
### Ajouté
- **Stock** (`/stocks`) : liste des produits avec stock en continu (dernier inventaire validé + achats nets − pertes), minimum, cible, quantité à commander, dernier prix, valeur, état (rupture, sous le minimum). Filtres : recherche, famille, zone, alertes, produits sans mouvement depuis 90 jours. Export CSV (Excel).
- **Fiche produit** (`/stocks/produits/[id]`) : création sans facture, unité de stock (figée dès la première utilisation), famille, zone de stockage, conditionnement d'achat, fournisseur habituel et référence, **prix catalogue** utilisé tant qu'aucune facture ne donne de prix réel. Détail du calcul du stock, mouvements, seuils, archivage.
- **Seuils de stock** (`/stocks/seuils`) : mise à jour en masse du minimum et de la cible par établissement.
- **Pertes** (`/stocks/pertes`) : déclaration avec motif (péremption, casse, erreur de production, repas du personnel…), conversion g/kg et cl/L, valorisation au dernier prix, synthèse par motif, annulation avec motif (jamais de modification, garanti en base).
- Inventaires déplacés sous `/stocks/inventaires`, onglets Stock · Inventaires · Pertes · Seuils.
- Migration `0005_products_losses`.
### Tests
- 121 tests unitaires et d'intégration, 16 scénarios e2e.

## [0.6.0] — 28/11/2026 — Lot 3 : stocks et fiches techniques
### Ajouté
- **Stocks** (`/stocks`) : inventaires physiques par établissement (brouillon, comptage par catégorie, validation). À la validation, chaque article est valorisé au dernier prix d'achat connu à la date du comptage ; l'inventaire validé est figé (triggers PostgreSQL).
- **Consommation réelle** entre deux inventaires validés : stock initial + achats (factures − avoirs, hors pièces annulées) − stock final, par catégorie.
- **Fiches techniques** (`/menus`) : ingrédients issus des articles achetés, conversion g/kg et cl/L, coût total et par portion, prix de vente HT, food cost (alerte à partir de 32 %), coefficient multiplicateur, marge HT par portion. Aperçu en direct calculé par le moteur financier ; archivage et restauration.
- Un prix d'achat manquant affiche « Donnée manquante » (jamais 0).
- Permissions `stock.view`, `stock.manage`, `recipes.view`, `recipes.manage`.
- Migration `0004_stocks_recipes` (4 tables).
### Tests
- 117 tests unitaires et d'intégration (conversions, coût par portion, inventaire figé en base, consommation par catégorie, isolation, permissions), 15 scénarios e2e.

## [0.5.0] — 28/11/2026 — Lot 2 : achats et fournisseurs
### Ajouté
- **Fournisseurs** (`/fournisseurs`) : fiches (SIRET contrôlé, délai de paiement, catégorie par défaut, notes), archivage, historique des pièces.
- **Achats** (`/achats`) : saisie de factures et d'avoirs multi-lignes avec aperçu des totaux calculé par le moteur financier, échéance proposée selon le délai du fournisseur, contrôle du TTC imprimé, détail de la pièce, annulation avec motif. Synthèse de la période par fournisseur et catégorie, chiffres traçables.
- **Historique des prix** (`/achats/prix`) : dernier prix, précédent, variation, alerte de hausse ≥ 5 %, courbe par article.
- Résultat estimé : les achats (factures − avoirs) alimentent food cost et beverage cost, avec preuve `achat:<id>`.
- Permissions `purchases.view`, `purchases.manage`, `purchases.cancel` (chef : consultation et saisie).
- Migration `0003_purchases` (4 tables, triggers d'immuabilité des montants).
### Tests
- 104 tests unitaires et d'intégration (calculs au centime, TVA par taux, isolation, permissions, immuabilité), 13 scénarios e2e.

## [0.4.0] — 28/11/2026 — Lot 1 : sécurité du compte
### Ajouté
- Page **Mon profil** (`/profil`, lien sur le nom en haut à droite) : identité, changement de mot de passe (ferme les autres sessions), sessions ouvertes et fermeture des autres sessions.
- **Double authentification** TOTP (application d'authentification, QR code), 10 codes de secours à usage unique, régénération et désactivation protégées par le mot de passe ; étape `/login/verification` ; bandeau d'alerte tant qu'elle n'est pas active.
- `pnpm db:disable-2fa` pour un compte qui a perdu téléphone et codes de secours.
- Migration `0002_account_security` : `mfa_challenges`, `recovery_codes`, `auth_throttle`, colonnes `totp_enabled_at`, `totp_last_step`, `password_changed_at`.
### Sécurité
- Content-Security-Policy avec nonce par requête (`src/proxy.ts`), HSTS, limitation de débit par IP sur la connexion et la vérification 2FA.
- `deploy.sh` crée une fois `ALTAIR_ENCRYPTION_KEY` dans `/opt/altair/.env` (jamais remplacée).
### Tests
- 87 tests unitaires et d'intégration (vecteurs RFC, anti-rejeu, codes de secours, limitation de débit, changement de mot de passe), 12 scénarios e2e (dont CSP sans violation).

## [0.3.1] — 28/11/2026 — Mise en ligne sur altair.klencio.fr
### Ajouté
- `pnpm db:reset-password` (`scripts/reset-password.ts`) : nouveau mot de passe et, en option, nouvel e-mail d'un compte existant, lus sur l'entrée standard (jamais en argument) ; déverrouille le compte, ferme ses sessions, trace dans l'audit.
### Corrigé
- `install-shared.sh` : utilise le profil AppArmor `rootlesskit` fourni par Ubuntu (un second profil bloquait Docker sans root) ; crontab vide et DNS non résolu ne sont plus des erreurs ; ligne affichée en cas d'échec ; changement d'adresse possible avant certificat.
- `deploy.sh` : images exportées pour Docker Compose au premier déploiement et lors du retour arrière.
### Mise en service
- ALTAIR déployé sur le VPS de Klencio (Ubuntu 26.04, Docker sans root), https://altair.klencio.fr, certificat valable jusqu'au 26/02/2027. Déploiement automatique actif (GitHub Actions, run 46140710616 réussi). Klencio vérifié inchangé avant/après.

## [0.3.0] — 28/11/2026 — Installation sur le serveur de Klencio
### Ajouté
- `deploy/install-shared.sh` : installation unique sur un serveur partagé (Ubuntu 26.04) — Docker sans droits root pour l'utilisateur `altair`, aucun démon Docker système ni règle de pare-feu, site Nginx ajouté et certificat pour le seul sous-domaine, `.env` généré sur place, plafonds CPU/RAM, contrôle avant/après de tout ce qui appartient à Klencio. `uninstall-shared.sh` pour le retour arrière.
- `deploy/check-coexistence.sh`, exécuté à chaque déploiement partagé : arrêt d'ALTAIR si un conteneur écoute hors de 127.0.0.1 ou sur 80/443.
- Page `/installation` : création du premier compte propriétaire avec un jeton généré sur le serveur (fragment d'URL, comparaison à temps constant, verrou transactionnel), fermée dès qu'un compte existe.
- `deploy/KLENCIO-COHABITATION.md` : règles de Klencio et leur mise en œuvre.
### Modifié
- `deploy.sh` reçoit le jeton GHCR sur l'entrée standard et gère lui-même la connexion au registre ; scripts compatibles Docker sans root.
- `bootstrap-server.sh --shared` remplacé par `install-shared.sh`.
- `create-admin` utilise le même service que la page d'installation.

## [0.2.1] — 28/11/2026
### Ajouté
- Variante de déploiement « VPS partagé » (`ALTAIR_MODE=shared`) pour cohabiter avec Klencio derrière son reverse proxy ; exemples Nginx, Caddy, Traefik.
### Corrigé
- Premier déploiement : la base est démarrée avant la sauvegarde préalable.
- Utilisateur système dédié `altair` (au lieu de `deploy`) pour ne pas interférer avec un utilisateur existant.

## [0.2.0] — 28/11/2026 — Préparation de la mise en production (VPS OVH)
### Ajouté
- Dockerfile multi-étapes (cibles `app` autonome et `tools`), sonde `/api/health`.
- Pile `deploy/` : Docker Compose (PostgreSQL privé, Caddy HTTPS automatique), sauvegardes, préparation du serveur, script de déploiement avec retour arrière.
- GitHub Actions : tests → images GHCR → déploiement SSH automatique sur push `main` (activable par `DEPLOY_ENABLED`).
### Modifié
- Connexion base créée à la première utilisation (le build ne requiert plus de base).
- `create-admin` accepte une entrée redirigée (usage en conteneur).

## [0.1.0] — 27/11/2026 — Fondations
### Ajouté
- Socle applicatif Next.js 16, TypeScript strict, PostgreSQL 16, Drizzle, pnpm.
- Identité ALTAIR : emblème aigle SVG, favicon, design system (thèmes sombre et clair).
- Authentification sécurisée, sessions, RBAC à 8 rôles, périmètres par établissement.
- Structure organisation / sociétés / participations / établissements.
- ALTAIR Financial Engine : Money décimal, TVA FR, répartition au centime, prorata, résultat opérationnel estimé, chiffres traçables.
- Import CSV des ventes (format ALTAIR v1), saisie et suppression tracée des charges.
- Centre de commande, Résultat estimé, ALTAIR Connect, Administration avec journal d'audit.
- Organisation de démonstration isolée ; scripts de migration, seed et création d'administrateur.
- Tests Vitest (unitaires + intégration) et Playwright (e2e).
- Documentation permanente.
