/**
 * Trésorerie automatique (v0.144) : tout part de Pennylane, en lecture seule, sans saisie.
 * - Solde : comptes bancaires lus dans Pennylane (secours : relevés importés dans ALTAIR, signalé comme tel).
 * - Transactions Pennylane classées automatiquement (catégorie Pennylane, sinon règles ALTAIR) et rapprochées
 *   des factures fournisseurs et clients Pennylane et des journées de ventes de la caisse.
 * - Prévision 30, 60 ou 90 jours : solde + factures à payer et à encaisser à leur échéance + flux prévus
 *   + encaissements de ventes estimés + TVA estimée à son échéance (régime renseigné, à confirmer avec l'expert-comptable).
 * - Alertes : passage sous le seuil, factures en retard, TVA proche, synchronisation ancienne.
 * Rien n'est écrit dans Pennylane ni dans les pièces lues : classements et rapprochements sont recalculés à chaque affichage.
 * La prévision et la TVA estimée ne sont jamais des résultats comptables (statut « forecast » / « estimated »).
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, formatEUR, type Figure } from "@/lib/finance";
import { awaitsProcessing } from "@/lib/pennylane/client";
import { addMonths, bankCategoryLabel, occurrences, projectBalance, type Flow } from "@/lib/bank/rules";
import {
  classifyTransaction,
  indexInvoices,
  matchTransaction,
  netVat,
  vatPeriods,
  type CategorySource,
  type InvoiceCandidate,
  type SalesDay,
  type TxMatch,
  type VatRegime,
} from "@/lib/bank/cash-rules";
import {
  CLOSED_DAYS,
  ESSENTIAL_CATEGORIES,
  habitualOutflows,
  readUntil,
  upcomingPurchases,
  type PastTx,
} from "@/lib/bank/habitual";
import {
  applySupplierCredits,
  creditNotes,
  creditSuffix,
  type OpenBill,
  type OpenCredit,
} from "@/lib/bank/supplier-credits";
import { addDays } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { garder } from "@/lib/web/saisie-fusion";
import { requireEstablishment } from "@/lib/services/core/scope";
import { getPennylaneSettings } from "@/lib/services/finance/pennylane-connexion";
import { listAccounts, listRules } from "@/lib/services/finance/bank";
import { listPlanItems, statementHistory } from "@/lib/services/finance/bank-tresorerie";
import { findDuplicates } from "@/lib/pennylane/duplicates";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { DomainError } from "@/lib/errors";
import { parisDate } from "@/lib/team/clock";

export class CashError extends DomainError {}
export const CASH_HORIZONS = [30, 60, 90] as const;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const frDay = (iso: string) => iso.split("-").reverse().join("/");

/* ───────── Réglages ───────── */

export const cashSettingsSchema = z
  .object({
    vatRegime: z.enum(["monthly", "quarterly", ""]).transform((v) => (v || null) as VatRegime | null),
    vatDueDay: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? Number(v) : null))
      .refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 31), "Jour d'échéance entre 1 et 31"),
    alertThreshold: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^-?\d{1,13}(\.\d{1,2})?$/.test(v), "Seuil invalide (ex. 5000)"),
  })
  .refine((v) => !v.vatRegime || v.vatDueDay !== null, {
    message: "Indiquez le jour d'échéance de la TVA (voir avec votre expert-comptable).",
  });

export async function getCashSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select()
    .from(schema.treasurySettings)
    .where(
      and(
        eq(schema.treasurySettings.organizationId, ctx.organizationId),
        eq(schema.treasurySettings.establishmentId, establishmentId),
      ),
    );
  return {
    vatRegime: (r?.vatRegime ?? null) as VatRegime | null,
    vatDueDay: r?.vatDueDay ?? null,
    alertThreshold: r?.alertThreshold ?? null,
    updatedAt: r?.updatedAt ?? null,
  };
}

export async function saveCashSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof cashSettingsSchema>,
  dbx: DB = defaultDb,
  /** Champs non touchés à l'écran : ils gardent la valeur enregistrée entre-temps par quelqu'un d'autre (C07-057). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "bank.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = cashSettingsSchema.parse(input);
  // Régime et jour de TVA vont ensemble : l'un touché, les deux viennent de cette saisie.
  const same = new Set(untouched);
  // Un jour saisi sans régime n'est gardé nulle part : « enregistré » était annoncé et la case revenait vide (C19-235).
  if (!d.vatRegime && d.vatDueDay !== null && !same.has("vatDueDay"))
    throw new CashError(
      "Choisissez aussi la déclaration de TVA (chaque mois ou chaque trimestre), ou effacez le jour.",
    );
  if (!same.has("vatRegime") || !same.has("vatDueDay")) ["vatRegime", "vatDueDay"].forEach((k) => same.delete(k));
  await dbx.transaction(async (tx) => {
    await tx
      .select({ id: schema.treasurySettings.establishmentId })
      .from(schema.treasurySettings)
      .where(
        and(
          eq(schema.treasurySettings.organizationId, ctx.organizationId),
          eq(schema.treasurySettings.establishmentId, establishmentId),
        ),
      )
      .for("update");
    const before = await getCashSettings(ctx, establishmentId, tx as unknown as DB);
    const kept = garder(d, before.updatedAt ? before : null, same);
    const values = {
      vatRegime: kept.vatRegime,
      vatDueDay: kept.vatRegime ? kept.vatDueDay : null,
      alertThreshold: kept.alertThreshold,
      updatedBy: ctx.userId,
      updatedAt: new Date(),
    };
    await tx
      .insert(schema.treasurySettings)
      .values({ organizationId: ctx.organizationId, establishmentId, ...values })
      .onConflictDoUpdate({ target: schema.treasurySettings.establishmentId, set: values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "treasury_settings.save",
      entityType: "establishment",
      entityId: establishmentId,
      before,
      after: values,
    });
  });
}

/* ───────── Données ───────── */

/** Sept mois de transactions suffisent : 90 jours affichés, le reste pour reconnaître un loyer ou des cotisations trimestriels. */
const TX_HISTORY_DAYS = 215;

/** Seules colonnes utiles (C12-033) : la pièce Pennylane complète pèse plusieurs Ko, et il y en a des dizaines de milliers. */
function cashRecords(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  const R = schema.pennylaneRecords;
  return dbx
    .select({
      kind: R.kind,
      externalId: R.externalId,
      number: R.number,
      label: R.label,
      thirdParty: R.thirdParty,
      date: R.date,
      dueDate: R.dueDate,
      amount: R.amount,
      remaining: R.remaining,
      paymentStatus: R.paymentStatus,
      currency: R.currency,
      tax: R.tax,
      bankAccountRef: R.bankAccountRef,
      payDecision: R.payDecision,
      raw: sql<{
        payment_status: unknown;
        categories: unknown;
      }>`jsonb_build_object('payment_status', ${R.raw}->'payment_status', 'categories', ${R.raw}->'categories')`,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        or(ne(R.kind, "transaction"), gte(R.date, addDays(today, -TX_HISTORY_DAYS))),
      ),
    )
    .orderBy(asc(R.externalId));
}
type Rec = Awaited<ReturnType<typeof cashRecords>>[number];
/**
 * À payer ou à encaisser. Une facture fournisseur « à traiter » dans Pennylane (19/12/2026) ou mise « En attente » par la
 * direction dans Finance › À payer (20/12/2026, l'API Pennylane ne donne pas son onglet « En attente ») n'entre pas dans
 * la prévision.
 */
const isDue = (r: Rec) =>
  (r.paymentStatus === "unpaid" || r.paymentStatus === "partial") &&
  !(r.kind === "supplier_invoice" && (awaitsProcessing(r.raw) || r.payDecision === "hold"));
const left = (r: Rec) => r.remaining ?? r.amount ?? "0";
const isCard = (m: string) => /(cb|carte|card|visa|master|amex|tpe|contact)/i.test(m);
const isCash = (m: string) => /(esp|cash|liquide)/i.test(m);

/** Environ quatre-vingts restaurants par processus : une année de jours, quelques moyens de paiement. */
const KEPT_DAILY_SALES = new LectureGardee<{ d: string; m: string | null; total: string }[]>((v) => v.length, 100_000);

/**
 * Ventes au format v1 par jour et moyen de paiement. L'accueil les additionnait à chaque ouverture, sa plus longue requête :
 * gardées tant qu'aucune vente de la période n'a changé (C10-062).
 */
export function dailySales(org: string, establishmentId: string, from: string, to: string, dbx: DB = defaultDb) {
  const e = schema.salesEntries;
  const read = () =>
    dbx
      .select({ d: e.businessDate, m: e.paymentMethod, total: sql<string>`sum(${e.amountTtc})::text` })
      .from(e)
      .where(
        and(
          eq(e.organizationId, org),
          eq(e.establishmentId, establishmentId),
          gte(e.businessDate, from),
          lte(e.businessDate, to),
          eq(e.formatVersion, 1),
        ),
      )
      .groupBy(e.businessDate, e.paymentMethod);
  if (dbx !== defaultDb) return read();
  return KEPT_DAILY_SALES.lire(
    `${org}|${establishmentId}|${from}|${to}`,
    () => empreinteDe(dbx, [{ suivie: "sales_entries", org, scopes: [establishmentId], jours: { from, to } }]),
    read,
  );
}

/** Encaissements de la caisse par jour (carte et espèces), depuis les paiements v2, sinon les lignes v1. */
async function salesDays(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB,
): Promise<SalesDay[]> {
  const p = schema.salesPayments;
  const [pay, lines] = await Promise.all([
    dbx
      .select({ d: p.businessDate, m: p.method, total: sql<string>`sum(${p.amountTtc})::text` })
      .from(p)
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          eq(p.establishmentId, establishmentId),
          gte(p.businessDate, from),
          lte(p.businessDate, to),
        ),
      )
      .groupBy(p.businessDate, p.method),
    dailySales(ctx.organizationId, establishmentId, from, to, dbx),
  ]);
  const days = new Map<string, { card: Money; cash: Money }>();
  const withPayments = new Set(pay.map((x) => x.d));
  for (const x of [...pay, ...lines.filter((l) => !withPayments.has(l.d))]) {
    const m = x.m ?? "";
    const cur = days.get(x.d) ?? { card: Money.zero(), cash: Money.zero() };
    if (isCard(m)) cur.card = cur.card.add(Money.of(x.total));
    else if (isCash(m)) cur.cash = cur.cash.add(Money.of(x.total));
    days.set(x.d, cur);
  }
  return [...days]
    .map(([date, v]) => ({ date, card: v.card.toFixed(), cash: v.cash.toFixed() }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface CashTx {
  id: string;
  date: string;
  label: string | null;
  amount: string;
  category: string | null;
  categorySource: CategorySource;
  match: TxMatch | null;
  account: string | null;
}
export interface DueItem {
  date: string;
  amount: string;
  label: string;
  kind: "fournisseur" | "client" | "tva" | "prevu" | "habituel";
  overdue: boolean;
  source: string;
  estimated: boolean;
  ref: string | null;
}

export async function cashPosition(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  horizonIn: number,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const horizon = (CASH_HORIZONS as readonly number[]).includes(horizonIn) ? horizonIn : 30;
  const end = addDays(today, horizon - 1);
  const [settings, pl, isDemoRow] = await Promise.all([
    getCashSettings(ctx, establishmentId, dbx),
    getPennylaneSettings(ctx, establishmentId, dbx),
    dbx
      .select({ d: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId)),
  ]);
  const isDemo = !!isDemoRow[0]?.d;
  const synced = (k: "supplier_invoice" | "customer_invoice" | "transaction" | "bank_account") =>
    !!pl.lastSync[k] && !pl.lastSync[k]!.error;
  const connected = pl.hasToken && pl.status !== "disabled";
  const lastSyncAt = pl.lastSyncAt?.toISOString() ?? null;
  const records = connected ? await cashRecords(ctx, establishmentId, today, dbx) : [];
  const by = (k: string) => records.filter((r) => r.kind === k);
  const banks = by("bank_account"),
    plTx = by("transaction"),
    suppliers = by("supplier_invoice"),
    customers = by("customer_invoice");
  const warnings: string[] = [];
  if (!connected)
    warnings.push("Pennylane n'est pas connecté : connectez-le pour que la trésorerie se mette à jour toute seule.");
  else if (pl.lastSyncAt && pl.lastSyncAt.getTime() < Date.parse(`${today}T00:00:00Z`) - 3 * 86_400_000)
    warnings.push(
      `Dernière lecture de Pennylane le ${frDay(parisDate(pl.lastSyncAt))} : les chiffres peuvent être en retard.`,
    );

  /* Solde */
  let balance: string | null = null;
  let balanceSource: "pennylane" | "releves" | "none" = "none";
  const balanceWarnings: string[] = [];
  const accounts: { name: string; balance: string | null; currency: string | null; source: string }[] = [];
  const altairAccounts = await listAccounts(ctx, establishmentId, {}, dbx);
  if (synced("bank_account") && banks.length) {
    const eurAccounts = banks.filter((b) => !b.currency || b.currency === "EUR");
    const unreadable = eurAccounts.filter((b) => b.amount === null);
    if (unreadable.length)
      balanceWarnings.push(`${pluriel(unreadable.length, "compte")} sans solde lisible : non comptés.`);
    if (eurAccounts.length < banks.length)
      balanceWarnings.push(`${pluriel(banks.length - eurAccounts.length, "compte")} en devise étrangère non comptés.`);
    // Aucun solde lisible en euros : donnée manquante, jamais 0 € (C19-053).
    const readable = eurAccounts.filter((b) => b.amount !== null);
    balance = readable.length ? Money.sum(readable.map((b) => Money.of(b.amount!))).toFixed() : null;
    balanceSource = "pennylane";
    for (const b of banks)
      accounts.push({
        name: b.label ?? `Compte ${b.externalId}`,
        balance: b.amount,
        currency: b.currency,
        source: "Pennylane",
      });
  } else if (altairAccounts.length) {
    balance = Money.sum(altairAccounts.map((a) => Money.of(a.balance))).toFixed();
    balanceSource = "releves";
    balanceWarnings.push(
      connected
        ? "Secours : soldes non lus dans Pennylane (case « Comptes bancaires » non cochée sur la clé d'accès ?), solde calculé sur les relevés importés."
        : "Secours : solde calculé sur les relevés importés à la main.",
    );
    for (const a of altairAccounts)
      accounts.push({ name: a.account.name, balance: a.balance, currency: "EUR", source: "Relevés importés" });
  }

  /* Transactions classées et rapprochées (90 derniers jours) */
  const rules = await listRules(ctx, dbx);
  const salesFrom = addDays(today, -100);
  const sales = await salesDays(ctx, establishmentId, salesFrom, today, dbx);
  const invoiceCands: InvoiceCandidate[] = [
    ...suppliers
      .filter((r) => r.amount && r.paymentStatus !== "unknown")
      .map((r) => ({
        ref: `pl:${r.externalId}`,
        source: "pennylane_supplier" as const,
        label: r.label ?? r.number ?? "Facture fournisseur",
        number: r.number,
        amount: r.amount!,
        date: r.date,
        dueDate: r.dueDate,
        thirdParty: r.thirdParty,
      })),
    ...customers
      .filter((r) => r.amount && r.paymentStatus !== "unknown")
      .map((r) => ({
        ref: `pl:${r.externalId}`,
        source: "pennylane_customer" as const,
        label: r.label ?? r.number ?? "Facture client",
        number: r.number,
        amount: r.amount!,
        date: r.date,
        dueDate: r.dueDate,
        thirdParty: r.thirdParty,
      })),
  ];
  const i = schema.purchaseInvoices;
  const altairOpen = synced("supplier_invoice")
    ? []
    : await dbx
        .select({
          id: i.id,
          number: i.invoiceNumber,
          kind: i.kind,
          supplierId: i.supplierId,
          ttc: i.totalTtc,
          date: i.invoiceDate,
          due: i.dueDate,
          supplier: schema.suppliers.name,
          terms: schema.suppliers.paymentTermsDays,
        })
        .from(i)
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, i.supplierId))
        .where(
          and(
            eq(i.organizationId, ctx.organizationId),
            eq(i.establishmentId, establishmentId),
            isNull(i.cancelledAt),
            isNull(i.paidAt),
            gte(i.invoiceDate, addDays(today, -365)),
            sql`not exists (select 1 from ${schema.bankTransactions} bt where bt.purchase_invoice_id = ${i.id})`,
          ),
        )
        .orderBy(asc(i.invoiceDate));
  const altairUnpaid = altairOpen.filter((a) => a.kind !== "credit_note");
  if (!synced("supplier_invoice"))
    invoiceCands.push(
      ...altairUnpaid.map((a) => ({
        ref: `al:${a.id}`,
        source: "altair_purchase" as const,
        label: `${a.supplier} · facture ${a.number}`,
        number: a.number,
        amount: a.ttc,
        date: a.date,
        dueDate: a.due,
        thirdParty: a.supplier,
      })),
    );
  const accName = new Map(banks.map((b) => [b.externalId, b.label]));
  const invoices = indexInvoices(invoiceCands);
  const used = new Set<string>();
  const txCategories = (r: Rec) => {
    const cats = r.raw.categories;
    return Array.isArray(cats)
      ? (cats as { label?: unknown }[]).map((c) => (typeof c?.label === "string" ? c.label : "")).filter(Boolean)
      : [];
  };
  const displayFrom = addDays(today, -90);
  const txs: CashTx[] = plTx
    .filter((r) => r.date && r.amount && r.date >= displayFrom)
    .sort((a, b) => a.date!.localeCompare(b.date!))
    .map((r) => {
      let { category, source } = classifyTransaction(
        { label: r.label, amount: r.amount!, categories: txCategories(r) },
        rules,
      );
      const match = matchTransaction(
        { amount: r.amount!, date: r.date!, label: r.label, category },
        invoices,
        sales,
        used,
      );
      if (match?.kind === "invoice") {
        used.add(match.invoice.ref);
        category =
          match.invoice.source === "pennylane_customer"
            ? category?.startsWith("ventes")
              ? category
              : "ventes_autres"
            : "fournisseurs";
        source = "invoice";
      }
      if (match?.kind === "sales") {
        used.add(`sales:${match.method}:${match.date}`);
        source = source ?? "sales";
      }
      return {
        id: r.externalId,
        date: r.date!,
        label: r.label,
        amount: r.amount!,
        category,
        categorySource: source,
        match,
        account: r.bankAccountRef ? (accName.get(r.bankAccountRef) ?? null) : null,
      };
    })
    .reverse();
  const txStats = {
    total: txs.length,
    classified: txs.filter((t) => t.category).length,
    matched: txs.filter((t) => t.match).length,
  };

  /* Échéancier */
  const due: DueItem[] = [];
  const dueOf = (r: Rec) => r.dueDate ?? (r.date ? addDays(r.date, 30) : today);
  // C19-017 : un avoir diminue les factures à payer du même fournisseur, il n'est jamais une entrée d'argent.
  const isCredit = (r: Rec) => Money.of(left(r)).isNegative();
  // Reçue deux fois : « À payer » la propose déjà « Ne pas payer », la prévision ne la compte pas non plus (C19-116), sauf
  // si la direction a décidé de la payer.
  const duplicates = findDuplicates(
    suppliers
      .filter((r) => r.paymentStatus !== "unknown" && r.amount && !Money.of(r.amount).isNegative())
      .map((r) => ({
        id: r.externalId,
        establishmentId,
        number: r.number,
        supplier: r.thirdParty ?? r.label,
        date: r.date,
        paid: r.paymentStatus === "paid",
      })),
  );
  const duplicated = (r: Rec) => duplicates.has(r.externalId) && r.payDecision !== "pay";
  const openSuppliers = suppliers.filter((r) => isDue(r) && !duplicated(r));
  const skipped = suppliers.filter((r) => isDue(r) && duplicated(r));
  const duplicateNotes = skipped.length
    ? [
        `${pluriel(skipped.length, "facture reçue deux fois", "factures reçues deux fois")} (${formatEUR(
          Money.sum(skipped.map((r) => Money.of(left(r)))),
        )}) : non ${skipped.length > 1 ? "comptées" : "comptée"}, à vérifier dans À payer.`,
      ]
    : [];
  const bills: OpenBill[] = [
    ...openSuppliers
      .filter((r) => !isCredit(r))
      .map((r) => ({ id: `pl:${r.externalId}`, supplier: r.thirdParty, due: dueOf(r), amount: Money.of(left(r)) })),
    ...altairUnpaid.map((a) => ({
      id: `al:${a.id}`,
      supplier: a.supplierId,
      due: a.due ?? addDays(a.date, a.terms ?? 30),
      amount: Money.of(a.ttc),
    })),
  ];
  const openCredits: OpenCredit[] = [
    ...openSuppliers.filter(isCredit).map((r) => ({
      supplier: r.thirdParty,
      number: r.number,
      date: r.date ?? today,
      amount: Money.of(left(r)).negate(),
    })),
    ...altairOpen
      .filter((a) => a.kind === "credit_note")
      .map((a) => ({ supplier: a.supplierId, number: a.number, date: a.date, amount: Money.of(a.ttc) })),
  ];
  const credited = applySupplierCredits(bills, openCredits);
  const supplierCreditNotes = creditNotes(credited);
  for (const r of openSuppliers) {
    const d = dueOf(r);
    const rest = credited.rest.get(`pl:${r.externalId}`);
    if (d <= end && rest && !rest.isZero())
      due.push({
        date: d,
        amount: rest.negate().toFixed(),
        label: `${r.thirdParty ?? r.label ?? "Fournisseur"}${r.number ? ` · ${r.number}` : ""}${creditSuffix(credited.usedOn.get(`pl:${r.externalId}`))}`,
        kind: "fournisseur",
        overdue: d < today,
        source: "Pennylane",
        estimated: !r.dueDate,
        ref: r.externalId,
      });
  }
  for (const r of customers.filter(isDue)) {
    const d = dueOf(r);
    if (d <= end)
      due.push({
        date: d,
        amount: Money.of(left(r)).toFixed(),
        label: `${r.thirdParty ?? r.label ?? "Client"}${r.number ? ` · ${r.number}` : ""}`,
        kind: "client",
        // Un avoir client est une somme à rendre, pas une facture à relancer.
        overdue: d < today && !Money.of(left(r)).isNegative(),
        source: "Pennylane",
        estimated: !r.dueDate,
        ref: r.externalId,
      });
  }
  for (const a of altairUnpaid) {
    const d = a.due ?? addDays(a.date, a.terms ?? 30);
    const rest = credited.rest.get(`al:${a.id}`)!;
    if (d <= end && !rest.isZero())
      due.push({
        date: d,
        amount: rest.negate().toFixed(),
        label: `${a.supplier} · ${a.number}${creditSuffix(credited.usedOn.get(`al:${a.id}`))}`,
        kind: "fournisseur",
        overdue: d < today,
        source: "Achats ALTAIR (secours)",
        estimated: !a.due,
        ref: a.id,
      });
  }
  const planItems = await listPlanItems(ctx, establishmentId, dbx);
  for (const p of planItems) {
    for (const d of occurrences(p, today, end))
      due.push({
        date: d,
        amount: Money.of(p.amount).toFixed(),
        label: p.label,
        kind: "prevu",
        overdue: false,
        source: "Flux prévus",
        estimated: true,
        ref: p.id,
      });
  }

  /* TVA estimée */
  const vat: {
    period: { from: string; to: string };
    dueDate: string;
    collected: string | null;
    deductible: string | null;
    net: string | null;
    partial: boolean;
    warnings: string[];
  }[] = [];
  if (settings.vatRegime && settings.vatDueDay) {
    for (const p of vatPeriods(settings.vatRegime, settings.vatDueDay, today, end)) {
      let w: string[] = [];
      const upTo = p.to < today ? p.to : addDays(today, -1);
      const elapsed = (Date.parse(upTo) - Date.parse(p.from)) / 86_400_000 + 1;
      const length = (Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 + 1;
      const e = schema.salesEntries;
      const [s] = await dbx
        .select({
          v: sql<string | null>`sum(${e.vatAmount})::text`,
          last: sql<string | null>`max(${e.businessDate})::text`,
        })
        .from(e)
        .where(
          and(
            eq(e.organizationId, ctx.organizationId),
            eq(e.establishmentId, establishmentId),
            gte(e.businessDate, p.from),
            lte(e.businessDate, upTo),
          ),
        );
      const inP = (r: Rec) => !!r.date && r.date >= p.from && r.date <= upTo && r.paymentStatus !== "unknown";
      const custTax = customers.filter(inP);
      let collected: Money | null = s?.v ? Money.of(s.v) : null;
      if (!collected) w.push("Aucune vente de caisse sur la période : TVA collectée sur les ventes inconnue.");
      // Ventes importées jusqu'au 5 et période lue jusqu'au 24 : sans le dire, la TVA collectée de 5 jours passait pour celle
      // de 24 (C19-117). Quelques jours de fermeture ne comptent pas.
      const soldTo = s?.last && daysBetween(s.last, upTo) > CLOSED_DAYS ? s.last : null;
      if (soldTo)
        w.push(
          `Dernière vente de caisse lue le ${frDay(soldTo)} : ${p.to < today ? "TVA à payer peut-être sous-estimée" : "TVA collectée prolongée à partir de ces seuls jours"}.`,
        );
      const custNoTax = custTax.filter((r) => !r.tax).length;
      if (custNoTax)
        w.push(
          `${pluriel(custNoTax, "facture client", "factures client")} sans TVA lue dans Pennylane : TVA collectée et TVA à payer peut-être sous-estimées.`,
        );
      if (custTax.length)
        collected = (collected ?? Money.zero()).add(Money.sum(custTax.map((r) => Money.of(r.tax ?? "0"))));
      let deductible: Money | null = null;
      if (synced("supplier_invoice")) {
        // Facture reçue deux fois : sa TVA ne se déduit qu'une fois (C19-144), comme elle ne se paie qu'une fois.
        const twice = suppliers.filter((r) => inP(r) && duplicated(r));
        const inPeriod = suppliers.filter((r) => inP(r) && !duplicated(r));
        if (twice.length)
          w.push(
            `${pluriel(twice.length, "facture reçue deux fois", "factures reçues deux fois")} : TVA déduite une seule fois, à vérifier dans À payer.`,
          );
        // FIN-12 : une facture sans TVA lisible n'est pas « 0 € de TVA » : elle est signalée.
        const noTax = inPeriod.filter((r) => r.tax === null || r.tax === undefined || r.tax === "").length;
        if (noTax)
          w.push(
            `${noTax} facture${noTax > 1 ? "s" : ""} fournisseur sans TVA lue dans Pennylane : TVA déductible sous-estimée, TVA à payer peut-être surestimée.`,
          );
        deductible = Money.sum(
          inPeriod.filter((r) => r.tax !== null && r.tax !== undefined && r.tax !== "").map((r) => Money.of(r.tax!)),
        );
      } else {
        const [pi] = await dbx
          .select({
            v: sql<string>`coalesce(sum(case when ${i.kind} = 'credit_note' then -${i.totalVat} else ${i.totalVat} end), 0)::text`,
          })
          .from(i)
          .where(
            and(
              eq(i.organizationId, ctx.organizationId),
              eq(i.establishmentId, establishmentId),
              isNull(i.cancelledAt),
              gte(i.invoiceDate, p.from),
              lte(i.invoiceDate, upTo),
            ),
          );
        deductible = Money.of(pi?.v ?? "0");
        w.push("TVA déductible calculée sur les factures saisies dans ALTAIR (Pennylane non lu).");
      }
      const partial = p.to >= today;
      let net: string | null = collected ? netVat(collected.toFixed(), deductible.toFixed()) : null;
      if (net && partial) {
        if (elapsed >= 7) {
          // Chaque côté est prolongé à partir des jours réellement lus.
          const salesDaysRead = soldTo ? daysBetween(p.from, soldTo) + 1 : elapsed;
          const sold = Money.of(s?.v ?? "0");
          net = sold
            .mul(length)
            .div(salesDaysRead)
            .add(collected!.sub(sold).sub(deductible).mul(length).div(elapsed))
            .round()
            .toFixed();
          w.push(
            `Période en cours : montant extrapolé sur ${pluriel(Math.round(elapsed), "jour écoulé")} sur ${Math.round(length)}.`,
          );
        } else net = null;
      }
      // C19-003 : une période à venir (ou commencée depuis moins de 7 jours) reprend le rythme de la période estimée juste
      // avant ; la laisser vide faisait disparaître une TVA à payer des prévisions à 60 et 90 jours.
      if (elapsed < 7) {
        const prev = vat.at(-1);
        const prevLength = prev ? (Date.parse(prev.period.to) - Date.parse(prev.period.from)) / 86_400_000 + 1 : 0;
        collected = null;
        deductible = null;
        if (prev?.net) {
          net = Money.of(prev.net).mul(length).div(prevLength).round().toFixed();
          w = [
            `Période à venir ou trop récente : montant repris au prorata de la période du ${frDay(prev.period.from)} au ${frDay(prev.period.to)}.`,
          ];
        } else {
          net = null;
          w = ["Période trop récente pour estimer la TVA."];
        }
      }
      vat.push({
        period: { from: p.from, to: p.to },
        dueDate: p.dueDate,
        collected: collected?.toFixed() ?? null,
        deductible: deductible?.toFixed() ?? null,
        net,
        partial,
        warnings: w,
      });
      if (net && !Money.of(net).isNegative() && !Money.of(net).isZero())
        due.push({
          date: p.dueDate,
          amount: Money.of(net).negate().toFixed(),
          label: `TVA estimée ${frDay(p.from)} → ${frDay(p.to)}`,
          kind: "tva",
          overdue: false,
          source: "Estimation ALTAIR",
          estimated: true,
          ref: null,
        });
    }
  }
  /* Encaissements de ventes estimés : moyenne par jour de la semaine (8 semaines) des transactions « ventes », sinon de la caisse décalée d'un jour. */
  const salesFlows: Flow[] = [];
  let salesNote: string;
  const byWd = new Map<number, Money>();
  // Caisse importée à la main, en retard : les jours pas encore importés comptaient comme des jours à 0 € et faisaient
  // baisser la moyenne (C19-117). Elle s'arrête au dernier jour lu, sans remonter au-delà d'un mois.
  const lastSold = sales.filter((d) => d.date < today).at(-1)?.date ?? null;
  const readTo = readUntil(
    sales.map((d) => d.date),
    today,
  );
  // Même règle pour les transactions, quand Pennylane ne reçoit plus la banque depuis quelques jours (C19-120).
  const bankTo = readUntil(
    txs.map((t) => t.date),
    today,
  );
  const salesTx = txs.filter(
    (t) =>
      t.category?.startsWith("ventes") &&
      t.date >= addDays(bankTo, -56) &&
      t.date < bankTo &&
      !Money.of(t.amount).isNegative() &&
      !(t.match?.kind === "invoice"),
  );
  const span = (dates: string[]) =>
    dates.length ? (Date.parse(bankTo) - Date.parse(dates.sort()[0]!)) / 86_400_000 : 0;
  const wd = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
  let basis: "transactions" | "caisse" | null = null;
  let weeks = 8;
  let unpaidHistory = false;
  const txSpan = span(salesTx.map((t) => t.date));
  if (txSpan >= 28) {
    // C19-002 : semaines entières seulement, sinon un jour de semaine compte une fois de plus que le diviseur.
    weeks = Math.floor(Math.min(56, txSpan) / 7);
    const from = addDays(bankTo, -7 * weeks);
    for (const t of salesTx.filter((x) => x.date >= from))
      byWd.set(wd(t.date), (byWd.get(wd(t.date)) ?? Money.zero()).add(Money.of(t.amount)));
    basis = "transactions";
  } else {
    const hist = sales.filter((d) => d.date >= addDays(readTo, -56) && d.date < readTo);
    const hSpan = hist.length ? daysBetween(hist[0]!.date, readTo) : 0;
    // Ventes importées sans le détail des paiements : la moyenne serait nulle alors que la note dirait les ventes comptées.
    const paid = hist.some((d) => !Money.of(d.card).add(Money.of(d.cash)).isZero());
    if (hSpan >= 28 && !paid) unpaidHistory = true;
    if (hSpan >= 28 && paid) {
      weeks = Math.floor(Math.min(56, hSpan) / 7);
      const from = addDays(readTo, -7 * weeks);
      for (const d of hist.filter((x) => x.date >= from)) {
        const k = wd(addDays(d.date, 1));
        byWd.set(k, (byWd.get(k) ?? Money.zero()).add(Money.of(d.card)).add(Money.of(d.cash)));
      }
      basis = "caisse";
    }
  }
  if (basis) {
    for (let k = 0; k < horizon; k++) {
      const d = addDays(today, k);
      const avg = (byWd.get(wd(d)) ?? Money.zero()).div(weeks).round();
      if (!avg.isZero())
        salesFlows.push({ date: d, amount: avg.toFixed(), label: "Encaissements de ventes estimés", kind: "ventes" });
    }
    salesNote =
      basis === "transactions"
        ? `Moyenne par jour de la semaine des encaissements de ventes lus dans Pennylane sur ${pluriel(weeks, "semaine")}.${bankTo < today ? ` Dernière transaction lue le ${frDay(addDays(bankTo, -1))}.` : ""}`
        : `Moyenne par jour de la semaine des paiements carte et espèces de la caisse sur ${pluriel(weeks, "semaine")} (encaissés le lendemain).${readTo < today ? ` Dernière vente lue le ${frDay(lastSold!)}.` : ""}`;
  } else
    salesNote = unpaidHistory
      ? "Les ventes importées ne disent pas comment elles ont été payées : encaissements futurs non comptés, le solde réel sera plus haut."
      : "Pas assez d'historique (4 semaines d'encaissements ou de ventes de caisse) : encaissements futurs non comptés.";

  /* Sorties habituelles (C19-001) : ajoutées seulement avec les encaissements estimés, pour ne pas compter un côté sans l'autre. */
  const habitualWarnings: string[] = [];
  let missingOutflows: string[] = [];
  if (basis) {
    const invoicedIds = new Set(txs.filter((t) => t.match?.kind === "invoice").map((t) => t.id));
    const categoryOf = new Map(txs.map((t) => [t.id, t.category]));
    const past: PastTx[] = plTx
      .filter((r) => r.date && r.amount && r.date >= addDays(today, -TX_HISTORY_DAYS))
      .map((r) => ({
        date: r.date!,
        amount: r.amount!,
        category: categoryOf.has(r.externalId)
          ? categoryOf.get(r.externalId)!
          : classifyTransaction({ label: r.label, amount: r.amount!, categories: txCategories(r) }, rules).category,
        invoiced: invoicedIds.has(r.externalId),
      }));
    // Sans transaction Pennylane, les relevés importés donnent les mêmes habitudes (salaires, loyer, achats).
    const fromStatements = !past.length;
    if (fromStatements)
      past.push(...(await statementHistory(ctx, establishmentId, addDays(today, -TX_HISTORY_DAYS), today, dbx)));
    const planned = new Set(
      planItems
        .filter((p) => Money.of(p.amount).isNegative() && p.category && occurrences(p, today, end).length)
        .map((p) => p.category!),
    );
    const habitual = habitualOutflows(past, today, end, planned);
    const purchases = upcomingPurchases(
      past,
      [
        ...due.filter((d) => d.kind === "fournisseur" && !d.overdue),
        ...planItems
          .filter((p) => p.category === "fournisseurs" && Money.of(p.amount).isNegative())
          .flatMap((p) => occurrences(p, today, end).map((date) => ({ date, amount: p.amount }))),
      ].map((d) => ({ date: d.date, amount: Money.of(d.amount).negate().toFixed() })),
      today,
      end,
    );
    for (const f of [...habitual, ...(purchases?.flows ?? [])])
      due.push({
        date: f.date,
        amount: f.amount,
        label: f.label,
        kind: "habituel",
        overdue: false,
        source: fromStatements ? "Moyenne des relevés importés" : "Moyenne des transactions Pennylane",
        estimated: true,
        ref: null,
      });
    const seen = new Set<string>([...planned, ...habitual.map((f) => f.category)]);
    // Une sortie reconnue dont l'échéance tombe après la période, ou déjà réglée ce mois-ci, n'est pas « absente ».
    for (const f of habitualOutflows(past, today, addDays(today, 100), planned)) seen.add(f.category);
    const needPay = !seen.has("salaires") && !seen.has("charges_sociales");
    // Loyer : seulement sans achats lus dans la banque (un loyer payé sur facture y est déjà compté avec les fournisseurs).
    const needRent = !seen.has("loyer") && !purchases;
    if ((needPay || needRent) && hasPermission(ctx, "finance.view")) {
      // Secours sans historique bancaire : salaires, cotisations et loyer du dernier mois complet, saisis ou lus dans les charges.
      const month = addMonths(`${today.slice(0, 7)}-01`, -1, 1);
      const books = await getOperatingResult(
        ctx,
        [establishmentId],
        { from: month, to: addDays(addMonths(month, 1, 1), -1) },
        dbx,
      );
      const add = (date: string, amount: Money, label: string) =>
        due.push({
          date,
          amount: amount.round().negate().toFixed(),
          label,
          kind: "habituel",
          overdue: false,
          source: "Charges de la période (Mon argent)",
          estimated: true,
          ref: null,
        });
      const payroll = Money.of(books.payrollChargesHt.value ?? "0");
      if (needPay && payroll.compare(Money.zero()) > 0) {
        for (let k = 1; k <= 4; k++) {
          const date = addDays(addMonths(month, k + 1, 1), -1);
          if (date > end) break;
          add(date, payroll, "Salaires et cotisations (dernier mois complet)");
        }
        seen.add("salaires").add("charges_sociales");
      }
      const rent = Money.of(books.chargesByCategory.find((c) => c.category === "rent")?.amountHt ?? "0");
      if (needRent && rent.compare(Money.zero()) > 0) {
        // Payé en début de mois ; une facture du bailleur déjà à l'échéancier ce mois-là (HT à TTC) n'est pas doublée.
        const invoiced = (m: string) =>
          due.some((d) => {
            const v = Money.of(d.amount).negate();
            return (
              d.kind === "fournisseur" &&
              d.date.slice(0, 7) === m.slice(0, 7) &&
              v.compare(rent.round()) >= 0 &&
              v.compare(rent.mul("1.2").round()) <= 0
            );
          });
        for (let k = 2; k <= 5; k++) {
          const date = addMonths(month, k, 1);
          if (date > end) break;
          if (!invoiced(date)) add(date, rent, "Loyer HT (dernier mois complet)");
        }
        seen.add("loyer");
      }
    }
    missingOutflows = ESSENTIAL_CATEGORIES.filter((c) => !seen.has(c)).map((c) => bankCategoryLabel(c));
    if (missingOutflows.length)
      habitualWarnings.push(
        `Solde prévu trop optimiste : ces sorties ne sont ni reconnues dans la banque ni saisies dans Flux prévus : ${missingOutflows.join(", ")}.`,
      );
    const unknown = past.filter((t) => t.date >= addDays(today, -30) && !t.category && Money.of(t.amount).isNegative());
    if (unknown.length)
      habitualWarnings.push(
        `${pluriel(unknown.length, "sortie non classée", "sorties non classées")} sur 30 jours (${Money.sum(
          unknown.map((t) => Money.of(t.amount).negate()),
        )
          .toFixed()
          .replace(".", ",")} €) : non prolongées dans la prévision.`,
      );
  }
  due.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));

  /* Prévision */
  const threshold =
    settings.alertThreshold ??
    (altairAccounts.length ? Money.sum(altairAccounts.map((a) => Money.of(a.account.alertThreshold))).toFixed() : "0");
  const flows: Flow[] = [
    ...due.map((x) => ({
      date: x.date,
      amount: x.amount,
      label: x.label,
      kind: (x.kind === "fournisseur" || x.kind === "client" ? "facture" : "prevu") as Flow["kind"],
    })),
    ...salesFlows,
  ];
  const proj = balance !== null ? projectBalance(balance, today, horizon, flows) : null;
  const breach = proj ? (proj.series.find((s) => Money.of(s.balance).compare(Money.of(threshold)) < 0) ?? null) : null;
  const sum = (xs: { amount: string }[]) => Money.sum(xs.map((x) => Money.of(x.amount))).toFixed();
  const payables = due.filter((x) => x.kind === "fournisseur"),
    receivables = due.filter((x) => x.kind === "client");
  const nextVat = vat.find((v) => v.dueDate >= today) ?? null;
  const fig = (
    key: string,
    label: string,
    value: string | null,
    status: Figure["status"],
    formula: string,
    sources: string[],
    extra: Partial<Figure> = {},
  ): Figure => ({
    key,
    label,
    value,
    unit: "EUR",
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : status === "forecast" || status === "estimated" ? "low" : "medium",
    formula,
    sources,
    period: { from: today, to: end },
    lastSyncAt,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings: [],
    isDemo,
    ...extra,
  });
  const srcBalance =
    balanceSource === "pennylane"
      ? ["Pennylane › comptes bancaires (lecture seule)"]
      : balanceSource === "releves"
        ? ["Relevés bancaires importés (secours)"]
        : [];
  const figures = {
    balance: fig(
      "cash.balance",
      "Solde bancaire",
      balance,
      "real_unvalidated",
      balanceSource === "pennylane"
        ? "Somme des soldes des comptes bancaires en euros lus dans Pennylane"
        : "Solde d'ouverture + opérations des relevés importés",
      srcBalance,
      {
        period: { from: today, to: today },
        warnings:
          balance === null
            ? balanceWarnings.length
              ? balanceWarnings
              : ["Aucun compte bancaire : connectez Pennylane (droit « Comptes bancaires » en lecture)."]
            : balanceWarnings,
      },
    ),
    end: fig(
      "cash.forecast_end",
      `Solde prévu dans ${horizon} jours`,
      proj?.end ?? null,
      "forecast",
      "Solde actuel + factures à payer et à encaisser à leur échéance + flux prévus + TVA estimée + encaissements de ventes estimés + sorties habituelles (salaires, cotisations, loyer, achats…)",
      [
        ...srcBalance,
        "Factures Pennylane",
        "Flux prévus",
        ...(vat.length ? ["TVA estimée"] : []),
        ...(salesFlows.length ? ["Historique des encaissements"] : []),
      ],
      {
        warnings: [
          salesNote,
          ...duplicateNotes,
          ...supplierCreditNotes,
          ...habitualWarnings,
          ...(settings.vatRegime ? [] : ["Régime de TVA non renseigné : la TVA à payer n'est pas dans la prévision."]),
        ],
      },
    ),
    low: fig(
      "cash.forecast_low",
      "Point le plus bas",
      proj?.low.balance ?? null,
      "forecast",
      proj ? `Solde prévu le plus bas, le ${frDay(proj.low.date)}` : "Solde prévu le plus bas",
      ["Prévision de trésorerie"],
      { warnings: breach ? [`Passage sous le seuil d'alerte le ${frDay(breach.date)}.`] : [] },
    ),
    payables: fig(
      "cash.payables",
      `Fournisseurs à payer sous ${horizon} j`,
      synced("supplier_invoice") || altairUnpaid.length ? Money.of(sum(payables)).negate().toFixed() : null,
      "real_unvalidated",
      "Reste à payer TTC des factures fournisseurs non payées dont l'échéance tombe dans la période (en retard comprises), avoirs du même fournisseur déduits",
      [synced("supplier_invoice") ? "Pennylane › factures fournisseurs" : "Achats ALTAIR (secours)"],
      {
        warnings: [
          ...(payables.some((p) => p.overdue)
            ? [`${pluriel(payables.filter((p) => p.overdue).length, "facture")} en retard.`]
            : []),
          ...duplicateNotes,
          ...supplierCreditNotes,
        ],
      },
    ),
    receivables: fig(
      "cash.receivables",
      `Clients à encaisser sous ${horizon} j`,
      synced("customer_invoice") ? sum(receivables) : null,
      "real_unvalidated",
      "Reste à encaisser TTC des factures clients non payées dont l'échéance tombe dans la période (en retard comprises)",
      ["Pennylane › factures clients"],
      {
        warnings: receivables.some((p) => p.overdue)
          ? [`${pluriel(receivables.filter((p) => p.overdue).length, "facture")} client en retard.`]
          : synced("customer_invoice")
            ? []
            : ["Factures clients non lues dans Pennylane."],
      },
    ),
    vat: fig(
      "cash.vat_next",
      nextVat ? `TVA estimée au ${frDay(nextVat.dueDate)}` : "Prochaine TVA",
      nextVat?.net ?? null,
      "estimated",
      "TVA collectée (ventes de caisse + factures clients) − TVA déductible (factures fournisseurs) de la période, extrapolée si la période est en cours. Estimation : la déclaration officielle se fait dans Pennylane ou par l'expert-comptable",
      ["Ventes de caisse", "Pennylane"],
      {
        period: nextVat ? nextVat.period : { from: today, to: end },
        warnings: settings.vatRegime
          ? (nextVat?.warnings ?? ["Aucune échéance de TVA dans la période."])
          : [
              "Renseignez le régime et le jour d'échéance de TVA (avec votre expert-comptable) dans les réglages ci-dessous.",
            ],
      },
    ),
  };
  return {
    establishment: est.name,
    today,
    end,
    horizon,
    connected,
    pennylane: pl,
    settings,
    balanceSource,
    accounts,
    figures,
    series: proj?.series ?? [],
    low: proj?.low ?? null,
    breach,
    threshold,
    due,
    vat,
    txs,
    txStats,
    salesNote,
    missingOutflows,
    habitualWarnings,
    salesFlows,
    salesTotal: salesFlows.length ? sum(salesFlows) : null,
    warnings,
    totals: {
      payables: sum(payables),
      receivables: sum(receivables),
      planned: sum(due.filter((x) => x.kind === "prevu")),
      vat: sum(due.filter((x) => x.kind === "tva")),
      habitual: due.some((x) => x.kind === "habituel") ? sum(due.filter((x) => x.kind === "habituel")) : null,
    },
  };
}

export type CashPosition = Awaited<ReturnType<typeof cashPosition>>;

/* ───────── Alertes ───────── */

export interface CashAlert {
  severity: "danger" | "warning";
  title: string;
  detail: string;
  href: string;
  date: string | null;
}

/** Alertes de trésorerie d'une position (fonction pure, testée). */
export function cashAlertsOf(p: CashPosition, establishmentId: string): CashAlert[] {
  const out: CashAlert[] = [];
  const href = `/banque?e=${establishmentId}`;
  const eur = (v: string) => `${Money.of(v).round().toFixed().replace(".", ",")} €`;
  if (p.breach) {
    const soon = p.breach.date <= addDays(p.today, 13);
    out.push({
      severity: soon ? "danger" : "warning",
      title: `${p.establishment} : trésorerie sous le seuil le ${frDay(p.breach.date)}`,
      detail: `${eur(p.breach.balance)} prévus pour un seuil de ${eur(p.threshold)}. Avancez un encaissement, décalez un paiement ou prévoyez un financement.`,
      href,
      date: p.breach.date,
    });
  }
  const lateS = p.due.filter((d) => d.kind === "fournisseur" && d.overdue);
  if (lateS.length)
    out.push({
      severity: "warning",
      title: `${p.establishment} : ${pluriel(lateS.length, "facture")} fournisseur en retard de paiement`,
      detail: `${eur(
        Money.sum(lateS.map((d) => Money.of(d.amount)))
          .negate()
          .toFixed(),
      )} à régler selon ${lateS[0]!.source}.`,
      href,
      date: null,
    });
  const lateC = p.due.filter((d) => d.kind === "client" && d.overdue);
  if (lateC.length)
    out.push({
      severity: "warning",
      title: `${p.establishment} : ${pluriel(lateC.length, "facture client non encaissée", "factures client non encaissées")} après l'échéance`,
      detail: `${eur(Money.sum(lateC.map((d) => Money.of(d.amount))).toFixed())} à relancer.`,
      href,
      date: null,
    });
  const vatSoon = p.due.find((d) => d.kind === "tva" && d.date <= addDays(p.today, 10));
  if (vatSoon)
    out.push({
      severity: "warning",
      title: `${p.establishment} : TVA à payer le ${frDay(vatSoon.date)}`,
      detail: `Environ ${eur(Money.of(vatSoon.amount).negate().toFixed())} (estimation ALTAIR, montant officiel dans Pennylane).`,
      href,
      date: vatSoon.date,
    });
  if (p.connected && p.warnings.some((w) => w.startsWith("Dernière lecture")))
    out.push({
      severity: "warning",
      title: `${p.establishment} : Pennylane non relu depuis plus de 3 jours`,
      detail: "Relancez la lecture de Pennylane pour mettre la trésorerie à jour.",
      href: `/banque/pennylane?e=${establishmentId}`,
      date: null,
    });
  const toClassify = p.txStats.total - p.txStats.classified;
  if (toClassify >= 10)
    out.push({
      severity: "warning",
      title: `${p.establishment} : ${pluriel(toClassify, "transaction Pennylane non classée", "transactions Pennylane non classées")}`,
      detail: "Ajoutez une règle (mot du libellé → catégorie) : elle s'appliquera toute seule aux suivantes.",
      href: `/banque/comptes?e=${establishmentId}`,
      date: null,
    });
  return out;
}

/** Alertes de trésorerie des établissements où Pennylane est connecté ou un compte existe. */
export async function treasuryAlerts(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<(CashAlert & { establishmentId: string })[]> {
  if (!hasPermission(ctx, "bank.view") || !establishmentIds.length) return [];
  const [conns, accs] = await Promise.all([
    dbx
      .select({ e: schema.integrationConnections.establishmentId })
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, ctx.organizationId),
          eq(schema.integrationConnections.provider, "pennylane"),
          inArray(schema.integrationConnections.establishmentId, establishmentIds),
          sql`${schema.integrationConnections.secretEnc} IS NOT NULL`,
        ),
      ),
    dbx
      .selectDistinct({ e: schema.bankAccounts.establishmentId })
      .from(schema.bankAccounts)
      .where(
        and(
          eq(schema.bankAccounts.organizationId, ctx.organizationId),
          inArray(schema.bankAccounts.establishmentId, establishmentIds),
          isNull(schema.bankAccounts.archivedAt),
        ),
      ),
  ]);
  const ids = [...new Set([...conns.map((c) => c.e), ...accs.map((a) => a.e)].filter((x): x is string => !!x))];
  const out: (CashAlert & { establishmentId: string })[] = [];
  for (const id of ids)
    out.push(
      ...cashAlertsOf(await cashPosition(ctx, id, today, 30, dbx), id).map((a) => ({ ...a, establishmentId: id })),
    );
  return out;
}
