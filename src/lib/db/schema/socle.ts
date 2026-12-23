/**
 * Schéma de la base, socle : Comptes et sécurité, structure (organisations, sociétés, établissements, membres, réglages), file d'e-mails et documents partagés.
 * Montants : NUMERIC(19,4), jamais de flottants. Toute table métier porte `organization_id` (isolation RLS).
 */
import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  bigint,
  numeric,
  date,
  jsonb,
  uniqueIndex,
  index,
  primaryKey,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { ESTABLISHMENT_KIND_CODES, RETENTION_RULE_KEYS, sqlInList } from "../value-lists";
import { bytea, createdAt, money } from "./colonnes";
import { roleEnum } from "./commun";

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    isDemo: boolean("is_demo").notNull().default(false),
    /** Méthode de valorisation du stock (src/lib/finance/valuation.ts) : dernier_prix, cump ou fifo. */
    stockValuation: text("stock_valuation").notNull().default("dernier_prix"),
    /** Double authentification imposée aux rôles de direction (MFA_REQUIRED_ROLES) : sans elle, seul le profil reste accessible. */
    requireMfa: boolean("require_mfa").notNull().default(false),
    /** Origine de l'organisation : « inscription » = créée depuis la page publique /inscription. Vide : installation, script ou démonstration. */
    createdVia: text("created_via"),
    /** Liste « Bien démarrer » masquée par la direction (page d'accueil). */
    onboardingDismissedAt: timestamp("onboarding_dismissed_at", { withTimezone: true }),
    /** Étapes de la configuration guidée (/configuration) déclarées « pas concerné » par la direction (clés de src/lib/services/setup-guide.ts). */
    onboardingSkipped: jsonb("onboarding_skipped")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /**
     * Société de test interne (essais du porteur sur des données réelles de test), distincte de la démonstration
     * (is_demo : données fictives de scripts/seed-demo.ts) et des restaurants en production (ni l'un ni l'autre).
     */
    isTest: boolean("is_test").notNull().default(false),
    /** Organisation suspendue par la plateforme (/plateforme) : ses membres ne peuvent plus se connecter tant qu'elle n'est pas réactivée. */
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    /** Service arrêté faute d'abonnement (offre payante) : les envois et publications automatiques s'arrêtent aussi. */
    serviceStoppedAt: timestamp("service_stopped_at", { withTimezone: true }),
    /**
     * Packs de modules choisis à l'inscription (src/lib/modules/packs.ts) : « haccp », « rh », « achats ».
     * Seuls leurs écrans sont proposés ; les comptes d'avant v0.194 ont les trois.
     */
    modulePacks: jsonb("module_packs")
      .$type<string[]>()
      .notNull()
      .default(sql`'["haccp","rh","achats"]'::jsonb`),
    /**
     * Modules choisis par la direction (v0.348) : vide = compte créé par l'inscription publique dont les modules n'ont pas encore
     * été choisis ; l'accueil montre alors l'écran « Quels modules voulez-vous utiliser ? ». Comptes existants : renseigné.
     */
    modulesChosenAt: timestamp("modules_chosen_at", { withTimezone: true }).defaultNow(),
    /** Base Achats commune (v0.230) : vrai = ce compte ne reçoit que les fournisseurs de la base qui lui sont attribués (platform_supplier_assignments). */
    platformSuppliersRestricted: boolean("platform_suppliers_restricted").notNull().default(false),
    /**
     * Client supprimé par l'administrateur ALTAIR (/plateforme) : toutes ses données sont effacées, ses comptes sans autre
     * société anonymisés ; seule cette ligne reste, pour que le journal d'audit (ajout seul, chaîné) garde sa référence.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /**
     * Fermeture demandée par le propriétaire (Administration › Mes données, v0.416, AUTONOMIE-004) : le compte reste ouvert
     * 30 jours (annulable), puis le planificateur efface toutes les données comme une suppression par la plateforme.
     */
    closureRequestedAt: timestamp("closure_requested_at", { withTimezone: true }),
    closureRequestedBy: uuid("closure_requested_by"),
    createdAt: createdAt(),
  },
  (t) => [
    check("organizations_stock_valuation_ck", sql`${t.stockValuation} IN ('dernier_prix', 'cump', 'fifo')`),
    check("organizations_demo_or_test_ck", sql`NOT (${t.isDemo} AND ${t.isTest})`),
  ],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    /** Nom d'utilisateur facultatif (v0.303) : se connecter avec lui au lieu de l'e-mail. Minuscules, chiffres, point, tiret, souligné ; jamais d'arobase. */
    username: text("username"),
    displayName: text("display_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    /** Secret TOTP chiffré (AES-256-GCM, clé ALTAIR_ENCRYPTION_KEY). Présent sans totp_enabled_at = activation en attente. */
    totpSecretEnc: text("totp_secret_enc"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    /** Dernier pas de temps TOTP accepté : empêche la réutilisation d'un code. */
    totpLastStep: integer("totp_last_step"),
    passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
    /** Mot de passe choisi par un responsable (audit RH RHP-05, v0.597) : le salarié en choisit un à lui avant de signer. */
    passwordMustChange: boolean("password_must_change").notNull().default(false),
    failedLoginCount: integer("failed_login_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    /** Téléphone pour les SMS du centre de notifications (format +33…). Canal SMS simulé tant qu'aucun prestataire n'est choisi. */
    notificationPhone: text("notification_phone"),
    /** Dernière version de la page « Nouveautés » consultée (pastille de la barre latérale, suit le compte d'un appareil à l'autre). */
    seenRelease: text("seen_release"),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** Super-administrateur de la plateforme : accès à la console /plateforme (comptes, inscriptions, suspensions), jamais aux données métier des autres organisations. */
    platformAdmin: boolean("platform_admin").notNull().default(false),
    /**
     * Responsable des achats de la plateforme (v0.226, centrale d'achat) : gère la base Achats commune (/plateforme/achats)
     * copiée à chaque inscription Achats, sans aucun autre accès de l'administration ALTAIR. Donné par un super-administrateur.
     */
    platformPurchasing: boolean("platform_purchasing").notNull().default(false),
    // Équipe Admin ALTAIR par pôle (platform_haccp, _rh, _marketing, _clients ; v0.234-v0.307) retirée en v0.525 (audit admin AD-07).
    /** Compte créé par l'inscription publique dont l'adresse e-mail n'est pas encore confirmée : connexion refusée tant que c'est vrai. */
    emailVerificationPending: boolean("email_verification_pending").notNull().default(false),
    /**
     * Organisation qui a créé le compte (installation, invitation, accès salarié). Un compte n'est jamais rattaché à une autre
     * organisation : celle qui l'a créé a pu choisir son mot de passe. Vide : compte créé par un script de la plateforme.
     */
    createdByOrganizationId: uuid("created_by_organization_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`),
    uniqueIndex("users_username_lower_uq").on(sql`lower(${t.username})`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 du jeton ; le jeton brut n'est jamais stocké. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    /** Session d'assistance (/plateforme) : l'administrateur ALTAIR connecté sur le compte de ce client (2 h au plus, bandeau « Quitter »). */
    impersonatorUserId: uuid("impersonator_user_id").references(() => users.id, { onDelete: "cascade" }),
    /**
     * Compte administrateur ALTAIR (page « Appareils connectés ») : dernière activité, écrite au plus toutes les 5 minutes,
     * et appareil connu qui a ouvert la session. Null pour les autres comptes ou une session plus ancienne.
     */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    deviceId: uuid("device_id").references((): AnyPgColumn => knownDevices.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_device_id_fk_idx").on(t.deviceId)],
);

/**
 * Appareils déjà connus d'un compte (alerte de connexion depuis un nouvel appareil, ADR-181). Un appareil = un navigateur
 * qui garde le cookie « appareil » (jeton aléatoire, seule son empreinte SHA-256 est stockée). Aucune position, aucune empreinte
 * matérielle : seulement le navigateur et le système lus dans l'en-tête User-Agent, et la dernière adresse IP.
 */
export const knownDevices = pgTable(
  "known_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    /** Ex. « Chrome sur Windows » (déduit de l'en-tête User-Agent). */
    label: text("label").notNull(),
    lastIp: text("last_ip"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    /** Date de l'e-mail d'alerte envoyé à la première connexion depuis cet appareil (null = aucun, ex. tout premier appareil du compte). */
    alertedAt: timestamp("alerted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("known_devices_uq").on(t.userId, t.tokenHash),
    index("known_devices_user_idx").on(t.userId, t.lastSeenAt),
  ],
);

/**
 * Journal des consultations sensibles (P0 §24, ADR-182) : qui a ouvert une page de finances, de banque, de salaires ou de
 * documents confidentiels, et quand. Une ligne par personne et par page au plus toutes les heures. Lu dans Administration.
 */
export const sensitiveViews = pgTable(
  "sensitive_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Droit qui protège la page (finance.view, team.sensitive…). */
    area: text("area").notNull(),
    path: text("path").notNull(),
    viewedAt: timestamp("viewed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("sensitive_views_org_idx").on(t.organizationId, t.viewedAt),
    index("sensitive_views_user_idx").on(t.organizationId, t.userId, t.path, t.viewedAt),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    role: roleEnum("role").notNull(),
    /** true = accès à tous les établissements ; false = limité à membership_establishments */
    allEstablishments: boolean("all_establishments").notNull().default(true),
    /** Accès ajoutés ou retirés à cette personne par le propriétaire, en plus des droits de son rôle (codes de permission). */
    permissionsAdded: text("permissions_added")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    permissionsRemoved: text("permissions_removed")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /**
     * Accès ouvert par un groupe d'établissements d'Admin ALTAIR (v0.343) : géré par la plateforme (établissements recalculés,
     * retiré avec le dernier groupe). Faux : accès donné par le restaurant lui-même, jamais modifié par un groupe.
     */
    viaGroup: boolean("via_group").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("memberships_user_org_uq").on(t.userId, t.organizationId)],
);

/**
 * Groupe d'établissements (v0.343, Admin ALTAIR) : l'administrateur réunit des établissements, même de comptes clients
 * différents, et donne à leurs gérants un seul identifiant qui les ouvre tous (rôle Directeur, limité à ces établissements).
 * Niveau plateforme : pas d'organization_id, lu et écrit sans isolation (ADR-180) par le seul super-administrateur.
 */
export const establishmentGroups = pgTable("establishment_groups", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const establishmentGroupEstablishments = pgTable(
  "establishment_group_establishments",
  {
    /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => establishmentGroups.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references((): AnyPgColumn => establishments.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.establishmentId] }),
    index("establishment_group_establishments_est_idx").on(t.establishmentId),
  ],
);

export const establishmentGroupManagers = pgTable(
  "establishment_group_managers",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => establishmentGroups.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index("establishment_group_managers_user_idx").on(t.userId)],
);

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    legalName: text("legal_name").notNull(),
    legalForm: text("legal_form"),
    siren: text("siren"),
    vatNumber: text("vat_number"),
    isHolding: boolean("is_holding").notNull().default(false),
    /** Mentions employeur des documents RH (lot 4, étape 4) : représentant, caisses, service de santé au travail. */
    hrSettings: jsonb("hr_settings").$type<{
      representativeName?: string;
      representativeTitle?: string;
      representativeCivility?: string;
      rcsCity?: string;
      urssafNumber?: string;
      mobilityArea?: string;
      registeredAddress?: string;
      urssaf?: string;
      pensionFund?: string;
      healthInsurer?: string;
      welfareFund?: string;
      occupationalHealth?: string;
      urssafCode?: string;
      occupationalHealthCode?: string;
      videoSurveillance?: string;
    }>(),
    /**
     * Paramètres de l'impôt sur les sociétés estimé (vue Bénéfice, FIN-PROFIT-002), à valider par l'expert-comptable.
     * Null : valeurs par défaut (15 % jusqu'à 42 500 € puis 25 %, art. 219 CGI). Montants et taux en chaînes décimales.
     */
    /**
     * Calendrier fiscal et social (v0.162, /conformite/calendrier) : mois de clôture de l'exercice (1 à 12), impôt sur les sociétés,
     * jour de dépôt de la DSN choisi (5 ou 15). Null : « Donnée manquante » ; règles à faire valider par l'expert-comptable.
     */
    calendarSettings: jsonb("calendar_settings").$type<{
      fiscalYearEndMonth: number | null;
      corporateTax: boolean | null;
      dsnDay: 5 | 15 | null;
    }>(),
    taxSettings: jsonb("tax_settings").$type<{
      reducedRateEligible: boolean;
      reducedRatePct: string;
      reducedThreshold: string;
      normalRatePct: string;
      sourceNote: string | null;
      updatedAt: string;
    }>(),
    createdAt: createdAt(),
  },
  (t) => [check("companies_siren_ck", sql`${t.siren} IS NULL OR ${t.siren} ~ '^[0-9]{9}$'`)],
);

/** Participations entre sociétés (ex. holding AJM → filiales). */
export const companyHoldings = pgTable(
  "company_holdings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    parentCompanyId: uuid("parent_company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    childCompanyId: uuid("child_company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    ownershipPct: numeric("ownership_pct", { precision: 7, scale: 4 }).notNull(),
    since: date("since"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("holdings_pair_uq").on(t.parentCompanyId, t.childCompanyId),
    check("holdings_pct_ck", sql`${t.ownershipPct} > 0 AND ${t.ownershipPct} <= 100`),
    check("holdings_self_ck", sql`${t.parentCompanyId} <> ${t.childCompanyId}`),
  ],
);

export const establishments = pgTable(
  "establishments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("restaurant").$type<(typeof ESTABLISHMENT_KIND_CODES)[number]>(),
    /** Type de restaurant (v0.270 : gastronomique, brasserie, fast-food…), réglé par Admin ALTAIR : choisit les fonds d'affiche reçus. */
    restaurantStyle: text("restaurant_style"),
    addressLine: text("address_line"),
    postalCode: text("postal_code"),
    city: text("city"),
    siret: text("siret"),
    /** Coordonnées de l'établissement (v0.348, saisies à l'inscription) : l'annuaire public ne les publie pas. */
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    /** Code APE au format NN.NNL (ex. 56.10A). */
    apeCode: text("ape_code"),
    /** Convention collective choisie par le restaurateur (IDCC à 4 chiffres, ex. 1979 HCR) : à confirmer avec l'expert-comptable. */
    idcc: text("idcc"),
    country: text("country").notNull().default("FR"),
    timezone: text("timezone").notNull().default("Europe/Paris"),
    currency: text("currency").notNull().default("EUR"),
    /** Bande d'heures (lissage annuel, v0.241) : salariés payés sur leur contrat, écarts cumulés dans un compteur remis à 0 au 1er janvier. */
    hourBank: boolean("hour_bank").notNull().default(false),
    /** Absences en favori au planning (v0.318) : glissées sur la grille comme un shift prédéfini. Par défaut : repos hebdomadaire. */
    planningFavoriteAbsences: text("planning_favorite_absences")
      .array()
      .notNull()
      .default(sql`ARRAY['repos_hebdo']::text[]`),
    /** Envoi automatique du planning à signer (v0.322) : « semaine » (chaque lundi, la semaine passée), « mois » (le 1er, le mois passé) ; vide = à la main. */
    planningSignatureAuto: text("planning_signature_auto"),
    /** Début de la dernière période envoyée automatiquement (évite un double envoi). */
    planningSignatureAutoLast: date("planning_signature_auto_last", { mode: "string" }),
    createdAt: createdAt(),
    /**
     * Météo du planning (v0.446) : lieu météo de l'établissement (« 48.8566,2.3522 », 4 décimales, clé de `weather_places`),
     * trouvé par le planificateur à partir de l'adresse ; `weatherAddress` = adresse géocodée (une adresse modifiée relance la
     * recherche). Null = pas encore trouvé ou adresse incomplète : le planning n'affiche rien.
     */
    weatherPlace: text("weather_place"),
    weatherAddress: text("weather_address"),
  },
  (t) => [
    index("establishments_org_idx").on(t.organizationId),
    check(
      "establishments_signature_auto_ck",
      sql`${t.planningSignatureAuto} IS NULL OR ${t.planningSignatureAuto} IN ('semaine', 'mois')`,
    ),
    check("establishments_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(ESTABLISHMENT_KIND_CODES))})`),
  ],
);

export const membershipEstablishments = pgTable(
  "membership_establishments",
  {
    /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.membershipId, t.establishmentId] })],
);

/** Journal d'audit append-only (aucune mise à jour/suppression applicative). */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: text("ip"),
    /**
     * Adresse IP effacée après 1 an (choix du porteur du 16/12/2026, v0.498) : la seule modification permise sur le journal,
     * par `altair_audit_erase_ips` en base. `contentHash` = empreinte de la ligne sans l'IP, calculée juste avant
     * l'effacement sur une ligne vérifiée intacte : la vérification du journal la contrôle à la place de `rowHash`.
     */
    ipErasedAt: timestamp("ip_erased_at", { withTimezone: true }),
    contentHash: text("content_hash"),
    /**
     * Contexte de l'événement (TRA-003), posé par `writeAudit` : établissement concerné (sans clé étrangère : le journal
     * survit à la suppression d'un établissement et n'est jamais modifié), motif saisi, canal (« web », « systeme »…) et
     * navigateur de la personne. Les lignes antérieures les ont vides (empreintes inchangées).
     */
    establishmentId: uuid("establishment_id"),
    reason: text("reason"),
    source: text("source"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    /**
     * Chaînage d'empreintes (TRA-001) : posés par le déclencheur `altair_audit_chain` en base, jamais par l'application.
     * Une chaîne par organisation (« plateforme » sans organisation) ; chaque ligne porte l'empreinte de la précédente.
     */
    chainKey: text("chain_key"),
    chainSeq: bigint("chain_seq", { mode: "number" }),
    prevHash: text("prev_hash"),
    rowHash: text("row_hash"),
  },
  (t) => [
    index("audit_org_idx").on(t.organizationId, t.createdAt),
    index("audit_org_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
    uniqueIndex("audit_chain_idx").on(t.chainKey, t.chainSeq),
    // Historique d'une fiche (v0.462) : tous les événements d'un objet, du plus récent au plus ancien.
    index("audit_log_entity_idx").on(t.organizationId, t.entityType, t.entityId, t.createdAt),
  ],
);

/**
 * Contrôle de la chaîne du journal d'audit chaque nuit (v0.462, lot 2 Base de données, ADR-289) : une ligne par
 * organisation et par contrôle. La dernière ligne vue (numéro + empreinte complète) est gardée pour voir, au contrôle
 * suivant, si des lignes ont disparu à la fin de la chaîne (ce que la vérification seule ne voit pas). L'application n'y fait qu'ajouter.
 */
/**
 * Durées de conservation (lot 3 Base de données, ADR-290) : fiche gardée au-delà de sa durée, avec le motif écrit par un
 * responsable (litige en cours…). Tant qu'elle existe, l'effacement de la nuit passe cette fiche.
 */
export const retentionHolds = pgTable(
  "retention_holds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ruleKey: text("rule_key").$type<(typeof RETENTION_RULE_KEYS)[number]>().notNull(),
    entityId: uuid("entity_id").notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("retention_holds_uq").on(t.organizationId, t.ruleKey, t.entityId),
    index("retention_holds_created_by_idx").on(t.createdBy),
    check("retention_holds_reason_ck", sql`length(btrim(${t.reason})) BETWEEN 3 AND 500`),
    check("retention_holds_rule_key_ck", sql`${t.ruleKey} IN (${sql.raw(sqlInList(RETENTION_RULE_KEYS))})`),
  ],
);

/**
 * Suivi d'une règle de conservation par organisation : premier et dernier préavis (30 jours au moins avant tout effacement),
 * dernier passage et nombre de fiches traitées.
 */
export const retentionStates = pgTable(
  "retention_states",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ruleKey: text("rule_key").$type<(typeof RETENTION_RULE_KEYS)[number]>().notNull(),
    firstNoticeAt: timestamp("first_notice_at", { withTimezone: true }),
    lastNoticeAt: timestamp("last_notice_at", { withTimezone: true }),
    lastNoticeCount: integer("last_notice_count").notNull().default(0),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastApplied: integer("last_applied").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("retention_states_uq").on(t.organizationId, t.ruleKey),
    check("retention_states_rule_key_ck", sql`${t.ruleKey} IN (${sql.raw(sqlInList(RETENTION_RULE_KEYS))})`),
  ],
);

/**
 * Garde de la base (lot 6 Base de données, v0.497, ADR-308) : une ligne par contrôle de nuit. Tables de la plateforme (aucune
 * organisation) : cloisonnement des restaurants, rôle d'isolation, délai des requêtes, croissance anormale d'une table.
 */
export const dbGuardRuns = pgTable(
  "db_guard_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    ok: boolean("ok").notNull(),
    /** Problèmes de sécurité (cloisonnement, rôle) : un seul suffit à déclencher l'alerte. */
    problems: jsonb("problems").$type<string[]>().notNull().default([]),
    /** Points à regarder sans urgence (croissance, délai des requêtes). */
    warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
    tables: integer("tables").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
  },
  (t) => [index("db_guard_runs_checked_idx").on(t.checkedAt), check("db_guard_runs_tables_ck", sql`${t.tables} >= 0`)],
);

/** Taille et lignes de chaque table, une mesure par jour (croissance sur 7 et 30 jours). */
export const dbTableStats = pgTable(
  "db_table_stats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    day: date("day").notNull(),
    tableName: text("table_name").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    rows: bigint("rows", { mode: "number" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("db_table_stats_day_table_uq").on(t.day, t.tableName),
    index("db_table_stats_table_idx").on(t.tableName, t.day),
    check("db_table_stats_name_ck", sql`${t.tableName} ~ '^[a-z][a-z0-9_]{0,62}$'`),
    check("db_table_stats_bytes_ck", sql`${t.bytes} >= 0 AND ${t.rows} >= 0`),
  ],
);

export const auditChainChecks = pgTable(
  "audit_chain_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    ok: boolean("ok").notNull(),
    lines: integer("lines").notNull(),
    lastSeq: bigint("last_seq", { mode: "number" }),
    lastHash: text("last_hash"),
    brokenSeq: bigint("broken_seq", { mode: "number" }),
    reason: text("reason"),
    durationMs: integer("duration_ms").notNull().default(0),
  },
  (t) => [
    index("audit_chain_checks_org_idx").on(t.organizationId, t.checkedAt),
    check("audit_chain_checks_ok_ck", sql`${t.ok} = (${t.reason} IS NULL)`),
    check("audit_chain_checks_lines_ck", sql`${t.lines} >= 0`),
  ],
);

/** Étape de double authentification entre le mot de passe et la session (jeton haché, 5 minutes). */
export const mfaChallenges = pgTable(
  "mfa_challenges",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("mfa_challenges_user_idx").on(t.userId)],
);

/** Codes de secours à usage unique (empreinte SHA-256 seulement). */
export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("recovery_codes_user_idx").on(t.userId)],
);

/** Tentatives de connexion par adresse IP (limitation de débit). */
export const authThrottle = pgTable(
  "auth_throttle",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ip: text("ip").notNull(),
    kind: text("kind").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("auth_throttle_ip_idx").on(t.ip, t.kind, t.createdAt),
    // PR-08 (audit de propreté, v0.645) : un code court sans espace, jamais vide ni un texte libre.
    check("auth_throttle_kind_ck", sql`${t.kind} ~ '^\\S{1,80}$'`),
  ],
);

/** Invitation à créer son mot de passe (accès salarié). Seul le SHA-256 du jeton est stocké. */
export const accountInvites = pgTable(
  "account_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    /** invite : premier mot de passe (compte jamais utilisé) ; reset : nouveau mot de passe (oublié, ou lien donné par l'administrateur) ; verify : confirmation de l'adresse e-mail après l'inscription publique. */
    purpose: text("purpose").notNull().default("invite"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("account_invites_token_uq").on(t.tokenHash),
    index("account_invites_user_idx").on(t.userId),
    check("account_invites_purpose_ck", sql`${t.purpose} IN ('invite', 'reset', 'verify')`),
  ],
);

/** E-mails à envoyer (notifications, invitations, signatures) : file d'attente et historique. */
export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** test, invitation, planning, absence_demande, absence_reponse, signature_demande, signature_code, signature_faite */
    kind: text("kind").notNull(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    text: text("text").notNull(),
    /** Pièce jointe : document signé (référence, le contenu est lu à l'envoi). */
    signatureRequestId: uuid("signature_request_id"),
    /** Pièce jointe PDF stockée une fois pour plusieurs destinataires (rapports programmés, v0.88). */
    attachmentId: uuid("attachment_id").references((): AnyPgColumn => emailAttachments.id, { onDelete: "set null" }),
    /** Campagnes : adresse de désabonnement en un clic (en-têtes List-Unsubscribe, RFC 8058). */
    listUnsubscribe: text("list_unsubscribe"),
    /** Campagnes, client d'accord pour la mesure (v0.570) : adresse https du pixel d'ouverture ajouté à la version HTML. */
    trackingPixel: text("tracking_pixel"),
    /** « plateforme » : envoyé par la boîte ALTAIR en secours d'un restaurant sans Gmail relié (v0.323) ; null = boîte du restaurant. */
    via: text("via"),
    /** en_attente, envoye, echec */
    status: text("status").notNull().default("en_attente"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    /** Après un échec : pas de nouvel essai avant cette heure (attente croissante). */
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("email_outbox_pending_idx").on(t.organizationId, t.status),
    // File du planificateur (toutes organisations) : seulement les e-mails en attente, par date (audit OPS-07).
    index("email_outbox_queue_idx")
      .on(t.createdAt)
      .where(sql`${t.status} = 'en_attente'`),
    check("email_outbox_status_ck", sql`${t.status} IN ('en_attente', 'envoye', 'echec')`),
    check("email_outbox_via_ck", sql`${t.via} IS NULL OR ${t.via} = 'plateforme'`),
    // PR-08 (audit de propreté, v0.645) : un code court sans espace, jamais vide ni un texte libre.
    check("email_outbox_kind_ck", sql`${t.kind} ~ '^\\S{1,80}$'`),
  ],
);

/** Pièces jointes de la file d'e-mails (PDF seulement, 5 Mo au plus) : contenu vidé après l'envoi (purgeSentAttachments). */
export const emailAttachments = pgTable(
  "email_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull().default("application/pdf"),
    /** null : contenu purgé après l'envoi. */
    content: bytea("content"),
    size: integer("size").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("email_attachments_org_idx").on(t.organizationId, t.createdAt),
    // Photo du bon de livraison jointe à une demande d'avoir (v0.250) : images aussi.
    check("email_attachments_mime_ck", sql`${t.mime} IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')`),
    check("email_attachments_size_ck", sql`${t.size} >= 0 AND ${t.size} <= 5242880`),
  ],
);

/** Tableau de bord choisi par chaque membre (fonction de départ, blocs affichés et leur ordre). */
export const dashboardLayouts = pgTable(
  "dashboard_layouts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    preset: text("preset").notNull(),
    blocks: jsonb("blocks").$type<{ key: string; visible: boolean }[]>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.organizationId] })],
);

/** Documents de l'établissement et leurs échéances (lot 8, étape 2) : assurances, bail, licences, contrôles, contrats. */
export const businessDocuments = pgTable(
  "business_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    category: text("category").notNull(),
    title: text("title").notNull(),
    /** Assureur, bailleur, organisme de contrôle, prestataire… */
    party: text("party"),
    reference: text("reference"),
    issuedOn: date("issued_on", { mode: "string" }),
    /** Échéance (fin de contrat, prochain contrôle, renouvellement). */
    expiresOn: date("expires_on", { mode: "string" }),
    /** Prévenir N jours avant l'échéance. */
    reminderDays: integer("reminder_days").notNull().default(30),
    /** Montant annuel indicatif (prime, loyer, abonnement), TTC. */
    annualCost: money("annual_cost"),
    notes: text("notes"),
    fileName: text("file_name"),
    mime: text("mime"),
    size: integer("size"),
    data: bytea("data"),
    sha256: text("sha256"),
    /** Numéro du fichier en cours (1, 2, 3…) ; les fichiers remplacés sont dans business_document_versions. Null sans fichier. */
    fileVersion: integer("file_version"),
    /** Date de préavis (date limite pour résilier ou dénoncer) SAISIE par l'utilisateur ; ALTAIR ne la calcule jamais. */
    noticeOn: date("notice_on", { mode: "string" }),
    /** Sensibilité (ADR-096) : normal, confidentiel, restreint ; jamais en dessous du minimum de la catégorie. */
    sensitivity: text("sensitivity").notNull().default("normal"),
    /** Doublon exact (même SHA-256, même organisation) repéré au dépôt ; signalé, jamais bloquant. */
    duplicateOfId: uuid("duplicate_of_id").references((): AnyPgColumn => businessDocuments.id, {
      onDelete: "set null",
    }),
    /** Version suivante (renouvellement) : ce document est alors archivé. */
    replacedById: uuid("replaced_by_id").references((): AnyPgColumn => businessDocuments.id, { onDelete: "set null" }),
    /** Ligne de la liste « Pièces de l'établissement » (src/lib/business-docs/checklist.ts) ; null pour un document libre. */
    checklistCode: text("checklist_code"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("business_documents_org_idx").on(t.organizationId, t.establishmentId, t.expiresOn),
    /**
     * Un seul document en cours par ligne de la liste et par établissement (les versions renouvelées sont archivées), sauf
     * les lignes « serie_… » (v0.797) : plusieurs fichiers côte à côte (bilans de plusieurs années, bordereaux…).
     */
    uniqueIndex("business_documents_checklist_uq")
      .on(t.organizationId, t.establishmentId, t.checklistCode)
      .where(sql`${t.checklistCode} IS NOT NULL AND ${t.checklistCode} NOT LIKE 'serie_%' AND ${t.archivedAt} IS NULL`),
    index("business_documents_sha_idx").on(t.organizationId, t.sha256),
    check("business_documents_size_ck", sql`${t.size} IS NULL OR ${t.size} <= 5242880`),
    check("business_documents_reminder_ck", sql`${t.reminderDays} BETWEEN 0 AND 365`),
    check("business_documents_sensitivity_ck", sql`${t.sensitivity} IN ('normal', 'confidentiel', 'restreint')`),
    check(
      "business_documents_notice_ck",
      sql`${t.noticeOn} IS NULL OR ${t.expiresOn} IS NULL OR ${t.noticeOn} <= ${t.expiresOn}`,
    ),
  ],
);

/**
 * Fichiers remplacés d'un document (lot 12) : le fichier en cours reste sur business_documents ; chaque remplacement y range
 * l'ancien. Table en ajout seul : l'application ne modifie ni ne supprime ces lignes (pas de suppression indirecte : RESTRICT).
 */
export const businessDocumentVersions = pgTable(
  "business_document_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => businessDocuments.id, { onDelete: "restrict" }),
    versionNo: integer("version_no").notNull(),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    sha256: text("sha256").notNull(),
    /** Date de dépôt du fichier remplacé (création du document pour la version 1). */
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    replacedBy: uuid("replaced_by").references(() => users.id, { onDelete: "set null" }),
    replacedAt: timestamp("replaced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("business_document_versions_uq").on(t.documentId, t.versionNo),
    index("business_document_versions_sha_idx").on(t.organizationId, t.sha256),
    check("business_document_versions_size_ck", sql`${t.size} <= 5242880`),
  ],
);

/**
 * Journal des téléchargements de fichiers sensibles (confidentiel, restreint) et des exports : qui, quand, quel fichier. Ajout seul.
 * Depuis v0.99 (ADR-110) : aussi les fichiers générés confidentiels (rapports PDF, documents RH, exports CSV/Excel) avec l'empreinte
 * SHA-256 des octets remis.
 */
export const fileDownloads = pgTable(
  "file_downloads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    source: text("source").notNull(),
    /** Document, version ou fichier salarié ; null pour un export groupé. */
    entityId: uuid("entity_id"),
    fileName: text("file_name").notNull(),
    sha256: text("sha256"),
    sensitivity: text("sensitivity"),
    disposition: text("disposition").notNull(),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [
    index("file_downloads_entity_idx").on(t.organizationId, t.entityId, t.createdAt),
    // Fichiers générés à la demande (v0.99, ADR-110) : rapports PDF, documents RH, exports de données confidentiels.
    check(
      "file_downloads_source_ck",
      sql`${t.source} IN ('business_document', 'business_document_version', 'employee_file', 'vault_zip', 'privacy_export', 'signature_request', 'sos_zip', 'generated_report', 'generated_hr_document', 'data_export', 'organization_export')`,
    ),
    check("file_downloads_disposition_ck", sql`${t.disposition} IN ('inline', 'attachment', 'zip')`),
  ],
);

/** Notifications dans l'application (cloche de l'en-tête) ; lues quand la personne ouvre la page des notifications. */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    href: text("href"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_idx").on(t.organizationId, t.userId, t.readAt, t.createdAt),
    // PR-08 (audit de propreté, v0.645) : un code court sans espace, jamais vide ni un texte libre.
    check("notifications_kind_ck", sql`${t.kind} ~ '^\\S{1,80}$'`),
  ],
);

/** Préférences par personne, par sujet et par canal (seuls les choix différents du réglage par défaut sont utiles). */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    channel: text("channel").notNull(),
    enabled: boolean("enabled").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.userId, t.category, t.channel] }),
    check("notification_preferences_channel_ck", sql`${t.channel} IN ('in_app', 'email', 'push', 'sms')`),
  ],
);

/** Modèles personnalisés par l'organisation (un par sujet et par canal) ; sans ligne : modèle par défaut. */
export const notificationTemplates = pgTable(
  "notification_templates",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    channel: text("channel").notNull(),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.category, t.channel] }),
    check("notification_templates_channel_ck", sql`${t.channel} IN ('email', 'push', 'sms')`),
  ],
);

/** Appareils activés pour les notifications push (Web Push) : un par navigateur et par personne. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** Nom lisible de l'appareil (« Chrome sur Android »), tiré du navigateur. */
    label: text("label").notNull().default("Appareil"),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint),
    index("push_subscriptions_user_idx").on(t.organizationId, t.userId),
  ],
);

/**
 * Historique des envois du centre de notifications, canal par canal (cloche, e-mail, push, SMS), et file des push à envoyer.
 * Le texte n'est pas conservé : seulement le titre (200 caractères). Purgé après 180 jours.
 */
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    channel: text("channel").notNull(),
    status: text("status").notNull(),
    title: text("title").notNull(),
    /** Push en attente : texte et lien à envoyer (vidés après l'envoi). */
    payload: jsonb("payload").$type<{ body: string; href: string | null } | null>(),
    notificationId: uuid("notification_id").references(() => notifications.id, { onDelete: "set null" }),
    emailOutboxId: uuid("email_outbox_id").references(() => emailOutbox.id, { onDelete: "set null" }),
    pushSubscriptionId: uuid("push_subscription_id").references(() => pushSubscriptions.id, { onDelete: "set null" }),
    /** Destinataire SMS masqué (+33 6 •• •• •• 12) : jamais le numéro complet dans l'historique. */
    target: text("target"),
    provider: text("provider"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("notification_deliveries_org_idx").on(t.organizationId, t.createdAt),
    index("notification_deliveries_user_idx").on(t.organizationId, t.userId, t.createdAt),
    index("notification_deliveries_pending_idx").on(t.channel, t.status),
    check("notification_deliveries_channel_ck", sql`${t.channel} IN ('in_app', 'email', 'push', 'sms')`),
    check(
      "notification_deliveries_status_ck",
      sql`${t.status} IN ('envoye', 'en_attente', 'echec', 'simule', 'desactive', 'indisponible')`,
    ),
  ],
);

/**
 * Réglages de la plateforme (une seule ligne, id = 1), communs à toutes les organisations.
 * Sans ligne : inscriptions ouvertes, aucune boîte d'envoi de la plateforme choisie (repli sur ALTAIR_PLATFORM_MAIL_ORG).
 */
export const platformSettings = pgTable(
  "platform_settings",
  {
    id: integer("id").primaryKey().default(1),
    /** Inscription publique de nouveaux restaurants ouverte (/inscription). */
    signupOpen: boolean("signup_open").notNull().default(true),
    /** Organisation dont la boîte Gmail connectée envoie les e-mails de la plateforme (confirmation d'inscription). */
    mailOrganizationId: uuid("mail_organization_id").references(() => organizations.id, { onDelete: "set null" }),
    /** Clés VAPID des notifications push (créées par ALTAIR au premier besoin ; clé privée chiffrée AES-256-GCM). */
    vapidPublicKey: text("vapid_public_key"),
    vapidPrivateEnc: text("vapid_private_enc"),
    /**
     * « Faire connaître ALTAIR » (21/12/2026) : adresses des comptes d'ALTAIR sur les réseaux (affichées en bas du site
     * et annoncées à Google), actions de communication cochées par le porteur.
     */
    promotion: jsonb("promotion").$type<{
      socials?: Partial<Record<"tiktok" | "instagram" | "facebook" | "linkedin" | "youtube", string>>;
      done?: Record<string, string>;
    }>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [check("platform_settings_single_ck", sql`${t.id} = 1`)],
);

/**
 * Offre et abonnement d'un compte (offre payante, 21/12/2026) : une ligne par organisation. Aucune donnée de carte ni
 * d'IBAN : elles restent chez le prestataire de paiement (Stripe), seuls ses identifiants sont gardés ici.
 */
export const billingAccounts = pgTable(
  "billing_accounts",
  {
    organizationId: uuid("organization_id")
      .primaryKey()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** « lancement » (10 premiers membres) ou « essai ». */
    offer: text("offer").$type<"lancement" | "essai">().notNull(),
    /** Fin de la période gratuite. */
    freeUntil: timestamp("free_until", { withTimezone: true }).notNull(),
    /**
     * Résumé des abonnements des établissements (`billing_subscriptions`), recalculé à chaque lecture de Stripe : le plus
     * mauvais statut l'emporte. Vide : jamais abonné.
     */
    status: text("status"),
    /** Modules choisis, les mêmes pour tous les établissements du compte. */
    packs: jsonb("packs").$type<string[]>(),
    /** Établissements facturés au prochain mois : la remise de groupe s'applique dès deux. */
    establishments: integer("establishments"),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    /** Ce qui est déjà payé pour le mois en cours : un module retiré reste ouvert, et n'est pas échangé contre un autre. */
    paidPacks: jsonb("paid_packs").$type<string[]>(),
    /** Prix unitaire hors taxes réellement facturé par Stripe, en centimes. */
    unitCents: integer("unit_cents"),
    /** Fin programmée de tous les abonnements (résiliation demandée). */
    cancelAt: timestamp("cancel_at", { withTimezone: true }),
    /** Première facture refusée et toujours due ; gardée après la fin de l'abonnement tant que la dette existe. */
    pastDueSince: timestamp("past_due_since", { withTimezone: true }),
    /** Un établissement du compte n'a pas d'abonnement alors que les autres en ont un, depuis cette date. */
    missingSince: timestamp("missing_since", { withTimezone: true }),
    /** Paiements contestés auprès de la banque : identifiant Stripe → date, et « réglé » posé dans l'Admin. */
    disputes: jsonb("disputes")
      .$type<Record<string, { since: string; settled?: boolean }>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Prélèvements suspendus parce qu'ALTAIR a suspendu le compte. */
    collectionPaused: boolean("collection_paused").notNull().default(false),
    /** Dernière vérification complète auprès de Stripe (une fois par jour). */
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /** Anomalie à regarder par le fondateur (Admin ALTAIR) ; vide : rien à signaler. */
    alert: text("alert"),
    /** Rappels déjà envoyés : clé du rappel → date d'envoi. */
    reminders: jsonb("reminders")
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("billing_accounts_offer_ck", sql`${t.offer} IN ('lancement', 'essai')`)],
);

/**
 * Société qui paie : un client Stripe par société du compte, avec sa carte ou son mandat de prélèvement. Sans clé étrangère
 * vers la société : une société supprimée garde ses factures et ses dettes.
 */
export const billingPayers = pgTable(
  "billing_payers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    name: text("name").notNull(),
    stripeCustomerId: text("stripe_customer_id").notNull().unique(),
    /** Page de paiement ouverte et pas encore terminée. */
    checkoutSessionId: text("checkout_session_id"),
    /** Moyen de paiement enregistré chez Stripe, pour l'affichage (« SEPA •••• 3000 ») ; vide : aucun. */
    method: jsonb("method").$type<{ type: string; label: string }>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("billing_payers_company_uq").on(t.organizationId, t.companyId)],
);

/**
 * Abonnement d'un établissement, recopié de Stripe : une facture par établissement. Sans clé étrangère vers l'établissement :
 * supprimé, son abonnement s'arrête à la fin du mois payé et sa dette reste due.
 */
export const billingSubscriptions = pgTable(
  "billing_subscriptions",
  {
    stripeSubscriptionId: text("stripe_subscription_id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    payerId: uuid("payer_id")
      .notNull()
      .references(() => billingPayers.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id").notNull(),
    /** Statut chez Stripe (trialing, active, past_due, incomplete, unpaid, canceled…). */
    status: text("status").notNull(),
    packs: jsonb("packs").$type<string[]>().notNull(),
    /** Payé pour le mois en cours ; vide pendant la période gratuite. */
    paidPacks: jsonb("paid_packs").$type<string[]>(),
    /** Date du dernier choix de modules : le plus récent vaut pour tous les établissements. */
    chosenAt: timestamp("chosen_at", { withTimezone: true }).notNull(),
    unitCents: integer("unit_cents"),
    /** Remise de groupe posée sur cet abonnement. */
    discounted: boolean("discounted").notNull().default(false),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAt: timestamp("cancel_at", { withTimezone: true }),
    /** Résilié par le membre (et non arrêté parce que l'établissement a été supprimé). */
    resigned: boolean("resigned").notNull().default(false),
    paused: boolean("paused").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("billing_subscriptions_org_idx").on(t.organizationId),
    index("billing_subscriptions_payer_idx").on(t.payerId),
  ],
);

/** Facture d'abonnement transmise en facture électronique par Pennylane, plateforme agréée. Aucune pièce gardée ici. */
export const billingEinvoices = pgTable(
  "billing_einvoices",
  {
    stripeInvoiceId: text("stripe_invoice_id").primaryKey(),
    /** Vide une fois le compte effacé : la facture reste à transmettre et à suivre. */
    organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "set null" }),
    stripeCustomerId: text("stripe_customer_id").notNull(),
    number: text("number").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
    pennylaneCustomerId: bigint("pennylane_customer_id", { mode: "number" }),
    /** Facture déposée dans Pennylane ; vide : pas encore déposée. */
    pennylaneId: bigint("pennylane_id", { mode: "number" }),
    /** Statut donné par la plateforme agréée (submitted, sent, approved, refused, rejected…). */
    platformStatus: text("platform_status"),
    reason: text("reason"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** Annulée ou remboursée dans Stripe : l'avoir se fait dans Pennylane. */
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    nextTryAt: timestamp("next_try_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("billing_einvoices_org_idx").on(t.organizationId),
    index("billing_einvoices_next_idx").on(t.nextTryAt),
    index("billing_einvoices_customer_idx").on(t.stripeCustomerId),
  ],
);

/**
 * Périodes gratuites déjà données, par empreinte (SIREN, adresse e-mail, nom et code postal du restaurant) : une seule
 * période gratuite par entreprise, même après la suppression du compte. Aucune donnée en clair (HMAC) ; effacées après 3 ans.
 */
export const billingTrials = pgTable("billing_trials", {
  keyHash: text("key_hash").primaryKey(),
  /** Compte qui a reçu la période gratuite (sans lien : la ligne survit à la suppression du compte). */
  accountRef: uuid("account_ref").notNull(),
  freeUntil: timestamp("free_until", { withTimezone: true }).notNull(),
  /** Dette laissée par cette entreprise : client Stripe → facture impayée ou paiement contesté. Survit au compte. */
  debts: jsonb("debts")
    .$type<Record<string, "facture" | "litige">>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  /** Dernière fois que cette dette a été constatée ; vide : aucune. */
  debtAt: timestamp("debt_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/** Profil réglementaire saisi par l'établissement (tous les champs facultatifs ; booléen null = non renseigné). */
export const establishmentRegulatoryProfiles = pgTable(
  "establishment_regulatory_profiles",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    onSite: boolean("on_site"),
    takeaway: boolean("takeaway"),
    delivery: boolean("delivery"),
    seatingCapacity: integer("seating_capacity"),
    /** Catégorie ERP « si connue » : '1' à '5'. */
    erpCategory: text("erp_category"),
    erpType: text("erp_type"),
    /** Effectif déclaré par le restaurateur (jamais présenté comme l'effectif légal). */
    headcountDeclared: integer("headcount_declared"),
    alcoholLicence: text("alcohol_licence"),
    terrace: boolean("terrace"),
    music: boolean("music"),
    cameras: boolean("cameras"),
    fryer: boolean("fryer"),
    minorsEmployed: boolean("minors_employed"),
    foreignWorkers: boolean("foreign_workers"),
    franchise: boolean("franchise"),
    notes: text("notes"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("establishment_regulatory_profiles_org_idx").on(t.organizationId),
    check(
      "establishment_regulatory_profiles_erp_ck",
      sql`${t.erpCategory} IS NULL OR ${t.erpCategory} IN ('1', '2', '3', '4', '5')`,
    ),
    check(
      "establishment_regulatory_profiles_licence_ck",
      sql`${t.alcoholLicence} IS NULL OR ${t.alcoholLicence} IN ('aucune', 'petite_licence_restaurant', 'licence_restaurant', 'licence_3', 'licence_4', 'petite_licence_emporter', 'licence_emporter', 'inconnue')`,
    ),
    check(
      "establishment_regulatory_profiles_counts_ck",
      sql`(${t.seatingCapacity} IS NULL OR ${t.seatingCapacity} >= 0) AND (${t.headcountDeclared} IS NULL OR ${t.headcountDeclared} >= 0)`,
    ),
  ],
);

/**
 * Règle de commission d'une plateforme (Uber Eats, Deliveroo, TheFork…) ou de redevance de franchise : taux appliqué aux
 * ventes de l'établissement (toutes, ou celles d'un canal et/ou d'un moyen de paiement), plus un forfait mensuel éventuel.
 * Le résultat estimé en tire chaque jour une charge « estimée » ; une charge réelle du même poste (facture, Pennylane,
 * saisie) sur la même période la remplace. Archivée, jamais supprimée.
 */
export const establishmentFeeRules = pgTable(
  "establishment_fee_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label").notNull(),
    ratePct: numeric("rate_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    basis: text("basis").notNull().default("ttc"),
    matchChannel: text("match_channel"),
    matchPayment: text("match_payment"),
    fixedMonthlyHt: money("fixed_monthly_ht"),
    validFrom: date("valid_from", { mode: "string" }).notNull(),
    validTo: date("valid_to", { mode: "string" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("establishment_fee_rules_est_idx").on(t.organizationId, t.establishmentId),
    check("establishment_fee_rules_kind_ck", sql`${t.kind} IN ('plateforme', 'franchise')`),
    check("establishment_fee_rules_basis_ck", sql`${t.basis} IN ('ttc', 'ht')`),
    check("establishment_fee_rules_rate_ck", sql`${t.ratePct} >= 0 AND ${t.ratePct} < 100`),
    check("establishment_fee_rules_fixed_ck", sql`${t.fixedMonthlyHt} IS NULL OR ${t.fixedMonthlyHt} >= 0`),
    check(
      "establishment_fee_rules_channel_ck",
      sql`${t.matchChannel} IS NULL OR ${t.matchChannel} IN ('sur_place', 'emporter', 'livraison', 'click_collect', 'autre')`,
    ),
    check("establishment_fee_rules_dates_ck", sql`${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom}`),
    check("establishment_fee_rules_label_ck", sql`char_length(${t.label}) BETWEEN 1 AND 80`),
  ],
);

/**
 * Mesures des vrais utilisateurs (audit performance PERF-15, v0.643) : Core Web Vitals (LCP, INP, CLS, FCP, TTFB) et
 * erreurs du navigateur ou des applis, envoyées par les écrans eux-mêmes (aucun service extérieur). Sans organisation
 * ni personne : seulement la page (identifiants remplacés), la plateforme et la version de l'appli. Gardées 30 jours.
 */
export const clientMeasures = pgTable(
  "client_measures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: createdAt(),
    platform: text("platform").notNull(),
    appVersion: text("app_version"),
    route: text("route").notNull(),
    metric: text("metric").notNull(),
    value: numeric("value", { precision: 12, scale: 3, mode: "number" }),
    message: text("message"),
  },
  (t) => [
    index("client_measures_time_idx").on(t.createdAt),
    check("client_measures_platform_ck", sql`${t.platform} IN ('web', 'ios', 'android')`),
    check("client_measures_metric_ck", sql`${t.metric} IN ('LCP', 'INP', 'CLS', 'FCP', 'TTFB', 'error')`),
    check("client_measures_route_ck", sql`length(${t.route}) <= 200`),
    check("client_measures_message_ck", sql`${t.message} IS NULL OR length(${t.message}) <= 300`),
  ],
);
