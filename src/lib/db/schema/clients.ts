/**
 * Schéma de la base, clients : Clients et marketing : réservations, clients, avis, réseaux.
 * Montants : NUMERIC(19,4), jamais de flottants. Toute table métier porte `organization_id` (isolation RLS).
 */
import { sql } from "drizzle-orm";
import { sealedText } from "../sealed-text";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  numeric,
  date,
  jsonb,
  smallint,
  uniqueIndex,
  index,
  primaryKey,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  CONSENT_SOURCE_CODES,
  EVENT_KIND_CODES,
  LEAD_ACTIVITY_KIND_CODES,
  LEAD_SOURCE_CODES,
  RESERVATION_SOURCE_CODES,
  TIME_HHMM_PATTERN,
  sqlInList,
} from "../value-lists";
import { bytea, createdAt, money } from "./colonnes";
import type { AutopublishLevel } from "./commun";
import { establishments, organizations, users } from "./socle";
import { purchaseItems, recipes, setMenus } from "./achats";
import { employees } from "./rh";

/** Salle d'un établissement (salle principale, terrasse, étage…). Dimensions en centimètres. */
export const floorRooms = pgTable(
  "floor_rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    widthCm: integer("width_cm").notNull().default(1200),
    heightCm: integer("height_cm").notNull().default(800),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Incrémenté à chaque enregistrement du plan : protège contre l'écrasement d'un plan modifié ailleurs. */
    version: integer("version").notNull().default(1),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("floor_rooms_est_idx").on(t.organizationId, t.establishmentId),
    check("floor_rooms_size_ck", sql`${t.widthCm} BETWEEN 200 AND 10000 AND ${t.heightCm} BETWEEN 200 AND 10000`),
  ],
);

/**
 * Élément d'une salle : table (ronde, carrée, rectangulaire) ou structure (mur, bar, porte, fenêtre, pilier, plante, zone, texte).
 * Position = centre de l'élément, en centimètres depuis le coin haut gauche de la salle ; rotation en degrés.
 * Une table retirée du plan est archivée (jamais supprimée) : les réservations passées y restent rattachées.
 */
export const floorItems = pgTable(
  "floor_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => floorRooms.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    index("floor_items_room_idx").on(t.roomId),
    uniqueIndex("floor_items_table_label_uq")
      .on(t.establishmentId, sql`lower(${t.label})`)
      .where(sql`${t.kind} = 'table' AND ${t.archivedAt} IS NULL`),
    check(
      "floor_items_kind_ck",
      sql`${t.kind} IN ('table', 'wall', 'bar', 'door', 'window', 'pillar', 'plant', 'zone', 'text')`,
    ),
    check(
      "floor_items_table_ck",
      sql`${t.kind} <> 'table' OR (${t.shape} IN ('round', 'square', 'rect') AND ${t.label} IS NOT NULL AND ${t.seats} BETWEEN 1 AND 40)`,
    ),
    check(
      "floor_items_size_ck",
      sql`${t.w} BETWEEN 5 AND 10000 AND ${t.h} BETWEEN 5 AND 10000 AND ${t.rotation} BETWEEN 0 AND 359`,
    ),
  ],
);

/**
 * Service de réservation (Midi, Soir, Brunch…) : jours d'ouverture, première et dernière heure d'arrivée,
 * pas des créneaux, couverts acceptés par créneau et par service, durée d'occupation d'une table.
 */
export const reservationServices = pgTable(
  "reservation_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    index("reservation_services_est_idx").on(t.organizationId, t.establishmentId),
    check(
      "reservation_services_time_ck",
      sql`${t.firstTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.lastTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      "reservation_services_slot_ck",
      sql`${t.slotMinutes} IN (15, 30, 60) AND ${t.durationMinutes} BETWEEN 15 AND 720`,
    ),
    check(
      "reservation_services_cap_ck",
      sql`(${t.slotCapacity} IS NULL OR ${t.slotCapacity} > 0) AND (${t.serviceCapacity} IS NULL OR ${t.serviceCapacity} > 0)`,
    ),
  ],
);

/** Exception du calendrier : fermeture (jour entier ou un service) ou capacité différente ce jour-là. */
export const reservationExceptions = pgTable(
  "reservation_exceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    day: date("day", { mode: "string" }).notNull(),
    /** null = toute la journée. */
    serviceId: uuid("service_id").references(() => reservationServices.id, { onDelete: "cascade" }),
    closed: boolean("closed").notNull().default(true),
    serviceCapacity: integer("service_capacity"),
    note: text("note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("reservation_exceptions_day_idx").on(t.establishmentId, t.day),
    check("reservation_exceptions_cap_ck", sql`${t.closed} OR ${t.serviceCapacity} > 0`),
  ],
);

/** Fiche client (commune aux établissements de l'organisation). Complétée à l'étape 3 (préférences, consentements). */
export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    firstName: text("first_name"),
    lastName: text("last_name").notNull(),
    /** Téléphone normalisé (+33…) pour retrouver le client. */
    phone: text("phone"),
    email: text("email"),
    notes: text("notes"),
    /** Donnée de santé : chiffrée au repos (sealedText, audit sécurité tour 1). */
    allergies: sealedText("allergies"),
    /** Préférences (table, vin, place au calme…). */
    preferences: text("preferences"),
    /** Anniversaire (l'année peut être inconnue : on garde la date saisie). */
    birthday: date("birthday", { mode: "string" }),
    vip: boolean("vip").notNull().default(false),
    /** Étiquettes libres en minuscules (src/lib/customers/tags.ts). */
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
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
  },
  (t) => [
    index("customers_org_idx").on(t.organizationId, t.lastName),
    index("customers_phone_idx").on(t.organizationId, t.phone),
    index("customers_email_idx").on(t.organizationId, t.email),
    check(
      "customers_consent_source_ck",
      sql`${t.consentSource} IS NULL OR ${t.consentSource} IN (${sql.raw(sqlInList(CONSENT_SOURCE_CODES))})`,
    ),
    check(
      "customers_consent_email_source_ck",
      sql`${t.consentEmailSource} IS NULL OR ${t.consentEmailSource} IN (${sql.raw(sqlInList(CONSENT_SOURCE_CODES))})`,
    ),
    check(
      "customers_consent_sms_source_ck",
      sql`${t.consentSmsSource} IS NULL OR ${t.consentSmsSource} IN (${sql.raw(sqlInList(CONSENT_SOURCE_CODES))})`,
    ),
    check(
      "customers_consent_whatsapp_source_ck",
      sql`${t.consentWhatsappSource} IS NULL OR ${t.consentWhatsappSource} IN (${sql.raw(sqlInList(CONSENT_SOURCE_CODES))})`,
    ),
  ],
);

/**
 * Réservation. Statuts : en_attente, confirmee, arrivee (installée), terminee, no_show, annulee.
 * Les coordonnées sont recopiées sur la réservation (le client peut changer de téléphone).
 */
export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    manageToken: text("manage_token")
      .notNull()
      .default(sql`replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')`),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reservations_day_idx").on(t.organizationId, t.establishmentId, t.day),
    index("reservations_customer_idx").on(t.customerId),
    uniqueIndex("reservations_manage_token_uq").on(t.manageToken),
    uniqueIndex("reservations_external_ref_uq")
      .on(t.establishmentId, t.source, t.externalRef)
      .where(sql`${t.externalRef} IS NOT NULL`),
    check(
      "reservations_status_ck",
      sql`${t.status} IN ('en_attente', 'confirmee', 'arrivee', 'terminee', 'no_show', 'annulee')`,
    ),
    check("reservations_covers_ck", sql`${t.covers} BETWEEN 1 AND 500`),
    check("reservations_time_ck", sql`${t.time} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endsAt} > ${t.startsAt}`),
    check("reservations_source_ck", sql`${t.source} IN (${sql.raw(sqlInList(RESERVATION_SOURCE_CODES))})`),
  ],
);

/**
 * Tables attribuées à une réservation, sur un créneau (début compris, fin non comprise).
 * Contrainte d'exclusion (migration) : une table ne peut pas être occupée deux fois au même moment
 * tant que l'attribution n'est pas libérée (annulation, no-show, départ).
 */
export const reservationTables = pgTable(
  "reservation_tables",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    reservationId: uuid("reservation_id")
      .notNull()
      .references(() => reservations.id, { onDelete: "cascade" }),
    tableId: uuid("table_id")
      .notNull()
      .references(() => floorItems.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("reservation_tables_res_idx").on(t.reservationId),
    index("reservation_tables_table_idx").on(t.tableId, t.startsAt),
    check("reservation_tables_range_ck", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/** Devis (lot 8, étape 1) : privatisations, groupes, séminaires, traiteur. Prix saisis TTC, TVA ventilée par taux. */
export const quotes = pgTable(
  "quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    lines: jsonb("lines")
      .$type<
        {
          label: string;
          description: string | null;
          quantity: string;
          unitPriceTtc: string;
          vatRate: string;
          totalTtc: string;
        }[]
      >()
      .notNull()
      .default([]),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("quotes_number_uq").on(t.organizationId, t.number),
    uniqueIndex("quotes_token_uq")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} IS NOT NULL`),
    index("quotes_org_idx").on(t.organizationId, t.establishmentId, t.status),
    check("quotes_status_ck", sql`${t.status} IN ('brouillon', 'envoye', 'accepte', 'refuse', 'annule')`),
    check("quotes_valid_ck", sql`${t.validUntil} >= ${t.issuedOn}`),
    check("quotes_guests_ck", sql`${t.guests} IS NULL OR ${t.guests} > 0`),
    check(
      "quotes_event_kind_ck",
      sql`${t.eventKind} IS NULL OR ${t.eventKind} IN (${sql.raw(sqlInList(EVENT_KIND_CODES))})`,
    ),
    check("quotes_event_time_ck", sql`${t.eventTime} IS NULL OR ${t.eventTime} ~ ${sql.raw(`'${TIME_HHMM_PATTERN}'`)}`),
  ],
);

/**
 * Registre des demandes RGPD (accès, rectification, effacement, opposition). Les dates sont saisies ; ALTAIR ne calcule aucun
 * délai légal de réponse (target_on = « date que vous vous fixez », facultative).
 */
export const privacyRequests = pgTable(
  "privacy_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("privacy_requests_org_idx").on(t.organizationId, t.status, t.receivedOn),
    check("privacy_requests_kind_ck", sql`${t.subjectKind} IN ('salarie', 'client', 'autre')`),
    check("privacy_requests_type_ck", sql`${t.requestType} IN ('acces', 'rectification', 'effacement', 'opposition')`),
    check("privacy_requests_channel_ck", sql`${t.channel} IN ('email', 'courrier', 'oral', 'sur_place', 'autre')`),
    check("privacy_requests_status_ck", sql`${t.status} IN ('recue', 'en_cours', 'traitee', 'refusee', 'sans_suite')`),
    // handled_by n'est pas exigé ici : la clé étrangère passe à NULL si le compte est supprimé (effacement) ; le service l'impose à la clôture.
    check("privacy_requests_done_ck", sql`${t.status} NOT IN ('traitee', 'refusee') OR ${t.respondedOn} IS NOT NULL`),
    check("privacy_requests_refused_ck", sql`${t.status} <> 'refusee' OR ${t.outcome} IS NOT NULL`),
    check("privacy_requests_dates_ck", sql`${t.respondedOn} IS NULL OR ${t.respondedOn} >= ${t.receivedOn}`),
  ],
);

/**
 * Campagnes e-mail (lot marketing, étape 1) : envoyées uniquement aux clients ayant donné leur accord e-mail.
 * Segment : accord (tous), vip, habitues, inactifs, anniversaire, nouveaux. Statuts : brouillon, envoyee.
 */
export const marketingCampaigns = pgTable(
  "marketing_campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    index("marketing_campaigns_org_idx").on(t.organizationId, t.createdAt),
    check("marketing_campaigns_status_ck", sql`${t.status} IN ('brouillon', 'envoyee')`),
  ],
);

/** Destinataires d'une campagne : figés à l'envoi ; lien de désabonnement personnel (seule l'empreinte du jeton est gardée). */
export const campaignRecipients = pgTable(
  "campaign_recipients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => marketingCampaigns.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("campaign_recipients_token_uq").on(t.unsubscribeTokenHash),
    uniqueIndex("campaign_recipients_track_uq").on(t.trackTokenHash),
    uniqueIndex("campaign_recipients_campaign_customer_uq").on(t.campaignId, t.customerId),
    index("campaign_recipients_customer_idx").on(t.customerId),
  ],
);

/** Commercial : demande d'un groupe, d'une privatisation, d'un séminaire ou d'un traiteur, suivie jusqu'au devis accepté. */
export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("leads_org_stage_idx").on(t.organizationId, t.stage, t.nextActionOn),
    index("leads_est_idx").on(t.establishmentId, t.createdAt),
    check("leads_stage_ck", sql`${t.stage} IN ('nouveau', 'contacte', 'devis', 'negociation', 'gagne', 'perdu')`),
    check("leads_guests_ck", sql`${t.guests} IS NULL OR (${t.guests} > 0 AND ${t.guests} <= 5000)`),
    check("leads_budget_ck", sql`${t.budgetTtc} IS NULL OR ${t.budgetTtc} >= 0`),
    check("leads_source_ck", sql`${t.source} IS NULL OR ${t.source} IN (${sql.raw(sqlInList(LEAD_SOURCE_CODES))})`),
    check(
      "leads_event_kind_ck",
      sql`${t.eventKind} IS NULL OR ${t.eventKind} IN (${sql.raw(sqlInList(EVENT_KIND_CODES))})`,
    ),
  ],
);

/** Historique d'une demande : notes, appels, e-mails, visites, changements d'étape, devis. */
export const leadActivities = pgTable(
  "lead_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().$type<(typeof LEAD_ACTIVITY_KIND_CODES)[number]>(),
    text: text("text").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("lead_activities_lead_idx").on(t.leadId, t.createdAt),
    check("lead_activities_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(LEAD_ACTIVITY_KIND_CODES))})`),
  ],
);

/** Avis client saisi, importé ou lu chez Google (v0.132) ; réponse publiée sur Google seulement par la publication automatique (ADR-141). */
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    /** Avis lu par API (v0.132) : identifiant Google (`reviewId`), nom de ressource (pour `updateReply`), dernière modification chez Google. */
    externalId: text("external_id"),
    externalName: text("external_name"),
    externalUpdatedAt: timestamp("external_updated_at", { withTimezone: true }),
    /** Origine de la réponse : saisie dans ALTAIR, lue chez Google, ou publiée automatiquement par ALTAIR. */
    replyOrigin: text("reply_origin"),
    /** Photos jointes à l'avis chez Google (`reviewMediaItems`) : adresses des miniatures, relues à chaque synchronisation. */
    photos: jsonb("photos").$type<{ url: string; label: string | null; video: boolean }[]>(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("reviews_fingerprint_uq").on(t.establishmentId, t.fingerprint),
    uniqueIndex("reviews_external_uq")
      .on(t.establishmentId, t.source, t.externalId)
      .where(sql`${t.externalId} IS NOT NULL`),
    check("reviews_reply_origin_ck", sql`${t.replyOrigin} IS NULL OR ${t.replyOrigin} IN ('manuel', 'google', 'auto')`),
    index("reviews_est_day_idx").on(t.establishmentId, t.reviewedOn),
    index("reviews_assigned_idx")
      .on(t.organizationId, t.assignedTo)
      .where(sql`${t.assignedTo} IS NOT NULL`),
    check("reviews_rating_ck", sql`${t.rating} BETWEEN 1 AND 5`),
    check(
      "reviews_source_ck",
      sql`${t.source} IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo', 'direct', 'autre')`,
    ),
    check(
      "reviews_rule_action_ck",
      sql`${t.ruleAction} IS NULL OR ${t.ruleAction} IN ('remercier', 'remercier_inviter', 'demander_retour', 'transmettre', 'alerte')`,
    ),
  ],
);

/**
 * Règles de réponse aux avis (v0.90, ADR-100) : action par note (1 à 5 ★), ton, langue, mots interdits, alerte par e-mail,
 * responsable désigné. establishment_id NULL = réglage de l'organisation ; un champ NULL = hériter (établissement → organisation → défaut).
 */
export const reputationPolicies = pgTable(
  "reputation_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    /** { "1": { action, template? }, … "5": {…} } ; niveau absent = hériter. */
    levels: jsonb("levels")
      .$type<
        Partial<Record<"1" | "2" | "3" | "4" | "5", { action: string; template?: string | null; keywords?: string[] }>>
      >()
      .notNull()
      .default({}),
    tone: text("tone"),
    language: text("language"),
    /** null = hériter ; [] = aucun mot interdit. */
    forbiddenWords: jsonb("forbidden_words").$type<string[]>(),
    /** null = hériter (défaut : oui) ; e-mail seulement pour l'alerte 1 ★, si la boîte d'envoi est active et l'organisation réelle. */
    emailAlerts: boolean("email_alerts"),
    /** Responsable désigné pour la règle « transmettre ». */
    escalateTo: uuid("escalate_to").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reputation_policies_org_uq")
      .on(t.organizationId)
      .where(sql`${t.establishmentId} IS NULL`),
    uniqueIndex("reputation_policies_est_uq")
      .on(t.establishmentId)
      .where(sql`${t.establishmentId} IS NOT NULL`),
    check("reputation_policies_tone_ck", sql`${t.tone} IS NULL OR ${t.tone} IN ('formel', 'chaleureux', 'sobre')`),
    check("reputation_policies_lang_ck", sql`${t.language} IS NULL OR ${t.language} IN ('fr', 'en')`),
  ],
);

/** Lien « laisser un avis » de l'établissement (QR code à poser en salle) et signature des réponses. */
export const reputationSettings = pgTable(
  "reputation_settings",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("reputation_settings_qr_token_uq").on(t.qrToken),
    index("reputation_settings_monthly_report_by_idx").on(t.monthlyReportBy),
    check("reputation_settings_qr_mode_ck", sql`${t.qrMode} IN ('equilibre', 'google')`),
  ],
);

/** « Mes notes partout » (v0.383) : page et lien « laisser un avis » de l'établissement sur chaque plateforme. */
export const reviewPlatforms = pgTable(
  "review_platforms",
  {
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    pageUrl: text("page_url"),
    reviewUrl: text("review_url"),
    /** Plateforme proposée par le QR code « équilibré ». */
    inQr: boolean("in_qr").notNull().default(true),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.establishmentId, t.platform] }),
    index("review_platforms_org_idx").on(t.organizationId),
    check(
      "review_platforms_platform_ck",
      sql`${t.platform} IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo')`,
    ),
  ],
);

/** Relevé de note par plateforme et par jour : recopié (« saisie ») ou lu chez Google (« google »). Un relevé par jour. */
export const reviewPlatformRatings = pgTable(
  "review_platform_ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    recordedOn: date("recorded_on", { mode: "string" }).notNull(),
    rating: numeric("rating", { precision: 2, scale: 1 }).notNull(),
    reviewCount: integer("review_count"),
    origin: text("origin").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("review_platform_ratings_day_uq").on(t.establishmentId, t.platform, t.recordedOn),
    index("review_platform_ratings_org_idx").on(t.organizationId),
    check(
      "review_platform_ratings_platform_ck",
      sql`${t.platform} IN ('google', 'tripadvisor', 'thefork', 'facebook', 'yelp', 'ubereats', 'deliveroo')`,
    ),
    check("review_platform_ratings_rating_ck", sql`${t.rating} BETWEEN 1 AND 5`),
    check("review_platform_ratings_count_ck", sql`${t.reviewCount} IS NULL OR ${t.reviewCount} >= 0`),
    check("review_platform_ratings_origin_ck", sql`${t.origin} IN ('saisie', 'google')`),
  ],
);

/** Scans du QR code « équilibré » par jour et plateforme de destination. */
export const reviewQrScans = pgTable(
  "review_qr_scans",
  {
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    platform: text("platform").notNull(),
    scans: integer("scans").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.establishmentId, t.day, t.platform] }),
    index("review_qr_scans_org_idx").on(t.organizationId),
  ],
);

/**
 * Bouton « Réserver » par emplacement (Instagram, Google, site) : canal choisi et liens des pages du restaurant chez les plateformes.
 * Le lien collé sur Instagram ou Google est toujours celui d'ALTAIR (/reserver/<jeton>/bouton/<emplacement>) ; changer de canal ne demande rien d'autre.
 */
export const bookingChannels = pgTable(
  "booking_channels",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    check(
      "booking_channels_targets_ck",
      sql`${t.instagramTarget} IN ('altair', 'thefork', 'opentable', 'zenchef') AND ${t.googleTarget} IN ('altair', 'thefork', 'opentable', 'zenchef') AND ${t.siteTarget} IN ('altair', 'thefork', 'opentable', 'zenchef')`,
    ),
    check(
      "booking_channels_urls_ck",
      sql`(${t.theforkUrl} IS NULL OR ${t.theforkUrl} LIKE 'https://%') AND (${t.opentableUrl} IS NULL OR ${t.opentableUrl} LIKE 'https://%') AND (${t.zenchefUrl} IS NULL OR ${t.zenchefUrl} LIKE 'https://%')`,
    ),
  ],
);

/** Clics sur le bouton « Réserver » par jour, emplacement et canal servi (aucune donnée personnelle). */
export const bookingButtonClicks = pgTable(
  "booking_button_clicks",
  {
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    placement: text("placement").notNull(),
    target: text("target").notNull(),
    clicks: integer("clicks").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.establishmentId, t.day, t.placement, t.target] }),
    check(
      "booking_button_clicks_placement_ck",
      sql`${t.placement} IN ('instagram', 'google', 'site', 'facebook', 'actualites', 'newsletter')`,
    ),
    check("booking_button_clicks_target_ck", sql`${t.target} IN ('altair', 'thefork', 'opentable', 'zenchef')`),
  ],
);

export type AutopublishLevels = Record<"1" | "2" | "3" | "4" | "5", AutopublishLevel>;

/**
 * Publication automatique des réponses aux avis Google (v0.132, ADR-141) : par établissement et par note, désactivée par défaut
 * (sans ligne : rien n'est publié). Activation confirmée par un texte saisi ; `paused_reason` = mise en pause automatique.
 */
export const reviewAutopublish = pgTable("review_autopublish", {
  establishmentId: uuid("establishment_id")
    .primaryKey()
    .references(() => establishments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  levels: jsonb("levels").$type<AutopublishLevels>().notNull(),
  enabledBy: uuid("enabled_by").references(() => users.id, { onDelete: "set null" }),
  enabledAt: timestamp("enabled_at", { withTimezone: true }),
  confirmation: text("confirmation"),
  pausedReason: text("paused_reason"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Publication d'une réponse sur Google (une ligne par avis au plus : jamais deux publications). */
export const reviewPublications = pgTable(
  "review_publications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => reviews.id, { onDelete: "cascade" }),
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
    /** Réponse déjà en ligne qu'une personne a demandé de remplacer : seule cette réponse-là peut être écrasée chez Google. */
    replaces: text("replaces"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("review_publications_review_uq").on(t.reviewId),
    index("review_publications_due_idx").on(t.status, t.nextAttemptAt),
    check(
      "review_publications_status_ck",
      sql`${t.status} IN ('scheduled', 'publishing', 'published', 'failed', 'blocked', 'cancelled', 'skipped')`,
    ),
  ],
);

/**
 * Lectures des réservations des plateformes (TheFork, OpenTable, Réserver avec Google) : compteurs seulement, aucune donnée client.
 * origin : api (connecteur), fichier (secours CSV pivot), demo (transport simulé des tests et de la démonstration).
 */
export const partnerBookingImports = pgTable(
  "partner_booking_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("partner_booking_imports_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
    check("partner_booking_imports_partner_ck", sql`${t.partner} IN ('thefork', 'opentable', 'google')`),
    check("partner_booking_imports_origin_ck", sql`${t.origin} IN ('api', 'fichier', 'demo')`),
  ],
);

/** Réglages des réservations par établissement : rappel par e-mail la veille (désactivé par défaut). */
export const reservationSettings = pgTable(
  "reservation_settings",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    check("reservation_settings_hour_ck", sql`${t.reminderHour} BETWEEN 7 AND 21`),
    uniqueIndex("reservation_settings_online_token_uq").on(t.onlineToken),
    check(
      "reservation_settings_online_ck",
      sql`${t.onlineMaxCovers} BETWEEN 1 AND 50 AND ${t.onlineLeadMinutes} BETWEEN 0 AND 2880 AND ${t.onlineDays} BETWEEN 1 AND 365`,
    ),
    check("reservation_settings_self_cancel_ck", sql`${t.selfCancelMinutes} BETWEEN 0 AND 10080`),
  ],
);

/**
 * Charte graphique d'un établissement pour le Studio : couleurs, police, nom affiché, compte Instagram, contact, logo.
 * Les visuels sont dessinés dans le navigateur à partir de ces réglages (aucun service payant, rien n'est publié).
 */
export const studioBrands = pgTable(
  "studio_brands",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("studio_brands_org_idx").on(t.organizationId),
    check(
      "studio_brands_colors_ck",
      sql`${t.background} ~ '^#[0-9a-f]{6}$' AND ${t.primary} ~ '^#[0-9a-f]{6}$' AND ${t.text} ~ '^#[0-9a-f]{6}$'`,
    ),
    check("studio_brands_font_ck", sql`${t.font} IN ('classique', 'moderne', 'elegant')`),
    check(
      "studio_brands_logo_ck",
      sql`(${t.logo} IS NULL) = (${t.logoMime} IS NULL) AND (${t.logoMime} IS NULL OR ${t.logoMime} IN ('image/jpeg', 'image/png', 'image/webp'))`,
    ),
  ],
);

/**
 * Visuel enregistré : modèle (menu du jour, plat, événement, avis), format (carré, portrait, story, Facebook),
 * contenu saisi et photo éventuelle. `caption` est la légende proposée pour la publication : elle servira de brouillon
 * pour le module Réseaux sociaux.
 */
export const studioVisuals = pgTable(
  "studio_visuals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    template: text("template").notNull(),
    format: text("format").notNull(),
    title: text("title").notNull(),
    content: jsonb("content").$type<Record<string, unknown>>().notNull(),
    caption: text("caption"),
    photoMime: text("photo_mime"),
    photo: bytea("photo"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("studio_visuals_est_idx").on(t.organizationId, t.establishmentId, t.updatedAt),
    check("studio_visuals_template_ck", sql`${t.template} IN ('menu_du_jour', 'plat', 'evenement', 'avis')`),
    check("studio_visuals_format_ck", sql`${t.format} IN ('carre', 'portrait', 'story', 'facebook')`),
    check(
      "studio_visuals_photo_ck",
      sql`(${t.photo} IS NULL) = (${t.photoMime} IS NULL) AND (${t.photoMime} IS NULL OR ${t.photoMime} IN ('image/jpeg', 'image/png', 'image/webp'))`,
    ),
  ],
);

/**
 * Mes fichiers (Marketing, v0.523) : menus, affiches et visuels d'événement finis (faits ailleurs),
 * rangés pour être retrouvés et réimprimés. Rien n'est modifiable : on dépose, on ouvre, on télécharge. Remplace Ma carte,
 * Affichage et le Calendrier marketing (retirés à la demande du porteur, 16/12/2026). `kind` : menu, affiche, evenement, autre.
 * `archived_at` : fichier supprimé par l'utilisateur (gardé en base, plus montré).
 */
export const marketingFiles = pgTable(
  "marketing_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("marketing_files_est_idx").on(t.establishmentId, t.createdAt),
    index("marketing_files_org_idx").on(t.organizationId),
    index("marketing_files_created_by_idx").on(t.createdBy),
    index("marketing_files_updated_by_idx").on(t.updatedBy),
    check("marketing_files_kind_ck", sql`${t.kind} IN ('menu', 'affiche', 'evenement', 'autre')`),
    check("marketing_files_mime_ck", sql`${t.mime} IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')`),
  ],
);

/**
 * Programme de fidélité d'un établissement (v0.109) : une récompense toutes les N visites honorées
 * (réservations « arrivée » ou « terminée » à partir de la date de départ). Pas de points monétaires :
 * la récompense est un libellé (« dessert offert »), jamais un montant comptable.
 */
export const loyaltyPrograms = pgTable(
  "loyalty_programs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("loyalty_programs_est_uq").on(t.establishmentId),
    uniqueIndex("loyalty_programs_signup_uq").on(t.signupCode),
    index("loyalty_programs_org_idx").on(t.organizationId),
    check("loyalty_programs_visits_ck", sql`${t.visitsPerReward} BETWEEN 2 AND 50`),
  ],
);

/**
 * Mouvements de fidélité : ajustement manuel (visite non réservée, geste commercial, correction) ou récompense remise.
 * `visits` est signé : une récompense retire le nombre de visites exigé au moment de la remise.
 */
export const loyaltyEvents = pgTable(
  "loyalty_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    visits: integer("visits").notNull(),
    label: text("label").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("loyalty_events_customer_idx").on(t.customerId, t.establishmentId),
    index("loyalty_events_est_idx").on(t.establishmentId, t.createdAt),
    check("loyalty_events_kind_ck", sql`${t.kind} IN ('ajustement', 'recompense')`),
    check("loyalty_events_visits_ck", sql`${t.visits} <> 0 AND (${t.kind} <> 'recompense' OR ${t.visits} < 0)`),
  ],
);

/**
 * Carte de fidélité d'un client pour un établissement (v0.571) : tampons = visites du programme, QR à montrer au personnel,
 * ajout dans Apple Wallet ou Google Wallet. `code` est le numéro de la carte (QR, adresse publique de la carte) : il ne
 * montre que le prénom, l'établissement et les tampons.
 */
export const loyaltyCards = pgTable(
  "loyalty_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("loyalty_cards_code_uq").on(t.code),
    uniqueIndex("loyalty_cards_customer_uq").on(t.establishmentId, t.customerId),
    index("loyalty_cards_customer_idx").on(t.customerId),
    index("loyalty_cards_org_idx").on(t.organizationId, t.establishmentId),
    check("loyalty_cards_source_ck", sql`${t.source} IN ('inscription', 'equipe')`),
  ],
);

/**
 * Téléphones où une carte de fidélité est dans Apple Wallet (service web Apple, audit Marketing MK-08, v0.584) : identifiant
 * de la bibliothèque Wallet de l'appareil et jeton de notification, pour prévenir l'appareil à chaque tampon.
 */
export const loyaltyWalletRegistrations = pgTable(
  "loyalty_wallet_registrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    cardId: uuid("card_id")
      .notNull()
      .references(() => loyaltyCards.id, { onDelete: "cascade" }),
    deviceLibraryId: text("device_library_id").notNull(),
    pushToken: text("push_token").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("loyalty_wallet_reg_uq").on(t.cardId, t.deviceLibraryId),
    index("loyalty_wallet_reg_device_idx").on(t.deviceLibraryId),
    index("loyalty_wallet_reg_org_idx").on(t.organizationId),
    check("loyalty_wallet_reg_device_ck", sql`length(${t.deviceLibraryId}) BETWEEN 1 AND 200`),
    check("loyalty_wallet_reg_token_ck", sql`length(${t.pushToken}) BETWEEN 1 AND 200`),
  ],
);

/**
 * Référencement (v0.112) : fiche publique d'un établissement, source unique des informations à reprendre partout
 * (Google, Apple Plans, Bing, TheFork, Tripadvisor, réseaux, site, assistants IA). Nom et adresse viennent de l'établissement.
 */
export const seoProfiles = pgTable(
  "seo_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    description: text("description"),
    cuisines: text("cuisines")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    priceRange: text("price_range"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    menuUrl: text("menu_url"),
    /** Liens publics : instagram, facebook, tiktok, tripadvisor, thefork, google (lien Maps). */
    links: jsonb("links").$type<Partial<Record<string, string>>>().notNull().default({}),
    keywords: text("keywords")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Page publique du restaurant (v0.398) : /restaurant/[public_slug], indexée par Google quand `public_enabled`. */
    publicSlug: text("public_slug"),
    publicEnabled: boolean("public_enabled").notNull().default(false),
    /** Ancienne liste « À faire de la semaine », écran retiré le 18/12/2026 : plus lue ni écrite, données gardées. */
    weeklyDone: jsonb("weekly_done")
      .$type<{ week?: string; done?: string[] }>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("seo_profiles_est_uq").on(t.establishmentId),
    uniqueIndex("seo_profiles_public_slug_uq").on(t.publicSlug),
    index("seo_profiles_org_idx").on(t.organizationId),
    check("seo_profiles_price_ck", sql`${t.priceRange} IS NULL OR ${t.priceRange} IN ('€', '€€', '€€€', '€€€€')`),
  ],
);

/**
 * Présence sur un annuaire : vérifiée par une personne (aucune API d'annuaire n'est reliée). L'empreinte des informations
 * (nom, adresse, téléphone, site) au moment de la vérification permet de signaler tout seul une fiche à corriger.
 */
export const seoListings = pgTable(
  "seo_listings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    directory: text("directory").notNull(),
    url: text("url"),
    status: text("status").notNull(),
    napHash: text("nap_hash"),
    /** Empreinte des horaires au moment de la vérification (v0.398) : des horaires changés depuis = fiche à revérifier. */
    hoursHash: text("hours_hash"),
    /** Informations trouvées différentes sur le site à la vérification (v0.398) : name, address, phone, website, hours. */
    mismatches: text("mismatches")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    checkedBy: uuid("checked_by").references(() => users.id, { onDelete: "set null" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("seo_listings_est_dir_uq").on(t.establishmentId, t.directory),
    index("seo_listings_org_idx").on(t.organizationId),
    check("seo_listings_status_ck", sql`${t.status} IN ('en_ligne', 'absent', 'non_concerne')`),
  ],
);

/**
 * Réglages de publication automatique d'un établissement : quelles sources génèrent des publications (menu du jour,
 * événements et fermetures exceptionnelles, beaux avis), à quelle heure, sur quels réseaux, avec ou sans validation.
 * Tout est désactivé par défaut. `updatedBy` signe les visuels générés automatiquement.
 */
export const socialSettings = pgTable(
  "social_settings",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    networks: text("networks")
      .array()
      .notNull()
      .default(sql`ARRAY['instagram','facebook']::text[]`),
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
    /**
     * Publications automatiques (v0.2510), comme les actualités Google : `auto_photos` est l'interrupteur, `photos_per_week`
     * et `photo_time` le rythme, `auto_weekdays` les jours précis (vide : répartis par ALTAIR). Réseaux choisis à part de
     * ceux gardés par l'écran Programmer.
     */
    autoNetworks: text("auto_networks")
      .array()
      .notNull()
      .default(sql`ARRAY['instagram','facebook']::text[]`),
    autoWeekdays: integer("auto_weekdays")
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    srcPhotos: boolean("src_photos").notNull().default(true),
    srcClosures: boolean("src_closures").notNull().default(true),
    srcBestSellers: boolean("src_best_sellers").notNull().default(true),
    srcSeasonal: boolean("src_seasonal").notNull().default(true),
    srcReviews: boolean("src_reviews").notNull().default(false),
    /** Comptes Instagram comparés (v0.699) : 5 noms de comptes professionnels publics au plus, sans @. */
    competitors: text("competitors")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("social_settings_org_idx").on(t.organizationId),
    check("social_settings_repeat_ck", sql`${t.maxPostsPerDay} BETWEEN 1 AND 5 AND ${t.repeatDays} BETWEEN 0 AND 90`),
    check(
      "social_settings_networks_ck",
      sql`${t.networks} <@ ARRAY['instagram','facebook']::text[] AND cardinality(${t.networks}) >= 1`,
    ),
    check(
      "social_settings_times_ck",
      sql`${t.menuTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.eventTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.reviewTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      "social_settings_auto_ck",
      sql`${t.autoNetworks} <@ ARRAY['instagram','facebook']::text[] AND cardinality(${t.autoNetworks}) >= 1 AND ${t.autoWeekdays} <@ ARRAY[1,2,3,4,5,6,7]::integer[]`,
    ),
    check("social_settings_rating_ck", sql`${t.reviewMinRating} BETWEEN 4 AND 5`),
    check("social_settings_days_ck", sql`${t.closureDaysBefore} BETWEEN 0 AND 14`),
    check(
      "social_settings_photos_ck",
      sql`${t.photosPerWeek} BETWEEN 1 AND 7 AND ${t.photoTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);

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
export const socialVideos = pgTable(
  "social_videos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("social_videos_token_uq").on(t.publicToken),
    index("social_videos_org_idx").on(t.organizationId, t.establishmentId),
    index("social_videos_establishment_idx").on(t.establishmentId),
    index("social_videos_created_by_idx").on(t.createdBy),
    check("social_videos_mime_ck", sql`${t.mime} IN ('video/mp4', 'video/quicktime')`),
    check("social_videos_status_ck", sql`${t.status} IN ('envoi', 'pret', 'efface')`),
    check("social_videos_size_ck", sql`${t.size} BETWEEN 1 AND 104857600 AND ${t.parts} BETWEEN 1 AND 30`),
  ],
);

export const socialVideoParts = pgTable(
  "social_video_parts",
  {
    videoId: uuid("video_id")
      .notNull()
      .references(() => socialVideos.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    data: bytea("data").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.videoId, t.idx] }), index("social_video_parts_org_idx").on(t.organizationId)],
);

/**
 * Xiaohongshu (v0.791) : compte relié (un lien de profil par établissement, jamais de mot de passe) et réglages. Rangé à part
 * des réseaux Meta : rien de Xiaohongshu ne passe par le planificateur Instagram / Facebook.
 */
export const xiaohongshuProfiles = pgTable(
  "xiaohongshu_profiles",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    accountName: text("account_name"),
    /** Lien du profil sans https ni paramètres, ou numéro Xiaohongshu. null = pas relié. */
    accountKey: text("account_key"),
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    linkedBy: uuid("linked_by").references(() => users.id, { onDelete: "set null" }),
    autoPhotos: boolean("auto_photos").notNull().default(false),
    autoClosures: boolean("auto_closures").notNull().default(false),
    autoMenus: boolean("auto_menus").notNull().default(false),
    autoInstagram: boolean("auto_instagram").notNull().default(false),
    /** Depuis quand « Reprendre mes publications Instagram » et « Nouveaux menus » sont cochés : rien d'antérieur n'est repris. */
    autoSince: timestamp("auto_since", { withTimezone: true }),
    remindPublish: boolean("remind_publish").notNull().default(true),
    remindComments: boolean("remind_comments").notNull().default(true),
    /** Rythme des publications avec photo (v0.2510) : jours (1 = lundi) et heure de Paris. */
    autoWeekdays: integer("auto_weekdays")
      .array()
      .notNull()
      .default(sql`ARRAY[2,5]::integer[]`),
    autoTime: text("auto_time").notNull().default("18:30"),
    /** Préparée sans validation : elle passe tout de suite « Prête » et le téléphone sonne à l'heure. */
    autoReady: boolean("auto_ready").notNull().default(false),
    menuZh: boolean("menu_zh").notNull().default(false),
    alipay: boolean("alipay").notNull().default(false),
    /** Noms chinois écrits par le restaurant pour ses plats (nom normalisé → chinois). */
    dishNames: jsonb("dish_names").$type<Record<string, string>>().notNull().default({}),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("xiaohongshu_profiles_account_uq")
      .on(t.organizationId, t.accountKey)
      .where(sql`${t.accountKey} IS NOT NULL`),
    index("xiaohongshu_profiles_org_idx").on(t.organizationId),
    index("xiaohongshu_profiles_linked_by_idx").on(t.linkedBy),
    index("xiaohongshu_profiles_updated_by_idx").on(t.updatedBy),
    check(
      "xiaohongshu_profiles_auto_ck",
      sql`cardinality(${t.autoWeekdays}) BETWEEN 1 AND 7 AND ${t.autoWeekdays} <@ ARRAY[1,2,3,4,5,6,7]::integer[] AND ${t.autoTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check("xiaohongshu_profiles_link_ck", sql`(${t.accountKey} IS NULL) = (${t.accountName} IS NULL)`),
  ],
);

/** Publications Xiaohongshu préparées par ALTAIR et publiées à la main par une personne (v0.791). */
export const xiaohongshuPosts = pgTable(
  "xiaohongshu_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** plat, menu, soiree, fermeture, ambiance */
    kind: text("kind").notNull(),
    /** manuel, photo, fermeture, menu, instagram */
    source: text("source").notNull().default("manuel"),
    /** Origine d'une publication préparée seule : jamais deux fois la même. */
    sourceKey: text("source_key"),
    /** Sujet en français, pour les listes. */
    label: text("label").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** Traduction française du texte proposé ; null quand le texte chinois a été modifié à la main. */
    french: text("french"),
    hashtags: text("hashtags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    mediaIds: uuid("media_ids").array().notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    /** a_valider, prete, programmee (sur le site officiel), publiee, annulee */
    status: text("status").notNull(),
    /** Prochaine sonnerie « C'est l'heure de publier » ; null = déjà sonné ou coupé. */
    remindAt: timestamp("remind_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** Rappels « lire les commentaires » : prochain, rang (0 à 3), et à regarder maintenant. */
    commentsAt: timestamp("comments_at", { withTimezone: true }),
    commentsStep: smallint("comments_step").notNull().default(0),
    commentsDue: boolean("comments_due").notNull().default(false),
    /** Chiffres recopiés à la main depuis l'application ; null = donnée manquante. */
    views: integer("views"),
    likes: integer("likes"),
    saves: integer("saves"),
    comments: integer("comments"),
    statsAt: timestamp("stats_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("xiaohongshu_posts_establishment_idx").on(t.establishmentId),
    index("xiaohongshu_posts_approved_by_idx").on(t.approvedBy),
    index("xiaohongshu_posts_created_by_idx").on(t.createdBy),
    index("xiaohongshu_posts_cal_idx").on(t.organizationId, t.establishmentId, t.scheduledAt),
    index("xiaohongshu_posts_remind_idx")
      .on(t.remindAt)
      .where(sql`${t.remindAt} IS NOT NULL`),
    index("xiaohongshu_posts_comments_idx")
      .on(t.commentsAt)
      .where(sql`${t.commentsAt} IS NOT NULL`),
    uniqueIndex("xiaohongshu_posts_source_uq")
      .on(t.establishmentId, t.source, t.sourceKey)
      .where(sql`${t.sourceKey} IS NOT NULL`),
    check("xiaohongshu_posts_kind_ck", sql`${t.kind} IN ('plat', 'menu', 'soiree', 'fermeture', 'ambiance')`),
    check("xiaohongshu_posts_source_ck", sql`${t.source} IN ('manuel', 'photo', 'fermeture', 'menu', 'instagram')`),
    check(
      "xiaohongshu_posts_status_ck",
      sql`${t.status} IN ('a_valider', 'prete', 'programmee', 'publiee', 'annulee')`,
    ),
    check(
      "xiaohongshu_posts_text_ck",
      sql`char_length(${t.title}) BETWEEN 1 AND 20 AND char_length(${t.body}) BETWEEN 1 AND 1000 AND cardinality(${t.hashtags}) <= 10`,
    ),
    check("xiaohongshu_posts_media_ck", sql`cardinality(${t.mediaIds}) BETWEEN 1 AND 18`),
    check(
      "xiaohongshu_posts_stats_ck",
      sql`coalesce(${t.views}, 0) >= 0 AND coalesce(${t.likes}, 0) >= 0 AND coalesce(${t.saves}, 0) >= 0 AND coalesce(${t.comments}, 0) >= 0`,
    ),
  ],
);

export const socialPosts = pgTable(
  "social_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    visualId: uuid("visual_id").references(() => studioVisuals.id, { onDelete: "set null" }),
    /** manuel, menu_du_jour, evenement, fermeture, avis, photo */
    source: text("source").notNull(),
    /** post (une image), carrousel (2 à 10 photos), story (v0.449). */
    kind: text("kind").notNull().default("post"),
    /** Photos de la photothèque publiées (dans l'ordre) quand la publication ne vient pas d'un visuel du Studio (v0.449). */
    mediaIds: uuid("media_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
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
    /** Identifiants et liens rendus par Meta, par réseau ; `at` : heure d'un envoi en cours, noté avant l'appel (C12-051) ; `prete` : vidéo Facebook relue et visible (tour 82) ; `retiree` : heure où le réseau ne la connaissait plus (tour 92), `parAltair` si le retrait vient d'ici ; `texte` : texte Facebook corrigé après la parution (tour 136). */
    external: jsonb("external")
      .$type<
        Record<
          string,
          {
            id: string;
            permalink?: string | null;
            at?: string;
            legende?: string;
            compte?: string;
            prete?: boolean;
            retiree?: string;
            parAltair?: boolean;
            texte?: string;
          }
        >
      >()
      .notNull()
      .default({}),
    /** Statistiques lues chez Meta, par réseau (chaînes d'entiers) ; vide tant que rien n'a été lu. */
    stats: jsonb("stats").$type<Record<string, Record<string, string>>>().notNull().default({}),
    statsAt: timestamp("stats_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("social_posts_cal_idx").on(t.organizationId, t.establishmentId, t.scheduledAt),
    index("social_posts_due_idx").on(t.status, t.scheduledAt),
    index("social_posts_video_idx").on(t.videoId),
    uniqueIndex("social_posts_source_uq")
      .on(t.establishmentId, t.source, t.sourceKey)
      .where(sql`${t.sourceKey} IS NOT NULL`),
    uniqueIndex("social_posts_token_uq").on(t.publicToken),
    check(
      "social_posts_source_ck",
      sql`${t.source} IN ('manuel', 'menu_du_jour', 'evenement', 'fermeture', 'avis', 'photo', 'campagne', 'meilleures_ventes', 'saison')`,
    ),
    check(
      "social_posts_kind_ck",
      sql`${t.kind} IN ('post', 'carrousel', 'story', 'reel') AND cardinality(${t.mediaIds}) <= 10 AND (${t.kind} <> 'carrousel' OR cardinality(${t.mediaIds}) >= 2) AND ((${t.kind} = 'reel') = (${t.videoId} IS NOT NULL))`,
    ),
    check(
      "social_posts_status_ck",
      sql`${t.status} IN ('a_valider', 'planifie', 'publie', 'partiel', 'echec', 'annule')`,
    ),
    check(
      "social_posts_networks_ck",
      sql`${t.networks} <@ ARRAY['instagram','facebook']::text[] AND cardinality(${t.networks}) >= 1`,
    ),
    check(
      "social_posts_image_ck",
      sql`(${t.image} IS NULL) = (${t.imageMime} IS NULL) AND (${t.imageMime} IS NULL OR ${t.imageMime} = 'image/png')`,
    ),
    check(
      "social_posts_format_ck",
      sql`${t.imageFormat} IS NULL OR ${t.imageFormat} IN ('carre', 'portrait', 'facebook', 'story')`,
    ),
    check("social_posts_caption_ck", sql`char_length(${t.caption}) BETWEEN 0 AND 2200`),
  ],
);

/**
 * Réglages des Actualités Google d'un établissement : rythme (jours précis ou N par semaine, à l'heure choisie), sources
 * utilisées par ALTAIR pour préparer les brouillons, bouton d'action par défaut. Publication automatique DÉSACTIVÉE par défaut :
 * l'activer exige Google relié avec une fiche choisie, une organisation réelle et le texte « PUBLIER AUTOMATIQUEMENT ».
 * `updated_by` : personne dont les droits sont relus pour réunir les faits (ventes, avis, Studio).
 */
export const googlePostSettings = pgTable(
  "google_post_settings",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    scheduleMode: text("schedule_mode").notNull().default("per_week"),
    weekdays: integer("weekdays")
      .array()
      .notNull()
      .default(sql`ARRAY[2,5]::integer[]`),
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
  },
  (t) => [
    index("google_post_settings_org_idx").on(t.organizationId),
    check("google_post_settings_mode_ck", sql`${t.scheduleMode} IN ('weekdays', 'per_week')`),
    check(
      "google_post_settings_weekdays_ck",
      sql`cardinality(${t.weekdays}) BETWEEN 1 AND 7 AND ${t.weekdays} <@ ARRAY[1,2,3,4,5,6,7]::integer[]`,
    ),
    check("google_post_settings_per_week_ck", sql`${t.perWeek} BETWEEN 1 AND 7`),
    check("google_post_settings_time_ck", sql`${t.postTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
    check("google_post_settings_lead_ck", sql`${t.leadHours} BETWEEN 12 AND 168`),
    check("google_post_settings_rating_ck", sql`${t.reviewMinRating} BETWEEN 4 AND 5`),
    check(
      "google_post_settings_cta_ck",
      sql`${t.defaultCtaType} IS NULL OR ${t.defaultCtaType} IN ('BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL')`,
    ),
    check("google_post_settings_autopublish_ck", sql`NOT ${t.autopublish} OR ${t.confirmation} IS NOT NULL`),
  ],
);

/**
 * Actualité Google (publication sur la fiche Google Business Profile) : préparée par ALTAIR (IA ou modèle) ou saisie à la main,
 * validée par une personne ou publiée automatiquement (si activée). `source_key` : jamais deux actualités pour la même origine.
 * `public_token` : adresse non devinable de l'image, lue par Google au moment de la publication.
 */
export const googlePosts = pgTable(
  "google_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("google_posts_due_idx").on(t.status, t.nextAttemptAt),
    index("google_posts_cal_idx").on(t.organizationId, t.establishmentId, t.scheduledFor),
    uniqueIndex("google_posts_source_uq")
      .on(t.establishmentId, t.source, t.sourceKey)
      .where(sql`${t.sourceKey} IS NOT NULL`),
    uniqueIndex("google_posts_token_uq").on(t.publicToken),
    index("google_posts_photo_idx").on(t.photoMediaId, t.establishmentId),
    check(
      "google_posts_source_ck",
      sql`${t.source} IN ('manuel', 'menu_du_jour', 'evenement', 'horaires', 'meilleures_ventes', 'saison', 'avis', 'photo', 'campagne')`,
    ),
    check("google_posts_generator_ck", sql`${t.generator} IN ('ia', 'modele', 'humain')`),
    check("google_posts_topic_ck", sql`${t.topicType} IN ('STANDARD', 'EVENT', 'OFFER')`),
    check(
      "google_posts_status_ck",
      sql`${t.status} IN ('brouillon', 'planifie', 'publishing', 'publie', 'echec', 'bloque', 'annule', 'expire', 'retire')`,
    ),
    check("google_posts_summary_ck", sql`char_length(${t.summary}) BETWEEN 1 AND 1500`),
    check(
      "google_posts_cta_ck",
      sql`${t.ctaType} IS NULL OR ${t.ctaType} IN ('BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL')`,
    ),
    check("google_posts_image_ck", sql`(${t.image} IS NULL) = (${t.imageMime} IS NULL)`),
    check(
      "google_posts_event_start_time_ck",
      sql`${t.eventStartTime} IS NULL OR ${t.eventStartTime} ~ ${sql.raw(`'${TIME_HHMM_PATTERN}'`)}`,
    ),
    check(
      "google_posts_event_end_time_ck",
      sql`${t.eventEndTime} IS NULL OR ${t.eventEndTime} ~ ${sql.raw(`'${TIME_HHMM_PATTERN}'`)}`,
    ),
  ],
);

/**
 * Campagnes de groupe (v0.638, audit Marketing lot 5, MKX-18) : un texte écrit une fois (marqueurs {etablissement},
 * {ville}), une publication « à valider » par établissement (actualité Google et/ou Instagram/Facebook), validée sur place.
 * Le budget est un montant PRÉVU saisi par établissement ; ALTAIR ne dépense rien.
 */
export const groupCampaigns = pgTable(
  "group_campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    googleText: text("google_text"),
    socialCaption: text("social_caption"),
    networks: text("networks")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    mediaId: uuid("media_id").references(() => mediaAssets.id, { onDelete: "set null" }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("group_campaigns_org_idx").on(t.organizationId, t.scheduledAt),
    index("group_campaigns_media_idx").on(t.mediaId),
    index("group_campaigns_created_by_idx").on(t.createdBy),
    check("group_campaigns_title_ck", sql`char_length(${t.title}) BETWEEN 1 AND 80`),
    check("group_campaigns_content_ck", sql`${t.googleText} IS NOT NULL OR ${t.socialCaption} IS NOT NULL`),
  ],
);

export const groupCampaignSites = pgTable(
  "group_campaign_sites",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => groupCampaigns.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    googlePostId: uuid("google_post_id").references(() => googlePosts.id, { onDelete: "set null" }),
    socialPostId: uuid("social_post_id").references(() => socialPosts.id, { onDelete: "set null" }),
    /** Montant prévu (€) pour cet établissement, saisi par le siège ; null = non prévu. */
    budget: numeric("budget", { precision: 19, scale: 2 }),
    /** Pourquoi une partie n'a pas été créée (fiche Google ou Meta non reliée, ville inconnue…). */
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.establishmentId] }),
    index("group_campaign_sites_org_idx").on(t.organizationId, t.establishmentId),
    index("group_campaign_sites_establishment_idx").on(t.establishmentId),
    index("group_campaign_sites_google_post_idx").on(t.googlePostId),
    index("group_campaign_sites_social_post_idx").on(t.socialPostId),
    check("group_campaign_sites_budget_ck", sql`${t.budget} IS NULL OR ${t.budget} >= 0`),
  ],
);

/**
 * Publicité en lecture (v0.639, audit Marketing lot 6) : budget mensuel PRÉVU par établissement et plateforme, et dépenses
 * lues chez la plateforme (Meta : autorisation ads_read, jamais de création ni de dépense par ALTAIR).
 */
export const adBudgets = pgTable(
  "ad_budgets",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    monthlyBudget: numeric("monthly_budget", { precision: 19, scale: 2 }).notNull(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.establishmentId, t.platform] }),
    index("ad_budgets_org_idx").on(t.organizationId),
    index("ad_budgets_updated_by_idx").on(t.updatedBy),
    check("ad_budgets_platform_ck", sql`${t.platform} IN ('meta', 'google')`),
    check("ad_budgets_amount_ck", sql`${t.monthlyBudget} > 0`),
  ],
);

export const adSpendDays = pgTable(
  "ad_spend_days",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    spend: numeric("spend", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").notNull(),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    reach: integer("reach"),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.establishmentId, t.platform, t.day] }),
    index("ad_spend_days_org_idx").on(t.organizationId, t.day),
    check("ad_spend_days_platform_ck", sql`${t.platform} IN ('meta', 'google')`),
    check("ad_spend_days_spend_ck", sql`${t.spend} >= 0`),
  ],
);

/** Liste d'attente des réservations (v0.162) : une place libérée est proposée automatiquement. */
export const reservationWaitlist = pgTable(
  "reservation_waitlist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    offeredFromReservationId: uuid("offered_from_reservation_id").references(() => reservations.id, {
      onDelete: "set null",
    }),
    offeredTime: text("offered_time"),
    reservationId: uuid("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeReason: text("close_reason"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("reservation_waitlist_day_idx").on(t.organizationId, t.establishmentId, t.day),
    check("reservation_waitlist_status_ck", sql`${t.status} IN ('en_attente', 'proposee', 'convertie', 'annulee')`),
    check("reservation_waitlist_covers_ck", sql`${t.covers} BETWEEN 1 AND 500`),
    check(
      "reservation_waitlist_time_ck",
      sql`${t.timeFrom} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.timeTo} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.timeTo} >= ${t.timeFrom}`,
    ),
    check("reservation_waitlist_contact_ck", sql`${t.phone} IS NOT NULL OR ${t.email} IS NOT NULL`),
    check(
      "reservation_waitlist_offered_time_ck",
      sql`${t.offeredTime} IS NULL OR ${t.offeredTime} ~ ${sql.raw(`'${TIME_HHMM_PATTERN}'`)}`,
    ),
  ],
);

/**
 * Photo de la médiathèque : plats, salle, équipe, ambiance. Alimentée seule par les photos des fiches techniques
 * (source « fiche », reliée à la fiche) et par les photos posées dans le Studio (source « studio ») ; l'envoi direct
 * reste possible (source « upload »). Une même image (empreinte SHA-256) n'est gardée qu'une fois par organisation.
 * `establishment_id` NULL = commune à tous les établissements (les fiches techniques sont communes).
 * `used_count` / `last_used_at` : réemplois par le Studio (base de l'anti-répétition des publications).
 */
export const mediaAssets = pgTable(
  "media_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
    /** Photo d'un produit acheté déposée par le restaurant (v0.208) : remplace la photo trouvée automatiquement. */
    itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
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
  },
  (t) => [
    index("media_assets_org_idx").on(t.organizationId, t.createdAt),
    index("media_assets_recipe_idx").on(t.recipeId),
    index("media_assets_item_idx").on(t.itemId),
    uniqueIndex("media_assets_hash_uq").on(t.organizationId, t.sha256),
    check("media_assets_source_ck", sql`${t.source} IN ('upload', 'fiche', 'studio', 'produit')`),
    check("media_assets_mime_ck", sql`${t.mime} IN ('image/jpeg', 'image/png', 'image/webp')`),
    check("media_assets_size_ck", sql`${t.size} BETWEEN 1 AND 5242880`),
    check("media_assets_title_ck", sql`char_length(${t.title}) BETWEEN 1 AND 120`),
  ],
);

/** Photos envoyées par une personne dans la galerie de la fiche Google (`accounts.locations.media`) : une ligne par photo et par fiche. */
export const googleListingPhotos = pgTable(
  "google_listing_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    /** Fiche Google visée (« accounts/…/locations/… ») : une photo se renvoie si la fiche change. */
    locationName: text("location_name").notNull(),
    category: text("category").notNull(),
    status: text("status").notNull(),
    googleName: text("google_name"),
    lastError: text("last_error"),
    sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("google_listing_photos_uq").on(t.establishmentId, t.locationName, t.mediaId),
    index("google_listing_photos_org_idx").on(t.organizationId),
    index("google_listing_photos_media_idx").on(t.mediaId),
    index("google_listing_photos_sent_by_idx").on(t.sentBy),
    check("google_listing_photos_status_ck", sql`${t.status} IN ('envoi', 'envoyee', 'echec')`),
    check(
      "google_listing_photos_category_ck",
      sql`${t.category} IN ('FOOD_AND_DRINK', 'MENU', 'INTERIOR', 'EXTERIOR', 'AT_WORK', 'TEAMS', 'ADDITIONAL')`,
    ),
  ],
);

/**
 * WhatsApp d'un établissement (v0.447, Marketing › WhatsApp) : numéro pour le bouton « Écrire sur WhatsApp » (gratuit) et,
 * en option, compte WhatsApp Business Platform (API Cloud de Meta) du restaurant pour les envois automatiques. Le jeton
 * est chiffré (secret-box) ; chaque message promotionnel est facturé au restaurant par Meta : plafond mensuel obligatoire.
 */
export const whatsappSettings = pgTable(
  "whatsapp_settings",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("whatsapp_settings_org_idx").on(t.organizationId),
    check("whatsapp_settings_cap_ck", sql`${t.monthlyCap} BETWEEN 1 AND 10000`),
    check("whatsapp_settings_phone_ck", sql`${t.contactPhone} IS NULL OR ${t.contactPhone} ~ '^[1-9][0-9]{7,14}$'`),
  ],
);

/** Message WhatsApp automatique (modèle validé par Meta) à un client d'accord : file d'envoi et historique. */
export const whatsappSends = pgTable(
  "whatsapp_sends",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** Envoi groupé (un clic « Envoyer ») auquel appartient le message. */
    batchId: uuid("batch_id").notNull(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    phone: text("phone").notNull(),
    template: text("template").notNull(),
    language: text("language").notNull(),
    /** Paramètres du corps du modèle, dans l'ordre (ou nommés). */
    params: jsonb("params")
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: text("status").notNull().default("en_attente"),
    messageId: text("message_id"),
    error: text("error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    index("whatsapp_sends_est_idx").on(t.establishmentId, t.createdAt),
    index("whatsapp_sends_pending_idx").on(t.status, t.createdAt),
    index("whatsapp_sends_org_idx").on(t.organizationId),
    index("whatsapp_sends_customer_idx").on(t.customerId),
    check("whatsapp_sends_status_ck", sql`${t.status} IN ('en_attente', 'envoye', 'echec', 'annule')`),
  ],
);

/**
 * Réservation de groupe reçue du Club des restaurants, recopiée depuis le compte du restaurant sur le site du Club
 * (lecture automatique) ou depuis la fiche PDF déposée. Le Club reste maître : ALTAIR ne valide ni ne modifie rien chez lui.
 * Tarifs confidentiels : visibles avec reservations.manage seulement. Couverts (pax + enfants) affichés sous chaque jour du planning.
 */
export const groupBookings = pgTable(
  "group_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    arrivals: jsonb("arrivals")
      .notNull()
      .default([])
      .$type<{ pax: number | null; arrival: string | null; departure: string | null }[]>(),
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
  },
  (t) => [
    uniqueIndex("group_bookings_ref_uq").on(t.establishmentId, t.source, t.externalRef),
    index("group_bookings_day_idx").on(t.organizationId, t.establishmentId, t.day),
    check("group_bookings_state_ck", sql`${t.state} IN ('option', 'confirmee', 'annulee')`),
    check("group_bookings_service_ck", sql`${t.service} IN ('dejeuner', 'diner', 'autre')`),
    check("group_bookings_origin_ck", sql`${t.origin} IN ('compte', 'pdf')`),
    check(
      "group_bookings_pax_ck",
      sql`${t.pax} BETWEEN 0 AND 2000 AND ${t.freePax} BETWEEN 0 AND 2000 AND ${t.childPax} BETWEEN 0 AND 2000 AND ${t.childFreePax} BETWEEN 0 AND 2000`,
    ),
    check("group_bookings_time_ck", sql`${t.time} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  ],
);

/** Historique d'un groupe : création, modification (champs avant/après), annulation, reprise. */
export const groupBookingChanges = pgTable(
  "group_booking_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    groupBookingId: uuid("group_booking_id")
      .notNull()
      .references(() => groupBookings.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    changes: jsonb("changes")
      .notNull()
      .default([])
      .$type<{ field: string; label: string; before: string | null; after: string | null }[]>(),
    note: text("note"),
    origin: text("origin").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("group_booking_changes_idx").on(t.groupBookingId, t.createdAt),
    index("group_booking_changes_org_idx").on(t.organizationId, t.createdAt),
    check("group_booking_changes_kind_ck", sql`${t.kind} IN ('creation', 'modification', 'annulation', 'reprise')`),
    check("group_booking_changes_origin_ck", sql`${t.origin} IN ('compte', 'pdf')`),
  ],
);
