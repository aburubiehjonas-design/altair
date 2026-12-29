# Dictionnaire des données

Fichier généré par `pnpm db:dictionnaire` (scripts/dictionnaire-donnees.ts) depuis une base migrée : ne pas le modifier
à la main. Un test échoue s'il n'est plus à jour. Le rôle de chaque table vient du commentaire qui la précède dans
`src/lib/db/schema/`. Colonnes « personnel » et « secret » : même classement qu'Admin ALTAIR › Base de données
(jamais affichées en clair).

332 tables, 4416 colonnes, 1459 clés étrangères, 1564 index, 600 contrôles, 175 déclencheurs.

| Domaine | Tables | Schéma des relations |
|---|---|---|
| [Comptes et sécurité](#securite) | 21 | [erd/securite.mmd](erd/securite.mmd) |
| [Structure](#structure) | 30 | [erd/structure.mmd](erd/structure.mmd) |
| [RH et planning](#rh) | 48 | [erd/rh.mmd](erd/rh.mmd) |
| [HACCP et hygiène](#haccp) | 61 | [erd/haccp.mmd](erd/haccp.mmd) |
| [Achats et stocks](#achats) | 61 | [erd/achats.mmd](erd/achats.mmd) |
| [Finance et ventes](#finance) | 35 | [erd/finance.mmd](erd/finance.mmd) |
| [Clients et marketing](#clients) | 52 | [erd/clients.mmd](erd/clients.mmd) |
| [Outils et automatisations](#outils) | 24 | [erd/outils.mmd](erd/outils.mmd) |

<a id="securite"></a>

## Comptes et sécurité

Connexions, appareils, journal « qui a fait quoi », conservation.

| Table | Rôle | Colonnes | Isolation |
|---|---|---|---|
| [account_invites](#t-account_invites) | Invitation à créer son mot de passe (accès salarié). | 9 | RLS par organisation |
| [audit_chain_checks](#t-audit_chain_checks) | — | 10 | RLS par organisation |
| [audit_log](#t-audit_log) | Journal « qui a fait quoi » : jamais modifié ni effacé par l'application (ajout seulement). | 20 | RLS par organisation |
| [auth_throttle](#t-auth_throttle) | Tentatives de connexion par adresse IP (limitation de débit). | 4 | commune |
| [clock_pins](#t-clock_pins) | Pointeuse : code PIN personnel du salarié (haché argon2id), verrouillage après plusieurs erreurs. | 7 | RLS par organisation |
| [db_guard_runs](#t-db_guard_runs) | Garde de la base (lot 6 Base de données, v0.497, ADR-308) : une ligne par contrôle de nuit. | 8 | commune |
| [db_table_stats](#t-db_table_stats) | Taille et lignes de chaque table, une mesure par jour (croissance sur 7 et 30 jours). | 6 | commune |
| [envois_uniques](#t-envois_uniques) | Envois de formulaire déjà exécutés (audit 360° C12-001) : la clé jointe par le navigateur et la réponse rendue, pour qu'un envoi répété (coupure de réseau, double toucher) reçoive la même réponse sans refaire l'écritu… | 5 | RLS par organisation |
| [file_downloads](#t-file_downloads) | Journal des téléchargements de fichiers sensibles (confidentiel, restreint) et des exports : qui, quand, quel fichier. | 11 | RLS par organisation |
| [known_devices](#t-known_devices) | Appareils déjà connus d'un compte (alerte de connexion depuis un nouvel appareil, ADR-181). | 8 | RLS par organisation |
| [mfa_challenges](#t-mfa_challenges) | Étape de double authentification entre le mot de passe et la session (jeton haché, 5 minutes). | 7 | RLS par organisation |
| [privacy_requests](#t-privacy_requests) | Registre des demandes RGPD (accès, rectification, effacement, opposition). | 18 | RLS par organisation |
| [push_subscriptions](#t-push_subscriptions) | Appareils activés pour les notifications push (Web Push) : un par navigateur et par personne. | 9 | RLS par organisation |
| [recovery_codes](#t-recovery_codes) | Codes de secours à usage unique (empreinte SHA-256 seulement). | 5 | RLS par organisation |
| [retention_holds](#t-retention_holds) | Durées de conservation (lot 3 Base de données, ADR-290) : fiche gardée au-delà de sa durée, avec le motif écrit par un responsable (litige en cours…). | 7 | RLS par organisation |
| [retention_states](#t-retention_states) | Suivi d'une règle de conservation par organisation : premier et dernier préavis (30 jours au moins avant tout effacement), dernier passage et nombre de fiches traitées. | 9 | RLS par organisation |
| [sensitive_views](#t-sensitive_views) | Journal des consultations sensibles (P0 §24, ADR-182) : qui a ouvert une page de finances, de banque, de salaires ou de documents confidentiels, et quand. | 6 | RLS par organisation |
| [sessions](#t-sessions) | — | 10 | RLS par organisation |
| [tablet_devices](#t-tablet_devices) | Tablettes de l'établissement (v0.154) : borne de pointage ou tablette HACCP appairée depuis l'administration, sans compte de gérant ouvert dessus. | 19 | RLS par organisation |
| [user_photos](#t-user_photos) | Photo de profil : 256 px, JPEG refait par ALTAIR (aucune position). | 3 | RLS par organisation |
| [users](#t-users) | — | 22 | RLS par organisation |

<a id="t-account_invites"></a>

### account_invites

Invitation à créer son mot de passe (accès salarié).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `token_hash` | text | non |  | secret |
| `expires_at` | timestamptz | non |  |  |
| `used_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `purpose` | text | non | `'invite'::text` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `account_invites_created_by_fkx` `btree (created_by)` ; `account_invites_organization_id_fk_idx` `btree (organization_id)` ; `account_invites_pkey` (clé primaire) `btree (id)` ; `account_invites_token_uq` (unique) `btree (token_hash)` ; `account_invites_user_idx` `btree (user_id)`.

Contrôles : `account_invites_purpose_ck` `CHECK ((purpose = ANY (ARRAY['invite'::text, 'reset'::text, 'verify'::text])))`.

<a id="t-audit_chain_checks"></a>

### audit_chain_checks

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `checked_at` | timestamptz | non | `now()` |  |
| `ok` | boolean | non |  |  |
| `lines` | integer | non |  |  |
| `last_seq` | bigint | oui |  |  |
| `last_hash` | text | oui |  | secret |
| `broken_seq` | bigint | oui |  |  |
| `reason` | text | oui |  | personnel |
| `duration_ms` | integer | non | `0` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `audit_chain_checks_org_idx` `btree (organization_id, checked_at)` ; `audit_chain_checks_pkey` (clé primaire) `btree (id)`.

Contrôles : `audit_chain_checks_lines_ck` `CHECK ((lines >= 0))` ; `audit_chain_checks_ok_ck` `CHECK ((ok = (reason IS NULL)))`.

<a id="t-audit_log"></a>

### audit_log

Journal « qui a fait quoi » : jamais modifié ni effacé par l'application (ajout seulement).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | oui |  |  |
| `user_id` | uuid | oui |  |  |
| `action` | text | non |  |  |
| `entity_type` | text | non |  |  |
| `entity_id` | text | oui |  |  |
| `before` | jsonb | oui |  |  |
| `after` | jsonb | oui |  |  |
| `ip` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `chain_key` | text | oui |  |  |
| `chain_seq` | bigint | oui |  |  |
| `prev_hash` | text | oui |  | secret |
| `row_hash` | text | oui |  | secret |
| `establishment_id` | uuid | oui |  |  |
| `reason` | text | oui |  | personnel |
| `source` | text | oui |  |  |
| `user_agent` | text | oui |  | personnel |
| `ip_erased_at` | timestamptz | oui |  |  |
| `content_hash` | text | oui |  | secret |

Clés étrangères : `organization_id` → organizations(id), suppression mise à vide ; `user_id` → users(id), suppression mise à vide.

Index : `audit_chain_idx` (unique) `btree (chain_key, chain_seq)` ; `audit_log_action_idx` `btree (action, created_at)` ; `audit_log_author_idx` `btree (organization_id, user_id, created_at)` ; `audit_log_entity_idx` `btree (organization_id, entity_type, entity_id, created_at)` ; `audit_log_pkey` (clé primaire) `btree (id)` ; `audit_log_recent_idx` `btree (created_at, id)` ; `audit_log_unchained_idx` `btree (id) WHERE ((chain_key IS NULL) OR (chain_seq IS NULL) OR (prev_hash IS NULL) OR (row_hash IS NULL))` ; `audit_log_user_id_fkx` `btree (user_id)` ; `audit_org_est_idx` `btree (organization_id, establishment_id, created_at)` ; `audit_org_idx` `btree (organization_id, created_at)`.

Déclencheurs : `audit_log_append_only`, `audit_log_chain`, `audit_log_no_truncate`.

<a id="t-auth_throttle"></a>

### auth_throttle

Tentatives de connexion par adresse IP (limitation de débit).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `ip` | text | non |  | personnel |
| `kind` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Index : `auth_throttle_ip_idx` `btree (ip, kind, created_at)` ; `auth_throttle_pkey` (clé primaire) `btree (id)`.

Contrôles : `auth_throttle_kind_ck` `CHECK ((kind ~ '^\S{1,80}$'::text))`.

<a id="t-clock_pins"></a>

### clock_pins

Pointeuse : code PIN personnel du salarié (haché argon2id), verrouillage après plusieurs erreurs.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `employee_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `pin_hash` | text | non |  | secret |
| `failed_attempts` | integer | non | `0` |  |
| `locked_until` | timestamptz | oui |  |  |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `clock_pins_organization_id_fk_idx` `btree (organization_id)` ; `clock_pins_pkey` (clé primaire) `btree (employee_id)` ; `clock_pins_updated_by_fkx` `btree (updated_by)`.

<a id="t-db_guard_runs"></a>

### db_guard_runs

Garde de la base (lot 6 Base de données, v0.497, ADR-308) : une ligne par contrôle de nuit.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `checked_at` | timestamptz | non | `now()` |  |
| `ok` | boolean | non |  |  |
| `problems` | jsonb | non | `'[]'::jsonb` |  |
| `warnings` | jsonb | non | `'[]'::jsonb` |  |
| `tables` | integer | non |  |  |
| `bytes` | bigint | non |  |  |
| `duration_ms` | integer | non | `0` |  |

Index : `db_guard_runs_checked_idx` `btree (checked_at)` ; `db_guard_runs_pkey` (clé primaire) `btree (id)`.

Contrôles : `db_guard_runs_tables_ck` `CHECK ((tables >= 0))`.

<a id="t-db_table_stats"></a>

### db_table_stats

Taille et lignes de chaque table, une mesure par jour (croissance sur 7 et 30 jours).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `day` | date | non |  |  |
| `table_name` | text | non |  |  |
| `bytes` | bigint | non |  |  |
| `rows` | bigint | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Index : `db_table_stats_day_table_uq` (unique) `btree (day, table_name)` ; `db_table_stats_pkey` (clé primaire) `btree (id)` ; `db_table_stats_table_idx` `btree (table_name, day)`.

Contrôles : `db_table_stats_bytes_ck` `CHECK (((bytes >= 0) AND (rows >= 0)))` ; `db_table_stats_name_ck` `CHECK ((table_name ~ '^[a-z][a-z0-9_]{0,62}$'::text))`.

<a id="t-envois_uniques"></a>

### envois_uniques

Envois de formulaire déjà exécutés (audit 360° C12-001) : la clé jointe par le navigateur et la réponse rendue, pour qu'un envoi répété (coupure de réseau, double toucher) reçoive la même réponse sans refaire l'écritu…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `cle` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `resultat` | jsonb | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `envois_uniques_created_idx` `btree (created_at)` ; `envois_uniques_org_idx` `btree (organization_id)` ; `envois_uniques_user_id_cle_pk` (clé primaire) `btree (user_id, cle)`.

<a id="t-file_downloads"></a>

### file_downloads

Journal des téléchargements de fichiers sensibles (confidentiel, restreint) et des exports : qui, quand, quel fichier.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | oui |  |  |
| `source` | text | non |  |  |
| `entity_id` | uuid | oui |  |  |
| `file_name` | text | non |  |  |
| `sha256` | text | oui |  |  |
| `sensitivity` | text | oui |  |  |
| `disposition` | text | non |  |  |
| `ip` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression mise à vide.

Index : `file_downloads_entity_idx` `btree (organization_id, entity_id, created_at)` ; `file_downloads_pkey` (clé primaire) `btree (id)` ; `file_downloads_user_id_fkx` `btree (user_id)`.

Contrôles : `file_downloads_disposition_ck` `CHECK ((disposition = ANY (ARRAY['inline'::text, 'attachment'::text, 'zip'::text])))` ; `file_downloads_source_ck` `CHECK ((source = ANY (ARRAY['business_document'::text, 'business_document_version'::text, 'employee_file'::text, 'vault_zip'::text, 'privacy_export'::text, 'signature_request'::text, 'sos_zip'::text, 'generated_report'::text, 'generated_hr_document'::text, 'data_export'::text, 'organization_export'::text])))`.

Déclencheurs : `file_downloads_append_only`, `file_downloads_no_truncate`.

<a id="t-known_devices"></a>

### known_devices

Appareils déjà connus d'un compte (alerte de connexion depuis un nouvel appareil, ADR-181).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `user_id` | uuid | non |  |  |
| `token_hash` | text | non |  | secret |
| `label` | text | non |  |  |
| `last_ip` | text | oui |  | personnel |
| `first_seen_at` | timestamptz | non | `now()` |  |
| `last_seen_at` | timestamptz | non | `now()` |  |
| `alerted_at` | timestamptz | oui |  |  |

Clés étrangères : `user_id` → users(id), suppression en cascade.

Index : `known_devices_pkey` (clé primaire) `btree (id)` ; `known_devices_uq` (unique) `btree (user_id, token_hash)` ; `known_devices_user_idx` `btree (user_id, last_seen_at)`.

<a id="t-mfa_challenges"></a>

### mfa_challenges

Étape de double authentification entre le mot de passe et la session (jeton haché, 5 minutes).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | text | non |  |  |
| `user_id` | uuid | non |  |  |
| `expires_at` | timestamptz | non |  |  |
| `attempts` | integer | non | `0` |  |
| `ip` | text | oui |  | personnel |
| `user_agent` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `user_id` → users(id), suppression en cascade.

Index : `mfa_challenges_pkey` (clé primaire) `btree (id)` ; `mfa_challenges_user_idx` `btree (user_id)`.

<a id="t-privacy_requests"></a>

### privacy_requests

Registre des demandes RGPD (accès, rectification, effacement, opposition).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `subject_kind` | text | non |  |  |
| `employee_id` | uuid | oui |  |  |
| `customer_id` | uuid | oui |  |  |
| `subject_label` | text | non |  | personnel |
| `request_type` | text | non |  |  |
| `channel` | text | non |  |  |
| `received_on` | date | non |  |  |
| `target_on` | date | oui |  |  |
| `status` | text | non | `'recue'::text` |  |
| `responded_on` | date | oui |  |  |
| `handled_by` | uuid | oui |  |  |
| `outcome` | text | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `customer_id` → customers(id), suppression mise à vide ; `employee_id` → employees(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression refusée ; `handled_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, customer_id` → customers(organization_id, id), suppression mise à vide ; `organization_id, employee_id` → employees(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `privacy_requests_created_by_fkx` `btree (created_by)` ; `privacy_requests_customer_id_fk_idx` `btree (customer_id)` ; `privacy_requests_employee_id_fk_idx` `btree (employee_id)` ; `privacy_requests_establishment_id_fk_idx` `btree (establishment_id)` ; `privacy_requests_handled_by_fkx` `btree (handled_by)` ; `privacy_requests_org_idx` `btree (organization_id, status, received_on)` ; `privacy_requests_pkey` (clé primaire) `btree (id)`.

Contrôles : `privacy_requests_channel_ck` `CHECK ((channel = ANY (ARRAY['email'::text, 'courrier'::text, 'oral'::text, 'sur_place'::text, 'autre'::text])))` ; `privacy_requests_dates_ck` `CHECK (((responded_on IS NULL) OR (responded_on >= received_on)))` ; `privacy_requests_done_ck` `CHECK (((status <> ALL (ARRAY['traitee'::text, 'refusee'::text])) OR (responded_on IS NOT NULL)))` ; `privacy_requests_kind_ck` `CHECK ((subject_kind = ANY (ARRAY['salarie'::text, 'client'::text, 'autre'::text])))` ; `privacy_requests_refused_ck` `CHECK (((status <> 'refusee'::text) OR (outcome IS NOT NULL)))` ; `privacy_requests_status_ck` `CHECK ((status = ANY (ARRAY['recue'::text, 'en_cours'::text, 'traitee'::text, 'refusee'::text, 'sans_suite'::text])))` ; `privacy_requests_type_ck` `CHECK ((request_type = ANY (ARRAY['acces'::text, 'rectification'::text, 'effacement'::text, 'opposition'::text])))`.

<a id="t-push_subscriptions"></a>

### push_subscriptions

Appareils activés pour les notifications push (Web Push) : un par navigateur et par personne.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `endpoint` | text | non |  |  |
| `p256dh` | text | non |  |  |
| `auth` | text | non |  |  |
| `label` | text | non | `'Appareil'::text` |  |
| `last_success_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `push_subscriptions_endpoint_idx` `btree (endpoint)` ; `push_subscriptions_id_org_uq` (unique) `btree (id, organization_id)` ; `push_subscriptions_org_endpoint_uq` (unique) `btree (organization_id, endpoint)` ; `push_subscriptions_pkey` (clé primaire) `btree (id)` ; `push_subscriptions_user_id_fkx` `btree (user_id)` ; `push_subscriptions_user_idx` `btree (organization_id, user_id)`.

<a id="t-recovery_codes"></a>

### recovery_codes

Codes de secours à usage unique (empreinte SHA-256 seulement).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `user_id` | uuid | non |  |  |
| `code_hash` | text | non |  | secret |
| `used_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `user_id` → users(id), suppression en cascade.

Index : `recovery_codes_pkey` (clé primaire) `btree (id)` ; `recovery_codes_user_idx` `btree (user_id)`.

<a id="t-retention_holds"></a>

### retention_holds

Durées de conservation (lot 3 Base de données, ADR-290) : fiche gardée au-delà de sa durée, avec le motif écrit par un responsable (litige en cours…).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `rule_key` | text | non |  |  |
| `entity_id` | uuid | non |  |  |
| `reason` | text | non |  | personnel |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade.

Index : `retention_holds_created_by_idx` `btree (created_by)` ; `retention_holds_pkey` (clé primaire) `btree (id)` ; `retention_holds_uq` (unique) `btree (organization_id, rule_key, entity_id)`.

Contrôles : `retention_holds_reason_ck` `CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500)))` ; `retention_holds_rule_key_ck` `CHECK ((rule_key = ANY (ARRAY['salarie_identite'::text, 'salarie_banque'::text, 'pointages'::text, 'signatures'::text, 'candidats'::text, 'clients'::text, 'prospects'::text, 'devis_acceptes'::text, 'devis_autres'::text, 'reservations'::text, 'liste_attente'::text, 'marketing'::text, 'telechargements'::text, 'emails'::text, 'photos_haccp'::text])))`.

<a id="t-retention_states"></a>

### retention_states

Suivi d'une règle de conservation par organisation : premier et dernier préavis (30 jours au moins avant tout effacement), dernier passage et nombre de fiches traitées.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `rule_key` | text | non |  |  |
| `first_notice_at` | timestamptz | oui |  |  |
| `last_notice_at` | timestamptz | oui |  |  |
| `last_notice_count` | integer | non | `0` |  |
| `last_run_at` | timestamptz | oui |  |  |
| `last_applied` | integer | non | `0` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `retention_states_pkey` (clé primaire) `btree (id)` ; `retention_states_uq` (unique) `btree (organization_id, rule_key)`.

Contrôles : `retention_states_rule_key_ck` `CHECK ((rule_key = ANY (ARRAY['salarie_identite'::text, 'salarie_banque'::text, 'pointages'::text, 'signatures'::text, 'candidats'::text, 'clients'::text, 'prospects'::text, 'devis_acceptes'::text, 'devis_autres'::text, 'reservations'::text, 'liste_attente'::text, 'marketing'::text, 'telechargements'::text, 'emails'::text, 'photos_haccp'::text])))`.

<a id="t-sensitive_views"></a>

### sensitive_views

Journal des consultations sensibles (P0 §24, ADR-182) : qui a ouvert une page de finances, de banque, de salaires ou de documents confidentiels, et quand.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | oui |  |  |
| `area` | text | non |  |  |
| `path` | text | non |  |  |
| `viewed_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression mise à vide.

Index : `sensitive_views_org_idx` `btree (organization_id, viewed_at)` ; `sensitive_views_pkey` (clé primaire) `btree (id)` ; `sensitive_views_user_id_fkx` `btree (user_id)` ; `sensitive_views_user_idx` `btree (organization_id, user_id, path, viewed_at)`.

Déclencheurs : `sensitive_views_append_only`, `sensitive_views_no_truncate`.

<a id="t-sessions"></a>

### sessions

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | text | non |  |  |
| `user_id` | uuid | non |  |  |
| `organization_id` | uuid | oui |  |  |
| `expires_at` | timestamptz | non |  |  |
| `ip` | text | oui |  | personnel |
| `user_agent` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `impersonator_user_id` | uuid | oui |  |  |
| `last_seen_at` | timestamptz | oui |  |  |
| `device_id` | uuid | oui |  |  |

Clés étrangères : `device_id` → known_devices(id), suppression mise à vide ; `impersonator_user_id` → users(id), suppression en cascade ; `organization_id` → organizations(id), suppression mise à vide ; `user_id` → users(id), suppression en cascade.

Index : `sessions_device_id_fk_idx` `btree (device_id)` ; `sessions_impersonator_user_id_fkx` `btree (impersonator_user_id)` ; `sessions_organization_id_fk_idx` `btree (organization_id)` ; `sessions_pkey` (clé primaire) `btree (id)` ; `sessions_user_idx` `btree (user_id)`.

<a id="t-tablet_devices"></a>

### tablet_devices

Tablettes de l'établissement (v0.154) : borne de pointage ou tablette HACCP appairée depuis l'administration, sans compte de gérant ouvert dessus.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `mode` | text | non |  |  |
| `name` | text | non |  | personnel |
| `photo_on_punch` | boolean | non | `false` |  |
| `pairing_code_hash` | text | oui |  | secret |
| `pairing_expires_at` | timestamptz | oui |  |  |
| `token_hash` | text | oui |  | secret |
| `paired_at` | timestamptz | oui |  |  |
| `last_seen_at` | timestamptz | oui |  |  |
| `operator_employee_id` | uuid | oui |  |  |
| `operator_token_hash` | text | oui |  | secret |
| `operator_until` | timestamptz | oui |  |  |
| `revoked_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `signature_on_punch` | boolean | non | `false` |  |
| `service_user_id` | uuid | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `operator_employee_id` → employees(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, operator_employee_id` → employees(organization_id, id), suppression mise à vide ; `service_user_id` → users(id), suppression mise à vide.

Index : `tablet_devices_created_by_fkx` `btree (created_by)` ; `tablet_devices_establishment_id_fk_idx` `btree (establishment_id)` ; `tablet_devices_operator_employee_id_fk_idx` `btree (operator_employee_id)` ; `tablet_devices_org_idx` `btree (organization_id, establishment_id)` ; `tablet_devices_pairing_uq` (unique) `btree (pairing_code_hash)` ; `tablet_devices_pkey` (clé primaire) `btree (id)` ; `tablet_devices_service_user_id_fkx` `btree (service_user_id)` ; `tablet_devices_token_uq` (unique) `btree (token_hash)`.

Contrôles : `tablet_devices_mode_ck` `CHECK ((mode = ANY (ARRAY['pointeuse'::text, 'haccp'::text, 'achats'::text])))`.

<a id="t-user_photos"></a>

### user_photos

Photo de profil : 256 px, JPEG refait par ALTAIR (aucune position).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `user_id` | uuid | non |  |  |
| `data` | bytea | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `user_id` → users(id), suppression en cascade.

Index : `user_photos_pkey` (clé primaire) `btree (user_id)`.

<a id="t-users"></a>

### users

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `email` | text | non |  | personnel |
| `display_name` | text | non |  | personnel |
| `password_hash` | text | non |  | secret |
| `totp_secret_enc` | text | oui |  | secret |
| `failed_login_count` | integer | non | `0` |  |
| `locked_until` | timestamptz | oui |  |  |
| `disabled_at` | timestamptz | oui |  |  |
| `last_login_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `totp_enabled_at` | timestamptz | oui |  |  |
| `totp_last_step` | integer | oui |  | secret |
| `password_changed_at` | timestamptz | oui |  |  |
| `seen_release` | text | oui |  |  |
| `created_by_organization_id` | uuid | oui |  |  |
| `email_verification_pending` | boolean | non | `false` |  |
| `platform_admin` | boolean | non | `false` |  |
| `notification_phone` | text | oui |  | personnel |
| `platform_purchasing` | boolean | non | `false` |  |
| `username` | text | oui |  | personnel |
| `password_must_change` | boolean | non | `false` | secret |
| `photo_at` | timestamptz | oui |  |  |

Clés étrangères : `created_by_organization_id` → organizations(id), suppression mise à vide.

Index : `users_created_by_organization_id_fk_idx` `btree (created_by_organization_id)` ; `users_email_lower_uq` (unique) `btree (lower(email))` ; `users_pkey` (clé primaire) `btree (id)` ; `users_username_lower_uq` (unique) `btree (lower(username))`.

Déclencheurs : `users_normalize_contacts`.

<a id="structure"></a>

## Structure

Organisations, sociétés, établissements, membres, réglages.

| Table | Rôle | Colonnes | Isolation |
|---|---|---|---|
| [billing_accounts](#t-billing_accounts) | Offre d'un compte : une ligne par organisation. | 8 | RLS par organisation |
| [billing_batches](#t-billing_batches) | Fichier de prélèvements remis à la banque : son contenu ne change plus une fois créé. | 9 | commune |
| [billing_counters](#t-billing_counters) | Dernier numéro de facture de chaque année : incrémenté dans la transaction de la facture, donc sans trou. | 2 | commune |
| [billing_invoices](#t-billing_invoices) | Facture (ou avoir) émise par l'éditeur. | 33 | RLS par organisation |
| [billing_mandates](#t-billing_mandates) | Mandat de prélèvement SEPA signé par une société, avec la preuve de la signature. | 24 | RLS par organisation |
| [billing_settings](#t-billing_settings) | Réglages de l'éditeur (une seule ligne) : sans identifiant créancier ni IBAN, les abonnements restent fermés. | 7 | commune |
| [billing_subscriptions](#t-billing_subscriptions) | Abonnement d'un établissement : engagement d'un an, repris pour un an à chaque date anniversaire. | 12 | RLS par organisation |
| [billing_trials](#t-billing_trials) | Empreintes chiffrées des entreprises qui ont eu une période gratuite : une seule par entreprise, et une dette suit l'entreprise sur un nouveau compte. | 6 | commune |
| [change_marks](#t-change_marks) | Témoins de modification (audit vitesse 360°, chantier 10, tour 29) : une ligne par écriture dans une table suivie, posée par un déclencheur de la base dans la même transaction que l'écriture (`altair_mark_change`, mig… | 7 | RLS par organisation |
| [client_measures](#t-client_measures) | Mesures des vrais utilisateurs (audit performance PERF-15, v0.643) : Core Web Vitals (LCP, INP, CLS, FCP, TTFB) et erreurs du navigateur ou des applis, envoyées par les écrans eux-mêmes (aucun service extérieur). | 8 | commune |
| [companies](#t-companies) | — | 11 | RLS par organisation |
| [company_holdings](#t-company_holdings) | Participations entre sociétés (ex. | 7 | RLS par organisation |
| [dashboard_layouts](#t-dashboard_layouts) | Tableau de bord choisi par chaque membre (fonction de départ, blocs affichés et leur ordre). | 5 | RLS par organisation |
| [establishment_contract_trames](#t-establishment_contract_trames) | Trames de contrats de l'établissement (v0.656, demande de Jonas du 20/12) : chaque établissement dépose ses propres trames Word (un CDI par poste de la liste HCR, zones à compléter en rouge). | 10 | RLS par organisation |
| [establishment_fee_rules](#t-establishment_fee_rules) | Règle de commission d'une plateforme (Uber Eats, Deliveroo, TheFork…) ou de redevance de franchise : taux appliqué aux ventes de l'établissement (toutes, ou celles d'un canal et/ou d'un moyen de paiement), plus un for… | 16 | RLS par organisation |
| [establishment_group_establishments](#t-establishment_group_establishments) | — | 3 | commune |
| [establishment_group_managers](#t-establishment_group_managers) | — | 3 | commune |
| [establishment_groups](#t-establishment_groups) | Groupe d'établissements (v0.343, Admin ALTAIR) : l'administrateur réunit des établissements, même de comptes clients différents, et donne à leurs gérants un seul identifiant qui les ouvre tous (rôle Directeur, limité… | 4 | commune |
| [establishment_regulatory_profiles](#t-establishment_regulatory_profiles) | Profil réglementaire saisi par l'établissement (tous les champs facultatifs ; booléen null = non renseigné). | 21 | RLS par organisation |
| [establishments](#t-establishments) | — | 24 | RLS par organisation |
| [membership_establishments](#t-membership_establishments) | — | 3 | RLS par organisation |
| [memberships](#t-memberships) | — | 9 | RLS par organisation |
| [notification_deliveries](#t-notification_deliveries) | Historique des envois du centre de notifications, canal par canal (cloche, e-mail, push, SMS), et file des push à envoyer. | 18 | RLS par organisation |
| [notification_preferences](#t-notification_preferences) | Préférences par personne, par sujet et par canal (seuls les choix différents du réglage par défaut sont utiles). | 6 | RLS par organisation |
| [notification_templates](#t-notification_templates) | Modèles personnalisés par l'organisation (un par sujet et par canal) ; sans ligne : modèle par défaut. | 7 | RLS par organisation |
| [notifications](#t-notifications) | Notifications dans l'application (cloche de l'en-tête) ; lues quand la personne ouvre la page des notifications. | 9 | RLS par organisation |
| [organizations](#t-organizations) | — | 19 | RLS par organisation |
| [platform_costs](#t-platform_costs) | Coûts d'ALTAIR (serveur, domaine, applications, IA…), saisis par l'administrateur de la plateforme (audit 360°, C14-020). | 9 | commune |
| [platform_incidents](#t-platform_incidents) | Incidents du site ALTAIR (audit 360°, C14-025) : relevés à chaque passe du planificateur, du premier contrôle en défaut au retour à la normale. | 8 | commune |
| [platform_settings](#t-platform_settings) | Réglages de la plateforme (une seule ligne, id = 1), communs à toutes les organisations. | 8 | commune |

<a id="t-billing_accounts"></a>

### billing_accounts

Offre d'un compte : une ligne par organisation.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `offer` | text | non |  |  |
| `free_until` | timestamptz | non |  |  |
| `missing_since` | timestamptz | oui |  |  |
| `alert` | text | oui |  |  |
| `reminders` | jsonb | non | `'{}'::jsonb` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `billing_accounts_pkey` (clé primaire) `btree (organization_id)`.

Contrôles : `billing_accounts_offer_ck` `CHECK ((offer = ANY (ARRAY['lancement'::text, 'essai'::text])))`.

<a id="t-billing_batches"></a>

### billing_batches

Fichier de prélèvements remis à la banque : son contenu ne change plus une fois créé.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `reference` | text | non |  |  |
| `collect_on` | date | non |  |  |
| `count` | integer | non |  |  |
| `total_cents` | bigint | non |  |  |
| `confirmed_at` | timestamptz | oui |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Index : `billing_batches_pkey` (clé primaire) `btree (id)` ; `billing_batches_reference_unique` (unique) `btree (reference)`.

<a id="t-billing_counters"></a>

### billing_counters

Dernier numéro de facture de chaque année : incrémenté dans la transaction de la facture, donc sans trou.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `year` | integer | non |  |  |
| `last` | integer | non |  |  |

Index : `billing_counters_pkey` (clé primaire) `btree (year)`.

<a id="t-billing_invoices"></a>

### billing_invoices

Facture (ou avoir) émise par l'éditeur.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | oui |  |  |
| `account_ref` | uuid | non |  |  |
| `subscription_id` | uuid | oui |  |  |
| `mandate_id` | uuid | oui |  |  |
| `number` | text | non |  |  |
| `kind` | text | non | `'facture'::text` |  |
| `cancels_id` | uuid | oui |  |  |
| `place` | text | non |  |  |
| `buyer` | jsonb | non |  |  |
| `lines` | jsonb | non |  |  |
| `issued_on` | date | non |  |  |
| `due_on` | date | non |  |  |
| `period_start` | date | non |  |  |
| `period_end` | date | non |  |  |
| `ht_cents` | integer | non |  |  |
| `vat_cents` | integer | non |  |  |
| `ttc_cents` | integer | non |  |  |
| `status` | text | non |  |  |
| `batch_id` | uuid | oui |  |  |
| `blocks_from` | timestamptz | oui |  |  |
| `refusal` | text | oui |  |  |
| `declared_at` | timestamptz | oui |  |  |
| `paid_at` | timestamptz | oui |  |  |
| `paid_by` | text | oui |  |  |
| `mailed_at` | timestamptz | oui |  |  |
| `pennylane_id` | bigint | oui |  |  |
| `einvoice_status` | text | oui |  |  |
| `einvoice_sent_at` | timestamptz | oui |  |  |
| `einvoice_error` | text | oui |  |  |
| `einvoice_attempts` | integer | non | `0` |  |
| `einvoice_next_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `batch_id` → billing_batches(id), suppression refusée ; `organization_id` → organizations(id), suppression mise à vide.

Index : `billing_invoices_account_idx` `btree (account_ref)` ; `billing_invoices_batch_idx` `btree (batch_id)` ; `billing_invoices_cancels_uq` (unique) `btree (cancels_id) WHERE (cancels_id IS NOT NULL)` ; `billing_invoices_number_unique` (unique) `btree (number)` ; `billing_invoices_org_idx` `btree (organization_id, issued_on)` ; `billing_invoices_period_uq` (unique) `btree (subscription_id, period_start) WHERE ((kind = 'facture'::text) AND (status <> 'annulee'::text))` ; `billing_invoices_pkey` (clé primaire) `btree (id)` ; `billing_invoices_status_idx` `btree (status)`.

Contrôles : `billing_invoices_kind_ck` `CHECK ((kind = ANY (ARRAY['facture'::text, 'avoir'::text])))` ; `billing_invoices_status_ck` `CHECK ((status = ANY (ARRAY['a-prelever'::text, 'en-banque'::text, 'a-regler'::text, 'payee'::text, 'annulee'::text])))` ; `billing_invoices_total_ck` `CHECK (((ht_cents + vat_cents) = ttc_cents))`.

<a id="t-billing_mandates"></a>

### billing_mandates

Mandat de prélèvement SEPA signé par une société, avec la preuve de la signature.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | oui |  |  |
| `company_id` | uuid | non |  |  |
| `rum` | text | non |  |  |
| `debtor_name` | text | non |  |  |
| `siren` | text | non |  |  |
| `address` | text | non |  | personnel |
| `postal_code` | text | non |  | personnel |
| `city` | text | non |  | personnel |
| `email` | text | non |  | personnel |
| `iban_enc` | text | non |  | secret |
| `iban_last4` | text | non |  |  |
| `creditor_id` | text | non |  |  |
| `signed_at` | timestamptz | non |  |  |
| `signer_name` | text | non |  | personnel |
| `signer_user_id` | uuid | oui |  |  |
| `ip` | text | oui |  | personnel |
| `user_agent` | text | oui |  | personnel |
| `signed_text_enc` | text | non |  | secret |
| `signed_hash` | text | non |  | secret |
| `refusals` | integer | non | `0` |  |
| `mailed_at` | timestamptz | oui |  |  |
| `ended_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression mise à vide.

Index : `billing_mandates_active_uq` (unique) `btree (organization_id, company_id) WHERE (ended_at IS NULL)` ; `billing_mandates_org_idx` `btree (organization_id)` ; `billing_mandates_pkey` (clé primaire) `btree (id)` ; `billing_mandates_rum_unique` (unique) `btree (rum)`.

<a id="t-billing_settings"></a>

### billing_settings

Réglages de l'éditeur (une seule ligne) : sans identifiant créancier ni IBAN, les abonnements restent fermés.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | integer | non | `1` |  |
| `creditor_id` | text | non |  |  |
| `iban_enc` | text | non |  | secret |
| `iban_last4` | text | non |  |  |
| `file_version` | text | non | `'08'::text` |  |
| `pennylane_token_enc` | text | oui |  | secret |
| `updated_at` | timestamptz | non | `now()` |  |

Index : `billing_settings_pkey` (clé primaire) `btree (id)`.

Contrôles : `billing_settings_single_ck` `CHECK ((id = 1))` ; `billing_settings_version_ck` `CHECK ((file_version = ANY (ARRAY['08'::text, '02'::text])))`.

<a id="t-billing_subscriptions"></a>

### billing_subscriptions

Abonnement d'un établissement : engagement d'un an, repris pour un an à chaque date anniversaire.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `company_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `place` | text | non |  |  |
| `price_cents` | integer | non |  |  |
| `starts_on` | date | non |  |  |
| `engaged_until` | date | non |  |  |
| `invoiced_until` | date | oui |  |  |
| `ends_on` | date | oui |  |  |
| `ended_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `billing_subscriptions_live_uq` (unique) `btree (establishment_id) WHERE (ended_at IS NULL)` ; `billing_subscriptions_org_idx` `btree (organization_id)` ; `billing_subscriptions_pkey` (clé primaire) `btree (id)`.

<a id="t-billing_trials"></a>

### billing_trials

Empreintes chiffrées des entreprises qui ont eu une période gratuite : une seule par entreprise, et une dette suit l'entreprise sur un nouveau compte.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `key_hash` | text | non |  | secret |
| `account_ref` | uuid | non |  |  |
| `free_until` | timestamptz | non |  |  |
| `debts` | jsonb | non | `'{}'::jsonb` |  |
| `debt_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Index : `billing_trials_pkey` (clé primaire) `btree (key_hash)`.

<a id="t-change_marks"></a>

### change_marks

Témoins de modification (audit vitesse 360°, chantier 10, tour 29) : une ligne par écriture dans une table suivie, posée par un déclencheur de la base dans la même transaction que l'écriture (`altair_mark_change`, mig…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | bigint | non |  |  |
| `organization_id` | uuid | non |  |  |
| `source` | text | non |  |  |
| `scope` | uuid | oui |  |  |
| `day_from` | date | oui |  |  |
| `day_to` | date | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Index : `change_marks_idx` `btree (organization_id, source, scope, id)` ; `change_marks_pkey` (clé primaire) `btree (id)`.

<a id="t-client_measures"></a>

### client_measures

Mesures des vrais utilisateurs (audit performance PERF-15, v0.643) : Core Web Vitals (LCP, INP, CLS, FCP, TTFB) et erreurs du navigateur ou des applis, envoyées par les écrans eux-mêmes (aucun service extérieur).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `platform` | text | non |  |  |
| `app_version` | text | oui |  |  |
| `route` | text | non |  |  |
| `metric` | text | non |  |  |
| `value` | numeric(12,3) | oui |  |  |
| `message` | text | oui |  | personnel |

Index : `client_measures_pkey` (clé primaire) `btree (id)` ; `client_measures_time_idx` `btree (created_at)`.

Contrôles : `client_measures_message_ck` `CHECK (((message IS NULL) OR (length(message) <= 300)))` ; `client_measures_metric_ck` `CHECK ((metric = ANY (ARRAY['LCP'::text, 'INP'::text, 'CLS'::text, 'FCP'::text, 'TTFB'::text, 'error'::text])))` ; `client_measures_platform_ck` `CHECK ((platform = ANY (ARRAY['web'::text, 'ios'::text, 'android'::text])))` ; `client_measures_route_ck` `CHECK ((length(route) <= 200))`.

<a id="t-companies"></a>

### companies

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `legal_name` | text | non |  |  |
| `legal_form` | text | oui |  |  |
| `siren` | text | oui |  |  |
| `vat_number` | text | oui |  |  |
| `is_holding` | boolean | non | `false` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `hr_settings` | jsonb | oui |  |  |
| `tax_settings` | jsonb | oui |  |  |
| `calendar_settings` | jsonb | oui |  |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `companies_org_id_uq` (unique) `btree (organization_id, id)` ; `companies_pkey` (clé primaire) `btree (id)`.

Contrôles : `companies_siren_ck` `CHECK (((siren IS NULL) OR (siren ~ '^[0-9]{9}$'::text)))`.

<a id="t-company_holdings"></a>

### company_holdings

Participations entre sociétés (ex.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `parent_company_id` | uuid | non |  |  |
| `child_company_id` | uuid | non |  |  |
| `ownership_pct` | numeric(7,4) | non |  |  |
| `since` | date | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `child_company_id` → companies(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `parent_company_id` → companies(id), suppression en cascade.

Index : `company_holdings_child_company_id_fk_idx` `btree (child_company_id)` ; `company_holdings_organization_id_fk_idx` `btree (organization_id)` ; `company_holdings_pkey` (clé primaire) `btree (id)` ; `holdings_pair_uq` (unique) `btree (parent_company_id, child_company_id)`.

Contrôles : `holdings_pct_ck` `CHECK (((ownership_pct > (0)::numeric) AND (ownership_pct <= (100)::numeric)))` ; `holdings_self_ck` `CHECK ((parent_company_id <> child_company_id))`.

<a id="t-dashboard_layouts"></a>

### dashboard_layouts

Tableau de bord choisi par chaque membre (fonction de départ, blocs affichés et leur ordre).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `user_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `preset` | text | non |  |  |
| `blocks` | jsonb | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `dashboard_layouts_organization_id_fk_idx` `btree (organization_id)` ; `dashboard_layouts_user_id_organization_id_pk` (clé primaire) `btree (user_id, organization_id)`.

<a id="t-establishment_contract_trames"></a>

### establishment_contract_trames

Trames de contrats de l'établissement (v0.656, demande de Jonas du 20/12) : chaque établissement dépose ses propres trames Word (un CDI par poste de la liste HCR, zones à compléter en rouge).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `position` | text | non |  |  |
| `trame_title` | text | non |  |  |
| `classification` | text | oui |  |  |
| `file_name` | text | non |  |  |
| `docx` | bytea | non |  |  |
| `uploaded_by` | uuid | oui |  |  |
| `uploaded_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `uploaded_by` → users(id), suppression mise à vide.

Index : `establishment_contract_trames_org_idx` `btree (organization_id)` ; `establishment_contract_trames_pkey` (clé primaire) `btree (id)` ; `establishment_contract_trames_uploaded_by_idx` `btree (uploaded_by)` ; `establishment_contract_trames_uq` (unique) `btree (establishment_id, "position")`.

<a id="t-establishment_fee_rules"></a>

### establishment_fee_rules

Règle de commission d'une plateforme (Uber Eats, Deliveroo, TheFork…) ou de redevance de franchise : taux appliqué aux ventes de l'établissement (toutes, ou celles d'un canal et/ou d'un moyen de paiement), plus un for…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `label` | text | non |  |  |
| `rate_pct` | numeric(5,2) | non | `'0'::numeric` |  |
| `basis` | text | non | `'ttc'::text` |  |
| `match_channel` | text | oui |  |  |
| `match_payment` | text | oui |  |  |
| `fixed_monthly_ht` | numeric(19,4) | oui |  |  |
| `valid_from` | date | non |  |  |
| `valid_to` | date | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `establishment_fee_rules_created_by_fkx` `btree (created_by)` ; `establishment_fee_rules_est_idx` `btree (organization_id, establishment_id)` ; `establishment_fee_rules_establishment_id_fk_idx` `btree (establishment_id)` ; `establishment_fee_rules_pkey` (clé primaire) `btree (id)`.

Contrôles : `establishment_fee_rules_basis_ck` `CHECK ((basis = ANY (ARRAY['ttc'::text, 'ht'::text])))` ; `establishment_fee_rules_channel_ck` `CHECK (((match_channel IS NULL) OR (match_channel = ANY (ARRAY['sur_place'::text, 'emporter'::text, 'livraison'::text, 'click_collect'::text, 'autre'::text]))))` ; `establishment_fee_rules_dates_ck` `CHECK (((valid_to IS NULL) OR (valid_to >= valid_from)))` ; `establishment_fee_rules_fixed_ck` `CHECK (((fixed_monthly_ht IS NULL) OR (fixed_monthly_ht >= (0)::numeric)))` ; `establishment_fee_rules_kind_ck` `CHECK ((kind = ANY (ARRAY['plateforme'::text, 'franchise'::text])))` ; `establishment_fee_rules_label_ck` `CHECK (((char_length(label) >= 1) AND (char_length(label) <= 80)))` ; `establishment_fee_rules_rate_ck` `CHECK (((rate_pct >= (0)::numeric) AND (rate_pct < (100)::numeric)))`.

<a id="t-establishment_group_establishments"></a>

### establishment_group_establishments

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `group_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `created_at` | timestamptz | oui | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `group_id` → establishment_groups(id), suppression en cascade.

Index : `establishment_group_establishments_est_idx` `btree (establishment_id)` ; `establishment_group_establishments_group_id_establishment_id_pk` (clé primaire) `btree (group_id, establishment_id)`.

<a id="t-establishment_group_managers"></a>

### establishment_group_managers

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `group_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `group_id` → establishment_groups(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `establishment_group_managers_group_id_user_id_pk` (clé primaire) `btree (group_id, user_id)` ; `establishment_group_managers_user_idx` `btree (user_id)`.

<a id="t-establishment_groups"></a>

### establishment_groups

Groupe d'établissements (v0.343, Admin ALTAIR) : l'administrateur réunit des établissements, même de comptes clients différents, et donne à leurs gérants un seul identifiant qui les ouvre tous (rôle Directeur, limité…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `name` | text | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide.

Index : `establishment_groups_created_by_fkx` `btree (created_by)` ; `establishment_groups_pkey` (clé primaire) `btree (id)`.

<a id="t-establishment_regulatory_profiles"></a>

### establishment_regulatory_profiles

Profil réglementaire saisi par l'établissement (tous les champs facultatifs ; booléen null = non renseigné).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `on_site` | boolean | oui |  |  |
| `takeaway` | boolean | oui |  |  |
| `delivery` | boolean | oui |  |  |
| `seating_capacity` | integer | oui |  |  |
| `erp_category` | text | oui |  |  |
| `erp_type` | text | oui |  |  |
| `headcount_declared` | integer | oui |  |  |
| `alcohol_licence` | text | oui |  |  |
| `terrace` | boolean | oui |  |  |
| `music` | boolean | oui |  |  |
| `cameras` | boolean | oui |  |  |
| `fryer` | boolean | oui |  |  |
| `minors_employed` | boolean | oui |  |  |
| `foreign_workers` | boolean | oui |  |  |
| `franchise` | boolean | oui |  |  |
| `notes` | text | oui |  | personnel |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `establishment_regulatory_profiles_org_idx` `btree (organization_id)` ; `establishment_regulatory_profiles_pkey` (clé primaire) `btree (establishment_id)` ; `establishment_regulatory_profiles_updated_by_fkx` `btree (updated_by)`.

Contrôles : `establishment_regulatory_profiles_counts_ck` `CHECK ((((seating_capacity IS NULL) OR (seating_capacity >= 0)) AND ((headcount_declared IS NULL) OR (headcount_declared >= 0))))` ; `establishment_regulatory_profiles_erp_ck` `CHECK (((erp_category IS NULL) OR (erp_category = ANY (ARRAY['1'::text, '2'::text, '3'::text, '4'::text, '5'::text]))))` ; `establishment_regulatory_profiles_licence_ck` `CHECK (((alcohol_licence IS NULL) OR (alcohol_licence = ANY (ARRAY['aucune'::text, 'petite_licence_restaurant'::text, 'licence_restaurant'::text, 'licence_3'::text, 'licence_4'::text, 'petite_licence_emporter'::text, 'licence_emporter'::text, 'inconnue'::text]))))`.

<a id="t-establishments"></a>

### establishments

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `company_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `kind` | text | non | `'restaurant'::text` |  |
| `address_line` | text | oui |  | personnel |
| `postal_code` | text | oui |  | personnel |
| `city` | text | oui |  | personnel |
| `country` | text | non | `'FR'::text` |  |
| `timezone` | text | non | `'Europe/Paris'::text` |  |
| `currency` | text | non | `'EUR'::text` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `siret` | text | oui |  |  |
| `ape_code` | text | oui |  |  |
| `idcc` | text | oui |  |  |
| `hour_bank` | boolean | non | `false` |  |
| `restaurant_style` | text | oui |  |  |
| `planning_favorite_absences` | text[] | non | `ARRAY['repos_hebdo'::text]` |  |
| `planning_signature_auto` | text | oui |  | personnel |
| `planning_signature_auto_last` | date | oui |  |  |
| `contact_email` | text | oui |  | personnel |
| `contact_phone` | text | oui |  | personnel |
| `weather_place` | text | oui |  |  |
| `weather_address` | text | oui |  | personnel |

Clés étrangères : `company_id` → companies(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, company_id` → companies(organization_id, id), suppression aucune action.

Index : `establishments_company_id_fk_idx` `btree (company_id)` ; `establishments_id_org_uq` (unique) `btree (id, organization_id)` ; `establishments_org_idx` `btree (organization_id)` ; `establishments_pkey` (clé primaire) `btree (id)`.

Contrôles : `establishments_kind_ck` `CHECK ((kind = ANY (ARRAY['restaurant'::text, 'brasserie'::text, 'rapide'::text, 'cafe'::text, 'bar'::text, 'autre'::text])))` ; `establishments_signature_auto_ck` `CHECK (((planning_signature_auto IS NULL) OR (planning_signature_auto = ANY (ARRAY['semaine'::text, 'mois'::text]))))`.

Déclencheurs : `establishments_normalize_contacts`.

<a id="t-membership_establishments"></a>

### membership_establishments

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `membership_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `created_at` | timestamptz | oui | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `membership_id` → memberships(id), suppression en cascade.

Index : `membership_establishments_establishment_id_fk_idx` `btree (establishment_id)` ; `membership_establishments_membership_id_establishment_id_pk` (clé primaire) `btree (membership_id, establishment_id)`.

<a id="t-memberships"></a>

### memberships

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `user_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `role` | member_role | non |  |  |
| `all_establishments` | boolean | non | `true` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `permissions_added` | text[] | non | `'{}'::text[]` |  |
| `permissions_removed` | text[] | non | `'{}'::text[]` |  |
| `via_group` | boolean | non | `false` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `memberships_organization_id_fk_idx` `btree (organization_id)` ; `memberships_pkey` (clé primaire) `btree (id)` ; `memberships_user_org_uq` (unique) `btree (user_id, organization_id)`.

<a id="t-notification_deliveries"></a>

### notification_deliveries

Historique des envois du centre de notifications, canal par canal (cloche, e-mail, push, SMS), et file des push à envoyer.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | oui |  |  |
| `category` | text | non |  |  |
| `channel` | text | non |  |  |
| `status` | text | non |  |  |
| `title` | text | non |  |  |
| `payload` | jsonb | oui |  |  |
| `notification_id` | uuid | oui |  |  |
| `email_outbox_id` | uuid | oui |  |  |
| `push_subscription_id` | uuid | oui |  |  |
| `target` | text | oui |  |  |
| `provider` | text | oui |  |  |
| `attempts` | integer | non | `0` |  |
| `error` | text | oui |  |  |
| `next_attempt_at` | timestamptz | oui |  |  |
| `sent_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `email_outbox_id` → email_outbox(id), suppression mise à vide ; `notification_id` → notifications(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, email_outbox_id` → email_outbox(organization_id, id), suppression mise à vide ; `organization_id, notification_id` → notifications(organization_id, id), suppression mise à vide ; `organization_id, push_subscription_id` → push_subscriptions(organization_id, id), suppression mise à vide ; `push_subscription_id` → push_subscriptions(id), suppression mise à vide ; `user_id` → users(id), suppression en cascade.

Index : `notification_deliveries_email_outbox_id_fk_idx` `btree (email_outbox_id)` ; `notification_deliveries_notification_id_fk_idx` `btree (notification_id)` ; `notification_deliveries_org_idx` `btree (organization_id, created_at)` ; `notification_deliveries_pending_idx` `btree (channel, status)` ; `notification_deliveries_pkey` (clé primaire) `btree (id)` ; `notification_deliveries_push_subscription_id_fk_idx` `btree (push_subscription_id)` ; `notification_deliveries_user_id_fkx` `btree (user_id)` ; `notification_deliveries_user_idx` `btree (organization_id, user_id, created_at)`.

Contrôles : `notification_deliveries_channel_ck` `CHECK ((channel = ANY (ARRAY['in_app'::text, 'email'::text, 'push'::text, 'sms'::text])))` ; `notification_deliveries_status_ck` `CHECK ((status = ANY (ARRAY['envoye'::text, 'en_attente'::text, 'echec'::text, 'simule'::text, 'desactive'::text, 'indisponible'::text])))`.

<a id="t-notification_preferences"></a>

### notification_preferences

Préférences par personne, par sujet et par canal (seuls les choix différents du réglage par défaut sont utiles).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `category` | text | non |  |  |
| `channel` | text | non |  |  |
| `enabled` | boolean | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `notification_preferences_organization_id_user_id_category_chann` (clé primaire) `btree (organization_id, user_id, category, channel)` ; `notification_preferences_user_id_fkx` `btree (user_id)`.

Contrôles : `notification_preferences_channel_ck` `CHECK ((channel = ANY (ARRAY['in_app'::text, 'email'::text, 'push'::text, 'sms'::text])))`.

<a id="t-notification_templates"></a>

### notification_templates

Modèles personnalisés par l'organisation (un par sujet et par canal) ; sans ligne : modèle par défaut.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `category` | text | non |  |  |
| `channel` | text | non |  |  |
| `subject` | text | non | `''::text` |  |
| `body` | text | non |  | personnel |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `notification_templates_organization_id_category_channel_pk` (clé primaire) `btree (organization_id, category, channel)` ; `notification_templates_updated_by_fkx` `btree (updated_by)`.

Contrôles : `notification_templates_channel_ck` `CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text])))`.

<a id="t-notifications"></a>

### notifications

Notifications dans l'application (cloche de l'en-tête) ; lues quand la personne ouvre la page des notifications.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `title` | text | non |  |  |
| `body` | text | oui |  | personnel |
| `href` | text | oui |  |  |
| `read_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `notifications_id_org_uq` (unique) `btree (id, organization_id)` ; `notifications_pkey` (clé primaire) `btree (id)` ; `notifications_user_id_fkx` `btree (user_id)` ; `notifications_user_idx` `btree (organization_id, user_id, read_at, created_at)`.

Contrôles : `notifications_kind_ck` `CHECK ((kind ~ '^\S{1,80}$'::text))`.

<a id="t-organizations"></a>

### organizations

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `name` | text | non |  |  |
| `slug` | text | non |  |  |
| `is_demo` | boolean | non | `false` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `stock_valuation` | text | non | `'dernier_prix'::text` |  |
| `require_mfa` | boolean | non | `false` |  |
| `created_via` | text | oui |  |  |
| `onboarding_dismissed_at` | timestamptz | oui |  |  |
| `is_test` | boolean | non | `false` |  |
| `suspended_at` | timestamptz | oui |  |  |
| `onboarding_skipped` | jsonb | non | `'[]'::jsonb` |  |
| `module_packs` | jsonb | non | `'["haccp", "rh", "achats"]'::jsonb` |  |
| `deleted_at` | timestamptz | oui |  |  |
| `platform_suppliers_restricted` | boolean | non | `false` |  |
| `modules_chosen_at` | timestamptz | oui | `now()` |  |
| `closure_requested_at` | timestamptz | oui |  |  |
| `closure_requested_by` | uuid | oui |  |  |
| `service_stopped_at` | timestamptz | oui |  |  |

Index : `organizations_pkey` (clé primaire) `btree (id)` ; `organizations_slug_unique` (unique) `btree (slug)`.

Contrôles : `organizations_demo_or_test_ck` `CHECK ((NOT (is_demo AND is_test)))` ; `organizations_stock_valuation_ck` `CHECK ((stock_valuation = ANY (ARRAY['dernier_prix'::text, 'cump'::text, 'fifo'::text])))`.

<a id="t-platform_costs"></a>

### platform_costs

Coûts d'ALTAIR (serveur, domaine, applications, IA…), saisis par l'administrateur de la plateforme (audit 360°, C14-020).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `label` | text | non |  |  |
| `category` | text | non |  |  |
| `amount` | numeric(19,4) | non |  |  |
| `period` | text | non |  |  |
| `started_on` | date | non |  |  |
| `ended_on` | date | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide.

Index : `platform_costs_created_by_fkx` `btree (created_by)` ; `platform_costs_pkey` (clé primaire) `btree (id)`.

Contrôles : `platform_costs_amount_ck` `CHECK ((amount >= (0)::numeric))` ; `platform_costs_category_ck` `CHECK ((category = ANY (ARRAY['serveur'::text, 'domaine'::text, 'emails'::text, 'applications'::text, 'ia'::text, 'autre'::text])))` ; `platform_costs_dates_ck` `CHECK (((ended_on IS NULL) OR (ended_on >= started_on)))` ; `platform_costs_period_ck` `CHECK ((period = ANY (ARRAY['mois'::text, 'an'::text])))`.

<a id="t-platform_incidents"></a>

### platform_incidents

Incidents du site ALTAIR (audit 360°, C14-025) : relevés à chaque passe du planificateur, du premier contrôle en défaut au retour à la normale.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `code` | text | non |  |  |
| `label` | text | non |  |  |
| `status` | text | non |  |  |
| `detail` | text | non |  |  |
| `started_at` | timestamptz | non |  |  |
| `ended_at` | timestamptz | oui |  |  |
| `notified_at` | timestamptz | oui |  |  |

Index : `platform_incidents_open_uq` (unique) `btree (code) WHERE (ended_at IS NULL)` ; `platform_incidents_pkey` (clé primaire) `btree (id)` ; `platform_incidents_started_idx` `btree (started_at)`.

Contrôles : `platform_incidents_status_ck` `CHECK ((status = ANY (ARRAY['attention'::text, 'panne'::text])))`.

<a id="t-platform_settings"></a>

### platform_settings

Réglages de la plateforme (une seule ligne, id = 1), communs à toutes les organisations.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | integer | non | `1` |  |
| `signup_open` | boolean | non | `true` |  |
| `mail_organization_id` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `updated_by` | uuid | oui |  |  |
| `vapid_public_key` | text | oui |  |  |
| `vapid_private_enc` | text | oui |  | secret |
| `promotion` | jsonb | oui |  |  |

Clés étrangères : `mail_organization_id` → organizations(id), suppression mise à vide ; `updated_by` → users(id), suppression mise à vide.

Index : `platform_settings_mail_organization_id_fk_idx` `btree (mail_organization_id)` ; `platform_settings_pkey` (clé primaire) `btree (id)` ; `platform_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `platform_settings_single_ck` `CHECK ((id = 1))`.

<a id="rh"></a>

## RH et planning

Salariés, contrats, planning, pointage, paie (export).

| Table | Rôle | Colonnes | Isolation |
|---|---|---|---|
| [absence_requests](#t-absence_requests) | Demande d'absence faite par un salarié depuis son espace ; acceptée, elle pose l'absence au planning. | 14 | RLS par organisation |
| [candidates](#t-candidates) | Candidat : suivi par étape jusqu'à l'embauche (fiche salarié créée) ou au refus. | 20 | RLS par organisation |
| [clock_event_photos](#t-clock_event_photos) | Photo prise par la borne au moment du pointage (facultative), effacée après 31 jours. | 5 | RLS par organisation |
| [clock_event_signatures](#t-clock_event_signatures) | Signature au doigt sur la borne au moment du pointage (émargement, v0.176) : PNG, responsable seulement, effacée après 31 jours. | 5 | RLS par organisation |
| [clock_events](#t-clock_events) | Pointages : heure posée par le serveur (borne en ligne), par la tablette (hors ligne, à valider) ou saisie par un responsable avec motif. | 18 | RLS par organisation |
| [clock_qr_settings](#t-clock_qr_settings) | Pointage par QR code (v0.63.0) : la borne affiche un code qui change toutes les 30 secondes ; le salarié le scanne avec son téléphone, connecté à son espace. | 15 | RLS par organisation |
| [employee_availabilities](#t-employee_availabilities) | Disponibilités habituelles d'un salarié (v0.211), une ligne par jour de la semaine (1 = lundi … 7 = dimanche). | 10 | RLS par organisation |
| [employee_contracts](#t-employee_contracts) | Contrat de travail (et ses avenants : un avenant crée une nouvelle ligne liée au contrat d'origine). | 31 | RLS par organisation |
| [employee_files](#t-employee_files) | Fichiers du salarié déposés par la direction (bulletins de paie, pièces, documents). | 15 | RLS par organisation |
| [employee_health_coverages](#t-employee_health_coverages) | Mutuelle d'entreprise (v0.211) : adhésion ou dispense d'un salarié, rattachée à un contrat, avec sa période de couverture. | 14 | RLS par organisation |
| [employee_reviews](#t-employee_reviews) | Entretien (annuel, professionnel, état des lieux à 6 ans, fin de période d'essai) : prévu puis réalisé avec son compte rendu. | 25 | RLS par organisation |
| [employee_signatures](#t-employee_signatures) | Signature du salarié (v0.272) : tracée une seule fois dans « Mon planning », puis apposée à chaque clic « Je signe » (demande du porteur : une seule signature, la même partout). | 9 | RLS par organisation |
| [employee_skills](#t-employee_skills) | Niveau d'un salarié sur une compétence : 0 non formé, 1 en formation, 2 autonome, 3 confirmé, 4 référent (forme les autres). | 7 | RLS par organisation |
| [employee_trainings](#t-employee_trainings) | Formation d'un salarié (prévue ou réalisée), avec échéance de recyclage et attestation (fichier du salarié). | 18 | RLS par organisation |
| [employee_transport_allowances](#t-employee_transport_allowances) | Indemnités de transport mensuelles (v0.211) : abonnement transports publics, forfait mobilités durables, prime de transport… | 10 | RLS par organisation |
| [employee_transport_passes](#t-employee_transport_passes) | Titres de transport public (audit RH du 20/12, Navigo et transports) : un abonnement avec son prix, sa période couverte, son justificatif et sa vérification. | 17 | RLS par organisation |
| [employee_transport_requests](#t-employee_transport_requests) | Demandes de justificatif de transport envoyées au salarié (une par salarié et par mois au plus, jamais si un titre valable existe) et sa réponse « Je n'ai plus d'abonnement ». | 9 | RLS par organisation |
| [employees](#t-employees) | Salarié (ou dirigeant) d'un établissement. | 42 | RLS par organisation |
| [employer_signatures](#t-employer_signatures) | Signature de l'employeur tracée une fois à l'écran (PNG, 100 Ko au plus), apposée sur les documents RH générés (v0.101). | 10 | RLS par organisation |
| [hour_bank_adjustments](#t-hour_bank_adjustments) | Bande d'heures : corrections et reports d'une année sur la suivante (v0.295, sous-menu RH). | 11 | RLS par organisation |
| [hygiene_rule_signatures](#t-hygiene_rule_signatures) | Règles d'hygiène du personnel signées à l'écran (v0.387, HACCP › Personnel) : texte signé gardé tel quel avec la signature (preuve), une ligne par signature (jamais modifiée). | 11 | RLS par organisation |
| [job_openings](#t-job_openings) | Poste à pourvoir (recrutement). | 14 | RLS par organisation |
| [job_sheets](#t-job_sheets) | Fiche de poste (Administratif, v0.801) : une fiche par métier et par établissement, écrite dans ALTAIR (`mission` et `sections`) ou importée en PDF (chiffré). | 15 | RLS par organisation |
| [leave_adjustments](#t-leave_adjustments) | Reprise ou correction d'un compteur (secours) : solde repris d'un ancien logiciel ou d'un bulletin, régularisation. | 9 | RLS par organisation |
| [leave_settings](#t-leave_settings) | Réglages des compteurs de congés d'un établissement (absence de ligne = jours ouvrables, heures sup payées). | 6 | RLS par organisation |
| [onboarding_items](#t-onboarding_items) | Parcours d'intégration d'un salarié : une ligne par étape, cochée à la main ou constatée automatiquement. | 12 | RLS par organisation |
| [onboarding_steps](#t-onboarding_steps) | Modèle d'intégration de l'organisation : étapes proposées à chaque nouvel arrivant (équipe vide = toutes les équipes). | 9 | RLS par organisation |
| [payroll_bonuses](#t-payroll_bonuses) | Primes (v0.135, FIN-PAYROLL-014) : montant brut versé à un salarié à une date (prime de fin d'année, d'objectif, exceptionnelle…). | 9 | RLS par organisation |
| [payroll_deductions](#t-payroll_deductions) | Acomptes et saisies sur salaire (v0.267), repris dans l'export du mois pour la ou le comptable. | 19 | RLS par organisation |
| [payroll_month_closings](#t-payroll_month_closings) | Fin de mois envoyée à la comptable (v0.390) : photo des variables de paie d'un établissement pour un mois, à la date de l'envoi. | 10 | RLS par organisation |
| [payroll_parameters](#t-payroll_parameters) | Paramètres de masse salariale chargée estimée (v0.82, FIN-PAYROLL-002 et 004), versionnés par établissement : le tableau de bord et les rapports recalculent N-1 et N-2, une valeur unique appliquerait le taux d'aujourd… | 19 | RLS par organisation |
| [payslip_batches](#t-payslip_batches) | Bulletins en un seul dépôt (v0.400) : le PDF de paie du mois (tous les salariés) déposé par la direction ou le comptable, découpé page par page avant d'être rangé dans le dossier de chaque salarié (employee_files, cat… | 16 | RLS par organisation |
| [planning_absences](#t-planning_absences) | Journée non travaillée au planning : repos, congé, absence (une ligne par jour, demi-journée possible). | 9 | RLS par organisation |
| [planning_day_budgets](#t-planning_day_budgets) | Ventes budgétées HT d'un jour (bandeau du planning, v0.134) : saisie facultative, sinon déduites de la semaine, du budget du mois ou de N-1. | 7 | RLS par organisation |
| [planning_day_notes](#t-planning_day_notes) | Note du jour au planning (livraison, événement, privatisation…), visible de l'équipe une fois la semaine publiée. | 7 | RLS par organisation |
| [planning_notices](#t-planning_notices) | Dernière version du planning envoyée à chaque salarié pour une semaine publiée (v0.395) : ses lignes (jour : horaires ou absence) et les jours changés par rapport à l'envoi précédent. | 8 | RLS par organisation |
| [planning_rest_prefills](#t-planning_rest_prefills) | Repos hebdomadaire prérempli d'après les disponibilités de la fiche salarié (v0.318) : un jour déjà traité n'est plus jamais prérempli, pour que le repos reste librement déplaçable ou supprimable au planning. | 5 | RLS par organisation |
| [planning_signature_requests](#t-planning_signature_requests) | Envois à signer (v0.272) : le responsable envoie une semaine terminée ou un mois entier à signer ; le salarié reçoit un e-mail et signe la période en une fois dans « Mon planning ». | 11 | RLS par organisation |
| [planning_signatures](#t-planning_signatures) | Signature du planning de la semaine par le salarié (v0.267) : une par salarié et par semaine publiée. | 13 | RLS par organisation |
| [planning_weeks](#t-planning_weeks) | Publication d'une semaine de planning par établissement (semaine = lundi). | 12 | RLS par organisation |
| [sales_guides](#t-sales_guides) | Étapes de vente de l'établissement et réglages du QCM (Administratif, v0.804). | 14 | RLS par organisation |
| [sales_quiz_answers](#t-sales_quiz_answers) | Réponses d'un salarié à un QCM, une seule fois. | 8 | RLS par organisation |
| [sales_quizzes](#t-sales_quizzes) | QCM d'un jour donné : questions figées à la première ouverture (la bonne réponse est en premier). | 8 | RLS par organisation |
| [shift_templates](#t-shift_templates) | Shifts prédéfinis d'un établissement (Matin 10:00–15:00…) pour planifier en un clic ou par glisser-déposer. | 16 | RLS par organisation |
| [shifts](#t-shifts) | Shift planifié (lot 4, étape 2). | 23 | RLS par organisation |
| [signature_requests](#t-signature_requests) | Signature électronique simple d'un document RH par le salarié : lien personnel envoyé par e-mail (SHA-256 du jeton en base), code à usage unique envoyé à la même adresse, document figé à l'envoi (empreinte SHA-256), j… | 34 | RLS par organisation |
| [skills](#t-skills) | Compétence du référentiel de l'organisation (équipe vide = toutes). | 7 | RLS par organisation |
| [staff_meals](#t-staff_meals) | Repas du personnel saisi depuis la fiche technique du plat : offert, au coût de revient ou à prix libre, par bénéficiaire. | 21 | RLS par organisation |

<a id="t-absence_requests"></a>

### absence_requests

Demande d'absence faite par un salarié depuis son espace ; acceptée, elle pose l'absence au planning.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `kind` | text | non |  | personnel |
| `part` | text | non | `'journee'::text` |  |
| `start_date` | date | non |  |  |
| `end_date` | date | non |  |  |
| `comment` | text | oui |  | personnel |
| `status` | text | non | `'en_attente'::text` |  |
| `decided_by` | uuid | oui |  |  |
| `decided_at` | timestamptz | oui |  |  |
| `decision_note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `decided_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade.

Index : `absence_requests_created_by_fkx` `btree (created_by)` ; `absence_requests_decided_by_fkx` `btree (decided_by)` ; `absence_requests_emp_idx` `btree (employee_id)` ; `absence_requests_organization_id_fk_idx` `btree (organization_id)` ; `absence_requests_pkey` (clé primaire) `btree (id)`.

Contrôles : `absence_requests_dates_ck` `CHECK ((end_date >= start_date))` ; `absence_requests_kind_ck` `CHECK ((kind = ANY (ARRAY['repos_hebdo'::text, 'conge_paye'::text, 'maladie'::text, 'evenement_familial'::text, 'sans_solde'::text, 'indisponibilite'::text, 'recuperation'::text, 'ferie'::text, 'formation'::text, 'absence_injustifiee'::text, 'absence_justifiee'::text, 'accident_trajet'::text, 'accident_travail'::text, 'chomage_partiel'::text, 'conge_parental'::text, 'conge_maternite'::text, 'conge_paternite'::text, 'conge_naissance'::text, 'examen'::text, 'repos_comp_nuit'::text, 'recup_ferie'::text, 'visite_medicale'::text, 'recup_bande'::text, 'maladie_pro'::text, 'temps_partiel_therapeutique'::text, 'conge_naissance_supp'::text, 'conge_adoption'::text, 'enfant_malade'::text, 'presence_parentale'::text, 'proche_aidant'::text, 'mise_a_pied'::text, 'greve'::text])))` ; `absence_requests_status_ck` `CHECK ((status = ANY (ARRAY['en_attente'::text, 'acceptee'::text, 'refusee'::text, 'annulee'::text])))`.

<a id="t-candidates"></a>

### candidates

Candidat : suivi par étape jusqu'à l'embauche (fiche salarié créée) ou au refus.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `job_opening_id` | uuid | oui |  |  |
| `first_name` | text | non |  | personnel |
| `last_name` | text | non |  | personnel |
| `email` | text | oui |  | personnel |
| `phone` | text | oui |  | personnel |
| `source` | text | non | `'autre'::text` |  |
| `stage` | text | non | `'nouveau'::text` |  |
| `stage_changed_at` | timestamptz | non | `now()` |  |
| `interview_at` | timestamptz | oui |  |  |
| `rating` | smallint | oui |  | personnel |
| `notes` | text | oui |  | personnel |
| `refusal_reason` | text | oui |  | personnel |
| `employee_id` | uuid | oui |  |  |
| `last_contact_at` | timestamptz | non | `now()` |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `job_opening_id` → job_openings(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, job_opening_id` → job_openings(organization_id, id), suppression mise à vide.

Index : `candidates_created_by_fkx` `btree (created_by)` ; `candidates_employee_id_fk_idx` `btree (employee_id)` ; `candidates_establishment_id_fk_idx` `btree (establishment_id)` ; `candidates_opening_idx` `btree (job_opening_id)` ; `candidates_org_idx` `btree (organization_id, establishment_id, stage)` ; `candidates_pkey` (clé primaire) `btree (id)`.

Contrôles : `candidates_rating_ck` `CHECK (((rating IS NULL) OR ((rating >= 1) AND (rating <= 5))))` ; `candidates_source_ck` `CHECK ((source = ANY (ARRAY['indeed'::text, 'france_travail'::text, 'site'::text, 'reseaux'::text, 'cooptation'::text, 'spontanee'::text, 'ecole'::text, 'autre'::text])))` ; `candidates_stage_ck` `CHECK ((stage = ANY (ARRAY['nouveau'::text, 'preselection'::text, 'entretien'::text, 'essai'::text, 'offre'::text, 'embauche'::text, 'refuse'::text, 'desiste'::text])))`.

Déclencheurs : `candidates_normalize_contacts`.

<a id="t-clock_event_photos"></a>

### clock_event_photos

Photo prise par la borne au moment du pointage (facultative), effacée après 31 jours.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `event_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `mime` | text | non |  |  |
| `data` | bytea | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `event_id` → clock_events(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, event_id` → clock_events(organization_id, id), suppression en cascade.

Index : `clock_event_photos_org_idx` `btree (organization_id, created_at)` ; `clock_event_photos_pkey` (clé primaire) `btree (event_id)`.

Contrôles : `clock_event_photos_size_ck` `CHECK ((octet_length(data) <= 307200))`.

<a id="t-clock_event_signatures"></a>

### clock_event_signatures

Signature au doigt sur la borne au moment du pointage (émargement, v0.176) : PNG, responsable seulement, effacée après 31 jours.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `event_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `mime` | text | non |  |  |
| `data` | bytea | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `event_id` → clock_events(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, event_id` → clock_events(organization_id, id), suppression en cascade.

Index : `clock_event_signatures_org_idx` `btree (organization_id, created_at)` ; `clock_event_signatures_pkey` (clé primaire) `btree (event_id)`.

Contrôles : `clock_event_signatures_size_ck` `CHECK ((octet_length(data) <= 61440))`.

<a id="t-clock_events"></a>

### clock_events

Pointages : heure posée par le serveur (borne en ligne), par la tablette (hors ligne, à valider) ou saisie par un responsable avec motif.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `at` | timestamptz | non |  |  |
| `day` | date | non |  |  |
| `source` | text | non |  |  |
| `status` | text | non | `'ok'::text` |  |
| `reason` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `reviewed_by` | uuid | oui |  |  |
| `reviewed_at` | timestamptz | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `geo_distance_m` | integer | oui |  |  |
| `geo_accuracy_m` | integer | oui |  |  |
| `meal_taken` | boolean | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `reviewed_by` → users(id), suppression aucune action.

Index : `clock_events_a_valider_idx` `btree (establishment_id, day) WHERE (status = 'a_valider'::text)` ; `clock_events_created_by_fkx` `btree (created_by)` ; `clock_events_emp_day_idx` `btree (employee_id, day, at)` ; `clock_events_est_day_idx` `btree (establishment_id, day)` ; `clock_events_id_org_uq` (unique) `btree (id, organization_id)` ; `clock_events_org_day_idx` `btree (organization_id, day)` ; `clock_events_pkey` (clé primaire) `btree (id)` ; `clock_events_reviewed_by_fkx` `btree (reviewed_by)`.

Contrôles : `clock_events_kind_ck` `CHECK ((kind = ANY (ARRAY['in'::text, 'break_start'::text, 'break_end'::text, 'out'::text])))` ; `clock_events_source_ck` `CHECK ((source = ANY (ARRAY['borne'::text, 'manuel'::text, 'hors_ligne'::text, 'qr'::text, 'telephone'::text])))` ; `clock_events_status_ck` `CHECK ((status = ANY (ARRAY['ok'::text, 'a_valider'::text, 'annule'::text])))`.

Déclencheurs : `clock_events_guard`, `clock_events_mark_delete`, `clock_events_mark_insert`, `clock_events_mark_update`, `clock_events_no_truncate`.

<a id="t-clock_qr_settings"></a>

### clock_qr_settings

Pointage par QR code (v0.63.0) : la borne affiche un code qui change toutes les 30 secondes ; le salarié le scanne avec son téléphone, connecté à son espace.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `enabled` | boolean | non | `false` |  |
| `secret` | text | non |  | secret |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `phone_enabled` | boolean | non | `false` |  |
| `geo_lat` | numeric(9,6) | oui |  | personnel |
| `geo_lng` | numeric(9,6) | oui |  | personnel |
| `geo_radius_m` | integer | oui |  |  |
| `auto_apply` | boolean | non | `false` |  |
| `auto_apply_by` | uuid | oui |  |  |
| `auto_applied_day` | date | oui |  |  |
| `pin_by_employee` | boolean | non | `false` |  |
| `photo_mode` | text | non | `'hasard'::text` |  |

Clés étrangères : `auto_apply_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `clock_qr_settings_auto_apply_by_fkx` `btree (auto_apply_by)` ; `clock_qr_settings_organization_id_fk_idx` `btree (organization_id)` ; `clock_qr_settings_pkey` (clé primaire) `btree (establishment_id)` ; `clock_qr_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `clock_qr_settings_photo_mode_ck` `CHECK ((photo_mode = ANY (ARRAY['jamais'::text, 'hasard'::text, 'toujours'::text])))`.

<a id="t-employee_availabilities"></a>

### employee_availabilities

Disponibilités habituelles d'un salarié (v0.211), une ligne par jour de la semaine (1 = lundi … 7 = dimanche).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `weekday` | integer | non |  |  |
| `status` | text | non |  |  |
| `from_time` | text | oui |  |  |
| `to_time` | text | oui |  |  |
| `note` | text | oui |  | personnel |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade.

Index : `employee_availabilities_org_idx` `btree (organization_id, employee_id)` ; `employee_availabilities_pkey` (clé primaire) `btree (id)` ; `employee_availabilities_uq` (unique) `btree (employee_id, weekday)`.

Contrôles : `employee_availabilities_status_ck` `CHECK ((status = ANY (ARRAY['disponible'::text, 'partiel'::text, 'indisponible'::text])))` ; `employee_availabilities_time_ck` `CHECK (((status <> 'partiel'::text) OR ((from_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (to_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (from_time <> to_time))))` ; `employee_availabilities_weekday_ck` `CHECK (((weekday >= 1) AND (weekday <= 7)))`.

<a id="t-employee_contracts"></a>

### employee_contracts

Contrat de travail (et ses avenants : un avenant crée une nouvelle ligne liée au contrat d'origine).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `amends_id` | uuid | oui |  |  |
| `kind` | text | non |  |  |
| `start_date` | date | non |  |  |
| `end_date` | date | oui |  |  |
| `trial_end_date` | date | oui |  |  |
| `position` | text | non |  |  |
| `level` | text | oui |  |  |
| `step` | text | oui |  |  |
| `category` | text | non | `'employe'::text` |  |
| `weekly_hours` | numeric(6,2) | oui |  |  |
| `hourly_rate_gross` | numeric(12,4) | oui |  | personnel |
| `monthly_gross` | numeric(19,4) | oui |  | personnel |
| `cdd_reason` | text | oui |  | personnel |
| `replaced_person` | text | oui |  | personnel |
| `meal_benefit` | text | oui |  |  |
| `end_reason` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `dpae_status` | text | oui |  |  |
| `dpae_declared_on` | date | oui |  |  |
| `dpae_reference` | text | oui |  |  |
| `dpae_note` | text | oui |  | personnel |
| `hire_time` | text | oui |  |  |
| `time_measure` | text | non | `'heures'::text` |  |
| `part_time_schedule` | text | oui |  |  |
| `intern_tutor` | text | oui |  |  |
| `intern_place` | text | oui |  |  |

Clés étrangères : `amends_id` → employee_contracts(id), suppression refusée ; `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, amends_id` → employee_contracts(organization_id, id), suppression aucune action ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade.

Index : `employee_contracts_amends_id_fk_idx` `btree (amends_id)` ; `employee_contracts_created_by_fkx` `btree (created_by)` ; `employee_contracts_emp_idx` `btree (employee_id, start_date)` ; `employee_contracts_id_org_uq` (unique) `btree (id, organization_id)` ; `employee_contracts_organization_id_fk_idx` `btree (organization_id)` ; `employee_contracts_pkey` (clé primaire) `btree (id)`.

Contrôles : `employee_contracts_category_ck` `CHECK ((category = ANY (ARRAY['employe'::text, 'agent_maitrise'::text, 'cadre'::text])))` ; `employee_contracts_dates_ck` `CHECK (((end_date IS NULL) OR (end_date >= start_date)))` ; `employee_contracts_dpae_ck` `CHECK ((((dpae_status IS NULL) OR (dpae_status = ANY (ARRAY['enregistree'::text, 'non_concernee_declaree'::text]))) AND ((dpae_status IS DISTINCT FROM 'enregistree'::text) OR (dpae_declared_on IS NOT NULL)) AND ((dpae_status IS DISTINCT FROM 'non_concernee_declaree'::text) OR (dpae_note IS NOT NULL))))` ; `employee_contracts_hire_time_ck` `CHECK (((hire_time IS NULL) OR (hire_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `employee_contracts_hours_ck` `CHECK (((weekly_hours IS NULL) OR ((weekly_hours > (0)::numeric) AND (weekly_hours <= (48)::numeric))))` ; `employee_contracts_kind_ck` `CHECK ((kind = ANY (ARRAY['cdi'::text, 'cdd'::text, 'extra'::text, 'saisonnier'::text, 'apprentissage'::text, 'professionnalisation'::text, 'stage'::text, 'dirigeant'::text])))` ; `employee_contracts_meal_ck` `CHECK (((meal_benefit IS NULL) OR (meal_benefit = ANY (ARRAY['nature'::text, 'indemnite'::text, 'aucun'::text]))))` ; `employee_contracts_rate_ck` `CHECK ((((hourly_rate_gross IS NULL) OR (hourly_rate_gross >= (0)::numeric)) AND ((monthly_gross IS NULL) OR (monthly_gross >= (0)::numeric))))` ; `employee_contracts_time_measure_ck` `CHECK ((time_measure = ANY (ARRAY['heures'::text, 'jours'::text])))`.

<a id="t-employee_files"></a>

### employee_files

Fichiers du salarié déposés par la direction (bulletins de paie, pièces, documents).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `category` | text | non |  | personnel |
| `title` | text | non |  |  |
| `period` | text | oui |  |  |
| `file_name` | text | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `data` | bytea | non |  |  |
| `visible_to_employee` | boolean | non | `true` |  |
| `uploaded_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `sha256` | text | oui |  |  |
| `duplicate_of_id` | uuid | oui |  |  |

Clés étrangères : `duplicate_of_id` → employee_files(id), suppression mise à vide ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, duplicate_of_id` → employee_files(organization_id, id), suppression mise à vide ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `uploaded_by` → users(id), suppression aucune action.

Index : `employee_files_duplicate_of_id_fk_idx` `btree (duplicate_of_id)` ; `employee_files_emp_idx` `btree (employee_id)` ; `employee_files_id_org_uq` (unique) `btree (id, organization_id)` ; `employee_files_pkey` (clé primaire) `btree (id)` ; `employee_files_sha_idx` `btree (organization_id, sha256)` ; `employee_files_uploaded_by_fkx` `btree (uploaded_by)`.

Contrôles : `employee_files_size_ck` `CHECK ((size <= 5242880))`.

<a id="t-employee_health_coverages"></a>

### employee_health_coverages

Mutuelle d'entreprise (v0.211) : adhésion ou dispense d'un salarié, rattachée à un contrat, avec sa période de couverture.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `contract_id` | uuid | oui |  |  |
| `kind` | text | non |  | personnel |
| `insurer` | text | oui |  |  |
| `employer_share` | numeric(19,4) | oui |  | personnel |
| `employee_share` | numeric(19,4) | oui |  | personnel |
| `dispense_reason` | text | oui |  | personnel |
| `start_date` | date | non |  |  |
| `end_date` | date | oui |  |  |
| `note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `contract_id` → employee_contracts(id), suppression mise à vide ; `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, contract_id` → employee_contracts(organization_id, id), suppression mise à vide ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade.

Index : `employee_health_coverages_contract_idx` `btree (contract_id)` ; `employee_health_coverages_created_by_fkx` `btree (created_by)` ; `employee_health_coverages_emp_idx` `btree (employee_id, start_date)` ; `employee_health_coverages_org_idx` `btree (organization_id, employee_id)` ; `employee_health_coverages_pkey` (clé primaire) `btree (id)`.

Contrôles : `employee_health_coverages_amounts_ck` `CHECK ((((employer_share IS NULL) OR (employer_share >= (0)::numeric)) AND ((employee_share IS NULL) OR (employee_share >= (0)::numeric))))` ; `employee_health_coverages_dates_ck` `CHECK (((end_date IS NULL) OR (end_date >= start_date)))` ; `employee_health_coverages_dispense_ck` `CHECK (((kind <> 'dispense'::text) OR (dispense_reason IS NOT NULL)))` ; `employee_health_coverages_kind_ck` `CHECK ((kind = ANY (ARRAY['adhesion'::text, 'dispense'::text])))`.

<a id="t-employee_reviews"></a>

### employee_reviews

Entretien (annuel, professionnel, état des lieux à 6 ans, fin de période d'essai) : prévu puis réalisé avec son compte rendu.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `status` | text | non | `'prevu'::text` |  |
| `scheduled_on` | date | oui |  |  |
| `done_on` | date | oui |  |  |
| `reviewer_id` | uuid | oui |  |  |
| `summary` | text | oui |  |  |
| `objectives` | text | oui |  |  |
| `training_wishes` | text | oui |  |  |
| `employee_comment` | text | oui |  | personnel |
| `file_id` | uuid | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `competences` | text | oui |  |  |
| `career` | text | oui |  |  |
| `evolution_wishes` | text | oui |  |  |
| `checks` | jsonb | non | `'{}'::jsonb` |  |
| `employee_signature` | bytea | oui |  | personnel |
| `employee_signed_at` | timestamptz | oui |  |  |
| `reviewer_signature` | bytea | oui |  | personnel |
| `reviewer_signed_at` | timestamptz | oui |  |  |
| `reviewer_signed_by` | uuid | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `file_id` → employee_files(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, file_id` → employee_files(organization_id, id), suppression mise à vide ; `reviewer_id` → users(id), suppression mise à vide ; `reviewer_signed_by` → users(id), suppression mise à vide.

Index : `employee_reviews_created_by_fkx` `btree (created_by)` ; `employee_reviews_emp_idx` `btree (organization_id, employee_id)` ; `employee_reviews_employee_id_fk_idx` `btree (employee_id)` ; `employee_reviews_file_id_fk_idx` `btree (file_id)` ; `employee_reviews_pkey` (clé primaire) `btree (id)` ; `employee_reviews_reviewer_id_fkx` `btree (reviewer_id)` ; `employee_reviews_reviewer_signed_by_fkx` `btree (reviewer_signed_by)`.

Contrôles : `employee_reviews_done_ck` `CHECK (((status <> 'realise'::text) OR (done_on IS NOT NULL)))` ; `employee_reviews_kind_ck` `CHECK ((kind = ANY (ARRAY['annuel'::text, 'professionnel'::text, 'etat_des_lieux'::text, 'fin_essai'::text])))` ; `employee_reviews_planned_ck` `CHECK (((status <> 'prevu'::text) OR (scheduled_on IS NOT NULL)))` ; `employee_reviews_signatures_ck` `CHECK ((((employee_signature IS NULL) = (employee_signed_at IS NULL)) AND ((reviewer_signature IS NULL) = (reviewer_signed_at IS NULL)) AND (COALESCE(octet_length(employee_signature), 0) <= 102400) AND (COALESCE(octet_length(reviewer_signature), 0) <= 102400)))` ; `employee_reviews_status_ck` `CHECK ((status = ANY (ARRAY['prevu'::text, 'realise'::text, 'annule'::text])))`.

<a id="t-employee_signatures"></a>

### employee_signatures

Signature du salarié (v0.272) : tracée une seule fois dans « Mon planning », puis apposée à chaque clic « Je signe » (demande du porteur : une seule signature, la même partout).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `png` | bytea | non |  |  |
| `user_id` | uuid | oui |  |  |
| `ip` | text | oui |  | personnel |
| `user_agent` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `initials` | text | oui |  |  |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `user_id` → users(id), suppression mise à vide.

Index : `employee_signatures_employee_uq` (unique) `btree (employee_id)` ; `employee_signatures_org_idx` `btree (organization_id)` ; `employee_signatures_pkey` (clé primaire) `btree (id)` ; `employee_signatures_user_id_fkx` `btree (user_id)`.

<a id="t-employee_skills"></a>

### employee_skills

Niveau d'un salarié sur une compétence : 0 non formé, 1 en formation, 2 autonome, 3 confirmé, 4 référent (forme les autres).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `skill_id` | uuid | non |  |  |
| `level` | smallint | non |  | personnel |
| `assessed_on` | date | non |  |  |
| `assessed_by` | uuid | oui |  |  |
| `created_at` | timestamptz | oui | `now()` |  |

Clés étrangères : `assessed_by` → users(id), suppression mise à vide ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, skill_id` → skills(organization_id, id), suppression en cascade ; `skill_id` → skills(id), suppression en cascade.

Index : `employee_skills_assessed_by_fkx` `btree (assessed_by)` ; `employee_skills_employee_id_skill_id_pk` (clé primaire) `btree (employee_id, skill_id)` ; `employee_skills_organization_id_fk_idx` `btree (organization_id)` ; `employee_skills_skill_id_fk_idx` `btree (skill_id)`.

Contrôles : `employee_skills_level_ck` `CHECK (((level >= 0) AND (level <= 4)))`.

<a id="t-employee_trainings"></a>

### employee_trainings

Formation d'un salarié (prévue ou réalisée), avec échéance de recyclage et attestation (fichier du salarié).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `category` | text | non | `'autre'::text` |  |
| `provider` | text | oui |  |  |
| `status` | text | non | `'realisee'::text` |  |
| `planned_on` | date | oui |  |  |
| `done_on` | date | oui |  |  |
| `valid_until` | date | oui |  |  |
| `hours` | numeric(6,2) | oui |  |  |
| `cost` | numeric(19,4) | oui |  |  |
| `funded_by` | text | oui |  |  |
| `file_id` | uuid | oui |  |  |
| `notes` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `file_id` → employee_files(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, file_id` → employee_files(organization_id, id), suppression mise à vide.

Index : `employee_trainings_created_by_fkx` `btree (created_by)` ; `employee_trainings_emp_idx` `btree (organization_id, employee_id)` ; `employee_trainings_employee_id_fk_idx` `btree (employee_id)` ; `employee_trainings_file_id_fk_idx` `btree (file_id)` ; `employee_trainings_pkey` (clé primaire) `btree (id)`.

Contrôles : `employee_trainings_amounts_ck` `CHECK ((((hours IS NULL) OR (hours > (0)::numeric)) AND ((cost IS NULL) OR (cost >= (0)::numeric))))` ; `employee_trainings_done_ck` `CHECK (((status <> 'realisee'::text) OR (done_on IS NOT NULL)))` ; `employee_trainings_status_ck` `CHECK ((status = ANY (ARRAY['prevue'::text, 'realisee'::text, 'annulee'::text])))` ; `employee_trainings_valid_ck` `CHECK (((valid_until IS NULL) OR (done_on IS NULL) OR (valid_until >= done_on)))`.

<a id="t-employee_transport_allowances"></a>

### employee_transport_allowances

Indemnités de transport mensuelles (v0.211) : abonnement transports publics, forfait mobilités durables, prime de transport…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `label` | text | oui |  |  |
| `monthly_amount` | numeric(19,4) | non |  | personnel |
| `start_date` | date | non |  |  |
| `end_date` | date | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade.

Index : `employee_transport_allowances_created_by_fkx` `btree (created_by)` ; `employee_transport_allowances_emp_idx` `btree (employee_id, start_date)` ; `employee_transport_allowances_org_idx` `btree (organization_id, employee_id)` ; `employee_transport_allowances_pkey` (clé primaire) `btree (id)`.

Contrôles : `employee_transport_allowances_amount_ck` `CHECK ((monthly_amount >= (0)::numeric))` ; `employee_transport_allowances_dates_ck` `CHECK (((end_date IS NULL) OR (end_date >= start_date)))` ; `employee_transport_allowances_kind_ck` `CHECK ((kind = ANY (ARRAY['transports_publics'::text, 'mobilites_durables'::text, 'prime_transport'::text, 'carburant'::text, 'autre'::text])))`.

<a id="t-employee_transport_passes"></a>

### employee_transport_passes

Titres de transport public (audit RH du 20/12, Navigo et transports) : un abonnement avec son prix, sa période couverte, son justificatif et sa vérification.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `operator` | text | oui |  |  |
| `amount` | numeric(19,4) | non |  | personnel |
| `cover_start` | date | non |  |  |
| `cover_end` | date | non |  |  |
| `employer_rate_pct` | numeric(5,2) | non | `'50'::numeric` |  |
| `file_id` | uuid | oui |  |  |
| `review` | text | non | `'a_verifier'::text` |  |
| `reviewed_by` | uuid | oui |  |  |
| `reviewed_at` | timestamptz | oui |  |  |
| `refusal_reason` | text | oui |  | personnel |
| `source` | text | non |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `file_id` → employee_files(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, file_id` → employee_files(organization_id, id), suppression mise à vide ; `reviewed_by` → users(id), suppression aucune action.

Index : `employee_transport_passes_created_by_idx` `btree (created_by)` ; `employee_transport_passes_emp_idx` `btree (employee_id, cover_start)` ; `employee_transport_passes_file_idx` `btree (file_id)` ; `employee_transport_passes_org_idx` `btree (organization_id, cover_end)` ; `employee_transport_passes_pkey` (clé primaire) `btree (id)` ; `employee_transport_passes_reviewed_by_idx` `btree (reviewed_by)`.

Contrôles : `employee_transport_passes_amount_ck` `CHECK ((amount > (0)::numeric))` ; `employee_transport_passes_dates_ck` `CHECK ((cover_end >= cover_start))` ; `employee_transport_passes_kind_ck` `CHECK ((kind = ANY (ARRAY['navigo_mois'::text, 'navigo_semaine'::text, 'navigo_annuel'::text, 'navigo_liberte'::text, 'imagine_r'::text, 'train_abonnement'::text, 'transport_mois'::text, 'transport_annuel'::text, 'velo_public'::text])))` ; `employee_transport_passes_rate_ck` `CHECK (((employer_rate_pct >= (50)::numeric) AND (employer_rate_pct <= (100)::numeric)))` ; `employee_transport_passes_refusal_ck` `CHECK (((review <> 'refuse'::text) OR (refusal_reason IS NOT NULL)))` ; `employee_transport_passes_review_ck` `CHECK ((review = ANY (ARRAY['a_verifier'::text, 'valide'::text, 'refuse'::text])))` ; `employee_transport_passes_source_ck` `CHECK ((source = ANY (ARRAY['salarie'::text, 'direction'::text])))`.

<a id="t-employee_transport_requests"></a>

### employee_transport_requests

Demandes de justificatif de transport envoyées au salarié (une par salarié et par mois au plus, jamais si un titre valable existe) et sa réponse « Je n'ai plus d'abonnement ».

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `month` | text | non |  |  |
| `reason` | text | non |  | personnel |
| `sent_by` | uuid | oui |  |  |
| `sent_at` | timestamptz | non | `now()` |  |
| `answer` | text | oui |  |  |
| `answered_at` | timestamptz | oui |  |  |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `sent_by` → users(id), suppression aucune action.

Index : `employee_transport_requests_month_uq` (unique) `btree (employee_id, month)` ; `employee_transport_requests_org_idx` `btree (organization_id, month)` ; `employee_transport_requests_pkey` (clé primaire) `btree (id)` ; `employee_transport_requests_sent_by_idx` `btree (sent_by)`.

Contrôles : `employee_transport_requests_answer_ck` `CHECK (((answer IS NULL) OR (answer = ANY (ARRAY['depose'::text, 'sans_abonnement'::text]))))` ; `employee_transport_requests_month_ck` `CHECK ((month ~ '^[0-9]{4}-(0[1-9]\|1[0-2])$'::text))` ; `employee_transport_requests_reason_ck` `CHECK ((reason = ANY (ARRAY['manquant'::text, 'expire_bientot'::text, 'expire'::text])))`.

<a id="t-employees"></a>

### employees

Salarié (ou dirigeant) d'un établissement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `team` | text | non |  |  |
| `registry_number` | integer | non |  | personnel |
| `gender` | text | oui |  | personnel |
| `first_name` | text | non |  | personnel |
| `birth_name` | text | non |  | personnel |
| `last_name` | text | non |  | personnel |
| `birth_date` | date | oui |  | personnel |
| `birth_place` | text | oui |  | personnel |
| `nationality` | text | oui |  | personnel |
| `birth_country` | text | oui |  | personnel |
| `family_situation` | text | oui |  | personnel |
| `work_permit_type` | text | oui |  | personnel |
| `work_permit_number` | text | oui |  | personnel |
| `work_permit_expiry` | date | oui |  | personnel |
| `social_security_enc` | text | oui |  | secret |
| `iban_enc` | text | oui |  | secret |
| `bic` | text | oui |  | personnel |
| `account_holder` | text | oui |  | personnel |
| `email` | text | oui |  | personnel |
| `phone` | text | oui |  | personnel |
| `address_line` | text | oui |  | personnel |
| `postal_code` | text | oui |  | personnel |
| `city` | text | oui |  | personnel |
| `emergency_contact` | text | oui |  | personnel |
| `emergency_phone` | text | oui |  | personnel |
| `disability` | boolean | non | `false` | personnel |
| `medical_visit_date` | date | oui |  | personnel |
| `reinforced_medical` | boolean | non | `false` | personnel |
| `user_id` | uuid | oui |  |  |
| `notes` | text | oui |  | personnel |
| `archived_at` | timestamptz | oui |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `medical_visit_next_due` | date | oui |  | personnel |
| `planning_hidden` | boolean | non | `false` |  |
| `birth_department` | text | oui |  | personnel |
| `manager_id` | uuid | oui |  |  |
| `work_permits` | jsonb | non | `'[]'::jsonb` | personnel |
| `anonymized_at` | timestamptz | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `manager_id` → employees(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, manager_id` → employees(organization_id, id), suppression mise à vide ; `user_id` → users(id), suppression mise à vide.

Index : `employees_establishment_id_fk_idx` `btree (establishment_id)` ; `employees_manager_idx` `btree (manager_id)` ; `employees_org_id_uq` (unique) `btree (organization_id, id)` ; `employees_org_idx` `btree (organization_id, establishment_id)` ; `employees_pkey` (clé primaire) `btree (id)` ; `employees_registry_uq` (unique) `btree (organization_id, registry_number)` ; `employees_user_id_fkx` `btree (user_id)`.

Contrôles : `employees_birth_department_ck` `CHECK (((birth_department IS NULL) OR (birth_department ~ '^([0-9]{2}\|2[AB]\|9[78][0-9])$'::text)))` ; `employees_gender_ck` `CHECK (((gender IS NULL) OR (gender = ANY (ARRAY['F'::text, 'M'::text, 'X'::text]))))` ; `employees_manager_ck` `CHECK (((manager_id IS NULL) OR (manager_id <> id)))`.

Déclencheurs : `employees_normalize_contacts`.

<a id="t-employer_signatures"></a>

### employer_signatures

Signature de l'employeur tracée une fois à l'écran (PNG, 100 Ko au plus), apposée sur les documents RH générés (v0.101).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `company_id` | uuid | non |  |  |
| `png` | bytea | oui |  |  |
| `signer_name` | text | non |  | personnel |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `initials` | text | oui |  |  |
| `stamp` | bytea | oui |  |  |
| `stamp_mime` | text | oui |  |  |

Clés étrangères : `company_id` → companies(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, company_id` → companies(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `employer_signatures_company_uq` (unique) `btree (company_id)` ; `employer_signatures_organization_id_fk_idx` `btree (organization_id)` ; `employer_signatures_pkey` (clé primaire) `btree (id)` ; `employer_signatures_updated_by_fkx` `btree (updated_by)`.

Contrôles : `employer_signatures_size_ck` `CHECK ((octet_length(png) <= 102400))` ; `employer_signatures_stamp_ck` `CHECK (((stamp IS NULL) OR ((octet_length(stamp) <= 307200) AND (stamp_mime = ANY (ARRAY['image/png'::text, 'image/jpeg'::text])))))`.

<a id="t-hour_bank_adjustments"></a>

### hour_bank_adjustments

Bande d'heures : corrections et reports d'une année sur la suivante (v0.295, sous-menu RH).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `year` | integer | non |  |  |
| `effective_date` | date | non |  |  |
| `minutes` | integer | non |  |  |
| `reason` | text | non |  | personnel |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `hour_bank_adjustments_created_by_fkx` `btree (created_by)` ; `hour_bank_adjustments_emp_idx` `btree (employee_id, year)` ; `hour_bank_adjustments_est_idx` `btree (establishment_id)` ; `hour_bank_adjustments_org_idx` `btree (organization_id)` ; `hour_bank_adjustments_pkey` (clé primaire) `btree (id)` ; `hour_bank_adjustments_report_uq` (unique) `btree (employee_id, year) WHERE (kind = 'report'::text)`.

Contrôles : `hour_bank_adjustments_kind_ck` `CHECK ((kind = ANY (ARRAY['correction'::text, 'report'::text])))` ; `hour_bank_adjustments_minutes_ck` `CHECK (((minutes <> 0) AND (abs(minutes) <= 60000)))`.

<a id="t-hygiene_rule_signatures"></a>

### hygiene_rule_signatures

Règles d'hygiène du personnel signées à l'écran (v0.387, HACCP › Personnel) : texte signé gardé tel quel avec la signature (preuve), une ligne par signature (jamais modifiée).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `rules_version` | text | non |  |  |
| `rules_text` | text | non |  |  |
| `signature_png` | bytea | non |  | personnel |
| `signed_at` | timestamptz | non | `now()` |  |
| `user_id` | uuid | oui |  |  |
| `ip` | text | oui |  | personnel |
| `user_agent` | text | oui |  | personnel |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `user_id` → users(id), suppression mise à vide.

Index : `hygiene_rule_signatures_emp_idx` `btree (employee_id, signed_at)` ; `hygiene_rule_signatures_est_idx` `btree (establishment_id)` ; `hygiene_rule_signatures_org_idx` `btree (organization_id)` ; `hygiene_rule_signatures_pkey` (clé primaire) `btree (id)` ; `hygiene_rule_signatures_user_id_fkx` `btree (user_id)`.

<a id="t-job_openings"></a>

### job_openings

Poste à pourvoir (recrutement).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `team` | text | non |  |  |
| `contract_kind` | text | non | `'cdi'::text` |  |
| `weekly_hours` | numeric(6,2) | oui |  |  |
| `start_wanted` | date | oui |  |  |
| `description` | text | oui |  |  |
| `status` | text | non | `'ouvert'::text` |  |
| `closed_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `job_openings_created_by_fkx` `btree (created_by)` ; `job_openings_establishment_id_fk_idx` `btree (establishment_id)` ; `job_openings_id_org_uq` (unique) `btree (id, organization_id)` ; `job_openings_org_idx` `btree (organization_id, establishment_id, status)` ; `job_openings_pkey` (clé primaire) `btree (id)`.

Contrôles : `job_openings_contract_kind_ck` `CHECK ((contract_kind = ANY (ARRAY['cdi'::text, 'cdd'::text, 'extra'::text, 'saisonnier'::text, 'apprentissage'::text, 'professionnalisation'::text, 'stage'::text, 'dirigeant'::text])))` ; `job_openings_hours_ck` `CHECK (((weekly_hours IS NULL) OR ((weekly_hours > (0)::numeric) AND (weekly_hours <= (48)::numeric))))` ; `job_openings_status_ck` `CHECK ((status = ANY (ARRAY['ouvert'::text, 'pourvu'::text, 'ferme'::text])))`.

<a id="t-job_sheets"></a>

### job_sheets

Fiche de poste (Administratif, v0.801) : une fiche par métier et par établissement, écrite dans ALTAIR (`mission` et `sections`) ou importée en PDF (chiffré).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `team` | text | non |  |  |
| `positions` | text[] | non | `'{}'::text[]` |  |
| `mission` | text | non | `''::text` |  |
| `sections` | jsonb | non | `'{}'::jsonb` |  |
| `version` | integer | non | `1` |  |
| `pdf` | bytea | oui |  |  |
| `pdf_name` | text | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `job_sheets_created_by_fkx` `btree (created_by)` ; `job_sheets_est_idx` `btree (organization_id, establishment_id)` ; `job_sheets_establishment_fkx` `btree (establishment_id)` ; `job_sheets_id_org_uq` (unique) `btree (id, organization_id)` ; `job_sheets_pkey` (clé primaire) `btree (id)`.

Contrôles : `job_sheets_pdf_ck` `CHECK (((pdf IS NULL) = (pdf_name IS NULL)))` ; `job_sheets_version_ck` `CHECK ((version >= 1))`.

<a id="t-leave_adjustments"></a>

### leave_adjustments

Reprise ou correction d'un compteur (secours) : solde repris d'un ancien logiciel ou d'un bulletin, régularisation.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `counter` | text | non |  |  |
| `effective_date` | date | non |  |  |
| `amount` | numeric(8,2) | non |  |  |
| `reason` | text | non |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade.

Index : `leave_adjustments_created_by_fkx` `btree (created_by)` ; `leave_adjustments_emp_idx` `btree (employee_id)` ; `leave_adjustments_organization_id_fk_idx` `btree (organization_id)` ; `leave_adjustments_pkey` (clé primaire) `btree (id)`.

Contrôles : `leave_adjustments_amount_ck` `CHECK (((amount <> (0)::numeric) AND (abs(amount) <= (500)::numeric)))` ; `leave_adjustments_counter_ck` `CHECK ((counter = ANY (ARRAY['cp_n1'::text, 'cp_n'::text, 'rc'::text])))`.

<a id="t-leave_settings"></a>

### leave_settings

Réglages des compteurs de congés d'un établissement (absence de ligne = jours ouvrables, heures sup payées).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `cp_unit` | text | non | `'ouvrables'::text` |  |
| `overtime_as_rest` | boolean | non | `false` |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `leave_settings_organization_id_fk_idx` `btree (organization_id)` ; `leave_settings_pkey` (clé primaire) `btree (establishment_id)` ; `leave_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `leave_settings_unit_ck` `CHECK ((cp_unit = ANY (ARRAY['ouvrables'::text, 'ouvres'::text])))`.

<a id="t-onboarding_items"></a>

### onboarding_items

Parcours d'intégration d'un salarié : une ligne par étape, cochée à la main ou constatée automatiquement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `step_id` | uuid | oui |  |  |
| `label` | text | non |  |  |
| `due_on` | date | non |  |  |
| `auto_check` | text | oui |  |  |
| `position` | integer | non | `0` |  |
| `done_at` | timestamptz | oui |  |  |
| `done_by` | uuid | oui |  |  |
| `done_how` | text | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `done_by` → users(id), suppression mise à vide ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, step_id` → onboarding_steps(organization_id, id), suppression mise à vide ; `step_id` → onboarding_steps(id), suppression mise à vide.

Index : `onboarding_items_done_by_fkx` `btree (done_by)` ; `onboarding_items_emp_idx` `btree (organization_id, employee_id)` ; `onboarding_items_employee_id_fk_idx` `btree (employee_id)` ; `onboarding_items_pkey` (clé primaire) `btree (id)` ; `onboarding_items_step_id_fk_idx` `btree (step_id)` ; `onboarding_items_step_uq` (unique) `btree (employee_id, step_id) WHERE (step_id IS NOT NULL)`.

Contrôles : `onboarding_items_how_ck` `CHECK (((done_how IS NULL) OR (done_how = ANY (ARRAY['manuel'::text, 'auto'::text]))))`.

<a id="t-onboarding_steps"></a>

### onboarding_steps

Modèle d'intégration de l'organisation : étapes proposées à chaque nouvel arrivant (équipe vide = toutes les équipes).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `team` | text | oui |  |  |
| `label` | text | non |  |  |
| `day_offset` | integer | non | `0` |  |
| `auto_check` | text | oui |  |  |
| `position` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `onboarding_steps_id_org_uq` (unique) `btree (id, organization_id)` ; `onboarding_steps_org_idx` `btree (organization_id)` ; `onboarding_steps_pkey` (clé primaire) `btree (id)`.

Contrôles : `onboarding_steps_offset_ck` `CHECK (((day_offset >= '-60'::integer) AND (day_offset <= 365)))`.

<a id="t-payroll_bonuses"></a>

### payroll_bonuses

Primes (v0.135, FIN-PAYROLL-014) : montant brut versé à un salarié à une date (prime de fin d'année, d'objectif, exceptionnelle…).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `date` | date | non |  |  |
| `label` | text | non |  |  |
| `amount_gross` | numeric(19,4) | non |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `payroll_bonuses_created_by_fkx` `btree (created_by)` ; `payroll_bonuses_employee_id_fk_idx` `btree (employee_id)` ; `payroll_bonuses_est_date_idx` `btree (establishment_id, date)` ; `payroll_bonuses_org_idx` `btree (organization_id)` ; `payroll_bonuses_pkey` (clé primaire) `btree (id)`.

Contrôles : `payroll_bonuses_amount_ck` `CHECK ((amount_gross > (0)::numeric))`.

<a id="t-payroll_deductions"></a>

### payroll_deductions

Acomptes et saisies sur salaire (v0.267), repris dans l'export du mois pour la ou le comptable.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `kind` | text | non |  | personnel |
| `month_from` | text | non |  |  |
| `month_to` | text | oui |  |  |
| `amount` | numeric(19,4) | non |  | personnel |
| `status` | text | non | `'demande'::text` |  |
| `creditor` | text | oui |  |  |
| `note` | text | oui |  | personnel |
| `requested_by_employee` | boolean | non | `false` |  |
| `created_by` | uuid | oui |  |  |
| `decided_by` | uuid | oui |  |  |
| `decided_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `decision_note` | text | oui |  | personnel |
| `paid_on` | date | oui |  |  |
| `paid_by` | uuid | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `decided_by` → users(id), suppression mise à vide ; `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `paid_by` → users(id), suppression mise à vide.

Index : `payroll_deductions_created_by_fkx` `btree (created_by)` ; `payroll_deductions_decided_by_fkx` `btree (decided_by)` ; `payroll_deductions_emp_idx` `btree (employee_id)` ; `payroll_deductions_est_idx` `btree (establishment_id, month_from)` ; `payroll_deductions_org_idx` `btree (organization_id)` ; `payroll_deductions_paid_by_fkx` `btree (paid_by)` ; `payroll_deductions_pkey` (clé primaire) `btree (id)`.

Contrôles : `payroll_deductions_amount_ck` `CHECK ((amount > (0)::numeric))` ; `payroll_deductions_kind_ck` `CHECK ((kind = ANY (ARRAY['acompte'::text, 'saisie'::text])))` ; `payroll_deductions_month_ck` `CHECK (((month_from ~ '^[0-9]{4}-(0[1-9]\|1[0-2])$'::text) AND ((month_to IS NULL) OR ((month_to ~ '^[0-9]{4}-(0[1-9]\|1[0-2])$'::text) AND (month_to >= month_from)))))` ; `payroll_deductions_status_ck` `CHECK ((status = ANY (ARRAY['demande'::text, 'accepte'::text, 'refuse'::text])))`.

<a id="t-payroll_month_closings"></a>

### payroll_month_closings

Fin de mois envoyée à la comptable (v0.390) : photo des variables de paie d'un établissement pour un mois, à la date de l'envoi.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `month` | text | non |  |  |
| `version` | integer | non |  |  |
| `snapshot` | jsonb | non |  |  |
| `open_checks` | jsonb | non | `'[]'::jsonb` |  |
| `note` | text | oui |  | personnel |
| `sent_by` | uuid | non |  |  |
| `sent_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `sent_by` → users(id), suppression aucune action.

Index : `payroll_month_closings_org_idx` `btree (organization_id, establishment_id, month)` ; `payroll_month_closings_pkey` (clé primaire) `btree (id)` ; `payroll_month_closings_sent_by_fkx` `btree (sent_by)` ; `payroll_month_closings_uq` (unique) `btree (establishment_id, month, version)`.

Contrôles : `payroll_month_closings_month_ck` `CHECK ((month ~ '^[0-9]{4}-(0[1-9]\|1[0-2])$'::text))` ; `payroll_month_closings_version_ck` `CHECK ((version >= 1))`.

<a id="t-payroll_parameters"></a>

### payroll_parameters

Paramètres de masse salariale chargée estimée (v0.82, FIN-PAYROLL-002 et 004), versionnés par établissement : le tableau de bord et les rapports recalculent N-1 et N-2, une valeur unique appliquerait le taux d'aujourd…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `effective_from` | date | non |  |  |
| `employer_charge_pct` | numeric(5,2) | oui |  |  |
| `labor_alert_pct` | numeric(5,2) | oui |  |  |
| `source_note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `min_productivity_ht` | numeric(19,2) | oui |  |  |
| `meal_value` | numeric(19,4) | oui |  |  |
| `max_weekly_hours` | numeric(7,2) | oui |  |  |
| `max_weekly_cost` | numeric(19,2) | oui |  |  |
| `max_monthly_hours` | numeric(8,2) | oui |  |  |
| `max_monthly_cost` | numeric(19,2) | oui |  |  |
| `objective_period` | text | oui |  |  |
| `target_weekly_sales_ht` | numeric(19,2) | oui |  |  |
| `target_monthly_sales_ht` | numeric(19,2) | oui |  |  |
| `cleared_objectives` | text[] | non | `'{}'::text[]` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `payroll_parameters_created_by_fkx` `btree (created_by)` ; `payroll_parameters_est_from_uq` (unique) `btree (establishment_id, effective_from)` ; `payroll_parameters_org_idx` `btree (organization_id)` ; `payroll_parameters_pkey` (clé primaire) `btree (id)`.

Contrôles : `payroll_parameters_max_cost_ck` `CHECK (((max_weekly_cost IS NULL) OR (max_weekly_cost > (0)::numeric)))` ; `payroll_parameters_max_hours_ck` `CHECK (((max_weekly_hours IS NULL) OR (max_weekly_hours > (0)::numeric)))` ; `payroll_parameters_meal_ck` `CHECK (((meal_value IS NULL) OR (meal_value >= (0)::numeric)))` ; `payroll_parameters_month_ck` `CHECK ((((max_monthly_hours IS NULL) OR (max_monthly_hours > (0)::numeric)) AND ((max_monthly_cost IS NULL) OR (max_monthly_cost > (0)::numeric))))` ; `payroll_parameters_pct_ck` `CHECK ((((employer_charge_pct IS NULL) OR ((employer_charge_pct >= (0)::numeric) AND (employer_charge_pct <= (100)::numeric))) AND ((labor_alert_pct IS NULL) OR ((labor_alert_pct >= (0)::numeric) AND (labor_alert_pct <= (100)::numeric)))))` ; `payroll_parameters_period_ck` `CHECK (((objective_period IS NULL) OR (objective_period = ANY (ARRAY['semaine'::text, 'mois'::text]))))` ; `payroll_parameters_prod_ck` `CHECK (((min_productivity_ht IS NULL) OR (min_productivity_ht > (0)::numeric)))` ; `payroll_parameters_target_ck` `CHECK ((((target_weekly_sales_ht IS NULL) OR (target_weekly_sales_ht > (0)::numeric)) AND ((target_monthly_sales_ht IS NULL) OR (target_monthly_sales_ht > (0)::numeric))))`.

<a id="t-payslip_batches"></a>

### payslip_batches

Bulletins en un seul dépôt (v0.400) : le PDF de paie du mois (tous les salariés) déposé par la direction ou le comptable, découpé page par page avant d'être rangé dans le dossier de chaque salarié (employee_files, cat…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `period` | text | non |  |  |
| `file_name` | text | non |  |  |
| `size` | integer | non |  |  |
| `sha256` | text | non |  |  |
| `page_count` | integer | non |  |  |
| `data` | bytea | oui |  |  |
| `pages` | jsonb | non | `'[]'::jsonb` |  |
| `status` | text | non | `'a_verifier'::text` |  |
| `distributed_count` | integer | non | `0` |  |
| `created_by` | uuid | non |  |  |
| `distributed_by` | uuid | oui |  |  |
| `distributed_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `distributed_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `payslip_batches_created_by_fkx` `btree (created_by)` ; `payslip_batches_distributed_by_fkx` `btree (distributed_by)` ; `payslip_batches_est_idx` `btree (establishment_id, period)` ; `payslip_batches_org_idx` `btree (organization_id)` ; `payslip_batches_pkey` (clé primaire) `btree (id)`.

Contrôles : `payslip_batches_period_ck` `CHECK ((period ~ '^[0-9]{4}-(0[1-9]\|1[0-2])$'::text))` ; `payslip_batches_size_ck` `CHECK ((size <= 5242880))` ; `payslip_batches_status_ck` `CHECK ((status = ANY (ARRAY['a_verifier'::text, 'distribue'::text, 'annule'::text])))`.

<a id="t-planning_absences"></a>

### planning_absences

Journée non travaillée au planning : repos, congé, absence (une ligne par jour, demi-journée possible).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `date` | date | non |  |  |
| `kind` | text | non |  | personnel |
| `part` | text | non | `'journee'::text` |  |
| `note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade.

Index : `planning_absences_created_by_fkx` `btree (created_by)` ; `planning_absences_organization_id_fk_idx` `btree (organization_id)` ; `planning_absences_pkey` (clé primaire) `btree (id)` ; `planning_absences_uq` (unique) `btree (employee_id, date, part)`.

Contrôles : `planning_absences_kind_ck` `CHECK ((kind = ANY (ARRAY['repos_hebdo'::text, 'conge_paye'::text, 'maladie'::text, 'evenement_familial'::text, 'sans_solde'::text, 'indisponibilite'::text, 'recuperation'::text, 'ferie'::text, 'formation'::text, 'absence_injustifiee'::text, 'absence_justifiee'::text, 'accident_trajet'::text, 'accident_travail'::text, 'chomage_partiel'::text, 'conge_parental'::text, 'conge_maternite'::text, 'conge_paternite'::text, 'conge_naissance'::text, 'examen'::text, 'repos_comp_nuit'::text, 'recup_ferie'::text, 'visite_medicale'::text, 'recup_bande'::text, 'maladie_pro'::text, 'temps_partiel_therapeutique'::text, 'conge_naissance_supp'::text, 'conge_adoption'::text, 'enfant_malade'::text, 'presence_parentale'::text, 'proche_aidant'::text, 'mise_a_pied'::text, 'greve'::text])))` ; `planning_absences_part_ck` `CHECK ((part = ANY (ARRAY['journee'::text, 'matin'::text, 'apres_midi'::text])))`.

Déclencheurs : `planning_absences_mark_delete`, `planning_absences_mark_insert`, `planning_absences_mark_update`.

<a id="t-planning_day_budgets"></a>

### planning_day_budgets

Ventes budgétées HT d'un jour (bandeau du planning, v0.134) : saisie facultative, sinon déduites de la semaine, du budget du mois ou de N-1.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `date` | date | non |  |  |
| `sales_ht` | numeric(19,4) | non |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `planning_day_budgets_org_idx` `btree (organization_id, date)` ; `planning_day_budgets_pkey` (clé primaire) `btree (id)` ; `planning_day_budgets_updated_by_fkx` `btree (updated_by)` ; `planning_day_budgets_uq` (unique) `btree (establishment_id, date)`.

Contrôles : `planning_day_budgets_ck` `CHECK ((sales_ht >= (0)::numeric))`.

<a id="t-planning_day_notes"></a>

### planning_day_notes

Note du jour au planning (livraison, événement, privatisation…), visible de l'équipe une fois la semaine publiée.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `date` | date | non |  |  |
| `text` | text | non |  |  |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `planning_day_notes_organization_id_fk_idx` `btree (organization_id)` ; `planning_day_notes_pkey` (clé primaire) `btree (id)` ; `planning_day_notes_updated_by_fkx` `btree (updated_by)` ; `planning_day_notes_uq` (unique) `btree (establishment_id, date)`.

Contrôles : `planning_day_notes_len_ck` `CHECK (((char_length(text) >= 1) AND (char_length(text) <= 500)))`.

<a id="t-planning_notices"></a>

### planning_notices

Dernière version du planning envoyée à chaque salarié pour une semaine publiée (v0.395) : ses lignes (jour : horaires ou absence) et les jours changés par rapport à l'envoi précédent.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `week_start` | date | non |  |  |
| `lines` | jsonb | non | `'[]'::jsonb` |  |
| `changed_days` | text[] | non | `'{}'::text[]` |  |
| `notified_at` | timestamptz | non | `now()` |  |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `planning_notices_est_idx` `btree (establishment_id, week_start)` ; `planning_notices_org_idx` `btree (organization_id, week_start)` ; `planning_notices_pkey` (clé primaire) `btree (id)` ; `planning_notices_uq` (unique) `btree (employee_id, week_start, establishment_id)`.

<a id="t-planning_rest_prefills"></a>

### planning_rest_prefills

Repos hebdomadaire prérempli d'après les disponibilités de la fiche salarié (v0.318) : un jour déjà traité n'est plus jamais prérempli, pour que le repos reste librement déplaçable ou supprimable au planning.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `date` | date | non |  |  |
| `outcome` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade.

Index : `planning_rest_prefills_employee_id_date_pk` (clé primaire) `btree (employee_id, date)` ; `planning_rest_prefills_org_idx` `btree (organization_id, employee_id)`.

Contrôles : `planning_rest_prefills_outcome_ck` `CHECK ((outcome = ANY (ARRAY['pose'::text, 'ignore'::text])))`.

<a id="t-planning_signature_requests"></a>

### planning_signature_requests

Envois à signer (v0.272) : le responsable envoie une semaine terminée ou un mois entier à signer ; le salarié reçoit un e-mail et signe la période en une fois dans « Mon planning ».

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `period` | text | non |  |  |
| `period_start` | date | non |  |  |
| `period_end` | date | non |  |  |
| `first_sent_at` | timestamptz | non | `now()` |  |
| `sent_at` | timestamptz | non | `now()` |  |
| `sends` | integer | non | `1` |  |
| `sent_by` | uuid | oui |  |  |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `sent_by` → users(id), suppression mise à vide.

Index : `planning_signature_requests_est_idx` `btree (establishment_id, period_start)` ; `planning_signature_requests_org_idx` `btree (organization_id)` ; `planning_signature_requests_pkey` (clé primaire) `btree (id)` ; `planning_signature_requests_sent_by_fkx` `btree (sent_by)` ; `planning_signature_requests_uq` (unique) `btree (employee_id, period, period_start)`.

Contrôles : `planning_signature_requests_period_ck` `CHECK ((period = ANY (ARRAY['semaine'::text, 'mois'::text])))`.

<a id="t-planning_signatures"></a>

### planning_signatures

Signature du planning de la semaine par le salarié (v0.267) : une par salarié et par semaine publiée.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `week_start` | date | non |  |  |
| `content_hash` | text | non |  | secret |
| `signature_png` | bytea | non |  | personnel |
| `signed_at` | timestamptz | non | `now()` |  |
| `user_id` | uuid | oui |  |  |
| `period` | text | non | `'semaine'::text` |  |
| `period_end` | date | oui |  |  |
| `ip` | text | oui |  | personnel |
| `user_agent` | text | oui |  | personnel |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `user_id` → users(id), suppression mise à vide.

Index : `planning_signatures_est_idx` `btree (establishment_id, week_start)` ; `planning_signatures_org_idx` `btree (organization_id)` ; `planning_signatures_period_uq` (unique) `btree (employee_id, period, week_start)` ; `planning_signatures_pkey` (clé primaire) `btree (id)` ; `planning_signatures_user_id_fkx` `btree (user_id)`.

Contrôles : `planning_signatures_period_ck` `CHECK ((period = ANY (ARRAY['semaine'::text, 'mois'::text])))`.

<a id="t-planning_weeks"></a>

### planning_weeks

Publication d'une semaine de planning par établissement (semaine = lundi).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `week_start` | date | non |  |  |
| `published_at` | timestamptz | oui |  |  |
| `published_by` | uuid | oui |  |  |
| `changed_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `sales_forecast_ht` | numeric(19,4) | oui |  |  |
| `hours_budget` | numeric(8,2) | oui |  |  |
| `published_teams` | text[] | oui |  |  |
| `published_pdf` | bytea | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `published_by` → users(id), suppression aucune action.

Index : `planning_weeks_organization_id_fk_idx` `btree (organization_id)` ; `planning_weeks_pkey` (clé primaire) `btree (id)` ; `planning_weeks_published_by_fkx` `btree (published_by)` ; `planning_weeks_uq` (unique) `btree (establishment_id, week_start)`.

<a id="t-sales_guides"></a>

### sales_guides

Étapes de vente de l'établissement et réglages du QCM (Administratif, v0.804).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `steps` | jsonb | non |  |  |
| `version` | integer | non | `1` |  |
| `quiz_enabled` | boolean | non | `false` |  |
| `quiz_since` | date | oui |  |  |
| `quiz_size` | integer | non | `10` |  |
| `quiz_days` | int4[] | non | `'{1}'::integer[]` |  |
| `quiz_positions` | text[] | non | `'{}'::text[]` |  |
| `quiz_draw` | integer | non | `0` |  |
| `quiz_custom` | jsonb | non | `'[]'::jsonb` |  |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `sales_guides_organization_fkx` `btree (organization_id)` ; `sales_guides_pkey` (clé primaire) `btree (establishment_id)` ; `sales_guides_updated_by_fkx` `btree (updated_by)`.

Contrôles : `sales_guides_days_ck` `CHECK ((quiz_days <@ '{1,2,3,4,5,6,7}'::integer[]))` ; `sales_guides_size_ck` `CHECK ((quiz_size = ANY (ARRAY[10, 20])))`.

<a id="t-sales_quiz_answers"></a>

### sales_quiz_answers

Réponses d'un salarié à un QCM, une seule fois.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `quiz_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `picks` | int4[] | non |  |  |
| `correct` | integer | non |  |  |
| `total` | integer | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `employee_id` → employees(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, quiz_id` → sales_quizzes(organization_id, id), suppression en cascade ; `quiz_id` → sales_quizzes(id), suppression en cascade.

Index : `sales_quiz_answers_employee_fkx` `btree (employee_id)` ; `sales_quiz_answers_organization_fkx` `btree (organization_id)` ; `sales_quiz_answers_pkey` (clé primaire) `btree (id)` ; `sales_quiz_answers_uq` (unique) `btree (quiz_id, employee_id)`.

Contrôles : `sales_quiz_answers_ck` `CHECK (((correct >= 0) AND (correct <= total) AND (cardinality(picks) = total)))`.

<a id="t-sales_quizzes"></a>

### sales_quizzes

QCM d'un jour donné : questions figées à la première ouverture (la bonne réponse est en premier).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `day` | date | non |  |  |
| `steps_version` | integer | non |  |  |
| `questions` | jsonb | non |  |  |
| `step_titles` | jsonb | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `sales_quizzes_id_org_uq` (unique) `btree (id, organization_id)` ; `sales_quizzes_organization_fkx` `btree (organization_id)` ; `sales_quizzes_pkey` (clé primaire) `btree (id)` ; `sales_quizzes_uq` (unique) `btree (establishment_id, day)`.

<a id="t-shift_templates"></a>

### shift_templates

Shifts prédéfinis d'un établissement (Matin 10:00–15:00…) pour planifier en un clic ou par glisser-déposer.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `team` | text | oui |  |  |
| `start_time` | text | non |  |  |
| `end_time` | text | non |  |  |
| `break_minutes` | integer | non | `0` |  |
| `tag` | text | oui |  |  |
| `color` | text | oui |  |  |
| `position` | integer | non | `0` |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `resume_start` | text | oui |  |  |
| `resume_end` | text | oui |  |  |
| `meals` | integer | non | `0` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `shift_templates_created_by_fkx` `btree (created_by)` ; `shift_templates_est_idx` `btree (establishment_id)` ; `shift_templates_organization_id_fk_idx` `btree (organization_id)` ; `shift_templates_pkey` (clé primaire) `btree (id)`.

Contrôles : `shift_templates_break_ck` `CHECK (((break_minutes >= 0) AND (break_minutes <= 240)))` ; `shift_templates_meals_ck` `CHECK (((meals >= 0) AND (meals <= 3)))` ; `shift_templates_resume_ck` `CHECK (((resume_start IS NULL) = (resume_end IS NULL)))` ; `shift_templates_time_ck` `CHECK (((start_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (end_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (start_time <> end_time)))`.

<a id="t-shifts"></a>

### shifts

Shift planifié (lot 4, étape 2).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | oui |  |  |
| `team` | text | non |  |  |
| `date` | date | non |  |  |
| `start_time` | text | non |  |  |
| `end_time` | text | non |  |  |
| `break_minutes` | integer | non | `0` |  |
| `tag` | text | oui |  |  |
| `note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `actual_start` | text | oui |  |  |
| `actual_end` | text | oui |  |  |
| `actual_break_minutes` | integer | oui |  |  |
| `meals` | integer | non | `0` |  |
| `no_show` | boolean | non | `false` |  |
| `validated_at` | timestamptz | oui |  |  |
| `validated_by` | uuid | oui |  |  |
| `color` | text | oui |  |  |
| `missed_clock_alert_at` | timestamptz | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `validated_by` → users(id), suppression aucune action.

Index : `shifts_created_by_fkx` `btree (created_by)` ; `shifts_emp_date_idx` `btree (employee_id, date)` ; `shifts_est_date_idx` `btree (establishment_id, date)` ; `shifts_org_date_idx` `btree (organization_id, date)` ; `shifts_pkey` (clé primaire) `btree (id)` ; `shifts_validated_by_fkx` `btree (validated_by)`.

Contrôles : `shifts_break_ck` `CHECK (((break_minutes >= 0) AND (break_minutes <= 240)))` ; `shifts_meals_ck` `CHECK (((meals >= 0) AND (meals <= 3)))` ; `shifts_time_ck` `CHECK (((start_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (end_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (start_time <> end_time)))`.

Déclencheurs : `shifts_mark_delete`, `shifts_mark_insert`, `shifts_mark_update`.

<a id="t-signature_requests"></a>

### signature_requests

Signature électronique simple d'un document RH par le salarié : lien personnel envoyé par e-mail (SHA-256 du jeton en base), code à usage unique envoyé à la même adresse, document figé à l'envoi (empreinte SHA-256), j…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `employee_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `contract_id` | uuid | oui |  |  |
| `title` | text | non |  |  |
| `file_name` | text | non |  |  |
| `document_pdf` | bytea | non |  |  |
| `document_sha256` | text | non |  |  |
| `status` | text | non | `'en_attente'::text` |  |
| `signer_email` | text | non |  | personnel |
| `employer_name` | text | non |  |  |
| `token_hash` | text | non |  | secret |
| `expires_at` | timestamptz | non |  |  |
| `code_hash` | text | oui |  | secret |
| `code_expires_at` | timestamptz | oui |  |  |
| `code_sent_at` | timestamptz | oui |  |  |
| `codes_sent` | integer | non | `0` |  |
| `code_attempts` | integer | non | `0` |  |
| `signed_at` | timestamptz | oui |  |  |
| `signed_name` | text | oui |  | personnel |
| `signed_pdf` | bytea | oui |  |  |
| `signed_sha256` | text | oui |  |  |
| `refusal_note` | text | oui |  | personnel |
| `events` | jsonb | non | `'[]'::jsonb` |  |
| `file_id` | uuid | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `drawn_signature` | bytea | oui |  | personnel |
| `reminders_sent` | integer | non | `0` |  |
| `last_reminder_at` | timestamptz | oui |  |  |
| `job_sheet_id` | uuid | oui |  |  |
| `job_sheet_version` | integer | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `file_id` → employee_files(id), suppression mise à vide ; `job_sheet_id` → job_sheets(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, file_id` → employee_files(organization_id, id), suppression mise à vide ; `organization_id, job_sheet_id` → job_sheets(organization_id, id), suppression mise à vide.

Index : `signature_requests_created_by_fkx` `btree (created_by)` ; `signature_requests_emp_idx` `btree (employee_id)` ; `signature_requests_establishment_id_fk_idx` `btree (establishment_id)` ; `signature_requests_file_id_fk_idx` `btree (file_id)` ; `signature_requests_job_sheet_idx` `btree (job_sheet_id)` ; `signature_requests_organization_id_fk_idx` `btree (organization_id)` ; `signature_requests_pkey` (clé primaire) `btree (id)` ; `signature_requests_token_uq` (unique) `btree (token_hash)`.

Contrôles : `signature_requests_kind_ck` `CHECK ((kind ~ '^\S{1,80}$'::text))` ; `signature_requests_status_ck` `CHECK ((status = ANY (ARRAY['en_attente'::text, 'signe'::text, 'refuse'::text, 'annule'::text])))`.

<a id="t-skills"></a>

### skills

Compétence du référentiel de l'organisation (équipe vide = toutes).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `team` | text | oui |  |  |
| `name` | text | non |  |  |
| `position` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `skills_id_org_uq` (unique) `btree (id, organization_id)` ; `skills_name_uq` (unique) `btree (organization_id, lower(name)) WHERE (archived_at IS NULL)` ; `skills_organization_id_fk_idx` `btree (organization_id)` ; `skills_pkey` (clé primaire) `btree (id)`.

<a id="t-staff_meals"></a>

### staff_meals

Repas du personnel saisi depuis la fiche technique du plat : offert, au coût de revient ou à prix libre, par bénéficiaire.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `meal_date` | date | non |  |  |
| `service` | text | oui |  |  |
| `employee_id` | uuid | oui |  |  |
| `beneficiary_name` | text | oui |  | personnel |
| `recipe_id` | uuid | oui |  |  |
| `dish_label` | text | non |  |  |
| `portions` | numeric(10,2) | non | `'1'::numeric` |  |
| `pricing` | text | non |  |  |
| `unit_cost` | numeric(19,6) | oui |  |  |
| `total_cost` | numeric(19,4) | oui |  |  |
| `amount_paid` | numeric(19,4) | non | `'0'::numeric` |  |
| `meal_value` | numeric(19,4) | oui |  |  |
| `comment` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, recipe_id` → recipes(organization_id, id), suppression mise à vide ; `recipe_id` → recipes(id), suppression mise à vide.

Index : `staff_meals_cancelled_by_fkx` `btree (cancelled_by)` ; `staff_meals_created_by_fkx` `btree (created_by)` ; `staff_meals_emp_idx` `btree (employee_id, meal_date)` ; `staff_meals_est_idx` `btree (organization_id, establishment_id, meal_date)` ; `staff_meals_establishment_id_fk_idx` `btree (establishment_id)` ; `staff_meals_pkey` (clé primaire) `btree (id)` ; `staff_meals_recipe_id_fk_idx` `btree (recipe_id)`.

Contrôles : `staff_meals_amounts_ck` `CHECK (((portions > (0)::numeric) AND (portions <= (20)::numeric) AND (amount_paid >= (0)::numeric) AND ((pricing <> 'offert'::text) OR (amount_paid = (0)::numeric))))` ; `staff_meals_beneficiary_ck` `CHECK (((employee_id IS NULL) <> (beneficiary_name IS NULL)))` ; `staff_meals_pricing_ck` `CHECK ((pricing = ANY (ARRAY['offert'::text, 'cout'::text, 'prix_libre'::text])))` ; `staff_meals_service_ck` `CHECK (((service IS NULL) OR (service = ANY (ARRAY['midi'::text, 'soir'::text]))))`.

Déclencheurs : `staff_meals_cancel_only`, `staff_meals_no_delete`, `staff_meals_no_truncate`.

<a id="haccp"></a>

## HACCP et hygiène

Relevés, nettoyage, étiquettes, sondes, contrôles, maintenance.

| Table | Rôle | Colonnes | Isolation |
|---|---|---|---|
| [accident_records](#t-accident_records) | Registre des accidents du travail bénins : une ligne par accident, numérotée par restaurant, jamais modifiée (annulée avec un motif). | 19 | RLS par organisation |
| [alimconfiance_inspections](#t-alimconfiance_inspections) | Contrôles sanitaires officiels publiés par Alim'confiance (ministère de l'Agriculture, Licence Ouverte, v0.764) : relus chaque semaine pour le SIRET de chaque établissement. | 8 | commune |
| [allergen_pages](#t-allergen_pages) | Page publique des allergènes (v0.172) : une adresse par établissement, imprimée en QR pour les clients ; désactivable. | 9 | RLS par organisation |
| [checklist_run_photos](#t-checklist_run_photos) | Photo de preuve d'un point de liste de contrôle (v0.127) : jamais modifiée ni supprimée. | 8 | RLS par organisation |
| [checklist_runs](#t-checklist_runs) | Liste de contrôle remplie : réponses figées (libellé du point, oui / non / non évalué, commentaire). | 19 | RLS par organisation |
| [checklist_templates](#t-checklist_templates) | Modèles de listes de contrôle (ouverture, fermeture…) et leurs points de contrôle. | 13 | RLS par organisation |
| [cleaning_record_photos](#t-cleaning_record_photos) | Photo facultative d'un poste nettoyé (v0.263, demande du porteur) : une par enregistrement, 5 Mo, JPEG/PNG/WebP, jamais modifiée. | 6 | RLS par organisation |
| [cleaning_records](#t-cleaning_records) | Actes de nettoyage : qui a nettoyé quoi et quand. | 12 | RLS par organisation |
| [cleaning_tasks](#t-cleaning_tasks) | — | 10 | RLS par organisation |
| [cleaning_zones](#t-cleaning_zones) | Plan de nettoyage : zones (cuisine, plonge, bar…) et postes à nettoyer avec leur fréquence et leur méthode. | 7 | RLS par organisation |
| [compliance_items](#t-compliance_items) | Suivi d'une obligation pour un établissement (ADR-093). | 11 | RLS par organisation |
| [cooling_methods](#t-cooling_methods) | Méthodes de refroidissement rapide de l'établissement (v0.325) : cellule, bain glacé, paliers… avec volume conseillé et seuils. | 16 | RLS par organisation |
| [dish_quality_checks](#t-dish_quality_checks) | Contrôle qualité d'un plat au passe (v0.162) : grammage pesé, dressage, photo. | 19 | RLS par organisation |
| [duerp_risks](#t-duerp_risks) | Risque d'une unité : danger, situation, mesures existantes, cotation saisie (1 à 4), action de prévention. | 17 | RLS par organisation |
| [duerp_units](#t-duerp_units) | DUERP (v0.93, ADR-103) : unités de travail d'un établissement. | 10 | RLS par organisation |
| [duerp_versions](#t-duerp_versions) | Version publiée du DUERP : instantané figé (ajout seul, trigger altair_forbid_mutation), numérotée par établissement. | 9 | RLS par organisation |
| [equipment](#t-equipment) | Équipements de l'établissement (froid, maintien au chaud…). | 24 | RLS par organisation |
| [equipment_threshold_changes](#t-equipment_threshold_changes) | HX-24 (v0.612) : historique des changements de plage d'un équipement, avec le motif (obligatoire). | 11 | RLS par organisation |
| [haccp_corrective_actions](#t-haccp_corrective_actions) | Registre des actions correctives HACCP (v0.136) : ouvert automatiquement à chaque écart détecté (sonde hors plage ou muette, relevés ou nettoyage non faits la veille, lot à date limite dépassée encore en stock) ou à l… | 19 | RLS par organisation |
| [haccp_day_settings](#t-haccp_day_settings) | Heures du HACCP par établissement (v0.383, écran « À faire maintenant ») : heures des tournées de relevés de température et rappel le jour même au responsable quand une tâche HACCP n'est pas faite après son heure limite. | 12 | RLS par organisation |
| [haccp_establishment_archives](#t-haccp_establishment_archives) | HX-22 (v0.612) : registres HACCP d'un établissement supprimé, gardés en lecture seule (dossiers PDF figés faits juste avant l'effacement). | 10 | RLS par organisation |
| [haccp_import_batches](#t-haccp_import_batches) | Import de l'historique HACCP d'un autre logiciel : un fichier importé (Excel, CSV ou PDF), gardé tel quel avec son empreinte. | 19 | RLS par organisation |
| [haccp_imported_records](#t-haccp_imported_records) | Une ligne d'historique importée : valeurs du fichier d'origine, auteur écrit par l'ancien logiciel, jamais un compte ALTAIR. | 19 | RLS par organisation |
| [haccp_late_alerts](#t-haccp_late_alerts) | Rappels « tâche HACCP en retard » déjà envoyés (un seul par tâche, par établissement et par jour). | 7 | RLS par organisation |
| [haccp_pms_profiles](#t-haccp_pms_profiles) | Plan de maîtrise sanitaire (v0.390) : ce qu'ALTAIR ne peut pas déduire des réglages (responsable, activité, eau, déchets) et la dernière validation du plan par le responsable, avec l'empreinte du plan validé : un plan… | 17 | RLS par organisation |
| [haccp_pms_versions](#t-haccp_pms_versions) | HX-05 (v0.612) : chaque validation du plan de maîtrise sanitaire garde sa version (copie figée du plan + empreinte). | 10 | RLS par organisation |
| [haccp_sealed_archives](#t-haccp_sealed_archives) | C01-265 : empreintes des dossiers scellés d'un établissement supprimé (ajout seul). | 12 | RLS par organisation |
| [haccp_sealed_exports](#t-haccp_sealed_exports) | Registres HACCP scellés (v0.172) : empreinte SHA-256 du PDF exporté et jeton public de vérification (QR imprimé dans le PDF). | 11 | RLS par organisation |
| [haccp_thermometers](#t-haccp_thermometers) | Thermomètres de l'établissement (v0.399) : vérifiés chaque mois dans l'eau glacée (0 °C). | 9 | RLS par organisation |
| [incidents](#t-incidents) | Registre des incidents (hors panne d'équipement, suivie en Maintenance) : client, accident, casse, vol, sécurité, hygiène… | 18 | RLS par organisation |
| [inspection_shares](#t-inspection_shares) | Lien temporaire en lecture seule pour un contrôleur (mode S.O.S., v0.95, ADR-105). | 17 | RLS par organisation |
| [kitchen_labels](#t-kitchen_labels) | Étiquette cuisine imprimée : préparation maison (DLC + liste INCO), produit entamé (DLC secondaire) ou plat témoin. | 29 | RLS par organisation |
| [lab_contracts](#t-lab_contracts) | Prélèvements laboratoire (v0.252) : contrat du laboratoire, passages (date, prélèvements, résultat) et documents (contrat, rapport ou dossier du passage), sur le modèle des nuisibles. | 14 | RLS par organisation |
| [lab_documents](#t-lab_documents) | — | 14 | RLS par organisation |
| [lab_visits](#t-lab_visits) | — | 15 | RLS par organisation |
| [maintenance_interventions](#t-maintenance_interventions) | Interventions (entretien, réparation, contrôle réglementaire) : coût HT en décimal, prochaine échéance. | 17 | RLS par organisation |
| [maintenance_invoices](#t-maintenance_invoices) | Factures de réparation et d'entretien (v0.158), rattachées à une panne ou à un équipement : lues dans Pennylane (rapprochement automatique par réparateur et montant), déposées en PDF (lu automatiquement) ou saisies. | 25 | RLS par organisation |
| [maintenance_issues](#t-maintenance_issues) | Pannes signalées : statut ouvert → en_cours → resolu ; photo facultative. | 16 | RLS par organisation |
| [maintenance_quotes](#t-maintenance_quotes) | Devis de réparation d'une panne (v0.158) : ajouté par la maintenance (PDF lu automatiquement ou montant saisi), puis validé ou refusé par la direction (droit « maintenance.approve »). | 20 | RLS par organisation |
| [oil_checks](#t-oil_checks) | Contrôles des huiles de friture (bac = équipement « friteuse ») : contrôle, filtrage ou changement. | 17 | RLS par organisation |
| [pest_control_contracts](#t-pest_control_contracts) | Lutte contre les nuisibles (v0.172) : contrat du prestataire (n° Certibiocide, fréquence des visites, plan des pièges). | 18 | RLS par organisation |
| [pest_control_documents](#t-pest_control_documents) | Documents nuisibles (v0.249) : contrat du prestataire (contract_id) et bons de passage (visit_id), photo ou PDF, autant que voulu. | 14 | RLS par organisation |
| [pest_control_visits](#t-pest_control_visits) | Passage du prestataire nuisibles (v0.172) : constat, nuisibles vus, mesures, signé par le technicien sur un lien temporaire (empreinte du jeton seule en base, valable 7 jours). | 24 | RLS par organisation |
| [posting_records](#t-posting_records) | Affichages (v0.94, ADR-104) : une ligne par affiche préparée pour un établissement (catalogue src/lib/compliance/postings.ts). | 17 | RLS par organisation |
| [product_recalls](#t-product_recalls) | Rappels de produits publiés par l'État (RappelConso, v0.172) : copie locale des fiches « alimentation », lue chaque jour sur l'API publique data.economie.gouv.fr (jeu rappelconso-v2-gtin-espaces), sans clé. | 20 | commune |
| [product_temperature_points](#t-product_temperature_points) | Points intermédiaires d'un refroidissement rapide (v0.325) : heure serveur, T°, étape. | 13 | RLS par organisation |
| [product_temperatures](#t-product_temperatures) | Températures produit : refroidissement et remise en température (début puis fin), contrôles à cœur (une mesure). | 28 | RLS par organisation |
| [reception_control_lines](#t-reception_control_lines) | — | 18 | RLS par organisation |
| [reception_control_photos](#t-reception_control_photos) | Photo facultative d'un contrôle à réception (v0.206, demande du porteur) : bon de livraison, produit, camion. | 6 | RLS par organisation |
| [reception_controls](#t-reception_controls) | Contrôles à réception des livraisons : température du camion et des produits, DLC, emballage, décision. | 23 | RLS par organisation |
| [register_entries](#t-register_entries) | Registres de conformité sans papier : EPI remis, exercices d'évacuation incendie, contrôles réglementaires réels, attestations de vigilance des fournisseurs. | 25 | RLS par organisation |
| [regulatory_obligations](#t-regulatory_obligations) | Référentiel des obligations réglementaires (ADR-092) : donnée de référence GLOBALE de la plateforme, sans organization_id (aucune donnée de client). | 21 | commune |
| [safety_devices](#t-safety_devices) | Moyens de secours du restaurant (registre de sécurité) : extincteurs, alarme, éclairage de sécurité… Archivés, jamais supprimés. | 10 | RLS par organisation |
| [task_completions](#t-task_completions) | Tâche faite pour un jour donné : jamais modifiée ni supprimée, annulable avec motif. | 14 | RLS par organisation |
| [task_definitions](#t-task_definitions) | — | 18 | RLS par organisation |
| [temperature_readings](#t-temperature_readings) | Relevés de température : jamais modifiés ni supprimés ; une erreur s'annule avec un motif (trace). | 19 | RLS par organisation |
| [temperature_sensors](#t-temperature_sensors) | Sondes de température connectées (v0.136) : une sonde est rattachée à un équipement et transmet ses mesures par un appel HTTPS signé d'un jeton propre (empreinte SHA-256 seule en base, jeton montré une fois). | 13 | RLS par organisation |
| [thermometer_checks](#t-thermometer_checks) | Vérification d'un thermomètre dans l'eau glacée (v0.399) : valeur lue, écart à 0 °C, conforme si \|écart\| ≤ 1 °C. | 16 | RLS par organisation |
| [trace_label_outcomes](#t-trace_label_outcomes) | Fin de vie d'un produit entamé, décongelé ou préparé (appli HACCP, tour 167) : « Fini » ou « Jeté », d'un geste. | 9 | RLS par organisation |
| [trace_label_photos](#t-trace_label_photos) | Photos d'une étiquette de traçabilité (v0.249) : autant que voulu, ajoutées à tout moment. | 11 | RLS par organisation |
| [trace_labels](#t-trace_labels) | Traçabilité : photo de l'étiquette d'un produit (lot, DLC, marque) et informations relevées. | 23 | RLS par organisation |

<a id="t-accident_records"></a>

### accident_records

Registre des accidents du travail bénins : une ligne par accident, numérotée par restaurant, jamais modifiée (annulée avec un motif).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `record_no` | integer | non |  |  |
| `employee_id` | uuid | oui |  |  |
| `person_name` | text | non |  | personnel |
| `occurred_on` | date | non |  |  |
| `occurred_time` | text | non |  |  |
| `place` | text | non |  |  |
| `circumstances` | text | non |  |  |
| `injury` | text | non |  |  |
| `care` | text | oui |  |  |
| `caregiver` | text | oui |  |  |
| `witness` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `accident_records_cancelled_by_fkx` `btree (cancelled_by)` ; `accident_records_created_by_fkx` `btree (created_by)` ; `accident_records_employee_idx` `btree (employee_id)` ; `accident_records_est_idx` `btree (organization_id, establishment_id, occurred_on)` ; `accident_records_no_uq` (unique) `btree (establishment_id, record_no)` ; `accident_records_pkey` (clé primaire) `btree (id)`.

Contrôles : `accident_records_cancel_ck` `CHECK (((cancelled_at IS NULL) OR ((cancelled_by IS NOT NULL) AND (cancel_reason IS NOT NULL))))`.

<a id="t-alimconfiance_inspections"></a>

### alimconfiance_inspections

Contrôles sanitaires officiels publiés par Alim'confiance (ministère de l'Agriculture, Licence Ouverte, v0.764) : relus chaque semaine pour le SIRET de chaque établissement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `inspection_number` | text | non |  |  |
| `siret` | text | non |  |  |
| `inspected_on` | date | non |  |  |
| `level` | smallint | non |  |  |
| `level_label` | text | non |  |  |
| `published_name` | text | oui |  |  |
| `published_address` | text | oui |  | personnel |
| `fetched_at` | timestamptz | non | `now()` |  |

Index : `alimconfiance_inspections_pkey` (clé primaire) `btree (inspection_number)` ; `alimconfiance_siret_idx` `btree (siret, inspected_on)`.

Contrôles : `alimconfiance_level_ck` `CHECK (((level >= 1) AND (level <= 4)))`.

<a id="t-allergen_pages"></a>

### allergen_pages

Page publique des allergènes (v0.172) : une adresse par établissement, imprimée en QR pour les clients ; désactivable.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `token` | text | non |  | secret |
| `enabled` | boolean | non | `true` |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `hidden_recipe_ids` | uuid[] | non | `'{}'::uuid[]` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `allergen_pages_created_by_fkx` `btree (created_by)` ; `allergen_pages_est_uq` (unique) `btree (establishment_id)` ; `allergen_pages_organization_id_fk_idx` `btree (organization_id)` ; `allergen_pages_pkey` (clé primaire) `btree (id)` ; `allergen_pages_token_uq` (unique) `btree (token)`.

<a id="t-checklist_run_photos"></a>

### checklist_run_photos

Photo de preuve d'un point de liste de contrôle (v0.127) : jamais modifiée ni supprimée.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `run_id` | uuid | non |  |  |
| `item_index` | integer | non |  |  |
| `photo` | bytea | non |  | personnel |
| `mime` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, run_id` → checklist_runs(organization_id, id), suppression aucune action ; `run_id` → checklist_runs(id), suppression refusée.

Index : `checklist_run_photos_establishment_id_fk_idx` `btree (establishment_id)` ; `checklist_run_photos_organization_id_fk_idx` `btree (organization_id)` ; `checklist_run_photos_pkey` (clé primaire) `btree (id)` ; `checklist_run_photos_uq` (unique) `btree (run_id, item_index)`.

Déclencheurs : `checklist_run_photos_immutable`, `checklist_run_photos_no_truncate`.

<a id="t-checklist_runs"></a>

### checklist_runs

Liste de contrôle remplie : réponses figées (libellé du point, oui / non / non évalué, commentaire).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `template_id` | uuid | non |  |  |
| `template_name` | text | non |  |  |
| `done_at` | timestamptz | non | `now()` |  |
| `answers` | jsonb | non |  |  |
| `yes_count` | integer | non |  |  |
| `no_count` | integer | non |  |  |
| `na_count` | integer | non |  |  |
| `comment` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `moment` | text | oui |  |  |
| `photo_count` | integer | non | `0` |  |
| `client_ref` | uuid | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, template_id` → checklist_templates(organization_id, id), suppression aucune action ; `recorded_by` → users(id), suppression aucune action ; `template_id` → checklist_templates(id), suppression refusée.

Index : `checklist_runs_cancelled_by_fkx` `btree (cancelled_by)` ; `checklist_runs_client_ref_uq` (unique) `btree (organization_id, client_ref) WHERE (client_ref IS NOT NULL)` ; `checklist_runs_est_idx` `btree (organization_id, establishment_id, done_at)` ; `checklist_runs_establishment_id_fk_idx` `btree (establishment_id)` ; `checklist_runs_id_org_uq` (unique) `btree (id, organization_id)` ; `checklist_runs_pkey` (clé primaire) `btree (id)` ; `checklist_runs_recorded_by_fkx` `btree (recorded_by)` ; `checklist_runs_template_id_fk_idx` `btree (template_id)`.

Déclencheurs : `checklist_runs_cancel_only`, `checklist_runs_no_delete`, `checklist_runs_no_truncate`.

<a id="t-checklist_templates"></a>

### checklist_templates

Modèles de listes de contrôle (ouverture, fermeture…) et leurs points de contrôle.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `items` | jsonb | non |  |  |
| `position` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `due_by` | text | oui |  |  |
| `moment` | text | oui |  |  |
| `team` | text | oui |  |  |
| `photo_items` | jsonb | non | `'[]'::jsonb` | personnel |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `checklist_templates_created_by_fkx` `btree (created_by)` ; `checklist_templates_est_idx` `btree (organization_id, establishment_id)` ; `checklist_templates_establishment_id_fk_idx` `btree (establishment_id)` ; `checklist_templates_id_org_uq` (unique) `btree (id, organization_id)` ; `checklist_templates_pkey` (clé primaire) `btree (id)`.

Contrôles : `checklist_templates_moment_ck` `CHECK (((moment IS NULL) OR (moment = ANY (ARRAY['ouverture'::text, 'service'::text, 'fermeture'::text]))))`.

<a id="t-cleaning_record_photos"></a>

### cleaning_record_photos

Photo facultative d'un poste nettoyé (v0.263, demande du porteur) : une par enregistrement, 5 Mo, JPEG/PNG/WebP, jamais modifiée.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `record_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `data` | bytea | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `organization_id, record_id` → cleaning_records(organization_id, id), suppression aucune action ; `record_id` → cleaning_records(id), suppression refusée.

Index : `cleaning_record_photos_org_idx` `btree (organization_id)` ; `cleaning_record_photos_pkey` (clé primaire) `btree (record_id)`.

Contrôles : `cleaning_record_photos_size_ck` `CHECK ((size <= 5242880))`.

Déclencheurs : `cleaning_record_photos_immutable`, `cleaning_record_photos_no_truncate`.

<a id="t-cleaning_records"></a>

### cleaning_records

Actes de nettoyage : qui a nettoyé quoi et quand.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `task_id` | uuid | non |  |  |
| `done_at` | timestamptz | non | `now()` |  |
| `comment` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `client_ref` | uuid | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, task_id` → cleaning_tasks(organization_id, id), suppression aucune action ; `recorded_by` → users(id), suppression aucune action ; `task_id` → cleaning_tasks(id), suppression refusée.

Index : `cleaning_records_cancelled_by_fkx` `btree (cancelled_by)` ; `cleaning_records_client_ref_uq` (unique) `btree (organization_id, client_ref, task_id) WHERE (client_ref IS NOT NULL)` ; `cleaning_records_est_idx` `btree (organization_id, establishment_id, done_at)` ; `cleaning_records_establishment_id_fk_idx` `btree (establishment_id)` ; `cleaning_records_id_org_uq` (unique) `btree (id, organization_id)` ; `cleaning_records_pkey` (clé primaire) `btree (id)` ; `cleaning_records_recorded_by_fkx` `btree (recorded_by)` ; `cleaning_records_task_idx` `btree (task_id, done_at)`.

Déclencheurs : `cleaning_records_cancel_only`, `cleaning_records_no_delete`, `cleaning_records_no_truncate`.

<a id="t-cleaning_tasks"></a>

### cleaning_tasks

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `zone_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `frequency` | text | non |  |  |
| `method` | text | oui |  |  |
| `position` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `due_by` | text | oui |  |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `organization_id, zone_id` → cleaning_zones(organization_id, id), suppression aucune action ; `zone_id` → cleaning_zones(id), suppression refusée.

Index : `cleaning_tasks_id_org_uq` (unique) `btree (id, organization_id)` ; `cleaning_tasks_organization_id_fk_idx` `btree (organization_id)` ; `cleaning_tasks_pkey` (clé primaire) `btree (id)` ; `cleaning_tasks_zone_idx` `btree (zone_id)`.

Contrôles : `cleaning_tasks_freq_ck` `CHECK ((frequency = ANY (ARRAY['service'::text, 'jour'::text, 'semaine'::text, 'mois'::text])))`.

<a id="t-cleaning_zones"></a>

### cleaning_zones

Plan de nettoyage : zones (cuisine, plonge, bar…) et postes à nettoyer avec leur fréquence et leur méthode.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `position` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `cleaning_zones_est_idx` `btree (organization_id, establishment_id)` ; `cleaning_zones_establishment_id_fk_idx` `btree (establishment_id)` ; `cleaning_zones_id_org_uq` (unique) `btree (id, organization_id)` ; `cleaning_zones_pkey` (clé primaire) `btree (id)`.

<a id="t-compliance_items"></a>

### compliance_items

Suivi d'une obligation pour un établissement (ADR-093).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `obligation_id` | uuid | non |  |  |
| `status` | text | non |  |  |
| `document_id` | uuid | oui |  |  |
| `note` | text | oui |  | personnel |
| `reason` | text | oui |  | personnel |
| `verified_by` | uuid | oui |  |  |
| `verified_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `document_id` → business_documents(id), suppression refusée ; `establishment_id` → establishments(id), suppression en cascade ; `obligation_id` → regulatory_obligations(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, document_id` → business_documents(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `verified_by` → users(id), suppression mise à vide.

Index : `compliance_items_document_idx` `btree (document_id)` ; `compliance_items_establishment_id_fk_idx` `btree (establishment_id)` ; `compliance_items_obligation_id_fk_idx` `btree (obligation_id)` ; `compliance_items_pkey` (clé primaire) `btree (id)` ; `compliance_items_uq` (unique) `btree (organization_id, establishment_id, obligation_id)` ; `compliance_items_verified_by_fkx` `btree (verified_by)`.

Contrôles : `compliance_items_in_progress_ck` `CHECK (((status <> 'en_cours'::text) OR (note IS NOT NULL)))` ; `compliance_items_proof_ck` `CHECK ((((status <> 'verifie'::text) OR (document_id IS NOT NULL)) AND ((status <> 'non_applicable_declare'::text) OR (reason IS NOT NULL))))` ; `compliance_items_status_ck` `CHECK ((status = ANY (ARRAY['verifie'::text, 'non_applicable_declare'::text, 'en_cours'::text])))`.

<a id="t-cooling_methods"></a>

### cooling_methods

Méthodes de refroidissement rapide de l'établissement (v0.325) : cellule, bain glacé, paliers… avec volume conseillé et seuils.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  | personnel |
| `method` | text | non |  |  |
| `equipment_id` | uuid | oui |  |  |
| `max_quantity_kg` | numeric(8,2) | oui |  |  |
| `container` | text | oui |  |  |
| `target_temp` | numeric(5,1) | non | `'10'::numeric` |  |
| `max_minutes` | integer | non | `120` |  |
| `check_every_minutes` | integer | oui |  |  |
| `steps` | text | oui |  |  |
| `position` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `equipment_id` → equipment(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, equipment_id` → equipment(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `cooling_methods_created_by_fkx` `btree (created_by)` ; `cooling_methods_equipment_idx` `btree (equipment_id)` ; `cooling_methods_est_idx` `btree (establishment_id)` ; `cooling_methods_id_org_uq` (unique) `btree (id, organization_id)` ; `cooling_methods_org_idx` `btree (organization_id, establishment_id)` ; `cooling_methods_pkey` (clé primaire) `btree (id)`.

Contrôles : `cooling_methods_every_ck` `CHECK (((check_every_minutes IS NULL) OR ((check_every_minutes >= 5) AND (check_every_minutes <= 120))))` ; `cooling_methods_method_ck` `CHECK ((method = ANY (ARRAY['cellule'::text, 'bain_glace'::text, 'paliers'::text, 'autre'::text])))` ; `cooling_methods_minutes_ck` `CHECK (((max_minutes >= 10) AND (max_minutes <= 120)))` ; `cooling_methods_qty_ck` `CHECK (((max_quantity_kg IS NULL) OR (max_quantity_kg > (0)::numeric)))` ; `cooling_methods_target_ck` `CHECK (((target_temp <= (10)::numeric) AND (target_temp >= ('-5'::integer)::numeric)))`.

<a id="t-dish_quality_checks"></a>

### dish_quality_checks

Contrôle qualité d'un plat au passe (v0.162) : grammage pesé, dressage, photo.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `recipe_id` | uuid | non |  |  |
| `checked_at` | timestamptz | non | `now()` |  |
| `checked_by` | uuid | non |  |  |
| `weight_g` | integer | oui |  |  |
| `target_weight_g` | integer | oui |  |  |
| `tolerance_pct` | smallint | oui |  |  |
| `plating_ok` | boolean | non |  |  |
| `temperature_ok` | boolean | oui |  |  |
| `conform` | boolean | non |  |  |
| `comment` | text | oui |  | personnel |
| `photo` | bytea | oui |  | personnel |
| `photo_mime` | text | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `checked_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, recipe_id` → recipes(organization_id, id), suppression en cascade ; `recipe_id` → recipes(id), suppression en cascade.

Index : `dish_quality_checks_cancelled_by_fkx` `btree (cancelled_by)` ; `dish_quality_checks_checked_by_fkx` `btree (checked_by)` ; `dish_quality_checks_est_idx` `btree (organization_id, establishment_id, checked_at)` ; `dish_quality_checks_establishment_id_fk_idx` `btree (establishment_id)` ; `dish_quality_checks_pkey` (clé primaire) `btree (id)` ; `dish_quality_checks_recipe_idx` `btree (recipe_id, checked_at)`.

Contrôles : `dish_quality_checks_cancel_ck` `CHECK (((cancelled_at IS NULL) OR ((cancelled_by IS NOT NULL) AND (cancel_reason IS NOT NULL))))` ; `dish_quality_checks_weight_ck` `CHECK ((((weight_g IS NULL) OR ((weight_g >= 1) AND (weight_g <= 20000))) AND ((target_weight_g IS NULL) OR ((target_weight_g >= 1) AND (target_weight_g <= 20000)))))`.

Déclencheurs : `dish_quality_checks_cancel_only`, `dish_quality_checks_no_delete`, `dish_quality_checks_no_truncate`.

<a id="t-duerp_risks"></a>

### duerp_risks

Risque d'une unité : danger, situation, mesures existantes, cotation saisie (1 à 4), action de prévention.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `unit_id` | uuid | non |  |  |
| `hazard` | text | non |  |  |
| `situation` | text | non |  |  |
| `existing_measures` | text | oui |  |  |
| `gravity` | integer | oui |  |  |
| `probability` | integer | oui |  |  |
| `planned_action` | text | oui |  |  |
| `action_owner` | text | oui |  |  |
| `action_due` | date | oui |  |  |
| `action_status` | text | oui |  |  |
| `from_template` | boolean | non | `false` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, unit_id` → duerp_units(organization_id, id), suppression en cascade ; `unit_id` → duerp_units(id), suppression en cascade.

Index : `duerp_risks_est_idx` `btree (organization_id, establishment_id)` ; `duerp_risks_establishment_id_fk_idx` `btree (establishment_id)` ; `duerp_risks_pkey` (clé primaire) `btree (id)` ; `duerp_risks_unit_idx` `btree (unit_id)`.

Contrôles : `duerp_risks_action_ck` `CHECK (((action_status IS NULL) OR ((action_status = ANY (ARRAY['a_faire'::text, 'en_cours'::text, 'faite'::text])) AND (planned_action IS NOT NULL))))` ; `duerp_risks_scale_ck` `CHECK ((((gravity IS NULL) OR ((gravity >= 1) AND (gravity <= 4))) AND ((probability IS NULL) OR ((probability >= 1) AND (probability <= 4)))))`.

<a id="t-duerp_units"></a>

### duerp_units

DUERP (v0.93, ADR-103) : unités de travail d'un établissement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `description` | text | oui |  |  |
| `headcount` | integer | oui |  |  |
| `position` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `duerp_units_est_idx` `btree (organization_id, establishment_id)` ; `duerp_units_establishment_id_fk_idx` `btree (establishment_id)` ; `duerp_units_id_org_uq` (unique) `btree (id, organization_id)` ; `duerp_units_name_uq` (unique) `btree (establishment_id, lower(name)) WHERE (archived_at IS NULL)` ; `duerp_units_pkey` (clé primaire) `btree (id)`.

Contrôles : `duerp_units_headcount_ck` `CHECK (((headcount IS NULL) OR (headcount >= 0)))`.

<a id="t-duerp_versions"></a>

### duerp_versions

Version publiée du DUERP : instantané figé (ajout seul, trigger altair_forbid_mutation), numérotée par établissement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `version_no` | integer | non |  |  |
| `note` | text | non |  | personnel |
| `snapshot` | jsonb | non |  |  |
| `published_by` | uuid | oui |  |  |
| `published_by_name` | text | non |  | personnel |
| `published_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `duerp_versions_no_uq` (unique) `btree (establishment_id, version_no)` ; `duerp_versions_org_idx` `btree (organization_id)` ; `duerp_versions_pkey` (clé primaire) `btree (id)`.

Déclencheurs : `duerp_versions_append_only`, `duerp_versions_no_truncate`.

<a id="t-equipment"></a>

### equipment

Équipements de l'établissement (froid, maintien au chaud…).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `kind` | text | non |  |  |
| `location` | text | oui |  |  |
| `temp_tracked` | boolean | non | `true` |  |
| `temp_min` | numeric(5,1) | oui |  |  |
| `temp_max` | numeric(5,1) | oui |  |  |
| `readings_per_day` | integer | non | `2` |  |
| `position` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `brand` | text | oui |  |  |
| `model` | text | oui |  |  |
| `serial_number` | text | oui |  |  |
| `installed_on` | date | oui |  |  |
| `warranty_until` | date | oui |  |  |
| `service_partner` | text | oui |  |  |
| `service_phone` | text | oui |  | personnel |
| `service_every_months` | integer | oui |  |  |
| `purchase_price_ht` | numeric(19,2) | oui |  |  |
| `food_category` | text | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `equipment_created_by_fkx` `btree (created_by)` ; `equipment_est_idx` `btree (organization_id, establishment_id)` ; `equipment_establishment_id_fk_idx` `btree (establishment_id)` ; `equipment_org_id_uq` (unique) `btree (organization_id, id)` ; `equipment_pkey` (clé primaire) `btree (id)`.

Contrôles : `equipment_kind_ck` `CHECK ((kind = ANY (ARRAY['refrigerateur'::text, 'chambre_positive'::text, 'congelateur'::text, 'chambre_negative'::text, 'vitrine'::text, 'saladette'::text, 'cellule'::text, 'maintien_chaud'::text, 'friteuse'::text, 'four'::text, 'cuisson'::text, 'lave_vaisselle'::text, 'hotte'::text, 'machine_cafe'::text, 'machine_glacons'::text, 'climatisation'::text, 'securite'::text, 'autre'::text])))` ; `equipment_price_ck` `CHECK (((purchase_price_ht IS NULL) OR (purchase_price_ht >= (0)::numeric)))` ; `equipment_range_ck` `CHECK (((temp_min IS NULL) OR (temp_max IS NULL) OR (temp_min <= temp_max)))` ; `equipment_rpd_ck` `CHECK (((readings_per_day >= 1) AND (readings_per_day <= 4)))`.

Déclencheurs : `equipment_normalize_contacts`.

<a id="t-equipment_threshold_changes"></a>

### equipment_threshold_changes

HX-24 (v0.612) : historique des changements de plage d'un équipement, avec le motif (obligatoire).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `equipment_id` | uuid | non |  |  |
| `old_min` | numeric(5,1) | oui |  |  |
| `old_max` | numeric(5,1) | oui |  |  |
| `new_min` | numeric(5,1) | oui |  |  |
| `new_max` | numeric(5,1) | oui |  |  |
| `reason` | text | non |  | personnel |
| `changed_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `changed_by` → users(id), suppression aucune action ; `equipment_id` → equipment(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, equipment_id` → equipment(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `equipment_threshold_changes_changed_by_fkx` `btree (changed_by)` ; `equipment_threshold_changes_eq_idx` `btree (equipment_id, created_at)` ; `equipment_threshold_changes_establishment_id_fkx` `btree (establishment_id)` ; `equipment_threshold_changes_org_idx` `btree (organization_id, establishment_id)` ; `equipment_threshold_changes_pkey` (clé primaire) `btree (id)`.

Contrôles : `equipment_threshold_changes_reason_ck` `CHECK ((length(TRIM(BOTH FROM reason)) >= 3))`.

Déclencheurs : `equipment_threshold_changes_append_only`, `equipment_threshold_changes_no_truncate`.

<a id="t-haccp_corrective_actions"></a>

### haccp_corrective_actions

Registre des actions correctives HACCP (v0.136) : ouvert automatiquement à chaque écart détecté (sonde hors plage ou muette, relevés ou nettoyage non faits la veille, lot à date limite dépassée encore en stock) ou à l…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `source` | text | non |  |  |
| `source_id` | uuid | oui |  |  |
| `dedup_key` | text | oui |  |  |
| `title` | text | non |  |  |
| `detail` | text | oui |  |  |
| `detected_at` | timestamptz | non | `now()` |  |
| `action_taken` | text | oui |  |  |
| `closed_at` | timestamptz | oui |  |  |
| `closed_by` | uuid | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `immediate_action` | text | oui |  |  |
| `proposed_action` | text | oui |  |  |
| `proposed_at` | timestamptz | oui |  |  |
| `proposed_by` | uuid | oui |  |  |
| `refusal_note` | text | oui |  | personnel |

Clés étrangères : `closed_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `proposed_by` → users(id), suppression aucune action.

Index : `haccp_corrective_actions_closed_by_fkx` `btree (closed_by)` ; `haccp_corrective_actions_created_by_fkx` `btree (created_by)` ; `haccp_corrective_actions_dedup_uq` (unique) `btree (organization_id, dedup_key)` ; `haccp_corrective_actions_establishment_id_fk_idx` `btree (establishment_id)` ; `haccp_corrective_actions_id_org_uq` (unique) `btree (id, organization_id)` ; `haccp_corrective_actions_open_idx` `btree (organization_id, establishment_id, detected_at) WHERE (closed_at IS NULL)` ; `haccp_corrective_actions_pkey` (clé primaire) `btree (id)` ; `haccp_corrective_actions_proposed_by_fkx` `btree (proposed_by)`.

Contrôles : `haccp_corrective_actions_close_ck` `CHECK ((((closed_at IS NULL) = (action_taken IS NULL)) AND ((closed_at IS NULL) = (closed_by IS NULL))))` ; `haccp_corrective_actions_proposal_ck` `CHECK ((((proposed_at IS NULL) = (proposed_action IS NULL)) AND ((proposed_at IS NULL) = (proposed_by IS NULL))))` ; `haccp_corrective_actions_source_ck` `CHECK ((source = ANY (ARRAY['sonde_hors_plage'::text, 'sonde_muette'::text, 'releves_manquants'::text, 'nettoyage_manquant'::text, 'date_limite'::text, 'manuel'::text, 'rappel_produit'::text, 'nuisibles'::text, 'releve_hors_plage'::text, 'thermometre'::text, 'reception'::text, 'laboratoire'::text, 'rappel_fournisseur'::text, 'tiac'::text, 'huile'::text, 'temperature_produit'::text, 'refroidissement'::text, 'liste_controle'::text])))`.

Déclencheurs : `haccp_corrective_actions_guard`, `haccp_corrective_actions_no_truncate`.

<a id="t-haccp_day_settings"></a>

### haccp_day_settings

Heures du HACCP par établissement (v0.383, écran « À faire maintenant ») : heures des tournées de relevés de température et rappel le jour même au responsable quand une tâche HACCP n'est pas faite après son heure limite.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `reading_times` | jsonb | non | `'[]'::jsonb` |  |
| `alert_after_minutes` | integer | oui | `30` |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `closed_weekdays` | jsonb | oui |  |  |
| `open_on` | date | oui |  |  |
| `default_due_by` | text | oui |  |  |
| `witness_samples` | boolean | non | `false` |  |
| `open_days` | jsonb | non | `'[]'::jsonb` |  |
| `closures` | jsonb | non | `'[]'::jsonb` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `haccp_day_settings_org_idx` `btree (organization_id)` ; `haccp_day_settings_pkey` (clé primaire) `btree (establishment_id)` ; `haccp_day_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `haccp_day_settings_alert_ck` `CHECK (((alert_after_minutes IS NULL) OR ((alert_after_minutes >= 0) AND (alert_after_minutes <= 240))))`.

<a id="t-haccp_establishment_archives"></a>

### haccp_establishment_archives

HX-22 (v0.612) : registres HACCP d'un établissement supprimé, gardés en lecture seule (dossiers PDF figés faits juste avant l'effacement).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `source_establishment_id` | uuid | non |  |  |
| `establishment_name` | text | non |  |  |
| `period_from` | date | non |  |  |
| `period_to` | date | non |  |  |
| `pdf` | bytea | non |  |  |
| `sha256` | text | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `haccp_establishment_archives_org_idx` `btree (organization_id, created_at)` ; `haccp_establishment_archives_pkey` (clé primaire) `btree (id)`.

Déclencheurs : `haccp_establishment_archives_append_only`, `haccp_establishment_archives_no_truncate`.

<a id="t-haccp_import_batches"></a>

### haccp_import_batches

Import de l'historique HACCP d'un autre logiciel : un fichier importé (Excel, CSV ou PDF), gardé tel quel avec son empreinte.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `file_name` | text | non |  |  |
| `mime` | text | non |  |  |
| `file` | bytea | non |  |  |
| `file_size` | integer | non |  |  |
| `sha256` | text | non |  |  |
| `period_from` | date | oui |  |  |
| `period_to` | date | oui |  |  |
| `record_count` | integer | non |  |  |
| `duplicate_count` | integer | non | `0` |  |
| `unreadable_count` | integer | non | `0` |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `haccp_import_batches_cancelled_by_fkx` `btree (cancelled_by)` ; `haccp_import_batches_created_by_fkx` `btree (created_by)` ; `haccp_import_batches_est_idx` `btree (organization_id, establishment_id, created_at)` ; `haccp_import_batches_establishment_fkx` `btree (establishment_id)` ; `haccp_import_batches_file_uq` (unique) `btree (establishment_id, sha256) WHERE (cancelled_at IS NULL)` ; `haccp_import_batches_id_org_uq` (unique) `btree (id, organization_id)` ; `haccp_import_batches_pkey` (clé primaire) `btree (id)`.

Contrôles : `haccp_import_batches_kind_ck` `CHECK ((kind = ANY (ARRAY['mixte'::text, 'temperatures'::text, 'nettoyage'::text, 'receptions'::text, 'tracabilite'::text, 'huiles'::text, 'checklists'::text, 'produit'::text])))` ; `haccp_import_batches_size_ck` `CHECK (((file_size >= 1) AND (file_size <= 5242880)))`.

Déclencheurs : `haccp_import_batches_cancel_only`, `haccp_import_batches_no_delete`, `haccp_import_batches_no_truncate`.

<a id="t-haccp_imported_records"></a>

### haccp_imported_records

Une ligne d'historique importée : valeurs du fichier d'origine, auteur écrit par l'ancien logiciel, jamais un compte ALTAIR.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `batch_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `occurred_at` | timestamptz | non |  |  |
| `has_time` | boolean | non |  |  |
| `item` | text | non |  |  |
| `detail` | text | non | `''::text` |  |
| `value` | text | non | `''::text` |  |
| `conform` | boolean | oui |  |  |
| `corrective_action` | text | oui |  |  |
| `comment` | text | oui |  | personnel |
| `done_by` | text | oui |  | personnel |
| `dedup_key` | text | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `batch_id` → haccp_import_batches(id), suppression refusée ; `cancelled_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, batch_id` → haccp_import_batches(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `haccp_imported_records_batch_idx` `btree (batch_id)` ; `haccp_imported_records_cancelled_by_fkx` `btree (cancelled_by)` ; `haccp_imported_records_dedup_uq` (unique) `btree (establishment_id, dedup_key) WHERE (cancelled_at IS NULL)` ; `haccp_imported_records_est_idx` `btree (organization_id, establishment_id, kind, occurred_at)` ; `haccp_imported_records_establishment_fkx` `btree (establishment_id)` ; `haccp_imported_records_pkey` (clé primaire) `btree (id)`.

Contrôles : `haccp_imported_records_kind_ck` `CHECK ((kind = ANY (ARRAY['temperatures'::text, 'nettoyage'::text, 'receptions'::text, 'tracabilite'::text, 'huiles'::text, 'checklists'::text, 'produit'::text])))`.

Déclencheurs : `haccp_imported_records_cancel_only`, `haccp_imported_records_no_delete`, `haccp_imported_records_no_truncate`.

<a id="t-haccp_late_alerts"></a>

### haccp_late_alerts

Rappels « tâche HACCP en retard » déjà envoyés (un seul par tâche, par établissement et par jour).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `day` | date | non |  |  |
| `task_key` | text | non |  |  |
| `title` | text | non |  |  |
| `sent_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `haccp_late_alerts_org_idx` `btree (organization_id, day)` ; `haccp_late_alerts_pkey` (clé primaire) `btree (id)` ; `haccp_late_alerts_uq` (unique) `btree (establishment_id, day, task_key)`.

<a id="t-haccp_pms_profiles"></a>

### haccp_pms_profiles

Plan de maîtrise sanitaire (v0.390) : ce qu'ALTAIR ne peut pas déduire des réglages (responsable, activité, eau, déchets) et la dernière validation du plan par le responsable, avec l'empreinte du plan validé : un plan…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `responsible_name` | text | oui |  | personnel |
| `on_site` | boolean | oui |  |  |
| `takeaway` | boolean | oui |  |  |
| `delivery` | boolean | oui |  |  |
| `water_source` | text | oui |  |  |
| `water_note` | text | oui |  | personnel |
| `waste_note` | text | oui |  | personnel |
| `validated_at` | timestamptz | oui |  |  |
| `validated_by` | uuid | oui |  |  |
| `validated_by_name` | text | oui |  | personnel |
| `validated_fingerprint` | text | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `production_families` | text[] | oui |  |  |
| `ccp_answers` | jsonb | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide ; `validated_by` → users(id), suppression mise à vide.

Index : `haccp_pms_profiles_org_idx` `btree (organization_id)` ; `haccp_pms_profiles_pkey` (clé primaire) `btree (establishment_id)` ; `haccp_pms_profiles_updated_by_fkx` `btree (updated_by)` ; `haccp_pms_profiles_validated_by_fkx` `btree (validated_by)`.

Contrôles : `haccp_pms_profiles_water_ck` `CHECK (((water_source IS NULL) OR (water_source = ANY (ARRAY['reseau_public'::text, 'forage'::text, 'autre'::text]))))`.

<a id="t-haccp_pms_versions"></a>

### haccp_pms_versions

HX-05 (v0.612) : chaque validation du plan de maîtrise sanitaire garde sa version (copie figée du plan + empreinte).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `version` | integer | non |  |  |
| `fingerprint` | text | non |  |  |
| `content` | jsonb | non |  |  |
| `validated_by` | uuid | non |  |  |
| `validated_by_name` | text | non |  | personnel |
| `validated_at` | timestamptz | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `validated_by` → users(id), suppression aucune action.

Index : `haccp_pms_versions_org_idx` `btree (organization_id, establishment_id)` ; `haccp_pms_versions_pkey` (clé primaire) `btree (id)` ; `haccp_pms_versions_uq` (unique) `btree (establishment_id, version)` ; `haccp_pms_versions_validated_by_fkx` `btree (validated_by)`.

Déclencheurs : `haccp_pms_versions_append_only`, `haccp_pms_versions_no_truncate`.

<a id="t-haccp_sealed_archives"></a>

### haccp_sealed_archives

C01-265 : empreintes des dossiers scellés d'un établissement supprimé (ajout seul).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `source_establishment_id` | uuid | non |  |  |
| `establishment_name` | text | non |  |  |
| `kind` | text | non |  |  |
| `period_from` | date | non |  |  |
| `period_to` | date | non |  |  |
| `verify_token` | text | non |  | secret |
| `sha256` | text | non |  |  |
| `bytes` | integer | oui |  |  |
| `sealed_at` | timestamptz | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `haccp_sealed_archives_org_idx` `btree (organization_id)` ; `haccp_sealed_archives_pkey` (clé primaire) `btree (id)` ; `haccp_sealed_archives_token_uq` (unique) `btree (verify_token)`.

Déclencheurs : `haccp_sealed_archives_append_only`, `haccp_sealed_archives_no_truncate`.

<a id="t-haccp_sealed_exports"></a>

### haccp_sealed_exports

Registres HACCP scellés (v0.172) : empreinte SHA-256 du PDF exporté et jeton public de vérification (QR imprimé dans le PDF).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non | `'dossier'::text` |  |
| `period_from` | date | non |  |  |
| `period_to` | date | non |  |  |
| `verify_token` | text | non |  | secret |
| `sha256` | text | oui |  |  |
| `bytes` | integer | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `haccp_sealed_exports_created_by_fkx` `btree (created_by)` ; `haccp_sealed_exports_est_idx` `btree (organization_id, establishment_id, created_at)` ; `haccp_sealed_exports_establishment_id_fk_idx` `btree (establishment_id)` ; `haccp_sealed_exports_pkey` (clé primaire) `btree (id)` ; `haccp_sealed_exports_token_uq` (unique) `btree (verify_token)`.

Contrôles : `haccp_sealed_exports_kind_ck` `CHECK ((kind = ANY (ARRAY['dossier'::text, 'pms'::text])))`.

<a id="t-haccp_thermometers"></a>

### haccp_thermometers

Thermomètres de l'établissement (v0.399) : vérifiés chaque mois dans l'eau glacée (0 °C).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `kind` | text | non | `'sonde'::text` |  |
| `last_reminder_at` | timestamptz | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `haccp_thermometers_created_by_fkx` `btree (created_by)` ; `haccp_thermometers_est_idx` `btree (organization_id, establishment_id)` ; `haccp_thermometers_establishment_idx` `btree (establishment_id)` ; `haccp_thermometers_id_org_uq` (unique) `btree (id, organization_id)` ; `haccp_thermometers_pkey` (clé primaire) `btree (id)`.

Contrôles : `haccp_thermometers_kind_ck` `CHECK ((kind = ANY (ARRAY['sonde'::text, 'infrarouge'::text, 'enceinte'::text])))`.

<a id="t-incidents"></a>

### incidents

Registre des incidents (hors panne d'équipement, suivie en Maintenance) : client, accident, casse, vol, sécurité, hygiène…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `severity` | text | non |  |  |
| `title` | text | non |  |  |
| `description` | text | oui |  |  |
| `actions_taken` | text | oui |  |  |
| `occurred_at` | timestamptz | non |  |  |
| `photo` | bytea | oui |  | personnel |
| `photo_mime` | text | oui |  |  |
| `status` | text | non | `'ouvert'::text` |  |
| `reported_by` | uuid | non |  |  |
| `reported_at` | timestamptz | non | `now()` |  |
| `closed_at` | timestamptz | oui |  |  |
| `closed_by` | uuid | oui |  |  |
| `follow_up` | text | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `closed_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `reported_by` → users(id), suppression aucune action.

Index : `incidents_closed_by_fkx` `btree (closed_by)` ; `incidents_est_idx` `btree (organization_id, establishment_id, occurred_at)` ; `incidents_establishment_id_fk_idx` `btree (establishment_id)` ; `incidents_pkey` (clé primaire) `btree (id)` ; `incidents_reported_by_fkx` `btree (reported_by)`.

Contrôles : `incidents_closed_ck` `CHECK (((status = 'ouvert'::text) OR ((closed_at IS NOT NULL) AND (follow_up IS NOT NULL))))` ; `incidents_kind_ck` `CHECK ((kind = ANY (ARRAY['client'::text, 'accident'::text, 'casse'::text, 'vol'::text, 'securite'::text, 'hygiene'::text, 'livraison'::text, 'autre'::text])))` ; `incidents_severity_ck` `CHECK ((severity = ANY (ARRAY['mineur'::text, 'important'::text, 'grave'::text])))` ; `incidents_status_ck` `CHECK ((status = ANY (ARRAY['ouvert'::text, 'clos'::text])))`.

Déclencheurs : `incidents_no_delete`, `incidents_no_truncate`.

<a id="t-inspection_shares"></a>

### inspection_shares

Lien temporaire en lecture seule pour un contrôleur (mode S.O.S., v0.95, ADR-105).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `inspector_code` | text | non |  |  |
| `token_hash` | text | non |  | secret |
| `label` | text | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_by_name` | text | non |  | personnel |
| `expires_at` | timestamptz | non |  |  |
| `revoked_at` | timestamptz | oui |  |  |
| `access_count` | integer | non | `0` |  |
| `last_access_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `scope` | text | non | `'conformite'::text` |  |
| `period_from` | date | oui |  |  |
| `period_to` | date | oui |  |  |
| `pieces` | jsonb | non | `'[]'::jsonb` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `inspection_shares_created_by_fkx` `btree (created_by)` ; `inspection_shares_est_idx` `btree (organization_id, establishment_id)` ; `inspection_shares_establishment_id_fk_idx` `btree (establishment_id)` ; `inspection_shares_pkey` (clé primaire) `btree (id)` ; `inspection_shares_token_uq` (unique) `btree (token_hash)`.

Contrôles : `inspection_shares_scope_ck` `CHECK (((scope = ANY (ARRAY['conformite'::text, 'haccp'::text, 'rh'::text, 'administratif'::text])) AND ((scope = 'conformite'::text) OR ((period_from IS NOT NULL) AND (period_to IS NOT NULL) AND (period_from <= period_to)))))`.

<a id="t-kitchen_labels"></a>

### kitchen_labels

Étiquette cuisine imprimée : préparation maison (DLC + liste INCO), produit entamé (DLC secondaire) ou plat témoin.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `recipe_id` | uuid | oui |  |  |
| `item_id` | uuid | oui |  |  |
| `product_label` | text | non |  |  |
| `lot_number` | text | non |  |  |
| `supplier_lot` | text | oui |  |  |
| `produced_at` | timestamptz | non |  |  |
| `dlc` | date | non |  |  |
| `original_dlc` | date | oui |  |  |
| `shelf_life_days` | smallint | non |  |  |
| `service` | text | oui |  |  |
| `quantity` | text | oui |  |  |
| `allergens` | text[] | non | `'{}'::text[]` |  |
| `allergen_traces` | text[] | non | `'{}'::text[]` |  |
| `ingredients` | jsonb | non | `'[]'::jsonb` |  |
| `storage_note` | text | oui |  | personnel |
| `format` | text | non |  |  |
| `copies` | smallint | non | `1` |  |
| `trace_label_id` | uuid | oui |  |  |
| `printed_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `prepared_by` | text | oui |  | personnel |
| `original_date_kind` | text | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `item_id` → purchase_items(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, item_id` → purchase_items(organization_id, id), suppression mise à vide ; `organization_id, recipe_id` → recipes(organization_id, id), suppression mise à vide ; `organization_id, trace_label_id` → trace_labels(organization_id, id), suppression mise à vide ; `printed_by` → users(id), suppression aucune action ; `recipe_id` → recipes(id), suppression mise à vide ; `trace_label_id` → trace_labels(id), suppression mise à vide.

Index : `kitchen_labels_cancelled_by_fkx` `btree (cancelled_by)` ; `kitchen_labels_est_idx` `btree (organization_id, establishment_id, produced_at)` ; `kitchen_labels_item_id_fk_idx` `btree (item_id)` ; `kitchen_labels_lot_uq` (unique) `btree (establishment_id, lot_number)` ; `kitchen_labels_pkey` (clé primaire) `btree (id)` ; `kitchen_labels_printed_by_fkx` `btree (printed_by)` ; `kitchen_labels_recipe_id_fk_idx` `btree (recipe_id)` ; `kitchen_labels_trace_label_id_fk_idx` `btree (trace_label_id)`.

Contrôles : `kitchen_labels_copies_ck` `CHECK ((((copies >= 1) AND (copies <= 50)) AND ((shelf_life_days >= 0) AND (shelf_life_days <= 90))))` ; `kitchen_labels_date_kind_ck` `CHECK (((original_date_kind IS NULL) OR (original_date_kind = ANY (ARRAY['dlc'::text, 'ddm'::text]))))` ; `kitchen_labels_format_ck` `CHECK ((format = ANY (ARRAY['62x29'::text, '62x100'::text, '102x152'::text])))` ; `kitchen_labels_kind_ck` `CHECK ((kind = ANY (ARRAY['production'::text, 'ouverture'::text, 'temoin'::text, 'decongelation'::text])))` ; `kitchen_labels_service_ck` `CHECK (((service IS NULL) OR (service = ANY (ARRAY['midi'::text, 'soir'::text]))))`.

Déclencheurs : `kitchen_labels_cancel_only`, `kitchen_labels_no_delete`, `kitchen_labels_no_truncate`.

<a id="t-lab_contracts"></a>

### lab_contracts

Prélèvements laboratoire (v0.252) : contrat du laboratoire, passages (date, prélèvements, résultat) et documents (contrat, rapport ou dossier du passage), sur le modèle des nuisibles.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `provider_name` | text | non |  |  |
| `contact_phone` | text | oui |  | personnel |
| `contact_email` | text | oui |  | personnel |
| `starts_on` | date | oui |  |  |
| `ends_on` | date | oui |  |  |
| `visits_per_year` | integer | oui |  |  |
| `notes` | text | oui |  | personnel |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `lab_contracts_created_by_fkx` `btree (created_by)` ; `lab_contracts_est_idx` `btree (establishment_id)` ; `lab_contracts_id_org_uq` (unique) `btree (id, organization_id)` ; `lab_contracts_org_idx` `btree (organization_id, establishment_id)` ; `lab_contracts_pkey` (clé primaire) `btree (id)`.

Contrôles : `lab_contracts_visits_ck` `CHECK (((visits_per_year IS NULL) OR ((visits_per_year >= 1) AND (visits_per_year <= 52))))`.

Déclencheurs : `lab_contracts_normalize_contacts`.

<a id="t-lab_documents"></a>

### lab_documents

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `contract_id` | uuid | oui |  |  |
| `visit_id` | uuid | oui |  |  |
| `file_name` | text | oui |  |  |
| `data` | bytea | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `added_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `removed_at` | timestamptz | oui |  |  |
| `removed_by` | uuid | oui |  |  |

Clés étrangères : `added_by` → users(id), suppression aucune action ; `contract_id` → lab_contracts(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, contract_id` → lab_contracts(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, visit_id` → lab_visits(organization_id, id), suppression en cascade ; `removed_by` → users(id), suppression aucune action ; `visit_id` → lab_visits(id), suppression en cascade.

Index : `lab_documents_added_by_fkx` `btree (added_by)` ; `lab_documents_contract_idx` `btree (contract_id)` ; `lab_documents_est_idx` `btree (establishment_id)` ; `lab_documents_org_idx` `btree (organization_id)` ; `lab_documents_pkey` (clé primaire) `btree (id)` ; `lab_documents_removed_by_fkx` `btree (removed_by)` ; `lab_documents_visit_idx` `btree (visit_id)`.

Contrôles : `lab_documents_kind_ck` `CHECK ((((kind = 'contrat'::text) AND (contract_id IS NOT NULL) AND (visit_id IS NULL)) OR ((kind = 'rapport'::text) AND (visit_id IS NOT NULL) AND (contract_id IS NULL))))` ; `lab_documents_size_ck` `CHECK ((size <= 5242880))`.

Déclencheurs : `lab_documents_guard`, `lab_documents_no_truncate`.

<a id="t-lab_visits"></a>

### lab_visits

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `contract_id` | uuid | oui |  |  |
| `visit_on` | date | non |  |  |
| `technician_name` | text | oui |  | personnel |
| `samples` | text | oui |  |  |
| `result` | text | non | `'en_attente'::text` |  |
| `result_note` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `result_correction_reason` | text | oui |  | personnel |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `contract_id` → lab_contracts(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, contract_id` → lab_contracts(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `recorded_by` → users(id), suppression aucune action.

Index : `lab_visits_cancelled_by_fkx` `btree (cancelled_by)` ; `lab_visits_contract_idx` `btree (contract_id)` ; `lab_visits_est_idx` `btree (establishment_id)` ; `lab_visits_id_org_uq` (unique) `btree (id, organization_id)` ; `lab_visits_org_idx` `btree (organization_id, establishment_id, visit_on)` ; `lab_visits_pkey` (clé primaire) `btree (id)` ; `lab_visits_recorded_by_fkx` `btree (recorded_by)`.

Contrôles : `lab_visits_result_ck` `CHECK ((result = ANY (ARRAY['en_attente'::text, 'conforme'::text, 'non_conforme'::text])))`.

Déclencheurs : `lab_visits_guard`, `lab_visits_no_truncate`.

<a id="t-maintenance_interventions"></a>

### maintenance_interventions

Interventions (entretien, réparation, contrôle réglementaire) : coût HT en décimal, prochaine échéance.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `equipment_id` | uuid | non |  |  |
| `issue_id` | uuid | oui |  |  |
| `performed_on` | date | non |  |  |
| `kind` | text | non |  |  |
| `provider` | text | oui |  |  |
| `description` | text | non |  |  |
| `cost_ht` | numeric(19,2) | oui |  |  |
| `invoice_ref` | text | oui |  |  |
| `next_due_on` | date | oui |  |  |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `equipment_id` → equipment(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `issue_id` → maintenance_issues(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, equipment_id` → equipment(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, issue_id` → maintenance_issues(organization_id, id), suppression aucune action ; `recorded_by` → users(id), suppression aucune action.

Index : `maintenance_interventions_cancelled_by_fkx` `btree (cancelled_by)` ; `maintenance_interventions_eq_idx` `btree (equipment_id, performed_on)` ; `maintenance_interventions_establishment_id_fk_idx` `btree (establishment_id)` ; `maintenance_interventions_issue_id_fk_idx` `btree (issue_id)` ; `maintenance_interventions_organization_id_fk_idx` `btree (organization_id)` ; `maintenance_interventions_pkey` (clé primaire) `btree (id)` ; `maintenance_interventions_recorded_by_fkx` `btree (recorded_by)`.

Contrôles : `maintenance_interventions_cost_ck` `CHECK (((cost_ht IS NULL) OR (cost_ht >= (0)::numeric)))` ; `maintenance_interventions_kind_ck` `CHECK ((kind = ANY (ARRAY['preventive'::text, 'curative'::text, 'reglementaire'::text])))`.

Déclencheurs : `maintenance_interventions_cancel_only`, `maintenance_interventions_no_delete`, `maintenance_interventions_no_truncate`.

<a id="t-maintenance_invoices"></a>

### maintenance_invoices

Factures de réparation et d'entretien (v0.158), rattachées à une panne ou à un équipement : lues dans Pennylane (rapprochement automatique par réparateur et montant), déposées en PDF (lu automatiquement) ou saisies.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `equipment_id` | uuid | non |  |  |
| `issue_id` | uuid | oui |  |  |
| `quote_id` | uuid | oui |  |  |
| `source` | text | non |  |  |
| `pennylane_record_id` | uuid | oui |  |  |
| `kind` | text | non | `'reparation'::text` |  |
| `repairer` | text | oui |  |  |
| `invoice_number` | text | oui |  |  |
| `invoice_date` | date | non |  |  |
| `amount_ht` | numeric(19,4) | oui |  |  |
| `amount_ttc` | numeric(19,4) | oui |  |  |
| `document` | bytea | oui |  |  |
| `document_mime` | text | oui |  |  |
| `document_name` | text | oui |  |  |
| `extracted` | jsonb | oui |  |  |
| `auto` | boolean | non | `false` |  |
| `match_reason` | text | oui |  | personnel |
| `linked_by` | uuid | oui |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `equipment_id` → equipment(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `issue_id` → maintenance_issues(id), suppression refusée ; `linked_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, equipment_id` → equipment(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, issue_id` → maintenance_issues(organization_id, id), suppression aucune action ; `organization_id, pennylane_record_id` → pennylane_records(organization_id, id), suppression en cascade ; `organization_id, quote_id` → maintenance_quotes(organization_id, id), suppression aucune action ; `pennylane_record_id` → pennylane_records(id), suppression en cascade ; `quote_id` → maintenance_quotes(id), suppression refusée.

Index : `maintenance_invoices_cancelled_by_fkx` `btree (cancelled_by)` ; `maintenance_invoices_equipment_id_fk_idx` `btree (equipment_id)` ; `maintenance_invoices_est_idx` `btree (organization_id, establishment_id, invoice_date)` ; `maintenance_invoices_establishment_id_fk_idx` `btree (establishment_id)` ; `maintenance_invoices_id_org_uq` (unique) `btree (id, organization_id)` ; `maintenance_invoices_issue_idx` `btree (issue_id)` ; `maintenance_invoices_linked_by_fkx` `btree (linked_by)` ; `maintenance_invoices_pennylane_record_id_fk_idx` `btree (pennylane_record_id)` ; `maintenance_invoices_pennylane_uq` (unique) `btree (pennylane_record_id) WHERE ((pennylane_record_id IS NOT NULL) AND (cancelled_at IS NULL))` ; `maintenance_invoices_pkey` (clé primaire) `btree (id)` ; `maintenance_invoices_quote_id_fk_idx` `btree (quote_id)`.

Contrôles : `maintenance_invoices_amount_ck` `CHECK ((((amount_ht IS NOT NULL) OR (amount_ttc IS NOT NULL)) AND ((amount_ht IS NULL) OR (amount_ht >= (0)::numeric)) AND ((amount_ttc IS NULL) OR (amount_ttc >= (0)::numeric))))` ; `maintenance_invoices_kind_ck` `CHECK ((kind = ANY (ARRAY['entretien'::text, 'reparation'::text, 'controle'::text])))` ; `maintenance_invoices_source_ck` `CHECK ((source = ANY (ARRAY['pennylane'::text, 'document'::text, 'saisie'::text])))`.

Déclencheurs : `maintenance_invoices_no_delete`, `maintenance_invoices_no_truncate`.

<a id="t-maintenance_issues"></a>

### maintenance_issues

Pannes signalées : statut ouvert → en_cours → resolu ; photo facultative.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `equipment_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `description` | text | oui |  |  |
| `severity` | text | non |  |  |
| `photo` | bytea | oui |  | personnel |
| `photo_mime` | text | oui |  |  |
| `status` | text | non | `'ouvert'::text` |  |
| `reported_by` | uuid | non |  |  |
| `reported_at` | timestamptz | non | `now()` |  |
| `resolved_at` | timestamptz | oui |  |  |
| `resolved_by` | uuid | oui |  |  |
| `resolution` | text | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `equipment_id` → equipment(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, equipment_id` → equipment(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `reported_by` → users(id), suppression aucune action ; `resolved_by` → users(id), suppression aucune action.

Index : `maintenance_issues_equipment_id_fk_idx` `btree (equipment_id)` ; `maintenance_issues_est_idx` `btree (organization_id, establishment_id, status)` ; `maintenance_issues_establishment_id_fk_idx` `btree (establishment_id)` ; `maintenance_issues_id_org_uq` (unique) `btree (id, organization_id)` ; `maintenance_issues_pkey` (clé primaire) `btree (id)` ; `maintenance_issues_reported_by_fkx` `btree (reported_by)` ; `maintenance_issues_resolved_by_fkx` `btree (resolved_by)`.

Contrôles : `maintenance_issues_severity_ck` `CHECK ((severity = ANY (ARRAY['bloquant'::text, 'genant'::text, 'mineur'::text])))` ; `maintenance_issues_status_ck` `CHECK ((status = ANY (ARRAY['ouvert'::text, 'en_cours'::text, 'resolu'::text])))`.

Déclencheurs : `maintenance_issues_no_delete`, `maintenance_issues_no_truncate`.

<a id="t-maintenance_quotes"></a>

### maintenance_quotes

Devis de réparation d'une panne (v0.158) : ajouté par la maintenance (PDF lu automatiquement ou montant saisi), puis validé ou refusé par la direction (droit « maintenance.approve »).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `issue_id` | uuid | non |  |  |
| `repairer` | text | non |  |  |
| `quote_ref` | text | oui |  |  |
| `received_on` | date | non |  |  |
| `amount_ht` | numeric(19,4) | oui |  |  |
| `amount_ttc` | numeric(19,4) | oui |  |  |
| `note` | text | oui |  | personnel |
| `document` | bytea | oui |  |  |
| `document_mime` | text | oui |  |  |
| `document_name` | text | oui |  |  |
| `extracted` | jsonb | oui |  |  |
| `status` | text | non | `'a_valider'::text` |  |
| `decided_by` | uuid | oui |  |  |
| `decided_at` | timestamptz | oui |  |  |
| `decision_note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `decided_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `issue_id` → maintenance_issues(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, issue_id` → maintenance_issues(organization_id, id), suppression aucune action.

Index : `maintenance_quotes_created_by_fkx` `btree (created_by)` ; `maintenance_quotes_decided_by_fkx` `btree (decided_by)` ; `maintenance_quotes_est_idx` `btree (organization_id, establishment_id, status)` ; `maintenance_quotes_establishment_id_fk_idx` `btree (establishment_id)` ; `maintenance_quotes_id_org_uq` (unique) `btree (id, organization_id)` ; `maintenance_quotes_issue_idx` `btree (issue_id)` ; `maintenance_quotes_one_valid_uq` (unique) `btree (issue_id) WHERE (status = 'valide'::text)` ; `maintenance_quotes_pkey` (clé primaire) `btree (id)`.

Contrôles : `maintenance_quotes_amount_ck` `CHECK ((((amount_ht IS NOT NULL) OR (amount_ttc IS NOT NULL)) AND ((amount_ht IS NULL) OR (amount_ht >= (0)::numeric)) AND ((amount_ttc IS NULL) OR (amount_ttc >= (0)::numeric))))` ; `maintenance_quotes_status_ck` `CHECK ((status = ANY (ARRAY['a_valider'::text, 'valide'::text, 'refuse'::text])))`.

Déclencheurs : `maintenance_quotes_no_delete`, `maintenance_quotes_no_truncate`.

<a id="t-oil_checks"></a>

### oil_checks

Contrôles des huiles de friture (bac = équipement « friteuse ») : contrôle, filtrage ou changement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `equipment_id` | uuid | non |  |  |
| `checked_at` | timestamptz | non | `now()` |  |
| `kind` | text | non |  |  |
| `temperature` | numeric(5,1) | oui |  |  |
| `polar_pct` | numeric(4,1) | oui |  |  |
| `conform` | boolean | non |  |  |
| `corrective_action` | text | oui |  |  |
| `comment` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `client_ref` | uuid | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `equipment_id` → equipment(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, equipment_id` → equipment(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `recorded_by` → users(id), suppression aucune action.

Index : `oil_checks_cancelled_by_fkx` `btree (cancelled_by)` ; `oil_checks_client_ref_uq` (unique) `btree (organization_id, client_ref) WHERE (client_ref IS NOT NULL)` ; `oil_checks_equipment_id_fk_idx` `btree (equipment_id)` ; `oil_checks_est_idx` `btree (organization_id, establishment_id, checked_at)` ; `oil_checks_establishment_id_fk_idx` `btree (establishment_id)` ; `oil_checks_pkey` (clé primaire) `btree (id)` ; `oil_checks_recorded_by_fkx` `btree (recorded_by)`.

Contrôles : `oil_checks_action_ck` `CHECK ((conform OR (corrective_action IS NOT NULL)))` ; `oil_checks_kind_ck` `CHECK ((kind = ANY (ARRAY['controle'::text, 'filtrage'::text, 'changement'::text])))`.

Déclencheurs : `oil_checks_cancel_only`, `oil_checks_no_delete`, `oil_checks_no_truncate`.

<a id="t-pest_control_contracts"></a>

### pest_control_contracts

Lutte contre les nuisibles (v0.172) : contrat du prestataire (n° Certibiocide, fréquence des visites, plan des pièges).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `provider_name` | text | non |  |  |
| `certibiocide_number` | text | oui |  |  |
| `contact_phone` | text | oui |  | personnel |
| `contact_email` | text | oui |  | personnel |
| `starts_on` | date | oui |  |  |
| `ends_on` | date | oui |  |  |
| `visits_per_year` | integer | oui |  |  |
| `trap_plan` | bytea | oui |  |  |
| `trap_plan_mime` | text | oui |  |  |
| `trap_plan_size` | integer | oui |  |  |
| `notes` | text | oui |  | personnel |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `pest_control_contracts_created_by_fkx` `btree (created_by)` ; `pest_control_contracts_est_idx` `btree (organization_id, establishment_id)` ; `pest_control_contracts_establishment_id_fk_idx` `btree (establishment_id)` ; `pest_control_contracts_id_org_uq` (unique) `btree (id, organization_id)` ; `pest_control_contracts_pkey` (clé primaire) `btree (id)`.

Contrôles : `pest_control_contracts_plan_ck` `CHECK (((trap_plan_size IS NULL) OR (trap_plan_size <= 5242880)))` ; `pest_control_contracts_visits_ck` `CHECK (((visits_per_year IS NULL) OR ((visits_per_year >= 1) AND (visits_per_year <= 52))))`.

Déclencheurs : `pest_control_contracts_normalize_contacts`.

<a id="t-pest_control_documents"></a>

### pest_control_documents

Documents nuisibles (v0.249) : contrat du prestataire (contract_id) et bons de passage (visit_id), photo ou PDF, autant que voulu.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `contract_id` | uuid | oui |  |  |
| `visit_id` | uuid | oui |  |  |
| `file_name` | text | oui |  |  |
| `data` | bytea | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `added_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `removed_at` | timestamptz | oui |  |  |
| `removed_by` | uuid | oui |  |  |

Clés étrangères : `added_by` → users(id), suppression aucune action ; `contract_id` → pest_control_contracts(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, contract_id` → pest_control_contracts(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, visit_id` → pest_control_visits(organization_id, id), suppression en cascade ; `removed_by` → users(id), suppression aucune action ; `visit_id` → pest_control_visits(id), suppression en cascade.

Index : `pest_control_documents_added_by_fkx` `btree (added_by)` ; `pest_control_documents_contract_fk_idx` `btree (contract_id)` ; `pest_control_documents_contract_idx` `btree (organization_id, contract_id)` ; `pest_control_documents_est_idx` `btree (establishment_id)` ; `pest_control_documents_pkey` (clé primaire) `btree (id)` ; `pest_control_documents_removed_by_fkx` `btree (removed_by)` ; `pest_control_documents_visit_fk_idx` `btree (visit_id)` ; `pest_control_documents_visit_idx` `btree (organization_id, visit_id)`.

Contrôles : `pest_control_documents_kind_ck` `CHECK ((((kind = 'contrat'::text) AND (contract_id IS NOT NULL) AND (visit_id IS NULL)) OR ((kind = 'bon_passage'::text) AND (visit_id IS NOT NULL) AND (contract_id IS NULL))))` ; `pest_control_documents_size_ck` `CHECK ((size <= 5242880))`.

Déclencheurs : `pest_control_documents_guard`, `pest_control_documents_no_truncate`.

<a id="t-pest_control_visits"></a>

### pest_control_visits

Passage du prestataire nuisibles (v0.172) : constat, nuisibles vus, mesures, signé par le technicien sur un lien temporaire (empreinte du jeton seule en base, valable 7 jours).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `contract_id` | uuid | oui |  |  |
| `visit_on` | date | non |  |  |
| `kind` | text | non | `'contrat'::text` |  |
| `technician_name` | text | oui |  | personnel |
| `activity` | text | oui |  |  |
| `pests` | text[] | non | `'{}'::text[]` |  |
| `findings` | text | oui |  |  |
| `actions` | text | oui |  |  |
| `recommendations` | text | oui |  |  |
| `products` | text | oui |  |  |
| `sign_token_hash` | text | oui |  | secret |
| `sign_token_expires_at` | timestamptz | oui |  |  |
| `signed_at` | timestamptz | oui |  |  |
| `signer_name` | text | oui |  | personnel |
| `signature` | bytea | oui |  | personnel |
| `corrective_action_id` | uuid | oui |  |  |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `contract_id` → pest_control_contracts(id), suppression mise à vide ; `corrective_action_id` → haccp_corrective_actions(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, contract_id` → pest_control_contracts(organization_id, id), suppression mise à vide ; `organization_id, corrective_action_id` → haccp_corrective_actions(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `recorded_by` → users(id), suppression aucune action.

Index : `pest_control_visits_cancelled_by_fkx` `btree (cancelled_by)` ; `pest_control_visits_contract_id_fk_idx` `btree (contract_id)` ; `pest_control_visits_corrective_action_id_fk_idx` `btree (corrective_action_id)` ; `pest_control_visits_est_idx` `btree (organization_id, establishment_id, visit_on)` ; `pest_control_visits_establishment_id_fk_idx` `btree (establishment_id)` ; `pest_control_visits_id_org_uq` (unique) `btree (id, organization_id)` ; `pest_control_visits_pkey` (clé primaire) `btree (id)` ; `pest_control_visits_recorded_by_fkx` `btree (recorded_by)` ; `pest_control_visits_token_uq` (unique) `btree (sign_token_hash) WHERE (sign_token_hash IS NOT NULL)`.

Contrôles : `pest_control_visits_activity_ck` `CHECK (((activity IS NULL) OR (activity = ANY (ARRAY['aucune'::text, 'faible'::text, 'forte'::text]))))` ; `pest_control_visits_kind_ck` `CHECK ((kind = ANY (ARRAY['contrat'::text, 'curatif'::text])))` ; `pest_control_visits_signed_ck` `CHECK (((signed_at IS NULL) = (signature IS NULL)))`.

Déclencheurs : `pest_control_visits_guard`, `pest_control_visits_no_truncate`.

<a id="t-posting_records"></a>

### posting_records

Affichages (v0.94, ADR-104) : une ligne par affiche préparée pour un établissement (catalogue src/lib/compliance/postings.ts).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `code` | text | non |  |  |
| `values` | jsonb | non | `'{}'::jsonb` |  |
| `location` | text | oui |  |  |
| `installed_on` | date | oui |  |  |
| `photo_mime` | text | oui |  |  |
| `photo_size` | integer | oui |  |  |
| `photo` | bytea | oui |  | personnel |
| `validated_by` | uuid | oui |  |  |
| `validated_by_name` | text | oui |  | personnel |
| `validated_at` | timestamptz | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `posted_digest` | text | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide ; `validated_by` → users(id), suppression mise à vide.

Index : `posting_records_org_idx` `btree (organization_id)` ; `posting_records_pkey` (clé primaire) `btree (id)` ; `posting_records_updated_by_fkx` `btree (updated_by)` ; `posting_records_uq` (unique) `btree (establishment_id, code)` ; `posting_records_validated_by_fkx` `btree (validated_by)`.

Contrôles : `posting_records_photo_ck` `CHECK ((((photo IS NULL) = (photo_mime IS NULL)) AND ((photo IS NULL) OR (photo_mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))))` ; `posting_records_validation_ck` `CHECK (((validated_at IS NULL) = (validated_by_name IS NULL)))`.

<a id="t-product_recalls"></a>

### product_recalls

Rappels de produits publiés par l'État (RappelConso, v0.172) : copie locale des fiches « alimentation », lue chaque jour sur l'API publique data.economie.gouv.fr (jeu rappelconso-v2-gtin-espaces), sans clé.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `source_id` | integer | non |  |  |
| `fiche_number` | text | oui |  |  |
| `version` | integer | oui |  |  |
| `published_at` | timestamptz | non |  |  |
| `label` | text | non |  |  |
| `brand` | text | oui |  |  |
| `subcategory` | text | oui |  |  |
| `references` | text | oui |  |  |
| `gtins` | text[] | non | `'{}'::text[]` |  |
| `lots` | text[] | non | `'{}'::text[]` |  |
| `reason` | text | oui |  | personnel |
| `risks` | text | oui |  |  |
| `consumer_actions` | text | oui |  |  |
| `sale_area` | text | oui |  |  |
| `distributors` | text | oui |  |  |
| `fiche_url` | text | oui |  |  |
| `image_url` | text | oui |  | personnel |
| `ends_on` | date | oui |  |  |
| `fetched_at` | timestamptz | non | `now()` |  |

Index : `product_recalls_pkey` (clé primaire) `btree (id)` ; `product_recalls_published_idx` `btree (published_at)` ; `product_recalls_source_uq` (unique) `btree (source_id)`.

<a id="t-product_temperature_points"></a>

### product_temperature_points

Points intermédiaires d'un refroidissement rapide (v0.325) : heure serveur, T°, étape.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `product_temperature_id` | uuid | non |  |  |
| `measured_at` | timestamptz | non | `now()` |  |
| `temperature` | numeric(5,1) | non |  |  |
| `note` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `client_ref` | uuid | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, product_temperature_id` → product_temperatures(organization_id, id), suppression aucune action ; `product_temperature_id` → product_temperatures(id), suppression refusée ; `recorded_by` → users(id), suppression aucune action.

Index : `product_temperature_points_cancelled_by_fkx` `btree (cancelled_by)` ; `product_temperature_points_client_ref_uq` (unique) `btree (organization_id, client_ref)` ; `product_temperature_points_est_idx` `btree (establishment_id)` ; `product_temperature_points_org_idx` `btree (organization_id, product_temperature_id)` ; `product_temperature_points_pkey` (clé primaire) `btree (id)` ; `product_temperature_points_pt_idx` `btree (product_temperature_id, measured_at)` ; `product_temperature_points_recorded_by_fkx` `btree (recorded_by)`.

Déclencheurs : `product_temperature_points_cancel_only`, `product_temperature_points_no_delete`, `product_temperature_points_no_truncate`.

<a id="t-product_temperatures"></a>

### product_temperatures

Températures produit : refroidissement et remise en température (début puis fin), contrôles à cœur (une mesure).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `product_label` | text | non |  |  |
| `start_at` | timestamptz | non | `now()` |  |
| `start_temp` | numeric(5,1) | non |  |  |
| `end_at` | timestamptz | oui |  |  |
| `end_temp` | numeric(5,1) | oui |  |  |
| `status` | text | non |  |  |
| `conform` | boolean | oui |  |  |
| `corrective_action` | text | oui |  |  |
| `comment` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `completed_by` | uuid | oui |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `cooling_method_id` | uuid | oui |  |  |
| `cooling_method` | text | oui |  |  |
| `cooling_method_name` | text | oui |  |  |
| `quantity_kg` | numeric(8,2) | oui |  |  |
| `container` | text | oui |  |  |
| `target_temp` | numeric(5,1) | oui |  |  |
| `max_minutes` | integer | oui |  |  |
| `danger_exit_at` | timestamptz | oui |  |  |
| `danger_minutes` | integer | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `completed_by` → users(id), suppression aucune action ; `cooling_method_id` → cooling_methods(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, cooling_method_id` → cooling_methods(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `recorded_by` → users(id), suppression aucune action.

Index : `product_temperatures_cancelled_by_fkx` `btree (cancelled_by)` ; `product_temperatures_completed_by_fkx` `btree (completed_by)` ; `product_temperatures_cooling_method_idx` `btree (cooling_method_id)` ; `product_temperatures_est_idx` `btree (organization_id, establishment_id, start_at)` ; `product_temperatures_establishment_id_fk_idx` `btree (establishment_id)` ; `product_temperatures_id_org_uq` (unique) `btree (id, organization_id)` ; `product_temperatures_pkey` (clé primaire) `btree (id)` ; `product_temperatures_recorded_by_fkx` `btree (recorded_by)`.

Contrôles : `product_temperatures_action_ck` `CHECK (((conform IS NOT FALSE) OR (corrective_action IS NOT NULL)))` ; `product_temperatures_cooling_method_ck` `CHECK (((cooling_method IS NULL) OR (cooling_method = ANY (ARRAY['cellule'::text, 'bain_glace'::text, 'paliers'::text, 'autre'::text]))))` ; `product_temperatures_kind_ck` `CHECK ((kind = ANY (ARRAY['refroidissement'::text, 'remise_en_temperature'::text, 'coeur_chaud'::text, 'coeur_froid'::text])))` ; `product_temperatures_quantity_ck` `CHECK (((quantity_kg IS NULL) OR (quantity_kg > (0)::numeric)))` ; `product_temperatures_status_ck` `CHECK ((status = ANY (ARRAY['en_cours'::text, 'termine'::text])))`.

Déclencheurs : `product_temperatures_guard`, `product_temperatures_no_delete`, `product_temperatures_no_truncate`.

<a id="t-reception_control_lines"></a>

### reception_control_lines

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `control_id` | uuid | non |  |  |
| `position` | integer | non |  |  |
| `item_id` | uuid | oui |  |  |
| `label` | text | non |  |  |
| `category` | text | non |  |  |
| `temperature` | numeric(5,1) | oui |  |  |
| `temp_max` | numeric(5,1) | oui |  |  |
| `dlc` | date | oui |  |  |
| `lot_number` | text | oui |  |  |
| `packaging_ok` | boolean | non | `true` |  |
| `label_ok` | boolean | non | `true` |  |
| `conform` | boolean | non |  |  |
| `note` | text | oui |  | personnel |
| `quantity` | numeric(19,4) | oui |  |  |
| `stock_lot_id` | uuid | oui |  |  |
| `created_at` | timestamptz | oui | `now()` |  |

Clés étrangères : `control_id` → reception_controls(id), suppression en cascade ; `item_id` → purchase_items(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, control_id` → reception_controls(organization_id, id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression mise à vide ; `organization_id, stock_lot_id` → stock_expiry_lots(organization_id, id), suppression mise à vide ; `stock_lot_id` → stock_expiry_lots(id), suppression mise à vide.

Index : `reception_control_lines_ctl_idx` `btree (control_id)` ; `reception_control_lines_item_id_fk_idx` `btree (item_id)` ; `reception_control_lines_organization_id_fk_idx` `btree (organization_id)` ; `reception_control_lines_pkey` (clé primaire) `btree (id)` ; `reception_control_lines_stock_lot_id_fk_idx` `btree (stock_lot_id)`.

Déclencheurs : `reception_control_lines_immutable`, `reception_control_lines_no_truncate`.

<a id="t-reception_control_photos"></a>

### reception_control_photos

Photo facultative d'un contrôle à réception (v0.206, demande du porteur) : bon de livraison, produit, camion.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `control_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `data` | bytea | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `control_id` → reception_controls(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, control_id` → reception_controls(organization_id, id), suppression aucune action.

Index : `reception_control_photos_org_idx` `btree (organization_id)` ; `reception_control_photos_pkey` (clé primaire) `btree (control_id)`.

Contrôles : `reception_control_photos_size_ck` `CHECK ((size <= 5242880))`.

Déclencheurs : `reception_control_photos_immutable`, `reception_control_photos_no_truncate`.

<a id="t-reception_controls"></a>

### reception_controls

Contrôles à réception des livraisons : température du camion et des produits, DLC, emballage, décision.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `supplier_id` | uuid | oui |  |  |
| `supplier_name` | text | non |  |  |
| `purchase_order_id` | uuid | oui |  |  |
| `received_at` | timestamptz | non | `now()` |  |
| `delivery_note` | text | oui |  | personnel |
| `truck_temperature` | numeric(5,1) | oui |  |  |
| `vehicle_clean` | boolean | oui |  |  |
| `conform` | boolean | non |  |  |
| `decision` | text | non |  |  |
| `corrective_action` | text | oui |  |  |
| `comment` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `goods` | text[] | non | `'{}'::text[]` |  |
| `declared_conform` | boolean | oui |  |  |
| `problem` | text | oui |  |  |
| `replaces_id` | uuid | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, purchase_order_id` → purchase_orders(organization_id, id), suppression mise à vide ; `organization_id, replaces_id` → reception_controls(organization_id, id), suppression aucune action ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression aucune action ; `purchase_order_id` → purchase_orders(id), suppression mise à vide ; `recorded_by` → users(id), suppression aucune action ; `replaces_id` → reception_controls(id), suppression aucune action ; `supplier_id` → suppliers(id), suppression refusée.

Index : `reception_controls_cancelled_by_fkx` `btree (cancelled_by)` ; `reception_controls_est_idx` `btree (organization_id, establishment_id, received_at)` ; `reception_controls_establishment_id_fk_idx` `btree (establishment_id)` ; `reception_controls_id_org_uq` (unique) `btree (id, organization_id)` ; `reception_controls_pkey` (clé primaire) `btree (id)` ; `reception_controls_purchase_order_id_fk_idx` `btree (purchase_order_id)` ; `reception_controls_recorded_by_fkx` `btree (recorded_by)` ; `reception_controls_replaces_idx` `btree (replaces_id)` ; `reception_controls_supplier_id_fk_idx` `btree (supplier_id)`.

Contrôles : `reception_controls_action_ck` `CHECK ((conform OR (corrective_action IS NOT NULL)))` ; `reception_controls_decision_ck` `CHECK ((decision = ANY (ARRAY['accepte'::text, 'accepte_reserve'::text, 'refuse'::text])))`.

Déclencheurs : `reception_controls_cancel_only`, `reception_controls_no_delete`, `reception_controls_no_truncate`.

<a id="t-register_entries"></a>

### register_entries

Registres de conformité sans papier : EPI remis, exercices d'évacuation incendie, contrôles réglementaires réels, attestations de vigilance des fournisseurs.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `topic` | text | non |  |  |
| `title` | text | non |  |  |
| `employee_id` | uuid | oui |  |  |
| `supplier_id` | uuid | oui |  |  |
| `organism` | text | oui |  |  |
| `performed_on` | date | non |  |  |
| `next_due_on` | date | oui |  |  |
| `quantity` | integer | oui |  |  |
| `size` | text | oui |  |  |
| `result` | text | oui |  |  |
| `participants` | integer | oui |  |  |
| `duration_minutes` | integer | oui |  |  |
| `observations` | text | oui |  |  |
| `document_id` | uuid | oui |  |  |
| `source` | text | non | `'saisie'::text` |  |
| `source_ref` | text | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `document_id` → business_documents(id), suppression mise à vide ; `employee_id` → employees(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, document_id` → business_documents(organization_id, id), suppression mise à vide ; `organization_id, employee_id` → employees(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression mise à vide ; `supplier_id` → suppliers(id), suppression mise à vide.

Index : `register_entries_cancelled_by_fkx` `btree (cancelled_by)` ; `register_entries_created_by_fkx` `btree (created_by)` ; `register_entries_document_id_fk_idx` `btree (document_id)` ; `register_entries_employee_id_fk_idx` `btree (employee_id)` ; `register_entries_est_idx` `btree (organization_id, establishment_id, kind, performed_on)` ; `register_entries_establishment_id_fk_idx` `btree (establishment_id)` ; `register_entries_pkey` (clé primaire) `btree (id)` ; `register_entries_source_uq` (unique) `btree (organization_id, kind, source_ref) WHERE (source_ref IS NOT NULL)` ; `register_entries_supplier_id_fk_idx` `btree (supplier_id)`.

Contrôles : `register_entries_cancel_ck` `CHECK (((cancelled_at IS NULL) OR ((cancelled_by IS NOT NULL) AND (cancel_reason IS NOT NULL))))` ; `register_entries_counts_ck` `CHECK ((((quantity IS NULL) OR ((quantity >= 1) AND (quantity <= 1000))) AND ((participants IS NULL) OR ((participants >= 0) AND (participants <= 10000))) AND ((duration_minutes IS NULL) OR ((duration_minutes >= 1) AND (duration_minutes <= 1440)))))` ; `register_entries_due_ck` `CHECK (((next_due_on IS NULL) OR (next_due_on >= performed_on)))` ; `register_entries_kind_ck` `CHECK ((kind = ANY (ARRAY['epi'::text, 'exercice_incendie'::text, 'controle'::text, 'vigilance'::text])))` ; `register_entries_result_ck` `CHECK (((result IS NULL) OR (result = ANY (ARRAY['conforme'::text, 'reserves'::text, 'non_conforme'::text]))))` ; `register_entries_source_ck` `CHECK ((source = ANY (ARRAY['saisie'::text, 'document'::text])))`.

<a id="t-regulatory_obligations"></a>

### regulatory_obligations

Référentiel des obligations réglementaires (ADR-092) : donnée de référence GLOBALE de la plateforme, sans organization_id (aucune donnée de client).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `code` | text | non |  |  |
| `title` | text | non |  |  |
| `domain` | text | non |  |  |
| `description` | text | oui |  |  |
| `applicability` | jsonb | oui |  |  |
| `source_status` | text | non |  |  |
| `source_reference` | text | oui |  |  |
| `source_url` | text | oui |  |  |
| `reference_origin` | text | non |  |  |
| `catalogued_on` | date | non |  |  |
| `verified_at` | date | oui |  |  |
| `validation_status` | text | non | `'non_validee'::text` |  |
| `validator_name` | text | oui |  | personnel |
| `validator_quality` | text | oui |  |  |
| `validated_on` | date | oui |  |  |
| `legal_delay_text` | text | oui |  |  |
| `hr_check` | text | oui |  |  |
| `active` | boolean | non | `false` |  |
| `updated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Index : `regulatory_obligations_code_uq` (unique) `btree (code)` ; `regulatory_obligations_pkey` (clé primaire) `btree (id)`.

Contrôles : `regulatory_obligations_active_ck` `CHECK (((NOT active) OR ((validation_status = 'validee_par_professionnel'::text) AND (source_status = 'documentee'::text) AND (source_url IS NOT NULL) AND (verified_at IS NOT NULL))))` ; `regulatory_obligations_domain_ck` `CHECK ((domain = ANY (ARRAY['hygiene'::text, 'social'::text, 'securite'::text, 'fiscal'::text, 'affichage'::text, 'licences'::text, 'consommateurs'::text, 'environnement'::text, 'donnees_personnelles'::text])))` ; `regulatory_obligations_hr_ck` `CHECK (((hr_check IS NULL) OR (hr_check = ANY (ARRAY['work_permit'::text, 'medical_visit'::text, 'dpae'::text]))))` ; `regulatory_obligations_source_ck` `CHECK (((source_status = ANY (ARRAY['documentee'::text, 'a_documenter'::text])) AND ((source_status = 'a_documenter'::text) OR (source_reference IS NOT NULL))))` ; `regulatory_obligations_validation_ck` `CHECK (((validation_status = ANY (ARRAY['non_validee'::text, 'validee_par_professionnel'::text])) AND ((validation_status = 'non_validee'::text) OR ((validator_name IS NOT NULL) AND (validator_quality IS NOT NULL) AND (validated_on IS NOT NULL)))))`.

<a id="t-safety_devices"></a>

### safety_devices

Moyens de secours du restaurant (registre de sécurité) : extincteurs, alarme, éclairage de sécurité… Archivés, jamais supprimés.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `location` | text | non |  |  |
| `detail` | text | oui |  |  |
| `installed_on` | date | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `archived_at` | timestamptz | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `safety_devices_created_by_fkx` `btree (created_by)` ; `safety_devices_est_idx` `btree (organization_id, establishment_id, kind)` ; `safety_devices_establishment_fkx` `btree (establishment_id)` ; `safety_devices_pkey` (clé primaire) `btree (id)`.

<a id="t-task_completions"></a>

### task_completions

Tâche faite pour un jour donné : jamais modifiée ni supprimée, annulable avec motif.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `task_id` | uuid | non |  |  |
| `occurrence` | date | non |  |  |
| `done_at` | timestamptz | non | `now()` |  |
| `done_by` | uuid | non |  |  |
| `comment` | text | oui |  | personnel |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `photo` | bytea | oui |  | personnel |
| `photo_mime` | text | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `done_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, task_id` → task_definitions(organization_id, id), suppression aucune action ; `task_id` → task_definitions(id), suppression refusée.

Index : `task_completions_cancelled_by_fkx` `btree (cancelled_by)` ; `task_completions_done_by_fkx` `btree (done_by)` ; `task_completions_est_idx` `btree (organization_id, establishment_id, occurrence)` ; `task_completions_establishment_id_fk_idx` `btree (establishment_id)` ; `task_completions_once_uq` (unique) `btree (task_id, occurrence) WHERE (cancelled_at IS NULL)` ; `task_completions_pkey` (clé primaire) `btree (id)` ; `task_completions_task_id_fk_idx` `btree (task_id)`.

Déclencheurs : `task_completions_cancel_only`, `task_completions_no_delete`, `task_completions_no_truncate`.

<a id="t-task_definitions"></a>

### task_definitions

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `instructions` | text | oui |  |  |
| `category` | text | non | `'autre'::text` |  |
| `frequency` | text | non |  |  |
| `weekdays` | jsonb | oui |  |  |
| `month_day` | integer | oui |  |  |
| `once_date` | date | oui |  |  |
| `due_time` | text | oui |  |  |
| `assignee_user_id` | uuid | oui |  |  |
| `starts_on` | date | non |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `team` | text | oui |  |  |
| `photo_required` | boolean | non | `false` |  |

Clés étrangères : `assignee_user_id` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `task_definitions_assignee_user_id_fkx` `btree (assignee_user_id)` ; `task_definitions_created_by_fkx` `btree (created_by)` ; `task_definitions_est_idx` `btree (organization_id, establishment_id)` ; `task_definitions_establishment_id_fk_idx` `btree (establishment_id)` ; `task_definitions_id_org_uq` (unique) `btree (id, organization_id)` ; `task_definitions_pkey` (clé primaire) `btree (id)`.

Contrôles : `task_definitions_due_ck` `CHECK (((due_time IS NULL) OR (due_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `task_definitions_freq_ck` `CHECK ((frequency = ANY (ARRAY['once'::text, 'daily'::text, 'weekly'::text, 'monthly'::text])))` ; `task_definitions_month_ck` `CHECK (((month_day IS NULL) OR ((month_day >= 1) AND (month_day <= 31))))`.

<a id="t-temperature_readings"></a>

### temperature_readings

Relevés de température : jamais modifiés ni supprimés ; une erreur s'annule avec un motif (trace).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `equipment_id` | uuid | non |  |  |
| `read_at` | timestamptz | non | `now()` |  |
| `temperature` | numeric(5,1) | non |  |  |
| `temp_min` | numeric(5,1) | oui |  |  |
| `temp_max` | numeric(5,1) | oui |  |  |
| `conform` | boolean | non |  |  |
| `corrective_action` | text | oui |  |  |
| `comment` | text | oui |  | personnel |
| `recorded_by` | uuid | oui |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `sensor_id` | uuid | oui |  |  |
| `client_ref` | uuid | oui |  |  |
| `entered_offline` | boolean | non | `false` |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `equipment_id` → equipment(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, equipment_id` → equipment(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, sensor_id` → temperature_sensors(organization_id, id), suppression aucune action ; `recorded_by` → users(id), suppression aucune action ; `sensor_id` → temperature_sensors(id), suppression refusée.

Index : `temperature_readings_cancelled_by_fkx` `btree (cancelled_by)` ; `temperature_readings_client_ref_uq` (unique) `btree (organization_id, client_ref) WHERE (client_ref IS NOT NULL)` ; `temperature_readings_eq_idx` `btree (equipment_id, read_at)` ; `temperature_readings_est_idx` `btree (organization_id, establishment_id, read_at)` ; `temperature_readings_establishment_id_fk_idx` `btree (establishment_id)` ; `temperature_readings_hors_plage_idx` `btree (equipment_id, read_at) WHERE ((NOT conform) AND (sensor_id IS NULL) AND (cancelled_at IS NULL))` ; `temperature_readings_pkey` (clé primaire) `btree (id)` ; `temperature_readings_recorded_by_fkx` `btree (recorded_by)` ; `temperature_readings_sensor_idx` `btree (sensor_id, read_at)`.

Contrôles : `temperature_readings_action_ck` `CHECK ((conform OR (corrective_action IS NOT NULL) OR (sensor_id IS NOT NULL)))` ; `temperature_readings_author_ck` `CHECK (((recorded_by IS NOT NULL) OR (sensor_id IS NOT NULL)))`.

Déclencheurs : `temperature_readings_cancel_only`, `temperature_readings_no_delete`, `temperature_readings_no_truncate`.

<a id="t-temperature_sensors"></a>

### temperature_sensors

Sondes de température connectées (v0.136) : une sonde est rattachée à un équipement et transmet ses mesures par un appel HTTPS signé d'un jeton propre (empreinte SHA-256 seule en base, jeton montré une fois).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `equipment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `token_hash` | text | non |  | secret |
| `token_hint` | text | non |  | secret |
| `keep_every_minutes` | integer | non | `15` |  |
| `last_seen_at` | timestamptz | oui |  |  |
| `last_temperature` | numeric(5,1) | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `equipment_id` → equipment(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, equipment_id` → equipment(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `temperature_sensors_created_by_fkx` `btree (created_by)` ; `temperature_sensors_equipment_id_fk_idx` `btree (equipment_id)` ; `temperature_sensors_est_idx` `btree (organization_id, establishment_id)` ; `temperature_sensors_establishment_id_fk_idx` `btree (establishment_id)` ; `temperature_sensors_id_org_uq` (unique) `btree (id, organization_id)` ; `temperature_sensors_pkey` (clé primaire) `btree (id)` ; `temperature_sensors_token_uq` (unique) `btree (token_hash)`.

Contrôles : `temperature_sensors_keep_ck` `CHECK (((keep_every_minutes >= 1) AND (keep_every_minutes <= 240)))`.

<a id="t-thermometer_checks"></a>

### thermometer_checks

Vérification d'un thermomètre dans l'eau glacée (v0.399) : valeur lue, écart à 0 °C, conforme si |écart| ≤ 1 °C.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `thermometer_id` | uuid | non |  |  |
| `checked_at` | timestamptz | non | `now()` |  |
| `measured` | numeric(5,1) | non |  |  |
| `deviation` | numeric(5,1) | non |  |  |
| `conform` | boolean | non |  |  |
| `action` | text | oui |  |  |
| `comment` | text | oui |  | personnel |
| `performed_by` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, thermometer_id` → haccp_thermometers(organization_id, id), suppression aucune action ; `recorded_by` → users(id), suppression aucune action ; `thermometer_id` → haccp_thermometers(id), suppression refusée.

Index : `thermometer_checks_cancelled_by_fkx` `btree (cancelled_by)` ; `thermometer_checks_est_idx` `btree (organization_id, establishment_id, checked_at)` ; `thermometer_checks_establishment_idx` `btree (establishment_id)` ; `thermometer_checks_pkey` (clé primaire) `btree (id)` ; `thermometer_checks_recorded_by_fkx` `btree (recorded_by)` ; `thermometer_checks_thermo_idx` `btree (thermometer_id, checked_at)`.

Contrôles : `thermometer_checks_action_ck` `CHECK ((conform OR (action = ANY (ARRAY['retire'::text, 'recale'::text, 'remplace'::text]))))` ; `thermometer_checks_action_value_ck` `CHECK (((action IS NULL) OR (action = ANY (ARRAY['retire'::text, 'recale'::text, 'remplace'::text]))))`.

Déclencheurs : `thermometer_checks_cancel_only`, `thermometer_checks_no_delete`, `thermometer_checks_no_truncate`.

<a id="t-trace_label_outcomes"></a>

### trace_label_outcomes

Fin de vie d'un produit entamé, décongelé ou préparé (appli HACCP, tour 167) : « Fini » ou « Jeté », d'un geste.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `trace_label_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `recorded_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `removed_at` | timestamptz | oui |  |  |
| `removed_by` | uuid | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, trace_label_id` → trace_labels(organization_id, id), suppression aucune action ; `recorded_by` → users(id), suppression aucune action ; `removed_by` → users(id), suppression aucune action ; `trace_label_id` → trace_labels(id), suppression refusée.

Index : `trace_label_outcomes_est_idx` `btree (establishment_id)` ; `trace_label_outcomes_label_idx` `btree (trace_label_id)` ; `trace_label_outcomes_live_uq` (unique) `btree (trace_label_id) WHERE (removed_at IS NULL)` ; `trace_label_outcomes_org_idx` `btree (organization_id)` ; `trace_label_outcomes_pkey` (clé primaire) `btree (id)` ; `trace_label_outcomes_recorded_by_fkx` `btree (recorded_by)` ; `trace_label_outcomes_removed_by_fkx` `btree (removed_by)`.

Contrôles : `trace_label_outcomes_kind_ck` `CHECK ((kind = ANY (ARRAY['fini'::text, 'jete'::text])))`.

Déclencheurs : `trace_label_outcomes_guard`, `trace_label_outcomes_no_truncate`.

<a id="t-trace_label_photos"></a>

### trace_label_photos

Photos d'une étiquette de traçabilité (v0.249) : autant que voulu, ajoutées à tout moment.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `trace_label_id` | uuid | non |  |  |
| `data` | bytea | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `added_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `removed_at` | timestamptz | oui |  |  |
| `removed_by` | uuid | oui |  |  |

Clés étrangères : `added_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, trace_label_id` → trace_labels(organization_id, id), suppression aucune action ; `removed_by` → users(id), suppression aucune action ; `trace_label_id` → trace_labels(id), suppression refusée.

Index : `trace_label_photos_added_by_fkx` `btree (added_by)` ; `trace_label_photos_created_idx` `btree (created_at)` ; `trace_label_photos_est_idx` `btree (establishment_id)` ; `trace_label_photos_label_idx` `btree (organization_id, trace_label_id)` ; `trace_label_photos_pkey` (clé primaire) `btree (id)` ; `trace_label_photos_removed_by_fkx` `btree (removed_by)` ; `trace_label_photos_trace_idx` `btree (trace_label_id)`.

Contrôles : `trace_label_photos_size_ck` `CHECK ((size <= 5242880))`.

Déclencheurs : `trace_label_photos_guard`, `trace_label_photos_no_truncate`.

<a id="t-trace_labels"></a>

### trace_labels

Traçabilité : photo de l'étiquette d'un produit (lot, DLC, marque) et informations relevées.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `taken_at` | timestamptz | non | `now()` |  |
| `photo` | bytea | oui |  | personnel |
| `photo_mime` | text | oui |  |  |
| `photo_size` | integer | oui |  |  |
| `item_id` | uuid | oui |  |  |
| `product_label` | text | non |  |  |
| `brand` | text | oui |  |  |
| `supplier_name` | text | oui |  |  |
| `weight` | text | oui |  |  |
| `dlc` | date | oui |  |  |
| `usage` | text | non |  |  |
| `lot_number` | text | oui |  |  |
| `allergens` | jsonb | non | `'[]'::jsonb` |  |
| `production_name` | text | oui |  |  |
| `comment` | text | oui |  | personnel |
| `recorded_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `item_id` → purchase_items(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, item_id` → purchase_items(organization_id, id), suppression mise à vide ; `recorded_by` → users(id), suppression aucune action.

Index : `trace_labels_cancelled_by_fkx` `btree (cancelled_by)` ; `trace_labels_dlc_idx` `btree (organization_id, establishment_id, dlc)` ; `trace_labels_est_idx` `btree (organization_id, establishment_id, taken_at)` ; `trace_labels_establishment_id_fk_idx` `btree (establishment_id)` ; `trace_labels_id_org_uq` (unique) `btree (id, organization_id)` ; `trace_labels_item_id_fk_idx` `btree (item_id)` ; `trace_labels_pkey` (clé primaire) `btree (id)` ; `trace_labels_recorded_by_fkx` `btree (recorded_by)`.

Contrôles : `trace_labels_size_ck` `CHECK (((photo_size IS NULL) OR (photo_size <= 5242880)))` ; `trace_labels_usage_ck` `CHECK ((usage = ANY (ARRAY['reception'::text, 'ouverture'::text, 'production'::text, 'decongelation'::text])))`.

Déclencheurs : `trace_labels_cancel_only`, `trace_labels_no_delete`, `trace_labels_no_truncate`.

<a id="achats"></a>

## Achats et stocks

Fournisseurs, produits, commandes, réceptions, stocks, fiches techniques.

| Table | Rôle | Colonnes | Isolation |
|---|---|---|---|
| [catalog_price_changes](#t-catalog_price_changes) | Historique des changements de prix catalogue (import d'une mercuriale ou saisie) : alimente les alertes de hausse. | 11 | RLS par organisation |
| [ciqual_foods](#t-ciqual_foods) | Table de composition nutritionnelle Ciqual (Anses, Licence Ouverte, v0.764) : valeurs pour 100 g, téléchargée par le planificateur depuis ciqual.anses.fr (une fois par version publiée). | 14 | commune |
| [credit_request_lines](#t-credit_request_lines) | — | 16 | RLS par organisation |
| [credit_request_photos](#t-credit_request_photos) | Photos jointes à une demande d'avoir (produit abîmé, colis ouvert, étiquette) : 4 au maximum, 5 Mo chacune. | 8 | RLS par organisation |
| [credit_request_receipts](#t-credit_request_receipts) | Avoirs reçus du fournisseur pour une demande d'avoir (audit Achats du 20/12/2026, AV-01) : saisis par le restaurant (numéro, date, montant HT) ou créés quand l'administration ALTAIR enregistre l'avoir comme pièce d'ac… | 14 | RLS par organisation |
| [credit_requests](#t-credit_requests) | Demande d'avoir au fournisseur : ouverte → envoyée → acceptée (avoir saisi et lié) ou refusée ; annulable tant qu'elle n'est pas soldée. | 22 | RLS par organisation |
| [delivery_note_scans](#t-delivery_note_scans) | Photo (ou PDF) d'un bon de livraison, lue automatiquement par le service d'IA de l'organisation (clé Anthropic) : lignes extraites conservées telles que lues ; la comparaison avec la commande est recalculée à chaque a… | 13 | RLS par organisation |
| [express_counts](#t-express_counts) | Inventaire express de la semaine (lot 3 de l'audit Achats, A-21) : les 20 produits qui pèsent le plus, comptés en quelques minutes et comparés au stock attendu. | 8 | RLS par organisation |
| [inventories](#t-inventories) | Inventaire physique daté d'un établissement. | 11 | RLS par organisation |
| [inventory_lines](#t-inventory_lines) | — | 8 | RLS par organisation |
| [invoice_label_links](#t-invoice_label_links) | Correspondances confirmées d'un libellé de facture fournisseur (fournisseur + libellé normalisés) vers un article ; article null = « pas un produit stocké » (frais, service…). | 8 | RLS par organisation |
| [item_stock_settings](#t-item_stock_settings) | Seuils de stock d'un produit pour un établissement (en unité de stock). | 8 | RLS par organisation |
| [order_template_lines](#t-order_template_lines) | — | 7 | RLS par organisation |
| [order_templates](#t-order_templates) | Commande récurrente (V2 §6) : liste de produits habituelle chez un fournisseur, préparée en brouillon les jours choisis. | 11 | RLS par organisation |
| [platform_catalog_items](#t-platform_catalog_items) | Base Achats commune (v0.226, « centrale d'achat » du porteur) : produits de départ copiés dans chaque nouvel abonné Achats, gérés depuis l'administration ALTAIR (super-administrateur ou responsable des achats de la pl… | 13 | commune |
| [platform_catalog_offers](#t-platform_catalog_offers) | Prix de la base Achats commune (v0.227) : un fournisseur, un produit, sa référence, son prix et son colis. | 17 | commune |
| [platform_catalog_suppliers](#t-platform_catalog_suppliers) | Fournisseurs de la base Achats commune (v0.227, « partage tout ») : fiche, conditions et planning de commande. | 24 | commune |
| [platform_family_icons](#t-platform_family_icons) | Icône choisie par l'administration ALTAIR pour une famille de produits (v0.308, demande du porteur du 10/12/2026) : commune à toute la plateforme (pas d'organisation), affichée partout où la famille apparaît (Base Ach… | 5 | commune |
| [platform_offer_account_prices](#t-platform_offer_account_prices) | Prix d'un compte (établissement inscrit) pour un prix de la base (v0.302, demande du porteur du 10/12/2026 : « chaque établissement ses fournisseurs, ses prix, ses mercuriales »). | 6 | RLS par organisation |
| [platform_offer_assignments](#t-platform_offer_assignments) | Restaurants (comptes) autorisés à utiliser un prix réservé de la base Achats (v0.255, Admin ALTAIR › Fournisseurs et prix). | 4 | RLS par organisation |
| [platform_offer_hidden](#t-platform_offer_hidden) | Prix de la base masqué dans Commander pour certains restaurants (v0.262) : appliqué aussi aux restaurants qui reçoivent le prix plus tard. | 4 | RLS par organisation |
| [platform_supplier_assignments](#t-platform_supplier_assignments) | Fournisseurs de la base Achats attribués à un compte en mode « seulement ceux cochés » (v0.230, Admin ALTAIR › fiche client). | 4 | RLS par organisation |
| [platform_supplier_hidden](#t-platform_supplier_hidden) | Fournisseur de la base masqué pour certains restaurants (v0.288, demande du porteur du 08/12/2026) : sa fiche est archivée chez eux (historique gardé, plus proposé dans Commander) et ne leur revient pas tant qu'il res… | 4 | RLS par organisation |
| [price_list_inboxes](#t-price_list_inboxes) | Adresse de réception des mercuriales (v0.694, demande de Jonas du 20/12/2026) : un alias de la boîte Gmail d'ALTAIR (« boite+m-<jeton>@gmail.com ») propre à un groupe d'établissements ou à un établissement. | 7 | RLS par organisation |
| [price_list_mail_results](#t-price_list_mail_results) | Ce qu'une mercuriale reçue a fait dans une organisation : prix appliqués, lignes à vérifier, ou fournisseur inconnu. | 10 | RLS par organisation |
| [price_list_mails](#t-price_list_mails) | E-mail reçu sur une adresse de mercuriales : jamais traité deux fois (identifiant du message), pièce jointe gardée. | 12 | RLS par organisation |
| [price_request_lines](#t-price_request_lines) | Ligne demandée : quantité en colis si le produit a un conditionnement, sinon en unité de stock (comme un bon de commande). | 11 | RLS par organisation |
| [price_request_offers](#t-price_request_offers) | Prix proposé par un fournisseur pour une ligne, HT par unité de stock ; null = ne peut pas fournir. | 7 | RLS par organisation |
| [price_request_suppliers](#t-price_request_suppliers) | Fournisseur consulté : lien personnel (empreinte seule), réponse et origine (en ligne ou saisie par l'acheteur). | 11 | RLS par organisation |
| [price_requests](#t-price_requests) | Demandes de prix à plusieurs fournisseurs (v0.165, FIN-PURCH-RFQ) : une liste de produits et de quantités envoyée à plusieurs fournisseurs ; chacun répond en ligne par un lien personnel (ou l'acheteur saisit la répons… | 14 | RLS par organisation |
| [product_photo_folders](#t-product_photo_folders) | Catégories de la photothèque ALTAIR (v0.440) : nom affiché d'un dossier, et catégories encore vides créées par l'administration. | 3 | commune |
| [product_photo_library](#t-product_photo_library) | Photothèque ALTAIR des produits (v0.366, demande du porteur) : photos déposées une fois par l'administration ALTAIR (ZIP, une image par produit nommée par produit, rangée par catégorie) et montrées automatiquement sur… | 11 | commune |
| [product_photos](#t-product_photos) | Photos de produits trouvées sur Wikipédia (v0.234) : gardées en base, une fois pour toutes, au lieu d'être retéléchargées après chaque mise en ligne. | 8 | commune |
| [purchase_budgets](#t-purchase_budgets) | Budget d'achat de la semaine par poste et par établissement (v0.401), HT. | 8 | RLS par organisation |
| [purchase_carts](#t-purchase_carts) | Panier partagé (lot 2 Achats, A-16) : un panier par établissement, commencé sur la tablette, fini sur le téléphone. | 7 | RLS par organisation |
| [purchase_control_settings](#t-purchase_control_settings) | Seuils d'achat : seuil de hausse, fenêtre de mesure et tolérance de réception. | 10 | RLS par organisation |
| [purchase_families](#t-purchase_families) | Catégories (familles) de produits propres à chaque restaurant (v0.356, demande du porteur du 12/12/2026) : ordre des pastilles, icône choisie ou image importée (déjà ramenée à la taille d'une icône par le navigateur). | 10 | RLS par organisation |
| [purchase_invoice_lines](#t-purchase_invoice_lines) | — | 13 | RLS par organisation |
| [purchase_invoices](#t-purchase_invoices) | — | 22 | RLS par organisation |
| [purchase_items](#t-purchase_items) | — | 31 | RLS par organisation |
| [purchase_order_groups](#t-purchase_order_groups) | Commande groupée (v0.166) : une seule commande chez un fournisseur pour plusieurs établissements, répartie en un bon par établissement (lignes, réception, facture et stock propres à chacun). | 11 | RLS par organisation |
| [purchase_order_lines](#t-purchase_order_lines) | — | 16 | RLS par organisation |
| [purchase_orders](#t-purchase_orders) | Bon de commande fournisseur : brouillon → envoyée → confirmée → reçue (ou annulée). | 45 | RLS par organisation |
| [purchasing_weekly_digests](#t-purchasing_weekly_digests) | Résumé Achats du lundi (lot 6, 13/12/2026) : une ligne par organisation et par semaine écoulée (lundi), pour n'envoyer qu'une fois. | 5 | RLS par organisation |
| [recipe_categories](#t-recipe_categories) | Catégories des fiches techniques (v0.221) : Entrées, Pizzas, Sauces et condiments… avec une icône. | 8 | RLS par organisation |
| [recipe_lines](#t-recipe_lines) | — | 10 | RLS par organisation |
| [recipe_versions](#t-recipe_versions) | Versions d'une fiche technique (K-115) : composition (portions, rendement, lignes) applicable à partir d'une date. | 11 | RLS par organisation |
| [recipes](#t-recipes) | Fiche technique : recette d'un plat ou d'une boisson vendue. | 24 | RLS par organisation |
| [set_menus](#t-set_menus) | Menus prédéfinis (v0.113) : formules de la carte, menus de groupe et menus d'événement (Noël, Saint-Valentin…) avec leurs dates. | 18 | RLS par organisation |
| [stock_expiry_lots](#t-stock_expiry_lots) | Lot reçu avec une date limite (DLC ou DDM, ex-DLUO) : saisi à la réception d'une commande ou à la main (livraison sans commande). | 16 | RLS par organisation |
| [stock_losses](#t-stock_losses) | Perte déclarée (casse, péremption…) : quantité en unité de stock, valorisée au dernier prix connu. | 16 | RLS par organisation |
| [stock_rotation_settings](#t-stock_rotation_settings) | Rotation et surstock par établissement (FIN-STOCK-007). | 9 | RLS par organisation |
| [stock_transfer_lines](#t-stock_transfer_lines) | Ligne de transfert : quantité en unité de stock, coût unitaire de sortie (méthode de l'organisation) et valeur figés. | 8 | RLS par organisation |
| [stock_transfers](#t-stock_transfers) | Transfert de stock entre deux établissements de la même organisation : figé, annulable avec motif (FIN-STOCK-008). | 13 | RLS par organisation |
| [supplier_customer_refs](#t-supplier_customer_refs) | Numéro client d'un établissement chez un fournisseur (v0.296, demande du porteur du 09/12/2026 : fournisseurs communs, mais « chaque établissement a son propre numéro client »). | 6 | RLS par organisation |
| [supplier_logos](#t-supplier_logos) | Logo d'un fournisseur (v0.196), à part de sa fiche pour ne pas alourdir les listes : déposé par le restaurant (PNG, JPEG ou WebP, 300 Ko au plus). | 5 | RLS par organisation |
| [supplier_offer_prices](#t-supplier_offer_prices) | Historique des prix d'une offre fournisseur (K-120) : une ligne par prix ou contenu connu (création, modification à la main, mercuriale importée ; reprise de l'existant à la migration). | 12 | RLS par organisation |
| [supplier_offers](#t-supplier_offers) | Offre d'un fournisseur pour un produit : prix HT par unité d'offre et contenu (ex. | 20 | RLS par organisation |
| [supplier_payment_notice_settings](#t-supplier_payment_notice_settings) | Avis de paiement aux fournisseurs (v0.492, Jonas 16/12/2026) : interrupteur général du restaurant. | 6 | RLS par organisation |
| [supplier_payment_notices](#t-supplier_payment_notices) | Journal des avis de paiement : une ligne par facture payée vue par ALTAIR (jamais deux : index unique par pièce), avec l'e-mail parti ou la raison pour laquelle rien n'est parti. | 17 | RLS par organisation |
| [suppliers](#t-suppliers) | — | 34 | RLS par organisation |

<a id="t-catalog_price_changes"></a>

### catalog_price_changes

Historique des changements de prix catalogue (import d'une mercuriale ou saisie) : alimente les alertes de hausse.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `item_id` | uuid | non |  |  |
| `supplier_id` | uuid | oui |  |  |
| `old_price_ht` | numeric(19,6) | oui |  |  |
| `new_price_ht` | numeric(19,6) | non |  |  |
| `effective_date` | date | non |  |  |
| `source` | text | non |  |  |
| `file_name` | text | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `item_id` → purchase_items(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression mise à vide ; `supplier_id` → suppliers(id), suppression mise à vide.

Index : `catalog_price_changes_created_by_fkx` `btree (created_by)` ; `catalog_price_changes_item_id_fk_idx` `btree (item_id)` ; `catalog_price_changes_org_idx` `btree (organization_id, effective_date)` ; `catalog_price_changes_pkey` (clé primaire) `btree (id)` ; `catalog_price_changes_supplier_id_fk_idx` `btree (supplier_id)`.

Contrôles : `catalog_price_changes_price_ck` `CHECK (((new_price_ht >= (0)::numeric) AND ((old_price_ht IS NULL) OR (old_price_ht >= (0)::numeric))))` ; `catalog_price_changes_source_ck` `CHECK ((source = ANY (ARRAY['import'::text, 'manual'::text])))`.

<a id="t-ciqual_foods"></a>

### ciqual_foods

Table de composition nutritionnelle Ciqual (Anses, Licence Ouverte, v0.764) : valeurs pour 100 g, téléchargée par le planificateur depuis ciqual.anses.fr (une fois par version publiée).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `code` | integer | non |  |  |
| `name` | text | non |  | personnel |
| `subgroup` | text | oui |  |  |
| `kcal` | numeric(10,3) | oui |  |  |
| `protein` | numeric(10,3) | oui |  |  |
| `carbs` | numeric(10,3) | oui |  |  |
| `sugars` | numeric(10,3) | oui |  |  |
| `fat` | numeric(10,3) | oui |  |  |
| `saturated_fat` | numeric(10,3) | oui |  |  |
| `fibre` | numeric(10,3) | oui |  |  |
| `salt` | numeric(10,3) | oui |  |  |
| `below_threshold` | text[] | non | `'{}'::text[]` |  |
| `version` | text | non |  |  |
| `fetched_at` | timestamptz | non | `now()` |  |

Index : `ciqual_foods_name_idx` `btree (lower(name))` ; `ciqual_foods_pkey` (clé primaire) `btree (code)`.

<a id="t-credit_request_lines"></a>

### credit_request_lines

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `request_id` | uuid | non |  |  |
| `position` | integer | non |  |  |
| `item_id` | uuid | oui |  |  |
| `label` | text | non |  |  |
| `unit` | text | non |  |  |
| `category` | text | non |  |  |
| `reason` | text | non |  | personnel |
| `quantity` | numeric(19,4) | non |  |  |
| `unit_price_ht` | numeric(19,6) | non |  |  |
| `amount_ht` | numeric(19,4) | non |  |  |
| `note` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `expected_unit_price_ht` | numeric(19,6) | oui |  |  |
| `delivered_unit_price_ht` | numeric(19,6) | oui |  |  |

Clés étrangères : `item_id` → purchase_items(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression aucune action ; `organization_id, request_id` → credit_requests(organization_id, id), suppression en cascade ; `request_id` → credit_requests(id), suppression en cascade.

Index : `credit_request_lines_item_id_fk_idx` `btree (item_id)` ; `credit_request_lines_organization_id_fk_idx` `btree (organization_id)` ; `credit_request_lines_pkey` (clé primaire) `btree (id)` ; `credit_request_lines_req_idx` `btree (request_id)`.

Contrôles : `credit_request_lines_amount_ck` `CHECK (((quantity > (0)::numeric) AND (unit_price_ht > (0)::numeric) AND (amount_ht > (0)::numeric)))` ; `credit_request_lines_price_gap_ck` `CHECK ((((expected_unit_price_ht IS NULL) AND (delivered_unit_price_ht IS NULL)) OR ((expected_unit_price_ht >= (0)::numeric) AND (delivered_unit_price_ht > expected_unit_price_ht))))` ; `credit_request_lines_reason_ck` `CHECK ((reason = ANY (ARRAY['manquant'::text, 'abime'::text, 'non_conforme'::text, 'erreur_prix'::text, 'erreur_quantite'::text, 'dlc_courte'::text, 'autre'::text])))`.

Déclencheurs : `credit_request_lines_immutable`, `credit_request_lines_no_truncate`.

<a id="t-credit_request_photos"></a>

### credit_request_photos

Photos jointes à une demande d'avoir (produit abîmé, colis ouvert, étiquette) : 4 au maximum, 5 Mo chacune.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `request_id` | uuid | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `data` | bytea | non |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, request_id` → credit_requests(organization_id, id), suppression en cascade ; `request_id` → credit_requests(id), suppression en cascade.

Index : `credit_request_photos_created_by_fkx` `btree (created_by)` ; `credit_request_photos_pkey` (clé primaire) `btree (id)` ; `credit_request_photos_req_idx` `btree (organization_id, request_id)` ; `credit_request_photos_request_id_fk_idx` `btree (request_id)`.

Contrôles : `credit_request_photos_mime_ck` `CHECK ((mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))` ; `credit_request_photos_size_ck` `CHECK ((size <= 5242880))`.

<a id="t-credit_request_receipts"></a>

### credit_request_receipts

Avoirs reçus du fournisseur pour une demande d'avoir (audit Achats du 20/12/2026, AV-01) : saisis par le restaurant (numéro, date, montant HT) ou créés quand l'administration ALTAIR enregistre l'avoir comme pièce d'ac…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `request_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `credit_note_number` | text | non |  |  |
| `credit_note_date` | date | non |  |  |
| `amount_ht` | numeric(19,4) | non |  |  |
| `purchase_invoice_id` | uuid | oui |  |  |
| `note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, purchase_invoice_id` → purchase_invoices(organization_id, id), suppression aucune action ; `organization_id, request_id` → credit_requests(organization_id, id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression aucune action ; `purchase_invoice_id` → purchase_invoices(id), suppression refusée ; `request_id` → credit_requests(id), suppression en cascade ; `supplier_id` → suppliers(id), suppression refusée.

Index : `credit_request_receipts_cancelled_by_idx` `btree (cancelled_by)` ; `credit_request_receipts_created_by_idx` `btree (created_by)` ; `credit_request_receipts_invoice_uq` (unique) `btree (purchase_invoice_id)` ; `credit_request_receipts_number_uq` (unique) `btree (request_id, lower(credit_note_number)) WHERE (cancelled_at IS NULL)` ; `credit_request_receipts_org_idx` `btree (organization_id)` ; `credit_request_receipts_pkey` (clé primaire) `btree (id)` ; `credit_request_receipts_req_idx` `btree (request_id)` ; `credit_request_receipts_supplier_idx` `btree (supplier_id, credit_note_number)`.

Contrôles : `credit_request_receipts_amount_ck` `CHECK ((amount_ht > (0)::numeric))`.

<a id="t-credit_requests"></a>

### credit_requests

Demande d'avoir au fournisseur : ouverte → envoyée → acceptée (avoir saisi et lié) ou refusée ; annulable tant qu'elle n'est pas soldée.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `number` | text | non |  |  |
| `status` | text | non | `'open'::text` |  |
| `request_date` | date | non |  |  |
| `purchase_order_id` | uuid | oui |  |  |
| `invoice_id` | uuid | oui |  |  |
| `total_ht` | numeric(19,4) | non |  |  |
| `comment` | text | oui |  | personnel |
| `sent_at` | timestamptz | oui |  |  |
| `credited_ht` | numeric(19,4) | oui |  |  |
| `closed_at` | timestamptz | oui |  |  |
| `closed_by` | uuid | oui |  |  |
| `close_reason` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `last_reminded_at` | timestamptz | oui |  |  |
| `reminder_count` | integer | non | `0` |  |
| `remainder_waived_at` | timestamptz | oui |  |  |

Clés étrangères : `closed_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `invoice_id` → purchase_invoices(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, invoice_id` → purchase_invoices(organization_id, id), suppression aucune action ; `organization_id, purchase_order_id` → purchase_orders(organization_id, id), suppression aucune action ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression aucune action ; `purchase_order_id` → purchase_orders(id), suppression refusée ; `supplier_id` → suppliers(id), suppression refusée.

Index : `credit_requests_closed_by_fkx` `btree (closed_by)` ; `credit_requests_created_by_fkx` `btree (created_by)` ; `credit_requests_est_idx` `btree (organization_id, establishment_id, status)` ; `credit_requests_establishment_id_fk_idx` `btree (establishment_id)` ; `credit_requests_id_org_uq` (unique) `btree (id, organization_id)` ; `credit_requests_invoice_id_fk_idx` `btree (invoice_id)` ; `credit_requests_number_uq` (unique) `btree (organization_id, number)` ; `credit_requests_pkey` (clé primaire) `btree (id)` ; `credit_requests_purchase_order_id_fk_idx` `btree (purchase_order_id)` ; `credit_requests_supplier_id_fk_idx` `btree (supplier_id)`.

Contrôles : `credit_requests_status_ck` `CHECK ((status = ANY (ARRAY['open'::text, 'sent'::text, 'partial'::text, 'accepted'::text, 'refused'::text, 'cancelled'::text])))` ; `credit_requests_total_ck` `CHECK ((total_ht > (0)::numeric))`.

Déclencheurs : `credit_requests_guard`, `credit_requests_no_delete`, `credit_requests_no_truncate`.

<a id="t-delivery_note_scans"></a>

### delivery_note_scans

Photo (ou PDF) d'un bon de livraison, lue automatiquement par le service d'IA de l'organisation (clé Anthropic) : lignes extraites conservées telles que lues ; la comparaison avec la commande est recalculée à chaque a…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `order_id` | uuid | non |  |  |
| `content` | bytea | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `status` | text | non |  |  |
| `extracted` | jsonb | oui |  |  |
| `error` | text | oui |  |  |
| `cost_usd` | numeric(12,6) | non | `'0'::numeric` |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `order_id` → purchase_orders(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, order_id` → purchase_orders(organization_id, id), suppression en cascade.

Index : `delivery_note_scans_created_by_fkx` `btree (created_by)` ; `delivery_note_scans_establishment_id_fk_idx` `btree (establishment_id)` ; `delivery_note_scans_order_idx` `btree (order_id, created_at)` ; `delivery_note_scans_org_idx` `btree (organization_id, created_at)` ; `delivery_note_scans_pkey` (clé primaire) `btree (id)`.

Contrôles : `delivery_note_scans_size_ck` `CHECK (((size > 0) AND (size <= 10485760)))` ; `delivery_note_scans_status_ck` `CHECK ((status = ANY (ARRAY['lu'::text, 'echec'::text])))`.

<a id="t-express_counts"></a>

### express_counts

Inventaire express de la semaine (lot 3 de l'audit Achats, A-21) : les 20 produits qui pèsent le plus, comptés en quelques minutes et comparés au stock attendu.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `count_date` | date | non |  |  |
| `lines` | jsonb | non |  |  |
| `gap_value` | numeric(19,4) | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `express_counts_created_by_idx` `btree (created_by)` ; `express_counts_est_idx` `btree (establishment_id, count_date)` ; `express_counts_org_idx` `btree (organization_id)` ; `express_counts_pkey` (clé primaire) `btree (id)`.

<a id="t-inventories"></a>

### inventories

Inventaire physique daté d'un établissement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `count_date` | date | non |  |  |
| `label` | text | oui |  |  |
| `status` | text | non | `'draft'::text` |  |
| `total_value` | numeric(19,4) | oui |  |  |
| `created_by` | uuid | non |  |  |
| `validated_by` | uuid | oui |  |  |
| `validated_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `validated_by` → users(id), suppression aucune action.

Index : `inventories_created_by_fkx` `btree (created_by)` ; `inventories_est_idx` `btree (organization_id, establishment_id, count_date)` ; `inventories_establishment_id_fk_idx` `btree (establishment_id)` ; `inventories_id_org_uq` (unique) `btree (id, organization_id)` ; `inventories_pkey` (clé primaire) `btree (id)` ; `inventories_validated_by_fkx` `btree (validated_by)` ; `inventories_validated_day_uq` (unique) `btree (establishment_id, count_date) WHERE (status = 'validated'::text)`.

Contrôles : `inventories_status_ck` `CHECK ((status = ANY (ARRAY['draft'::text, 'validated'::text])))`.

Déclencheurs : `inventories_frozen`, `inventories_no_delete_validated`, `inventories_no_truncate`.

<a id="t-inventory_lines"></a>

### inventory_lines

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `inventory_id` | uuid | non |  |  |
| `item_id` | uuid | non |  |  |
| `quantity` | numeric(19,4) | non |  |  |
| `unit_cost` | numeric(19,6) | oui |  |  |
| `value` | numeric(19,4) | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `inventory_id` → inventories(id), suppression en cascade ; `item_id` → purchase_items(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, inventory_id` → inventories(organization_id, id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression aucune action.

Index : `inventory_lines_item_id_fk_idx` `btree (item_id)` ; `inventory_lines_item_uq` (unique) `btree (inventory_id, item_id)` ; `inventory_lines_organization_id_fk_idx` `btree (organization_id)` ; `inventory_lines_pkey` (clé primaire) `btree (id)`.

Contrôles : `inventory_lines_qty_ck` `CHECK ((quantity >= (0)::numeric))`.

Déclencheurs : `inventory_lines_frozen`, `inventory_lines_no_truncate`.

<a id="t-invoice_label_links"></a>

### invoice_label_links

Correspondances confirmées d'un libellé de facture fournisseur (fournisseur + libellé normalisés) vers un article ; article null = « pas un produit stocké » (frais, service…).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `link_key` | text | non |  |  |
| `supplier_name` | text | oui |  |  |
| `label` | text | non |  |  |
| `item_id` | uuid | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `item_id` → purchase_items(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression en cascade.

Index : `invoice_label_links_created_by_fkx` `btree (created_by)` ; `invoice_label_links_item_id_fk_idx` `btree (item_id)` ; `invoice_label_links_key_uq` (unique) `btree (organization_id, link_key)` ; `invoice_label_links_pkey` (clé primaire) `btree (id)`.

<a id="t-item_stock_settings"></a>

### item_stock_settings

Seuils de stock d'un produit pour un établissement (en unité de stock).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `item_id` | uuid | non |  |  |
| `min_stock` | numeric(19,4) | oui |  |  |
| `target_stock` | numeric(19,4) | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `overstock_days` | integer | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `item_id` → purchase_items(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression en cascade.

Index : `item_stock_settings_item_id_fk_idx` `btree (item_id)` ; `item_stock_settings_organization_id_fk_idx` `btree (organization_id)` ; `item_stock_settings_pkey` (clé primaire) `btree (id)` ; `item_stock_settings_uq` (unique) `btree (establishment_id, item_id)`.

Contrôles : `item_stock_settings_ck` `CHECK ((((min_stock IS NULL) OR (min_stock >= (0)::numeric)) AND ((target_stock IS NULL) OR (target_stock >= (0)::numeric)) AND ((overstock_days IS NULL) OR ((overstock_days >= 1) AND (overstock_days <= 365)))))`.

<a id="t-order_template_lines"></a>

### order_template_lines

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `template_id` | uuid | non |  |  |
| `position` | integer | non |  |  |
| `item_id` | uuid | non |  |  |
| `amount` | numeric(19,4) | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `item_id` → purchase_items(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression en cascade ; `organization_id, template_id` → order_templates(organization_id, id), suppression en cascade ; `template_id` → order_templates(id), suppression en cascade.

Index : `order_template_lines_item_idx` `btree (item_id)` ; `order_template_lines_item_uq` (unique) `btree (template_id, item_id)` ; `order_template_lines_org_idx` `btree (organization_id)` ; `order_template_lines_pkey` (clé primaire) `btree (id)`.

Contrôles : `order_template_lines_amount_ck` `CHECK ((amount > (0)::numeric))`.

<a id="t-order_templates"></a>

### order_templates

Commande récurrente (V2 §6) : liste de produits habituelle chez un fournisseur, préparée en brouillon les jours choisis.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `name` | text | non |  | personnel |
| `weekdays` | int4[] | non | `'{}'::integer[]` |  |
| `active` | boolean | non | `true` |  |
| `last_prepared_on` | date | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression en cascade ; `supplier_id` → suppliers(id), suppression en cascade.

Index : `order_templates_created_by_idx` `btree (created_by)` ; `order_templates_est_idx` `btree (establishment_id)` ; `order_templates_id_org_uq` (unique) `btree (id, organization_id)` ; `order_templates_org_idx` `btree (organization_id, establishment_id)` ; `order_templates_pkey` (clé primaire) `btree (id)` ; `order_templates_supplier_idx` `btree (supplier_id)`.

Contrôles : `order_templates_weekdays_ck` `CHECK ((weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]))`.

<a id="t-platform_catalog_items"></a>

### platform_catalog_items

Base Achats commune (v0.226, « centrale d'achat » du porteur) : produits de départ copiés dans chaque nouvel abonné Achats, gérés depuis l'administration ALTAIR (super-administrateur ou responsable des achats de la pl…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `name` | text | non |  |  |
| `unit` | text | non |  |  |
| `category` | text | non | `'food'::text` |  |
| `family` | text | oui |  |  |
| `pack_label` | text | oui |  |  |
| `pack_size` | numeric(19,4) | oui |  |  |
| `hidden_at` | timestamptz | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `vat_rate` | numeric(6,4) | oui |  |  |

Clés étrangères : `updated_by` → users(id), suppression mise à vide.

Index : `platform_catalog_items_pkey` (clé primaire) `btree (id)` ; `platform_catalog_items_updated_by_fkx` `btree (updated_by)` ; `platform_catalog_name_unit_uq` (unique) `btree (lower(name), unit) WHERE (archived_at IS NULL)`.

Contrôles : `platform_catalog_items_unit_ck` `CHECK ((unit = ANY (ARRAY['kg'::text, 'g'::text, 'L'::text, 'cl'::text, 'pièce'::text, 'botte'::text, 'carton'::text, 'caisse'::text, 'pack'::text, 'colis'::text, 'bouteille'::text, 'fût'::text, 'BIB'::text, 'sachet'::text, 'lot'::text, 'heure'::text, 'forfait'::text])))` ; `platform_catalog_pack_ck` `CHECK (((pack_size IS NULL) OR (pack_size > (0)::numeric)))` ; `platform_catalog_vat_ck` `CHECK (((vat_rate IS NULL) OR (vat_rate = ANY (ARRAY[(0)::numeric, 0.055, 0.10, 0.20]))))`.

<a id="t-platform_catalog_offers"></a>

### platform_catalog_offers

Prix de la base Achats commune (v0.227) : un fournisseur, un produit, sa référence, son prix et son colis.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `supplier_id` | uuid | non |  |  |
| `item_id` | uuid | non |  |  |
| `supplier_ref` | text | oui |  |  |
| `label` | text | oui |  |  |
| `price_ht` | numeric(19,6) | non |  |  |
| `content_quantity` | numeric(19,4) | non |  |  |
| `content_unit` | text | non |  |  |
| `pack_label` | text | oui |  |  |
| `price_date` | date | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `net_quantity` | numeric(19,4) | oui |  |  |
| `net_unit` | text | oui |  |  |
| `restricted` | boolean | non | `false` |  |

Clés étrangères : `item_id` → platform_catalog_items(id), suppression en cascade ; `supplier_id` → platform_catalog_suppliers(id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `platform_catalog_offers_pkey` (clé primaire) `btree (id)` ; `platform_catalog_offers_updated_by_fkx` `btree (updated_by)` ; `platform_offers_active_uq` (unique) `btree (supplier_id, item_id, lower(COALESCE(supplier_ref, ''::text))) WHERE (archived_at IS NULL)` ; `platform_offers_item_idx` `btree (item_id)` ; `platform_offers_supplier_idx` `btree (supplier_id)`.

Contrôles : `platform_catalog_offers_content_unit_ck` `CHECK ((content_unit = ANY (ARRAY['kg'::text, 'g'::text, 'L'::text, 'cl'::text, 'pièce'::text, 'botte'::text, 'carton'::text, 'caisse'::text, 'pack'::text, 'colis'::text, 'bouteille'::text, 'fût'::text, 'BIB'::text, 'sachet'::text, 'lot'::text, 'heure'::text, 'forfait'::text])))` ; `platform_offers_net_ck` `CHECK ((((net_quantity IS NULL) AND (net_unit IS NULL)) OR ((net_quantity > (0)::numeric) AND (net_unit = ANY (ARRAY['L'::text, 'cl'::text, 'kg'::text, 'g'::text])))))` ; `platform_offers_price_ck` `CHECK (((price_ht >= (0)::numeric) AND (content_quantity > (0)::numeric)))`.

<a id="t-platform_catalog_suppliers"></a>

### platform_catalog_suppliers

Fournisseurs de la base Achats commune (v0.227, « partage tout ») : fiche, conditions et planning de commande.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `name` | text | non |  |  |
| `family` | text | oui |  |  |
| `default_category` | text | non | `'food'::text` |  |
| `email` | text | oui |  | personnel |
| `order_email` | text | oui |  | personnel |
| `phone` | text | oui |  | personnel |
| `siret` | text | oui |  |  |
| `address_line` | text | oui |  | personnel |
| `postal_code` | text | oui |  | personnel |
| `city` | text | oui |  | personnel |
| `min_order_ht` | numeric(19,4) | oui |  |  |
| `order_cutoff` | text | oui |  |  |
| `lead_time_days` | integer | oui |  |  |
| `delivery_days` | int4[] | non | `'{}'::integer[]` |  |
| `delivery_fee_mode` | text | non | `'none'::text` |  |
| `delivery_fee_fixed` | numeric(19,4) | oui |  |  |
| `delivery_fee_tiers` | jsonb | oui |  |  |
| `order_note` | text | oui |  | personnel |
| `hidden_at` | timestamptz | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `updated_by` → users(id), suppression mise à vide.

Index : `platform_catalog_suppliers_pkey` (clé primaire) `btree (id)` ; `platform_catalog_suppliers_updated_by_fkx` `btree (updated_by)` ; `platform_suppliers_name_uq` (unique) `btree (lower(name)) WHERE (archived_at IS NULL)`.

Contrôles : `platform_suppliers_cutoff_ck` `CHECK (((order_cutoff IS NULL) OR (order_cutoff ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `platform_suppliers_days_ck` `CHECK ((delivery_days <@ ARRAY[1, 2, 3, 4, 5, 6, 7]))` ; `platform_suppliers_fee_mode_ck` `CHECK ((delivery_fee_mode = ANY (ARRAY['none'::text, 'fixed'::text, 'tiers'::text])))`.

Déclencheurs : `platform_catalog_suppliers_normalize_contacts`.

<a id="t-platform_family_icons"></a>

### platform_family_icons

Icône choisie par l'administration ALTAIR pour une famille de produits (v0.308, demande du porteur du 10/12/2026) : commune à toute la plateforme (pas d'organisation), affichée partout où la famille apparaît (Base Ach…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `family_key` | text | non |  |  |
| `family` | text | non |  |  |
| `icon` | text | non |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `updated_by` → users(id), suppression mise à vide.

Index : `platform_family_icons_pkey` (clé primaire) `btree (family_key)` ; `platform_family_icons_updated_by_fkx` `btree (updated_by)`.

<a id="t-platform_offer_account_prices"></a>

### platform_offer_account_prices

Prix d'un compte (établissement inscrit) pour un prix de la base (v0.302, demande du porteur du 10/12/2026 : « chaque établissement ses fournisseurs, ses prix, ses mercuriales »).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `offer_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `price_ht` | numeric(19,6) | non |  |  |
| `price_date` | date | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `offer_id` → platform_catalog_offers(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `platform_offer_account_prices_offer_id_organization_id_pk` (clé primaire) `btree (offer_id, organization_id)` ; `platform_offer_account_prices_org_idx` `btree (organization_id)` ; `platform_offer_account_prices_updated_by_fkx` `btree (updated_by)`.

Contrôles : `platform_offer_account_prices_price_ck` `CHECK ((price_ht >= (0)::numeric))`.

<a id="t-platform_offer_assignments"></a>

### platform_offer_assignments

Restaurants (comptes) autorisés à utiliser un prix réservé de la base Achats (v0.255, Admin ALTAIR › Fournisseurs et prix).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `offer_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `offer_id` → platform_catalog_offers(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade.

Index : `platform_offer_assignments_created_by_fkx` `btree (created_by)` ; `platform_offer_assignments_offer_id_organization_id_pk` (clé primaire) `btree (offer_id, organization_id)` ; `platform_offer_assignments_org_idx` `btree (organization_id)`.

<a id="t-platform_offer_hidden"></a>

### platform_offer_hidden

Prix de la base masqué dans Commander pour certains restaurants (v0.262) : appliqué aussi aux restaurants qui reçoivent le prix plus tard.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `offer_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `offer_id` → platform_catalog_offers(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade.

Index : `platform_offer_hidden_created_by_fkx` `btree (created_by)` ; `platform_offer_hidden_offer_id_organization_id_pk` (clé primaire) `btree (offer_id, organization_id)` ; `platform_offer_hidden_org_idx` `btree (organization_id)`.

<a id="t-platform_supplier_assignments"></a>

### platform_supplier_assignments

Fournisseurs de la base Achats attribués à un compte en mode « seulement ceux cochés » (v0.230, Admin ALTAIR › fiche client).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `supplier_id` → platform_catalog_suppliers(id), suppression en cascade.

Index : `platform_supplier_assignments_created_by_fkx` `btree (created_by)` ; `platform_supplier_assignments_organization_id_supplier_id_pk` (clé primaire) `btree (organization_id, supplier_id)` ; `platform_supplier_assignments_supplier_idx` `btree (supplier_id)`.

<a id="t-platform_supplier_hidden"></a>

### platform_supplier_hidden

Fournisseur de la base masqué pour certains restaurants (v0.288, demande du porteur du 08/12/2026) : sa fiche est archivée chez eux (historique gardé, plus proposé dans Commander) et ne leur revient pas tant qu'il res…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `supplier_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `supplier_id` → platform_catalog_suppliers(id), suppression en cascade.

Index : `platform_supplier_hidden_created_by_fkx` `btree (created_by)` ; `platform_supplier_hidden_org_idx` `btree (organization_id)` ; `platform_supplier_hidden_supplier_id_organization_id_pk` (clé primaire) `btree (supplier_id, organization_id)`.

<a id="t-price_list_inboxes"></a>

### price_list_inboxes

Adresse de réception des mercuriales (v0.694, demande de Jonas du 20/12/2026) : un alias de la boîte Gmail d'ALTAIR (« boite+m-<jeton>@gmail.com ») propre à un groupe d'établissements ou à un établissement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `token` | text | non |  | secret |
| `group_id` | uuid | oui |  |  |
| `establishment_id` | uuid | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `disabled_at` | timestamptz | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `group_id` → establishment_groups(id), suppression en cascade.

Index : `price_list_inboxes_created_by_idx` `btree (created_by)` ; `price_list_inboxes_est_idx` `btree (establishment_id)` ; `price_list_inboxes_est_uq` (unique) `btree (establishment_id) WHERE ((disabled_at IS NULL) AND (establishment_id IS NOT NULL))` ; `price_list_inboxes_group_idx` `btree (group_id)` ; `price_list_inboxes_group_uq` (unique) `btree (group_id) WHERE ((disabled_at IS NULL) AND (group_id IS NOT NULL))` ; `price_list_inboxes_pkey` (clé primaire) `btree (id)` ; `price_list_inboxes_token_uq` (unique) `btree (token)`.

Contrôles : `price_list_inboxes_target_ck` `CHECK (((group_id IS NULL) <> (establishment_id IS NULL)))` ; `price_list_inboxes_token_ck` `CHECK ((token ~ '^[a-z0-9]{8}$'::text))`.

<a id="t-price_list_mail_results"></a>

### price_list_mail_results

Ce qu'une mercuriale reçue a fait dans une organisation : prix appliqués, lignes à vérifier, ou fournisseur inconnu.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `mail_id` | uuid | non |  |  |
| `supplier_id` | uuid | oui |  |  |
| `status` | text | non |  |  |
| `applied` | integer | non | `0` |  |
| `increases` | integer | non | `0` |  |
| `pending` | jsonb | non | `'[]'::jsonb` |  |
| `reviewed_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `mail_id` → price_list_mails(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression mise à vide ; `supplier_id` → suppliers(id), suppression mise à vide.

Index : `price_list_mail_results_org_idx` `btree (organization_id, created_at)` ; `price_list_mail_results_pkey` (clé primaire) `btree (id)` ; `price_list_mail_results_supplier_idx` `btree (supplier_id)` ; `price_list_mail_results_uq` (unique) `btree (mail_id, organization_id)`.

Contrôles : `price_list_mail_results_counts_ck` `CHECK (((applied >= 0) AND (increases >= 0)))` ; `price_list_mail_results_status_ck` `CHECK ((status = ANY (ARRAY['appliquee'::text, 'a_verifier'::text, 'fournisseur_inconnu'::text, 'erreur'::text])))`.

<a id="t-price_list_mails"></a>

### price_list_mails

E-mail reçu sur une adresse de mercuriales : jamais traité deux fois (identifiant du message), pièce jointe gardée.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `inbox_id` | uuid | non |  |  |
| `message_id` | text | non |  |  |
| `from_address` | text | oui |  | personnel |
| `subject` | text | oui |  |  |
| `received_at` | timestamptz | non |  |  |
| `file_name` | text | oui |  |  |
| `mime` | text | oui |  |  |
| `content` | bytea | oui |  |  |
| `status` | text | non |  |  |
| `error` | text | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `inbox_id` → price_list_inboxes(id), suppression en cascade.

Index : `price_list_mails_msg_uq` (unique) `btree (inbox_id, message_id)` ; `price_list_mails_pkey` (clé primaire) `btree (id)`.

Contrôles : `price_list_mails_status_ck` `CHECK ((status = ANY (ARRAY['traite'::text, 'sans_piece'::text, 'illisible'::text, 'erreur'::text])))`.

<a id="t-price_request_lines"></a>

### price_request_lines

Ligne demandée : quantité en colis si le produit a un conditionnement, sinon en unité de stock (comme un bon de commande).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `request_id` | uuid | non |  |  |
| `position` | integer | non |  |  |
| `item_id` | uuid | non |  |  |
| `label` | text | non |  |  |
| `unit` | text | non |  |  |
| `amount` | numeric(19,4) | non |  |  |
| `pack_size` | numeric(19,4) | oui |  |  |
| `pack_label` | text | oui |  |  |
| `created_at` | timestamptz | oui | `now()` |  |

Clés étrangères : `item_id` → purchase_items(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression aucune action ; `organization_id, request_id` → price_requests(organization_id, id), suppression en cascade ; `request_id` → price_requests(id), suppression en cascade.

Index : `price_request_lines_id_org_uq` (unique) `btree (id, organization_id)` ; `price_request_lines_item_id_fk_idx` `btree (item_id)` ; `price_request_lines_item_uq` (unique) `btree (request_id, item_id)` ; `price_request_lines_organization_id_fk_idx` `btree (organization_id)` ; `price_request_lines_pkey` (clé primaire) `btree (id)`.

Contrôles : `price_request_lines_amount_ck` `CHECK ((amount > (0)::numeric))` ; `price_request_lines_unit_ck` `CHECK ((unit = ANY (ARRAY['kg'::text, 'g'::text, 'L'::text, 'cl'::text, 'pièce'::text, 'botte'::text, 'carton'::text, 'caisse'::text, 'pack'::text, 'colis'::text, 'bouteille'::text, 'fût'::text, 'BIB'::text, 'sachet'::text, 'lot'::text, 'heure'::text, 'forfait'::text])))`.

<a id="t-price_request_offers"></a>

### price_request_offers

Prix proposé par un fournisseur pour une ligne, HT par unité de stock ; null = ne peut pas fournir.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `request_supplier_id` | uuid | non |  |  |
| `line_id` | uuid | non |  |  |
| `unit_price_ht` | numeric(19,6) | oui |  |  |
| `awarded` | boolean | non | `false` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `line_id` → price_request_lines(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, line_id` → price_request_lines(organization_id, id), suppression en cascade ; `organization_id, request_supplier_id` → price_request_suppliers(organization_id, id), suppression en cascade ; `request_supplier_id` → price_request_suppliers(id), suppression en cascade.

Index : `price_request_offers_line_id_fk_idx` `btree (line_id)` ; `price_request_offers_organization_id_fk_idx` `btree (organization_id)` ; `price_request_offers_pkey` (clé primaire) `btree (id)` ; `price_request_offers_uq` (unique) `btree (request_supplier_id, line_id)`.

Contrôles : `price_request_offers_price_ck` `CHECK (((unit_price_ht IS NULL) OR (unit_price_ht >= (0)::numeric)))`.

<a id="t-price_request_suppliers"></a>

### price_request_suppliers

Fournisseur consulté : lien personnel (empreinte seule), réponse et origine (en ligne ou saisie par l'acheteur).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `request_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `token_hash` | text | oui |  | secret |
| `emailed` | boolean | non | `false` |  |
| `answered_at` | timestamptz | oui |  |  |
| `answered_via` | text | oui |  |  |
| `answered_name` | text | oui |  | personnel |
| `answer_note` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `organization_id, request_id` → price_requests(organization_id, id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression aucune action ; `request_id` → price_requests(id), suppression en cascade ; `supplier_id` → suppliers(id), suppression refusée.

Index : `price_request_suppliers_id_org_uq` (unique) `btree (id, organization_id)` ; `price_request_suppliers_organization_id_fk_idx` `btree (organization_id)` ; `price_request_suppliers_pkey` (clé primaire) `btree (id)` ; `price_request_suppliers_supplier_id_fk_idx` `btree (supplier_id)` ; `price_request_suppliers_token_uq` (unique) `btree (token_hash)` ; `price_request_suppliers_uq` (unique) `btree (request_id, supplier_id)`.

Contrôles : `price_request_suppliers_via_ck` `CHECK (((answered_via IS NULL) OR (answered_via = ANY (ARRAY['en_ligne'::text, 'saisie'::text]))))`.

<a id="t-price_requests"></a>

### price_requests

Demandes de prix à plusieurs fournisseurs (v0.165, FIN-PURCH-RFQ) : une liste de produits et de quantités envoyée à plusieurs fournisseurs ; chacun répond en ligne par un lien personnel (ou l'acheteur saisit la répons…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `number` | text | non |  |  |
| `title` | text | non |  |  |
| `reply_by` | date | non |  |  |
| `needed_by` | date | oui |  |  |
| `note` | text | oui |  | personnel |
| `status` | text | non | `'brouillon'::text` |  |
| `sent_at` | timestamptz | oui |  |  |
| `awarded_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `price_requests_created_by_fkx` `btree (created_by)` ; `price_requests_est_idx` `btree (organization_id, establishment_id, created_at)` ; `price_requests_establishment_id_fk_idx` `btree (establishment_id)` ; `price_requests_id_org_uq` (unique) `btree (id, organization_id)` ; `price_requests_number_uq` (unique) `btree (organization_id, number)` ; `price_requests_pkey` (clé primaire) `btree (id)`.

Contrôles : `price_requests_status_ck` `CHECK ((status = ANY (ARRAY['brouillon'::text, 'envoyee'::text, 'attribuee'::text, 'annulee'::text])))`.

<a id="t-product_photo_folders"></a>

### product_photo_folders

Catégories de la photothèque ALTAIR (v0.440) : nom affiché d'un dossier, et catégories encore vides créées par l'administration.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `folder` | text | non |  |  |
| `label` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Index : `product_photo_folders_pkey` (clé primaire) `btree (folder)`.

<a id="t-product_photo_library"></a>

### product_photo_library

Photothèque ALTAIR des produits (v0.366, demande du porteur) : photos déposées une fois par l'administration ALTAIR (ZIP, une image par produit nommée par produit, rangée par catégorie) et montrées automatiquement sur…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `name` | text | non |  | personnel |
| `name_key` | text | non |  |  |
| `folder` | text | non | `''::text` |  |
| `mime` | text | non |  |  |
| `data` | bytea | non |  |  |
| `size` | integer | non |  |  |
| `sha256` | text | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `aliases` | text[] | non | `'{}'::text[]` |  |

Index : `product_photo_library_key_uq` (unique) `btree (name_key)` ; `product_photo_library_pkey` (clé primaire) `btree (id)` ; `product_photo_library_sha_uq` (unique) `btree (sha256)`.

<a id="t-product_photos"></a>

### product_photos

Photos de produits trouvées sur Wikipédia (v0.234) : gardées en base, une fois pour toutes, au lieu d'être retéléchargées après chaque mise en ligne.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `word` | text | non |  |  |
| `data` | bytea | oui |  |  |
| `mime` | text | oui |  |  |
| `source` | text | oui |  |  |
| `credit` | jsonb | oui |  |  |
| `fetched_at` | timestamptz | non | `now()` |  |
| `cutout` | bytea | oui |  |  |
| `cutout_at` | timestamptz | oui |  |  |

Index : `product_photos_pkey` (clé primaire) `btree (word)`.

<a id="t-purchase_budgets"></a>

### purchase_budgets

Budget d'achat de la semaine par poste et par établissement (v0.401), HT.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `cost_center` | text | non |  |  |
| `weekly_ht` | numeric(19,4) | non |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `purchase_budgets_est_center_uq` (unique) `btree (establishment_id, cost_center)` ; `purchase_budgets_org_idx` `btree (organization_id)` ; `purchase_budgets_pkey` (clé primaire) `btree (id)` ; `purchase_budgets_updated_by_fkx` `btree (updated_by)`.

Contrôles : `purchase_budgets_amount_ck` `CHECK ((weekly_ht > (0)::numeric))` ; `purchase_budgets_center_ck` `CHECK ((cost_center = ANY (ARRAY['cuisine'::text, 'bar'::text, 'salle'::text, 'entretien'::text])))`.

<a id="t-purchase_carts"></a>

### purchase_carts

Panier partagé (lot 2 Achats, A-16) : un panier par établissement, commencé sur la tablette, fini sur le téléphone.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `lines` | jsonb | non | `'[]'::jsonb` |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `purchase_carts_establishment_uq` (unique) `btree (establishment_id)` ; `purchase_carts_org_idx` `btree (organization_id)` ; `purchase_carts_pkey` (clé primaire) `btree (id)` ; `purchase_carts_updated_by_fkx` `btree (updated_by)`.

<a id="t-purchase_control_settings"></a>

### purchase_control_settings

Seuils d'achat : seuil de hausse, fenêtre de mesure et tolérance de réception.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `rise_threshold_pct` | numeric(5,2) | oui |  |  |
| `rise_window_days` | integer | oui |  |  |
| `reception_tolerance_pct` | numeric(5,2) | oui |  |  |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `price_tolerance_pct` | numeric(5,2) | oui |  |  |
| `require_customer_ref` | boolean | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `purchase_control_settings_est_uq` (unique) `btree (establishment_id) WHERE (establishment_id IS NOT NULL)` ; `purchase_control_settings_establishment_id_fk_idx` `btree (establishment_id)` ; `purchase_control_settings_org_uq` (unique) `btree (organization_id) WHERE (establishment_id IS NULL)` ; `purchase_control_settings_organization_id_fk_idx` `btree (organization_id)` ; `purchase_control_settings_pkey` (clé primaire) `btree (id)` ; `purchase_control_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `purchase_control_settings_ck` `CHECK ((((rise_threshold_pct IS NULL) OR ((rise_threshold_pct > (0)::numeric) AND (rise_threshold_pct <= (100)::numeric))) AND ((rise_window_days IS NULL) OR ((rise_window_days >= 7) AND (rise_window_days <= 365))) AND ((reception_tolerance_pct IS NULL) OR ((reception_tolerance_pct >= (0)::numeric) AND (reception_tolerance_pct <= (50)::numeric))) AND ((price_tolerance_pct IS NULL) OR ((price_tolerance_pct >= (0)::numeric) AND (price_tolerance_pct <= (20)::numeric)))))`.

<a id="t-purchase_families"></a>

### purchase_families

Catégories (familles) de produits propres à chaque restaurant (v0.356, demande du porteur du 12/12/2026) : ordre des pastilles, icône choisie ou image importée (déjà ramenée à la taille d'une icône par le navigateur).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `family_key` | text | non |  |  |
| `family` | text | non |  |  |
| `position` | integer | oui |  |  |
| `icon` | text | oui |  |  |
| `image` | bytea | oui |  | personnel |
| `image_mime` | text | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `purchase_families_org_key_uq` (unique) `btree (organization_id, family_key)` ; `purchase_families_pkey` (clé primaire) `btree (id)` ; `purchase_families_updated_by_fkx` `btree (updated_by)`.

Contrôles : `purchase_families_image_ck` `CHECK ((((image IS NULL) AND (image_mime IS NULL)) OR ((image_mime = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text])) AND (octet_length(image) <= 204800))))` ; `purchase_families_position_ck` `CHECK ((("position" IS NULL) OR ("position" >= 0)))`.

<a id="t-purchase_invoice_lines"></a>

### purchase_invoice_lines

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `invoice_id` | uuid | non |  |  |
| `position` | integer | non |  |  |
| `item_id` | uuid | oui |  |  |
| `label` | text | non |  |  |
| `category` | text | non |  |  |
| `quantity` | numeric(19,4) | non |  |  |
| `unit` | text | non |  |  |
| `unit_price_ht` | numeric(19,6) | non |  |  |
| `vat_rate` | numeric(6,4) | non |  |  |
| `line_ht` | numeric(19,4) | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `invoice_id` → purchase_invoices(id), suppression en cascade ; `item_id` → purchase_items(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, invoice_id` → purchase_invoices(organization_id, id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression aucune action.

Index : `purchase_invoice_lines_item_id_fk_idx` `btree (item_id)` ; `purchase_invoice_lines_pkey` (clé primaire) `btree (id)` ; `purchase_lines_invoice_idx` `btree (invoice_id)` ; `purchase_lines_item_idx` `btree (organization_id, item_id)`.

Contrôles : `purchase_lines_price_ck` `CHECK ((unit_price_ht >= (0)::numeric))` ; `purchase_lines_qty_ck` `CHECK ((quantity > (0)::numeric))`.

Déclencheurs : `purchase_invoice_lines_mark_delete`, `purchase_invoice_lines_mark_insert`, `purchase_invoice_lines_mark_update`, `purchase_invoice_lines_no_truncate`, `purchase_lines_immutable`.

<a id="t-purchase_invoices"></a>

### purchase_invoices

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `invoice_number` | text | non |  |  |
| `kind` | text | non | `'invoice'::text` |  |
| `invoice_date` | date | non |  |  |
| `due_date` | date | oui |  |  |
| `total_ht` | numeric(19,4) | non |  |  |
| `total_vat` | numeric(19,4) | non |  |  |
| `total_ttc` | numeric(19,4) | non |  |  |
| `printed_ttc` | numeric(19,4) | oui |  |  |
| `data_status` | data_status | non | `'real_unvalidated'::data_status` |  |
| `notes` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancellation_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `purchase_order_id` | uuid | oui |  |  |
| `credit_request_id` | uuid | oui |  |  |
| `paid_at` | date | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `credit_request_id` → credit_requests(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, credit_request_id` → credit_requests(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, purchase_order_id` → purchase_orders(organization_id, id), suppression aucune action ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression aucune action ; `purchase_order_id` → purchase_orders(id), suppression refusée ; `supplier_id` → suppliers(id), suppression refusée.

Index : `purchase_invoices_cancelled_by_fkx` `btree (cancelled_by)` ; `purchase_invoices_created_by_fkx` `btree (created_by)` ; `purchase_invoices_credit_request_id_fk_idx` `btree (credit_request_id)` ; `purchase_invoices_credit_request_idx` `btree (credit_request_id) WHERE (credit_request_id IS NOT NULL)` ; `purchase_invoices_establishment_id_fk_idx` `btree (establishment_id)` ; `purchase_invoices_number_uq` (unique) `btree (organization_id, supplier_id, kind, lower(invoice_number)) WHERE (cancelled_at IS NULL)` ; `purchase_invoices_order_uq` (unique) `btree (purchase_order_id) WHERE ((cancelled_at IS NULL) AND (kind = 'invoice'::text) AND (purchase_order_id IS NOT NULL))` ; `purchase_invoices_org_id_uq` (unique) `btree (organization_id, id)` ; `purchase_invoices_period_idx` `btree (organization_id, establishment_id, invoice_date)` ; `purchase_invoices_pkey` (clé primaire) `btree (id)` ; `purchase_invoices_purchase_order_id_fk_idx` `btree (purchase_order_id)` ; `purchase_invoices_supplier_id_fk_idx` `btree (supplier_id)`.

Contrôles : `purchase_invoices_due_ck` `CHECK (((due_date IS NULL) OR (due_date >= invoice_date)))` ; `purchase_invoices_kind_ck` `CHECK ((kind = ANY (ARRAY['invoice'::text, 'credit_note'::text])))` ; `purchase_invoices_ttc_ck` `CHECK ((total_ttc = (total_ht + total_vat)))`.

Déclencheurs : `purchase_invoice_amounts_immutable`, `purchase_invoices_mark_delete`, `purchase_invoices_mark_insert`, `purchase_invoices_mark_update`, `purchase_invoices_no_truncate`.

<a id="t-purchase_items"></a>

### purchase_items

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `unit` | text | non |  |  |
| `category` | text | non |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `family` | text | oui |  |  |
| `storage_zone` | text | oui |  |  |
| `pack_label` | text | oui |  |  |
| `pack_size` | numeric(19,4) | oui |  |  |
| `default_supplier_id` | uuid | oui |  |  |
| `supplier_ref` | text | oui |  |  |
| `catalog_price_ht` | numeric(19,6) | oui |  |  |
| `catalog_price_date` | date | oui |  |  |
| `updated_at` | timestamptz | oui |  |  |
| `allergens` | text[] | non | `'{}'::text[]` |  |
| `allergen_traces` | text[] | non | `'{}'::text[]` |  |
| `barcode` | text | oui |  |  |
| `opened_shelf_life_days` | smallint | oui |  |  |
| `allergens_verified_at` | timestamptz | oui |  |  |
| `allergens_verified_by` | uuid | oui |  |  |
| `platform_item_id` | uuid | oui |  |  |
| `vat_rate` | numeric(6,4) | oui |  |  |
| `net_quantity` | numeric(19,4) | oui |  |  |
| `net_unit` | text | oui |  |  |
| `thawed_shelf_life_days` | smallint | oui |  |  |
| `ciqual_code` | integer | oui |  |  |
| `ciqual_source` | text | oui |  |  |
| `ciqual_for_name` | text | oui |  |  |
| `unit_converted_at` | timestamptz | oui |  |  |

Clés étrangères : `allergens_verified_by` → users(id), suppression mise à vide ; `default_supplier_id` → suppliers(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, default_supplier_id` → suppliers(organization_id, id), suppression mise à vide ; `platform_item_id` → platform_catalog_items(id), suppression mise à vide.

Index : `purchase_items_allergens_verified_by_fkx` `btree (allergens_verified_by)` ; `purchase_items_default_supplier_id_fk_idx` `btree (default_supplier_id)` ; `purchase_items_org_barcode_uq` (unique) `btree (organization_id, barcode) WHERE (barcode IS NOT NULL)` ; `purchase_items_org_id_uq` (unique) `btree (organization_id, id)` ; `purchase_items_org_name_unit_uq` (unique) `btree (organization_id, lower(name), unit)` ; `purchase_items_pkey` (clé primaire) `btree (id)` ; `purchase_items_platform_idx` `btree (platform_item_id)`.

Contrôles : `purchase_items_catalog_ck` `CHECK (((catalog_price_ht IS NULL) OR (catalog_price_ht >= (0)::numeric)))` ; `purchase_items_ciqual_source_ck` `CHECK (((ciqual_source IS NULL) OR (ciqual_source = ANY (ARRAY['auto'::text, 'choisi'::text, 'aucun'::text]))))` ; `purchase_items_net_ck` `CHECK ((((net_quantity IS NULL) AND (net_unit IS NULL)) OR ((net_quantity > (0)::numeric) AND (net_unit = ANY (ARRAY['L'::text, 'cl'::text, 'ml'::text, 'kg'::text, 'g'::text])))))` ; `purchase_items_opened_life_ck` `CHECK (((opened_shelf_life_days IS NULL) OR ((opened_shelf_life_days >= 1) AND (opened_shelf_life_days <= 60))))` ; `purchase_items_pack_ck` `CHECK (((pack_size IS NULL) OR (pack_size > (0)::numeric)))` ; `purchase_items_unit_ck` `CHECK ((unit = ANY (ARRAY['kg'::text, 'g'::text, 'L'::text, 'cl'::text, 'pièce'::text, 'botte'::text, 'carton'::text, 'caisse'::text, 'pack'::text, 'colis'::text, 'bouteille'::text, 'fût'::text, 'BIB'::text, 'sachet'::text, 'lot'::text, 'heure'::text, 'forfait'::text])))` ; `purchase_items_vat_ck` `CHECK (((vat_rate IS NULL) OR (vat_rate = ANY (ARRAY[(0)::numeric, 0.055, 0.10, 0.20]))))`.

<a id="t-purchase_order_groups"></a>

### purchase_order_groups

Commande groupée (v0.166) : une seule commande chez un fournisseur pour plusieurs établissements, répartie en un bon par établissement (lignes, réception, facture et stock propres à chacun).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `number` | text | oui |  |  |
| `expected_date` | date | non |  |  |
| `comment` | text | oui |  | personnel |
| `status` | text | non | `'draft'::text` |  |
| `sent_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression aucune action ; `supplier_id` → suppliers(id), suppression refusée.

Index : `purchase_order_groups_created_by_fkx` `btree (created_by)` ; `purchase_order_groups_id_org_uq` (unique) `btree (id, organization_id)` ; `purchase_order_groups_number_uq` (unique) `btree (organization_id, number)` ; `purchase_order_groups_pkey` (clé primaire) `btree (id)` ; `purchase_order_groups_supplier_id_fk_idx` `btree (supplier_id)`.

Contrôles : `purchase_order_groups_status_ck` `CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'cancelled'::text])))`.

<a id="t-purchase_order_lines"></a>

### purchase_order_lines

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `order_id` | uuid | non |  |  |
| `position` | integer | non |  |  |
| `item_id` | uuid | non |  |  |
| `packs` | numeric(19,4) | oui |  |  |
| `pack_size` | numeric(19,4) | oui |  |  |
| `pack_label` | text | oui |  |  |
| `quantity` | numeric(19,4) | non |  |  |
| `unit_price_ht` | numeric(19,6) | non |  |  |
| `line_ht` | numeric(19,4) | non |  |  |
| `received_quantity` | numeric(19,4) | oui |  |  |
| `received_unit_price_ht` | numeric(19,6) | oui |  |  |
| `received_line_ht` | numeric(19,4) | oui |  |  |
| `reception_note` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `item_id` → purchase_items(id), suppression refusée ; `order_id` → purchase_orders(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression aucune action ; `organization_id, order_id` → purchase_orders(organization_id, id), suppression en cascade.

Index : `purchase_order_lines_id_org_uq` (unique) `btree (id, organization_id)` ; `purchase_order_lines_item_id_fk_idx` `btree (item_id)` ; `purchase_order_lines_item_uq` (unique) `btree (order_id, item_id)` ; `purchase_order_lines_org_order_idx` `btree (organization_id, order_id)` ; `purchase_order_lines_pkey` (clé primaire) `btree (id)`.

Contrôles : `purchase_order_lines_qty_ck` `CHECK (((quantity > (0)::numeric) AND (unit_price_ht >= (0)::numeric) AND ((received_quantity IS NULL) OR (received_quantity >= (0)::numeric))))`.

Déclencheurs : `purchase_order_lines_frozen`, `purchase_order_lines_mark_delete`, `purchase_order_lines_mark_insert`, `purchase_order_lines_mark_update`, `purchase_order_lines_no_truncate`.

<a id="t-purchase_orders"></a>

### purchase_orders

Bon de commande fournisseur : brouillon → envoyée → confirmée → reçue (ou annulée).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `number` | text | oui |  |  |
| `status` | text | non | `'draft'::text` |  |
| `expected_date` | date | non |  |  |
| `comment` | text | oui |  | personnel |
| `lines_ht` | numeric(19,4) | non | `'0'::numeric` |  |
| `delivery_fee_ht` | numeric(19,4) | non | `'0'::numeric` |  |
| `total_ht` | numeric(19,4) | non | `'0'::numeric` |  |
| `ordered_at` | timestamptz | oui |  |  |
| `confirmed_at` | timestamptz | oui |  |  |
| `received_date` | date | oui |  |  |
| `received_time` | text | oui |  |  |
| `delivery_note_number` | text | oui |  |  |
| `received_ht` | numeric(19,4) | oui |  |  |
| `reception_comment` | text | oui |  | personnel |
| `received_by` | uuid | oui |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `supplier_gaps_ack_at` | timestamptz | oui |  |  |
| `supplier_gaps_ack_by` | uuid | oui |  |  |
| `price_request_id` | uuid | oui |  |  |
| `group_id` | uuid | oui |  |  |
| `backorder_of_id` | uuid | oui |  |  |
| `template_id` | uuid | oui |  |  |
| `emailed_to` | text | oui |  | personnel |
| `emailed_at` | timestamptz | oui |  |  |
| `cost_center` | text | oui |  |  |
| `approval_requested_at` | timestamptz | oui |  |  |
| `approval_requested_by` | uuid | oui |  |  |
| `approved_at` | timestamptz | oui |  |  |
| `approved_by` | uuid | oui |  |  |
| `rejected_at` | timestamptz | oui |  |  |
| `rejected_by` | uuid | oui |  |  |
| `reject_reason` | text | oui |  | personnel |
| `delivery_due_alert_at` | timestamptz | oui |  |  |
| `delivery_late_alert_at` | timestamptz | oui |  |  |
| `email_outbox_ids` | uuid[] | oui |  | personnel |
| `sent_customer_ref` | text | oui |  |  |
| `supplier_gaps_ack_invoice` | text | oui |  |  |

Clés étrangères : `approval_requested_by` → users(id), suppression aucune action ; `approved_by` → users(id), suppression aucune action ; `backorder_of_id` → purchase_orders(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `group_id` → purchase_order_groups(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, backorder_of_id` → purchase_orders(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, group_id` → purchase_order_groups(organization_id, id), suppression aucune action ; `organization_id, price_request_id` → price_requests(organization_id, id), suppression aucune action ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression aucune action ; `organization_id, template_id` → order_templates(organization_id, id), suppression aucune action ; `price_request_id` → price_requests(id), suppression refusée ; `received_by` → users(id), suppression aucune action ; `rejected_by` → users(id), suppression aucune action ; `supplier_gaps_ack_by` → users(id), suppression aucune action ; `supplier_id` → suppliers(id), suppression refusée ; `template_id` → order_templates(id), suppression aucune action.

Index : `purchase_orders_approval_idx` `btree (organization_id, establishment_id) WHERE ((approval_requested_at IS NOT NULL) AND (status = 'draft'::text))` ; `purchase_orders_approval_requested_by_fkx` `btree (approval_requested_by)` ; `purchase_orders_approved_by_fkx` `btree (approved_by)` ; `purchase_orders_backorder_idx` `btree (backorder_of_id)` ; `purchase_orders_created_by_fkx` `btree (created_by)` ; `purchase_orders_est_idx` `btree (organization_id, establishment_id, status)` ; `purchase_orders_establishment_id_fk_idx` `btree (establishment_id)` ; `purchase_orders_group_idx` `btree (group_id)` ; `purchase_orders_number_uq` (unique) `btree (organization_id, number)` ; `purchase_orders_org_id_uq` (unique) `btree (organization_id, id)` ; `purchase_orders_pkey` (clé primaire) `btree (id)` ; `purchase_orders_price_request_id_fk_idx` `btree (price_request_id)` ; `purchase_orders_received_by_fkx` `btree (received_by)` ; `purchase_orders_received_idx` `btree (organization_id, establishment_id, received_date)` ; `purchase_orders_rejected_by_fkx` `btree (rejected_by)` ; `purchase_orders_supplier_gaps_ack_by_fkx` `btree (supplier_gaps_ack_by)` ; `purchase_orders_supplier_id_fk_idx` `btree (supplier_id)` ; `purchase_orders_template_idx` `btree (template_id)`.

Contrôles : `purchase_orders_cost_center_ck` `CHECK (((cost_center IS NULL) OR (cost_center = ANY (ARRAY['cuisine'::text, 'bar'::text, 'salle'::text, 'entretien'::text]))))` ; `purchase_orders_status_ck` `CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'confirmed'::text, 'received'::text, 'cancelled'::text])))` ; `purchase_orders_time_ck` `CHECK (((received_time IS NULL) OR (received_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))`.

Déclencheurs : `purchase_orders_frozen`, `purchase_orders_mark_delete`, `purchase_orders_mark_insert`, `purchase_orders_mark_update`, `purchase_orders_no_truncate`.

<a id="t-purchasing_weekly_digests"></a>

### purchasing_weekly_digests

Résumé Achats du lundi (lot 6, 13/12/2026) : une ligne par organisation et par semaine écoulée (lundi), pour n'envoyer qu'une fois.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `week_from` | date | non |  |  |
| `recipients` | integer | non | `0` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `purchasing_weekly_digests_pkey` (clé primaire) `btree (id)` ; `purchasing_weekly_digests_uq` (unique) `btree (organization_id, week_from)`.

Contrôles : `purchasing_weekly_digests_recipients_ck` `CHECK ((recipients >= 0))`.

<a id="t-recipe_categories"></a>

### recipe_categories

Catégories des fiches techniques (v0.221) : Entrées, Pizzas, Sauces et condiments… avec une icône.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `key` | text | oui |  | secret |
| `name` | text | non |  |  |
| `icon` | text | non |  |  |
| `sort_order` | integer | non | `0` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `recipe_categories_id_org_uq` (unique) `btree (id, organization_id)` ; `recipe_categories_key_uq` (unique) `btree (organization_id, key) WHERE (key IS NOT NULL)` ; `recipe_categories_name_uq` (unique) `btree (organization_id, lower(name))` ; `recipe_categories_org_idx` `btree (organization_id, sort_order)` ; `recipe_categories_pkey` (clé primaire) `btree (id)`.

<a id="t-recipe_lines"></a>

### recipe_lines

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `recipe_id` | uuid | non |  |  |
| `position` | integer | non |  |  |
| `item_id` | uuid | oui |  |  |
| `quantity` | numeric(19,4) | non |  |  |
| `unit` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `sub_recipe_id` | uuid | oui |  |  |
| `waste_pct` | numeric(5,2) | oui |  |  |

Clés étrangères : `item_id` → purchase_items(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression aucune action ; `organization_id, recipe_id` → recipes(organization_id, id), suppression en cascade ; `organization_id, sub_recipe_id` → recipes(organization_id, id), suppression aucune action ; `recipe_id` → recipes(id), suppression en cascade ; `sub_recipe_id` → recipes(id), suppression refusée.

Index : `recipe_lines_item_id_fk_idx` `btree (item_id)` ; `recipe_lines_organization_id_fk_idx` `btree (organization_id)` ; `recipe_lines_pkey` (clé primaire) `btree (id)` ; `recipe_lines_recipe_idx` `btree (recipe_id)` ; `recipe_lines_sub_idx` `btree (sub_recipe_id)`.

Contrôles : `recipe_lines_qty_ck` `CHECK ((quantity > (0)::numeric))` ; `recipe_lines_self_ck` `CHECK (((sub_recipe_id IS NULL) OR (sub_recipe_id <> recipe_id)))` ; `recipe_lines_source_ck` `CHECK (((item_id IS NULL) <> (sub_recipe_id IS NULL)))` ; `recipe_lines_waste_ck` `CHECK (((waste_pct IS NULL) OR ((waste_pct >= (0)::numeric) AND (waste_pct < (100)::numeric))))`.

<a id="t-recipe_versions"></a>

### recipe_versions

Versions d'une fiche technique (K-115) : composition (portions, rendement, lignes) applicable à partir d'une date.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `recipe_id` | uuid | non |  |  |
| `version` | integer | non |  |  |
| `effective_from` | date | oui |  |  |
| `portions` | numeric(10,2) | non |  |  |
| `yield_quantity` | numeric(19,4) | oui |  |  |
| `yield_unit` | text | oui |  |  |
| `lines` | jsonb | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, recipe_id` → recipes(organization_id, id), suppression en cascade ; `recipe_id` → recipes(id), suppression en cascade.

Index : `recipe_versions_created_by_fkx` `btree (created_by)` ; `recipe_versions_from_uq` (unique) `btree (recipe_id, effective_from)` ; `recipe_versions_no_uq` (unique) `btree (recipe_id, version)` ; `recipe_versions_org_idx` `btree (organization_id, effective_from)` ; `recipe_versions_origin_uq` (unique) `btree (recipe_id) WHERE (effective_from IS NULL)` ; `recipe_versions_pkey` (clé primaire) `btree (id)`.

Contrôles : `recipe_versions_ck` `CHECK (((version >= 1) AND (portions > (0)::numeric) AND ((version = 1) = (effective_from IS NULL))))` ; `recipe_versions_yield_unit_ck` `CHECK (((yield_unit IS NULL) OR (yield_unit = ANY (ARRAY['kg'::text, 'g'::text, 'L'::text, 'cl'::text, 'pièce'::text]))))`.

<a id="t-recipes"></a>

### recipes

Fiche technique : recette d'un plat ou d'une boisson vendue.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `course` | text | non | `'plat'::text` |  |
| `portions` | numeric(10,2) | non | `'1'::numeric` |  |
| `selling_price_ttc` | numeric(19,4) | oui |  |  |
| `vat_rate` | numeric(6,4) | non | `0.10` |  |
| `method` | text | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `yield_quantity` | numeric(19,4) | oui |  |  |
| `yield_unit` | text | oui |  |  |
| `steps` | jsonb | non | `'[]'::jsonb` |  |
| `target_margin_pct` | numeric(5,2) | oui |  |  |
| `allergens` | text[] | non | `'{}'::text[]` |  |
| `allergen_traces` | text[] | non | `'{}'::text[]` |  |
| `portion_weight_g` | integer | oui |  |  |
| `quality_tolerance_pct` | smallint | oui |  |  |
| `plating_standard` | text | oui |  |  |
| `shelf_life_days` | smallint | oui |  |  |
| `storage_note` | text | oui |  | personnel |
| `category_id` | uuid | oui |  |  |

Clés étrangères : `category_id` → recipe_categories(id), suppression mise à vide ; `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, category_id` → recipe_categories(organization_id, id), suppression mise à vide.

Index : `recipes_category_idx` `btree (category_id)` ; `recipes_created_by_fkx` `btree (created_by)` ; `recipes_org_id_uq` (unique) `btree (organization_id, id)` ; `recipes_org_name_uq` (unique) `btree (organization_id, lower(name))` ; `recipes_pkey` (clé primaire) `btree (id)`.

Contrôles : `recipes_margin_ck` `CHECK (((target_margin_pct IS NULL) OR ((target_margin_pct >= (0)::numeric) AND (target_margin_pct < (100)::numeric))))` ; `recipes_portions_ck` `CHECK ((portions > (0)::numeric))` ; `recipes_quality_ck` `CHECK ((((portion_weight_g IS NULL) OR ((portion_weight_g >= 1) AND (portion_weight_g <= 20000))) AND ((quality_tolerance_pct IS NULL) OR ((quality_tolerance_pct >= 1) AND (quality_tolerance_pct <= 50)))))` ; `recipes_shelf_life_ck` `CHECK (((shelf_life_days IS NULL) OR ((shelf_life_days >= 1) AND (shelf_life_days <= 90))))` ; `recipes_yield_ck` `CHECK ((((yield_quantity IS NULL) AND (yield_unit IS NULL)) OR ((yield_quantity > (0)::numeric) AND (yield_unit IS NOT NULL))))` ; `recipes_yield_unit_ck` `CHECK (((yield_unit IS NULL) OR (yield_unit = ANY (ARRAY['kg'::text, 'g'::text, 'L'::text, 'cl'::text, 'pièce'::text]))))`.

<a id="t-set_menus"></a>

### set_menus

Menus prédéfinis (v0.113) : formules de la carte, menus de groupe et menus d'événement (Noël, Saint-Valentin…) avec leurs dates.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `category` | text | non |  |  |
| `occasion` | text | oui |  |  |
| `description` | text | oui |  |  |
| `lines` | jsonb | non |  |  |
| `min_guests` | integer | oui |  |  |
| `max_guests` | integer | oui |  |  |
| `available_from` | date | oui |  |  |
| `available_to` | date | oui |  |  |
| `recipe_ids` | uuid[] | non | `'{}'::uuid[]` |  |
| `active` | boolean | non | `true` |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `courses` | jsonb | non | `'[]'::jsonb` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `set_menus_created_by_fkx` `btree (created_by)` ; `set_menus_est_idx` `btree (organization_id, establishment_id, category)` ; `set_menus_establishment_id_fk_idx` `btree (establishment_id)` ; `set_menus_id_org_uq` (unique) `btree (id, organization_id)` ; `set_menus_pkey` (clé primaire) `btree (id)`.

Contrôles : `set_menus_category_ck` `CHECK ((category = ANY (ARRAY['carte'::text, 'groupe'::text, 'evenement'::text])))` ; `set_menus_dates_ck` `CHECK (((available_from IS NULL) OR (available_to IS NULL) OR (available_from <= available_to)))` ; `set_menus_guests_ck` `CHECK ((((min_guests IS NULL) OR (min_guests > 0)) AND ((max_guests IS NULL) OR (max_guests > 0)) AND ((min_guests IS NULL) OR (max_guests IS NULL) OR (min_guests <= max_guests))))`.

<a id="t-stock_expiry_lots"></a>

### stock_expiry_lots

Lot reçu avec une date limite (DLC ou DDM, ex-DLUO) : saisi à la réception d'une commande ou à la main (livraison sans commande).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `item_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `expires_on` | date | non |  |  |
| `received_on` | date | non |  |  |
| `quantity` | numeric(19,4) | non |  |  |
| `lot_number` | text | oui |  |  |
| `order_line_id` | uuid | oui |  |  |
| `closed_reason` | text | oui |  | personnel |
| `closed_at` | timestamptz | oui |  |  |
| `closed_by` | uuid | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `loss_id` | uuid | oui |  |  |

Clés étrangères : `closed_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `item_id` → purchase_items(id), suppression aucune action ; `loss_id` → stock_losses(id), suppression mise à vide ; `order_line_id` → purchase_order_lines(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression en cascade ; `organization_id, loss_id` → stock_losses(organization_id, id), suppression mise à vide ; `organization_id, order_line_id` → purchase_order_lines(organization_id, id), suppression mise à vide.

Index : `stock_expiry_lots_closed_by_fkx` `btree (closed_by)` ; `stock_expiry_lots_created_by_fkx` `btree (created_by)` ; `stock_expiry_lots_id_org_uq` (unique) `btree (id, organization_id)` ; `stock_expiry_lots_item_id_fk_idx` `btree (item_id)` ; `stock_expiry_lots_item_idx` `btree (establishment_id, item_id)` ; `stock_expiry_lots_loss_id_fk_idx` `btree (loss_id)` ; `stock_expiry_lots_loss_idx` `btree (loss_id) WHERE (loss_id IS NOT NULL)` ; `stock_expiry_lots_open_idx` `btree (organization_id, establishment_id, expires_on) WHERE (closed_at IS NULL)` ; `stock_expiry_lots_order_line_id_fk_idx` `btree (order_line_id)` ; `stock_expiry_lots_organization_id_fk_idx` `btree (organization_id)` ; `stock_expiry_lots_pkey` (clé primaire) `btree (id)`.

Contrôles : `stock_expiry_lots_close_ck` `CHECK ((((closed_at IS NULL) = (closed_reason IS NULL)) AND ((closed_reason IS NULL) OR (closed_reason = ANY (ARRAY['ecoule'::text, 'perte'::text, 'retour'::text, 'erreur'::text])))))` ; `stock_expiry_lots_kind_ck` `CHECK ((kind = ANY (ARRAY['dlc'::text, 'ddm'::text])))` ; `stock_expiry_lots_qty_ck` `CHECK ((quantity > (0)::numeric))`.

Déclencheurs : `stock_expiry_lots_guard`, `stock_expiry_lots_no_truncate`.

<a id="t-stock_losses"></a>

### stock_losses

Perte déclarée (casse, péremption…) : quantité en unité de stock, valorisée au dernier prix connu.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `item_id` | uuid | non |  |  |
| `loss_date` | date | non |  |  |
| `quantity` | numeric(19,4) | non |  |  |
| `reason` | text | non |  | personnel |
| `comment` | text | oui |  | personnel |
| `unit_cost` | numeric(19,6) | oui |  |  |
| `value` | numeric(19,4) | oui |  |  |
| `created_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `credit_request_id` | uuid | oui |  |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `credit_request_id` → credit_requests(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `item_id` → purchase_items(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, credit_request_id` → credit_requests(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, item_id` → purchase_items(organization_id, id), suppression aucune action.

Index : `stock_losses_cancelled_by_fkx` `btree (cancelled_by)` ; `stock_losses_created_by_fkx` `btree (created_by)` ; `stock_losses_credit_request_id_fk_idx` `btree (credit_request_id)` ; `stock_losses_est_idx` `btree (organization_id, establishment_id, loss_date)` ; `stock_losses_establishment_id_fk_idx` `btree (establishment_id)` ; `stock_losses_id_org_uq` (unique) `btree (id, organization_id)` ; `stock_losses_item_id_fk_idx` `btree (item_id)` ; `stock_losses_pkey` (clé primaire) `btree (id)`.

Contrôles : `stock_losses_qty_ck` `CHECK ((quantity > (0)::numeric))` ; `stock_losses_reason_ck` `CHECK ((reason = ANY (ARRAY['peremption'::text, 'casse'::text, 'erreur_production'::text, 'retour_client'::text, 'repas_personnel'::text, 'offert'::text, 'vol'::text, 'retour_fournisseur'::text, 'autre'::text])))`.

Déclencheurs : `stock_losses_cancel_only`, `stock_losses_no_delete`, `stock_losses_no_truncate`.

<a id="t-stock_rotation_settings"></a>

### stock_rotation_settings

Rotation et surstock par établissement (FIN-STOCK-007).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `overstock_days` | integer | oui |  |  |
| `lookback_days` | integer | non | `28` |  |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `level_basis` | text | non | `'compte'::text` |  |
| `expiry_alert_days` | integer | non | `2` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `stock_rotation_settings_est_uq` (unique) `btree (establishment_id)` ; `stock_rotation_settings_organization_id_fk_idx` `btree (organization_id)` ; `stock_rotation_settings_pkey` (clé primaire) `btree (id)` ; `stock_rotation_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `stock_rotation_basis_ck` `CHECK ((level_basis = ANY (ARRAY['compte'::text, 'theorique'::text])))` ; `stock_rotation_expiry_ck` `CHECK (((expiry_alert_days >= 0) AND (expiry_alert_days <= 30)))` ; `stock_rotation_lookback_ck` `CHECK (((lookback_days >= 7) AND (lookback_days <= 365)))` ; `stock_rotation_overstock_ck` `CHECK (((overstock_days IS NULL) OR ((overstock_days >= 1) AND (overstock_days <= 365))))`.

<a id="t-stock_transfer_lines"></a>

### stock_transfer_lines

Ligne de transfert : quantité en unité de stock, coût unitaire de sortie (méthode de l'organisation) et valeur figés.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `transfer_id` | uuid | non |  |  |
| `item_id` | uuid | non |  |  |
| `quantity` | numeric(19,4) | non |  |  |
| `unit_cost` | numeric(19,6) | non |  |  |
| `value` | numeric(19,4) | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `item_id` → purchase_items(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression aucune action ; `organization_id, transfer_id` → stock_transfers(organization_id, id), suppression en cascade ; `transfer_id` → stock_transfers(id), suppression en cascade.

Index : `stock_transfer_lines_item_id_fk_idx` `btree (item_id)` ; `stock_transfer_lines_item_idx` `btree (organization_id, item_id)` ; `stock_transfer_lines_item_uq` (unique) `btree (transfer_id, item_id)` ; `stock_transfer_lines_pkey` (clé primaire) `btree (id)`.

Contrôles : `stock_transfer_lines_ck` `CHECK (((quantity > (0)::numeric) AND (unit_cost >= (0)::numeric)))`.

Déclencheurs : `stock_transfer_lines_immutable`, `stock_transfer_lines_no_truncate`.

<a id="t-stock_transfers"></a>

### stock_transfers

Transfert de stock entre deux établissements de la même organisation : figé, annulable avec motif (FIN-STOCK-008).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `from_establishment_id` | uuid | non |  |  |
| `to_establishment_id` | uuid | non |  |  |
| `number` | text | non |  |  |
| `transfer_date` | date | non |  |  |
| `comment` | text | oui |  | personnel |
| `total_value` | numeric(19,4) | non |  |  |
| `created_by` | uuid | non |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancelled_by` | uuid | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `cancelled_by` → users(id), suppression aucune action ; `created_by` → users(id), suppression aucune action ; `from_establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, from_establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, to_establishment_id` → establishments(organization_id, id), suppression aucune action ; `to_establishment_id` → establishments(id), suppression refusée.

Index : `stock_transfers_cancelled_by_fkx` `btree (cancelled_by)` ; `stock_transfers_created_by_fkx` `btree (created_by)` ; `stock_transfers_from_establishment_id_fk_idx` `btree (from_establishment_id)` ; `stock_transfers_from_idx` `btree (organization_id, from_establishment_id, transfer_date)` ; `stock_transfers_id_org_uq` (unique) `btree (id, organization_id)` ; `stock_transfers_number_uq` (unique) `btree (organization_id, number)` ; `stock_transfers_pkey` (clé primaire) `btree (id)` ; `stock_transfers_to_establishment_id_fk_idx` `btree (to_establishment_id)` ; `stock_transfers_to_idx` `btree (organization_id, to_establishment_id, transfer_date)`.

Contrôles : `stock_transfers_distinct_ck` `CHECK ((from_establishment_id <> to_establishment_id))`.

Déclencheurs : `stock_transfers_guard`, `stock_transfers_no_truncate`.

<a id="t-supplier_customer_refs"></a>

### supplier_customer_refs

Numéro client d'un établissement chez un fournisseur (v0.296, demande du porteur du 09/12/2026 : fournisseurs communs, mais « chaque établissement a son propre numéro client »).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `customer_ref` | text | non |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression en cascade ; `supplier_id` → suppliers(id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `supplier_customer_refs_establishment_id_supplier_id_pk` (clé primaire) `btree (establishment_id, supplier_id)` ; `supplier_customer_refs_org_idx` `btree (organization_id)` ; `supplier_customer_refs_unique_ref` (unique) `btree (supplier_id, lower(customer_ref))` ; `supplier_customer_refs_updated_by_fkx` `btree (updated_by)`.

Contrôles : `supplier_customer_refs_ref_ck` `CHECK (((length(TRIM(BOTH FROM customer_ref)) >= 1) AND (length(TRIM(BOTH FROM customer_ref)) <= 60)))`.

<a id="t-supplier_logos"></a>

### supplier_logos

Logo d'un fournisseur (v0.196), à part de sa fiche pour ne pas alourdir les listes : déposé par le restaurant (PNG, JPEG ou WebP, 300 Ko au plus).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `supplier_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `mime` | text | non |  |  |
| `data` | bytea | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression en cascade ; `supplier_id` → suppliers(id), suppression en cascade.

Index : `supplier_logos_org_idx` `btree (organization_id)` ; `supplier_logos_pkey` (clé primaire) `btree (supplier_id)`.

Contrôles : `supplier_logos_mime_ck` `CHECK ((mime = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text])))` ; `supplier_logos_size_ck` `CHECK ((octet_length(data) <= 307200))`.

<a id="t-supplier_offer_prices"></a>

### supplier_offer_prices

Historique des prix d'une offre fournisseur (K-120) : une ligne par prix ou contenu connu (création, modification à la main, mercuriale importée ; reprise de l'existant à la migration).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `offer_id` | uuid | non |  |  |
| `price_ht` | numeric(19,6) | non |  |  |
| `content_quantity` | numeric(19,4) | non |  |  |
| `content_unit` | text | non |  |  |
| `effective_date` | date | non |  |  |
| `source` | text | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `price_kind` | text | oui |  |  |
| `reason` | text | oui |  | personnel |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `offer_id` → supplier_offers(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, offer_id` → supplier_offers(organization_id, id), suppression en cascade.

Index : `supplier_offer_prices_created_by_fkx` `btree (created_by)` ; `supplier_offer_prices_offer_idx` `btree (offer_id, effective_date)` ; `supplier_offer_prices_organization_id_fk_idx` `btree (organization_id)` ; `supplier_offer_prices_pkey` (clé primaire) `btree (id)`.

Contrôles : `supplier_offer_prices_content_unit_ck` `CHECK ((content_unit = ANY (ARRAY['kg'::text, 'g'::text, 'L'::text, 'cl'::text, 'pièce'::text, 'botte'::text, 'carton'::text, 'caisse'::text, 'pack'::text, 'colis'::text, 'bouteille'::text, 'fût'::text, 'BIB'::text, 'sachet'::text, 'lot'::text, 'heure'::text, 'forfait'::text])))` ; `supplier_offer_prices_kind_ck` `CHECK (((price_kind IS NULL) OR (price_kind = ANY (ARRAY['tarif'::text, 'promotion'::text, 'negocie'::text, 'correction'::text]))))` ; `supplier_offer_prices_price_ck` `CHECK (((price_ht >= (0)::numeric) AND (content_quantity > (0)::numeric)))` ; `supplier_offer_prices_source_ck` `CHECK ((source = ANY (ARRAY['manual'::text, 'import'::text, 'migration'::text, 'demande_prix'::text])))`.

<a id="t-supplier_offers"></a>

### supplier_offers

Offre d'un fournisseur pour un produit : prix HT par unité d'offre et contenu (ex.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `item_id` | uuid | non |  |  |
| `supplier_id` | uuid | non |  |  |
| `supplier_ref` | text | oui |  |  |
| `label` | text | oui |  |  |
| `price_ht` | numeric(19,6) | non |  |  |
| `content_quantity` | numeric(19,4) | non |  |  |
| `content_unit` | text | non |  |  |
| `price_date` | date | oui |  |  |
| `source` | text | non | `'manual'::text` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `hidden_at` | timestamptz | oui |  |  |
| `pack_label` | text | oui |  |  |
| `platform_offer_id` | uuid | oui |  |  |
| `order_pack_size` | numeric(19,4) | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `item_id` → purchase_items(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression aucune action ; `platform_offer_id` → platform_catalog_offers(id), suppression mise à vide ; `supplier_id` → suppliers(id), suppression refusée ; `updated_by` → users(id), suppression aucune action.

Index : `supplier_offers_active_uq` (unique) `btree (item_id, supplier_id, lower(COALESCE(supplier_ref, ''::text))) WHERE (archived_at IS NULL)` ; `supplier_offers_created_by_fkx` `btree (created_by)` ; `supplier_offers_id_org_uq` (unique) `btree (id, organization_id)` ; `supplier_offers_item_id_fk_idx` `btree (item_id)` ; `supplier_offers_item_idx` `btree (organization_id, item_id)` ; `supplier_offers_pkey` (clé primaire) `btree (id)` ; `supplier_offers_platform_idx` `btree (platform_offer_id)` ; `supplier_offers_supplier_id_fk_idx` `btree (supplier_id)` ; `supplier_offers_supplier_idx` `btree (organization_id, supplier_id)` ; `supplier_offers_updated_by_fkx` `btree (updated_by)`.

Contrôles : `supplier_offers_order_pack_ck` `CHECK (((order_pack_size IS NULL) OR (order_pack_size > (0)::numeric)))` ; `supplier_offers_price_ck` `CHECK (((price_ht >= (0)::numeric) AND (content_quantity > (0)::numeric)))` ; `supplier_offers_source_ck` `CHECK ((source = ANY (ARRAY['manual'::text, 'import'::text, 'migration'::text, 'demande_prix'::text])))` ; `supplier_offers_unit_ck` `CHECK ((content_unit = ANY (ARRAY['kg'::text, 'g'::text, 'L'::text, 'cl'::text, 'pièce'::text, 'botte'::text, 'carton'::text, 'caisse'::text, 'pack'::text, 'colis'::text, 'bouteille'::text, 'fût'::text, 'BIB'::text, 'sachet'::text, 'lot'::text, 'heure'::text, 'forfait'::text])))`.

<a id="t-supplier_payment_notice_settings"></a>

### supplier_payment_notice_settings

Avis de paiement aux fournisseurs (v0.492, Jonas 16/12/2026) : interrupteur général du restaurant.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `enabled` | boolean | non | `false` |  |
| `enabled_at` | timestamptz | oui |  |  |
| `enabled_by` | uuid | oui |  |  |
| `baseline_establishments` | uuid[] | non | `'{}'::uuid[]` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `enabled_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade.

Index : `supplier_payment_notice_settings_enabled_by_idx` `btree (enabled_by)` ; `supplier_payment_notice_settings_pkey` (clé primaire) `btree (organization_id)`.

<a id="t-supplier_payment_notices"></a>

### supplier_payment_notices

Journal des avis de paiement : une ligne par facture payée vue par ALTAIR (jamais deux : index unique par pièce), avec l'e-mail parti ou la raison pour laquelle rien n'est parti.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `source` | text | non |  |  |
| `source_ref` | uuid | non |  |  |
| `supplier_id` | uuid | oui |  |  |
| `supplier_name` | text | oui |  |  |
| `invoice_number` | text | oui |  |  |
| `invoice_date` | date | oui |  |  |
| `amount_ttc` | numeric(19,4) | oui |  |  |
| `paid_on` | date | non |  |  |
| `paid_via` | text | non |  |  |
| `transaction_ref` | uuid | oui |  |  |
| `status` | text | non |  |  |
| `to_email` | text | oui |  | personnel |
| `email_outbox_id` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `email_outbox_id` → email_outbox(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, email_outbox_id` → email_outbox(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression mise à vide ; `supplier_id` → suppliers(id), suppression mise à vide.

Index : `supplier_payment_notices_establishment_idx` `btree (establishment_id)` ; `supplier_payment_notices_list_idx` `btree (organization_id, created_at)` ; `supplier_payment_notices_outbox_idx` `btree (email_outbox_id)` ; `supplier_payment_notices_pkey` (clé primaire) `btree (id)` ; `supplier_payment_notices_supplier_idx` `btree (supplier_id)` ; `supplier_payment_notices_tx_uq` (unique) `btree (transaction_ref) WHERE (transaction_ref IS NOT NULL)` ; `supplier_payment_notices_uq` (unique) `btree (organization_id, source, source_ref)`.

Contrôles : `supplier_payment_notices_source_ck` `CHECK ((source = ANY (ARRAY['pennylane'::text, 'altair'::text])))` ; `supplier_payment_notices_status_ck` `CHECK ((status = ANY (ARRAY['en_file'::text, 'historique'::text, 'sans_email'::text, 'fournisseur_inconnu'::text, 'desactive'::text, 'sans_boite'::text])))` ; `supplier_payment_notices_via_ck` `CHECK ((paid_via = ANY (ARRAY['pennylane'::text, 'banque'::text, 'altair'::text])))`.

<a id="t-suppliers"></a>

### suppliers

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `siret` | text | oui |  |  |
| `vat_number` | text | oui |  |  |
| `contact_name` | text | oui |  | personnel |
| `email` | text | oui |  | personnel |
| `phone` | text | oui |  | personnel |
| `address_line` | text | oui |  | personnel |
| `postal_code` | text | oui |  | personnel |
| `city` | text | oui |  | personnel |
| `payment_terms_days` | integer | oui |  |  |
| `default_category` | text | non | `'food'::text` |  |
| `notes` | text | oui |  | personnel |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `min_order_ht` | numeric(19,4) | oui |  |  |
| `order_cutoff` | text | oui |  |  |
| `lead_time_days` | integer | oui |  |  |
| `delivery_fee_mode` | text | non | `'none'::text` |  |
| `delivery_fee_fixed` | numeric(19,4) | oui |  |  |
| `delivery_fee_percent` | numeric(7,4) | oui |  |  |
| `delivery_fee_tiers` | jsonb | oui |  |  |
| `delivery_days` | int4[] | non | `'{}'::integer[]` |  |
| `order_email` | text | oui |  | personnel |
| `customer_ref` | text | oui |  |  |
| `family` | text | oui |  |  |
| `order_note` | text | oui |  | personnel |
| `platform_supplier_id` | uuid | oui |  |  |
| `deleted_at` | timestamptz | oui |  |  |
| `min_order_quantity` | numeric(19,4) | oui |  |  |
| `min_order_unit` | text | oui |  |  |
| `payment_notice_enabled` | boolean | non | `true` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `platform_supplier_id` → platform_catalog_suppliers(id), suppression mise à vide.

Index : `suppliers_created_by_fkx` `btree (created_by)` ; `suppliers_org_id_uq` (unique) `btree (organization_id, id)` ; `suppliers_org_name_uq` (unique) `btree (organization_id, lower(name))` ; `suppliers_pkey` (clé primaire) `btree (id)` ; `suppliers_platform_idx` `btree (platform_supplier_id)`.

Contrôles : `suppliers_cutoff_ck` `CHECK (((order_cutoff IS NULL) OR (order_cutoff ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `suppliers_delivery_days_ck` `CHECK ((delivery_days <@ ARRAY[1, 2, 3, 4, 5, 6, 7]))` ; `suppliers_fee_mode_ck` `CHECK ((delivery_fee_mode = ANY (ARRAY['none'::text, 'fixed'::text, 'tiers'::text, 'percent'::text])))` ; `suppliers_min_order_qty_ck` `CHECK ((((min_order_quantity IS NULL) AND (min_order_unit IS NULL)) OR ((min_order_quantity > (0)::numeric) AND (min_order_unit = ANY (ARRAY['bouteille'::text, 'L'::text])))))` ; `suppliers_siret_ck` `CHECK (((siret IS NULL) OR (siret ~ '^[0-9]{14}$'::text)))` ; `suppliers_terms_ck` `CHECK (((payment_terms_days IS NULL) OR ((payment_terms_days >= 0) AND (payment_terms_days <= 365))))`.

Déclencheurs : `suppliers_mark_delete`, `suppliers_mark_insert`, `suppliers_mark_update`, `suppliers_normalize_contacts`.

<a id="finance"></a>

## Finance et ventes

Ventes de la caisse, banque, Pennylane, budgets, bénéfice.

| Table | Rôle | Colonnes | Isolation |
|---|---|---|---|
| [bank_accounts](#t-bank_accounts) | Compte bancaire d'un établissement. | 12 | RLS par organisation |
| [bank_imports](#t-bank_imports) | Fichier de relevé importé (traçabilité : empreinte, période, nombre de lignes). | 12 | RLS par organisation |
| [bank_rules](#t-bank_rules) | Règle de classement automatique : un mot du libellé → une catégorie. | 7 | RLS par organisation |
| [bank_transactions](#t-bank_transactions) | Opération bancaire (montant signé : négatif = sortie). | 16 | RLS par organisation |
| [cash_plan_items](#t-cash_plan_items) | Flux prévus (loyer, salaires, URSSAF, TVA, emprunt…) : ponctuels, hebdomadaires ou mensuels. | 12 | RLS par organisation |
| [context_observations](#t-context_observations) | Données publiques de contexte (v0.143.0) : météo quotidienne (Météo-France, données climatologiques de base, Licence Ouverte 2.0) et fréquentation hôtelière mensuelle (INSEE, BDM). | 7 | commune |
| [context_sources](#t-context_sources) | Dernière lecture de chaque source publique (une ligne par source). | 5 | commune |
| [expense_entries](#t-expense_entries) | — | 24 | RLS par organisation |
| [fixed_assets](#t-fixed_assets) | Registre des immobilisations et contrats de crédit-bail ou de location financière (v0.162). | 22 | RLS par organisation |
| [forecast_events](#t-forecast_events) | Événements pris en compte dans les prévisions (v0.166, FIN-FORECAST-005) : salon, concert, match, travaux, ou période de vacances corrigée à la main. | 10 | RLS par organisation |
| [monthly_budgets](#t-monthly_budgets) | Budget mensuel par établissement : objectifs saisis par la direction (jamais un chiffre réalisé). | 14 | RLS par organisation |
| [nearby_events](#t-nearby_events) | Événements publics autour d'un établissement (v0.764) : « Que faire à Paris ? | 11 | commune |
| [objective_sendings](#t-objective_sendings) | Envois automatiques d'Objectif et analyses (v0.805) : point de la semaine (lundi), bilan et plan du mois (le 1er). | 10 | RLS par organisation |
| [pennylane_category_mappings](#t-pennylane_category_mappings) | Correspondance catégorie Pennylane → poste ALTAIR (v0.139, FIN-PENNY-001) par organisation. | 7 | RLS par organisation |
| [pennylane_category_spreads](#t-pennylane_category_spreads) | — | 7 | RLS par organisation |
| [pennylane_item_prices](#t-pennylane_item_prices) | Prix d'achat lus sur les lignes des factures fournisseurs Pennylane (recalculés à chaque synchronisation) : une ligne reliée à un article, quantité et prix HT ramenés à l'unité de stock. | 13 | RLS par organisation |
| [pennylane_match_decisions](#t-pennylane_match_decisions) | Décision sur une quasi-jumelle (NEW-002) : la facture Pennylane est-elle la même pièce que la facture d'achat ALTAIR (« same » : non comptée, l'achat ALTAIR fait foi) ou une pièce distincte (« distinct » : comptée) ? | 9 | RLS par organisation |
| [pennylane_records](#t-pennylane_records) | Copie en lecture seule des pièces Pennylane (lot 7, étape 2) : factures fournisseurs, factures clients, transactions. | 28 | RLS par organisation |
| [period_closes](#t-period_closes) | Clôture mensuelle par établissement (FIN-004) : le mois clos refuse toute écriture datée dedans (facture, avoir, charge, shift, absence, contrat, inventaire, import de ventes) tant qu'il n'est pas rouvert avec un motif. | 8 | RLS par organisation |
| [report_schedules](#t-report_schedules) | Rapports envoyés automatiquement par e-mail (lot 8, étape 3) : chaque lundi (semaine écoulée) ou le 1er du mois (mois écoulé). | 19 | RLS par organisation |
| [sales_entries](#t-sales_entries) | — | 28 | RLS par organisation |
| [sales_families](#t-sales_families) | Familles de reporting (niveau organisation) : regroupent catégories et produits à la lecture (FIN-SALES-003). | 7 | RLS par organisation |
| [sales_family_rules](#t-sales_family_rules) | Correspondance catégorie ou produit → famille ; clé normalisée (sans accents, casse et espaces repliés). | 8 | RLS par organisation |
| [sales_import_batches](#t-sales_import_batches) | — | 17 | RLS par organisation |
| [sales_import_profiles](#t-sales_import_profiles) | Profils d'import des fichiers de caisse (v0.136) : association colonnes du fichier → format ALTAIR v2, reconnue par la signature des en-têtes. | 11 | RLS par organisation |
| [sales_month_history](#t-sales_month_history) | Historique mensuel des ventes (v0.657.0) : totaux du mois lus dans les exports Excel « Synthèse » du back-office Cashpad (CA, tickets, couverts ; TVA par taux ; ventes par catégorie et par produit ; encaissé par moyen… | 17 | RLS par organisation |
| [sales_payments](#t-sales_payments) | Lignes de paiement d'un ticket : hors chiffre d'affaires, somme = TTC du ticket au centime. | 11 | RLS par organisation |
| [sales_product_recipe_history](#t-sales_product_recipe_history) | Historique des correspondances Ventes ↔ fiches : association telle qu'elle était jusqu'au `valid_until` inclus, avant un changement appliqué « à partir de » la date suivante. | 9 | RLS par organisation |
| [sales_product_recipes](#t-sales_product_recipes) | Correspondance produit vendu (libellé caisse normalisé) → fiche technique (FIN-STOCK-004, ADR-088). | 11 | RLS par organisation |
| [sales_server_links](#t-sales_server_links) | Serveurs de caisse reliés aux salariés (FIN-SALES-010) : association choisie par la direction pour un nom de serveur (clé normalisée) dans un établissement. | 9 | RLS par organisation |
| [sales_service_periods](#t-sales_service_periods) | Horaires de service par établissement (ex. | 9 | RLS par organisation |
| [school_holiday_periods](#t-school_holiday_periods) | Vacances scolaires publiées par l'Éducation nationale (v0.764, API data.education.gouv.fr « fr-en-calendrier-scolaire », Licence Ouverte 2.0) : relues chaque semaine pour les années absentes de la table intégrée (src/… | 7 | commune |
| [treasury_settings](#t-treasury_settings) | Réglages de trésorerie par établissement (v0.144) : régime de TVA et jour d'échéance (à confirmer avec l'expert-comptable, ALTAIR n'invente aucune date légale), seuil d'alerte du solde lu dans Pennylane. | 8 | RLS par organisation |
| [weather_days](#t-weather_days) | Météo d'un jour en un lieu (v0.446) : `prevision` (MET Norway) tant que la journée observée n'est pas publiée, puis `observe` (Météo-France, station la plus proche). | 8 | commune |
| [weather_places](#t-weather_places) | Météo du planning (v0.446) : un lieu par position d'établissement (4 décimales, partagé par les établissements voisins, aucune donnée de restaurant). | 12 | commune |

<a id="t-bank_accounts"></a>

### bank_accounts

Compte bancaire d'un établissement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `bank_name` | text | oui |  |  |
| `iban_last4` | text | oui |  |  |
| `opening_balance` | numeric(19,4) | non |  |  |
| `opening_date` | date | non |  |  |
| `alert_threshold` | numeric(19,4) | non | `'0'::numeric` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `bank_accounts_created_by_fkx` `btree (created_by)` ; `bank_accounts_establishment_id_fk_idx` `btree (establishment_id)` ; `bank_accounts_id_org_uq` (unique) `btree (id, organization_id)` ; `bank_accounts_org_idx` `btree (organization_id, establishment_id)` ; `bank_accounts_pkey` (clé primaire) `btree (id)`.

Contrôles : `bank_accounts_iban_ck` `CHECK (((iban_last4 IS NULL) OR (iban_last4 ~ '^[0-9A-Z]{4}$'::text)))`.

<a id="t-bank_imports"></a>

### bank_imports

Fichier de relevé importé (traçabilité : empreinte, période, nombre de lignes).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `account_id` | uuid | non |  |  |
| `file_name` | text | non |  |  |
| `file_sha256` | text | non |  |  |
| `format` | text | non |  |  |
| `rows_total` | integer | non |  |  |
| `rows_inserted` | integer | non |  |  |
| `period_from` | date | oui |  |  |
| `period_to` | date | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `account_id` → bank_accounts(id), suppression refusée ; `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, account_id` → bank_accounts(organization_id, id), suppression aucune action.

Index : `bank_imports_account_idx` `btree (account_id, created_at)` ; `bank_imports_created_by_fkx` `btree (created_by)` ; `bank_imports_id_org_uq` (unique) `btree (id, organization_id)` ; `bank_imports_organization_id_fk_idx` `btree (organization_id)` ; `bank_imports_pkey` (clé primaire) `btree (id)`.

<a id="t-bank_rules"></a>

### bank_rules

Règle de classement automatique : un mot du libellé → une catégorie.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `keyword` | text | non |  |  |
| `direction` | text | non | `'any'::text` |  |
| `category` | text | non |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade.

Index : `bank_rules_created_by_fkx` `btree (created_by)` ; `bank_rules_pkey` (clé primaire) `btree (id)` ; `bank_rules_uq` (unique) `btree (organization_id, lower(keyword), direction)`.

Contrôles : `bank_rules_direction_ck` `CHECK ((direction = ANY (ARRAY['in'::text, 'out'::text, 'any'::text])))`.

<a id="t-bank_transactions"></a>

### bank_transactions

Opération bancaire (montant signé : négatif = sortie).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `account_id` | uuid | non |  |  |
| `import_id` | uuid | oui |  |  |
| `booking_date` | date | non |  |  |
| `value_date` | date | oui |  |  |
| `label` | text | non |  |  |
| `amount` | numeric(19,4) | non |  |  |
| `balance_after` | numeric(19,4) | oui |  |  |
| `category` | text | oui |  |  |
| `category_source` | text | oui |  |  |
| `purchase_invoice_id` | uuid | oui |  |  |
| `note` | text | oui |  | personnel |
| `row_hash` | text | non |  | secret |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `account_id` → bank_accounts(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `import_id` → bank_imports(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, account_id` → bank_accounts(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, import_id` → bank_imports(organization_id, id), suppression aucune action ; `organization_id, purchase_invoice_id` → purchase_invoices(organization_id, id), suppression aucune action ; `purchase_invoice_id` → purchase_invoices(id), suppression refusée.

Index : `bank_transactions_establishment_id_fk_idx` `btree (establishment_id)` ; `bank_transactions_import_id_fk_idx` `btree (import_id)` ; `bank_transactions_pkey` (clé primaire) `btree (id)` ; `bank_transactions_purchase_invoice_id_fk_idx` `btree (purchase_invoice_id)` ; `bank_tx_invoice_uq` (unique) `btree (purchase_invoice_id) WHERE (purchase_invoice_id IS NOT NULL)` ; `bank_tx_period_idx` `btree (organization_id, establishment_id, booking_date)` ; `bank_tx_row_uq` (unique) `btree (account_id, row_hash)`.

Contrôles : `bank_tx_amount_ck` `CHECK ((amount <> (0)::numeric))`.

<a id="t-cash_plan_items"></a>

### cash_plan_items

Flux prévus (loyer, salaires, URSSAF, TVA, emprunt…) : ponctuels, hebdomadaires ou mensuels.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `label` | text | non |  |  |
| `category` | text | non |  |  |
| `amount` | numeric(19,4) | non |  |  |
| `start_date` | date | non |  |  |
| `recurrence` | text | non | `'once'::text` |  |
| `end_date` | date | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `cash_plan_items_created_by_fkx` `btree (created_by)` ; `cash_plan_items_establishment_id_fk_idx` `btree (establishment_id)` ; `cash_plan_items_pkey` (clé primaire) `btree (id)` ; `cash_plan_org_idx` `btree (organization_id, establishment_id)`.

Contrôles : `cash_plan_amount_ck` `CHECK ((amount <> (0)::numeric))` ; `cash_plan_end_ck` `CHECK (((end_date IS NULL) OR (end_date >= start_date)))` ; `cash_plan_recurrence_ck` `CHECK ((recurrence = ANY (ARRAY['once'::text, 'weekly'::text, 'monthly'::text, 'quarterly'::text])))`.

<a id="t-context_observations"></a>

### context_observations

Données publiques de contexte (v0.143.0) : météo quotidienne (Météo-France, données climatologiques de base, Licence Ouverte 2.0) et fréquentation hôtelière mensuelle (INSEE, BDM).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `source` | text | non |  |  |
| `series` | text | non |  |  |
| `period` | date | non |  |  |
| `value` | numeric(12,3) | oui |  |  |
| `extra` | jsonb | oui |  |  |
| `fetched_at` | timestamptz | non | `now()` |  |

Index : `context_observations_pkey` (clé primaire) `btree (id)` ; `context_observations_uq` (unique) `btree (source, series, period)`.

Contrôles : `context_observations_source_ck` `CHECK ((source = ANY (ARRAY['meteo_france'::text, 'insee'::text])))`.

<a id="t-context_sources"></a>

### context_sources

Dernière lecture de chaque source publique (une ligne par source).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `source` | text | non |  |  |
| `last_attempt_at` | timestamptz | oui |  |  |
| `last_success_at` | timestamptz | oui |  |  |
| `last_error` | text | oui |  |  |
| `rows` | integer | oui |  |  |

Index : `context_sources_pkey` (clé primaire) `btree (source)`.

<a id="t-expense_entries"></a>

### expense_entries

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `category` | text | non |  |  |
| `label` | text | non |  |  |
| `supplier` | text | oui |  |  |
| `period_start` | date | non |  |  |
| `period_end` | date | non |  |  |
| `amount_ht` | numeric(19,4) | non |  |  |
| `vat_rate` | numeric(6,4) | non |  |  |
| `vat_amount` | numeric(19,4) | non |  |  |
| `amount_ttc` | numeric(19,4) | non |  |  |
| `data_status` | data_status | non |  |  |
| `source` | text | non | `'manual'::text` |  |
| `created_by` | uuid | non |  |  |
| `deleted_at` | timestamptz | oui |  |  |
| `deleted_by` | uuid | oui |  |  |
| `deletion_reason` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |
| `recurrence` | text | non | `'none'::text` |  |
| `recurrence_until` | date | oui |  |  |
| `double_count_decision` | text | oui |  |  |
| `double_count_decided_by` | uuid | oui |  |  |
| `double_count_decided_at` | timestamptz | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `deleted_by` → users(id), suppression aucune action ; `double_count_decided_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `expense_entries_created_by_fkx` `btree (created_by)` ; `expense_entries_deleted_by_fkx` `btree (deleted_by)` ; `expense_entries_double_count_decided_by_fkx` `btree (double_count_decided_by)` ; `expense_entries_establishment_id_fk_idx` `btree (establishment_id)` ; `expense_entries_pkey` (clé primaire) `btree (id)` ; `expenses_period_idx` `btree (organization_id, establishment_id, period_start, period_end)`.

Contrôles : `expense_double_count_ck` `CHECK (((double_count_decision IS NULL) OR (double_count_decision = ANY (ARRAY['keep'::text, 'exclude'::text]))))` ; `expenses_period_ck` `CHECK ((period_start <= period_end))` ; `expenses_recurrence_ck` `CHECK ((recurrence = ANY (ARRAY['none'::text, 'monthly'::text, 'quarterly'::text, 'yearly'::text])))` ; `expenses_recurrence_until_ck` `CHECK (((recurrence_until IS NULL) OR ((recurrence <> 'none'::text) AND (recurrence_until >= period_start))))` ; `expenses_ttc_consistency_ck` `CHECK ((amount_ttc = (amount_ht + vat_amount)))`.

Déclencheurs : `expense_amounts_immutable`, `expense_entries_no_truncate`.

<a id="t-fixed_assets"></a>

### fixed_assets

Registre des immobilisations et contrats de crédit-bail ou de location financière (v0.162).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `label` | text | non |  |  |
| `category` | text | non |  |  |
| `financing` | text | non |  |  |
| `acquired_on` | date | non |  |  |
| `amount_ht` | numeric(19,4) | oui |  |  |
| `useful_life_months` | integer | oui |  |  |
| `supplier_id` | uuid | oui |  |  |
| `purchase_invoice_id` | uuid | oui |  |  |
| `pennylane_record_id` | uuid | oui |  |  |
| `document_id` | uuid | oui |  |  |
| `lease_monthly_ht` | numeric(19,4) | oui |  |  |
| `lease_end_on` | date | oui |  |  |
| `lease_residual_ht` | numeric(19,4) | oui |  |  |
| `disposed_on` | date | oui |  |  |
| `disposal_reason` | text | oui |  | personnel |
| `notes` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `document_id` → business_documents(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, document_id` → business_documents(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, pennylane_record_id` → pennylane_records(organization_id, id), suppression mise à vide ; `organization_id, purchase_invoice_id` → purchase_invoices(organization_id, id), suppression mise à vide ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression mise à vide ; `pennylane_record_id` → pennylane_records(id), suppression mise à vide ; `purchase_invoice_id` → purchase_invoices(id), suppression mise à vide ; `supplier_id` → suppliers(id), suppression mise à vide.

Index : `fixed_assets_created_by_fkx` `btree (created_by)` ; `fixed_assets_document_id_fk_idx` `btree (document_id)` ; `fixed_assets_est_idx` `btree (organization_id, establishment_id)` ; `fixed_assets_establishment_id_fk_idx` `btree (establishment_id)` ; `fixed_assets_invoice_uq` (unique) `btree (purchase_invoice_id) WHERE (purchase_invoice_id IS NOT NULL)` ; `fixed_assets_pennylane_record_id_fk_idx` `btree (pennylane_record_id)` ; `fixed_assets_pennylane_uq` (unique) `btree (pennylane_record_id) WHERE (pennylane_record_id IS NOT NULL)` ; `fixed_assets_pkey` (clé primaire) `btree (id)` ; `fixed_assets_purchase_invoice_id_fk_idx` `btree (purchase_invoice_id)` ; `fixed_assets_supplier_id_fk_idx` `btree (supplier_id)`.

Contrôles : `fixed_assets_amounts_ck` `CHECK ((((amount_ht IS NULL) OR (amount_ht >= (0)::numeric)) AND ((lease_residual_ht IS NULL) OR (lease_residual_ht >= (0)::numeric))))` ; `fixed_assets_category_ck` `CHECK ((category = ANY (ARRAY['materiel_cuisine'::text, 'mobilier'::text, 'informatique'::text, 'agencement'::text, 'vehicule'::text, 'autre'::text])))` ; `fixed_assets_disposal_ck` `CHECK (((disposed_on IS NULL) OR ((disposed_on >= acquired_on) AND (disposal_reason IS NOT NULL))))` ; `fixed_assets_financing_ck` `CHECK ((financing = ANY (ARRAY['achat'::text, 'credit_bail'::text, 'location_financiere'::text])))` ; `fixed_assets_lease_ck` `CHECK (((financing = 'achat'::text) OR ((lease_monthly_ht IS NOT NULL) AND (lease_monthly_ht > (0)::numeric) AND (lease_end_on IS NOT NULL) AND (lease_end_on > acquired_on))))` ; `fixed_assets_life_ck` `CHECK (((useful_life_months IS NULL) OR ((useful_life_months >= 1) AND (useful_life_months <= 600))))` ; `fixed_assets_purchase_ck` `CHECK (((financing <> 'achat'::text) OR ((amount_ht IS NOT NULL) AND (amount_ht > (0)::numeric) AND (useful_life_months IS NOT NULL))))`.

<a id="t-forecast_events"></a>

### forecast_events

Événements pris en compte dans les prévisions (v0.166, FIN-FORECAST-005) : salon, concert, match, travaux, ou période de vacances corrigée à la main.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `label` | text | non |  |  |
| `from_day` | date | non |  |  |
| `to_day` | date | non |  |  |
| `impact_pct` | numeric(6,2) | oui |  |  |
| `note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `forecast_events_created_by_fkx` `btree (created_by)` ; `forecast_events_establishment_id_fk_idx` `btree (establishment_id)` ; `forecast_events_org_idx` `btree (organization_id, from_day)` ; `forecast_events_pkey` (clé primaire) `btree (id)`.

Contrôles : `forecast_events_impact_ck` `CHECK (((impact_pct IS NULL) OR ((impact_pct >= ('-100'::integer)::numeric) AND (impact_pct <= (500)::numeric))))` ; `forecast_events_range_ck` `CHECK (((to_day >= from_day) AND ((to_day - from_day) <= 92)))`.

<a id="t-monthly_budgets"></a>

### monthly_budgets

Budget mensuel par établissement : objectifs saisis par la direction (jamais un chiffre réalisé).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `month` | date | non |  |  |
| `revenue_ht` | numeric(19,4) | oui |  |  |
| `covers` | integer | oui |  |  |
| `charges_ht` | numeric(19,4) | oui |  |  |
| `food_cost_pct` | numeric(5,2) | oui |  |  |
| `beverage_cost_pct` | numeric(5,2) | oui |  |  |
| `labor_cost_pct` | numeric(5,2) | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `revenue_ttc` | numeric(19,4) | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `monthly_budgets_est_month_uq` (unique) `btree (establishment_id, month)` ; `monthly_budgets_org_idx` `btree (organization_id, month)` ; `monthly_budgets_pkey` (clé primaire) `btree (id)` ; `monthly_budgets_updated_by_fkx` `btree (updated_by)`.

Contrôles : `monthly_budgets_month_ck` `CHECK ((EXTRACT(day FROM month) = (1)::numeric))` ; `monthly_budgets_values_ck` `CHECK ((((revenue_ht IS NULL) OR (revenue_ht >= (0)::numeric)) AND ((revenue_ttc IS NULL) OR (revenue_ttc >= (0)::numeric)) AND ((charges_ht IS NULL) OR (charges_ht >= (0)::numeric)) AND ((covers IS NULL) OR (covers >= 0)) AND ((food_cost_pct IS NULL) OR ((food_cost_pct >= (0)::numeric) AND (food_cost_pct <= (100)::numeric))) AND ((beverage_cost_pct IS NULL) OR ((beverage_cost_pct >= (0)::numeric) AND (beverage_cost_pct <= (100)::numeric))) AND ((labor_cost_pct IS NULL) OR ((labor_cost_pct >= (0)::numeric) AND (labor_cost_pct <= (100)::numeric)))))`.

<a id="t-nearby_events"></a>

### nearby_events

Événements publics autour d'un établissement (v0.764) : « Que faire à Paris ?

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `place` | text | non |  |  |
| `event_id` | text | non |  |  |
| `title` | text | non |  |  |
| `starts_at` | timestamptz | non |  |  |
| `ends_at` | timestamptz | non |  |  |
| `venue` | text | oui |  |  |
| `distance_m` | integer | non |  |  |
| `url` | text | oui |  |  |
| `tags` | text | oui |  |  |
| `price_type` | text | oui |  |  |
| `fetched_at` | timestamptz | non | `now()` |  |

Clés étrangères : `place` → weather_places(place), suppression en cascade.

Index : `nearby_events_place_event_id_pk` (clé primaire) `btree (place, event_id)` ; `nearby_events_place_start_idx` `btree (place, starts_at)`.

<a id="t-objective_sendings"></a>

### objective_sendings

Envois automatiques d'Objectif et analyses (v0.805) : point de la semaine (lundi), bilan et plan du mois (le 1er).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `week_on` | boolean | non | `false` |  |
| `review_on` | boolean | non | `false` |  |
| `plan_on` | boolean | non | `false` |  |
| `recipients` | uuid[] | non | `'{}'::uuid[]` | personnel |
| `last_week` | date | oui |  |  |
| `last_month` | date | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `objective_sendings_organization_fkx` `btree (organization_id)` ; `objective_sendings_pkey` (clé primaire) `btree (establishment_id)` ; `objective_sendings_updated_by_fkx` `btree (updated_by)`.

<a id="t-pennylane_category_mappings"></a>

### pennylane_category_mappings

Correspondance catégorie Pennylane → poste ALTAIR (v0.139, FIN-PENNY-001) par organisation.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `category_key` | text | non |  |  |
| `label` | text | non |  |  |
| `target` | text | oui |  |  |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `pennylane_category_mappings_pkey` (clé primaire) `btree (id)` ; `pennylane_category_mappings_updated_by_fkx` `btree (updated_by)` ; `pennylane_category_mappings_uq` (unique) `btree (organization_id, category_key)`.

<a id="t-pennylane_category_spreads"></a>

### pennylane_category_spreads

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `category_key` | text | non |  |  |
| `label` | text | non |  |  |
| `months` | smallint | non |  |  |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `pennylane_category_spreads_pkey` (clé primaire) `btree (id)` ; `pennylane_category_spreads_updated_by_fkx` `btree (updated_by)` ; `pennylane_category_spreads_uq` (unique) `btree (organization_id, category_key)`.

Contrôles : `pennylane_category_spreads_months_ck` `CHECK ((months = ANY (ARRAY[1, 3, 6, 12])))`.

<a id="t-pennylane_item_prices"></a>

### pennylane_item_prices

Prix d'achat lus sur les lignes des factures fournisseurs Pennylane (recalculés à chaque synchronisation) : une ligne reliée à un article, quantité et prix HT ramenés à l'unité de stock.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `record_id` | uuid | non |  |  |
| `line_index` | integer | non |  |  |
| `item_id` | uuid | non |  |  |
| `invoice_date` | date | non |  |  |
| `supplier_name` | text | oui |  |  |
| `label` | text | non |  |  |
| `quantity` | numeric(19,4) | non |  |  |
| `unit_price_ht` | numeric(19,6) | non |  |  |
| `method` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `item_id` → purchase_items(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression en cascade ; `organization_id, record_id` → pennylane_records(organization_id, id), suppression en cascade ; `record_id` → pennylane_records(id), suppression en cascade.

Index : `pennylane_item_prices_establishment_id_fk_idx` `btree (establishment_id)` ; `pennylane_item_prices_item_id_fk_idx` `btree (item_id)` ; `pennylane_item_prices_item_idx` `btree (organization_id, item_id, invoice_date)` ; `pennylane_item_prices_line_uq` (unique) `btree (record_id, line_index)` ; `pennylane_item_prices_pkey` (clé primaire) `btree (id)`.

Contrôles : `pennylane_item_prices_method_ck` `CHECK ((method = ANY (ARRAY['confirme'::text, 'reference'::text, 'libelle'::text])))` ; `pennylane_item_prices_values_ck` `CHECK (((quantity > (0)::numeric) AND (unit_price_ht >= (0)::numeric)))`.

<a id="t-pennylane_match_decisions"></a>

### pennylane_match_decisions

Décision sur une quasi-jumelle (NEW-002) : la facture Pennylane est-elle la même pièce que la facture d'achat ALTAIR (« same » : non comptée, l'achat ALTAIR fait foi) ou une pièce distincte (« distinct » : comptée) ?

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `pennylane_record_id` | uuid | non |  |  |
| `purchase_invoice_id` | uuid | non |  |  |
| `decision` | text | non |  |  |
| `covered_invoice_ids` | jsonb | oui |  |  |
| `decided_by` | uuid | non |  |  |
| `decided_at` | timestamptz | non | `now()` |  |

Clés étrangères : `decided_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, pennylane_record_id` → pennylane_records(organization_id, id), suppression en cascade ; `organization_id, purchase_invoice_id` → purchase_invoices(organization_id, id), suppression en cascade ; `pennylane_record_id` → pennylane_records(id), suppression en cascade ; `purchase_invoice_id` → purchase_invoices(id), suppression en cascade.

Index : `pennylane_match_decisions_decided_by_fkx` `btree (decided_by)` ; `pennylane_match_decisions_establishment_id_fk_idx` `btree (establishment_id)` ; `pennylane_match_decisions_pennylane_record_id_fk_idx` `btree (pennylane_record_id)` ; `pennylane_match_decisions_pkey` (clé primaire) `btree (id)` ; `pennylane_match_decisions_purchase_invoice_id_fk_idx` `btree (purchase_invoice_id)` ; `pennylane_match_decisions_uq` (unique) `btree (organization_id, pennylane_record_id)`.

Contrôles : `pennylane_match_decisions_ck` `CHECK ((decision = ANY (ARRAY['same'::text, 'distinct'::text])))`.

<a id="t-pennylane_records"></a>

### pennylane_records

Copie en lecture seule des pièces Pennylane (lot 7, étape 2) : factures fournisseurs, factures clients, transactions.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `external_id` | text | non |  |  |
| `number` | text | oui |  |  |
| `label` | text | oui |  |  |
| `third_party` | text | oui |  |  |
| `date` | date | oui |  |  |
| `due_date` | date | oui |  |  |
| `amount` | numeric(19,4) | oui |  |  |
| `remaining` | numeric(19,4) | oui |  |  |
| `payment_status` | text | non | `'unknown'::text` |  |
| `currency` | text | oui |  |  |
| `raw` | jsonb | non | `'{}'::jsonb` |  |
| `synced_at` | timestamptz | non | `now()` |  |
| `lines` | jsonb | oui |  |  |
| `categories` | jsonb | oui |  |  |
| `tax` | numeric(19,4) | oui |  |  |
| `bank_account_ref` | text | oui |  |  |
| `file_lines` | jsonb | oui |  |  |
| `file_source` | text | oui |  |  |
| `file_read_at` | timestamptz | oui |  |  |
| `delivery_fee_ht` | numeric(19,4) | oui |  |  |
| `pay_decision` | text | oui |  |  |
| `pay_decision_reason` | text | oui |  | personnel |
| `pay_decision_by` | uuid | oui |  |  |
| `pay_decision_at` | timestamptz | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `pay_decision_by` → users(id), suppression mise à vide.

Index : `pennylane_records_date_idx` `btree (organization_id, establishment_id, kind, date)` ; `pennylane_records_id_org_uq` (unique) `btree (id, organization_id)` ; `pennylane_records_pay_decision_by_fkx` `btree (pay_decision_by)` ; `pennylane_records_pkey` (clé primaire) `btree (id)` ; `pennylane_records_uq` (unique) `btree (establishment_id, kind, external_id)`.

Contrôles : `pennylane_records_kind_ck` `CHECK ((kind = ANY (ARRAY['supplier_invoice'::text, 'customer_invoice'::text, 'transaction'::text, 'bank_account'::text])))` ; `pennylane_records_pay_decision_ck` `CHECK (((pay_decision IS NULL) OR (pay_decision = ANY (ARRAY['pay'::text, 'hold'::text]))))` ; `pennylane_records_payment_status_ck` `CHECK ((payment_status = ANY (ARRAY['paid'::text, 'unpaid'::text, 'partial'::text, 'unknown'::text])))`.

<a id="t-period_closes"></a>

### period_closes

Clôture mensuelle par établissement (FIN-004) : le mois clos refuse toute écriture datée dedans (facture, avoir, charge, shift, absence, contrat, inventaire, import de ventes) tant qu'il n'est pas rouvert avec un motif.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `month` | text | non |  |  |
| `snapshot` | jsonb | non |  |  |
| `note` | text | oui |  | personnel |
| `closed_by` | uuid | oui |  |  |
| `closed_at` | timestamptz | non | `now()` |  |

Clés étrangères : `closed_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `period_closes_closed_by_fkx` `btree (closed_by)` ; `period_closes_establishment_id_fk_idx` `btree (establishment_id)` ; `period_closes_pkey` (clé primaire) `btree (id)` ; `period_closes_uq` (unique) `btree (organization_id, establishment_id, month)`.

Contrôles : `period_closes_month_ck` `CHECK ((month ~ '^[0-9]{4}-(0[1-9]\|1[0-2])$'::text))`.

<a id="t-report_schedules"></a>

### report_schedules

Rapports envoyés automatiquement par e-mail (lot 8, étape 3) : chaque lundi (semaine écoulée) ou le 1er du mois (mois écoulé).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `frequency` | text | non |  |  |
| `recipients` | jsonb | non | `'[]'::jsonb` | personnel |
| `last_period_from` | date | oui |  |  |
| `last_sent_at` | timestamptz | oui |  |  |
| `active` | boolean | non | `true` |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `name` | text | non | `'Rapport de gestion'::text` | personnel |
| `send_time` | text | non | `'07:00'::text` |  |
| `weekdays` | jsonb | oui |  |  |
| `attach_pdf` | boolean | non | `true` |  |
| `notify_in_app` | boolean | non | `true` |  |
| `kind` | text | non | `'gestion'::text` |  |
| `indicators` | jsonb | oui |  |  |
| `audience` | text | oui |  |  |
| `send_condition` | jsonb | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `report_schedules_created_by_fkx` `btree (created_by)` ; `report_schedules_establishment_id_fk_idx` `btree (establishment_id)` ; `report_schedules_org_idx` `btree (organization_id)` ; `report_schedules_pkey` (clé primaire) `btree (id)`.

Contrôles : `report_schedules_audience_ck` `CHECK (((audience IS NULL) OR (audience = ANY (ARRAY['proprietaire'::text, 'direction'::text, 'comptable'::text, 'equipe'::text, 'cuisine'::text]))))` ; `report_schedules_closing_ck` `CHECK (((kind <> 'fermeture'::text) OR ((frequency = 'daily'::text) AND (establishment_id IS NOT NULL))))` ; `report_schedules_days_ck` `CHECK (((frequency <> 'daily'::text) OR CASE     WHEN (jsonb_typeof(weekdays) = 'array'::text) THEN (jsonb_array_length(weekdays) >= 1)     ELSE false END))` ; `report_schedules_freq_ck` `CHECK ((frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text])))` ; `report_schedules_kind_ck` `CHECK ((kind = ANY (ARRAY['gestion'::text, 'fermeture'::text, 'groupe'::text])))` ; `report_schedules_time_ck` `CHECK ((send_time ~ '^(0[5-9]\|1[0-9]\|2[0-2]):(00\|15\|30\|45)$'::text))`.

<a id="t-sales_entries"></a>

### sales_entries

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `batch_id` | uuid | non |  |  |
| `business_date` | date | non |  |  |
| `ticket_ref` | text | non |  |  |
| `category` | text | oui |  |  |
| `amount_ht` | numeric(19,4) | non |  |  |
| `vat_rate` | numeric(6,4) | non |  |  |
| `vat_amount` | numeric(19,4) | non |  |  |
| `amount_ttc` | numeric(19,4) | non |  |  |
| `covers` | integer | oui |  |  |
| `payment_method` | text | oui |  |  |
| `data_status` | data_status | non | `'real_unvalidated'::data_status` |  |
| `row_hash` | text | non |  | secret |
| `created_at` | timestamptz | non | `now()` |  |
| `format_version` | smallint | non | `1` |  |
| `line_ref` | text | oui |  |  |
| `sold_time` | time without time zone | oui |  |  |
| `service` | text | oui |  |  |
| `product` | text | oui |  |  |
| `quantity` | numeric(12,3) | oui |  |  |
| `server_name` | text | oui |  | personnel |
| `table_label` | text | oui |  |  |
| `channel` | text | oui |  |  |
| `discount_ttc` | numeric(19,4) | oui |  |  |
| `comp_ttc` | numeric(19,4) | oui |  |  |
| `product_code` | text | oui |  |  |

Clés étrangères : `batch_id` → sales_import_batches(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, batch_id` → sales_import_batches(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `sales_entries_batch_id_fk_idx` `btree (batch_id)` ; `sales_entries_pkey` (clé primaire) `btree (id)` ; `sales_entries_row_uq` (unique) `btree (establishment_id, row_hash)` ; `sales_entries_ticket_idx` `btree (establishment_id, business_date, ticket_ref)` ; `sales_entries_totals_idx` `btree (organization_id, establishment_id, business_date) INCLUDE (amount_ht, amount_ttc, covers, data_status, batch_id, channel, payment_method, id)`.

Contrôles : `sales_channel_ck` `CHECK (((channel IS NULL) OR (channel = ANY (ARRAY['sur_place'::text, 'emporter'::text, 'livraison'::text, 'click_collect'::text, 'autre'::text]))))` ; `sales_comp_ck` `CHECK (((comp_ttc IS NULL) OR (comp_ttc >= (0)::numeric)))` ; `sales_discount_ck` `CHECK (((discount_ttc IS NULL) OR (discount_ttc >= (0)::numeric)))` ; `sales_format_version_ck` `CHECK ((format_version = ANY (ARRAY[1, 2])))` ; `sales_quantity_ck` `CHECK (((quantity IS NULL) OR (quantity <> (0)::numeric)))` ; `sales_ttc_consistency_ck` `CHECK ((amount_ttc = (amount_ht + vat_amount)))`.

Déclencheurs : `sales_entries_immutable`, `sales_entries_mark_delete`, `sales_entries_mark_insert`, `sales_entries_mark_update`, `sales_entries_no_truncate`.

<a id="t-sales_families"></a>

### sales_families

Familles de reporting (niveau organisation) : regroupent catégories et produits à la lecture (FIN-SALES-003).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `sort_order` | integer | non | `0` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade.

Index : `sales_families_created_by_fkx` `btree (created_by)` ; `sales_families_id_org_uq` (unique) `btree (id, organization_id)` ; `sales_families_name_uq` (unique) `btree (organization_id, lower(name))` ; `sales_families_pkey` (clé primaire) `btree (id)`.

<a id="t-sales_family_rules"></a>

### sales_family_rules

Correspondance catégorie ou produit → famille ; clé normalisée (sans accents, casse et espaces repliés).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `family_id` | uuid | non |  |  |
| `match_kind` | text | non |  |  |
| `match_key` | text | non |  |  |
| `match_label` | text | non |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `family_id` → sales_families(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, family_id` → sales_families(organization_id, id), suppression en cascade.

Index : `sales_family_rules_created_by_fkx` `btree (created_by)` ; `sales_family_rules_family_id_fk_idx` `btree (family_id)` ; `sales_family_rules_pkey` (clé primaire) `btree (id)` ; `sales_family_rules_uq` (unique) `btree (organization_id, match_kind, match_key)`.

Contrôles : `sales_family_rules_kind_ck` `CHECK ((match_kind = ANY (ARRAY['category'::text, 'product'::text])))`.

<a id="t-sales_import_batches"></a>

### sales_import_batches

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `source` | text | non |  |  |
| `file_name` | text | non |  |  |
| `file_sha256` | text | non |  |  |
| `row_count` | integer | non |  |  |
| `total_ht` | numeric(19,4) | non |  |  |
| `total_ttc` | numeric(19,4) | non |  |  |
| `period_from` | date | non |  |  |
| `period_to` | date | non |  |  |
| `status` | import_status | non |  |  |
| `imported_by` | uuid | non |  |  |
| `reverted_at` | timestamptz | oui |  |  |
| `reverted_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `payment_count` | integer | non | `0` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `imported_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `reverted_by` → users(id), suppression aucune action.

Index : `sales_batches_file_uq` (unique) `btree (establishment_id, file_sha256)` ; `sales_import_batches_id_org_uq` (unique) `btree (id, organization_id)` ; `sales_import_batches_imported_by_fkx` `btree (imported_by)` ; `sales_import_batches_organization_id_fk_idx` `btree (organization_id)` ; `sales_import_batches_pkey` (clé primaire) `btree (id)` ; `sales_import_batches_reverted_by_fkx` `btree (reverted_by)`.

<a id="t-sales_import_profiles"></a>

### sales_import_profiles

Profils d'import des fichiers de caisse (v0.136) : association colonnes du fichier → format ALTAIR v2, reconnue par la signature des en-têtes.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `name` | text | non |  | personnel |
| `header_signature` | text | non |  | personnel |
| `headers` | jsonb | non |  |  |
| `mapping` | jsonb | non |  |  |
| `use_count` | integer | non | `0` |  |
| `last_used_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade.

Index : `sales_import_profiles_created_by_fkx` `btree (created_by)` ; `sales_import_profiles_pkey` (clé primaire) `btree (id)` ; `sales_import_profiles_sig_uq` (unique) `btree (organization_id, header_signature)`.

Contrôles : `sales_import_profiles_name_ck` `CHECK (((length(name) >= 1) AND (length(name) <= 80)))`.

<a id="t-sales_month_history"></a>

### sales_month_history

Historique mensuel des ventes (v0.657.0) : totaux du mois lus dans les exports Excel « Synthèse » du back-office Cashpad (CA, tickets, couverts ; TVA par taux ; ventes par catégorie et par produit ; encaissé par moyen…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `month` | date | non |  |  |
| `kind` | text | non |  |  |
| `category` | text | non | `''::text` |  |
| `label` | text | non | `''::text` |  |
| `quantity` | numeric(19,4) | oui |  |  |
| `amount_ht` | numeric(19,4) | oui |  |  |
| `vat` | numeric(19,4) | oui |  |  |
| `amount_ttc` | numeric(19,4) | oui |  |  |
| `tickets` | integer | oui |  |  |
| `covers` | integer | oui |  |  |
| `source` | text | non | `'cashpad_synthese'::text` |  |
| `file_name` | text | non |  |  |
| `imported_by` | uuid | oui |  |  |
| `imported_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `imported_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `sales_month_history_imported_by_idx` `btree (imported_by)` ; `sales_month_history_org_idx` `btree (organization_id, month)` ; `sales_month_history_pkey` (clé primaire) `btree (id)` ; `sales_month_history_uq` (unique) `btree (establishment_id, month, kind, category, label)`.

Contrôles : `sales_month_history_kind_ck` `CHECK ((kind = ANY (ARRAY['total'::text, 'vat'::text, 'category'::text, 'product'::text, 'payment'::text])))` ; `sales_month_history_month_ck` `CHECK ((EXTRACT(day FROM month) = (1)::numeric))`.

<a id="t-sales_payments"></a>

### sales_payments

Lignes de paiement d'un ticket : hors chiffre d'affaires, somme = TTC du ticket au centime.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `batch_id` | uuid | non |  |  |
| `business_date` | date | non |  |  |
| `ticket_ref` | text | non |  |  |
| `method` | text | non |  |  |
| `amount_ttc` | numeric(19,4) | non |  |  |
| `row_hash` | text | non |  | secret |
| `data_status` | data_status | non | `'real_unvalidated'::data_status` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `batch_id` → sales_import_batches(id), suppression refusée ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, batch_id` → sales_import_batches(organization_id, id), suppression aucune action ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `sales_payments_batch_id_fk_idx` `btree (batch_id)` ; `sales_payments_period_idx` `btree (organization_id, establishment_id, business_date)` ; `sales_payments_pkey` (clé primaire) `btree (id)` ; `sales_payments_row_uq` (unique) `btree (establishment_id, row_hash)`.

Déclencheurs : `sales_payments_immutable`, `sales_payments_no_truncate`.

<a id="t-sales_product_recipe_history"></a>

### sales_product_recipe_history

Historique des correspondances Ventes ↔ fiches : association telle qu'elle était jusqu'au `valid_until` inclus, avant un changement appliqué « à partir de » la date suivante.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `match_key` | text | non |  |  |
| `match_label` | text | non |  |  |
| `recipe_id` | uuid | oui |  |  |
| `portions_per_sale` | numeric(10,4) | oui |  |  |
| `valid_until` | date | non |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, recipe_id` → recipes(organization_id, id), suppression aucune action ; `recipe_id` → recipes(id), suppression refusée.

Index : `sales_product_recipe_history_created_by_fkx` `btree (created_by)` ; `sales_product_recipe_history_pkey` (clé primaire) `btree (id)` ; `sales_product_recipe_history_recipe_id_fk_idx` `btree (recipe_id)` ; `sales_product_recipe_history_uq` (unique) `btree (organization_id, match_key, valid_until)`.

<a id="t-sales_product_recipes"></a>

### sales_product_recipes

Correspondance produit vendu (libellé caisse normalisé) → fiche technique (FIN-STOCK-004, ADR-088).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `match_key` | text | non |  |  |
| `match_label` | text | non |  |  |
| `recipe_id` | uuid | oui |  |  |
| `portions_per_sale` | numeric(10,4) | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `match_code` | text | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, recipe_id` → recipes(organization_id, id), suppression aucune action ; `recipe_id` → recipes(id), suppression refusée ; `updated_by` → users(id), suppression aucune action.

Index : `sales_product_recipes_code_uq` (unique) `btree (organization_id, match_code) WHERE (match_code IS NOT NULL)` ; `sales_product_recipes_created_by_fkx` `btree (created_by)` ; `sales_product_recipes_key_uq` (unique) `btree (organization_id, match_key)` ; `sales_product_recipes_pkey` (clé primaire) `btree (id)` ; `sales_product_recipes_recipe_idx` `btree (recipe_id)` ; `sales_product_recipes_updated_by_fkx` `btree (updated_by)`.

Contrôles : `sales_product_recipes_ck` `CHECK ((((recipe_id IS NULL) AND (portions_per_sale IS NULL)) OR ((recipe_id IS NOT NULL) AND (portions_per_sale > (0)::numeric))))`.

<a id="t-sales_server_links"></a>

### sales_server_links

Serveurs de caisse reliés aux salariés (FIN-SALES-010) : association choisie par la direction pour un nom de serveur (clé normalisée) dans un établissement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `server_key` | text | non |  |  |
| `server_label` | text | non |  | personnel |
| `employee_id` | uuid | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `employee_id` → employees(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, employee_id` → employees(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `sales_server_links_created_by_fkx` `btree (created_by)` ; `sales_server_links_employee_id_fk_idx` `btree (employee_id)` ; `sales_server_links_org_idx` `btree (organization_id)` ; `sales_server_links_pkey` (clé primaire) `btree (id)` ; `sales_server_links_uq` (unique) `btree (establishment_id, server_key)`.

Contrôles : `sales_server_links_key_ck` `CHECK (((length(server_key) >= 1) AND (length(server_key) <= 120)))`.

<a id="t-sales_service_periods"></a>

### sales_service_periods

Horaires de service par établissement (ex.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  | personnel |
| `start_time` | text | non |  |  |
| `end_time` | text | non |  |  |
| `sort_order` | integer | non | `0` |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `sales_service_periods_created_by_fkx` `btree (created_by)` ; `sales_service_periods_name_uq` (unique) `btree (establishment_id, lower(name))` ; `sales_service_periods_organization_id_fk_idx` `btree (organization_id)` ; `sales_service_periods_pkey` (clé primaire) `btree (id)`.

Contrôles : `sales_service_periods_time_ck` `CHECK (((start_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (end_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (start_time <> end_time)))`.

<a id="t-school_holiday_periods"></a>

### school_holiday_periods

Vacances scolaires publiées par l'Éducation nationale (v0.764, API data.education.gouv.fr « fr-en-calendrier-scolaire », Licence Ouverte 2.0) : relues chaque semaine pour les années absentes de la table intégrée (src/…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `zone` | text | non |  |  |
| `label` | text | non |  |  |
| `from_day` | date | non |  |  |
| `to_day` | date | non |  |  |
| `school_year` | text | non |  |  |
| `end_estimated` | boolean | non | `false` |  |
| `fetched_at` | timestamptz | non | `now()` |  |

Index : `school_holiday_periods_zone_label_from_day_pk` (clé primaire) `btree (zone, label, from_day)`.

Contrôles : `school_holiday_periods_dates_ck` `CHECK ((to_day >= from_day))` ; `school_holiday_periods_zone_ck` `CHECK ((zone = ANY (ARRAY['A'::text, 'B'::text, 'C'::text])))`.

<a id="t-treasury_settings"></a>

### treasury_settings

Réglages de trésorerie par établissement (v0.144) : régime de TVA et jour d'échéance (à confirmer avec l'expert-comptable, ALTAIR n'invente aucune date légale), seuil d'alerte du solde lu dans Pennylane.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `vat_regime` | text | oui |  |  |
| `vat_due_day` | smallint | oui |  |  |
| `alert_threshold` | numeric(19,4) | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `treasury_settings_est_uq` (unique) `btree (establishment_id)` ; `treasury_settings_organization_id_fk_idx` `btree (organization_id)` ; `treasury_settings_pkey` (clé primaire) `btree (id)` ; `treasury_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `treasury_settings_vat_ck` `CHECK ((((vat_regime IS NULL) OR (vat_regime = ANY (ARRAY['monthly'::text, 'quarterly'::text]))) AND ((vat_due_day IS NULL) OR ((vat_due_day >= 1) AND (vat_due_day <= 31)))))`.

<a id="t-weather_days"></a>

### weather_days

Météo d'un jour en un lieu (v0.446) : `prevision` (MET Norway) tant que la journée observée n'est pas publiée, puis `observe` (Météo-France, station la plus proche).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `place` | text | non |  |  |
| `day` | date | non |  |  |
| `kind` | text | non |  |  |
| `t_min` | numeric(5,1) | oui |  |  |
| `t_max` | numeric(5,1) | oui |  |  |
| `rain_mm` | numeric(6,1) | oui |  |  |
| `symbol` | text | oui |  |  |
| `fetched_at` | timestamptz | non | `now()` |  |

Clés étrangères : `place` → weather_places(place), suppression en cascade.

Index : `weather_days_place_day_pk` (clé primaire) `btree (place, day)`.

Contrôles : `weather_days_kind_ck` `CHECK ((kind = ANY (ARRAY['prevision'::text, 'observe'::text])))`.

<a id="t-weather_places"></a>

### weather_places

Météo du planning (v0.446) : un lieu par position d'établissement (4 décimales, partagé par les établissements voisins, aucune donnée de restaurant).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `place` | text | non |  |  |
| `lat` | numeric(8,4) | non |  |  |
| `lng` | numeric(8,4) | non |  |  |
| `department` | text | oui |  |  |
| `station` | text | oui |  |  |
| `station_name` | text | oui |  |  |
| `forecast_fetched_at` | timestamptz | oui |  |  |
| `forecast_expires_at` | timestamptz | oui |  |  |
| `forecast_last_modified` | text | oui |  |  |
| `observed_fetched_at` | timestamptz | oui |  |  |
| `last_attempt_at` | timestamptz | oui |  |  |
| `last_error` | text | oui |  |  |

Index : `weather_places_pkey` (clé primaire) `btree (place)`.

<a id="clients"></a>

## Clients et marketing

Réservations, clients, avis, réseaux, affichage, carte.

| Table | Rôle | Colonnes | Isolation |
|---|---|---|---|
| [ad_budgets](#t-ad_budgets) | Publicité en lecture (v0.639, audit Marketing lot 6) : budget mensuel PRÉVU par établissement et plateforme, et dépenses lues chez la plateforme (Meta : autorisation ads_read, jamais de création ni de dépense par ALTA… | 6 | RLS par organisation |
| [ad_spend_days](#t-ad_spend_days) | — | 10 | RLS par organisation |
| [booking_button_clicks](#t-booking_button_clicks) | Clics sur le bouton « Réserver » par jour, emplacement et canal servi (aucune donnée personnelle). | 6 | RLS par organisation |
| [booking_channels](#t-booking_channels) | Bouton « Réserver » par emplacement (Instagram, Google, site) : canal choisi et liens des pages du restaurant chez les plateformes. | 12 | RLS par organisation |
| [campaign_recipients](#t-campaign_recipients) | Destinataires d'une campagne : figés à l'envoi ; lien de désabonnement personnel (seule l'empreinte du jeton est gardée). | 13 | RLS par organisation |
| [customers](#t-customers) | Fiche client (commune aux établissements de l'organisation). | 28 | RLS par organisation |
| [floor_items](#t-floor_items) | Élément d'une salle : table (ronde, carrée, rectangulaire) ou structure (mur, bar, porte, fenêtre, pilier, plante, zone, texte). | 17 | RLS par organisation |
| [floor_rooms](#t-floor_rooms) | Salle d'un établissement (salle principale, terrasse, étage…). | 12 | RLS par organisation |
| [google_listing_photos](#t-google_listing_photos) | Photos envoyées par une personne dans la galerie de la fiche Google (`accounts.locations.media`) : une ligne par photo et par fiche. | 12 | RLS par organisation |
| [google_post_settings](#t-google_post_settings) | Réglages des Actualités Google d'un établissement : rythme (jours précis ou N par semaine, à l'heure choisie), sources utilisées par ALTAIR pour préparer les brouillons, bouton d'action par défaut. | 27 | RLS par organisation |
| [google_posts](#t-google_posts) | Actualité Google (publication sur la fiche Google Business Profile) : préparée par ALTAIR (IA ou modèle) ou saisie à la main, validée par une personne ou publiée automatiquement (si activée). | 41 | RLS par organisation |
| [group_booking_changes](#t-group_booking_changes) | Historique d'un groupe : création, modification (champs avant/après), annulation, reprise. | 8 | RLS par organisation |
| [group_bookings](#t-group_bookings) | Réservation de groupe reçue du Club des restaurants, recopiée depuis le compte du restaurant sur le site du Club (lecture automatique) ou depuis la fiche PDF déposée. | 39 | RLS par organisation |
| [group_campaign_sites](#t-group_campaign_sites) | — | 8 | RLS par organisation |
| [group_campaigns](#t-group_campaigns) | Campagnes de groupe (v0.638, audit Marketing lot 5, MKX-18) : un texte écrit une fois (marqueurs {etablissement}, {ville}), une publication « à valider » par établissement (actualité Google et/ou Instagram/Facebook),… | 10 | RLS par organisation |
| [lead_activities](#t-lead_activities) | Historique d'une demande : notes, appels, e-mails, visites, changements d'étape, devis. | 7 | RLS par organisation |
| [leads](#t-leads) | Commercial : demande d'un groupe, d'une privatisation, d'un séminaire ou d'un traiteur, suivie jusqu'au devis accepté. | 25 | RLS par organisation |
| [loyalty_cards](#t-loyalty_cards) | Carte de fidélité d'un client pour un établissement (v0.571) : tampons = visites du programme, QR à montrer au personnel, ajout dans Apple Wallet ou Google Wallet. | 12 | RLS par organisation |
| [loyalty_events](#t-loyalty_events) | Mouvements de fidélité : ajustement manuel (visite non réservée, geste commercial, correction) ou récompense remise. | 9 | RLS par organisation |
| [loyalty_programs](#t-loyalty_programs) | Programme de fidélité d'un établissement (v0.109) : une récompense toutes les N visites honorées (réservations « arrivée » ou « terminée » à partir de la date de départ). | 11 | RLS par organisation |
| [loyalty_wallet_registrations](#t-loyalty_wallet_registrations) | Téléphones où une carte de fidélité est dans Apple Wallet (service web Apple, audit Marketing MK-08, v0.584) : identifiant de la bibliothèque Wallet de l'appareil et jeton de notification, pour prévenir l'appareil à c… | 7 | RLS par organisation |
| [marketing_campaigns](#t-marketing_campaigns) | Campagnes e-mail (lot marketing, étape 1) : envoyées uniquement aux clients ayant donné leur accord e-mail. | 14 | RLS par organisation |
| [marketing_files](#t-marketing_files) | Mes fichiers (Marketing, v0.523) : menus, affiches et visuels d'événement finis (faits ailleurs), rangés pour être retrouvés et réimprimés. | 17 | RLS par organisation |
| [media_assets](#t-media_assets) | Photo de la médiathèque : plats, salle, équipe, ambiance. | 17 | RLS par organisation |
| [partner_booking_imports](#t-partner_booking_imports) | Lectures des réservations des plateformes (TheFork, OpenTable, Réserver avec Google) : compteurs seulement, aucune donnée client. | 14 | RLS par organisation |
| [quotes](#t-quotes) | Devis (lot 8, étape 1) : privatisations, groupes, séminaires, traiteur. | 40 | RLS par organisation |
| [reputation_policies](#t-reputation_policies) | Règles de réponse aux avis (v0.90, ADR-100) : action par note (1 à 5 ★), ton, langue, mots interdits, alerte par e-mail, responsable désigné. | 11 | RLS par organisation |
| [reputation_settings](#t-reputation_settings) | Lien « laisser un avis » de l'établissement (QR code à poser en salle) et signature des réponses. | 13 | RLS par organisation |
| [reservation_exceptions](#t-reservation_exceptions) | Exception du calendrier : fermeture (jour entier ou un service) ou capacité différente ce jour-là. | 10 | RLS par organisation |
| [reservation_services](#t-reservation_services) | Service de réservation (Midi, Soir, Brunch…) : jours d'ouverture, première et dernière heure d'arrivée, pas des créneaux, couverts acceptés par créneau et par service, durée d'occupation d'une table. | 14 | RLS par organisation |
| [reservation_settings](#t-reservation_settings) | Réglages des réservations par établissement : rappel par e-mail la veille (désactivé par défaut). | 17 | RLS par organisation |
| [reservation_tables](#t-reservation_tables) | Tables attribuées à une réservation, sur un créneau (début compris, fin non comprise). | 9 | RLS par organisation |
| [reservation_waitlist](#t-reservation_waitlist) | Liste d'attente des réservations (v0.162) : une place libérée est proposée automatiquement. | 20 | RLS par organisation |
| [reservations](#t-reservations) | Réservation. | 28 | RLS par organisation |
| [review_autopublish](#t-review_autopublish) | Publication automatique des réponses aux avis Google (v0.132, ADR-141) : par établissement et par note, désactivée par défaut (sans ligne : rien n'est publié). | 9 | RLS par organisation |
| [review_platform_ratings](#t-review_platform_ratings) | Relevé de note par plateforme et par jour : recopié (« saisie ») ou lu chez Google (« google »). | 10 | RLS par organisation |
| [review_platforms](#t-review_platforms) | « Mes notes partout » (v0.383) : page et lien « laisser un avis » de l'établissement sur chaque plateforme. | 8 | RLS par organisation |
| [review_publications](#t-review_publications) | Publication d'une réponse sur Google (une ligne par avis au plus : jamais deux publications). | 18 | RLS par organisation |
| [review_qr_scans](#t-review_qr_scans) | Scans du QR code « équilibré » par jour et plateforme de destination. | 5 | RLS par organisation |
| [reviews](#t-reviews) | Avis client saisi, importé ou lu chez Google (v0.132) ; réponse publiée sur Google seulement par la publication automatique (ADR-141). | 26 | RLS par organisation |
| [seo_listings](#t-seo_listings) | Présence sur un annuaire : vérifiée par une personne (aucune API d'annuaire n'est reliée). | 11 | RLS par organisation |
| [seo_profiles](#t-seo_profiles) | Référencement (v0.112) : fiche publique d'un établissement, source unique des informations à reprendre partout (Google, Apple Plans, Bing, TheFork, Tripadvisor, réseaux, site, assistants IA). | 18 | RLS par organisation |
| [social_posts](#t-social_posts) | — | 28 | RLS par organisation |
| [social_settings](#t-social_settings) | Réglages de publication automatique d'un établissement : quelles sources génèrent des publications (menu du jour, événements et fermetures exceptionnelles, beaux avis), à quelle heure, sur quels réseaux, avec ou sans… | 29 | RLS par organisation |
| [social_video_parts](#t-social_video_parts) | — | 5 | RLS par organisation |
| [social_videos](#t-social_videos) | Vidéos des reels (v0.637, audit Marketing lot 4) : envoyées par morceaux de 4 Mo (limite des envois du site), gardées dans la base le temps de la publication puis effacées (`purgedAt`) ; Meta lit la vidéo par son adre… | 14 | RLS par organisation |
| [studio_brands](#t-studio_brands) | Charte graphique d'un établissement pour le Studio : couleurs, police, nom affiché, compte Instagram, contact, logo. | 15 | RLS par organisation |
| [studio_visuals](#t-studio_visuals) | Visuel enregistré : modèle (menu du jour, plat, événement, avis), format (carré, portrait, story, Facebook), contenu saisi et photo éventuelle. | 13 | RLS par organisation |
| [whatsapp_sends](#t-whatsapp_sends) | Message WhatsApp automatique (modèle validé par Meta) à un client d'accord : file d'envoi et historique. | 15 | RLS par organisation |
| [whatsapp_settings](#t-whatsapp_settings) | WhatsApp d'un établissement (v0.447, Marketing › WhatsApp) : numéro pour le bouton « Écrire sur WhatsApp » (gratuit) et, en option, compte WhatsApp Business Platform (API Cloud de Meta) du restaurant pour les envois a… | 10 | RLS par organisation |
| [xiaohongshu_posts](#t-xiaohongshu_posts) | Publications Xiaohongshu préparées par ALTAIR et publiées à la main par une personne (v0.791). | 28 | RLS par organisation |
| [xiaohongshu_profiles](#t-xiaohongshu_profiles) | Xiaohongshu (v0.791) : compte relié (un lien de profil par établissement, jamais de mot de passe) et réglages. | 21 | RLS par organisation |

<a id="t-ad_budgets"></a>

### ad_budgets

Publicité en lecture (v0.639, audit Marketing lot 6) : budget mensuel PRÉVU par établissement et plateforme, et dépenses lues chez la plateforme (Meta : autorisation ads_read, jamais de création ni de dépense par ALTA…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `platform` | text | non |  |  |
| `monthly_budget` | numeric(19,2) | non |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `ad_budgets_establishment_id_platform_pk` (clé primaire) `btree (establishment_id, platform)` ; `ad_budgets_org_idx` `btree (organization_id)` ; `ad_budgets_updated_by_idx` `btree (updated_by)`.

Contrôles : `ad_budgets_amount_ck` `CHECK ((monthly_budget > (0)::numeric))` ; `ad_budgets_platform_ck` `CHECK ((platform = ANY (ARRAY['meta'::text, 'google'::text])))`.

<a id="t-ad_spend_days"></a>

### ad_spend_days

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `platform` | text | non |  |  |
| `day` | date | non |  |  |
| `spend` | numeric(12,2) | non |  |  |
| `currency` | text | non |  |  |
| `impressions` | integer | non | `0` |  |
| `clicks` | integer | non | `0` |  |
| `reach` | integer | oui |  |  |
| `read_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `ad_spend_days_establishment_id_platform_day_pk` (clé primaire) `btree (establishment_id, platform, day)` ; `ad_spend_days_org_idx` `btree (organization_id, day)`.

Contrôles : `ad_spend_days_platform_ck` `CHECK ((platform = ANY (ARRAY['meta'::text, 'google'::text])))` ; `ad_spend_days_spend_ck` `CHECK ((spend >= (0)::numeric))`.

<a id="t-booking_button_clicks"></a>

### booking_button_clicks

Clics sur le bouton « Réserver » par jour, emplacement et canal servi (aucune donnée personnelle).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `day` | date | non |  |  |
| `placement` | text | non |  |  |
| `target` | text | non |  |  |
| `clicks` | integer | non | `0` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `booking_button_clicks_establishment_id_day_placement_target_pk` (clé primaire) `btree (establishment_id, day, placement, target)` ; `booking_button_clicks_organization_id_fk_idx` `btree (organization_id)`.

Contrôles : `booking_button_clicks_placement_ck` `CHECK ((placement = ANY (ARRAY['instagram'::text, 'google'::text, 'site'::text, 'facebook'::text, 'actualites'::text, 'newsletter'::text])))` ; `booking_button_clicks_target_ck` `CHECK ((target = ANY (ARRAY['altair'::text, 'thefork'::text, 'opentable'::text, 'zenchef'::text])))`.

<a id="t-booking_channels"></a>

### booking_channels

Bouton « Réserver » par emplacement (Instagram, Google, site) : canal choisi et liens des pages du restaurant chez les plateformes.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `instagram_target` | text | non | `'altair'::text` |  |
| `google_target` | text | non | `'altair'::text` |  |
| `site_target` | text | non | `'altair'::text` |  |
| `thefork_url` | text | oui |  |  |
| `opentable_url` | text | oui |  |  |
| `zenchef_url` | text | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `google_link_name` | text | oui |  |  |
| `google_link_at` | timestamptz | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `booking_channels_organization_id_fk_idx` `btree (organization_id)` ; `booking_channels_pkey` (clé primaire) `btree (establishment_id)` ; `booking_channels_updated_by_fkx` `btree (updated_by)`.

Contrôles : `booking_channels_targets_ck` `CHECK (((instagram_target = ANY (ARRAY['altair'::text, 'thefork'::text, 'opentable'::text, 'zenchef'::text])) AND (google_target = ANY (ARRAY['altair'::text, 'thefork'::text, 'opentable'::text, 'zenchef'::text])) AND (site_target = ANY (ARRAY['altair'::text, 'thefork'::text, 'opentable'::text, 'zenchef'::text]))))` ; `booking_channels_urls_ck` `CHECK ((((thefork_url IS NULL) OR (thefork_url ~~ 'https://%'::text)) AND ((opentable_url IS NULL) OR (opentable_url ~~ 'https://%'::text)) AND ((zenchef_url IS NULL) OR (zenchef_url ~~ 'https://%'::text))))`.

<a id="t-campaign_recipients"></a>

### campaign_recipients

Destinataires d'une campagne : figés à l'envoi ; lien de désabonnement personnel (seule l'empreinte du jeton est gardée).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `campaign_id` | uuid | non |  |  |
| `customer_id` | uuid | oui |  |  |
| `email` | text | non |  | personnel |
| `unsubscribe_token_hash` | text | non |  | secret |
| `unsubscribed_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `track_token_hash` | text | oui |  | secret |
| `opened_at` | timestamptz | oui |  |  |
| `opens` | integer | non | `0` |  |
| `clicked_at` | timestamptz | oui |  |  |
| `clicks` | integer | non | `0` |  |

Clés étrangères : `campaign_id` → marketing_campaigns(id), suppression en cascade ; `customer_id` → customers(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, campaign_id` → marketing_campaigns(organization_id, id), suppression en cascade ; `organization_id, customer_id` → customers(organization_id, id), suppression mise à vide.

Index : `campaign_recipients_campaign_customer_uq` (unique) `btree (campaign_id, customer_id)` ; `campaign_recipients_customer_idx` `btree (customer_id)` ; `campaign_recipients_organization_id_fk_idx` `btree (organization_id)` ; `campaign_recipients_pkey` (clé primaire) `btree (id)` ; `campaign_recipients_token_uq` (unique) `btree (unsubscribe_token_hash)` ; `campaign_recipients_track_uq` (unique) `btree (track_token_hash)`.

Déclencheurs : `campaign_recipients_normalize_contacts`.

<a id="t-customers"></a>

### customers

Fiche client (commune aux établissements de l'organisation).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `first_name` | text | oui |  | personnel |
| `last_name` | text | non |  | personnel |
| `phone` | text | oui |  | personnel |
| `email` | text | oui |  | personnel |
| `notes` | text | oui |  | personnel |
| `allergies` | text | oui |  | personnel |
| `vip` | boolean | non | `false` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `preferences` | text | oui |  |  |
| `birthday` | date | oui |  | personnel |
| `consent_email` | boolean | non | `false` |  |
| `consent_sms` | boolean | non | `false` |  |
| `consent_at` | timestamptz | oui |  |  |
| `consent_source` | text | oui |  |  |
| `anonymized_at` | timestamptz | oui |  |  |
| `tags` | text[] | non | `'{}'::text[]` |  |
| `consent_whatsapp` | boolean | non | `false` |  |
| `consent_email_tracking` | boolean | non | `false` |  |
| `consent_tracking_at` | timestamptz | oui |  |  |
| `consent_email_at` | timestamptz | oui |  |  |
| `consent_email_source` | text | oui |  | personnel |
| `consent_sms_at` | timestamptz | oui |  |  |
| `consent_sms_source` | text | oui |  |  |
| `consent_whatsapp_at` | timestamptz | oui |  |  |
| `consent_whatsapp_source` | text | oui |  |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `customers_email_idx` `btree (organization_id, email)` ; `customers_id_org_uq` (unique) `btree (id, organization_id)` ; `customers_org_idx` `btree (organization_id, last_name)` ; `customers_phone_idx` `btree (organization_id, phone)` ; `customers_pkey` (clé primaire) `btree (id)`.

Contrôles : `customers_consent_email_source_ck` `CHECK (((consent_email_source IS NULL) OR (consent_email_source = ANY (ARRAY['oral'::text, 'ecrit'::text, 'email'::text, 'site'::text, 'desabonnement'::text, 'reservation_en_ligne'::text, 'effacement'::text, 'retrait'::text]))))` ; `customers_consent_sms_source_ck` `CHECK (((consent_sms_source IS NULL) OR (consent_sms_source = ANY (ARRAY['oral'::text, 'ecrit'::text, 'email'::text, 'site'::text, 'desabonnement'::text, 'reservation_en_ligne'::text, 'effacement'::text, 'retrait'::text]))))` ; `customers_consent_source_ck` `CHECK (((consent_source IS NULL) OR (consent_source = ANY (ARRAY['oral'::text, 'ecrit'::text, 'email'::text, 'site'::text, 'desabonnement'::text, 'reservation_en_ligne'::text, 'effacement'::text, 'retrait'::text]))))` ; `customers_consent_whatsapp_source_ck` `CHECK (((consent_whatsapp_source IS NULL) OR (consent_whatsapp_source = ANY (ARRAY['oral'::text, 'ecrit'::text, 'email'::text, 'site'::text, 'desabonnement'::text, 'reservation_en_ligne'::text, 'effacement'::text, 'retrait'::text]))))`.

Déclencheurs : `customers_normalize_contacts`.

<a id="t-floor_items"></a>

### floor_items

Élément d'une salle : table (ronde, carrée, rectangulaire) ou structure (mur, bar, porte, fenêtre, pilier, plante, zone, texte).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `room_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `shape` | text | oui |  |  |
| `label` | text | oui |  |  |
| `seats` | integer | oui |  |  |
| `x` | integer | non |  |  |
| `y` | integer | non |  |  |
| `w` | integer | non |  |  |
| `h` | integer | non |  |  |
| `rotation` | integer | non | `0` |  |
| `color` | text | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, room_id` → floor_rooms(organization_id, id), suppression aucune action ; `room_id` → floor_rooms(id), suppression refusée.

Index : `floor_items_establishment_id_fk_idx` `btree (establishment_id)` ; `floor_items_id_org_uq` (unique) `btree (id, organization_id)` ; `floor_items_organization_id_fk_idx` `btree (organization_id)` ; `floor_items_pkey` (clé primaire) `btree (id)` ; `floor_items_room_idx` `btree (room_id)` ; `floor_items_table_label_uq` (unique) `btree (establishment_id, lower(label)) WHERE ((kind = 'table'::text) AND (archived_at IS NULL))`.

Contrôles : `floor_items_kind_ck` `CHECK ((kind = ANY (ARRAY['table'::text, 'wall'::text, 'bar'::text, 'door'::text, 'window'::text, 'pillar'::text, 'plant'::text, 'zone'::text, 'text'::text])))` ; `floor_items_size_ck` `CHECK ((((w >= 5) AND (w <= 10000)) AND ((h >= 5) AND (h <= 10000)) AND ((rotation >= 0) AND (rotation <= 359))))` ; `floor_items_table_ck` `CHECK (((kind <> 'table'::text) OR ((shape = ANY (ARRAY['round'::text, 'square'::text, 'rect'::text])) AND (label IS NOT NULL) AND ((seats >= 1) AND (seats <= 40)))))`.

<a id="t-floor_rooms"></a>

### floor_rooms

Salle d'un établissement (salle principale, terrasse, étage…).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `width_cm` | integer | non | `1200` |  |
| `height_cm` | integer | non | `800` |  |
| `sort_order` | integer | non | `0` |  |
| `version` | integer | non | `1` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `floor_rooms_created_by_fkx` `btree (created_by)` ; `floor_rooms_est_idx` `btree (organization_id, establishment_id)` ; `floor_rooms_establishment_id_fk_idx` `btree (establishment_id)` ; `floor_rooms_id_org_uq` (unique) `btree (id, organization_id)` ; `floor_rooms_pkey` (clé primaire) `btree (id)`.

Contrôles : `floor_rooms_size_ck` `CHECK ((((width_cm >= 200) AND (width_cm <= 10000)) AND ((height_cm >= 200) AND (height_cm <= 10000))))`.

<a id="t-google_listing_photos"></a>

### google_listing_photos

Photos envoyées par une personne dans la galerie de la fiche Google (`accounts.locations.media`) : une ligne par photo et par fiche.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `media_id` | uuid | non |  |  |
| `location_name` | text | non |  |  |
| `category` | text | non |  |  |
| `status` | text | non |  |  |
| `google_name` | text | oui |  |  |
| `last_error` | text | oui |  |  |
| `sent_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `media_id` → media_assets(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, media_id` → media_assets(organization_id, id), suppression en cascade ; `sent_by` → users(id), suppression mise à vide.

Index : `google_listing_photos_media_idx` `btree (media_id)` ; `google_listing_photos_org_idx` `btree (organization_id)` ; `google_listing_photos_pkey` (clé primaire) `btree (id)` ; `google_listing_photos_sent_by_idx` `btree (sent_by)` ; `google_listing_photos_uq` (unique) `btree (establishment_id, location_name, media_id)`.

Contrôles : `google_listing_photos_category_ck` `CHECK ((category = ANY (ARRAY['FOOD_AND_DRINK'::text, 'MENU'::text, 'INTERIOR'::text, 'EXTERIOR'::text, 'AT_WORK'::text, 'TEAMS'::text, 'ADDITIONAL'::text])))` ; `google_listing_photos_status_ck` `CHECK ((status = ANY (ARRAY['envoi'::text, 'envoyee'::text, 'echec'::text])))`.

<a id="t-google_post_settings"></a>

### google_post_settings

Réglages des Actualités Google d'un établissement : rythme (jours précis ou N par semaine, à l'heure choisie), sources utilisées par ALTAIR pour préparer les brouillons, bouton d'action par défaut.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `enabled` | boolean | non | `false` |  |
| `schedule_mode` | text | non | `'per_week'::text` |  |
| `weekdays` | int4[] | non | `ARRAY[2, 5]` |  |
| `per_week` | integer | non | `2` |  |
| `post_time` | text | non | `'10:00'::text` |  |
| `lead_hours` | integer | non | `48` |  |
| `src_menu` | boolean | non | `true` |  |
| `src_events` | boolean | non | `true` |  |
| `src_hours` | boolean | non | `true` |  |
| `src_best_sellers` | boolean | non | `true` |  |
| `src_seasonal` | boolean | non | `true` |  |
| `src_reviews` | boolean | non | `true` |  |
| `review_min_rating` | integer | non | `5` |  |
| `default_cta_type` | text | oui |  |  |
| `default_cta_url` | text | oui |  |  |
| `language` | text | non | `'fr'::text` |  |
| `autopublish` | boolean | non | `false` |  |
| `enabled_by` | uuid | oui |  |  |
| `enabled_at` | timestamptz | oui |  |  |
| `confirmation` | text | oui |  |  |
| `paused_reason` | text | oui |  | personnel |
| `last_generated_at` | timestamptz | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `src_photos` | boolean | non | `true` |  |

Clés étrangères : `enabled_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `google_post_settings_enabled_by_fkx` `btree (enabled_by)` ; `google_post_settings_org_idx` `btree (organization_id)` ; `google_post_settings_pkey` (clé primaire) `btree (establishment_id)` ; `google_post_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `google_post_settings_autopublish_ck` `CHECK (((NOT autopublish) OR (confirmation IS NOT NULL)))` ; `google_post_settings_cta_ck` `CHECK (((default_cta_type IS NULL) OR (default_cta_type = ANY (ARRAY['BOOK'::text, 'ORDER'::text, 'SHOP'::text, 'LEARN_MORE'::text, 'SIGN_UP'::text, 'CALL'::text]))))` ; `google_post_settings_lead_ck` `CHECK (((lead_hours >= 12) AND (lead_hours <= 168)))` ; `google_post_settings_mode_ck` `CHECK ((schedule_mode = ANY (ARRAY['weekdays'::text, 'per_week'::text])))` ; `google_post_settings_per_week_ck` `CHECK (((per_week >= 1) AND (per_week <= 7)))` ; `google_post_settings_rating_ck` `CHECK (((review_min_rating >= 4) AND (review_min_rating <= 5)))` ; `google_post_settings_time_ck` `CHECK ((post_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text))` ; `google_post_settings_weekdays_ck` `CHECK ((((cardinality(weekdays) >= 1) AND (cardinality(weekdays) <= 7)) AND (weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7])))`.

<a id="t-google_posts"></a>

### google_posts

Actualité Google (publication sur la fiche Google Business Profile) : préparée par ALTAIR (IA ou modèle) ou saisie à la main, validée par une personne ou publiée automatiquement (si activée).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `source` | text | non |  |  |
| `source_key` | text | oui |  |  |
| `generator` | text | non |  |  |
| `rationale` | text | oui |  |  |
| `facts` | jsonb | oui |  |  |
| `topic_type` | text | non | `'STANDARD'::text` |  |
| `summary` | text | non |  |  |
| `cta_type` | text | oui |  |  |
| `cta_url` | text | oui |  |  |
| `event_title` | text | oui |  |  |
| `event_start_date` | date | oui |  |  |
| `event_start_time` | text | oui |  |  |
| `event_end_date` | date | oui |  |  |
| `event_end_time` | text | oui |  |  |
| `offer_coupon` | text | oui |  |  |
| `offer_url` | text | oui |  |  |
| `offer_terms` | text | oui |  |  |
| `visual_id` | uuid | oui |  |  |
| `image` | bytea | oui |  | personnel |
| `image_mime` | text | oui |  |  |
| `public_token` | text | non |  | secret |
| `scheduled_for` | timestamptz | non |  |  |
| `status` | text | non |  |  |
| `attempts` | integer | non | `0` |  |
| `next_attempt_at` | timestamptz | oui |  |  |
| `last_error` | text | oui |  |  |
| `blocked_words` | jsonb | oui |  |  |
| `approved_by` | uuid | oui |  |  |
| `approved_at` | timestamptz | oui |  |  |
| `google_name` | text | oui |  |  |
| `google_state` | text | oui |  |  |
| `search_url` | text | oui |  |  |
| `published_at` | timestamptz | oui |  |  |
| `ai_cost_usd` | numeric(12,6) | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `photo_media_id` | uuid | oui |  |  |

Clés étrangères : `approved_by` → users(id), suppression mise à vide ; `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, photo_media_id` → media_assets(organization_id, id), suppression mise à vide ; `organization_id, visual_id` → studio_visuals(organization_id, id), suppression mise à vide ; `photo_media_id` → media_assets(id), suppression mise à vide ; `visual_id` → studio_visuals(id), suppression mise à vide.

Index : `google_posts_approved_by_fkx` `btree (approved_by)` ; `google_posts_cal_idx` `btree (organization_id, establishment_id, scheduled_for)` ; `google_posts_created_by_fkx` `btree (created_by)` ; `google_posts_due_idx` `btree (status, next_attempt_at)` ; `google_posts_establishment_id_fk_idx` `btree (establishment_id)` ; `google_posts_id_org_uq` (unique) `btree (id, organization_id)` ; `google_posts_photo_idx` `btree (photo_media_id, establishment_id)` ; `google_posts_pkey` (clé primaire) `btree (id)` ; `google_posts_source_uq` (unique) `btree (establishment_id, source, source_key) WHERE (source_key IS NOT NULL)` ; `google_posts_token_uq` (unique) `btree (public_token)` ; `google_posts_visual_id_fk_idx` `btree (visual_id)`.

Contrôles : `google_posts_cta_ck` `CHECK (((cta_type IS NULL) OR (cta_type = ANY (ARRAY['BOOK'::text, 'ORDER'::text, 'SHOP'::text, 'LEARN_MORE'::text, 'SIGN_UP'::text, 'CALL'::text]))))` ; `google_posts_event_end_time_ck` `CHECK (((event_end_time IS NULL) OR (event_end_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `google_posts_event_start_time_ck` `CHECK (((event_start_time IS NULL) OR (event_start_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `google_posts_generator_ck` `CHECK ((generator = ANY (ARRAY['ia'::text, 'modele'::text, 'humain'::text])))` ; `google_posts_image_ck` `CHECK (((image IS NULL) = (image_mime IS NULL)))` ; `google_posts_source_ck` `CHECK ((source = ANY (ARRAY['manuel'::text, 'menu_du_jour'::text, 'evenement'::text, 'horaires'::text, 'meilleures_ventes'::text, 'saison'::text, 'avis'::text, 'photo'::text, 'campagne'::text])))` ; `google_posts_status_ck` `CHECK ((status = ANY (ARRAY['brouillon'::text, 'planifie'::text, 'publishing'::text, 'publie'::text, 'echec'::text, 'bloque'::text, 'annule'::text, 'expire'::text, 'retire'::text])))` ; `google_posts_summary_ck` `CHECK (((char_length(summary) >= 1) AND (char_length(summary) <= 1500)))` ; `google_posts_topic_ck` `CHECK ((topic_type = ANY (ARRAY['STANDARD'::text, 'EVENT'::text, 'OFFER'::text])))`.

<a id="t-group_booking_changes"></a>

### group_booking_changes

Historique d'un groupe : création, modification (champs avant/après), annulation, reprise.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `group_booking_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `changes` | jsonb | non | `'[]'::jsonb` |  |
| `note` | text | oui |  | personnel |
| `origin` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `group_booking_id` → group_bookings(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, group_booking_id` → group_bookings(organization_id, id), suppression en cascade.

Index : `group_booking_changes_idx` `btree (group_booking_id, created_at)` ; `group_booking_changes_org_idx` `btree (organization_id, created_at)` ; `group_booking_changes_pkey` (clé primaire) `btree (id)`.

Contrôles : `group_booking_changes_kind_ck` `CHECK ((kind = ANY (ARRAY['creation'::text, 'modification'::text, 'annulation'::text, 'reprise'::text])))` ; `group_booking_changes_origin_ck` `CHECK ((origin = ANY (ARRAY['compte'::text, 'pdf'::text])))`.

<a id="t-group_bookings"></a>

### group_bookings

Réservation de groupe reçue du Club des restaurants, recopiée depuis le compte du restaurant sur le site du Club (lecture automatique) ou depuis la fiche PDF déposée.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `source` | text | non | `'club_groupes'::text` |  |
| `external_ref` | text | non |  |  |
| `day` | date | non |  |  |
| `time` | text | non |  |  |
| `service` | text | non |  |  |
| `state` | text | non |  |  |
| `to_validate` | boolean | non | `false` |  |
| `pax` | integer | non |  |  |
| `free_pax` | integer | non | `0` |  |
| `child_pax` | integer | non | `0` |  |
| `child_free_pax` | integer | non | `0` |  |
| `agency` | text | non | `''::text` |  |
| `group_name` | text | non | `''::text` |  |
| `nationality` | text | oui |  | personnel |
| `menu_title` | text | oui |  |  |
| `menu` | text | oui |  |  |
| `price_per_pax` | numeric(19,4) | oui |  |  |
| `child_price` | numeric(19,4) | oui |  |  |
| `vat10_per_pax` | numeric(19,4) | oui |  |  |
| `vat20_per_pax` | numeric(19,4) | oui |  |  |
| `divers10` | numeric(19,4) | oui |  |  |
| `divers20` | numeric(19,4) | oui |  |  |
| `total_ttc` | numeric(19,4) | oui |  |  |
| `arrivals` | jsonb | non | `'[]'::jsonb` |  |
| `info` | text | oui |  |  |
| `billing` | text | oui |  |  |
| `source_updated_on` | date | oui |  |  |
| `change_note` | text | oui |  | personnel |
| `pdf` | bytea | oui |  |  |
| `pdf_name` | text | oui |  |  |
| `origin` | text | non |  |  |
| `unseen` | boolean | non | `true` |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `last_seen_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `group_bookings_day_idx` `btree (organization_id, establishment_id, day)` ; `group_bookings_id_org_uq` (unique) `btree (id, organization_id)` ; `group_bookings_pkey` (clé primaire) `btree (id)` ; `group_bookings_ref_uq` (unique) `btree (establishment_id, source, external_ref)`.

Contrôles : `group_bookings_origin_ck` `CHECK ((origin = ANY (ARRAY['compte'::text, 'pdf'::text])))` ; `group_bookings_pax_ck` `CHECK ((((pax >= 0) AND (pax <= 2000)) AND ((free_pax >= 0) AND (free_pax <= 2000)) AND ((child_pax >= 0) AND (child_pax <= 2000)) AND ((child_free_pax >= 0) AND (child_free_pax <= 2000))))` ; `group_bookings_service_ck` `CHECK ((service = ANY (ARRAY['dejeuner'::text, 'diner'::text, 'autre'::text])))` ; `group_bookings_state_ck` `CHECK ((state = ANY (ARRAY['option'::text, 'confirmee'::text, 'annulee'::text])))` ; `group_bookings_time_ck` `CHECK (("time" ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text))`.

<a id="t-group_campaign_sites"></a>

### group_campaign_sites

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `campaign_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `google_post_id` | uuid | oui |  |  |
| `social_post_id` | uuid | oui |  |  |
| `budget` | numeric(19,2) | oui |  |  |
| `note` | text | oui |  | personnel |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `campaign_id` → group_campaigns(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `google_post_id` → google_posts(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, campaign_id` → group_campaigns(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, google_post_id` → google_posts(organization_id, id), suppression mise à vide ; `organization_id, social_post_id` → social_posts(organization_id, id), suppression mise à vide ; `social_post_id` → social_posts(id), suppression mise à vide.

Index : `group_campaign_sites_campaign_id_establishment_id_pk` (clé primaire) `btree (campaign_id, establishment_id)` ; `group_campaign_sites_establishment_idx` `btree (establishment_id)` ; `group_campaign_sites_google_post_idx` `btree (google_post_id)` ; `group_campaign_sites_org_idx` `btree (organization_id, establishment_id)` ; `group_campaign_sites_social_post_idx` `btree (social_post_id)`.

Contrôles : `group_campaign_sites_budget_ck` `CHECK (((budget IS NULL) OR (budget >= (0)::numeric)))`.

<a id="t-group_campaigns"></a>

### group_campaigns

Campagnes de groupe (v0.638, audit Marketing lot 5, MKX-18) : un texte écrit une fois (marqueurs {etablissement}, {ville}), une publication « à valider » par établissement (actualité Google et/ou Instagram/Facebook),…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `google_text` | text | oui |  |  |
| `social_caption` | text | oui |  |  |
| `networks` | text[] | non | `'{}'::text[]` |  |
| `media_id` | uuid | oui |  |  |
| `scheduled_at` | timestamptz | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `media_id` → media_assets(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, media_id` → media_assets(organization_id, id), suppression mise à vide.

Index : `group_campaigns_created_by_idx` `btree (created_by)` ; `group_campaigns_id_org_uq` (unique) `btree (id, organization_id)` ; `group_campaigns_media_idx` `btree (media_id)` ; `group_campaigns_org_idx` `btree (organization_id, scheduled_at)` ; `group_campaigns_pkey` (clé primaire) `btree (id)`.

Contrôles : `group_campaigns_content_ck` `CHECK (((google_text IS NOT NULL) OR (social_caption IS NOT NULL)))` ; `group_campaigns_title_ck` `CHECK (((char_length(title) >= 1) AND (char_length(title) <= 80)))`.

<a id="t-lead_activities"></a>

### lead_activities

Historique d'une demande : notes, appels, e-mails, visites, changements d'étape, devis.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `lead_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `text` | text | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `lead_id` → leads(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, lead_id` → leads(organization_id, id), suppression en cascade.

Index : `lead_activities_created_by_fkx` `btree (created_by)` ; `lead_activities_lead_idx` `btree (lead_id, created_at)` ; `lead_activities_organization_id_fk_idx` `btree (organization_id)` ; `lead_activities_pkey` (clé primaire) `btree (id)`.

Contrôles : `lead_activities_kind_ck` `CHECK ((kind = ANY (ARRAY['note'::text, 'appel'::text, 'email'::text, 'rendez_vous'::text, 'etape'::text, 'devis'::text])))`.

<a id="t-leads"></a>

### leads

Commercial : demande d'un groupe, d'une privatisation, d'un séminaire ou d'un traiteur, suivie jusqu'au devis accepté.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `event_kind` | text | oui |  |  |
| `event_date` | date | oui |  |  |
| `guests` | integer | oui |  |  |
| `budget_ttc` | numeric(19,4) | oui |  |  |
| `contact_name` | text | non |  | personnel |
| `company` | text | oui |  |  |
| `email` | text | oui |  | personnel |
| `phone` | text | oui |  | personnel |
| `customer_id` | uuid | oui |  |  |
| `source` | text | oui |  |  |
| `stage` | text | non | `'nouveau'::text` |  |
| `lost_reason` | text | oui |  | personnel |
| `next_action_on` | date | oui |  |  |
| `next_action` | text | oui |  |  |
| `owner_user_id` | uuid | oui |  |  |
| `notes` | text | oui |  | personnel |
| `closed_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `set_menu_id` | uuid | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `customer_id` → customers(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, customer_id` → customers(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, set_menu_id` → set_menus(organization_id, id), suppression mise à vide ; `owner_user_id` → users(id), suppression mise à vide ; `set_menu_id` → set_menus(id), suppression mise à vide.

Index : `leads_created_by_fkx` `btree (created_by)` ; `leads_customer_id_fk_idx` `btree (customer_id)` ; `leads_est_idx` `btree (establishment_id, created_at)` ; `leads_id_org_uq` (unique) `btree (id, organization_id)` ; `leads_org_stage_idx` `btree (organization_id, stage, next_action_on)` ; `leads_owner_user_id_fkx` `btree (owner_user_id)` ; `leads_pkey` (clé primaire) `btree (id)` ; `leads_set_menu_id_fk_idx` `btree (set_menu_id)`.

Contrôles : `leads_budget_ck` `CHECK (((budget_ttc IS NULL) OR (budget_ttc >= (0)::numeric)))` ; `leads_event_kind_ck` `CHECK (((event_kind IS NULL) OR (event_kind = ANY (ARRAY['privatisation'::text, 'groupe'::text, 'seminaire'::text, 'mariage'::text, 'traiteur'::text, 'autre'::text]))))` ; `leads_guests_ck` `CHECK (((guests IS NULL) OR ((guests > 0) AND (guests <= 5000))))` ; `leads_source_ck` `CHECK (((source IS NULL) OR (source = ANY (ARRAY['telephone'::text, 'email'::text, 'site'::text, 'sur_place'::text, 'recommandation'::text, 'plateforme'::text, 'reseaux'::text, 'autre'::text]))))` ; `leads_stage_ck` `CHECK ((stage = ANY (ARRAY['nouveau'::text, 'contacte'::text, 'devis'::text, 'negociation'::text, 'gagne'::text, 'perdu'::text])))`.

Déclencheurs : `leads_normalize_contacts`.

<a id="t-loyalty_cards"></a>

### loyalty_cards

Carte de fidélité d'un client pour un établissement (v0.571) : tampons = visites du programme, QR à montrer au personnel, ajout dans Apple Wallet ou Google Wallet.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `customer_id` | uuid | non |  |  |
| `code` | text | non |  | personnel |
| `source` | text | non |  |  |
| `last_stamp_at` | timestamptz | oui |  |  |
| `apple_wallet_at` | timestamptz | oui |  |  |
| `google_wallet_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `pass_updated_at` | timestamptz | non | `now()` |  |
| `apple_auth_token` | text | oui |  | secret |

Clés étrangères : `customer_id` → customers(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, customer_id` → customers(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `loyalty_cards_code_uq` (unique) `btree (code)` ; `loyalty_cards_customer_idx` `btree (customer_id)` ; `loyalty_cards_customer_uq` (unique) `btree (establishment_id, customer_id)` ; `loyalty_cards_id_org_uq` (unique) `btree (id, organization_id)` ; `loyalty_cards_org_idx` `btree (organization_id, establishment_id)` ; `loyalty_cards_pkey` (clé primaire) `btree (id)`.

Contrôles : `loyalty_cards_source_ck` `CHECK ((source = ANY (ARRAY['inscription'::text, 'equipe'::text])))`.

<a id="t-loyalty_events"></a>

### loyalty_events

Mouvements de fidélité : ajustement manuel (visite non réservée, geste commercial, correction) ou récompense remise.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `customer_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `visits` | integer | non |  |  |
| `label` | text | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `customer_id` → customers(id), suppression en cascade ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, customer_id` → customers(organization_id, id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `loyalty_events_created_by_fkx` `btree (created_by)` ; `loyalty_events_customer_idx` `btree (customer_id, establishment_id)` ; `loyalty_events_est_idx` `btree (establishment_id, created_at)` ; `loyalty_events_organization_id_fk_idx` `btree (organization_id)` ; `loyalty_events_pkey` (clé primaire) `btree (id)`.

Contrôles : `loyalty_events_kind_ck` `CHECK ((kind = ANY (ARRAY['ajustement'::text, 'recompense'::text])))` ; `loyalty_events_visits_ck` `CHECK (((visits <> 0) AND ((kind <> 'recompense'::text) OR (visits < 0))))`.

<a id="t-loyalty_programs"></a>

### loyalty_programs

Programme de fidélité d'un établissement (v0.109) : une récompense toutes les N visites honorées (réservations « arrivée » ou « terminée » à partir de la date de départ).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `active` | boolean | non | `true` |  |
| `visits_per_reward` | integer | non |  |  |
| `reward_label` | text | non |  |  |
| `starts_on` | date | non |  |  |
| `updated_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `signup_code` | text | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `loyalty_programs_est_uq` (unique) `btree (establishment_id)` ; `loyalty_programs_org_idx` `btree (organization_id)` ; `loyalty_programs_pkey` (clé primaire) `btree (id)` ; `loyalty_programs_signup_uq` (unique) `btree (signup_code)` ; `loyalty_programs_updated_by_fkx` `btree (updated_by)`.

Contrôles : `loyalty_programs_visits_ck` `CHECK (((visits_per_reward >= 2) AND (visits_per_reward <= 50)))`.

<a id="t-loyalty_wallet_registrations"></a>

### loyalty_wallet_registrations

Téléphones où une carte de fidélité est dans Apple Wallet (service web Apple, audit Marketing MK-08, v0.584) : identifiant de la bibliothèque Wallet de l'appareil et jeton de notification, pour prévenir l'appareil à c…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `card_id` | uuid | non |  |  |
| `device_library_id` | text | non |  |  |
| `push_token` | text | non |  | secret |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `card_id` → loyalty_cards(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, card_id` → loyalty_cards(organization_id, id), suppression en cascade.

Index : `loyalty_wallet_reg_device_idx` `btree (device_library_id)` ; `loyalty_wallet_reg_org_idx` `btree (organization_id)` ; `loyalty_wallet_reg_uq` (unique) `btree (card_id, device_library_id)` ; `loyalty_wallet_registrations_pkey` (clé primaire) `btree (id)`.

Contrôles : `loyalty_wallet_reg_device_ck` `CHECK (((length(device_library_id) >= 1) AND (length(device_library_id) <= 200)))` ; `loyalty_wallet_reg_token_ck` `CHECK (((length(push_token) >= 1) AND (length(push_token) <= 200)))`.

<a id="t-marketing_campaigns"></a>

### marketing_campaigns

Campagnes e-mail (lot marketing, étape 1) : envoyées uniquement aux clients ayant donné leur accord e-mail.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `segment` | text | non |  |  |
| `subject` | text | non |  |  |
| `body` | text | non |  | personnel |
| `status` | text | non | `'brouillon'::text` |  |
| `recipients_count` | integer | non | `0` |  |
| `sent_at` | timestamptz | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `sms_text` | text | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `marketing_campaigns_created_by_fkx` `btree (created_by)` ; `marketing_campaigns_establishment_id_fk_idx` `btree (establishment_id)` ; `marketing_campaigns_id_org_uq` (unique) `btree (id, organization_id)` ; `marketing_campaigns_org_idx` `btree (organization_id, created_at)` ; `marketing_campaigns_pkey` (clé primaire) `btree (id)`.

Contrôles : `marketing_campaigns_status_ck` `CHECK ((status = ANY (ARRAY['brouillon'::text, 'envoyee'::text])))`.

<a id="t-marketing_files"></a>

### marketing_files

Mes fichiers (Marketing, v0.523) : menus, affiches et visuels d'événement finis (faits ailleurs), rangés pour être retrouvés et réimprimés.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `title` | text | non |  |  |
| `file_name` | text | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `sha256` | text | non |  |  |
| `data` | bytea | non |  |  |
| `file_date` | date | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `thumb` | bytea | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `marketing_files_created_by_idx` `btree (created_by)` ; `marketing_files_est_idx` `btree (establishment_id, created_at)` ; `marketing_files_org_idx` `btree (organization_id)` ; `marketing_files_pkey` (clé primaire) `btree (id)` ; `marketing_files_updated_by_idx` `btree (updated_by)`.

Contrôles : `marketing_files_kind_ck` `CHECK ((kind = ANY (ARRAY['menu'::text, 'affiche'::text, 'evenement'::text, 'autre'::text])))` ; `marketing_files_mime_ck` `CHECK ((mime = ANY (ARRAY['application/pdf'::text, 'image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))`.

<a id="t-media_assets"></a>

### media_assets

Photo de la médiathèque : plats, salle, équipe, ambiance.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `recipe_id` | uuid | oui |  |  |
| `title` | text | non |  |  |
| `tags` | text[] | non | `'{}'::text[]` |  |
| `source` | text | non | `'upload'::text` |  |
| `mime` | text | non |  |  |
| `data` | bytea | non |  |  |
| `size` | integer | non |  |  |
| `sha256` | text | non |  |  |
| `used_count` | integer | non | `0` |  |
| `last_used_at` | timestamptz | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `item_id` | uuid | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `item_id` → purchase_items(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, item_id` → purchase_items(organization_id, id), suppression mise à vide ; `organization_id, recipe_id` → recipes(organization_id, id), suppression mise à vide ; `recipe_id` → recipes(id), suppression mise à vide.

Index : `media_assets_created_by_fkx` `btree (created_by)` ; `media_assets_establishment_id_fk_idx` `btree (establishment_id)` ; `media_assets_hash_uq` (unique) `btree (organization_id, sha256)` ; `media_assets_id_org_uq` (unique) `btree (id, organization_id)` ; `media_assets_item_idx` `btree (item_id)` ; `media_assets_org_idx` `btree (organization_id, created_at)` ; `media_assets_pkey` (clé primaire) `btree (id)` ; `media_assets_recipe_idx` `btree (recipe_id)`.

Contrôles : `media_assets_mime_ck` `CHECK ((mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))` ; `media_assets_size_ck` `CHECK (((size >= 1) AND (size <= 5242880)))` ; `media_assets_source_ck` `CHECK ((source = ANY (ARRAY['upload'::text, 'fiche'::text, 'studio'::text, 'produit'::text])))` ; `media_assets_title_ck` `CHECK (((char_length(title) >= 1) AND (char_length(title) <= 120)))`.

<a id="t-partner_booking_imports"></a>

### partner_booking_imports

Lectures des réservations des plateformes (TheFork, OpenTable, Réserver avec Google) : compteurs seulement, aucune donnée client.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `partner` | text | non |  |  |
| `origin` | text | non |  |  |
| `created` | integer | non | `0` |  |
| `updated` | integer | non | `0` |  |
| `cancelled` | integer | non | `0` |  |
| `unchanged` | integer | non | `0` |  |
| `skipped` | integer | non | `0` |  |
| `notes` | jsonb | non | `'[]'::jsonb` | personnel |
| `error` | text | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `partner_booking_imports_created_by_fkx` `btree (created_by)` ; `partner_booking_imports_est_idx` `btree (organization_id, establishment_id, created_at)` ; `partner_booking_imports_establishment_id_fk_idx` `btree (establishment_id)` ; `partner_booking_imports_pkey` (clé primaire) `btree (id)`.

Contrôles : `partner_booking_imports_origin_ck` `CHECK ((origin = ANY (ARRAY['api'::text, 'fichier'::text, 'demo'::text])))` ; `partner_booking_imports_partner_ck` `CHECK ((partner = ANY (ARRAY['thefork'::text, 'opentable'::text, 'google'::text])))`.

<a id="t-quotes"></a>

### quotes

Devis (lot 8, étape 1) : privatisations, groupes, séminaires, traiteur.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `number` | text | non |  |  |
| `title` | text | non |  |  |
| `event_kind` | text | oui |  |  |
| `event_date` | date | oui |  |  |
| `event_time` | text | oui |  |  |
| `guests` | integer | oui |  |  |
| `customer_id` | uuid | oui |  |  |
| `client_name` | text | non |  | personnel |
| `client_company` | text | oui |  |  |
| `client_email` | text | oui |  | personnel |
| `client_phone` | text | oui |  | personnel |
| `client_address` | text | oui |  | personnel |
| `status` | text | non | `'brouillon'::text` |  |
| `issued_on` | date | non |  |  |
| `valid_until` | date | non |  |  |
| `lines` | jsonb | non | `'[]'::jsonb` |  |
| `total_ht` | numeric(19,4) | non |  |  |
| `total_vat` | numeric(19,4) | non |  |  |
| `total_ttc` | numeric(19,4) | non |  |  |
| `deposit_percent` | numeric(5,2) | oui |  |  |
| `deposit_amount` | numeric(19,4) | oui |  |  |
| `deposit_received_on` | date | oui |  |  |
| `notes` | text | oui |  | personnel |
| `terms` | text | oui |  |  |
| `token_hash` | text | oui |  | secret |
| `sent_at` | timestamptz | oui |  |  |
| `viewed_at` | timestamptz | oui |  |  |
| `accepted_at` | timestamptz | oui |  |  |
| `accepted_name` | text | oui |  | personnel |
| `accepted_via` | text | oui |  |  |
| `accepted_meta` | jsonb | oui |  |  |
| `refused_reason` | text | oui |  | personnel |
| `reservation_id` | uuid | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `lead_id` | uuid | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `customer_id` → customers(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression refusée ; `lead_id` → leads(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, customer_id` → customers(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, lead_id` → leads(organization_id, id), suppression mise à vide ; `organization_id, reservation_id` → reservations(organization_id, id), suppression mise à vide ; `reservation_id` → reservations(id), suppression mise à vide.

Index : `quotes_created_by_fkx` `btree (created_by)` ; `quotes_customer_id_fk_idx` `btree (customer_id)` ; `quotes_establishment_id_fk_idx` `btree (establishment_id)` ; `quotes_lead_id_fk_idx` `btree (lead_id)` ; `quotes_number_uq` (unique) `btree (organization_id, number)` ; `quotes_org_idx` `btree (organization_id, establishment_id, status)` ; `quotes_pkey` (clé primaire) `btree (id)` ; `quotes_reservation_id_fk_idx` `btree (reservation_id)` ; `quotes_token_uq` (unique) `btree (token_hash) WHERE (token_hash IS NOT NULL)`.

Contrôles : `quotes_event_kind_ck` `CHECK (((event_kind IS NULL) OR (event_kind = ANY (ARRAY['privatisation'::text, 'groupe'::text, 'seminaire'::text, 'mariage'::text, 'traiteur'::text, 'autre'::text]))))` ; `quotes_event_time_ck` `CHECK (((event_time IS NULL) OR (event_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `quotes_guests_ck` `CHECK (((guests IS NULL) OR (guests > 0)))` ; `quotes_status_ck` `CHECK ((status = ANY (ARRAY['brouillon'::text, 'envoye'::text, 'accepte'::text, 'refuse'::text, 'annule'::text])))` ; `quotes_valid_ck` `CHECK ((valid_until >= issued_on))`.

Déclencheurs : `quotes_normalize_contacts`.

<a id="t-reputation_policies"></a>

### reputation_policies

Règles de réponse aux avis (v0.90, ADR-100) : action par note (1 à 5 ★), ton, langue, mots interdits, alerte par e-mail, responsable désigné.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `levels` | jsonb | non | `'{}'::jsonb` |  |
| `tone` | text | oui |  |  |
| `language` | text | oui |  |  |
| `forbidden_words` | jsonb | oui |  |  |
| `email_alerts` | boolean | oui |  |  |
| `escalate_to` | uuid | oui |  |  |
| `updated_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `escalate_to` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `reputation_policies_escalate_to_fkx` `btree (escalate_to)` ; `reputation_policies_est_uq` (unique) `btree (establishment_id) WHERE (establishment_id IS NOT NULL)` ; `reputation_policies_establishment_id_fk_idx` `btree (establishment_id)` ; `reputation_policies_org_uq` (unique) `btree (organization_id) WHERE (establishment_id IS NULL)` ; `reputation_policies_organization_id_fk_idx` `btree (organization_id)` ; `reputation_policies_pkey` (clé primaire) `btree (id)` ; `reputation_policies_updated_by_fkx` `btree (updated_by)`.

Contrôles : `reputation_policies_lang_ck` `CHECK (((language IS NULL) OR (language = ANY (ARRAY['fr'::text, 'en'::text]))))` ; `reputation_policies_tone_ck` `CHECK (((tone IS NULL) OR (tone = ANY (ARRAY['formel'::text, 'chaleureux'::text, 'sobre'::text]))))`.

<a id="t-reputation_settings"></a>

### reputation_settings

Lien « laisser un avis » de l'établissement (QR code à poser en salle) et signature des réponses.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `review_url` | text | oui |  |  |
| `signature` | text | oui |  | personnel |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `review_card` | jsonb | oui |  |  |
| `card_logo_mime` | text | oui |  |  |
| `card_logo` | bytea | oui |  |  |
| `qr_mode` | text | non | `'equilibre'::text` |  |
| `qr_token` | text | oui |  | secret |
| `monthly_report_by` | uuid | oui |  |  |
| `monthly_report_last` | text | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `monthly_report_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression aucune action.

Index : `reputation_settings_monthly_report_by_idx` `btree (monthly_report_by)` ; `reputation_settings_organization_id_fk_idx` `btree (organization_id)` ; `reputation_settings_pkey` (clé primaire) `btree (establishment_id)` ; `reputation_settings_qr_token_uq` (unique) `btree (qr_token)` ; `reputation_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `reputation_settings_qr_mode_ck` `CHECK ((qr_mode = ANY (ARRAY['equilibre'::text, 'google'::text])))`.

<a id="t-reservation_exceptions"></a>

### reservation_exceptions

Exception du calendrier : fermeture (jour entier ou un service) ou capacité différente ce jour-là.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `day` | date | non |  |  |
| `service_id` | uuid | oui |  |  |
| `closed` | boolean | non | `true` |  |
| `service_capacity` | integer | oui |  |  |
| `note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, service_id` → reservation_services(organization_id, id), suppression en cascade ; `service_id` → reservation_services(id), suppression en cascade.

Index : `reservation_exceptions_created_by_fkx` `btree (created_by)` ; `reservation_exceptions_day_idx` `btree (establishment_id, day)` ; `reservation_exceptions_organization_id_fk_idx` `btree (organization_id)` ; `reservation_exceptions_pkey` (clé primaire) `btree (id)` ; `reservation_exceptions_service_id_fk_idx` `btree (service_id)`.

Contrôles : `reservation_exceptions_cap_ck` `CHECK ((closed OR (service_capacity > 0)))`.

<a id="t-reservation_services"></a>

### reservation_services

Service de réservation (Midi, Soir, Brunch…) : jours d'ouverture, première et dernière heure d'arrivée, pas des créneaux, couverts acceptés par créneau et par service, durée d'occupation d'une table.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  |  |
| `weekdays` | jsonb | non |  |  |
| `first_time` | text | non |  |  |
| `last_time` | text | non |  |  |
| `slot_minutes` | integer | non | `30` |  |
| `slot_capacity` | integer | oui |  |  |
| `service_capacity` | integer | oui |  |  |
| `duration_minutes` | integer | non | `120` |  |
| `active` | boolean | non | `true` |  |
| `sort_order` | integer | non | `0` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action.

Index : `reservation_services_est_idx` `btree (organization_id, establishment_id)` ; `reservation_services_establishment_id_fk_idx` `btree (establishment_id)` ; `reservation_services_id_org_uq` (unique) `btree (id, organization_id)` ; `reservation_services_pkey` (clé primaire) `btree (id)`.

Contrôles : `reservation_services_cap_ck` `CHECK ((((slot_capacity IS NULL) OR (slot_capacity > 0)) AND ((service_capacity IS NULL) OR (service_capacity > 0))))` ; `reservation_services_slot_ck` `CHECK (((slot_minutes = ANY (ARRAY[15, 30, 60])) AND ((duration_minutes >= 15) AND (duration_minutes <= 720))))` ; `reservation_services_time_ck` `CHECK (((first_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (last_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))`.

<a id="t-reservation_settings"></a>

### reservation_settings

Réglages des réservations par établissement : rappel par e-mail la veille (désactivé par défaut).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `reminder_email` | boolean | non | `false` |  |
| `reminder_hour` | integer | non | `10` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `online_enabled` | boolean | non | `false` |  |
| `online_token` | text | oui |  | secret |
| `online_by` | uuid | oui |  |  |
| `online_max_covers` | integer | non | `8` |  |
| `online_auto_confirm` | boolean | non | `false` |  |
| `online_lead_minutes` | integer | non | `120` |  |
| `online_days` | integer | non | `60` |  |
| `online_message` | text | oui |  | personnel |
| `online_groups` | boolean | non | `false` |  |
| `waitlist_auto_offer` | boolean | non | `true` |  |
| `self_cancel_enabled` | boolean | non | `true` |  |
| `self_cancel_minutes` | integer | non | `120` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `online_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `reservation_settings_online_by_fkx` `btree (online_by)` ; `reservation_settings_online_token_uq` (unique) `btree (online_token)` ; `reservation_settings_organization_id_fk_idx` `btree (organization_id)` ; `reservation_settings_pkey` (clé primaire) `btree (establishment_id)`.

Contrôles : `reservation_settings_hour_ck` `CHECK (((reminder_hour >= 7) AND (reminder_hour <= 21)))` ; `reservation_settings_online_ck` `CHECK ((((online_max_covers >= 1) AND (online_max_covers <= 50)) AND ((online_lead_minutes >= 0) AND (online_lead_minutes <= 2880)) AND ((online_days >= 1) AND (online_days <= 365))))` ; `reservation_settings_self_cancel_ck` `CHECK (((self_cancel_minutes >= 0) AND (self_cancel_minutes <= 10080)))`.

<a id="t-reservation_tables"></a>

### reservation_tables

Tables attribuées à une réservation, sur un créneau (début compris, fin non comprise).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `reservation_id` | uuid | non |  |  |
| `table_id` | uuid | non |  |  |
| `starts_at` | timestamptz | non |  |  |
| `ends_at` | timestamptz | non |  |  |
| `released_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, reservation_id` → reservations(organization_id, id), suppression en cascade ; `organization_id, table_id` → floor_items(organization_id, id), suppression aucune action ; `reservation_id` → reservations(id), suppression en cascade ; `table_id` → floor_items(id), suppression refusée.

Index : `reservation_tables_establishment_id_fk_idx` `btree (establishment_id)` ; `reservation_tables_no_overlap` `gist (table_id, tstzrange(starts_at, ends_at, '[)'::text)) WHERE (released_at IS NULL)` ; `reservation_tables_organization_id_fk_idx` `btree (organization_id)` ; `reservation_tables_pkey` (clé primaire) `btree (id)` ; `reservation_tables_res_idx` `btree (reservation_id)` ; `reservation_tables_table_idx` `btree (table_id, starts_at)`.

Contrôles : `reservation_tables_range_ck` `CHECK ((ends_at > starts_at))`.

<a id="t-reservation_waitlist"></a>

### reservation_waitlist

Liste d'attente des réservations (v0.162) : une place libérée est proposée automatiquement.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `day` | date | non |  |  |
| `time_from` | text | non |  |  |
| `time_to` | text | non |  |  |
| `covers` | integer | non |  |  |
| `name` | text | non |  | personnel |
| `phone` | text | oui |  | personnel |
| `email` | text | oui |  | personnel |
| `note` | text | oui |  | personnel |
| `status` | text | non | `'en_attente'::text` |  |
| `offered_at` | timestamptz | oui |  |  |
| `offered_from_reservation_id` | uuid | oui |  |  |
| `offered_time` | text | oui |  |  |
| `reservation_id` | uuid | oui |  |  |
| `closed_at` | timestamptz | oui |  |  |
| `close_reason` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `offered_from_reservation_id` → reservations(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, offered_from_reservation_id` → reservations(organization_id, id), suppression mise à vide ; `organization_id, reservation_id` → reservations(organization_id, id), suppression mise à vide ; `reservation_id` → reservations(id), suppression mise à vide.

Index : `reservation_waitlist_created_by_fkx` `btree (created_by)` ; `reservation_waitlist_day_idx` `btree (organization_id, establishment_id, day)` ; `reservation_waitlist_establishment_id_fk_idx` `btree (establishment_id)` ; `reservation_waitlist_offered_from_reservation_id_fk_idx` `btree (offered_from_reservation_id)` ; `reservation_waitlist_pkey` (clé primaire) `btree (id)` ; `reservation_waitlist_reservation_id_fk_idx` `btree (reservation_id)`.

Contrôles : `reservation_waitlist_contact_ck` `CHECK (((phone IS NOT NULL) OR (email IS NOT NULL)))` ; `reservation_waitlist_covers_ck` `CHECK (((covers >= 1) AND (covers <= 500)))` ; `reservation_waitlist_offered_time_ck` `CHECK (((offered_time IS NULL) OR (offered_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `reservation_waitlist_status_ck` `CHECK ((status = ANY (ARRAY['en_attente'::text, 'proposee'::text, 'convertie'::text, 'annulee'::text])))` ; `reservation_waitlist_time_ck` `CHECK (((time_from ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (time_to ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (time_to >= time_from)))`.

Déclencheurs : `reservation_waitlist_normalize_contacts`.

<a id="t-reservations"></a>

### reservations

Réservation.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `service_id` | uuid | oui |  |  |
| `customer_id` | uuid | oui |  |  |
| `day` | date | non |  |  |
| `time` | text | non |  |  |
| `starts_at` | timestamptz | non |  |  |
| `ends_at` | timestamptz | non |  |  |
| `covers` | integer | non |  |  |
| `status` | text | non | `'confirmee'::text` |  |
| `source` | text | non | `'telephone'::text` |  |
| `name` | text | non |  | personnel |
| `phone` | text | oui |  | personnel |
| `email` | text | oui |  | personnel |
| `request` | text | oui |  | personnel |
| `internal_note` | text | oui |  | personnel |
| `arrived_at` | timestamptz | oui |  |  |
| `finished_at` | timestamptz | oui |  |  |
| `cancelled_at` | timestamptz | oui |  |  |
| `cancel_reason` | text | oui |  | personnel |
| `confirmation_sent_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `reminder_sent_at` | timestamptz | oui |  |  |
| `external_ref` | text | oui |  |  |
| `manage_token` | text | non | `(replace((gen_random_uuid())::text, '-'::text, ''::text) \|\| replace((gen_random_uuid())::text, '-'::text, ''::text))` | secret |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `customer_id` → customers(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, customer_id` → customers(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, service_id` → reservation_services(organization_id, id), suppression mise à vide ; `service_id` → reservation_services(id), suppression mise à vide.

Index : `reservations_created_by_fkx` `btree (created_by)` ; `reservations_customer_idx` `btree (customer_id)` ; `reservations_day_idx` `btree (organization_id, establishment_id, day)` ; `reservations_establishment_id_fk_idx` `btree (establishment_id)` ; `reservations_external_ref_uq` (unique) `btree (establishment_id, source, external_ref) WHERE (external_ref IS NOT NULL)` ; `reservations_id_org_uq` (unique) `btree (id, organization_id)` ; `reservations_manage_token_uq` (unique) `btree (manage_token)` ; `reservations_pkey` (clé primaire) `btree (id)` ; `reservations_service_id_fk_idx` `btree (service_id)`.

Contrôles : `reservations_covers_ck` `CHECK (((covers >= 1) AND (covers <= 500)))` ; `reservations_source_ck` `CHECK ((source = ANY (ARRAY['telephone'::text, 'sur_place'::text, 'email'::text, 'site'::text, 'reseaux'::text, 'google'::text, 'thefork'::text, 'opentable'::text, 'digichef'::text, 'autre'::text])))` ; `reservations_status_ck` `CHECK ((status = ANY (ARRAY['en_attente'::text, 'confirmee'::text, 'arrivee'::text, 'terminee'::text, 'no_show'::text, 'annulee'::text])))` ; `reservations_time_ck` `CHECK ((("time" ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (ends_at > starts_at)))`.

Déclencheurs : `reservations_normalize_contacts`.

<a id="t-review_autopublish"></a>

### review_autopublish

Publication automatique des réponses aux avis Google (v0.132, ADR-141) : par établissement et par note, désactivée par défaut (sans ligne : rien n'est publié).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `levels` | jsonb | non |  |  |
| `enabled_by` | uuid | oui |  |  |
| `enabled_at` | timestamptz | oui |  |  |
| `confirmation` | text | oui |  |  |
| `paused_reason` | text | oui |  | personnel |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `enabled_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `review_autopublish_enabled_by_fkx` `btree (enabled_by)` ; `review_autopublish_organization_id_fk_idx` `btree (organization_id)` ; `review_autopublish_pkey` (clé primaire) `btree (establishment_id)` ; `review_autopublish_updated_by_fkx` `btree (updated_by)`.

<a id="t-review_platform_ratings"></a>

### review_platform_ratings

Relevé de note par plateforme et par jour : recopié (« saisie ») ou lu chez Google (« google »).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `platform` | text | non |  |  |
| `recorded_on` | date | non |  |  |
| `rating` | numeric(2,1) | non |  |  |
| `review_count` | integer | oui |  |  |
| `origin` | text | non |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `review_platform_ratings_created_by_fkx` `btree (created_by)` ; `review_platform_ratings_day_uq` (unique) `btree (establishment_id, platform, recorded_on)` ; `review_platform_ratings_org_idx` `btree (organization_id)` ; `review_platform_ratings_pkey` (clé primaire) `btree (id)`.

Contrôles : `review_platform_ratings_count_ck` `CHECK (((review_count IS NULL) OR (review_count >= 0)))` ; `review_platform_ratings_origin_ck` `CHECK ((origin = ANY (ARRAY['saisie'::text, 'google'::text])))` ; `review_platform_ratings_platform_ck` `CHECK ((platform = ANY (ARRAY['google'::text, 'tripadvisor'::text, 'thefork'::text, 'facebook'::text, 'yelp'::text, 'ubereats'::text, 'deliveroo'::text])))` ; `review_platform_ratings_rating_ck` `CHECK (((rating >= (1)::numeric) AND (rating <= (5)::numeric)))`.

<a id="t-review_platforms"></a>

### review_platforms

« Mes notes partout » (v0.383) : page et lien « laisser un avis » de l'établissement sur chaque plateforme.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `platform` | text | non |  |  |
| `page_url` | text | oui |  |  |
| `review_url` | text | oui |  |  |
| `in_qr` | boolean | non | `true` |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `review_platforms_establishment_id_platform_pk` (clé primaire) `btree (establishment_id, platform)` ; `review_platforms_org_idx` `btree (organization_id)` ; `review_platforms_updated_by_fkx` `btree (updated_by)`.

Contrôles : `review_platforms_platform_ck` `CHECK ((platform = ANY (ARRAY['google'::text, 'tripadvisor'::text, 'thefork'::text, 'facebook'::text, 'yelp'::text, 'ubereats'::text, 'deliveroo'::text])))`.

<a id="t-review_publications"></a>

### review_publications

Publication d'une réponse sur Google (une ligne par avis au plus : jamais deux publications).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `review_id` | uuid | non |  |  |
| `status` | text | non |  |  |
| `rating` | integer | non |  |  |
| `text` | text | non |  |  |
| `scheduled_for` | timestamptz | oui |  |  |
| `attempts` | integer | non | `0` |  |
| `next_attempt_at` | timestamptz | oui |  |  |
| `last_error` | text | oui |  |  |
| `blocked_words` | jsonb | oui |  |  |
| `published_at` | timestamptz | oui |  |  |
| `google_reply_state` | text | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `requested_by` | uuid | oui |  |  |
| `replaces` | text | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, review_id` → reviews(organization_id, id), suppression en cascade ; `requested_by` → users(id), suppression mise à vide ; `review_id` → reviews(id), suppression en cascade.

Index : `review_publications_due_idx` `btree (status, next_attempt_at)` ; `review_publications_establishment_id_fk_idx` `btree (establishment_id)` ; `review_publications_organization_id_fk_idx` `btree (organization_id)` ; `review_publications_pkey` (clé primaire) `btree (id)` ; `review_publications_requested_by_fkx` `btree (requested_by)` ; `review_publications_review_uq` (unique) `btree (review_id)`.

Contrôles : `review_publications_status_ck` `CHECK ((status = ANY (ARRAY['scheduled'::text, 'publishing'::text, 'published'::text, 'failed'::text, 'blocked'::text, 'cancelled'::text, 'skipped'::text])))`.

<a id="t-review_qr_scans"></a>

### review_qr_scans

Scans du QR code « équilibré » par jour et plateforme de destination.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `day` | date | non |  |  |
| `platform` | text | non |  |  |
| `scans` | integer | non | `0` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `review_qr_scans_establishment_id_day_platform_pk` (clé primaire) `btree (establishment_id, day, platform)` ; `review_qr_scans_org_idx` `btree (organization_id)`.

<a id="t-reviews"></a>

### reviews

Avis client saisi, importé ou lu chez Google (v0.132) ; réponse publiée sur Google seulement par la publication automatique (ADR-141).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `source` | text | non |  |  |
| `reviewed_on` | date | non |  |  |
| `rating` | integer | non |  |  |
| `author` | text | oui |  | personnel |
| `text` | text | oui |  |  |
| `url` | text | oui |  |  |
| `fingerprint` | text | non |  |  |
| `reply_text` | text | oui |  |  |
| `replied_at` | timestamptz | oui |  |  |
| `replied_by` | uuid | oui |  |  |
| `internal_note` | text | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `assigned_to` | uuid | oui |  |  |
| `assigned_at` | timestamptz | oui |  |  |
| `assigned_by` | uuid | oui |  |  |
| `rule_action` | text | oui |  |  |
| `alerted_at` | timestamptz | oui |  |  |
| `external_id` | text | oui |  |  |
| `external_name` | text | oui |  |  |
| `external_updated_at` | timestamptz | oui |  |  |
| `reply_origin` | text | oui |  |  |
| `photos` | jsonb | oui |  | personnel |

Clés étrangères : `assigned_by` → users(id), suppression mise à vide ; `assigned_to` → users(id), suppression mise à vide ; `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `replied_by` → users(id), suppression aucune action.

Index : `reviews_assigned_by_fkx` `btree (assigned_by)` ; `reviews_assigned_idx` `btree (organization_id, assigned_to) WHERE (assigned_to IS NOT NULL)` ; `reviews_assigned_to_fkx` `btree (assigned_to)` ; `reviews_created_by_fkx` `btree (created_by)` ; `reviews_est_day_idx` `btree (establishment_id, reviewed_on)` ; `reviews_external_uq` (unique) `btree (establishment_id, source, external_id) WHERE (external_id IS NOT NULL)` ; `reviews_fingerprint_uq` (unique) `btree (establishment_id, fingerprint)` ; `reviews_id_org_uq` (unique) `btree (id, organization_id)` ; `reviews_organization_id_fk_idx` `btree (organization_id)` ; `reviews_pkey` (clé primaire) `btree (id)` ; `reviews_replied_by_fkx` `btree (replied_by)`.

Contrôles : `reviews_rating_ck` `CHECK (((rating >= 1) AND (rating <= 5)))` ; `reviews_reply_origin_ck` `CHECK (((reply_origin IS NULL) OR (reply_origin = ANY (ARRAY['manuel'::text, 'google'::text, 'auto'::text]))))` ; `reviews_rule_action_ck` `CHECK (((rule_action IS NULL) OR (rule_action = ANY (ARRAY['remercier'::text, 'remercier_inviter'::text, 'demander_retour'::text, 'transmettre'::text, 'alerte'::text]))))` ; `reviews_source_ck` `CHECK ((source = ANY (ARRAY['google'::text, 'tripadvisor'::text, 'thefork'::text, 'facebook'::text, 'yelp'::text, 'ubereats'::text, 'deliveroo'::text, 'direct'::text, 'autre'::text])))`.

<a id="t-seo_listings"></a>

### seo_listings

Présence sur un annuaire : vérifiée par une personne (aucune API d'annuaire n'est reliée).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `directory` | text | non |  |  |
| `url` | text | oui |  |  |
| `status` | text | non |  |  |
| `nap_hash` | text | oui |  | secret |
| `checked_by` | uuid | oui |  |  |
| `checked_at` | timestamptz | non | `now()` |  |
| `hours_hash` | text | oui |  | secret |
| `mismatches` | text[] | non | `'{}'::text[]` |  |

Clés étrangères : `checked_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `seo_listings_checked_by_fkx` `btree (checked_by)` ; `seo_listings_est_dir_uq` (unique) `btree (establishment_id, directory)` ; `seo_listings_org_idx` `btree (organization_id)` ; `seo_listings_pkey` (clé primaire) `btree (id)`.

Contrôles : `seo_listings_status_ck` `CHECK ((status = ANY (ARRAY['en_ligne'::text, 'absent'::text, 'non_concerne'::text])))`.

<a id="t-seo_profiles"></a>

### seo_profiles

Référencement (v0.112) : fiche publique d'un établissement, source unique des informations à reprendre partout (Google, Apple Plans, Bing, TheFork, Tripadvisor, réseaux, site, assistants IA).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `description` | text | oui |  |  |
| `cuisines` | text[] | non | `'{}'::text[]` |  |
| `price_range` | text | oui |  |  |
| `phone` | text | oui |  | personnel |
| `email` | text | oui |  | personnel |
| `website` | text | oui |  |  |
| `menu_url` | text | oui |  |  |
| `links` | jsonb | non | `'{}'::jsonb` |  |
| `keywords` | text[] | non | `'{}'::text[]` |  |
| `updated_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `public_slug` | text | oui |  |  |
| `public_enabled` | boolean | non | `false` |  |
| `weekly_done` | jsonb | non | `'{}'::jsonb` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `seo_profiles_est_uq` (unique) `btree (establishment_id)` ; `seo_profiles_org_idx` `btree (organization_id)` ; `seo_profiles_pkey` (clé primaire) `btree (id)` ; `seo_profiles_public_slug_uq` (unique) `btree (public_slug)` ; `seo_profiles_updated_by_fkx` `btree (updated_by)`.

Contrôles : `seo_profiles_price_ck` `CHECK (((price_range IS NULL) OR (price_range = ANY (ARRAY['€'::text, '€€'::text, '€€€'::text, '€€€€'::text]))))`.

Déclencheurs : `seo_profiles_normalize_contacts`.

<a id="t-social_posts"></a>

### social_posts

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `visual_id` | uuid | oui |  |  |
| `source` | text | non |  |  |
| `source_key` | text | oui |  |  |
| `networks` | text[] | non |  |  |
| `caption` | text | non |  |  |
| `scheduled_at` | timestamptz | non |  |  |
| `status` | text | non |  |  |
| `image_mime` | text | oui |  |  |
| `image` | bytea | oui |  | personnel |
| `image_format` | text | oui |  |  |
| `public_token` | text | non |  | secret |
| `approved_by` | uuid | oui |  |  |
| `approved_at` | timestamptz | oui |  |  |
| `published_at` | timestamptz | oui |  |  |
| `attempts` | integer | non | `0` |  |
| `last_error` | text | oui |  |  |
| `external` | jsonb | non | `'{}'::jsonb` |  |
| `stats` | jsonb | non | `'{}'::jsonb` |  |
| `stats_at` | timestamptz | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `kind` | text | non | `'post'::text` |  |
| `media_ids` | uuid[] | non | `'{}'::uuid[]` |  |
| `video_id` | uuid | oui |  |  |

Clés étrangères : `approved_by` → users(id), suppression mise à vide ; `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, video_id` → social_videos(organization_id, id), suppression aucune action ; `organization_id, visual_id` → studio_visuals(organization_id, id), suppression mise à vide ; `video_id` → social_videos(id), suppression refusée ; `visual_id` → studio_visuals(id), suppression mise à vide.

Index : `social_posts_approved_by_fkx` `btree (approved_by)` ; `social_posts_cal_idx` `btree (organization_id, establishment_id, scheduled_at)` ; `social_posts_created_by_fkx` `btree (created_by)` ; `social_posts_due_idx` `btree (status, scheduled_at)` ; `social_posts_establishment_id_fk_idx` `btree (establishment_id)` ; `social_posts_id_org_uq` (unique) `btree (id, organization_id)` ; `social_posts_pkey` (clé primaire) `btree (id)` ; `social_posts_source_uq` (unique) `btree (establishment_id, source, source_key) WHERE (source_key IS NOT NULL)` ; `social_posts_token_uq` (unique) `btree (public_token)` ; `social_posts_video_idx` `btree (video_id)` ; `social_posts_visual_id_fk_idx` `btree (visual_id)`.

Contrôles : `social_posts_caption_ck` `CHECK (((char_length(caption) >= 0) AND (char_length(caption) <= 2200)))` ; `social_posts_format_ck` `CHECK (((image_format IS NULL) OR (image_format = ANY (ARRAY['carre'::text, 'portrait'::text, 'facebook'::text, 'story'::text]))))` ; `social_posts_image_ck` `CHECK ((((image IS NULL) = (image_mime IS NULL)) AND ((image_mime IS NULL) OR (image_mime = 'image/png'::text))))` ; `social_posts_kind_ck` `CHECK (((kind = ANY (ARRAY['post'::text, 'carrousel'::text, 'story'::text, 'reel'::text])) AND (cardinality(media_ids) <= 10) AND ((kind <> 'carrousel'::text) OR (cardinality(media_ids) >= 2)) AND ((kind = 'reel'::text) = (video_id IS NOT NULL))))` ; `social_posts_networks_ck` `CHECK (((networks <@ ARRAY['instagram'::text, 'facebook'::text]) AND (cardinality(networks) >= 1)))` ; `social_posts_source_ck` `CHECK ((source = ANY (ARRAY['manuel'::text, 'menu_du_jour'::text, 'evenement'::text, 'fermeture'::text, 'avis'::text, 'photo'::text, 'campagne'::text, 'meilleures_ventes'::text, 'saison'::text])))` ; `social_posts_status_ck` `CHECK ((status = ANY (ARRAY['a_valider'::text, 'planifie'::text, 'publie'::text, 'partiel'::text, 'echec'::text, 'annule'::text])))`.

<a id="t-social_settings"></a>

### social_settings

Réglages de publication automatique d'un établissement : quelles sources génèrent des publications (menu du jour, événements et fermetures exceptionnelles, beaux avis), à quelle heure, sur quels réseaux, avec ou sans…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `networks` | text[] | non | `ARRAY['instagram'::text, 'facebook'::text]` |  |
| `require_approval` | boolean | non | `true` |  |
| `auto_menu` | boolean | non | `false` |  |
| `menu_time` | text | non | `'11:00'::text` |  |
| `auto_events` | boolean | non | `false` |  |
| `event_time` | text | non | `'18:00'::text` |  |
| `closure_days_before` | integer | non | `3` |  |
| `auto_reviews` | boolean | non | `false` |  |
| `review_min_rating` | integer | non | `5` |  |
| `review_time` | text | non | `'17:30'::text` |  |
| `hashtags` | text | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `max_posts_per_day` | integer | non | `2` |  |
| `repeat_days` | integer | non | `14` |  |
| `auto_best_times` | boolean | non | `false` |  |
| `auto_photos` | boolean | non | `false` |  |
| `photos_per_week` | integer | non | `3` |  |
| `photo_time` | text | non | `'12:00'::text` | personnel |
| `competitors` | text[] | non | `'{}'::text[]` |  |
| `auto_networks` | text[] | non | `ARRAY['instagram'::text, 'facebook'::text]` |  |
| `auto_weekdays` | int4[] | non | `'{}'::integer[]` |  |
| `src_photos` | boolean | non | `true` |  |
| `src_closures` | boolean | non | `true` |  |
| `src_best_sellers` | boolean | non | `true` |  |
| `src_seasonal` | boolean | non | `true` |  |
| `src_reviews` | boolean | non | `false` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `social_settings_org_idx` `btree (organization_id)` ; `social_settings_pkey` (clé primaire) `btree (establishment_id)` ; `social_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `social_settings_auto_ck` `CHECK (((auto_networks <@ ARRAY['instagram'::text, 'facebook'::text]) AND (cardinality(auto_networks) >= 1) AND (auto_weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7])))` ; `social_settings_days_ck` `CHECK (((closure_days_before >= 0) AND (closure_days_before <= 14)))` ; `social_settings_networks_ck` `CHECK (((networks <@ ARRAY['instagram'::text, 'facebook'::text]) AND (cardinality(networks) >= 1)))` ; `social_settings_photos_ck` `CHECK ((((photos_per_week >= 1) AND (photos_per_week <= 7)) AND (photo_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `social_settings_rating_ck` `CHECK (((review_min_rating >= 4) AND (review_min_rating <= 5)))` ; `social_settings_repeat_ck` `CHECK ((((max_posts_per_day >= 1) AND (max_posts_per_day <= 5)) AND ((repeat_days >= 0) AND (repeat_days <= 90))))` ; `social_settings_times_ck` `CHECK (((menu_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (event_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text) AND (review_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))`.

<a id="t-social_video_parts"></a>

### social_video_parts

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `video_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `idx` | integer | non |  |  |
| `data` | bytea | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `organization_id, video_id` → social_videos(organization_id, id), suppression en cascade ; `video_id` → social_videos(id), suppression en cascade.

Index : `social_video_parts_org_idx` `btree (organization_id)` ; `social_video_parts_video_id_idx_pk` (clé primaire) `btree (video_id, idx)`.

<a id="t-social_videos"></a>

### social_videos

Vidéos des reels (v0.637, audit Marketing lot 4) : envoyées par morceaux de 4 Mo (limite des envois du site), gardées dans la base le temps de la publication puis effacées (`purgedAt`) ; Meta lit la vidéo par son adre…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `file_name` | text | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `parts` | integer | non |  |  |
| `seconds` | integer | oui |  |  |
| `status` | text | non | `'envoi'::text` |  |
| `public_token` | text | non |  | secret |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `ready_at` | timestamptz | oui |  |  |
| `purged_at` | timestamptz | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `social_videos_created_by_idx` `btree (created_by)` ; `social_videos_establishment_idx` `btree (establishment_id)` ; `social_videos_id_org_uq` (unique) `btree (id, organization_id)` ; `social_videos_org_idx` `btree (organization_id, establishment_id)` ; `social_videos_pkey` (clé primaire) `btree (id)` ; `social_videos_token_uq` (unique) `btree (public_token)`.

Contrôles : `social_videos_mime_ck` `CHECK ((mime = ANY (ARRAY['video/mp4'::text, 'video/quicktime'::text])))` ; `social_videos_size_ck` `CHECK ((((size >= 1) AND (size <= 104857600)) AND ((parts >= 1) AND (parts <= 30))))` ; `social_videos_status_ck` `CHECK ((status = ANY (ARRAY['envoi'::text, 'pret'::text, 'efface'::text])))`.

<a id="t-studio_brands"></a>

### studio_brands

Charte graphique d'un établissement pour le Studio : couleurs, police, nom affiché, compte Instagram, contact, logo.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `display_name` | text | oui |  | personnel |
| `handle` | text | oui |  |  |
| `contact` | text | oui |  | personnel |
| `background` | text | non | `'#1f2a24'::text` |  |
| `primary` | text | non | `'#d9a441'::text` |  |
| `text` | text | non | `'#fbf7ee'::text` |  |
| `font` | text | non | `'classique'::text` |  |
| `logo_mime` | text | oui |  |  |
| `logo` | bytea | oui |  |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `poster_font` | text | oui |  |  |
| `poster_font_titre` | text | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `studio_brands_org_idx` `btree (organization_id)` ; `studio_brands_pkey` (clé primaire) `btree (establishment_id)` ; `studio_brands_updated_by_fkx` `btree (updated_by)`.

Contrôles : `studio_brands_colors_ck` `CHECK (((background ~ '^#[0-9a-f]{6}$'::text) AND ("primary" ~ '^#[0-9a-f]{6}$'::text) AND (text ~ '^#[0-9a-f]{6}$'::text)))` ; `studio_brands_font_ck` `CHECK ((font = ANY (ARRAY['classique'::text, 'moderne'::text, 'elegant'::text])))` ; `studio_brands_logo_ck` `CHECK ((((logo IS NULL) = (logo_mime IS NULL)) AND ((logo_mime IS NULL) OR (logo_mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))))`.

<a id="t-studio_visuals"></a>

### studio_visuals

Visuel enregistré : modèle (menu du jour, plat, événement, avis), format (carré, portrait, story, Facebook), contenu saisi et photo éventuelle.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `template` | text | non |  |  |
| `format` | text | non |  |  |
| `title` | text | non |  |  |
| `content` | jsonb | non |  |  |
| `caption` | text | oui |  |  |
| `photo_mime` | text | oui |  |  |
| `photo` | bytea | oui |  | personnel |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `studio_visuals_created_by_fkx` `btree (created_by)` ; `studio_visuals_est_idx` `btree (organization_id, establishment_id, updated_at)` ; `studio_visuals_establishment_id_fk_idx` `btree (establishment_id)` ; `studio_visuals_id_org_uq` (unique) `btree (id, organization_id)` ; `studio_visuals_pkey` (clé primaire) `btree (id)`.

Contrôles : `studio_visuals_format_ck` `CHECK ((format = ANY (ARRAY['carre'::text, 'portrait'::text, 'story'::text, 'facebook'::text])))` ; `studio_visuals_photo_ck` `CHECK ((((photo IS NULL) = (photo_mime IS NULL)) AND ((photo_mime IS NULL) OR (photo_mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))))` ; `studio_visuals_template_ck` `CHECK ((template = ANY (ARRAY['menu_du_jour'::text, 'plat'::text, 'evenement'::text, 'avis'::text])))`.

<a id="t-whatsapp_sends"></a>

### whatsapp_sends

Message WhatsApp automatique (modèle validé par Meta) à un client d'accord : file d'envoi et historique.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `batch_id` | uuid | non |  |  |
| `customer_id` | uuid | oui |  |  |
| `phone` | text | non |  | personnel |
| `template` | text | non |  |  |
| `language` | text | non |  |  |
| `params` | jsonb | non | `'[]'::jsonb` |  |
| `status` | text | non | `'en_attente'::text` |  |
| `message_id` | text | oui |  |  |
| `error` | text | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `sent_at` | timestamptz | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression mise à vide ; `customer_id` → customers(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, customer_id` → customers(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `whatsapp_sends_created_by_fkx` `btree (created_by)` ; `whatsapp_sends_customer_idx` `btree (customer_id)` ; `whatsapp_sends_est_idx` `btree (establishment_id, created_at)` ; `whatsapp_sends_org_idx` `btree (organization_id)` ; `whatsapp_sends_pending_idx` `btree (status, created_at)` ; `whatsapp_sends_pkey` (clé primaire) `btree (id)`.

Contrôles : `whatsapp_sends_status_ck` `CHECK ((status = ANY (ARRAY['en_attente'::text, 'envoye'::text, 'echec'::text, 'annule'::text])))`.

<a id="t-whatsapp_settings"></a>

### whatsapp_settings

WhatsApp d'un établissement (v0.447, Marketing › WhatsApp) : numéro pour le bouton « Écrire sur WhatsApp » (gratuit) et, en option, compte WhatsApp Business Platform (API Cloud de Meta) du restaurant pour les envois a…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `contact_phone` | text | oui |  | personnel |
| `waba_id` | text | oui |  |  |
| `phone_number_id` | text | oui |  |  |
| `token_enc` | text | oui |  | secret |
| `connected_at` | timestamptz | oui |  |  |
| `monthly_cap` | integer | non | `500` |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `whatsapp_settings_org_idx` `btree (organization_id)` ; `whatsapp_settings_pkey` (clé primaire) `btree (establishment_id)` ; `whatsapp_settings_updated_by_fkx` `btree (updated_by)`.

Contrôles : `whatsapp_settings_cap_ck` `CHECK (((monthly_cap >= 1) AND (monthly_cap <= 10000)))` ; `whatsapp_settings_phone_ck` `CHECK (((contact_phone IS NULL) OR (contact_phone ~ '^[1-9][0-9]{7,14}$'::text)))`.

<a id="t-xiaohongshu_posts"></a>

### xiaohongshu_posts

Publications Xiaohongshu préparées par ALTAIR et publiées à la main par une personne (v0.791).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `source` | text | non | `'manuel'::text` |  |
| `source_key` | text | oui |  |  |
| `label` | text | non |  |  |
| `title` | text | non |  |  |
| `body` | text | non |  | personnel |
| `french` | text | oui |  |  |
| `hashtags` | text[] | non | `'{}'::text[]` |  |
| `media_ids` | uuid[] | non |  |  |
| `scheduled_at` | timestamptz | non |  |  |
| `status` | text | non |  |  |
| `remind_at` | timestamptz | oui |  |  |
| `published_at` | timestamptz | oui |  |  |
| `comments_at` | timestamptz | oui |  |  |
| `comments_step` | smallint | non | `0` |  |
| `comments_due` | boolean | non | `false` |  |
| `views` | integer | oui |  |  |
| `likes` | integer | oui |  |  |
| `saves` | integer | oui |  |  |
| `comments` | integer | oui |  |  |
| `stats_at` | timestamptz | oui |  |  |
| `approved_by` | uuid | oui |  |  |
| `created_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `approved_by` → users(id), suppression mise à vide ; `created_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `xiaohongshu_posts_approved_by_idx` `btree (approved_by)` ; `xiaohongshu_posts_cal_idx` `btree (organization_id, establishment_id, scheduled_at)` ; `xiaohongshu_posts_comments_idx` `btree (comments_at) WHERE (comments_at IS NOT NULL)` ; `xiaohongshu_posts_created_by_idx` `btree (created_by)` ; `xiaohongshu_posts_establishment_idx` `btree (establishment_id)` ; `xiaohongshu_posts_pkey` (clé primaire) `btree (id)` ; `xiaohongshu_posts_remind_idx` `btree (remind_at) WHERE (remind_at IS NOT NULL)` ; `xiaohongshu_posts_source_uq` (unique) `btree (establishment_id, source, source_key) WHERE (source_key IS NOT NULL)`.

Contrôles : `xiaohongshu_posts_kind_ck` `CHECK ((kind = ANY (ARRAY['plat'::text, 'menu'::text, 'soiree'::text, 'fermeture'::text, 'ambiance'::text])))` ; `xiaohongshu_posts_media_ck` `CHECK (((cardinality(media_ids) >= 1) AND (cardinality(media_ids) <= 18)))` ; `xiaohongshu_posts_source_ck` `CHECK ((source = ANY (ARRAY['manuel'::text, 'photo'::text, 'fermeture'::text, 'menu'::text, 'instagram'::text])))` ; `xiaohongshu_posts_stats_ck` `CHECK (((COALESCE(views, 0) >= 0) AND (COALESCE(likes, 0) >= 0) AND (COALESCE(saves, 0) >= 0) AND (COALESCE(comments, 0) >= 0)))` ; `xiaohongshu_posts_status_ck` `CHECK ((status = ANY (ARRAY['a_valider'::text, 'prete'::text, 'programmee'::text, 'publiee'::text, 'annulee'::text])))` ; `xiaohongshu_posts_text_ck` `CHECK ((((char_length(title) >= 1) AND (char_length(title) <= 20)) AND ((char_length(body) >= 1) AND (char_length(body) <= 1000)) AND (cardinality(hashtags) <= 10)))`.

<a id="t-xiaohongshu_profiles"></a>

### xiaohongshu_profiles

Xiaohongshu (v0.791) : compte relié (un lien de profil par établissement, jamais de mot de passe) et réglages.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `establishment_id` | uuid | non |  |  |
| `organization_id` | uuid | non |  |  |
| `account_name` | text | oui |  |  |
| `account_key` | text | oui |  |  |
| `linked_at` | timestamptz | oui |  |  |
| `linked_by` | uuid | oui |  |  |
| `auto_photos` | boolean | non | `false` |  |
| `auto_closures` | boolean | non | `false` |  |
| `auto_menus` | boolean | non | `false` |  |
| `auto_instagram` | boolean | non | `false` |  |
| `auto_since` | timestamptz | oui |  |  |
| `remind_publish` | boolean | non | `true` |  |
| `remind_comments` | boolean | non | `true` |  |
| `menu_zh` | boolean | non | `false` |  |
| `alipay` | boolean | non | `false` |  |
| `dish_names` | jsonb | non | `'{}'::jsonb` |  |
| `updated_by` | uuid | oui |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `auto_weekdays` | int4[] | non | `ARRAY[2, 5]` |  |
| `auto_time` | text | non | `'18:30'::text` |  |
| `auto_ready` | boolean | non | `false` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `linked_by` → users(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `updated_by` → users(id), suppression mise à vide.

Index : `xiaohongshu_profiles_account_uq` (unique) `btree (organization_id, account_key) WHERE (account_key IS NOT NULL)` ; `xiaohongshu_profiles_linked_by_idx` `btree (linked_by)` ; `xiaohongshu_profiles_org_idx` `btree (organization_id)` ; `xiaohongshu_profiles_pkey` (clé primaire) `btree (establishment_id)` ; `xiaohongshu_profiles_updated_by_idx` `btree (updated_by)`.

Contrôles : `xiaohongshu_profiles_auto_ck` `CHECK ((((cardinality(auto_weekdays) >= 1) AND (cardinality(auto_weekdays) <= 7)) AND (auto_weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]) AND (auto_time ~ '^([01][0-9]\|2[0-3]):[0-5][0-9]$'::text)))` ; `xiaohongshu_profiles_link_ck` `CHECK (((account_key IS NULL) = (account_name IS NULL)))`.

<a id="outils"></a>

## Outils et automatisations

Mail, automatisations, intelligence, intégrations, documents.

| Table | Rôle | Colonnes | Isolation |
|---|---|---|---|
| [ai_conversations](#t-ai_conversations) | Assistant IA (lot IA) : conversations d'une personne, en lecture seule sur les données qu'elle peut déjà consulter. | 6 | RLS par organisation |
| [ai_messages](#t-ai_messages) | Messages : question, réponse, outils de calcul utilisés (sources) et coût estimé en dollars (tarif public du modèle). | 11 | RLS par organisation |
| [automation_approvals](#t-automation_approvals) | Situations à valider avant envoi (v0.167) : une règle avec « validation » les dépose ici pour la personne chargée de valider ; une fois validée, chaque destinataire est prévenu (avec ses propres droits). | 15 | RLS par organisation |
| [automation_drafts](#t-automation_drafts) | Brouillons préparés par une automatisation (v0.88) : rien n'est créé dans les modules (commandes, avoirs, maintenance) tant qu'une personne n'a pas validé ; la création se fait alors par le service existant, avec les… | 18 | RLS par organisation |
| [automation_occurrences](#t-automation_occurrences) | Occurrences déjà traitées par une règle qui prépare : la même occurrence ne donne jamais deux brouillons. | 6 | RLS par organisation |
| [automation_pending](#t-automation_pending) | Première détection d'une situation par une règle avec délai (v0.167) : signalée seulement si elle dure encore après le délai. | 6 | RLS par organisation |
| [automation_rules](#t-automation_rules) | — | 18 | RLS par organisation |
| [automation_runs](#t-automation_runs) | Journal des déclenchements : une situation n'est signalée qu'une fois par jour, par règle et par personne. | 10 | RLS par organisation |
| [automation_settings](#t-automation_settings) | Arrêt d'urgence : tant qu'il est actif, aucune règle ne tourne. | 5 | RLS par organisation |
| [business_document_versions](#t-business_document_versions) | Fichiers remplacés d'un document (lot 12) : le fichier en cours reste sur business_documents ; chaque remplacement y range l'ancien. | 12 | RLS par organisation |
| [business_documents](#t-business_documents) | Documents de l'établissement et leurs échéances (lot 8, étape 2) : assurances, bail, licences, contrôles, contrats. | 28 | RLS par organisation |
| [directory_contacts](#t-directory_contacts) | Annuaire de l'établissement (Administratif, v0.801) : prestataires et numéros utiles. | 18 | RLS par organisation |
| [email_attachments](#t-email_attachments) | Pièces jointes de la file d'e-mails (PDF seulement, 5 Mo au plus) : contenu vidé après l'envoi (purgeSentAttachments). | 7 | RLS par organisation |
| [email_outbox](#t-email_outbox) | E-mails à envoyer (notifications, invitations, signatures) : file d'attente et historique. | 17 | RLS par organisation |
| [feedback_comments](#t-feedback_comments) | Échanges d'une demande : messages du restaurant (commentaire), réponses de l'équipe ALTAIR (reponse), changements de statut. | 9 | RLS par organisation |
| [feedback_items](#t-feedback_items) | Idées, demandes de modification, problèmes et questions envoyés à l'équipe ALTAIR depuis n'importe quel écran (v0.800). | 23 | RLS par organisation |
| [feedback_pulses](#t-feedback_pulses) | Micro-question après usage (« Cela vous a fait gagner du temps ? | 8 | RLS par organisation |
| [feedback_testers](#t-feedback_testers) | Programme « Testeurs ALTAIR » : personnes volontaires pour essayer les nouveautés avant tout le monde et donner leur avis. | 3 | RLS par organisation |
| [feedback_votes](#t-feedback_votes) | Ancienne boîte à idées interne (retirée le 05/12/2026) : une voix par personne et par idée ; plus écrite depuis la v0.800. | 3 | RLS par organisation |
| [integration_connections](#t-integration_connections) | — | 14 | RLS par organisation |
| [integration_sync_runs](#t-integration_sync_runs) | Historique des synchronisations d'un connecteur (ALTAIR Connect) : une ligne par lecture, manuelle ou automatique. | 11 | RLS par organisation |
| [mail_accounts](#t-mail_accounts) | Boîte mail reliée (Gmail par OAuth, lecture seule ; Outlook à venir). | 15 | RLS par organisation |
| [mail_documents](#t-mail_documents) | Pièce jointe gardée (PDF ou photo, 4,5 Mo au plus) d'un e-mail : facture, devis ou attestation détectés. | 28 | RLS par organisation |
| [mail_messages](#t-mail_messages) | E-mail reçu dans une boîte reliée (copie en lecture : rien n'est modifié ni supprimé dans Gmail). | 17 | RLS par organisation |

<a id="t-ai_conversations"></a>

### ai_conversations

Assistant IA (lot IA) : conversations d'une personne, en lecture seule sur les données qu'elle peut déjà consulter.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `title` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `ai_conversations_id_org_uq` (unique) `btree (id, organization_id)` ; `ai_conversations_pkey` (clé primaire) `btree (id)` ; `ai_conversations_user_id_fkx` `btree (user_id)` ; `ai_conversations_user_idx` `btree (organization_id, user_id, updated_at)`.

<a id="t-ai_messages"></a>

### ai_messages

Messages : question, réponse, outils de calcul utilisés (sources) et coût estimé en dollars (tarif public du modèle).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `conversation_id` | uuid | non |  |  |
| `role` | text | non |  |  |
| `content` | text | non |  |  |
| `tools` | jsonb | non | `'[]'::jsonb` |  |
| `model` | text | oui |  |  |
| `input_tokens` | integer | non | `0` |  |
| `output_tokens` | integer | non | `0` |  |
| `cost_usd` | numeric(12,6) | non | `'0'::numeric` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `conversation_id` → ai_conversations(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, conversation_id` → ai_conversations(organization_id, id), suppression en cascade.

Index : `ai_messages_conv_idx` `btree (conversation_id, created_at)` ; `ai_messages_org_idx` `btree (organization_id, created_at)` ; `ai_messages_pkey` (clé primaire) `btree (id)`.

Contrôles : `ai_messages_role_ck` `CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text])))`.

<a id="t-automation_approvals"></a>

### automation_approvals

Situations à valider avant envoi (v0.167) : une règle avec « validation » les dépose ici pour la personne chargée de valider ; une fois validée, chaque destinataire est prévenu (avec ses propres droits).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `rule_id` | uuid | non |  |  |
| `approver_id` | uuid | non |  |  |
| `day` | date | non |  |  |
| `item_key` | text | non |  |  |
| `title` | text | non |  |  |
| `detail` | text | oui |  |  |
| `href` | text | oui |  |  |
| `status` | text | non | `'pending'::text` |  |
| `decided_by` | uuid | oui |  |  |
| `decided_at` | timestamptz | oui |  |  |
| `reason` | text | oui |  | personnel |
| `delivered` | integer | non | `0` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `approver_id` → users(id), suppression aucune action ; `decided_by` → users(id), suppression aucune action ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, rule_id` → automation_rules(organization_id, id), suppression en cascade ; `rule_id` → automation_rules(id), suppression en cascade.

Index : `automation_approvals_approver_id_fkx` `btree (approver_id)` ; `automation_approvals_decided_by_fkx` `btree (decided_by)` ; `automation_approvals_once_uq` (unique) `btree (rule_id, day, item_key)` ; `automation_approvals_org_idx` `btree (organization_id, status, created_at)` ; `automation_approvals_pkey` (clé primaire) `btree (id)`.

Contrôles : `automation_approvals_reason_ck` `CHECK (((status <> 'rejected'::text) OR (reason IS NOT NULL)))` ; `automation_approvals_status_ck` `CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))`.

<a id="t-automation_drafts"></a>

### automation_drafts

Brouillons préparés par une automatisation (v0.88) : rien n'est créé dans les modules (commandes, avoirs, maintenance) tant qu'une personne n'a pas validé ; la création se fait alors par le service existant, avec les…

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `rule_id` | uuid | oui |  |  |
| `rule_name` | text | non |  |  |
| `kind` | text | non |  |  |
| `title` | text | non |  |  |
| `summary` | text | oui |  |  |
| `payload` | jsonb | non |  |  |
| `source_href` | text | oui |  |  |
| `prepared_for` | uuid | non |  |  |
| `status` | text | non | `'pending'::text` |  |
| `decided_by` | uuid | oui |  |  |
| `decided_at` | timestamptz | oui |  |  |
| `discard_reason` | text | oui |  | personnel |
| `result_entity_type` | text | oui |  |  |
| `result_entity_id` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `decided_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `organization_id, rule_id` → automation_rules(organization_id, id), suppression mise à vide ; `prepared_for` → users(id), suppression aucune action ; `rule_id` → automation_rules(id), suppression mise à vide.

Index : `automation_drafts_decided_by_fkx` `btree (decided_by)` ; `automation_drafts_est_idx` `btree (organization_id, establishment_id, status)` ; `automation_drafts_establishment_id_fk_idx` `btree (establishment_id)` ; `automation_drafts_id_org_uq` (unique) `btree (id, organization_id)` ; `automation_drafts_org_idx` `btree (organization_id, status, created_at)` ; `automation_drafts_pkey` (clé primaire) `btree (id)` ; `automation_drafts_prepared_for_fkx` `btree (prepared_for)` ; `automation_drafts_rule_id_fk_idx` `btree (rule_id)`.

Contrôles : `automation_drafts_discarded_ck` `CHECK (((status <> 'discarded'::text) OR (discard_reason IS NOT NULL)))` ; `automation_drafts_kind_ck` `CHECK ((kind = ANY (ARRAY['purchase_order'::text, 'credit_request'::text, 'maintenance_request'::text])))` ; `automation_drafts_status_ck` `CHECK ((status = ANY (ARRAY['pending'::text, 'validated'::text, 'discarded'::text, 'expired'::text])))` ; `automation_drafts_validated_ck` `CHECK (((status <> 'validated'::text) OR ((decided_by IS NOT NULL) AND (result_entity_type IS NOT NULL))))`.

<a id="t-automation_occurrences"></a>

### automation_occurrences

Occurrences déjà traitées par une règle qui prépare : la même occurrence ne donne jamais deux brouillons.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `rule_id` | uuid | non |  |  |
| `occurrence_key` | text | non |  |  |
| `draft_id` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `draft_id` → automation_drafts(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, draft_id` → automation_drafts(organization_id, id), suppression en cascade ; `organization_id, rule_id` → automation_rules(organization_id, id), suppression en cascade ; `rule_id` → automation_rules(id), suppression en cascade.

Index : `automation_occurrences_draft_id_fk_idx` `btree (draft_id)` ; `automation_occurrences_org_key_idx` `btree (organization_id, occurrence_key)` ; `automation_occurrences_pkey` (clé primaire) `btree (id)` ; `automation_occurrences_uq` (unique) `btree (rule_id, occurrence_key)`.

<a id="t-automation_pending"></a>

### automation_pending

Première détection d'une situation par une règle avec délai (v0.167) : signalée seulement si elle dure encore après le délai.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `rule_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `item_key` | text | non |  |  |
| `first_seen_at` | timestamptz | non |  |  |
| `last_seen_at` | timestamptz | non |  |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `organization_id, rule_id` → automation_rules(organization_id, id), suppression en cascade ; `rule_id` → automation_rules(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `automation_pending_org_idx` `btree (organization_id)` ; `automation_pending_rule_id_user_id_item_key_pk` (clé primaire) `btree (rule_id, user_id, item_key)` ; `automation_pending_user_id_fkx` `btree (user_id)`.

<a id="t-automation_rules"></a>

### automation_rules

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `name` | text | non |  |  |
| `trigger` | text | non |  |  |
| `min_severity` | text | non | `'warning'::text` |  |
| `recipient_ids` | jsonb | non | `'[]'::jsonb` |  |
| `by_email` | boolean | non | `false` |  |
| `enabled` | boolean | non | `true` |  |
| `last_triggered_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `action` | text | non | `'notify'::text` |  |
| `params` | jsonb | non | `'{}'::jsonb` |  |
| `conditions` | jsonb | non | `'{}'::jsonb` |  |
| `delay_minutes` | integer | non | `0` |  |
| `approver_id` | uuid | oui |  |  |

Clés étrangères : `approver_id` → users(id), suppression mise à vide ; `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `automation_rules_approver_id_fkx` `btree (approver_id)` ; `automation_rules_created_by_fkx` `btree (created_by)` ; `automation_rules_establishment_id_fk_idx` `btree (establishment_id)` ; `automation_rules_id_org_uq` (unique) `btree (id, organization_id)` ; `automation_rules_org_idx` `btree (organization_id, enabled)` ; `automation_rules_pkey` (clé primaire) `btree (id)`.

Contrôles : `automation_rules_action_ck` `CHECK ((action = ANY (ARRAY['notify'::text, 'draft_purchase_order'::text, 'draft_credit_request'::text, 'draft_maintenance_request'::text])))` ; `automation_rules_delay_ck` `CHECK (((delay_minutes >= 0) AND (delay_minutes <= 10080)))` ; `automation_rules_severity_ck` `CHECK ((min_severity = ANY (ARRAY['warning'::text, 'danger'::text])))`.

<a id="t-automation_runs"></a>

### automation_runs

Journal des déclenchements : une situation n'est signalée qu'une fois par jour, par règle et par personne.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `rule_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `day` | date | non |  |  |
| `item_key` | text | non |  |  |
| `title` | text | non |  |  |
| `href` | text | oui |  |  |
| `emailed` | boolean | non | `false` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `organization_id, rule_id` → automation_rules(organization_id, id), suppression en cascade ; `rule_id` → automation_rules(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `automation_runs_once_uq` (unique) `btree (rule_id, user_id, day, item_key)` ; `automation_runs_org_idx` `btree (organization_id, created_at)` ; `automation_runs_pkey` (clé primaire) `btree (id)` ; `automation_runs_user_id_fkx` `btree (user_id)`.

<a id="t-automation_settings"></a>

### automation_settings

Arrêt d'urgence : tant qu'il est actif, aucune règle ne tourne.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `paused` | boolean | non | `false` |  |
| `paused_reason` | text | oui |  | personnel |
| `paused_by` | uuid | oui |  |  |
| `paused_at` | timestamptz | oui |  |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `paused_by` → users(id), suppression aucune action.

Index : `automation_settings_paused_by_fkx` `btree (paused_by)` ; `automation_settings_pkey` (clé primaire) `btree (organization_id)`.

<a id="t-business_document_versions"></a>

### business_document_versions

Fichiers remplacés d'un document (lot 12) : le fichier en cours reste sur business_documents ; chaque remplacement y range l'ancien.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `document_id` | uuid | non |  |  |
| `version_no` | integer | non |  |  |
| `file_name` | text | non |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `data` | bytea | non |  |  |
| `sha256` | text | non |  |  |
| `uploaded_at` | timestamptz | oui |  |  |
| `replaced_by` | uuid | oui |  |  |
| `replaced_at` | timestamptz | non | `now()` |  |

Clés étrangères : `document_id` → business_documents(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, document_id` → business_documents(organization_id, id), suppression aucune action ; `replaced_by` → users(id), suppression mise à vide.

Index : `business_document_versions_pkey` (clé primaire) `btree (id)` ; `business_document_versions_replaced_by_fkx` `btree (replaced_by)` ; `business_document_versions_sha_idx` `btree (organization_id, sha256)` ; `business_document_versions_uq` (unique) `btree (document_id, version_no)`.

Contrôles : `business_document_versions_size_ck` `CHECK ((size <= 5242880))`.

<a id="t-business_documents"></a>

### business_documents

Documents de l'établissement et leurs échéances (lot 8, étape 2) : assurances, bail, licences, contrôles, contrats.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `category` | text | non |  |  |
| `title` | text | non |  |  |
| `party` | text | oui |  |  |
| `reference` | text | oui |  |  |
| `issued_on` | date | oui |  |  |
| `expires_on` | date | oui |  |  |
| `reminder_days` | integer | non | `30` |  |
| `annual_cost` | numeric(19,4) | oui |  |  |
| `notes` | text | oui |  | personnel |
| `file_name` | text | oui |  |  |
| `mime` | text | oui |  |  |
| `size` | integer | oui |  |  |
| `data` | bytea | oui |  |  |
| `sha256` | text | oui |  |  |
| `replaced_by_id` | uuid | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `file_version` | integer | oui |  |  |
| `notice_on` | date | oui |  |  |
| `sensitivity` | text | non | `'normal'::text` |  |
| `duplicate_of_id` | uuid | oui |  |  |
| `checklist_code` | text | oui |  |  |
| `content_text` | text | oui |  | personnel |
| `content_version` | integer | oui |  |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `duplicate_of_id` → business_documents(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression refusée ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, duplicate_of_id` → business_documents(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression aucune action ; `organization_id, replaced_by_id` → business_documents(organization_id, id), suppression mise à vide ; `replaced_by_id` → business_documents(id), suppression mise à vide.

Index : `business_documents_checklist_uq` (unique) `btree (organization_id, establishment_id, checklist_code) WHERE ((checklist_code IS NOT NULL) AND (checklist_code !~~ 'serie_%'::text) AND (archived_at IS NULL))` ; `business_documents_created_by_fkx` `btree (created_by)` ; `business_documents_duplicate_of_id_fk_idx` `btree (duplicate_of_id)` ; `business_documents_establishment_id_fk_idx` `btree (establishment_id)` ; `business_documents_id_org_uq` (unique) `btree (id, organization_id)` ; `business_documents_org_idx` `btree (organization_id, establishment_id, expires_on)` ; `business_documents_pkey` (clé primaire) `btree (id)` ; `business_documents_replaced_by_id_fk_idx` `btree (replaced_by_id)` ; `business_documents_sha_idx` `btree (organization_id, sha256)`.

Contrôles : `business_documents_notice_ck` `CHECK (((notice_on IS NULL) OR (expires_on IS NULL) OR (notice_on <= expires_on)))` ; `business_documents_reminder_ck` `CHECK (((reminder_days >= 0) AND (reminder_days <= 365)))` ; `business_documents_sensitivity_ck` `CHECK ((sensitivity = ANY (ARRAY['normal'::text, 'confidentiel'::text, 'restreint'::text])))` ; `business_documents_size_ck` `CHECK (((size IS NULL) OR (size <= 5242880)))`.

<a id="t-directory_contacts"></a>

### directory_contacts

Annuaire de l'établissement (Administratif, v0.801) : prestataires et numéros utiles.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | non |  |  |
| `name` | text | non |  | personnel |
| `trade` | text | non |  |  |
| `contact_name` | text | oui |  | personnel |
| `phone` | text | oui |  | personnel |
| `email` | text | oui |  | personnel |
| `siret` | text | oui |  |  |
| `address_line` | text | oui |  | personnel |
| `postal_code` | text | oui |  | personnel |
| `city` | text | oui |  | personnel |
| `note` | text | oui |  | personnel |
| `urgent` | boolean | non | `false` |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_by` | uuid | non |  |  |
| `updated_at` | timestamptz | non | `now()` |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `created_by` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `directory_contacts_created_by_fkx` `btree (created_by)` ; `directory_contacts_est_idx` `btree (organization_id, establishment_id)` ; `directory_contacts_establishment_fkx` `btree (establishment_id)` ; `directory_contacts_pkey` (clé primaire) `btree (id)`.

<a id="t-email_attachments"></a>

### email_attachments

Pièces jointes de la file d'e-mails (PDF seulement, 5 Mo au plus) : contenu vidé après l'envoi (purgeSentAttachments).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `file_name` | text | non |  |  |
| `mime` | text | non | `'application/pdf'::text` |  |
| `content` | bytea | oui |  |  |
| `size` | integer | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade.

Index : `email_attachments_id_org_uq` (unique) `btree (id, organization_id)` ; `email_attachments_org_idx` `btree (organization_id, created_at)` ; `email_attachments_pkey` (clé primaire) `btree (id)`.

Contrôles : `email_attachments_mime_ck` `CHECK ((mime = ANY (ARRAY['application/pdf'::text, 'image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))` ; `email_attachments_size_ck` `CHECK (((size >= 0) AND (size <= 5242880)))`.

<a id="t-email_outbox"></a>

### email_outbox

E-mails à envoyer (notifications, invitations, signatures) : file d'attente et historique.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `kind` | text | non |  |  |
| `to_email` | text | non |  | personnel |
| `subject` | text | non |  |  |
| `text` | text | non |  |  |
| `signature_request_id` | uuid | oui |  |  |
| `status` | text | non | `'en_attente'::text` |  |
| `attempts` | integer | non | `0` |  |
| `last_error` | text | oui |  |  |
| `sent_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `list_unsubscribe` | text | oui |  |  |
| `next_attempt_at` | timestamptz | oui |  |  |
| `attachment_id` | uuid | oui |  |  |
| `via` | text | oui |  |  |
| `tracking_pixel` | text | oui |  |  |

Clés étrangères : `attachment_id` → email_attachments(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, attachment_id` → email_attachments(organization_id, id), suppression mise à vide.

Index : `email_outbox_attachment_id_fk_idx` `btree (attachment_id)` ; `email_outbox_id_org_uq` (unique) `btree (id, organization_id)` ; `email_outbox_pending_idx` `btree (organization_id, status)` ; `email_outbox_pkey` (clé primaire) `btree (id)` ; `email_outbox_queue_idx` `btree (created_at) WHERE (status = 'en_attente'::text)`.

Contrôles : `email_outbox_kind_ck` `CHECK ((kind ~ '^\S{1,80}$'::text))` ; `email_outbox_status_ck` `CHECK ((status = ANY (ARRAY['en_attente'::text, 'envoye'::text, 'echec'::text])))` ; `email_outbox_via_ck` `CHECK (((via IS NULL) OR (via = 'plateforme'::text)))`.

<a id="t-feedback_comments"></a>

### feedback_comments

Échanges d'une demande : messages du restaurant (commentaire), réponses de l'équipe ALTAIR (reponse), changements de statut.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `feedback_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `kind` | text | non | `'commentaire'::text` |  |
| `body` | text | oui |  | personnel |
| `from_status` | text | oui |  |  |
| `to_status` | text | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `feedback_id` → feedback_items(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, feedback_id` → feedback_items(organization_id, id), suppression en cascade ; `user_id` → users(id), suppression aucune action.

Index : `feedback_comments_item_idx` `btree (feedback_id, created_at)` ; `feedback_comments_organization_id_fk_idx` `btree (organization_id)` ; `feedback_comments_pkey` (clé primaire) `btree (id)` ; `feedback_comments_user_id_fkx` `btree (user_id)`.

Contrôles : `feedback_comments_from_status_ck` `CHECK (((from_status IS NULL) OR (from_status = ANY (ARRAY['recue'::text, 'etude'::text, 'prevue'::text, 'en_cours'::text, 'livree'::text, 'pas_maintenant'::text]))))` ; `feedback_comments_kind_ck` `CHECK ((kind = ANY (ARRAY['commentaire'::text, 'reponse'::text, 'statut'::text, 'fusion'::text])))` ; `feedback_comments_to_status_ck` `CHECK (((to_status IS NULL) OR (to_status = ANY (ARRAY['recue'::text, 'etude'::text, 'prevue'::text, 'en_cours'::text, 'livree'::text, 'pas_maintenant'::text]))))`.

<a id="t-feedback_items"></a>

### feedback_items

Idées, demandes de modification, problèmes et questions envoyés à l'équipe ALTAIR depuis n'importe quel écran (v0.800).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `number` | integer | non |  |  |
| `kind` | text | non |  |  |
| `title` | text | non |  |  |
| `body` | text | oui |  | personnel |
| `module` | text | oui |  |  |
| `page_path` | text | oui |  |  |
| `app_version` | text | non |  |  |
| `author_role` | text | non |  |  |
| `user_agent` | text | oui |  | personnel |
| `screenshot` | bytea | oui |  |  |
| `screenshot_mime` | text | oui |  |  |
| `status` | text | non | `'recue'::text` |  |
| `status_note` | text | oui |  | personnel |
| `release_version` | text | oui |  |  |
| `merged_into_id` | uuid | oui |  |  |
| `author_id` | uuid | non |  |  |
| `first_response_at` | timestamptz | oui |  |  |
| `status_changed_at` | timestamptz | non | `now()` |  |
| `delivered_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |
| `establishment_id` | uuid | oui |  |  |

Clés étrangères : `author_id` → users(id), suppression aucune action ; `establishment_id` → establishments(id), suppression mise à vide ; `merged_into_id` → feedback_items(id), suppression mise à vide ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression mise à vide ; `organization_id, merged_into_id` → feedback_items(organization_id, id), suppression mise à vide.

Index : `feedback_items_author_id_fkx` `btree (author_id)` ; `feedback_items_created_idx` `btree (created_at)` ; `feedback_items_establishment_idx` `btree (establishment_id)` ; `feedback_items_id_org_uq` (unique) `btree (id, organization_id)` ; `feedback_items_merged_into_id_fk_idx` `btree (merged_into_id)` ; `feedback_items_number_uq` (unique) `btree (organization_id, number)` ; `feedback_items_org_idx` `btree (organization_id, status, created_at)` ; `feedback_items_pkey` (clé primaire) `btree (id)`.

Contrôles : `feedback_items_kind_ck` `CHECK ((kind = ANY (ARRAY['idee'::text, 'modification'::text, 'probleme'::text, 'question'::text])))` ; `feedback_items_status_ck` `CHECK ((status = ANY (ARRAY['recue'::text, 'etude'::text, 'prevue'::text, 'en_cours'::text, 'livree'::text, 'pas_maintenant'::text])))`.

<a id="t-feedback_pulses"></a>

### feedback_pulses

Micro-question après usage (« Cela vous a fait gagner du temps ?

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `module` | text | non |  |  |
| `answer` | text | non |  |  |
| `comment` | text | oui |  | personnel |
| `app_version` | text | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `feedback_pulses_once_uq` (unique) `btree (organization_id, user_id, module, app_version)` ; `feedback_pulses_org_idx` `btree (organization_id, module, created_at)` ; `feedback_pulses_pkey` (clé primaire) `btree (id)` ; `feedback_pulses_user_id_fkx` `btree (user_id)`.

Contrôles : `feedback_pulses_answer_ck` `CHECK ((answer = ANY (ARRAY['oui'::text, 'non'::text])))`.

<a id="t-feedback_testers"></a>

### feedback_testers

Programme « Testeurs ALTAIR » : personnes volontaires pour essayer les nouveautés avant tout le monde et donner leur avis.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `organization_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `organization_id` → organizations(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `feedback_testers_organization_id_user_id_pk` (clé primaire) `btree (organization_id, user_id)` ; `feedback_testers_user_id_fkx` `btree (user_id)`.

<a id="t-feedback_votes"></a>

### feedback_votes

Ancienne boîte à idées interne (retirée le 05/12/2026) : une voix par personne et par idée ; plus écrite depuis la v0.800.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `feedback_id` | uuid | non |  |  |
| `user_id` | uuid | non |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `feedback_id` → feedback_items(id), suppression en cascade ; `user_id` → users(id), suppression en cascade.

Index : `feedback_votes_feedback_id_user_id_pk` (clé primaire) `btree (feedback_id, user_id)` ; `feedback_votes_user_id_fkx` `btree (user_id)`.

<a id="t-integration_connections"></a>

### integration_connections

Rôle non décrit dans le schéma.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `provider` | text | non |  |  |
| `status` | connection_status | non | `'not_configured'::connection_status` |  |
| `last_sync_at` | timestamptz | oui |  |  |
| `last_error` | text | oui |  |  |
| `public_config` | jsonb | non | `'{}'::jsonb` |  |
| `created_at` | timestamptz | non | `now()` |  |
| `secret_enc` | text | oui |  | secret |
| `auto_sync` | boolean | non | `false` |  |
| `sync_interval_hours` | integer | non | `24` |  |
| `next_sync_at` | timestamptz | oui |  |  |
| `consecutive_failures` | integer | non | `0` |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `integration_conn_uq` (unique) `btree (organization_id, provider, establishment_id)` ; `integration_connections_establishment_id_fk_idx` `btree (establishment_id)` ; `integration_connections_pkey` (clé primaire) `btree (id)`.

Contrôles : `integration_conn_failures_ck` `CHECK ((consecutive_failures >= 0))` ; `integration_conn_interval_ck` `CHECK (((sync_interval_hours >= 1) AND (sync_interval_hours <= 168)))`.

<a id="t-integration_sync_runs"></a>

### integration_sync_runs

Historique des synchronisations d'un connecteur (ALTAIR Connect) : une ligne par lecture, manuelle ou automatique.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `provider` | text | non |  |  |
| `trigger` | text | non |  |  |
| `outcome` | text | non |  |  |
| `started_at` | timestamptz | non |  |  |
| `finished_at` | timestamptz | non |  |  |
| `counts` | jsonb | non | `'{}'::jsonb` |  |
| `errors` | jsonb | non | `'{}'::jsonb` |  |
| `user_id` | uuid | oui |  |  |

Clés étrangères : `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade ; `user_id` → users(id), suppression mise à vide.

Index : `integration_sync_runs_establishment_id_fk_idx` `btree (establishment_id)` ; `integration_sync_runs_idx` `btree (organization_id, provider, establishment_id, started_at)` ; `integration_sync_runs_pkey` (clé primaire) `btree (id)` ; `integration_sync_runs_user_id_fkx` `btree (user_id)`.

Contrôles : `integration_sync_runs_outcome_ck` `CHECK ((outcome = ANY (ARRAY['success'::text, 'partial'::text, 'error'::text])))` ; `integration_sync_runs_trigger_ck` `CHECK ((trigger = ANY (ARRAY['manual'::text, 'auto'::text])))`.

<a id="t-mail_accounts"></a>

### mail_accounts

Boîte mail reliée (Gmail par OAuth, lecture seule ; Outlook à venir).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `provider` | text | non | `'gmail'::text` |  |
| `email` | text | non |  | personnel |
| `status` | text | non | `'connected'::text` |  |
| `secret_enc` | text | oui |  | secret |
| `scopes` | jsonb | non | `'[]'::jsonb` |  |
| `cursor_ms` | text | oui |  |  |
| `last_sync_at` | timestamptz | oui |  |  |
| `next_sync_at` | timestamptz | oui |  |  |
| `consecutive_failures` | integer | non | `0` |  |
| `last_error` | text | oui |  |  |
| `connected_by` | uuid | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `connected_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, establishment_id` → establishments(organization_id, id), suppression en cascade.

Index : `mail_accounts_connected_by_fkx` `btree (connected_by)` ; `mail_accounts_email_uq` (unique) `btree (organization_id, provider, lower(email))` ; `mail_accounts_establishment_id_fk_idx` `btree (establishment_id)` ; `mail_accounts_id_org_uq` (unique) `btree (id, organization_id)` ; `mail_accounts_pkey` (clé primaire) `btree (id)`.

Contrôles : `mail_accounts_failures_ck` `CHECK ((consecutive_failures >= 0))` ; `mail_accounts_provider_ck` `CHECK ((provider = ANY (ARRAY['gmail'::text, 'outlook'::text])))` ; `mail_accounts_status_ck` `CHECK ((status = ANY (ARRAY['connected'::text, 'error'::text, 'disabled'::text])))`.

Déclencheurs : `mail_accounts_normalize_contacts`.

<a id="t-mail_documents"></a>

### mail_documents

Pièce jointe gardée (PDF ou photo, 4,5 Mo au plus) d'un e-mail : facture, devis ou attestation détectés.

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `message_id` | uuid | non |  |  |
| `establishment_id` | uuid | oui |  |  |
| `part_id` | text | non |  |  |
| `file_name` | text | oui |  |  |
| `mime` | text | non |  |  |
| `size` | integer | non |  |  |
| `data` | bytea | non |  |  |
| `sha256` | text | non |  |  |
| `kind` | text | non |  |  |
| `extracted` | jsonb | oui |  |  |
| `supplier_name` | text | oui |  |  |
| `siret` | text | oui |  |  |
| `invoice_number` | text | oui |  |  |
| `invoice_date` | date | oui |  |  |
| `amount_ht` | numeric(19,4) | oui |  |  |
| `amount_ttc` | numeric(19,4) | oui |  |  |
| `status` | text | non | `'a_verifier'::text` |  |
| `supplier_id` | uuid | oui |  |  |
| `pennylane_record_id` | uuid | oui |  |  |
| `suggested_issue_id` | uuid | oui |  |  |
| `match_reason` | text | oui |  | personnel |
| `business_document_id` | uuid | oui |  |  |
| `maintenance_invoice_id` | uuid | oui |  |  |
| `decided_by` | uuid | oui |  |  |
| `decided_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `business_document_id` → business_documents(id), suppression mise à vide ; `decided_by` → users(id), suppression mise à vide ; `establishment_id` → establishments(id), suppression mise à vide ; `maintenance_invoice_id` → maintenance_invoices(id), suppression mise à vide ; `message_id` → mail_messages(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, business_document_id` → business_documents(organization_id, id), suppression mise à vide ; `organization_id, establishment_id` → establishments(organization_id, id), suppression mise à vide ; `organization_id, maintenance_invoice_id` → maintenance_invoices(organization_id, id), suppression mise à vide ; `organization_id, message_id` → mail_messages(organization_id, id), suppression en cascade ; `organization_id, pennylane_record_id` → pennylane_records(organization_id, id), suppression mise à vide ; `organization_id, suggested_issue_id` → maintenance_issues(organization_id, id), suppression mise à vide ; `organization_id, supplier_id` → suppliers(organization_id, id), suppression mise à vide ; `pennylane_record_id` → pennylane_records(id), suppression mise à vide ; `suggested_issue_id` → maintenance_issues(id), suppression mise à vide ; `supplier_id` → suppliers(id), suppression mise à vide.

Index : `mail_documents_business_document_id_fk_idx` `btree (business_document_id)` ; `mail_documents_decided_by_fkx` `btree (decided_by)` ; `mail_documents_establishment_id_fk_idx` `btree (establishment_id)` ; `mail_documents_maintenance_invoice_id_fk_idx` `btree (maintenance_invoice_id)` ; `mail_documents_org_idx` `btree (organization_id, status, created_at)` ; `mail_documents_part_uq` (unique) `btree (message_id, part_id)` ; `mail_documents_pennylane_record_id_fk_idx` `btree (pennylane_record_id)` ; `mail_documents_pkey` (clé primaire) `btree (id)` ; `mail_documents_suggested_issue_id_fk_idx` `btree (suggested_issue_id)` ; `mail_documents_supplier_id_fk_idx` `btree (supplier_id)`.

Contrôles : `mail_documents_kind_ck` `CHECK ((kind = ANY (ARRAY['facture'::text, 'devis'::text, 'attestation'::text, 'autre'::text])))` ; `mail_documents_size_ck` `CHECK ((size <= 4718592))` ; `mail_documents_status_ck` `CHECK ((status = ANY (ARRAY['a_verifier'::text, 'verifiee'::text, 'classee'::text, 'ignoree'::text])))`.

Déclencheurs : `mail_documents_normalize_contacts`.

<a id="t-mail_messages"></a>

### mail_messages

E-mail reçu dans une boîte reliée (copie en lecture : rien n'est modifié ni supprimé dans Gmail).

| Colonne | Type | Vide permis | Défaut | Classe |
|---|---|---|---|---|
| `id` | uuid | non | `gen_random_uuid()` |  |
| `organization_id` | uuid | non |  |  |
| `account_id` | uuid | non |  |  |
| `external_id` | text | non |  |  |
| `thread_id` | text | oui |  |  |
| `from_name` | text | oui |  | personnel |
| `from_email` | text | oui |  | personnel |
| `to_text` | text | oui |  |  |
| `subject` | text | oui |  |  |
| `snippet` | text | oui |  |  |
| `body_text` | text | oui |  |  |
| `received_at` | timestamptz | non |  |  |
| `category` | text | non | `'autre'::text` |  |
| `attachment_count` | integer | non | `0` |  |
| `read_at` | timestamptz | oui |  |  |
| `archived_at` | timestamptz | oui |  |  |
| `created_at` | timestamptz | non | `now()` |  |

Clés étrangères : `account_id` → mail_accounts(id), suppression en cascade ; `organization_id` → organizations(id), suppression en cascade ; `organization_id, account_id` → mail_accounts(organization_id, id), suppression en cascade.

Index : `mail_messages_ext_uq` (unique) `btree (account_id, external_id)` ; `mail_messages_id_org_uq` (unique) `btree (id, organization_id)` ; `mail_messages_org_idx` `btree (organization_id, received_at)` ; `mail_messages_pkey` (clé primaire) `btree (id)`.

Contrôles : `mail_messages_category_ck` `CHECK ((category = ANY (ARRAY['facture'::text, 'devis'::text, 'attestation'::text, 'reservation'::text, 'commande'::text, 'autre'::text])))`.
