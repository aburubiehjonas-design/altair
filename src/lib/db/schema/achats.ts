/**
 * Schéma de la base, achats : Achats et stocks : fournisseurs, produits, commandes, réceptions, stocks, fiches techniques.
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
  primaryKey,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { ExpressCountLine } from "../../purchasing/express-count";
import { PURCHASE_UNIT_CODES, YIELD_UNIT_CODES, sqlInList } from "../value-lists";
import { bytea, createdAt, money } from "./colonnes";
import { dataStatusEnum } from "./commun";
import { emailOutbox, establishmentGroups, establishments, organizations, users } from "./socle";

export const suppliers = pgTable(
  "suppliers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
    platformSupplierId: uuid("platform_supplier_id").references(() => platformCatalogSuppliers.id, {
      onDelete: "set null",
    }),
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
    deliveryDays: integer("delivery_days")
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("suppliers_platform_idx").on(t.platformSupplierId),
    check("suppliers_fee_mode_ck", sql`${t.deliveryFeeMode} IN ('none', 'fixed', 'tiers', 'percent')`),
    check("suppliers_delivery_days_ck", sql`${t.deliveryDays} <@ ARRAY[1,2,3,4,5,6,7]`),
    check("suppliers_cutoff_ck", sql`${t.orderCutoff} IS NULL OR ${t.orderCutoff} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
    check(
      "suppliers_min_order_qty_ck",
      sql`(${t.minOrderQuantity} IS NULL AND ${t.minOrderUnit} IS NULL) OR (${t.minOrderQuantity} > 0 AND ${t.minOrderUnit} IN ('bouteille', 'L'))`,
    ),
    uniqueIndex("suppliers_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    check("suppliers_siret_ck", sql`${t.siret} IS NULL OR ${t.siret} ~ '^[0-9]{14}$'`),
    check(
      "suppliers_terms_ck",
      sql`${t.paymentTermsDays} IS NULL OR (${t.paymentTermsDays} >= 0 AND ${t.paymentTermsDays} <= 365)`,
    ),
  ],
);

/**
 * Logo d'un fournisseur (v0.196), à part de sa fiche pour ne pas alourdir les listes : déposé par le restaurant
 * (PNG, JPEG ou WebP, 300 Ko au plus). Sans logo, ses initiales sont affichées.
 */
export const supplierLogos = pgTable(
  "supplier_logos",
  {
    supplierId: uuid("supplier_id")
      .primaryKey()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    mime: text("mime").notNull(),
    data: bytea("data").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("supplier_logos_org_idx").on(t.organizationId),
    check("supplier_logos_mime_ck", sql`${t.mime} IN ('image/png', 'image/jpeg', 'image/webp')`),
    check("supplier_logos_size_ck", sql`octet_length(${t.data}) <= 307200`),
  ],
);

/** Article acheté (ingrédient, boisson, consommable). Sert à l'historique des prix. */
/**
 * Base Achats commune (v0.226, « centrale d'achat » du porteur) : produits de départ copiés dans chaque nouvel abonné Achats,
 * gérés depuis l'administration ALTAIR (super-administrateur ou responsable des achats de la plateforme). Pas d'organisation :
 * table de la plateforme. Produits seulement pour l'instant ; fournisseurs et prix pourront s'y ajouter.
 */
export const platformCatalogItems = pgTable(
  "platform_catalog_items",
  {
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
  },
  (t) => [
    uniqueIndex("platform_catalog_name_unit_uq")
      .on(sql`lower(${t.name})`, t.unit)
      .where(sql`${t.archivedAt} IS NULL`),
    check("platform_catalog_pack_ck", sql`${t.packSize} IS NULL OR ${t.packSize} > 0`),
    check("platform_catalog_vat_ck", sql`${t.vatRate} IS NULL OR ${t.vatRate} IN (0, 0.055, 0.10, 0.20)`),
    check("platform_catalog_items_unit_ck", sql`${t.unit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
  ],
);

/** Fournisseurs de la base Achats commune (v0.227, « partage tout ») : fiche, conditions et planning de commande. */
export const platformCatalogSuppliers = pgTable(
  "platform_catalog_suppliers",
  {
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
    deliveryDays: integer("delivery_days")
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    deliveryFeeMode: text("delivery_fee_mode").notNull().default("none"),
    deliveryFeeFixed: money("delivery_fee_fixed"),
    deliveryFeeTiers: jsonb("delivery_fee_tiers").$type<{ from: string; fee: string }[]>(),
    orderNote: text("order_note"),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("platform_suppliers_name_uq")
      .on(sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
    check("platform_suppliers_fee_mode_ck", sql`${t.deliveryFeeMode} IN ('none', 'fixed', 'tiers')`),
    check("platform_suppliers_days_ck", sql`${t.deliveryDays} <@ ARRAY[1,2,3,4,5,6,7]`),
    check(
      "platform_suppliers_cutoff_ck",
      sql`${t.orderCutoff} IS NULL OR ${t.orderCutoff} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);

/** Prix de la base Achats commune (v0.227) : un fournisseur, un produit, sa référence, son prix et son colis. */
export const platformCatalogOffers = pgTable(
  "platform_catalog_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => platformCatalogSuppliers.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => platformCatalogItems.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    check(
      "platform_offers_net_ck",
      sql`(${t.netQuantity} IS NULL AND ${t.netUnit} IS NULL) OR (${t.netQuantity} > 0 AND ${t.netUnit} IN ('L', 'cl', 'kg', 'g'))`,
    ),
    index("platform_offers_supplier_idx").on(t.supplierId),
    index("platform_offers_item_idx").on(t.itemId),
    uniqueIndex("platform_offers_active_uq")
      .on(t.supplierId, t.itemId, sql`lower(coalesce(${t.supplierRef}, ''))`)
      .where(sql`${t.archivedAt} IS NULL`),
    check("platform_offers_price_ck", sql`${t.priceHt} >= 0 AND ${t.contentQuantity} > 0`),
    check(
      "platform_catalog_offers_content_unit_ck",
      sql`${t.contentUnit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`,
    ),
  ],
);

/** Fournisseurs de la base Achats attribués à un compte en mode « seulement ceux cochés » (v0.230, Admin ALTAIR › fiche client). */
export const platformSupplierAssignments = pgTable(
  "platform_supplier_assignments",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => platformCatalogSuppliers.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.supplierId] }),
    index("platform_supplier_assignments_supplier_idx").on(t.supplierId),
  ],
);

/** Restaurants (comptes) autorisés à utiliser un prix réservé de la base Achats (v0.255, Admin ALTAIR › Fournisseurs et prix). */
export const platformOfferAssignments = pgTable(
  "platform_offer_assignments",
  {
    offerId: uuid("offer_id")
      .notNull()
      .references(() => platformCatalogOffers.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.offerId, t.organizationId] }),
    index("platform_offer_assignments_org_idx").on(t.organizationId),
  ],
);

/**
 * Fournisseur de la base masqué pour certains restaurants (v0.288, demande du porteur du 08/12/2026) : sa fiche est archivée
 * chez eux (historique gardé, plus proposé dans Commander) et ne leur revient pas tant qu'il reste coché.
 */
export const platformSupplierHidden = pgTable(
  "platform_supplier_hidden",
  {
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => platformCatalogSuppliers.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.supplierId, t.organizationId] }),
    index("platform_supplier_hidden_org_idx").on(t.organizationId),
  ],
);

/**
 * Prix d'un compte (établissement inscrit) pour un prix de la base (v0.302, demande du porteur du 10/12/2026 : « chaque
 * établissement ses fournisseurs, ses prix, ses mercuriales »). Absent = le prix de la base (copié au départ, choix du porteur).
 * Prix exprimé pour le conditionnement du prix de la base (même contenu).
 */
export const platformOfferAccountPrices = pgTable(
  "platform_offer_account_prices",
  {
    offerId: uuid("offer_id")
      .notNull()
      .references(() => platformCatalogOffers.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    priceHt: numeric("price_ht", { precision: 19, scale: 6 }).notNull(),
    priceDate: date("price_date"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.offerId, t.organizationId] }),
    index("platform_offer_account_prices_org_idx").on(t.organizationId),
    check("platform_offer_account_prices_price_ck", sql`${t.priceHt} >= 0`),
  ],
);

/** Prix de la base masqué dans Commander pour certains restaurants (v0.262) : appliqué aussi aux restaurants qui reçoivent le prix plus tard. */
export const platformOfferHidden = pgTable(
  "platform_offer_hidden",
  {
    offerId: uuid("offer_id")
      .notNull()
      .references(() => platformCatalogOffers.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.offerId, t.organizationId] }),
    index("platform_offer_hidden_org_idx").on(t.organizationId),
  ],
);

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
export const supplierCustomerRefs = pgTable(
  "supplier_customer_refs",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    customerRef: text("customer_ref").notNull(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.establishmentId, t.supplierId] }),
    uniqueIndex("supplier_customer_refs_unique_ref").on(t.supplierId, sql`lower(${t.customerRef})`),
    index("supplier_customer_refs_org_idx").on(t.organizationId),
    check("supplier_customer_refs_ref_ck", sql`length(trim(${t.customerRef})) BETWEEN 1 AND 60`),
  ],
);

export const purchaseItems = pgTable(
  "purchase_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
    /**
     * Passage « au litre » ou « au kilo » (audit 360°, C03-077) : avant cet instant, prix et comptages étaient par fût, par bouteille…
     * Ils ne sont plus lus dans la nouvelle unité. Null = unité jamais convertie.
     */
    unitConvertedAt: timestamp("unit_converted_at", { withTimezone: true }),
    /** Allergènes réglementaires (codes de src/lib/recipes/allergens.ts) : contient / peut contenir des traces. */
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    allergenTraces: text("allergen_traces")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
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
    /**
     * Aliment Ciqual (v0.764) pour les valeurs nutritionnelles des fiches : trouvé automatiquement d'après le nom
     * (`ciqualSource` = auto) ou choisi par le restaurant (= choisi, jamais remplacé). Null = aucun aliment reconnu.
     * `ciqualForName` : clé de la recherche automatique (version Ciqual, révision des règles, nom du produit) ; un nom
     * modifié ou des règles nouvelles relancent la recherche.
     */
    ciqualCode: integer("ciqual_code"),
    ciqualSource: text("ciqual_source"),
    ciqualForName: text("ciqual_for_name"),
    createdAt: createdAt(),
  },
  (t) => [
    index("purchase_items_platform_idx").on(t.platformItemId),
    check(
      "purchase_items_ciqual_source_ck",
      sql`${t.ciqualSource} IS NULL OR ${t.ciqualSource} IN ('auto', 'choisi', 'aucun')`,
    ),
    check(
      "purchase_items_opened_life_ck",
      sql`${t.openedShelfLifeDays} IS NULL OR ${t.openedShelfLifeDays} BETWEEN 1 AND 60`,
    ),
    check("purchase_items_pack_ck", sql`${t.packSize} IS NULL OR ${t.packSize} > 0`),
    check(
      "purchase_items_net_ck",
      sql`(${t.netQuantity} IS NULL AND ${t.netUnit} IS NULL) OR (${t.netQuantity} > 0 AND ${t.netUnit} IN ('L', 'cl', 'ml', 'kg', 'g'))`,
    ),
    check("purchase_items_vat_ck", sql`${t.vatRate} IS NULL OR ${t.vatRate} IN (0, 0.055, 0.10, 0.20)`),
    check("purchase_items_catalog_ck", sql`${t.catalogPriceHt} IS NULL OR ${t.catalogPriceHt} >= 0`),
    uniqueIndex("purchase_items_org_name_unit_uq").on(t.organizationId, sql`lower(${t.name})`, t.unit),
    uniqueIndex("purchase_items_org_barcode_uq")
      .on(t.organizationId, t.barcode)
      .where(sql`${t.barcode} IS NOT NULL`),
    check("purchase_items_unit_ck", sql`${t.unit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
  ],
);

/**
 * Catégories (familles) de produits propres à chaque restaurant (v0.356, demande du porteur du 12/12/2026) : ordre des
 * pastilles, icône choisie ou image importée (déjà ramenée à la taille d'une icône par le navigateur). Appliquées partout
 * où les familles s'affichent (Commander, Mercuriales). Le nom affiché reste celui porté par les produits.
 */
export const purchaseFamilies = pgTable(
  "purchase_families",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("purchase_families_org_key_uq").on(t.organizationId, t.familyKey),
    check("purchase_families_position_ck", sql`${t.position} IS NULL OR ${t.position} >= 0`),
    check(
      "purchase_families_image_ck",
      sql`(${t.image} IS NULL AND ${t.imageMime} IS NULL) OR (${t.imageMime} IN ('image/png', 'image/jpeg', 'image/webp') AND octet_length(${t.image}) <= 204800)`,
    ),
  ],
);

export const purchaseInvoices = pgTable(
  "purchase_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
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
    purchaseOrderId: uuid("purchase_order_id").references((): AnyPgColumn => purchaseOrders.id, {
      onDelete: "restrict",
    }),
    /** Demande d'avoir soldée par cet avoir. */
    creditRequestId: uuid("credit_request_id").references((): AnyPgColumn => creditRequests.id, {
      onDelete: "restrict",
    }),
    dataStatus: dataStatusEnum("data_status").notNull().default("real_unvalidated"),
    notes: text("notes"),
    /** Payée (date de paiement) : posée par le rapprochement bancaire ou à la main. Sans date, la facture compte dans la prévision de trésorerie. */
    paidAt: date("paid_at", { mode: "string" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancellationReason: text("cancellation_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("purchase_invoices_period_idx").on(t.organizationId, t.establishmentId, t.invoiceDate),
    uniqueIndex("purchase_invoices_number_uq")
      .on(t.organizationId, t.supplierId, t.kind, sql`lower(${t.invoiceNumber})`)
      .where(sql`${t.cancelledAt} IS NULL`),
    // Avoir partiel (audit Achats du 20/12/2026, AV-01) : plusieurs avoirs peuvent solder une même demande, l'un après l'autre.
    index("purchase_invoices_credit_request_idx")
      .on(t.creditRequestId)
      .where(sql`${t.creditRequestId} IS NOT NULL`),
    uniqueIndex("purchase_invoices_order_uq")
      .on(t.purchaseOrderId)
      .where(sql`${t.cancelledAt} IS NULL AND ${t.kind} = 'invoice' AND ${t.purchaseOrderId} IS NOT NULL`),
    check("purchase_invoices_kind_ck", sql`${t.kind} IN ('invoice', 'credit_note')`),
    check("purchase_invoices_ttc_ck", sql`${t.totalTtc} = ${t.totalHt} + ${t.totalVat}`),
    check("purchase_invoices_due_ck", sql`${t.dueDate} IS NULL OR ${t.dueDate} >= ${t.invoiceDate}`),
  ],
);

export const purchaseInvoiceLines = pgTable(
  "purchase_invoice_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => purchaseInvoices.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("purchase_lines_invoice_idx").on(t.invoiceId),
    index("purchase_lines_item_idx").on(t.organizationId, t.itemId),
    check("purchase_lines_qty_ck", sql`${t.quantity} > 0`),
    check("purchase_lines_price_ck", sql`${t.unitPriceHt} >= 0`),
  ],
);

/** Inventaire physique daté d'un établissement. Brouillon modifiable, puis validé (figé). */
export const inventories = pgTable(
  "inventories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    countDate: date("count_date").notNull(),
    label: text("label"),
    status: text("status").notNull().default("draft"),
    totalValue: money("total_value"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    validatedBy: uuid("validated_by").references(() => users.id),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("inventories_est_idx").on(t.organizationId, t.establishmentId, t.countDate),
    check("inventories_status_ck", sql`${t.status} IN ('draft', 'validated')`),
    uniqueIndex("inventories_validated_day_uq")
      .on(t.establishmentId, t.countDate)
      .where(sql`${t.status} = 'validated'`),
  ],
);

export const inventoryLines = pgTable(
  "inventory_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    inventoryId: uuid("inventory_id")
      .notNull()
      .references(() => inventories.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "restrict" }),
    quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
    /** Coût unitaire HT retenu à la validation (dernier prix d'achat à la date d'inventaire). Null = prix inconnu. */
    unitCost: numeric("unit_cost", { precision: 19, scale: 6 }),
    value: money("value"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("inventory_lines_item_uq").on(t.inventoryId, t.itemId),
    check("inventory_lines_qty_ck", sql`${t.quantity} >= 0`),
  ],
);

/**
 * Catégories des fiches techniques (v0.221) : Entrées, Pizzas, Sauces et condiments… avec une icône. Liste d'un restaurant
 * créée d'office (`key` = catégorie par défaut, src/lib/recipes/categories.ts), modifiable ; `key` null = ajoutée par le restaurant.
 */
export const recipeCategories = pgTable(
  "recipe_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    key: text("key"),
    name: text("name").notNull(),
    icon: text("icon").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("recipe_categories_org_idx").on(t.organizationId, t.sortOrder),
    uniqueIndex("recipe_categories_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("recipe_categories_key_uq")
      .on(t.organizationId, t.key)
      .where(sql`${t.key} IS NOT NULL`),
  ],
);

/**
 * Table de composition nutritionnelle Ciqual (Anses, Licence Ouverte, v0.764) : valeurs pour 100 g, téléchargée par le
 * planificateur depuis ciqual.anses.fr (une fois par version publiée). Null = valeur absente de la table (« - ») ;
 * les valeurs « < x » et « traces » sont gardées à part (`belowThreshold`) et comptées 0, signalé à l'affichage.
 * Données publiques communes, aucune colonne organization_id.
 */
export const ciqualFoods = pgTable(
  "ciqual_foods",
  {
    code: integer("code").primaryKey(),
    name: text("name").notNull(),
    subgroup: text("subgroup"),
    kcal: numeric("kcal", { precision: 10, scale: 3 }),
    protein: numeric("protein", { precision: 10, scale: 3 }),
    carbs: numeric("carbs", { precision: 10, scale: 3 }),
    sugars: numeric("sugars", { precision: 10, scale: 3 }),
    fat: numeric("fat", { precision: 10, scale: 3 }),
    saturatedFat: numeric("saturated_fat", { precision: 10, scale: 3 }),
    fibre: numeric("fibre", { precision: 10, scale: 3 }),
    salt: numeric("salt", { precision: 10, scale: 3 }),
    belowThreshold: text("below_threshold")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    version: text("version").notNull(),
    /** Dernière écriture de la ligne (téléchargement de la table). */
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ciqual_foods_name_idx").on(sql`lower(${t.name})`)],
);

/** Fiche technique : recette d'un plat ou d'une boisson vendue. */
export const recipes = pgTable(
  "recipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
    steps: jsonb("steps")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Marge brute minimum visée (% du prix de vente HT) ; null = valeur par défaut. */
    targetMarginPct: numeric("target_margin_pct", { precision: 5, scale: 2 }),
    /** Allergènes ajoutés à la main (en plus de ceux des ingrédients), ex. contamination en cuisine. */
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    allergenTraces: text("allergen_traces")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Contrôle qualité par plat (v0.162) : poids d'une portion servie en grammes, tolérance en %, dressage attendu. Null = pas de cible. */
    portionWeightG: integer("portion_weight_g"),
    qualityTolerancePct: smallint("quality_tolerance_pct"),
    platingStandard: text("plating_standard"),
    /** Étiquettes cuisine (v0.170) : durée de conservation après fabrication (J+n) et consigne de conservation imprimée. Null = à saisir à l'impression. */
    shelfLifeDays: smallint("shelf_life_days"),
    storageNote: text("storage_note"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("recipes_category_idx").on(t.categoryId),
    check("recipes_shelf_life_ck", sql`${t.shelfLifeDays} IS NULL OR ${t.shelfLifeDays} BETWEEN 1 AND 90`),
    uniqueIndex("recipes_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    check("recipes_portions_ck", sql`${t.portions} > 0`),
    check(
      "recipes_yield_ck",
      sql`(${t.yieldQuantity} IS NULL AND ${t.yieldUnit} IS NULL) OR (${t.yieldQuantity} > 0 AND ${t.yieldUnit} IS NOT NULL)`,
    ),
    check(
      "recipes_margin_ck",
      sql`${t.targetMarginPct} IS NULL OR (${t.targetMarginPct} >= 0 AND ${t.targetMarginPct} < 100)`,
    ),
    check(
      "recipes_quality_ck",
      sql`(${t.portionWeightG} IS NULL OR ${t.portionWeightG} BETWEEN 1 AND 20000) AND (${t.qualityTolerancePct} IS NULL OR ${t.qualityTolerancePct} BETWEEN 1 AND 50)`,
    ),
    check(
      "recipes_yield_unit_ck",
      sql`${t.yieldUnit} IS NULL OR ${t.yieldUnit} IN (${sql.raw(sqlInList(YIELD_UNIT_CODES))})`,
    ),
  ],
);

export const recipeLines = pgTable(
  "recipe_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("recipe_lines_recipe_idx").on(t.recipeId),
    check("recipe_lines_waste_ck", sql`${t.wastePct} IS NULL OR (${t.wastePct} >= 0 AND ${t.wastePct} < 100)`),
    index("recipe_lines_sub_idx").on(t.subRecipeId),
    check("recipe_lines_qty_ck", sql`${t.quantity} > 0`),
    check("recipe_lines_source_ck", sql`(${t.itemId} IS NULL) <> (${t.subRecipeId} IS NULL)`),
    check("recipe_lines_self_ck", sql`${t.subRecipeId} IS NULL OR ${t.subRecipeId} <> ${t.recipeId}`),
  ],
);

/**
 * Versions d'une fiche technique (K-115) : composition (portions, rendement, lignes) applicable à partir d'une date.
 * La version 1 n'a pas de date (« depuis toujours ») ; une modification de composition crée une version datée.
 * La consommation théorique et le menu engineering appliquent à chaque jour de vente la version en vigueur ce jour-là.
 */
export const recipeVersions = pgTable(
  "recipe_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** NULL = version d'origine (s'applique à toutes les ventes antérieures à la version suivante). */
    effectiveFrom: date("effective_from", { mode: "string" }),
    portions: numeric("portions", { precision: 10, scale: 2 }).notNull(),
    yieldQuantity: numeric("yield_quantity", { precision: 19, scale: 4 }),
    yieldUnit: text("yield_unit").$type<(typeof YIELD_UNIT_CODES)[number]>(),
    lines: jsonb("lines")
      .$type<
        {
          itemId: string | null;
          subRecipeId: string | null;
          quantity: string;
          unit: string;
          wastePct?: string | null;
        }[]
      >()
      .notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("recipe_versions_no_uq").on(t.recipeId, t.version),
    uniqueIndex("recipe_versions_from_uq").on(t.recipeId, t.effectiveFrom),
    uniqueIndex("recipe_versions_origin_uq")
      .on(t.recipeId)
      .where(sql`${t.effectiveFrom} IS NULL`),
    index("recipe_versions_org_idx").on(t.organizationId, t.effectiveFrom),
    check(
      "recipe_versions_ck",
      sql`${t.version} >= 1 AND ${t.portions} > 0 AND ((${t.version} = 1) = (${t.effectiveFrom} IS NULL))`,
    ),
    check(
      "recipe_versions_yield_unit_ck",
      sql`${t.yieldUnit} IS NULL OR ${t.yieldUnit} IN (${sql.raw(sqlInList(YIELD_UNIT_CODES))})`,
    ),
  ],
);

/** Seuils de stock d'un produit pour un établissement (en unité de stock). */
export const itemStockSettings = pgTable(
  "item_stock_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "cascade" }),
    minStock: numeric("min_stock", { precision: 19, scale: 4 }),
    targetStock: numeric("target_stock", { precision: 19, scale: 4 }),
    /** Seuil de surstock en jours de couverture propre au produit (FIN-STOCK-007) ; NULL = réglage de l'établissement. */
    overstockDays: integer("overstock_days"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("item_stock_settings_uq").on(t.establishmentId, t.itemId),
    check(
      "item_stock_settings_ck",
      sql`(${t.minStock} IS NULL OR ${t.minStock} >= 0) AND (${t.targetStock} IS NULL OR ${t.targetStock} >= 0) AND (${t.overstockDays} IS NULL OR ${t.overstockDays} BETWEEN 1 AND 365)`,
    ),
  ],
);

/** Rotation et surstock par établissement (FIN-STOCK-007). overstock_days NULL = aucune alerte (aucun seuil inventé). */
export const stockRotationSettings = pgTable(
  "stock_rotation_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("stock_rotation_settings_est_uq").on(t.establishmentId),
    check("stock_rotation_overstock_ck", sql`${t.overstockDays} IS NULL OR ${t.overstockDays} BETWEEN 1 AND 365`),
    check("stock_rotation_lookback_ck", sql`${t.lookbackDays} BETWEEN 7 AND 365`),
    check("stock_rotation_basis_ck", sql`${t.levelBasis} IN ('compte', 'theorique')`),
    check("stock_rotation_expiry_ck", sql`${t.expiryAlertDays} BETWEEN 0 AND 30`),
  ],
);

/**
 * Lot reçu avec une date limite (DLC ou DDM, ex-DLUO) : saisi à la réception d'une commande ou à la main (livraison sans commande).
 * Le reste en stock est estimé à la lecture (premier entré, premier sorti) ; un lot est clos quand il est écoulé, jeté ou retourné.
 */
export const stockExpiryLots = pgTable(
  "stock_expiry_lots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** HX-15 (v0.612) : un produit qui a des lots ne s'efface pas (lots = registre DLC, ajout seul, seule la clôture change). */
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "no action" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_expiry_lots_loss_idx")
      .on(t.lossId)
      .where(sql`${t.lossId} IS NOT NULL`),
    index("stock_expiry_lots_open_idx")
      .on(t.organizationId, t.establishmentId, t.expiresOn)
      .where(sql`${t.closedAt} IS NULL`),
    index("stock_expiry_lots_item_idx").on(t.establishmentId, t.itemId),
    check("stock_expiry_lots_kind_ck", sql`${t.kind} IN ('dlc', 'ddm')`),
    check("stock_expiry_lots_qty_ck", sql`${t.quantity} > 0`),
    check(
      "stock_expiry_lots_close_ck",
      sql`(${t.closedAt} IS NULL) = (${t.closedReason} IS NULL) AND (${t.closedReason} IS NULL OR ${t.closedReason} IN ('ecoule', 'perte', 'retour', 'erreur'))`,
    ),
  ],
);

/** Perte déclarée (casse, péremption…) : quantité en unité de stock, valorisée au dernier prix connu. Annulable, jamais modifiée. */
export const stockLosses = pgTable(
  "stock_losses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "restrict" }),
    lossDate: date("loss_date").notNull(),
    quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
    reason: text("reason").notNull(),
    comment: text("comment"),
    unitCost: numeric("unit_cost", { precision: 19, scale: 6 }),
    value: money("value"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    /** Marchandise retirée du stock à la création d'une demande d'avoir (retour au fournisseur). */
    creditRequestId: uuid("credit_request_id").references((): AnyPgColumn => creditRequests.id, {
      onDelete: "restrict",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_losses_est_idx").on(t.organizationId, t.establishmentId, t.lossDate),
    check("stock_losses_qty_ck", sql`${t.quantity} > 0`),
    check(
      "stock_losses_reason_ck",
      sql`${t.reason} IN ('peremption', 'casse', 'erreur_production', 'retour_client', 'repas_personnel', 'offert', 'vol', 'retour_fournisseur', 'autre')`,
    ),
  ],
);

/** Bon de commande fournisseur : brouillon → envoyée → confirmée → reçue (ou annulée). Figé une fois reçu ou annulé. */
export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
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
    /**
     * Facture comparée au moment de « vus et traités » (son numéro, sinon son identifiant), null s'il n'y en avait pas encore :
     * une facture trop chère arrivée après est de nouveau signalée. « toutes » : traité avant que ce soit noté (C03-203).
     */
    supplierGapsAckInvoice: text("supplier_gaps_ack_invoice"),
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
    /**
     * Numéro client imprimé sur le bon au moment de l'envoi (audit Achats du 20/12/2026, NC-01) : figé, pour qu'un bon déjà
     * envoyé se réimprime à l'identique même si le numéro de l'établissement change ensuite. Null = envoyé sans numéro client.
     */
    sentCustomerRef: text("sent_customer_ref"),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("purchase_orders_group_idx").on(t.groupId),
    index("purchase_orders_approval_idx")
      .on(t.organizationId, t.establishmentId)
      .where(sql`${t.approvalRequestedAt} IS NOT NULL AND ${t.status} = 'draft'`),
    check(
      "purchase_orders_cost_center_ck",
      sql`${t.costCenter} IS NULL OR ${t.costCenter} IN ('cuisine', 'bar', 'salle', 'entretien')`,
    ),
    index("purchase_orders_backorder_idx").on(t.backorderOfId),
    index("purchase_orders_template_idx").on(t.templateId),
    index("purchase_orders_est_idx").on(t.organizationId, t.establishmentId, t.status),
    // Livraisons reçues sur une période : sans lui, un mois relisait toutes les commandes depuis l'ouverture (C12-343).
    index("purchase_orders_received_idx").on(t.organizationId, t.establishmentId, t.receivedDate),
    uniqueIndex("purchase_orders_number_uq").on(t.organizationId, t.number),
    check("purchase_orders_status_ck", sql`${t.status} IN ('draft', 'sent', 'confirmed', 'received', 'cancelled')`),
    check(
      "purchase_orders_time_ck",
      sql`${t.receivedTime} IS NULL OR ${t.receivedTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);

/**
 * Inventaire express de la semaine (lot 3 de l'audit Achats, A-21) : les 20 produits qui pèsent le plus, comptés en quelques
 * minutes et comparés au stock attendu. Ce n'est PAS un inventaire validé : il ne change ni le stock, ni la valorisation, ni le
 * coût matière (un inventaire partiel fausserait le stock des autres produits). Lignes figées au moment de l'enregistrement.
 */
export const expressCounts = pgTable(
  "express_counts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    countDate: date("count_date").notNull(),
    lines: jsonb("lines").notNull().$type<ExpressCountLine[]>(),
    /** Somme des écarts valorisés (négatif = il manque de la marchandise), HT ; null si aucun écart n'est chiffrable. */
    gapValue: money("gap_value"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("express_counts_est_idx").on(t.establishmentId, t.countDate),
    index("express_counts_org_idx").on(t.organizationId),
    index("express_counts_created_by_idx").on(t.createdBy),
  ],
);

/** Budget d'achat de la semaine par poste et par établissement (v0.401), HT. Au-delà, la commande d'un non-valideur devient « à valider ». */
export const purchaseBudgets = pgTable(
  "purchase_budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    costCenter: text("cost_center").notNull(),
    weeklyHt: money("weekly_ht").notNull(),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("purchase_budgets_est_center_uq").on(t.establishmentId, t.costCenter),
    index("purchase_budgets_org_idx").on(t.organizationId),
    check("purchase_budgets_center_ck", sql`${t.costCenter} IN ('cuisine', 'bar', 'salle', 'entretien')`),
    check("purchase_budgets_amount_ck", sql`${t.weeklyHt} > 0`),
  ],
);

/**
 * Panier partagé (lot 2 Achats, A-16) : un panier par établissement, commencé sur la tablette, fini sur le téléphone.
 * Lignes { produit, fournisseur, quantité dans les colis du fournisseur } ; la dernière écriture gagne (version = updated_at).
 */
export const purchaseCarts = pgTable(
  "purchase_carts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    lines: jsonb("lines")
      .$type<{ itemId: string; supplierId: string; amount: string; pack?: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("purchase_carts_establishment_uq").on(t.establishmentId),
    index("purchase_carts_org_idx").on(t.organizationId),
  ],
);

export const purchaseOrderLines = pgTable(
  "purchase_order_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    uniqueIndex("purchase_order_lines_item_uq").on(t.orderId, t.itemId),
    // L'isolation ajoute la société à chaque lecture : les lignes d'une commande se trouvent par les deux ensemble (C12-343).
    index("purchase_order_lines_org_order_idx").on(t.organizationId, t.orderId),
    check(
      "purchase_order_lines_qty_ck",
      sql`${t.quantity} > 0 AND ${t.unitPriceHt} >= 0 AND (${t.receivedQuantity} IS NULL OR ${t.receivedQuantity} >= 0)`,
    ),
  ],
);

/**
 * Commande récurrente (V2 §6) : liste de produits habituelle chez un fournisseur, préparée en brouillon les jours choisis.
 * Jamais envoyée toute seule : le brouillon attend la relecture de la personne qui commande.
 */
export const orderTemplates = pgTable(
  "order_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Jours ISO (1 = lundi … 7 = dimanche) où le brouillon est préparé ; vide = jamais automatiquement (modèle seulement). */
    weekdays: integer("weekdays")
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    active: boolean("active").notNull().default(true),
    lastPreparedOn: date("last_prepared_on", { mode: "string" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("order_templates_org_idx").on(t.organizationId, t.establishmentId),
    index("order_templates_est_idx").on(t.establishmentId),
    index("order_templates_supplier_idx").on(t.supplierId),
    index("order_templates_created_by_idx").on(t.createdBy),
    check("order_templates_weekdays_ck", sql`${t.weekdays} <@ ARRAY[1,2,3,4,5,6,7]`),
  ],
);

export const orderTemplateLines = pgTable(
  "order_template_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    templateId: uuid("template_id")
      .notNull()
      .references(() => orderTemplates.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "cascade" }),
    /** Colis si le produit a un conditionnement, sinon quantité en unité de stock (comme une ligne de brouillon). */
    amount: numeric("amount", { precision: 19, scale: 4 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("order_template_lines_item_uq").on(t.templateId, t.itemId),
    index("order_template_lines_item_idx").on(t.itemId),
    index("order_template_lines_org_idx").on(t.organizationId),
    check("order_template_lines_amount_ck", sql`${t.amount} > 0`),
  ],
);

/**
 * Demande d'avoir au fournisseur : ouverte → envoyée → acceptée (avoir saisi et lié) ou refusée ; annulable tant qu'elle n'est pas soldée.
 * Les lignes ne sont jamais modifiées (trigger) ; refusée ou annulée = figée.
 */
export const creditRequests = pgTable(
  "credit_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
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
    /**
     * Avoir partiel accepté comme solde par un responsable (audit Achats du 20/12/2026, AV-02) : le reste est abandonné, par
     * décision humaine (motif dans close_reason). Sans cette décision, un avoir partiel laisse la demande ouverte.
     */
    remainderWaivedAt: timestamp("remainder_waived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("credit_requests_est_idx").on(t.organizationId, t.establishmentId, t.status),
    uniqueIndex("credit_requests_number_uq").on(t.organizationId, t.number),
    check(
      "credit_requests_status_ck",
      sql`${t.status} IN ('open', 'sent', 'partial', 'accepted', 'refused', 'cancelled')`,
    ),
    check("credit_requests_total_ck", sql`${t.totalHt} > 0`),
  ],
);

export const creditRequestLines = pgTable(
  "credit_request_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestId: uuid("request_id")
      .notNull()
      .references(() => creditRequests.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    index("credit_request_lines_req_idx").on(t.requestId),
    check(
      "credit_request_lines_price_gap_ck",
      sql`(${t.expectedUnitPriceHt} IS NULL AND ${t.deliveredUnitPriceHt} IS NULL) OR (${t.expectedUnitPriceHt} >= 0 AND ${t.deliveredUnitPriceHt} > ${t.expectedUnitPriceHt})`,
    ),
    check("credit_request_lines_amount_ck", sql`${t.quantity} > 0 AND ${t.unitPriceHt} > 0 AND ${t.amountHt} > 0`),
    check(
      "credit_request_lines_reason_ck",
      sql`${t.reason} IN ('manquant', 'abime', 'non_conforme', 'erreur_prix', 'erreur_quantite', 'dlc_courte', 'autre')`,
    ),
  ],
);

/** Historique des changements de prix catalogue (import d'une mercuriale ou saisie) : alimente les alertes de hausse. */
export const catalogPriceChanges = pgTable(
  "catalog_price_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
    /** Prix HT par unité de stock avant et après. Ancien prix null = premier prix connu. */
    oldPriceHt: numeric("old_price_ht", { precision: 19, scale: 6 }),
    newPriceHt: numeric("new_price_ht", { precision: 19, scale: 6 }).notNull(),
    effectiveDate: date("effective_date").notNull(),
    source: text("source").notNull(),
    fileName: text("file_name"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("catalog_price_changes_org_idx").on(t.organizationId, t.effectiveDate),
    check("catalog_price_changes_source_ck", sql`${t.source} IN ('import', 'manual')`),
    check(
      "catalog_price_changes_price_ck",
      sql`${t.newPriceHt} >= 0 AND (${t.oldPriceHt} IS NULL OR ${t.oldPriceHt} >= 0)`,
    ),
  ],
);

/**
 * Avis de paiement aux fournisseurs (v0.492, Jonas 16/12/2026) : interrupteur général du restaurant. Éteint par défaut
 * (e-mails réels envoyés à l'extérieur). `baselineEstablishments` : établissements dont les factures déjà payées au moment
 * de l'activation ont été rangées « avant l'activation », sans e-mail (aucune avalanche d'e-mails sur l'historique).
 */
export const supplierPaymentNoticeSettings = pgTable(
  "supplier_payment_notice_settings",
  {
    organizationId: uuid("organization_id")
      .primaryKey()
      .references(() => organizations.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    enabledAt: timestamp("enabled_at", { withTimezone: true }),
    enabledBy: uuid("enabled_by").references(() => users.id, { onDelete: "set null" }),
    baselineEstablishments: uuid("baseline_establishments")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("supplier_payment_notice_settings_enabled_by_idx").on(t.enabledBy)],
);

/**
 * Journal des avis de paiement : une ligne par facture payée vue par ALTAIR (jamais deux : index unique par pièce), avec
 * l'e-mail parti ou la raison pour laquelle rien n'est parti. Source : facture Pennylane (payée dans Pennylane ou par la
 * banque puis rapprochée), virement lu dans les transactions Pennylane avant rapprochement, ou facture ALTAIR marquée payée
 * (relevé importé, établissement sans Pennylane).
 */
export const supplierPaymentNotices = pgTable(
  "supplier_payment_notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("supplier_payment_notices_uq").on(t.organizationId, t.source, t.sourceRef),
    uniqueIndex("supplier_payment_notices_tx_uq")
      .on(t.transactionRef)
      .where(sql`${t.transactionRef} IS NOT NULL`),
    index("supplier_payment_notices_list_idx").on(t.organizationId, t.createdAt),
    index("supplier_payment_notices_establishment_idx").on(t.establishmentId),
    index("supplier_payment_notices_supplier_idx").on(t.supplierId),
    index("supplier_payment_notices_outbox_idx").on(t.emailOutboxId),
    check("supplier_payment_notices_source_ck", sql`${t.source} IN ('pennylane', 'altair')`),
    check("supplier_payment_notices_via_ck", sql`${t.paidVia} IN ('pennylane', 'banque', 'altair')`),
    check(
      "supplier_payment_notices_status_ck",
      sql`${t.status} IN ('en_file', 'historique', 'sans_email', 'fournisseur_inconnu', 'desactive', 'sans_boite')`,
    ),
  ],
);

/** Photos jointes à une demande d'avoir (produit abîmé, colis ouvert, étiquette) : 4 au maximum, 5 Mo chacune. */
export const creditRequestPhotos = pgTable(
  "credit_request_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestId: uuid("request_id")
      .notNull()
      .references(() => creditRequests.id, { onDelete: "cascade" }),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("credit_request_photos_req_idx").on(t.organizationId, t.requestId),
    check("credit_request_photos_size_ck", sql`${t.size} <= 5242880`),
    check("credit_request_photos_mime_ck", sql`${t.mime} IN ('image/jpeg', 'image/png', 'image/webp')`),
  ],
);

/**
 * Avoirs reçus du fournisseur pour une demande d'avoir (audit Achats du 20/12/2026, AV-01) : saisis par le restaurant (numéro,
 * date, montant HT) ou créés quand l'administration ALTAIR enregistre l'avoir comme pièce d'achat. Leur somme fait le montant
 * récupéré ; la demande n'est soldée que si elle est couverte entièrement, ou si un responsable accepte le reste comme perdu.
 * Jamais effacé : un avoir saisi par erreur est annulé avec un motif.
 */
export const creditRequestReceipts = pgTable(
  "credit_request_receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestId: uuid("request_id")
      .notNull()
      .references(() => creditRequests.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    creditNoteNumber: text("credit_note_number").notNull(),
    creditNoteDate: date("credit_note_date").notNull(),
    amountHt: money("amount_ht").notNull(),
    /** Pièce d'achat « avoir » enregistrée par l'administration ALTAIR, si l'avoir vient de là. */
    purchaseInvoiceId: uuid("purchase_invoice_id").references((): AnyPgColumn => purchaseInvoices.id, {
      onDelete: "restrict",
    }),
    note: text("note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
  },
  (t) => [
    index("credit_request_receipts_req_idx").on(t.requestId),
    index("credit_request_receipts_org_idx").on(t.organizationId),
    index("credit_request_receipts_supplier_idx").on(t.supplierId, t.creditNoteNumber),
    index("credit_request_receipts_created_by_idx").on(t.createdBy),
    index("credit_request_receipts_cancelled_by_idx").on(t.cancelledBy),
    uniqueIndex("credit_request_receipts_invoice_uq").on(t.purchaseInvoiceId),
    uniqueIndex("credit_request_receipts_number_uq")
      .on(t.requestId, sql`lower(${t.creditNoteNumber})`)
      .where(sql`${t.cancelledAt} IS NULL`),
    check("credit_request_receipts_amount_ck", sql`${t.amountHt} > 0`),
  ],
);

/**
 * Photothèque ALTAIR des produits (v0.366, demande du porteur) : photos déposées une fois par l'administration ALTAIR
 * (ZIP, une image par produit nommée par produit, rangée par catégorie) et montrées automatiquement sur les produits de
 * même nom de TOUS les comptes, sans rien copier chez eux. La photo mise par un restaurant passe toujours avant.
 * Table de la plateforme : pas d'organization_id. Jamais d'image dans le dépôt.
 */
export const productPhotoLibrary = pgTable(
  "product_photo_library",
  {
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
    aliases: text("aliases")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("product_photo_library_key_uq").on(t.nameKey),
    uniqueIndex("product_photo_library_sha_uq").on(t.sha256),
  ],
);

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
 * Seuils d'achat : seuil de hausse, fenêtre de mesure et tolérance de réception. establishment_id NULL = réglage de l'organisation.
 * Chaque champ NULL = hériter (établissement → organisation → défaut du cahier des charges : 5 % sur 90 jours, tolérance 0).
 */
export const purchaseControlSettings = pgTable(
  "purchase_control_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    riseThresholdPct: numeric("rise_threshold_pct", { precision: 5, scale: 2 }),
    riseWindowDays: integer("rise_window_days"),
    receptionTolerancePct: numeric("reception_tolerance_pct", { precision: 5, scale: 2 }),
    /**
     * Tolérance d'écart de prix en % (audit Achats du 20/12/2026, lot 2) : un prix facturé ou livré qui s'écarte du prix
     * commandé de moins de ce pourcentage n'est pas signalé (l'écart reste affiché). NULL = hériter ; défaut 0 (tout écart).
     */
    priceTolerancePct: numeric("price_tolerance_pct", { precision: 5, scale: 2 }),
    /** Bloquer l'envoi d'une commande sans numéro client chez le fournisseur (lot 2). NULL = hériter ; défaut non. */
    requireCustomerRef: boolean("require_customer_ref"),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("purchase_control_settings_org_uq")
      .on(t.organizationId)
      .where(sql`${t.establishmentId} IS NULL`),
    uniqueIndex("purchase_control_settings_est_uq")
      .on(t.establishmentId)
      .where(sql`${t.establishmentId} IS NOT NULL`),
    check(
      "purchase_control_settings_ck",
      sql`(${t.riseThresholdPct} IS NULL OR (${t.riseThresholdPct} > 0 AND ${t.riseThresholdPct} <= 100)) AND (${t.riseWindowDays} IS NULL OR ${t.riseWindowDays} BETWEEN 7 AND 365) AND (${t.receptionTolerancePct} IS NULL OR (${t.receptionTolerancePct} >= 0 AND ${t.receptionTolerancePct} <= 50)) AND (${t.priceTolerancePct} IS NULL OR (${t.priceTolerancePct} >= 0 AND ${t.priceTolerancePct} <= 20))`,
    ),
  ],
);

/** Offre d'un fournisseur pour un produit : prix HT par unité d'offre et contenu (ex. colis de 5 kg). Archivée, jamais supprimée. */
export const supplierOffers = pgTable(
  "supplier_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedBy: uuid("updated_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("supplier_offers_item_idx").on(t.organizationId, t.itemId),
    index("supplier_offers_platform_idx").on(t.platformOfferId),
    index("supplier_offers_supplier_idx").on(t.organizationId, t.supplierId),
    uniqueIndex("supplier_offers_active_uq")
      .on(t.itemId, t.supplierId, sql`lower(coalesce(${t.supplierRef}, ''))`)
      .where(sql`${t.archivedAt} IS NULL`),
    check("supplier_offers_price_ck", sql`${t.priceHt} >= 0 AND ${t.contentQuantity} > 0`),
    check("supplier_offers_order_pack_ck", sql`${t.orderPackSize} IS NULL OR ${t.orderPackSize} > 0`),
    check("supplier_offers_unit_ck", sql`${t.contentUnit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
    check("supplier_offers_source_ck", sql`${t.source} IN ('manual', 'import', 'migration', 'demande_prix')`),
  ],
);

/** Transfert de stock entre deux établissements de la même organisation : figé, annulable avec motif (FIN-STOCK-008). */
export const stockTransfers = pgTable(
  "stock_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    fromEstablishmentId: uuid("from_establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    toEstablishmentId: uuid("to_establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    /** TR-AAAA-NNNN attribué à la création. */
    number: text("number").notNull(),
    transferDate: date("transfer_date").notNull(),
    comment: text("comment"),
    totalValue: money("total_value").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("stock_transfers_number_uq").on(t.organizationId, t.number),
    index("stock_transfers_from_idx").on(t.organizationId, t.fromEstablishmentId, t.transferDate),
    index("stock_transfers_to_idx").on(t.organizationId, t.toEstablishmentId, t.transferDate),
    check("stock_transfers_distinct_ck", sql`${t.fromEstablishmentId} <> ${t.toEstablishmentId}`),
  ],
);

/** Ligne de transfert : quantité en unité de stock, coût unitaire de sortie (méthode de l'organisation) et valeur figés. */
export const stockTransferLines = pgTable(
  "stock_transfer_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => stockTransfers.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "restrict" }),
    quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
    unitCost: numeric("unit_cost", { precision: 19, scale: 6 }).notNull(),
    value: money("value").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("stock_transfer_lines_item_uq").on(t.transferId, t.itemId),
    index("stock_transfer_lines_item_idx").on(t.organizationId, t.itemId),
    check("stock_transfer_lines_ck", sql`${t.quantity} > 0 AND ${t.unitCost} >= 0`),
  ],
);

/**
 * Photo (ou PDF) d'un bon de livraison, lue automatiquement par le service d'IA de l'organisation (clé Anthropic) :
 * lignes extraites conservées telles que lues ; la comparaison avec la commande est recalculée à chaque affichage.
 */
export const deliveryNoteScans = pgTable(
  "delivery_note_scans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    content: bytea("content").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    /** lu (lignes extraites), echec (lecture impossible : voir error). */
    status: text("status").notNull(),
    extracted: jsonb("extracted").$type<{
      supplierName: string | null;
      number: string | null;
      date: string | null;
      lines: {
        label: string;
        reference: string | null;
        quantity: string | null;
        unit: string | null;
        unitPriceHt: string | null;
        lineHt: string | null;
      }[];
      engine?: "ocr" | "ia";
      learned?: { itemId: string; name: string; kind: "barcode" | "supplier_ref"; code: string }[];
      /** Bon de plusieurs pages : lectures des pages précédentes, dans l'ordre. `lines` réunit alors toutes les pages (C03-204). */
      pages?: string[];
    }>(),
    error: text("error"),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("delivery_note_scans_order_idx").on(t.orderId, t.createdAt),
    index("delivery_note_scans_org_idx").on(t.organizationId, t.createdAt),
    check("delivery_note_scans_status_ck", sql`${t.status} IN ('lu', 'echec')`),
    check("delivery_note_scans_size_ck", sql`${t.size} > 0 AND ${t.size} <= 10485760`),
  ],
);

/**
 * Menus prédéfinis (v0.113) : formules de la carte, menus de groupe et menus d'événement (Noël, Saint-Valentin…)
 * avec leurs dates. Lignes par personne (prix TTC et taux de TVA), reprises telles quelles dans un devis.
 */
export const setMenus = pgTable(
  "set_menus",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull(),
    occasion: text("occasion"),
    description: text("description"),
    lines: jsonb("lines")
      .$type<{ label: string; description: string | null; unitPriceTtc: string; vatRate: string }[]>()
      .notNull(),
    minGuests: integer("min_guests"),
    maxGuests: integer("max_guests"),
    availableFrom: date("available_from", { mode: "string" }),
    availableTo: date("available_to", { mode: "string" }),
    /** Fiches techniques du menu (une portion par personne) : coût matière estimé. */
    recipeIds: uuid("recipe_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** Formule à choix (v0.171) : étapes (entrée, plat, dessert…), plats au choix et supplément TTC par plat. Vide = fiches de `recipeIds`. */
    courses: jsonb("courses")
      .$type<{ label: string; choices: { recipeId: string; supplementTtc: string }[] }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("set_menus_est_idx").on(t.organizationId, t.establishmentId, t.category),
    check("set_menus_category_ck", sql`${t.category} IN ('carte', 'groupe', 'evenement')`),
    check(
      "set_menus_guests_ck",
      sql`(${t.minGuests} IS NULL OR ${t.minGuests} > 0) AND (${t.maxGuests} IS NULL OR ${t.maxGuests} > 0) AND (${t.minGuests} IS NULL OR ${t.maxGuests} IS NULL OR ${t.minGuests} <= ${t.maxGuests})`,
    ),
    check(
      "set_menus_dates_ck",
      sql`${t.availableFrom} IS NULL OR ${t.availableTo} IS NULL OR ${t.availableFrom} <= ${t.availableTo}`,
    ),
  ],
);

/**
 * Historique des prix d'une offre fournisseur (K-120) : une ligne par prix ou contenu connu (création, modification à la
 * main, mercuriale importée ; reprise de l'existant à la migration). L'offre garde son prix courant.
 */
export const supplierOfferPrices = pgTable(
  "supplier_offer_prices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    offerId: uuid("offer_id")
      .notNull()
      .references(() => supplierOffers.id, { onDelete: "cascade" }),
    priceHt: numeric("price_ht", { precision: 19, scale: 6 }).notNull(),
    contentQuantity: numeric("content_quantity", { precision: 19, scale: 4 }).notNull(),
    contentUnit: text("content_unit").notNull().$type<(typeof PURCHASE_UNIT_CODES)[number]>(),
    effectiveDate: date("effective_date", { mode: "string" }).notNull(),
    source: text("source").notNull(),
    /** Nature du prix (audit Achats du 20/12/2026, lot 2) : tarif, promotion, prix négocié ou correction. NULL = non précisé. */
    priceKind: text("price_kind"),
    /** Motif du changement saisi par la personne qui l'a fait (lot 2). */
    reason: text("reason"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "supplier_offer_prices_kind_ck",
      sql`${t.priceKind} IS NULL OR ${t.priceKind} IN ('tarif', 'promotion', 'negocie', 'correction')`,
    ),
    index("supplier_offer_prices_offer_idx").on(t.offerId, t.effectiveDate),
    check("supplier_offer_prices_source_ck", sql`${t.source} IN ('manual', 'import', 'migration', 'demande_prix')`),
    check("supplier_offer_prices_price_ck", sql`${t.priceHt} >= 0 AND ${t.contentQuantity} > 0`),
    check(
      "supplier_offer_prices_content_unit_ck",
      sql`${t.contentUnit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`,
    ),
  ],
);

/**
 * Correspondances confirmées d'un libellé de facture fournisseur (fournisseur + libellé normalisés) vers un article ;
 * article null = « pas un produit stocké » (frais, service…). Apprises une fois, appliquées à toutes les factures suivantes.
 */
export const invoiceLabelLinks = pgTable(
  "invoice_label_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    linkKey: text("link_key").notNull(),
    supplierName: text("supplier_name"),
    label: text("label").notNull(),
    itemId: uuid("item_id").references(() => purchaseItems.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invoice_label_links_key_uq").on(t.organizationId, t.linkKey)],
);

/**
 * Demandes de prix à plusieurs fournisseurs (v0.165, FIN-PURCH-RFQ) : une liste de produits et de quantités envoyée à
 * plusieurs fournisseurs ; chacun répond en ligne par un lien personnel (ou l'acheteur saisit la réponse reçue par
 * téléphone) ; le comparatif retient le moins cher par ligne ou au total, puis crée les bons de commande en brouillon.
 */
export const priceRequests = pgTable(
  "price_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    number: text("number").notNull(),
    title: text("title").notNull(),
    replyBy: date("reply_by").notNull(),
    neededBy: date("needed_by"),
    note: text("note"),
    /** brouillon → envoyee → attribuee (bons créés) ; annulee. */
    status: text("status").notNull().default("brouillon"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    awardedAt: timestamp("awarded_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("price_requests_number_uq").on(t.organizationId, t.number),
    index("price_requests_est_idx").on(t.organizationId, t.establishmentId, t.createdAt),
    check("price_requests_status_ck", sql`${t.status} IN ('brouillon', 'envoyee', 'attribuee', 'annulee')`),
  ],
);

/** Ligne demandée : quantité en colis si le produit a un conditionnement, sinon en unité de stock (comme un bon de commande). */
export const priceRequestLines = pgTable(
  "price_request_lines",
  {
    /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestId: uuid("request_id")
      .notNull()
      .references(() => priceRequests.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "restrict" }),
    label: text("label").notNull(),
    unit: text("unit").notNull().$type<(typeof PURCHASE_UNIT_CODES)[number]>(),
    amount: numeric("amount", { precision: 19, scale: 4 }).notNull(),
    packSize: numeric("pack_size", { precision: 19, scale: 4 }),
    packLabel: text("pack_label"),
  },
  (t) => [
    uniqueIndex("price_request_lines_item_uq").on(t.requestId, t.itemId),
    check("price_request_lines_amount_ck", sql`${t.amount} > 0`),
    check("price_request_lines_unit_ck", sql`${t.unit} IN (${sql.raw(sqlInList(PURCHASE_UNIT_CODES))})`),
  ],
);

/** Fournisseur consulté : lien personnel (empreinte seule), réponse et origine (en ligne ou saisie par l'acheteur). */
export const priceRequestSuppliers = pgTable(
  "price_request_suppliers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestId: uuid("request_id")
      .notNull()
      .references(() => priceRequests.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash"),
    emailed: boolean("emailed").notNull().default(false),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    answeredVia: text("answered_via"),
    answeredName: text("answered_name"),
    answerNote: text("answer_note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("price_request_suppliers_uq").on(t.requestId, t.supplierId),
    uniqueIndex("price_request_suppliers_token_uq").on(t.tokenHash),
    check(
      "price_request_suppliers_via_ck",
      sql`${t.answeredVia} IS NULL OR ${t.answeredVia} IN ('en_ligne', 'saisie')`,
    ),
  ],
);

/** Prix proposé par un fournisseur pour une ligne, HT par unité de stock ; null = ne peut pas fournir. */
export const priceRequestOffers = pgTable(
  "price_request_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestSupplierId: uuid("request_supplier_id")
      .notNull()
      .references(() => priceRequestSuppliers.id, { onDelete: "cascade" }),
    lineId: uuid("line_id")
      .notNull()
      .references(() => priceRequestLines.id, { onDelete: "cascade" }),
    unitPriceHt: numeric("unit_price_ht", { precision: 19, scale: 6 }),
    /** Ligne retenue à l'attribution (bon de commande créé chez ce fournisseur). */
    awarded: boolean("awarded").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("price_request_offers_uq").on(t.requestSupplierId, t.lineId),
    check("price_request_offers_price_ck", sql`${t.unitPriceHt} IS NULL OR ${t.unitPriceHt} >= 0`),
  ],
);

/**
 * Commande groupée (v0.166) : une seule commande chez un fournisseur pour plusieurs établissements, répartie en un bon
 * par établissement (lignes, réception, facture et stock propres à chacun). Les frais de livraison de la commande
 * unique sont répartis au prorata des montants de chaque établissement. Envoi consolidé : un seul message au fournisseur.
 */
export const purchaseOrderGroups = pgTable(
  "purchase_order_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    number: text("number"),
    expectedDate: date("expected_date").notNull(),
    comment: text("comment"),
    status: text("status").notNull().default("draft"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("purchase_order_groups_number_uq").on(t.organizationId, t.number),
    check("purchase_order_groups_status_ck", sql`${t.status} IN ('draft', 'sent', 'cancelled')`),
  ],
);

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
 * Résumé Achats du lundi (lot 6, 13/12/2026) : une ligne par organisation et par semaine écoulée (lundi), pour n'envoyer
 * qu'une fois. Les destinataires sont les membres qui l'ont demandé (centre de notifications, sujet « resume_achats »).
 */
export const purchasingWeeklyDigests = pgTable(
  "purchasing_weekly_digests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    weekFrom: date("week_from", { mode: "string" }).notNull(),
    recipients: integer("recipients").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("purchasing_weekly_digests_uq").on(t.organizationId, t.weekFrom),
    check("purchasing_weekly_digests_recipients_ck", sql`${t.recipients} >= 0`),
  ],
);

/**
 * Adresse de réception des mercuriales (v0.694, demande de Jonas du 20/12/2026) : un alias de la boîte Gmail d'ALTAIR
 * (« boite+m-<jeton>@gmail.com ») propre à un groupe d'établissements ou à un établissement. Une mercuriale envoyée à cette
 * adresse met à jour les prix des établissements visés. Table de la plateforme (pas d'organization_id) : lue sans isolation.
 */
export const priceListInboxes = pgTable(
  "price_list_inboxes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull(),
    groupId: uuid("group_id").references(() => establishmentGroups.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("price_list_inboxes_token_uq").on(t.token),
    index("price_list_inboxes_created_by_idx").on(t.createdBy),
    index("price_list_inboxes_group_idx").on(t.groupId),
    index("price_list_inboxes_est_idx").on(t.establishmentId),
    uniqueIndex("price_list_inboxes_group_uq")
      .on(t.groupId)
      .where(sql`${t.disabledAt} IS NULL AND ${t.groupId} IS NOT NULL`),
    uniqueIndex("price_list_inboxes_est_uq")
      .on(t.establishmentId)
      .where(sql`${t.disabledAt} IS NULL AND ${t.establishmentId} IS NOT NULL`),
    check("price_list_inboxes_target_ck", sql`(${t.groupId} IS NULL) <> (${t.establishmentId} IS NULL)`),
    check("price_list_inboxes_token_ck", sql`${t.token} ~ '^[a-z0-9]{8}$'`),
  ],
);

/** E-mail reçu sur une adresse de mercuriales : jamais traité deux fois (identifiant du message), pièce jointe gardée. */
export const priceListMails = pgTable(
  "price_list_mails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    inboxId: uuid("inbox_id")
      .notNull()
      .references(() => priceListInboxes.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    fromAddress: text("from_address"),
    subject: text("subject"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    fileName: text("file_name"),
    mime: text("mime"),
    content: bytea("content"),
    status: text("status").notNull(),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("price_list_mails_msg_uq").on(t.inboxId, t.messageId),
    check("price_list_mails_status_ck", sql`${t.status} IN ('traite', 'sans_piece', 'illisible', 'erreur')`),
  ],
);

/** Ce qu'une mercuriale reçue a fait dans une organisation : prix appliqués, lignes à vérifier, ou fournisseur inconnu. */
export const priceListMailResults = pgTable(
  "price_list_mail_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    mailId: uuid("mail_id")
      .notNull()
      .references(() => priceListMails.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
    status: text("status").notNull(),
    applied: integer("applied").notNull().default(0),
    increases: integer("increases").notNull().default(0),
    /** Lignes non appliquées automatiquement (produit non reconnu, prix illisible, écart trop grand), telles que lues. */
    pending: jsonb("pending").$type<PendingPriceLine[]>().notNull().default([]),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("price_list_mail_results_uq").on(t.mailId, t.organizationId),
    index("price_list_mail_results_org_idx").on(t.organizationId, t.createdAt),
    index("price_list_mail_results_supplier_idx").on(t.supplierId),
    check(
      "price_list_mail_results_status_ck",
      sql`${t.status} IN ('appliquee', 'a_verifier', 'fournisseur_inconnu', 'erreur')`,
    ),
    check("price_list_mail_results_counts_ck", sql`${t.applied} >= 0 AND ${t.increases} >= 0`),
  ],
);

export interface PendingPriceLine {
  line: number;
  ref: string | null;
  name: string | null;
  rawPrice: string;
  itemId: string | null;
  itemName: string | null;
  /** Unité de la fiche à la lecture ; absente sur les mercuriales reçues avant le tour 68. */
  unit?: string | null;
  /** TVA écrite dans le fichier (v0.2416). */
  vatRate?: string | null;
  newPrice: string | null;
  oldPrice: string | null;
  variation: string | null;
  reason: "non_reconnu" | "prix_illisible" | "ecart" | "sans_colis" | "unite" | "nouveau" | "non_verifie";
}
