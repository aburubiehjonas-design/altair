/**
 * Modèle de données initial ALTAIR (DATABASE_SCHEMA.md).
 * Règle d'isolation : toute table métier porte `organization_id` (tenant).
 * Montants : NUMERIC(19,4) — jamais de flottants.
 */
import { sql } from "drizzle-orm";
import {
  pgTable, uuid, text, timestamp, boolean, integer, bigint, smallint, time, numeric, date, jsonb, pgEnum, uniqueIndex, index, primaryKey, check, customType, type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { WorkPermit } from "../team/work-permits";
import type { ExpressCountLine } from "../purchasing/express-count";
import { ABSENCE_KIND_CODES, CANDIDATE_SOURCE_CODES, CLOCK_PHOTO_MODE_CODES, CONSENT_SOURCE_CODES, CONTRACT_KIND_CODES, EQUIPMENT_KIND_CODES, ESTABLISHMENT_KIND_CODES, EVENT_KIND_CODES, LEAD_ACTIVITY_KIND_CODES, LEAD_SOURCE_CODES, PURCHASE_UNIT_CODES, RESERVATION_SOURCE_CODES, RETENTION_RULE_KEYS, TIME_HHMM_PATTERN, YIELD_UNIT_CODES, sqlInList } from "./value-lists";

export const roleEnum = pgEnum("member_role", ["owner", "admin", "director", "manager", "accountant", "chef", "staff", "cuisine", "viewer", "rh", "controller", "purchasing", "module"]);
export const dataStatusEnum = pgEnum("data_status", ["real_validated", "real_unvalidated", "provisional", "estimated", "forecast", "missing"]);
export const importStatusEnum = pgEnum("import_status", ["completed", "rejected", "reverted"]);
export const connectionStatusEnum = pgEnum("connection_status", ["not_configured", "pending_verification", "connected", "error", "disabled"]);

const money = (name: string) => numeric(name, { precision: 19, scale: 4 });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const organizations = pgTable("organizations", {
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
  onboardingSkipped: jsonb("onboarding_skipped").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /**
   * Société de test interne (essais du porteur sur des données réelles de test), distincte de la démonstration
   * (is_demo : données fictives de scripts/seed-demo.ts) et des restaurants en production (ni l'un ni l'autre).
   */
  isTest: boolean("is_test").notNull().default(false),
  /** Organisation suspendue par la plateforme (/plateforme) : ses membres ne peuvent plus se connecter tant qu'elle n'est pas réactivée. */
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  /**
   * Packs de modules choisis à l'inscription (src/lib/modules/packs.ts) : « haccp », « rh », « achats ».
   * Seuls leurs écrans sont proposés ; les comptes d'avant v0.194 ont les trois.
   */
  modulePacks: jsonb("module_packs").$type<string[]>().notNull().default(sql`'["haccp","rh","achats"]'::jsonb`),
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
}, (t) => [
  check("organizations_stock_valuation_ck", sql`${t.stockValuation} IN ('dernier_prix', 'cump', 'fifo')`),
  check("organizations_demo_or_test_ck", sql`NOT (${t.isDemo} AND ${t.isTest})`),
]);

export const users = pgTable("users", {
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
  createdByOrganizationId: uuid("created_by_organization_id").references(() => organizations.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`), uniqueIndex("users_username_lower_uq").on(sql`lower(${t.username})`)]);

export const sessions = pgTable("sessions", {
  /** SHA-256 du jeton ; le jeton brut n'est jamais stocké. */
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
  /** Session d'assistance (/plateforme) : l'administrateur ALTAIR connecté sur le compte de ce client (2 h au plus, bandeau « Quitter »). */
  impersonatorUserId: uuid("impersonator_user_id").references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

/**
 * Appareils déjà connus d'un compte (alerte de connexion depuis un nouvel appareil, ADR-181). Un appareil = un navigateur
 * qui garde le cookie « appareil » (jeton aléatoire, seule son empreinte SHA-256 est stockée). Aucune position, aucune empreinte
 * matérielle : seulement le navigateur et le système lus dans l'en-tête User-Agent, et la dernière adresse IP.
 */
export const knownDevices = pgTable("known_devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  /** Ex. « Chrome sur Windows » (déduit de l'en-tête User-Agent). */
  label: text("label").notNull(),
  lastIp: text("last_ip"),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  /** Date de l'e-mail d'alerte envoyé à la première connexion depuis cet appareil (null = aucun, ex. tout premier appareil du compte). */
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
}, (t) => [uniqueIndex("known_devices_uq").on(t.userId, t.tokenHash), index("known_devices_user_idx").on(t.userId, t.lastSeenAt)]);

/**
 * Journal des consultations sensibles (P0 §24, ADR-182) : qui a ouvert une page de finances, de banque, de salaires ou de
 * documents confidentiels, et quand. Une ligne par personne et par page au plus toutes les heures. Lu dans Administration.
 */
export const sensitiveViews = pgTable("sensitive_views", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  /** Droit qui protège la page (finance.view, team.sensitive…). */
  area: text("area").notNull(),
  path: text("path").notNull(),
  viewedAt: timestamp("viewed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("sensitive_views_org_idx").on(t.organizationId, t.viewedAt), index("sensitive_views_user_idx").on(t.organizationId, t.userId, t.path, t.viewedAt)]);

export const memberships = pgTable("memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  role: roleEnum("role").notNull(),
  /** true = accès à tous les établissements ; false = limité à membership_establishments */
  allEstablishments: boolean("all_establishments").notNull().default(true),
  /** Accès ajoutés ou retirés à cette personne par le propriétaire, en plus des droits de son rôle (codes de permission). */
  permissionsAdded: text("permissions_added").array().notNull().default(sql`'{}'::text[]`),
  permissionsRemoved: text("permissions_removed").array().notNull().default(sql`'{}'::text[]`),
  /**
   * Accès ouvert par un groupe d'établissements d'Admin ALTAIR (v0.343) : géré par la plateforme (établissements recalculés,
   * retiré avec le dernier groupe). Faux : accès donné par le restaurant lui-même, jamais modifié par un groupe.
   */
  viaGroup: boolean("via_group").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("memberships_user_org_uq").on(t.userId, t.organizationId)]);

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

export const establishmentGroupEstablishments = pgTable("establishment_group_establishments", {
  /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  groupId: uuid("group_id").notNull().references(() => establishmentGroups.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references((): AnyPgColumn => establishments.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.groupId, t.establishmentId] }), index("establishment_group_establishments_est_idx").on(t.establishmentId)]);

export const establishmentGroupManagers = pgTable("establishment_group_managers", {
  groupId: uuid("group_id").notNull().references(() => establishmentGroups.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index("establishment_group_managers_user_idx").on(t.userId)]);

export const companies = pgTable("companies", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  legalName: text("legal_name").notNull(),
  legalForm: text("legal_form"),
  siren: text("siren"),
  vatNumber: text("vat_number"),
  isHolding: boolean("is_holding").notNull().default(false),
  /** Mentions employeur des documents RH (lot 4, étape 4) : représentant, caisses, service de santé au travail. */
  hrSettings: jsonb("hr_settings").$type<{ representativeName?: string; representativeTitle?: string; representativeCivility?: string; rcsCity?: string; urssafNumber?: string; mobilityArea?: string; registeredAddress?: string; urssaf?: string; pensionFund?: string; healthInsurer?: string; welfareFund?: string; occupationalHealth?: string; urssafCode?: string; occupationalHealthCode?: string; videoSurveillance?: string }>(),
  /**
   * Paramètres de l'impôt sur les sociétés estimé (vue Bénéfice, FIN-PROFIT-002), à valider par l'expert-comptable.
   * Null : valeurs par défaut (15 % jusqu'à 42 500 € puis 25 %, art. 219 CGI). Montants et taux en chaînes décimales.
   */
  /**
   * Calendrier fiscal et social (v0.162, /conformite/calendrier) : mois de clôture de l'exercice (1 à 12), impôt sur les sociétés,
   * jour de dépôt de la DSN choisi (5 ou 15). Null : « Donnée manquante » ; règles à faire valider par l'expert-comptable.
   */
  calendarSettings: jsonb("calendar_settings").$type<{ fiscalYearEndMonth: number | null; corporateTax: boolean | null; dsnDay: 5 | 15 | null }>(),
  taxSettings: jsonb("tax_settings").$type<{ reducedRateEligible: boolean; reducedRatePct: string; reducedThreshold: string; normalRatePct: string; sourceNote: string | null; updatedAt: string }>(),
  createdAt: createdAt(),
}, (t) => [check("companies_siren_ck", sql`${t.siren} IS NULL OR ${t.siren} ~ '^[0-9]{9}$'`)]);

/** Participations entre sociétés (ex. holding AJM → filiales). */
export const companyHoldings = pgTable("company_holdings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  parentCompanyId: uuid("parent_company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  childCompanyId: uuid("child_company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  ownershipPct: numeric("ownership_pct", { precision: 7, scale: 4 }).notNull(),
  since: date("since"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("holdings_pair_uq").on(t.parentCompanyId, t.childCompanyId),
  check("holdings_pct_ck", sql`${t.ownershipPct} > 0 AND ${t.ownershipPct} <= 100`),
  check("holdings_self_ck", sql`${t.parentCompanyId} <> ${t.childCompanyId}`),
]);

export const establishments = pgTable("establishments", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "restrict" }),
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
  planningFavoriteAbsences: text("planning_favorite_absences").array().notNull().default(sql`ARRAY['repos_hebdo']::text[]`),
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
}, (t) => [index("establishments_org_idx").on(t.organizationId), check("establishments_signature_auto_ck", sql`${t.planningSignatureAuto} IS NULL OR ${t.planningSignatureAuto} IN ('semaine', 'mois')`),
  check("establishments_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(ESTABLISHMENT_KIND_CODES))})`),
]);

export const membershipEstablishments = pgTable("membership_establishments", {
  /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  membershipId: uuid("membership_id").notNull().references(() => memberships.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.membershipId, t.establishmentId] })]);

export const salesImportBatches = pgTable("sales_import_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  source: text("source").notNull(),
  fileName: text("file_name").notNull(),
  fileSha256: text("file_sha256").notNull(),
  rowCount: integer("row_count").notNull(),
  totalHt: money("total_ht").notNull(),
  totalTtc: money("total_ttc").notNull(),
  periodFrom: date("period_from").notNull(),
  periodTo: date("period_to").notNull(),
  status: importStatusEnum("status").notNull(),
  importedBy: uuid("imported_by").notNull().references(() => users.id),
  revertedAt: timestamp("reverted_at", { withTimezone: true }),
  revertedBy: uuid("reverted_by").references(() => users.id),
  /** Nombre de lignes de paiement du lot (format csv_altair_v2 ; 0 pour un lot v1). */
  paymentCount: integer("payment_count").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("sales_batches_file_uq").on(t.establishmentId, t.fileSha256)]);

export const salesEntries = pgTable("sales_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  batchId: uuid("batch_id").notNull().references(() => salesImportBatches.id, { onDelete: "restrict" }),
  businessDate: date("business_date").notNull(),
  ticketRef: text("ticket_ref").notNull(),
  category: text("category"),
  amountHt: money("amount_ht").notNull(),
  vatRate: numeric("vat_rate", { precision: 6, scale: 4 }).notNull(),
  vatAmount: money("vat_amount").notNull(),
  amountTtc: money("amount_ttc").notNull(),
  covers: integer("covers"),
  paymentMethod: text("payment_method"),
  dataStatus: dataStatusEnum("data_status").notNull().default("real_unvalidated"),
  rowHash: text("row_hash").notNull(),
  createdAt: createdAt(),
  // Format de ventes enrichi (csv_altair_v2, v0.83, FIN-SALES-002). NULL = non fourni (« Donnée manquante »), jamais 0.
  /** 1 = csv_altair_v1 (lignes existantes), 2 = csv_altair_v2 (reference = numéro de ticket au sens strict). */
  formatVersion: smallint("format_version").notNull().default(1),
  lineRef: text("line_ref"),
  soldTime: time("sold_time"),
  service: text("service"),
  product: text("product"),
  quantity: numeric("quantity", { precision: 12, scale: 3 }),
  serverName: text("server_name"),
  tableLabel: text("table_label"),
  channel: text("channel"),
  /** Remise accordée sur la ligne (TTC, information de gestion : montant_ttc est déjà net). */
  discountTtc: money("discount_ttc"),
  /** Valeur offerte au prix de la carte (TTC, information de gestion). */
  compTtc: money("comp_ttc"),
  /** Code article de la caisse (csv_altair_v2, colonne facultative code_article, K-117) : retrouve la fiche même si le libellé change. */
  productCode: text("product_code"),
}, (t) => [
  uniqueIndex("sales_entries_row_uq").on(t.establishmentId, t.rowHash),
  // PERF-02 (audit performance 19/12/2026) : index couvrant (INCLUDE ajouté à la main dans la migration 0270) — les totaux
  // de caisse se lisent dans l'index seul, sans relire chaque ligne de ticket.
  index("sales_entries_totals_idx").on(t.organizationId, t.establishmentId, t.businessDate),
  index("sales_entries_ticket_idx").on(t.establishmentId, t.businessDate, t.ticketRef),
  check("sales_ttc_consistency_ck", sql`${t.amountTtc} = ${t.amountHt} + ${t.vatAmount}`),
  check("sales_format_version_ck", sql`${t.formatVersion} IN (1, 2)`),
  check("sales_channel_ck", sql`${t.channel} IS NULL OR ${t.channel} IN ('sur_place', 'emporter', 'livraison', 'click_collect', 'autre')`),
  check("sales_discount_ck", sql`${t.discountTtc} IS NULL OR ${t.discountTtc} >= 0`),
  check("sales_comp_ck", sql`${t.compTtc} IS NULL OR ${t.compTtc} >= 0`),
  check("sales_quantity_ck", sql`${t.quantity} IS NULL OR ${t.quantity} <> 0`),
]);

/** Lignes de paiement d'un ticket (csv_altair_v2, K-104) : hors chiffre d'affaires, somme = TTC du ticket au centime. Immuables (trigger). */
export const salesPayments = pgTable("sales_payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  batchId: uuid("batch_id").notNull().references(() => salesImportBatches.id, { onDelete: "restrict" }),
  businessDate: date("business_date").notNull(),
  ticketRef: text("ticket_ref").notNull(),
  method: text("method").notNull(),
  amountTtc: money("amount_ttc").notNull(),
  rowHash: text("row_hash").notNull(),
  dataStatus: dataStatusEnum("data_status").notNull().default("real_unvalidated"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("sales_payments_row_uq").on(t.establishmentId, t.rowHash),
  index("sales_payments_period_idx").on(t.organizationId, t.establishmentId, t.businessDate),
]);

/** Familles de reporting (niveau organisation) : regroupent catégories et produits à la lecture (FIN-SALES-003). */
export const salesFamilies = pgTable("sales_families", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("sales_families_name_uq").on(t.organizationId, sql`lower(${t.name})`)]);

/** Correspondance catégorie ou produit → famille ; clé normalisée (sans accents, casse et espaces repliés). */
export const salesFamilyRules = pgTable("sales_family_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  familyId: uuid("family_id").notNull().references(() => salesFamilies.id, { onDelete: "cascade" }),
  matchKind: text("match_kind").notNull(),
  matchKey: text("match_key").notNull(),
  matchLabel: text("match_label").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("sales_family_rules_uq").on(t.organizationId, t.matchKind, t.matchKey),
  check("sales_family_rules_kind_ck", sql`${t.matchKind} IN ('category', 'product')`),
]);

/** Horaires de service par établissement (ex. Midi 11:00–15:00) : servent à déduire le service d'une vente horodatée, à la lecture. */
export const salesServicePeriods = pgTable("sales_service_periods", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("sales_service_periods_name_uq").on(t.establishmentId, sql`lower(${t.name})`),
  check("sales_service_periods_time_ck", sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.startTime} <> ${t.endTime}`),
]);

/**
 * Profils d'import des fichiers de caisse (v0.136) : association colonnes du fichier → format ALTAIR v2, reconnue par la
 * signature des en-têtes. Le même export se réimporte ensuite sans aucune saisie. Niveau organisation.
 */
export const salesImportProfiles = pgTable("sales_import_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  headerSignature: text("header_signature").notNull(),
  headers: jsonb("headers").$type<string[]>().notNull(),
  mapping: jsonb("mapping").notNull(),
  useCount: integer("use_count").notNull().default(0),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("sales_import_profiles_sig_uq").on(t.organizationId, t.headerSignature),
  check("sales_import_profiles_name_ck", sql`length(${t.name}) BETWEEN 1 AND 80`),
]);

/**
 * Serveurs de caisse reliés aux salariés (FIN-SALES-010) : association choisie par la direction pour un nom de serveur
 * (clé normalisée) dans un établissement. employee_id NULL = « pas un salarié » (compte de caisse partagé, etc.).
 * Les associations automatiques (un seul salarié correspond) ne sont pas stockées : elles sont recalculées à la lecture.
 */
export const salesServerLinks = pgTable("sales_server_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  serverKey: text("server_key").notNull(),
  serverLabel: text("server_label").notNull(),
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("sales_server_links_uq").on(t.establishmentId, t.serverKey),
  index("sales_server_links_org_idx").on(t.organizationId),
  check("sales_server_links_key_ck", sql`length(${t.serverKey}) BETWEEN 1 AND 120`),
]);

export const expenseEntries = pgTable("expense_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  category: text("category").notNull(),
  label: text("label").notNull(),
  supplier: text("supplier"),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  amountHt: money("amount_ht").notNull(),
  vatRate: numeric("vat_rate", { precision: 6, scale: 4 }).notNull(),
  vatAmount: money("vat_amount").notNull(),
  amountTtc: money("amount_ttc").notNull(),
  dataStatus: dataStatusEnum("data_status").notNull(),
  source: text("source").notNull().default("manual"),
  /** none : période saisie ; monthly / quarterly / yearly : montant par échéance, première échéance = [period_start, period_end] (FIN-ALLOC-003). */
  recurrence: text("recurrence").notNull().default("none"),
  /** Dernier jour couvert d'une charge récurrente (inclus) ; null = sans fin. */
  recurrenceUntil: date("recurrence_until"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedBy: uuid("deleted_by").references(() => users.id),
  deletionReason: text("deletion_reason"),
  /** Double comptage avec les factures d'achat (FIN-RESULT-002) : null = pas de décision (exclue du résultat si suspecte), keep = conservée, exclude = exclusion confirmée. */
  doubleCountDecision: text("double_count_decision"),
  doubleCountDecidedBy: uuid("double_count_decided_by").references(() => users.id),
  doubleCountDecidedAt: timestamp("double_count_decided_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("expenses_period_idx").on(t.organizationId, t.establishmentId, t.periodStart, t.periodEnd),
  check("expenses_period_ck", sql`${t.periodStart} <= ${t.periodEnd}`),
  check("expenses_recurrence_ck", sql`${t.recurrence} IN ('none', 'monthly', 'quarterly', 'yearly')`),
  check("expenses_recurrence_until_ck", sql`${t.recurrenceUntil} IS NULL OR (${t.recurrence} <> 'none' AND ${t.recurrenceUntil} >= ${t.periodStart})`),
  check("expenses_ttc_consistency_ck", sql`${t.amountTtc} = ${t.amountHt} + ${t.vatAmount}`),
  check("expense_double_count_ck", sql`${t.doubleCountDecision} IS NULL OR ${t.doubleCountDecision} IN ('keep', 'exclude')`),
]);

export const integrationConnections = pgTable("integration_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  status: connectionStatusEnum("status").notNull().default("not_configured"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  /** Configuration non secrète uniquement. Les secrets vont dans un coffre (voir SECURITY.md). */
  publicConfig: jsonb("public_config").notNull().default({}),
  /** Identifiant saisi par le porteur (ex. mot de passe d'application Gmail), chiffré AES-256-GCM (secret-box). Jamais renvoyé à l'écran. */
  secretEnc: text("secret_enc"),
  /** Synchronisation automatique (planificateur interne) : désactivée par défaut, activée par la personne. */
  autoSync: boolean("auto_sync").notNull().default(false),
  /** Intervalle entre deux lectures automatiques, en heures (1 à 168). */
  syncIntervalHours: integer("sync_interval_hours").notNull().default(24),
  /** Prochaine lecture automatique prévue (null = aucune). Repoussée après une erreur (reprise progressive). */
  nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
  /** Échecs consécutifs de la lecture automatique (remis à 0 au premier succès). */
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("integration_conn_uq").on(t.organizationId, t.provider, t.establishmentId),
  check("integration_conn_interval_ck", sql`${t.syncIntervalHours} BETWEEN 1 AND 168`),
  check("integration_conn_failures_ck", sql`${t.consecutiveFailures} >= 0`),
]);

/**
 * Historique des synchronisations d'un connecteur (ALTAIR Connect) : une ligne par lecture, manuelle ou automatique.
 * Ne contient que des compteurs et des messages d'erreur, jamais de donnée lue chez l'éditeur. Effacé à la déconnexion.
 */
export const integrationSyncRuns = pgTable("integration_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  /** manual = lancée par une personne ; auto = planificateur interne. */
  trigger: text("trigger").notNull(),
  /** success = tout lu ; partial = une partie lue ; error = rien lu. */
  outcome: text("outcome").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
  /** Nombre d'éléments lus par catégorie (ex. { supplier_invoice: 12 }). */
  counts: jsonb("counts").notNull().default({}),
  /** Erreurs par catégorie, en français (ex. { transaction: "Droit manquant" }). */
  errors: jsonb("errors").notNull().default({}),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
}, (t) => [
  index("integration_sync_runs_idx").on(t.organizationId, t.provider, t.establishmentId, t.startedAt),
  check("integration_sync_runs_trigger_ck", sql`${t.trigger} IN ('manual', 'auto')`),
  check("integration_sync_runs_outcome_ck", sql`${t.outcome} IN ('success', 'partial', 'error')`),
]);

/** Journal d'audit append-only (aucune mise à jour/suppression applicative). */
export const auditLog = pgTable("audit_log", {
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
}, (t) => [index("audit_org_idx").on(t.organizationId, t.createdAt), index("audit_org_est_idx").on(t.organizationId, t.establishmentId, t.createdAt), uniqueIndex("audit_chain_idx").on(t.chainKey, t.chainSeq),
  // Historique d'une fiche (v0.462) : tous les événements d'un objet, du plus récent au plus ancien.
  index("audit_log_entity_idx").on(t.organizationId, t.entityType, t.entityId, t.createdAt)]);

/**
 * Contrôle de la chaîne du journal d'audit chaque nuit (v0.462, lot 2 Base de données, ADR-289) : une ligne par
 * organisation et par contrôle. La dernière ligne vue (numéro + empreinte complète) est gardée pour voir, au contrôle
 * suivant, si des lignes ont disparu à la fin de la chaîne (ce que la vérification seule ne voit pas). L'application n'y fait qu'ajouter.
 */
/**
 * Durées de conservation (lot 3 Base de données, ADR-290) : fiche gardée au-delà de sa durée, avec le motif écrit par un
 * responsable (litige en cours…). Tant qu'elle existe, l'effacement de la nuit passe cette fiche.
 */
export const retentionHolds = pgTable("retention_holds", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  ruleKey: text("rule_key").$type<(typeof RETENTION_RULE_KEYS)[number]>().notNull(),
  entityId: uuid("entity_id").notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("retention_holds_uq").on(t.organizationId, t.ruleKey, t.entityId), index("retention_holds_created_by_idx").on(t.createdBy),
  check("retention_holds_reason_ck", sql`length(btrim(${t.reason})) BETWEEN 3 AND 500`),
  check("retention_holds_rule_key_ck", sql`${t.ruleKey} IN (${sql.raw(sqlInList(RETENTION_RULE_KEYS))})`)]);

/**
 * Suivi d'une règle de conservation par organisation : premier et dernier préavis (30 jours au moins avant tout effacement),
 * dernier passage et nombre de fiches traitées.
 */
export const retentionStates = pgTable("retention_states", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  ruleKey: text("rule_key").$type<(typeof RETENTION_RULE_KEYS)[number]>().notNull(),
  firstNoticeAt: timestamp("first_notice_at", { withTimezone: true }),
  lastNoticeAt: timestamp("last_notice_at", { withTimezone: true }),
  lastNoticeCount: integer("last_notice_count").notNull().default(0),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastApplied: integer("last_applied").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("retention_states_uq").on(t.organizationId, t.ruleKey),
  check("retention_states_rule_key_ck", sql`${t.ruleKey} IN (${sql.raw(sqlInList(RETENTION_RULE_KEYS))})`)]);

/**
 * Garde de la base (lot 6 Base de données, v0.497, ADR-308) : une ligne par contrôle de nuit. Tables de la plateforme (aucune
 * organisation) : cloisonnement des restaurants, rôle d'isolation, délai des requêtes, croissance anormale d'une table.
 */
export const dbGuardRuns = pgTable("db_guard_runs", {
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
}, (t) => [index("db_guard_runs_checked_idx").on(t.checkedAt), check("db_guard_runs_tables_ck", sql`${t.tables} >= 0`)]);

/** Taille et lignes de chaque table, une mesure par jour (croissance sur 7 et 30 jours). */
export const dbTableStats = pgTable("db_table_stats", {
  id: uuid("id").primaryKey().defaultRandom(),
  day: date("day").notNull(),
  tableName: text("table_name").notNull(),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  rows: bigint("rows", { mode: "number" }).notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("db_table_stats_day_table_uq").on(t.day, t.tableName), index("db_table_stats_table_idx").on(t.tableName, t.day),
  check("db_table_stats_name_ck", sql`${t.tableName} ~ '^[a-z][a-z0-9_]{0,62}$'`), check("db_table_stats_bytes_ck", sql`${t.bytes} >= 0 AND ${t.rows} >= 0`)]);

export const auditChainChecks = pgTable("audit_chain_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  ok: boolean("ok").notNull(),
  lines: integer("lines").notNull(),
  lastSeq: bigint("last_seq", { mode: "number" }),
  lastHash: text("last_hash"),
  brokenSeq: bigint("broken_seq", { mode: "number" }),
  reason: text("reason"),
  durationMs: integer("duration_ms").notNull().default(0),
}, (t) => [index("audit_chain_checks_org_idx").on(t.organizationId, t.checkedAt),
  check("audit_chain_checks_ok_ck", sql`${t.ok} = (${t.reason} IS NULL)`), check("audit_chain_checks_lines_ck", sql`${t.lines} >= 0`)]);

/** Étape de double authentification entre le mot de passe et la session (jeton haché, 5 minutes). */
export const mfaChallenges = pgTable("mfa_challenges", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
}, (t) => [index("mfa_challenges_user_idx").on(t.userId)]);

/** Codes de secours à usage unique (empreinte SHA-256 seulement). */
export const recoveryCodes = pgTable("recovery_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("recovery_codes_user_idx").on(t.userId)]);

/** Tentatives de connexion par adresse IP (limitation de débit). */
export const authThrottle = pgTable("auth_throttle", {
  id: uuid("id").primaryKey().defaultRandom(),
  ip: text("ip").notNull(),
  kind: text("kind").notNull(),
  createdAt: createdAt(),
}, (t) => [index("auth_throttle_ip_idx").on(t.ip, t.kind, t.createdAt)]);

/* ──────────────── Achats et fournisseurs (Phase 3, lot 2) ──────────────── */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const suppliers = pgTable("suppliers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  siret: text("siret"),
  vatNumber: text("vat_number"),
  contactName: text("contact_name"),
  email: text("email"),
  /** Boîte qui reçoit les commandes (v0.216) ; vide : l'e-mail de la fiche. */
  orderEmail: text("order_email"),
  /** Numéro de client du restaurant chez ce fournisseur, imprimé sur le bon (v0.216). */
  customerRef: text("customer_ref"),
  /** Famille d'achat du fournisseur (« Poissons », « Vins & Champagne »), regroupe le planning (v0.225). */
  family: text("family"),
  /** Cas particulier de commande (« Commande le dimanche pour le lundi », franco non monétaire), en rouge au planning (v0.225). */
  orderNote: text("order_note"),
  /** Fournisseur venu de la base Achats commune (v0.227) : suit ses mises à jour, champ par champ, tant que le restaurant ne l'a pas changé. */
  platformSupplierId: uuid("platform_supplier_id").references(() => platformCatalogSuppliers.id, { onDelete: "set null" }),
  phone: text("phone"),
  addressLine: text("address_line"),
  postalCode: text("postal_code"),
  city: text("city"),
  /** Délai de paiement en jours (date d'échéance proposée = date de facture + délai). */
  paymentTermsDays: integer("payment_terms_days"),
  /** Catégorie de charge proposée par défaut pour ses lignes (food, beverage…). */
  defaultCategory: text("default_category").notNull().default("food"),
  notes: text("notes"),
  /** Conditions de commande : minimum HT, heure limite (HH:MM), délai de livraison, frais de livraison. */
  minOrderHt: money("min_order_ht"),
  /**
   * Franco en bouteilles ou en litres (v0.429, Jonas 13/12/2026) : unité « bouteille » ou « L » et minimum dans cette unité.
   * Null = franco en euros (min_order_ht). Renseigné, il l'emporte sur min_order_ht (que l'on vide en le saisissant).
   */
  minOrderQuantity: numeric("min_order_quantity", { precision: 19, scale: 4 }),
  minOrderUnit: text("min_order_unit"),
  orderCutoff: text("order_cutoff"),
  leadTimeDays: integer("lead_time_days"),
  /** Jours de livraison (ISO : 1 = lundi … 7 = dimanche) ; vide = tous les jours. Sert au rappel « qui commander aujourd'hui » (v0.171). */
  deliveryDays: integer("delivery_days").array().notNull().default(sql`'{}'::integer[]`),
  deliveryFeeMode: text("delivery_fee_mode").notNull().default("none"),
  deliveryFeeFixed: money("delivery_fee_fixed"),
  deliveryFeePercent: numeric("delivery_fee_percent", { precision: 7, scale: 4 }),
  deliveryFeeTiers: jsonb("delivery_fee_tiers").$type<{ from: string; fee: string }[]>(),
  /**
   * Avis de paiement (v0.492, Jonas 16/12/2026) : le fournisseur reçoit un e-mail quand sa facture est payée. Coché par défaut ;
   * décoché, ce fournisseur n'est jamais prévenu (l'interrupteur général du restaurant reste prioritaire).
   */
  paymentNoticeEnabled: boolean("payment_notice_enabled").notNull().default(true),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /**
   * Supprimé par le restaurant (v0.354) : ses prix, numéros client, planning et logo sont effacés ; la ligne ne reste que
   * pour nommer les commandes, réceptions et factures passées (historique comptable et HACCP). Toujours archivé aussi.
   */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("suppliers_platform_idx").on(t.platformSupplierId),
  check("suppliers_fee_mode_ck", sql`${t.deliveryFeeMode} IN ('none', 'fixed', 'tiers', 'percent')`),
  check("suppliers_delivery_days_ck", sql`${t.deliveryDays} <@ ARRAY[1,2,3,4,5,6,7]`),
  check("suppliers_cutoff_ck", sql`${t.orderCutoff} IS NULL OR ${t.orderCutoff} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  check("suppliers_min_order_qty_ck", sql`(${t.minOrderQuantity} IS NULL AND ${t.minOrderUnit} IS NULL) OR (${t.minOrderQuantity} > 0 AND ${t.minOrderUnit} IN ('bouteille', 'L'))`),
  uniqueIndex("suppliers_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
  check("suppliers_siret_ck", sql`${t.siret} IS NULL OR ${t.siret} ~ '^[0-9]{14}$'`),
  check("suppliers_terms_ck", sql`${t.paymentTermsDays} IS NULL OR (${t.paymentTermsDays} >= 0 AND ${t.paymentTermsDays} <= 365)`),
]);

/**
 * Logo d'un fournisseur (v0.196), à part de sa fiche pour ne pas alourdir les listes : déposé par le restaurant
 * (PNG, JPEG ou WebP, 300 Ko au plus). Sans logo, ses initiales sont affichées.
 */
export const supplierLogos = pgTable("supplier_logos", {
  supplierId: uuid("supplier_id").primaryKey().references(() => suppliers.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  data: bytea("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("supplier_logos_org_idx").on(t.organizationId),
  check("supplier_logos_mime_ck", sql`${t.mime} IN ('image/png', 'image/jpeg', 'image/webp')`),
  check("supplier_logos_size_ck", sql`octet_length(${t.data}) <= 307200`),
]);

/** Article acheté (ingrédient, boisson, consommable). Sert à l'historique des prix. */
/**
 * Base Achats commune (v0.226, « centrale d'achat » du porteur) : produits de départ copiés dans chaque nouvel abonné Achats,
 * gérés depuis l'administration ALTAIR (super-administrateur ou responsable des achats de la plateforme). Pas d'organisation :
 * table de la plateforme. Produits seulement pour l'instant ; fournisseurs et prix pourront s'y ajouter.
 */
export const platformCatalogItems = pgTable("platform_catalog_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  unit: text("unit").notNull().$type<(typeof PURCHASE_UNIT_CODES)[number]>(),
  category: text("category").notNull().default("food"),
  family: text("family"),
  packLabel: text("pack_label"),
  packSize: numeric("pack_size", { precision: 19, scale: 4 }),
  /** Taux de TVA d'achat (v0.290) : 0, 0,055, 0,10 ou 0,20 ; null = à choisir. */
  vatRate: numeric("vat_rate", { precision: 6, scale: 4 }),
  /** Masqué : n'est plus proposé aux nouveaux abonnés ; les restaurants qui l'ont déjà le gardent. */
  hiddenAt: timestamp("hidden_at", { withTimezone: true }),
  /** Supprimé : retiré aussi des restaurants qui ne l'ont ni modifié ni utilisé. */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("platform_catalog_name_unit_uq").on(sql`lower(${t.name})`, t.unit).where(sql`${t.archivedAt} IS NULL`),
  check("platform_catalog_pack_ck", sql`${t.packSize} IS NULL OR ${t.packSize} > 0`),
  check("platform_catalog_vat_ck", sql`${t.vatRate} IS NULL OR ${t.vatRate} IN (0, 0.055, 0.10, 0.20)`),
  check("platform_catalog_items_unit_ck", sql`${t.unit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
]);

/** Fournisseurs de la base Achats commune (v0.227, « partage tout ») : fiche, conditions et planning de commande. */
export const platformCatalogSuppliers = pgTable("platform_catalog_suppliers", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  family: text("family"),
  defaultCategory: text("default_category").notNull().default("food"),
  email: text("email"),
  orderEmail: text("order_email"),
  phone: text("phone"),
  siret: text("siret"),
  addressLine: text("address_line"),
  postalCode: text("postal_code"),
  city: text("city"),
  minOrderHt: money("min_order_ht"),
  orderCutoff: text("order_cutoff"),
  leadTimeDays: integer("lead_time_days"),
  deliveryDays: integer("delivery_days").array().notNull().default(sql`'{}'::integer[]`),
  deliveryFeeMode: text("delivery_fee_mode").notNull().default("none"),
  deliveryFeeFixed: money("delivery_fee_fixed"),
  deliveryFeeTiers: jsonb("delivery_fee_tiers").$type<{ from: string; fee: string }[]>(),
  orderNote: text("order_note"),
  hiddenAt: timestamp("hidden_at", { withTimezone: true }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("platform_suppliers_name_uq").on(sql`lower(${t.name})`).where(sql`${t.archivedAt} IS NULL`),
  check("platform_suppliers_fee_mode_ck", sql`${t.deliveryFeeMode} IN ('none', 'fixed', 'tiers')`),
  check("platform_suppliers_days_ck", sql`${t.deliveryDays} <@ ARRAY[1,2,3,4,5,6,7]`),
  check("platform_suppliers_cutoff_ck", sql`${t.orderCutoff} IS NULL OR ${t.orderCutoff} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
]);

/** Prix de la base Achats commune (v0.227) : un fournisseur, un produit, sa référence, son prix et son colis. */
export const platformCatalogOffers = pgTable("platform_catalog_offers", {
  id: uuid("id").primaryKey().defaultRandom(),
  supplierId: uuid("supplier_id").notNull().references(() => platformCatalogSuppliers.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => platformCatalogItems.id, { onDelete: "cascade" }),
  supplierRef: text("supplier_ref"),
  label: text("label"),
  priceHt: numeric("price_ht", { precision: 19, scale: 6 }).notNull(),
  contentQuantity: numeric("content_quantity", { precision: 19, scale: 4 }).notNull(),
  contentUnit: text("content_unit").notNull().$type<(typeof PURCHASE_UNIT_CODES)[number]>(),
  packLabel: text("pack_label"),
  /** Poids ou volume d'une unité vendue (v0.259, ex. 75 cl la bouteille, 2,5 kg la barquette) : L, cl, kg ou g. */
  netQuantity: numeric("net_quantity", { precision: 19, scale: 4 }),
  netUnit: text("net_unit"),
  /** Réservé à certains restaurants (v0.259) : seuls les comptes de platform_offer_assignments reçoivent ce prix. */
  restricted: boolean("restricted").notNull().default(false),
  priceDate: date("price_date"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  check("platform_offers_net_ck", sql`(${t.netQuantity} IS NULL AND ${t.netUnit} IS NULL) OR (${t.netQuantity} > 0 AND ${t.netUnit} IN ('L', 'cl', 'kg', 'g'))`),
  index("platform_offers_supplier_idx").on(t.supplierId),
  index("platform_offers_item_idx").on(t.itemId),
  uniqueIndex("platform_offers_active_uq").on(t.supplierId, t.itemId, sql`lower(coalesce(${t.supplierRef}, ''))`).where(sql`${t.archivedAt} IS NULL`),
  check("platform_offers_price_ck", sql`${t.priceHt} >= 0 AND ${t.contentQuantity} > 0`),
  check("platform_catalog_offers_content_unit_ck", sql`${t.contentUnit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
]);

/** Fournisseurs de la base Achats attribués à un compte en mode « seulement ceux cochés » (v0.230, Admin ALTAIR › fiche client). */
export const platformSupplierAssignments = pgTable("platform_supplier_assignments", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  supplierId: uuid("supplier_id").notNull().references(() => platformCatalogSuppliers.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.organizationId, t.supplierId] }),
  index("platform_supplier_assignments_supplier_idx").on(t.supplierId),
]);

/** Restaurants (comptes) autorisés à utiliser un prix réservé de la base Achats (v0.255, Admin ALTAIR › Fournisseurs et prix). */
export const platformOfferAssignments = pgTable("platform_offer_assignments", {
  offerId: uuid("offer_id").notNull().references(() => platformCatalogOffers.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.offerId, t.organizationId] }),
  index("platform_offer_assignments_org_idx").on(t.organizationId),
]);

/**
 * Fournisseur de la base masqué pour certains restaurants (v0.288, demande du porteur du 08/12/2026) : sa fiche est archivée
 * chez eux (historique gardé, plus proposé dans Commander) et ne leur revient pas tant qu'il reste coché.
 */
export const platformSupplierHidden = pgTable("platform_supplier_hidden", {
  supplierId: uuid("supplier_id").notNull().references(() => platformCatalogSuppliers.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.supplierId, t.organizationId] }),
  index("platform_supplier_hidden_org_idx").on(t.organizationId),
]);

/**
 * Prix d'un compte (établissement inscrit) pour un prix de la base (v0.302, demande du porteur du 10/12/2026 : « chaque
 * établissement ses fournisseurs, ses prix, ses mercuriales »). Absent = le prix de la base (copié au départ, choix du porteur).
 * Prix exprimé pour le conditionnement du prix de la base (même contenu).
 */
export const platformOfferAccountPrices = pgTable("platform_offer_account_prices", {
  offerId: uuid("offer_id").notNull().references(() => platformCatalogOffers.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  priceHt: numeric("price_ht", { precision: 19, scale: 6 }).notNull(),
  priceDate: date("price_date"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.offerId, t.organizationId] }),
  index("platform_offer_account_prices_org_idx").on(t.organizationId),
  check("platform_offer_account_prices_price_ck", sql`${t.priceHt} >= 0`),
]);

/** Prix de la base masqué dans Commander pour certains restaurants (v0.262) : appliqué aussi aux restaurants qui reçoivent le prix plus tard. */
export const platformOfferHidden = pgTable("platform_offer_hidden", {
  offerId: uuid("offer_id").notNull().references(() => platformCatalogOffers.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.offerId, t.organizationId] }),
  index("platform_offer_hidden_org_idx").on(t.organizationId),
]);

/**
 * Icône choisie par l'administration ALTAIR pour une famille de produits (v0.308, demande du porteur du 10/12/2026) :
 * commune à toute la plateforme (pas d'organisation), affichée partout où la famille apparaît (Base Achats, Commander,
 * mercuriales). Clé = nom de famille normalisé (sans accents ni casse) ; « Sans famille » a la clé « sans famille ».
 */
export const platformFamilyIcons = pgTable("platform_family_icons", {
  familyKey: text("family_key").primaryKey(),
  family: text("family").notNull(),
  icon: text("icon").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Numéro client d'un établissement chez un fournisseur (v0.296, demande du porteur du 09/12/2026 : fournisseurs communs,
 * mais « chaque établissement a son propre numéro client »). Saisi par l'administration ALTAIR ; seul celui de
 * l'établissement qui commande est imprimé sur son bon. Un même numéro ne sert pas à deux établissements chez un fournisseur.
 */
export const supplierCustomerRefs = pgTable("supplier_customer_refs", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "cascade" }),
  customerRef: text("customer_ref").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.establishmentId, t.supplierId] }),
  uniqueIndex("supplier_customer_refs_unique_ref").on(t.supplierId, sql`lower(${t.customerRef})`),
  index("supplier_customer_refs_org_idx").on(t.organizationId),
  check("supplier_customer_refs_ref_ck", sql`length(trim(${t.customerRef})) BETWEEN 1 AND 60`),
]);

export const purchaseItems = pgTable("purchase_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  unit: text("unit").notNull().$type<(typeof PURCHASE_UNIT_CODES)[number]>(),
  category: text("category").notNull(),
  /** Famille libre (ex. Fruits, Bière) et zone de stockage (ex. Chambre froide). */
  family: text("family"),
  storageZone: text("storage_zone"),
  /** Conditionnement d'achat : libellé (Colis, Carton…) et nombre d'unités de stock qu'il contient. */
  packLabel: text("pack_label"),
  packSize: numeric("pack_size", { precision: 19, scale: 4 }),
  /**
   * Contenance d'une unité de stock achetée au compte (v0.327) : 1 bouteille = 75 cl, 1 barquette = 2,5 kg.
   * Sert à doser le produit en L, cl, ml, kg ou g dans les fiches techniques. Null = lue dans le nom, sinon inconnue.
   */
  netQuantity: numeric("net_quantity", { precision: 19, scale: 4 }),
  netUnit: text("net_unit"),
  /** Taux de TVA d'achat (v0.290) : 0, 0,055, 0,10 ou 0,20 ; null = à choisir (Donnée manquante). */
  vatRate: numeric("vat_rate", { precision: 6, scale: 4 }),
  defaultSupplierId: uuid("default_supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  supplierRef: text("supplier_ref"),
  /** Code-barres (EAN/UPC/GTIN, clé vérifiée) : retrouver le produit en le scannant à l'inventaire ou à la réception. */
  barcode: text("barcode"),
  /** Prix catalogue HT par unité de stock, saisi à la main ; utilisé seulement en l'absence de facture. */
  catalogPriceHt: numeric("catalog_price_ht", { precision: 19, scale: 6 }),
  catalogPriceDate: date("catalog_price_date"),
  /** Allergènes réglementaires (codes de src/lib/recipes/allergens.ts) : contient / peut contenir des traces. */
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  allergenTraces: text("allergen_traces").array().notNull().default(sql`'{}'::text[]`),
  /**
   * Allergènes vérifiés (étiquette ou fiche technique du fournisseur) : date et auteur. Sans vérification, un produit sans
   * allergène déclaré n'est jamais présenté comme « sans allergène » (page publique : « demandez au personnel »).
   */
  allergensVerifiedAt: timestamp("allergens_verified_at", { withTimezone: true }),
  allergensVerifiedBy: uuid("allergens_verified_by").references(() => users.id, { onDelete: "set null" }),
  /** DLC secondaire (v0.170) : jours de conservation une fois le conditionnement ouvert (J+n), choisis par l'équipe. Null = à saisir. */
  openedShelfLifeDays: smallint("opened_shelf_life_days"),
  /** Décongélation (v0.399) : jours de conservation après la mise en décongélation au froid (J+n), choisis par l'équipe. Null = à saisir. */
  thawedShelfLifeDays: smallint("thawed_shelf_life_days"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  /** Produit venu de la base Achats commune (v0.226) : suit ses mises à jour tant que le restaurant ne l'a pas modifié. */
  platformItemId: uuid("platform_item_id").references(() => platformCatalogItems.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  index("purchase_items_platform_idx").on(t.platformItemId),
  check("purchase_items_opened_life_ck", sql`${t.openedShelfLifeDays} IS NULL OR ${t.openedShelfLifeDays} BETWEEN 1 AND 60`),
  check("purchase_items_pack_ck", sql`${t.packSize} IS NULL OR ${t.packSize} > 0`),
  check("purchase_items_net_ck", sql`(${t.netQuantity} IS NULL AND ${t.netUnit} IS NULL) OR (${t.netQuantity} > 0 AND ${t.netUnit} IN ('L', 'cl', 'ml', 'kg', 'g'))`),
  check("purchase_items_vat_ck", sql`${t.vatRate} IS NULL OR ${t.vatRate} IN (0, 0.055, 0.10, 0.20)`),
  check("purchase_items_catalog_ck", sql`${t.catalogPriceHt} IS NULL OR ${t.catalogPriceHt} >= 0`),
  uniqueIndex("purchase_items_org_name_unit_uq").on(t.organizationId, sql`lower(${t.name})`, t.unit),
  uniqueIndex("purchase_items_org_barcode_uq").on(t.organizationId, t.barcode).where(sql`${t.barcode} IS NOT NULL`),
  check("purchase_items_unit_ck", sql`${t.unit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
]);

/**
 * Catégories (familles) de produits propres à chaque restaurant (v0.356, demande du porteur du 12/12/2026) : ordre des
 * pastilles, icône choisie ou image importée (déjà ramenée à la taille d'une icône par le navigateur). Appliquées partout
 * où les familles s'affichent (Commander, Mercuriales). Le nom affiché reste celui porté par les produits.
 */
export const purchaseFamilies = pgTable("purchase_families", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** Nom normalisé (casse, accents, pluriel ignorés), clé unique par organisation. */
  familyKey: text("family_key").notNull(),
  family: text("family").notNull(),
  /** Place de la pastille (0 = première) ; null = après les catégories rangées, par ordre alphabétique. */
  position: integer("position"),
  icon: text("icon"),
  image: bytea("image"),
  imageMime: text("image_mime"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("purchase_families_org_key_uq").on(t.organizationId, t.familyKey),
  check("purchase_families_position_ck", sql`${t.position} IS NULL OR ${t.position} >= 0`),
  check("purchase_families_image_ck", sql`(${t.image} IS NULL AND ${t.imageMime} IS NULL) OR (${t.imageMime} IN ('image/png', 'image/jpeg', 'image/webp') AND octet_length(${t.image}) <= 204800)`),
]);

export const purchaseInvoices = pgTable("purchase_invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "restrict" }),
  invoiceNumber: text("invoice_number").notNull(),
  /** facture ou avoir (montants de l'avoir stockés en positif, signe appliqué aux totaux). */
  kind: text("kind").notNull().default("invoice"),
  invoiceDate: date("invoice_date").notNull(),
  dueDate: date("due_date"),
  totalHt: money("total_ht").notNull(),
  totalVat: money("total_vat").notNull(),
  totalTtc: money("total_ttc").notNull(),
  /** TTC imprimé sur la facture, saisi pour contrôle ; un écart est signalé, jamais corrigé en silence. */
  printedTtc: money("printed_ttc"),
  /** Bon de commande réceptionné dont cette facture est issue : ses quantités sont alors comptées par la réception. */
  purchaseOrderId: uuid("purchase_order_id").references((): AnyPgColumn => purchaseOrders.id, { onDelete: "restrict" }),
  /** Demande d'avoir soldée par cet avoir. */
  creditRequestId: uuid("credit_request_id").references((): AnyPgColumn => creditRequests.id, { onDelete: "restrict" }),
  dataStatus: dataStatusEnum("data_status").notNull().default("real_unvalidated"),
  notes: text("notes"),
  /** Payée (date de paiement) : posée par le rapprochement bancaire ou à la main. Sans date, la facture compte dans la prévision de trésorerie. */
  paidAt: date("paid_at", { mode: "string" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancellationReason: text("cancellation_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("purchase_invoices_period_idx").on(t.organizationId, t.establishmentId, t.invoiceDate),
  uniqueIndex("purchase_invoices_number_uq").on(t.organizationId, t.supplierId, t.kind, sql`lower(${t.invoiceNumber})`).where(sql`${t.cancelledAt} IS NULL`),
  uniqueIndex("purchase_invoices_credit_request_uq").on(t.creditRequestId).where(sql`${t.cancelledAt} IS NULL AND ${t.creditRequestId} IS NOT NULL`),
  uniqueIndex("purchase_invoices_order_uq").on(t.purchaseOrderId).where(sql`${t.cancelledAt} IS NULL AND ${t.kind} = 'invoice' AND ${t.purchaseOrderId} IS NOT NULL`),
  check("purchase_invoices_kind_ck", sql`${t.kind} IN ('invoice', 'credit_note')`),
  check("purchase_invoices_ttc_ck", sql`${t.totalTtc} = ${t.totalHt} + ${t.totalVat}`),
  check("purchase_invoices_due_ck", sql`${t.dueDate} IS NULL OR ${t.dueDate} >= ${t.invoiceDate}`),
]);

export const purchaseInvoiceLines = pgTable("purchase_invoice_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  invoiceId: uuid("invoice_id").notNull().references(() => purchaseInvoices.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "restrict" }),
  label: text("label").notNull(),
  category: text("category").notNull(),
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  unit: text("unit").notNull(),
  /** Prix unitaire HT après remise, précision 6 décimales (prix au kg, au cl…). */
  unitPriceHt: numeric("unit_price_ht", { precision: 19, scale: 6 }).notNull(),
  vatRate: numeric("vat_rate", { precision: 6, scale: 4 }).notNull(),
  lineHt: money("line_ht").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("purchase_lines_invoice_idx").on(t.invoiceId),
  index("purchase_lines_item_idx").on(t.organizationId, t.itemId),
  check("purchase_lines_qty_ck", sql`${t.quantity} > 0`),
  check("purchase_lines_price_ck", sql`${t.unitPriceHt} >= 0`),
]);

/* ──────────────── Stocks et fiches techniques (Phase 3, lot 3) ──────────────── */

/** Inventaire physique daté d'un établissement. Brouillon modifiable, puis validé (figé). */
export const inventories = pgTable("inventories", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  countDate: date("count_date").notNull(),
  label: text("label"),
  status: text("status").notNull().default("draft"),
  totalValue: money("total_value"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  validatedBy: uuid("validated_by").references(() => users.id),
  validatedAt: timestamp("validated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("inventories_est_idx").on(t.organizationId, t.establishmentId, t.countDate),
  check("inventories_status_ck", sql`${t.status} IN ('draft', 'validated')`),
  uniqueIndex("inventories_validated_day_uq").on(t.establishmentId, t.countDate).where(sql`${t.status} = 'validated'`),
]);

export const inventoryLines = pgTable("inventory_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  inventoryId: uuid("inventory_id").notNull().references(() => inventories.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "restrict" }),
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  /** Coût unitaire HT retenu à la validation (dernier prix d'achat à la date d'inventaire). Null = prix inconnu. */
  unitCost: numeric("unit_cost", { precision: 19, scale: 6 }),
  value: money("value"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("inventory_lines_item_uq").on(t.inventoryId, t.itemId),
  check("inventory_lines_qty_ck", sql`${t.quantity} >= 0`),
]);

/**
 * Catégories des fiches techniques (v0.221) : Entrées, Pizzas, Sauces et condiments… avec une icône. Liste d'un restaurant
 * créée d'office (`key` = catégorie par défaut, src/lib/recipes/categories.ts), modifiable ; `key` null = ajoutée par le restaurant.
 */
export const recipeCategories = pgTable("recipe_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  key: text("key"),
  name: text("name").notNull(),
  icon: text("icon").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  index("recipe_categories_org_idx").on(t.organizationId, t.sortOrder),
  uniqueIndex("recipe_categories_name_uq").on(t.organizationId, sql`lower(${t.name})`),
  uniqueIndex("recipe_categories_key_uq").on(t.organizationId, t.key).where(sql`${t.key} IS NOT NULL`),
]);

/** Fiche technique : recette d'un plat ou d'une boisson vendue. */
export const recipes = pgTable("recipes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  course: text("course").notNull().default("plat"),
  /** Catégorie choisie (v0.221) ; null = rangée automatiquement d'après le nom et le type (guessRecipeCategoryKey). */
  categoryId: uuid("category_id").references(() => recipeCategories.id, { onDelete: "set null" }),
  portions: numeric("portions", { precision: 10, scale: 2 }).notNull().default("1"),
  sellingPriceTtc: money("selling_price_ttc"),
  vatRate: numeric("vat_rate", { precision: 6, scale: 4 }).notNull().default("0.10"),
  method: text("method"),
  /** Rendement d'une préparation (ex. 2 L de fond) : permet de l'utiliser en sous-recette au poids ou au volume. */
  yieldQuantity: numeric("yield_quantity", { precision: 19, scale: 4 }),
  yieldUnit: text("yield_unit").$type<(typeof YIELD_UNIT_CODES)[number]>(),
  /** Étapes de fabrication, dans l'ordre. */
  steps: jsonb("steps").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** Marge brute minimum visée (% du prix de vente HT) ; null = valeur par défaut. */
  targetMarginPct: numeric("target_margin_pct", { precision: 5, scale: 2 }),
  /** Allergènes ajoutés à la main (en plus de ceux des ingrédients), ex. contamination en cuisine. */
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  allergenTraces: text("allergen_traces").array().notNull().default(sql`'{}'::text[]`),
  /** Contrôle qualité par plat (v0.162) : poids d'une portion servie en grammes, tolérance en %, dressage attendu. Null = pas de cible. */
  portionWeightG: integer("portion_weight_g"),
  qualityTolerancePct: smallint("quality_tolerance_pct"),
  platingStandard: text("plating_standard"),
  /** Étiquettes cuisine (v0.170) : durée de conservation après fabrication (J+n) et consigne de conservation imprimée. Null = à saisir à l'impression. */
  shelfLifeDays: smallint("shelf_life_days"),
  storageNote: text("storage_note"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  index("recipes_category_idx").on(t.categoryId),
  check("recipes_shelf_life_ck", sql`${t.shelfLifeDays} IS NULL OR ${t.shelfLifeDays} BETWEEN 1 AND 90`),
  uniqueIndex("recipes_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
  check("recipes_portions_ck", sql`${t.portions} > 0`),
  check("recipes_yield_ck", sql`(${t.yieldQuantity} IS NULL AND ${t.yieldUnit} IS NULL) OR (${t.yieldQuantity} > 0 AND ${t.yieldUnit} IS NOT NULL)`),
  check("recipes_margin_ck", sql`${t.targetMarginPct} IS NULL OR (${t.targetMarginPct} >= 0 AND ${t.targetMarginPct} < 100)`),
  check("recipes_quality_ck", sql`(${t.portionWeightG} IS NULL OR ${t.portionWeightG} BETWEEN 1 AND 20000) AND (${t.qualityTolerancePct} IS NULL OR ${t.qualityTolerancePct} BETWEEN 1 AND 50)`),
  check("recipes_yield_unit_ck", sql`${t.yieldUnit} IS NULL OR ${t.yieldUnit} IN (${sql.raw(sqlInList(YIELD_UNIT_CODES))})`),
]);

export const recipeLines = pgTable("recipe_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  /** Soit un produit acheté, soit une autre fiche (sous-recette / préparation de base). */
  itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "restrict" }),
  subRecipeId: uuid("sub_recipe_id").references((): AnyPgColumn => recipes.id, { onDelete: "restrict" }),
  /** Quantité brute pour la recette entière, dans l'unité indiquée (convertie vers l'unité d'achat ou de rendement). */
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  unit: text("unit").notNull(),
  /**
   * Perte de préparation (épluchage, parage, cuisson) en % du brut. Renseignée : `quantity` est la quantité NETTE et le coût
   * comme la sortie de stock portent sur la quantité brute = nette ÷ (1 − perte). NULL : `quantity` est la quantité brute.
   */
  wastePct: numeric("waste_pct", { precision: 5, scale: 2 }),
  createdAt: createdAt(),
}, (t) => [
  index("recipe_lines_recipe_idx").on(t.recipeId),
  check("recipe_lines_waste_ck", sql`${t.wastePct} IS NULL OR (${t.wastePct} >= 0 AND ${t.wastePct} < 100)`),
  index("recipe_lines_sub_idx").on(t.subRecipeId),
  check("recipe_lines_qty_ck", sql`${t.quantity} > 0`),
  check("recipe_lines_source_ck", sql`(${t.itemId} IS NULL) <> (${t.subRecipeId} IS NULL)`),
  check("recipe_lines_self_ck", sql`${t.subRecipeId} IS NULL OR ${t.subRecipeId} <> ${t.recipeId}`),
]);

/**
 * Versions d'une fiche technique (K-115) : composition (portions, rendement, lignes) applicable à partir d'une date.
 * La version 1 n'a pas de date (« depuis toujours ») ; une modification de composition crée une version datée.
 * La consommation théorique et le menu engineering appliquent à chaque jour de vente la version en vigueur ce jour-là.
 */
export const recipeVersions = pgTable("recipe_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  /** NULL = version d'origine (s'applique à toutes les ventes antérieures à la version suivante). */
  effectiveFrom: date("effective_from", { mode: "string" }),
  portions: numeric("portions", { precision: 10, scale: 2 }).notNull(),
  yieldQuantity: numeric("yield_quantity", { precision: 19, scale: 4 }),
  yieldUnit: text("yield_unit").$type<(typeof YIELD_UNIT_CODES)[number]>(),
  lines: jsonb("lines").$type<{ itemId: string | null; subRecipeId: string | null; quantity: string; unit: string; wastePct?: string | null }[]>().notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("recipe_versions_no_uq").on(t.recipeId, t.version),
  uniqueIndex("recipe_versions_from_uq").on(t.recipeId, t.effectiveFrom),
  uniqueIndex("recipe_versions_origin_uq").on(t.recipeId).where(sql`${t.effectiveFrom} IS NULL`),
  index("recipe_versions_org_idx").on(t.organizationId, t.effectiveFrom),
  check("recipe_versions_ck", sql`${t.version} >= 1 AND ${t.portions} > 0 AND ((${t.version} = 1) = (${t.effectiveFrom} IS NULL))`),
  check("recipe_versions_yield_unit_ck", sql`${t.yieldUnit} IS NULL OR ${t.yieldUnit} IN (${sql.raw(sqlInList(YIELD_UNIT_CODES))})`),
]);

/* ──────────────── Stock en continu et pertes (lot 3 bis, étape 1) ──────────────── */

/** Seuils de stock d'un produit pour un établissement (en unité de stock). */
export const itemStockSettings = pgTable("item_stock_settings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "cascade" }),
  minStock: numeric("min_stock", { precision: 19, scale: 4 }),
  targetStock: numeric("target_stock", { precision: 19, scale: 4 }),
  /** Seuil de surstock en jours de couverture propre au produit (FIN-STOCK-007) ; NULL = réglage de l'établissement. */
  overstockDays: integer("overstock_days"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("item_stock_settings_uq").on(t.establishmentId, t.itemId),
  check("item_stock_settings_ck", sql`(${t.minStock} IS NULL OR ${t.minStock} >= 0) AND (${t.targetStock} IS NULL OR ${t.targetStock} >= 0) AND (${t.overstockDays} IS NULL OR ${t.overstockDays} BETWEEN 1 AND 365)`),
]);

/** Correspondance produit vendu (libellé caisse normalisé) → fiche technique (FIN-STOCK-004, ADR-088). Niveau organisation, appliquée à la lecture. */
export const salesProductRecipes = pgTable("sales_product_recipes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** normalizeLabelKey(produit) : même clé que sales_family_rules. */
  matchKey: text("match_key").notNull(),
  matchLabel: text("match_label").notNull(),
  /** NULL = produit déclaré « hors stock » (supplément, service, carte cadeau…). */
  recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "restrict" }),
  /** Portions de la fiche consommées par unité vendue (ex. 0.5 pour une demi-portion). */
  portionsPerSale: numeric("portions_per_sale", { precision: 10, scale: 4 }),
  /** Code article de la caisse (K-117) : une vente portant ce code suit cette correspondance, quel que soit son libellé. */
  matchCode: text("match_code"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedBy: uuid("updated_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("sales_product_recipes_key_uq").on(t.organizationId, t.matchKey),
  uniqueIndex("sales_product_recipes_code_uq").on(t.organizationId, t.matchCode).where(sql`${t.matchCode} IS NOT NULL`),
  index("sales_product_recipes_recipe_idx").on(t.recipeId),
  check("sales_product_recipes_ck", sql`(${t.recipeId} IS NULL AND ${t.portionsPerSale} IS NULL) OR (${t.recipeId} IS NOT NULL AND ${t.portionsPerSale} > 0)`),
]);

/** Rotation et surstock par établissement (FIN-STOCK-007). overstock_days NULL = aucune alerte (aucun seuil inventé). */
export const stockRotationSettings = pgTable("stock_rotation_settings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  overstockDays: integer("overstock_days"),
  /** Fenêtre de calcul de la consommation moyenne journalière (paramètre de méthode, pas un seuil métier). */
  lookbackDays: integer("lookback_days").notNull().default(28),
  /**
   * Base des états (rupture, sous le minimum) et des quantités à commander (K-118) : « compte » (stock compté en continu, défaut)
   * ou « theorique » (stock théorique quand il est calculable pour le produit, sinon le compté). La valeur du stock reste au compté.
   */
  levelBasis: text("level_basis").notNull().default("compte"),
  /** Alerte de péremption : jours avant la DLC / DDM (0 = le jour même). Préférence de l'établissement, pas une règle sanitaire. */
  expiryAlertDays: integer("expiry_alert_days").notNull().default(2),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("stock_rotation_settings_est_uq").on(t.establishmentId),
  check("stock_rotation_overstock_ck", sql`${t.overstockDays} IS NULL OR ${t.overstockDays} BETWEEN 1 AND 365`),
  check("stock_rotation_lookback_ck", sql`${t.lookbackDays} BETWEEN 7 AND 365`),
  check("stock_rotation_basis_ck", sql`${t.levelBasis} IN ('compte', 'theorique')`),
  check("stock_rotation_expiry_ck", sql`${t.expiryAlertDays} BETWEEN 0 AND 30`),
]);

/**
 * Lot reçu avec une date limite (DLC ou DDM, ex-DLUO) : saisi à la réception d'une commande ou à la main (livraison sans commande).
 * Le reste en stock est estimé à la lecture (premier entré, premier sorti) ; un lot est clos quand il est écoulé, jeté ou retourné.
 */
export const stockExpiryLots = pgTable("stock_expiry_lots", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** HX-15 (v0.612) : un produit qui a des lots ne s'efface pas (lots = registre DLC, ajout seul, seule la clôture change). */
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "no action" }),
  /** dlc (date limite de consommation) ou ddm (date de durabilité minimale, ex-DLUO). */
  kind: text("kind").notNull(),
  expiresOn: date("expires_on", { mode: "string" }).notNull(),
  receivedOn: date("received_on", { mode: "string" }).notNull(),
  /** Quantité reçue, en unité de stock du produit. */
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  lotNumber: text("lot_number"),
  orderLineId: uuid("order_line_id").references(() => purchaseOrderLines.id, { onDelete: "set null" }),
  /** ecoule (consommé), perte (déclaré en perte), retour (rendu au fournisseur), erreur (saisie erronée). */
  closedReason: text("closed_reason"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedBy: uuid("closed_by").references(() => users.id),
  /** Perte « péremption » qui a clos ce lot automatiquement : l'annulation de la perte rouvre le lot. */
  lossId: uuid("loss_id").references((): AnyPgColumn => stockLosses.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("stock_expiry_lots_loss_idx").on(t.lossId).where(sql`${t.lossId} IS NOT NULL`),
  index("stock_expiry_lots_open_idx").on(t.organizationId, t.establishmentId, t.expiresOn).where(sql`${t.closedAt} IS NULL`),
  index("stock_expiry_lots_item_idx").on(t.establishmentId, t.itemId),
  check("stock_expiry_lots_kind_ck", sql`${t.kind} IN ('dlc', 'ddm')`),
  check("stock_expiry_lots_qty_ck", sql`${t.quantity} > 0`),
  check("stock_expiry_lots_close_ck", sql`(${t.closedAt} IS NULL) = (${t.closedReason} IS NULL) AND (${t.closedReason} IS NULL OR ${t.closedReason} IN ('ecoule', 'perte', 'retour', 'erreur'))`),
]);

/** Perte déclarée (casse, péremption…) : quantité en unité de stock, valorisée au dernier prix connu. Annulable, jamais modifiée. */
export const stockLosses = pgTable("stock_losses", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "restrict" }),
  lossDate: date("loss_date").notNull(),
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  reason: text("reason").notNull(),
  comment: text("comment"),
  unitCost: numeric("unit_cost", { precision: 19, scale: 6 }),
  value: money("value"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  /** Marchandise retirée du stock à la création d'une demande d'avoir (retour au fournisseur). */
  creditRequestId: uuid("credit_request_id").references((): AnyPgColumn => creditRequests.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
}, (t) => [
  index("stock_losses_est_idx").on(t.organizationId, t.establishmentId, t.lossDate),
  check("stock_losses_qty_ck", sql`${t.quantity} > 0`),
  check("stock_losses_reason_ck", sql`${t.reason} IN ('peremption', 'casse', 'erreur_production', 'retour_client', 'repas_personnel', 'offert', 'vol', 'retour_fournisseur', 'autre')`),
]);

/* ──────────────── Bons de commande (lot 3 bis, étape 2) ──────────────── */

/** Bon de commande fournisseur : brouillon → envoyée → confirmée → reçue (ou annulée). Figé une fois reçu ou annulé. */
export const purchaseOrders = pgTable("purchase_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "restrict" }),
  /** Numéro attribué à l'envoi (BC-AAAA-NNNN). */
  number: text("number"),
  status: text("status").notNull().default("draft"),
  expectedDate: date("expected_date").notNull(),
  comment: text("comment"),
  linesHt: money("lines_ht").notNull().default("0"),
  deliveryFeeHt: money("delivery_fee_ht").notNull().default("0"),
  totalHt: money("total_ht").notNull().default("0"),
  orderedAt: timestamp("ordered_at", { withTimezone: true }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  receivedDate: date("received_date"),
  receivedTime: text("received_time"),
  deliveryNoteNumber: text("delivery_note_number"),
  /** Écarts fournisseur (bon de livraison lu, facture Pennylane) vus et traités : l'alerte s'éteint jusqu'au prochain document. */
  supplierGapsAckAt: timestamp("supplier_gaps_ack_at", { withTimezone: true }),
  supplierGapsAckBy: uuid("supplier_gaps_ack_by").references((): AnyPgColumn => users.id),
  receivedHt: money("received_ht"),
  receptionComment: text("reception_comment"),
  receivedBy: uuid("received_by").references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelReason: text("cancel_reason"),
  /** Demande de prix d'origine (v0.165) et commande groupée multi-établissements dont ce bon fait partie (v0.166). */
  priceRequestId: uuid("price_request_id").references((): AnyPgColumn => priceRequests.id, { onDelete: "restrict" }),
  groupId: uuid("group_id").references((): AnyPgColumn => purchaseOrderGroups.id, { onDelete: "restrict" }),
  /** Reliquat (V2 §6) : bon créé à la réception partielle d'un autre bon, pour le reste attendu (déjà commandé chez le fournisseur). */
  backorderOfId: uuid("backorder_of_id").references((): AnyPgColumn => purchaseOrders.id, { onDelete: "no action" }),
  /** Commande récurrente (V2 §6) qui a préparé ce brouillon. */
  templateId: uuid("template_id").references((): AnyPgColumn => orderTemplates.id, { onDelete: "no action" }),
  /** Bon envoyé par e-mail au fournisseur depuis ALTAIR (v0.196) : adresse et heure de mise en file d'envoi. */
  emailedTo: text("emailed_to"),
  emailedAt: timestamp("emailed_at", { withTimezone: true }),
  /**
   * E-mails du bon dans la file d'envoi (audit Achats AC-02, v0.587) : l'état réel (en cours, parti, échec) se lit dans
   * email_outbox au lieu de considérer la commande comme reçue par le fournisseur dès la mise en file.
   */
  emailOutboxIds: uuid("email_outbox_ids").array(),
  /** Poste qui commande (v0.401) : cuisine, bar, salle, entretien. Vide = commande d'avant les postes (non affectée). */
  costCenter: text("cost_center"),
  /**
   * Commande à valider (v0.401) : brouillon qui dépasse le budget de la semaine de son poste, envoyé par quelqu'un qui n'a pas
   * le droit de valider. Elle part chez le fournisseur seulement quand un responsable la valide (ou revient en brouillon si refusée).
   */
  approvalRequestedAt: timestamp("approval_requested_at", { withTimezone: true }),
  approvalRequestedBy: uuid("approval_requested_by").references((): AnyPgColumn => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedBy: uuid("approved_by").references((): AnyPgColumn => users.id),
  rejectedAt: timestamp("rejected_at", { withTimezone: true }),
  rejectedBy: uuid("rejected_by").references((): AnyPgColumn => users.id),
  rejectReason: text("reject_reason"),
  /** Lot 3 de l'audit Achats (A-19) : notification « livraison attendue aujourd'hui » puis « livraison en retard », une fois chacune. */
  deliveryDueAlertAt: timestamp("delivery_due_alert_at", { withTimezone: true }),
  deliveryLateAlertAt: timestamp("delivery_late_alert_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  index("purchase_orders_group_idx").on(t.groupId),
  index("purchase_orders_approval_idx").on(t.organizationId, t.establishmentId).where(sql`${t.approvalRequestedAt} IS NOT NULL AND ${t.status} = 'draft'`),
  check("purchase_orders_cost_center_ck", sql`${t.costCenter} IS NULL OR ${t.costCenter} IN ('cuisine', 'bar', 'salle', 'entretien')`),
  index("purchase_orders_backorder_idx").on(t.backorderOfId),
  index("purchase_orders_template_idx").on(t.templateId),
  index("purchase_orders_est_idx").on(t.organizationId, t.establishmentId, t.status),
  uniqueIndex("purchase_orders_number_uq").on(t.organizationId, t.number),
  check("purchase_orders_status_ck", sql`${t.status} IN ('draft', 'sent', 'confirmed', 'received', 'cancelled')`),
  check("purchase_orders_time_ck", sql`${t.receivedTime} IS NULL OR ${t.receivedTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
]);

/**
 * Inventaire express de la semaine (lot 3 de l'audit Achats, A-21) : les 20 produits qui pèsent le plus, comptés en quelques
 * minutes et comparés au stock attendu. Ce n'est PAS un inventaire validé : il ne change ni le stock, ni la valorisation, ni le
 * coût matière (un inventaire partiel fausserait le stock des autres produits). Lignes figées au moment de l'enregistrement.
 */
export const expressCounts = pgTable("express_counts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  countDate: date("count_date").notNull(),
  lines: jsonb("lines").notNull().$type<ExpressCountLine[]>(),
  /** Somme des écarts valorisés (négatif = il manque de la marchandise), HT ; null si aucun écart n'est chiffrable. */
  gapValue: money("gap_value"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("express_counts_est_idx").on(t.establishmentId, t.countDate),
  index("express_counts_org_idx").on(t.organizationId),
  index("express_counts_created_by_idx").on(t.createdBy),
]);

/** Budget d'achat de la semaine par poste et par établissement (v0.401), HT. Au-delà, la commande d'un non-valideur devient « à valider ». */
export const purchaseBudgets = pgTable("purchase_budgets", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  costCenter: text("cost_center").notNull(),
  weeklyHt: money("weekly_ht").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("purchase_budgets_est_center_uq").on(t.establishmentId, t.costCenter),
  index("purchase_budgets_org_idx").on(t.organizationId),
  check("purchase_budgets_center_ck", sql`${t.costCenter} IN ('cuisine', 'bar', 'salle', 'entretien')`),
  check("purchase_budgets_amount_ck", sql`${t.weeklyHt} > 0`),
]);

/**
 * Panier partagé (lot 2 Achats, A-16) : un panier par établissement, commencé sur la tablette, fini sur le téléphone.
 * Lignes { produit, fournisseur, quantité dans les colis du fournisseur } ; la dernière écriture gagne (version = updated_at).
 */
export const purchaseCarts = pgTable("purchase_carts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  lines: jsonb("lines").$type<{ itemId: string; supplierId: string; amount: string }[]>().notNull().default(sql`'[]'::jsonb`),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("purchase_carts_establishment_uq").on(t.establishmentId), index("purchase_carts_org_idx").on(t.organizationId)]);

export const purchaseOrderLines = pgTable("purchase_order_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  orderId: uuid("order_id").notNull().references(() => purchaseOrders.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "restrict" }),
  /** Colis commandés (si le produit a un conditionnement) ; la quantité est toujours en unité de stock. */
  packs: numeric("packs", { precision: 19, scale: 4 }),
  packSize: numeric("pack_size", { precision: 19, scale: 4 }),
  packLabel: text("pack_label"),
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  unitPriceHt: numeric("unit_price_ht", { precision: 19, scale: 6 }).notNull(),
  lineHt: money("line_ht").notNull(),
  receivedQuantity: numeric("received_quantity", { precision: 19, scale: 4 }),
  receivedUnitPriceHt: numeric("received_unit_price_ht", { precision: 19, scale: 6 }),
  receivedLineHt: money("received_line_ht"),
  receptionNote: text("reception_note"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("purchase_order_lines_item_uq").on(t.orderId, t.itemId),
  check("purchase_order_lines_qty_ck", sql`${t.quantity} > 0 AND ${t.unitPriceHt} >= 0 AND (${t.receivedQuantity} IS NULL OR ${t.receivedQuantity} >= 0)`),
]);

/**
 * Commande récurrente (V2 §6) : liste de produits habituelle chez un fournisseur, préparée en brouillon les jours choisis.
 * Jamais envoyée toute seule : le brouillon attend la relecture de la personne qui commande.
 */
export const orderTemplates = pgTable("order_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** Jours ISO (1 = lundi … 7 = dimanche) où le brouillon est préparé ; vide = jamais automatiquement (modèle seulement). */
  weekdays: integer("weekdays").array().notNull().default(sql`'{}'::integer[]`),
  active: boolean("active").notNull().default(true),
  lastPreparedOn: date("last_prepared_on", { mode: "string" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  index("order_templates_org_idx").on(t.organizationId, t.establishmentId),
  index("order_templates_est_idx").on(t.establishmentId),
  index("order_templates_supplier_idx").on(t.supplierId),
  index("order_templates_created_by_idx").on(t.createdBy),
  check("order_templates_weekdays_ck", sql`${t.weekdays} <@ ARRAY[1,2,3,4,5,6,7]`),
]);

export const orderTemplateLines = pgTable("order_template_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  templateId: uuid("template_id").notNull().references(() => orderTemplates.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "cascade" }),
  /** Colis si le produit a un conditionnement, sinon quantité en unité de stock (comme une ligne de brouillon). */
  amount: numeric("amount", { precision: 19, scale: 4 }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("order_template_lines_item_uq").on(t.templateId, t.itemId),
  index("order_template_lines_item_idx").on(t.itemId),
  index("order_template_lines_org_idx").on(t.organizationId),
  check("order_template_lines_amount_ck", sql`${t.amount} > 0`),
]);

/* ──────────────── Demandes d'avoir (lot 3 bis, étape 3) ──────────────── */

/**
 * Demande d'avoir au fournisseur : ouverte → envoyée → acceptée (avoir saisi et lié) ou refusée ; annulable tant qu'elle n'est pas soldée.
 * Les lignes ne sont jamais modifiées (trigger) ; refusée ou annulée = figée.
 */
export const creditRequests = pgTable("credit_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "restrict" }),
  /** Numéro DA-AAAA-NNNN attribué à la création. */
  number: text("number").notNull(),
  status: text("status").notNull().default("open"),
  requestDate: date("request_date").notNull(),
  purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, { onDelete: "restrict" }),
  invoiceId: uuid("invoice_id").references(() => purchaseInvoices.id, { onDelete: "restrict" }),
  totalHt: money("total_ht").notNull(),
  comment: text("comment"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  /** Dernière relance envoyée au fournisseur (lot Achats 3) : le délai de 7 jours repart de là. */
  lastRemindedAt: timestamp("last_reminded_at", { withTimezone: true }),
  reminderCount: integer("reminder_count").notNull().default(0),
  /** Montant HT de l'avoir obtenu (renseigné quand l'avoir lié est saisi). */
  creditedHt: money("credited_ht"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedBy: uuid("closed_by").references(() => users.id),
  closeReason: text("close_reason"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  index("credit_requests_est_idx").on(t.organizationId, t.establishmentId, t.status),
  uniqueIndex("credit_requests_number_uq").on(t.organizationId, t.number),
  check("credit_requests_status_ck", sql`${t.status} IN ('open', 'sent', 'accepted', 'refused', 'cancelled')`),
  check("credit_requests_total_ck", sql`${t.totalHt} > 0`),
]);

export const creditRequestLines = pgTable("credit_request_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull().references(() => creditRequests.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "restrict" }),
  label: text("label").notNull(),
  unit: text("unit").notNull(),
  category: text("category").notNull(),
  reason: text("reason").notNull(),
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  unitPriceHt: numeric("unit_price_ht", { precision: 19, scale: 6 }).notNull(),
  /**
   * Erreur de prix (v0.250) : prix de la mercuriale (ou prix commandé) et prix du bon de livraison ; le prix unitaire réclamé
   * est alors leur différence (calculée par ALTAIR). Null pour les autres motifs ou une ligne saisie sans ces deux prix.
   */
  expectedUnitPriceHt: numeric("expected_unit_price_ht", { precision: 19, scale: 6 }),
  deliveredUnitPriceHt: numeric("delivered_unit_price_ht", { precision: 19, scale: 6 }),
  amountHt: money("amount_ht").notNull(),
  note: text("note"),
  createdAt: createdAt(),
}, (t) => [
  index("credit_request_lines_req_idx").on(t.requestId),
  check("credit_request_lines_price_gap_ck", sql`(${t.expectedUnitPriceHt} IS NULL AND ${t.deliveredUnitPriceHt} IS NULL) OR (${t.expectedUnitPriceHt} >= 0 AND ${t.deliveredUnitPriceHt} > ${t.expectedUnitPriceHt})`),
  check("credit_request_lines_amount_ck", sql`${t.quantity} > 0 AND ${t.unitPriceHt} > 0 AND ${t.amountHt} > 0`),
  check("credit_request_lines_reason_ck", sql`${t.reason} IN ('manquant', 'abime', 'non_conforme', 'erreur_prix', 'erreur_quantite', 'dlc_courte', 'autre')`),
]);

/** Historique des changements de prix catalogue (import d'une mercuriale ou saisie) : alimente les alertes de hausse. */
export const catalogPriceChanges = pgTable("catalog_price_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "cascade" }),
  supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  /** Prix HT par unité de stock avant et après. Ancien prix null = premier prix connu. */
  oldPriceHt: numeric("old_price_ht", { precision: 19, scale: 6 }),
  newPriceHt: numeric("new_price_ht", { precision: 19, scale: 6 }).notNull(),
  effectiveDate: date("effective_date").notNull(),
  source: text("source").notNull(),
  fileName: text("file_name"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("catalog_price_changes_org_idx").on(t.organizationId, t.effectiveDate),
  check("catalog_price_changes_source_ck", sql`${t.source} IN ('import', 'manual')`),
  check("catalog_price_changes_price_ck", sql`${t.newPriceHt} >= 0 AND (${t.oldPriceHt} IS NULL OR ${t.oldPriceHt} >= 0)`),
]);

/* ───────────── Équipe (lot 4) ───────────── */

/** Salarié (ou dirigeant) d'un établissement. Données sensibles (NIR, IBAN) chiffrées au repos. */
export const employees = pgTable("employees", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  /** Équipe de planning (ex. Cuisine, Salle). */
  team: text("team").notNull(),
  /** Matricule interne, attribué automatiquement (1, 2, 3…) par organisation. */
  registryNumber: integer("registry_number").notNull(),
  gender: text("gender"),
  firstName: text("first_name").notNull(),
  birthName: text("birth_name").notNull(),
  lastName: text("last_name").notNull(),
  birthDate: date("birth_date"),
  birthPlace: text("birth_place"),
  nationality: text("nationality"),
  birthCountry: text("birth_country"),
  /** Département de naissance pour la DPAE (v0.137) : 2 chiffres, 2A/2B, 3 chiffres outre-mer, 99 = étranger. */
  birthDepartment: text("birth_department"),
  /** Célibataire, marié(e), pacsé(e)… (texte libre court). */
  familySituation: text("family_situation"),
  /** Titre de séjour / autorisation de travail (salariés étrangers hors UE) : type, numéro, échéance. */
  workPermitType: text("work_permit_type"),
  workPermitNumber: text("work_permit_number"),
  workPermitExpiry: date("work_permit_expiry"),
  /**
   * v0.326 : autorisations de travail (plusieurs par salarié : type officiel, numéro, début, expiration, date d'autorisation,
   * « pas encore reçue »). Les trois colonnes ci-dessus reprennent l'autorisation en cours (`legacyWorkPermitFields`). Réservé à team.sensitive.
   */
  workPermits: jsonb("work_permits").$type<WorkPermit[]>().notNull().default(sql`'[]'::jsonb`),
  socialSecurityEnc: text("social_security_enc"),
  ibanEnc: text("iban_enc"),
  bic: text("bic"),
  accountHolder: text("account_holder"),
  email: text("email"),
  phone: text("phone"),
  addressLine: text("address_line"),
  postalCode: text("postal_code"),
  city: text("city"),
  emergencyContact: text("emergency_contact"),
  emergencyPhone: text("emergency_phone"),
  /** Santé : reconnaissance de handicap (RQTH), visite d'information et de prévention, suivi renforcé. */
  disability: boolean("disability").notNull().default(false),
  medicalVisitDate: date("medical_visit_date"),
  /** Prochaine visite (date saisie par le restaurateur, jamais calculée par ALTAIR). Réservée à team.sensitive (ADR-095). */
  medicalVisitNextDue: date("medical_visit_next_due"),
  reinforcedMedical: boolean("reinforced_medical").notNull().default(false),
  /** Compte ALTAIR du salarié (espace salarié, étape 5). */
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  notes: text("notes"),
  /** Masqué du planning (toujours dans les effectifs) : n'y apparaît plus sauf s'il a un shift ou une absence la semaine affichée. */
  planningHidden: boolean("planning_hidden").notNull().default(false),
  /** Responsable hiérarchique (v0.211, fiche salarié) : un autre salarié de l'organisation ; « Supervise N personnes » en découle. */
  managerId: uuid("manager_id").references((): AnyPgColumn => employees.id, { onDelete: "set null" }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /** Durées de conservation (lot 3 Base de données) : identité retirée 5 ans après le départ ; matricule, poste et heures restent. */
  anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("employees_org_idx").on(t.organizationId, t.establishmentId),
  index("employees_manager_idx").on(t.managerId),
  uniqueIndex("employees_registry_uq").on(t.organizationId, t.registryNumber),
  check("employees_gender_ck", sql`${t.gender} IS NULL OR ${t.gender} IN ('F', 'M', 'X')`),
  check("employees_birth_department_ck", sql`${t.birthDepartment} IS NULL OR ${t.birthDepartment} ~ '^([0-9]{2}|2[AB]|9[78][0-9])$'`),
  check("employees_manager_ck", sql`${t.managerId} IS NULL OR ${t.managerId} <> ${t.id}`),
]);

/** Contrat de travail (et ses avenants : un avenant crée une nouvelle ligne liée au contrat d'origine). */
export const employeeContracts = pgTable("employee_contracts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  /** Avenant : contrat modifié. Null pour un contrat initial. */
  amendsId: uuid("amends_id").references((): AnyPgColumn => employeeContracts.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  trialEndDate: date("trial_end_date"),
  position: text("position").notNull(),
  /** Classification convention HCR (IDCC 1979) : niveau I à V, échelon 1 à 3. */
  level: text("level"),
  step: text("step"),
  /** Statut : employé, agent de maîtrise ou cadre. */
  category: text("category").notNull().default("employe"),
  /** Durée hebdomadaire contractuelle (heures, ex. 35, 39, 42). Null pour un extra. */
  weeklyHours: numeric("weekly_hours", { precision: 6, scale: 2 }),
  hourlyRateGross: numeric("hourly_rate_gross", { precision: 12, scale: 4 }),
  monthlyGross: money("monthly_gross"),
  cddReason: text("cdd_reason"),
  replacedPerson: text("replaced_person"),
  /** Temps partiel (L3123-6, RH-003 v0.411) : répartition de la durée entre les jours, écrite dans le contrat. */
  partTimeSchedule: text("part_time_schedule"),
  /** Stage (registre unique, partie stagiaires, RH-004 v0.411) : tuteur et lieu de présence (vide = l'établissement). */
  internTutor: text("intern_tutor"),
  internPlace: text("intern_place"),
  mealBenefit: text("meal_benefit"),
  endReason: text("end_reason"),
  /** Heure d'embauche (HH:MM) demandée par la DPAE (v0.137), sur le contrat initial. */
  hireTime: text("hire_time"),
  /**
   * DPAE enregistrée par le restaurateur (ADR-094), sur le contrat initial seulement : null = non renseignée,
   * « enregistree » (date + n° d'accusé facultatif) ou « non_concernee_declaree » (motif obligatoire, déclaration du restaurateur).
   */
  dpaeStatus: text("dpae_status"),
  dpaeDeclaredOn: date("dpae_declared_on"),
  dpaeReference: text("dpae_reference"),
  dpaeNote: text("dpae_note"),
  /** Mesure du temps de travail (v0.211) : en heures (cas général) ou en jours (forfait jours d'un cadre autonome). */
  timeMeasure: text("time_measure").notNull().default("heures"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  check("employee_contracts_dpae_ck", sql`(${t.dpaeStatus} IS NULL OR ${t.dpaeStatus} IN ('enregistree', 'non_concernee_declaree')) AND (${t.dpaeStatus} IS DISTINCT FROM 'enregistree' OR ${t.dpaeDeclaredOn} IS NOT NULL) AND (${t.dpaeStatus} IS DISTINCT FROM 'non_concernee_declaree' OR ${t.dpaeNote} IS NOT NULL)`),
  index("employee_contracts_emp_idx").on(t.employeeId, t.startDate),
  check("employee_contracts_kind_ck", sql`${t.kind} IN ('cdi', 'cdd', 'extra', 'saisonnier', 'apprentissage', 'professionnalisation', 'stage', 'dirigeant')`),
  check("employee_contracts_dates_ck", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
  check("employee_contracts_category_ck", sql`${t.category} IN ('employe', 'agent_maitrise', 'cadre')`),
  check("employee_contracts_hours_ck", sql`${t.weeklyHours} IS NULL OR (${t.weeklyHours} > 0 AND ${t.weeklyHours} <= 48)`),
  check("employee_contracts_rate_ck", sql`(${t.hourlyRateGross} IS NULL OR ${t.hourlyRateGross} >= 0) AND (${t.monthlyGross} IS NULL OR ${t.monthlyGross} >= 0)`),
  check("employee_contracts_hire_time_ck", sql`${t.hireTime} IS NULL OR ${t.hireTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  check("employee_contracts_meal_ck", sql`${t.mealBenefit} IS NULL OR ${t.mealBenefit} IN ('nature', 'indemnite', 'aucun')`),
  check("employee_contracts_time_measure_ck", sql`${t.timeMeasure} IN ('heures', 'jours')`),
]);

/** Disponibilités habituelles d'un salarié (v0.211), une ligne par jour de la semaine (1 = lundi … 7 = dimanche). Sans ligne : disponible. */
export const employeeAvailabilities = pgTable("employee_availabilities", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  weekday: integer("weekday").notNull(),
  /** disponible, partiel (créneau from–to), indisponible */
  status: text("status").notNull(),
  fromTime: text("from_time"),
  toTime: text("to_time"),
  note: text("note"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("employee_availabilities_uq").on(t.employeeId, t.weekday),
  index("employee_availabilities_org_idx").on(t.organizationId, t.employeeId),
  check("employee_availabilities_weekday_ck", sql`${t.weekday} BETWEEN 1 AND 7`),
  check("employee_availabilities_status_ck", sql`${t.status} IN ('disponible', 'partiel', 'indisponible')`),
  check("employee_availabilities_time_ck", sql`(${t.status} <> 'partiel') OR (${t.fromTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.toTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.fromTime} <> ${t.toTime})`),
]);

/** Mutuelle d'entreprise (v0.211) : adhésion ou dispense d'un salarié, rattachée à un contrat, avec sa période de couverture. */
export const employeeHealthCoverages = pgTable("employee_health_coverages", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  contractId: uuid("contract_id").references(() => employeeContracts.id, { onDelete: "set null" }),
  /** adhesion ou dispense */
  kind: text("kind").notNull(),
  insurer: text("insurer"),
  /** Cotisations mensuelles (part employeur, part salarié), en euros ; vides = non renseignées. */
  employerShare: money("employer_share"),
  employeeShare: money("employee_share"),
  dispenseReason: text("dispense_reason"),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }),
  note: text("note"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("employee_health_coverages_emp_idx").on(t.employeeId, t.startDate),
  index("employee_health_coverages_org_idx").on(t.organizationId, t.employeeId),
  index("employee_health_coverages_contract_idx").on(t.contractId),
  check("employee_health_coverages_kind_ck", sql`${t.kind} IN ('adhesion', 'dispense')`),
  check("employee_health_coverages_dates_ck", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
  check("employee_health_coverages_amounts_ck", sql`(${t.employerShare} IS NULL OR ${t.employerShare} >= 0) AND (${t.employeeShare} IS NULL OR ${t.employeeShare} >= 0)`),
  check("employee_health_coverages_dispense_ck", sql`${t.kind} <> 'dispense' OR ${t.dispenseReason} IS NOT NULL`),
]);

/** Indemnités de transport mensuelles (v0.211) : abonnement transports publics, forfait mobilités durables, prime de transport… */
export const employeeTransportAllowances = pgTable("employee_transport_allowances", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  label: text("label"),
  /** Montant mensuel pris en charge par l'employeur, en euros. */
  monthlyAmount: money("monthly_amount").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("employee_transport_allowances_emp_idx").on(t.employeeId, t.startDate),
  index("employee_transport_allowances_org_idx").on(t.organizationId, t.employeeId),
  check("employee_transport_allowances_kind_ck", sql`${t.kind} IN ('transports_publics', 'mobilites_durables', 'prime_transport', 'carburant', 'autre')`),
  check("employee_transport_allowances_amount_ck", sql`${t.monthlyAmount} >= 0`),
  check("employee_transport_allowances_dates_ck", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
]);

/**
 * Titres de transport public (audit RH du 20/12, Navigo et transports) : un abonnement avec son prix, sa période couverte,
 * son justificatif et sa vérification. Le montant à mettre sur la paie est calculé (src/lib/team/transport.ts), jamais saisi.
 * Un titre « a_verifier » ne compte pas ; seul un titre vérifié par une personne habilitée entre dans la paie.
 */
export const employeeTransportPasses = pgTable("employee_transport_passes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  operator: text("operator"),
  /** Prix payé pour la période couverte (mois, semaine ou année), en euros. */
  amount: money("amount").notNull(),
  coverStart: date("cover_start", { mode: "string" }).notNull(),
  coverEnd: date("cover_end", { mode: "string" }).notNull(),
  /** Taux pris en charge par l'employeur (50 à 100 %). */
  employerRatePct: numeric("employer_rate_pct", { precision: 5, scale: 2 }).notNull().default("50"),
  fileId: uuid("file_id").references(() => employeeFiles.id, { onDelete: "set null" }),
  /** a_verifier, valide, refuse */
  review: text("review").notNull().default("a_verifier"),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  refusalReason: text("refusal_reason"),
  /** salarie (déposé depuis son appli) ou direction */
  source: text("source").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("employee_transport_passes_emp_idx").on(t.employeeId, t.coverStart),
  index("employee_transport_passes_org_idx").on(t.organizationId, t.coverEnd),
  index("employee_transport_passes_file_idx").on(t.fileId),
  index("employee_transport_passes_reviewed_by_idx").on(t.reviewedBy),
  index("employee_transport_passes_created_by_idx").on(t.createdBy),
  check(
    "employee_transport_passes_kind_ck",
    sql`${t.kind} IN ('navigo_mois', 'navigo_semaine', 'navigo_annuel', 'navigo_liberte', 'imagine_r', 'train_abonnement', 'transport_mois', 'transport_annuel', 'velo_public')`,
  ),
  check("employee_transport_passes_amount_ck", sql`${t.amount} > 0`),
  check("employee_transport_passes_dates_ck", sql`${t.coverEnd} >= ${t.coverStart}`),
  check("employee_transport_passes_rate_ck", sql`${t.employerRatePct} >= 50 AND ${t.employerRatePct} <= 100`),
  check("employee_transport_passes_review_ck", sql`${t.review} IN ('a_verifier', 'valide', 'refuse')`),
  check("employee_transport_passes_refusal_ck", sql`${t.review} <> 'refuse' OR ${t.refusalReason} IS NOT NULL`),
  check("employee_transport_passes_source_ck", sql`${t.source} IN ('salarie', 'direction')`),
]);

/**
 * Demandes de justificatif de transport envoyées au salarié (une par salarié et par mois au plus, jamais si un titre
 * valable existe) et sa réponse « Je n'ai plus d'abonnement ». `sentBy` null : relance automatique.
 */
export const employeeTransportRequests = pgTable("employee_transport_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  /** Mois pour lequel le justificatif est demandé (AAAA-MM). */
  month: text("month").notNull(),
  /** manquant, expire_bientot, expire */
  reason: text("reason").notNull(),
  sentBy: uuid("sent_by").references(() => users.id),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  /** Réponse du salarié : depose (justificatif envoyé) ou sans_abonnement. */
  answer: text("answer"),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("employee_transport_requests_month_uq").on(t.employeeId, t.month),
  index("employee_transport_requests_org_idx").on(t.organizationId, t.month),
  index("employee_transport_requests_sent_by_idx").on(t.sentBy),
  check("employee_transport_requests_month_ck", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check("employee_transport_requests_reason_ck", sql`${t.reason} IN ('manquant', 'expire_bientot', 'expire')`),
  check("employee_transport_requests_answer_ck", sql`${t.answer} IS NULL OR ${t.answer} IN ('depose', 'sans_abonnement')`),
]);

/** Shift planifié (lot 4, étape 2). Fin < début = le service finit après minuit. Sans salarié = shift à pourvoir. */
export const shifts = pgTable("shifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
  team: text("team").notNull(),
  date: date("date").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  breakMinutes: integer("break_minutes").notNull().default(0),
  /** Étiquette libre : Matin, Fermeture, Coupure… */
  tag: text("tag"),
  note: text("note"),
  /** Couleur choisie pour le shift (clé de la palette SHIFT_COLORS) ; vide = couleur de l'équipe. */
  color: text("color"),
  /** Heures réelles (étape 3) : saisies à la validation du shift. */
  actualStart: text("actual_start"),
  actualEnd: text("actual_end"),
  actualBreakMinutes: integer("actual_break_minutes"),
  /** Repas pris sur place pendant le shift (avantage en nature). */
  meals: integer("meals").notNull().default(0),
  noShow: boolean("no_show").notNull().default(false),
  validatedAt: timestamp("validated_at", { withTimezone: true }),
  /** Rappel « oubli de pointage » envoyé (audit RH R-18, v0.436) : une seule fois par shift. */
  missedClockAlertAt: timestamp("missed_clock_alert_at", { withTimezone: true }),
  validatedBy: uuid("validated_by").references(() => users.id),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  check("shifts_meals_ck", sql`${t.meals} >= 0 AND ${t.meals} <= 3`),
  index("shifts_est_date_idx").on(t.establishmentId, t.date),
  index("shifts_emp_date_idx").on(t.employeeId, t.date),
  check("shifts_time_ck", sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.startTime} <> ${t.endTime}`),
  check("shifts_break_ck", sql`${t.breakMinutes} >= 0 AND ${t.breakMinutes} <= 240`),
]);

/** Shifts prédéfinis d'un établissement (Matin 10:00–15:00…) pour planifier en un clic ou par glisser-déposer. */
export const shiftTemplates = pgTable("shift_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** Équipe à laquelle le modèle est proposé en premier ; vide = toutes. */
  team: text("team"),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  breakMinutes: integer("break_minutes").notNull().default(0),
  /** Coupure (v0.273) : reprise et fin du second service ; posé sur le planning en deux shifts le même jour. */
  resumeStart: text("resume_start"),
  resumeEnd: text("resume_end"),
  tag: text("tag"),
  color: text("color"),
  /** Repas pris sur place compris dans ce shift (avantage en nature, v0.318) : reporté sur chaque shift posé avec ce modèle. */
  meals: integer("meals").notNull().default(0),
  position: integer("position").notNull().default(0),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("shift_templates_est_idx").on(t.establishmentId),
  check("shift_templates_meals_ck", sql`${t.meals} >= 0 AND ${t.meals} <= 3`),
  check("shift_templates_time_ck", sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.startTime} <> ${t.endTime}`),
  check("shift_templates_break_ck", sql`${t.breakMinutes} >= 0 AND ${t.breakMinutes} <= 240`),
  check("shift_templates_resume_ck", sql`(${t.resumeStart} IS NULL) = (${t.resumeEnd} IS NULL)`),
]);

/** Journée non travaillée au planning : repos, congé, absence (une ligne par jour, demi-journée possible). */
export const planningAbsences = pgTable("planning_absences", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  kind: text("kind").notNull().$type<(typeof ABSENCE_KIND_CODES)[number]>(),
  /** journee, matin, apres_midi */
  part: text("part").notNull().default("journee"),
  note: text("note"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("planning_absences_uq").on(t.employeeId, t.date, t.part),
  check("planning_absences_part_ck", sql`${t.part} IN ('journee', 'matin', 'apres_midi')`),
  check("planning_absences_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(ABSENCE_KIND_CODES))})`),
]);

/**
 * Repos hebdomadaire prérempli d'après les disponibilités de la fiche salarié (v0.318) : un jour déjà traité n'est plus
 * jamais prérempli, pour que le repos reste librement déplaçable ou supprimable au planning.
 */
export const planningRestPrefills = pgTable("planning_rest_prefills", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  date: date("date", { mode: "string" }).notNull(),
  /** pose = repos posé ; ignore = jour déjà occupé (shift ou absence), laissé tel quel */
  outcome: text("outcome").notNull(),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.employeeId, t.date] }),
  index("planning_rest_prefills_org_idx").on(t.organizationId, t.employeeId),
  check("planning_rest_prefills_outcome_ck", sql`${t.outcome} IN ('pose', 'ignore')`),
]);


/** Publication d'une semaine de planning par établissement (semaine = lundi). */
export const planningWeeks = pgTable("planning_weeks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  weekStart: date("week_start").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  publishedBy: uuid("published_by").references(() => users.id),
  /** Modifié depuis la dernière publication. */
  changedAt: timestamp("changed_at", { withTimezone: true }),
  /** Budget de la semaine (étape 3) : chiffre d'affaires HT prévu et heures prévues. */
  salesForecastHt: money("sales_forecast_ht"),
  hoursBudget: numeric("hours_budget", { precision: 8, scale: 2 }),
  /** Équipes publiées : null = toutes (publication de l'établissement), sinon seulement celles-ci (ex. Cuisine). */
  publishedTeams: text("published_teams").array(),
  /** PDF du planning tel qu'il a été publié la dernière fois (archive, ADR planning). */
  publishedPdf: bytea("published_pdf"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("planning_weeks_uq").on(t.establishmentId, t.weekStart)]);

/** Note du jour au planning (livraison, événement, privatisation…), visible de l'équipe une fois la semaine publiée. */
export const planningDayNotes = pgTable("planning_day_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  text: text("text").notNull(),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("planning_day_notes_uq").on(t.establishmentId, t.date),
  check("planning_day_notes_len_ck", sql`char_length(${t.text}) BETWEEN 1 AND 500`),
]);

/**
 * Dernière version du planning envoyée à chaque salarié pour une semaine publiée (v0.395) : ses lignes (jour : horaires ou
 * absence) et les jours changés par rapport à l'envoi précédent. Le planificateur compare le planning du moment à ces lignes
 * pour prévenir le salarié quand SES horaires d'une semaine publiée changent (une alerte pour une série de modifications).
 */
export const planningNotices = pgTable("planning_notices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  weekStart: date("week_start").notNull(),
  lines: jsonb("lines").$type<{ date: string; text: string }[]>().notNull().default(sql`'[]'::jsonb`),
  changedDays: text("changed_days").array().notNull().default(sql`'{}'::text[]`),
  notifiedAt: timestamp("notified_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("planning_notices_uq").on(t.employeeId, t.weekStart),
  index("planning_notices_org_idx").on(t.organizationId, t.weekStart),
  index("planning_notices_est_idx").on(t.establishmentId, t.weekStart),
]);

/* ── Lot 4, étape 5 : espace salarié et messagerie ───────────────────────── */


/** Invitation à créer son mot de passe (accès salarié). Seul le SHA-256 du jeton est stocké. */
export const accountInvites = pgTable("account_invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  /** invite : premier mot de passe (compte jamais utilisé) ; reset : nouveau mot de passe (oublié, ou lien donné par l'administrateur) ; verify : confirmation de l'adresse e-mail après l'inscription publique. */
  purpose: text("purpose").notNull().default("invite"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("account_invites_token_uq").on(t.tokenHash), index("account_invites_user_idx").on(t.userId),
  check("account_invites_purpose_ck", sql`${t.purpose} IN ('invite', 'reset', 'verify')`)]);

/** Demande d'absence faite par un salarié depuis son espace ; acceptée, elle pose l'absence au planning. */
export const absenceRequests = pgTable("absence_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().$type<(typeof ABSENCE_KIND_CODES)[number]>(),
  part: text("part").notNull().default("journee"),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  comment: text("comment"),
  /** en_attente, acceptee, refusee, annulee */
  status: text("status").notNull().default("en_attente"),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("absence_requests_emp_idx").on(t.employeeId),
  check("absence_requests_status_ck", sql`${t.status} IN ('en_attente', 'acceptee', 'refusee', 'annulee')`),
  check("absence_requests_dates_ck", sql`${t.endDate} >= ${t.startDate}`),
  check("absence_requests_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(ABSENCE_KIND_CODES))})`),
]);

/** Réglages des compteurs de congés d'un établissement (absence de ligne = jours ouvrables, heures sup payées). */
export const leaveSettings = pgTable("leave_settings", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** ouvrables (2,5 j/mois) ou ouvres (25/12 j/mois). */
  cpUnit: text("cp_unit").notNull().default("ouvrables"),
  /** Heures supplémentaires converties en repos compensateur de remplacement (au lieu d'être payées). */
  overtimeAsRest: boolean("overtime_as_rest").notNull().default(false),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
}, (t) => [check("leave_settings_unit_ck", sql`${t.cpUnit} IN ('ouvrables', 'ouvres')`)]);

/**
 * Reprise ou correction d'un compteur (secours) : solde repris d'un ancien logiciel ou d'un bulletin, régularisation.
 * Le calcul automatique reste la règle ; chaque ligne est datée, motivée et journalisée.
 */
export const leaveAdjustments = pgTable("leave_adjustments", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  /** cp_n1, cp_n (jours) ou rc (heures). */
  counter: text("counter").notNull(),
  effectiveDate: date("effective_date").notNull(),
  amount: numeric("amount", { precision: 8, scale: 2 }).notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("leave_adjustments_emp_idx").on(t.employeeId),
  check("leave_adjustments_counter_ck", sql`${t.counter} IN ('cp_n1', 'cp_n', 'rc')`),
  check("leave_adjustments_amount_ck", sql`${t.amount} <> 0 AND abs(${t.amount}) <= 500`),
]);

/** Fichiers du salarié déposés par la direction (bulletins de paie, pièces, documents). Contenu en base, 5 Mo maximum. */
export const employeeFiles = pgTable("employee_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  /** bulletin, contrat, identite, attestation, sante, autre */
  category: text("category").notNull(),
  title: text("title").notNull(),
  /** Mois concerné pour un bulletin (AAAA-MM). */
  period: text("period"),
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  data: bytea("data").notNull(),
  /** Empreinte SHA-256 du contenu (lot 12) : repère les doublons exacts, sans les bloquer. */
  sha256: text("sha256"),
  /** Doublon exact repéré au dépôt (même organisation). */
  duplicateOfId: uuid("duplicate_of_id").references((): AnyPgColumn => employeeFiles.id, { onDelete: "set null" }),
  visibleToEmployee: boolean("visible_to_employee").notNull().default(true),
  uploadedBy: uuid("uploaded_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("employee_files_emp_idx").on(t.employeeId), index("employee_files_sha_idx").on(t.organizationId, t.sha256), check("employee_files_size_ck", sql`${t.size} <= 5242880`)]);

/**
 * Bulletins en un seul dépôt (v0.400) : le PDF de paie du mois (tous les salariés) déposé par la direction ou le comptable,
 * découpé page par page avant d'être rangé dans le dossier de chaque salarié (employee_files, catégorie « bulletin »).
 * Le PDF d'origine est effacé dès la distribution (seule son empreinte reste) : les bulletins vivent dans chaque dossier.
 */
export const payslipBatches = pgTable("payslip_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** Mois de paie (AAAA-MM), proposé d'après le PDF, confirmé avant la distribution. */
  period: text("period").notNull(),
  fileName: text("file_name").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  pageCount: integer("page_count").notNull(),
  /** PDF d'origine, effacé à la distribution ou à l'annulation. */
  data: bytea("data"),
  /** Une ligne par page : salarié retenu (ou null = non distribuée), raison de la reconnaissance, début du texte. */
  pages: jsonb("pages").$type<{ page: number; employeeId: string | null; reason: string; excerpt: string }[]>().notNull().default(sql`'[]'::jsonb`),
  /** a_verifier, distribue, annule */
  status: text("status").notNull().default("a_verifier"),
  distributedCount: integer("distributed_count").notNull().default(0),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  distributedBy: uuid("distributed_by").references(() => users.id),
  distributedAt: timestamp("distributed_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("payslip_batches_org_idx").on(t.organizationId), index("payslip_batches_est_idx").on(t.establishmentId, t.period),
  check("payslip_batches_status_ck", sql`${t.status} IN ('a_verifier', 'distribue', 'annule')`),
  check("payslip_batches_period_ck", sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check("payslip_batches_size_ck", sql`${t.size} <= 5242880`),
]);

/* ───────────── Développement de l'équipe (v0.160) : recrutement, intégration, formations, entretiens, compétences ───────────── */

/** Poste à pourvoir (recrutement). */
export const jobOpenings = pgTable("job_openings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  team: text("team").notNull(),
  contractKind: text("contract_kind").notNull().default("cdi").$type<(typeof CONTRACT_KIND_CODES)[number]>(),
  weeklyHours: numeric("weekly_hours", { precision: 6, scale: 2 }),
  startWanted: date("start_wanted", { mode: "string" }),
  description: text("description"),
  /** ouvert, pourvu (un candidat embauché), ferme (abandonné). */
  status: text("status").notNull().default("ouvert"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("job_openings_org_idx").on(t.organizationId, t.establishmentId, t.status),
  check("job_openings_status_ck", sql`${t.status} IN ('ouvert', 'pourvu', 'ferme')`),
  check("job_openings_hours_ck", sql`${t.weeklyHours} IS NULL OR (${t.weeklyHours} > 0 AND ${t.weeklyHours} <= 48)`),
  check("job_openings_contract_kind_ck", sql`${t.contractKind} IN (${sql.raw(sqlInList(CONTRACT_KIND_CODES))})`),
]);

/** Candidat : suivi par étape jusqu'à l'embauche (fiche salarié créée) ou au refus. */
export const candidates = pgTable("candidates", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  jobOpeningId: uuid("job_opening_id").references(() => jobOpenings.id, { onDelete: "set null" }),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  source: text("source").notNull().default("autre").$type<(typeof CANDIDATE_SOURCE_CODES)[number]>(),
  stage: text("stage").notNull().default("nouveau"),
  stageChangedAt: timestamp("stage_changed_at", { withTimezone: true }).notNull().defaultNow(),
  interviewAt: timestamp("interview_at", { withTimezone: true }),
  /** Appréciation de 1 à 5 après l'entretien ou l'essai. */
  rating: smallint("rating"),
  notes: text("notes"),
  refusalReason: text("refusal_reason"),
  /** Fiche salarié créée à l'embauche. */
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
  /** Dernier contact : point de départ de la durée de conservation (2 ans, référentiel CNIL recrutement). */
  lastContactAt: timestamp("last_contact_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("candidates_org_idx").on(t.organizationId, t.establishmentId, t.stage),
  index("candidates_opening_idx").on(t.jobOpeningId),
  check("candidates_stage_ck", sql`${t.stage} IN ('nouveau', 'preselection', 'entretien', 'essai', 'offre', 'embauche', 'refuse', 'desiste')`),
  check("candidates_rating_ck", sql`${t.rating} IS NULL OR ${t.rating} BETWEEN 1 AND 5`),
  check("candidates_source_ck", sql`${t.source} IN (${sql.raw(sqlInList(CANDIDATE_SOURCE_CODES))})`),
]);

/** Modèle d'intégration de l'organisation : étapes proposées à chaque nouvel arrivant (équipe vide = toutes les équipes). */
export const onboardingSteps = pgTable("onboarding_steps", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  team: text("team"),
  label: text("label").notNull(),
  /** Jours après l'arrivée (négatif = avant). */
  dayOffset: integer("day_offset").notNull().default(0),
  /** Contrôle automatique (dpae, contrat_signe, compte, code_pin, visite, formation_hygiene) ; null = case à cocher. */
  autoCheck: text("auto_check"),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("onboarding_steps_org_idx").on(t.organizationId), check("onboarding_steps_offset_ck", sql`${t.dayOffset} BETWEEN -60 AND 365`)]);

/** Parcours d'intégration d'un salarié : une ligne par étape, cochée à la main ou constatée automatiquement. */
export const onboardingItems = pgTable("onboarding_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  stepId: uuid("step_id").references(() => onboardingSteps.id, { onDelete: "set null" }),
  label: text("label").notNull(),
  dueOn: date("due_on", { mode: "string" }).notNull(),
  autoCheck: text("auto_check"),
  position: integer("position").notNull().default(0),
  doneAt: timestamp("done_at", { withTimezone: true }),
  doneBy: uuid("done_by").references(() => users.id, { onDelete: "set null" }),
  /** « auto » quand ALTAIR l'a constaté (DPAE enregistrée, code PIN créé…). */
  doneHow: text("done_how"),
  createdAt: createdAt(),
}, (t) => [
  index("onboarding_items_emp_idx").on(t.organizationId, t.employeeId),
  uniqueIndex("onboarding_items_step_uq").on(t.employeeId, t.stepId).where(sql`${t.stepId} IS NOT NULL`),
  check("onboarding_items_how_ck", sql`${t.doneHow} IS NULL OR ${t.doneHow} IN ('manuel', 'auto')`),
]);

/** Formation d'un salarié (prévue ou réalisée), avec échéance de recyclage et attestation (fichier du salarié). */
export const employeeTrainings = pgTable("employee_trainings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  category: text("category").notNull().default("autre"),
  provider: text("provider"),
  status: text("status").notNull().default("realisee"),
  plannedOn: date("planned_on", { mode: "string" }),
  doneOn: date("done_on", { mode: "string" }),
  validUntil: date("valid_until", { mode: "string" }),
  hours: numeric("hours", { precision: 6, scale: 2 }),
  cost: money("cost"),
  fundedBy: text("funded_by"),
  fileId: uuid("file_id").references(() => employeeFiles.id, { onDelete: "set null" }),
  notes: text("notes"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("employee_trainings_emp_idx").on(t.organizationId, t.employeeId),
  check("employee_trainings_status_ck", sql`${t.status} IN ('prevue', 'realisee', 'annulee')`),
  check("employee_trainings_done_ck", sql`${t.status} <> 'realisee' OR ${t.doneOn} IS NOT NULL`),
  check("employee_trainings_valid_ck", sql`${t.validUntil} IS NULL OR ${t.doneOn} IS NULL OR ${t.validUntil} >= ${t.doneOn}`),
  check("employee_trainings_amounts_ck", sql`(${t.hours} IS NULL OR ${t.hours} > 0) AND (${t.cost} IS NULL OR ${t.cost} >= 0)`),
]);

/** Cases de la fiche d'entretien (v0.389). */
export type ReviewChecks = { cpf?: boolean; formation?: boolean; certification?: boolean; progression?: boolean };
/**
 * Règles d'hygiène du personnel signées à l'écran (v0.387, HACCP › Personnel) : texte signé gardé tel quel avec la
 * signature (preuve), une ligne par signature (jamais modifiée). La dernière signature de la version en cours fait foi.
 */
export const hygieneRuleSignatures = pgTable("hygiene_rule_signatures", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  rulesVersion: text("rules_version").notNull(),
  rulesText: text("rules_text").notNull(),
  signaturePng: bytea("signature_png").notNull(),
  signedAt: timestamp("signed_at", { withTimezone: true }).notNull().defaultNow(),
  /** Compte ou tablette qui a recueilli la signature. */
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  ip: text("ip"),
  userAgent: text("user_agent"),
}, (t) => [
  index("hygiene_rule_signatures_emp_idx").on(t.employeeId, t.signedAt),
  index("hygiene_rule_signatures_org_idx").on(t.organizationId),
  index("hygiene_rule_signatures_est_idx").on(t.establishmentId),
]);

/** Entretien (annuel, professionnel, état des lieux à 6 ans, fin de période d'essai) : prévu puis réalisé avec son compte rendu. */
export const employeeReviews = pgTable("employee_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("prevu"),
  scheduledOn: date("scheduled_on", { mode: "string" }),
  doneOn: date("done_on", { mode: "string" }),
  reviewerId: uuid("reviewer_id").references(() => users.id, { onDelete: "set null" }),
  summary: text("summary"),
  objectives: text("objectives"),
  trainingWishes: text("training_wishes"),
  employeeComment: text("employee_comment"),
  /**
   * Fiche d'entretien de parcours professionnel (v0.389, C. trav. L6315-1) : les 5 points du compte rendu
   * (compétences, parcours, besoins de formation = trainingWishes, souhaits d'évolution, information CPF/CEP = checks.cpf).
   */
  competences: text("competences"),
  career: text("career"),
  evolutionWishes: text("evolution_wishes"),
  /** Cases cochées : cpf (informé CPF, abondements, CEP) ; état des lieux : formation, certification, progression. */
  checks: jsonb("checks").$type<ReviewChecks>().notNull().default({}),
  /** Signatures tracées à l'écran (PNG, 100 Ko au plus) : la fiche signée ne se modifie plus. */
  employeeSignature: bytea("employee_signature"),
  employeeSignedAt: timestamp("employee_signed_at", { withTimezone: true }),
  reviewerSignature: bytea("reviewer_signature"),
  reviewerSignedAt: timestamp("reviewer_signed_at", { withTimezone: true }),
  reviewerSignedBy: uuid("reviewer_signed_by").references(() => users.id, { onDelete: "set null" }),
  /** Compte rendu remis au salarié (PDF rangé dans ses documents). */
  fileId: uuid("file_id").references(() => employeeFiles.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("employee_reviews_emp_idx").on(t.organizationId, t.employeeId),
  check("employee_reviews_kind_ck", sql`${t.kind} IN ('annuel', 'professionnel', 'etat_des_lieux', 'fin_essai')`),
  check("employee_reviews_status_ck", sql`${t.status} IN ('prevu', 'realise', 'annule')`),
  check("employee_reviews_done_ck", sql`${t.status} <> 'realise' OR ${t.doneOn} IS NOT NULL`),
  check("employee_reviews_planned_ck", sql`${t.status} <> 'prevu' OR ${t.scheduledOn} IS NOT NULL`),
  check("employee_reviews_signatures_ck", sql`(${t.employeeSignature} IS NULL) = (${t.employeeSignedAt} IS NULL) AND (${t.reviewerSignature} IS NULL) = (${t.reviewerSignedAt} IS NULL)
    AND coalesce(octet_length(${t.employeeSignature}), 0) <= 102400 AND coalesce(octet_length(${t.reviewerSignature}), 0) <= 102400`),
]);

/** Compétence du référentiel de l'organisation (équipe vide = toutes). */
export const skills = pgTable("skills", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  team: text("team"),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("skills_name_uq").on(t.organizationId, sql`lower(${t.name})`).where(sql`${t.archivedAt} IS NULL`)]);

/** Niveau d'un salarié sur une compétence : 0 non formé, 1 en formation, 2 autonome, 3 confirmé, 4 référent (forme les autres). */
export const employeeSkills = pgTable("employee_skills", {
  /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  skillId: uuid("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
  level: smallint("level").notNull(),
  assessedOn: date("assessed_on", { mode: "string" }).notNull(),
  assessedBy: uuid("assessed_by").references(() => users.id, { onDelete: "set null" }),
}, (t) => [primaryKey({ columns: [t.employeeId, t.skillId] }), check("employee_skills_level_ck", sql`${t.level} BETWEEN 0 AND 4`)]);

/** E-mails à envoyer (notifications, invitations, signatures) : file d'attente et historique. */
export const emailOutbox = pgTable("email_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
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
}, (t) => [
  index("email_outbox_pending_idx").on(t.organizationId, t.status),
  // File du planificateur (toutes organisations) : seulement les e-mails en attente, par date (audit OPS-07).
  index("email_outbox_queue_idx").on(t.createdAt).where(sql`${t.status} = 'en_attente'`),
  check("email_outbox_status_ck", sql`${t.status} IN ('en_attente', 'envoye', 'echec')`),
  check("email_outbox_via_ck", sql`${t.via} IS NULL OR ${t.via} = 'plateforme'`),
]);

/** Pièces jointes de la file d'e-mails (PDF seulement, 5 Mo au plus) : contenu vidé après l'envoi (purgeSentAttachments). */
export const emailAttachments = pgTable("email_attachments", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull().default("application/pdf"),
  /** null : contenu purgé après l'envoi. */
  content: bytea("content"),
  size: integer("size").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("email_attachments_org_idx").on(t.organizationId, t.createdAt),
  // Photo du bon de livraison jointe à une demande d'avoir (v0.250) : images aussi.
  check("email_attachments_mime_ck", sql`${t.mime} IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')`),
  check("email_attachments_size_ck", sql`${t.size} >= 0 AND ${t.size} <= 5242880`),
]);

/** Signature de l'employeur tracée une fois à l'écran (PNG, 100 Ko au plus), apposée sur les documents RH générés (v0.101). Une par société. */
export const employerSignatures = pgTable("employer_signatures", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  /** Signature tracée ; vide tant que seul le tampon est déposé (v0.286). */
  png: bytea("png"),
  /** Nom du signataire au moment du tracé (représentant de l'employeur). */
  signerName: text("signer_name").notNull(),
  /** Paraphe du signataire (v0.286) : initiales, « J.D. » par défaut. */
  initials: text("initials"),
  /** Tampon de la société (v0.286) : image PNG ou JPEG, 300 Ko au plus. */
  stamp: bytea("stamp"),
  stampMime: text("stamp_mime"),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("employer_signatures_company_uq").on(t.companyId), check("employer_signatures_size_ck", sql`octet_length(${t.png}) <= 102400`),
  check("employer_signatures_stamp_ck", sql`${t.stamp} IS NULL OR (octet_length(${t.stamp}) <= 307200 AND ${t.stampMime} IN ('image/png', 'image/jpeg'))`)]);

/**
 * Signature électronique simple d'un document RH par le salarié : lien personnel envoyé par e-mail (SHA-256 du jeton en base),
 * code à usage unique envoyé à la même adresse, document figé à l'envoi (empreinte SHA-256), journal de preuve.
 */
export const signatureRequests = pgTable("signature_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  contractId: uuid("contract_id"),
  title: text("title").notNull(),
  fileName: text("file_name").notNull(),
  documentPdf: bytea("document_pdf").notNull(),
  documentSha256: text("document_sha256").notNull(),
  /** en_attente, signe, refuse, annule */
  status: text("status").notNull().default("en_attente"),
  signerEmail: text("signer_email").notNull(),
  employerName: text("employer_name").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  codeHash: text("code_hash"),
  codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }),
  codeSentAt: timestamp("code_sent_at", { withTimezone: true }),
  codesSent: integer("codes_sent").notNull().default(0),
  codeAttempts: integer("code_attempts").notNull().default(0),
  signedAt: timestamp("signed_at", { withTimezone: true }),
  signedName: text("signed_name"),
  signedPdf: bytea("signed_pdf"),
  signedSha256: text("signed_sha256"),
  refusalNote: text("refusal_note"),
  /** Journal de preuve : [{ at, event, ip, ua }] */
  events: jsonb("events").$type<{ at: string; event: string; ip?: string | null; ua?: string | null }[]>().notNull().default([]),
  fileId: uuid("file_id").references(() => employeeFiles.id, { onDelete: "set null" }),
  /** Signature tracée à l'écran par le salarié (PNG, 100 Ko au plus), reproduite sur l'exemplaire scellé (v0.101). */
  drawnSignature: bytea("drawn_signature"),
  /** Relances automatiques envoyées (au plus 2) et date de la dernière (v0.101). */
  remindersSent: integer("reminders_sent").notNull().default(0),
  lastReminderAt: timestamp("last_reminder_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("signature_requests_token_uq").on(t.tokenHash),
  index("signature_requests_emp_idx").on(t.employeeId),
  check("signature_requests_status_ck", sql`${t.status} IN ('en_attente', 'signe', 'refuse', 'annule')`),
]);

/* ──────────────── HACCP (lot 5, étape 1) ──────────────── */

/** Équipements de l'établissement (froid, maintien au chaud…). Plage de température modifiable ; un équipement n'est jamais supprimé (historique), il est archivé. */
export const equipment = pgTable("equipment", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  /** refrigerateur, chambre_positive, congelateur, chambre_negative, vitrine, saladette, cellule, maintien_chaud, autre */
  kind: text("kind").notNull().$type<(typeof EQUIPMENT_KIND_CODES)[number]>(),
  location: text("location"),
  /** Relevé de température suivi (HACCP). */
  tempTracked: boolean("temp_tracked").notNull().default(true),
  tempMin: numeric("temp_min", { precision: 5, scale: 1 }),
  tempMax: numeric("temp_max", { precision: 5, scale: 1 }),
  /** Nombre de relevés attendus par jour (1 à 4). */
  readingsPerDay: integer("readings_per_day").notNull().default(2),
  /** HX-24 (v0.612) : denrée la plus sensible stockée (code RECEPTION_CATEGORIES) : la plage est un repère réglé sur elle. */
  foodCategory: text("food_category"),
  /** Fiche maintenance (étape 4). */
  brand: text("brand"),
  model: text("model"),
  serialNumber: text("serial_number"),
  installedOn: date("installed_on", { mode: "string" }),
  warrantyUntil: date("warranty_until", { mode: "string" }),
  servicePartner: text("service_partner"),
  servicePhone: text("service_phone"),
  /** Entretien préventif tous les N mois (null : pas d'entretien planifié). */
  serviceEveryMonths: integer("service_every_months"),
  /** Prix d'achat HT (facultatif) : sert à juger si un équipement coûte trop cher en réparations. */
  purchasePriceHt: numeric("purchase_price_ht", { precision: 19, scale: 2 }),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("equipment_est_idx").on(t.organizationId, t.establishmentId),
  check("equipment_range_ck", sql`${t.tempMin} IS NULL OR ${t.tempMax} IS NULL OR ${t.tempMin} <= ${t.tempMax}`),
  check("equipment_rpd_ck", sql`${t.readingsPerDay} BETWEEN 1 AND 4`),
  check("equipment_price_ck", sql`${t.purchasePriceHt} IS NULL OR ${t.purchasePriceHt} >= 0`),
  check("equipment_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(EQUIPMENT_KIND_CODES))})`),
]);

/** Relevés de température : jamais modifiés ni supprimés ; une erreur s'annule avec un motif (trace). Plage figée au moment du relevé. */
export const temperatureReadings = pgTable("temperature_readings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  equipmentId: uuid("equipment_id").notNull().references(() => equipment.id, { onDelete: "restrict" }),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  temperature: numeric("temperature", { precision: 5, scale: 1 }).notNull(),
  tempMin: numeric("temp_min", { precision: 5, scale: 1 }),
  tempMax: numeric("temp_max", { precision: 5, scale: 1 }),
  conform: boolean("conform").notNull(),
  correctiveAction: text("corrective_action"),
  comment: text("comment"),
  /** Auteur du relevé manuel ; vide pour un relevé transmis par une sonde (sensor_id renseigné). */
  recordedBy: uuid("recorded_by").references(() => users.id),
  /** Sonde connectée à l'origine du relevé (v0.136) : hors plage, l'action corrective est ouverte au registre (haccp_corrective_actions). */
  sensorId: uuid("sensor_id").references((): AnyPgColumn => temperatureSensors.id, { onDelete: "restrict" }),
  /** Relevé saisi sans réseau (v0.172) : identifiant tiré par l'appareil (renvoi sans doublon) ; l'heure est celle de la saisie. */
  clientRef: uuid("client_ref"),
  enteredOffline: boolean("entered_offline").notNull().default(false),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("temperature_readings_est_idx").on(t.organizationId, t.establishmentId, t.readAt),
  index("temperature_readings_eq_idx").on(t.equipmentId, t.readAt),
  index("temperature_readings_sensor_idx").on(t.sensorId, t.readAt),
  uniqueIndex("temperature_readings_client_ref_uq").on(t.organizationId, t.clientRef).where(sql`${t.clientRef} IS NOT NULL`),
  check("temperature_readings_action_ck", sql`${t.conform} OR ${t.correctiveAction} IS NOT NULL OR ${t.sensorId} IS NOT NULL`),
  check("temperature_readings_author_ck", sql`${t.recordedBy} IS NOT NULL OR ${t.sensorId} IS NOT NULL`),
]);

/**
 * Sondes de température connectées (v0.136) : une sonde est rattachée à un équipement et transmet ses mesures par un appel HTTPS
 * signé d'un jeton propre (empreinte SHA-256 seule en base, jeton montré une fois). Aucun fabricant n'est intégré ni vérifié :
 * c'est un point d'entrée générique (INTEGRATION_REGISTRY.md).
 */
export const temperatureSensors = pgTable("temperature_sensors", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  equipmentId: uuid("equipment_id").notNull().references(() => equipment.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull(),
  /** 4 derniers caractères du jeton, pour le reconnaître. */
  tokenHint: text("token_hint").notNull(),
  /** Intervalle minimal entre deux relevés conservés (minutes) : une mesure hors plage est toujours conservée. */
  keepEveryMinutes: integer("keep_every_minutes").notNull().default(15),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  lastTemperature: numeric("last_temperature", { precision: 5, scale: 1 }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("temperature_sensors_token_uq").on(t.tokenHash),
  index("temperature_sensors_est_idx").on(t.organizationId, t.establishmentId),
  check("temperature_sensors_keep_ck", sql`${t.keepEveryMinutes} BETWEEN 1 AND 240`),
]);

/**
 * Registre des actions correctives HACCP (v0.136) : ouvert automatiquement à chaque écart détecté (sonde hors plage ou muette,
 * relevés ou nettoyage non faits la veille, lot à date limite dépassée encore en stock) ou à la main ; clos avec l'action menée.
 * `dedup_key` rend l'ouverture automatique idempotente (un écart = une ligne).
 */
export const haccpCorrectiveActions = pgTable("haccp_corrective_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** sonde_hors_plage, sonde_muette, releves_manquants, nettoyage_manquant, date_limite, manuel */
  source: text("source").notNull(),
  sourceId: uuid("source_id"),
  dedupKey: text("dedup_key"),
  title: text("title").notNull(),
  detail: text("detail"),
  detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
  actionTaken: text("action_taken"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedBy: uuid("closed_by").references(() => users.id),
  /** Vide : ouverte automatiquement par ALTAIR. */
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  /**
   * HX-01 (audit HACCP v0.610) : un salarié propose ce qui a été fait (mesure immédiate choisie + précision) ; seul un
   * responsable HACCP (haccp.manage) clôt. Tant que l'écart est ouvert, la proposition peut être refaite ou refusée.
   */
  immediateAction: text("immediate_action"),
  proposedAction: text("proposed_action"),
  proposedAt: timestamp("proposed_at", { withTimezone: true }),
  proposedBy: uuid("proposed_by").references(() => users.id),
  /** Dernier refus du responsable (motif), effacé à la proposition suivante. */
  refusalNote: text("refusal_note"),
}, (t) => [
  uniqueIndex("haccp_corrective_actions_dedup_uq").on(t.organizationId, t.dedupKey),
  index("haccp_corrective_actions_open_idx").on(t.organizationId, t.establishmentId, t.detectedAt).where(sql`${t.closedAt} IS NULL`),
  check("haccp_corrective_actions_source_ck", sql`${t.source} IN ('sonde_hors_plage', 'sonde_muette', 'releves_manquants', 'nettoyage_manquant', 'date_limite', 'manuel', 'rappel_produit', 'nuisibles', 'releve_hors_plage', 'thermometre', 'reception', 'laboratoire', 'rappel_fournisseur', 'tiac')`),
  check("haccp_corrective_actions_proposal_ck", sql`(${t.proposedAt} IS NULL) = (${t.proposedAction} IS NULL) AND (${t.proposedAt} IS NULL) = (${t.proposedBy} IS NULL)`),
  check("haccp_corrective_actions_close_ck", sql`(${t.closedAt} IS NULL) = (${t.actionTaken} IS NULL) AND (${t.closedAt} IS NULL) = (${t.closedBy} IS NULL)`),
]);

/**
 * Rappels de produits publiés par l'État (RappelConso, v0.172) : copie locale des fiches « alimentation », lue chaque jour
 * sur l'API publique data.economie.gouv.fr (jeu rappelconso-v2-gtin-espaces), sans clé. Commune à toutes les organisations
 * (aucune donnée de restaurant) ; le croisement avec les produits d'un restaurant ouvre une action corrective chez lui.
 */
export const productRecalls = pgTable("product_recalls", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Identifiant de la fiche chez RappelConso (champ id). */
  sourceId: integer("source_id").notNull(),
  ficheNumber: text("fiche_number"),
  version: integer("version"),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
  label: text("label").notNull(),
  brand: text("brand"),
  subcategory: text("subcategory"),
  references: text("references"),
  /** Codes-barres (GTIN/EAN) et numéros de lot lus dans identification_produits. */
  gtins: text("gtins").array().notNull().default(sql`'{}'::text[]`),
  lots: text("lots").array().notNull().default(sql`'{}'::text[]`),
  reason: text("reason"),
  risks: text("risks"),
  consumerActions: text("consumer_actions"),
  saleArea: text("sale_area"),
  distributors: text("distributors"),
  ficheUrl: text("fiche_url"),
  imageUrl: text("image_url"),
  endsOn: date("ends_on", { mode: "string" }),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("product_recalls_source_uq").on(t.sourceId),
  index("product_recalls_published_idx").on(t.publishedAt),
]);

/** Lutte contre les nuisibles (v0.172) : contrat du prestataire (n° Certibiocide, fréquence des visites, plan des pièges). */
export const pestControlContracts = pgTable("pest_control_contracts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  providerName: text("provider_name").notNull(),
  /** Numéro du certificat individuel « Certibiocide » du technicien ou de l'entreprise (à vérifier par le restaurateur). */
  certibiocideNumber: text("certibiocide_number"),
  contactPhone: text("contact_phone"),
  contactEmail: text("contact_email"),
  startsOn: date("starts_on", { mode: "string" }),
  endsOn: date("ends_on", { mode: "string" }),
  visitsPerYear: integer("visits_per_year"),
  trapPlan: bytea("trap_plan"),
  trapPlanMime: text("trap_plan_mime"),
  trapPlanSize: integer("trap_plan_size"),
  notes: text("notes"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("pest_control_contracts_est_idx").on(t.organizationId, t.establishmentId),
  check("pest_control_contracts_visits_ck", sql`${t.visitsPerYear} IS NULL OR (${t.visitsPerYear} BETWEEN 1 AND 52)`),
  check("pest_control_contracts_plan_ck", sql`${t.trapPlanSize} IS NULL OR ${t.trapPlanSize} <= 5242880`),
]);

/**
 * Passage du prestataire nuisibles (v0.172) : constat, nuisibles vus, mesures, signé par le technicien sur un lien temporaire
 * (empreinte du jeton seule en base, valable 7 jours). Une activité constatée ouvre une action corrective.
 */
export const pestControlVisits = pgTable("pest_control_visits", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  contractId: uuid("contract_id").references(() => pestControlContracts.id, { onDelete: "set null" }),
  visitOn: date("visit_on", { mode: "string" }).notNull(),
  /** contrat (visite prévue au contrat) ou curatif (appel ponctuel). */
  kind: text("kind").notNull().default("contrat"),
  technicianName: text("technician_name"),
  /** aucune, faible, forte (activité constatée). */
  activity: text("activity"),
  pests: text("pests").array().notNull().default(sql`'{}'::text[]`),
  findings: text("findings"),
  actions: text("actions"),
  recommendations: text("recommendations"),
  products: text("products"),
  signTokenHash: text("sign_token_hash"),
  signTokenExpiresAt: timestamp("sign_token_expires_at", { withTimezone: true }),
  signedAt: timestamp("signed_at", { withTimezone: true }),
  signerName: text("signer_name"),
  signature: bytea("signature"),
  correctiveActionId: uuid("corrective_action_id").references(() => haccpCorrectiveActions.id, { onDelete: "set null" }),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("pest_control_visits_est_idx").on(t.organizationId, t.establishmentId, t.visitOn),
  uniqueIndex("pest_control_visits_token_uq").on(t.signTokenHash).where(sql`${t.signTokenHash} IS NOT NULL`),
  check("pest_control_visits_kind_ck", sql`${t.kind} IN ('contrat', 'curatif')`),
  check("pest_control_visits_activity_ck", sql`${t.activity} IS NULL OR ${t.activity} IN ('aucune', 'faible', 'forte')`),
  check("pest_control_visits_signed_ck", sql`(${t.signedAt} IS NULL) = (${t.signature} IS NULL)`),
]);

/**
 * Documents nuisibles (v0.249) : contrat du prestataire (contract_id) et bons de passage (visit_id), photo ou PDF, autant que voulu.
 * Retirer un document le masque (removed_at) sans l'effacer.
 */
export const pestControlDocuments = pgTable("pest_control_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** contrat ou bon_passage. */
  kind: text("kind").notNull(),
  contractId: uuid("contract_id").references(() => pestControlContracts.id, { onDelete: "cascade" }),
  visitId: uuid("visit_id").references(() => pestControlVisits.id, { onDelete: "cascade" }),
  fileName: text("file_name"),
  data: bytea("data").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  addedBy: uuid("added_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: uuid("removed_by").references(() => users.id),
}, (t) => [
  index("pest_control_documents_contract_idx").on(t.organizationId, t.contractId),
  index("pest_control_documents_visit_idx").on(t.organizationId, t.visitId),
  index("pest_control_documents_contract_fk_idx").on(t.contractId),
  index("pest_control_documents_visit_fk_idx").on(t.visitId),
  index("pest_control_documents_est_idx").on(t.establishmentId),
  check("pest_control_documents_kind_ck", sql`(${t.kind} = 'contrat' AND ${t.contractId} IS NOT NULL AND ${t.visitId} IS NULL) OR (${t.kind} = 'bon_passage' AND ${t.visitId} IS NOT NULL AND ${t.contractId} IS NULL)`),
  check("pest_control_documents_size_ck", sql`${t.size} <= 5242880`),
]);

/**
 * Prélèvements laboratoire (v0.252) : contrat du laboratoire, passages (date, prélèvements, résultat) et documents
 * (contrat, rapport ou dossier du passage), sur le modèle des nuisibles. Passage : jamais effacé, annulé avec un motif ;
 * seul le résultat (et son commentaire) se complète ensuite, quand le rapport arrive.
 */
export const labContracts = pgTable("lab_contracts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  providerName: text("provider_name").notNull(),
  contactPhone: text("contact_phone"),
  contactEmail: text("contact_email"),
  startsOn: date("starts_on", { mode: "string" }),
  endsOn: date("ends_on", { mode: "string" }),
  visitsPerYear: integer("visits_per_year"),
  notes: text("notes"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("lab_contracts_est_idx").on(t.establishmentId),
  index("lab_contracts_org_idx").on(t.organizationId, t.establishmentId),
  check("lab_contracts_visits_ck", sql`${t.visitsPerYear} IS NULL OR (${t.visitsPerYear} BETWEEN 1 AND 52)`),
]);

export const labVisits = pgTable("lab_visits", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  contractId: uuid("contract_id").references(() => labContracts.id, { onDelete: "set null" }),
  visitOn: date("visit_on", { mode: "string" }).notNull(),
  technicianName: text("technician_name"),
  /** Ce qui a été prélevé (plats, surfaces, eau…). */
  samples: text("samples"),
  /** en_attente, conforme, non_conforme. */
  result: text("result").notNull().default("en_attente"),
  resultNote: text("result_note"),
  /** HX-04 (audit v0.610) : un résultat déjà rendu ne change qu'avec un motif (garde base), saisi par un responsable. */
  resultCorrectionReason: text("result_correction_reason"),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("lab_visits_est_idx").on(t.establishmentId),
  index("lab_visits_org_idx").on(t.organizationId, t.establishmentId, t.visitOn),
  index("lab_visits_contract_idx").on(t.contractId),
  check("lab_visits_result_ck", sql`${t.result} IN ('en_attente', 'conforme', 'non_conforme')`),
]);

export const labDocuments = pgTable("lab_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** contrat ou rapport. */
  kind: text("kind").notNull(),
  contractId: uuid("contract_id").references(() => labContracts.id, { onDelete: "cascade" }),
  visitId: uuid("visit_id").references(() => labVisits.id, { onDelete: "cascade" }),
  fileName: text("file_name"),
  data: bytea("data").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  addedBy: uuid("added_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: uuid("removed_by").references(() => users.id),
}, (t) => [
  index("lab_documents_org_idx").on(t.organizationId),
  index("lab_documents_est_idx").on(t.establishmentId),
  index("lab_documents_contract_idx").on(t.contractId),
  index("lab_documents_visit_idx").on(t.visitId),
  check("lab_documents_kind_ck", sql`(${t.kind} = 'contrat' AND ${t.contractId} IS NOT NULL AND ${t.visitId} IS NULL) OR (${t.kind} = 'rapport' AND ${t.visitId} IS NOT NULL AND ${t.contractId} IS NULL)`),
  check("lab_documents_size_ck", sql`${t.size} <= 5242880`),
]);


/**
 * Registres HACCP scellés (v0.172) : empreinte SHA-256 du PDF exporté et jeton public de vérification (QR imprimé dans le PDF).
 * Le PDF lui-même n'est pas gardé : la page /verifier/[jeton] compare l'empreinte d'un fichier présenté à celle-ci.
 */
export const haccpSealedExports = pgTable("haccp_sealed_exports", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** dossier (dossier HACCP complet), pms (plan de maîtrise sanitaire, H-15) */
  kind: text("kind").notNull().default("dossier"),
  periodFrom: date("period_from", { mode: "string" }).notNull(),
  periodTo: date("period_to", { mode: "string" }).notNull(),
  verifyToken: text("verify_token").notNull(),
  sha256: text("sha256"),
  bytes: integer("bytes"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("haccp_sealed_exports_token_uq").on(t.verifyToken),
  index("haccp_sealed_exports_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
  check("haccp_sealed_exports_kind_ck", sql`${t.kind} IN ('dossier', 'pms')`),
]);

/**
 * HX-24 (v0.612) : historique des changements de plage d'un équipement, avec le motif (obligatoire). Ajout seul.
 */
export const equipmentThresholdChanges = pgTable("equipment_threshold_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  equipmentId: uuid("equipment_id").notNull().references(() => equipment.id, { onDelete: "restrict" }),
  oldMin: numeric("old_min", { precision: 5, scale: 1 }),
  oldMax: numeric("old_max", { precision: 5, scale: 1 }),
  newMin: numeric("new_min", { precision: 5, scale: 1 }),
  newMax: numeric("new_max", { precision: 5, scale: 1 }),
  reason: text("reason").notNull(),
  changedBy: uuid("changed_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("equipment_threshold_changes_eq_idx").on(t.equipmentId, t.createdAt),
  index("equipment_threshold_changes_org_idx").on(t.organizationId, t.establishmentId),
  index("equipment_threshold_changes_establishment_id_fkx").on(t.establishmentId),
  index("equipment_threshold_changes_changed_by_fkx").on(t.changedBy),
  check("equipment_threshold_changes_reason_ck", sql`length(trim(${t.reason})) >= 3`),
]);

/**
 * HX-05 (v0.612) : chaque validation du plan de maîtrise sanitaire garde sa version (copie figée du plan + empreinte).
 * Ajout seul : une validation ne remplace jamais la précédente.
 */
export const haccpPmsVersions = pgTable("haccp_pms_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  version: integer("version").notNull(),
  fingerprint: text("fingerprint").notNull(),
  /** Plan tel que validé : nom de l'établissement, réglages, sections (texte, tableaux), compteurs. */
  content: jsonb("content").notNull(),
  validatedBy: uuid("validated_by").notNull().references(() => users.id),
  validatedByName: text("validated_by_name").notNull(),
  validatedAt: timestamp("validated_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("haccp_pms_versions_uq").on(t.establishmentId, t.version),
  index("haccp_pms_versions_org_idx").on(t.organizationId, t.establishmentId),
  index("haccp_pms_versions_validated_by_fkx").on(t.validatedBy),
]);

/**
 * HX-22 (v0.612) : registres HACCP d'un établissement supprimé, gardés en lecture seule (dossiers PDF figés faits juste
 * avant l'effacement). Pas de clé vers l'établissement (il n'existe plus) ; ajout seul.
 */
export const haccpEstablishmentArchives = pgTable("haccp_establishment_archives", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** Établissement d'origine (effacé) : simple identifiant, sans clé étrangère. */
  sourceEstablishmentId: uuid("source_establishment_id").notNull(),
  establishmentName: text("establishment_name").notNull(),
  periodFrom: date("period_from", { mode: "string" }).notNull(),
  periodTo: date("period_to", { mode: "string" }).notNull(),
  pdf: bytea("pdf").notNull(),
  sha256: text("sha256").notNull(),
  /** Auteur de la suppression (identifiant seul : l'archive ne bloque jamais l'effacement d'un compte). */
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [
  index("haccp_establishment_archives_org_idx").on(t.organizationId, t.createdAt),
]);

/**
 * Plan de maîtrise sanitaire (v0.390) : ce qu'ALTAIR ne peut pas déduire des réglages (responsable, activité, eau, déchets)
 * et la dernière validation du plan par le responsable, avec l'empreinte du plan validé : un plan qui change ensuite
 * (équipement ajouté, durée modifiée…) s'affiche « modifié depuis la validation ». Historique des validations : journal d'audit.
 */
export const haccpPmsProfiles = pgTable("haccp_pms_profiles", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  responsibleName: text("responsible_name"),
  onSite: boolean("on_site"),
  takeaway: boolean("takeaway"),
  delivery: boolean("delivery"),
  /** reseau_public, forage, autre */
  waterSource: text("water_source"),
  waterNote: text("water_note"),
  wasteNote: text("waste_note"),
  validatedAt: timestamp("validated_at", { withTimezone: true }),
  validatedBy: uuid("validated_by").references(() => users.id, { onDelete: "set null" }),
  validatedByName: text("validated_by_name"),
  validatedFingerprint: text("validated_fingerprint"),
  /**
   * HX-06 (audit HACCP v0.610) : familles de production retenues (diagrammes de fabrication) ; vide = déduites des réglages
   * (cellule, maintien au chaud…). Réponses à l'arbre de décision CCP par « famille:étape » (4 oui/non) ; absentes = réponses
   * types proposées par ALTAIR, marquées « À valider ».
   */
  productionFamilies: text("production_families").array(),
  ccpAnswers: jsonb("ccp_answers").$type<Record<string, boolean[]>>(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("haccp_pms_profiles_org_idx").on(t.organizationId),
  check("haccp_pms_profiles_water_ck", sql`${t.waterSource} IS NULL OR ${t.waterSource} IN ('reseau_public', 'forage', 'autre')`),
]);

/** Page publique des allergènes (v0.172) : une adresse par établissement, imprimée en QR pour les clients ; désactivable. */
export const allergenPages = pgTable("allergen_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  token: text("token").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  /** Audit 60 métiers A-20 (v0.561) : plats de la société que CET établissement ne sert pas (masqués de sa page publique). */
  hiddenRecipeIds: uuid("hidden_recipe_ids").array().notNull().default(sql`'{}'::uuid[]`),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("allergen_pages_token_uq").on(t.token),
  uniqueIndex("allergen_pages_est_uq").on(t.establishmentId),
]);

/** Contrôles à réception des livraisons : température du camion et des produits, DLC, emballage, décision. */
export const receptionControls = pgTable("reception_controls", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "restrict" }),
  supplierName: text("supplier_name").notNull(),
  purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, { onDelete: "set null" }),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  deliveryNote: text("delivery_note"),
  truckTemperature: numeric("truck_temperature", { precision: 5, scale: 1 }),
  vehicleClean: boolean("vehicle_clean"),
  conform: boolean("conform").notNull(),
  /** accepte, accepte_reserve, refuse */
  decision: text("decision").notNull(),
  correctiveAction: text("corrective_action"),
  comment: text("comment"),
  /** Réception simplifiée (v0.350) : catégories livrées cochées à l'étape 1 (frais, surgele, sec, autres). Vide pour les contrôles antérieurs. */
  goods: text("goods").array().notNull().default(sql`'{}'::text[]`),
  /** État déclaré à l'étape 1 (Conforme / Non conforme) ; null pour les contrôles antérieurs ou issus d'une commande. */
  declaredConform: boolean("declared_conform"),
  /** Problème constaté (non-conformité) : distinct de l'action corrective. */
  problem: text("problem"),
  /** Correction historisée (v0.350) : ce contrôle remplace celui-ci, annulé avec le motif ; jamais de modification silencieuse. */
  replacesId: uuid("replaces_id").references((): AnyPgColumn => receptionControls.id, { onDelete: "no action" }),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("reception_controls_est_idx").on(t.organizationId, t.establishmentId, t.receivedAt),
  index("reception_controls_replaces_idx").on(t.replacesId),
  check("reception_controls_decision_ck", sql`${t.decision} IN ('accepte', 'accepte_reserve', 'refuse')`),
  check("reception_controls_action_ck", sql`${t.conform} OR ${t.correctiveAction} IS NOT NULL`),
]);

/** Photo facultative d'un contrôle à réception (v0.206, demande du porteur) : bon de livraison, produit, camion. 5 Mo, JPEG/PNG/WebP. */
export const receptionControlPhotos = pgTable("reception_control_photos", {
  controlId: uuid("control_id").primaryKey().references(() => receptionControls.id, { onDelete: "restrict" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  data: bytea("data").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("reception_control_photos_org_idx").on(t.organizationId),
  check("reception_control_photos_size_ck", sql`${t.size} <= 5242880`),
]);

export const receptionControlLines = pgTable("reception_control_lines", {
  /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  controlId: uuid("control_id").notNull().references(() => receptionControls.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "set null" }),
  label: text("label").notNull(),
  category: text("category").notNull(),
  temperature: numeric("temperature", { precision: 5, scale: 1 }),
  tempMax: numeric("temp_max", { precision: 5, scale: 1 }),
  dlc: date("dlc"),
  lotNumber: text("lot_number"),
  /** Quantité reçue en unité de stock (v0.136, facultative) : avec un produit et une DLC, crée le lot à date limite du stock. */
  quantity: numeric("quantity", { precision: 19, scale: 4 }),
  stockLotId: uuid("stock_lot_id").references((): AnyPgColumn => stockExpiryLots.id, { onDelete: "set null" }),
  packagingOk: boolean("packaging_ok").notNull().default(true),
  labelOk: boolean("label_ok").notNull().default(true),
  conform: boolean("conform").notNull(),
  note: text("note"),
}, (t) => [index("reception_control_lines_ctl_idx").on(t.controlId)]);

/* ──────────────── HACCP (lot 5, étape 2) : nettoyage, listes de contrôle, huiles ──────────────── */

/** Plan de nettoyage : zones (cuisine, plonge, bar…) et postes à nettoyer avec leur fréquence et leur méthode. */
export const cleaningZones = pgTable("cleaning_zones", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("cleaning_zones_est_idx").on(t.organizationId, t.establishmentId)]);

export const cleaningTasks = pgTable("cleaning_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  zoneId: uuid("zone_id").notNull().references(() => cleaningZones.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  /** service, jour, semaine, mois */
  frequency: text("frequency").notNull(),
  /** Produit, dosage, méthode. */
  method: text("method"),
  /** Heure limite facultative (« HH:MM », Paris) : en retard passé cette heure le jour où le poste est à faire. */
  dueBy: text("due_by"),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("cleaning_tasks_zone_idx").on(t.zoneId),
  check("cleaning_tasks_freq_ck", sql`${t.frequency} IN ('service', 'jour', 'semaine', 'mois')`),
]);

/** Actes de nettoyage : qui a nettoyé quoi et quand. Jamais modifiés ni supprimés, annulables avec motif. */
export const cleaningRecords = pgTable("cleaning_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  taskId: uuid("task_id").notNull().references(() => cleaningTasks.id, { onDelete: "restrict" }),
  doneAt: timestamp("done_at", { withTimezone: true }).notNull().defaultNow(),
  comment: text("comment"),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  /** Validation faite sans réseau (H-12) : identifiant créé sur l'appareil, un renvoi n'est jamais compté deux fois. */
  clientRef: uuid("client_ref"),
  createdAt: createdAt(),
}, (t) => [index("cleaning_records_est_idx").on(t.organizationId, t.establishmentId, t.doneAt), index("cleaning_records_task_idx").on(t.taskId, t.doneAt),
  uniqueIndex("cleaning_records_client_ref_uq").on(t.organizationId, t.clientRef, t.taskId).where(sql`${t.clientRef} IS NOT NULL`)]);

/** Photo facultative d'un poste nettoyé (v0.263, demande du porteur) : une par enregistrement, 5 Mo, JPEG/PNG/WebP, jamais modifiée. */
export const cleaningRecordPhotos = pgTable("cleaning_record_photos", {
  recordId: uuid("record_id").primaryKey().references(() => cleaningRecords.id, { onDelete: "restrict" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  data: bytea("data").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("cleaning_record_photos_org_idx").on(t.organizationId),
  check("cleaning_record_photos_size_ck", sql`${t.size} <= 5242880`),
]);

/** Modèles de listes de contrôle (ouverture, fermeture…) et leurs points de contrôle. */
export const checklistTemplates = pgTable("checklist_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  /** Points de contrôle, dans l'ordre. */
  items: jsonb("items").$type<string[]>().notNull(),
  /** Heure limite facultative (« HH:MM », heure de Paris) : passée sans liste de contrôle remplie, l'alerte devient importante. */
  dueBy: text("due_by"),
  /** Moment du service (v0.127) : ouverture, service ou fermeture ; null = quand on veut. Sert à l'attribution depuis le planning. */
  moment: text("moment"),
  /** Équipe du planning concernée (Cuisine, Salle, Bar…) ; null = toute l'équipe. */
  team: text("team"),
  /** Indices (à partir de 0) des points qui exigent une photo de preuve. */
  photoItems: jsonb("photo_items").$type<number[]>().notNull().default([]),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("checklist_templates_est_idx").on(t.organizationId, t.establishmentId),
  check("checklist_templates_moment_ck", sql`${t.moment} IS NULL OR ${t.moment} IN ('ouverture', 'service', 'fermeture')`),
]);

/** Liste de contrôle remplie : réponses figées (libellé du point, oui / non / non évalué, commentaire). */
export const checklistRuns = pgTable("checklist_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  templateId: uuid("template_id").notNull().references(() => checklistTemplates.id, { onDelete: "restrict" }),
  templateName: text("template_name").notNull(),
  doneAt: timestamp("done_at", { withTimezone: true }).notNull().defaultNow(),
  answers: jsonb("answers").$type<{ label: string; answer: "oui" | "non" | "na"; comment: string | null }[]>().notNull(),
  yesCount: integer("yes_count").notNull(),
  noCount: integer("no_count").notNull(),
  naCount: integer("na_count").notNull(),
  comment: text("comment"),
  /** Moment du modèle au moment du passage (figé). */
  moment: text("moment"),
  photoCount: integer("photo_count").notNull().default(0),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  /** Liste remplie sans réseau (H-12) : identifiant créé sur l'appareil, jamais comptée deux fois. */
  clientRef: uuid("client_ref"),
  createdAt: createdAt(),
}, (t) => [index("checklist_runs_est_idx").on(t.organizationId, t.establishmentId, t.doneAt),
  uniqueIndex("checklist_runs_client_ref_uq").on(t.organizationId, t.clientRef).where(sql`${t.clientRef} IS NOT NULL`)]);

/** Photo de preuve d'un point de liste de contrôle (v0.127) : jamais modifiée ni supprimée. */
export const checklistRunPhotos = pgTable("checklist_run_photos", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  runId: uuid("run_id").notNull().references(() => checklistRuns.id, { onDelete: "restrict" }),
  itemIndex: integer("item_index").notNull(),
  photo: bytea("photo").notNull(),
  mime: text("mime").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("checklist_run_photos_uq").on(t.runId, t.itemIndex)]);

/** Contrôles des huiles de friture (bac = équipement « friteuse ») : contrôle, filtrage ou changement. */
export const oilChecks = pgTable("oil_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  equipmentId: uuid("equipment_id").notNull().references(() => equipment.id, { onDelete: "restrict" }),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  /** controle, filtrage, changement */
  kind: text("kind").notNull(),
  temperature: numeric("temperature", { precision: 5, scale: 1 }),
  polarPct: numeric("polar_pct", { precision: 4, scale: 1 }),
  conform: boolean("conform").notNull(),
  correctiveAction: text("corrective_action"),
  comment: text("comment"),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  /** HX-18 (v0.614) : identifiant créé sur l'appareil pour un contrôle saisi sans réseau (un renvoi ne compte jamais deux fois). */
  clientRef: uuid("client_ref"),
  createdAt: createdAt(),
}, (t) => [
  index("oil_checks_est_idx").on(t.organizationId, t.establishmentId, t.checkedAt),
  uniqueIndex("oil_checks_client_ref_uq").on(t.organizationId, t.clientRef).where(sql`${t.clientRef} IS NOT NULL`),
  check("oil_checks_kind_ck", sql`${t.kind} IN ('controle', 'filtrage', 'changement')`),
  check("oil_checks_action_ck", sql`${t.conform} OR ${t.correctiveAction} IS NOT NULL`),
]);

/* ──────────────── HACCP (lot 5, étape 3) : traçabilité, températures produit ──────────────── */

/** Traçabilité : photo de l'étiquette d'un produit (lot, DLC, marque) et informations relevées. Photo en base (JPEG/PNG/WebP, 5 Mo). */
export const traceLabels = pgTable("trace_labels", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
  photo: bytea("photo"),
  photoMime: text("photo_mime"),
  photoSize: integer("photo_size"),
  itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "set null" }),
  productLabel: text("product_label").notNull(),
  brand: text("brand"),
  supplierName: text("supplier_name"),
  weight: text("weight"),
  dlc: date("dlc"),
  /** reception, ouverture, production, decongelation (v0.399) */
  usage: text("usage").notNull(),
  lotNumber: text("lot_number"),
  allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
  productionName: text("production_name"),
  comment: text("comment"),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("trace_labels_est_idx").on(t.organizationId, t.establishmentId, t.takenAt),
  check("trace_labels_usage_ck", sql`${t.usage} IN ('reception', 'ouverture', 'production', 'decongelation')`),
  check("trace_labels_size_ck", sql`${t.photoSize} IS NULL OR ${t.photoSize} <= 5242880`),
]);

/**
 * Photos d'une étiquette de traçabilité (v0.249) : autant que voulu, ajoutées à tout moment. Retirer une photo la masque
 * (removed_at) sans l'effacer : la preuve reste en base. Les photos d'origine (trace_labels.photo) y ont été recopiées.
 */
export const traceLabelPhotos = pgTable("trace_label_photos", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  traceLabelId: uuid("trace_label_id").notNull().references(() => traceLabels.id, { onDelete: "restrict" }),
  data: bytea("data").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  addedBy: uuid("added_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: uuid("removed_by").references(() => users.id),
}, (t) => [
  index("trace_label_photos_label_idx").on(t.organizationId, t.traceLabelId),
  index("trace_label_photos_trace_idx").on(t.traceLabelId),
  index("trace_label_photos_est_idx").on(t.establishmentId),
  // Effacement automatique après 6 mois (v0.410, migration 0218) : recherche des photos les plus anciennes.
  index("trace_label_photos_created_idx").on(t.createdAt),
  check("trace_label_photos_size_ck", sql`${t.size} <= 5242880`),
]);

/** Méthodes de refroidissement rapide de l'établissement (v0.325) : cellule, bain glacé, paliers… avec volume conseillé et seuils. */
export const coolingMethods = pgTable("cooling_methods", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  /** cellule, bain_glace, paliers, autre */
  method: text("method").notNull(),
  /** Cellule de refroidissement utilisée (équipement de type « cellule »), facultatif. */
  equipmentId: uuid("equipment_id").references(() => equipment.id, { onDelete: "set null" }),
  /** Quantité maximale conseillée par refroidissement (kg) et contenant conseillé. */
  maxQuantityKg: numeric("max_quantity_kg", { precision: 8, scale: 2 }),
  container: text("container"),
  /** T° à atteindre (10 °C au plus) et délai (120 min au plus) : un établissement peut être plus strict, jamais moins. */
  targetTemp: numeric("target_temp", { precision: 5, scale: 1 }).notNull().default("10"),
  maxMinutes: integer("max_minutes").notNull().default(120),
  /** Rappel : une mesure intermédiaire toutes les N minutes (null : pas de rappel). */
  checkEveryMinutes: integer("check_every_minutes"),
  /** Étapes du refroidissement par paliers, une par ligne (ex. « Bain glacé 30 min », « Cellule jusqu'à 3 °C »). */
  steps: text("steps"),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("cooling_methods_org_idx").on(t.organizationId, t.establishmentId),
  index("cooling_methods_est_idx").on(t.establishmentId),
  index("cooling_methods_equipment_idx").on(t.equipmentId),
  check("cooling_methods_method_ck", sql`${t.method} IN ('cellule', 'bain_glace', 'paliers', 'autre')`),
  check("cooling_methods_target_ck", sql`${t.targetTemp} <= 10 AND ${t.targetTemp} >= -5`),
  check("cooling_methods_minutes_ck", sql`${t.maxMinutes} BETWEEN 10 AND 120`),
  check("cooling_methods_every_ck", sql`${t.checkEveryMinutes} IS NULL OR ${t.checkEveryMinutes} BETWEEN 5 AND 120`),
  check("cooling_methods_qty_ck", sql`${t.maxQuantityKg} IS NULL OR ${t.maxQuantityKg} > 0`),
]);

/**
 * Heures du HACCP par établissement (v0.383, écran « À faire maintenant ») : heures des tournées de relevés de température
 * et rappel le jour même au responsable quand une tâche HACCP n'est pas faite après son heure limite.
 * Aucune ligne : heures par défaut (selon le nombre de relevés par jour de chaque équipement) et rappel 30 min après.
 */
export const haccpDaySettings = pgTable("haccp_day_settings", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** Heures des tournées de relevés (« HH:MM », Paris), triées, 1 à 4. */
  readingTimes: jsonb("reading_times").$type<string[]>().notNull().default([]),
  /** Rappel au responsable N minutes après l'heure limite (null : pas de rappel). */
  alertAfterMinutes: integer("alert_after_minutes").default(30),
  /**
   * Jours de fermeture habituels (H-06, audit HACCP v0.429) : 0 = lundi … 6 = dimanche. null : déduits du planning
   * (un jour sans personne au planning est fermé, comme avant). Réglés, ils remplacent le planning.
   */
  closedWeekdays: jsonb("closed_weekdays").$type<number[]>(),
  /** « On est ouvert aujourd'hui » touché sur la tablette ou le téléphone : ce jour-là compte comme ouvert. */
  openOn: date("open_on"),
  /** Jours rouverts (HACCP-02, v0.546) : une date par « On est ouvert », gardée pour que l'historique ne bouge plus. */
  openDays: jsonb("open_days").$type<string[]>().notNull().default([]),
  /** Fermetures exceptionnelles (HACCP-01, v0.546) : congés, travaux, jour férié ; rien n'est attendu ces jours-là. */
  closures: jsonb("closures").$type<{ from: string; to: string; label: string | null }[]>().notNull().default([]),
  /** Heure limite du nettoyage et des listes sans heure (H-20, « HH:MM ») ; null : 15:00 (DEFAULT_DUE_BY). */
  defaultDueBy: text("default_due_by"),
  /** Plats témoins (H-17) : proposés dans Étiquettes seulement si l'établissement fait traiteur ou banquets. */
  witnessSamples: boolean("witness_samples").notNull().default(false),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("haccp_day_settings_org_idx").on(t.organizationId),
  check("haccp_day_settings_alert_ck", sql`${t.alertAfterMinutes} IS NULL OR ${t.alertAfterMinutes} BETWEEN 0 AND 240`),
]);

/** Rappels « tâche HACCP en retard » déjà envoyés (un seul par tâche, par établissement et par jour). Jamais modifiés. */
export const haccpLateAlerts = pgTable("haccp_late_alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  day: date("day", { mode: "string" }).notNull(),
  taskKey: text("task_key").notNull(),
  title: text("title").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("haccp_late_alerts_uq").on(t.establishmentId, t.day, t.taskKey),
  index("haccp_late_alerts_org_idx").on(t.organizationId, t.day),
]);

/** Points intermédiaires d'un refroidissement rapide (v0.325) : heure serveur, T°, étape. Ajout seul ; annulation motivée seulement. */
export const productTemperaturePoints = pgTable("product_temperature_points", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  productTemperatureId: uuid("product_temperature_id").notNull().references(() => productTemperatures.id, { onDelete: "restrict" }),
  measuredAt: timestamp("measured_at", { withTimezone: true }).notNull().defaultNow(),
  temperature: numeric("temperature", { precision: 5, scale: 1 }).notNull(),
  /** Étape ou geste (ex. « passage en cellule », « remué », « glace ajoutée »). */
  note: text("note"),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  /** HACCP-09 : identifiant créé sur l'appareil pour une mesure faite sans réseau (un renvoi ne compte jamais deux fois). */
  clientRef: uuid("client_ref"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("product_temperature_points_client_ref_uq").on(t.organizationId, t.clientRef),
  index("product_temperature_points_org_idx").on(t.organizationId, t.productTemperatureId),
  index("product_temperature_points_pt_idx").on(t.productTemperatureId, t.measuredAt),
  index("product_temperature_points_est_idx").on(t.establishmentId),
]);

/** Températures produit : refroidissement et remise en température (début puis fin), contrôles à cœur (une mesure). */
export const productTemperatures = pgTable("product_temperatures", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  /** refroidissement, remise_en_temperature, coeur_chaud, coeur_froid */
  kind: text("kind").notNull(),
  productLabel: text("product_label").notNull(),
  startAt: timestamp("start_at", { withTimezone: true }).notNull().defaultNow(),
  startTemp: numeric("start_temp", { precision: 5, scale: 1 }).notNull(),
  endAt: timestamp("end_at", { withTimezone: true }),
  endTemp: numeric("end_temp", { precision: 5, scale: 1 }),
  /** en_cours, termine */
  status: text("status").notNull(),
  conform: boolean("conform"),
  correctiveAction: text("corrective_action"),
  comment: text("comment"),
  /** Refroidissement rapide (v0.325) : méthode réglée par l'établissement, copiée au départ (le registre reste lisible si la méthode change). */
  coolingMethodId: uuid("cooling_method_id").references(() => coolingMethods.id, { onDelete: "set null" }),
  /** cellule, bain_glace, paliers, autre */
  coolingMethod: text("cooling_method"),
  coolingMethodName: text("cooling_method_name"),
  /** Quantité refroidie (kg) et contenant (ex. bac GN 1/1, 5 cm). */
  quantityKg: numeric("quantity_kg", { precision: 8, scale: 2 }),
  container: text("container"),
  /** Seuils retenus au départ : T° cible (≤ 10 °C) et délai maximal (≤ 120 min). */
  targetTemp: numeric("target_temp", { precision: 5, scale: 1 }),
  maxMinutes: integer("max_minutes"),
  /** Première mesure sous la T° cible : le produit a quitté la zone de danger (calculé par le serveur à la fin). */
  dangerExitAt: timestamp("danger_exit_at", { withTimezone: true }),
  dangerMinutes: integer("danger_minutes"),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  completedBy: uuid("completed_by").references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  check("product_temperatures_cooling_method_ck", sql`${t.coolingMethod} IS NULL OR ${t.coolingMethod} IN ('cellule', 'bain_glace', 'paliers', 'autre')`),
  check("product_temperatures_quantity_ck", sql`${t.quantityKg} IS NULL OR ${t.quantityKg} > 0`),
  index("product_temperatures_cooling_method_idx").on(t.coolingMethodId),
  index("product_temperatures_est_idx").on(t.organizationId, t.establishmentId, t.startAt),
  check("product_temperatures_kind_ck", sql`${t.kind} IN ('refroidissement', 'remise_en_temperature', 'coeur_chaud', 'coeur_froid')`),
  check("product_temperatures_status_ck", sql`${t.status} IN ('en_cours', 'termine')`),
  check("product_temperatures_action_ck", sql`${t.conform} IS NOT FALSE OR ${t.correctiveAction} IS NOT NULL`),
]);

/* ──────────────── Tâches planifiées (lot 5, étape 4) ──────────────── */

export const taskDefinitions = pgTable("task_definitions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  title: text("title").notNull(),
  instructions: text("instructions"),
  category: text("category").notNull().default("autre"),
  /** once, daily, weekly, monthly */
  frequency: text("frequency").notNull(),
  weekdays: jsonb("weekdays").$type<number[]>(),
  monthDay: integer("month_day"),
  onceDate: date("once_date", { mode: "string" }),
  /** Heure limite « HH:MM » (heure de Paris). */
  dueTime: text("due_time"),
  /** Personne désignée (sinon toute l'équipe). */
  assigneeUserId: uuid("assignee_user_id").references(() => users.id),
  /** Équipe du planning (v0.127) : la tâche revient à qui travaille dans cette équipe ce jour-là (à l'heure limite si elle est fixée). */
  team: text("team"),
  /** Photo de preuve exigée pour cocher la tâche. */
  photoRequired: boolean("photo_required").notNull().default(false),
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("task_definitions_est_idx").on(t.organizationId, t.establishmentId),
  check("task_definitions_freq_ck", sql`${t.frequency} IN ('once', 'daily', 'weekly', 'monthly')`),
  check("task_definitions_due_ck", sql`${t.dueTime} IS NULL OR ${t.dueTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  check("task_definitions_month_ck", sql`${t.monthDay} IS NULL OR ${t.monthDay} BETWEEN 1 AND 31`),
]);

/** Tâche faite pour un jour donné : jamais modifiée ni supprimée, annulable avec motif. */
export const taskCompletions = pgTable("task_completions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  taskId: uuid("task_id").notNull().references(() => taskDefinitions.id, { onDelete: "restrict" }),
  occurrence: date("occurrence", { mode: "string" }).notNull(),
  doneAt: timestamp("done_at", { withTimezone: true }).notNull().defaultNow(),
  doneBy: uuid("done_by").notNull().references(() => users.id),
  comment: text("comment"),
  photo: bytea("photo"),
  photoMime: text("photo_mime"),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("task_completions_est_idx").on(t.organizationId, t.establishmentId, t.occurrence),
  uniqueIndex("task_completions_once_uq").on(t.taskId, t.occurrence).where(sql`${t.cancelledAt} IS NULL`),
]);

/* ──────────────── Maintenance (lot 5, étape 4) ──────────────── */

/** Pannes signalées : statut ouvert → en_cours → resolu ; photo facultative. */
export const maintenanceIssues = pgTable("maintenance_issues", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  equipmentId: uuid("equipment_id").notNull().references(() => equipment.id, { onDelete: "restrict" }),
  title: text("title").notNull(),
  description: text("description"),
  severity: text("severity").notNull(),
  photo: bytea("photo"),
  photoMime: text("photo_mime"),
  status: text("status").notNull().default("ouvert"),
  reportedBy: uuid("reported_by").notNull().references(() => users.id),
  reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: uuid("resolved_by").references(() => users.id),
  resolution: text("resolution"),
  createdAt: createdAt(),
}, (t) => [
  index("maintenance_issues_est_idx").on(t.organizationId, t.establishmentId, t.status),
  check("maintenance_issues_severity_ck", sql`${t.severity} IN ('bloquant', 'genant', 'mineur')`),
  check("maintenance_issues_status_ck", sql`${t.status} IN ('ouvert', 'en_cours', 'resolu')`),
]);

/** Interventions (entretien, réparation, contrôle réglementaire) : coût HT en décimal, prochaine échéance. */
export const maintenanceInterventions = pgTable("maintenance_interventions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  equipmentId: uuid("equipment_id").notNull().references(() => equipment.id, { onDelete: "restrict" }),
  issueId: uuid("issue_id").references(() => maintenanceIssues.id, { onDelete: "restrict" }),
  performedOn: date("performed_on", { mode: "string" }).notNull(),
  kind: text("kind").notNull(),
  provider: text("provider"),
  description: text("description").notNull(),
  costHt: numeric("cost_ht", { precision: 19, scale: 2 }),
  invoiceRef: text("invoice_ref"),
  nextDueOn: date("next_due_on", { mode: "string" }),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("maintenance_interventions_eq_idx").on(t.equipmentId, t.performedOn),
  check("maintenance_interventions_kind_ck", sql`${t.kind} IN ('preventive', 'curative', 'reglementaire')`),
  check("maintenance_interventions_cost_ck", sql`${t.costHt} IS NULL OR ${t.costHt} >= 0`),
]);

/**
 * Devis de réparation d'une panne (v0.158) : ajouté par la maintenance (PDF lu automatiquement ou montant saisi), puis
 * validé ou refusé par la direction (droit « maintenance.approve »). Un seul devis validé par panne ; jamais supprimé.
 */
export const maintenanceQuotes = pgTable("maintenance_quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  issueId: uuid("issue_id").notNull().references(() => maintenanceIssues.id, { onDelete: "restrict" }),
  repairer: text("repairer").notNull(),
  quoteRef: text("quote_ref"),
  receivedOn: date("received_on", { mode: "string" }).notNull(),
  amountHt: money("amount_ht"),
  amountTtc: money("amount_ttc"),
  note: text("note"),
  document: bytea("document"),
  documentMime: text("document_mime"),
  documentName: text("document_name"),
  /** Ce que la lecture du PDF a trouvé (montants, numéro, date) : trace de l'origine des montants. */
  extracted: jsonb("extracted"),
  /** a_valider, valide, refuse. */
  status: text("status").notNull().default("a_valider"),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("maintenance_quotes_issue_idx").on(t.issueId),
  index("maintenance_quotes_est_idx").on(t.organizationId, t.establishmentId, t.status),
  uniqueIndex("maintenance_quotes_one_valid_uq").on(t.issueId).where(sql`${t.status} = 'valide'`),
  check("maintenance_quotes_status_ck", sql`${t.status} IN ('a_valider', 'valide', 'refuse')`),
  check("maintenance_quotes_amount_ck", sql`(${t.amountHt} IS NOT NULL OR ${t.amountTtc} IS NOT NULL) AND (${t.amountHt} IS NULL OR ${t.amountHt} >= 0) AND (${t.amountTtc} IS NULL OR ${t.amountTtc} >= 0)`),
]);

/**
 * Factures de réparation et d'entretien (v0.158), rattachées à une panne ou à un équipement : lues dans Pennylane
 * (rapprochement automatique par réparateur et montant), déposées en PDF (lu automatiquement) ou saisies.
 * Une facture Pennylane disparaît avec les pièces Pennylane (déconnexion). Détachée = annulée avec un motif, jamais effacée.
 */
export const maintenanceInvoices = pgTable("maintenance_invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  equipmentId: uuid("equipment_id").notNull().references(() => equipment.id, { onDelete: "restrict" }),
  issueId: uuid("issue_id").references(() => maintenanceIssues.id, { onDelete: "restrict" }),
  quoteId: uuid("quote_id").references(() => maintenanceQuotes.id, { onDelete: "restrict" }),
  /** pennylane, document, saisie. */
  source: text("source").notNull(),
  pennylaneRecordId: uuid("pennylane_record_id").references(() => pennylaneRecords.id, { onDelete: "cascade" }),
  /** entretien (préventif), reparation, controle (réglementaire). */
  kind: text("kind").notNull().default("reparation"),
  repairer: text("repairer"),
  invoiceNumber: text("invoice_number"),
  invoiceDate: date("invoice_date", { mode: "string" }).notNull(),
  amountHt: money("amount_ht"),
  amountTtc: money("amount_ttc"),
  document: bytea("document"),
  documentMime: text("document_mime"),
  documentName: text("document_name"),
  extracted: jsonb("extracted"),
  /** Rattachée par ALTAIR sans action de quelqu'un, et pourquoi (réparateur, montant, date). */
  auto: boolean("auto").notNull().default(false),
  matchReason: text("match_reason"),
  linkedBy: uuid("linked_by").references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("maintenance_invoices_est_idx").on(t.organizationId, t.establishmentId, t.invoiceDate),
  index("maintenance_invoices_issue_idx").on(t.issueId),
  /** Une pièce Pennylane n'est rattachée qu'une fois à la fois (détachée, elle n'est plus jamais rattachée automatiquement). */
  uniqueIndex("maintenance_invoices_pennylane_uq").on(t.pennylaneRecordId).where(sql`${t.pennylaneRecordId} IS NOT NULL AND ${t.cancelledAt} IS NULL`),
  check("maintenance_invoices_source_ck", sql`${t.source} IN ('pennylane', 'document', 'saisie')`),
  check("maintenance_invoices_kind_ck", sql`${t.kind} IN ('entretien', 'reparation', 'controle')`),
  check("maintenance_invoices_amount_ck", sql`(${t.amountHt} IS NOT NULL OR ${t.amountTtc} IS NOT NULL) AND (${t.amountHt} IS NULL OR ${t.amountHt} >= 0) AND (${t.amountTtc} IS NULL OR ${t.amountTtc} >= 0)`),
]);

/* ──────────────── Plan de salle (lot 6, étape 1) ──────────────── */

/** Salle d'un établissement (salle principale, terrasse, étage…). Dimensions en centimètres. */
export const floorRooms = pgTable("floor_rooms", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  widthCm: integer("width_cm").notNull().default(1200),
  heightCm: integer("height_cm").notNull().default(800),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Incrémenté à chaque enregistrement du plan : protège contre l'écrasement d'un plan modifié ailleurs. */
  version: integer("version").notNull().default(1),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("floor_rooms_est_idx").on(t.organizationId, t.establishmentId),
  check("floor_rooms_size_ck", sql`${t.widthCm} BETWEEN 200 AND 10000 AND ${t.heightCm} BETWEEN 200 AND 10000`),
]);

/**
 * Élément d'une salle : table (ronde, carrée, rectangulaire) ou structure (mur, bar, porte, fenêtre, pilier, plante, zone, texte).
 * Position = centre de l'élément, en centimètres depuis le coin haut gauche de la salle ; rotation en degrés.
 * Une table retirée du plan est archivée (jamais supprimée) : les réservations passées y restent rattachées.
 */
export const floorItems = pgTable("floor_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  roomId: uuid("room_id").notNull().references(() => floorRooms.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(),
  /** Tables : round, square, rect. */
  shape: text("shape"),
  /** Numéro ou nom de table choisi librement (« 12 », « T4 », « Bar 2 ») ; texte d'une zone ou d'une étiquette. */
  label: text("label"),
  seats: integer("seats"),
  x: integer("x").notNull(),
  y: integer("y").notNull(),
  w: integer("w").notNull(),
  h: integer("h").notNull(),
  rotation: integer("rotation").notNull().default(0),
  color: text("color"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("floor_items_room_idx").on(t.roomId),
  uniqueIndex("floor_items_table_label_uq").on(t.establishmentId, sql`lower(${t.label})`).where(sql`${t.kind} = 'table' AND ${t.archivedAt} IS NULL`),
  check("floor_items_kind_ck", sql`${t.kind} IN ('table', 'wall', 'bar', 'door', 'window', 'pillar', 'plant', 'zone', 'text')`),
  check("floor_items_table_ck", sql`${t.kind} <> 'table' OR (${t.shape} IN ('round', 'square', 'rect') AND ${t.label} IS NOT NULL AND ${t.seats} BETWEEN 1 AND 40)`),
  check("floor_items_size_ck", sql`${t.w} BETWEEN 5 AND 10000 AND ${t.h} BETWEEN 5 AND 10000 AND ${t.rotation} BETWEEN 0 AND 359`),
]);

/* ──────────────── Réservations (lot 6, étape 2) ──────────────── */

/**
 * Service de réservation (Midi, Soir, Brunch…) : jours d'ouverture, première et dernière heure d'arrivée,
 * pas des créneaux, couverts acceptés par créneau et par service, durée d'occupation d'une table.
 */
export const reservationServices = pgTable("reservation_services", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  /** Jours ouverts, 1 = lundi … 7 = dimanche. */
  weekdays: jsonb("weekdays").$type<number[]>().notNull(),
  /** Première et dernière heure d'arrivée « HH:MM » (heure de Paris). */
  firstTime: text("first_time").notNull(),
  lastTime: text("last_time").notNull(),
  slotMinutes: integer("slot_minutes").notNull().default(30),
  /** Couverts acceptés par créneau (null = pas de limite par créneau). */
  slotCapacity: integer("slot_capacity"),
  /** Couverts acceptés sur tout le service (null = pas de limite). */
  serviceCapacity: integer("service_capacity"),
  /** Durée d'occupation d'une table, en minutes. */
  durationMinutes: integer("duration_minutes").notNull().default(120),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [
  index("reservation_services_est_idx").on(t.organizationId, t.establishmentId),
  check("reservation_services_time_ck", sql`${t.firstTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.lastTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  check("reservation_services_slot_ck", sql`${t.slotMinutes} IN (15, 30, 60) AND ${t.durationMinutes} BETWEEN 15 AND 720`),
  check("reservation_services_cap_ck", sql`(${t.slotCapacity} IS NULL OR ${t.slotCapacity} > 0) AND (${t.serviceCapacity} IS NULL OR ${t.serviceCapacity} > 0)`),
]);

/** Exception du calendrier : fermeture (jour entier ou un service) ou capacité différente ce jour-là. */
export const reservationExceptions = pgTable("reservation_exceptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  day: date("day", { mode: "string" }).notNull(),
  /** null = toute la journée. */
  serviceId: uuid("service_id").references(() => reservationServices.id, { onDelete: "cascade" }),
  closed: boolean("closed").notNull().default(true),
  serviceCapacity: integer("service_capacity"),
  note: text("note"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("reservation_exceptions_day_idx").on(t.establishmentId, t.day),
  check("reservation_exceptions_cap_ck", sql`${t.closed} OR ${t.serviceCapacity} > 0`),
]);

/** Fiche client (commune aux établissements de l'organisation). Complétée à l'étape 3 (préférences, consentements). */
export const customers = pgTable("customers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  firstName: text("first_name"),
  lastName: text("last_name").notNull(),
  /** Téléphone normalisé (+33…) pour retrouver le client. */
  phone: text("phone"),
  email: text("email"),
  notes: text("notes"),
  allergies: text("allergies"),
  /** Préférences (table, vin, place au calme…). */
  preferences: text("preferences"),
  /** Anniversaire (l'année peut être inconnue : on garde la date saisie). */
  birthday: date("birthday", { mode: "string" }),
  vip: boolean("vip").notNull().default(false),
  /** Étiquettes libres en minuscules (src/lib/customers/tags.ts). */
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  /** Consentements marketing (RGPD) : accord explicite, date et origine. Sans accord, aucun envoi promotionnel. */
  consentEmail: boolean("consent_email").notNull().default(false),
  consentSms: boolean("consent_sms").notNull().default(false),
  /** Accord pour recevoir les nouvelles du restaurant par WhatsApp (v0.447), coché par le client à la réservation en ligne ou noté par l'équipe. */
  consentWhatsapp: boolean("consent_whatsapp").notNull().default(false),
  /**
   * Accord séparé (CNIL, recommandation pixels de suivi 2026) pour mesurer l'ouverture et les clics des e-mails d'information (v0.570).
   * Sans cet accord, l'e-mail part sans pixel ni lien suivi. Retrait aussi simple que l'accord (page de désabonnement).
   */
  consentEmailTracking: boolean("consent_email_tracking").notNull().default(false),
  consentTrackingAt: timestamp("consent_tracking_at", { withTimezone: true }),
  consentAt: timestamp("consent_at", { withTimezone: true }),
  consentSource: text("consent_source").$type<(typeof CONSENT_SOURCE_CODES)[number]>(),
  /**
   * Preuve de l'accord canal par canal (RGPD art. 7.1, audit Marketing MK-16) : date et origine du dernier changement de
   * chaque accord. `consentAt` / `consentSource` restent le dernier changement, tous canaux confondus.
   */
  consentEmailAt: timestamp("consent_email_at", { withTimezone: true }),
  consentEmailSource: text("consent_email_source").$type<(typeof CONSENT_SOURCE_CODES)[number]>(),
  consentSmsAt: timestamp("consent_sms_at", { withTimezone: true }),
  consentSmsSource: text("consent_sms_source").$type<(typeof CONSENT_SOURCE_CODES)[number]>(),
  consentWhatsappAt: timestamp("consent_whatsapp_at", { withTimezone: true }),
  consentWhatsappSource: text("consent_whatsapp_source").$type<(typeof CONSENT_SOURCE_CODES)[number]>(),
  /** Fiche anonymisée (droit à l'effacement) : coordonnées et notes effacées, historique chiffré conservé. */
  anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("customers_org_idx").on(t.organizationId, t.lastName),
  index("customers_phone_idx").on(t.organizationId, t.phone),
  index("customers_email_idx").on(t.organizationId, t.email),
  check("customers_consent_source_ck", sql`${t.consentSource} IS NULL OR ${t.consentSource} IN (${sql.raw(sqlInList(CONSENT_SOURCE_CODES))})`),
  check("customers_consent_email_source_ck", sql`${t.consentEmailSource} IS NULL OR ${t.consentEmailSource} IN (${sql.raw(sqlInList(CONSENT_SOURCE_CODES))})`),
  check("customers_consent_sms_source_ck", sql`${t.consentSmsSource} IS NULL OR ${t.consentSmsSource} IN (${sql.raw(sqlInList(CONSENT_SOURCE_CODES))})`),
  check("customers_consent_whatsapp_source_ck", sql`${t.consentWhatsappSource} IS NULL OR ${t.consentWhatsappSource} IN (${sql.raw(sqlInList(CONSENT_SOURCE_CODES))})`),
]);

/**
 * Réservation. Statuts : en_attente, confirmee, arrivee (installée), terminee, no_show, annulee.
 * Les coordonnées sont recopiées sur la réservation (le client peut changer de téléphone).
 */
export const reservations = pgTable("reservations", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  serviceId: uuid("service_id").references(() => reservationServices.id, { onDelete: "set null" }),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  day: date("day", { mode: "string" }).notNull(),
  time: text("time").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  covers: integer("covers").notNull(),
  status: text("status").notNull().default("confirmee"),
  source: text("source").notNull().default("telephone").$type<(typeof RESERVATION_SOURCE_CODES)[number]>(),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  /** Demande du client (anniversaire, chaise haute…). */
  request: text("request"),
  /** Note interne, jamais envoyée au client. */
  internalNote: text("internal_note"),
  arrivedAt: timestamp("arrived_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelReason: text("cancel_reason"),
  confirmationSentAt: timestamp("confirmation_sent_at", { withTimezone: true }),
  /** Rappel envoyé la veille par e-mail (une seule fois). */
  reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
  /** Référence de la réservation chez la plateforme d'origine (TheFork, OpenTable, Google) : jamais deux réservations pour une même référence. */
  externalRef: text("external_ref"),
  /** Lien personnel du client (v0.171) : /ma-reservation/<jeton> pour voir ou annuler sa réservation, sans compte. */
  manageToken: text("manage_token").notNull().default(sql`replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')`),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("reservations_day_idx").on(t.organizationId, t.establishmentId, t.day),
  index("reservations_customer_idx").on(t.customerId),
  uniqueIndex("reservations_manage_token_uq").on(t.manageToken),
  uniqueIndex("reservations_external_ref_uq").on(t.establishmentId, t.source, t.externalRef).where(sql`${t.externalRef} IS NOT NULL`),
  check("reservations_status_ck", sql`${t.status} IN ('en_attente', 'confirmee', 'arrivee', 'terminee', 'no_show', 'annulee')`),
  check("reservations_covers_ck", sql`${t.covers} BETWEEN 1 AND 500`),
  check("reservations_time_ck", sql`${t.time} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endsAt} > ${t.startsAt}`),
  check("reservations_source_ck", sql`${t.source} IN (${sql.raw(sqlInList(RESERVATION_SOURCE_CODES))})`),
]);

/**
 * Tables attribuées à une réservation, sur un créneau [starts_at, ends_at).
 * Contrainte d'exclusion (migration) : une table ne peut pas être occupée deux fois au même moment
 * tant que l'attribution n'est pas libérée (annulation, no-show, départ).
 */
export const reservationTables = pgTable("reservation_tables", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  reservationId: uuid("reservation_id").notNull().references(() => reservations.id, { onDelete: "cascade" }),
  tableId: uuid("table_id").notNull().references(() => floorItems.id, { onDelete: "restrict" }),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("reservation_tables_res_idx").on(t.reservationId),
  index("reservation_tables_table_idx").on(t.tableId, t.startsAt),
  check("reservation_tables_range_ck", sql`${t.endsAt} > ${t.startsAt}`),
]);

/* ──────────────── Banque et trésorerie (lot 7, étape 1) ──────────────── */

/**
 * Compte bancaire d'un établissement. Aucune connexion directe à la banque : les opérations viennent des relevés
 * importés (CSV ou OFX). Seuls les 4 derniers caractères de l'IBAN sont conservés.
 */
export const bankAccounts = pgTable("bank_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  bankName: text("bank_name"),
  ibanLast4: text("iban_last4"),
  /** Solde d'ouverture à une date : le solde courant = ouverture + opérations datées à partir de cette date. */
  openingBalance: money("opening_balance").notNull(),
  openingDate: date("opening_date", { mode: "string" }).notNull(),
  /** Seuil d'alerte : la prévision signale un passage sous ce solde. */
  alertThreshold: money("alert_threshold").notNull().default("0"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("bank_accounts_org_idx").on(t.organizationId, t.establishmentId),
  check("bank_accounts_iban_ck", sql`${t.ibanLast4} IS NULL OR ${t.ibanLast4} ~ '^[0-9A-Z]{4}$'`),
]);

/** Fichier de relevé importé (traçabilité : empreinte, période, nombre de lignes). */
export const bankImports = pgTable("bank_imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  accountId: uuid("account_id").notNull().references(() => bankAccounts.id, { onDelete: "restrict" }),
  fileName: text("file_name").notNull(),
  fileSha256: text("file_sha256").notNull(),
  format: text("format").notNull(),
  rowsTotal: integer("rows_total").notNull(),
  rowsInserted: integer("rows_inserted").notNull(),
  periodFrom: date("period_from", { mode: "string" }),
  periodTo: date("period_to", { mode: "string" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("bank_imports_account_idx").on(t.accountId, t.createdAt)]);

/** Opération bancaire (montant signé : négatif = sortie). Jamais supprimée : une ligne en double est ignorée à l'import. */
export const bankTransactions = pgTable("bank_transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  accountId: uuid("account_id").notNull().references(() => bankAccounts.id, { onDelete: "restrict" }),
  importId: uuid("import_id").references(() => bankImports.id, { onDelete: "restrict" }),
  bookingDate: date("booking_date", { mode: "string" }).notNull(),
  valueDate: date("value_date", { mode: "string" }),
  label: text("label").notNull(),
  amount: money("amount").notNull(),
  /** Solde après opération, s'il figure sur le relevé (contrôle). */
  balanceAfter: money("balance_after"),
  category: text("category"),
  /** rule (règle automatique), manual (choisie), match (facture rapprochée). */
  categorySource: text("category_source"),
  /** Facture fournisseur payée par cette opération (rapprochement). */
  purchaseInvoiceId: uuid("purchase_invoice_id").references(() => purchaseInvoices.id, { onDelete: "restrict" }),
  note: text("note"),
  rowHash: text("row_hash").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("bank_tx_row_uq").on(t.accountId, t.rowHash),
  uniqueIndex("bank_tx_invoice_uq").on(t.purchaseInvoiceId).where(sql`${t.purchaseInvoiceId} IS NOT NULL`),
  index("bank_tx_period_idx").on(t.organizationId, t.establishmentId, t.bookingDate),
  check("bank_tx_amount_ck", sql`${t.amount} <> 0`),
]);

/** Règle de classement automatique : un mot du libellé → une catégorie. */
export const bankRules = pgTable("bank_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  keyword: text("keyword").notNull(),
  direction: text("direction").notNull().default("any"),
  category: text("category").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("bank_rules_uq").on(t.organizationId, sql`lower(${t.keyword})`, t.direction),
  check("bank_rules_direction_ck", sql`${t.direction} IN ('in', 'out', 'any')`),
]);

/**
 * Flux entre sociétés liées (v0.160) : refacturations, management fees, loyers, prêts, comptes courants, dividendes…
 * « payeuse » = société qui paie ou supporte la charge ; « bénéficiaire » = celle qui reçoit. Saisis, ou repris d'une facture
 * d'achat ou d'une opération bancaire dont le tiers est une société du groupe. Annulés (motif), jamais effacés.
 */
export const intercompanyFlows = pgTable("intercompany_flows", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  payerCompanyId: uuid("payer_company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  payeeCompanyId: uuid("payee_company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  label: text("label").notNull(),
  flowDate: date("flow_date", { mode: "string" }).notNull(),
  amountHt: money("amount_ht").notNull(),
  vatAmount: money("vat_amount"),
  /** Référence de la convention (convention de trésorerie, de prestations, bail…). */
  agreementRef: text("agreement_ref"),
  source: text("source").notNull().default("saisie"),
  purchaseInvoiceId: uuid("purchase_invoice_id").references(() => purchaseInvoices.id, { onDelete: "set null" }),
  bankTransactionId: uuid("bank_transaction_id").references(() => bankTransactions.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancellationReason: text("cancellation_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("intercompany_flows_org_idx").on(t.organizationId, t.flowDate),
  uniqueIndex("intercompany_flows_invoice_uq").on(t.purchaseInvoiceId).where(sql`${t.purchaseInvoiceId} IS NOT NULL`),
  uniqueIndex("intercompany_flows_bank_uq").on(t.bankTransactionId).where(sql`${t.bankTransactionId} IS NOT NULL`),
  check("intercompany_flows_pair_ck", sql`${t.payerCompanyId} <> ${t.payeeCompanyId}`),
  check("intercompany_flows_amount_ck", sql`${t.amountHt} > 0 AND (${t.vatAmount} IS NULL OR ${t.vatAmount} >= 0)`),
  check("intercompany_flows_source_ck", sql`${t.source} IN ('saisie', 'facture', 'banque')`),
  check("intercompany_flows_kind_ck", sql`${t.kind} IN ('refacturation', 'management_fees', 'loyer', 'vente', 'interets', 'dividendes', 'pret', 'remboursement_pret', 'apport_compte_courant', 'remboursement_compte_courant', 'autre')`),
]);

/** Tableau de bord choisi par chaque membre (fonction de départ, blocs affichés et leur ordre). */
export const dashboardLayouts = pgTable("dashboard_layouts", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  preset: text("preset").notNull(),
  blocks: jsonb("blocks").$type<{ key: string; visible: boolean }[]>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.organizationId] })]);

/** Flux prévus (loyer, salaires, URSSAF, TVA, emprunt…) : ponctuels, hebdomadaires ou mensuels. */
export const cashPlanItems = pgTable("cash_plan_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  label: text("label").notNull(),
  category: text("category").notNull(),
  /** Montant signé : négatif = sortie. */
  amount: money("amount").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  recurrence: text("recurrence").notNull().default("once"),
  endDate: date("end_date", { mode: "string" }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("cash_plan_org_idx").on(t.organizationId, t.establishmentId),
  check("cash_plan_recurrence_ck", sql`${t.recurrence} IN ('once', 'weekly', 'monthly', 'quarterly')`),
  check("cash_plan_amount_ck", sql`${t.amount} <> 0`),
  check("cash_plan_end_ck", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
]);

/**
 * Copie en lecture seule des pièces Pennylane (lot 7, étape 2) : factures fournisseurs, factures clients, transactions.
 * Pennylane reste la comptabilité officielle : rien n'est jamais renvoyé vers Pennylane. Montants TTC signés comme dans Pennylane (positifs pour les factures).
 */
export const pennylaneRecords = pgTable("pennylane_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** supplier_invoice, customer_invoice, transaction, bank_account (v0.144 : compte bancaire, solde dans amount). */
  kind: text("kind").notNull(),
  externalId: text("external_id").notNull(),
  number: text("number"),
  label: text("label"),
  thirdParty: text("third_party"),
  date: date("date", { mode: "string" }),
  dueDate: date("due_date", { mode: "string" }),
  amount: money("amount"),
  remaining: money("remaining"),
  /** paid, unpaid, partial, unknown. */
  paymentStatus: text("payment_status").notNull().default("unknown"),
  currency: text("currency"),
  /** TVA de la facture (TTC − HT lus dans Pennylane) ; null si non fournie. */
  tax: money("tax"),
  /** Transaction : identifiant Pennylane du compte bancaire. */
  bankAccountRef: text("bank_account_ref"),
  raw: jsonb("raw").notNull().default({}),
  /** Lignes d'une facture fournisseur lues dans Pennylane (libellé, quantité, unité, prix HT) ; null = pas encore lues. */
  lines: jsonb("lines").$type<{ label: string; reference: string | null; quantity: string | null; unit: string | null; unitPriceHt: string | null; lineHt: string | null; vatRate: string | null }[]>(),
  /**
   * Catégories Pennylane de la pièce (v0.139) : `id`, `label`, `weight` (part de la pièce), `groupId` ; null = pas encore lues
   * (factures fournisseurs : GET /supplier_invoices/{id}/categories ; transactions : embarquées dans la liste).
   */
  categories: jsonb("categories").$type<{ id: string; label: string; weight: string | null; groupId: string | null }[]>(),
  /**
   * Finance lot 1 (v0.451) : lignes lues dans le fichier de la facture (facture électronique Factur-X, sinon texte du PDF),
   * quand Pennylane ne donne ni quantité ni prix unitaire. Null = pas encore lu ; `fileSource` dit d'où elles viennent.
   */
  fileLines: jsonb("file_lines").$type<{ label: string; reference: string | null; quantity: string | null; unit: string | null; unitPriceHt: string | null; lineHt: string | null; vatRate: string | null }[]>(),
  /** facturx, pdf_texte, illisible (PDF scanné ou abîmé), absent (pas de fichier), erreur (téléchargement refusé). */
  fileSource: text("file_source"),
  fileReadAt: timestamp("file_read_at", { withTimezone: true }),
  /** Frais de port ou de livraison lus sur la facture (HT) ; null = aucun ou non lu. */
  deliveryFeeHt: money("delivery_fee_ht"),
  /**
   * Finance lot 2 (v0.453) : décision de la direction dans ALTAIR, jamais envoyée à Pennylane : « pay » (bon à payer) ou
   * « hold » (ne pas payer, avec un motif). Null = décision automatique (écart ou doublon du lot 1 → ne pas payer).
   */
  payDecision: text("pay_decision"),
  payDecisionReason: text("pay_decision_reason"),
  payDecisionBy: uuid("pay_decision_by").references(() => users.id, { onDelete: "set null" }),
  payDecisionAt: timestamp("pay_decision_at", { withTimezone: true }),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("pennylane_records_pay_decision_ck", sql`${t.payDecision} IS NULL OR ${t.payDecision} IN ('pay', 'hold')`),
  uniqueIndex("pennylane_records_uq").on(t.establishmentId, t.kind, t.externalId),
  index("pennylane_records_date_idx").on(t.organizationId, t.establishmentId, t.kind, t.date),
  check("pennylane_records_kind_ck", sql`${t.kind} IN ('supplier_invoice', 'customer_invoice', 'transaction', 'bank_account')`),
  // ARC-16 (v0.622) : valeurs écrites par src/lib/pennylane/client.ts et services/finance/pennylane-write.ts.
  check("pennylane_records_payment_status_ck", sql`${t.paymentStatus} IN ('paid', 'unpaid', 'partial', 'unknown')`),
]);

/**
 * Avis de paiement aux fournisseurs (v0.492, Jonas 16/12/2026) : interrupteur général du restaurant. Éteint par défaut
 * (e-mails réels envoyés à l'extérieur). `baselineEstablishments` : établissements dont les factures déjà payées au moment
 * de l'activation ont été rangées « avant l'activation », sans e-mail (aucune avalanche d'e-mails sur l'historique).
 */
export const supplierPaymentNoticeSettings = pgTable("supplier_payment_notice_settings", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  enabledAt: timestamp("enabled_at", { withTimezone: true }),
  enabledBy: uuid("enabled_by").references(() => users.id, { onDelete: "set null" }),
  baselineEstablishments: uuid("baseline_establishments").array().notNull().default(sql`'{}'::uuid[]`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("supplier_payment_notice_settings_enabled_by_idx").on(t.enabledBy)]);

/**
 * Journal des avis de paiement : une ligne par facture payée vue par ALTAIR (jamais deux : index unique par pièce), avec
 * l'e-mail parti ou la raison pour laquelle rien n'est parti. Source : facture Pennylane (payée dans Pennylane ou par la
 * banque puis rapprochée), virement lu dans les transactions Pennylane avant rapprochement, ou facture ALTAIR marquée payée
 * (relevé importé, établissement sans Pennylane).
 */
export const supplierPaymentNotices = pgTable("supplier_payment_notices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** pennylane (facture Pennylane) ou altair (facture d'achat ALTAIR). */
  source: text("source").notNull(),
  /** Identifiant de la pièce dans ALTAIR (pennylane_records.id ou purchase_invoices.id). */
  sourceRef: uuid("source_ref").notNull(),
  supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  supplierName: text("supplier_name"),
  invoiceNumber: text("invoice_number"),
  invoiceDate: date("invoice_date", { mode: "string" }),
  amountTtc: money("amount_ttc"),
  /** Date du paiement : celle du virement quand il est retrouvé, sinon le jour où ALTAIR l'a vu payé. */
  paidOn: date("paid_on", { mode: "string" }).notNull(),
  /** pennylane (état « payée » lu dans Pennylane), banque (virement retrouvé), altair (marquée payée dans ALTAIR). */
  paidVia: text("paid_via").notNull(),
  /** Transaction Pennylane du virement retrouvé (un virement ne sert qu'une fois). */
  transactionRef: uuid("transaction_ref"),
  /** en_file (e-mail parti dans la file d'envoi), historique, sans_email, fournisseur_inconnu, desactive, sans_boite. */
  status: text("status").notNull(),
  toEmail: text("to_email"),
  emailOutboxId: uuid("email_outbox_id").references(() => emailOutbox.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("supplier_payment_notices_uq").on(t.organizationId, t.source, t.sourceRef),
  uniqueIndex("supplier_payment_notices_tx_uq").on(t.transactionRef).where(sql`${t.transactionRef} IS NOT NULL`),
  index("supplier_payment_notices_list_idx").on(t.organizationId, t.createdAt),
  index("supplier_payment_notices_establishment_idx").on(t.establishmentId),
  index("supplier_payment_notices_supplier_idx").on(t.supplierId),
  index("supplier_payment_notices_outbox_idx").on(t.emailOutboxId),
  check("supplier_payment_notices_source_ck", sql`${t.source} IN ('pennylane', 'altair')`),
  check("supplier_payment_notices_via_ck", sql`${t.paidVia} IN ('pennylane', 'banque', 'altair')`),
  check("supplier_payment_notices_status_ck", sql`${t.status} IN ('en_file', 'historique', 'sans_email', 'fournisseur_inconnu', 'desactive', 'sans_boite')`),
]);

/**
 * Réglages de trésorerie par établissement (v0.144) : régime de TVA et jour d'échéance (à confirmer avec l'expert-comptable,
 * ALTAIR n'invente aucune date légale), seuil d'alerte du solde lu dans Pennylane.
 */
export const treasurySettings = pgTable("treasury_settings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** monthly, quarterly ; null = non renseigné (échéance de TVA « Donnée manquante »). */
  vatRegime: text("vat_regime"),
  vatDueDay: smallint("vat_due_day"),
  alertThreshold: money("alert_threshold"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("treasury_settings_est_uq").on(t.establishmentId),
  check("treasury_settings_vat_ck", sql`(${t.vatRegime} IS NULL OR ${t.vatRegime} IN ('monthly', 'quarterly')) AND (${t.vatDueDay} IS NULL OR ${t.vatDueDay} BETWEEN 1 AND 31)`),
]);

/**
 * Correspondance catégorie Pennylane → poste ALTAIR (v0.139, FIN-PENNY-001) par organisation. Sans ligne, la correspondance
 * automatique par nom s'applique ; une ligne enregistre un choix fait à la main (secours), `target` null = « à ranger ».
 */
export const pennylaneCategoryMappings = pgTable("pennylane_category_mappings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** Libellé normalisé (minuscules, sans accents). */
  categoryKey: text("category_key").notNull(),
  label: text("label").notNull(),
  /** Code de catégorie de charges ALTAIR, ou « ignore ». */
  target: text("target"),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("pennylane_category_mappings_uq").on(t.organizationId, t.categoryKey)]);

/**
 * Étalement des factures Pennylane d'une catégorie (loyer trimestriel, assurance ou CFE annuelles) : la pièce est répartie
 * en parts mensuelles égales à partir du mois de sa date (1 = mois de la facture, par défaut).
 */
/**
 * Décision sur une quasi-jumelle (NEW-002) : la facture Pennylane est-elle la même pièce que la facture d'achat ALTAIR
 * (« same » : non comptée, l'achat ALTAIR fait foi) ou une pièce distincte (« distinct » : comptée) ? Une décision par
 * pièce Pennylane, effacée avec elle (déconnexion de Pennylane) ou avec la facture ALTAIR. Journalisée.
 */
export const pennylaneMatchDecisions = pgTable("pennylane_match_decisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  pennylaneRecordId: uuid("pennylane_record_id").notNull().references(() => pennylaneRecords.id, { onDelete: "cascade" }),
  purchaseInvoiceId: uuid("purchase_invoice_id").notNull().references(() => purchaseInvoices.id, { onDelete: "cascade" }),
  decision: text("decision").notNull(),
  /** Relevé mensuel (NEW-006) : toutes les factures d'achat ALTAIR couvertes par la pièce, quand « même pièce ». */
  coveredInvoiceIds: jsonb("covered_invoice_ids").$type<string[]>(),
  decidedBy: uuid("decided_by").notNull().references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("pennylane_match_decisions_uq").on(t.organizationId, t.pennylaneRecordId),
  check("pennylane_match_decisions_ck", sql`${t.decision} IN ('same', 'distinct')`),
]);

export const pennylaneCategorySpreads = pgTable("pennylane_category_spreads", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  categoryKey: text("category_key").notNull(),
  label: text("label").notNull(),
  months: smallint("months").notNull(),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("pennylane_category_spreads_uq").on(t.organizationId, t.categoryKey),
  check("pennylane_category_spreads_months_ck", sql`${t.months} IN (1, 3, 6, 12)`),
]);

/**
 * Clôture mensuelle par établissement (FIN-004) : le mois clos refuse toute écriture datée dedans (facture, avoir, charge,
 * shift, absence, contrat, inventaire, import de ventes) tant qu'il n'est pas rouvert avec un motif. Les chiffres publiés
 * sont figés dans `snapshot` (valeurs des Figure principales) ; l'écart avec le calcul du jour est montré, jamais masqué.
 */
export const periodCloses = pgTable("period_closes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** Mois clos, AAAA-MM. */
  month: text("month").notNull(),
  snapshot: jsonb("snapshot").$type<Record<string, string | null>>().notNull(),
  note: text("note"),
  /** Null si le compte a été supprimé depuis (la clôture reste, son auteur est au journal d'audit). */
  closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
  closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("period_closes_uq").on(t.organizationId, t.establishmentId, t.month),
  check("period_closes_month_ck", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
]);

/** Devis (lot 8, étape 1) : privatisations, groupes, séminaires, traiteur. Prix saisis TTC, TVA ventilée par taux. */
export const quotes = pgTable("quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  /** DEV-AAAA-0001, unique dans l'organisation. */
  number: text("number").notNull(),
  title: text("title").notNull(),
  eventKind: text("event_kind").$type<(typeof EVENT_KIND_CODES)[number]>(),
  eventDate: date("event_date", { mode: "string" }),
  eventTime: text("event_time"),
  guests: integer("guests"),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  clientName: text("client_name").notNull(),
  clientCompany: text("client_company"),
  clientEmail: text("client_email"),
  clientPhone: text("client_phone"),
  clientAddress: text("client_address"),
  status: text("status").notNull().default("brouillon"),
  issuedOn: date("issued_on", { mode: "string" }).notNull(),
  validUntil: date("valid_until", { mode: "string" }).notNull(),
  /** Lignes : désignation, description, quantité, prix unitaire TTC, taux de TVA (en %), total TTC. */
  lines: jsonb("lines").$type<{ label: string; description: string | null; quantity: string; unitPriceTtc: string; vatRate: string; totalTtc: string }[]>().notNull().default([]),
  totalHt: money("total_ht").notNull(),
  totalVat: money("total_vat").notNull(),
  totalTtc: money("total_ttc").notNull(),
  depositPercent: numeric("deposit_percent", { precision: 5, scale: 2 }),
  depositAmount: money("deposit_amount"),
  depositReceivedOn: date("deposit_received_on", { mode: "string" }),
  notes: text("notes"),
  terms: text("terms"),
  /** Lien d'acceptation en ligne (empreinte du jeton seulement). */
  tokenHash: text("token_hash"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  viewedAt: timestamp("viewed_at", { withTimezone: true }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  acceptedName: text("accepted_name"),
  /** Origine de l'acceptation : lien (client en ligne) ou manuel (signé sur papier, accord oral…). */
  acceptedVia: text("accepted_via"),
  acceptedMeta: jsonb("accepted_meta"),
  refusedReason: text("refused_reason"),
  reservationId: uuid("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
  /** Demande commerciale d'origine (module Commercial). */
  leadId: uuid("lead_id").references((): AnyPgColumn => leads.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("quotes_number_uq").on(t.organizationId, t.number),
  uniqueIndex("quotes_token_uq").on(t.tokenHash).where(sql`${t.tokenHash} IS NOT NULL`),
  index("quotes_org_idx").on(t.organizationId, t.establishmentId, t.status),
  check("quotes_status_ck", sql`${t.status} IN ('brouillon', 'envoye', 'accepte', 'refuse', 'annule')`),
  check("quotes_valid_ck", sql`${t.validUntil} >= ${t.issuedOn}`),
  check("quotes_guests_ck", sql`${t.guests} IS NULL OR ${t.guests} > 0`),
  check("quotes_event_kind_ck", sql`${t.eventKind} IS NULL OR ${t.eventKind} IN (${sql.raw(sqlInList(EVENT_KIND_CODES))})`),
  check("quotes_event_time_ck", sql`${t.eventTime} IS NULL OR ${t.eventTime} ~ ${sql.raw(`'${TIME_HHMM_PATTERN}'`)}`),
]);

/** Photos jointes à une demande d'avoir (produit abîmé, colis ouvert, étiquette) : 4 au maximum, 5 Mo chacune. */
export const creditRequestPhotos = pgTable("credit_request_photos", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull().references(() => creditRequests.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  data: bytea("data").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("credit_request_photos_req_idx").on(t.organizationId, t.requestId),
  check("credit_request_photos_size_ck", sql`${t.size} <= 5242880`),
  check("credit_request_photos_mime_ck", sql`${t.mime} IN ('image/jpeg', 'image/png', 'image/webp')`),
]);

/** Documents de l'établissement et leurs échéances (lot 8, étape 2) : assurances, bail, licences, contrôles, contrats. */
export const businessDocuments = pgTable("business_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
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
  duplicateOfId: uuid("duplicate_of_id").references((): AnyPgColumn => businessDocuments.id, { onDelete: "set null" }),
  /** Version suivante (renouvellement) : ce document est alors archivé. */
  replacedById: uuid("replaced_by_id").references((): AnyPgColumn => businessDocuments.id, { onDelete: "set null" }),
  /** Ligne de la liste « Pièces de l'établissement » (src/lib/business-docs/checklist.ts) ; null pour un document libre. */
  checklistCode: text("checklist_code"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("business_documents_org_idx").on(t.organizationId, t.establishmentId, t.expiresOn),
  /** Un seul document en cours par ligne de la liste et par établissement (les versions renouvelées sont archivées). */
  uniqueIndex("business_documents_checklist_uq").on(t.organizationId, t.establishmentId, t.checklistCode).where(sql`${t.checklistCode} IS NOT NULL AND ${t.archivedAt} IS NULL`),
  index("business_documents_sha_idx").on(t.organizationId, t.sha256),
  check("business_documents_size_ck", sql`${t.size} IS NULL OR ${t.size} <= 5242880`),
  check("business_documents_reminder_ck", sql`${t.reminderDays} BETWEEN 0 AND 365`),
  check("business_documents_sensitivity_ck", sql`${t.sensitivity} IN ('normal', 'confidentiel', 'restreint')`),
  check("business_documents_notice_ck", sql`${t.noticeOn} IS NULL OR ${t.expiresOn} IS NULL OR ${t.noticeOn} <= ${t.expiresOn}`),
]);

/**
 * Fichiers remplacés d'un document (lot 12) : le fichier en cours reste sur business_documents ; chaque remplacement y range
 * l'ancien. Table en ajout seul : l'application ne modifie ni ne supprime ces lignes (pas de suppression indirecte : RESTRICT).
 */
export const businessDocumentVersions = pgTable("business_document_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  documentId: uuid("document_id").notNull().references(() => businessDocuments.id, { onDelete: "restrict" }),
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
}, (t) => [
  uniqueIndex("business_document_versions_uq").on(t.documentId, t.versionNo),
  index("business_document_versions_sha_idx").on(t.organizationId, t.sha256),
  check("business_document_versions_size_ck", sql`${t.size} <= 5242880`),
]);

/**
 * Journal des téléchargements de fichiers sensibles (confidentiel, restreint) et des exports : qui, quand, quel fichier. Ajout seul.
 * Depuis v0.99 (ADR-110) : aussi les fichiers générés confidentiels (rapports PDF, documents RH, exports CSV/Excel) avec l'empreinte
 * SHA-256 des octets remis.
 */
export const fileDownloads = pgTable("file_downloads", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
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
}, (t) => [
  index("file_downloads_entity_idx").on(t.organizationId, t.entityId, t.createdAt),
  // Fichiers générés à la demande (v0.99, ADR-110) : rapports PDF, documents RH, exports de données confidentiels.
  check("file_downloads_source_ck", sql`${t.source} IN ('business_document', 'business_document_version', 'employee_file', 'vault_zip', 'privacy_export', 'signature_request', 'sos_zip', 'generated_report', 'generated_hr_document', 'data_export', 'organization_export')`),
  check("file_downloads_disposition_ck", sql`${t.disposition} IN ('inline', 'attachment', 'zip')`),
]);

/**
 * Registre des demandes RGPD (accès, rectification, effacement, opposition). Les dates sont saisies ; ALTAIR ne calcule aucun
 * délai légal de réponse (target_on = « date que vous vous fixez », facultative).
 */
export const privacyRequests = pgTable("privacy_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "restrict" }),
  subjectKind: text("subject_kind").notNull(),
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  /** Nom de la personne tel que saisi (conservé si la fiche est supprimée ou anonymisée, voir K-137). */
  subjectLabel: text("subject_label").notNull(),
  requestType: text("request_type").notNull(),
  channel: text("channel").notNull(),
  receivedOn: date("received_on", { mode: "string" }).notNull(),
  targetOn: date("target_on", { mode: "string" }),
  status: text("status").notNull().default("recue"),
  respondedOn: date("responded_on", { mode: "string" }),
  handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
  outcome: text("outcome"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("privacy_requests_org_idx").on(t.organizationId, t.status, t.receivedOn),
  check("privacy_requests_kind_ck", sql`${t.subjectKind} IN ('salarie', 'client', 'autre')`),
  check("privacy_requests_type_ck", sql`${t.requestType} IN ('acces', 'rectification', 'effacement', 'opposition')`),
  check("privacy_requests_channel_ck", sql`${t.channel} IN ('email', 'courrier', 'oral', 'sur_place', 'autre')`),
  check("privacy_requests_status_ck", sql`${t.status} IN ('recue', 'en_cours', 'traitee', 'refusee', 'sans_suite')`),
  // handled_by n'est pas exigé ici : la clé étrangère passe à NULL si le compte est supprimé (effacement) ; le service l'impose à la clôture.
  check("privacy_requests_done_ck", sql`${t.status} NOT IN ('traitee', 'refusee') OR ${t.respondedOn} IS NOT NULL`),
  check("privacy_requests_refused_ck", sql`${t.status} <> 'refusee' OR ${t.outcome} IS NOT NULL`),
  check("privacy_requests_dates_ck", sql`${t.respondedOn} IS NULL OR ${t.respondedOn} >= ${t.receivedOn}`),
]);

/** Rapports envoyés automatiquement par e-mail (lot 8, étape 3) : chaque lundi (semaine écoulée) ou le 1er du mois (mois écoulé). */
export const reportSchedules = pgTable("report_schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** null = tous les établissements accessibles au créateur. */
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  frequency: text("frequency").notNull(),
  /**
   * Type de rapport (v0.89) : « gestion » (rapport de gestion d'une période) ou « fermeture » (rapport journalier de fermeture
   * de la veille : quotidien et un seul établissement, contrainte report_schedules_closing_ck) ; v0.119 : « groupe » (résumé du
   * tableau de bord groupe, tous les établissements accessibles ; l'hebdomadaire garde le jour d'envoi choisi dans `weekdays`).
   */
  kind: text("kind").notNull().default("gestion"),
  /** Nom du rapport (objet de l'e-mail). */
  name: text("name").notNull().default("Rapport de gestion"),
  /** Heure d'envoi (Paris), au quart d'heure, de 05:00 à 22:45. */
  sendTime: text("send_time").notNull().default("07:00"),
  /** Jours d'envoi pour la fréquence « daily » (ISO : 1 = lundi … 7 = dimanche). */
  weekdays: jsonb("weekdays").$type<number[]>(),
  attachPdf: boolean("attach_pdf").notNull().default(true),
  notifyInApp: boolean("notify_in_app").notNull().default(true),
  recipients: jsonb("recipients").$type<string[]>().notNull().default([]),
  /** Dernière période envoyée (AAAA-MM-JJ de début) : jamais deux envois pour la même période. */
  lastPeriodFrom: date("last_period_from", { mode: "string" }),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  active: boolean("active").notNull().default(true),
  /**
   * Rapport personnalisé (v0.167, rapport de gestion seulement) : indicateurs choisis, dans l'ordre d'affichage (null = rapport
   * complet), public visé (filtre de confidentialité : « equipe » et « cuisine » ne reçoivent jamais de résultat ni de charges)
   * et condition d'envoi (seuil sur un indicateur ; sinon envoi à chaque période).
   */
  indicators: jsonb("indicators").$type<string[]>(),
  audience: text("audience"),
  sendCondition: jsonb("send_condition").$type<{ indicator: string; op: "lt" | "gt"; value: string }>(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("report_schedules_org_idx").on(t.organizationId),
  check("report_schedules_audience_ck", sql`${t.audience} IS NULL OR ${t.audience} IN ('proprietaire', 'direction', 'comptable', 'equipe', 'cuisine')`),
  check("report_schedules_freq_ck", sql`${t.frequency} IN ('daily', 'weekly', 'monthly')`),
  check("report_schedules_time_ck", sql`${t.sendTime} ~ '^(0[5-9]|1[0-9]|2[0-2]):(00|15|30|45)$'`),
  check("report_schedules_days_ck", sql`${t.frequency} <> 'daily' OR (CASE WHEN jsonb_typeof(${t.weekdays}) = 'array' THEN jsonb_array_length(${t.weekdays}) >= 1 ELSE false END)`),
  check("report_schedules_kind_ck", sql`${t.kind} IN ('gestion', 'fermeture', 'groupe')`),
  check("report_schedules_closing_ck", sql`${t.kind} <> 'fermeture' OR (${t.frequency} = 'daily' AND ${t.establishmentId} IS NOT NULL)`),
]);

/**
 * Campagnes e-mail (lot marketing, étape 1) : envoyées uniquement aux clients ayant donné leur accord e-mail.
 * Segment : accord (tous), vip, habitues, inactifs, anniversaire, nouveaux. Statuts : brouillon, envoyee.
 */
export const marketingCampaigns = pgTable("marketing_campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  title: text("title").notNull(),
  segment: text("segment").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  /** Version SMS facultative (v0.111) : jamais envoyée par ALTAIR, exportée avec les numéros des clients d'accord SMS. */
  smsText: text("sms_text"),
  status: text("status").notNull().default("brouillon"),
  recipientsCount: integer("recipients_count").notNull().default(0),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("marketing_campaigns_org_idx").on(t.organizationId, t.createdAt),
  check("marketing_campaigns_status_ck", sql`${t.status} IN ('brouillon', 'envoyee')`),
]);

/** Destinataires d'une campagne : figés à l'envoi ; lien de désabonnement personnel (seule l'empreinte du jeton est gardée). */
export const campaignRecipients = pgTable("campaign_recipients", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").notNull().references(() => marketingCampaigns.id, { onDelete: "cascade" }),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  email: text("email").notNull(),
  unsubscribeTokenHash: text("unsubscribe_token_hash").notNull(),
  unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
  /** Mesure (v0.570), seulement si le client l'a acceptée : empreinte du jeton du pixel et des liens suivis. */
  trackTokenHash: text("track_token_hash"),
  openedAt: timestamp("opened_at", { withTimezone: true }),
  opens: integer("opens").notNull().default(0),
  clickedAt: timestamp("clicked_at", { withTimezone: true }),
  clicks: integer("clicks").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("campaign_recipients_token_uq").on(t.unsubscribeTokenHash),
  uniqueIndex("campaign_recipients_track_uq").on(t.trackTokenHash),
  uniqueIndex("campaign_recipients_campaign_customer_uq").on(t.campaignId, t.customerId),
  index("campaign_recipients_customer_idx").on(t.customerId),
]);

/** Assistant IA (lot IA) : conversations d'une personne, en lecture seule sur les données qu'elle peut déjà consulter. */
export const aiConversations = pgTable("ai_conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("ai_conversations_user_idx").on(t.organizationId, t.userId, t.updatedAt)]);

/** Messages : question, réponse, outils de calcul utilisés (sources) et coût estimé en dollars (tarif public du modèle). */
export const aiMessages = pgTable("ai_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id").notNull().references(() => aiConversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  tools: jsonb("tools").$type<{ name: string; input: unknown }[]>().notNull().default([]),
  model: text("model"),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
  createdAt: createdAt(),
}, (t) => [
  index("ai_messages_conv_idx").on(t.conversationId, t.createdAt),
  index("ai_messages_org_idx").on(t.organizationId, t.createdAt),
  check("ai_messages_role_ck", sql`${t.role} IN ('user', 'assistant')`),
]);

/** Pointeuse : code PIN personnel du salarié (haché argon2id), verrouillage après plusieurs erreurs. */
export const clockPins = pgTable("clock_pins", {
  employeeId: uuid("employee_id").primaryKey().references(() => employees.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  pinHash: text("pin_hash").notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Pointages : heure posée par le serveur (borne en ligne), par la tablette (hors ligne, à valider) ou saisie par un responsable avec motif.
 * Un pointage ne se supprime pas : il s'annule avec un motif et reste visible.
 */
export const clockEvents = pgTable("clock_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  /** Journée de service (avant 5 h : la veille). */
  day: date("day").notNull(),
  source: text("source").notNull(),
  status: text("status").notNull().default("ok"),
  reason: text("reason"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  cancelReason: text("cancel_reason"),
  /** Pointage par téléphone avec zone (v0.101) : distance à l'établissement et précision annoncée, en mètres. Jamais la position elle-même. */
  geoDistanceM: integer("geo_distance_m"),
  geoAccuracyM: integer("geo_accuracy_m"),
  /** Départ pointé à la borne : le salarié déclare avoir pris son repas sur place (avantage en nature), repris à l'émargement. */
  mealTaken: boolean("meal_taken"),
  createdAt: createdAt(),
}, (t) => [
  index("clock_events_est_day_idx").on(t.establishmentId, t.day),
  index("clock_events_emp_day_idx").on(t.employeeId, t.day, t.at),
  check("clock_events_kind_ck", sql`${t.kind} IN ('in', 'break_start', 'break_end', 'out')`),
  check("clock_events_source_ck", sql`${t.source} IN ('borne', 'manuel', 'hors_ligne', 'qr', 'telephone')`),
  check("clock_events_status_ck", sql`${t.status} IN ('ok', 'a_valider', 'annule')`),
]);
/* ──────────────── Boîte à idées (v0.34.0) ──────────────── */

/**
 * Idées, problèmes et questions envoyés depuis n'importe quel écran. Le contexte (page, module, rôle, version, navigateur)
 * est joint automatiquement. Statuts : recue → etude → prevue → en_cours → livree, ou pas_maintenant (avec raison).
 * Une idée fusionnée dans une autre (`merged_into_id`) disparaît du tableau ; ses votes passent sur l'idée gardée.
 * Les problèmes ne sont visibles que par leur auteur et la direction (les captures montrent souvent des chiffres).
 */
export const feedbackItems = pgTable("feedback_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  module: text("module"),
  pagePath: text("page_path"),
  appVersion: text("app_version").notNull(),
  authorRole: text("author_role").notNull(),
  userAgent: text("user_agent"),
  screenshot: bytea("screenshot"),
  screenshotMime: text("screenshot_mime"),
  status: text("status").notNull().default("recue"),
  statusNote: text("status_note"),
  releaseVersion: text("release_version"),
  mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => feedbackItems.id, { onDelete: "set null" }),
  authorId: uuid("author_id").notNull().references(() => users.id),
  firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
  statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("feedback_items_number_uq").on(t.organizationId, t.number),
  index("feedback_items_org_idx").on(t.organizationId, t.status, t.createdAt),
  check("feedback_items_kind_ck", sql`${t.kind} IN ('idee', 'probleme', 'question')`),
  check("feedback_items_status_ck", sql`${t.status} IN ('recue', 'etude', 'prevue', 'en_cours', 'livree', 'pas_maintenant')`),
]);

/** Une voix par personne et par idée. */
export const feedbackVotes = pgTable("feedback_votes", {
  feedbackId: uuid("feedback_id").notNull().references(() => feedbackItems.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.feedbackId, t.userId] })]);

/** Fil d'une idée : commentaires, réponses officielles de la direction et changements de statut (historique). */
export const feedbackComments = pgTable("feedback_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  feedbackId: uuid("feedback_id").notNull().references(() => feedbackItems.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id),
  kind: text("kind").notNull().default("commentaire"),
  body: text("body"),
  fromStatus: text("from_status"),
  toStatus: text("to_status"),
  createdAt: createdAt(),
}, (t) => [
  index("feedback_comments_item_idx").on(t.feedbackId, t.createdAt),
  check("feedback_comments_kind_ck", sql`${t.kind} IN ('commentaire', 'reponse', 'statut', 'fusion')`),
  // ARC-16 (v0.622) : les états recopiés viennent de feedback_items.status (même liste que feedback_items_status_ck).
  check(
    "feedback_comments_from_status_ck",
    sql`${t.fromStatus} IS NULL OR ${t.fromStatus} IN ('recue', 'etude', 'prevue', 'en_cours', 'livree', 'pas_maintenant')`,
  ),
  check(
    "feedback_comments_to_status_ck",
    sql`${t.toStatus} IS NULL OR ${t.toStatus} IN ('recue', 'etude', 'prevue', 'en_cours', 'livree', 'pas_maintenant')`,
  ),
]);

/** Notifications dans l'application (cloche de l'en-tête) ; lues quand la personne ouvre la page des notifications. */
export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  href: text("href"),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("notifications_user_idx").on(t.organizationId, t.userId, t.readAt, t.createdAt)]);

/* ──────────────── Centre de notifications (v0.101.0) ──────────────── */

/** Préférences par personne, par sujet et par canal (seuls les choix différents du réglage par défaut sont utiles). */
export const notificationPreferences = pgTable("notification_preferences", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  category: text("category").notNull(),
  channel: text("channel").notNull(),
  enabled: boolean("enabled").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.organizationId, t.userId, t.category, t.channel] }),
  check("notification_preferences_channel_ck", sql`${t.channel} IN ('in_app', 'email', 'push', 'sms')`),
]);

/** Modèles personnalisés par l'organisation (un par sujet et par canal) ; sans ligne : modèle par défaut. */
export const notificationTemplates = pgTable("notification_templates", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  category: text("category").notNull(),
  channel: text("channel").notNull(),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.organizationId, t.category, t.channel] }),
  check("notification_templates_channel_ck", sql`${t.channel} IN ('email', 'push', 'sms')`),
]);

/** Appareils activés pour les notifications push (Web Push) : un par navigateur et par personne. */
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  /** Nom lisible de l'appareil (« Chrome sur Android »), tiré du navigateur. */
  label: text("label").notNull().default("Appareil"),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_user_idx").on(t.organizationId, t.userId)]);

/**
 * Historique des envois du centre de notifications, canal par canal (cloche, e-mail, push, SMS), et file des push à envoyer.
 * Le texte n'est pas conservé : seulement le titre (200 caractères). Purgé après 180 jours.
 */
export const notificationDeliveries = pgTable("notification_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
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
}, (t) => [
  index("notification_deliveries_org_idx").on(t.organizationId, t.createdAt),
  index("notification_deliveries_user_idx").on(t.organizationId, t.userId, t.createdAt),
  index("notification_deliveries_pending_idx").on(t.channel, t.status),
  check("notification_deliveries_channel_ck", sql`${t.channel} IN ('in_app', 'email', 'push', 'sms')`),
  check("notification_deliveries_status_ck", sql`${t.status} IN ('envoye', 'en_attente', 'echec', 'simule', 'desactive', 'indisponible')`),
]);

/** Micro-question après usage (« Cela vous a fait gagner du temps ? ») : une réponse par personne, par partie et par version. */
export const feedbackPulses = pgTable("feedback_pulses", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  module: text("module").notNull(),
  answer: text("answer").notNull(),
  comment: text("comment"),
  appVersion: text("app_version").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("feedback_pulses_once_uq").on(t.organizationId, t.userId, t.module, t.appVersion),
  index("feedback_pulses_org_idx").on(t.organizationId, t.module, t.createdAt),
  check("feedback_pulses_answer_ck", sql`${t.answer} IN ('oui', 'non')`),
]);

/** Programme « Testeurs ALTAIR » : personnes volontaires pour essayer les nouveautés avant tout le monde et donner leur avis. */
export const feedbackTesters = pgTable("feedback_testers", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.organizationId, t.userId] })]);

/** Commercial : demande d'un groupe, d'une privatisation, d'un séminaire ou d'un traiteur, suivie jusqu'au devis accepté. */
export const leads = pgTable("leads", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  title: text("title").notNull(),
  eventKind: text("event_kind").$type<(typeof EVENT_KIND_CODES)[number]>(),
  eventDate: date("event_date", { mode: "string" }),
  guests: integer("guests"),
  /** Budget annoncé par le client (TTC) : une indication, jamais un chiffre d'affaires. */
  budgetTtc: money("budget_ttc"),
  contactName: text("contact_name").notNull(),
  company: text("company"),
  email: text("email"),
  phone: text("phone"),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  source: text("source").$type<(typeof LEAD_SOURCE_CODES)[number]>(),
  stage: text("stage").notNull().default("nouveau"),
  lostReason: text("lost_reason"),
  nextActionOn: date("next_action_on", { mode: "string" }),
  nextAction: text("next_action"),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  notes: text("notes"),
  /** Menu prédéfini choisi par le client (formulaire en ligne) ou retenu par l'équipe. */
  setMenuId: uuid("set_menu_id").references((): AnyPgColumn => setMenus.id, { onDelete: "set null" }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("leads_org_stage_idx").on(t.organizationId, t.stage, t.nextActionOn),
  index("leads_est_idx").on(t.establishmentId, t.createdAt),
  check("leads_stage_ck", sql`${t.stage} IN ('nouveau', 'contacte', 'devis', 'negociation', 'gagne', 'perdu')`),
  check("leads_guests_ck", sql`${t.guests} IS NULL OR (${t.guests} > 0 AND ${t.guests} <= 5000)`),
  check("leads_budget_ck", sql`${t.budgetTtc} IS NULL OR ${t.budgetTtc} >= 0`),
  check("leads_source_ck", sql`${t.source} IS NULL OR ${t.source} IN (${sql.raw(sqlInList(LEAD_SOURCE_CODES))})`),
  check("leads_event_kind_ck", sql`${t.eventKind} IS NULL OR ${t.eventKind} IN (${sql.raw(sqlInList(EVENT_KIND_CODES))})`),
]);

/** Historique d'une demande : notes, appels, e-mails, visites, changements d'étape, devis. */
export const leadActivities = pgTable("lead_activities", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().$type<(typeof LEAD_ACTIVITY_KIND_CODES)[number]>(),
  text: text("text").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("lead_activities_lead_idx").on(t.leadId, t.createdAt),
  check("lead_activities_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(LEAD_ACTIVITY_KIND_CODES))})`),
]);

/* ───────── Investissements (simulations de rachat et de projets) ───────── */

/** Simulation : hypothèses saisies (montants HT ou TTC selon le projet, au choix de l'utilisateur) ; jamais comptable. */
export const investmentScenarios = pgTable("investment_scenarios", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** Établissement concerné (travaux, équipement) ; null pour un rachat ou une ouverture. */
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("etude"),
  price: money("price").notNull().default("0"),
  fees: money("fees").notNull().default("0"),
  works: money("works").notNull().default("0"),
  workingCapital: money("working_capital").notNull().default("0"),
  equity: money("equity").notNull().default("0"),
  loanRatePct: numeric("loan_rate_pct", { precision: 6, scale: 3 }).notNull().default("0"),
  loanYears: integer("loan_years").notNull().default(7),
  revenueHt: money("revenue_ht"),
  ebe: money("ebe"),
  adjustments: money("adjustments").notNull().default("0"),
  ownerPay: money("owner_pay").notNull().default("0"),
  maintenanceCapex: money("maintenance_capex").notNull().default("0"),
  notes: text("notes"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedBy: uuid("updated_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("investment_scenarios_org_idx").on(t.organizationId, t.updatedAt),
  check("investment_scenarios_kind_ck", sql`${t.kind} IN ('rachat_fonds', 'rachat_parts', 'travaux', 'equipement', 'ouverture', 'autre')`),
  check("investment_scenarios_status_ck", sql`${t.status} IN ('etude', 'retenu', 'abandonne', 'realise')`),
  check("investment_scenarios_years_ck", sql`${t.loanYears} BETWEEN 1 AND 30`),
  check("investment_scenarios_rate_ck", sql`${t.loanRatePct} >= 0 AND ${t.loanRatePct} <= 20`),
  check("investment_scenarios_amounts_ck", sql`${t.price} >= 0 AND ${t.fees} >= 0 AND ${t.works} >= 0 AND ${t.workingCapital} >= 0 AND ${t.equity} >= 0 AND ${t.ownerPay} >= 0 AND ${t.maintenanceCapex} >= 0`),
]);

/* ───────── Automatisations (SI une situation ALORS prévenir) ───────── */

export const automationRules = pgTable("automation_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** null = tous les établissements accessibles à chaque destinataire. */
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  trigger: text("trigger").notNull(),
  minSeverity: text("min_severity").notNull().default("warning"),
  /** Destinataires (membres de l'organisation) ; chacun ne reçoit que ce qu'il a le droit de voir. */
  recipientIds: jsonb("recipient_ids").$type<string[]>().notNull().default([]),
  byEmail: boolean("by_email").notNull().default(false),
  /** ALORS : notify (prévenir) ou préparer un brouillon (bon de commande, demande d'avoir, demande d'intervention). */
  action: text("action").notNull().default("notify"),
  /** Seuils de la règle (chaînes décimales, jamais de flottant ; minutes en entier). */
  params: jsonb("params").$type<{ thresholdPct?: string; minAmountEur?: string; minutes?: number }>().notNull().default({}),
  enabled: boolean("enabled").notNull().default(true),
  /**
   * Éditeur avancé (v0.167) : conditions supplémentaires (jours de la semaine ISO, plage horaire de Paris, mot dans le titre),
   * délai (la situation doit durer ce nombre de minutes avant d'être signalée) et validation (une personne valide chaque
   * situation avant qu'elle parte aux destinataires).
   */
  conditions: jsonb("conditions").$type<{ weekdays?: number[]; hourFrom?: string; hourTo?: string; keyword?: string }>().notNull().default({}),
  delayMinutes: integer("delay_minutes").notNull().default(0),
  approverId: uuid("approver_id").references(() => users.id, { onDelete: "set null" }),
  lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("automation_rules_org_idx").on(t.organizationId, t.enabled),
  check("automation_rules_severity_ck", sql`${t.minSeverity} IN ('warning', 'danger')`),
  check("automation_rules_action_ck", sql`${t.action} IN ('notify', 'draft_purchase_order', 'draft_credit_request', 'draft_maintenance_request')`),
  check("automation_rules_delay_ck", sql`${t.delayMinutes} >= 0 AND ${t.delayMinutes} <= 10080`),
]);

/**
 * Brouillons préparés par une automatisation (v0.88) : rien n'est créé dans les modules (commandes, avoirs, maintenance)
 * tant qu'une personne n'a pas validé ; la création se fait alors par le service existant, avec les droits de cette personne.
 */
export const automationDrafts = pgTable("automation_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  ruleId: uuid("rule_id").references(() => automationRules.id, { onDelete: "set null" }),
  /** Copie du nom de la règle (gardée si la règle est supprimée). */
  ruleName: text("rule_name").notNull(),
  /** purchase_order, credit_request, maintenance_request */
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  summary: text("summary"),
  /** Saisie préparée pour le service cible (montants en chaînes décimales, jamais de flottant). */
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  sourceHref: text("source_href"),
  /** Créateur de la règle : ses droits ont servi à préparer le brouillon. */
  preparedFor: uuid("prepared_for").notNull().references(() => users.id),
  /** pending, validated, discarded, expired */
  status: text("status").notNull().default("pending"),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  discardReason: text("discard_reason"),
  resultEntityType: text("result_entity_type"),
  resultEntityId: uuid("result_entity_id"),
  createdAt: createdAt(),
}, (t) => [
  index("automation_drafts_org_idx").on(t.organizationId, t.status, t.createdAt),
  index("automation_drafts_est_idx").on(t.organizationId, t.establishmentId, t.status),
  check("automation_drafts_kind_ck", sql`${t.kind} IN ('purchase_order', 'credit_request', 'maintenance_request')`),
  check("automation_drafts_status_ck", sql`${t.status} IN ('pending', 'validated', 'discarded', 'expired')`),
  check("automation_drafts_validated_ck", sql`${t.status} <> 'validated' OR (${t.decidedBy} IS NOT NULL AND ${t.resultEntityType} IS NOT NULL)`),
  check("automation_drafts_discarded_ck", sql`${t.status} <> 'discarded' OR ${t.discardReason} IS NOT NULL`),
]);

/** Occurrences déjà traitées par une règle qui prépare : la même occurrence ne donne jamais deux brouillons. */
export const automationOccurrences = pgTable("automation_occurrences", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  ruleId: uuid("rule_id").notNull().references(() => automationRules.id, { onDelete: "cascade" }),
  occurrenceKey: text("occurrence_key").notNull(),
  draftId: uuid("draft_id").references(() => automationDrafts.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("automation_occurrences_uq").on(t.ruleId, t.occurrenceKey), index("automation_occurrences_org_key_idx").on(t.organizationId, t.occurrenceKey)]);

/** Journal des déclenchements : une situation n'est signalée qu'une fois par jour, par règle et par personne. */
export const automationRuns = pgTable("automation_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  ruleId: uuid("rule_id").notNull().references(() => automationRules.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  day: date("day", { mode: "string" }).notNull(),
  itemKey: text("item_key").notNull(),
  title: text("title").notNull(),
  href: text("href"),
  emailed: boolean("emailed").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("automation_runs_once_uq").on(t.ruleId, t.userId, t.day, t.itemKey),
  index("automation_runs_org_idx").on(t.organizationId, t.createdAt),
]);

/** Arrêt d'urgence : tant qu'il est actif, aucune règle ne tourne. */
export const automationSettings = pgTable("automation_settings", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  paused: boolean("paused").notNull().default(false),
  pausedReason: text("paused_reason"),
  pausedBy: uuid("paused_by").references(() => users.id),
  pausedAt: timestamp("paused_at", { withTimezone: true }),
});

/* ───────── Réputation (avis clients) ───────── */

/** Avis client saisi, importé ou lu chez Google (v0.132) ; réponse publiée sur Google seulement par la publication automatique (ADR-141). */
export const reviews = pgTable("reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  source: text("source").notNull(),
  reviewedOn: date("reviewed_on", { mode: "string" }).notNull(),
  rating: integer("rating").notNull(),
  author: text("author"),
  text: text("text"),
  url: text("url"),
  fingerprint: text("fingerprint").notNull(),
  replyText: text("reply_text"),
  repliedAt: timestamp("replied_at", { withTimezone: true }),
  repliedBy: uuid("replied_by").references(() => users.id),
  internalNote: text("internal_note"),
  /** Transmission à un responsable (règle « transmettre », ou prise en charge manuelle) ; assignedBy null = règle automatique. */
  assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
  assignedAt: timestamp("assigned_at", { withTimezone: true }),
  assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
  /** Règle appliquée à l'enregistrement (copie : la règle peut changer ensuite). */
  ruleAction: text("rule_action"),
  /** Alerte immédiate envoyée (cloche, et e-mail si la boîte est active) : jamais deux fois. */
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  /** Avis lu par API (v0.132) : identifiant Google (`reviewId`), nom de ressource (pour `updateReply`), dernière modification chez Google. */
  externalId: text("external_id"),
  externalName: text("external_name"),
  externalUpdatedAt: timestamp("external_updated_at", { withTimezone: true }),
  /** Origine de la réponse : saisie dans ALTAIR, lue chez Google, ou publiée automatiquement par ALTAIR. */
  replyOrigin: text("reply_origin"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("reviews_fingerprint_uq").on(t.establishmentId, t.fingerprint),
  uniqueIndex("reviews_external_uq").on(t.establishmentId, t.source, t.externalId).where(sql`${t.externalId} IS NOT NULL`),
  check("reviews_reply_origin_ck", sql`${t.replyOrigin} IS NULL OR ${t.replyOrigin} IN ('manuel', 'google', 'auto')`),
  index("reviews_est_day_idx").on(t.establishmentId, t.reviewedOn),
  index("reviews_assigned_idx").on(t.organizationId, t.assignedTo).where(sql`${t.assignedTo} IS NOT NULL`),
  check("reviews_rating_ck", sql`${t.rating} BETWEEN 1 AND 5`),
  check("reviews_source_ck", sql`${t.source} IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo', 'direct', 'autre')`),
  check("reviews_rule_action_ck", sql`${t.ruleAction} IS NULL OR ${t.ruleAction} IN ('remercier', 'remercier_inviter', 'demander_retour', 'transmettre', 'alerte')`),
]);

/**
 * Règles de réponse aux avis (v0.90, ADR-100) : action par note (1 à 5 ★), ton, langue, mots interdits, alerte par e-mail,
 * responsable désigné. establishment_id NULL = réglage de l'organisation ; un champ NULL = hériter (établissement → organisation → défaut).
 */
export const reputationPolicies = pgTable("reputation_policies", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  /** { "1": { action, template? }, … "5": {…} } ; niveau absent = hériter. */
  levels: jsonb("levels").$type<Partial<Record<"1" | "2" | "3" | "4" | "5", { action: string; template?: string | null; keywords?: string[] }>>>().notNull().default({}),
  tone: text("tone"),
  language: text("language"),
  /** null = hériter ; [] = aucun mot interdit. */
  forbiddenWords: jsonb("forbidden_words").$type<string[]>(),
  /** null = hériter (défaut : oui) ; e-mail seulement pour l'alerte 1 ★, si la boîte d'envoi est active et l'organisation réelle. */
  emailAlerts: boolean("email_alerts"),
  /** Responsable désigné pour la règle « transmettre ». */
  escalateTo: uuid("escalate_to").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("reputation_policies_org_uq").on(t.organizationId).where(sql`${t.establishmentId} IS NULL`),
  uniqueIndex("reputation_policies_est_uq").on(t.establishmentId).where(sql`${t.establishmentId} IS NOT NULL`),
  check("reputation_policies_tone_ck", sql`${t.tone} IS NULL OR ${t.tone} IN ('formel', 'chaleureux', 'sobre')`),
  check("reputation_policies_lang_ck", sql`${t.language} IS NULL OR ${t.language} IN ('fr', 'en')`),
]);

/** Lien « laisser un avis » de l'établissement (QR code à poser en salle) et signature des réponses. */
export const reputationSettings = pgTable("reputation_settings", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  reviewUrl: text("review_url"),
  signature: text("signature"),
  /** Carte d'avis à imprimer (v0.292) : format, couleurs, textes, infos du verso (`src/lib/reputation/review-card.ts`). */
  reviewCard: jsonb("review_card"),
  /** Logo de la carte d'avis (PNG, JPEG ou WebP, 2 Mo au plus) ; sans lui, le logo de la charte Studio s'il existe. */
  cardLogoMime: text("card_logo_mime"),
  cardLogo: bytea("card_logo"),
  /** QR code d'avis (v0.383) : « equilibre » = la plateforme qui manque le plus d'avis, « google » = toujours Google. */
  qrMode: text("qr_mode").notNull().default("equilibre"),
  /** Adresse publique /avis/<jeton> du QR « équilibré » ; créée dès qu'une 2e plateforme a son lien d'avis. */
  qrToken: text("qr_token"),
  /**
   * Rapport marketing du mois par e-mail (v0.635, audit MKX-14) : la personne qui l'a demandé (null = pas d'envoi), établi
   * avec ses droits, envoyé le 1er du mois à 8 h ; `monthlyReportLast` = dernier mois envoyé (« AAAA-MM »), jamais deux fois.
   */
  monthlyReportBy: uuid("monthly_report_by").references(() => users.id, { onDelete: "set null" }),
  monthlyReportLast: text("monthly_report_last"),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("reputation_settings_qr_token_uq").on(t.qrToken),
  index("reputation_settings_monthly_report_by_idx").on(t.monthlyReportBy),
  check("reputation_settings_qr_mode_ck", sql`${t.qrMode} IN ('equilibre', 'google')`),
]);

/** « Mes notes partout » (v0.383) : page et lien « laisser un avis » de l'établissement sur chaque plateforme. */
export const reviewPlatforms = pgTable("review_platforms", {
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  pageUrl: text("page_url"),
  reviewUrl: text("review_url"),
  /** Plateforme proposée par le QR code « équilibré ». */
  inQr: boolean("in_qr").notNull().default(true),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.establishmentId, t.platform] }),
  index("review_platforms_org_idx").on(t.organizationId),
  check("review_platforms_platform_ck", sql`${t.platform} IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo')`),
]);

/** Relevé de note par plateforme et par jour : recopié (« saisie ») ou lu chez Google (« google »). Un relevé par jour. */
export const reviewPlatformRatings = pgTable("review_platform_ratings", {
  id: uuid("id").primaryKey().defaultRandom(),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  recordedOn: date("recorded_on", { mode: "string" }).notNull(),
  rating: numeric("rating", { precision: 2, scale: 1 }).notNull(),
  reviewCount: integer("review_count"),
  origin: text("origin").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("review_platform_ratings_day_uq").on(t.establishmentId, t.platform, t.recordedOn),
  index("review_platform_ratings_org_idx").on(t.organizationId),
  check("review_platform_ratings_platform_ck", sql`${t.platform} IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo')`),
  check("review_platform_ratings_rating_ck", sql`${t.rating} BETWEEN 1 AND 5`),
  check("review_platform_ratings_count_ck", sql`${t.reviewCount} IS NULL OR ${t.reviewCount} >= 0`),
  check("review_platform_ratings_origin_ck", sql`${t.origin} IN ('saisie', 'google')`),
]);

/** Scans du QR code « équilibré » par jour et plateforme de destination. */
export const reviewQrScans = pgTable("review_qr_scans", {
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  day: date("day", { mode: "string" }).notNull(),
  platform: text("platform").notNull(),
  scans: integer("scans").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.establishmentId, t.day, t.platform] }),
  index("review_qr_scans_org_idx").on(t.organizationId),
]);

/**
 * Bouton « Réserver » par emplacement (Instagram, Google, site) : canal choisi et liens des pages du restaurant chez les plateformes.
 * Le lien collé sur Instagram ou Google est toujours celui d'ALTAIR (/reserver/<jeton>/bouton/<emplacement>) ; changer de canal ne demande rien d'autre.
 */
export const bookingChannels = pgTable("booking_channels", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  instagramTarget: text("instagram_target").notNull().default("altair"),
  googleTarget: text("google_target").notNull().default("altair"),
  siteTarget: text("site_target").notNull().default("altair"),
  theforkUrl: text("thefork_url"),
  opentableUrl: text("opentable_url"),
  zenchefUrl: text("zenchef_url"),
  /** Lien « Réserver une table » posé par ALTAIR sur la fiche Google (Place Actions, v0.447) : nom de la ressource Google et date. */
  googleLinkName: text("google_link_name"),
  googleLinkAt: timestamp("google_link_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("booking_channels_targets_ck", sql`${t.instagramTarget} IN ('altair', 'thefork', 'opentable', 'zenchef') AND ${t.googleTarget} IN ('altair', 'thefork', 'opentable', 'zenchef') AND ${t.siteTarget} IN ('altair', 'thefork', 'opentable', 'zenchef')`),
  check("booking_channels_urls_ck", sql`(${t.theforkUrl} IS NULL OR ${t.theforkUrl} LIKE 'https://%') AND (${t.opentableUrl} IS NULL OR ${t.opentableUrl} LIKE 'https://%') AND (${t.zenchefUrl} IS NULL OR ${t.zenchefUrl} LIKE 'https://%')`),
]);

/** Clics sur le bouton « Réserver » par jour, emplacement et canal servi (aucune donnée personnelle). */
export const bookingButtonClicks = pgTable("booking_button_clicks", {
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  day: date("day", { mode: "string" }).notNull(),
  placement: text("placement").notNull(),
  target: text("target").notNull(),
  clicks: integer("clicks").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.establishmentId, t.day, t.placement, t.target] }),
  check("booking_button_clicks_placement_ck", sql`${t.placement} IN ('instagram', 'google', 'site', 'facebook', 'actualites', 'newsletter')`),
  check("booking_button_clicks_target_ck", sql`${t.target} IN ('altair', 'thefork', 'opentable', 'zenchef')`),
]);

/** Réglage d'un niveau de publication automatique : activé, délai avant publication (heures). */
/** Délai en minutes depuis la v0.303 (avant : `delayHours`, relu et converti par `levelsOf`). */
export type AutopublishLevel = { enabled: boolean; delayMinutes: number };
export type AutopublishLevels = Record<"1" | "2" | "3" | "4" | "5", AutopublishLevel>;

/**
 * Publication automatique des réponses aux avis Google (v0.132, ADR-141) : par établissement et par note, désactivée par défaut
 * (sans ligne : rien n'est publié). Activation confirmée par un texte saisi ; `paused_reason` = mise en pause automatique.
 */
export const reviewAutopublish = pgTable("review_autopublish", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  levels: jsonb("levels").$type<AutopublishLevels>().notNull(),
  enabledBy: uuid("enabled_by").references(() => users.id, { onDelete: "set null" }),
  enabledAt: timestamp("enabled_at", { withTimezone: true }),
  confirmation: text("confirmation"),
  pausedReason: text("paused_reason"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Publication d'une réponse sur Google (une ligne par avis au plus : jamais deux publications). */
export const reviewPublications = pgTable("review_publications", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  /** Note (1 à 5) pour laquelle la réponse a été rédigée : si l'avis change de note, la réponse n'est jamais publiée telle quelle. */
  rating: integer("rating").notNull(),
  text: text("text").notNull(),
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  lastError: text("last_error"),
  blockedWords: jsonb("blocked_words").$type<string[]>(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  googleReplyState: text("google_reply_state"),
  /**
   * v0.329 : réponse demandée par « Répondre à tous les anciens avis » (personne qui a appuyé). Publiée avec ses droits,
   * même si la publication automatique de cette note est désactivée ; null = publication automatique des nouveaux avis.
   */
  requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("review_publications_review_uq").on(t.reviewId),
  index("review_publications_due_idx").on(t.status, t.nextAttemptAt),
  check("review_publications_status_ck", sql`${t.status} IN ('scheduled', 'publishing', 'published', 'failed', 'blocked', 'cancelled', 'skipped')`),
]);

/**
 * Lectures des réservations des plateformes (TheFork, OpenTable, Réserver avec Google) : compteurs seulement, aucune donnée client.
 * origin : api (connecteur), fichier (secours CSV pivot), demo (transport simulé des tests et de la démonstration).
 */
export const partnerBookingImports = pgTable("partner_booking_imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  partner: text("partner").notNull(),
  origin: text("origin").notNull(),
  created: integer("created").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  cancelled: integer("cancelled").notNull().default(0),
  unchanged: integer("unchanged").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  /** Lignes non reprises et pourquoi (référence et motif, jamais le nom du client). */
  notes: jsonb("notes").notNull().default([]),
  error: text("error"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  index("partner_booking_imports_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
  check("partner_booking_imports_partner_ck", sql`${t.partner} IN ('thefork', 'opentable', 'google')`),
  check("partner_booking_imports_origin_ck", sql`${t.origin} IN ('api', 'fichier', 'demo')`),
]);

/** Réglages des réservations par établissement : rappel par e-mail la veille (désactivé par défaut). */
export const reservationSettings = pgTable("reservation_settings", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  reminderEmail: boolean("reminder_email").notNull().default(false),
  /** Heure de Paris à partir de laquelle les rappels du lendemain partent. */
  reminderHour: integer("reminder_hour").notNull().default(10),
  /** Réservation en ligne (page publique /reserver/<jeton>) : désactivée par défaut. */
  onlineEnabled: boolean("online_enabled").notNull().default(false),
  /** Jeton de la page publique (aléatoire, renouvelable pour couper un ancien lien). */
  onlineToken: text("online_token"),
  /** Compte qui a ouvert la réservation en ligne : auteur technique des réservations reçues par la page. */
  onlineBy: uuid("online_by").references(() => users.id),
  onlineMaxCovers: integer("online_max_covers").notNull().default(8),
  /** Liste d'attente (v0.162) : une place libérée par une annulation est proposée par e-mail à la première personne qui convient. */
  waitlistAutoOffer: boolean("waitlist_auto_offer").notNull().default(true),
  /** true : confirmée tout de suite (si une place et une table sont libres) ; false : « à confirmer » par l'équipe. */
  onlineAutoConfirm: boolean("online_auto_confirm").notNull().default(false),
  /** Délai minimal avant l'arrivée, en minutes. */
  onlineLeadMinutes: integer("online_lead_minutes").notNull().default(120),
  /** Jusqu'à combien de jours à l'avance. */
  onlineDays: integer("online_days").notNull().default(60),
  onlineMessage: text("online_message"),
  /** Formulaire public de demande de groupe ou de privatisation (vers le module Commercial). */
  onlineGroups: boolean("online_groups").notNull().default(false),
  /** Annulation par le client depuis le lien de ses e-mails (v0.171), jusqu'à `selfCancelMinutes` avant l'heure. */
  selfCancelEnabled: boolean("self_cancel_enabled").notNull().default(true),
  selfCancelMinutes: integer("self_cancel_minutes").notNull().default(120),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check("reservation_settings_hour_ck", sql`${t.reminderHour} BETWEEN 7 AND 21`),
  uniqueIndex("reservation_settings_online_token_uq").on(t.onlineToken),
  check("reservation_settings_online_ck", sql`${t.onlineMaxCovers} BETWEEN 1 AND 50 AND ${t.onlineLeadMinutes} BETWEEN 0 AND 2880 AND ${t.onlineDays} BETWEEN 1 AND 365`),
  check("reservation_settings_self_cancel_ck", sql`${t.selfCancelMinutes} BETWEEN 0 AND 10080`)]);

/**
 * Budget mensuel par établissement : objectifs saisis par la direction (jamais un chiffre réalisé).
 * Montants HT ; ratios en % du CA HT. Une colonne vide = pas d'objectif sur cet indicateur.
 */
export const monthlyBudgets = pgTable("monthly_budgets", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** Premier jour du mois. */
  month: date("month", { mode: "string" }).notNull(),
  revenueHt: money("revenue_ht"),
  covers: integer("covers"),
  chargesHt: money("charges_ht"),
  foodCostPct: numeric("food_cost_pct", { precision: 5, scale: 2 }),
  beverageCostPct: numeric("beverage_cost_pct", { precision: 5, scale: 2 }),
  laborCostPct: numeric("labor_cost_pct", { precision: 5, scale: 2 }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("monthly_budgets_est_month_uq").on(t.establishmentId, t.month),
  index("monthly_budgets_org_idx").on(t.organizationId, t.month),
  check("monthly_budgets_month_ck", sql`extract(day from ${t.month}) = 1`),
  check("monthly_budgets_values_ck", sql`(${t.revenueHt} IS NULL OR ${t.revenueHt} >= 0) AND (${t.chargesHt} IS NULL OR ${t.chargesHt} >= 0) AND (${t.covers} IS NULL OR ${t.covers} >= 0)
    AND (${t.foodCostPct} IS NULL OR ${t.foodCostPct} BETWEEN 0 AND 100) AND (${t.beverageCostPct} IS NULL OR ${t.beverageCostPct} BETWEEN 0 AND 100) AND (${t.laborCostPct} IS NULL OR ${t.laborCostPct} BETWEEN 0 AND 100)`),
]);

/**
 * Pointage par QR code (v0.63.0) : la borne affiche un code qui change toutes les 30 secondes ; le salarié le scanne
 * avec son téléphone, connecté à son espace. `secret` sert seulement à signer ces codes (jamais affiché).
 */
export const clockQrSettings = pgTable("clock_qr_settings", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  secret: text("secret").notNull(),
  /** Pointage depuis le téléphone du salarié, sans passer par la borne (v0.101). */
  phoneEnabled: boolean("phone_enabled").notNull().default(false),
  /** Zone de pointage facultative : centre (degrés décimaux) et rayon en mètres. Sans centre, pas de contrôle de position. */
  geoLat: numeric("geo_lat", { precision: 9, scale: 6 }),
  geoLng: numeric("geo_lng", { precision: 9, scale: 6 }),
  geoRadiusM: integer("geo_radius_m"),
  /** Report automatique des heures pointées dans le planning chaque matin, avec les droits de `autoApplyBy`. */
  autoApply: boolean("auto_apply").notNull().default(false),
  autoApplyBy: uuid("auto_apply_by").references(() => users.id, { onDelete: "set null" }),
  autoAppliedDay: date("auto_applied_day"),
  /** Le salarié peut choisir lui-même son code à 4 chiffres depuis son profil (v0.160) ; sinon seul le responsable le fixe. */
  pinByEmployee: boolean("pin_by_employee").notNull().default(false),
  /**
   * Photo à la borne (v0.412, audit RH-002 / CNIL) : « jamais », « hasard » (environ 1 pointage sur 5, par défaut) ou
   * « toujours ». La CNIL juge excessive une photo systématique ; la signature reste demandée à chaque pointage.
   */
  photoMode: text("photo_mode").notNull().default("hasard").$type<(typeof CLOCK_PHOTO_MODE_CODES)[number]>(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("clock_qr_settings_photo_mode_ck", sql`${t.photoMode} IN (${sql.raw(sqlInList(CLOCK_PHOTO_MODE_CODES))})`),
]);

/* ── Inscription publique des restaurants ───────────────────────────────── */

/**
 * Trames de contrats de l'avocat (v0.271) : un Word par poste de la liste HCR, zones à compléter en rouge.
 * Table de la plateforme (pas d'organisation) : déposées dans l'administration ALTAIR, utilisées par tous les
 * restaurants pour générer les CDI ; une trame déposée remplace la trame intégrée du poste (dossier `trames/cdi`).
 */
export const platformContractTrames = pgTable("platform_contract_trames", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Poste de la liste ALTAIR (HCR_POSITIONS). */
  position: text("position").notNull(),
  /** Poste tel qu'écrit dans la trame (peut différer : « Chef hôtesse »). */
  trameTitle: text("trame_title").notNull(),
  classification: text("classification"),
  fileName: text("file_name").notNull(),
  docx: bytea("docx").notNull(),
  uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("platform_contract_trames_position_uq").on(t.position)]);

/**
 * Réglages de la plateforme (une seule ligne, id = 1), communs à toutes les organisations.
 * Sans ligne : inscriptions ouvertes, aucune boîte d'envoi de la plateforme choisie (repli sur ALTAIR_PLATFORM_MAIL_ORG).
 */
export const platformSettings = pgTable("platform_settings", {
  id: integer("id").primaryKey().default(1),
  /** Inscription publique de nouveaux restaurants ouverte (/inscription). */
  signupOpen: boolean("signup_open").notNull().default(true),
  /** Organisation dont la boîte Gmail connectée envoie les e-mails de la plateforme (confirmation d'inscription). */
  mailOrganizationId: uuid("mail_organization_id").references(() => organizations.id, { onDelete: "set null" }),
  /** Clés VAPID des notifications push (créées par ALTAIR au premier besoin ; clé privée chiffrée AES-256-GCM). */
  vapidPublicKey: text("vapid_public_key"),
  vapidPrivateEnc: text("vapid_private_enc"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
}, (t) => [check("platform_settings_single_ck", sql`${t.id} = 1`)]);

/* ──────────────── Studio de visuels (v0.79.0) ──────────────── */

/**
 * Charte graphique d'un établissement pour le Studio : couleurs, police, nom affiché, compte Instagram, contact, logo.
 * Les visuels sont dessinés dans le navigateur à partir de ces réglages (aucun service payant, rien n'est publié).
 */
export const studioBrands = pgTable("studio_brands", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  displayName: text("display_name"),
  handle: text("handle"),
  contact: text("contact"),
  background: text("background").notNull().default("#1f2a24"),
  primary: text("primary").notNull().default("#d9a441"),
  text: text("text").notNull().default("#fbf7ee"),
  font: text("font").notNull().default("classique"),
  /** Polices d'affiche de la charte (v0.405) : textes et titre, choisies parmi les polices gratuites d'Affichage. */
  posterFont: text("poster_font"),
  posterFontTitre: text("poster_font_titre"),
  logoMime: text("logo_mime"),
  logo: bytea("logo"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("studio_brands_org_idx").on(t.organizationId),
  check("studio_brands_colors_ck", sql`${t.background} ~ '^#[0-9a-f]{6}$' AND ${t.primary} ~ '^#[0-9a-f]{6}$' AND ${t.text} ~ '^#[0-9a-f]{6}$'`),
  check("studio_brands_font_ck", sql`${t.font} IN ('classique', 'moderne', 'elegant')`),
  check("studio_brands_logo_ck", sql`(${t.logo} IS NULL) = (${t.logoMime} IS NULL) AND (${t.logoMime} IS NULL OR ${t.logoMime} IN ('image/jpeg', 'image/png', 'image/webp'))`),
]);

/**
 * Visuel enregistré : modèle (menu du jour, plat, événement, avis), format (carré, portrait, story, Facebook),
 * contenu saisi et photo éventuelle. `caption` est la légende proposée pour la publication : elle servira de brouillon
 * pour le module Réseaux sociaux.
 */
export const studioVisuals = pgTable("studio_visuals", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  template: text("template").notNull(),
  format: text("format").notNull(),
  title: text("title").notNull(),
  content: jsonb("content").$type<Record<string, unknown>>().notNull(),
  caption: text("caption"),
  photoMime: text("photo_mime"),
  photo: bytea("photo"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("studio_visuals_est_idx").on(t.organizationId, t.establishmentId, t.updatedAt),
  check("studio_visuals_template_ck", sql`${t.template} IN ('menu_du_jour', 'plat', 'evenement', 'avis')`),
  check("studio_visuals_format_ck", sql`${t.format} IN ('carre', 'portrait', 'story', 'facebook')`),
  check("studio_visuals_photo_ck", sql`(${t.photo} IS NULL) = (${t.photoMime} IS NULL) AND (${t.photoMime} IS NULL OR ${t.photoMime} IN ('image/jpeg', 'image/png', 'image/webp'))`),
]);

/**
 * Photothèque ALTAIR des produits (v0.366, demande du porteur) : photos déposées une fois par l'administration ALTAIR
 * (ZIP, une image par produit nommée par produit, rangée par catégorie) et montrées automatiquement sur les produits de
 * même nom de TOUS les comptes, sans rien copier chez eux. La photo mise par un restaurant passe toujours avant.
 * Table de la plateforme : pas d'organization_id. Jamais d'image dans le dépôt.
 */
export const productPhotoLibrary = pgTable("product_photo_library", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Nom lisible tiré du fichier (« carotte jaune ») et clé de rapprochement (mots triés, sans accents ni pluriels). */
  name: text("name").notNull(),
  nameKey: text("name_key").notNull(),
  /** Dossier de catégorie du ZIP (« fruits-et-legumes »), vide si aucun. */
  folder: text("folder").notNull().default(""),
  mime: text("mime").notNull(),
  data: bytea("data").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  /** Autres noms du même produit (v0.440 : « patate » pour « pomme de terre »), rapprochés comme le nom. */
  aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("product_photo_library_key_uq").on(t.nameKey),
  uniqueIndex("product_photo_library_sha_uq").on(t.sha256),
]);

/**
 * Catégories de la photothèque ALTAIR (v0.440) : nom affiché d'un dossier, et catégories encore vides créées par
 * l'administration. Le dossier d'une photo (`product_photo_library.folder`) en est la clé. Table de la plateforme, sans
 * organization_id.
 */
export const productPhotoFolders = pgTable("product_photo_folders", {
  folder: text("folder").primaryKey(),
  label: text("label").notNull(),
  createdAt: createdAt(),
});

/**
 * Mes fichiers (Marketing, v0.523) : menus, affiches et visuels d'événement finis (faits ailleurs, par exemple sur Canva),
 * rangés pour être retrouvés et réimprimés. Rien n'est modifiable : on dépose, on ouvre, on télécharge. Remplace Ma carte,
 * Affichage et le Calendrier marketing (retirés à la demande du porteur, 16/12/2026). `kind` : menu, affiche, evenement, autre.
 * `archived_at` : fichier supprimé par l'utilisateur (gardé en base, plus montré).
 */
export const marketingFiles = pgTable("marketing_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  data: bytea("data").notNull(),
  /** Miniature WebP (480 px de large au plus) des images, pour la liste (audit Marketing MK-12, v0.583) ; null pour un PDF. */
  thumb: bytea("thumb"),
  /** Date du menu, de l'affiche ou de l'événement (facultative), pour ranger et retrouver. */
  fileDate: date("file_date", { mode: "string" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("marketing_files_est_idx").on(t.establishmentId, t.createdAt),
  index("marketing_files_org_idx").on(t.organizationId),
  index("marketing_files_created_by_idx").on(t.createdBy),
  index("marketing_files_updated_by_idx").on(t.updatedBy),
  check("marketing_files_kind_ck", sql`${t.kind} IN ('menu', 'affiche', 'evenement', 'autre')`),
  check("marketing_files_mime_ck", sql`${t.mime} IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')`),
]);


/**
 * Paramètres de masse salariale chargée estimée (v0.82, FIN-PAYROLL-002 et 004), versionnés par établissement :
 * le tableau de bord et les rapports recalculent N-1 et N-2, une valeur unique appliquerait le taux d'aujourd'hui à l'an dernier.
 * Aucun coefficient par défaut : sans version en vigueur, la masse salariale chargée est « Donnée manquante ».
 */
export const payrollParameters = pgTable("payroll_parameters", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** En vigueur à partir de cette date (incluse), jusqu'à la version suivante. */
  effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
  /** Coefficient de charges patronales en % du brut, saisi par le restaurant (à valider par l'expert-comptable). Null = non renseigné. */
  employerChargePct: numeric("employer_charge_pct", { precision: 5, scale: 2 }),
  /** Seuil d'alerte : masse salariale chargée estimée ÷ CA HT × 100. Null = objectif labor cost du budget du mois, sinon pas d'alerte. */
  laborAlertPct: numeric("labor_alert_pct", { precision: 5, scale: 2 }),
  /** Origine du taux (ex. « taux transmis par le cabinet le 12/11/2026 »). */
  sourceNote: text("source_note"),
  /** Productivité minimale visée (CA HT par heure planifiée, v0.134) : heures max du jour = ventes budgétées ÷ ce seuil. Null = non renseignée. */
  minProductivityHt: numeric("min_productivity_ht", { precision: 19, scale: 2 }),
  /** Valeur d'un repas pris sur place (avantage en nature, v0.135), à valider par l'expert-comptable. Null = repas non valorisés. */
  mealValue: numeric("meal_value", { precision: 19, scale: 4 }),
  /** Objectif du planning (v0.361) : heures planifiées maximum sur la semaine, tous salariés. Null = pas d'objectif. */
  maxWeeklyHours: numeric("max_weekly_hours", { precision: 7, scale: 2 }),
  /** Objectif du planning (v0.375) : coût estimé maximum des shifts sur la semaine, en euros. Null = pas d'objectif. */
  maxWeeklyCost: numeric("max_weekly_cost", { precision: 19, scale: 2 }),
  /** Objectifs du mois (v0.375) : heures et coût estimé maximum des shifts sur le mois civil. Null = pas d'objectif. */
  maxMonthlyHours: numeric("max_monthly_hours", { precision: 8, scale: 2 }),
  maxMonthlyCost: numeric("max_monthly_cost", { precision: 19, scale: 2 }),
  /** Période suivie dans le panneau du planning (v0.375) : « semaine » ou « mois ». Null = semaine. */
  objectivePeriod: text("objective_period"),
  /** CA HT visé (v0.408) par semaine et par mois : avec la masse salariale max en %, remplit coût max, heures max et productivité. Null = non fixé. */
  targetWeeklySalesHt: numeric("target_weekly_sales_ht", { precision: 19, scale: 2 }),
  targetMonthlySalesHt: numeric("target_monthly_sales_ht", { precision: 19, scale: 2 }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("payroll_parameters_est_from_uq").on(t.establishmentId, t.effectiveFrom),
  index("payroll_parameters_org_idx").on(t.organizationId),
  check("payroll_parameters_pct_ck", sql`(${t.employerChargePct} IS NULL OR ${t.employerChargePct} BETWEEN 0 AND 100) AND (${t.laborAlertPct} IS NULL OR ${t.laborAlertPct} BETWEEN 0 AND 100)`),
  check("payroll_parameters_prod_ck", sql`${t.minProductivityHt} IS NULL OR ${t.minProductivityHt} > 0`),
  check("payroll_parameters_meal_ck", sql`${t.mealValue} IS NULL OR ${t.mealValue} >= 0`),
  check("payroll_parameters_max_hours_ck", sql`${t.maxWeeklyHours} IS NULL OR ${t.maxWeeklyHours} > 0`),
  check("payroll_parameters_max_cost_ck", sql`${t.maxWeeklyCost} IS NULL OR ${t.maxWeeklyCost} > 0`),
  check("payroll_parameters_month_ck", sql`(${t.maxMonthlyHours} IS NULL OR ${t.maxMonthlyHours} > 0) AND (${t.maxMonthlyCost} IS NULL OR ${t.maxMonthlyCost} > 0)`),
  check("payroll_parameters_target_ck", sql`(${t.targetWeeklySalesHt} IS NULL OR ${t.targetWeeklySalesHt} > 0) AND (${t.targetMonthlySalesHt} IS NULL OR ${t.targetMonthlySalesHt} > 0)`),
  check("payroll_parameters_period_ck", sql`${t.objectivePeriod} IS NULL OR ${t.objectivePeriod} IN ('semaine', 'mois')`),
]);

/**
 * Primes (v0.135, FIN-PAYROLL-014) : montant brut versé à un salarié à une date (prime de fin d'année, d'objectif,
 * exceptionnelle…). Saisie de secours tant que la paie n'est pas importée (K-108) ; s'ajoute à la masse salariale estimée.
 */
export const payrollBonuses = pgTable("payroll_bonuses", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  date: date("date", { mode: "string" }).notNull(),
  label: text("label").notNull(),
  amountGross: money("amount_gross").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("payroll_bonuses_est_date_idx").on(t.establishmentId, t.date),
  index("payroll_bonuses_org_idx").on(t.organizationId),
  check("payroll_bonuses_amount_ck", sql`${t.amountGross} > 0`),
]);

/**
 * Acomptes et saisies sur salaire (v0.267), repris dans l'export du mois pour la ou le comptable.
 * Acompte : un mois, demandé par le salarié (app « Mon planning ») ou saisi par le responsable, puis accepté ou refusé.
 * Saisie sur salaire : montant mensuel retenu sur une période (créancier, référence), saisie par le responsable.
 */
export const payrollDeductions = pgTable("payroll_deductions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  /** Premier mois concerné (AAAA-MM). */
  monthFrom: text("month_from").notNull(),
  /** Dernier mois (saisie) ; égal à `monthFrom` pour un acompte, null = jusqu'à nouvel ordre. */
  monthTo: text("month_to"),
  amount: money("amount").notNull(),
  /** Acompte : demande → accepté ou refusé. Saisie : accepté dès la création. */
  status: text("status").notNull().default("demande"),
  creditor: text("creditor"),
  note: text("note"),
  /** Demande faite par le salarié lui-même depuis son app. */
  requestedByEmployee: boolean("requested_by_employee").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  /** Motif de la réponse (ex. « plafond »), montré au salarié (v0.295). */
  decisionNote: text("decision_note"),
  /** Acompte versé au salarié (date du virement ou de la remise), v0.295. */
  paidOn: date("paid_on"),
  paidBy: uuid("paid_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  index("payroll_deductions_org_idx").on(t.organizationId),
  index("payroll_deductions_est_idx").on(t.establishmentId, t.monthFrom),
  index("payroll_deductions_emp_idx").on(t.employeeId),
  check("payroll_deductions_kind_ck", sql`${t.kind} IN ('acompte', 'saisie')`),
  check("payroll_deductions_status_ck", sql`${t.status} IN ('demande', 'accepte', 'refuse')`),
  check("payroll_deductions_amount_ck", sql`${t.amount} > 0`),
  check("payroll_deductions_month_ck", sql`${t.monthFrom} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND (${t.monthTo} IS NULL OR (${t.monthTo} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND ${t.monthTo} >= ${t.monthFrom}))`),
]);

/**
 * Fin de mois envoyée à la comptable (v0.390) : photo des variables de paie d'un établissement pour un mois, à la date
 * de l'envoi. Chaque nouvel envoi du même mois crée une version de plus (jamais modifiée ni supprimée) ; les corrections
 * faites ensuite dans le planning se lisent par comparaison avec la dernière version. Rien n'est verrouillé.
 */
export const payrollMonthClosings = pgTable("payroll_month_closings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** AAAA-MM */
  month: text("month").notNull(),
  version: integer("version").notNull(),
  /** Lignes de variables (`VariableRow[]` de src/lib/team/month-close.ts), montants compris. */
  snapshot: jsonb("snapshot").$type<{ employeeId: string; name: string; team: string; values: Record<string, string> }[]>().notNull(),
  /** Points du contrôle avant envoi encore ouverts au moment de l'envoi (titres). */
  openChecks: jsonb("open_checks").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  note: text("note"),
  sentBy: uuid("sent_by").notNull().references(() => users.id),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("payroll_month_closings_uq").on(t.establishmentId, t.month, t.version),
  index("payroll_month_closings_org_idx").on(t.organizationId, t.establishmentId, t.month),
  check("payroll_month_closings_month_ck", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check("payroll_month_closings_version_ck", sql`${t.version} >= 1`),
]);

/**
 * Bande d'heures : corrections et reports d'une année sur la suivante (v0.295, sous-menu RH). Une correction ajoute ou
 * retire des minutes au compteur à sa date ; un report retire le solde de l'année `year` au 31/12 et le fait repartir au
 * 1er janvier suivant. Motif obligatoire, journal d'audit.
 */
export const hourBankAdjustments = pgTable("hour_bank_adjustments", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  /** Année du compteur concerné (report : année quittée). */
  year: integer("year").notNull(),
  /** Date d'effet d'une correction (dans `year`) ; 31/12 pour un report. */
  effectiveDate: date("effective_date").notNull(),
  /** Minutes signées : + ajoute au compteur, − en retire. Report : solde emporté sur l'année suivante. */
  minutes: integer("minutes").notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  index("hour_bank_adjustments_emp_idx").on(t.employeeId, t.year),
  index("hour_bank_adjustments_est_idx").on(t.establishmentId),
  index("hour_bank_adjustments_org_idx").on(t.organizationId),
  check("hour_bank_adjustments_kind_ck", sql`${t.kind} IN ('correction', 'report')`),
  check("hour_bank_adjustments_minutes_ck", sql`${t.minutes} <> 0 AND abs(${t.minutes}) <= 60000`),
  uniqueIndex("hour_bank_adjustments_report_uq").on(t.employeeId, t.year).where(sql`${t.kind} = 'report'`),
]);

/** Signature du planning de la semaine par le salarié (v0.267) : une par salarié et par semaine publiée. */
export const planningSignatures = pgTable("planning_signatures", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  /** v0.272 : période signée, une semaine (lundi → dimanche) ou un mois (1er → dernier jour). */
  period: text("period").notNull().default("semaine"),
  /** Début de la période (lundi de la semaine ou 1er du mois). Nom de colonne d'origine gardé. */
  weekStart: date("week_start", { mode: "string" }).notNull(),
  periodEnd: date("period_end", { mode: "string" }),
  /** Empreinte des shifts et absences signés : une modification après signature demande de signer à nouveau. */
  contentHash: text("content_hash").notNull(),
  signaturePng: bytea("signature_png").notNull(),
  signedAt: timestamp("signed_at", { withTimezone: true }).notNull().defaultNow(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  /** Journal de preuve (v0.272) : adresse IP et appareil du clic « Je signe ». */
  ip: text("ip"),
  userAgent: text("user_agent"),
}, (t) => [
  uniqueIndex("planning_signatures_period_uq").on(t.employeeId, t.period, t.weekStart),
  index("planning_signatures_org_idx").on(t.organizationId),
  index("planning_signatures_est_idx").on(t.establishmentId, t.weekStart),
  check("planning_signatures_period_ck", sql`${t.period} IN ('semaine', 'mois')`),
]);

/**
 * Signature du salarié (v0.272) : tracée une seule fois dans « Mon planning », puis apposée à chaque clic « Je signe »
 * (demande du porteur : une seule signature, la même partout). La preuve de chaque signature est son journal
 * (compte connecté, date, IP, appareil, empreinte des horaires) dans `planning_signatures`.
 */
export const employeeSignatures = pgTable("employee_signatures", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  png: bytea("png").notNull(),
  /** Paraphe du salarié (v0.286) : initiales, « L.M. » par défaut, repris en bas de chaque page des contrats et avenants. */
  initials: text("initials"),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("employee_signatures_employee_uq").on(t.employeeId),
  index("employee_signatures_org_idx").on(t.organizationId),
]);

/**
 * Envois à signer (v0.272) : le responsable envoie une semaine terminée ou un mois entier à signer ; le salarié reçoit un
 * e-mail et signe la période en une fois dans « Mon planning ». Un nouvel envoi (relance) met à jour la date d'envoi.
 */
export const planningSignatureRequests = pgTable("planning_signature_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  period: text("period").notNull(),
  periodStart: date("period_start", { mode: "string" }).notNull(),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  firstSentAt: timestamp("first_sent_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  sends: integer("sends").notNull().default(1),
  sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
}, (t) => [
  uniqueIndex("planning_signature_requests_uq").on(t.employeeId, t.period, t.periodStart),
  index("planning_signature_requests_org_idx").on(t.organizationId),
  index("planning_signature_requests_est_idx").on(t.establishmentId, t.periodStart),
  check("planning_signature_requests_period_ck", sql`${t.period} IN ('semaine', 'mois')`),
]);

/** Ventes budgétées HT d'un jour (bandeau du planning, v0.134) : saisie facultative, sinon déduites de la semaine, du budget du mois ou de N-1. */
export const planningDayBudgets = pgTable("planning_day_budgets", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  date: date("date", { mode: "string" }).notNull(),
  salesHt: money("sales_ht").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("planning_day_budgets_uq").on(t.establishmentId, t.date),
  index("planning_day_budgets_org_idx").on(t.organizationId, t.date),
  check("planning_day_budgets_ck", sql`${t.salesHt} >= 0`),
]);

/* ───────────── Achats rentables (v0.85, FIN-PURCH-004 à 007, FIN-STOCK-008, ADR-090 et 091) ───────────── */

/**
 * Seuils d'achat : seuil de hausse, fenêtre de mesure et tolérance de réception. establishment_id NULL = réglage de l'organisation.
 * Chaque champ NULL = hériter (établissement → organisation → défaut du cahier des charges : 5 % sur 90 jours, tolérance 0).
 */
export const purchaseControlSettings = pgTable("purchase_control_settings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  riseThresholdPct: numeric("rise_threshold_pct", { precision: 5, scale: 2 }),
  riseWindowDays: integer("rise_window_days"),
  receptionTolerancePct: numeric("reception_tolerance_pct", { precision: 5, scale: 2 }),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("purchase_control_settings_org_uq").on(t.organizationId).where(sql`${t.establishmentId} IS NULL`),
  uniqueIndex("purchase_control_settings_est_uq").on(t.establishmentId).where(sql`${t.establishmentId} IS NOT NULL`),
  check("purchase_control_settings_ck", sql`(${t.riseThresholdPct} IS NULL OR (${t.riseThresholdPct} > 0 AND ${t.riseThresholdPct} <= 100)) AND (${t.riseWindowDays} IS NULL OR ${t.riseWindowDays} BETWEEN 7 AND 365) AND (${t.receptionTolerancePct} IS NULL OR (${t.receptionTolerancePct} >= 0 AND ${t.receptionTolerancePct} <= 50))`),
]);

/** Offre d'un fournisseur pour un produit : prix HT par unité d'offre et contenu (ex. colis de 5 kg). Archivée, jamais supprimée. */
export const supplierOffers = pgTable("supplier_offers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "cascade" }),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "restrict" }),
  supplierRef: text("supplier_ref"),
  label: text("label"),
  priceHt: numeric("price_ht", { precision: 19, scale: 6 }).notNull(),
  contentQuantity: numeric("content_quantity", { precision: 19, scale: 4 }).notNull(),
  contentUnit: text("content_unit").notNull().$type<(typeof PURCHASE_UNIT_CODES)[number]>(),
  priceDate: date("price_date"),
  source: text("source").notNull().default("manual"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /** Masquée (v0.222) : l'offre reste dans la mercuriale mais n'est plus proposée dans Commandes (ex. le même produit moins cher ailleurs). */
  hiddenAt: timestamp("hidden_at", { withTimezone: true }),
  /** Nom du conditionnement de CE fournisseur (« Colis x40pcs », « Caisse ») quand l'offre est au colis (v0.225) ; contenu = content_quantity. */
  packLabel: text("pack_label"),
  /**
   * Unités de stock commandées ensemble chez ce fournisseur (colis x20, x6…), saisies sur la fiche produit (v0.417). Le prix reste
   * celui de l'offre (prix_ht pour content_quantity) : prix du colis = prix unitaire × ce nombre, jamais multiplié deux fois.
   */
  orderPackSize: numeric("order_pack_size", { precision: 19, scale: 4 }),
  /** Prix venu de la base Achats commune (v0.227) : suit ses mises à jour tant que le restaurant ne l'a pas changé (prix négocié). */
  platformOfferId: uuid("platform_offer_id").references(() => platformCatalogOffers.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  updatedBy: uuid("updated_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("supplier_offers_item_idx").on(t.organizationId, t.itemId),
  index("supplier_offers_platform_idx").on(t.platformOfferId),
  index("supplier_offers_supplier_idx").on(t.organizationId, t.supplierId),
  uniqueIndex("supplier_offers_active_uq").on(t.itemId, t.supplierId, sql`lower(coalesce(${t.supplierRef}, ''))`).where(sql`${t.archivedAt} IS NULL`),
  check("supplier_offers_price_ck", sql`${t.priceHt} >= 0 AND ${t.contentQuantity} > 0`),
  check("supplier_offers_order_pack_ck", sql`${t.orderPackSize} IS NULL OR ${t.orderPackSize} > 0`),
  check("supplier_offers_unit_ck", sql`${t.contentUnit} IN ('kg', 'g', 'L', 'cl', 'pièce', 'botte', 'carton', 'caisse', 'pack', 'colis', 'bouteille', 'fût', 'BIB', 'lot', 'heure', 'forfait')`),
  check("supplier_offers_source_ck", sql`${t.source} IN ('manual', 'import', 'migration', 'demande_prix')`),
]);

/** Transfert de stock entre deux établissements de la même organisation : figé, annulable avec motif (FIN-STOCK-008). */
export const stockTransfers = pgTable("stock_transfers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  fromEstablishmentId: uuid("from_establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  toEstablishmentId: uuid("to_establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  /** TR-AAAA-NNNN attribué à la création. */
  number: text("number").notNull(),
  transferDate: date("transfer_date").notNull(),
  comment: text("comment"),
  totalValue: money("total_value").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("stock_transfers_number_uq").on(t.organizationId, t.number),
  index("stock_transfers_from_idx").on(t.organizationId, t.fromEstablishmentId, t.transferDate),
  index("stock_transfers_to_idx").on(t.organizationId, t.toEstablishmentId, t.transferDate),
  check("stock_transfers_distinct_ck", sql`${t.fromEstablishmentId} <> ${t.toEstablishmentId}`),
]);

/** Ligne de transfert : quantité en unité de stock, coût unitaire de sortie (méthode de l'organisation) et valeur figés. */
export const stockTransferLines = pgTable("stock_transfer_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  transferId: uuid("transfer_id").notNull().references(() => stockTransfers.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "restrict" }),
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 19, scale: 6 }).notNull(),
  value: money("value").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("stock_transfer_lines_item_uq").on(t.transferId, t.itemId),
  index("stock_transfer_lines_item_idx").on(t.organizationId, t.itemId),
  check("stock_transfer_lines_ck", sql`${t.quantity} > 0 AND ${t.unitCost} >= 0`),
]);

/* ───────────── Conformité (lot 11, v0.86) ───────────── */

/** Conditions d'applicabilité d'une obligation, en données (src/lib/compliance/rules.ts). */
export type ApplicabilityRuleJson = { kinds?: string[]; requires?: string[]; idcc?: string[]; minHeadcount?: number };

/**
 * Référentiel des obligations réglementaires (ADR-092) : donnée de référence GLOBALE de la plateforme, sans organization_id
 * (aucune donnée de client). Validation et activation réservées à un super-administrateur. Une ligne n'est activée comme
 * exigence que si un professionnel l'a validée et que la source officielle (URL + date de vérification) est documentée.
 */
export const regulatoryObligations = pgTable("regulatory_obligations", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull(),
  title: text("title").notNull(),
  domain: text("domain").notNull(),
  /** Explication neutre, sans délai, seuil ni sanction. */
  description: text("description"),
  /** Conditions d'applicabilité proposées (à confirmer) ; null = applicabilité à documenter. */
  applicability: jsonb("applicability").$type<ApplicabilityRuleJson | null>(),
  /** documentee | a_documenter */
  sourceStatus: text("source_status").notNull(),
  /** Texte officiel (ex. « Arrêté du 21 décembre 2009 »). */
  sourceReference: text("source_reference"),
  /** null = « URL à documenter ». */
  sourceUrl: text("source_url"),
  /** Où la référence a été trouvée dans le dépôt ALTAIR (traçabilité de la reprise). */
  referenceOrigin: text("reference_origin").notNull(),
  cataloguedOn: date("catalogued_on", { mode: "string" }).notNull(),
  /** Date de vérification par ALTAIR sur la source officielle ; null = non vérifiée. */
  verifiedAt: date("verified_at", { mode: "string" }),
  /** non_validee | validee_par_professionnel */
  validationStatus: text("validation_status").notNull().default("non_validee"),
  validatorName: text("validator_name"),
  /** Avocat, expert-comptable, juriste social… */
  validatorQuality: text("validator_quality"),
  validatedOn: date("validated_on", { mode: "string" }),
  /** Délai ou périodicité, texte saisi à la validation ; jamais affiché si la ligne n'est pas validée et active. */
  legalDelayText: text("legal_delay_text"),
  /** Lien avec un contrôle RH d'ALTAIR : work_permit | medical_visit | dpae | null. */
  hrCheck: text("hr_check"),
  active: boolean("active").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("regulatory_obligations_code_uq").on(t.code),
  check("regulatory_obligations_domain_ck", sql`${t.domain} IN ('hygiene', 'social', 'securite', 'fiscal', 'affichage', 'licences', 'consommateurs', 'environnement', 'donnees_personnelles')`),
  check("regulatory_obligations_source_ck", sql`${t.sourceStatus} IN ('documentee', 'a_documenter') AND (${t.sourceStatus} = 'a_documenter' OR ${t.sourceReference} IS NOT NULL)`),
  check("regulatory_obligations_validation_ck", sql`${t.validationStatus} IN ('non_validee', 'validee_par_professionnel') AND (${t.validationStatus} = 'non_validee' OR (${t.validatorName} IS NOT NULL AND ${t.validatorQuality} IS NOT NULL AND ${t.validatedOn} IS NOT NULL))`),
  check("regulatory_obligations_active_ck", sql`NOT ${t.active} OR (${t.validationStatus} = 'validee_par_professionnel' AND ${t.sourceStatus} = 'documentee' AND ${t.sourceUrl} IS NOT NULL AND ${t.verifiedAt} IS NOT NULL)`),
  check("regulatory_obligations_hr_ck", sql`${t.hrCheck} IS NULL OR ${t.hrCheck} IN ('work_permit', 'medical_visit', 'dpae')`),
]);

/** Profil réglementaire saisi par l'établissement (tous les champs facultatifs ; booléen null = non renseigné). */
export const establishmentRegulatoryProfiles = pgTable("establishment_regulatory_profiles", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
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
}, (t) => [
  index("establishment_regulatory_profiles_org_idx").on(t.organizationId),
  check("establishment_regulatory_profiles_erp_ck", sql`${t.erpCategory} IS NULL OR ${t.erpCategory} IN ('1', '2', '3', '4', '5')`),
  check("establishment_regulatory_profiles_licence_ck", sql`${t.alcoholLicence} IS NULL OR ${t.alcoholLicence} IN ('aucune', 'petite_licence_restaurant', 'licence_restaurant', 'licence_3', 'licence_4', 'petite_licence_emporter', 'licence_emporter', 'inconnue')`),
  check("establishment_regulatory_profiles_counts_ck", sql`(${t.seatingCapacity} IS NULL OR ${t.seatingCapacity} >= 0) AND (${t.headcountDeclared} IS NULL OR ${t.headcountDeclared} >= 0)`),
]);

/**
 * Suivi d'une obligation pour un établissement (ADR-093). L'absence de ligne vaut « non vérifiable ».
 * « verifie » exige un justificatif du module Documents (même établissement) ; « non_applicable_declare » exige un motif ;
 * « en_cours » (bleu du code couleur §15.1, v0.92) exige une note décrivant la démarche engagée.
 */
export const complianceItems = pgTable("compliance_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  obligationId: uuid("obligation_id").notNull().references(() => regulatoryObligations.id, { onDelete: "restrict" }),
  status: text("status").notNull(),
  documentId: uuid("document_id").references(() => businessDocuments.id, { onDelete: "restrict" }),
  note: text("note"),
  reason: text("reason"),
  verifiedBy: uuid("verified_by").references(() => users.id, { onDelete: "set null" }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("compliance_items_uq").on(t.organizationId, t.establishmentId, t.obligationId),
  index("compliance_items_document_idx").on(t.documentId),
  check("compliance_items_status_ck", sql`${t.status} IN ('verifie', 'non_applicable_declare', 'en_cours')`),
  check("compliance_items_in_progress_ck", sql`${t.status} <> 'en_cours' OR ${t.note} IS NOT NULL`),
  check("compliance_items_proof_ck", sql`(${t.status} <> 'verifie' OR ${t.documentId} IS NOT NULL) AND (${t.status} <> 'non_applicable_declare' OR ${t.reason} IS NOT NULL)`),
]);

/**
 * DUERP (v0.93, ADR-103) : unités de travail d'un établissement. Modèle « à valider par un professionnel » (src/lib/compliance/duerp.ts).
 * Brouillon modifiable ; seules les versions publiées (duerp_versions) sont figées.
 */
export const duerpUnits = pgTable("duerp_units", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  /** Nombre de personnes exposées, saisi (jamais déduit). */
  headcount: integer("headcount"),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("duerp_units_est_idx").on(t.organizationId, t.establishmentId),
  uniqueIndex("duerp_units_name_uq").on(t.establishmentId, sql`lower(${t.name})`).where(sql`${t.archivedAt} IS NULL`),
  check("duerp_units_headcount_ck", sql`${t.headcount} IS NULL OR ${t.headcount} >= 0`),
]);

/** Risque d'une unité : danger, situation, mesures existantes, cotation saisie (1 à 4), action de prévention. */
export const duerpRisks = pgTable("duerp_risks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  unitId: uuid("unit_id").notNull().references(() => duerpUnits.id, { onDelete: "cascade" }),
  hazard: text("hazard").notNull(),
  situation: text("situation").notNull(),
  existingMeasures: text("existing_measures"),
  gravity: integer("gravity"),
  probability: integer("probability"),
  plannedAction: text("planned_action"),
  actionOwner: text("action_owner"),
  actionDue: date("action_due", { mode: "string" }),
  actionStatus: text("action_status"),
  /** Proposé par le modèle ALTAIR (à revoir) ou saisi par l'établissement. */
  fromTemplate: boolean("from_template").notNull().default(false),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("duerp_risks_unit_idx").on(t.unitId),
  index("duerp_risks_est_idx").on(t.organizationId, t.establishmentId),
  check("duerp_risks_scale_ck", sql`(${t.gravity} IS NULL OR ${t.gravity} BETWEEN 1 AND 4) AND (${t.probability} IS NULL OR ${t.probability} BETWEEN 1 AND 4)`),
  check("duerp_risks_action_ck", sql`${t.actionStatus} IS NULL OR (${t.actionStatus} IN ('a_faire', 'en_cours', 'faite') AND ${t.plannedAction} IS NOT NULL)`),
]);

/**
 * Affichages (v0.94, ADR-104) : une ligne par affiche préparée pour un établissement (catalogue src/lib/compliance/postings.ts).
 * Valeurs saisies, emplacement, photo justificative de l'installation (bytea) et validation par le responsable.
 */
export const postingRecords = pgTable("posting_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  values: jsonb("values").$type<Record<string, string>>().notNull().default({}),
  location: text("location"),
  installedOn: date("installed_on", { mode: "string" }),
  photoMime: text("photo_mime"),
  photoSize: integer("photo_size"),
  photo: bytea("photo"),
  validatedBy: uuid("validated_by").references(() => users.id, { onDelete: "set null" }),
  validatedByName: text("validated_by_name"),
  validatedAt: timestamp("validated_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("posting_records_uq").on(t.establishmentId, t.code),
  index("posting_records_org_idx").on(t.organizationId),
  check("posting_records_photo_ck", sql`(${t.photo} IS NULL) = (${t.photoMime} IS NULL) AND (${t.photo} IS NULL OR ${t.photoMime} IN ('image/jpeg', 'image/png', 'image/webp'))`),
  check("posting_records_validation_ck", sql`(${t.validatedAt} IS NULL) = (${t.validatedByName} IS NULL)`),
]);

/**
 * Lien temporaire en lecture seule pour un contrôleur (mode S.O.S., v0.95, ADR-105). Seule l'empreinte SHA-256 du jeton est
 * gardée. Le dossier est reconstruit à chaque accès avec les droits ACTUELS de son auteur (retrait d'accès = lien inutilisable).
 */
export const inspectionShares = pgTable("inspection_shares", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  inspectorCode: text("inspector_code").notNull(),
  tokenHash: text("token_hash").notNull(),
  /** Destinataire indiqué par l'auteur (service, nom du contrôleur), facultatif. */
  label: text("label"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  accessCount: integer("access_count").notNull().default(0),
  lastAccessAt: timestamp("last_access_at", { withTimezone: true }),
  /** v0.263 : « conformite » (dossier de l'organisme, module Conformité) ou « haccp » (accès contrôleur limité au HACCP, sur une période) ; v0.394 : « rh » (dossier contrôle URSSAF ou inspection du travail, sur des mois entiers). */
  scope: text("scope").notNull().default("conformite"),
  periodFrom: date("period_from"),
  periodTo: date("period_to"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("inspection_shares_token_uq").on(t.tokenHash),
  index("inspection_shares_est_idx").on(t.organizationId, t.establishmentId),
  check("inspection_shares_scope_ck", sql`${t.scope} IN ('conformite', 'haccp', 'rh') AND (${t.scope} = 'conformite' OR (${t.periodFrom} IS NOT NULL AND ${t.periodTo} IS NOT NULL AND ${t.periodFrom} <= ${t.periodTo}))`),
]);

/** Version publiée du DUERP : instantané figé (ajout seul, trigger altair_forbid_mutation), numérotée par établissement. */
export const duerpVersions = pgTable("duerp_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  versionNo: integer("version_no").notNull(),
  /** Motif de la mise à jour, saisi. */
  note: text("note").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  /** Sans clé étrangère : la ligne est figée (une mise à null à la suppression du compte serait refusée). */
  publishedBy: uuid("published_by"),
  publishedByName: text("published_by_name").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("duerp_versions_no_uq").on(t.establishmentId, t.versionNo),
  index("duerp_versions_org_idx").on(t.organizationId),
]);

/**
 * Photo (ou PDF) d'un bon de livraison, lue automatiquement par le service d'IA de l'organisation (clé Anthropic) :
 * lignes extraites conservées telles que lues ; la comparaison avec la commande est recalculée à chaque affichage.
 */
export const deliveryNoteScans = pgTable("delivery_note_scans", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  orderId: uuid("order_id").notNull().references(() => purchaseOrders.id, { onDelete: "cascade" }),
  content: bytea("content").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  /** lu (lignes extraites), echec (lecture impossible : voir error). */
  status: text("status").notNull(),
  extracted: jsonb("extracted").$type<{ supplierName: string | null; number: string | null; date: string | null; lines: { label: string; reference: string | null; quantity: string | null; unit: string | null; unitPriceHt: string | null; lineHt: string | null }[]; engine?: "ocr" | "ia"; learned?: { itemId: string; name: string; kind: "barcode" | "supplier_ref"; code: string }[] }>(),
  error: text("error"),
  costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("delivery_note_scans_order_idx").on(t.orderId, t.createdAt),
  index("delivery_note_scans_org_idx").on(t.organizationId, t.createdAt),
  check("delivery_note_scans_status_ck", sql`${t.status} IN ('lu', 'echec')`),
  check("delivery_note_scans_size_ck", sql`${t.size} > 0 AND ${t.size} <= 10485760`),
]);

/**
 * Historique des correspondances Ventes ↔ fiches : association telle qu'elle était jusqu'au `valid_until` inclus, avant un
 * changement appliqué « à partir de » la date suivante. Les ventes antérieures gardent l'ancienne association.
 */
export const salesProductRecipeHistory = pgTable("sales_product_recipe_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  matchKey: text("match_key").notNull(),
  matchLabel: text("match_label").notNull(),
  /** NULL = produit « hors stock » à l'époque. */
  recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "restrict" }),
  portionsPerSale: numeric("portions_per_sale", { precision: 10, scale: 4 }),
  validUntil: date("valid_until", { mode: "string" }).notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("sales_product_recipe_history_uq").on(t.organizationId, t.matchKey, t.validUntil),
]);

/**
 * Programme de fidélité d'un établissement (v0.109) : une récompense toutes les N visites honorées
 * (réservations « arrivée » ou « terminée » à partir de la date de départ). Pas de points monétaires :
 * la récompense est un libellé (« dessert offert »), jamais un montant comptable.
 */
export const loyaltyPrograms = pgTable("loyalty_programs", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  active: boolean("active").notNull().default(true),
  visitsPerReward: integer("visits_per_reward").notNull(),
  rewardLabel: text("reward_label").notNull(),
  /** Visites comptées à partir de ce jour (inclus). */
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  /** Lien public d'inscription à la carte de fidélité (QR affiché au restaurant, v0.571) ; null tant qu'il n'est pas créé. */
  signupCode: text("signup_code"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("loyalty_programs_est_uq").on(t.establishmentId),
  uniqueIndex("loyalty_programs_signup_uq").on(t.signupCode),
  index("loyalty_programs_org_idx").on(t.organizationId),
  check("loyalty_programs_visits_ck", sql`${t.visitsPerReward} BETWEEN 2 AND 50`),
]);

/**
 * Mouvements de fidélité : ajustement manuel (visite non réservée, geste commercial, correction) ou récompense remise.
 * `visits` est signé : une récompense retire le nombre de visites exigé au moment de la remise.
 */
export const loyaltyEvents = pgTable("loyalty_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  visits: integer("visits").notNull(),
  label: text("label").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  index("loyalty_events_customer_idx").on(t.customerId, t.establishmentId),
  index("loyalty_events_est_idx").on(t.establishmentId, t.createdAt),
  check("loyalty_events_kind_ck", sql`${t.kind} IN ('ajustement', 'recompense')`),
  check("loyalty_events_visits_ck", sql`${t.visits} <> 0 AND (${t.kind} <> 'recompense' OR ${t.visits} < 0)`),
]);

/**
 * Carte de fidélité d'un client pour un établissement (v0.571) : tampons = visites du programme, QR à montrer au personnel,
 * ajout dans Apple Wallet ou Google Wallet. `code` est le numéro de la carte (QR, adresse publique de la carte) : il ne
 * montre que le prénom, l'établissement et les tampons.
 */
export const loyaltyCards = pgTable("loyalty_cards", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  /** inscription (QR du restaurant) ou equipe (créée depuis la fiche client). */
  source: text("source").notNull(),
  lastStampAt: timestamp("last_stamp_at", { withTimezone: true }),
  appleWalletAt: timestamp("apple_wallet_at", { withTimezone: true }),
  googleWalletAt: timestamp("google_wallet_at", { withTimezone: true }),
  /** Dernier changement de la carte (tampon, récompense) : Apple Wallet ne redemande que les cartes changées (MK-08, v0.584). */
  passUpdatedAt: timestamp("pass_updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** Jeton propre à la carte (authenticationToken Apple), créé au premier téléchargement de la carte Apple Wallet. */
  appleAuthToken: text("apple_auth_token"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("loyalty_cards_code_uq").on(t.code),
  uniqueIndex("loyalty_cards_customer_uq").on(t.establishmentId, t.customerId),
  index("loyalty_cards_customer_idx").on(t.customerId),
  index("loyalty_cards_org_idx").on(t.organizationId, t.establishmentId),
  check("loyalty_cards_source_ck", sql`${t.source} IN ('inscription', 'equipe')`),
]);

/**
 * Téléphones où une carte de fidélité est dans Apple Wallet (service web Apple, audit Marketing MK-08, v0.584) : identifiant
 * de la bibliothèque Wallet de l'appareil et jeton de notification, pour prévenir l'appareil à chaque tampon.
 */
export const loyaltyWalletRegistrations = pgTable("loyalty_wallet_registrations", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").notNull().references(() => loyaltyCards.id, { onDelete: "cascade" }),
  deviceLibraryId: text("device_library_id").notNull(),
  pushToken: text("push_token").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("loyalty_wallet_reg_uq").on(t.cardId, t.deviceLibraryId),
  index("loyalty_wallet_reg_device_idx").on(t.deviceLibraryId),
  index("loyalty_wallet_reg_org_idx").on(t.organizationId),
  check("loyalty_wallet_reg_device_ck", sql`length(${t.deviceLibraryId}) BETWEEN 1 AND 200`),
  check("loyalty_wallet_reg_token_ck", sql`length(${t.pushToken}) BETWEEN 1 AND 200`),
]);

/**
 * Référencement (v0.112) : fiche publique d'un établissement, source unique des informations à reprendre partout
 * (Google, Apple Plans, Bing, TheFork, Tripadvisor, réseaux, site, assistants IA). Nom et adresse viennent de l'établissement.
 */
export const seoProfiles = pgTable("seo_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  description: text("description"),
  cuisines: text("cuisines").array().notNull().default(sql`'{}'::text[]`),
  priceRange: text("price_range"),
  phone: text("phone"),
  email: text("email"),
  website: text("website"),
  menuUrl: text("menu_url"),
  /** Liens publics : instagram, facebook, tiktok, tripadvisor, thefork, google (lien Maps). */
  links: jsonb("links").$type<Partial<Record<string, string>>>().notNull().default({}),
  keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
  /** Page publique du restaurant (v0.398) : /restaurant/[public_slug], indexée par Google quand `public_enabled`. */
  publicSlug: text("public_slug"),
  publicEnabled: boolean("public_enabled").notNull().default(false),
  /** À faire de la semaine (v0.398) : `{ week: "2026-W50", done: ["post", …] }`, oublié la semaine suivante. */
  weeklyDone: jsonb("weekly_done").$type<{ week?: string; done?: string[] }>().notNull().default(sql`'{}'::jsonb`),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("seo_profiles_est_uq").on(t.establishmentId),
  uniqueIndex("seo_profiles_public_slug_uq").on(t.publicSlug),
  index("seo_profiles_org_idx").on(t.organizationId),
  check("seo_profiles_price_ck", sql`${t.priceRange} IS NULL OR ${t.priceRange} IN ('€', '€€', '€€€', '€€€€')`),
]);

/**
 * Présence sur un annuaire : vérifiée par une personne (aucune API d'annuaire n'est reliée). L'empreinte des informations
 * (nom, adresse, téléphone, site) au moment de la vérification permet de signaler tout seul une fiche à corriger.
 */
export const seoListings = pgTable("seo_listings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  directory: text("directory").notNull(),
  url: text("url"),
  status: text("status").notNull(),
  napHash: text("nap_hash"),
  /** Empreinte des horaires au moment de la vérification (v0.398) : des horaires changés depuis = fiche à revérifier. */
  hoursHash: text("hours_hash"),
  /** Informations trouvées différentes sur le site à la vérification (v0.398) : name, address, phone, website, hours. */
  mismatches: text("mismatches").array().notNull().default(sql`'{}'::text[]`),
  checkedBy: uuid("checked_by").references(() => users.id, { onDelete: "set null" }),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("seo_listings_est_dir_uq").on(t.establishmentId, t.directory),
  index("seo_listings_org_idx").on(t.organizationId),
  check("seo_listings_status_ck", sql`${t.status} IN ('en_ligne', 'absent', 'non_concerne')`),
]);

/**
 * Actions préparées par ALTAIR Intelligence (v0.100, niveau 2 « préparation avec validation humaine », §16).
 * Rien n'est envoyé ni modifié tant qu'une personne habilitée n'a pas validé ; le texte peut être corrigé avant.
 */
export const aiActions = pgTable("ai_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** negotiation_email, price_change (v0.101) */
  kind: text("kind").notNull(),
  /** Recommandation d'origine (ex. achats.hausse.<produit>) : une seule action en attente par recommandation. */
  sourceKey: text("source_key").notNull(),
  title: text("title").notNull(),
  /** Contenu préparé (destinataire, objet, texte, chiffres utilisés en chaînes décimales). */
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  sourceHref: text("source_href"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  /** pending, sent (mis en file d'envoi Gmail), applied (appliqué dans ALTAIR), done_manual (traité hors ALTAIR), discarded */
  status: text("status").notNull().default("pending"),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  discardReason: text("discard_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("ai_actions_org_idx").on(t.organizationId, t.status, t.createdAt),
  uniqueIndex("ai_actions_pending_uq").on(t.organizationId, t.sourceKey).where(sql`${t.status} = 'pending'`),
  check("ai_actions_kind_ck", sql`${t.kind} IN ('negotiation_email', 'price_change')`),
  check("ai_actions_status_ck", sql`${t.status} IN ('pending', 'sent', 'applied', 'done_manual', 'discarded')`),
  check("ai_actions_decided_ck", sql`${t.status} = 'pending' OR ${t.decidedAt} IS NOT NULL`),
  check("ai_actions_discarded_ck", sql`${t.status} <> 'discarded' OR ${t.discardReason} IS NOT NULL`),
]);

/* ──────────────── Service du jour (v0.127) : caisse, cahier de liaison, incidents ──────────────── */

/**
 * Comptage de caisse (fermeture ou ouverture) : billets et pièces comptés, total en décimal (pas de fond de caisse).
 * Les ventes restent celles de la caisse officielle (Cashpad ou fichier importé) : rien n'y est modifié.
 * Jamais modifié ni supprimé, annulable avec motif.
 */
export const cashCounts = pgTable("cash_counts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  /** Journée de service (Paris). */
  businessDay: date("business_day", { mode: "string" }).notNull(),
  /** fermeture, ouverture */
  kind: text("kind").notNull(),
  /** Nombre de billets et pièces par valeur (« 50 », « 0.20 »…). */
  denominations: jsonb("denominations").$type<Record<string, number>>().notNull(),
  countedTotal: numeric("counted_total", { precision: 19, scale: 2 }).notNull(),
  comment: text("comment"),
  /** Photo du ticket Z ou de l'enveloppe (facultative). */
  photo: bytea("photo"),
  photoMime: text("photo_mime"),
  countedBy: uuid("counted_by").notNull().references(() => users.id),
  countedAt: timestamp("counted_at", { withTimezone: true }).notNull().defaultNow(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("cash_counts_est_idx").on(t.organizationId, t.establishmentId, t.businessDay),
  check("cash_counts_kind_ck", sql`${t.kind} IN ('fermeture', 'ouverture')`),
  check("cash_counts_amounts_ck", sql`${t.countedTotal} >= 0`),
]);

/**
 * Sortie d'espèces de la caisse pendant la journée (fournisseur payé en liquide, dépôt en banque, pourboires reversés, avance…).
 * Déduite des espèces attendues au comptage de fermeture. Jamais modifiée ni supprimée, annulable avec motif.
 */
export const cashWithdrawals = pgTable("cash_withdrawals", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  /** Journée de service (Paris). */
  businessDay: date("business_day", { mode: "string" }).notNull(),
  /** fournisseur, banque, pourboires, avance, autre */
  kind: text("kind").notNull(),
  amount: numeric("amount", { precision: 19, scale: 2 }).notNull(),
  label: text("label").notNull(),
  /** Photo du reçu ou du bordereau (facultative). */
  photo: bytea("photo"),
  photoMime: text("photo_mime"),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("cash_withdrawals_est_idx").on(t.organizationId, t.establishmentId, t.businessDay),
  check("cash_withdrawals_kind_ck", sql`${t.kind} IN ('fournisseur', 'banque', 'pourboires', 'avance', 'autre')`),
  check("cash_withdrawals_amount_ck", sql`${t.amount} > 0`),
]);

/**
 * Caisse d'un serveur à la fermeture, saisie à la main quand la caisse officielle n'est pas encore reliée (v0.150).
 * Par défaut les montants viennent tout seuls des ventes importées (serveur de chaque ticket × mode de paiement).
 * Une ressaisie annule la précédente. Jamais modifiée ni supprimée, annulable avec motif.
 */
export const waiterClosings = pgTable("waiter_closings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  /** Journée de service (Paris). */
  businessDay: date("business_day", { mode: "string" }).notNull(),
  /** Nom du serveur tel qu'affiché, et sa clé normalisée (même clé que les ventes importées). */
  waiterLabel: text("waiter_label").notNull(),
  waiterKey: text("waiter_key").notNull(),
  groupe: numeric("groupe", { precision: 19, scale: 2 }).notNull(),
  cb: numeric("cb", { precision: 19, scale: 2 }).notNull(),
  especes: numeric("especes", { precision: 19, scale: 2 }).notNull(),
  autre: numeric("autre", { precision: 19, scale: 2 }).notNull(),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("waiter_closings_est_idx").on(t.organizationId, t.establishmentId, t.businessDay),
  check("waiter_closings_amounts_ck", sql`${t.groupe} >= 0 AND ${t.cb} >= 0 AND ${t.especes} >= 0 AND ${t.autre} >= 0`),
  check("waiter_closings_key_ck", sql`length(${t.waiterKey}) BETWEEN 1 AND 120`),
]);

/** Cahier de liaison entre services : message horodaté, équipe visée facultative, photo facultative, suivi « à traiter ». */
export const logbookEntries = pgTable("logbook_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  /** info, a_traiter, client, livraison, equipe */
  category: text("category").notNull().default("info"),
  /** Équipe visée (null = tout le monde). */
  team: text("team"),
  body: text("body").notNull(),
  important: boolean("important").notNull().default(false),
  photo: bytea("photo"),
  photoMime: text("photo_mime"),
  authorId: uuid("author_id").notNull().references(() => users.id),
  createdAt: createdAt(),
  /** Pour un message « à traiter » : qui l'a traité, quand, comment. */
  doneAt: timestamp("done_at", { withTimezone: true }),
  doneBy: uuid("done_by").references(() => users.id),
  doneNote: text("done_note"),
}, (t) => [
  index("logbook_entries_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
  check("logbook_entries_category_ck", sql`${t.category} IN ('info', 'a_traiter', 'client', 'livraison', 'equipe')`),
]);

/** Lecture d'un message du cahier de liaison (« lu par »). */
export const logbookReads = pgTable("logbook_reads", {
  entryId: uuid("entry_id").notNull().references(() => logbookEntries.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.entryId, t.userId] })]);

/** Registre des incidents (hors panne d'équipement, suivie en Maintenance) : client, accident, casse, vol, sécurité, hygiène… */
export const incidents = pgTable("incidents", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(),
  severity: text("severity").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  /** Mesures prises sur le moment. */
  actionsTaken: text("actions_taken"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  photo: bytea("photo"),
  photoMime: text("photo_mime"),
  status: text("status").notNull().default("ouvert"),
  reportedBy: uuid("reported_by").notNull().references(() => users.id),
  reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedBy: uuid("closed_by").references(() => users.id),
  followUp: text("follow_up"),
  createdAt: createdAt(),
}, (t) => [
  index("incidents_est_idx").on(t.organizationId, t.establishmentId, t.occurredAt),
  check("incidents_kind_ck", sql`${t.kind} IN ('client', 'accident', 'casse', 'vol', 'securite', 'hygiene', 'livraison', 'autre')`),
  check("incidents_severity_ck", sql`${t.severity} IN ('mineur', 'important', 'grave')`),
  check("incidents_status_ck", sql`${t.status} IN ('ouvert', 'clos')`),
  check("incidents_closed_ck", sql`${t.status} = 'ouvert' OR (${t.closedAt} IS NOT NULL AND ${t.followUp} IS NOT NULL)`),
]);

/**
 * Recommandations ignorées (v0.117) : une recommandation écartée par une personne, avec sa raison, disparaît de la liste
 * jusqu'à `until` (date exclue), puis revient si les chiffres la justifient toujours. Rien n'est supprimé des données.
 */
export const aiRecoDismissals = pgTable("ai_reco_dismissals", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** Identifiant stable de la recommandation (ex. achats.hausse.<produit>, carte.prix.<clé>). */
  recoId: text("reco_id").notNull(),
  /** Titre au moment où elle a été ignorée (lisible même si la recommandation a disparu depuis). */
  title: text("title").notNull(),
  reason: text("reason").notNull(),
  until: date("until", { mode: "string" }).notNull(),
  dismissedBy: uuid("dismissed_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("ai_reco_dismissals_uq").on(t.organizationId, t.recoId),
  check("ai_reco_dismissals_reason_ck", sql`length(trim(${t.reason})) >= 3`),
]);

/**
 * Menus prédéfinis (v0.113) : formules de la carte, menus de groupe et menus d'événement (Noël, Saint-Valentin…)
 * avec leurs dates. Lignes par personne (prix TTC et taux de TVA), reprises telles quelles dans un devis.
 */
export const setMenus = pgTable("set_menus", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category").notNull(),
  occasion: text("occasion"),
  description: text("description"),
  lines: jsonb("lines").$type<{ label: string; description: string | null; unitPriceTtc: string; vatRate: string }[]>().notNull(),
  minGuests: integer("min_guests"),
  maxGuests: integer("max_guests"),
  availableFrom: date("available_from", { mode: "string" }),
  availableTo: date("available_to", { mode: "string" }),
  /** Fiches techniques du menu (une portion par personne) : coût matière estimé. */
  recipeIds: uuid("recipe_ids").array().notNull().default(sql`'{}'::uuid[]`),
  /** Formule à choix (v0.171) : étapes (entrée, plat, dessert…), plats au choix et supplément TTC par plat. Vide = fiches de `recipeIds`. */
  courses: jsonb("courses").$type<{ label: string; choices: { recipeId: string; supplementTtc: string }[] }[]>().notNull().default(sql`'[]'::jsonb`),
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("set_menus_est_idx").on(t.organizationId, t.establishmentId, t.category),
  check("set_menus_category_ck", sql`${t.category} IN ('carte', 'groupe', 'evenement')`),
  check("set_menus_guests_ck", sql`(${t.minGuests} IS NULL OR ${t.minGuests} > 0) AND (${t.maxGuests} IS NULL OR ${t.maxGuests} > 0) AND (${t.minGuests} IS NULL OR ${t.maxGuests} IS NULL OR ${t.minGuests} <= ${t.maxGuests})`),
  check("set_menus_dates_ck", sql`${t.availableFrom} IS NULL OR ${t.availableTo} IS NULL OR ${t.availableFrom} <= ${t.availableTo}`),
]);

/* ──────────────── Réseaux sociaux (Instagram, Facebook) ──────────────── */

/**
 * Réglages de publication automatique d'un établissement : quelles sources génèrent des publications (menu du jour,
 * événements et fermetures exceptionnelles, beaux avis), à quelle heure, sur quels réseaux, avec ou sans validation.
 * Tout est désactivé par défaut. `updatedBy` signe les visuels générés automatiquement.
 */
export const socialSettings = pgTable("social_settings", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  networks: text("networks").array().notNull().default(sql`ARRAY['instagram','facebook']::text[]`),
  requireApproval: boolean("require_approval").notNull().default(true),
  autoMenu: boolean("auto_menu").notNull().default(false),
  menuTime: text("menu_time").notNull().default("11:00"),
  autoEvents: boolean("auto_events").notNull().default(false),
  eventTime: text("event_time").notNull().default("18:00"),
  /** Fermetures exceptionnelles annoncées N jours avant. */
  closureDaysBefore: integer("closure_days_before").notNull().default(3),
  autoReviews: boolean("auto_reviews").notNull().default(false),
  reviewMinRating: integer("review_min_rating").notNull().default(5),
  reviewTime: text("review_time").notNull().default("17:30"),
  hashtags: text("hashtags"),
  /** Anti-répétition (v0.164) : publications par jour au plus, et écart minimal en jours avant de republier le même sujet. */
  maxPostsPerDay: integer("max_posts_per_day").notNull().default(2),
  repeatDays: integer("repeat_days").notNull().default(14),
  /** Horaires automatiques (v0.164) : événements et avis publiés au meilleur horaire calculé du jour plutôt qu'à l'heure fixe. */
  autoBestTimes: boolean("auto_best_times").notNull().default(false),
  /** Ma photothèque (v0.449) : N photos par semaine publiées seules, jamais deux fois la même avant que toutes aient servi. */
  autoPhotos: boolean("auto_photos").notNull().default(false),
  photosPerWeek: integer("photos_per_week").notNull().default(3),
  photoTime: text("photo_time").notNull().default("12:00"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("social_settings_org_idx").on(t.organizationId),
  check("social_settings_repeat_ck", sql`${t.maxPostsPerDay} BETWEEN 1 AND 5 AND ${t.repeatDays} BETWEEN 0 AND 90`),
  check("social_settings_networks_ck", sql`${t.networks} <@ ARRAY['instagram','facebook']::text[] AND cardinality(${t.networks}) >= 1`),
  check("social_settings_times_ck", sql`${t.menuTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.eventTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.reviewTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  check("social_settings_rating_ck", sql`${t.reviewMinRating} BETWEEN 4 AND 5`),
  check("social_settings_days_ck", sql`${t.closureDaysBefore} BETWEEN 0 AND 14`),
  check("social_settings_photos_ck", sql`${t.photosPerWeek} BETWEEN 1 AND 7 AND ${t.photoTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
]);

/**
 * Publication planifiée sur Instagram et/ou Facebook, à partir d'un visuel du Studio.
 * `image` : PNG dessiné à partir du visuel (par le serveur, sinon par le navigateur). `publicToken` : adresse
 * non devinable de l'image, que Meta lit au moment de la publication. Rien n'est publié tant que l'accès Meta
 * n'est pas accordé et vérifié : la publication reste « planifiée, en attente d'accès ».
 */
/**
 * Vidéos des reels (v0.637, audit Marketing lot 4) : envoyées par morceaux de 4 Mo (limite des envois du site), gardées
 * dans la base le temps de la publication puis effacées (`purgedAt`) ; Meta lit la vidéo par son adresse publique
 * /api/social/video/<jeton>. `status` : envoi (morceaux en cours), pret (vérifiée, index devant), efface.
 */
export const socialVideos = pgTable("social_videos", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  parts: integer("parts").notNull(),
  seconds: integer("seconds"),
  status: text("status").notNull().default("envoi"),
  publicToken: text("public_token").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  purgedAt: timestamp("purged_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("social_videos_token_uq").on(t.publicToken),
  index("social_videos_org_idx").on(t.organizationId, t.establishmentId),
  index("social_videos_establishment_idx").on(t.establishmentId),
  index("social_videos_created_by_idx").on(t.createdBy),
  check("social_videos_mime_ck", sql`${t.mime} IN ('video/mp4', 'video/quicktime')`),
  check("social_videos_status_ck", sql`${t.status} IN ('envoi', 'pret', 'efface')`),
  check("social_videos_size_ck", sql`${t.size} BETWEEN 1 AND 104857600 AND ${t.parts} BETWEEN 1 AND 30`),
]);

export const socialVideoParts = pgTable("social_video_parts", {
  videoId: uuid("video_id").notNull().references(() => socialVideos.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  idx: integer("idx").notNull(),
  data: bytea("data").notNull(),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.videoId, t.idx] }),
  index("social_video_parts_org_idx").on(t.organizationId),
]);

export const socialPosts = pgTable("social_posts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  visualId: uuid("visual_id").references(() => studioVisuals.id, { onDelete: "set null" }),
  /** manuel, menu_du_jour, evenement, fermeture, avis, photo */
  source: text("source").notNull(),
  /** post (une image), carrousel (2 à 10 photos), story (v0.449). */
  kind: text("kind").notNull().default("post"),
  /** Photos de la photothèque publiées (dans l'ordre) quand la publication ne vient pas d'un visuel du Studio (v0.449). */
  mediaIds: uuid("media_ids").array().notNull().default(sql`'{}'::uuid[]`),
  /** Vidéo d'un reel Instagram / vidéo Facebook (v0.637). */
  videoId: uuid("video_id").references(() => socialVideos.id, { onDelete: "restrict" }),
  /** Origine d'une publication automatique (visuel, avis, fermeture) : jamais deux publications pour la même. */
  sourceKey: text("source_key"),
  networks: text("networks").array().notNull(),
  caption: text("caption").notNull(),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
  /** a_valider, planifie, publie, partiel, echec, annule */
  status: text("status").notNull(),
  imageMime: text("image_mime"),
  image: bytea("image"),
  imageFormat: text("image_format"),
  publicToken: text("public_token").notNull(),
  approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  /** Identifiants et liens rendus par Meta, par réseau. */
  external: jsonb("external").$type<Record<string, { id: string; permalink?: string | null }>>().notNull().default({}),
  /** Statistiques lues chez Meta, par réseau (chaînes d'entiers) ; vide tant que rien n'a été lu. */
  stats: jsonb("stats").$type<Record<string, Record<string, string>>>().notNull().default({}),
  statsAt: timestamp("stats_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("social_posts_cal_idx").on(t.organizationId, t.establishmentId, t.scheduledAt),
  index("social_posts_due_idx").on(t.status, t.scheduledAt),
  index("social_posts_video_idx").on(t.videoId),
  uniqueIndex("social_posts_source_uq").on(t.establishmentId, t.source, t.sourceKey).where(sql`${t.sourceKey} IS NOT NULL`),
  uniqueIndex("social_posts_token_uq").on(t.publicToken),
  check("social_posts_source_ck", sql`${t.source} IN ('manuel', 'menu_du_jour', 'evenement', 'fermeture', 'avis', 'photo', 'campagne')`),
  check("social_posts_kind_ck", sql`${t.kind} IN ('post', 'carrousel', 'story', 'reel') AND cardinality(${t.mediaIds}) <= 10 AND (${t.kind} <> 'carrousel' OR cardinality(${t.mediaIds}) >= 2) AND ((${t.kind} = 'reel') = (${t.videoId} IS NOT NULL))`),
  check("social_posts_status_ck", sql`${t.status} IN ('a_valider', 'planifie', 'publie', 'partiel', 'echec', 'annule')`),
  check("social_posts_networks_ck", sql`${t.networks} <@ ARRAY['instagram','facebook']::text[] AND cardinality(${t.networks}) >= 1`),
  check("social_posts_image_ck", sql`(${t.image} IS NULL) = (${t.imageMime} IS NULL) AND (${t.imageMime} IS NULL OR ${t.imageMime} = 'image/png')`),
  check("social_posts_format_ck", sql`${t.imageFormat} IS NULL OR ${t.imageFormat} IN ('carre', 'portrait', 'facebook', 'story')`),
  check("social_posts_caption_ck", sql`char_length(${t.caption}) BETWEEN 0 AND 2200`),
]);

/* ──────────────── Actualités Google (v0.136, ADR-144) ──────────────── */

/**
 * Réglages des Actualités Google d'un établissement : rythme (jours précis ou N par semaine, à l'heure choisie), sources
 * utilisées par ALTAIR pour préparer les brouillons, bouton d'action par défaut. Publication automatique DÉSACTIVÉE par défaut :
 * l'activer exige Google relié avec une fiche choisie, une organisation réelle et le texte « PUBLIER AUTOMATIQUEMENT ».
 * `updated_by` : personne dont les droits sont relus pour réunir les faits (ventes, avis, Studio).
 */
export const googlePostSettings = pgTable("google_post_settings", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  scheduleMode: text("schedule_mode").notNull().default("per_week"),
  weekdays: integer("weekdays").array().notNull().default(sql`ARRAY[2,5]::integer[]`),
  perWeek: integer("per_week").notNull().default(2),
  postTime: text("post_time").notNull().default("10:00"),
  leadHours: integer("lead_hours").notNull().default(48),
  srcMenu: boolean("src_menu").notNull().default(true),
  srcEvents: boolean("src_events").notNull().default(true),
  srcHours: boolean("src_hours").notNull().default(true),
  srcBestSellers: boolean("src_best_sellers").notNull().default(true),
  srcSeasonal: boolean("src_seasonal").notNull().default(true),
  srcReviews: boolean("src_reviews").notNull().default(true),
  /** v0.280 : photos de la photothèque jointes aux actualités (et actualité « photo » quand la photo porte un vrai titre), jamais deux fois la même avant d'avoir tout utilisé. */
  srcPhotos: boolean("src_photos").notNull().default(true),
  reviewMinRating: integer("review_min_rating").notNull().default(5),
  defaultCtaType: text("default_cta_type"),
  defaultCtaUrl: text("default_cta_url"),
  language: text("language").notNull().default("fr"),
  autopublish: boolean("autopublish").notNull().default(false),
  enabledBy: uuid("enabled_by").references(() => users.id, { onDelete: "set null" }),
  enabledAt: timestamp("enabled_at", { withTimezone: true }),
  confirmation: text("confirmation"),
  pausedReason: text("paused_reason"),
  lastGeneratedAt: timestamp("last_generated_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("google_post_settings_org_idx").on(t.organizationId),
  check("google_post_settings_mode_ck", sql`${t.scheduleMode} IN ('weekdays', 'per_week')`),
  check("google_post_settings_weekdays_ck", sql`cardinality(${t.weekdays}) BETWEEN 1 AND 7 AND ${t.weekdays} <@ ARRAY[1,2,3,4,5,6,7]::integer[]`),
  check("google_post_settings_per_week_ck", sql`${t.perWeek} BETWEEN 1 AND 7`),
  check("google_post_settings_time_ck", sql`${t.postTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  check("google_post_settings_lead_ck", sql`${t.leadHours} BETWEEN 12 AND 168`),
  check("google_post_settings_rating_ck", sql`${t.reviewMinRating} BETWEEN 4 AND 5`),
  check("google_post_settings_cta_ck", sql`${t.defaultCtaType} IS NULL OR ${t.defaultCtaType} IN ('BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL')`),
  check("google_post_settings_autopublish_ck", sql`NOT ${t.autopublish} OR ${t.confirmation} IS NOT NULL`),
]);

/**
 * Actualité Google (publication sur la fiche Google Business Profile) : préparée par ALTAIR (IA ou modèle) ou saisie à la main,
 * validée par une personne ou publiée automatiquement (si activée). `source_key` : jamais deux actualités pour la même origine.
 * `public_token` : adresse non devinable de l'image, lue par Google au moment de la publication.
 */
export const googlePosts = pgTable("google_posts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  source: text("source").notNull(),
  sourceKey: text("source_key"),
  generator: text("generator").notNull(),
  rationale: text("rationale"),
  /** Faits réels à partir desquels ALTAIR a préparé le texte (forme PostFacts de google-posts/rules) ; null pour une saisie à la main. */
  facts: jsonb("facts").$type<Record<string, unknown>>(),
  topicType: text("topic_type").notNull().default("STANDARD"),
  summary: text("summary").notNull(),
  ctaType: text("cta_type"),
  ctaUrl: text("cta_url"),
  eventTitle: text("event_title"),
  eventStartDate: date("event_start_date", { mode: "string" }),
  eventStartTime: text("event_start_time"),
  eventEndDate: date("event_end_date", { mode: "string" }),
  eventEndTime: text("event_end_time"),
  offerCoupon: text("offer_coupon"),
  offerUrl: text("offer_url"),
  offerTerms: text("offer_terms"),
  visualId: uuid("visual_id").references(() => studioVisuals.id, { onDelete: "set null" }),
  /** v0.280 : photo de la photothèque utilisée comme image (rotation sans doublon). */
  photoMediaId: uuid("photo_media_id").references(() => mediaAssets.id, { onDelete: "set null" }),
  image: bytea("image"),
  imageMime: text("image_mime"),
  publicToken: text("public_token").notNull(),
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  lastError: text("last_error"),
  blockedWords: jsonb("blocked_words").$type<string[]>(),
  approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  googleName: text("google_name"),
  googleState: text("google_state"),
  searchUrl: text("search_url"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  aiCostUsd: numeric("ai_cost_usd", { precision: 12, scale: 6 }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("google_posts_due_idx").on(t.status, t.nextAttemptAt),
  index("google_posts_cal_idx").on(t.organizationId, t.establishmentId, t.scheduledFor),
  uniqueIndex("google_posts_source_uq").on(t.establishmentId, t.source, t.sourceKey).where(sql`${t.sourceKey} IS NOT NULL`),
  uniqueIndex("google_posts_token_uq").on(t.publicToken),
  index("google_posts_photo_idx").on(t.photoMediaId, t.establishmentId),
  check("google_posts_source_ck", sql`${t.source} IN ('manuel', 'menu_du_jour', 'evenement', 'horaires', 'meilleures_ventes', 'saison', 'avis', 'photo', 'campagne')`),
  check("google_posts_generator_ck", sql`${t.generator} IN ('ia', 'modele', 'humain')`),
  check("google_posts_topic_ck", sql`${t.topicType} IN ('STANDARD', 'EVENT', 'OFFER')`),
  check("google_posts_status_ck", sql`${t.status} IN ('brouillon', 'planifie', 'publishing', 'publie', 'echec', 'bloque', 'annule', 'expire', 'retire')`),
  check("google_posts_summary_ck", sql`char_length(${t.summary}) BETWEEN 1 AND 1500`),
  check("google_posts_cta_ck", sql`${t.ctaType} IS NULL OR ${t.ctaType} IN ('BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL')`),
  check("google_posts_image_ck", sql`(${t.image} IS NULL) = (${t.imageMime} IS NULL)`),
  check("google_posts_event_start_time_ck", sql`${t.eventStartTime} IS NULL OR ${t.eventStartTime} ~ ${sql.raw(`'${TIME_HHMM_PATTERN}'`)}`),
  check("google_posts_event_end_time_ck", sql`${t.eventEndTime} IS NULL OR ${t.eventEndTime} ~ ${sql.raw(`'${TIME_HHMM_PATTERN}'`)}`),
]);

/**
 * Campagnes de groupe (v0.638, audit Marketing lot 5, MKX-18) : un texte écrit une fois (marqueurs {etablissement},
 * {ville}), une publication « à valider » par établissement (actualité Google et/ou Instagram/Facebook), validée sur place.
 * Le budget est un montant PRÉVU saisi par établissement ; ALTAIR ne dépense rien.
 */
export const groupCampaigns = pgTable("group_campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  googleText: text("google_text"),
  socialCaption: text("social_caption"),
  networks: text("networks").array().notNull().default(sql`'{}'::text[]`),
  mediaId: uuid("media_id").references(() => mediaAssets.id, { onDelete: "set null" }),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  index("group_campaigns_org_idx").on(t.organizationId, t.scheduledAt),
  index("group_campaigns_media_idx").on(t.mediaId),
  index("group_campaigns_created_by_idx").on(t.createdBy),
  check("group_campaigns_title_ck", sql`char_length(${t.title}) BETWEEN 1 AND 80`),
  check("group_campaigns_content_ck", sql`${t.googleText} IS NOT NULL OR ${t.socialCaption} IS NOT NULL`),
]);

export const groupCampaignSites = pgTable("group_campaign_sites", {
  campaignId: uuid("campaign_id").notNull().references(() => groupCampaigns.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  googlePostId: uuid("google_post_id").references(() => googlePosts.id, { onDelete: "set null" }),
  socialPostId: uuid("social_post_id").references(() => socialPosts.id, { onDelete: "set null" }),
  /** Montant prévu (€) pour cet établissement, saisi par le siège ; null = non prévu. */
  budget: numeric("budget", { precision: 19, scale: 2 }),
  /** Pourquoi une partie n'a pas été créée (fiche Google ou Meta non reliée, ville inconnue…). */
  note: text("note"),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.campaignId, t.establishmentId] }),
  index("group_campaign_sites_org_idx").on(t.organizationId, t.establishmentId),
  index("group_campaign_sites_establishment_idx").on(t.establishmentId),
  index("group_campaign_sites_google_post_idx").on(t.googlePostId),
  index("group_campaign_sites_social_post_idx").on(t.socialPostId),
  check("group_campaign_sites_budget_ck", sql`${t.budget} IS NULL OR ${t.budget} >= 0`),
]);

/**
 * Publicité en lecture (v0.639, audit Marketing lot 6) : budget mensuel PRÉVU par établissement et plateforme, et dépenses
 * lues chez la plateforme (Meta : autorisation ads_read, jamais de création ni de dépense par ALTAIR).
 */
export const adBudgets = pgTable("ad_budgets", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  monthlyBudget: numeric("monthly_budget", { precision: 19, scale: 2 }).notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.establishmentId, t.platform] }),
  index("ad_budgets_org_idx").on(t.organizationId),
  index("ad_budgets_updated_by_idx").on(t.updatedBy),
  check("ad_budgets_platform_ck", sql`${t.platform} IN ('meta', 'google')`),
  check("ad_budgets_amount_ck", sql`${t.monthlyBudget} > 0`),
]);

export const adSpendDays = pgTable("ad_spend_days", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  spend: numeric("spend", { precision: 12, scale: 2 }).notNull(),
  currency: text("currency").notNull(),
  impressions: integer("impressions").notNull().default(0),
  clicks: integer("clicks").notNull().default(0),
  reach: integer("reach"),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.establishmentId, t.platform, t.day] }),
  index("ad_spend_days_org_idx").on(t.organizationId, t.day),
  check("ad_spend_days_platform_ck", sql`${t.platform} IN ('meta', 'google')`),
  check("ad_spend_days_spend_ck", sql`${t.spend} >= 0`),
]);

/**
 * Données publiques de contexte (v0.143.0) : météo quotidienne (Météo-France, données climatologiques de base,
 * Licence Ouverte 2.0) et fréquentation hôtelière mensuelle (INSEE, BDM). Données publiques communes à toutes les
 * organisations : aucune donnée d'un restaurant n'y figure, aucune colonne organization_id (ADR-154).
 * `period` = jour (météo) ou premier jour du mois (INSEE).
 */
export const contextObservations = pgTable("context_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  source: text("source").notNull(),
  series: text("series").notNull(),
  period: date("period", { mode: "string" }).notNull(),
  value: numeric("value", { precision: 12, scale: 3 }),
  extra: jsonb("extra").$type<Record<string, string | null>>(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("context_observations_uq").on(t.source, t.series, t.period),
  check("context_observations_source_ck", sql`${t.source} IN ('meteo_france', 'insee')`),
]);

/**
 * Météo du planning (v0.446) : un lieu par position d'établissement (4 décimales, partagé par les établissements voisins,
 * aucune donnée de restaurant). Prévisions MET Norway (lues au plus tôt à l'heure « Expires » donnée par le service) et
 * station Météo-France la plus proche pour les jours passés.
 */
export const weatherPlaces = pgTable("weather_places", {
  place: text("place").primaryKey(),
  lat: numeric("lat", { precision: 8, scale: 4 }).notNull(),
  lng: numeric("lng", { precision: 8, scale: 4 }).notNull(),
  /** Département (75, 2A, 971…) : fichier Météo-France des observations. */
  department: text("department"),
  /** Station Météo-France retenue (NUM_POSTE) et son nom. */
  station: text("station"),
  stationName: text("station_name"),
  forecastFetchedAt: timestamp("forecast_fetched_at", { withTimezone: true }),
  forecastExpiresAt: timestamp("forecast_expires_at", { withTimezone: true }),
  forecastLastModified: text("forecast_last_modified"),
  observedFetchedAt: timestamp("observed_fetched_at", { withTimezone: true }),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  lastError: text("last_error"),
});

/**
 * Météo d'un jour en un lieu (v0.446) : `prevision` (MET Norway) tant que la journée observée n'est pas publiée, puis
 * `observe` (Météo-France, station la plus proche). Températures en °C, pluie en mm ; null = Donnée manquante.
 * `symbol` : pictogramme du jour (code MET Norway, gardé quand l'observation remplace la prévision).
 */
export const weatherDays = pgTable("weather_days", {
  place: text("place").notNull().references(() => weatherPlaces.place, { onDelete: "cascade" }),
  day: date("day", { mode: "string" }).notNull(),
  kind: text("kind").notNull(),
  tMin: numeric("t_min", { precision: 5, scale: 1 }),
  tMax: numeric("t_max", { precision: 5, scale: 1 }),
  rainMm: numeric("rain_mm", { precision: 6, scale: 1 }),
  symbol: text("symbol"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.place, t.day] }),
  check("weather_days_kind_ck", sql`${t.kind} IN ('prevision', 'observe')`),
]);

/** Dernière lecture de chaque source publique (une ligne par source). */
export const contextSources = pgTable("context_sources", {
  source: text("source").primaryKey(),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  rows: integer("rows"),
});

/**
 * Historique des prix d'une offre fournisseur (K-120) : une ligne par prix ou contenu connu (création, modification à la
 * main, mercuriale importée ; reprise de l'existant à la migration). L'offre garde son prix courant.
 */
export const supplierOfferPrices = pgTable("supplier_offer_prices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  offerId: uuid("offer_id").notNull().references(() => supplierOffers.id, { onDelete: "cascade" }),
  priceHt: numeric("price_ht", { precision: 19, scale: 6 }).notNull(),
  contentQuantity: numeric("content_quantity", { precision: 19, scale: 4 }).notNull(),
  contentUnit: text("content_unit").notNull().$type<(typeof PURCHASE_UNIT_CODES)[number]>(),
  effectiveDate: date("effective_date", { mode: "string" }).notNull(),
  source: text("source").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("supplier_offer_prices_offer_idx").on(t.offerId, t.effectiveDate),
  check("supplier_offer_prices_source_ck", sql`${t.source} IN ('manual', 'import', 'migration', 'demande_prix')`),
  check("supplier_offer_prices_price_ck", sql`${t.priceHt} >= 0 AND ${t.contentQuantity} > 0`),
  check("supplier_offer_prices_content_unit_ck", sql`${t.contentUnit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
]);

/**
 * Prix d'achat lus sur les lignes des factures fournisseurs Pennylane (recalculés à chaque synchronisation) : une ligne
 * reliée à un article, quantité et prix HT ramenés à l'unité de stock. Alimente le dernier prix connu, donc le coût des
 * fiches techniques. Copie dérivée : Pennylane reste la comptabilité officielle.
 */
export const pennylaneItemPrices = pgTable("pennylane_item_prices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  recordId: uuid("record_id").notNull().references(() => pennylaneRecords.id, { onDelete: "cascade" }),
  lineIndex: integer("line_index").notNull(),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "cascade" }),
  invoiceDate: date("invoice_date", { mode: "string" }).notNull(),
  supplierName: text("supplier_name"),
  label: text("label").notNull(),
  quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
  unitPriceHt: numeric("unit_price_ht", { precision: 19, scale: 6 }).notNull(),
  /** confirme (correspondance validée), reference, libelle (ressemblance forte). */
  method: text("method").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("pennylane_item_prices_line_uq").on(t.recordId, t.lineIndex),
  index("pennylane_item_prices_item_idx").on(t.organizationId, t.itemId, t.invoiceDate),
  check("pennylane_item_prices_method_ck", sql`${t.method} IN ('confirme', 'reference', 'libelle')`),
  check("pennylane_item_prices_values_ck", sql`${t.quantity} > 0 AND ${t.unitPriceHt} >= 0`),
]);

/**
 * Correspondances confirmées d'un libellé de facture fournisseur (fournisseur + libellé normalisés) vers un article ;
 * article null = « pas un produit stocké » (frais, service…). Apprises une fois, appliquées à toutes les factures suivantes.
 */
export const invoiceLabelLinks = pgTable("invoice_label_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  linkKey: text("link_key").notNull(),
  supplierName: text("supplier_name"),
  label: text("label").notNull(),
  itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("invoice_label_links_key_uq").on(t.organizationId, t.linkKey),
]);

/**
 * Tablettes de l'établissement (v0.154) : borne de pointage ou tablette HACCP appairée depuis l'administration,
 * sans compte de gérant ouvert dessus. La tablette garde un jeton (cookie) dont seule l'empreinte est stockée.
 * Elle agit avec les droits de la personne qui l'a créée, réduits à son usage (pointage ou HACCP).
 */
export const tabletDevices = pgTable("tablet_devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  mode: text("mode").notNull(),
  name: text("name").notNull(),
  /** Photo facultative au pointage (borne seulement). */
  photoOnPunch: boolean("photo_on_punch").notNull().default(false),
  /** Signature au doigt à chaque pointage (borne seulement, v0.176 émargement). */
  signatureOnPunch: boolean("signature_on_punch").notNull().default(false),
  /** Code d'appairage à usage unique (empreinte), valable 15 minutes. */
  pairingCodeHash: text("pairing_code_hash"),
  pairingExpiresAt: timestamp("pairing_expires_at", { withTimezone: true }),
  tokenHash: text("token_hash"),
  pairedAt: timestamp("paired_at", { withTimezone: true }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  /** Tablette HACCP : salarié identifié par son code PIN, pour quelques minutes. */
  operatorEmployeeId: uuid("operator_employee_id").references(() => employees.id, { onDelete: "set null" }),
  operatorTokenHash: text("operator_token_hash"),
  operatorUntil: timestamp("operator_until", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  /**
   * Tablette ou téléphone HACCP ouvert avec le code de l'établissement (v0.193) : compte technique propre à l'appareil,
   * sans mot de passe utilisable et désactivé pour la connexion, qui signe les enregistrements (« Tablette HACCP · Cuisine »).
   */
  serviceUserId: uuid("service_user_id").references(() => users.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("tablet_devices_org_idx").on(t.organizationId, t.establishmentId),
  uniqueIndex("tablet_devices_token_uq").on(t.tokenHash),
  uniqueIndex("tablet_devices_pairing_uq").on(t.pairingCodeHash),
  check("tablet_devices_mode_ck", sql`${t.mode} IN ('pointeuse', 'haccp', 'achats')`),
]);

/** Photo prise par la borne au moment du pointage (facultative), effacée après 31 jours. */
export const clockEventPhotos = pgTable("clock_event_photos", {
  eventId: uuid("event_id").primaryKey().references(() => clockEvents.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  data: bytea("data").notNull(),
  createdAt: createdAt(),
}, (t) => [index("clock_event_photos_org_idx").on(t.organizationId, t.createdAt), check("clock_event_photos_size_ck", sql`octet_length(${t.data}) <= 307200`)]);

/** Signature au doigt sur la borne au moment du pointage (émargement, v0.176) : PNG, responsable seulement, effacée après 31 jours. */
export const clockEventSignatures = pgTable("clock_event_signatures", {
  eventId: uuid("event_id").primaryKey().references(() => clockEvents.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  data: bytea("data").notNull(),
  createdAt: createdAt(),
}, (t) => [index("clock_event_signatures_org_idx").on(t.organizationId, t.createdAt), check("clock_event_signatures_size_ck", sql`octet_length(${t.data}) <= 61440`)]);

/* ──────────────── ALTAIR Mail (v0.160, §14) : boîtes Gmail reliées par OAuth, e-mails reçus et pièces lues ──────────────── */

/**
 * Boîte mail reliée (Gmail par OAuth, lecture seule ; Outlook à venir). Plusieurs boîtes par organisation.
 * Boîte d'un établissement (visible par ceux qui y ont accès) ou de toute l'organisation (établissement null :
 * visible seulement des personnes ayant accès à tous les établissements). Jetons chiffrés (secret-box), jamais affichés.
 * Déconnexion : la boîte et tout ce qui en a été lu sont effacés (cascade) ; les copies déjà classées ailleurs restent.
 */
export const mailAccounts = pgTable("mail_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  /** gmail (outlook à venir). */
  provider: text("provider").notNull().default("gmail"),
  email: text("email").notNull(),
  /** connected, error (reliez à nouveau ou nouvel essai), disabled. */
  status: text("status").notNull().default("connected"),
  secretEnc: text("secret_enc"),
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  /** Date (ms) du plus récent e-mail lu : la lecture suivante repart de là (avec une marge). */
  cursorMs: text("cursor_ms"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  lastError: text("last_error"),
  connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("mail_accounts_email_uq").on(t.organizationId, t.provider, sql`lower(${t.email})`),
  check("mail_accounts_provider_ck", sql`${t.provider} IN ('gmail', 'outlook')`),
  check("mail_accounts_status_ck", sql`${t.status} IN ('connected', 'error', 'disabled')`),
  check("mail_accounts_failures_ck", sql`${t.consecutiveFailures} >= 0`),
]);

/** E-mail reçu dans une boîte reliée (copie en lecture : rien n'est modifié ni supprimé dans Gmail). */
export const mailMessages = pgTable("mail_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  accountId: uuid("account_id").notNull().references(() => mailAccounts.id, { onDelete: "cascade" }),
  externalId: text("external_id").notNull(),
  threadId: text("thread_id"),
  fromName: text("from_name"),
  fromEmail: text("from_email"),
  toText: text("to_text"),
  subject: text("subject"),
  snippet: text("snippet"),
  /** Texte de l'e-mail (partie texte, ou HTML réduit au texte), tronqué ; affiché comme du texte, jamais comme du HTML. */
  bodyText: text("body_text"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  /** facture, devis, attestation, reservation, commande, autre (règles fixes, mail/classify.ts). */
  category: text("category").notNull().default("autre"),
  attachmentCount: integer("attachment_count").notNull().default(0),
  /** Ouvert dans ALTAIR (pas dans Gmail). */
  readAt: timestamp("read_at", { withTimezone: true }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("mail_messages_ext_uq").on(t.accountId, t.externalId),
  index("mail_messages_org_idx").on(t.organizationId, t.receivedAt),
  check("mail_messages_category_ck", sql`${t.category} IN ('facture', 'devis', 'attestation', 'reservation', 'commande', 'autre')`),
]);

/**
 * Pièce jointe gardée (PDF ou photo, 4,5 Mo au plus) d'un e-mail : facture, devis ou attestation détectés.
 * Montants lus dans le PDF (Factur-X ou texte, sans IA) ; à vérifier par une personne avant tout usage.
 */
export const mailDocuments = pgTable("mail_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").notNull().references(() => mailMessages.id, { onDelete: "cascade" }),
  /** Établissement retenu (boîte de l'établissement, facture Pennylane rapprochée, ou choisi à la vérification). */
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "set null" }),
  partId: text("part_id").notNull(),
  fileName: text("file_name"),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  data: bytea("data").notNull(),
  sha256: text("sha256").notNull(),
  /** facture, devis, attestation, autre. */
  kind: text("kind").notNull(),
  extracted: jsonb("extracted"),
  supplierName: text("supplier_name"),
  siret: text("siret"),
  invoiceNumber: text("invoice_number"),
  invoiceDate: date("invoice_date", { mode: "string" }),
  amountHt: money("amount_ht"),
  amountTtc: money("amount_ttc"),
  /** a_verifier, verifiee, classee, ignoree. */
  status: text("status").notNull().default("a_verifier"),
  supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  pennylaneRecordId: uuid("pennylane_record_id").references(() => pennylaneRecords.id, { onDelete: "set null" }),
  /** Panne en attente de facture proposée (même réparateur, devis validé). */
  suggestedIssueId: uuid("suggested_issue_id").references(() => maintenanceIssues.id, { onDelete: "set null" }),
  matchReason: text("match_reason"),
  businessDocumentId: uuid("business_document_id").references(() => businessDocuments.id, { onDelete: "set null" }),
  maintenanceInvoiceId: uuid("maintenance_invoice_id").references(() => maintenanceInvoices.id, { onDelete: "set null" }),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("mail_documents_part_uq").on(t.messageId, t.partId),
  index("mail_documents_org_idx").on(t.organizationId, t.status, t.createdAt),
  check("mail_documents_kind_ck", sql`${t.kind} IN ('facture', 'devis', 'attestation', 'autre')`),
  check("mail_documents_status_ck", sql`${t.status} IN ('a_verifier', 'verifiee', 'classee', 'ignoree')`),
  check("mail_documents_size_ck", sql`${t.size} <= 4718592`),
]);

/**
 * Modèles de réponse automatique (v0.169) : pour une catégorie d'e-mail reçu (et un mot facultatif), ALTAIR prépare un
 * brouillon de réponse. Rien n'est envoyé sans clic « Envoyer » d'une personne (mail.manage).
 */
export const mailReplyTemplates = pgTable("mail_reply_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category").notNull(),
  keyword: text("keyword"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
}, (t) => [
  index("mail_reply_templates_org_idx").on(t.organizationId),
  check("mail_reply_templates_category_ck", sql`${t.category} IN ('facture', 'devis', 'attestation', 'reservation', 'commande', 'autre')`),
]);

/** Brouillons de réponse préparés (v0.169) : à valider, envoyés (par la boîte d'envoi d'ALTAIR) ou écartés. Un seul par e-mail reçu. */
export const mailReplyDrafts = pgTable("mail_reply_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  accountId: uuid("account_id").notNull().references(() => mailAccounts.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").notNull().references(() => mailMessages.id, { onDelete: "cascade" }),
  templateId: uuid("template_id").references(() => mailReplyTemplates.id, { onDelete: "set null" }),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull().default("a_valider"),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  outboxId: uuid("outbox_id"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("mail_reply_drafts_message_uq").on(t.messageId),
  index("mail_reply_drafts_org_idx").on(t.organizationId, t.status, t.createdAt),
  check("mail_reply_drafts_status_ck", sql`${t.status} IN ('a_valider', 'envoye', 'ecarte')`),
]);

/* ──────────────── Registres et administration (v0.162) ──────────────── */

/**
 * Registres de conformité sans papier : EPI remis, exercices d'évacuation incendie, contrôles réglementaires réels,
 * attestations de vigilance des fournisseurs. Jamais supprimés : une ligne erronée est annulée avec un motif.
 * Les formations par salarié sont tenues par le module Équipe (employee_trainings).
 */
export const registerEntries = pgTable("register_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  /** Type précis dans le registre (code de src/lib/admin/registers.ts) : type d'EPI, type de contrôle… */
  topic: text("topic").notNull(),
  title: text("title").notNull(),
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
  supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  /** Organisme de contrôle, prestataire, formateur, fournisseur de l'attestation… */
  organism: text("organism"),
  performedOn: date("performed_on", { mode: "string" }).notNull(),
  /** Prochaine échéance (proposée par ALTAIR selon la périodicité à valider, modifiable). */
  nextDueOn: date("next_due_on", { mode: "string" }),
  quantity: integer("quantity"),
  size: text("size"),
  /** Contrôle ou exercice : conforme, avec réserves, non conforme. */
  result: text("result"),
  participants: integer("participants"),
  durationMinutes: integer("duration_minutes"),
  observations: text("observations"),
  documentId: uuid("document_id").references(() => businessDocuments.id, { onDelete: "set null" }),
  /** saisie : à la main ; document : créé tout seul depuis un document rangé (source_ref = id du document). */
  source: text("source").notNull().default("saisie"),
  sourceRef: text("source_ref"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
}, (t) => [
  index("register_entries_est_idx").on(t.organizationId, t.establishmentId, t.kind, t.performedOn),
  uniqueIndex("register_entries_source_uq").on(t.organizationId, t.kind, t.sourceRef).where(sql`${t.sourceRef} IS NOT NULL`),
  check("register_entries_kind_ck", sql`${t.kind} IN ('epi', 'exercice_incendie', 'controle', 'vigilance')`),
  check("register_entries_result_ck", sql`${t.result} IS NULL OR ${t.result} IN ('conforme', 'reserves', 'non_conforme')`),
  check("register_entries_source_ck", sql`${t.source} IN ('saisie', 'document')`),
  check("register_entries_due_ck", sql`${t.nextDueOn} IS NULL OR ${t.nextDueOn} >= ${t.performedOn}`),
  check("register_entries_counts_ck", sql`(${t.quantity} IS NULL OR ${t.quantity} BETWEEN 1 AND 1000) AND (${t.participants} IS NULL OR ${t.participants} BETWEEN 0 AND 10000) AND (${t.durationMinutes} IS NULL OR ${t.durationMinutes} BETWEEN 1 AND 1440)`),
  check("register_entries_cancel_ck", sql`${t.cancelledAt} IS NULL OR (${t.cancelledBy} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`),
]);

/**
 * Registre des immobilisations et contrats de crédit-bail ou de location financière (v0.162).
 * Amortissement linéaire indicatif calculé par ALTAIR (src/lib/admin/assets.ts) : le tableau officiel reste celui de l'expert-comptable.
 */
export const fixedAssets = pgTable("fixed_assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  category: text("category").notNull(),
  financing: text("financing").notNull(),
  acquiredOn: date("acquired_on", { mode: "string" }).notNull(),
  /** Achat : coût d'acquisition HT ; crédit-bail : valeur d'origine du bien si connue. */
  amountHt: money("amount_ht"),
  usefulLifeMonths: integer("useful_life_months"),
  supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  purchaseInvoiceId: uuid("purchase_invoice_id").references(() => purchaseInvoices.id, { onDelete: "set null" }),
  /** Facture fournisseur lue dans Pennylane d'où vient l'immobilisation (proposée automatiquement). */
  pennylaneRecordId: uuid("pennylane_record_id").references(() => pennylaneRecords.id, { onDelete: "set null" }),
  documentId: uuid("document_id").references(() => businessDocuments.id, { onDelete: "set null" }),
  leaseMonthlyHt: money("lease_monthly_ht"),
  leaseEndOn: date("lease_end_on", { mode: "string" }),
  /** Option d'achat en fin de crédit-bail (HT). */
  leaseResidualHt: money("lease_residual_ht"),
  disposedOn: date("disposed_on", { mode: "string" }),
  disposalReason: text("disposal_reason"),
  notes: text("notes"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
}, (t) => [
  index("fixed_assets_est_idx").on(t.organizationId, t.establishmentId),
  uniqueIndex("fixed_assets_invoice_uq").on(t.purchaseInvoiceId).where(sql`${t.purchaseInvoiceId} IS NOT NULL`),
  uniqueIndex("fixed_assets_pennylane_uq").on(t.pennylaneRecordId).where(sql`${t.pennylaneRecordId} IS NOT NULL`),
  check("fixed_assets_category_ck", sql`${t.category} IN ('materiel_cuisine', 'mobilier', 'informatique', 'agencement', 'vehicule', 'autre')`),
  check("fixed_assets_financing_ck", sql`${t.financing} IN ('achat', 'credit_bail', 'location_financiere')`),
  check("fixed_assets_purchase_ck", sql`${t.financing} <> 'achat' OR (${t.amountHt} IS NOT NULL AND ${t.amountHt} > 0 AND ${t.usefulLifeMonths} IS NOT NULL)`),
  check("fixed_assets_lease_ck", sql`${t.financing} = 'achat' OR (${t.leaseMonthlyHt} IS NOT NULL AND ${t.leaseMonthlyHt} > 0 AND ${t.leaseEndOn} IS NOT NULL AND ${t.leaseEndOn} > ${t.acquiredOn})`),
  check("fixed_assets_life_ck", sql`${t.usefulLifeMonths} IS NULL OR ${t.usefulLifeMonths} BETWEEN 1 AND 600`),
  check("fixed_assets_amounts_ck", sql`(${t.amountHt} IS NULL OR ${t.amountHt} >= 0) AND (${t.leaseResidualHt} IS NULL OR ${t.leaseResidualHt} >= 0)`),
  check("fixed_assets_disposal_ck", sql`${t.disposedOn} IS NULL OR (${t.disposedOn} >= ${t.acquiredOn} AND ${t.disposalReason} IS NOT NULL)`),
]);

/** Contrôle qualité d'un plat au passe (v0.162) : grammage pesé, dressage, photo. Jamais modifié ni supprimé. */
export const dishQualityChecks = pgTable("dish_quality_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  checkedBy: uuid("checked_by").notNull().references(() => users.id),
  weightG: integer("weight_g"),
  /** Cible et tolérance au moment du contrôle (la fiche peut changer ensuite). */
  targetWeightG: integer("target_weight_g"),
  tolerancePct: smallint("tolerance_pct"),
  platingOk: boolean("plating_ok").notNull(),
  temperatureOk: boolean("temperature_ok"),
  conform: boolean("conform").notNull(),
  comment: text("comment"),
  photo: bytea("photo"),
  photoMime: text("photo_mime"),
  createdAt: createdAt(),
}, (t) => [
  index("dish_quality_checks_est_idx").on(t.organizationId, t.establishmentId, t.checkedAt),
  index("dish_quality_checks_recipe_idx").on(t.recipeId, t.checkedAt),
  check("dish_quality_checks_weight_ck", sql`(${t.weightG} IS NULL OR ${t.weightG} BETWEEN 1 AND 20000) AND (${t.targetWeightG} IS NULL OR ${t.targetWeightG} BETWEEN 1 AND 20000)`),
]);

/** Liste d'attente des réservations (v0.162) : une place libérée est proposée automatiquement. */
export const reservationWaitlist = pgTable("reservation_waitlist", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  day: date("day", { mode: "string" }).notNull(),
  timeFrom: text("time_from").notNull(),
  timeTo: text("time_to").notNull(),
  covers: integer("covers").notNull(),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  note: text("note"),
  status: text("status").notNull().default("en_attente"),
  /** Place proposée : quand, et quelle annulation l'a libérée. */
  offeredAt: timestamp("offered_at", { withTimezone: true }),
  offeredFromReservationId: uuid("offered_from_reservation_id").references(() => reservations.id, { onDelete: "set null" }),
  offeredTime: text("offered_time"),
  reservationId: uuid("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closeReason: text("close_reason"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("reservation_waitlist_day_idx").on(t.organizationId, t.establishmentId, t.day),
  check("reservation_waitlist_status_ck", sql`${t.status} IN ('en_attente', 'proposee', 'convertie', 'annulee')`),
  check("reservation_waitlist_covers_ck", sql`${t.covers} BETWEEN 1 AND 500`),
  check("reservation_waitlist_time_ck", sql`${t.timeFrom} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.timeTo} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.timeTo} >= ${t.timeFrom}`),
  check("reservation_waitlist_contact_ck", sql`${t.phone} IS NOT NULL OR ${t.email} IS NOT NULL`),
  check("reservation_waitlist_offered_time_ck", sql`${t.offeredTime} IS NULL OR ${t.offeredTime} ~ ${sql.raw(`'${TIME_HHMM_PATTERN}'`)}`),
]);

/* ──────────────── Médiathèque (v0.164) ──────────────── */

/**
 * Photo de la médiathèque : plats, salle, équipe, ambiance. Alimentée seule par les photos des fiches techniques
 * (source « fiche », reliée à la fiche) et par les photos posées dans le Studio (source « studio ») ; l'envoi direct
 * reste possible (source « upload »). Une même image (empreinte SHA-256) n'est gardée qu'une fois par organisation.
 * `establishment_id` NULL = commune à tous les établissements (les fiches techniques sont communes).
 * `used_count` / `last_used_at` : réemplois par le Studio (base de l'anti-répétition des publications).
 */
export const mediaAssets = pgTable("media_assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
  /** Photo d'un produit acheté déposée par le restaurant (v0.208) : remplace la photo trouvée automatiquement. */
  itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  source: text("source").notNull().default("upload"),
  mime: text("mime").notNull(),
  data: bytea("data").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  usedCount: integer("used_count").notNull().default(0),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("media_assets_org_idx").on(t.organizationId, t.createdAt),
  index("media_assets_recipe_idx").on(t.recipeId),
  index("media_assets_item_idx").on(t.itemId),
  uniqueIndex("media_assets_hash_uq").on(t.organizationId, t.sha256),
  check("media_assets_source_ck", sql`${t.source} IN ('upload', 'fiche', 'studio', 'produit')`),
  check("media_assets_mime_ck", sql`${t.mime} IN ('image/jpeg', 'image/png', 'image/webp')`),
  check("media_assets_size_ck", sql`${t.size} BETWEEN 1 AND 5242880`),
  check("media_assets_title_ck", sql`char_length(${t.title}) BETWEEN 1 AND 120`),
]);

/* ──────────────── Commissions des plateformes et redevances (v0.163, FIN-FEES-001) ──────────────── */

/**
 * Règle de commission d'une plateforme (Uber Eats, Deliveroo, TheFork…) ou de redevance de franchise : taux appliqué aux
 * ventes de l'établissement (toutes, ou celles d'un canal et/ou d'un moyen de paiement), plus un forfait mensuel éventuel.
 * Le résultat estimé en tire chaque jour une charge « estimée » ; une charge réelle du même poste (facture, Pennylane,
 * saisie) sur la même période la remplace. Archivée, jamais supprimée.
 */
export const establishmentFeeRules = pgTable("establishment_fee_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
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
}, (t) => [
  index("establishment_fee_rules_est_idx").on(t.organizationId, t.establishmentId),
  check("establishment_fee_rules_kind_ck", sql`${t.kind} IN ('plateforme', 'franchise')`),
  check("establishment_fee_rules_basis_ck", sql`${t.basis} IN ('ttc', 'ht')`),
  check("establishment_fee_rules_rate_ck", sql`${t.ratePct} >= 0 AND ${t.ratePct} < 100`),
  check("establishment_fee_rules_fixed_ck", sql`${t.fixedMonthlyHt} IS NULL OR ${t.fixedMonthlyHt} >= 0`),
  check("establishment_fee_rules_channel_ck", sql`${t.matchChannel} IS NULL OR ${t.matchChannel} IN ('sur_place', 'emporter', 'livraison', 'click_collect', 'autre')`),
  check("establishment_fee_rules_dates_ck", sql`${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom}`),
  check("establishment_fee_rules_label_ck", sql`char_length(${t.label}) BETWEEN 1 AND 80`),
]);

/**
 * Demandes de prix à plusieurs fournisseurs (v0.165, FIN-PURCH-RFQ) : une liste de produits et de quantités envoyée à
 * plusieurs fournisseurs ; chacun répond en ligne par un lien personnel (ou l'acheteur saisit la réponse reçue par
 * téléphone) ; le comparatif retient le moins cher par ligne ou au total, puis crée les bons de commande en brouillon.
 */
export const priceRequests = pgTable("price_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  number: text("number").notNull(),
  title: text("title").notNull(),
  replyBy: date("reply_by").notNull(),
  neededBy: date("needed_by"),
  note: text("note"),
  /** brouillon → envoyee → attribuee (bons créés) ; annulee. */
  status: text("status").notNull().default("brouillon"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  awardedAt: timestamp("awarded_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("price_requests_number_uq").on(t.organizationId, t.number),
  index("price_requests_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
  check("price_requests_status_ck", sql`${t.status} IN ('brouillon', 'envoyee', 'attribuee', 'annulee')`),
]);

/** Ligne demandée : quantité en colis si le produit a un conditionnement, sinon en unité de stock (comme un bon de commande). */
export const priceRequestLines = pgTable("price_request_lines", {
  /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull().references(() => priceRequests.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  itemId: uuid("item_id").notNull().references(() => purchaseItems.id, { onDelete: "restrict" }),
  label: text("label").notNull(),
  unit: text("unit").notNull().$type<(typeof PURCHASE_UNIT_CODES)[number]>(),
  amount: numeric("amount", { precision: 19, scale: 4 }).notNull(),
  packSize: numeric("pack_size", { precision: 19, scale: 4 }),
  packLabel: text("pack_label"),
}, (t) => [
  uniqueIndex("price_request_lines_item_uq").on(t.requestId, t.itemId),
  check("price_request_lines_amount_ck", sql`${t.amount} > 0`),
  check("price_request_lines_unit_ck", sql`${t.unit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
]);

/** Fournisseur consulté : lien personnel (empreinte seule), réponse et origine (en ligne ou saisie par l'acheteur). */
export const priceRequestSuppliers = pgTable("price_request_suppliers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull().references(() => priceRequests.id, { onDelete: "cascade" }),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "restrict" }),
  tokenHash: text("token_hash"),
  emailed: boolean("emailed").notNull().default(false),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
  answeredVia: text("answered_via"),
  answeredName: text("answered_name"),
  answerNote: text("answer_note"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("price_request_suppliers_uq").on(t.requestId, t.supplierId),
  uniqueIndex("price_request_suppliers_token_uq").on(t.tokenHash),
  check("price_request_suppliers_via_ck", sql`${t.answeredVia} IS NULL OR ${t.answeredVia} IN ('en_ligne', 'saisie')`),
]);

/** Prix proposé par un fournisseur pour une ligne, HT par unité de stock ; null = ne peut pas fournir. */
export const priceRequestOffers = pgTable("price_request_offers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  requestSupplierId: uuid("request_supplier_id").notNull().references(() => priceRequestSuppliers.id, { onDelete: "cascade" }),
  lineId: uuid("line_id").notNull().references(() => priceRequestLines.id, { onDelete: "cascade" }),
  unitPriceHt: numeric("unit_price_ht", { precision: 19, scale: 6 }),
  /** Ligne retenue à l'attribution (bon de commande créé chez ce fournisseur). */
  awarded: boolean("awarded").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("price_request_offers_uq").on(t.requestSupplierId, t.lineId),
  check("price_request_offers_price_ck", sql`${t.unitPriceHt} IS NULL OR ${t.unitPriceHt} >= 0`),
]);

/**
 * Commande groupée (v0.166) : une seule commande chez un fournisseur pour plusieurs établissements, répartie en un bon
 * par établissement (lignes, réception, facture et stock propres à chacun). Les frais de livraison de la commande
 * unique sont répartis au prorata des montants de chaque établissement. Envoi consolidé : un seul message au fournisseur.
 */
export const purchaseOrderGroups = pgTable("purchase_order_groups", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "restrict" }),
  number: text("number"),
  expectedDate: date("expected_date").notNull(),
  comment: text("comment"),
  status: text("status").notNull().default("draft"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("purchase_order_groups_number_uq").on(t.organizationId, t.number),
  check("purchase_order_groups_status_ck", sql`${t.status} IN ('draft', 'sent', 'cancelled')`),
]);

/**
 * Événements pris en compte dans les prévisions (v0.166, FIN-FORECAST-005) : salon, concert, match, travaux, ou période de
 * vacances corrigée à la main. Effet attendu facultatif en % du CA (null = signalé sans correction). Jours fériés et vacances
 * scolaires officielles ne sont pas stockés : ils sont calculés (src/lib/forecast/calendar.ts).
 */
export const forecastEvents = pgTable("forecast_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** null = tous les établissements de l'organisation. */
  establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  fromDay: date("from_day", { mode: "string" }).notNull(),
  toDay: date("to_day", { mode: "string" }).notNull(),
  /** Effet attendu sur le CA HT, en % (ex. 25 = +25 %, -40 = -40 %) ; null = non chiffré. */
  impactPct: numeric("impact_pct", { precision: 6, scale: 2 }),
  note: text("note"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("forecast_events_org_idx").on(t.organizationId, t.fromDay),
  check("forecast_events_range_ck", sql`${t.toDay} >= ${t.fromDay} AND ${t.toDay} - ${t.fromDay} <= 92`),
  check("forecast_events_impact_ck", sql`${t.impactPct} IS NULL OR (${t.impactPct} >= -100 AND ${t.impactPct} <= 500)`),
]);

/** Première détection d'une situation par une règle avec délai (v0.167) : signalée seulement si elle dure encore après le délai. */
export const automationPending = pgTable("automation_pending", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  ruleId: uuid("rule_id").notNull().references(() => automationRules.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  itemKey: text("item_key").notNull(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
}, (t) => [primaryKey({ columns: [t.ruleId, t.userId, t.itemKey] }), index("automation_pending_org_idx").on(t.organizationId)]);

/**
 * Situations à valider avant envoi (v0.167) : une règle avec « validation » les dépose ici pour la personne chargée de valider ;
 * une fois validée, chaque destinataire est prévenu (avec ses propres droits). Refus : motif obligatoire. Jamais supprimées.
 */
export const automationApprovals = pgTable("automation_approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  ruleId: uuid("rule_id").notNull().references(() => automationRules.id, { onDelete: "cascade" }),
  approverId: uuid("approver_id").notNull().references(() => users.id),
  day: date("day", { mode: "string" }).notNull(),
  itemKey: text("item_key").notNull(),
  title: text("title").notNull(),
  detail: text("detail"),
  href: text("href"),
  status: text("status").notNull().default("pending"),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  reason: text("reason"),
  delivered: integer("delivered").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("automation_approvals_once_uq").on(t.ruleId, t.day, t.itemKey),
  index("automation_approvals_org_idx").on(t.organizationId, t.status, t.createdAt),
  check("automation_approvals_status_ck", sql`${t.status} IN ('pending', 'approved', 'rejected')`),
  check("automation_approvals_reason_ck", sql`${t.status} <> 'rejected' OR ${t.reason} IS NOT NULL`),
]);

/**
 * Challenges commerciaux des serveurs (v0.167, §12) : indicateur, mots-clés produits et familles, période, récompenses saisies
 * (texte, traitement social à valider par l'expert-comptable) et objectif collectif. Le classement est calculé depuis les ventes ;
 * à la clôture (lendemain de la fin), il est figé dans `results` (historique et records).
 */
export const salesChallenges = pgTable("sales_challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  preset: text("preset").notNull().default("perso"),
  metric: text("metric").notNull(),
  keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
  categories: jsonb("categories").$type<string[]>().notNull().default([]),
  fromDay: date("from_day", { mode: "string" }).notNull(),
  toDay: date("to_day", { mode: "string" }).notNull(),
  rewards: jsonb("rewards").$type<{ rank: number; label: string }[]>().notNull().default([]),
  targetValue: numeric("target_value", { precision: 14, scale: 3 }),
  results: jsonb("results").$type<{ rank: number | null; label: string; employeeId: string | null; employeeName: string | null; score: string | null; reward: string | null }[]>(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("sales_challenges_org_idx").on(t.organizationId, t.establishmentId, t.toDay),
  check("sales_challenges_metric_ck", sql`${t.metric} IN ('quantite', 'ca_ht', 'ca_heure')`),
  check("sales_challenges_range_ck", sql`${t.toDay} >= ${t.fromDay} AND ${t.toDay} - ${t.fromDay} <= 366`),
  check("sales_challenges_target_ck", sql`${t.targetValue} IS NULL OR ${t.targetValue} > 0`),
]);

/* ──────────────── Étiquettes cuisine et repas du personnel (v0.170) ──────────────── */

/** Ingrédient imprimé sur une étiquette (liste INCO) : allergènes « contient » de l'ingrédient, sous-ingrédients d'une préparation. */
export type KitchenLabelIngredient = { name: string; allergens: string[]; parts?: KitchenLabelIngredient[] };

/**
 * Étiquette cuisine imprimée : préparation maison (DLC + liste INCO), produit entamé (DLC secondaire) ou plat témoin.
 * N° de lot interne attribué automatiquement (L-AAMMJJ-NN, unique par établissement). Jamais modifiée : annulation avec motif.
 * Production et entame créent aussi l'étiquette de traçabilité (trace_labels) pour le rappel des DLC et la recherche de lot.
 */
export const kitchenLabels = pgTable("kitchen_labels", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(),
  recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
  itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "set null" }),
  productLabel: text("product_label").notNull(),
  lotNumber: text("lot_number").notNull(),
  supplierLot: text("supplier_lot"),
  producedAt: timestamp("produced_at", { withTimezone: true }).notNull(),
  dlc: date("dlc", { mode: "string" }).notNull(),
  /** Date d'origine du fabricant (entame, décongélation) : la date imprimée ne la dépasse jamais (sauf DDM déjà passée). */
  originalDlc: date("original_dlc", { mode: "string" }),
  /** Nature de la date d'origine (v0.399) : dlc (sécurité) ou ddm (qualité) ; null = non précisée (DLC). */
  originalDateKind: text("original_date_kind"),
  shelfLifeDays: smallint("shelf_life_days").notNull(),
  service: text("service"),
  quantity: text("quantity"),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  allergenTraces: text("allergen_traces").array().notNull().default(sql`'{}'::text[]`),
  ingredients: jsonb("ingredients").$type<KitchenLabelIngredient[]>().notNull().default([]),
  storageNote: text("storage_note"),
  format: text("format").notNull(),
  copies: smallint("copies").notNull().default(1),
  traceLabelId: uuid("trace_label_id").references(() => traceLabels.id, { onDelete: "set null" }),
  printedBy: uuid("printed_by").notNull().references(() => users.id),
  /** Préparateur imprimé sur l'étiquette (v0.319) : choisi sur la tablette HACCP partagée ; vide = la personne connectée. */
  preparedBy: text("prepared_by"),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("kitchen_labels_est_idx").on(t.organizationId, t.establishmentId, t.producedAt),
  uniqueIndex("kitchen_labels_lot_uq").on(t.establishmentId, t.lotNumber),
  check("kitchen_labels_kind_ck", sql`${t.kind} IN ('production', 'ouverture', 'temoin', 'decongelation')`),
  check("kitchen_labels_date_kind_ck", sql`${t.originalDateKind} IS NULL OR ${t.originalDateKind} IN ('dlc', 'ddm')`),
  check("kitchen_labels_format_ck", sql`${t.format} IN ('62x29', '62x100', '102x152')`),
  check("kitchen_labels_copies_ck", sql`${t.copies} BETWEEN 1 AND 50 AND ${t.shelfLifeDays} BETWEEN 0 AND 90`),
  check("kitchen_labels_service_ck", sql`${t.service} IS NULL OR ${t.service} IN ('midi', 'soir')`),
]);

/**
 * Repas du personnel saisi depuis la fiche technique du plat : offert, au coût de revient ou à prix libre, par bénéficiaire.
 * Coût matière et valeur forfaitaire du repas (paramètres de masse salariale) figés à la saisie. Annulation avec motif.
 */
export const staffMeals = pgTable("staff_meals", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  mealDate: date("meal_date", { mode: "string" }).notNull(),
  service: text("service"),
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "restrict" }),
  /** Bénéficiaire hors équipe (stagiaire, livreur, invité) : nom libre, pas d'avantage en nature calculé. */
  beneficiaryName: text("beneficiary_name"),
  recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
  dishLabel: text("dish_label").notNull(),
  portions: numeric("portions", { precision: 10, scale: 2 }).notNull().default("1"),
  pricing: text("pricing").notNull(),
  /** Coût matière d'une portion au dernier prix d'achat, à la saisie ; null = coût inconnu. */
  unitCost: numeric("unit_cost", { precision: 19, scale: 6 }),
  totalCost: money("total_cost"),
  amountPaid: money("amount_paid").notNull().default("0"),
  /** Valeur forfaitaire du repas en vigueur ce jour-là (paramètres de masse salariale) ; null = non renseignée. */
  mealValue: numeric("meal_value", { precision: 19, scale: 4 }),
  comment: text("comment"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("staff_meals_est_idx").on(t.organizationId, t.establishmentId, t.mealDate),
  index("staff_meals_emp_idx").on(t.employeeId, t.mealDate),
  check("staff_meals_pricing_ck", sql`${t.pricing} IN ('offert', 'cout', 'prix_libre')`),
  check("staff_meals_beneficiary_ck", sql`(${t.employeeId} IS NULL) <> (${t.beneficiaryName} IS NULL)`),
  check("staff_meals_amounts_ck", sql`${t.portions} > 0 AND ${t.portions} <= 20 AND ${t.amountPaid} >= 0 AND (${t.pricing} <> 'offert' OR ${t.amountPaid} = 0)`),
  check("staff_meals_service_ck", sql`${t.service} IS NULL OR ${t.service} IN ('midi', 'soir')`),
]);

/**
 * Photos de produits trouvées sur Wikipédia (v0.234) : gardées en base, une fois pour toutes, au lieu d'être
 * retéléchargées après chaque mise en ligne. Table commune à tous les restaurants (aucune donnée de restaurant :
 * seul le mot reconnu, « tomate »). Sans photo libre trouvée : data nul, nouvel essai après un jour.
 */
export const productPhotos = pgTable("product_photos", {
  word: text("word").primaryKey(),
  data: bytea("data"),
  mime: text("mime"),
  source: text("source"),
  credit: jsonb("credit").$type<{ author: string; license: string; licenseUrl: string | null; file: string }>(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  /** Photo détourée (fond transparent, PNG, v0.239) ; servie à la place de l'originale, gardée pour revenir en arrière. */
  cutout: bytea("cutout"),
  /** Détourage tenté : avec `cutout` null, la photo s'y prêtait mal (originale gardée). */
  cutoutAt: timestamp("cutout_at", { withTimezone: true }),
});

/**
 * Thermomètres de l'établissement (v0.399) : vérifiés chaque mois dans l'eau glacée (0 °C). Jamais supprimés : retirés
 * (archived_at) en gardant leurs vérifications. `last_reminder_at` évite de renvoyer le rappel plus d'une fois par semaine.
 */
export const haccpThermometers = pgTable("haccp_thermometers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("sonde"),
  lastReminderAt: timestamp("last_reminder_at", { withTimezone: true }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("haccp_thermometers_est_idx").on(t.organizationId, t.establishmentId),
  index("haccp_thermometers_establishment_idx").on(t.establishmentId),
  check("haccp_thermometers_kind_ck", sql`${t.kind} IN ('sonde', 'infrarouge', 'enceinte')`),
]);

/**
 * Vérification d'un thermomètre dans l'eau glacée (v0.399) : valeur lue, écart à 0 °C, conforme si |écart| ≤ 1 °C.
 * Hors tolérance : ce que l'équipe a fait (retiré, recalé, remplacé) est obligatoire. Jamais modifiée : annulation avec motif.
 */
export const thermometerChecks = pgTable("thermometer_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "restrict" }),
  thermometerId: uuid("thermometer_id").notNull().references(() => haccpThermometers.id, { onDelete: "restrict" }),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  measured: numeric("measured", { precision: 5, scale: 1 }).notNull(),
  deviation: numeric("deviation", { precision: 5, scale: 1 }).notNull(),
  conform: boolean("conform").notNull(),
  action: text("action"),
  comment: text("comment"),
  /** Personne qui a fait la vérification (prénom et initiale) sur la tablette partagée ; vide = l'auteur connecté. */
  performedBy: text("performed_by"),
  recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("thermometer_checks_est_idx").on(t.organizationId, t.establishmentId, t.checkedAt),
  index("thermometer_checks_thermo_idx").on(t.thermometerId, t.checkedAt),
  index("thermometer_checks_establishment_idx").on(t.establishmentId),
  check("thermometer_checks_action_ck", sql`${t.conform} OR ${t.action} IN ('retire', 'recale', 'remplace')`),
  check("thermometer_checks_action_value_ck", sql`${t.action} IS NULL OR ${t.action} IN ('retire', 'recale', 'remplace')`),
]);

/**
 * Résumé Achats du lundi (lot 6, 13/12/2026) : une ligne par organisation et par semaine écoulée (lundi), pour n'envoyer
 * qu'une fois. Les destinataires sont les membres qui l'ont demandé (centre de notifications, sujet « resume_achats »).
 */
export const purchasingWeeklyDigests = pgTable("purchasing_weekly_digests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  weekFrom: date("week_from", { mode: "string" }).notNull(),
  recipients: integer("recipients").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("purchasing_weekly_digests_uq").on(t.organizationId, t.weekFrom), check("purchasing_weekly_digests_recipients_ck", sql`${t.recipients} >= 0`)]);

/**
 * WhatsApp d'un établissement (v0.447, Marketing › WhatsApp) : numéro pour le bouton « Écrire sur WhatsApp » (gratuit) et,
 * en option, compte WhatsApp Business Platform (API Cloud de Meta) du restaurant pour les envois automatiques. Le jeton
 * est chiffré (secret-box) ; chaque message promotionnel est facturé au restaurant par Meta : plafond mensuel obligatoire.
 */
export const whatsappSettings = pgTable("whatsapp_settings", {
  establishmentId: uuid("establishment_id").primaryKey().references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** Numéro WhatsApp du restaurant au format international sans « + » (ex. 33612345678). */
  contactPhone: text("contact_phone"),
  wabaId: text("waba_id"),
  phoneNumberId: text("phone_number_id"),
  tokenEnc: text("token_enc"),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  /** Messages automatiques au plus par mois civil (heure de Paris). */
  monthlyCap: integer("monthly_cap").notNull().default(500),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("whatsapp_settings_org_idx").on(t.organizationId),
  check("whatsapp_settings_cap_ck", sql`${t.monthlyCap} BETWEEN 1 AND 10000`),
  check("whatsapp_settings_phone_ck", sql`${t.contactPhone} IS NULL OR ${t.contactPhone} ~ '^[1-9][0-9]{7,14}$'`),
]);

/** Message WhatsApp automatique (modèle validé par Meta) à un client d'accord : file d'envoi et historique. */
export const whatsappSends = pgTable("whatsapp_sends", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  /** Envoi groupé (un clic « Envoyer ») auquel appartient le message. */
  batchId: uuid("batch_id").notNull(),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  phone: text("phone").notNull(),
  template: text("template").notNull(),
  language: text("language").notNull(),
  /** Paramètres du corps du modèle, dans l'ordre (ou nommés). */
  params: jsonb("params").notNull().default(sql`'[]'::jsonb`),
  status: text("status").notNull().default("en_attente"),
  messageId: text("message_id"),
  error: text("error"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, (t) => [
  index("whatsapp_sends_est_idx").on(t.establishmentId, t.createdAt),
  index("whatsapp_sends_pending_idx").on(t.status, t.createdAt),
  index("whatsapp_sends_org_idx").on(t.organizationId),
  index("whatsapp_sends_customer_idx").on(t.customerId),
  check("whatsapp_sends_status_ck", sql`${t.status} IN ('en_attente', 'envoye', 'echec', 'annule')`),
]);

/* ──────────────── Groupes apportés par le Club des restaurants (Marketing › Groupes) ──────────────── */

/**
 * Réservation de groupe reçue du Club des restaurants, recopiée depuis le compte du restaurant sur le site du Club
 * (lecture automatique) ou depuis la fiche PDF déposée. Le Club reste maître : ALTAIR ne valide ni ne modifie rien chez lui.
 * Tarifs confidentiels : visibles avec reservations.manage seulement. Couverts (pax + enfants) affichés sous chaque jour du planning.
 */
export const groupBookings = pgTable("group_bookings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  establishmentId: uuid("establishment_id").notNull().references(() => establishments.id, { onDelete: "cascade" }),
  source: text("source").notNull().default("club_groupes"),
  externalRef: text("external_ref").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  time: text("time").notNull(),
  service: text("service").notNull(),
  state: text("state").notNull(),
  toValidate: boolean("to_validate").notNull().default(false),
  pax: integer("pax").notNull(),
  freePax: integer("free_pax").notNull().default(0),
  childPax: integer("child_pax").notNull().default(0),
  childFreePax: integer("child_free_pax").notNull().default(0),
  agency: text("agency").notNull().default(""),
  groupName: text("group_name").notNull().default(""),
  nationality: text("nationality"),
  menuTitle: text("menu_title"),
  menu: text("menu"),
  pricePerPax: money("price_per_pax"),
  childPrice: money("child_price"),
  vat10PerPax: money("vat10_per_pax"),
  vat20PerPax: money("vat20_per_pax"),
  divers10: money("divers10"),
  divers20: money("divers20"),
  totalTtc: money("total_ttc"),
  arrivals: jsonb("arrivals").notNull().default([]).$type<{ pax: number | null; arrival: string | null; departure: string | null }[]>(),
  info: text("info"),
  billing: text("billing"),
  sourceUpdatedOn: date("source_updated_on", { mode: "string" }),
  changeNote: text("change_note"),
  /** Fiche PDF du Club (dernière reçue), gardée pour la revoir sans aller sur le site. */
  pdf: bytea("pdf"),
  pdfName: text("pdf_name"),
  /** Dernière origine : lecture du compte (« compte ») ou fiche déposée (« pdf »). */
  origin: text("origin").notNull(),
  /** Changement pas encore vu dans ALTAIR (pastille « Nouveau » / « Modifié » / « Annulé »), effacé à l'ouverture. */
  unseen: boolean("unseen").notNull().default(true),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("group_bookings_ref_uq").on(t.establishmentId, t.source, t.externalRef),
  index("group_bookings_day_idx").on(t.organizationId, t.establishmentId, t.day),
  check("group_bookings_state_ck", sql`${t.state} IN ('option', 'confirmee', 'annulee')`),
  check("group_bookings_service_ck", sql`${t.service} IN ('dejeuner', 'diner', 'autre')`),
  check("group_bookings_origin_ck", sql`${t.origin} IN ('compte', 'pdf')`),
  check("group_bookings_pax_ck", sql`${t.pax} BETWEEN 0 AND 2000 AND ${t.freePax} BETWEEN 0 AND 2000 AND ${t.childPax} BETWEEN 0 AND 2000 AND ${t.childFreePax} BETWEEN 0 AND 2000`),
  check("group_bookings_time_ck", sql`${t.time} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
]);

/** Historique d'un groupe : création, modification (champs avant/après), annulation, reprise. */
export const groupBookingChanges = pgTable("group_booking_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  groupBookingId: uuid("group_booking_id").notNull().references(() => groupBookings.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  changes: jsonb("changes").notNull().default([]).$type<{ field: string; label: string; before: string | null; after: string | null }[]>(),
  note: text("note"),
  origin: text("origin").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("group_booking_changes_idx").on(t.groupBookingId, t.createdAt),
  index("group_booking_changes_org_idx").on(t.organizationId, t.createdAt),
  check("group_booking_changes_kind_ck", sql`${t.kind} IN ('creation', 'modification', 'annulation', 'reprise')`),
  check("group_booking_changes_origin_ck", sql`${t.origin} IN ('compte', 'pdf')`),
]);

/**
 * Mesures des vrais utilisateurs (audit performance PERF-15, v0.643) : Core Web Vitals (LCP, INP, CLS, FCP, TTFB) et
 * erreurs du navigateur ou des applis, envoyées par les écrans eux-mêmes (aucun service extérieur). Sans organisation
 * ni personne : seulement la page (identifiants remplacés), la plateforme et la version de l'appli. Gardées 30 jours.
 */
export const clientMeasures = pgTable("client_measures", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: createdAt(),
  platform: text("platform").notNull(),
  appVersion: text("app_version"),
  route: text("route").notNull(),
  metric: text("metric").notNull(),
  value: numeric("value", { precision: 12, scale: 3, mode: "number" }),
  message: text("message"),
}, (t) => [
  index("client_measures_time_idx").on(t.createdAt),
  check("client_measures_platform_ck", sql`${t.platform} IN ('web', 'ios', 'android')`),
  check("client_measures_metric_ck", sql`${t.metric} IN ('LCP', 'INP', 'CLS', 'FCP', 'TTFB', 'error')`),
  check("client_measures_route_ck", sql`length(${t.route}) <= 200`),
  check("client_measures_message_ck", sql`${t.message} IS NULL OR length(${t.message}) <= 300`),
]);
