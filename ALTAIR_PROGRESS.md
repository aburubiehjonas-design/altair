# ALTAIR — Suivi d'avancement

Ce fichier sert de **point de reprise** pour toute nouvelle conversation de développement. Il compare le cahier des charges du porteur (`ALTAIR_MASTER_PLAN.md`, parties 1 et 2 et annexe condensée) à ce que contient réellement le dépôt. Chaque ligne s'appuie sur le code, les tests et la documentation (`ROADMAP.md`, `KNOWN_ISSUES.md`, `CHANGELOG.md`, `INTEGRATION_REGISTRY.md`, `src/lib/modules/registry.ts`, `src/lib/integrations/registry.ts`).

- **Date de l'état des lieux** : 29/11/2026.
- **Version en production** : **0.85.0** sur https://altair.klencio.fr (`origin/main`), déployée automatiquement par `.github/workflows/ci.yml`. L'inscription publique est ouverte depuis la v0.78 : la société d'origine du porteur s'appelle « TEST » et sert à l'administration du site (`/plateforme`).
- **Livré en v0.78** : inscription publique avec confirmation de l'e-mail, protections contre les abus et liste « Bien démarrer », société TEST et console `/plateforme`, isolation entre restaurants revue (`tenant-isolation.test.ts`), suppression d'un établissement, effacement des données Pennylane à la déconnexion (migrations 0056 à 0059).
- **Livré en v0.80** : fiche de l'établissement (SIRET vérifié, APE, IDCC), charges fixes récurrentes, « Bien démarrer » complet, filtre de Connect, page `/modules` aux 7 statuts, retrait de l'accès et du code PIN à la sortie d'un salarié, refus du seed de démonstration en production, e2e en CI. v0.79 (Studio de visuels) a été livrée en parallèle.
- **Livré en v0.81** : coût des marchandises par variation de stock (K-019), double comptage charges/factures écarté du résultat avec « Garder »/« Exclure » (K-020), marge brute, TVA collectée par taux, tickets, ticket moyen, modes de règlement, N-2.
- **Livré en v0.82** : masse salariale chargée estimée (heures réelles × contrat × coefficient de charges saisi, « à valider par l'expert-comptable »), injectée dans le résultat sans doublon, alerte masse salariale / CA.
- **Livré en v0.83** : format de ventes ALTAIR v2 (heure, service, produit, quantité, serveur, table, canal, remises, offerts, tickets et paiements), familles de reporting et horaires de service, ventes détaillées sur le résultat ; le format v1 reste accepté.
- **Livré en v0.84** : correspondances produits vendus → fiches, stock théorique, écarts théorique / réel valorisés, rotation et alerte de surstock, menu engineering.
- **Livré en v0.85** : seuil de hausse unique et réglable, impact annuel des hausses, comparatif des offres fournisseurs au kg ou au litre, contrôle à réception, transferts de stock entre établissements.
- **Livré en v0.85** : achats rentables : seuil de hausse réglable (5 % sur 90 jours par défaut), impact annuel estimé, offres fournisseurs et comparatif, contrôle de réception, transferts de stock entre établissements.
- **Règle permanente** : une estimation n'est jamais présentée comme un résultat comptable. Pennylane reste la comptabilité officielle et Cashpad la caisse officielle (leurs données fiscales ne sont jamais modifiées). Une donnée absente s'affiche « Donnée manquante ».
- **Intégrations qui attendent un accès** : Cashpad (aucun compte chez le porteur), Pennylane (code prêt, jamais appelé avec un vrai jeton, K-074), clé Anthropic (aucun appel réel, K-079), Google Business Profile (accès non demandé), Meta, Instagram, Facebook et WhatsApp Business (revue d'application), TikTok et YouTube, TheFork, OpenTable et Zenchef (partenariats), agrégateur bancaire DSP2, prestataire de paiement, de SMS ou de signature. Le seul connecteur vérifié par un appel réel est **l'envoi d'e-mails par Gmail en SMTP** (28/11/2026).

Signification des statuts :

| Statut | Signification |
|---|---|
| Opérationnelle en production | Fusionnée sur main, déployée sur altair.klencio.fr et couverte par des tests |
| Testée | Construite avec des tests, mais pas en production |
| Développée | Le code existe, sans vrais tests |
| En développement | Partielle : ce qui manque est indiqué dans la ligne |
| En attente d'accès API | Il faut des identifiants, un partenaire ou une approbation d'API |
| En attente de validation réglementaire | Règle juridique à faire valider par un professionnel |
| Non développée | Rien n'existe encore |

## Synthèse

Le registre compte 434 fonctionnalités. Répartition par priorité et par statut :

| Priorité | Opérationnelle en production | Testée | Développée | En développement | En attente d'accès API | En attente de validation réglementaire | Non développée | Total |
|---|---|---|---|---|---|---|---|---|
| P0 Fondations | 18 | 1 | 1 | 13 | 1 | 0 | 0 | 34 |
| P1 Rentabilité et données réelles | 39 | 0 | 8 | 43 | 14 | 0 | 23 | 127 |
| P2 Administration et conformité | 30 | 0 | 2 | 51 | 5 | 7 | 46 | 141 |
| P3 Automatisations | 11 | 0 | 2 | 24 | 7 | 2 | 26 | 72 |
| P4 Marketing | 3 | 0 | 0 | 7 | 7 | 0 | 11 | 28 |
| P5 Intelligence avancée | 1 | 0 | 1 | 10 | 4 | 2 | 14 | 32 |
| **Total** | **102** | **1** | **14** | **148** | **38** | **11** | **120** | **434** |

Manques principaux :

1. **Aucune source de ventes réelle.** Sans Cashpad, les ventes ne sont importées qu'en CSV. Depuis v0.83, le format pivot ALTAIR v2 accepte heure, service, produit, serveur, remises, offerts et paiements, mais aucun export réel de caisse n'a encore été converti (K-113). Depuis v0.84, ventes v2 × fiches donnent un stock théorique séparé, l'écart théorique / réel et le menu engineering (FIN-STOCK-004 à 007, FIN-MENU-001), mais leur fiabilité dépend d'imports v2 réguliers et de la correspondance par libellé (K-117). Il n'existe toujours pas de tableau de bord en temps réel ni de challenges serveurs.
2. **Le résultat estimé n'est pas assez fidèle.** Les achats sont comptés comme consommés à la date de la facture (`src/lib/services/reporting.ts` l.11, K-019). La masse salariale chargée n'est pas calculée, car le labor cost vient d'une saisie manuelle. Une charge saisie et la facture équivalente peuvent être comptées deux fois. Il manque aussi la marge brute, l'EBE, la TVA collectée et le seuil de rentabilité.
3. **Pennylane n'a jamais été appelé avec un vrai jeton** (K-074). Les chemins d'API sont déduits de la documentation et il n'y a pas de lecture planifiée.
4. **Le centre de conformité n'existe pas (§15)** : pas de référentiel d'obligations, pas de profil réglementaire, pas de score de préparation, pas de mode SOS, pas de DUERP, pas d'affichages obligatoires, pas de DPAE, pas de registre RGPD. Seuls existent le coffre `/documents` et le dossier HACCP.
5. **Les automatisations se contentent de prévenir** (K-084). Aucune action n'est préparée (commande, avoir, intervention), il n'y a pas de déclencheur financier ni de rapport journalier, et les rapports programmés ne partent que chaque semaine ou chaque mois.
6. **Le marketing est presque vide** : réseaux sociaux, studio et calendrier éditorial ne sont pas commencés, les avis sont saisis à la main (K-085) et WhatsApp n'a pas de code.
7. **Il n'y a ni inscription publique ni parcours guidé** (K-014). La v0.78 est en cours dans l'arbre de travail.
8. **Les fondations d'exploitation sont fragiles** : sauvegardes sur le même VPS sans test de restauration (K-012), pas de Row Level Security (K-003), pas de supervision externe (K-013), test e2e absent de la CI.

## Accès et validations en attente

| Service ou sujet | Ce qu'il faut | Qui doit agir |
|---|---|---|
| Cashpad (ventes, tickets, clôtures, articles, serveurs) | Un compte, ou un export réel anonymisé. Demander à support@cashpad.fr s'il existe une API partenaire et son coût, ou évaluer l'agrégateur payant Chift | Porteur, puis partenaire Cashpad |
| Pennylane | Un jeton « Lecture seule » réel (abonnement Essentiel ou plus, accès administrateur). Il faudra aussi des droits d'écriture plus tard pour transmettre des factures | Porteur |
| Anthropic (assistant IA) | Une clé API payante dans `/intelligence/reglages`, un plafond mensuel et un premier essai réel | Porteur |
| Google Business Profile, Search Console, Analytics, Reserve with Google | Demande d'accès aux API auprès de Google | Porteur, puis Google |
| Meta (Instagram, Facebook) et WhatsApp Business Cloud API | Une application Meta, la revue des permissions, l'approbation des modèles de messages et la tarification des conversations | Porteur, puis Meta |
| TikTok, YouTube, RedNote | Audit de la Content Posting API pour TikTok et quotas de la YouTube Data API. RedNote n'a pas encore été étudié | Porteur, puis partenaires |
| TheFork, OpenTable, Zenchef, Digichef | Conditions et accès partenaires | Porteur, puis partenaires |
| Plateformes de livraison (Uber Eats, Deliveroo, Just Eat) et autres caisses (Lightspeed, Zelty, L'Addition, Tiller, Square, SumUp, Innovorder) | API partenaires ou exports | Partenaires |
| Agrégateur bancaire DSP2 | Choix d'un prestataire agréé (service payant) | Porteur |
| Paiement en ligne (empreintes, acomptes) | Choix du prestataire (Stripe ou autre), frais | Porteur |
| SMS, signature électronique avancée, horodatage qualifié | Choix des prestataires (services payants) | Porteur |
| Lecture Gmail par OAuth et Outlook (Microsoft Graph) | Validation de l'application par Google (scopes restreints) et application Microsoft Entra | Porteur, puis Google et Microsoft |
| OCR et extraction de documents, IA d'image et de vidéo | Choix d'un service, coût, conditions | Porteur |
| Légifrance (API PISTE) et sources de veille | Inscription et vérification des flux | Porteur |
| Météo, jours fériés, vacances scolaires | Choix de sources officielles et vérification datée | Équipe de développement, avec accord du porteur |
| Sauvegarde externe (OVH Object Storage), supervision, test d'intrusion | Services payants | Porteur |
| Lecteurs et badges RFID | Achat de matériel | Porteur |
| Taux de charges patronales, heures supplémentaires HCR, contingent annuel, impôt sur les sociétés, consolidation, traitement des primes de challenge, justificatifs de caisse, calendriers fiscaux et sociaux | Validation des règles | Expert-comptable ou cabinet de paie |
| Modèles de contrats HCR (K-045, K-049, K-050), règles de planning (mineurs, nuit, 12 semaines), convention restauration rapide, seuils CSE et affichages | Relecture et validation | Avocat ou juriste en droit social |
| Référentiel d'obligations, sanctions, fiches des organismes, licences, règles municipales (Paris), DGCCRF, loi AGEC, origine des viandes | Validation juridique avec sources officielles datées | Juriste ou professionnels spécialisés |
| RGPD : registre des traitements, mentions, durées de conservation, CGU pour l'analyse des concurrents | Validation | DPO ou juriste CNIL |
| Seuils HACCP, périodicités ERP et sécurité incendie | Validation | Professionnel HACCP, préventeur ou organisme agréé |
| Format d'import du logiciel de paie | Nom du logiciel et format attendu | Cabinet de paie du porteur |

## Registre des fonctionnalités

### P0 — Fondations

| Section | Fonctionnalité | Statut | Preuve / manque | Dépendance | Prochaine étape | Effort |
|---|---|---|---|---|---|---|
| P1 §1 Vision | Conservation et approfondissement de l'existant, sans régression | Opérationnelle en production | main = v0.77.0 (PR #73), déploiement auto (`ci.yml` l.90-120). 45 tests unitaires, 59 d'intégration commités, e2e `tests/e2e/smoke.mjs`. 36 modules, dont 1 seul « operational » (budget) | — | Tenir CHANGELOG et `releases.ts` à jour à chaque version | S |
| P1 §1 Vision | Groupes de restauration : multi-sociétés, multi-établissements, isolation, contexte français (SIREN, TVA, SMIC) | Opérationnelle en production | `services/structure.ts`, `scope.ts`, `platform.test.ts` (SIREN, isolation), `members.test.ts`, `finance/vat.ts`, `team/minimum-wage.ts` | — | Tenir les références TVA et SMIC datées ; tester la consolidation sur un vrai jeu multi-sociétés | S |
| P1 §2 Connect | Centre d'intégrations (catalogue, statut réel, vérification) | En développement | `/connect` liste 21 connecteurs (statut, vérification, dernière synchro). Seuls Pennylane, Gmail et Anthropic sont paramétrables. Pas d'étape « vos logiciels » à l'inscription, pas de filtre, pas d'activation en libre-service. Seulement e2e (`smoke.mjs` l.123-124) | — | Étape « Vos logiciels » dans l'accueil, filtre par catégorie, lien vers la page de réglage de chaque connecteur | M |
| P1 §2 Connect | Principe : API officielles uniquement, ni API inventée ni connexion simulée | Opérationnelle en production | Registre avec niveau de vérification daté, « Non configuré » par défaut, Cashpad « API non confirmée » (e2e l.124) | — | Redater le registre à chaque version qui touche un connecteur | S |
| §3 Fiabilité | Statut, provenance, date et fiabilité de chaque montant | Opérationnelle en production | `Figure` et `DATA_STATUSES` (`finance/data-status.ts`), `FigureCard`, « Donnée manquante ». Tests `operating-result`, `money`. Il manque les statuts « en attente de synchronisation » et « calculé » | — | Ajouter ces deux statuts | S |
| §20 Inscription | Création de la société et de l'établissement, SIRET (étapes 1 à 3) | Opérationnelle en production | `/administration`, `structure.ts`, `platform.test.ts`. Le SIRET se saisit dans `/equipe/employeur` (`hr-documents.test.ts` l.38-42). Premier compte via `/installation` (`ALTAIR_SETUP_TOKEN`). Pas d'inscription publique (K-014) : en cours, non commité | — | SIRET et APE à la création de l'établissement ; inscription publique (v0.78) | M |
| §20 Inscription | Invitation des collaborateurs (étape 20) | Opérationnelle en production | `services/members.ts` (invite, resend, remove), `members.test.ts`, `tenant-isolation.test.ts` | — | L'intégrer au parcours guidé | S |
| §22 Architecture | Base relationnelle multi-tenant, isolation des établissements | Opérationnelle en production | PostgreSQL 16 et Drizzle, filtrage `organization_id`, `requireEstablishment`, tests d'isolation. Pas de RLS (K-003) | — | Row Level Security comme seconde barrière (T-006) | L |
| §22 Architecture | Architecture modulaire et couche de services | Opérationnelle en production | `src/lib/services/**` appelés par des Server Actions, une vingtaine de route handlers (PDF, exports), 59 tests d'intégration. Pas d'API HTTP publique | — | API authentifiée seulement en cas de besoin d'un partenaire ou du mobile | M |
| §22 Architecture | Événements entre modules, files d'attente, webhooks sécurisés | En développement | Planificateur toutes les 15 min (`scheduler.ts`), file `email_outbox` (K-053). Pas de bus d'événements, pas de file générique, aucun webhook entrant (K-084) | API Cashpad, Pennylane, Meta | Table d'événements métier, puis webhooks signés | XL |
| §22 Architecture | Erreurs, reprise des synchronisations, déduplication, quotas | En développement | Déduplication : `row_hash` des ventes, empreinte bancaire, fusion clients (K-071). Reprise seulement pour les e-mails (K-053). Quotas : plafond IA, limites Gmail (K-078) | Accès réels aux connecteurs | Journal de synchronisation et nouvel essai espacé par connecteur | M |
| §22 Architecture | Journal d'audit, historique, versions | Opérationnelle en production | `audit_log` en ajout seul (`drizzle/0001`, `platform.test.ts` l.152), `writeAudit`, CHANGELOG, `releases.ts` imposé par un test | — | Historique avant/après sur chaque fiche | S |
| §22 Architecture | Référentiel central et métadonnées sur chaque donnée | En développement | uuid, `organization_id`, `created_at` partout. `data_status` seulement sur les ventes. Unicités propres à chaque table, pas de référentiel commun | — | Généraliser source, statut de validation et `updated_at` ; clés de rapprochement | L |
| §22 Architecture | Environnements de démonstration, de test et de production | Opérationnelle en production | `ALTAIR_ENV`, base `altair_test` en CI, démonstration `is_demo` refusée en production (`seed-demo.ts` l.53, sans test). Pas de préproduction | — | Tester le refus de la démonstration en production | M |
| §22 Architecture | Monitoring technique | En développement | `/api/health` et retour arrière dans `deploy.sh`. Aucune supervision externe (K-013) | Service de supervision (accord du porteur) | Brancher une supervision (T-013) | S |
| §22 Architecture | RGPD : consentements, export, données salariales | En développement | Consentements, anonymisation, export clients, désabonnement, NIR et IBAN chiffrés. Pas d'export complet de l'organisation, pas de registre, pas de durées de conservation | Validation juridique des durées | Archive complète de l'organisation et registre des traitements | M |
| §23 Design | Identité premium et logo aigle | Développée | `components/brand/logo.tsx` (AltairMark), `DESIGN_SYSTEM.md`. Aucun test | — | Conserver l'identité | S |
| §23 Design | Interface rapide, responsive, clair et sombre, accessible | En développement | Thèmes, barre mobile, manifeste, captures mobiles et mode sombre dans l'e2e (manuel). Il manque la personnalisation, l'audit d'accessibilité, la mesure de performance et le mode hors ligne (K-031) | — | Audit d'accessibilité, e2e en CI | M |
| §23 Design | Navigation claire entre les modules | Opérationnelle en production | Barre latérale issue du registre, `/modules/[slug]`. Registre vérifié seulement par l'e2e (l.74, l.142) | — | Test unitaire du registre | S |
| §24 Sécurité | Accès fins : par module, par établissement, par type de document, droits individuels | En développement | 9 rôles fixes (`permissions.ts`), restriction par établissement. Pas de droit par type de document, pas de surcharge par utilisateur | — | Surcharges par membre et catégories confidentielles | M |
| §24 Sécurité | Authentification multifacteur | Opérationnelle en production | TOTP chiffré, anti-rejeu, codes de secours, imposable à la direction (v0.64.0). `totp.test.ts`, `require-mfa.test.ts`. Désactivée par défaut (K-017) | — | Activer l'obligation pour la direction | S |
| §24 Sécurité | Historique des connexions et consultations, alertes de connexion inhabituelle | En développement | `auth.login`, `auth.failed` et `auth.locked` avec IP, sessions dans `/profil`. Consultations journalisées seulement pour NIR et IBAN. Pas d'alerte | — | E-mail lors d'une connexion depuis un nouvel appareil ; journaliser les consultations financières et RH | M |
| §24 Sécurité | Révocation des accès et départs de salariés | En développement | `removeMember` testé. La sortie d'un salarié (`setEmployeeArchived`) ne retire ni le compte ni le code PIN (`clock_pins`) | — | Retrait automatique du compte et du PIN à la sortie | S |
| §24 Sécurité | Chiffrement, secrets, clés API, rien côté navigateur | En développement | `auth/secret-box.ts` (AES-256-GCM), `.env.local`, CSP avec nonce. Pas de KMS, sauvegardes non chiffrées, risque de perte de la clé (K-018) | Stockage hors serveur | Sauvegardes chiffrées hors serveur avec la clé (T-012) | M |
| §24 Sécurité | Sauvegardes, plan de reprise, restauration | En développement | `deploy/backup.sh` quotidien gardé 14 jours, sauvegarde avant chaque déploiement. Même VPS (K-012), restauration jamais testée, pas de PRA | OVH Object Storage (porteur) | Copie hors serveur, test mensuel, PRA dans RUNBOOK.md | M |
| §24 Sécurité | Protection contre les accès non autorisés | Opérationnelle en production | argon2id, verrouillage, limitation par IP, cookies `__Host-`, HSTS. `platform.test.ts` l.158-178, `password-reset`, `tenant-isolation`. Pas de test d'intrusion ni d'analyse des dépendances | Test d'intrusion (payant) | Analyse des dépendances en CI | M |
| §24 Sécurité | Les écrans respectent les permissions (le serveur ne voit ni bénéfices ni salaires) | Opérationnelle en production | Rôle staff limité (`permissions.ts` l.133), tuiles masquées (`bank.test.ts` l.107), `search.test.ts` l.52 | — | Catégories de documents confidentiels | S |
| §24 Sécurité | L'IA respecte les permissions de chaque utilisateur | Testée | Outils selon le rôle, refus hors périmètre (`assistant.test.ts`, transport simulé). Jamais appelée réellement (K-079). Outils stocks, planning et achats en production depuis la v0.77 | Clé Anthropic | Contrôler au premier essai réel | S |
| §25 Instructions | Développement réel, analyse préalable, préservation, priorités P0 à P5 | Opérationnelle en production | 77 versions, ARCHITECTURE, DECISIONS, registres datés, migrations versionnées, sauvegarde avant migration. P0 à P5 absents de ROADMAP | — | Reporter P0 à P5 dans ROADMAP.md | S |
| §25 Instructions | Registre des fonctionnalités avec les 7 statuts | En développement | `modules/registry.ts` n'a que 4 statuts (1 operational, 32 partial, 3 not_started) | — | Ajouter les 7 statuts, les dépendances et les tests | S |
| §25 Instructions | ALTAIR_MASTER_PLAN.md et ALTAIR_PROGRESS.md | Opérationnelle en production | MASTER_PLAN en production depuis la v0.77 ; ce fichier est le premier ALTAIR_PROGRESS.md | — | Mettre à jour ce fichier à chaque version | S |
| §25 Instructions | Tests automatisés (calculs, permissions, synchronisations, automatisations, liens entre modules) | Opérationnelle en production | 45 unitaires et 59 d'intégration en CI (typecheck, test, build). e2e hors CI, synchronisations simulées, peu de tests entre modules | — | e2e en CI, tests vente → stock → résultat | M |
| §25 Instructions | Garde-fous : pas de bouton décoratif, pas de donnée fictive présentée comme réelle, pas d'intégration ou d'obligation inventée | Opérationnelle en production | `/modules/[slug]` (e2e l.74), Figure « Donnée manquante », `is_demo`, statut de chaque connecteur, limites légales dans KNOWN_ISSUES. Aucun test sur le registre des intégrations | — | Tester qu'aucun connecteur non vérifié n'apparaît « connecté » | S |
| Annexe | Ne jamais inventer d'endpoints, d'autorisations ou de fonctionnalités d'API | En attente d'accès API | Chemins Pennylane déduits de la documentation (K-074). Cashpad, Google, Meta, WhatsApp, TheFork et OpenTable non vérifiés et non simulés | Jeton Pennylane, accès Google, approbations Meta | Confirmer chaque endpoint au premier appel réel et le dater | S |

### P1 — Rentabilité et données réelles

| Section | Fonctionnalité | Statut | Preuve / manque | Dépendance | Prochaine étape | Effort |
|---|---|---|---|---|---|---|
| P1 §1 Vision | Couverture visant à remplacer Combo, Skello, Traqfood, Choco, Zenchef, TheFork Manager, etc. | En développement | Modules « partial » : planning, HACCP, achats, réservations, réputation, marketing. Manquent les réseaux sociaux, la signature qualifiée, les acomptes (K-068). Pas de matrice concurrents | Finance, Stocks, Marketing, Réservations | Matrice concurrent → fonctionnalité → module | XL |
| P1 §1 Vision | Interconnexion : chaque action met à jour les autres modules | En développement | Banque → factures, achats → résultat, réservations → clients et commercial, pointeuse → planning. Ruptures : ventes déduites du stock seulement en théorique (v0.84, chiffre séparé, K-118), Pennylane non relié | Export de caisse réel | Bascule éventuelle sur le théorique | L |
| P1 §1 Vision | Accueil « centre de commande » et assistant comme point d'entrée | En développement | `page.tsx` et `services/dashboard.ts` sans test dédié. Assistant sans clé réelle. Recherche `search.ts` testée | Clé Anthropic | Tester `dashboard.ts`, premier appel IA réel | M |
| P1 §2 Connect | Cashpad, caisse prioritaire (tickets, TVA, paiements, remises, couverts, clôtures) | En attente d'accès API | Registry « unknown » (revérifié le 29/11/2026, pas d'API publique, Chift limité). Pas de compte. Aucun code. K-008 | Compte Cashpad ou Chift | Obtenir un compte ou un export ; interroger Cashpad | L |
| P1 §2 Connect | Import CSV des ventes (doublons, annulation de lot) | Opérationnelle en production | `services/sales.ts` (`importSalesFile`, `revertImport`), `imports/sales-csv.ts` (v1), `imports/sales-csv-v2.ts` et `sales-format.ts` (v2 enrichi, v0.83 : lignes de paiement, doublon par ticket). `sales-csv.test.ts`, `sales-csv-v2.test.ts`, `sales-v2.test.ts`, `platform.test.ts` l.68-118 | — | Mappage natif dès qu'un export réel existe (K-113) | S |
| P1 §2 Connect | Pennylane, comptabilité prioritaire en lecture seule | En attente d'accès API | `pennylane/client.ts`, `services/pennylane.ts`, `/banque/pennylane`. Tests avec fetcher simulé. Jamais appelé réellement (K-074) | Jeton Pennylane réel | Jeton réel, confirmation des chemins, lecture quotidienne | M |
| P1 §2 Connect | Comptes bancaires (relevés CSV/OFX, rapprochement, connexion directe) | En développement | `services/bank.ts`, `bank.test.ts`, `bank-rules.test.ts`. Pas de connexion directe (K-072) | Agrégateur DSP2 payant | Comparer les agrégateurs et soumettre le choix au porteur | L |
| P1 §2 Connect | Fiche d'intégration (statut, synchronisations, erreurs, historique, correspondances) | En développement | `/connect` affiche le statut, `lastSyncAt` et `lastError`. Manquent la prochaine synchro, les autorisations, les données manquantes, l'historique et les tables de correspondance | — | Table d'historique et page `/connect/[provider]` | M |
| P1 §2 Connect | Synchronisation manuelle et automatique, déconnexion et reconnexion | En développement | `syncPennylane` manuelle, `disconnectPennylane` et `disconnectMail`. `scheduler.ts` ne synchronise aucun connecteur | Pennylane réel | Lecture Pennylane quotidienne planifiée | S |
| P1 §2 Connect | Socle OAuth 2.0 et réception de webhooks | Non développée | Aucun flux OAuth (jetons collés, mot de passe d'application). `src/app/api` = health et désabonnement | Applications développeur | Stockage chiffré et renouvellement des jetons, webhooks signés | M |
| P1 §2 Connect | Alternatives sans API (CSV, Excel, PDF, e-mails, saisie, validation) | En développement | CSV ventes et banque, Excel et CSV des mercuriales, CSV des avis, saisie manuelle. Manquent PDF entrant, e-mail entrant, import des réservations | — | Import PDF de factures avec validation, puis adresse de dépôt | L |
| P1 §2 Connect | Moteur de synchronisation (reprise, doublons, journalisation) | En développement | SHA-256 et empreintes de lignes, upsert Pennylane (`pennylane_records_uq`), `writeAudit`. Un seul nouvel essai sur 429. Pas de moteur générique | — | File, délai croissant, journal par exécution | L |
| §3 CA | CA HT et TTC | Opérationnelle en production | `sales-csv.ts`, contrainte `sales_ttc_consistency_ck`, Figures `revenueHt` et `revenueTtc`. Tests unitaires et `platform.test.ts`. Données fictives, import manuel | Cashpad | Brancher un export réel de caisse | S |
| §3 CA | TVA collectée par taux | En développement | Stockée par ligne, sort seulement dans l'export CSV. Aucune Figure | — | Figure « TVA collectée par taux » sur `/finance/resultat` | S |
| §3 CA | CA et rentabilité par période (jour, semaine, mois, période libre) | Opérationnelle en production | `period-filter.tsx`, `RevenueChart`, `reports/period.ts`. Pas de raccourcis ni de regroupement par semaine ou par mois | — | Raccourcis et regroupements | S |
| §3 CA | CA à la minute, par heure, par service | Non développée | `sales_entries` n'a qu'une date (`business_date`) | Caisse horodatée | Heure et service dans l'import et le schéma | M |
| §3 CA | CA par serveur et par zone | Non développée | Ni serveur ni zone dans `SALES_TEMPLATE_HEADERS`. Le plan de salle n'est pas relié | Export Cashpad détaillé | Étendre le format et relier au plan de salle | M |
| §3 CA | CA par produit et par famille | En développement | Colonne libre « categorie », non affichée. Aucun produit vendu | Export produits | Afficher le CA par catégorie, puis par produit | M |
| §3 CA | CA en livraison, à emporter, lié aux réservations | Non développée | Pas de canal dans `sales_entries` ; réservations sans montant | Caisse et plateformes | Champ canal et liaison tickets ↔ réservations | M |
| §3 CA | Remises, offerts, annulations, remboursements | Non développée | Aucun champ dans l'import ni dans le schéma | Cashpad | Colonnes dans le format pivot, déduites du CA brut | M |
| §3 CA | Modes de règlement, nombre de tickets et de transactions | En développement | `payment_method` et `ticket_ref` importés, aucune Figure | — | Figures du nombre de tickets et de la répartition par mode | S |
| §3 CA | Couverts, ticket moyen, couvert moyen | Opérationnelle en production | `covers`, `averageTicketTtc` (par couvert), N-1. Il manque le ticket moyen par ticket | — | Figure « ticket moyen par ticket » | S |
| §3 CA | Fréquentation et rotation des tables | Non développée | Aucun calcul (la « rotation » de `floor/rules.ts` est un angle géométrique) | Ventes par table | Couverts ÷ places et rotations par service | M |
| §3 Coûts | Achats alimentaires, boissons et consommables | Opérationnelle en production | `purchase_invoice_lines.category`, `purchaseExpenseInputs`, `purchases.test.ts`. Pas de catégorie « consommables » | — | Ajouter la catégorie | S |
| §3 Coûts | Coût réel des marchandises consommées | En développement | `consumptionBetween` existe mais n'entre pas dans le résultat (`reporting.ts` l.11 : « achats ≠ consommation ») | Ventes par produit | Variation de stock dans `getOperatingResult`, sinon coût théorique | L |
| §3 Coûts | Masse salariale brute et chargée (charges patronales, congés payés, heures sup, primes, avantages) | Développée | v0.82 : masse salariale chargée estimée (heures validées, pointées ou planning publié × taux du contrat × coefficient versionné saisi, à valider par l'expert-comptable) injectée dans le résultat, sans double comptage avec la charge « payroll » saisie (FIN-PAYROLL-001 à 003, `payroll-cost.ts`, `masse-salariale.test.ts`). Congés payés, majorations, primes et avantages non valorisés (K-107) ; aucun import de paie (K-108) | Taux validés par l'expert-comptable | Valoriser majorations, congés payés et repas | M |
| §3 Coûts | Charges d'exploitation (loyer, énergie, assurances, etc.) | Opérationnelle en production | `services/expenses.ts`, 13 catégories, `ESSENTIAL_CATEGORIES`, `platform.test.ts`, `budget.test.ts`. Découpage plus grossier que la spec, pas de distinction fixe / variable | — | Sous-catégories et attribut fixe ou variable | S |
| §3 Coûts | Commissions (livraison, réservation), redevances, franchise | Non développée | Aucune catégorie dédiée ni lecture des plateformes | Plateformes | Ajouter les catégories | S |
| §3 Coûts | Emprunts et amortissements (intérêts, capital, dotations) | En développement | Tableau d'amortissement seulement simulé (`/investissements`). Flux « emprunt » sans séparation capital / intérêts | Tableaux de la banque | Registre des emprunts et des immobilisations | L |
| §3 Indicateurs | Food cost, beverage cost, ratio de masse salariale, prime cost | Opérationnelle en production | Ratios dans `operating-result.ts` avec N-1, tests unitaires. Consommation réelle (v0.81) ; labor cost sur la masse salariale chargée estimée et les charges « payroll » retenues (v0.82) | — | Valoriser les éléments de paie manquants (K-107) | S |
| §3 Indicateurs | Marge brute, marge commerciale, marge nette | Opérationnelle en production | Marge brute et taux (FIN-MARGIN-001, `operating-result.ts`, `cost-of-goods.test.ts`, v0.81) ; marge nette = résultat estimé ; CA par produit disponible depuis v0.83 (format v2, `topProducts`) | — | Marge par produit disponible dans le menu engineering (v0.84, FIN-MENU-001) ; marge commerciale consolidée à venir | S |
| §3 Indicateurs | Marge par produit et par famille | En développement | Marge théorique par fiche (`/menus`, alerte « marge »). Pas de marge réalisée | Ventes par produit | Croiser ventes et fiches | M |
| §3 Indicateurs | EBE, EBITDA, résultat d'exploitation | En développement | Résultat opérationnel estimé utilisé comme approximation ; EBE seulement dans les simulations | Registre des emprunts | Structurer le compte de résultat de gestion | M |
| §3 Indicateurs | Résultat avant et après impôt, depuis l'ouverture | En développement | Résultat estimé avec avertissement Pennylane. Ni intérêts, ni amortissements, ni IS, ni vue cumulée | Règles d'IS validées | Résultat avant impôt, IS paramétrable, raccourci « depuis l'ouverture » | M |
| §3 Indicateurs | Trésorerie disponible et BFR | En développement | Trésorerie depuis des relevés importés (`treasury`), pas de BFR (K-072) | Agrégateur bancaire | Calculer le BFR | M |
| §3 Indicateurs | Seuil de rentabilité, point mort, capacité de remboursement, CAF | En développement | Couverture de la dette seulement simulée ; rien sur le réel | — | Fixe / variable, puis seuil, point mort et CAF | M |
| §3 Indicateurs | Rentabilité par heure d'ouverture, par service, par établissement | En développement | Filtre par établissement ou consolidé, sans comparaison côte à côte ; CA par heure et par service depuis v0.83 pour les ventes v2 (`sales-metrics.ts` `byHour`, `byService`, horaires de `/ventes/reglages`), pas encore de coût ni de résultat par service | Ventes au format v2 | Coût de la main-d'œuvre par service, tableau comparatif par établissement | M |
| §3 Temps réel | Tableau de bord du jour « à 16h32 » et courbe du résultat | En développement | Accueil avec CA, charges, résultat, ratios, courbe par jour. Aucune donnée intrajournalière | Caisse en temps réel | Résultat cumulé par heure | L |
| §3 Temps réel | Objectifs de CA et de bénéfice, reste à réaliser, prévision de clôture | En développement | `budgetVsActual` au prorata (`budget.test.ts`). Pas d'objectif de résultat ni d'objectif journalier | Ventes horodatées | Objectif de résultat et projections | M |
| §3 Temps réel | Récupération et croisement automatiques (Cashpad, Pennylane, banques) | En attente d'accès API | Aucune source automatique : CSV manuel, relevés manuels, Pennylane par bouton | Cashpad, Pennylane, DSP2 | Planifier Pennylane, trouver une source de caisse | L |
| §3 Fiabilité | Chaque montant cliquable vers ses justificatifs | En développement | « N pièce(s) » affiché sans lien (`figure.tsx` l.77) | — | Rendre les pièces cliquables | M |
| §3 Fiabilité | Ne pas confondre CA, encaissements, achats, consommation, bénéfice, trésorerie, argent distribuable | En développement | Achats comptés comme consommés (`reporting.ts` l.11). Pas de vue « disponible pour le dirigeant » | — | Variation de stock et vue dirigeant | M |
| §3 Fiabilité | Répartition des charges sur les périodes | Opérationnelle en production | `prorataFactor` (`allocation.ts`), `allocation.test.ts` | — | Autres clés de répartition si besoin | S |
| §3 Fiabilité | Éviter les doublons entre caisse, Pennylane, factures et banque | En développement | Doublons évités à l'intérieur de chaque source. Une charge saisie et la facture équivalente comptent deux fois | — | Règle de priorité entre sources et détection des correspondances | M |
| §3 Fiabilité | Comparaisons N-1, N-2, budget, objectifs | Opérationnelle en production | `sameLastYear`, rapports, budget. `figure-compare`, `report-period`, `budget`, `reports.test.ts`. Pas de N-2 | — | Ajouter N-2 | S |
| §4 Pennylane | Connexion et synchronisation (jeton chiffré, test, déconnexion) | En attente d'accès API | Client v2, AES-256-GCM, `assertPermission`, tests simulés. Jamais appelé (K-074), pas de lecture planifiée | Jeton du restaurant pilote | Jeton réel, puis lecture quotidienne | M |
| §4 Pennylane | Factures d'achat et de vente, statuts, transactions | En attente d'accès API | `PENNYLANE_KINDS` (3 listes), Figures du reste à payer et du reste à encaisser. « late » confondu avec « unpaid » (`client.ts` l.122) | Jeton | Valider ; statut « en retard » | M |
| §4 Pennylane | Avoirs, fournisseurs, clients, échéances | Non développée | Non lus ; nom du fournisseur souvent absent (K-074) | Jeton et scopes | Ajouter ces endpoints après vérification | M |
| §4 Pennylane | Écritures, analytique, TVA, immobilisations, pièces, soldes bancaires | Non développée | Aucun endpoint ; `bank_accounts:readonly` noté mais non utilisé | Jeton et abonnement | Vérifier sur pennylane.readme.io, lire en lecture seule | L |
| §4 Pennylane | Rapprochement Pennylane ↔ caisse ↔ banque ↔ commandes ↔ bons de livraison | En développement | `pennylaneOverview` (simulé), `matchInvoice`, écart commandé / livré. Rien avec la caisse | Jeton, caisse | Transactions Pennylane ↔ banque | L |
| §4 Pennylane | Détection des factures en double ou manquantes, des hausses de prix, des écarts | En développement | `purchase_invoices_number_uq`, alertes de prix au seuil réglable (ADR-090), écart TTC, contrôle commandé / reçu / facturé ligne à ligne de la facture liée à la commande (FIN-PURCH-007, v0.85, `reception-control.test.ts`) | Pennylane (K-074) | Lire les factures depuis Pennylane | M |
| §4 Pennylane | Calendrier financier prévisionnel | En développement | `savePlanItem`, `treasury` 7/30/90/365 jours. Pas de calendrier ; salaires, TVA, emprunts et Pennylane absents (K-073) | Jeton | Vue calendrier et échéances injectées | M |
| §5 Cashpad | Connecteur API Cashpad | En attente d'accès API | Aucun client ; `registry.ts` l.36-42 « unknown » ; pas de compte | Compte et API ou Chift | Contacter Cashpad, mettre à jour les registres | XL |
| §5 Cashpad | Import CSV pivot ALTAIR v1 | Opérationnelle en production | `sales-csv.ts` (50 000 lignes, 5 Mo), `revertImport` (v0.51.0), livré en v0.1.0. Plusieurs tests | — | Garder comme repli | S |
| §5 Cashpad | Mappage du format d'export natif Cashpad | En attente d'accès API | K-008, en-tête de `sales-csv.ts` « non vérifié » | Export réel | Parseur dédié avec tests | M |
| §5 Cashpad | Produits, familles, tarifs de la caisse | Non développée | Aucune table de produits ; pas de colonne produit ni quantité | Données Cashpad | Lignes de ticket par produit | L |
| §5 Cashpad | Serveurs, tables, zones, horaires de vente | Non développée | Rien dans `sales_entries` (K-010) | Données Cashpad | Heure, serveur et table dans l'import | L |
| §5 Cashpad | Remises, offerts, annulations, remboursements | Non développée | Seule l'annulation d'un lot d'import existe | Données Cashpad | Types de lignes et alertes d'anomalie | M |
| §5 Cashpad | Clôtures, rapports X et Z, écarts de caisse | Non développée | Aucune table ; Chift exposerait les clôtures (non vérifié) | Clôtures Cashpad | Modéliser une clôture journalière importable | L |
| §5 Cashpad | Indicateurs mis à jour à chaque vente | En développement | Le CA alimente le résultat, les rapports, la trésorerie et le planning. Stock théorique et marge par plat livrés en v0.84 (ventes v2 × fiches) ; manquent CMV consolidé et temps réel | Export de caisse réel | CMV par plat dans le résultat | L |
| §5 Cashpad | Correspondance produits Cashpad ↔ fiches techniques | Non développée | Fiches non reliées aux ventes (K-023, K-025) | Liste des produits | Table de correspondance et écran assisté | L |
| §5 Cashpad | Familles de reporting personnalisées | Non développée | « categorie » libre, recopiée en CSV, aucun regroupement | — | Familles par organisation et règles de rattachement | M |
| §6 Achats | Catalogue fournisseurs (conditions, mercuriales, références, colisage) | Opérationnelle en production | `purchases.ts`, `price-import.ts`, `catalog_price_changes`. Tests `purchases`, `price-import`, `orders`. Un seul fournisseur par produit | — | Plusieurs offres par produit | S |
| §6 Achats | Factures d'achat (lignes, TVA, échéance, annulation motivée) | Opérationnelle en production | `createInvoice`, `cancelInvoice`, `purchases.test.ts`. Saisie manuelle (K-021) | — | OCR, e-mail, rapprochement Pennylane | M |
| §6 Achats | Commandes et bons de commande | Opérationnelle en production | `orders.ts` (numérotation, heure limite, paliers), bon imprimable, `orders.test.ts`. Pas d'envoi automatique (K-027) | — | Envoi réel après validation du porteur | S |
| §6 Achats | Réception, bons de livraison, contrôle des quantités et des prix | Opérationnelle en production | `receiveOrder` (réception partielle, sans double comptage), `credit-requests.ts`. `orders.test.ts` l.86. v0.85 (non déployée) : contrôle commandé / reçu / facturé avec tolérance, alerte d'écart de réception, avoir « erreur de quantité » (`receptionControl`, `reception-control.test.ts`) | — | Photo du BL | S |
| §6 Achats | Contrôle des poids à la réception | En développement | v0.85 : quantités reçues et facturées contrôlées dans l'unité de stock (kg pour un produit au poids) avec tolérance réglable et avoir sur écart ; pas de poids pesé pour un produit suivi à la pièce (K-121) | — | Poids pesé facultatif à la réception | S |
| §6 Achats | Avoirs (demandes, photos, saisie) | Opérationnelle en production | `credit-requests.ts`, v0.9.0 et v0.72.0, `credit-requests.test.ts`, `credit-photos.test.ts` (K-030) | Pennylane | Rapprocher l'avoir reçu dans Pennylane | S |
| §6 Achats | Litiges fournisseurs | En développement | Couverts seulement par les avoirs ; aucun litige qualité ou retard, aucune relance | — | Type « litige » avec relances | M |
| §6 Achats | Historique des tarifs et prix au kg ou au litre | Opérationnelle en production | `priceHistory`, `/achats/prix/[itemId]`, tests. Pas de conversion pour la pièce ou le colis | — | Poids ou volume net par unité | S |
| §6 Achats | Détection des hausses de prix | Opérationnelle en production | En production : alerte au-delà de 20 %. v0.85 (non déployée) : seuil unique réglable par organisation et établissement, 5 % sur 90 jours par défaut (ADR-090, FIN-PURCH-004, `price-rises.ts`, `/achats/reglages`), anciennes constantes supprimées. `alerts.test.ts`, `purchase-settings.test.ts`, `price-rise.test.ts` | — | Déployer v0.85 | S |
| §6 Achats | Impact annuel d'une hausse à volume constant | Développée | v0.85 : (P1 − P0) × quantité nette des 12 derniers mois, Figure estimée (FIN-PURCH-005, `annualRiseImpact`), dans les alertes, la page des prix et la fiche produit. `price-rise.test.ts`, `alerts.test.ts`. Sans extrapolation ni saisonnalité (K-124) | — | Déployer v0.85 | S |
| §6 Achats | Comparaison des fournisseurs | Développée | v0.85 : `supplier_offers` (plusieurs offres par produit, archivées jamais supprimées, créées par les mercuriales), comparatif au kg / litre / unité et économie potentielle (FIN-PURCH-006, `/achats/comparatif`). `supplier-offers.test.ts` (unitaire et intégration). Pas d'historique par offre (K-120), commandes non préremplies au prix de l'offre (K-122) | — | Prix de l'offre dans les bons de commande | M |
| §6 Achats | Délais de livraison | En développement | `leadTimeDays`, `lateOrders` en alerte. Pas de statistiques par fournisseur | — | Retard moyen sur la fiche fournisseur | S |
| §6 Achats | Conditions de paiement | En développement | `paymentTermsDays` sert à calculer l'échéance. Pas d'analyse comparative | — | Délais réels et délais contractuels | S |
| §6 Achats | Qualité et notation des fournisseurs | Non développée | Seulement des données brutes (avoirs, écarts, HACCP) | — | Note fournisseur calculée | M |
| §6 Achats | Économies potentielles | Non développée | `purchasesSummary` sans calcul d'économie | Comparatif | Économie annuelle estimée | M |
| §7 Stock | Stock réel et stock théorique | En développement | `stockLevels` = inventaire + achats − pertes ; depuis v0.84, stock théorique séparé = compté − ventes v2 × fiches depuis le dernier inventaire (`stockLevels(…, { theoretical: true })`, colonne « Théorique » de `/stocks`, FIN-STOCK-005, `theoretical-stock.test.ts`). Produit non compté = 0 (K-026) ; fiches non versionnées (K-115) ; correspondance par libellé (K-117) | Export Cashpad réel (K-113) | Versionner les fiches ; bascule éventuelle des états sur le théorique (K-118) | M |
| §7 Stock | Inventaires et écarts | Opérationnelle en production | `stock.ts`, code-barres (v0.74), valorisation à la date (v0.76). Tests `stock`, `product-barcode`. Pas de mode hors ligne (K-031) | — | Écart valorisé entre théorique et réel | S |
| §7 Stock | Entrées et sorties (mouvements) | Opérationnelle en production | Factures, réceptions, pertes, retours, `productMovements`, export. Pas de sortie par vente | — | Sorties par vente et production interne | M |
| §7 Stock | Transferts entre établissements | Développée | v0.85 : `stock_transfers` et `stock_transfer_lines` (migration 0066), coût de sortie de la méthode de valorisation, mouvement figé et annulable, stock en continu, valorisation, écart théorique / réel, coût des marchandises signé (total du groupe inchangé) (FIN-STOCK-008, ADR-091, `/stocks/transferts`). `stock-transfers.test.ts`. Transfert daté avant un inventaire validé accepté (K-123) | — | Déployer v0.85 | M |
| §7 Stock | Pertes, casse, offerts, repas du personnel | Opérationnelle en production | `stock_losses_reason_ck` (9 motifs), `/stocks/pertes`, tests. Saisie manuelle | — | Rapprocher avec les offerts de la caisse | S |
| §7 Stock | Alertes de rupture et de stock minimum | Opérationnelle en production | `item_stock_settings`, statut calculé, alerte « stock », automatisations. Fondées sur le stock compté (K-118) ; stock théorique affiché à côté depuis v0.84 | — | Commande préparée | S |
| §7 Stock | Alertes de surstock | Développée | Alerte `surstock` (v0.84, FIN-STOCK-007) : jours de couverture au rythme ventes × fiches au-delà du seuil réglé par produit ou établissement (aucun seuil par défaut), valeur immobilisée, stock dormant ; suspendue sous 80 % de couverture des ventes ; `theoretical-stock.test.ts`, `alerts.test.ts` | — | Notification de l'alerte | S |
| §7 Stock | Valorisation (dernier prix, CUMP, FIFO) | Opérationnelle en production | `valuation.ts`, tests unitaires et d'intégration. Coût des fiches tous établissements confondus (K-022) | — | Consommation valorisée dans le résultat (K-019) | M |
| §7 Stock | Rotation des marchandises | Développée | `/stocks/rotation` (jours de couverture, fenêtre de 28 jours réglable) et rotation entre deux inventaires en quantité et en valeur (`/stocks/ecarts`, `turnover`, FIN-STOCK-007) | — | Rotation par famille et historique | S |
| §7 Stock | Connexion du stock aux achats, à Pennylane et à Cashpad | En attente d'accès API | Achats reliés en interne ; Pennylane simulé ; Cashpad absent | Cashpad, Pennylane | Ventes → stock, factures → entrées | L |
| §7 Fiches techniques | Ingrédients, sous-recettes, rendement | Opérationnelle en production | `recipes`, `recipe-graph.ts` (cycles, profondeur 5), tests et e2e | — | Conversions (poids d'une pièce, densité) | S |
| §7 Fiches techniques | Coût de revient recalculé après une hausse de tarif | Opérationnelle en production | `lastPrices`, `costRecipeGraph`, alertes prix, fiche et marge. Limite K-022 | — | Coût par établissement, impact annuel | M |
| §7 Fiches techniques | Pertes de préparation | Non développée | Quantité brute seulement | — | Taux de perte par ligne | S |
| §7 Fiches techniques | Prix de vente HT et TTC, marge, food cost, coefficient | Opérationnelle en production | `GraphCost`, Decimal, `/menus/[id]`, alerte marge, tests | — | Afficher en Figure dans la liste et les exports | S |
| §7 Fiches techniques | Déduction théorique à chaque vente Cashpad | En attente d'accès API | Aucune correspondance article ↔ fiche (K-023, K-025) | Compte Cashpad | Correspondance et déduction | XL |
| §7 Fiches techniques | Menu engineering | Développée | `/menus/engineering` (v0.84, FIN-MENU-001) : Kasavana et Smith par type de plat, règle des 70 %, marge unitaire moyenne pondérée, coût actuel des fiches (K-115), droits « recipes.view » + « sales.view » ; `menu-engineering.test.ts` | Ventes v2 associées aux fiches | Formules et menus composés (K-116), historique de la matrice | M |
| §8 Équipe | Planning (semaine, shifts à pourvoir, duplication, publication par e-mail) | Opérationnelle en production | `planning.ts` (`setWeekPublished`, `notifyWeek`), `planning.test.ts`, e2e | — | Proposer les shifts aux salariés disponibles ; push (K-081) | S |
| §8 Équipe | Pointeuse (PIN, QR tournant, hors ligne) | Opérationnelle en production | `clock.ts`, `/pointeuse/borne`, `clock.test.ts`, `clock-qr.test.ts`. Limites K-080 | — | Plusieurs shifts par jour | S |
| §8 Équipe | Disponibilités des salariés | En développement | Seulement l'absence ponctuelle « indisponibilite » | — | Disponibilités récurrentes contrôlées au planning | M |
| §8 Équipe | Coût horaire chargé, coût journalier, coût par service | En développement | `grossCost` brut sur `/planning` (K-038) ; coefficient de charges patronales versionné par établissement et masse salariale chargée totale dans Finance (v0.82) ; pas de ventilation par jour ni par service | Taux du cabinet de paie | Ventilation par jour et par service, ligne chargée sur `/planning` | M |
| §8 Équipe | Masse salariale prévisionnelle et réelle | Développée | `weekPerformance` planifié / réel (brut) ; depuis v0.82, Finance est alimentée depuis le planning publié, les shifts validés et la pointeuse (chargée, coefficient à valider par l'expert-comptable). Pas encore sur `/planning` ni dans la trésorerie (K-038, K-073) | Pennylane | Ligne « chargé » sur `/planning` | S |
| §8 Équipe | CA par heure travaillée | Opérationnelle en production | `productivity()`, `/planning` (« € / h »), `planning.test.ts` l.45-56, `real-hours.test.ts` | — | Ventilation midi / soir, historique | S |
| §8 Équipe | Productivité par salarié | En développement | Ventes par serveur depuis v0.83 (colonne `serveur` du format v2, détail sous « team.view », K-114) ; pas encore croisées avec les heures travaillées | Export de caisse par serveur converti en v2 | CA par heure travaillée | M |
| §8 Équipe | Connexion de l'Équipe à Cashpad, Pennylane, Finance et Administration | En attente d'accès API | Labor cost non relié au planning ; Pennylane simulé ; Cashpad absent | Pennylane, Cashpad | Relier d'abord planning → Finance en interne | L |
| §11 Rapports | Alimentation automatique depuis Cashpad, Pennylane et les modules | En attente d'accès API | Le rapport lit les modules internes ; Cashpad et Pennylane absents (`reports.ts` l.102) | Cashpad, Pennylane | Brancher ces sources après essai réel | L |
| §14 Mail | Factures reçues par e-mail jusqu'à Pennylane | Non développée | Ni lecture de boîte ni OCR (K-076) ; Pennylane en lecture seule | Gmail API, droit d'écriture Pennylane, OCR | Lecture OAuth, extraction validée, rapprochement | XL |
| §15.6 Sanitaire | Relevés de températures, cuissons, refroidissement, huiles | Opérationnelle en production | `/haccp/releves`, `temperatures`, `temperatures-produit`, `huiles`, tests `haccp*` | — | Sondes connectées plus tard | S |
| §15.6 Sanitaire | Fiches de réception, chaîne du froid, lots, étiquettes, DLC et DDM | Opérationnelle en production | `reception_controls`, `trace_labels`, `haccp-trace.test.ts`. DLC et DDM dans un même champ, pas de lecture automatique (K-063) | — | Distinguer DLC et DDM | S |
| §15.6 Sanitaire | Plans de nettoyage et de désinfection, historique | Opérationnelle en production | `/haccp/nettoyage`, `haccp-routines.test.ts` | — | Joindre les fiches techniques des produits | S |
| §15.6 Sanitaire | Non-conformités et actions correctives | Opérationnelle en production | Contraintes `*_action_ck`, filtre `?nc=1`, `haccp.test.ts` | — | Registre transverse avec clôture | S |
| §15.6 Sanitaire | Dossier HACCP en PDF pour la DDPP | Opérationnelle en production | `haccp/dossier/pdf/route.ts`, plafond de 366 jours, `haccp-dossier-route.test.ts`. Sans photos (K-063) | — | Intégrer au mode SOS | S |
| §15.6 Sanitaire | Matrice des allergènes, fiches, fournisseurs | En développement | Allergènes à travers les sous-recettes, colonne dans `/menus`. Pas de matrice plats × 14 allergènes | — | Matrice imprimable | S |
| §15.6 Sanitaire | Traçabilité produit → fournisseur, facture, lot, préparations | En développement | `trace_labels` en texte libre, `reception_controls` lié à la commande. Pas de lien facture ou fiche, pas de recherche par lot | — | Liens et page de recherche par lot | M |
| §15.6 Sanitaire | Alertes : température anormale, produit expiré, contrôle non fait | En développement | Alertes HACCP et automatisations. Pas d'alerte de DLC | — | Alerte « DLC dépassée ou du jour » | S |
| §18 Prévisions | Prévision de trésorerie (7/30/90/365 jours, seuil) | Opérationnelle en production | `treasury()`, Figures « forecast », `bank.test.ts` l.81. Relevés importés | Agrégateur DSP2 | Marge d'incertitude, encaissements issus de la prévision | S |
| §18 Prévisions | Prévision du résultat et du seuil de rentabilité | Non développée | Résultat sur le réalisé uniquement ; pas de seuil | — | Seuil de rentabilité en Decimal et projection | M |
| §20 Inscription | Parcours guidé pas à pas, informations manquantes | En développement | Liste « Bien démarrer » calculée sur les vraies données (`getting-started.ts`, v0.78) ; imports en masse et étapes connecteurs à compléter | Connecteurs | Page « Mise en route » qui lit l'état réel | L |
| §20 Inscription | Connexion de Cashpad (étape 6) | En attente d'accès API | Registry « unknown » ; CSV seulement (K-008) | Compte Cashpad | Garder le CSV comme étape de remplacement | L |
| §20 Inscription | Connexion de Pennylane (étape 7) | En attente d'accès API | Connecteur prêt, tests simulés (K-074) | Jeton réel | Premier essai, puis lecture quotidienne | S |
| §20 Inscription | Connexion des comptes bancaires (étape 8) | En attente d'accès API | Import CSV/OFX en production ; DSP2 non choisi (K-072) | Agrégateur | Relevé importé dans le parcours | L |
| §20 Inscription | Import en masse des salariés, de la carte et des fournisseurs (étapes 12 à 14) | Non développée | `src/lib/imports` = ventes et mercuriales seulement | — | Imports CSV/XLSX avec aperçu et dédoublonnage | M |
| §20 Inscription | Saisie des charges fixes (étape 15) | Opérationnelle en production | Charges récurrentes (mensuelle, trimestrielle, annuelle) proratisées, `finance/recurrence.ts`, `onboarding-rules.test.ts` (v0.80) | — | Modifier une charge récurrente (K-094) | S |
| §20 Inscription | Objectifs financiers (étape 18) | Opérationnelle en production | `monthly_budgets`, module « budget » operational, `budget.test.ts` | — | Objectifs annuels dans le parcours | S |
| §21 Tableau de bord | Indicateurs financiers affichés (CA, couverts, résultat, ratios, N-1, trésorerie, objectif) | Opérationnelle en production | `page.tsx` l.73-121, `dashboard.ts`, tests. CSV seulement, K-019 | Cashpad pour le temps réel | Consommation et planning dans le résultat | M |
| §21 Tableau de bord | Indicateurs opérationnels (réservations, avis, alertes) | Opérationnelle en production | Tuiles Alertes, Réservations, Avis ; `alerts.ts` (12 familles) | — | Une tuile par famille d'alertes | S |
| §21 Tableau de bord | Financiers manquants (jour, mois et année ensemble, marge brute, montants, meilleurs vendeurs) | Non développée | Une seule période ; ni marge brute ni plat ou serveur | Export Cashpad par ligne | Tuiles et montants dans `operating-result.ts` | M |
| §21 Tableau de bord | Activité (salariés présents, livraisons attendues, tâches) | Non développée | Données présentes dans les modules mais pas en tuiles | — | Ajouter dans `dashboardTiles` | S |
| §21 Tableau de bord | Chaque indicateur cliquable | En développement | Les tuiles sont des liens ; les `FigureCard` non | — | Lien vers la page de détail | S |
| §22 Architecture | Interconnexion commerciale (une vente met à jour serveur, stock, coût, commande, prévisions) | En développement | Le CA met à jour les ratios et le résultat (`platform.test.ts` l.131). Le reste manque (K-023, K-025, K-027) | Cashpad par ligne, WhatsApp | Ventes par plat → stock → commande | XL |
| §23 Design | Recherche universelle | En développement | `globalSearch` (9 types), `search.test.ts`. Ni factures ni ventes | — | Ajouter factures, tickets et un raccourci clavier | S |

### P2 — Administration et conformité

| Section | Fonctionnalité | Statut | Preuve / manque | Dépendance | Prochaine étape | Effort |
|---|---|---|---|---|---|---|
| P1 §1 Vision | Spécificités par type d'établissement (franchise, hôtel, fast-food) | Non développée | Aucune spécificité (redevances, chambres, vente à emporter) | — | Après confirmation du besoin par le porteur | M |
| P1 §1 Vision | Assistance sans remplacer les professionnels réglementés | Opérationnelle en production | Avertissements dans `operating-result.ts` l.127, `reports.ts` l.102, documents RH, alerte SMIC, `operating-result.test.ts` | Professionnel pour les contenus juridiques | Même mention sur les futurs contenus juridiques, avec test | S |
| P1 §2 Connect | Autres caisses (Lightspeed, Zelty, L'Addition, Tiller, Square, SumUp, Innovorder) | Non développée | Absentes du code et du registre | Partenariats éditeurs | Registre daté, puis mappages CSV | L |
| P1 §2 Connect | Autres finances (paie, facturation électronique PDP, paiement, expert-comptable, financement) | Non développée | Stripe seul au registre ; exports CSV et Excel en palliatif | Choix de prestataires | Prioriser la PDP et l'accès du comptable | XL |
| P1 §2 Connect | Livraison (Uber Eats, Deliveroo, Just Eat) | Non développée | Aucune occurrence ; pas de canal ni de commission | Partenariats | Import CSV des relevés de paiement | L |
| P1 §2 Connect | Réservation (TheFork, OpenTable, Zenchef, Digichef) | En attente d'accès API | Registry « unknown », secours « à créer » ; Zenchef absent (K-068) | Accords partenaires | Import CSV des réservations | L |
| P1 §2 Connect | Site internet (réservation en ligne, demandes de groupe) | Opérationnelle en production | `/reserver/[jeton]`, `online-booking.test.ts`, `online-groups.test.ts`. Pas de widget | — | Code d'intégration | S |
| §4 Pennylane | Accès sécurisé pour le comptable | Opérationnelle en production | Rôle « accountant » (`permissions.ts` l.131), tests. Rôle pas en lecture seule (`expenses.delete`, `bank.manage`, `team.sensitive`) ; 2FA facultative | — | Rôle en lecture seule stricte et 2FA par défaut | S |
| §7 Stock | DLC, DDM, lots, traçabilité | En développement | Dans HACCP (champ unique DLC / DDM) ; non relié au stock (K-023) | — | Lots dans le stock (FIFO) et alerte | L |
| §7 Fiches techniques | Allergènes | Opérationnelle en production | `recipes/allergens.ts`, `recipes-full.test.ts` l.18-20 (K-033) | — | Tableau d'affichage obligatoire | S |
| §7 Fiches techniques | Procédure et temps de préparation | En développement | `method`, `steps`, fiche de fabrication. Pas de temps | — | Temps de préparation et de cuisson | S |
| §8 Équipe | Contrats et avenants HCR avec signature électronique | En attente de validation réglementaire | Code testé (`templates.ts`, `signatures.ts`, `team.test.ts`, `hr-documents.test.ts`) ; modèles non relus (K-045, K-049, K-050) | Expert-comptable ou avocat | Faire valider et dater les modèles | S |
| §8 Équipe | Dossiers salariés et documents administratifs | Opérationnelle en production | `employees` (NIR et IBAN chiffrés), `employee_files` (K-048), registre (K-036), espace salarié. Non archivés (K-043) | — | Archivage, registre en PDF | S |
| §8 Équipe | Congés et absences | Opérationnelle en production | `absence_requests`, `/equipe/demandes`, `employee-space.test.ts`. Pas de soldes | — | Compteurs de congés payés | M |
| §8 Équipe | Retards et départs non pointés | Opérationnelle en production | `dayBoard()` (`clock.ts` l.413), `clock.test.ts` | — | Cumul mensuel en paie | S |
| §8 Équipe | Heures supplémentaires et complémentaires | En attente de validation réglementaire | `splitWeek()` HCR 10, 20 et 50 %, tests ; pas de contingent ni de repos compensateur (K-080, K-039) | Expert-comptable | Validation, puis contingent | M |
| §8 Équipe | Repos obligatoires et droit du travail lors des modifications | En attente de validation réglementaire | `checkEmployeeWeek()` (48 h, 11 h, repos). Mineurs, 12 semaines, cadres absents (K-037, K-039). Pas de validation des modifications publiées | Juriste social | Validation, cas manquants, trace des modifications | M |
| §8 Équipe | Préparation des variables de paie | Opérationnelle en production | `payrollMonth()`, `/pointeuse/paie`, `payroll.test.ts`, e2e. Ni primes ni acomptes | — | Primes, acomptes, retards | S |
| §8 Équipe | Export vers les logiciels de paie | En développement | CSV générique ; pas de format Silae ou Sage | Format du cabinet | Produire son format | M |
| §8 Équipe | Historique des modifications | Opérationnelle en production | `writeAudit` dans les services RH, chaîne des avenants, tests | — | Historique sur la fiche salarié | S |
| §9 Opérations | Check-lists d'ouverture et de fermeture | Opérationnelle en production | `CHECKLIST_PRESETS`, `haccp-routines.ts`, tests (v0.21, heure limite v0.42, K-062) | — | Photo et validation | S |
| §9 Opérations | Contrôles de salle, de cuisine, de terrasse | En développement | Check-lists génériques seulement, pas de zone | — | Préréglages et rattachement à une zone | S |
| §9 Opérations | Contrôles de caisse (fond, comptage, écarts) | Non développée | Aucune table | Cashpad pour le rapprochement | Comptage manuel audité | M |
| §9 Opérations | Réception des livraisons (température, DLC, réserves) | Opérationnelle en production | `createReceptionControl`, `haccp.test.ts`, e2e l.755-767 | — | Lier à la commande et à la facture | M |
| §9 Opérations | Suivi des températures | Opérationnelle en production | `haccp.ts`, règles de l'arrêté du 21/12/2009, tests et e2e. Seuils non relus (K-060) | Professionnel HACCP, sondes | Validation des seuils | S |
| §9 Opérations | Traçabilité et dossier HACCP en PDF | Opérationnelle en production | `haccp-trace.ts`, `haccp-dossier.ts`, tests (K-063) | — | Lecture automatique des lots et des DLC | M |
| §9 Opérations | Plans de nettoyage | Opérationnelle en production | `cleaning_tasks` (`schema.ts` l.1108), tests (v0.21, v0.52) | — | Photo facultative | S |
| §9 Opérations | Contrôles des DLC (stock, entamés, préparations) | En développement | DLC à la réception et en traçabilité ; ni par lot ni alerte (K-023) | — | DLC des lots et liste « à écouler » | M |
| §9 Opérations | Incidents (pannes, non-conformités, clients, sécurité) | En développement | Pannes (`maintenance.ts`) et non-conformités HACCP ; pas d'incidents généraux | — | Registre d'incidents typés | M |
| §9 Opérations | Maintenance des équipements | Opérationnelle en production | `equipmentRegister`, `maintenanceCost`, `tasks-maintenance.test.ts`, `ops-rules.test.ts` (K-065) | — | Contrats de maintenance | M |
| §9 Opérations | Suivi de la casse et des pertes | Opérationnelle en production | `LOSS_REASONS`, `/stocks/pertes`, `products.test.ts`. Matériel hors stock non suivi | — | Casse de vaisselle | S |
| §9 Opérations | Tâches récurrentes (assignation, heure limite, retards, historique) | Opérationnelle en production | `task_definitions` (`schema.ts` l.1261), `tasks.ts`, tests | — | Assignation à un rôle | S |
| §9 Opérations | Paramétrage avancé des tâches (priorité, preuve, photo, validation, tous les N jours) | En développement | Commentaire seulement ; 4 fréquences (`task_definitions_freq_ck`) | — | Colonnes et migration | M |
| §9 Opérations | Photos justificatives | En développement | Traçabilité, pannes et avoirs ; absentes des tâches et des check-lists | — | Composant de capture commun | S |
| §9 Opérations | Alertes de non-conformité et de retard | Opérationnelle en production | `alerts.ts` (haccp, tache, maintenance), automatisations (K-064). `alerts.test.ts` ne couvre pas ces familles | WhatsApp ou SMS | Test d'intégration dédié | S |
| §9 Opérations | Rapports des responsables (fin de service) | Non développée | Rien | — | Rapport de fin de service signé | M |
| §9 Opérations | Gestion des prestataires | En développement | Champ texte « Prestataire » seulement | — | Fiche prestataire | M |
| §9 Opérations | Contrôles qualité (dressage, grammage) | Non développée | Rien | — | Contrôle par plat | M |
| §9 Opérations | Passations et cahier de consignes | Non développée | Rien de structuré | — | Cahier par établissement | M |
| §14 Mail | Classement automatique des documents depuis les e-mails | Non développée | Dépôt manuel seulement (K-076) | Lecture des e-mails, OCR | Proposer le type et l'échéance | L |
| 15 Introduction | Conformité adaptée au type d'activité | En développement | `establishments.kind` à 5 valeurs ; pas de fast-food, snack, dark kitchen ni franchise | — | Compléter la liste, clé du référentiel | S |
| 15.1 | Tableau de bord de conformité centralisé | En développement | `/documents` (10 catégories, `dueState`) et `/alertes` ; pas de référentiel d'obligations ni de page `/conformite` | Référentiel validé | Référentiel et page `/conformite` | L |
| 15.1 | Score de préparation sur 100 et code couleur | Non développée | `dueState` ne connaît que expired, soon, ok et none | Référentiel | Statuts par obligation et score en Figure | M |
| 15.1 | Sanctions avec références juridiques | Non développée | Aucune | Validation juridique | Base sourcée et datée | M |
| 15.2 SOS | Bouton « un contrôleur est dans mon établissement » et choix de l'organisme | Non développée | Aucune route ni module | — | Déclarer le module, puis la page | M |
| 15.2 SOS | Fiche par organisme | Non développée | Rien | Validation juridique | Fiches sourcées | L |
| 15.2 SOS | Dossier PDF ou ZIP avec sommaire | En développement | Dossier HACCP et registre seulement ; pas de ZIP | Fiches des organismes | Dossier à plusieurs rubriques et ZIP | L |
| 15.2 SOS | Consultation sécurisée pour le contrôleur | Non développée | Pas de lien temporaire | — | Lien en lecture seule journalisé | M |
| 15.3 URSSAF | Registre du personnel, contrats, avenants, types de contrats | Opérationnelle en production | `/equipe/registre`, `team.test.ts` l.90-109, `hr.ts`. Apprentissage et stage enregistrés mais non générés | — | Ranger dans le dossier URSSAF | S |
| 15.3 URSSAF | DPAE | Non développée | Aucun champ | — | Date, numéro et alerte | S |
| 15.3 URSSAF | Bulletins, DSN, cotisations, attestations, exonérations | En développement | Fichiers « bulletin » côté salarié ; rien pour la DSN | Cabinet de paie | Catégories dédiées, import par lot | M |
| 15.3 URSSAF | Plannings, pointages, heures réelles, heures sup | Opérationnelle en production | v0.14, v0.15, v0.34, v0.65 ; tests planning, clock et payroll | — | Exports figés dans le dossier | S |
| 15.3 URSSAF | Repos compensateurs, justificatifs d'absence | En développement | « recuperation » non calculée ; pas de pièce jointe | Cabinet de paie | Contingent et justificatifs | M |
| 15.3 URSSAF | Autorisations de travail, alerte à 30 jours | En développement | `workPermitExpiry` (`schema.ts` l.676-678) sans alerte | — | Alerte dans `alerts.ts` | S |
| 15.3 URSSAF | Avantages en nature, repas, frais, primes, pourboires | En développement | Repas seulement | Cabinet de paie | Éléments variables dans l'export | M |
| 15.3 URSSAF | Attestations de vigilance des prestataires | Non développée | Rien | Seuil à valider | Pièce semestrielle et alerte | S |
| 15.3 URSSAF | Contrôles croisés salariés, contrats, plannings, bulletins, écritures | En développement | Écart pointage / planning, SMIC, champs de contrat ; ni DPAE ni bulletins | Pennylane | Contrôles DPAE et heures / paie | L |
| 15.3 URSSAF | Ne jamais fabriquer de déclaration, garder la trace des corrections | Opérationnelle en production | Correction avec motif (`clock.test.ts` l.102), audit, HACCP annulé et jamais modifié | — | Même règle pour la DPAE et la DSN | S |
| 15.4 Inspection | Convention collective applicable | En développement | HCR IDCC 1979 en dur ; pas l'IDCC 1501 | Validation | Convention par établissement | M |
| 15.4 Inspection | Vérification des plannings (nuit, mineurs, 12 semaines, pauses) | En développement | `checkEmployeeWeek` partiel ; nuit et mineurs absents | Juriste social | Règles mineurs et nuit | M |
| 15.4 Inspection | DUERP et prévention | Non développée | Aucune occurrence | — | DUERP versionné | L |
| 15.4 Inspection | Médecine du travail (attestations, sans dossier médical) | En développement | `medicalVisitDate` sans alerte ; catégorie « sante » à risque | — | Échéance, alerte, limiter « sante » | S |
| 15.4 Inspection | Règlement intérieur, CSE, harcèlement, égalité | Non développée | Stockage générique seulement | Juriste (seuils) | Référentiel avec seuils d'effectif | M |
| 15.4 Inspection | Registres de sécurité, accidents, formations, EPI | Non développée | Aucune table | — | Registre des accidents et des formations | M |
| 15.4 Inspection | Mutuelle, prévoyance, dispenses | En développement | Champ employeur seulement | — | Adhésion ou dispense par salarié | S |
| 15.5 Fiscal | Kbis, statuts, SIREN, SIRET, TVA intracommunautaire | Opérationnelle en production | `companies.siren` (`platform.test.ts`), `vatNumber`, SIRET, catégorie « juridique » | — | Pièces obligatoires, Kbis de moins de 3 mois | S |
| 15.5 Fiscal | Bilans, liasses, déclarations, FEC, grand livre, balance | En attente d'accès API | Pennylane : 3 listes seulement, non confirmées (K-074) | Jeton Pennylane | Vérifier les endpoints comptables | L |
| 15.5 Fiscal | Factures, avoirs, bons de commande, bons de livraison, notes de frais | En développement | Achats et devis testés ; pas de notes de frais | Pennylane | Notes de frais | M |
| 15.5 Fiscal | Relevés bancaires, remises d'espèces et de cartes | En développement | Banque en v0.27 ; pas de registre des remises | Clôtures Cashpad | Registre des remises | M |
| 15.5 Fiscal | Inventaires | Opérationnelle en production | CUMP et FIFO, tests `stock` et `valuation` | — | Inventaire de clôture dans le dossier | S |
| 15.5 Fiscal | Immobilisations, financements, crédit-bail | Non développée | Simulations seulement | Pennylane | Registre | M |
| 15.5 Fiscal | Dividendes, comptes courants, flux entre sociétés liées | Non développée | `company_holdings` sans flux | Expert-comptable | Conventions entre sociétés | M |
| 15.5 Fiscal | Contrôle du logiciel de caisse (tickets, Z, archives fiscales) | En attente d'accès API | Pas de compte ; CSV seulement ; aucun rapport Z | Compte Cashpad, Chift | Export réel, lecture seule | XL |
| 15.5 Fiscal | Justificatifs du logiciel de caisse (attestation, certificat) | En attente de validation réglementaire | Aucun code | Expert-comptable, Cashpad | Valider la liste, contrôle de présence | S |
| 15.5 Fiscal | Rapprochement Cashpad, Pennylane et banques | En attente d'accès API | Banque ↔ factures seulement | Pennylane, Cashpad | Rapprocher clôtures, remises et écritures | L |
| 15.5 à 15.7 | Liaison des dossiers aux modules | En développement | Seul le dossier HACCP assemble des données | Pennylane, Cashpad | Modèle « dossier de contrôle » | L |
| 15.6 Sanitaire | PMS, procédures, agrément, formation hygiène | En développement | Catégorie « hygiene » générique | Validation | Référentiel et formation par salarié | M |
| 15.6 Sanitaire | Dératisation, FDS, analyses, rapports de contrôles | En développement | Stockage générique | — | Sous-types et liens au nettoyage | S |
| 15.6 / 15.7 | Origine des viandes | Non développée | Aucun champ (la colonne « Origine » concerne les allergènes) | Décret origine des viandes | Pays d'origine des produits carnés | M |
| 15.6 Sanitaire | Retrait et rappel de produits | Non développée | Rien | Traçabilité | Procédure par lots | M |
| 15.6 Sanitaire | Hottes, extraction, chambres froides, déchets | En développement | Maintenance préventive ; déchets absents | — | Périodicités et contrats de déchets | S |
| 15.7 DGCCRF | Carte, menus, tarifs TTC, historique des prix | En développement | `sellingPriceTtc` ; pas de carte ni d'historique des prix de vente | — | Historique et génération de la carte | M |
| 15.7 DGCCRF | Affichage des prix, eau gratuite, fait maison, moyens de paiement | Non développée | Aucune occurrence | Validation DGCCRF | Règles validées, puis génération | M |
| 15.7 DGCCRF | Allergènes pour le client | En développement | Calculés, pas de sortie client | — | Matrice consultable par les clients | S |
| 15.7 DGCCRF | Promotions, CGV, labels, médiateur, conditions de réservation | Non développée | Rien | Validation juridique | Pièces et modèles | M |
| 15.7 DGCCRF | Écarts entre prix affichés et prix de caisse | En attente d'accès API | Pas d'articles Cashpad | Cashpad | Comparer avec la carte | M |
| 15.8 Licences | Licences, autorisations, terrasse, SACEM | En développement | Catégorie « licence » (rappel à 60 jours), tests ; pas de sous-types | Validation | Sous-types obligatoires selon l'activité | M |
| 15.8 Licences | Calendrier des renouvellements | En développement | Alertes ; pas de vue calendrier | — | Vue calendrier | S |
| 15.8 Licences | Règles locales (Paris) | Non développée | Aucune | Sources municipales | Base de règles par commune | L |
| 15.9 ERP | Registre de sécurité ERP, accessibilité, catégorie, capacité | Non développée | Aucun champ ERP | Validation | Caractéristiques ERP et registre | M |
| 15.9 ERP | Vérifications périodiques (extincteurs, électricité, gaz, alarmes) | En développement | Catégorie « controle » et maintenance ; pas de périodicités préremplies | Professionnel | Préremplir par catégorie ERP | M |
| 15.9 ERP | Fiche équipement | Opérationnelle en production | Table `equipment`, `tasks-maintenance.test.ts` l.80-82 | — | Types d'équipements de sécurité | S |
| 15.9 ERP | Formations incendie, exercices d'évacuation | Non développée | Aucune table | — | Enregistrer avec échéance | S |
| 15.9 ERP | Attestations d'accessibilité, mises en conformité | En développement | Dépôt générique ; interventions | — | Types au référentiel ERP | S |
| 15.10 Affichages | Catalogue des affichages pour les salariés | Non développée | Aucune occurrence | Validation juridique | Catalogue versionné et prérempli | L |
| 15.10 Affichages | Catalogue des affichages pour les clients | Non développée | Aucune affiche générée | Validation réglementaire | Affiches depuis les données | L |
| 15.10 Affichages | Générateur d'affiches (A4 et A3, verrouillage, photo, validation, téléchargement groupé) | Non développée | `pdf.ts` en A4 seulement | Catalogues | A3, table des affiches installées, ZIP | M |
| 15.11 Environnement | Déchets, biodéchets, huiles usagées, bac à graisse, rejets, acoustique | En développement | Documents génériques ; `/haccp/huiles` concerne la qualité de l'huile | — | Catégorie « Environnement » et bordereaux | M |
| 15.11 Environnement | Emballages, vaisselle réemployable, gaspillage (AGEC) | Non développée | Rien | Validation AGEC, profil | Indicateurs depuis achats et pertes | L |
| 15.12 Juridique | Coffre juridique et assurances | Opérationnelle en production | `business-docs.ts` (v0.30), `business-docs.test.ts` (4 cas). Catégories génériques | — | Sous-types précis | S |
| 15.12 Juridique | Sinistres, contentieux, mises en demeure, préavis, pactes, bénéficiaires | En développement | Aucune occurrence ; une seule échéance par document | — | Objet « dossier » et date de préavis | M |
| 15.13 RGPD | Consentements, anonymisation, désabonnement | Opérationnelle en production | `customers.ts`, `/api/desabonnement`, tests `live-customers` et `marketing` | — | Anonymisation des salariés partis | S |
| 15.13 RGPD | Demandes d'accès et export individuel | En développement | Export global seulement | — | Export par personne et registre des demandes | S |
| 15.13 RGPD | Registre des traitements, politique, mentions, sous-traitants, violations | Non développée | Aucune page ni registre ; `/reserver` sans mention dédiée | DPO ou juriste | Registres et mentions validées | M |
| 15.13 RGPD | Accès aux données sensibles (salariales, bancaires, juridiques, fiscales) | En développement | `team.sensitive`, `bank.*`, 2FA ; `documents.view` accordé à tous ; téléchargements non journalisés ; pas de RLS (K-003) | — | Permissions par sensibilité, journal des consultations | M |
| 15.14 Coffre | Espace centralisé (formats, scan, versions, téléchargement groupé) | En développement | PDF et images seulement (4,5 Mo), un fichier par document ; Word et Excel refusés ; pas de ZIP | — | DOCX, XLSX, multipage, ZIP | M |
| 15.14 Coffre | Archivage, sauvegardes, partage temporaire | En développement | Archivage sans suppression ; sauvegardes sur le même VPS (K-012, K-018) ; pas de lien de partage | Object Storage | Sauvegarde externe, liens limités dans le temps | M |
| 15.15 Calendrier | Échéances documentaires centralisées sans date inventée | Opérationnelle en production | `dueState(null)` renvoie « Sans échéance », `business-docs.test.ts`, automatisations | — | Vue calendrier | S |
| 15.15 Calendrier | Préavis contractuels | En développement | `reminderDays` seulement | — | Durée de préavis et date limite | S |
| 15.15 Calendrier | Échéances des salariés (titres de travail, visites, formations) | En développement | Champs présents sans alerte | Périodicité validée | Alertes dans `alerts.ts` | S |
| 15.15 Calendrier | Échéances fiscales, URSSAF, TVA | Non développée | Ni régime ni périodicité modélisés | Expert-comptable | Profil fiscal et règles sourcées | M |
| 15.17 Veille | Traitement d'une nouvelle règle et référentiel d'obligations | Non développée | Aucune table d'obligations | Validation de chaque obligation | `regulatory_obligations` | L |
| 15.18 Audit | Simulation de contrôle et rapport | Non développée | Rien (le dossier HACCP seul) | Obligations, profil | Rapport « non vérifiable » par défaut | L |
| 15.18 Audit | Historique des contrôles réels | Non développée | Pas d'objet « contrôle » | — | Registre des contrôles | M |
| 15.19 Personnalisation | Profil réglementaire de l'établissement | En développement | APE, ville, type, forme juridique, HCR présents ; licence, ERP, musique, caméras, régime fiscal absents | — | Questionnaire prérempli | M |
| 15.19 Personnalisation | Moteur d'applicabilité | Non développée | Catégories identiques pour tous | Profil, validation | Fonctions pures testées | L |
| 15.20 Conservation | Durées légales de conservation | Non développée | Aucune | Validation | Durées sourcées, purge bloquée | M |
| 15.20 Conservation | Originaux, versions, traces | En développement | `renewDocument` versionne ; `updateDocument` écrase le fichier (audit partiel l.84) | — | Table de versions, audit complet | S |
| 15.20 Conservation | Gel des pièces en cas de contrôle ou de contentieux | En développement | Pas de suppression, mais pas de gel | Registre des contrôles | Gel des modifications | S |
| 15.20 Conservation | Ne jamais antidater ni falsifier ; vérifier chaque obligation | En attente de validation réglementaire | Horodatage serveur, audit ; `issuedOn` libre sans contrôle | Professionnel | Circuit de validation, contrôle des dates | M |
| §19 Groupe | Hiérarchie groupe, holding, société, établissement | Opérationnelle en production | `company_holdings`, `structure.ts`, `platform.test.ts` l.24-38 | — | Organigramme | S |
| §19 Groupe | Du restaurant indépendant au groupe de 100 établissements et plus | Développée | Modèle à N établissements ; aucun test de charge | — | Jeu `is_demo` de plus de 100 établissements et mesures | M |
| §19 Groupe | Départements et équipes | En développement | `team` en texte libre | — | Entités dédiées | M |
| §19 Groupe | Consolidation (CA, rentabilité, masse salariale, achats) | Développée | `resolveEstablishmentScope("all")` ; tests sur un seul établissement (sauf budget) | — | Tests de consolidation sur 2 établissements ou plus | M |
| §19 Groupe | Trésorerie consolidée | En développement | Solde additionné ; prévision établissement par établissement (`reports.ts` l.58) | — | Consolider la prévision | M |
| §19 Groupe | Comparaison et classement des établissements | En développement | Tableau budget côte à côte seulement | — | Page de comparaison | M |
| §19 Groupe | Objectifs par établissement | Opérationnelle en production | Module budget, `budget.test.ts` (5 cas) | — | Objectifs société et groupe | S |
| §19 Groupe | Négociation fournisseurs groupée, mutualisation | Non développée | Rien (Negotiator « à venir ») | — | Volumes consolidés par fournisseur | L |
| §19 Groupe | Conformité et réputation à l'échelle du groupe | En développement | Alertes et avis en mode « tous » ; pas de tableau par établissement (K-085) | Google Business Profile | Tableau groupe | M |
| §19 Groupe | Élimination des opérations internes au groupe | Non développée | Aucune notion d'opération intra-groupe | Expert-comptable | Marquer les flux internes | L |
| §19 Groupe | Droits personnalisables par utilisateur | En développement | Rôles fixes, restriction par établissement ; pas de surcharge | — | Surcharges auditées | M |
| §20 Inscription | Activité et convention collective (étapes 4 et 5) | En développement | APE au format NN.NNL et IDCC par établissement (v0.80, `structure/identifiers.ts`) ; contrats toujours sur la convention HCR (K-093) | Expert-comptable | Reprendre l'IDCC dans les documents RH | S |
| §20 Inscription | Documents administratifs (étape 16) | Opérationnelle en production | `business-docs.ts`, tests (K-076) | — | Dépôt de plusieurs fichiers | S |
| §20 Inscription | Obligations réglementaires de l'établissement (étape 17) | En attente de validation réglementaire | Aucun référentiel | Validation juridique | Référentiel daté et validé | XL |
| §21 Tableau de bord | Indicateurs administratifs (score, manquants, échéances) | Non développée | Seules les échéances saisies remontent | Référentiel validé | Score et liste des manquants | L |
| §21 Tableau de bord | Tableaux de bord par fonction | Non développée | Tuiles seulement masquées selon les droits | Widgets | Tuiles par fonction, rôles manquants | M |
| §21 Tableau de bord | Tableau de bord entièrement personnalisable | Non développée | Disposition fixe | — | Préférences et catalogue de widgets | L |
| §22 Architecture | Interconnexion administrative (facture Gmail jusqu'au score et au rapport) | Non développée | K-082, K-021, K-076, K-074 | OAuth Gmail, Pennylane, OCR | Extraction et rangement validés | XL |
| §24 Sécurité | Partage documentaire temporaire | Non développée | Modèle réutilisable : liens des devis (`quotes.ts` l.218-250) | — | Liens révocables et journalisés | M |
| §24 Sécurité | Données personnelles et durées de conservation | En attente de validation réglementaire | Ni purge ni politique (SECURITY.md §3) | Validation juridique | Tableau des durées, puis automatisation | M |
| §24 Sécurité | Intégrité des documents administratifs, fiscaux et sociaux | En développement | SHA-256, triggers d'immutabilité, signature simple (K-052) ; documents RH non scellés (K-043) | Horodatage qualifié (optionnel) | Archivage scellé des documents RH signés | M |

### P3 — Automatisations

| Section | Fonctionnalité | Statut | Preuve / manque | Dépendance | Prochaine étape | Effort |
|---|---|---|---|---|---|---|
| P1 §1 Vision | Automatisation des tâches des métiers | En développement | Notifications seulement (`automations.ts`, `scheduler.ts`), rapports, rappels, réapprovisionnement | Achats, Marketing, IA | Premières actions validées par un humain | XL |
| P1 §2 Connect | Messagerie (WhatsApp Business, Gmail, Outlook) | En développement | Gmail SMTP vérifié le 28/11/2026 (envoi seulement) ; WhatsApp sans code ; Outlook absent | Meta, Microsoft 365 | Outlook au registre, préparer WhatsApp | M |
| §4 Pennylane | Prélèvements inhabituels, dépenses anormales, abonnements inutilisés, risques de trésorerie | En développement | Seuil de trésorerie, factures en retard ; pas de détection | — | Opérations récurrentes et écarts | M |
| §6 Achats | Commandes récurrentes | En développement | `reorderOrder` (`reorder.test.ts`) ; pas de modèles planifiés | — | Modèles avec fréquence | M |
| §6 Achats | Commandes automatiques selon les stocks | En développement | `orderCatalog` recommande ; pas de brouillon automatique (K-025) | Stock théorique | Brouillons sous le seuil | M |
| §6 Achats | Demandes de devis fournisseurs | Non développée | `quotes.ts` concerne les clients | — | Demande de prix à plusieurs fournisseurs | M |
| §6 Achats | Mutualisation des commandes entre établissements | Non développée | Commande liée à un seul établissement | — | Commande de groupe ventilée | L |
| §7 Fiches techniques | Photo du plat | Non développée | Aucune colonne | — | Photo par fiche | S |
| §8 Équipe | Badge RFID | Non développée | Aucune occurrence (K-080) | Achat de lecteurs | Identifiant de badge | M |
| §8 Équipe | Alerte de masse salariale par rapport au CA et à l'objectif | Développée | v0.82 : alerte `masse_salariale` (FIN-PAYROLL-004), seuil `labor_alert_pct` paramétré sinon objectif `laborCostPct` du budget, sinon aucune alerte ; dans /alertes, le tableau de bord et les automatisations | — | Notification e-mail via les automatisations | S |
| §8 Équipe | Recrutement | Non développée | Rien | — | Suivi des candidatures | M |
| §8 Équipe | Intégration des nouveaux salariés | Non développée | Éléments isolés | — | Check-list par poste | M |
| §8 Équipe | Formations | Non développée | Rien | — | Registre avec échéances | M |
| §8 Équipe | Évaluations | Non développée | Rien | — | Entretiens annuels et professionnels | M |
| §8 Équipe | Compétences | Non développée | Rien | — | Compétences par salarié | S |
| §11 Rapports | Moteur de rapports programmés | En développement | `report_schedules` hebdomadaire ou mensuel (l.1794-1809), `reports.test.ts` ; ni nom, ni heure, ni jour, ni canal (K-077) | — | Étendre la table et le planificateur | M |
| §11 Rapports | Envoi WhatsApp Business (individuel et groupes) | En attente d'accès API | Aucun code ; registre l.52 non daté | Meta, coût | Lire la documentation, dater, déclarer le module | L |
| §11 Rapports | Flashs intrajournaliers (12 h, 16 h, 21 h, clôture) | Non développée | Pas d'heure (K-010) ; Cashpad absent | Cashpad | Heure de vente et flash à heure fixe | L |
| §11 Rapports | Rapport journalier de fermeture complet | En développement | `managementReport` par période ; nombreux blocs manquants | Cashpad, Google, Meta | Modèle « rapport journalier » | L |
| §11 Rapports | Personnalisation (indicateurs, ordre, emojis, aperçu) | Non développée | Rien dans `report_schedules` | — | Catalogue d'indicateurs et éditeur | L |
| §11 Rapports | Comparaisons (objectif, veille, N-1) | En développement | Période précédente et N-1 (v0.54) ; ni budget ni J-1 | — | Colonne objectif et J-1 | S |
| §11 Rapports | Conditions de déclenchement | Non développée | Date fixe seulement (K-084) | — | Seuil ou événement comme déclencheur | M |
| §11 Rapports | Rapports par public et confidentialité | En développement | Sections selon les droits du créateur (v0.76) ; pas selon le destinataire | — | Rôle destinataire | M |
| §11 Rapports | Alternatives (e-mail, notifications ALTAIR) | En développement | E-mail Gmail sans PDF joint (K-077) ; pas de notification | — | PDF joint et cloche | S |
| §12 Challenges | Ventes attribuées à chaque serveur | En développement | Colonne `serveur` du format v2 (v0.83), répartition `byServer` sur la page Résultat ; pas de module Challenges | Export de caisse converti en v2 | Déclarer le module, classement | M |
| §12 Challenges | Classement, meilleur vendeur | Non développée | Rien | Ventes par serveur | Service de classement | M |
| §12 Challenges | Objectifs individuels et collectifs | Non développée | Budgets par établissement seulement | Ventes par serveur | Table d'objectifs | M |
| §12 Challenges | Challenges par famille et challenges personnalisés | Non développée | Pas de familles | Cashpad détaillé | Table `challenges` | L |
| §12 Challenges | Récompenses et traitement social | En attente de validation réglementaire | Aucun code | Expert-comptable | Valider, puis variable de paie | M |
| §12 Challenges | Historique et records | Non développée | Rien | Ventes par serveur | Conserver les résultats | M |
| §12 Challenges | Notifications des challenges | Non développée | Aucun déclencheur | Module challenges | Déclencheurs | S |
| §12 Challenges | Heures travaillées dans les classements | Non développée | Pointages disponibles mais inutilisés | Ventes par serveur | CA par heure travaillée | S |
| §13 Réservations | Réservation en ligne (page publique) | Opérationnelle en production | `/reserver/[jeton]`, `online-booking.test.ts`, e2e. Résumé du registre obsolète | — | Mettre à jour le résumé | S |
| §13 Réservations | Widget intégrable | En développement | `X-Frame-Options: DENY`, `frame-ancestors 'none'` | — | Autoriser sur `/reserver/*` | S |
| §13 Réservations | Plan de salle et tables | Opérationnelle en production | `floor-plan.ts`, contrainte d'exclusion, tests | — | Option de refus (K-069) | S |
| §13 Réservations | Capacités, services, créneaux | Opérationnelle en production | `reservation_services`, verrou v0.76, tests | — | Capacité calculée sur les tables | S |
| §13 Réservations | Liste d'attente | Non développée | « en_attente » = à confirmer | — | Liste d'attente par service | M |
| §13 Réservations | Confirmations et rappels | Opérationnelle en production | E-mails v0.25, rappel v0.44, tests ; pas de SMS (K-068) | Prestataire SMS | SMS | S |
| §13 Réservations | No-shows | En développement | Statut et compteur ; ni alerte ni empreinte | — | Alerte à la réservation | S |
| §13 Réservations | Empreintes bancaires et acomptes | En attente d'accès API | Stripe non choisi (K-068, K-075) | Prestataire de paiement | Choix du porteur | L |
| §13 Réservations | Groupes, privatisations, devis | Opérationnelle en production | `/reserver/[jeton]/groupe`, `commercial.ts`, `quotes.ts`, tests | — | Acompte en ligne | S |
| §13 Réservations | Fichier client, visites, préférences, anniversaires | Opérationnelle en production | `customers.ts`, `live-customers.test.ts`, `customer-tags.test.ts` | — | Rappel des anniversaires | S |
| §13 Réservations | Taux de remplissage, rotations | En développement | Places restantes ; pas de taux | — | Figure « taux de remplissage » | S |
| §13 Réservations | Google, TheFork, OpenTable | En attente d'accès API | Provenance saisie à la main ; registre « unknown » | Accès partenaires | Reserve with Google ; import | L |
| §13 Réservations | Liens avec plannings, prévisions, stocks, achats | Non développée | Aucune référence | — | Exposer les couverts réservés | M |
| §14 Mail | Envoi depuis Gmail (file, renvois, historique) | Opérationnelle en production | `mail.ts`, `email_outbox`, vérifié le 28/11/2026 (K-051), tests | — | OAuth Google | S |
| §14 Mail | Plusieurs comptes Gmail et Outlook | En développement | Une boîte par organisation ; module « gmail » not_started | OAuth Google, Microsoft | Connexions multiples | L |
| §14 Mail | Boîte de réception centralisée | Non développée | Envoi seulement (K-082) | Gmail API en lecture | Lecture OAuth | XL |
| §14 Mail | Envois programmés | En développement | Pas de `send_at` | — | Champ « envoyer le » | S |
| §14 Mail | Réponses automatiques | Non développée | Accusés de réception seulement | Lecture des e-mails | Règles validées | M |
| §14 Mail | Modèles et signatures d'e-mail | En développement | Textes fixes (`mail/messages.ts`) | — | Modèles modifiables | S |
| §14 Mail | E-mails métier (devis, groupes, relances clients) | En développement | Devis et accusés ; pas de relance client par e-mail | Lecture des e-mails | Relance depuis Commercial | M |
| §14 Mail | Relances fournisseurs et négociations | En développement | `mailto` prérempli seulement | — | Envoi par la boîte connectée | M |
| 15.14 Coffre | Recherche dans les documents | En développement | Intitulé, organisme et référence seulement ; non testé | OCR | Plein texte PostgreSQL | M |
| 15.14 Coffre | Signature électronique avec prestataire et horodatage | En développement | Signature simple RH (v0.19) ; aucun prestataire | Prestataire payant | Étendre, ou choisir un prestataire | L |
| 15.14 Coffre | Récupération des documents depuis Gmail et Pennylane | En attente d'accès API | Gmail en envoi seulement ; Pennylane jamais appelé (K-074) | OAuth Gmail, Pennylane, OCR | Brouillons de document validés | XL |
| 15.15 Calendrier | Rappels à 90, 60, 30, 15, 7 et 1 jours et le jour même | En développement | Un seul `reminderDays` ; pas de WhatsApp | Meta | Liste de paliers | M |
| 15.18 Audit | Audits hebdomadaires, mensuels, trimestriels | Non développée | Pas de fréquence trimestrielle | Simulation de contrôle | Réutiliser les rapports programmés | S |
| §17 Automation | Moteur SI/ALORS (cloche et e-mail, 7 h à 22 h) | Opérationnelle en production | `automations/rules.ts` (16 déclencheurs depuis v0.85), `automations.test.ts`, `automation-rules.test.ts` | — | Actions autres que « prévenir » | M |
| §17 Automation | Stock minimum, HACCP, document expiré, entretien en retard | Opérationnelle en production | Déclencheurs dédiés, tests `automations` et `alerts` | — | Ciblage par rôle | S |
| §17 Automation | Facture fournisseur en hausse de plus de 5 % | Développée | v0.85 : seuil paramétrable, plus de 5 % sur 90 jours par défaut (ADR-090), déclencheur « prix » ; nouveau déclencheur « réception » (écart de réception). `alerts.test.ts` | — | Déployer v0.85 | S |
| §17 Automation | Avis Google 1 étoile → responsable | En attente d'accès API | Alerte seulement après 2 jours sans réponse (K-085) | Google Business Profile | Événement immédiat | M |
| §17 Automation | Actions automatiques (commande, intervention, réclamation) | Non développée | « ne modifie aucune donnée » (`rules.ts`) | — | Action « préparer un brouillon » | L |
| §17 Automation | Déclencheurs financiers (masse salariale, CA, trésorerie) | Non développée | Aucun dans `TRIGGERS` | — | Trois situations et déclencheurs | M |
| §17 Automation | Salarié qui n'a pas pointé | En développement | Retards calculés, pas de déclencheur | — | Ajouter le déclencheur | S |
| §17 Automation | Déclencheurs d'intégration (clôture Cashpad, facture Gmail, publication) | En attente d'accès API | Aucun (K-082) | Cashpad, Gmail, Meta | Rapport journalier indépendant de Cashpad | L |
| §17 Automation | Changement de réglementation → tâche | En attente de validation réglementaire | Pas de veille | Professionnel | Veille validée, puis tâche | L |
| §17 Automation | Éditeur visuel de base (aperçu, pause, historique, arrêt d'urgence) | Opérationnelle en production | `/automatisations`, `previewRule`, `setPaused`, tests | — | Éditeur avancé | S |
| §17 Automation | Éditeur avancé (conditions, actions, délais, validations) | Non développée | Un seul déclencheur par règle | — | Scénarios et journal d'exécution | XL |
| §20 Inscription | Connexion de Gmail (étape 10) | En développement | Envoi vérifié ; pas de lecture (K-082) | OAuth Google | OAuth et lecture | L |
| §20 Inscription | Configuration de WhatsApp (étape 11) | En attente d'accès API | Registre « documented_unverified », aucun code | Meta, coût | Compte et modèles approuvés | L |
| §20 Inscription | Rapports automatiques (étape 19) | Opérationnelle en production | `report_schedules`, `reports.test.ts` (K-077) | — | Étape du parcours, test de bout en bout | S |

### P4 — Marketing

| Section | Fonctionnalité | Statut | Preuve / manque | Dépendance | Prochaine étape | Effort |
|---|---|---|---|---|---|---|
| P1 §1 Vision | Réduction des abonnements payés (économie réalisée) | Non développée | « Abonnements » n'existe que comme catégorie de charge | — | Inventaire des abonnements et économie estimée | S |
| P1 §2 Connect | Google Business Profile et Tripadvisor | En attente d'accès API | Accès non demandé au 29/11/2026 ; Tripadvisor absent ; repli CSV (K-085) | Google, Tripadvisor | Déposer la demande d'accès | M |
| P1 §2 Connect | Instagram, Facebook, TikTok, YouTube, RedNote | En attente d'accès API | Registre non vérifié, aucun code ; RedNote absent | Meta, TikTok, YouTube | Application Meta ; RedNote au registre | L |
| §10 Avis | Centralisation par saisie ou import CSV | Opérationnelle en production | `reputation/rules.ts`, `reputation.test.ts`, v0.40 | — | Sources Uber Eats et Deliveroo | S |
| §10 Avis | Récupération automatique des nouveaux avis | En attente d'accès API | Google, Meta et TheFork non accordés (K-085) | Google, Meta, TheFork, Tripadvisor | Demande d'accès, lecture périodique | L |
| §10 Avis | Analyse des commentaires et problèmes récurrents | Opérationnelle en production | `themeStats`, `reputation-rules.test.ts` (v0.46, K-085) | Clé Anthropic (optionnel) | Analyse IA facultative | M |
| §10 Avis | Sentiment et langue | En développement | Sentiment déduit de la note ; pas de langue | Clé Anthropic | Détection de la langue et du sentiment | M |
| §10 Avis | Réponses selon le nombre d'étoiles | En développement | 3 gabarits ; l'alerte 1 étoile arrive après 2 jours | — | 5 niveaux, alerte immédiate | M |
| §10 Avis | Personnalisation des réponses, anti-répétition | En développement | Seuls `reviewUrl` et `signature` sont réglables | — | Ton, longueur, langue, mots interdits | M |
| §10 Avis | Publication automatique des réponses | En attente d'accès API | Réponse copiée à la main | Google, Meta | Publication validée et auditée | M |
| §10 Avis | Historique et analyse des notes | Opérationnelle en production | `reviewStats`, tests (v0.40) | — | Historique des modifications, export | S |
| §10 Avis | Comparaison entre établissements, périodes, délais | En développement | Vue « tous » sans comparatif ; pas de délai moyen | — | Tableau comparatif | M |
| §10 Publications | Calendrier éditorial multi-réseaux | Non développée | Module not_started (`registry.ts` l.45) | Accès aux réseaux | Calendrier avec export manuel | XL |
| §10 Publications | Fréquences de publication et anti-répétition | Non développée | Aucune table | — | Modèle de récurrence | M |
| §10 Publications | IA de publication (photo, description, hashtags) | Non développée | Rien | Clé Anthropic, studio | Descriptions par réseau | L |
| §10 Studio | Import de photos depuis le téléphone | Non développée | Studio not_started (l.44) | — | Réutiliser la capture existante | S |
| §10 Studio | Retouche par IA | Non développée | Aucun service d'image | Service payant | Choisir un service ; recadrage local | L |
| §10 Studio | Visuels (affiches, menus, flyers) | Non développée | Rien | Clé Anthropic | Gabarits depuis les fiches | L |
| §10 Studio | Vidéos courtes | Non développée | Rien | Service vidéo payant | Étudier un service | XL |
| §10 Studio | Médiathèque intelligente, représentation fidèle des produits | Non développée | Aucune table | — | Médiathèque et règle de retouche | L |
| §10 Profils | Modification des profils (horaires, liens, photos, menus) | En attente d'accès API | Aucune écriture vers Google ou Meta | Google, Meta | Synchroniser les horaires | L |
| §10 Profils | Référencement local et SEO | Non développée | Search Console non vérifiée | Google | Liste de contrôle SEO local | M |
| §10 Analyse | Statistiques d'audience | En attente d'accès API | Aucune donnée lue | Google, Meta, TikTok, YouTube, GA | Tableau de bord en Figure | L |
| §10 Analyse | Réservations générées et ROI marketing | En développement | Résultats des campagnes à 30 jours (`marketing.ts` l.104) ; pas de coût ni de ROI | — | Coût des actions et ROI estimé | M |
| §10 Analyse | Évolution de la note moyenne | En développement | 90 derniers jours contre les 90 précédents seulement | — | Courbe sur 12 mois | S |
| §13 Réservations | Fidélisation | En développement | Segments VIP et habitués ; pas de programme | — | Programme simple défini avec le porteur | M |
| §20 Inscription | Connexion des réseaux sociaux (étape 9) | En attente d'accès API | Modules not_started ; Meta et Google en attente | Meta, Google | Application Meta | XL |
| §21 Tableau de bord | Publications programmées et recommandations IA | Non développée | Rien | Meta, clé Anthropic | Après Réseaux sociaux et IA | M |

### P5 — Intelligence avancée

| Section | Fonctionnalité | Statut | Preuve / manque | Dépendance | Prochaine étape | Effort |
|---|---|---|---|---|---|---|
| §6 Achats | Négociation et e-mails préparés par l'IA | Non développée | Negotiator « à venir » (`registry.ts` l.33) | Clé Anthropic, Gmail | Action « préparer un e-mail de négociation » validée | M |
| §7 Stock | Consommations anormales | Développée | `/stocks/ecarts` (v0.84, FIN-STOCK-006) : réel − pertes − théorique par produit entre deux inventaires, valorisé au coût figé de l'inventaire final, tri par écart valorisé ; `consumptionBetween` alimente le résultat estimé depuis v0.81 | — | Alerte sur écart inexpliqué au-delà d'un seuil réglé | S |
| §7 Fiches techniques | Prix de vente recommandés par l'IA | En développement | `suggestedPrice()` est une formule déterministe et testée, pas une recommandation IA | Ventes par article | Recommandation par l'assistant | M |
| §8 Équipe | Plannings optimisés par l'IA | Non développée | L'assistant lit le planning (v0.77) sans rien proposer ; pas de météo ni de calendrier | Sources externes, prévisions | Proposition validée et contrôlée HCR | XL |
| §10 Analyse | Recommandations de contenu et meilleurs horaires | Non développée | Rien | Statistiques d'audience, clé | Après le calendrier éditorial | L |
| §10 Analyse | Analyse des concurrents (données licites) | En attente de validation réglementaire | Aucun code ; CGU et RGPD à valider | Juriste | Cadre validé, source licite | L |
| §11 Rapports | Analyse et recommandations dans le rapport | Non développée | Aucun texte d'analyse (K-079) | Clé Anthropic | Paragraphe signalé comme estimation | M |
| §14 Mail | Réponses générées par l'IA | Non développée | Assistant en lecture seule | Clé, lecture des e-mails | Brouillon validé avant envoi | M |
| 15.12 Juridique | Analyse des contrats par l'IA | Non développée | Aucun outil documents ; pas d'OCR | OCR, clé | Extraction validée et avertissement | L |
| 15.14 Coffre | OCR, classement IA, doublons, signatures détectées | Non développée | K-021 ; SHA-256 stocké mais non exploité | Service d'OCR | Signaler d'abord les doublons exacts | XL |
| 15.16 | Responsable administratif IA | En développement | Seul l'outil « alertes » est administratif | Base d'obligations | Outils documents, échéances et HACCP | L |
| 15.17 Veille | Moteur de veille réglementaire | Non développée | Aucune source au registre | Légifrance PISTE, juriste | Veille semi-manuelle validée | XL |
| §16 IA | Assistant central (conversations, droits, plafond, audit) | En attente d'accès API | `assistant.ts`, `assistant.test.ts` (10 cas simulés), K-079 | Clé Anthropic | Premier essai réel, puis « verified » | S |
| §16 IA | Réponses fondées sur les données réelles (statut, donnée manquante, actions) | En attente d'accès API | Prompt `SYSTEM` ; qualité jamais observée | Clé | Jeu de questions types | S |
| §16 IA | Questions financières (gain du jour, objectif, trésorerie) | En développement | `rapport_de_gestion` ; trésorerie mono-établissement ; budget non exposé | Clé, ventes réelles | Outil « budget_du_mois » | M |
| §16 IA | Questions achats (fournisseur le plus cher, économies) | En développement | Outil achats ; pas de comparatif | Clé | Outil de comparaison de prix | M |
| §16 IA | Questions sur la carte (menu engineering) | Non développée | Pas d'outil sur les fiches | Ventes par article | Outil fiches techniques | M |
| §16 IA | Performance des serveurs | En attente d'accès API | Pas de ventes par serveur | Cashpad | Données, puis outil | L |
| §16 IA | Questions stratégiques (embauche, 2e restaurant, +5 000 €/mois) | Non développée | Simulateur non exposé | Clé, prévisions | Outils de simulation | L |
| §16 IA | Questions administratives (URSSAF, risques) | En attente de validation réglementaire | Alertes seulement | Professionnel, clé | Liste validée des pièces URSSAF | L |
| §16 IA | « Fais-moi un rapport complet » | En attente d'accès API | Rapport testé ; IA jamais appelée (K-079) | Clé | Lien vers le PDF | S |
| §16 IA | Compétences combinées (directeur, contrôleur, RH, marketing…) | En développement | 7 outils (l.111-129) ; manquent réputation, HACCP, documents, banque, paie (K-085) | Clé | Outils manquants | L |
| §16 IA | Trois niveaux d'autonomie | En développement | Niveau 1 seulement | Clé | File d'actions à valider | XL |
| §16 IA | Contrôles renforcés des actions sensibles | Non développée | Sans objet tant que l'IA n'agit pas | Niveaux 2 et 3 | Matrice des actions sensibles | M |
| §18 Prévisions | Moteur prédictif (météo, vacances, événements) | Non développée | Aucune source | Historique réel, API météo | Modèle simple et explicable | XL |
| §18 Prévisions | Prévision du CA (jour, semaine, mois, année) | En développement | Saisies manuelles seulement (`setWeekBudget`, budget) | Historique réel | Prévision calculée (forecast) | L |
| §18 Prévisions | Prévision des achats et des stocks | En développement | Quantités à commander ; pas de projection | Cashpad, prévision de CA | Fiches × couverts prévus | L |
| §18 Prévisions | Besoins en personnel | En développement | Budget d'heures saisi | Prévision de CA | Effectif recommandé | L |
| §18 Prévisions | Simulateur (rachat, ouverture, investissement, emprunt) | Opérationnelle en production | `investments/rules.ts`, `investment-rules.test.ts`, `investments.test.ts` (préremplissage livré malgré `registry.ts` l.56) | — | Corriger le résumé, emprunt seul | S |
| §18 Prévisions | Simulateur opérationnel (prix, horaires, loyer) | Non développée | Rien | — | Simulateur « et si » en Decimal | L |
| §18 Prévisions | Hypothèses et marges d'incertitude | En développement | Figures « forecast », scénarios dégradés ; pas de fourchettes | — | Fourchettes basse et haute | M |
| §20 Inscription | Assistant de configuration IA | Non développée | Aucun outil de configuration (K-079) | Clé, parcours guidé | Outil qui lit l'état de configuration | M |

## Prochains lots proposés

L'ordre suit les priorités P0 à P5. Durées indicatives : S ≈ 30 min, M ≈ 1 h, L ≈ 2 h, XL ≈ 4 h ou plus. Chaque lot est fusionné sur `main` (ce qui le déploie) dès que les tests et la CI sont verts : le porteur a donné cet accord une fois pour toutes le 28/11/2026.

1. ✓ **v0.78 (livrée) : inscription publique des restaurants** (isolation entre organisations vérifiée, e-mail de confirmation, anti-abus, configuration guidée). Objectif : un restaurateur crée seul son organisation, sa société et son établissement, confirme son e-mail, est limité contre les abus (débit, champ piège) et arrive sur une page « Mise en route » qui lit l'état réel. Les travaux ont commencé dans l'arbre de travail (`signup.ts`, `getting-started.ts`, migrations 0056 et 0057, `tenant-isolation.test.ts`). Le lot comprend aussi la société « TEST » et la console d'administration du site, la suppression d'un établissement et l'effacement des données Pennylane à la déconnexion (demandes du porteur du 29/11). Durée : XL.
2. ✓ **v0.80 (livrée) : parcours de mise en route complet.** Étapes « Vos logiciels » (filtre par catégorie dans `/connect`), SIRET et APE à la création de l'établissement, IDCC, charges fixes récurrentes, objectifs, rapports, invitations. Durée : L.
3. ✓ **v0.80 (livrée) : garde-fous P0** (reste : e-mail de connexion depuis un nouvel appareil). Test unitaire du registre des modules et des intégrations, e2e en CI, test du refus de la démonstration en production, retrait du compte et du code PIN à la sortie d'un salarié, e-mail lors d'une connexion depuis un nouvel appareil, 7 statuts dans `modules/registry.ts`, priorités P0 à P5 dans ROADMAP.md. Durée : L.
4. **v0.81 : sauvegardes et reprise.** Sauvegardes chiffrées hors serveur, test de restauration, PRA dans RUNBOOK.md, supervision externe (avec l'accord du porteur sur les coûts). Durée : M.
5. ✓ **Livré en v0.81 (avant les sauvegardes, qui attendent l'accord du porteur sur les coûts) : résultat estimé fiable.** Consommation par variation de stock quand deux inventaires existent (K-019), détection du double comptage entre charge saisie et facture, marge brute, TVA collectée par taux, nombre de tickets, ticket moyen par ticket, répartition par mode de règlement, N-2. Durée : L.
6. ✓ ~~**v0.83 : masse salariale chargée estimée.**~~ Livrée (documentation v0.82) : planning publié et pointage × taux du contrat × coefficient de charges versionné par établissement (marqué « à valider par l'expert-comptable », aucune valeur par défaut), injectée dans le labor cost et le résultat sans double comptage avec la paie saisie, plus l'alerte masse salariale / CA (FIN-PAYROLL-001 à 004, ADR-085). Reste : majorations, congés payés, primes (K-107), import de la paie (K-108). Durée : L.
7. ✓ ~~**v0.84 : format de ventes enrichi.**~~ Livré (documentation v0.83) : format pivot `csv_altair_v2` (heure, service, produit, quantité, serveur, table, canal, remises, offerts, n° de ticket, lignes de paiement), modèle téléchargeable et colonnes documentées sur `/ventes`, détection du format avec choix forcé, doublon par ticket, migration 0064 ; familles de reporting et horaires de service configurables (`/ventes/reglages`) ; CA par catégorie, famille, heure, service, canal, serveur et produit, remises et offerts, ticket moyen sur numéros réels dans Finance › Résultat (FIN-SALES-002 à 005, ADR-086, ADR-087). Le v1 reste inchangé. Reste : mappage de l'export natif Cashpad (K-008, K-113), pourboires (K-112). Durée : L.
8. ✓ ~~**v0.85 : stock théorique et menu engineering.**~~ Livré (documentation v0.84) : correspondance produit vendu (libellé v2 normalisé) ↔ fiche technique avec portions par vente et état « hors stock » (`/menus/correspondances`), stock théorique ventes × fiches affiché à côté du stock compté (chiffre séparé, `stockLevels` inchangé par défaut), écart théorique / réel entre deux inventaires valorisé selon la méthode de l'organisation (`/stocks/ecarts`), matrice popularité × marge par type de plat (`/menus/engineering`), rotation et jours de couverture (`/stocks/rotation`), alerte de surstock sans seuil par défaut ; migration 0065 (FIN-STOCK-004 à 007, FIN-MENU-001, ADR-088, ADR-089). Reste : versionnement des fiches (K-115), formules (K-116), code article (K-117), bascule sur le théorique (K-118), DLC. Durée : XL.
9. **v0.86 : Pennylane réel** (dès réception du jeton du porteur). Confirmer les chemins et les champs, statut « en retard », lecture quotidienne planifiée, historique de synchronisation par connecteur, puis rapprochement des transactions avec les opérations bancaires. Durée : M.
10. ✓ ~~**v0.87 : achats rentables.**~~ Livré (documentation v0.85) : seuil de hausse unifié et paramétrable par organisation et établissement (plus de 5 % sur 90 jours par défaut, ADR-090), impact annuel d'une hausse en Figure estimée, offres fournisseurs multiples avec comparatif au kg, au litre ou à l'unité et économie potentielle, contrôle commandé / reçu / facturé avec tolérance et alerte d'écart de réception, transferts entre établissements valorisés au coût de sortie (ADR-091). Migration 0066 (`achats_rentables`) ; règles FIN-PURCH-004 à 007 et FIN-STOCK-008 (FINANCIAL_RULES §18). Limites : K-120 à K-124.
11. **v0.88 : socle de conformité (P2).** Table `regulatory_obligations` (source, date de vérification, statut de validation), profil réglementaire de l'établissement, page `/conformite` avec « non vérifiable » par défaut, module déclaré dans le registre, alertes sur les titres de travail, les visites médicales et la DPAE. Aucune obligation n'est activée sans validation professionnelle. Durée : XL.
12. **v0.89 : coffre documentaire et RGPD.** Table de versions au lieu d'écraser les fichiers, doublon exact signalé par SHA-256, date de préavis, permissions par sensibilité et journal des téléchargements, export ZIP, export RGPD individuel et registre des demandes, modèles de registre des traitements et de mentions (à valider). Durée : L.
13. **v0.90 : automatisations qui préparent.** Actions « préparer un brouillon » (commande au seuil, demande d'avoir sur écart, demande d'intervention), déclencheurs financiers et pointage, rapports quotidiens avec heure, jours et nom, PDF joint et notification dans ALTAIR. Durée : XL.
14. **v0.91 : rapport journalier de fermeture.** Assemble ventes, stock, HACCP, tâches, pointage, réputation et documents en Figures, avec « Donnée manquante », comparaison J-1, N-1 et objectif. Durée : L.
15. **v0.92 : réputation (P4).** Règles de réponse à 5 niveaux, alerte immédiate pour 1 étoile et transmission pour 2 étoiles, réglages de ton, de langue et de mots interdits, comparatif entre établissements, courbe mensuelle de la note. En parallèle, le porteur demande l'accès Google Business Profile et l'application Meta. Durée : M.
16. **v0.93 : assistant IA réel (P5)** (dès réception de la clé Anthropic). Premier appel vérifié, outils budget du mois, fiches techniques, documents et trésorerie multi-établissements, puis une file d'actions proposées à valider (niveau 2). Durée : L.
17. **v0.94 : prévisions.** Prévision de CA calculée (moyenne par jour de semaine N-1 et réservations, statut forecast), seuil de rentabilité, simulateur opérationnel « et si », fourchettes d'incertitude. Durée : L.

## Migrations, tests et anomalies

- **Migrations Drizzle** (`drizzle/`) : 58 fichiers SQL dans l'arbre de travail. 56 sont commités (`0000` à `0055_product_barcode.sql`) et 2 ne le sont pas encore (`0056_account_owner_org.sql`, `0057_public_signup.sql`, pour la v0.78). Après chaque modification de `src/lib/db/schema.ts`, lancer `pnpm db:generate`, puis `pnpm db:migrate`. `deploy.sh` sauvegarde la base avant de migrer.
- **Tests** : 45 fichiers unitaires (`tests/unit/`) et 60 fichiers d'intégration (`tests/integration/`), dont 59 commités et `tenant-isolation.test.ts` en cours. Il y a aussi un parcours e2e manuel (`tests/e2e/smoke.mjs`, `pnpm test:e2e`), absent de la CI. La CI (`.github/workflows/ci.yml`) lance typecheck, test et build à chaque push.
- **Anomalies connues** : `KNOWN_ISSUES.md` (83 identifiants K-xxx cités). Les principales pour ce suivi : K-003 (pas de RLS), K-008 (format Cashpad), K-010 (pas d'heure de vente), K-012 (sauvegardes sur le VPS), K-013 (supervision), K-014 (inscription publique), K-017 (2FA facultative), K-019 (achats au lieu de la consommation), K-021 et K-076 (pas d'OCR), K-023 et K-025 (ventes non déduites du stock), K-027 (pas d'envoi des commandes), K-043 (documents RH non archivés), K-068 (acomptes et SMS), K-072 (pas de connexion bancaire directe), K-073 (paie sans montants), K-074 (Pennylane jamais appelé réellement), K-077 (rapports sans PDF joint), K-079 (IA jamais appelée réellement), K-082 (pas de lecture des e-mails), K-084 (automatisations qui préviennent seulement), K-085 (avis saisis à la main).
- **Autres références** : `ROADMAP.md`, `TASKS.md`, `CHANGELOG.md`, `DECISIONS.md`, `INTEGRATION_REGISTRY.md`, `MODULE_REGISTRY.md`, `SECURITY.md`, `DEPLOYMENT.md`, `RUNBOOK.md`.

## Mode de mise à jour

Ce fichier est mis à jour **à chaque nouvelle version**, en même temps que `package.json`, `CHANGELOG.md`, `src/lib/releases.ts`, `ROADMAP.md`, `TASKS.md` et `KNOWN_ISSUES.md`. À chaque mise à jour :

1. Changer la date, la version en production et la version en cours.
2. Changer le statut des lignes touchées, en citant la preuve (fichier, test, version). Une ligne ne passe en « Opérationnelle en production » qu'une fois fusionnée sur `main`, déployée et couverte par des tests.
3. Recalculer le tableau de synthèse.
4. Retirer de « Accès et validations en attente » ce qui a été obtenu, avec la date de vérification, reportée aussi dans `INTEGRATION_REGISTRY.md` et `src/lib/integrations/registry.ts`.
5. Rayer le lot livré dans « Prochains lots proposés » et ajuster les suivants.

Une intégration n'est jamais marquée comme fonctionnelle sans un appel réel vérifié, et une règle juridique jamais sans validation par un professionnel.