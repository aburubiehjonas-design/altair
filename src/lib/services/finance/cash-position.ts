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
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { projectBalance, type Flow } from "@/lib/bank/rules";
import { vatInCompany, type VatRegime, type VatSetting } from "@/lib/bank/cash-rules";
import { addDays } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { garder } from "@/lib/web/saisie-fusion";
import { requireEstablishment } from "@/lib/services/core/scope";
import { getPennylaneSettings } from "@/lib/services/finance/pennylane-connexion";
import { listRules } from "@/lib/services/finance/bank";
import { DomainError } from "@/lib/errors";
import { parisDate } from "@/lib/team/clock";
import { frDay, cashRecords, type CashScope, sum } from "@/lib/services/finance/cash-position-commun";
import { salesDays, estimatedSales } from "@/lib/services/finance/cash-position-ventes";
import { readBalance } from "@/lib/services/finance/cash-position-solde";
import { altairOpenInvoices, classifiedTransactions } from "@/lib/services/finance/cash-position-mouvements";
import { dueItems } from "@/lib/services/finance/cash-position-echeances";
import { estimatedVat } from "@/lib/services/finance/cash-position-tva";
import { addHabitualOutflows, bankPast } from "@/lib/services/finance/cash-position-habitudes";
import { cashFigures } from "@/lib/services/finance/cash-position-chiffres";

export class CashError extends DomainError {}
export const CASH_HORIZONS = [30, 60, 90] as const;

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

/** Déclaration de TVA des autres restaurants de la même société (C07-294). L'appelant a vérifié le droit et l'établissement. */
async function companyVatSettings(ctx: AccessContext, establishmentId: string, companyId: string, dbx: DB) {
  const T = schema.treasurySettings,
    E = schema.establishments;
  return (await dbx
    .select({ vatRegime: T.vatRegime, vatDueDay: T.vatDueDay })
    .from(T)
    .innerJoin(E, eq(E.id, T.establishmentId))
    .where(
      and(eq(T.organizationId, ctx.organizationId), eq(E.companyId, companyId), ne(T.establishmentId, establishmentId)),
    )) as VatSetting[];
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
      after: { vatRegime: values.vatRegime, vatDueDay: values.vatDueDay, alertThreshold: values.alertThreshold },
    });
  });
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
  const [saved, others, pl, isDemoRow] = await Promise.all([
    getCashSettings(ctx, establishmentId, dbx),
    companyVatSettings(ctx, establishmentId, est.companyId, dbx),
    getPennylaneSettings(ctx, establishmentId, dbx),
    dbx
      .select({ d: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId)),
  ]);
  const isDemo = !!isDemoRow[0]?.d;
  const { shared, differs, ...vatHere } = vatInCompany(saved, others);
  const settings = { ...saved, ...vatHere };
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

  const scope: CashScope = { ctx, establishmentId, today, end, dbx };
  const { balance, balanceSource, balanceWarnings, accounts, altairAccounts } = await readBalance(
    scope,
    banks,
    connected,
    synced,
  );

  /* Transactions classées et rapprochées (90 derniers jours) */
  const rules = await listRules(ctx, dbx);
  const sales = await salesDays(ctx, establishmentId, addDays(today, -100), today, dbx);
  const altairOpen = await altairOpenInvoices(scope, synced);
  const altairUnpaid = altairOpen.filter((a) => a.kind !== "credit_note");
  const { txs, history, txStats } = classifiedTransactions(
    today,
    { banks, plTx, suppliers, customers },
    altairUnpaid,
    sales,
    rules,
    synced,
  );

  const past = await bankPast(scope, history);
  // Un flux prévu ne se compare qu'aux opérations de la même source que le solde : l'une peut être plus récente que l'autre.
  const sameSource = balanceSource === (past.fromStatements ? "releves" : "pennylane");
  const { due, flowsDue, duplicated, payableNotes, receivableNotes, supplierCreditNotes, planItems } = await dueItems(
    scope,
    suppliers,
    customers,
    altairOpen,
    altairUnpaid,
    sameSource ? past.past : [],
  );
  const vat = await estimatedVat(scope, settings, { suppliers, customers, plTx }, synced, duplicated, due);
  const { salesFlows, salesNote, basis } = estimatedSales(today, horizon, sales, txs);
  // Ajoutées seulement avec les encaissements estimés, pour ne pas compter un côté sans l'autre (C19-001).
  const habitual = basis
    ? await addHabitualOutflows(scope, past, planItems, flowsDue, due)
    : { habitualWarnings: [], missingOutflows: [], planNotes: [] };
  const { missingOutflows } = habitual;
  const habitualWarnings = [...flowsDue.notes, ...habitual.habitualWarnings];
  const planNotes = [...flowsDue.notes, ...habitual.planNotes];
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
  const payables = due.filter((x) => x.kind === "fournisseur"),
    receivables = due.filter((x) => x.kind === "client");
  const figures = cashFigures({
    today,
    end,
    horizon,
    lastSyncAt,
    isDemo,
    synced,
    settings,
    balance,
    balanceSource,
    balanceWarnings,
    proj,
    breach,
    payables,
    receivables,
    vat,
    salesFlows,
    salesNote,
    altairUnpaid,
    notes: { payableNotes, receivableNotes, supplierCreditNotes, habitualWarnings },
  });
  return {
    establishment: est.name,
    today,
    end,
    horizon,
    connected,
    pennylane: pl,
    settings,
    vatShared: shared,
    vatDiffers: differs,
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
    planNotes,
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
