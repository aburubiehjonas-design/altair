# Audit réglementaire HCR et mode « Contrôle administratif » d'ALTAIR (v0.177.0)

Auditeur : agent « reglementaire » · Date : 01/12/2026 · Préfixes : **REG** (réglementaire), **CTL** (mode Contrôle administratif)

> Ce rapport n'est pas un avis juridique. Chaque obligation citée a été lue sur une source officielle (ou une source secondaire, signalée comme telle). Quand je n'ai pas pu vérifier, c'est écrit. Niveaux de preuve : **TESTÉ** (j'ai exécuté quelque chose), **LU** (lu dans le code, fichier:ligne), **SUPPOSÉ** (déduction non vérifiée).

---

## 1. Périmètre

**Couvert**
- Recherches web sur les sources officielles : Légifrance / code.travail.gouv.fr, entreprendre.service-public.fr, service-public.fr, BOFiP, cnil.fr, agriculture.gouv.fr (via préfectures et DREETS), banquedesterritoires.fr (secondaire). La liste des URL est en §9.
- Code lu : `src/lib/haccp/*`, `src/lib/compliance/*`, `src/lib/team/{templates,documents,dpae,register-csv,planning,minimum-wage,payroll,development,geofence,clock}.ts`, `src/lib/privacy/templates.ts`, `src/lib/admin/{registers,calendar}.ts`, `src/lib/business-docs/checklist.ts`, les services `compliance-{sos,share}.ts`, `haccp-{dossier,seal}.ts`, `clock.ts`, `allergen-matrix.ts`, `team.ts` (suppression), `establishment-deletion.ts`, `marketing.ts`, les pages `src/app/controle/*`, `src/app/allergenes/[jeton]/*`, `conformite/sos/*`, `pointeuse/borne/*`, `cgu`, `confidentialite`, ainsi que `COMPLIANCE_REGISTER.md`.
- **TESTÉ** :
  1. Base jetable `altair_audit_reglementaire` créée et migrée (`scripts/migrate.ts`), puis lecture du catalogue des déclencheurs (`pg_trigger`) sur les tables HACCP, sociales et de conformité. La base a été supprimée ensuite.
  2. Script `scratchpad/audit/reglementaire/probe.ts`, lancé avec `pnpm tsx`, sur les règles pures : contrôle du SMIC, seuils de réception, huiles, contrôles du planning.
  3. Aucun fichier du dépôt n'a été modifié.

**Non couvert ou partiel**
- Aucune vérification en production : la requête GET passive vers altair.klencio.fr a été refusée par le proxy (HTTP 403). Je ne sais donc pas si les pages légales en ligne contiennent encore « à compléter ».
- Je n'ai pas relu la convention HCR elle-même (avenant n° 2 du 5 février 2007, minima, jours fériés, période d'essai) sur Légifrance. Les règles HCR du code sont jugées sur leur cohérence avec les repères connus et marquées « à valider ».
- Non vérifiés sur source officielle (cités « non vérifié ») :
  - affichage des prix (arrêté du 27/03/1987) ;
  - information sur l'eau potable gratuite ;
  - « fait maison » ;
  - SACEM/SPRE ;
  - terrasse ;
  - biodéchets ;
  - registre public d'accessibilité ;
  - nuisances sonores ;
  - signalétique tabac ;
  - modèle de DAT (déclaration d'accident du travail).
- Je n'ai pas fait de rendu visuel des PDF générés ; j'ai lu leur code de génération.

---

## 2. Constats positifs (vérifiés)

| # | Constat | Preuve |
|---|---|---|
| P1 | **Le registre HACCP est réellement en « ajout seul »** pour les relevés de température, les réceptions et leurs lignes, le nettoyage, les huiles, les check-lists, les étiquettes et les températures produit. Une erreur s'annule avec un motif et reste visible dans le dossier (« [ANNULÉ : motif] »). | **TESTÉ** : `pg_trigger` montre 2 déclencheurs (`*_cancel_only` et `*_no_delete`) sur `temperature_readings`, `trace_labels`, etc. **LU** : `drizzle/0016_haccp_temperatures.sql:105-128` ; `haccp-dossier.ts:34`. |
| P2 | **Horodatage serveur** des réceptions et de la fin des refroidissements (`now`), pas de date saisie. Les relevés hors ligne sont bornés (72 h en arrière, 5 min dans le futur) et **marqués « saisi hors ligne, reçu le … » dans le dossier**. | **LU** : `haccp.ts:124-154`, `haccp.ts:307`, `haccp-trace.ts:196-202`, `haccp-dossier.ts:102`. |
| P3 | **Dossier HACCP PDF complet**, sur une période d'un an au plus, avec : synthèse des non-conformités, registre des actions correctives, équipements, températures, réceptions (DLC, lot), températures produit, huiles, nettoyage, traçabilité, nuisibles avec n° Certibiocide. Il est refusé (jamais tronqué en silence) au-delà de 20 000 lignes par rubrique. | **LU** : `haccp-dossier.ts:41-140`. |
| P4 | **Dossier HACCP scellé** : empreinte SHA-256 conservée, QR code, page publique `/verifier/<n°>` qui compare un fichier déposé. C'est une bonne réponse au besoin « impossible de retoucher le PDF ». | **LU** : `haccp-seal.ts:1-68`. |
| P5 | **Recherche par n° de lot** (réception, étiquettes, stock) et **croisement RappelConso** (API data.economie.gouv.fr). L'exploitant peut retrouver un lot en moins de 5 minutes. | **LU** : `haccp-lot-search.ts`, `haccp/recalls.ts:1-10`. |
| P6 | **Lien contrôleur bien sécurisé** : jeton de 32 octets dont seul le haché est stocké, jeton dans le fragment `#`, téléchargement en POST, durée de 1 à 72 h, révocable, 10 liens au plus. Les droits de l'auteur sont relus à chaque consultation, le nombre d'erreurs par IP est limité, et **chaque consultation et téléchargement est inscrit au journal d'audit** (IP, nature). La mention « ni une certification ni une attestation de conformité » est affichée. | **LU** : `compliance-share.ts:47-139`, `controle/view.tsx:43`. |
| P7 | **Prudence systématique** : aucune obligation n'est présentée comme exigible sans validation par un professionnel (contrainte CHECK en base). Le DUERP, les affichages et les modèles RGPD portent la mention « à valider ». Pas d'usage du mot « conforme » pour la conformité globale. | **LU** : `compliance/rules.ts:1-10`, `COMPLIANCE_REGISTER.md`. |
| P8 | **Les durées de conservation affichées sont justes** pour celles que j'ai vérifiées : DUERP 40 ans (L4121-3-1), décompte du temps de travail 1 an (D3171-16), bulletins 5 ans (L3243-4), pièces comptables 10 ans (L123-22), vidéoprotection 1 mois (L252-5 CSI). | **LU** : `admin/calendar.ts:138-153`. Nuance sur le registre en REG-017. |
| P9 | **Majorations HCR** des heures supplémentaires (+10 % de la 36e à la 39e heure, +20 % de la 40e à la 43e, +50 % au-delà). **Durées maximales HCR** : 48 h par semaine, 11 h par jour en cuisine, 11 h 30 pour les autres, 11 h de repos, 2 jours de repos. **Délais de prévenance** pendant l'essai (L1221-25 et L1221-26) exacts dans le CDI. | **LU** : `payroll.ts:2-26`, `planning.ts:82-118`, `templates.ts:177-181`. |
| P10 | **Huiles** : le seuil de 25 % de composés polaires est bien celui de l'**art. 8 du décret 2008-184**. **Températures** : refroidissement de 63 à 10 °C en 2 h et remise en température conformes à l'**annexe IV de l'arrêté du 21/12/2009**. | **TESTÉ** (lecture du décret sur faolex et de l'arrêté sur calvados.gouv.fr) + **LU** `haccp/rules.ts:115,175`. |
| P11 | **DPAE préparée sans ressaisie**, jamais présentée comme un accusé de réception. Rien n'est envoyé à l'URSSAF. Les cas du stagiaire et du dirigeant sont exclus à juste titre. | **LU** : `team/dpae.ts`. |
| P12 | **Le registre unique ne peut pas être vidé** par la suppression d'une fiche : elle est refusée s'il existe des contrats, des pointages, des documents ou des signatures. | **LU** : `team.ts:305-331`. |
| P13 | **Géorepérage du pointage proportionné** : seules la distance arrondie et la précision sont gardées, aucune coordonnée. La borne reste une alternative. | **LU** : `geofence.ts:1-6`, `clock.ts:183`. |
| P14 | **Consentement marketing tracé** (date, origine), désabonnement en un clic, aucun envoi de SMS (export seulement), anonymisation des clients. | **LU** : `schema.ts:2509-2513`, `marketing.ts:216`, `customers.ts:223`. |
| P15 | **Formation hygiène** : « aucune durée de validité » est **exact** (service-public F32189 : pas de renouvellement). Le permis d'exploitation vaut 10 ans (L3332-1-1). | **TESTÉ** (F32189) + **LU** `development.ts:147-151`. |

---

## 3. Référentiel vérifié et couverture par ALTAIR

Classes : **(1)** légalement obligatoire · **(2)** dépend de la situation · **(3)** bonne pratique · **(4)** nécessite une validation professionnelle.

| Domaine | Obligation (source consultée) | Classe | Ce qu'ALTAIR propose (preuve) |
|---|---|---|---|
| Sanitaire | Formation en hygiène d'au moins **une personne par établissement** de restauration commerciale, 14 h, sans renouvellement (C. rural L233-4, D233-11 à D233-13 ; arrêté du 12/02/2024 ; [F32189](https://entreprendre.service-public.gouv.fr/vosdroits/F32189?profil=tout), vérifié le 12/03/2024) | (1), avec exemptions (2) | Formations par salarié et pièce « attestation » dans la liste des pièces (`checklist.ts`). **Pas de contrôle « au moins une personne formée et présente » par établissement.** Les formations ne sont pas incluses dans le dossier SOS DDPP. |
| Sanitaire | Déclaration d'activité avant ouverture pour toute activité manipulant des denrées animales vendues au consommateur (F32189) | (1) | Pièce du coffre seulement. |
| Sanitaire | Températures de conservation des produits d'origine animale réfrigérés : viandes hachées +2 °C ; préparations de viandes +4 °C ; produits de la pêche frais +2 °C ; **préparations culinaires élaborées à l'avance +3 °C** ; autres denrées très périssables +4 °C ; surgelés, glaces et viandes hachées congelées −18 °C ; autres congelés −12 °C ([arrêté du 21/12/2009, annexe I](https://www.calvados.gouv.fr/contenu/telechargement/6526/82018/file/Arrete_21dec2009.pdf)) | (1) | Plages par défaut modifiables. **Écarts en REG-011.** |
| Sanitaire | Refroidissement rapide (pas plus de 2 h entre +63 et +10 °C), remise en température (pas plus d'1 h entre +10 °C et la température de service, pas moins de 63 °C), sauf analyse des dangers validée (même arrêté, annexe IV, art. 6) | (1) | Conforme (P10). |
| Sanitaire | Huiles : produit impropre au-delà de **25 % de composés polaires** ou 14 % de polymères (décret 2008-184, art. 8, lu sur [faolex](https://faolex.fao.org/docs/pdf/fra85501.pdf)). La limite de 180 °C n'est **qu'une recommandation** ([DREETS Occitanie](https://occitanie.dreets.gouv.fr/sites/occitanie.dreets.gouv.fr/IMG/pdf/huilefriture.pdf)) | (1) pour 25 % ; (3) pour 180 °C | Les deux seuils sont appliqués et **180 °C est attribué au décret** : REG-011. |
| Sanitaire | Plan de maîtrise sanitaire, HACCP, traçabilité, non-conformités, actions correctives, analyses microbiologiques à présenter (règlements CE 852/2004 et 178/2002 art. 18, cités par F32189) | (1), avec un contenu à adapter (4) | Enregistrements très complets (P3). **Le PMS n'est pas un document généré** : il doit être déposé. Les analyses sont une pièce à déposer. |
| Sanitaire | Retrait/rappel : retirer le produit et informer l'autorité (règlement 178/2002 art. 19 : référence connue, texte non relu) | (1) | RappelConso et recherche par lot (P5). Pas de procédure ni de fiche « retrait effectué, quantités, information DDPP » : **SUPPOSÉ** d'après la lecture rapide des noms de fichiers. |
| DGCCRF | Allergènes : information écrite du consommateur en restauration (décret 2015-447 : **non relu** ; règlement UE 1169/2011 annexe II pour les 14 allergènes) | (1) | Matrice et page publique par QR. **Défaut grave en REG-002.** |
| DGCCRF | **Origine des viandes** bovines, porcines, ovines et de volailles (pays d'élevage et d'abattage) en restauration commerciale et collective. Le décret 2022-65 a expiré le 29/02/2024 ; l'obligation a été **rétablie de façon durable par le décret 2025-141 du 13/02/2025**, en vigueur le 19/02/2025 ([Banque des territoires](https://www.banquedesterritoires.fr/letiquetage-des-viandes-de-nouveau-obligatoire-dans-les-cantines-et-restaurants), source secondaire ; la fiche Légifrance n'a pas pu être chargée) | (1) | Affiche en texte libre seulement, **aucun champ d'origine sur les produits** : REG-015. |
| DGCCRF | Affichage des prix, eau potable, « fait maison », médiateur | (1) probable, **non vérifié** | Générateur d'affiches avec champs à compléter (`postings.ts`) ; rien pour le « fait maison ». |
| URSSAF | DPAE avant l'embauche (L1221-10, cité dans le code ; non relu) | (1) | Préparée et suivie (P11). Les accusés sont rangés dans le dossier du salarié, **pas dans le dossier SOS** : CTL-001. |
| URSSAF | Avantage en nature repas HCR | (1), montant annuel (4) | Valeur du repas saisie par l'établissement (`payroll-cost.ts:122`) ; aucun barème codé en dur, donc aucune erreur, mais pas d'aide. |
| URSSAF | Attestations de vigilance des sous-traitants à partir de 5 000 € HT, puis tous les 6 mois (L8222-1, D8222-1, D8222-5 cités dans le code) | (1) | Registre de vigilance avec détection du seuil (`registers.ts:110`). |
| DREETS | Registre unique du personnel par établissement (L1221-13, D1221-23 à D1221-26, cités dans le code) | (1) | Export CSV complet, mais **le titre de travail est masqué dans le dossier remis au contrôleur** et il n'y a pas de partie distincte pour les stagiaires : REG-008. |
| DREETS | Temps partiel : contrat écrit précisant **la répartition de la durée entre les jours de la semaine ou les semaines du mois**, les cas de modification, la communication des horaires et les limites des heures complémentaires ([L3123-6](https://code.travail.gouv.fr/code-du-travail/l3123-6)) | (1) | **Non respecté par les modèles** : REG-006. |
| DREETS | CDD : mentions obligatoires, dont le **nom et l'adresse de la caisse de retraite complémentaire** et, le cas échéant, de l'organisme de prévoyance ([L1242-12](https://code.travail.gouv.fr/code-du-travail/l1242-12)) | (1) | **Absent du modèle « extra »** : REG-007. |
| DREETS | Durées maximales, repos et jours de repos HCR (avenant 2 du 05/02/2007 : non relu) | (1) | Alertes sur le planning (P9). **Manquent** : mineurs, pause, nuit, moyenne sur 12 semaines (REG-010). |
| DREETS | DUERP, versions conservées 40 ans (L4121-3-1) | (1) | Modèle versionné et inaltérable (déclencheur `duerp_versions_append_only`, **TESTÉ**). |
| DREETS | Exercices d'évacuation au moins tous les 6 mois (R4227-39, cité dans le code ; non relu) | (1) | Registre avec échéance (`registers.ts:48`). |
| DREETS | Visite d'information et de prévention et suivi médical (R4624-10 et suivants, cités dans le code) | (1) | Dates saisies, alerte (`compliance.ts:309-334`) ; pas de calcul de périodicité. |
| DREETS | Accidents du travail : déclaration sous 48 h, registre des accidents bénins (non relu) | (1) / (2) | **Rien** (le registre d'incidents interne dit lui-même qu'il ne remplace pas la déclaration) : REG-017. |
| DGFiP | **Logiciel ou système de caisse** : depuis le **1er septembre 2026**, seul un **certificat d'organisme accrédité** est admis ; l'attestation individuelle de l'éditeur est supprimée par la loi 2025-127, art. 43 ([BOFiP ACTU-2025-00075](https://bofip.impots.gouv.fr/bofip/14667-PGP.html/ACTU-2025-00075) et [BOI-TVA-DECLA-30-10-30 du 01/10/2025](https://bofip.impots.gouv.fr/bofip/10691-PGP.html/identifiant=BOI-TVA-DECLA-30-10-30-20251001)). Est concerné tout logiciel, **quelle que soit sa qualification**, « doté d'une fonctionnalité de caisse », c'est-à-dire qui mémorise et enregistre hors comptabilité des paiements reçus en contrepartie d'une vente (§ 30 et § 40) | (1), et (4) pour la qualification d'ALTAIR | Voir REG-014 : ALTAIR ne doit pas devenir une caisse. |
| DGFiP | Archivage 6 ans (LPF L102 B), FEC | (1) | Délégué à Pennylane et Cashpad (principe produit). |
| CNIL | **Photo systématique à chaque pointage = excessive** (minimisation, art. 5.1.c RGPD ; L1121-1). Mises en demeure de 2020 ([cnil.fr](https://cnil.fr/fr/badgeuses-photo-mise-en-demeure-de-plusieurs-employeurs-pour-collecte-excessive-de-donnees)), repris dans la fiche [« accès aux locaux et contrôle des horaires »](https://www.cnil.fr/fr/lacces-aux-locaux-et-le-controle-des-horaires-sur-le-lieu-de-travail). La biométrie pour le contrôle des horaires est aussi jugée excessive. Données de temps conservables 5 ans en archivage intermédiaire, journaux 3 mois. Information individuelle et information ou consultation du CSE (L2312-38) | (1) | **Photo et signature obligatoires à chaque pointage sur la borne** : REG-001. |
| CNIL | Information des salariés et des clients (art. 13 RGPD), registre des traitements, contrat de sous-traitance (art. 28) | (1) | Modèles avec rubriques « à compléter » ; politique d'ALTAIR incomplète : REG-003, REG-016. |
| ERP / sécurité | Registre de sécurité, vérifications périodiques (articles du règlement ERP MS, EL, GZ, GC, EC cités dans le code, **non relus**) | (1), selon le type et la catégorie (2) | Registre « contrôles » avec échéances proposées, chacune « à valider » (`registers.ts:51-61`). |
| Licences | Permis d'exploitation valable 10 ans (L3332-1-1, cité) ; licences | (1) / (2) | Pièces du coffre, formations. |
| Autres | SACEM/SPRE, terrasse, biodéchets, tabac, bruit, assurance | (2) ; **non vérifiés** | Pièces du coffre et affiches « texte validé à coller ». |

---

## 4. Anomalies réglementaires (REG)

### REG-001 — La borne de pointage impose une photo et une signature à chaque pointage (pratique jugée excessive par la CNIL)
- Gravité : 🔴 P0
- Module · Profils : Pointeuse (borne « shifts du jour ») · salariés, employeur, ALTAIR en tant qu'éditeur
- **Description**
  - Depuis la v0.176, la borne n'utilise plus de code.
  - Chaque arrivée et chaque départ déclenche une **photo automatique** (compte à rebours 3, 2, 1) puis une **signature au doigt**, « toutes deux obligatoires ».
  - Sans caméra, pas de pointage.
- **Reproduction** : `/pointeuse/borne`, toucher une carte, « Commencer mon shift ». L'écran « Contrôle de photo » s'affiche ; sans photo, `punch()` lève « Photo et signature obligatoires pour pointer. »
- **Comportement attendu** : la CNIL juge excessive « une prise de photographie systématique à chaque pointage ». Un badge ou un code qui enregistre le jour et l'heure suffit, sauf circonstance particulière dûment justifiée.
- **Fichiers**
  - `src/lib/services/team/clock.ts:231-232` (obligation) et `235-245` (conservation 31 jours) ;
  - `src/app/(app)/pointeuse/borne/page.tsx` (description) ;
  - `shift-kiosk.tsx:38,314,362` ;
  - `src/lib/releases.ts:33` (« Photo et signature sont obligatoires »).
- **Preuve** : **LU** pour le code. **TESTÉ** pour la position de la CNIL (deux pages cnil.fr lues, voir §3).
- **Impact**
  - Risque de mise en demeure ou de sanction pour **chaque restaurant client**.
  - Risque d'image pour ALTAIR, qui conçoit le dispositif et le présente comme la méthode par défaut.
  - Dans les modèles RGPD, ni la photo ni la signature ne figurent parmi les traitements (`privacy/templates.ts:15-17`).
- **Solution recommandée**
  - Revenir au code PIN, ou à un QR personnel, comme mode par défaut.
  - Si la photo est conservée, la limiter à une option désactivée par défaut, réservée à des cas justifiés et documentés (analyse d'impact, information du CSE).
  - Ne jamais la rendre bloquante.
  - Réduire la conservation à quelques jours et ajouter photo et signature au registre des traitements.
- Complexité : M
- Dépendances : modèles RGPD (REG-016)
- **Tests de validation** : la borne pointe sans caméra ; la photo n'est jamais exigée par défaut ; un test vérifie que `punch()` accepte un pointage avec PIN sans photo.

### REG-002 — Page allergènes publique : un plat dont un produit n'a aucun allergène renseigné s'affiche « Convient » au client allergique
- Gravité : 🔴 P0 (sécurité des consommateurs)
- Module · Profils : Recettes / page publique `/allergenes/[jeton]` · clients du restaurant
- **Description**
  - Le calcul interne repère les produits « sans allergène ni trace déclaré » (`undeclared`) et les montre « à vérifier » en interne.
  - La page publique **supprime ce champ**.
  - Un plat contenant un produit jamais renseigné apparaît donc « Aucun des 14 allergènes déclaré » et reçoit le badge vert **« Convient »** quand le client filtre, par exemple, « Arachides ».
  - Les lignes de recette sans produit ni sous-recette (texte libre) ne contribuent à rien non plus.
- **Fichiers** : `src/lib/services/haccp/allergen-matrix.ts:43-44` (repérage) et `:110` (`undeclared: _u` retiré) ; `src/app/allergenes/[jeton]/filter.tsx:38,42`.
- **Preuve** : **LU**.
- **Impact**
  - Information erronée sur un allergène : risque vital pour le client.
  - Responsabilité civile et pénale de l'exploitant.
  - Mise en cause probable d'ALTAIR, qui a produit l'affichage.
  - La phrase d'avertissement en bas de page (`page.tsx:27`) ne compense pas un badge vert.
- **Solution recommandée**
  - Afficher « Allergènes non vérifiés : demandez au personnel » et **interdire « Convient »** dès qu'un produit est `undeclared` ou qu'une ligne est en texte libre.
  - Distinguer « aucun allergène (vérifié le …, par …) » de « non renseigné » en ajoutant au produit un champ « allergènes vérifiés ».
- Complexité : S/M
- Dépendances : schéma `purchase_items` (champ de vérification)
- **Tests de validation** : un plat avec un produit non renseigné ne reçoit jamais « Convient » ; un test d'intégration couvre `publicAllergenMenu`.

### REG-003 — ALTAIR en tant qu'éditeur : mentions légales, CGU et politique de confidentialité incomplètes ; pas de contrat de sous-traitance (art. 28 RGPD)
- Gravité : 🔴 P0 (avant toute commercialisation)
- Module · Profils : pages publiques `/cgu`, `/confidentialite` · ALTAIR (éditeur), restaurants clients
- **Description**
  - Rubriques marquées « à compléter » :
    - dans les CGU, 6 rubriques : identité de l'éditeur (raison sociale, SIREN, adresse), centre de données, disponibilité, **prix**, réversibilité, **responsabilité et droit applicable** ;
    - dans la politique de confidentialité, 7 rubriques : identité de l'éditeur, **qualification des rôles et contrat de sous-traitance art. 28**, bases légales, localisation, **garanties des transferts hors UE (Google, Anthropic)**, **durées de conservation**, contact pour exercer les droits.
  - Il n'existe aucune page de mentions légales.
- **Fichiers** : `src/app/cgu/page.tsx`, `src/app/confidentialite/page.tsx` (balises `ToComplete`).
- **Preuve** : **LU**. L'état en production n'est pas vérifié (proxy).
- **Impact**
  - ALTAIR traite pour le compte du restaurant des données de salariés : NIR, IBAN, santé, photos, signatures, pointages. Il traite aussi des données de clients, dont les allergies.
  - Sans contrat art. 28 (objet, durée, instructions, sous-traitants ultérieurs, sécurité, sort des données en fin de contrat), le restaurant et ALTAIR sont tous deux en défaut.
  - L'identification de l'éditeur sur le site est par ailleurs une obligation connue (LCEN art. 6 : **non relu** sur Légifrance pendant cet audit).
- **Solution recommandée**
  - Faire rédiger par un juriste : mentions légales, CGU/CGV avec prix et responsabilité, accord de sous-traitance (DPA) en annexe, liste des sous-traitants ultérieurs (OVH, Google Gmail, Anthropic sur clé du client) avec localisation et garanties, durées de conservation, procédure de réversibilité.
  - Ajouter une acceptation du DPA à l'inscription.
- Complexité : M (juridique) / S (technique)
- Dépendances : aucune
- **Tests de validation** : un test refuse un build dont les pages légales contiennent `ToComplete`.

### REG-004 — SMIC codé en dur périmé (12,31 € alors qu'il est de 12,51 €) ; contrôle aveugle au-delà de 35 h et pour les mineurs
- Gravité : 🟠 P1
- Module · Profils : Équipe / contrats, centre d'alertes · employeur, comptable
- **Description**
  - `SMIC_REFERENCE.hourlyGross = "12.31"`, « vérifié le 29/11/2026 ».
  - Or [service-public F2300](https://www.service-public.gouv.fr/particuliers/vosdroits/F2300) (vérifiée le 01/12/2026) affiche **12,51 €** en métropole, en référence au décret n° 2026-1082 du 25/11/2026. Des sources secondaires indiquent une entrée en vigueur le 1er décembre 2026 (date non lue sur Légifrance).
  - Deux faux négatifs s'ajoutent :
    1. Au-delà de 35 h, le salaire mensuel (majorations HCR incluses) est divisé par des heures **non majorées**, ce qui gonfle le taux apparent.
    2. Les mineurs ne sont **jamais** contrôlés, alors que l'abattement est plafonné (D3231-3 : non relu).
- **Reproduction (TESTÉ, `probe.ts`)**

  | Cas | Résultat de `belowSmic` |
  |---|---|
  | 12,40 €/h, 35 h | `null` |
  | 39 h payées sur une base de 12,20 € avec majorations (2 082,94 €) | `null` |
  | Mineur de 16 ans payé 5 €/h | `null` |

- **Fichiers** : `src/lib/team/minimum-wage.ts:13-17,33-43` ; à comparer avec `planning.ts:hourlyRateWithMethod`, qui utilise bien `paidMonthlyHours`.
- **Impact** : des alertes « sous le SMIC » manquent au moment même où le SMIC change ; risque de rappel de salaire et de redressement.
- **Solution recommandée**
  - Mettre le SMIC dans une table datée (valeur, date d'effet, source) avec une alerte d'obsolescence.
  - Utiliser `paidMonthlyHours`.
  - Contrôler les mineurs avec le bon abattement.
  - Ajouter les minima HCR par niveau (K-037).
- Complexité : S
- Dépendances : `src/lib/releases.ts`
- **Tests de validation** : les trois cas ci-dessus doivent être signalés.

### REG-005 — Contrats générés (CDI, extra) : clauses fausses ou à risque sur la vidéosurveillance, les données personnelles et la discipline
- Gravité : 🟠 P1
- Module · Profils : Équipe › Documents RH (`cdiDoc`, `extraDoc`) · employeur, ALTAIR (auteur des modèles)
- **Description**
  1. **Vidéosurveillance insérée sans condition** dans tous les CDI et tous les extras, même si l'établissement n'a aucune caméra (le drapeau `cameras` du profil n'est pas consulté). Le contrat affirme « l'établissement est placé sous vidéosurveillance… en application du pouvoir de l'employeur de surveiller et de contrôler ses salariés… les images pourront être utilisées contre le salarié ». C'est une affirmation fausse quand il n'y a pas de caméra. L'information prévue à l'art. 13 RGPD (durée de conservation, base légale, droit de réclamation à la CNIL) manque.
  2. **Données personnelles fondées sur le consentement** (« En signant le présent contrat, le salarié autorise la Société à collecter… »). La base appropriée dans la relation de travail est le contrat ou l'obligation légale (classe 4 : à faire valider) ; durées, droit de réclamation CNIL et coordonnées manquent.
  3. **Clause de loyauté** : interdiction de dénigrer « dans un cadre public comme privé ». « Tout manquement… sera de nature à constituer une faute grave. » Qualifier à l'avance une faute grave et restreindre la liberté d'expression dans le cadre privé est juridiquement fragile (L1121-1 ; jurisprudence **non vérifiée**).
  4. « toutes tâches ménagères » (CDI) ; l'avertissement « rappelé par le règlement intérieur » est affirmé même si l'entreprise n'en a pas (`templates.ts:463`).
- **Fichiers** : `src/lib/team/templates.ts:232-234, 245-249, 254-258, 331-332, 337-340`.
- **Preuve** : **LU**.
- **Impact** : contrats contestables ; information RGPD des salariés insuffisante ; ALTAIR diffuse ces clauses à tous ses clients.
- **Solution recommandée**
  - Rendre la clause vidéo conditionnelle au profil `cameras = true`, avec un texte complet d'information.
  - Remplacer « autorise » par une information conforme à l'art. 13 renvoyant à la notice salariés.
  - Supprimer la qualification de faute grave anticipée et le « cadre privé ».
  - Faire relire l'ensemble des modèles par un avocat en droit social (déjà indiqué « à faire relire », mais non bloquant).
- Complexité : S (code) + M (relecture)
- Dépendances : REG-016
- **Tests de validation** : un établissement sans caméra produit un contrat sans article vidéo.

### REG-006 — Temps partiel : la répartition de la durée entre les jours est renvoyée au planning (exigence de L3123-6 non respectée)
- Gravité : 🟠 P1
- Module · Profils : Contrats (CDI et modèle générique) · employeur
- **Description** : « La répartition de cette durée entre les jours de la semaine figure au planning individuel… » (CDI) et « répartie… selon le planning remis au moins 7 jours à l'avance » (modèle générique). L3123-6 impose que le **contrat** mentionne cette répartition, les cas de modification et les modalités de communication des horaires.
- **Fichiers** : `templates.ts:195-196`, `documents.ts:125`. Aucun contrôle de la durée minimale de 24 h ni de sa dérogation (**SUPPOSÉ** : aucune occurrence trouvée par grep).
- **Preuve** : **LU** + texte de L3123-6 lu sur code.travail.gouv.fr.
- **Impact** : risque de requalification en temps plein (conséquence jurisprudentielle connue, classe 4).
- **Solution recommandée** : ajouter au contrat un tableau de répartition (jours et heures) et les cas de modification ; contrôler les 24 h, ou demander le motif de dérogation.
- Complexité : M
- Dépendances : formulaire de contrat
- **Tests de validation** : un contrat à 20 h contient la répartition et les cas de modification.

### REG-007 — CDD d'usage (extra) : mention obligatoire manquante (caisse de retraite complémentaire), dispense de mutuelle pré-rédigée, clause de prolongation floue
- Gravité : 🟠 P1
- Module · Profils : Contrats extra · employeur, URSSAF
- **Description**
  - L1242-12 (8°) impose le nom et l'adresse de la caisse de retraite complémentaire et de l'organisme de prévoyance. `extraDoc` ne les mentionne jamais. `missingFor` ne bloque pas leur absence (le CDI ne les mentionne que si elles sont saisies).
  - La « dispense de mutuelle » est **pré-signée** dans le contrat (« demande expressément à bénéficier de cette dispense »), quelle que soit la durée. Une dispense doit être une demande du salarié, avec justificatifs selon le cas (texte **non relu** : D911-2 CSS). Risque de redressement URSSAF (classe 4).
  - « Cette durée pourra être adaptée ou prolongée » sans avenant.
- **Fichiers** : `templates.ts:281-350` (dont 328-330) ; `documents.ts:78-91`.
- **Preuve** : **LU** + L1242-12 lu.
- **Impact** : requalification en CDI ou indemnités en cas de contentieux ; risque URSSAF sur la complémentaire santé.
- **Solution recommandée** : bloquer la génération sans caisse de retraite ni prévoyance ; transformer la dispense en formulaire séparé, signé à l'initiative du salarié avec justificatif ; supprimer la prolongation tacite.
- Complexité : S
- Dépendances : fiche Employeur
- **Tests de validation** : `missingFor("contrat")` signale la caisse de retraite pour un extra.

### REG-008 — Registre unique remis au contrôleur sans titre de travail ; pas de partie stagiaires ni intérimaires
- Gravité : 🟠 P1
- Module · Profils : SOS / lien contrôleur · employeur, inspecteur du travail, police (travail illégal)
- **Description**
  - Le lien contrôleur et le mode SOS en accès externe appellent `registerCsv(rows, true)`, ce qui affiche « Non communiqué (droit restreint) » à la place du type et du numéro du titre de travail.
  - Or ce sont des mentions du registre (D1221-24, cité par le code ; non relu), précisément recherchées lors d'un contrôle de travail illégal.
  - Les stagiaires sont mélangés aux salariés, alors que L1221-13 prévoit une partie spécifique (**non relu**). Les intérimaires et salariés mis à disposition (nom de l'entreprise de travail temporaire) ne sont pas gérés.
- **Fichiers** : `compliance-sos.ts:154`, `compliance-share.ts:11-12`, `register-csv.ts:17-28`.
- **Preuve** : **LU**.
- **Impact** : registre incomplet présenté comme « Registre unique du personnel » ; possible infraction de tenue du registre.
- **Solution recommandée**
  - Pour les organismes habilités (inspection du travail, URSSAF, police), inclure le titre de travail avec un avertissement et une trace de l'accès.
  - Sinon, l'indiquer clairement dans le sommaire.
  - Ajouter les parties stagiaires et intérimaires.
- Complexité : S/M
- Dépendances : CTL-001
- **Tests de validation** : le dossier « inspection du travail » contient le titre de travail.

### REG-009 — La suppression d'un établissement efface des registres à conservation légale (HACCP, registre du personnel, DUERP, paie)
- Gravité : 🟠 P1
- Module · Profils : Administration › Suppression d'établissement ou de société · propriétaire
- **Description**
  - La suppression efface **toutes** les lignes de l'établissement en une transaction, en levant les gardes « ajout seul » : HACCP, contrats et salariés (donc le registre), documents RH, bulletins, pointages.
  - Le journal d'audit est conservé.
  - Il n'y a ni blocage lié aux durées légales (registre 5 ans après le départ, bulletins 5 ans, temps de travail 1 an, DUERP 40 ans), ni export obligatoire préalable.
  - La règle « impossible de modifier ou supprimer » devient contournable en un clic, par exemple la veille d'un contrôle.
- **Fichiers** : `src/lib/services/account/establishment-deletion.ts:1-17,143-146` ; `company-deletion.ts:122`.
- **Preuve** : **LU**.
- **Impact** : destruction de preuves dont la conservation est obligatoire ; la promesse « registre inaltérable » est inexacte.
- **Solution recommandée**
  - Remplacer la suppression par un **archivage** en lecture seule tant qu'une durée légale court.
  - Imposer un export complet (dossier HACCP scellé, registre, DUERP) avant la purge.
  - Afficher les durées de conservation concernées sur l'écran de confirmation.
- Complexité : M
- Dépendances : `admin/calendar.ts` RETENTION_RULES
- **Tests de validation** : la suppression d'un établissement ayant des relevés HACCP de moins d'un an est refusée ou archivée.

### REG-010 — Planning : contrôles HCR incomplets (mineurs, pause, nuit, moyenne sur 12 semaines, jours fériés, 1er mai)
- Gravité : 🟠 P1 (mineurs) / 🟡 P2 (le reste)
- Module · Profils : Planning, paie · employeur, apprentis
- **Description**
  - `checkEmployeeWeek` contrôle seulement 48 h par semaine, la durée quotidienne, 11 h de repos et 2 jours de repos.
  - Ne sont **pas** contrôlés :
    - les **règles des mineurs**, très fréquentes en HCR avec les apprentis (8 h par jour, 35 h par semaine, repos renforcés, travail de nuit encadré). Le profil a pourtant un drapeau `minors`, non utilisé ;
    - la **pause de 20 min après 6 h** (L3121-16 : non relu) ;
    - le travail de nuit ;
    - la moyenne de 46 h sur 12 semaines (HCR : non relu) ;
    - les jours fériés HCR et le **1er mai** (`payroll.ts` ne connaît pas les jours fériés).
- **Reproduction (TESTÉ, `probe.ts`)** : 5 shifts de 14 h à 0 h sans pause donnent une seule alerte, « 50h planifiées : 48 h maximum ». Rien sur la pause ni sur la nuit.
- **Fichiers** : `src/lib/team/planning.ts:82-118`, `src/lib/team/payroll.ts`.
- **Impact** : l'employeur croit son planning « contrôlé HCR » alors que des infractions fréquentes ne sont pas signalées.
- **Solution recommandée**
  - Ajouter les règles des mineurs (date de naissance déjà connue), la pause, la nuit, la moyenne sur 12 semaines et la liste des jours fériés avec le 1er mai.
  - Chaque règle doit citer sa source et rester « à valider ».
- Complexité : M
- Dépendances : référentiel de conformité
- **Tests de validation** : un apprenti de 16 ans planifié 9 h ou après 22 h déclenche une alerte.

### REG-011 — Seuils HACCP : une recommandation attribuée à un décret, des plages plus larges que l'arrêté, et la promesse « seuils réglementaires appliqués automatiquement »
- Gravité : 🟡 P2
- Module · Profils : HACCP (réceptions, huiles, équipements) · chef, responsable qualité, DDPP
- **Description**
  1. `OIL_TEMP_MAX = 180` est décrit « (décret n° 2008-184) » dans le code et sur la page Huiles. Le décret ne fixe pas 180 °C : c'est une recommandation (DREETS).
  2. Réception « Produits frais (plats cuisinés, ovoproduits, 4e/5e gamme) » ≤ **4 °C**. L'arrêté fixe **+3 °C pour les préparations culinaires élaborées à l'avance**. **TESTÉ** : un plat cuisiné reçu à 3,8 °C est jugé conforme.
  3. « Produits laitiers frais, fromages à la coupe » ≤ **8 °C** : ce n'est pas un seuil de l'arrêté de 2009 (lait pasteurisé et fromages affinés : température « définie sous la responsabilité du fabricant »).
  4. Réfrigérateur par défaut 0 à 4 °C, quel que soit son contenu : viandes hachées et poisson frais +2 °C, préparations +3 °C.
  5. La page de réception affirme « Les seuils réglementaires sont appliqués automatiquement ».
- **Fichiers** : `haccp/rules.ts:13-38,115-117` ; `haccp/huiles/page.tsx:28` ; `haccp/receptions/nouvelle/page.tsx:21`.
- **Preuve** : **LU** + **TESTÉ** (`probe.ts` ; arrêté et décret lus).
- **Impact** : faux sentiment de conformité ; non-conformité non détectée sur les préparations à +3 °C.
- **Solution recommandée**
  - Distinguer « seuil réglementaire (source) » et « valeur conseillée ».
  - Mettre les préparations élaborées à l'avance à +3 °C.
  - Pour les produits laitiers : « température de l'étiquette ».
  - Proposer une plage par contenu de l'enceinte.
  - Supprimer l'attribution de 180 °C au décret.
- Complexité : S
- Dépendances : aucune
- **Tests de validation** : un plat cuisiné à 3,5 °C est non conforme ; le libellé des huiles cite la bonne source.

### REG-012 — « Aucune modification ni suppression possible » imprimé sur le dossier HACCP, mais non garanti pour deux rubriques
- Gravité : 🟡 P2
- Module · Profils : HACCP (actions correctives, nuisibles) · DDPP
- **Description**
  - Le PDF affirme, pour l'ensemble des enregistrements, « aucune modification ni suppression possible ».
  - **TESTÉ** : `haccp_corrective_actions` et `pest_control_visits` n'ont **aucun déclencheur** (0 en base migrée).
  - La clôture d'une action corrective et l'annulation d'un passage ne sont protégées qu'au niveau de l'application, sans garde en base comme pour les autres tables.
  - `clock_events` n'a pas non plus de garde en base (annulation par l'application).
  - S'ajoute la purge d'établissement (REG-009).
- **Fichiers** : `haccp-dossier.ts:85` ; `drizzle/0101_haccp_automatique.sql`, `drizzle/0127_hygiene_rappels_nuisibles.sql`.
- **Impact** : une affirmation de non-altérabilité non entièrement justifiée sur un document remis à l'administration.
- **Solution recommandée** : ajouter des déclencheurs `cancel_only`/`no_delete` (clôture une seule fois, texte figé) ou nuancer la phrase.
- Complexité : S
- Dépendances : aucune
- **Tests de validation** : un test d'intégration vérifie que `UPDATE … SET action_taken` sur une action close échoue.

### REG-013 — Référentiel de conformité entièrement inactif : ALTAIR ne peut dire « ce qui manque » pour aucun contrôle
- Gravité : 🟡 P2 (🟠 si le produit est vendu comme un outil de préparation aux contrôles)
- Module · Profils : Conformité · direction
- **Description**
  - Les 32 obligations sont « non validées », inactives, sans URL ni date de vérification.
  - Le SOS affiche « Aucune obligation de ces domaines n'est encore validée… ALTAIR ne peut pas dire ce qui manque ».
  - Le choix est prudent, mais rend inopérants l'indicateur « pièces manquantes » et le rouge/orange/vert.
  - Plusieurs sources sont pourtant vérifiables : voir §3 et les URL de §9, que je fournis.
- **Fichiers** : `COMPLIANCE_REGISTER.md` ; `compliance-sos.ts:75-77,110`.
- **Solution recommandée**
  - Faire valider par un professionnel (juriste HCR ou consultant hygiène) un socle d'environ 15 obligations sourcées : formation hygiène, déclaration sanitaire, températures, huiles, allergènes, origine des viandes, DPAE, registre, DUERP, temps partiel, mentions CDD, certificat de caisse, vérifications ERP.
  - Les activer avec l'URL et la date de vérification.
- Complexité : M (hors code)
- Dépendances : validateur externe
- **Tests de validation** : le dossier SOS DDPP liste les « pièces manquantes ».

### REG-014 — Caisse : libellé « attestation de l'éditeur » périmé ; la saisie manuelle de clôture par serveur doit être qualifiée
- Gravité : 🟡 P2 (classe 4)
- Module · Profils : Documents (liste des pièces), Service › Caisse · exploitant, ALTAIR éditeur
- **Description**
  1. La pièce « Attestation du logiciel de caisse » a pour indication « Attestation ou certificat de l'éditeur ». Depuis le **01/09/2026**, seul le **certificat** d'un organisme accrédité est admis (BOFiP, voir §3).
  2. **ALTAIR entre-t-il dans le champ ?**
     - Le BOFiP vise tout logiciel « quelle que soit sa qualification… qui dispose d'une fonctionnalité de caisse », c'est-à-dire qui mémorise des **paiements reçus en contrepartie d'une vente**.
     - Aujourd'hui ALTAIR importe les ventes de la caisse officielle et compte les espèces (comptage, pas d'enregistrement de vente) : à mon avis, hors champ (**SUPPOSÉ**).
     - Mais la **saisie manuelle de secours des montants encaissés par serveur et par mode de paiement** (`waiter-closings.ts`), les acomptes de devis et tout futur encaissement (réservation prépayée, bons) rapprochent ALTAIR de la définition.
- **Fichiers** : `business-docs/checklist.ts:70` ; `services/waiter-closings.ts:1-9` ; `quotes/rules.ts:55-56,110`.
- **Impact**
  - Si un client se sert d'ALTAIR comme caisse de fait : amende de 7 500 € par logiciel, montant **non relu** sur la source (BOI-CF-INF-20-10-20 cité).
  - Obligation de certification pour l'éditeur.
- **Solution recommandée**
  - Corriger le libellé (« certificat NF525 ou équivalent, organisme accrédité »).
  - Afficher partout « relevé non fiscal, la caisse officielle fait foi ».
  - Ne jamais enregistrer de paiement unitaire client.
  - Faire valider la qualification par un avocat fiscaliste avant toute fonction d'encaissement.
- Complexité : S
- Dépendances : feuille de route Cashpad
- **Tests de validation** : revue de chaque nouvelle fonction « paiement » contre BOI-TVA-DECLA-30-10-30 § 30-40.

### REG-015 — Origine des viandes et « fait maison » : aucune donnée structurée
- Gravité : 🟡 P2
- Module · Profils : Achats / Recettes / affiches · DGCCRF
- **Description** : aucun champ « pays d'élevage / pays d'abattage » sur les produits ni sur les réceptions. L'affiche « Origine des viandes » est en texte libre. L'obligation est rétablie par le décret 2025-141 (voir §3). Rien pour le « fait maison » (non vérifié).
- **Fichiers** : `compliance/postings.ts` (code `origine_viandes`) ; `schema.ts` (aucun champ d'origine).
- **Preuve** : **LU** (grep sans résultat).
- **Solution recommandée** : ajouter l'origine (élevage, abattage) au produit et à la ligne de réception, et générer l'affiche et la carte depuis les recettes.
- Complexité : M
- **Tests de validation** : l'affiche reprend les origines des viandes des plats vendus.

### REG-016 — RGPD restaurants : modèles incomplets (photo, signature, géolocalisation, allergies), purge non garantie
- Gravité : 🟡 P2
- Module · Profils : Conformité › RGPD, Pointeuse, Clients
- **Description**
  1. Le registre des traitements et la notice salariés ne mentionnent ni les **photos de pointage**, ni les **signatures**, ni le **géorepérage** (`TREATMENTS`, tables listées : `clock_events`, mais pas `clock_event_photos` ni `clock_event_signatures`).
  2. Les **allergies des clients** (`customers.allergies`) sont des données de santé (art. 9). Aucune base ni recueil explicite n'est prévu ; à valider (classe 4).
  3. La purge des photos et signatures à 31 jours n'a lieu **qu'au pointage suivant avec photo** : sans nouveau pointage, rien n'est purgé (`clock.ts:235-245`).
  4. Le formulaire de réservation porte une mention réduite, sans renvoi vers une notice complète (`reserver/[jeton]/booking.tsx:62`).
  5. Le délai de réponse aux demandes d'exercice des droits n'est pas indiqué (« ALTAIR ne le calcule pas »), alors que l'art. 12.3 RGPD le fixe : 1 mois, prolongeable (référence connue, non relue).
- **Fichiers** : `privacy/templates.ts:12-17,136-140`, `clock.ts:235-245`, `schema.ts:2500`.
- **Preuve** : **LU**.
- **Solution recommandée** : compléter les traitements, déplacer la purge dans le planificateur (`scheduler.ts`), prévoir la case « allergies (consentement explicite) », renvoyer vers la notice et ajouter le délai d'un mois.
- Complexité : S/M
- **Tests de validation** : une tâche planifiée purge les photos de plus de N jours sans nouveau pointage.

### REG-017 — Points mineurs
- Gravité : 🟢 P3
- Accidents du travail : aucun suivi de la déclaration sous 48 h ni registre des accidents bénins (le registre d'incidents interne le dit, `incidents.ts:6`).
- La fraîcheur HACCP indique « À jour » jusqu'à 48 h sans relevé, alors que les bonnes pratiques prévoient un relevé quotidien ou plus (`haccp/rules.ts:79-84`).
- Registre du personnel : « 5 ans après le départ du dernier salarié inscrit » ; R1221-26 porte sur **chaque** salarié (5 ans après son départ) (`admin/calendar.ts:144`).
- SMS marketing : la mention de désinscription « STOP » n'est pas imposée dans le texte exporté (`marketing.ts:224-230`).
- **Preuve** : **LU**. Complexité : S chacun.

---

## 5. Simulation de contrôle inopiné : ce qu'ALTAIR permet de présenter en moins de 5 minutes

Hypothèse : l'utilisateur a le rôle « direction », l'établissement est renseigné et les pièces sont rangées dans « Documents ». Chemin : `/conformite/sos/<organisme>`, puis « Préparer le dossier » ou « Lien contrôleur ».

| Organisme | Présentable en moins de 5 min | Manquant ou lent |
|---|---|---|
| **DDPP / DDETSPP (sanitaire)** | Dossier HACCP PDF sur 90 jours ou une période choisie : températures, réceptions, DLC et lots, refroidissements, huiles, nettoyage, nuisibles, actions correctives. Version scellée depuis `/haccp/dossier`. Recherche par lot et rappels. Pièces du coffre de catégorie « hygiène » (PMS, déclaration, attestation de formation si déposées). | PMS non généré ; **formations hygiène des salariés et matrice des allergènes non incluses** dans le ZIP ; dossier SOS **non scellé** ; procédure de retrait/rappel ; analyses ; plages réglementaires parfois fausses (REG-011). |
| **DGCCRF** | Affiches (prix, allergènes, origine) si elles ont été préparées ; dossier HACCP (inclus, mais sans grand intérêt pour la DGCCRF). | Matrice des allergènes non incluse dans le ZIP ; **page publique allergènes trompeuse (REG-002)** ; origine des viandes non structurée ; « fait maison ». |
| **URSSAF** | Registre unique (CSV, sans titres de travail en accès externe) ; pièces du coffre « contrat » et « fiscal ». | **Accusés DPAE, contrats signés, bulletins, plannings et pointages, avantages repas : détenus par ALTAIR mais absents du dossier** (CTL-001) ; attestations de vigilance (registre existant mais non joint). |
| **Inspection du travail (DREETS)** | Registre ; dernière version du DUERP ; pièces « contrôle » et « contrat ». | **Décompte du temps de travail** (exigé par D3171-16) ; plannings ; contrats générés ; affichages (photos d'installation) ; visites médicales ; registres EPI et incendie ; titres de travail ; partie stagiaires. |
| **DGFiP** | Pièces du coffre « fiscal », « juridique », « banque ». | FEC, Z de caisse et certificat de caisse : hors ALTAIR (Pennylane et Cashpad, choix assumé) ; libellé périmé (REG-014). |
| **Commission de sécurité / pompiers / accessibilité** | Pièces « contrôle » et « assurance » ; registre « contrôles réglementaires » avec échéances (à l'écran, **pas dans le ZIP**). | Registre de sécurité généré ; registre public d'accessibilité ; exercices d'évacuation (registre non joint). |
| **CNIL** | Pièces « contrat ». | Registre des traitements à compléter ; notices vides ; **photo de pointage obligatoire (REG-001)** ; journal des demandes d'exercice des droits non joint. |
| **Police, préfecture, mairie, douanes, SACEM** | Pièces « licence », « bail », « juridique ». | Rien de généré. |

---

## 6. Mode « Contrôle administratif » : audit de l'existant face au besoin

| Besoin | Existant | Écart |
|---|---|---|
| Choix du type de contrôle | 17 organismes (`inspections.ts`) | ✔ |
| Dossier filtré par période et par établissement | Établissement : oui. Période : HACCP seulement (« depuis le »), plafonné à 1 an. **Le lien contrôleur est figé sur 90 jours** (`compliance-share.ts:136` : pas de `haccpFrom`). | Période absente pour les autres pièces et pour le lien. |
| Export des justificatifs | ZIP (sommaire PDF, pièces du coffre, HACCP, registre, DUERP). Téléchargements confidentiels tracés (`file_downloads`). | Ne contient pas les données métier détenues par ALTAIR (CTL-001). |
| Recherche | Recherche par lot (HACCP) ; recherche globale de l'application. | Aucune recherche dans le dossier, ni pour le contrôleur. |
| Documents manquants ou expirés | Échéances du coffre (« échu », « bientôt ») ; manquants seulement pour les obligations validées, **soit 0 aujourd'hui** (REG-013). | Inopérant. |
| Non-conformités et actions correctives | Registre des actions correctives dans le dossier HACCP. | Rien pour les autres domaines (social, sécurité). Pas de registre des contrôles reçus (CTL-003). |
| Accès temporaire en lecture seule limité | Lien de 1 à 72 h, révocable, organisme unique, droits de l'auteur (P6). | Pas d'identification du destinataire ; pas de choix des pièces une à une ; pas de filigrane. |
| Journalisation des consultations et exports | Audit `compliance.share_access` (IP, nature) ; compteur et dernier accès affichés. | Pas de journal détaillé visible côté établissement (seulement dans le journal d'audit général). |
| Impossible d'antidater ou de modifier | Bon pour la plupart des tables HACCP (P1, P2) ; sceau SHA-256 (P4). | Actions correctives et nuisibles non protégées en base (REG-012) ; suppression d'établissement (REG-009) ; relevés hors ligne datés par l'appareil (bornés et marqués). |

### CTL-001 — Les dossiers URSSAF et inspection du travail ignorent les données sociales qu'ALTAIR détient
- Gravité : 🟠 P1
- Module · Profils : SOS / lien contrôleur · direction, contrôleurs
- **Description** : le dossier n'emporte que les catégories du coffre « Documents » (`docCategories`), le registre et le DUERP. Ne sont jamais joints, alors qu'ALTAIR les détient :
  - les **accusés DPAE** et contrats signés (dans `employee_files` et `signature_requests`) ;
  - les **bulletins** ;
  - les **plannings et décomptes d'heures** (D3171-16 impose de les tenir à la disposition de l'inspection pendant 1 an) ;
  - les formations, visites médicales, registres EPI, incendie et vigilance ;
  - les affiches installées.
- **Fichiers** : `compliance-sos.ts:36-48,130-160` ; `inspections.ts:61-66`.
- **Solution recommandée** : ajouter des « générateurs » par organisme :
  - URSSAF : DPAE, contrats, bulletins, éléments variables, avantages repas, vigilance ;
  - DREETS : relevés d'heures mensuels par salarié (`timesheetDoc` existe), plannings, visites, registres, photos des affiches ;
  - DDPP : formations hygiène, matrice des allergènes, PMS.
  - Chaque générateur prend une période et respecte les droits.
- Complexité : L
- **Tests de validation** : le ZIP DREETS d'un établissement avec 3 salariés contient leurs relevés d'heures du mois.

### CTL-002 — Dossier remis au contrôleur non scellé, période non choisie, pas de sélection pièce par pièce
- Gravité : 🟡 P2
- **Description** :
  - `sosDossier` appelle `haccpDossier` sans sceau, alors que `sealedHaccpDossier` existe.
  - Le lien est figé sur 90 jours.
  - On ne peut pas exclure une pièce : on remet toujours toute la catégorie.
- **Fichiers** : `compliance-sos.ts:138-142`, `compliance-share.ts:136`.
- **Solution recommandée** : sceller tout PDF généré et le sommaire, et prendre en compte la période et la liste de pièces au moment de créer le lien.
- Complexité : S/M

### CTL-003 — Aucun registre des contrôles reçus et de leurs suites
- Gravité : 🟡 P2
- **Description** : rien pour enregistrer un contrôle reçu (date, organisme, agent, objet, pièces remises, constats, rapport ou PV, mise en demeure, échéance, actions correctives, levée). C'est pourtant ce qui permet de prouver le suivi lors du contrôle suivant.
- **Solution recommandée** : voir la conception cible (§7).
- Complexité : M

### CTL-004 — Lien contrôleur : traçabilité perfectible
- Gravité : 🟢 P3
- **Description** : le destinataire n'est pas identifié (pas de nom ni de service, pas de code envoyé séparément) ; pas d'écran « qui a consulté quoi et quand » par lien ; pas de filigrane « remis à … le … » sur les PDF.
- Complexité : S

---

## 7. Conception cible du mode « Contrôle administratif »

1. **Entrée unique `/controle-administratif`**, accessible depuis le SOS :
   - choix de l'organisme, de l'établissement (ou du groupe) et de la période (par défaut : 90 jours pour le sanitaire, 12 mois pour le social, 3 ans pour le fiscal) ;
   - champ « motif ou objet annoncé ».
2. **Fiche de contrôle** (nouvelle table `inspection_visits`, avec `SELECT altair_enable_tenant_rls();`). Contenu :
   - organisme, agent (nom et service saisis), arrivée et départ, objet ;
   - pièces demandées et remises (liste figée avec empreintes SHA-256) ;
   - constats, PV ou rapport déposé, mise en demeure, échéances ;
   - actions correctives liées (registre commun, étendu au-delà du HACCP), clôture.
   - Elle est en ajout seul (déclencheurs). Ses échéances alimentent le centre d'alertes.
3. **Générateurs par organisme**, avec période et droits, chacun produisant un PDF **scellé** (réutiliser `haccp-seal`) :
   - DDPP : HACCP, formations hygiène, matrice des allergènes datée, rappels et retraits, nuisibles, PMS (coffre) ;
   - DGCCRF : carte avec prix, matrice des allergènes, origines des viandes, affiches ;
   - URSSAF : DPAE et accusés, contrats, bulletins, éléments variables, avantages en nature, vigilance ;
   - DREETS : registre complet, relevés d'heures, plannings, alertes de durée, DUERP et historique, visites, registres EPI et incendie, affiches (photos) ;
   - ERP : registre des contrôles, exercices, rapports ;
   - CNIL : registre des traitements, notices, demandes d'exercice des droits.
4. **Tableau « prêt pour le contrôle »** par organisme :
   - pièces présentes, expirées ou manquantes, fondé sur un socle d'obligations **validées** (REG-013) ;
   - jamais « conforme », toujours « pièce présente / échéance / manquante ».
5. **Partage**
   - Lien de 1 à 72 h avec destinataire nommé, code à usage unique envoyé séparément (facultatif) et sélection pièce par pièce.
   - Vue « lecture seule » avec recherche plein texte dans le sommaire et les registres (pas d'accès au reste d'ALTAIR).
   - Filigrane « Remis à X (organisme) le … — n° de vérification ».
   - Journal par lien : chaque vue, chaque téléchargement, IP, pièce.
6. **Intégrité**
   - Gardes en base sur toutes les tables de preuve (REG-012).
   - Archivage au lieu de la suppression pendant les durées légales (REG-009).
   - Horodatage serveur partout ; saisie hors ligne marquée (existant).
7. **Mode tablette « contrôleur présent »** : plein écran, sans menu, déverrouillage par code de la direction, qui affiche seulement les pièces sélectionnées.

---

## 8. Notes

### Conformité réglementaire : **48/100**
- **Points positifs**
  - Architecture prudente : aucune fausse obligation affichée comme exigible.
  - Bonnes bases : DPAE, registre, DUERP, durées de conservation exactes, vigilance, majorations et durées HCR justes.
  - Lien contrôleur bien sécurisé et tracé.
- **Pénalités**
  - Deux P0 « produit » : photo de pointage (REG-001) et page allergènes (REG-002).
  - Un P0 « éditeur » : pages légales et contrat de sous-traitance absents (REG-003).
  - SMIC périmé (REG-004).
  - Contrats générés comportant des clauses fausses ou manquantes (REG-005 à REG-007).
  - Registre remis incomplet (REG-008) ; purge des registres légaux possible (REG-009).
  - Contrôles du temps de travail partiels (REG-010) ; référentiel inactif (REG-013).

### Hygiène (volet conformité) : **70/100**
- **Points positifs**
  - Registre HACCP très complet et réellement en ajout seul (TESTÉ) ; horodatage serveur.
  - Dossier PDF scellé ; recherche par lot ; RappelConso ; nuisibles avec Certibiocide ; actions correctives.
  - Seuils clés exacts : 25 % de composés polaires, règles de refroidissement et de remise en température.
- **Pénalités**
  - Allergènes publics trompeurs (REG-002, comptée aussi côté consommateur).
  - Seuils de réception et attributions de source inexacts (REG-011).
  - Deux rubriques non protégées en base (REG-012).
  - PMS non structuré ; présence d'une personne formée non contrôlée ; formations et allergènes absents du dossier DDPP.

---

## 9. Verdict

### « L'application permet-elle de préparer efficacement les contrôles administratifs ? »
**Partiellement, et très inégalement selon l'organisme.**
- **Contrôle sanitaire (DDPP)** : **oui pour l'essentiel**. En moins de 5 minutes, ALTAIR produit un dossier HACCP daté, complet, infalsifiable (version scellée) avec les actions correctives. C'est au-dessus de ce que présentent la plupart des restaurants. Restent à corriger la page allergènes, les quelques seuils inexacts et les pièces non jointes (formations, allergènes).
- **URSSAF et inspection du travail** : **non**. Le dossier ne contient ni DPAE, ni contrats, ni bulletins, ni décompte des heures, alors qu'ALTAIR les détient. Le registre remis est amputé des titres de travail.
- **DGFiP** : hors champ par choix (Pennylane et Cashpad). Il faut corriger le libellé du certificat de caisse.
- **ERP et CNIL** : simple coffre de pièces. Aucun indicateur « manquant » ne fonctionne tant que le référentiel n'est pas validé.

### Risques réglementaires avant commercialisation (par priorité)
1. **CNIL et restaurants clients** : photo et signature obligatoires à chaque pointage (REG-001) ; information RGPD des salariés lacunaire dans les contrats (REG-005) et dans les modèles (REG-016).
2. **Sécurité des consommateurs** : badge « Convient » sur des plats aux allergènes non renseignés (REG-002).
3. **ALTAIR en tant qu'éditeur et sous-traitant RGPD**
   - Pas de mentions légales, pas de CGV ni de prix, pas de limitation de responsabilité.
   - **Pas de contrat art. 28**, sous-traitants ultérieurs et transferts hors UE (Google, Anthropic) non documentés, durées de conservation non définies (REG-003).
4. **ALTAIR, auteur des contrats générés** : les modèles diffusés chez tous les clients comportent des mentions obligatoires manquantes (caisse de retraite pour les CDD, répartition du temps partiel), une dispense de mutuelle pré-signée, une clause vidéo inconditionnelle et une faute grave prédéfinie (REG-005 à REG-007). Une relecture par un avocat en droit social est indispensable **avant** la vente. La mention « à faire relire » ne suffit pas à transférer le risque.
5. **Logiciel de caisse** : ne jamais enregistrer de paiement unitaire client sans certification ; faire qualifier la clôture manuelle par serveur (REG-014).
6. **Paie et SMIC** : référence périmée depuis le 01/12/2026 (REG-004).
7. **Preuves** : purge possible des registres légaux (REG-009) ; affirmation d'inaltérabilité à nuancer (REG-012).

---

## 10. Sources consultées (réellement lues pendant l'audit)
- Arrêté du 21/12/2009 (annexes I et IV) : https://www.calvados.gouv.fr/contenu/telechargement/6526/82018/file/Arrete_21dec2009.pdf
- Décret 2008-184 (art. 7 et 8) : https://faolex.fao.org/docs/pdf/fra85501.pdf ; fiche DREETS huiles : https://occitanie.dreets.gouv.fr/sites/occitanie.dreets.gouv.fr/IMG/pdf/huilefriture.pdf
- Règles d'hygiène en restauration, F32189 (vérifiée le 12/03/2024) : https://entreprendre.service-public.gouv.fr/vosdroits/F32189?profil=tout
- L1242-12 : https://code.travail.gouv.fr/code-du-travail/l1242-12 · L3123-6 : https://code.travail.gouv.fr/code-du-travail/l3123-6
- SMIC, F2300 (vérifiée le 01/12/2026) : https://www.service-public.gouv.fr/particuliers/vosdroits/F2300
- BOFiP, logiciels de caisse : https://bofip.impots.gouv.fr/bofip/14667-PGP.html/ACTU-2025-00075 et https://bofip.impots.gouv.fr/bofip/10691-PGP.html/identifiant=BOI-TVA-DECLA-30-10-30-20251001
- CNIL, badgeuses photo : https://cnil.fr/fr/badgeuses-photo-mise-en-demeure-de-plusieurs-employeurs-pour-collecte-excessive-de-donnees ; contrôle des horaires : https://www.cnil.fr/fr/lacces-aux-locaux-et-le-controle-des-horaires-sur-le-lieu-de-travail
- Origine des viandes, décret 2025-141 (source secondaire) : https://www.banquedesterritoires.fr/letiquetage-des-viandes-de-nouveau-obligatoire-dans-les-cantines-et-restaurants (Légifrance JORFTEXT000051187015 : chargement échoué)
