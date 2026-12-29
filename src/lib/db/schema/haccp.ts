/**
 * Schéma de la base, haccp : HACCP et hygiène : relevés, nettoyage, étiquettes, sondes, contrôles, maintenance.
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
  smallint,
  numeric,
  date,
  jsonb,
  uniqueIndex,
  index,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { EQUIPMENT_KIND_CODES, sqlInList } from "../value-lists";
import { sealedText } from "../sealed-text";
import { bytea, createdAt, money } from "./colonnes";
import { businessDocuments, establishments, organizations, users } from "./socle";
import { purchaseItems, purchaseOrders, recipes, stockExpiryLots, suppliers } from "./achats";
import { employees } from "./rh";
import { pennylaneRecords } from "./finance";

/** Équipements de l'établissement (froid, maintien au chaud…). Plage de température modifiable ; un équipement n'est jamais supprimé (historique), il est archivé. */
export const equipment = pgTable(
  "equipment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("equipment_est_idx").on(t.organizationId, t.establishmentId),
    check("equipment_range_ck", sql`${t.tempMin} IS NULL OR ${t.tempMax} IS NULL OR ${t.tempMin} <= ${t.tempMax}`),
    check("equipment_rpd_ck", sql`${t.readingsPerDay} BETWEEN 1 AND 4`),
    check("equipment_price_ck", sql`${t.purchasePriceHt} IS NULL OR ${t.purchasePriceHt} >= 0`),
    check("equipment_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(EQUIPMENT_KIND_CODES))})`),
  ],
);

/** Relevés de température : jamais modifiés ni supprimés ; une erreur s'annule avec un motif (trace). Plage figée au moment du relevé. */
export const temperatureReadings = pgTable(
  "temperature_readings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    index("temperature_readings_est_idx").on(t.organizationId, t.establishmentId, t.readAt),
    index("temperature_readings_eq_idx").on(t.equipmentId, t.readAt),
    index("temperature_readings_sensor_idx").on(t.sensorId, t.readAt),
    // Peu de lignes : dit si un relevé suit un relevé hors plage (`countsAsRound`) sans relire l'historique de l'équipement.
    index("temperature_readings_hors_plage_idx")
      .on(t.equipmentId, t.readAt)
      .where(sql`NOT ${t.conform} AND ${t.sensorId} IS NULL AND ${t.cancelledAt} IS NULL`),
    uniqueIndex("temperature_readings_client_ref_uq")
      .on(t.organizationId, t.clientRef)
      .where(sql`${t.clientRef} IS NOT NULL`),
    check(
      "temperature_readings_action_ck",
      sql`${t.conform} OR ${t.correctiveAction} IS NOT NULL OR ${t.sensorId} IS NOT NULL`,
    ),
    check("temperature_readings_author_ck", sql`${t.recordedBy} IS NOT NULL OR ${t.sensorId} IS NOT NULL`),
  ],
);

/**
 * Sondes de température connectées (v0.136) : une sonde est rattachée à un équipement et transmet ses mesures par un appel HTTPS
 * signé d'un jeton propre (empreinte SHA-256 seule en base, jeton montré une fois). Aucun fabricant n'est intégré ni vérifié :
 * c'est un point d'entrée générique (INTEGRATION_REGISTRY.md).
 */
export const temperatureSensors = pgTable(
  "temperature_sensors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    /** 4 derniers caractères du jeton, pour le reconnaître. */
    tokenHint: text("token_hint").notNull(),
    /** Intervalle minimal entre deux relevés conservés (minutes) : une mesure hors plage est toujours conservée. */
    keepEveryMinutes: integer("keep_every_minutes").notNull().default(15),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    lastTemperature: numeric("last_temperature", { precision: 5, scale: 1 }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("temperature_sensors_token_uq").on(t.tokenHash),
    index("temperature_sensors_est_idx").on(t.organizationId, t.establishmentId),
    check("temperature_sensors_keep_ck", sql`${t.keepEveryMinutes} BETWEEN 1 AND 240`),
  ],
);

/**
 * Registre des actions correctives HACCP (v0.136) : ouvert automatiquement à chaque écart détecté (sonde hors plage ou muette,
 * relevés ou nettoyage non faits la veille, lot à date limite dépassée encore en stock) ou à la main ; clos avec l'action menée.
 * `dedup_key` rend l'ouverture automatique idempotente (un écart = une ligne).
 */
export const haccpCorrectiveActions = pgTable(
  "haccp_corrective_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("haccp_corrective_actions_dedup_uq").on(t.organizationId, t.dedupKey),
    index("haccp_corrective_actions_open_idx")
      .on(t.organizationId, t.establishmentId, t.detectedAt)
      .where(sql`${t.closedAt} IS NULL`),
    check(
      "haccp_corrective_actions_source_ck",
      sql`${t.source} IN ('sonde_hors_plage', 'sonde_muette', 'releves_manquants', 'nettoyage_manquant', 'date_limite', 'manuel', 'rappel_produit', 'nuisibles', 'releve_hors_plage', 'thermometre', 'reception', 'laboratoire', 'rappel_fournisseur', 'tiac', 'huile', 'temperature_produit', 'refroidissement', 'liste_controle')`,
    ),
    check(
      "haccp_corrective_actions_proposal_ck",
      sql`(${t.proposedAt} IS NULL) = (${t.proposedAction} IS NULL) AND (${t.proposedAt} IS NULL) = (${t.proposedBy} IS NULL)`,
    ),
    check(
      "haccp_corrective_actions_close_ck",
      sql`(${t.closedAt} IS NULL) = (${t.actionTaken} IS NULL) AND (${t.closedAt} IS NULL) = (${t.closedBy} IS NULL)`,
    ),
  ],
);

/**
 * Rappels de produits publiés par l'État (RappelConso, v0.172) : copie locale des fiches « alimentation », lue chaque jour
 * sur l'API publique data.economie.gouv.fr (jeu rappelconso-v2-gtin-espaces), sans clé. Commune à toutes les organisations
 * (aucune donnée de restaurant) ; le croisement avec les produits d'un restaurant ouvre une action corrective chez lui.
 */
export const productRecalls = pgTable(
  "product_recalls",
  {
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
    gtins: text("gtins")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lots: text("lots")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    reason: text("reason"),
    risks: text("risks"),
    consumerActions: text("consumer_actions"),
    saleArea: text("sale_area"),
    distributors: text("distributors"),
    ficheUrl: text("fiche_url"),
    imageUrl: text("image_url"),
    endsOn: date("ends_on", { mode: "string" }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("product_recalls_source_uq").on(t.sourceId),
    index("product_recalls_published_idx").on(t.publishedAt),
  ],
);

/** Lutte contre les nuisibles (v0.172) : contrat du prestataire (n° Certibiocide, fréquence des visites, plan des pièges). */
export const pestControlContracts = pgTable(
  "pest_control_contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("pest_control_contracts_est_idx").on(t.organizationId, t.establishmentId),
    check("pest_control_contracts_visits_ck", sql`${t.visitsPerYear} IS NULL OR (${t.visitsPerYear} BETWEEN 1 AND 52)`),
    check("pest_control_contracts_plan_ck", sql`${t.trapPlanSize} IS NULL OR ${t.trapPlanSize} <= 5242880`),
  ],
);

/**
 * Passage du prestataire nuisibles (v0.172) : constat, nuisibles vus, mesures, signé par le technicien sur un lien temporaire
 * (empreinte du jeton seule en base, valable 7 jours). Une activité constatée ouvre une action corrective.
 */
export const pestControlVisits = pgTable(
  "pest_control_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    contractId: uuid("contract_id").references(() => pestControlContracts.id, { onDelete: "set null" }),
    visitOn: date("visit_on", { mode: "string" }).notNull(),
    /** contrat (visite prévue au contrat) ou curatif (appel ponctuel). */
    kind: text("kind").notNull().default("contrat"),
    technicianName: text("technician_name"),
    /** aucune, faible, forte (activité constatée). */
    activity: text("activity"),
    pests: text("pests")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    findings: text("findings"),
    actions: text("actions"),
    recommendations: text("recommendations"),
    products: text("products"),
    signTokenHash: text("sign_token_hash"),
    signTokenExpiresAt: timestamp("sign_token_expires_at", { withTimezone: true }),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    signerName: text("signer_name"),
    signature: bytea("signature"),
    correctiveActionId: uuid("corrective_action_id").references(() => haccpCorrectiveActions.id, {
      onDelete: "set null",
    }),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("pest_control_visits_est_idx").on(t.organizationId, t.establishmentId, t.visitOn),
    uniqueIndex("pest_control_visits_token_uq")
      .on(t.signTokenHash)
      .where(sql`${t.signTokenHash} IS NOT NULL`),
    check("pest_control_visits_kind_ck", sql`${t.kind} IN ('contrat', 'curatif')`),
    check(
      "pest_control_visits_activity_ck",
      sql`${t.activity} IS NULL OR ${t.activity} IN ('aucune', 'faible', 'forte')`,
    ),
    check("pest_control_visits_signed_ck", sql`(${t.signedAt} IS NULL) = (${t.signature} IS NULL)`),
  ],
);

/**
 * Documents nuisibles (v0.249) : contrat du prestataire (contract_id) et bons de passage (visit_id), photo ou PDF, autant que voulu.
 * Retirer un document le masque (removed_at) sans l'effacer.
 */
export const pestControlDocuments = pgTable(
  "pest_control_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** contrat ou bon_passage. */
    kind: text("kind").notNull(),
    contractId: uuid("contract_id").references(() => pestControlContracts.id, { onDelete: "cascade" }),
    visitId: uuid("visit_id").references(() => pestControlVisits.id, { onDelete: "cascade" }),
    fileName: text("file_name"),
    data: bytea("data").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => users.id),
  },
  (t) => [
    index("pest_control_documents_contract_idx").on(t.organizationId, t.contractId),
    index("pest_control_documents_visit_idx").on(t.organizationId, t.visitId),
    index("pest_control_documents_contract_fk_idx").on(t.contractId),
    index("pest_control_documents_visit_fk_idx").on(t.visitId),
    index("pest_control_documents_est_idx").on(t.establishmentId),
    check(
      "pest_control_documents_kind_ck",
      sql`(${t.kind} = 'contrat' AND ${t.contractId} IS NOT NULL AND ${t.visitId} IS NULL) OR (${t.kind} = 'bon_passage' AND ${t.visitId} IS NOT NULL AND ${t.contractId} IS NULL)`,
    ),
    check("pest_control_documents_size_ck", sql`${t.size} <= 5242880`),
  ],
);

/**
 * Prélèvements laboratoire (v0.252) : contrat du laboratoire, passages (date, prélèvements, résultat) et documents
 * (contrat, rapport ou dossier du passage), sur le modèle des nuisibles. Passage : jamais effacé, annulé avec un motif ;
 * seul le résultat (et son commentaire) se complète ensuite, quand le rapport arrive.
 */
export const labContracts = pgTable(
  "lab_contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    providerName: text("provider_name").notNull(),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    startsOn: date("starts_on", { mode: "string" }),
    endsOn: date("ends_on", { mode: "string" }),
    visitsPerYear: integer("visits_per_year"),
    notes: text("notes"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("lab_contracts_est_idx").on(t.establishmentId),
    index("lab_contracts_org_idx").on(t.organizationId, t.establishmentId),
    check("lab_contracts_visits_ck", sql`${t.visitsPerYear} IS NULL OR (${t.visitsPerYear} BETWEEN 1 AND 52)`),
  ],
);

export const labVisits = pgTable(
  "lab_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("lab_visits_est_idx").on(t.establishmentId),
    index("lab_visits_org_idx").on(t.organizationId, t.establishmentId, t.visitOn),
    index("lab_visits_contract_idx").on(t.contractId),
    check("lab_visits_result_ck", sql`${t.result} IN ('en_attente', 'conforme', 'non_conforme')`),
  ],
);

export const labDocuments = pgTable(
  "lab_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** contrat ou rapport. */
    kind: text("kind").notNull(),
    contractId: uuid("contract_id").references(() => labContracts.id, { onDelete: "cascade" }),
    visitId: uuid("visit_id").references(() => labVisits.id, { onDelete: "cascade" }),
    fileName: text("file_name"),
    data: bytea("data").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => users.id),
  },
  (t) => [
    index("lab_documents_org_idx").on(t.organizationId),
    index("lab_documents_est_idx").on(t.establishmentId),
    index("lab_documents_contract_idx").on(t.contractId),
    index("lab_documents_visit_idx").on(t.visitId),
    check(
      "lab_documents_kind_ck",
      sql`(${t.kind} = 'contrat' AND ${t.contractId} IS NOT NULL AND ${t.visitId} IS NULL) OR (${t.kind} = 'rapport' AND ${t.visitId} IS NOT NULL AND ${t.contractId} IS NULL)`,
    ),
    check("lab_documents_size_ck", sql`${t.size} <= 5242880`),
  ],
);

/**
 * Registres HACCP scellés (v0.172) : empreinte SHA-256 du PDF exporté et jeton public de vérification (QR imprimé dans le PDF).
 * Le PDF lui-même n'est pas gardé : la page /verifier/[jeton] compare l'empreinte d'un fichier présenté à celle-ci.
 */
export const haccpSealedExports = pgTable(
  "haccp_sealed_exports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** dossier (dossier HACCP complet), pms (plan de maîtrise sanitaire, H-15) */
    kind: text("kind").notNull().default("dossier"),
    periodFrom: date("period_from", { mode: "string" }).notNull(),
    periodTo: date("period_to", { mode: "string" }).notNull(),
    verifyToken: text("verify_token").notNull(),
    sha256: text("sha256"),
    bytes: integer("bytes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("haccp_sealed_exports_token_uq").on(t.verifyToken),
    index("haccp_sealed_exports_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
    check("haccp_sealed_exports_kind_ck", sql`${t.kind} IN ('dossier', 'pms')`),
  ],
);

/**
 * C01-265 : empreintes des dossiers scellés d'un établissement supprimé (ajout seul). Un contrôleur garde le PDF remis :
 * son numéro doit rester vérifiable après la suppression du restaurant. Aucune clé vers l'établissement, qui disparaît.
 */
export const haccpSealedArchives = pgTable(
  "haccp_sealed_archives",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    sourceEstablishmentId: uuid("source_establishment_id").notNull(),
    establishmentName: text("establishment_name").notNull(),
    kind: text("kind").notNull(),
    periodFrom: date("period_from", { mode: "string" }).notNull(),
    periodTo: date("period_to", { mode: "string" }).notNull(),
    verifyToken: text("verify_token").notNull(),
    sha256: text("sha256").notNull(),
    bytes: integer("bytes"),
    /** Date d'édition du PDF (et non de la suppression du restaurant). */
    sealedAt: timestamp("sealed_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("haccp_sealed_archives_token_uq").on(t.verifyToken),
    index("haccp_sealed_archives_org_idx").on(t.organizationId),
  ],
);

/**
 * HX-24 (v0.612) : historique des changements de plage d'un équipement, avec le motif (obligatoire). Ajout seul.
 */
export const equipmentThresholdChanges = pgTable(
  "equipment_threshold_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
    oldMin: numeric("old_min", { precision: 5, scale: 1 }),
    oldMax: numeric("old_max", { precision: 5, scale: 1 }),
    newMin: numeric("new_min", { precision: 5, scale: 1 }),
    newMax: numeric("new_max", { precision: 5, scale: 1 }),
    reason: text("reason").notNull(),
    changedBy: uuid("changed_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("equipment_threshold_changes_eq_idx").on(t.equipmentId, t.createdAt),
    index("equipment_threshold_changes_org_idx").on(t.organizationId, t.establishmentId),
    index("equipment_threshold_changes_establishment_id_fkx").on(t.establishmentId),
    index("equipment_threshold_changes_changed_by_fkx").on(t.changedBy),
    check("equipment_threshold_changes_reason_ck", sql`length(trim(${t.reason})) >= 3`),
  ],
);

/**
 * HX-05 (v0.612) : chaque validation du plan de maîtrise sanitaire garde sa version (copie figée du plan + empreinte).
 * Ajout seul : une validation ne remplace jamais la précédente.
 */
export const haccpPmsVersions = pgTable(
  "haccp_pms_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    fingerprint: text("fingerprint").notNull(),
    /** Plan tel que validé : nom de l'établissement, réglages, sections (texte, tableaux), compteurs. */
    content: jsonb("content").notNull(),
    validatedBy: uuid("validated_by")
      .notNull()
      .references(() => users.id),
    validatedByName: text("validated_by_name").notNull(),
    validatedAt: timestamp("validated_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("haccp_pms_versions_uq").on(t.establishmentId, t.version),
    index("haccp_pms_versions_org_idx").on(t.organizationId, t.establishmentId),
    index("haccp_pms_versions_validated_by_fkx").on(t.validatedBy),
  ],
);

/**
 * HX-22 (v0.612) : registres HACCP d'un établissement supprimé, gardés en lecture seule (dossiers PDF figés faits juste
 * avant l'effacement). Pas de clé vers l'établissement (il n'existe plus) ; ajout seul.
 */
export const haccpEstablishmentArchives = pgTable(
  "haccp_establishment_archives",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [index("haccp_establishment_archives_org_idx").on(t.organizationId, t.createdAt)],
);

/**
 * Import de l'historique HACCP d'un autre logiciel : un fichier importé (Excel, CSV ou PDF), gardé tel quel avec son
 * empreinte. Les lignes lues vont dans `haccp_imported_records`, jamais dans les registres d'ALTAIR : un contrôleur voit
 * toujours ce qui a été saisi ici et ce qui vient d'ailleurs. Annulation seule, avec un motif (déclencheurs).
 */
export const haccpImportBatches = pgTable(
  "haccp_import_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    /** Registre du fichier (IMPORT_KINDS, src/lib/imports/haccp-history.ts), ou « mixte » (un registre par onglet). */
    kind: text("kind").notNull(),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    file: bytea("file").notNull(),
    fileSize: integer("file_size").notNull(),
    sha256: text("sha256").notNull(),
    /** Période couverte par les lignes (ou par les dates lues dans un PDF gardé tel quel) ; vide si aucune date n'est lisible. */
    periodFrom: date("period_from", { mode: "string" }),
    periodTo: date("period_to", { mode: "string" }),
    /** Lignes enregistrées ; 0 : document gardé tel quel. */
    recordCount: integer("record_count").notNull(),
    duplicateCount: integer("duplicate_count").notNull().default(0),
    unreadableCount: integer("unreadable_count").notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
  },
  (t) => [
    index("haccp_import_batches_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
    index("haccp_import_batches_establishment_fkx").on(t.establishmentId),
    index("haccp_import_batches_created_by_fkx").on(t.createdBy),
    index("haccp_import_batches_cancelled_by_fkx").on(t.cancelledBy),
    uniqueIndex("haccp_import_batches_file_uq")
      .on(t.establishmentId, t.sha256)
      .where(sql`${t.cancelledAt} IS NULL`),
    check(
      "haccp_import_batches_kind_ck",
      sql`${t.kind} IN ('mixte', 'temperatures', 'nettoyage', 'receptions', 'tracabilite', 'huiles', 'checklists', 'produit')`,
    ),
    check("haccp_import_batches_size_ck", sql`${t.fileSize} BETWEEN 1 AND 5242880`),
  ],
);

/** Une ligne d'historique importée : valeurs du fichier d'origine, auteur écrit par l'ancien logiciel, jamais un compte ALTAIR. */
export const haccpImportedRecords = pgTable(
  "haccp_imported_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => haccpImportBatches.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    /** Faux : le fichier ne donne que le jour (midi enregistré, heure jamais affichée). */
    hasTime: boolean("has_time").notNull(),
    item: text("item").notNull(),
    detail: text("detail").notNull().default(""),
    value: text("value").notNull().default(""),
    /** Conformité écrite dans le fichier ; vide si le fichier ne la donne pas (jamais recalculée). */
    conform: boolean("conform"),
    correctiveAction: text("corrective_action"),
    comment: text("comment"),
    doneBy: text("done_by"),
    /** Empreinte du contenu (registre, date, élément, détail, valeur) : même ligne importée deux fois = une seule. */
    dedupKey: text("dedup_key").notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("haccp_imported_records_est_idx").on(t.organizationId, t.establishmentId, t.kind, t.occurredAt),
    index("haccp_imported_records_establishment_fkx").on(t.establishmentId),
    index("haccp_imported_records_batch_idx").on(t.batchId),
    index("haccp_imported_records_cancelled_by_fkx").on(t.cancelledBy),
    uniqueIndex("haccp_imported_records_dedup_uq")
      .on(t.establishmentId, t.dedupKey)
      .where(sql`${t.cancelledAt} IS NULL`),
    check(
      "haccp_imported_records_kind_ck",
      sql`${t.kind} IN ('temperatures', 'nettoyage', 'receptions', 'tracabilite', 'huiles', 'checklists', 'produit')`,
    ),
  ],
);

/**
 * Plan de maîtrise sanitaire (v0.390) : ce qu'ALTAIR ne peut pas déduire des réglages (responsable, activité, eau, déchets)
 * et la dernière validation du plan par le responsable, avec l'empreinte du plan validé : un plan qui change ensuite
 * (équipement ajouté, durée modifiée…) s'affiche « modifié depuis la validation ». Historique des validations : journal d'audit.
 */
export const haccpPmsProfiles = pgTable(
  "haccp_pms_profiles",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("haccp_pms_profiles_org_idx").on(t.organizationId),
    check(
      "haccp_pms_profiles_water_ck",
      sql`${t.waterSource} IS NULL OR ${t.waterSource} IN ('reseau_public', 'forage', 'autre')`,
    ),
  ],
);

/** Page publique des allergènes (v0.172) : une adresse par établissement, imprimée en QR pour les clients ; désactivable. */
export const allergenPages = pgTable(
  "allergen_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** Audit 60 métiers A-20 (v0.561) : plats de la société que CET établissement ne sert pas (masqués de sa page publique). */
    hiddenRecipeIds: uuid("hidden_recipe_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("allergen_pages_token_uq").on(t.token),
    uniqueIndex("allergen_pages_est_uq").on(t.establishmentId),
  ],
);

/** Contrôles à réception des livraisons : température du camion et des produits, DLC, emballage, décision. */
export const receptionControls = pgTable(
  "reception_controls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    goods: text("goods")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** État déclaré à l'étape 1 (Conforme / Non conforme) ; null pour les contrôles antérieurs ou issus d'une commande. */
    declaredConform: boolean("declared_conform"),
    /** Problème constaté (non-conformité) : distinct de l'action corrective. */
    problem: text("problem"),
    /** Correction historisée (v0.350) : ce contrôle remplace celui-ci, annulé avec le motif ; jamais de modification silencieuse. */
    replacesId: uuid("replaces_id").references((): AnyPgColumn => receptionControls.id, { onDelete: "no action" }),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("reception_controls_est_idx").on(t.organizationId, t.establishmentId, t.receivedAt),
    index("reception_controls_replaces_idx").on(t.replacesId),
    check("reception_controls_decision_ck", sql`${t.decision} IN ('accepte', 'accepte_reserve', 'refuse')`),
    check("reception_controls_action_ck", sql`${t.conform} OR ${t.correctiveAction} IS NOT NULL`),
  ],
);

/** Photo facultative d'un contrôle à réception (v0.206, demande du porteur) : bon de livraison, produit, camion. 5 Mo, JPEG/PNG/WebP. */
export const receptionControlPhotos = pgTable(
  "reception_control_photos",
  {
    controlId: uuid("control_id")
      .primaryKey()
      .references(() => receptionControls.id, { onDelete: "restrict" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    data: bytea("data").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("reception_control_photos_org_idx").on(t.organizationId),
    check("reception_control_photos_size_ck", sql`${t.size} <= 5242880`),
  ],
);

export const receptionControlLines = pgTable(
  "reception_control_lines",
  {
    /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    controlId: uuid("control_id")
      .notNull()
      .references(() => receptionControls.id, { onDelete: "cascade" }),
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
  },
  (t) => [index("reception_control_lines_ctl_idx").on(t.controlId)],
);

/** Plan de nettoyage : zones (cuisine, plonge, bar…) et postes à nettoyer avec leur fréquence et leur méthode. */
export const cleaningZones = pgTable(
  "cleaning_zones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("cleaning_zones_est_idx").on(t.organizationId, t.establishmentId)],
);

export const cleaningTasks = pgTable(
  "cleaning_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    zoneId: uuid("zone_id")
      .notNull()
      .references(() => cleaningZones.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    index("cleaning_tasks_zone_idx").on(t.zoneId),
    check("cleaning_tasks_freq_ck", sql`${t.frequency} IN ('service', 'jour', 'semaine', 'mois')`),
  ],
);

/** Actes de nettoyage : qui a nettoyé quoi et quand. Jamais modifiés ni supprimés, annulables avec motif. */
export const cleaningRecords = pgTable(
  "cleaning_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => cleaningTasks.id, { onDelete: "restrict" }),
    doneAt: timestamp("done_at", { withTimezone: true }).notNull().defaultNow(),
    comment: text("comment"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    /** Validation faite sans réseau (H-12) : identifiant créé sur l'appareil, un renvoi n'est jamais compté deux fois. */
    clientRef: uuid("client_ref"),
    createdAt: createdAt(),
  },
  (t) => [
    index("cleaning_records_est_idx").on(t.organizationId, t.establishmentId, t.doneAt),
    index("cleaning_records_task_idx").on(t.taskId, t.doneAt),
    uniqueIndex("cleaning_records_client_ref_uq")
      .on(t.organizationId, t.clientRef, t.taskId)
      .where(sql`${t.clientRef} IS NOT NULL`),
  ],
);

/** Photo facultative d'un poste nettoyé (v0.263, demande du porteur) : une par enregistrement, 5 Mo, JPEG/PNG/WebP, jamais modifiée. */
export const cleaningRecordPhotos = pgTable(
  "cleaning_record_photos",
  {
    recordId: uuid("record_id")
      .primaryKey()
      .references(() => cleaningRecords.id, { onDelete: "restrict" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    data: bytea("data").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("cleaning_record_photos_org_idx").on(t.organizationId),
    check("cleaning_record_photos_size_ck", sql`${t.size} <= 5242880`),
  ],
);

/** Modèles de listes de contrôle (ouverture, fermeture…) et leurs points de contrôle. */
export const checklistTemplates = pgTable(
  "checklist_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("checklist_templates_est_idx").on(t.organizationId, t.establishmentId),
    check(
      "checklist_templates_moment_ck",
      sql`${t.moment} IS NULL OR ${t.moment} IN ('ouverture', 'service', 'fermeture')`,
    ),
  ],
);

/** Liste de contrôle remplie : réponses figées (libellé du point, oui / non / non évalué, commentaire). */
export const checklistRuns = pgTable(
  "checklist_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    templateId: uuid("template_id")
      .notNull()
      .references(() => checklistTemplates.id, { onDelete: "restrict" }),
    templateName: text("template_name").notNull(),
    doneAt: timestamp("done_at", { withTimezone: true }).notNull().defaultNow(),
    answers: jsonb("answers")
      .$type<{ label: string; answer: "oui" | "non" | "na"; comment: string | null }[]>()
      .notNull(),
    yesCount: integer("yes_count").notNull(),
    noCount: integer("no_count").notNull(),
    naCount: integer("na_count").notNull(),
    comment: text("comment"),
    /** Moment du modèle au moment du passage (figé). */
    moment: text("moment"),
    photoCount: integer("photo_count").notNull().default(0),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    /** Liste remplie sans réseau (H-12) : identifiant créé sur l'appareil, jamais comptée deux fois. */
    clientRef: uuid("client_ref"),
    createdAt: createdAt(),
  },
  (t) => [
    index("checklist_runs_est_idx").on(t.organizationId, t.establishmentId, t.doneAt),
    uniqueIndex("checklist_runs_client_ref_uq")
      .on(t.organizationId, t.clientRef)
      .where(sql`${t.clientRef} IS NOT NULL`),
  ],
);

/** Photo de preuve d'un point de liste de contrôle (v0.127) : jamais modifiée ni supprimée. */
export const checklistRunPhotos = pgTable(
  "checklist_run_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => checklistRuns.id, { onDelete: "restrict" }),
    itemIndex: integer("item_index").notNull(),
    photo: bytea("photo").notNull(),
    mime: text("mime").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("checklist_run_photos_uq").on(t.runId, t.itemIndex)],
);

/** Contrôles des huiles de friture (bac = équipement « friteuse ») : contrôle, filtrage ou changement. */
export const oilChecks = pgTable(
  "oil_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    /** controle, filtrage, changement */
    kind: text("kind").notNull(),
    temperature: numeric("temperature", { precision: 5, scale: 1 }),
    polarPct: numeric("polar_pct", { precision: 4, scale: 1 }),
    conform: boolean("conform").notNull(),
    correctiveAction: text("corrective_action"),
    comment: text("comment"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    /** HX-18 (v0.614) : identifiant créé sur l'appareil pour un contrôle saisi sans réseau (un renvoi ne compte jamais deux fois). */
    clientRef: uuid("client_ref"),
    createdAt: createdAt(),
  },
  (t) => [
    index("oil_checks_est_idx").on(t.organizationId, t.establishmentId, t.checkedAt),
    uniqueIndex("oil_checks_client_ref_uq")
      .on(t.organizationId, t.clientRef)
      .where(sql`${t.clientRef} IS NOT NULL`),
    check("oil_checks_kind_ck", sql`${t.kind} IN ('controle', 'filtrage', 'changement')`),
    check("oil_checks_action_ck", sql`${t.conform} OR ${t.correctiveAction} IS NOT NULL`),
  ],
);

/** Traçabilité : photo de l'étiquette d'un produit (lot, DLC, marque) et informations relevées. Photo en base (JPEG/PNG/WebP, 5 Mo). */
export const traceLabels = pgTable(
  "trace_labels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("trace_labels_est_idx").on(t.organizationId, t.establishmentId, t.takenAt),
    // Ce qui arrive à sa date limite, sur l'accueil et l'accueil HACCP : toutes les étiquettes étaient relues (C12-343).
    index("trace_labels_dlc_idx").on(t.organizationId, t.establishmentId, t.dlc),
    check("trace_labels_usage_ck", sql`${t.usage} IN ('reception', 'ouverture', 'production', 'decongelation')`),
    check("trace_labels_size_ck", sql`${t.photoSize} IS NULL OR ${t.photoSize} <= 5242880`),
  ],
);

/**
 * Photos d'une étiquette de traçabilité (v0.249) : autant que voulu, ajoutées à tout moment. Retirer une photo la masque
 * (removed_at) sans l'effacer : la preuve reste en base. Les photos d'origine (trace_labels.photo) y ont été recopiées.
 */
export const traceLabelPhotos = pgTable(
  "trace_label_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    traceLabelId: uuid("trace_label_id")
      .notNull()
      .references(() => traceLabels.id, { onDelete: "restrict" }),
    data: bytea("data").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => users.id),
  },
  (t) => [
    index("trace_label_photos_label_idx").on(t.organizationId, t.traceLabelId),
    index("trace_label_photos_trace_idx").on(t.traceLabelId),
    index("trace_label_photos_est_idx").on(t.establishmentId),
    // Effacement automatique après 6 mois (v0.410, migration 0218) : recherche des photos les plus anciennes.
    index("trace_label_photos_created_idx").on(t.createdAt),
    check("trace_label_photos_size_ck", sql`${t.size} <= 5242880`),
  ],
);

/**
 * Fin de vie d'un produit entamé, décongelé ou préparé (appli HACCP, tour 167) : « Fini » ou « Jeté », d'un geste. L'étiquette
 * n'est ni modifiée ni annulée, elle reste la preuve. Une erreur se retire (removed_at) sans s'effacer.
 */
export const traceLabelOutcomes = pgTable(
  "trace_label_outcomes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    traceLabelId: uuid("trace_label_id")
      .notNull()
      .references(() => traceLabels.id, { onDelete: "restrict" }),
    /** fini, jete */
    kind: text("kind").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => users.id),
  },
  (t) => [
    uniqueIndex("trace_label_outcomes_live_uq")
      .on(t.traceLabelId)
      .where(sql`${t.removedAt} IS NULL`),
    index("trace_label_outcomes_label_idx").on(t.traceLabelId),
    index("trace_label_outcomes_est_idx").on(t.establishmentId),
    index("trace_label_outcomes_org_idx").on(t.organizationId),
    index("trace_label_outcomes_recorded_by_fkx").on(t.recordedBy),
    index("trace_label_outcomes_removed_by_fkx").on(t.removedBy),
    check("trace_label_outcomes_kind_ck", sql`${t.kind} IN ('fini', 'jete')`),
  ],
);

/** Méthodes de refroidissement rapide de l'établissement (v0.325) : cellule, bain glacé, paliers… avec volume conseillé et seuils. */
export const coolingMethods = pgTable(
  "cooling_methods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("cooling_methods_org_idx").on(t.organizationId, t.establishmentId),
    index("cooling_methods_est_idx").on(t.establishmentId),
    index("cooling_methods_equipment_idx").on(t.equipmentId),
    check("cooling_methods_method_ck", sql`${t.method} IN ('cellule', 'bain_glace', 'paliers', 'autre')`),
    check("cooling_methods_target_ck", sql`${t.targetTemp} <= 10 AND ${t.targetTemp} >= -5`),
    check("cooling_methods_minutes_ck", sql`${t.maxMinutes} BETWEEN 10 AND 120`),
    check("cooling_methods_every_ck", sql`${t.checkEveryMinutes} IS NULL OR ${t.checkEveryMinutes} BETWEEN 5 AND 120`),
    check("cooling_methods_qty_ck", sql`${t.maxQuantityKg} IS NULL OR ${t.maxQuantityKg} > 0`),
  ],
);

/**
 * Heures du HACCP par établissement (v0.383, écran « À faire maintenant ») : heures des tournées de relevés de température
 * et rappel le jour même au responsable quand une tâche HACCP n'est pas faite après son heure limite.
 * Aucune ligne : heures par défaut (selon le nombre de relevés par jour de chaque équipement) et rappel 30 min après.
 */
export const haccpDaySettings = pgTable(
  "haccp_day_settings",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("haccp_day_settings_org_idx").on(t.organizationId),
    check(
      "haccp_day_settings_alert_ck",
      sql`${t.alertAfterMinutes} IS NULL OR ${t.alertAfterMinutes} BETWEEN 0 AND 240`,
    ),
  ],
);

/** Rappels « tâche HACCP en retard » déjà envoyés (un seul par tâche, par établissement et par jour). Effacé quand la tâche est faite : annulée ensuite, elle se rappelle. */
export const haccpLateAlerts = pgTable(
  "haccp_late_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    taskKey: text("task_key").notNull(),
    title: text("title").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("haccp_late_alerts_uq").on(t.establishmentId, t.day, t.taskKey),
    index("haccp_late_alerts_org_idx").on(t.organizationId, t.day),
  ],
);

/** Points intermédiaires d'un refroidissement rapide (v0.325) : heure serveur, T°, étape. Ajout seul ; annulation motivée seulement. */
export const productTemperaturePoints = pgTable(
  "product_temperature_points",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    productTemperatureId: uuid("product_temperature_id")
      .notNull()
      .references(() => productTemperatures.id, { onDelete: "restrict" }),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull().defaultNow(),
    temperature: numeric("temperature", { precision: 5, scale: 1 }).notNull(),
    /** Étape ou geste (ex. « passage en cellule », « remué », « glace ajoutée »). */
    note: text("note"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    /** HACCP-09 : identifiant créé sur l'appareil pour une mesure faite sans réseau (un renvoi ne compte jamais deux fois). */
    clientRef: uuid("client_ref"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("product_temperature_points_client_ref_uq").on(t.organizationId, t.clientRef),
    index("product_temperature_points_org_idx").on(t.organizationId, t.productTemperatureId),
    index("product_temperature_points_pt_idx").on(t.productTemperatureId, t.measuredAt),
    index("product_temperature_points_est_idx").on(t.establishmentId),
  ],
);

/** Températures produit : refroidissement et remise en température (début puis fin), contrôles à cœur (une mesure). */
export const productTemperatures = pgTable(
  "product_temperatures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    completedBy: uuid("completed_by").references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "product_temperatures_cooling_method_ck",
      sql`${t.coolingMethod} IS NULL OR ${t.coolingMethod} IN ('cellule', 'bain_glace', 'paliers', 'autre')`,
    ),
    check("product_temperatures_quantity_ck", sql`${t.quantityKg} IS NULL OR ${t.quantityKg} > 0`),
    index("product_temperatures_cooling_method_idx").on(t.coolingMethodId),
    index("product_temperatures_est_idx").on(t.organizationId, t.establishmentId, t.startAt),
    check(
      "product_temperatures_kind_ck",
      sql`${t.kind} IN ('refroidissement', 'remise_en_temperature', 'coeur_chaud', 'coeur_froid')`,
    ),
    check("product_temperatures_status_ck", sql`${t.status} IN ('en_cours', 'termine')`),
    check("product_temperatures_action_ck", sql`${t.conform} IS NOT FALSE OR ${t.correctiveAction} IS NOT NULL`),
  ],
);

export const taskDefinitions = pgTable(
  "task_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("task_definitions_est_idx").on(t.organizationId, t.establishmentId),
    check("task_definitions_freq_ck", sql`${t.frequency} IN ('once', 'daily', 'weekly', 'monthly')`),
    check("task_definitions_due_ck", sql`${t.dueTime} IS NULL OR ${t.dueTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
    check("task_definitions_month_ck", sql`${t.monthDay} IS NULL OR ${t.monthDay} BETWEEN 1 AND 31`),
  ],
);

/** Tâche faite pour un jour donné : jamais modifiée ni supprimée, annulable avec motif. */
export const taskCompletions = pgTable(
  "task_completions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => taskDefinitions.id, { onDelete: "restrict" }),
    occurrence: date("occurrence", { mode: "string" }).notNull(),
    doneAt: timestamp("done_at", { withTimezone: true }).notNull().defaultNow(),
    doneBy: uuid("done_by")
      .notNull()
      .references(() => users.id),
    comment: text("comment"),
    photo: bytea("photo"),
    photoMime: text("photo_mime"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("task_completions_est_idx").on(t.organizationId, t.establishmentId, t.occurrence),
    uniqueIndex("task_completions_once_uq")
      .on(t.taskId, t.occurrence)
      .where(sql`${t.cancelledAt} IS NULL`),
  ],
);

/** Pannes signalées : statut ouvert → en_cours → resolu ; photo facultative. */
export const maintenanceIssues = pgTable(
  "maintenance_issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    description: text("description"),
    severity: text("severity").notNull(),
    photo: bytea("photo"),
    photoMime: text("photo_mime"),
    status: text("status").notNull().default("ouvert"),
    reportedBy: uuid("reported_by")
      .notNull()
      .references(() => users.id),
    reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolution: text("resolution"),
    createdAt: createdAt(),
  },
  (t) => [
    index("maintenance_issues_est_idx").on(t.organizationId, t.establishmentId, t.status),
    check("maintenance_issues_severity_ck", sql`${t.severity} IN ('bloquant', 'genant', 'mineur')`),
    check("maintenance_issues_status_ck", sql`${t.status} IN ('ouvert', 'en_cours', 'resolu')`),
  ],
);

/** Interventions (entretien, réparation, contrôle réglementaire) : coût HT en décimal, prochaine échéance. */
export const maintenanceInterventions = pgTable(
  "maintenance_interventions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
    issueId: uuid("issue_id").references(() => maintenanceIssues.id, { onDelete: "restrict" }),
    performedOn: date("performed_on", { mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    provider: text("provider"),
    description: text("description").notNull(),
    costHt: numeric("cost_ht", { precision: 19, scale: 2 }),
    invoiceRef: text("invoice_ref"),
    nextDueOn: date("next_due_on", { mode: "string" }),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("maintenance_interventions_eq_idx").on(t.equipmentId, t.performedOn),
    check("maintenance_interventions_kind_ck", sql`${t.kind} IN ('preventive', 'curative', 'reglementaire')`),
    check("maintenance_interventions_cost_ck", sql`${t.costHt} IS NULL OR ${t.costHt} >= 0`),
  ],
);

/**
 * Devis de réparation d'une panne (v0.158) : ajouté par la maintenance (PDF lu automatiquement ou montant saisi), puis
 * validé ou refusé par la direction (droit « maintenance.approve »). Un seul devis validé par panne ; jamais supprimé.
 */
export const maintenanceQuotes = pgTable(
  "maintenance_quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => maintenanceIssues.id, { onDelete: "restrict" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("maintenance_quotes_issue_idx").on(t.issueId),
    index("maintenance_quotes_est_idx").on(t.organizationId, t.establishmentId, t.status),
    uniqueIndex("maintenance_quotes_one_valid_uq")
      .on(t.issueId)
      .where(sql`${t.status} = 'valide'`),
    check("maintenance_quotes_status_ck", sql`${t.status} IN ('a_valider', 'valide', 'refuse')`),
    check(
      "maintenance_quotes_amount_ck",
      sql`(${t.amountHt} IS NOT NULL OR ${t.amountTtc} IS NOT NULL) AND (${t.amountHt} IS NULL OR ${t.amountHt} >= 0) AND (${t.amountTtc} IS NULL OR ${t.amountTtc} >= 0)`,
    ),
  ],
);

/**
 * Factures de réparation et d'entretien (v0.158), rattachées à une panne ou à un équipement : lues dans Pennylane
 * (rapprochement automatique par réparateur et montant), déposées en PDF (lu automatiquement) ou saisies.
 * Une facture Pennylane disparaît avec les pièces Pennylane (déconnexion). Détachée = annulée avec un motif, jamais effacée.
 */
export const maintenanceInvoices = pgTable(
  "maintenance_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    index("maintenance_invoices_est_idx").on(t.organizationId, t.establishmentId, t.invoiceDate),
    index("maintenance_invoices_issue_idx").on(t.issueId),
    /** Une pièce Pennylane n'est rattachée qu'une fois à la fois (détachée, elle n'est plus jamais rattachée automatiquement). */
    uniqueIndex("maintenance_invoices_pennylane_uq")
      .on(t.pennylaneRecordId)
      .where(sql`${t.pennylaneRecordId} IS NOT NULL AND ${t.cancelledAt} IS NULL`),
    check("maintenance_invoices_source_ck", sql`${t.source} IN ('pennylane', 'document', 'saisie')`),
    check("maintenance_invoices_kind_ck", sql`${t.kind} IN ('entretien', 'reparation', 'controle')`),
    check(
      "maintenance_invoices_amount_ck",
      sql`(${t.amountHt} IS NOT NULL OR ${t.amountTtc} IS NOT NULL) AND (${t.amountHt} IS NULL OR ${t.amountHt} >= 0) AND (${t.amountTtc} IS NULL OR ${t.amountTtc} >= 0)`,
    ),
  ],
);

/** Conditions d'applicabilité d'une obligation, en données (src/lib/compliance/rules.ts). */
export type ApplicabilityRuleJson = { kinds?: string[]; requires?: string[]; idcc?: string[]; minHeadcount?: number };

/**
 * Référentiel des obligations réglementaires (ADR-092) : donnée de référence GLOBALE de la plateforme, sans organization_id
 * (aucune donnée de client). Validation et activation réservées à un super-administrateur. Une ligne n'est activée comme
 * exigence que si un professionnel l'a validée et que la source officielle (URL + date de vérification) est documentée.
 */
export const regulatoryObligations = pgTable(
  "regulatory_obligations",
  {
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
  },
  (t) => [
    uniqueIndex("regulatory_obligations_code_uq").on(t.code),
    check(
      "regulatory_obligations_domain_ck",
      sql`${t.domain} IN ('hygiene', 'social', 'securite', 'fiscal', 'affichage', 'licences', 'consommateurs', 'environnement', 'donnees_personnelles')`,
    ),
    check(
      "regulatory_obligations_source_ck",
      sql`${t.sourceStatus} IN ('documentee', 'a_documenter') AND (${t.sourceStatus} = 'a_documenter' OR ${t.sourceReference} IS NOT NULL)`,
    ),
    check(
      "regulatory_obligations_validation_ck",
      sql`${t.validationStatus} IN ('non_validee', 'validee_par_professionnel') AND (${t.validationStatus} = 'non_validee' OR (${t.validatorName} IS NOT NULL AND ${t.validatorQuality} IS NOT NULL AND ${t.validatedOn} IS NOT NULL))`,
    ),
    check(
      "regulatory_obligations_active_ck",
      sql`NOT ${t.active} OR (${t.validationStatus} = 'validee_par_professionnel' AND ${t.sourceStatus} = 'documentee' AND ${t.sourceUrl} IS NOT NULL AND ${t.verifiedAt} IS NOT NULL)`,
    ),
    check(
      "regulatory_obligations_hr_ck",
      sql`${t.hrCheck} IS NULL OR ${t.hrCheck} IN ('work_permit', 'medical_visit', 'dpae')`,
    ),
  ],
);

/**
 * Suivi d'une obligation pour un établissement (ADR-093). L'absence de ligne vaut « non vérifiable ».
 * « verifie » exige un justificatif du module Documents (même établissement) ; « non_applicable_declare » exige un motif ;
 * « en_cours » (bleu du code couleur §15.1, v0.92) exige une note décrivant la démarche engagée.
 */
export const complianceItems = pgTable(
  "compliance_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    obligationId: uuid("obligation_id")
      .notNull()
      .references(() => regulatoryObligations.id, { onDelete: "restrict" }),
    status: text("status").notNull(),
    documentId: uuid("document_id").references(() => businessDocuments.id, { onDelete: "restrict" }),
    note: text("note"),
    reason: text("reason"),
    verifiedBy: uuid("verified_by").references(() => users.id, { onDelete: "set null" }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("compliance_items_uq").on(t.organizationId, t.establishmentId, t.obligationId),
    index("compliance_items_document_idx").on(t.documentId),
    check("compliance_items_status_ck", sql`${t.status} IN ('verifie', 'non_applicable_declare', 'en_cours')`),
    check("compliance_items_in_progress_ck", sql`${t.status} <> 'en_cours' OR ${t.note} IS NOT NULL`),
    check(
      "compliance_items_proof_ck",
      sql`(${t.status} <> 'verifie' OR ${t.documentId} IS NOT NULL) AND (${t.status} <> 'non_applicable_declare' OR ${t.reason} IS NOT NULL)`,
    ),
  ],
);

/**
 * DUERP (v0.93, ADR-103) : unités de travail d'un établissement. Modèle « à valider par un professionnel » (src/lib/compliance/duerp.ts).
 * Brouillon modifiable ; seules les versions publiées (duerp_versions) sont figées.
 */
export const duerpUnits = pgTable(
  "duerp_units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    /** Nombre de personnes exposées, saisi (jamais déduit). */
    headcount: integer("headcount"),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("duerp_units_est_idx").on(t.organizationId, t.establishmentId),
    uniqueIndex("duerp_units_name_uq")
      .on(t.establishmentId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
    check("duerp_units_headcount_ck", sql`${t.headcount} IS NULL OR ${t.headcount} >= 0`),
  ],
);

/** Risque d'une unité : danger, situation, mesures existantes, cotation saisie (1 à 4), action de prévention. */
export const duerpRisks = pgTable(
  "duerp_risks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => duerpUnits.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("duerp_risks_unit_idx").on(t.unitId),
    index("duerp_risks_est_idx").on(t.organizationId, t.establishmentId),
    check(
      "duerp_risks_scale_ck",
      sql`(${t.gravity} IS NULL OR ${t.gravity} BETWEEN 1 AND 4) AND (${t.probability} IS NULL OR ${t.probability} BETWEEN 1 AND 4)`,
    ),
    check(
      "duerp_risks_action_ck",
      sql`${t.actionStatus} IS NULL OR (${t.actionStatus} IN ('a_faire', 'en_cours', 'faite') AND ${t.plannedAction} IS NOT NULL)`,
    ),
  ],
);

/**
 * Affichages (v0.94, ADR-104) : une ligne par affiche préparée pour un établissement (catalogue src/lib/compliance/postings.ts).
 * Valeurs saisies, emplacement, photo justificative de l'installation (bytea) et validation par le responsable.
 */
export const postingRecords = pgTable(
  "posting_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    values: jsonb("values").$type<Record<string, string>>().notNull().default({}),
    location: text("location"),
    installedOn: date("installed_on", { mode: "string" }),
    /** Empreinte du texte affiché au mur (C05-067) : si le texte change ensuite, l'affiche est « À réimprimer ». */
    postedDigest: text("posted_digest"),
    photoMime: text("photo_mime"),
    photoSize: integer("photo_size"),
    photo: bytea("photo"),
    validatedBy: uuid("validated_by").references(() => users.id, { onDelete: "set null" }),
    validatedByName: text("validated_by_name"),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("posting_records_uq").on(t.establishmentId, t.code),
    index("posting_records_org_idx").on(t.organizationId),
    check(
      "posting_records_photo_ck",
      sql`(${t.photo} IS NULL) = (${t.photoMime} IS NULL) AND (${t.photo} IS NULL OR ${t.photoMime} IN ('image/jpeg', 'image/png', 'image/webp'))`,
    ),
    check("posting_records_validation_ck", sql`(${t.validatedAt} IS NULL) = (${t.validatedByName} IS NULL)`),
  ],
);

/**
 * Lien temporaire en lecture seule pour un contrôleur (mode S.O.S., v0.95, ADR-105). Seule l'empreinte SHA-256 du jeton est
 * gardée. Le dossier est reconstruit à chaque accès avec les droits ACTUELS de son auteur (retrait d'accès = lien inutilisable).
 */
export const inspectionShares = pgTable(
  "inspection_shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    /** v0.263 : « conformite » (dossier de l'organisme, module Conformité) ou « haccp » (accès contrôleur limité au HACCP, sur une période) ; v0.394 : « rh » (dossier contrôle URSSAF ou inspection du travail, sur des mois entiers) ; v0.797 : « administratif » (pièces choisies dans le module Administratif, voir `pieces`). */
    scope: text("scope").notNull().default("conformite"),
    periodFrom: date("period_from"),
    periodTo: date("period_to"),
    /** Pièces données au contrôleur (codes du catalogue Administratif ou « doc:<id> ») ; vide pour les autres liens. */
    pieces: jsonb("pieces").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("inspection_shares_token_uq").on(t.tokenHash),
    index("inspection_shares_est_idx").on(t.organizationId, t.establishmentId),
    check(
      "inspection_shares_scope_ck",
      sql`${t.scope} IN ('conformite', 'haccp', 'rh', 'administratif') AND (${t.scope} = 'conformite' OR (${t.periodFrom} IS NOT NULL AND ${t.periodTo} IS NOT NULL AND ${t.periodFrom} <= ${t.periodTo}))`,
    ),
  ],
);

/** Version publiée du DUERP : instantané figé (ajout seul, trigger altair_forbid_mutation), numérotée par établissement. */
export const duerpVersions = pgTable(
  "duerp_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    versionNo: integer("version_no").notNull(),
    /** Motif de la mise à jour, saisi. */
    note: text("note").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    /** Sans clé étrangère : la ligne est figée (une mise à null à la suppression du compte serait refusée). */
    publishedBy: uuid("published_by"),
    publishedByName: text("published_by_name").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("duerp_versions_no_uq").on(t.establishmentId, t.versionNo),
    index("duerp_versions_org_idx").on(t.organizationId),
  ],
);

/** Registre des incidents (hors panne d'équipement, suivie en Maintenance) : client, accident, casse, vol, sécurité, hygiène… */
export const incidents = pgTable(
  "incidents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    reportedBy: uuid("reported_by")
      .notNull()
      .references(() => users.id),
    reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: uuid("closed_by").references(() => users.id),
    followUp: text("follow_up"),
    createdAt: createdAt(),
  },
  (t) => [
    index("incidents_est_idx").on(t.organizationId, t.establishmentId, t.occurredAt),
    check(
      "incidents_kind_ck",
      sql`${t.kind} IN ('client', 'accident', 'casse', 'vol', 'securite', 'hygiene', 'livraison', 'autre')`,
    ),
    check("incidents_severity_ck", sql`${t.severity} IN ('mineur', 'important', 'grave')`),
    check("incidents_status_ck", sql`${t.status} IN ('ouvert', 'clos')`),
    check(
      "incidents_closed_ck",
      sql`${t.status} = 'ouvert' OR (${t.closedAt} IS NOT NULL AND ${t.followUp} IS NOT NULL)`,
    ),
  ],
);

/**
 * Registres de conformité sans papier : EPI remis, exercices d'évacuation incendie, contrôles réglementaires réels,
 * attestations de vigilance des fournisseurs. Jamais supprimés : une ligne erronée est annulée avec un motif.
 * Les formations par salarié sont tenues par le module Équipe (employee_trainings).
 */
export const registerEntries = pgTable(
  "register_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
  },
  (t) => [
    index("register_entries_est_idx").on(t.organizationId, t.establishmentId, t.kind, t.performedOn),
    uniqueIndex("register_entries_source_uq")
      .on(t.organizationId, t.kind, t.sourceRef)
      .where(sql`${t.sourceRef} IS NOT NULL`),
    check("register_entries_kind_ck", sql`${t.kind} IN ('epi', 'exercice_incendie', 'controle', 'vigilance')`),
    check(
      "register_entries_result_ck",
      sql`${t.result} IS NULL OR ${t.result} IN ('conforme', 'reserves', 'non_conforme')`,
    ),
    check("register_entries_source_ck", sql`${t.source} IN ('saisie', 'document')`),
    check("register_entries_due_ck", sql`${t.nextDueOn} IS NULL OR ${t.nextDueOn} >= ${t.performedOn}`),
    check(
      "register_entries_counts_ck",
      sql`(${t.quantity} IS NULL OR ${t.quantity} BETWEEN 1 AND 1000) AND (${t.participants} IS NULL OR ${t.participants} BETWEEN 0 AND 10000) AND (${t.durationMinutes} IS NULL OR ${t.durationMinutes} BETWEEN 1 AND 1440)`,
    ),
    check(
      "register_entries_cancel_ck",
      sql`${t.cancelledAt} IS NULL OR (${t.cancelledBy} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
  ],
);

/** Moyens de secours du restaurant (registre de sécurité) : extincteurs, alarme, éclairage de sécurité… Archivés, jamais supprimés. */
export const safetyDevices = pgTable(
  "safety_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** Code de DEVICE_KINDS (src/lib/admin/safety.ts). */
    kind: text("kind").notNull(),
    location: text("location").notNull(),
    detail: text("detail"),
    installedOn: date("installed_on", { mode: "string" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    index("safety_devices_est_idx").on(t.organizationId, t.establishmentId, t.kind),
    index("safety_devices_establishment_fkx").on(t.establishmentId),
    index("safety_devices_created_by_fkx").on(t.createdBy),
  ],
);

/**
 * Registre des accidents du travail bénins : une ligne par accident, numérotée par restaurant, jamais modifiée (annulée avec
 * un motif). Les récits touchent à la santé : colonnes chiffrées (`sealedText`), page réservée à la gestion de la conformité.
 */
export const accidentRecords = pgTable(
  "accident_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    recordNo: integer("record_no").notNull(),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    /** Nom au moment de l'accident : reste lisible si la fiche du salarié est effacée. */
    personName: sealedText("person_name").notNull(),
    occurredOn: date("occurred_on", { mode: "string" }).notNull(),
    occurredTime: text("occurred_time").notNull(),
    place: text("place").notNull(),
    circumstances: sealedText("circumstances").notNull(),
    injury: sealedText("injury").notNull(),
    care: sealedText("care"),
    caregiver: text("caregiver"),
    witness: text("witness"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: sealedText("cancel_reason"),
  },
  (t) => [
    uniqueIndex("accident_records_no_uq").on(t.establishmentId, t.recordNo),
    index("accident_records_est_idx").on(t.organizationId, t.establishmentId, t.occurredOn),
    index("accident_records_employee_idx").on(t.employeeId),
    index("accident_records_created_by_fkx").on(t.createdBy),
    index("accident_records_cancelled_by_fkx").on(t.cancelledBy),
    check(
      "accident_records_cancel_ck",
      sql`${t.cancelledAt} IS NULL OR (${t.cancelledBy} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
  ],
);

/** Contrôle qualité d'un plat au passe (v0.162) : grammage pesé, dressage, photo. Jamais modifié ni supprimé, seulement annulé. */
export const dishQualityChecks = pgTable(
  "dish_quality_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    checkedBy: uuid("checked_by")
      .notNull()
      .references(() => users.id),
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
    /** Saisie erronée (C01-360) : la ligne reste visible avec son motif et ne compte plus. */
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("dish_quality_checks_est_idx").on(t.organizationId, t.establishmentId, t.checkedAt),
    index("dish_quality_checks_recipe_idx").on(t.recipeId, t.checkedAt),
    index("dish_quality_checks_cancelled_by_fkx").on(t.cancelledBy),
    check(
      "dish_quality_checks_cancel_ck",
      sql`${t.cancelledAt} IS NULL OR (${t.cancelledBy} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
    check(
      "dish_quality_checks_weight_ck",
      sql`(${t.weightG} IS NULL OR ${t.weightG} BETWEEN 1 AND 20000) AND (${t.targetWeightG} IS NULL OR ${t.targetWeightG} BETWEEN 1 AND 20000)`,
    ),
  ],
);

/** Ingrédient imprimé sur une étiquette (liste INCO) : allergènes « contient » de l'ingrédient, sous-ingrédients d'une préparation. */
export type KitchenLabelIngredient = {
  name: string;
  allergens: string[];
  parts?: KitchenLabelIngredient[];
  /** Allergènes jamais vérifiés sur l'emballage le jour de l'impression : la liste de l'étiquette peut être incomplète. */
  toCheck?: true;
};

/**
 * Étiquette cuisine imprimée : préparation maison (DLC + liste INCO), produit entamé (DLC secondaire) ou plat témoin.
 * N° de lot interne attribué automatiquement (L-AAMMJJ-NN, unique par établissement). Jamais modifiée : annulation avec motif.
 * Production et entame créent aussi l'étiquette de traçabilité (trace_labels) pour le rappel des DLC et la recherche de lot.
 */
export const kitchenLabels = pgTable(
  "kitchen_labels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    allergenTraces: text("allergen_traces")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    ingredients: jsonb("ingredients").$type<KitchenLabelIngredient[]>().notNull().default([]),
    storageNote: text("storage_note"),
    format: text("format").notNull(),
    copies: smallint("copies").notNull().default(1),
    traceLabelId: uuid("trace_label_id").references(() => traceLabels.id, { onDelete: "set null" }),
    printedBy: uuid("printed_by")
      .notNull()
      .references(() => users.id),
    /** Préparateur imprimé sur l'étiquette (v0.319) : choisi sur la tablette HACCP partagée ; vide = la personne connectée. */
    preparedBy: text("prepared_by"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("kitchen_labels_est_idx").on(t.organizationId, t.establishmentId, t.producedAt),
    uniqueIndex("kitchen_labels_lot_uq").on(t.establishmentId, t.lotNumber),
    check("kitchen_labels_kind_ck", sql`${t.kind} IN ('production', 'ouverture', 'temoin', 'decongelation')`),
    check("kitchen_labels_date_kind_ck", sql`${t.originalDateKind} IS NULL OR ${t.originalDateKind} IN ('dlc', 'ddm')`),
    check("kitchen_labels_format_ck", sql`${t.format} IN ('62x29', '62x100', '102x152')`),
    check("kitchen_labels_copies_ck", sql`${t.copies} BETWEEN 1 AND 50 AND ${t.shelfLifeDays} BETWEEN 0 AND 90`),
    check("kitchen_labels_service_ck", sql`${t.service} IS NULL OR ${t.service} IN ('midi', 'soir')`),
  ],
);

/**
 * Thermomètres de l'établissement (v0.399) : vérifiés chaque mois dans l'eau glacée (0 °C). Jamais supprimés : retirés
 * (archived_at) en gardant leurs vérifications. `last_reminder_at` évite de renvoyer le rappel plus d'une fois par semaine.
 */
export const haccpThermometers = pgTable(
  "haccp_thermometers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("sonde"),
    lastReminderAt: timestamp("last_reminder_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("haccp_thermometers_est_idx").on(t.organizationId, t.establishmentId),
    index("haccp_thermometers_establishment_idx").on(t.establishmentId),
    check("haccp_thermometers_kind_ck", sql`${t.kind} IN ('sonde', 'infrarouge', 'enceinte')`),
  ],
);

/**
 * Vérification d'un thermomètre dans l'eau glacée (v0.399) : valeur lue, écart à 0 °C, conforme si |écart| ≤ 1 °C.
 * Hors tolérance : ce que l'équipe a fait (retiré, recalé, remplacé) est obligatoire. Jamais modifiée : annulation avec motif.
 */
export const thermometerChecks = pgTable(
  "thermometer_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    thermometerId: uuid("thermometer_id")
      .notNull()
      .references(() => haccpThermometers.id, { onDelete: "restrict" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    measured: numeric("measured", { precision: 5, scale: 1 }).notNull(),
    deviation: numeric("deviation", { precision: 5, scale: 1 }).notNull(),
    conform: boolean("conform").notNull(),
    action: text("action"),
    comment: text("comment"),
    /** Personne qui a fait la vérification (prénom et initiale) sur la tablette partagée ; vide = l'auteur connecté. */
    performedBy: text("performed_by"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("thermometer_checks_est_idx").on(t.organizationId, t.establishmentId, t.checkedAt),
    index("thermometer_checks_thermo_idx").on(t.thermometerId, t.checkedAt),
    index("thermometer_checks_establishment_idx").on(t.establishmentId),
    check("thermometer_checks_action_ck", sql`${t.conform} OR ${t.action} IN ('retire', 'recale', 'remplace')`),
    check(
      "thermometer_checks_action_value_ck",
      sql`${t.action} IS NULL OR ${t.action} IN ('retire', 'recale', 'remplace')`,
    ),
  ],
);

/**
 * Contrôles sanitaires officiels publiés par Alim'confiance (ministère de l'Agriculture, Licence Ouverte, v0.764) :
 * relus chaque semaine pour le SIRET de chaque établissement. Le jeu de données ne garde que les 12 derniers mois :
 * une ligne lue reste ici (historique du restaurant). Données publiques, aucune colonne organization_id : la page
 * HACCP ne lit que le SIRET de l'établissement affiché.
 */
export const alimconfianceInspections = pgTable(
  "alimconfiance_inspections",
  {
    inspectionNumber: text("inspection_number").primaryKey(),
    siret: text("siret").notNull(),
    inspectedOn: date("inspected_on", { mode: "string" }).notNull(),
    /** 1 très satisfaisant, 2 satisfaisant, 3 à améliorer, 4 à corriger de manière urgente. */
    level: smallint("level").notNull(),
    levelLabel: text("level_label").notNull(),
    publishedName: text("published_name"),
    publishedAddress: text("published_address"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("alimconfiance_siret_idx").on(t.siret, t.inspectedOn),
    check("alimconfiance_level_ck", sql`${t.level} BETWEEN 1 AND 4`),
  ],
);
