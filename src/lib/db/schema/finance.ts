/**
 * Schéma de la base, finance : Finance et ventes : ventes de la caisse, banque, Pennylane, budgets, bénéfice.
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
  time,
  numeric,
  date,
  jsonb,
  uniqueIndex,
  index,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { bytea, createdAt, money } from "./colonnes";
import { dataStatusEnum, importStatusEnum } from "./commun";
import { businessDocuments, companies, establishments, organizations, users } from "./socle";
import { purchaseInvoices, purchaseItems, recipes, suppliers } from "./achats";
import { employees } from "./rh";

export const salesImportBatches = pgTable(
  "sales_import_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    source: text("source").notNull(),
    fileName: text("file_name").notNull(),
    fileSha256: text("file_sha256").notNull(),
    rowCount: integer("row_count").notNull(),
    totalHt: money("total_ht").notNull(),
    totalTtc: money("total_ttc").notNull(),
    periodFrom: date("period_from").notNull(),
    periodTo: date("period_to").notNull(),
    status: importStatusEnum("status").notNull(),
    importedBy: uuid("imported_by")
      .notNull()
      .references(() => users.id),
    revertedAt: timestamp("reverted_at", { withTimezone: true }),
    revertedBy: uuid("reverted_by").references(() => users.id),
    /** Nombre de lignes de paiement du lot (format csv_altair_v2 ; 0 pour un lot v1). */
    paymentCount: integer("payment_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sales_batches_file_uq").on(t.establishmentId, t.fileSha256)],
);

export const salesEntries = pgTable(
  "sales_entries",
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
      .references(() => salesImportBatches.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    uniqueIndex("sales_entries_row_uq").on(t.establishmentId, t.rowHash),
    // PERF-02 (audit performance 19/12/2026) : index couvrant (INCLUDE ajouté à la main dans la migration 0270) — les totaux
    // de caisse se lisent dans l'index seul, sans relire chaque ligne de ticket.
    index("sales_entries_totals_idx").on(t.organizationId, t.establishmentId, t.businessDate),
    index("sales_entries_ticket_idx").on(t.establishmentId, t.businessDate, t.ticketRef),
    check("sales_ttc_consistency_ck", sql`${t.amountTtc} = ${t.amountHt} + ${t.vatAmount}`),
    check("sales_format_version_ck", sql`${t.formatVersion} IN (1, 2)`),
    check(
      "sales_channel_ck",
      sql`${t.channel} IS NULL OR ${t.channel} IN ('sur_place', 'emporter', 'livraison', 'click_collect', 'autre')`,
    ),
    check("sales_discount_ck", sql`${t.discountTtc} IS NULL OR ${t.discountTtc} >= 0`),
    check("sales_comp_ck", sql`${t.compTtc} IS NULL OR ${t.compTtc} >= 0`),
    check("sales_quantity_ck", sql`${t.quantity} IS NULL OR ${t.quantity} <> 0`),
  ],
);

/** Lignes de paiement d'un ticket (csv_altair_v2, K-104) : hors chiffre d'affaires, somme = TTC du ticket au centime. Immuables (trigger). */
export const salesPayments = pgTable(
  "sales_payments",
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
      .references(() => salesImportBatches.id, { onDelete: "restrict" }),
    businessDate: date("business_date").notNull(),
    ticketRef: text("ticket_ref").notNull(),
    method: text("method").notNull(),
    amountTtc: money("amount_ttc").notNull(),
    rowHash: text("row_hash").notNull(),
    dataStatus: dataStatusEnum("data_status").notNull().default("real_unvalidated"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sales_payments_row_uq").on(t.establishmentId, t.rowHash),
    index("sales_payments_period_idx").on(t.organizationId, t.establishmentId, t.businessDate),
  ],
);

/** Familles de reporting (niveau organisation) : regroupent catégories et produits à la lecture (FIN-SALES-003). */
export const salesFamilies = pgTable(
  "sales_families",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sales_families_name_uq").on(t.organizationId, sql`lower(${t.name})`)],
);

/** Correspondance catégorie ou produit → famille ; clé normalisée (sans accents, casse et espaces repliés). */
export const salesFamilyRules = pgTable(
  "sales_family_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    familyId: uuid("family_id")
      .notNull()
      .references(() => salesFamilies.id, { onDelete: "cascade" }),
    matchKind: text("match_kind").notNull(),
    matchKey: text("match_key").notNull(),
    matchLabel: text("match_label").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sales_family_rules_uq").on(t.organizationId, t.matchKind, t.matchKey),
    check("sales_family_rules_kind_ck", sql`${t.matchKind} IN ('category', 'product')`),
  ],
);

/** Horaires de service par établissement (ex. Midi 11:00–15:00) : servent à déduire le service d'une vente horodatée, à la lecture. */
export const salesServicePeriods = pgTable(
  "sales_service_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sales_service_periods_name_uq").on(t.establishmentId, sql`lower(${t.name})`),
    check(
      "sales_service_periods_time_ck",
      sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.startTime} <> ${t.endTime}`,
    ),
  ],
);

/**
 * Profils d'import des fichiers de caisse (v0.136) : association colonnes du fichier → format ALTAIR v2, reconnue par la
 * signature des en-têtes. Le même export se réimporte ensuite sans aucune saisie. Niveau organisation.
 */
export const salesImportProfiles = pgTable(
  "sales_import_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    headerSignature: text("header_signature").notNull(),
    headers: jsonb("headers").$type<string[]>().notNull(),
    mapping: jsonb("mapping").notNull(),
    useCount: integer("use_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sales_import_profiles_sig_uq").on(t.organizationId, t.headerSignature),
    check("sales_import_profiles_name_ck", sql`length(${t.name}) BETWEEN 1 AND 80`),
  ],
);

/**
 * Serveurs de caisse reliés aux salariés (FIN-SALES-010) : association choisie par la direction pour un nom de serveur
 * (clé normalisée) dans un établissement. employee_id NULL = « pas un salarié » (compte de caisse partagé, etc.).
 * Les associations automatiques (un seul salarié correspond) ne sont pas stockées : elles sont recalculées à la lecture.
 */
export const salesServerLinks = pgTable(
  "sales_server_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    serverKey: text("server_key").notNull(),
    serverLabel: text("server_label").notNull(),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sales_server_links_uq").on(t.establishmentId, t.serverKey),
    index("sales_server_links_org_idx").on(t.organizationId),
    check("sales_server_links_key_ck", sql`length(${t.serverKey}) BETWEEN 1 AND 120`),
  ],
);

export const expenseEntries = pgTable(
  "expense_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: uuid("deleted_by").references(() => users.id),
    deletionReason: text("deletion_reason"),
    /** Double comptage avec les factures d'achat (FIN-RESULT-002) : null = pas de décision (exclue du résultat si suspecte), keep = conservée, exclude = exclusion confirmée. */
    doubleCountDecision: text("double_count_decision"),
    doubleCountDecidedBy: uuid("double_count_decided_by").references(() => users.id),
    doubleCountDecidedAt: timestamp("double_count_decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("expenses_period_idx").on(t.organizationId, t.establishmentId, t.periodStart, t.periodEnd),
    check("expenses_period_ck", sql`${t.periodStart} <= ${t.periodEnd}`),
    check("expenses_recurrence_ck", sql`${t.recurrence} IN ('none', 'monthly', 'quarterly', 'yearly')`),
    check(
      "expenses_recurrence_until_ck",
      sql`${t.recurrenceUntil} IS NULL OR (${t.recurrence} <> 'none' AND ${t.recurrenceUntil} >= ${t.periodStart})`,
    ),
    check("expenses_ttc_consistency_ck", sql`${t.amountTtc} = ${t.amountHt} + ${t.vatAmount}`),
    check(
      "expense_double_count_ck",
      sql`${t.doubleCountDecision} IS NULL OR ${t.doubleCountDecision} IN ('keep', 'exclude')`,
    ),
  ],
);

/** Correspondance produit vendu (libellé caisse normalisé) → fiche technique (FIN-STOCK-004, ADR-088). Niveau organisation, appliquée à la lecture. */
export const salesProductRecipes = pgTable(
  "sales_product_recipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** normalizeLabelKey(produit) : même clé que sales_family_rules. */
    matchKey: text("match_key").notNull(),
    matchLabel: text("match_label").notNull(),
    /** NULL = produit déclaré « hors stock » (supplément, service, carte cadeau…). */
    recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "restrict" }),
    /** Portions de la fiche consommées par unité vendue (ex. 0.5 pour une demi-portion). */
    portionsPerSale: numeric("portions_per_sale", { precision: 10, scale: 4 }),
    /** Code article de la caisse (K-117) : une vente portant ce code suit cette correspondance, quel que soit son libellé. */
    matchCode: text("match_code"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedBy: uuid("updated_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sales_product_recipes_key_uq").on(t.organizationId, t.matchKey),
    uniqueIndex("sales_product_recipes_code_uq")
      .on(t.organizationId, t.matchCode)
      .where(sql`${t.matchCode} IS NOT NULL`),
    index("sales_product_recipes_recipe_idx").on(t.recipeId),
    check(
      "sales_product_recipes_ck",
      sql`(${t.recipeId} IS NULL AND ${t.portionsPerSale} IS NULL) OR (${t.recipeId} IS NOT NULL AND ${t.portionsPerSale} > 0)`,
    ),
  ],
);

/**
 * Compte bancaire d'un établissement. Aucune connexion directe à la banque : les opérations viennent des relevés
 * importés (CSV ou OFX). Seuls les 4 derniers caractères de l'IBAN sont conservés.
 */
export const bankAccounts = pgTable(
  "bank_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    bankName: text("bank_name"),
    ibanLast4: text("iban_last4"),
    /** Solde d'ouverture à une date : le solde courant = ouverture + opérations datées à partir de cette date. */
    openingBalance: money("opening_balance").notNull(),
    openingDate: date("opening_date", { mode: "string" }).notNull(),
    /** Seuil d'alerte : la prévision signale un passage sous ce solde. */
    alertThreshold: money("alert_threshold").notNull().default("0"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("bank_accounts_org_idx").on(t.organizationId, t.establishmentId),
    check("bank_accounts_iban_ck", sql`${t.ibanLast4} IS NULL OR ${t.ibanLast4} ~ '^[0-9A-Z]{4}$'`),
  ],
);

/** Fichier de relevé importé (traçabilité : empreinte, période, nombre de lignes). */
export const bankImports = pgTable(
  "bank_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "restrict" }),
    fileName: text("file_name").notNull(),
    fileSha256: text("file_sha256").notNull(),
    format: text("format").notNull(),
    rowsTotal: integer("rows_total").notNull(),
    rowsInserted: integer("rows_inserted").notNull(),
    periodFrom: date("period_from", { mode: "string" }),
    periodTo: date("period_to", { mode: "string" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("bank_imports_account_idx").on(t.accountId, t.createdAt)],
);

/** Opération bancaire (montant signé : négatif = sortie). Jamais supprimée : une ligne en double est ignorée à l'import. */
export const bankTransactions = pgTable(
  "bank_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "restrict" }),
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
  },
  (t) => [
    uniqueIndex("bank_tx_row_uq").on(t.accountId, t.rowHash),
    uniqueIndex("bank_tx_invoice_uq")
      .on(t.purchaseInvoiceId)
      .where(sql`${t.purchaseInvoiceId} IS NOT NULL`),
    index("bank_tx_period_idx").on(t.organizationId, t.establishmentId, t.bookingDate),
    check("bank_tx_amount_ck", sql`${t.amount} <> 0`),
  ],
);

/** Règle de classement automatique : un mot du libellé → une catégorie. */
export const bankRules = pgTable(
  "bank_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    direction: text("direction").notNull().default("any"),
    category: text("category").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("bank_rules_uq").on(t.organizationId, sql`lower(${t.keyword})`, t.direction),
    check("bank_rules_direction_ck", sql`${t.direction} IN ('in', 'out', 'any')`),
  ],
);

/**
 * Flux entre sociétés liées (v0.160) : refacturations, management fees, loyers, prêts, comptes courants, dividendes…
 * « payeuse » = société qui paie ou supporte la charge ; « bénéficiaire » = celle qui reçoit. Saisis, ou repris d'une facture
 * d'achat ou d'une opération bancaire dont le tiers est une société du groupe. Annulés (motif), jamais effacés.
 */
export const intercompanyFlows = pgTable(
  "intercompany_flows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    payerCompanyId: uuid("payer_company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    payeeCompanyId: uuid("payee_company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancellationReason: text("cancellation_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("intercompany_flows_org_idx").on(t.organizationId, t.flowDate),
    uniqueIndex("intercompany_flows_invoice_uq")
      .on(t.purchaseInvoiceId)
      .where(sql`${t.purchaseInvoiceId} IS NOT NULL`),
    uniqueIndex("intercompany_flows_bank_uq")
      .on(t.bankTransactionId)
      .where(sql`${t.bankTransactionId} IS NOT NULL`),
    check("intercompany_flows_pair_ck", sql`${t.payerCompanyId} <> ${t.payeeCompanyId}`),
    check("intercompany_flows_amount_ck", sql`${t.amountHt} > 0 AND (${t.vatAmount} IS NULL OR ${t.vatAmount} >= 0)`),
    check("intercompany_flows_source_ck", sql`${t.source} IN ('saisie', 'facture', 'banque')`),
    check(
      "intercompany_flows_kind_ck",
      sql`${t.kind} IN ('refacturation', 'management_fees', 'loyer', 'vente', 'interets', 'dividendes', 'pret', 'remboursement_pret', 'apport_compte_courant', 'remboursement_compte_courant', 'autre')`,
    ),
  ],
);

/** Flux prévus (loyer, salaires, URSSAF, TVA, emprunt…) : ponctuels, hebdomadaires ou mensuels. */
export const cashPlanItems = pgTable(
  "cash_plan_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    label: text("label").notNull(),
    category: text("category").notNull(),
    /** Montant signé : négatif = sortie. */
    amount: money("amount").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    recurrence: text("recurrence").notNull().default("once"),
    endDate: date("end_date", { mode: "string" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("cash_plan_org_idx").on(t.organizationId, t.establishmentId),
    check("cash_plan_recurrence_ck", sql`${t.recurrence} IN ('once', 'weekly', 'monthly', 'quarterly')`),
    check("cash_plan_amount_ck", sql`${t.amount} <> 0`),
    check("cash_plan_end_ck", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
  ],
);

/**
 * Copie en lecture seule des pièces Pennylane (lot 7, étape 2) : factures fournisseurs, factures clients, transactions.
 * Pennylane reste la comptabilité officielle : rien n'est jamais renvoyé vers Pennylane. Montants TTC signés comme dans Pennylane (positifs pour les factures).
 */
export const pennylaneRecords = pgTable(
  "pennylane_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    lines: jsonb("lines").$type<
      {
        label: string;
        reference: string | null;
        quantity: string | null;
        unit: string | null;
        unitPriceHt: string | null;
        lineHt: string | null;
        vatRate: string | null;
      }[]
    >(),
    /**
     * Catégories Pennylane de la pièce (v0.139) : `id`, `label`, `weight` (part de la pièce), `groupId` ; null = pas encore lues
     * (factures fournisseurs : GET /supplier_invoices/{id}/categories ; transactions : embarquées dans la liste).
     */
    categories:
      jsonb("categories").$type<{ id: string; label: string; weight: string | null; groupId: string | null }[]>(),
    /**
     * Finance lot 1 (v0.451) : lignes lues dans le fichier de la facture (facture électronique Factur-X, sinon texte du PDF),
     * quand Pennylane ne donne ni quantité ni prix unitaire. Null = pas encore lu ; `fileSource` dit d'où elles viennent.
     */
    fileLines: jsonb("file_lines").$type<
      {
        label: string;
        reference: string | null;
        quantity: string | null;
        unit: string | null;
        unitPriceHt: string | null;
        lineHt: string | null;
        vatRate: string | null;
      }[]
    >(),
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
  },
  (t) => [
    check("pennylane_records_pay_decision_ck", sql`${t.payDecision} IS NULL OR ${t.payDecision} IN ('pay', 'hold')`),
    uniqueIndex("pennylane_records_uq").on(t.establishmentId, t.kind, t.externalId),
    index("pennylane_records_date_idx").on(t.organizationId, t.establishmentId, t.kind, t.date),
    check(
      "pennylane_records_kind_ck",
      sql`${t.kind} IN ('supplier_invoice', 'customer_invoice', 'transaction', 'bank_account')`,
    ),
    // ARC-16 (v0.622) : valeurs écrites par src/lib/pennylane/client.ts et services/finance/pennylane-write.ts.
    check("pennylane_records_payment_status_ck", sql`${t.paymentStatus} IN ('paid', 'unpaid', 'partial', 'unknown')`),
  ],
);

/**
 * Réglages de trésorerie par établissement (v0.144) : régime de TVA et jour d'échéance (à confirmer avec l'expert-comptable,
 * ALTAIR n'invente aucune date légale), seuil d'alerte du solde lu dans Pennylane.
 */
export const treasurySettings = pgTable(
  "treasury_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** monthly, quarterly ; null = non renseigné (échéance de TVA « Donnée manquante »). */
    vatRegime: text("vat_regime"),
    vatDueDay: smallint("vat_due_day"),
    alertThreshold: money("alert_threshold"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("treasury_settings_est_uq").on(t.establishmentId),
    check(
      "treasury_settings_vat_ck",
      sql`(${t.vatRegime} IS NULL OR ${t.vatRegime} IN ('monthly', 'quarterly')) AND (${t.vatDueDay} IS NULL OR ${t.vatDueDay} BETWEEN 1 AND 31)`,
    ),
  ],
);

/**
 * Correspondance catégorie Pennylane → poste ALTAIR (v0.139, FIN-PENNY-001) par organisation. Sans ligne, la correspondance
 * automatique par nom s'applique ; une ligne enregistre un choix fait à la main (secours), `target` null = « à ranger ».
 */
export const pennylaneCategoryMappings = pgTable(
  "pennylane_category_mappings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Libellé normalisé (minuscules, sans accents). */
    categoryKey: text("category_key").notNull(),
    label: text("label").notNull(),
    /** Code de catégorie de charges ALTAIR, ou « ignore ». */
    target: text("target"),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("pennylane_category_mappings_uq").on(t.organizationId, t.categoryKey)],
);

/**
 * Étalement des factures Pennylane d'une catégorie (loyer trimestriel, assurance ou CFE annuelles) : la pièce est répartie
 * en parts mensuelles égales à partir du mois de sa date (1 = mois de la facture, par défaut).
 */
/**
 * Décision sur une quasi-jumelle (NEW-002) : la facture Pennylane est-elle la même pièce que la facture d'achat ALTAIR
 * (« same » : non comptée, l'achat ALTAIR fait foi) ou une pièce distincte (« distinct » : comptée) ? Une décision par
 * pièce Pennylane, effacée avec elle (déconnexion de Pennylane) ou avec la facture ALTAIR. Journalisée.
 */
export const pennylaneMatchDecisions = pgTable(
  "pennylane_match_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    pennylaneRecordId: uuid("pennylane_record_id")
      .notNull()
      .references(() => pennylaneRecords.id, { onDelete: "cascade" }),
    purchaseInvoiceId: uuid("purchase_invoice_id")
      .notNull()
      .references(() => purchaseInvoices.id, { onDelete: "cascade" }),
    decision: text("decision").notNull(),
    /** Relevé mensuel (NEW-006) : toutes les factures d'achat ALTAIR couvertes par la pièce, quand « même pièce ». */
    coveredInvoiceIds: jsonb("covered_invoice_ids").$type<string[]>(),
    decidedBy: uuid("decided_by")
      .notNull()
      .references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pennylane_match_decisions_uq").on(t.organizationId, t.pennylaneRecordId),
    check("pennylane_match_decisions_ck", sql`${t.decision} IN ('same', 'distinct')`),
  ],
);

export const pennylaneCategorySpreads = pgTable(
  "pennylane_category_spreads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    categoryKey: text("category_key").notNull(),
    label: text("label").notNull(),
    months: smallint("months").notNull(),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pennylane_category_spreads_uq").on(t.organizationId, t.categoryKey),
    check("pennylane_category_spreads_months_ck", sql`${t.months} IN (1, 3, 6, 12)`),
  ],
);

/**
 * Clôture mensuelle par établissement (FIN-004) : le mois clos refuse toute écriture datée dedans (facture, avoir, charge,
 * shift, absence, contrat, inventaire, import de ventes) tant qu'il n'est pas rouvert avec un motif. Les chiffres publiés
 * sont figés dans `snapshot` (valeurs des Figure principales) ; l'écart avec le calcul du jour est montré, jamais masqué.
 */
export const periodCloses = pgTable(
  "period_closes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** Mois clos, AAAA-MM. */
    month: text("month").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, string | null>>().notNull(),
    note: text("note"),
    /** Null si le compte a été supprimé depuis (la clôture reste, son auteur est au journal d'audit). */
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("period_closes_uq").on(t.organizationId, t.establishmentId, t.month),
    check("period_closes_month_ck", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  ],
);

/** Rapports envoyés automatiquement par e-mail (lot 8, étape 3) : chaque lundi (semaine écoulée) ou le 1er du mois (mois écoulé). */
export const reportSchedules = pgTable(
  "report_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("report_schedules_org_idx").on(t.organizationId),
    check(
      "report_schedules_audience_ck",
      sql`${t.audience} IS NULL OR ${t.audience} IN ('proprietaire', 'direction', 'comptable', 'equipe', 'cuisine')`,
    ),
    check("report_schedules_freq_ck", sql`${t.frequency} IN ('daily', 'weekly', 'monthly')`),
    check("report_schedules_time_ck", sql`${t.sendTime} ~ '^(0[5-9]|1[0-9]|2[0-2]):(00|15|30|45)$'`),
    check(
      "report_schedules_days_ck",
      sql`${t.frequency} <> 'daily' OR (CASE WHEN jsonb_typeof(${t.weekdays}) = 'array' THEN jsonb_array_length(${t.weekdays}) >= 1 ELSE false END)`,
    ),
    check("report_schedules_kind_ck", sql`${t.kind} IN ('gestion', 'fermeture', 'groupe')`),
    check(
      "report_schedules_closing_ck",
      sql`${t.kind} <> 'fermeture' OR (${t.frequency} = 'daily' AND ${t.establishmentId} IS NOT NULL)`,
    ),
  ],
);

/** Simulation : hypothèses saisies (montants HT ou TTC selon le projet, au choix de l'utilisateur) ; jamais comptable. */
export const investmentScenarios = pgTable(
  "investment_scenarios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedBy: uuid("updated_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("investment_scenarios_org_idx").on(t.organizationId, t.updatedAt),
    check(
      "investment_scenarios_kind_ck",
      sql`${t.kind} IN ('rachat_fonds', 'rachat_parts', 'travaux', 'equipement', 'ouverture', 'autre')`,
    ),
    check("investment_scenarios_status_ck", sql`${t.status} IN ('etude', 'retenu', 'abandonne', 'realise')`),
    check("investment_scenarios_years_ck", sql`${t.loanYears} BETWEEN 1 AND 30`),
    check("investment_scenarios_rate_ck", sql`${t.loanRatePct} >= 0 AND ${t.loanRatePct} <= 20`),
    check(
      "investment_scenarios_amounts_ck",
      sql`${t.price} >= 0 AND ${t.fees} >= 0 AND ${t.works} >= 0 AND ${t.workingCapital} >= 0 AND ${t.equity} >= 0 AND ${t.ownerPay} >= 0 AND ${t.maintenanceCapex} >= 0`,
    ),
  ],
);

/**
 * Budget mensuel par établissement : objectifs saisis par la direction (jamais un chiffre réalisé).
 * Montants HT ; ratios en % du CA HT. Une colonne vide = pas d'objectif sur cet indicateur.
 */
export const monthlyBudgets = pgTable(
  "monthly_budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
  },
  (t) => [
    uniqueIndex("monthly_budgets_est_month_uq").on(t.establishmentId, t.month),
    index("monthly_budgets_org_idx").on(t.organizationId, t.month),
    check("monthly_budgets_month_ck", sql`extract(day from ${t.month}) = 1`),
    check(
      "monthly_budgets_values_ck",
      sql`(${t.revenueHt} IS NULL OR ${t.revenueHt} >= 0) AND (${t.chargesHt} IS NULL OR ${t.chargesHt} >= 0) AND (${t.covers} IS NULL OR ${t.covers} >= 0)
    AND (${t.foodCostPct} IS NULL OR ${t.foodCostPct} BETWEEN 0 AND 100) AND (${t.beverageCostPct} IS NULL OR ${t.beverageCostPct} BETWEEN 0 AND 100) AND (${t.laborCostPct} IS NULL OR ${t.laborCostPct} BETWEEN 0 AND 100)`,
    ),
  ],
);

/**
 * Historique des correspondances Ventes ↔ fiches : association telle qu'elle était jusqu'au `valid_until` inclus, avant un
 * changement appliqué « à partir de » la date suivante. Les ventes antérieures gardent l'ancienne association.
 */
export const salesProductRecipeHistory = pgTable(
  "sales_product_recipe_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    matchKey: text("match_key").notNull(),
    matchLabel: text("match_label").notNull(),
    /** NULL = produit « hors stock » à l'époque. */
    recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "restrict" }),
    portionsPerSale: numeric("portions_per_sale", { precision: 10, scale: 4 }),
    validUntil: date("valid_until", { mode: "string" }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sales_product_recipe_history_uq").on(t.organizationId, t.matchKey, t.validUntil)],
);

/**
 * Comptage de caisse (fermeture ou ouverture) : billets et pièces comptés, total en décimal (pas de fond de caisse).
 * Les ventes restent celles de la caisse officielle (Cashpad ou fichier importé) : rien n'y est modifié.
 * Jamais modifié ni supprimé, annulable avec motif.
 */
export const cashCounts = pgTable(
  "cash_counts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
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
    countedBy: uuid("counted_by")
      .notNull()
      .references(() => users.id),
    countedAt: timestamp("counted_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("cash_counts_est_idx").on(t.organizationId, t.establishmentId, t.businessDay),
    check("cash_counts_kind_ck", sql`${t.kind} IN ('fermeture', 'ouverture')`),
    check("cash_counts_amounts_ck", sql`${t.countedTotal} >= 0`),
  ],
);

/**
 * Sortie d'espèces de la caisse pendant la journée (fournisseur payé en liquide, dépôt en banque, pourboires reversés, avance…).
 * Déduite des espèces attendues au comptage de fermeture. Jamais modifiée ni supprimée, annulable avec motif.
 */
export const cashWithdrawals = pgTable(
  "cash_withdrawals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    /** Journée de service (Paris). */
    businessDay: date("business_day", { mode: "string" }).notNull(),
    /** fournisseur, banque, pourboires, avance, autre */
    kind: text("kind").notNull(),
    amount: numeric("amount", { precision: 19, scale: 2 }).notNull(),
    label: text("label").notNull(),
    /** Photo du reçu ou du bordereau (facultative). */
    photo: bytea("photo"),
    photoMime: text("photo_mime"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("cash_withdrawals_est_idx").on(t.organizationId, t.establishmentId, t.businessDay),
    check("cash_withdrawals_kind_ck", sql`${t.kind} IN ('fournisseur', 'banque', 'pourboires', 'avance', 'autre')`),
    check("cash_withdrawals_amount_ck", sql`${t.amount} > 0`),
  ],
);

/**
 * Caisse d'un serveur à la fermeture, saisie à la main quand la caisse officielle n'est pas encore reliée (v0.150).
 * Par défaut les montants viennent tout seuls des ventes importées (serveur de chaque ticket × mode de paiement).
 * Une ressaisie annule la précédente. Jamais modifiée ni supprimée, annulable avec motif.
 */
export const waiterClosings = pgTable(
  "waiter_closings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    /** Journée de service (Paris). */
    businessDay: date("business_day", { mode: "string" }).notNull(),
    /** Nom du serveur tel qu'affiché, et sa clé normalisée (même clé que les ventes importées). */
    waiterLabel: text("waiter_label").notNull(),
    waiterKey: text("waiter_key").notNull(),
    groupe: numeric("groupe", { precision: 19, scale: 2 }).notNull(),
    cb: numeric("cb", { precision: 19, scale: 2 }).notNull(),
    especes: numeric("especes", { precision: 19, scale: 2 }).notNull(),
    autre: numeric("autre", { precision: 19, scale: 2 }).notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("waiter_closings_est_idx").on(t.organizationId, t.establishmentId, t.businessDay),
    check(
      "waiter_closings_amounts_ck",
      sql`${t.groupe} >= 0 AND ${t.cb} >= 0 AND ${t.especes} >= 0 AND ${t.autre} >= 0`,
    ),
    check("waiter_closings_key_ck", sql`length(${t.waiterKey}) BETWEEN 1 AND 120`),
  ],
);

/**
 * Données publiques de contexte (v0.143.0) : météo quotidienne (Météo-France, données climatologiques de base,
 * Licence Ouverte 2.0) et fréquentation hôtelière mensuelle (INSEE, BDM). Données publiques communes à toutes les
 * organisations : aucune donnée d'un restaurant n'y figure, aucune colonne organization_id (ADR-154).
 * `period` = jour (météo) ou premier jour du mois (INSEE).
 */
export const contextObservations = pgTable(
  "context_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    series: text("series").notNull(),
    period: date("period", { mode: "string" }).notNull(),
    value: numeric("value", { precision: 12, scale: 3 }),
    extra: jsonb("extra").$type<Record<string, string | null>>(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("context_observations_uq").on(t.source, t.series, t.period),
    check("context_observations_source_ck", sql`${t.source} IN ('meteo_france', 'insee')`),
  ],
);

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
export const weatherDays = pgTable(
  "weather_days",
  {
    place: text("place")
      .notNull()
      .references(() => weatherPlaces.place, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    tMin: numeric("t_min", { precision: 5, scale: 1 }),
    tMax: numeric("t_max", { precision: 5, scale: 1 }),
    rainMm: numeric("rain_mm", { precision: 6, scale: 1 }),
    symbol: text("symbol"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.place, t.day] }),
    check("weather_days_kind_ck", sql`${t.kind} IN ('prevision', 'observe')`),
  ],
);

/**
 * Vacances scolaires publiées par l'Éducation nationale (v0.764, API data.education.gouv.fr « fr-en-calendrier-scolaire »,
 * Licence Ouverte 2.0) : relues chaque semaine pour les années absentes de la table intégrée (src/lib/forecast/calendar.ts).
 * Bornes en jours de Paris, inclusives (premier et dernier jour sans classe). `endEstimated` : seule la date de début
 * est publiée (« Début des vacances d'été ») ; la fin affichée est alors le 31 août, signalée comme estimation.
 * Données publiques communes, aucune colonne organization_id.
 */
export const schoolHolidayPeriods = pgTable(
  "school_holiday_periods",
  {
    zone: text("zone").notNull(),
    label: text("label").notNull(),
    fromDay: date("from_day", { mode: "string" }).notNull(),
    toDay: date("to_day", { mode: "string" }).notNull(),
    schoolYear: text("school_year").notNull(),
    endEstimated: boolean("end_estimated").notNull().default(false),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.zone, t.label, t.fromDay] }),
    check("school_holiday_periods_zone_ck", sql`${t.zone} IN ('A', 'B', 'C')`),
    check("school_holiday_periods_dates_ck", sql`${t.toDay} >= ${t.fromDay}`),
  ],
);

/**
 * Événements publics autour d'un établissement (v0.764) : « Que faire à Paris ? » (Ville de Paris, ODbL), à moins de
 * 1 km du lieu météo de l'établissement, pour les 21 jours à venir. Affichés sous le jour du planning, jamais saisis.
 * Données publiques communes (par lieu arrondi, comme la météo), aucune colonne organization_id.
 */
export const nearbyEvents = pgTable(
  "nearby_events",
  {
    place: text("place")
      .notNull()
      .references(() => weatherPlaces.place, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    venue: text("venue"),
    distanceM: integer("distance_m").notNull(),
    url: text("url"),
    tags: text("tags"),
    priceType: text("price_type"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.place, t.eventId] }),
    index("nearby_events_place_start_idx").on(t.place, t.startsAt),
  ],
);

/** Dernière lecture de chaque source publique (une ligne par source). */
export const contextSources = pgTable("context_sources", {
  source: text("source").primaryKey(),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  rows: integer("rows"),
});

/**
 * Prix d'achat lus sur les lignes des factures fournisseurs Pennylane (recalculés à chaque synchronisation) : une ligne
 * reliée à un article, quantité et prix HT ramenés à l'unité de stock. Alimente le dernier prix connu, donc le coût des
 * fiches techniques. Copie dérivée : Pennylane reste la comptabilité officielle.
 */
export const pennylaneItemPrices = pgTable(
  "pennylane_item_prices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    recordId: uuid("record_id")
      .notNull()
      .references(() => pennylaneRecords.id, { onDelete: "cascade" }),
    lineIndex: integer("line_index").notNull(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "cascade" }),
    invoiceDate: date("invoice_date", { mode: "string" }).notNull(),
    supplierName: text("supplier_name"),
    label: text("label").notNull(),
    quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
    unitPriceHt: numeric("unit_price_ht", { precision: 19, scale: 6 }).notNull(),
    /** confirme (correspondance validée), reference, libelle (ressemblance forte). */
    method: text("method").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("pennylane_item_prices_line_uq").on(t.recordId, t.lineIndex),
    index("pennylane_item_prices_item_idx").on(t.organizationId, t.itemId, t.invoiceDate),
    check("pennylane_item_prices_method_ck", sql`${t.method} IN ('confirme', 'reference', 'libelle')`),
    check("pennylane_item_prices_values_ck", sql`${t.quantity} > 0 AND ${t.unitPriceHt} >= 0`),
  ],
);

/**
 * Registre des immobilisations et contrats de crédit-bail ou de location financière (v0.162).
 * Amortissement linéaire indicatif calculé par ALTAIR (src/lib/admin/assets.ts) : le tableau officiel reste celui de l'expert-comptable.
 */
export const fixedAssets = pgTable(
  "fixed_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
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
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    index("fixed_assets_est_idx").on(t.organizationId, t.establishmentId),
    uniqueIndex("fixed_assets_invoice_uq")
      .on(t.purchaseInvoiceId)
      .where(sql`${t.purchaseInvoiceId} IS NOT NULL`),
    uniqueIndex("fixed_assets_pennylane_uq")
      .on(t.pennylaneRecordId)
      .where(sql`${t.pennylaneRecordId} IS NOT NULL`),
    check(
      "fixed_assets_category_ck",
      sql`${t.category} IN ('materiel_cuisine', 'mobilier', 'informatique', 'agencement', 'vehicule', 'autre')`,
    ),
    check("fixed_assets_financing_ck", sql`${t.financing} IN ('achat', 'credit_bail', 'location_financiere')`),
    check(
      "fixed_assets_purchase_ck",
      sql`${t.financing} <> 'achat' OR (${t.amountHt} IS NOT NULL AND ${t.amountHt} > 0 AND ${t.usefulLifeMonths} IS NOT NULL)`,
    ),
    check(
      "fixed_assets_lease_ck",
      sql`${t.financing} = 'achat' OR (${t.leaseMonthlyHt} IS NOT NULL AND ${t.leaseMonthlyHt} > 0 AND ${t.leaseEndOn} IS NOT NULL AND ${t.leaseEndOn} > ${t.acquiredOn})`,
    ),
    check("fixed_assets_life_ck", sql`${t.usefulLifeMonths} IS NULL OR ${t.usefulLifeMonths} BETWEEN 1 AND 600`),
    check(
      "fixed_assets_amounts_ck",
      sql`(${t.amountHt} IS NULL OR ${t.amountHt} >= 0) AND (${t.leaseResidualHt} IS NULL OR ${t.leaseResidualHt} >= 0)`,
    ),
    check(
      "fixed_assets_disposal_ck",
      sql`${t.disposedOn} IS NULL OR (${t.disposedOn} >= ${t.acquiredOn} AND ${t.disposalReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Événements pris en compte dans les prévisions (v0.166, FIN-FORECAST-005) : salon, concert, match, travaux, ou période de
 * vacances corrigée à la main. Effet attendu facultatif en % du CA (null = signalé sans correction). Jours fériés et vacances
 * scolaires officielles ne sont pas stockés : ils sont calculés (src/lib/forecast/calendar.ts).
 */
export const forecastEvents = pgTable(
  "forecast_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** null = tous les établissements de l'organisation. */
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    fromDay: date("from_day", { mode: "string" }).notNull(),
    toDay: date("to_day", { mode: "string" }).notNull(),
    /** Effet attendu sur le CA HT, en % (ex. 25 = +25 %, -40 = -40 %) ; null = non chiffré. */
    impactPct: numeric("impact_pct", { precision: 6, scale: 2 }),
    note: text("note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("forecast_events_org_idx").on(t.organizationId, t.fromDay),
    check("forecast_events_range_ck", sql`${t.toDay} >= ${t.fromDay} AND ${t.toDay} - ${t.fromDay} <= 92`),
    check(
      "forecast_events_impact_ck",
      sql`${t.impactPct} IS NULL OR (${t.impactPct} >= -100 AND ${t.impactPct} <= 500)`,
    ),
  ],
);

/**
 * Challenges commerciaux des serveurs (v0.167, §12) : indicateur, mots-clés produits et familles, période, récompenses saisies
 * (texte, traitement social à valider par l'expert-comptable) et objectif collectif. Le classement est calculé depuis les ventes ;
 * à la clôture (lendemain de la fin), il est figé dans `results` (historique et records).
 */
export const salesChallenges = pgTable(
  "sales_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    preset: text("preset").notNull().default("perso"),
    metric: text("metric").notNull(),
    keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
    categories: jsonb("categories").$type<string[]>().notNull().default([]),
    fromDay: date("from_day", { mode: "string" }).notNull(),
    toDay: date("to_day", { mode: "string" }).notNull(),
    rewards: jsonb("rewards").$type<{ rank: number; label: string }[]>().notNull().default([]),
    targetValue: numeric("target_value", { precision: 14, scale: 3 }),
    results: jsonb("results").$type<
      {
        rank: number | null;
        label: string;
        employeeId: string | null;
        employeeName: string | null;
        score: string | null;
        reward: string | null;
      }[]
    >(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("sales_challenges_org_idx").on(t.organizationId, t.establishmentId, t.toDay),
    check("sales_challenges_metric_ck", sql`${t.metric} IN ('quantite', 'ca_ht', 'ca_heure')`),
    check("sales_challenges_range_ck", sql`${t.toDay} >= ${t.fromDay} AND ${t.toDay} - ${t.fromDay} <= 366`),
    check("sales_challenges_target_ck", sql`${t.targetValue} IS NULL OR ${t.targetValue} > 0`),
  ],
);

/**
 * Historique mensuel des ventes (v0.657.0) : totaux du mois lus dans les exports Excel « Synthèse » du back-office Cashpad
 * (CA, tickets, couverts ; TVA par taux ; ventes par catégorie et par produit ; encaissé par moyen de paiement), déposés
 * par l'établissement en attendant l'API. Jamais mêlé à `sales_entries` (pas de ticket) : aucun double compte. Un nouvel
 * import du même mois remplace la ligne (même mois, type, catégorie, libellé).
 */
export const salesMonthHistory = pgTable(
  "sales_month_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** Premier jour du mois. */
    month: date("month", { mode: "string" }).notNull(),
    /** total (CA du mois), vat (un taux), category, product, payment (un moyen de paiement). */
    kind: text("kind").notNull(),
    category: text("category").notNull().default(""),
    label: text("label").notNull().default(""),
    quantity: numeric("quantity", { precision: 19, scale: 4 }),
    amountHt: money("amount_ht"),
    vat: money("vat"),
    amountTtc: money("amount_ttc"),
    tickets: integer("tickets"),
    covers: integer("covers"),
    source: text("source").notNull().default("cashpad_synthese"),
    fileName: text("file_name").notNull(),
    importedBy: uuid("imported_by").references(() => users.id, { onDelete: "set null" }),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sales_month_history_uq").on(t.establishmentId, t.month, t.kind, t.category, t.label),
    index("sales_month_history_org_idx").on(t.organizationId, t.month),
    index("sales_month_history_imported_by_idx").on(t.importedBy),
    check("sales_month_history_month_ck", sql`extract(day from ${t.month}) = 1`),
    check("sales_month_history_kind_ck", sql`${t.kind} IN ('total', 'vat', 'category', 'product', 'payment')`),
  ],
);
