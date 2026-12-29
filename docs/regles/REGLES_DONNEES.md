# Règles de données (audit d'architecture, lot 4, v0.624)

Ce document fixe les règles de la base et liste ce que le lot 4 a **laissé en place volontairement** (aucune suppression sans accord écrit de Jonas).

## 1. Clés « même restaurant » (ARC-02 et C12-007, migrations 0270 et 0305)

Une ligne qui cite une autre ligne d'un restaurant (établissement, salarié, fournisseur, client, réservation, document…) doit appartenir à la **même organisation** que la ligne citée. La base l'impose désormais par une clé composée :

```sql
FOREIGN KEY (organization_id, <colonne>) REFERENCES <parent>(organization_id, id)
```

- Liste exacte (406 clés) : `src/lib/db/org-keys.ts`, nommées `<table>_<colonne>_org_fk`.
- La clé simple d'origine reste (elle porte `ON DELETE CASCADE / SET NULL / RESTRICT`). La clé composée ne fait que refuser le mélange : `CASCADE` si la clé simple cascade, `SET NULL (<colonne>)` si elle vide la colonne (migration 0306), sinon `NO ACTION`. Jamais `NO ACTION` à côté d'un `SET NULL` : l'ordre d'exécution change après une restauration et la suppression du parent serait refusée (test).
- Migration auto-adaptative : posée `NOT VALID` puis validée ; si une ligne existante mélange deux organisations, la clé n'est pas posée (message NOTICE dans le journal de migration) et rien n'est modifié ni supprimé.
- Tout nouveau lien entre deux tables de restaurant pose sa clé dans sa migration et s'ajoute à `ORG_KEYS` : le test le refuse sinon. Exceptions écrites dans `ORG_KEYS_EXEMPT` : `company_holdings` (une participation peut viser une société d'un autre client).
- Le parent a besoin d'un index unique : créer `<parent>_id_org_uq` sur `(id, organization_id)`, dans cet ordre. L'ordre inverse change le tri des listes lues sans `ORDER BY`.
- Test : `tests/integration/cles-meme-restaurant.test.ts`.

## 2. Supprimer un salarié (ARC-18)

`deleteEmployee` refuse si le salarié a un shift dans une semaine **publiée**, une prime ou retenue de paie, un ajustement de compteur (congés, heures) ou une signature de planning, en plus des blocages déjà en place. Une fiche créée par erreur (shifts seulement en brouillon) reste supprimable. Pour un salarié parti : « Fin de contrat ». Test : `tests/integration/suppression-salarie-arc18.test.ts`.

## 3. Précision des nombres (ARC-17)

| Nature | Type | Exemple dans la base |
|---|---|---|
| Montant en euros (règle par défaut) | `numeric(19,4)` (127 colonnes) | `purchase_invoice_lines.line_ht` |
| Montant saisi au centime | `numeric(19,2)` accepté | `waiter_closings.cb` |
| Prix unitaire | `numeric(19,6)` | `purchase_invoice_lines.unit_price_ht` |
| Quantité, poids, volume | `numeric(19,4)` ou `numeric(19,6)` | `purchase_invoice_lines.quantity` |
| Taux, pourcentage | `numeric(6,4)` ou `numeric(5,2)` selon l'unité (0,2 ou 20) | `purchase_invoice_lines.vat_rate` |
| Jours ou heures de compteur | `numeric(8,2)` accepté | `leave_adjustments.amount` (jours de congé, pas des euros) |

- Jamais `real`, `double precision`, `money` ; côté code, `Money` / `toDecimal` (`src/lib/finance`).
- On **élargit** la précision sans changer l'échelle (pas de réécriture, pas d'arrondi) ; réduire une échelle exige une migration en deux temps.
- v0.624 : `waiter_closings.groupe, cb, especes, autre` passent de `numeric(12,2)` à `numeric(19,2)`.

## 4. Conventions de colonnes (ARC-16)

- `created_at` : toutes les tables métier de l'organisation sans `created_at` ont déjà un autre horodatage (`signed_at`, `recorded_at`…), sauf deux compteurs journaliers (`booking_button_clicks`, `review_qr_scans`) dont la ligne est la journée (`day`). Aucune colonne ajoutée.
- Colonnes d'état en texte : CHECK posés en v0.624 sur `pennylane_records.payment_status` et `feedback_comments.from_status / to_status` (valeurs relevées dans le code). Laissés sans CHECK car la liste ne se lit pas avec certitude dans le code (valeurs venues d'API externes ou ajoutées au fil des versions) : `auth_throttle.kind` (contient aussi `booking`, `booking_cancel`), `recipe_lines.unit`, `sales_import_batches.source`, `signature_requests.kind`, `notifications.kind` et les autres colonnes listées par l'audit. À poser une par une avec `altair_try_check` (modèle : migrations 0238 et 0270).

## 5. Laissé en place, à supprimer seulement après accord (ARC-28, ARC-15)

### Index redondants (ARC-28)

Couverts par un index unique qui commence par les mêmes colonnes (64 Ko en tout sur la base de démonstration) :

| Index | Couvert par |
|---|---|
| `purchase_items_org_idx` | `purchase_items_org_id_uq` (v0.624) |
| `suppliers_org_idx` | `suppliers_org_id_uq` (v0.624) |
| `recipes_org_idx` | `recipes_org_id_uq` (v0.624) |
| `companies_org_idx` | `companies_org_id_uq` (v0.624) |
| `purchase_order_lines_order_idx` | `purchase_order_lines_item_uq` |

**Supprimés en v0.629.2** (migration 0271, accord de Jonas du 19/12) :

```sql
DROP INDEX IF EXISTS "purchase_items_org_idx";
DROP INDEX IF EXISTS "suppliers_org_idx";
DROP INDEX IF EXISTS "recipes_org_idx";
DROP INDEX IF EXISTS "companies_org_idx";
DROP INDEX IF EXISTS "purchase_order_lines_order_idx";
```

### Table obsolète `supplier_order_reminders` (ARC-15)

**Supprimée en v0.629.2** (migration 0271, accord de Jonas du 19/12) si elle était vide en production ; sinon la migration la laisse en place et l'écrit au journal. Plus aucune version ne la lisait depuis le retrait des relances (v0.588) ; la sauvegarde faite avant chaque mise en ligne en garde une copie.

## 6. Lignes en JSON (ARC-19)

`quotes.lines`, `set_menus.lines / courses`, `purchase_carts.lines`, `express_counts.lines`, `kitchen_labels.ingredients` restent en JSON. Règle : un **instantané figé** (étiquette imprimée, comptage clos) reste en JSON ; une liste encore **modifiable** qui cite des produits (devis, menus) passera en table de lignes avec clé vers le produit, dans un lot dédié et avec reprise des données.

## 7. Historique des migrations (ARC-20)

`drizzle/meta` garde tous ses instantanés (rien retiré). Piste : une ligne de base (baseline) figée pour les bases neuves, les migrations historiques restant pour la production ; ne garder que le dernier instantané. À décider avec Jonas (change la façon de créer une base de test).

## 8. Fichiers hors de la base (ARC-01, C12-010) : prêt mais éteint

Photos et signatures de pointage : `src/lib/services/team/preuves-pointage.ts`, dossier du serveur, éteint par défaut (RUNBOOK).

- Le fichier s'écrit avant la ligne ; un contenu vide en base veut dire « dans le dossier ». Toute lecture passe par `lirePreuve`, jamais
  par la colonne `data` seule. Un fichier absent rend `null` et une ligne au journal, un fichier abîmé (empreinte) est refusé.
- Rien n'est effacé d'un côté avant d'avoir été relu, identique, de l'autre. Le ménage n'efface que ce que la base ne désigne plus depuis
  36 h : une sauvegarde de la nuit retrouve toujours ses fichiers.
- Une autre table suivra le même chemin ; `trace_label_photos` a une garde d'immuabilité, il lui faut une migration.

### Stockage S3

`src/lib/storage/file-store.ts` : mode `base` par défaut (les fichiers restent dans PostgreSQL, rien ne change). Mode `s3` seulement si :

```
ALTAIR_FILE_STORAGE=s3
ALTAIR_FILE_S3_ENDPOINT=https://…      # https obligatoire
ALTAIR_FILE_S3_REGION=auto             # facultatif
ALTAIR_FILE_S3_BUCKET=…
ALTAIR_FILE_S3_ACCESS_KEY=…            # dans .env.local uniquement
ALTAIR_FILE_S3_SECRET_KEY=…            # dans .env.local uniquement
```

Aucun écran ni service n'appelle ce mode S3 ; aucune donnée déplacée. Prochaines étapes (après choix du fournisseur par Jonas) : table de métadonnées `files`, chiffrement, puis déplacement table par table en commençant par les photos d'étiquettes et de pointage. Tests : `tests/unit/file-store.test.ts` (signature vérifiée sur le vecteur officiel AWS, faux S3).

Un `.select()` sans liste rapporte aussi le fichier (`bytea`) de la ligne (C12-094). Pour afficher une fiche ou une liste :
`.select(sansFichiers(table))` (`src/lib/db/sans-fichiers.ts`), et `colonne is not null` pour savoir si le fichier existe. Une lecture
qui sert le fichier est déclarée dans le test `lectures-fichiers`.

## 9. Une saisie envoyée deux fois (C12-001, C12-015)

- Toute création faite par une personne passe par `dejaSaisi` (`src/lib/services/core/double-geste.ts`) avant l'insertion : même personne, mêmes valeurs, moins de 60 secondes = la ligne déjà enregistrée est rendue. Un fichier joint différent compte comme une autre saisie.
- Table dont la suppression garde la ligne : ajouter `deletedAt: null` (ou `archivedAt`, `endedOn`, le statut attendu) aux valeurs comparées, sinon une saisie supprimée puis refaite aussitôt est perdue (C12-025).
- Une action qui crée plusieurs lignes ou envoie un message utilise `uneSeuleFois` (`src/lib/web/une-seule-fois.ts`) avec `uneFois` sur le formulaire.
- Le fichier lui-même fait partie des valeurs comparées, pas seulement son type ou son nom (C12-034).
- Une saisie qui ressemble sans être identique ne rend jamais l'ancienne ligne en silence : ajouter ce qui manque, ou refuser en le disant (`createEmployee`, `recordIntervention`).
- Mouvements qui s'annulent (+1, −1, +1) : cinquième argument `dernierDe`.
- Tests : `double-geste-rh`, `double-geste-gestion`, `envois-uniques`, `contre-audit-base-code`.

## 10. Sous-requête dans un champ de `.select()` (C12-016)

Sur une seule table sans jointure, Drizzle retire le nom de la table des colonnes écrites directement dans `` sql`…` `` : une sous-requête corrélée se compare alors à elle-même, sans erreur. Écrire `` ${sql`${T.id}`} `` ou le nom complet. `tests/setup-sql.ts` fait échouer tout test qui lance une requête de ce genre.

## 11. Deux gestes au même moment (C12-017, C12-018)

- Lire un statut puis écrire ne suffit pas : une autre personne a pu agir entre les deux. Remettre le statut attendu dans le `WHERE` de l'écriture et vérifier `.returning()`, ou relire la ligne avec `.for("update")` dans la transaction, ou passer par `unSeulGeste`.
- Une liste rangée dans une seule colonne (mots-clés, lignes à vérifier) se relit sous verrou avant d'être réécrite.
- Lecture d'un service extérieur : l'état de la connexion s'écrit avec `connexionInchangee` ou `connexionTenue` (`src/lib/services/core/sync-journal.ts`). Si la personne déconnecte pendant la lecture, elle a le dernier mot.
- Tests : `gestes-simultanes`.
- Une fenêtre qui affiche une fiche renvoie aussi ce qu'elle montrait à l'ouverture (`shiftVu`, `versionXhs`, `versionTexte`) :
  le service refuse si la fiche a changé depuis, sauf si le résultat demandé est déjà en place (renvoi après coupure). Cette valeur
  est figée à l'ouverture, comme la saisie : la page se rafraîchit derrière (C12-061).
- Une signature et la pièce qu'elle produit s'écrivent dans la même transaction : signer d'abord puis fabriquer le PDF laisse une
  fiche signée sans document (C12-065).
- Créer une copie à partir d'une fiche lue (transfert, reprise) : tenir la fiche d'origine et vérifier qu'elle est encore dans
  l'état lu avant de créer. Le verrou posé après la lecture ne fait que retarder le doublon (C12-066).
- Un nettoyage qui liste puis efface s'arrête si la première écriture ne touche aucune ligne (C12-067).
- « Annuler » envoie aussi l'état qu'il croit défaire : le service le compare, ligne tenue, et refuse si un collègue est passé
  depuis (C12-076). Un formulaire qui déplace une fiche renvoie de même la place affichée à l'ouverture (C12-069).
- Deux gestes sur les mêmes tables prennent leurs verrous dans le même ordre, sinon ils se bloquent : salarié puis contrat, facture
  puis opération bancaire, compte puis liens d'inscription (C12-070, C12-074). Test : `gestes-croises`.
- Un texte comparé à une zone de saisie se compare avec `\n` : un formulaire envoie `\r\n` (C12-071).

Une connexion commune à tous les établissements (`establishment_id` vide : boîte d'envoi, compte Google) n'est pas protégée par
`integration_conn_uq`, car PostgreSQL considère deux valeurs vides comme différentes. Appeler `connexionCommuneTenue`
(`services/core/sync-journal.ts`) dans la transaction, avant de lire puis créer (C12-096).

## 12. Supprimer, fusionner, recréer (C12-022 à C12-024)

- Nouvelle table reliée à `employees` : la compter dans `employeeDeletionBlockers`, ou l'écrire dans la liste « part avec la fiche » de `suppression-salarie-arc18` avec sa raison. Le test échoue sinon.
- Nouvelle table reliée à `customers` : la déplacer dans `mergeCustomers`.
- Le nom d'un produit archivé reste réservé : un import de tarifs ou de recettes passe par `restoreArchivedItemUnchecked` avant de créer ; le paquet fournisseurs et « Compter en litres » le signalent, la personne décide.
- Dans une transaction, toute lecture prend `tx`, jamais la connexion d'origine.

## 13. Tâches automatiques (C12-026, C12-027)

- Une tâche qui passe sur plusieurs restaurants les traite avec `chacun` (`src/lib/ops/chacun.ts`) : un échec n'arrête pas les
  suivants, et `conclure()` le signale à la supervision. Jamais de `catch` qui se contente d'avaler l'erreur.
- Une colonne « déjà prévenu » ou « déjà envoyé » s'écrit dans la même transaction que la notification ou l'e-mail mis en file.
- Une boucle qui a déjà son `catch` y appelle `suite.rater(quoi, e)`, puis `suite.conclure()` à la fin.
- Une étape du planificateur qui ne tourne qu'une fois par jour porte `quotidienne: true` et rend `true` quand elle a tourné : son échec
  sonne tout de suite (C12-028). Sans cela la cloche attend un second échec qui ne viendra pas.
- Une passe de nuit sur tous les restaurants cherche d'abord, en une requête par restaurant, s'il y a quelque chose à faire
  (C12-030, `busyRules` dans `compliance/retention.ts`). Le détail ne se lit que pour ceux qui en ont besoin.
- Une étape n'est plus attendue au bout de 10 minutes (`STEP_LIMIT_MS`) : elle finit seule, les passes suivantes la sautent et la
  signalent (C12-080). Elle peut donc encore tourner pendant les étapes d'après : ne jamais compter sur l'ordre pour la justesse.
- Une boucle qui appelle un service extérieur pour chaque restaurant s'arrête après quelques échecs de suite et reprend à la passe
  suivante (C12-081). Le plafond par passe compte les essais, pas les seules réussites.
- Le serveur redémarre à chaque mise en ligne, donc au milieu d'une tâche. « Fait » s'écrit dans la même transaction que le travail, ou
  après lui si le refaire est sans effet (C12-088). Un travail sur plusieurs restaurants garde un état « en cours » qui se reprend
  (`price_list_mails`, C12-086).
- Une source publique qui note son erreur dans `context_sources` est signalée après deux jours de retard : lui donner un nom et un
  rythme dans `platform/public-sources.ts` (C12-084).

## 14. Lectures dans une transaction (C12-031)

- Une transaction n'a qu'une connexion : `Promise.all` y met les requêtes en file, ce que pg 9 refusera. Une fonction qui reçoit
  `dbx` écrit `allFor(dbx, [() => …, () => …])` ou `mapLimit(dbx, liste, 5, fn)` (`src/lib/db/concurrency.ts`) : ensemble sur le
  pool, l'une après l'autre dans une transaction.
- `tests/setup-sql.ts` fait échouer tout test où deux requêtes se croisent sur la même connexion.

## 15. Un restaurant qui a des années d'historique (C12-033)

- Une page ne lit que les colonnes et la période qu'elle utilise : jamais `.select()` entier sur `pennylane_records`, dont la pièce
  brute pèse plusieurs Ko.
- Rapprocher deux longues listes passe par un index en mémoire (`indexInvoices`), jamais par un `filter` de l'une pour chaque ligne
  de l'autre.
- `loadtest/gros-restaurant.sql` crée un restaurant fictif de trois ans pour mesurer.

## 16. Une lecture dont la connexion change en route (C12-036)

- Chaque écriture d'une lecture longue vérifie la connexion dans la même transaction (`connexionTenue`), et s'arrête si elle a été
  coupée ou reliée avec un autre accès. Nettoyer après coup ne suffit pas : l'autre société est peut-être déjà reliée.
- Après une nouvelle clé, `nextSyncAt` vaut maintenant : si la première lecture est refusée, le planificateur la reprend.

## 17. Tâche automatique sur plusieurs éléments d'un même restaurant (C12-035)

- `suite.essayer(quoi, run, restaurant)` : donner le restaurant, sinon vingt documents en échec chez un seul arrêtent tous les autres.
- Après un échec, attendre avant de refaire la passe : jamais à chaque minute.

## 18. File d'attente automatique commune à plusieurs restaurants (C12-040, C12-041)

- Une limite (`.limit(50)`) compte les éléments vraiment traités, jamais ceux qui attendent un accès ou une personne : sinon
  cinquante éléments en attente chez un seul restaurant arrêtent tous les autres. Exclure dans la requête ce qui ne peut pas
  avancer, ou s'arrêter après N envois.
- Une limite sans `orderBy` prend toujours les mêmes lignes : les autres ne passent jamais.
- Ce qui a une heure (publication, message) expire : passé 24 h, la personne est prévenue et décide. Relier un compte n'envoie
  jamais d'un coup ce qui attendait depuis des mois.
- Un élément impossible à traiter (contenu abîmé) sort de la sélection quelques heures : relu en tête à chaque passe, il prend la
  place des autres restaurants pour toujours (C12-092). Une note en mémoire suffit si un essai de trop est sans effet.

## 19. Lire le journal de tous les restaurants (C12-043)

- Le journal compte des millions de lignes. Un filtre « commence par » (`starts_with`) le relit en entier : lire d'abord les noms
  de gestes présents en sautant dans l'index (`actionNames` dans `platform/admin-journal.ts`), puis filtrer avec `inArray`.
- `count(DISTINCT …)` par groupe trie toutes les lignes sur le disque : réunir d'abord les lignes semblables dans une sous-requête
  (`GROUP BY` avec leur nombre), puis compter.
- Mesurer avec 1 000 restaurants fictifs (`loadtest/cloner-restaurants.mjs`) et garder seulement ce qui accélère vraiment.
- Lister les personnes d'une table (journal, messages) : réunir d'abord leurs identifiants dans la sous-requête, lire `users` ensuite.
  Une jointure directe suivie d'un `DISTINCT` peut faire contrôler l'isolation sur les comptes de tous les restaurants (C12-064).
- `altair_tenant_user` et `altair_tenant_member` gardent `COST 1000` : un `CREATE OR REPLACE FUNCTION` doit le remettre.

## 20. Une passe qui envoie plusieurs éléments à la suite (C12-046 à C12-050)

- La liste du début ne donne que les identifiants : chaque élément est relu, avec toutes ses conditions, juste avant son envoi. Une
  personne a pu l'annuler ou le corriger pendant l'envoi des précédents.
- Une échéance dépassée est aussi une condition de l'envoi : ne pas compter sur l'étape qui la marque, elle peut échouer.
- Le nouvel état, sa ligne de journal et son alerte s'écrivent dans la même transaction : une alerte ratée doit être refaite.
- Plusieurs journaux lus à la suite gardent chacun leur repère : le plus récent des trois cacherait ce qui change entre deux lectures.
- Après un appel extérieur, vérifier aussi le réglage lu avant lui (compte publicitaire, page), pas seulement la clé.
- Un envoi extérieur qui ne doit jamais partir deux fois est noté en base avant l'appel (C12-051). Note retrouvée à la passe
  suivante : envoi interrompu, à faire vérifier par une personne, jamais à refaire seul.
- Un réglage gardé dans une seule colonne (liste ou objet) se modifie ligne tenue : créer la ligne si besoin, la relire
  `FOR UPDATE`, puis écrire (C12-053). Après un appel extérieur, relire la fiche avant de la compléter.
- Le doute sur un envoi se garde en base, par destination, jusqu'à ce qu'une personne demande un nouvel essai (C12-054) : gardé en
  mémoire, il est perdu à la passe suivante.
- Avant chaque destination et avant d'écrire le résultat, vérifier que la ligne est encore celle qui a été lue (`updated_at`), pas
  seulement son état : une correction garde le même état.

## 21. Un formulaire que deux personnes peuvent remplir (C12-057)

- Un formulaire qui renvoie toute la fiche écrase la saisie d'un collègue. Il pose `<OpenedSince />`, et son action appelle
  `changedByOther` avant d'enregistrer : la deuxième personne est prévenue une fois, puis sa version passe.
- L'action et le type sont ceux que le service écrit au journal : un nom mal écrit ne prévient jamais (`edit-conflict-names`).
- Une fiche dont l'identifiant est l'établissement est déclarée dans `PAR_ETABLISSEMENT` (`edit-conflict.ts`).
- Une fiche qui fusionne déjà champ par champ (`champsInchanges`) ou qui porte sa propre version (`vue`) n'en a pas besoin.
- `changedByOther` ne regarde qu'une action du journal. Si un autre écran écrit les mêmes champs (Mon espace, planning de commande),
  poser aussi `<ChampsLus />` et fusionner avec `champsInchanges` : une case non touchée garde la valeur enregistrée (C12-077, C12-078).
- Une unité change le sens de tous les nombres de la fiche : on refuse au lieu de fusionner (C12-079). Un montant et son unité se
  fusionnent ensemble.
- Formulaire ouvert par un bouton : `<OpenedSince loadedAt={useLoadedAt(donnees)} />`, car la fiche affichée date de l'arrivée de la page.
- Ce qu'un service extérieur garde préparé (vidéo Instagram) porte l'empreinte du texte et le compte : corrigé, on le refait ;
  refusé ou expiré, on l'oublie (C12-059).

## 22. Une panne n'est pas un refus (C12-089, C12-090)

- Un `catch` qui répond « introuvable », « lien périmé », « hors périmètre » ou une liste vide ne le fait que pour un refus :
  `estRefus(e)` (`src/lib/errors.ts`). Une panne repart (`seulementRefus(e)`) : la personne doit savoir qu'elle peut réessayer.
- Une route de fichier répond par `fileFailure` (`src/lib/http/file-failure.ts`) : 404 pour un refus, 503 noté au journal sinon. Le
  test `fichiers-panne` appelle chaque route base coupée.
- Une erreur technique remplacée à l'écran par une phrase simple est notée au journal : `raisonLisible(e, "…")` le fait.
- Un `catch` qui attend un doublon (« déjà pris ») vérifie que c'en est un (`uniqueViolation`).

## 23. Écrire beaucoup de lignes à la fois (C12-095)

PostgreSQL refuse une requête de plus de 65 535 valeurs. Une écriture dont le nombre de lignes dépend de l'historique ou d'un
fichier se fait par paquets de 500, dans la même transaction. Une liste venue d'un formulaire ou d'un import plafonné (2 000
lignes) n'en a pas besoin.

## 24. Le journal s'écrit à la fin de la transaction (C12-097, C12-101, C12-105)

- La base réserve le journal de l'entreprise dès la première ligne, jusqu'à la fin de la transaction. `writeAudit` garde donc ses
  lignes et les écrit toutes ensemble juste avant la validation (`src/lib/db/journal-differe.ts`, C12-105) : tout est enregistré,
  ou rien. Conséquence : dans la même transaction, une ligne qu'on vient de noter ne se relit pas dans `audit_log`.
- Ne jamais écrire dans `audit_log` autrement que par `writeAudit`. Tenir les lignes dont on aura besoin avant de les modifier reste
  la règle : deux gestes se croisent aussi sur les fiches elles-mêmes.
- Des lignes de commande se comptent dans l'unité du produit : le tenir d'abord (`holdItemsUnchecked`), lire l'unité ensuite.
- Une fusion champ par champ (`champsInchanges`) relit la fiche une fois tenue, jamais avant (C12-100).
- Une écriture et le compte rendu qui l'annonce vont dans la même transaction. Un travail abandonné après plusieurs essais prévient
  la personne au lieu de s'arrêter en silence (C12-101).
- Un élément mis de côté parce qu'il échoue l'est seulement pour son propre défaut, pas pour une coupure de la base, et il revient
  dès qu'il est corrigé (C12-098).

## 25. Un changement et sa ligne de journal ensemble (C12-107)

- Une écriture et son `writeAudit` vont dans la même transaction (`dbx.transaction(async (tx) => { … })`), et l'alerte qui l'annonce
  aussi. `tests/unit/journal-avec-ecriture` le vérifie ; une exception (appel extérieur au milieu, essai de mot de passe compté
  d'avance) s'y inscrit avec sa raison.
- Un essai qui échoue au hasard se cherche jusqu'à sa cause avant d'être relancé : l'un d'eux cachait un vrai défaut (C12-106).

## 26. Un service extérieur qui se fige en route (C12-109)

- Le délai d'un appel extérieur couvre aussi la lecture de sa réponse : `signal: AbortSignal.timeout(…)`, jamais une minuterie arrêtée
  dès l'arrivée des en-têtes. Lire la réponse (`text()`, `json()`) dans le même traitement d'erreur que l'appel.
- Une lecture coupée est une panne passagère (`INJOIGNABLE`), pas une réponse illisible. Une écriture coupée a un effet inconnu : la
  personne vérifie chez l'éditeur avant de recommencer.
- La liste des valeurs présentes dans une très grande table se lit de saut en saut dans un index (`db-cube.ts`), jamais par
  `SELECT DISTINCT` (C12-110).
- Table de lignes qui grossit (lignes de commande, de facture) : l'isolation ajoute `organization_id` à chaque lecture. Un index sur
  la société seule fait alors relire toutes les lignes du restaurant ; le mettre sur `(organization_id, <parent>)` (C12-343).
- « Le dernier de chaque » (dernier passage, dernier relevé) : une ligne par élément avec `innerJoinLateral` et `limit 1`, jamais un
  `DISTINCT ON` sur tout l'historique (`src/lib/db/dernier-passage.ts`, C12-342).

## 27. Une liste plafonnée (C12-111 à C12-113)

- Un total, une alerte ou un contrôle ne se calcule jamais sur une lecture plafonnée : la base compte (`readingsByEquipment`).
- Une tâche commune à tous les restaurants ne se plafonne pas d'un bloc : elle lit par lots de restaurants (`runCorrectiveReminders`).
- Une page qui garde un plafond lit une ligne de plus et dit qu'elle ne montre pas tout (`/haccp/receptions`).
- Un plafond gardé pour la vitesse a toujours un ordre utile et stable : sans `ORDER BY`, les lignes gardées changent au hasard.
- Le jour d'une date et heure se lit à Paris (`parisDay`), jamais par `toISOString().slice(0, 10)`.

## 28. Un gros calcul ne bloque pas les autres personnes (C12-115)

Le serveur ne fait qu'une chose à la fois : un calcul d'une seconde fige l'écran de tout le monde, pas seulement de la
personne qui l'a demandé.

- Un calcul en boucle (tranches, mois, jours, lignes d'un export) appelle `souffleur()` (`src/lib/web/souffleur.ts`) entre
  deux tours.
- Jamais de relecture de toute la liste pour chacun de ses éléments : partir de la fin d'une liste triée, ou ranger par clé.
- `Money` et `Decimal` coûtent cher ligne à ligne : au-delà de quelques milliers de lignes, additionner avec `ExactSum`.
- Mesurer avec un très gros restaurant fictif (`loadtest/gros-restaurant.sql`), et comparer les résultats au centime avec
  l'ancien code.

## 29. Un gros fichier importé (C12-119 à C12-121)

- Rapprocher deux listes : ranger l'une par clé (montant, nom, référence) dans une `Map`, puis chercher ; jamais `filter` ou `find`
  sur toute la liste pour chaque ligne du fichier (`invoicesByAmount`, `nameFinder`).
- Appliquer un fichier : tout lire en une requête, calculer ligne à ligne, écrire par lots de 500. Une requête par ligne tient les
  fiches verrouillées pendant tout l'import (`applyPriceList`).
- Une boucle sur les lignes du fichier appelle `souffleur()`.
- Pour réécrire un import, faire tourner l'ancien et le nouveau code sur les mêmes fichiers fictifs tirés au hasard et comparer toutes
  les tables écrites, journal compris.

## 30. Aucun service extérieur attendu pendant une transaction (C12-052, C12-122)

- Lire l'annuaire, envoyer un dépôt ou un e-mail se fait avant ou après la transaction, jamais dedans : la connexion et les lignes
  verrouillées attendraient la réponse. Le test `transactions-sans-reseau` suit les appels de fichier en fichier.
- Empêcher deux envois en même temps : `siLibre` (`src/lib/db/verrou.ts`), dont le verrou vit hors du pool.

## 31. Compter sur des millions de lignes (C12-012)

- Réduire d'abord la grande table à ses colonnes utiles (`GROUP BY` sur les colonnes brutes, date ramenée à une tranche par
  `width_bucket`), puis joindre les noms et calculer les textes sur le résultat.
- Plusieurs chiffres d'une même page se calculent sur une seule lecture (`WITH … AS MATERIALIZED`).

## 32. Une connexion empruntée revient toujours (CA12-01)

- Une transaction passe par `db.transaction` : `src/lib/db/pool.ts` rend la connexion même quand « begin » échoue. Un `pool.connect()`
  à la main se termine par un `finally { client.release() }`.
- Après chaque mise à jour de Drizzle, relancer `connexions-rendues.test.ts`.

## 33. Le premier enregistrement d'un réglage (C12-129)

- Une ligne qui n'existe pas encore ne se verrouille pas : deux personnes au même instant veulent toutes deux la créer, et la clé
  unique refuse la seconde. Un service « lire, puis créer ou modifier » est enveloppé par `recommenceSiDoublon`
  (`src/lib/db/deux-personnes.ts`), ou écrit avec `onConflictDoUpdate`.
- Essai : `premier-reglage-deux-personnes.test.ts`, à compléter à chaque nouveau réglage.

## 34. Un document signé dit seulement ce qui s'est passé (C12-130, C12-131)

- Une image tracée reçue du navigateur passe par `parseDrawnSignature` (bloc par bloc, somme de contrôle comprise) : lire
  l'en-tête ne prouve pas qu'elle est arrivée entière. Une image refusée par un PDF laisse une trace (`logged`), jamais un
  `catch(() => null)`.
- `sealSignedPdf` reçoit la preuve réelle (`proof`). Une nouvelle façon de signer ajoute sa phrase au certificat.
- Une liste coupée faute de place garde les lignes les plus récentes et dit combien manquent.

## 35. Aucun ordre promis sans ORDER BY (C12-346)

PostgreSQL rend les lignes dans l'ordre qui l'arrange : un index ajouté, une ligne réécrite ou un nettoyage de table le change.

- Une lecture dont la suite dépend de l'ordre (« la première », « la dernière », liste affichée, liste coupée, égalité de montant)
  précise un ordre complet, jusqu'à une colonne qui départage (`created_at`, puis `id`).
- Une liste coupée (« et 4 autres ») se trie avant la coupe : du plus grave au moins grave, sinon par nom.
- Un `GROUP BY` ou un `SELECT DISTINCT` ne trie pas.
- Après une migration qui ajoute ou retire un index : `scripts/essais-ordre-inverse.sh` rejoue les essais d'intégration avec ces
  lectures rendues à l'envers. Pour un seul écran : `aLEnvers` (`tests/aides/ordre-inverse.ts`).
- Une écriture limitée à un restaurant : son geste va dans `tests/integration/un-seul-restaurant.test.ts` (le voisin est une
  copie exacte et doit rester intact). `scripts/essais-restaurant-fantome.sh` rejoue les essais à côté d'un restaurant fantôme et
  relève ce qui y change.
- `drizzle(pool)` n'ouvre pas de vraie transaction : chaque requête part sur une connexion libre. Dans un essai, `db`, ou
  `surUneConnexion` (`tests/aides/second-restaurant.ts`) pour contourner les lectures gardées en mémoire.

## 36. Une migration passe pendant que le site tourne (C12-351 à C12-353)

`deploy.sh` applique les migrations avant de changer de version : l'ancienne version sert encore les pages, et reste en ligne si le
contrôle d'affichage échoue.

- Chaque migration a sa transaction. Elle attend une table 2 secondes au plus, rend la main aux pages, puis réessaie
  (`scripts/migrations-sures.ts`). Trois minutes sans y arriver : la mise en ligne s'arrête, l'ancienne version reste.
- Ne rien retirer ni rendre obligatoire que l'ancienne version utilise ou n'écrit pas encore, index unique compris (ses
  « ON CONFLICT » échouent), ni fermer par une règle d'accès une table qu'elle lit : marque `-- deux-temps: <raison>`.
- Un index sur une grande table arrête toutes ses écritures pendant sa création (30 secondes pour le journal à 1 000 restaurants) :
  `-- hors-transaction: <raison>` en tête d'un fichier qui ne contient que des `CREATE INDEX CONCURRENTLY IF NOT EXISTS`.
- `tests/unit/migrations-deux-temps.test.ts` contrôle ces points. `scripts/essais-ancienne-version.sh` rejoue les essais de la version
  en ligne sur la base de la branche.
