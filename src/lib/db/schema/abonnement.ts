/**
 * Schéma de la base, abonnement à ALTAIR (offre payante, ADR-470) : offre du compte, mandats de prélèvement signés,
 * abonnements des établissements, factures, fichiers remis à la banque. Tout se passe dans ALTAIR et à la banque de
 * l'éditeur : aucun prestataire de paiement. Montants en centimes entiers ; IBAN chiffrés, jamais affichés en entier.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt } from "./colonnes";
import { organizations } from "./socle";

const at = (name: string) => timestamp(name, { withTimezone: true });
const org = () => uuid("organization_id").references(() => organizations.id, { onDelete: "set null" });

/** Réglages de l'éditeur (une seule ligne) : sans identifiant créancier ni IBAN, les abonnements restent fermés. */
export const billingSettings = pgTable(
  "billing_settings",
  {
    id: integer("id").primaryKey().default(1),
    /** Identifiant créancier SEPA donné par la banque de l'éditeur. */
    creditorId: text("creditor_id").notNull(),
    ibanEnc: text("iban_enc").notNull(),
    ibanLast4: text("iban_last4").notNull(),
    /** Version du fichier de prélèvement demandée par la banque. */
    fileVersion: text("file_version").$type<"08" | "02">().notNull().default("08"),
    /** Clé du Pennylane de l'éditeur : transmission des factures électroniques. Vide : facture PDF seulement. */
    pennylaneTokenEnc: text("pennylane_token_enc"),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("billing_settings_single_ck", sql`${t.id} = 1`),
    check("billing_settings_version_ck", sql`${t.fileVersion} IN ('08', '02')`),
  ],
);

/** Dernier numéro de facture de chaque année : incrémenté dans la transaction de la facture, donc sans trou. */
export const billingCounters = pgTable("billing_counters", {
  year: integer("year").primaryKey(),
  last: integer("last").notNull(),
});

/** Offre d'un compte : une ligne par organisation. Sans ligne : compte pas concerné, jamais coupé. */
export const billingAccounts = pgTable(
  "billing_accounts",
  {
    organizationId: uuid("organization_id")
      .primaryKey()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** « lancement » (10 premiers membres) ou « essai ». */
    offer: text("offer").$type<"lancement" | "essai">().notNull(),
    /** Fin de la période gratuite, toujours à la fin d'un mois. */
    freeUntil: at("free_until").notNull(),
    /** Un établissement du compte n'a pas d'abonnement alors qu'un autre en a un, depuis cette date. */
    missingSince: at("missing_since"),
    /** À regarder par le fondateur (Admin ALTAIR) ; vide : rien à signaler. */
    alert: text("alert"),
    /** Rappels déjà envoyés et marques : clé → date. */
    reminders: jsonb("reminders")
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [check("billing_accounts_offer_ck", sql`${t.offer} IN ('lancement', 'essai')`)],
);

/**
 * Mandat de prélèvement SEPA signé par une société, avec la preuve de la signature. Changer de compte bancaire crée un
 * nouveau mandat. Gardé après la fermeture du compte (contestation possible) : le lien vers l'organisation s'efface seul.
 */
export const billingMandates = pgTable(
  "billing_mandates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    companyId: uuid("company_id").notNull(),
    /** Référence unique du mandat. */
    rum: text("rum").notNull().unique(),
    debtorName: text("debtor_name").notNull(),
    siren: text("siren").notNull(),
    address: text("address").notNull(),
    postalCode: text("postal_code").notNull(),
    city: text("city").notNull(),
    /** Adresse e-mail qui reçoit les factures. */
    email: text("email").notNull(),
    ibanEnc: text("iban_enc").notNull(),
    ibanLast4: text("iban_last4").notNull(),
    creditorId: text("creditor_id").notNull(),
    signedAt: at("signed_at").notNull(),
    signerName: text("signer_name").notNull(),
    signerUserId: uuid("signer_user_id"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    /** Texte exact accepté (mandat et conditions de l'abonnement) et son empreinte SHA-256. */
    signedTextEnc: text("signed_text_enc").notNull(),
    signedHash: text("signed_hash").notNull(),
    /** Prélèvements refusés à la suite : au second, la société paie par virement. */
    refusals: integer("refusals").notNull().default(0),
    /** Document signé envoyé par e-mail. */
    mailedAt: at("mailed_at"),
    endedAt: at("ended_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("billing_mandates_org_idx").on(t.organizationId),
    uniqueIndex("billing_mandates_active_uq")
      .on(t.organizationId, t.companyId)
      .where(sql`${t.endedAt} IS NULL`),
  ],
);

/** Abonnement d'un établissement : engagement d'un an, repris pour un an à chaque date anniversaire. */
export const billingSubscriptions = pgTable(
  "billing_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    establishmentId: uuid("establishment_id").notNull(),
    /** Nom de l'établissement au moment de la signature, pour les factures. */
    place: text("place").notNull(),
    /** Prix hors taxes signé, par mois, en centimes et avant remise. */
    priceCents: integer("price_cents").notNull(),
    /** Premier jour payant. */
    startsOn: date("starts_on").notNull(),
    /** Dernier jour de l'engagement en cours. */
    engagedUntil: date("engaged_until").notNull(),
    /** Dernier jour facturé ; vide : aucune facture. */
    invoicedUntil: date("invoiced_until"),
    /** Le membre a demandé l'arrêt : l'abonnement finit ce jour-là. */
    endsOn: date("ends_on"),
    /** Arrêt effectif, par la date de fin ou par le fondateur. */
    endedAt: at("ended_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("billing_subscriptions_org_idx").on(t.organizationId),
    // Un établissement n'a jamais deux abonnements en cours : une seule facture par mois.
    uniqueIndex("billing_subscriptions_live_uq")
      .on(t.establishmentId)
      .where(sql`${t.endedAt} IS NULL`),
  ],
);

/** Fichier de prélèvements remis à la banque : son contenu ne change plus une fois créé. */
export const billingBatches = pgTable("billing_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Référence du fichier : la banque refuse deux fois la même. */
  reference: text("reference").notNull().unique(),
  collectOn: date("collect_on").notNull(),
  count: integer("count").notNull(),
  totalCents: bigint("total_cents", { mode: "number" }).notNull(),
  /** Tous les prélèvements non refusés sont encaissés : confirmé par le fondateur. */
  confirmedAt: at("confirmed_at"),
  /** La banque a refusé le fichier entier : ses factures attendent un nouveau fichier. */
  cancelledAt: at("cancelled_at"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export type InvoiceParty = {
  name: string;
  siren: string;
  vatNumber: string | null;
  address: string;
  postalCode: string;
  city: string;
  email: string;
};
export type InvoiceLine = { label: string; cents: number };

/**
 * Facture (ou avoir) émise par l'éditeur. Jamais modifiée ni supprimée : une erreur se corrige par un avoir. Gardée dix ans,
 * même après la fermeture du compte.
 */
export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    /** Compte facturé, gardé après sa fermeture (dette d'un ancien compte). */
    accountRef: uuid("account_ref").notNull(),
    subscriptionId: uuid("subscription_id"),
    mandateId: uuid("mandate_id"),
    number: text("number").notNull().unique(),
    kind: text("kind").$type<"facture" | "avoir">().notNull().default("facture"),
    /** Avoir : facture annulée. */
    cancelsId: uuid("cancels_id"),
    place: text("place").notNull(),
    buyer: jsonb("buyer").$type<InvoiceParty>().notNull(),
    lines: jsonb("lines").$type<InvoiceLine[]>().notNull(),
    issuedOn: date("issued_on").notNull(),
    dueOn: date("due_on").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    htCents: integer("ht_cents").notNull(),
    vatCents: integer("vat_cents").notNull(),
    ttcCents: integer("ttc_cents").notNull(),
    /**
     * a-prelever : attend le prochain fichier ; en-banque : dans un fichier ; a-regler : virement attendu ; payee ; annulee.
     */
    status: text("status").$type<"a-prelever" | "en-banque" | "a-regler" | "payee" | "annulee">().notNull(),
    batchId: uuid("batch_id").references(() => billingBatches.id, { onDelete: "restrict" }),
    /** À régler : l'accès du compte se ferme à partir de ce moment. */
    blocksFrom: at("blocks_from"),
    /** Raison du refus donnée par la banque. */
    refusal: text("refusal"),
    /** Le membre dit avoir fait son virement : à vérifier par le fondateur, sans rien rouvrir. */
    declaredAt: at("declared_at"),
    paidAt: at("paid_at"),
    paidBy: text("paid_by").$type<"prelevement" | "virement">(),
    /** Envoyée par e-mail au membre : c'est aussi l'avis avant prélèvement. */
    mailedAt: at("mailed_at"),
    /** Facture électronique : étape chez Pennylane, plateforme agréée. */
    pennylaneId: bigint("pennylane_id", { mode: "number" }),
    einvoiceStatus: text("einvoice_status"),
    einvoiceSentAt: at("einvoice_sent_at"),
    einvoiceError: text("einvoice_error"),
    einvoiceAttempts: integer("einvoice_attempts").notNull().default(0),
    einvoiceNextAt: at("einvoice_next_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("billing_invoices_org_idx").on(t.organizationId, t.issuedOn),
    index("billing_invoices_account_idx").on(t.accountRef),
    index("billing_invoices_status_idx").on(t.status),
    index("billing_invoices_batch_idx").on(t.batchId),
    // Le même mois ne se facture pas deux fois, même si deux passages tournent en même temps.
    uniqueIndex("billing_invoices_period_uq")
      .on(t.subscriptionId, t.periodStart)
      .where(sql`${t.kind} = 'facture' AND ${t.status} <> 'annulee'`),
    uniqueIndex("billing_invoices_cancels_uq")
      .on(t.cancelsId)
      .where(sql`${t.cancelsId} IS NOT NULL`),
    check(
      "billing_invoices_status_ck",
      sql`${t.status} IN ('a-prelever', 'en-banque', 'a-regler', 'payee', 'annulee')`,
    ),
    check("billing_invoices_kind_ck", sql`${t.kind} IN ('facture', 'avoir')`),
    check("billing_invoices_total_ck", sql`${t.htCents} + ${t.vatCents} = ${t.ttcCents}`),
  ],
);

/**
 * Empreintes chiffrées des entreprises qui ont eu une période gratuite : une seule par entreprise, et une dette suit
 * l'entreprise sur un nouveau compte. Aucune donnée en clair, sans lien vers l'organisation.
 */
export const billingTrials = pgTable("billing_trials", {
  keyHash: text("key_hash").primaryKey(),
  accountRef: uuid("account_ref").notNull(),
  freeUntil: at("free_until").notNull(),
  /** Comptes de cette entreprise qui doivent encore une facture. */
  debts: jsonb("debts")
    .$type<Record<string, true>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  debtAt: at("debt_at"),
  createdAt: createdAt(),
});
