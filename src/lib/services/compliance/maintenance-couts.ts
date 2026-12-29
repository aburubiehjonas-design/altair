import { pluriel } from "@/lib/format/pluriel";
import { eq, and, isNull, sql, isNotNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, PermissionDeniedError, canReadResult } from "@/lib/auth/permissions";
import { toDecimal } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { type Figure } from "@/lib/finance/data-status";
import {
  type CostLine,
  kindOfIntervention,
  buildCostReport,
  htKnown,
  knownHt,
  shareOfRevenue,
} from "@/lib/maintenance/rules";
import { billedVisit, MaintenanceError } from "@/lib/services/compliance/maintenance";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { requireEstablishment } from "@/lib/services/core/scope";
import { I, parisDay, Q, P, costAwaited, eur } from "@/lib/services/compliance/maintenance-repairs-commun";
import { seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";

/* ──────────────── Coûts ──────────────── */

/** Lignes de coût : factures actives, puis interventions chiffrées sans facture (la facture fait foi). */
export async function costLines(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<CostLine[]> {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const iv = schema.maintenanceInterventions,
    E = schema.equipment;
  const [invoices, interventions] = await Promise.all([
    dbx
      .select({
        date: I.invoiceDate,
        equipmentId: I.equipmentId,
        equipmentName: E.name,
        repairer: I.repairer,
        kind: I.kind,
        amountHt: I.amountHt,
        amountTtc: I.amountTtc,
      })
      .from(I)
      .innerJoin(E, eq(E.id, I.equipmentId))
      .where(
        and(
          eq(I.organizationId, ctx.organizationId),
          eq(I.establishmentId, establishmentId),
          isNull(I.cancelledAt),
          sql`${I.invoiceDate} BETWEEN ${from}::date AND ${to}::date`,
        ),
      ),
    dbx
      .select({
        date: iv.performedOn,
        equipmentId: iv.equipmentId,
        equipmentName: E.name,
        repairer: iv.provider,
        kind: iv.kind,
        issueId: iv.issueId,
        amountHt: iv.costHt,
      })
      .from(iv)
      .innerJoin(E, eq(E.id, iv.equipmentId))
      .where(
        and(
          eq(iv.organizationId, ctx.organizationId),
          eq(iv.establishmentId, establishmentId),
          isNull(iv.cancelledAt),
          isNotNull(iv.costHt),
          sql`${iv.performedOn} BETWEEN ${from}::date AND ${to}::date`,
          sql`NOT ${billedVisit(sql`maintenance_interventions`)}`,
        ),
      ),
  ]);
  const amt = (v: string | null) => (v === null ? null : toDecimal(v, "Montant").toFixed(2));
  return [
    ...invoices.map((r) => ({
      date: r.date,
      equipmentId: r.equipmentId,
      equipmentName: r.equipmentName,
      repairer: r.repairer,
      kind: r.kind as CostLine["kind"],
      amountHt: knownHt(amt(r.amountHt), amt(r.amountTtc)),
      amountTtc: amt(r.amountTtc),
      source: "facture" as const,
    })),
    ...interventions.map((r) => ({
      date: r.date,
      equipmentId: r.equipmentId,
      equipmentName: r.equipmentName,
      repairer: r.repairer,
      kind: kindOfIntervention(r.kind, !!r.issueId),
      amountHt: amt(r.amountHt),
      amountTtc: null,
      source: "intervention" as const,
    })),
  ];
}

const figure = (
  key: string,
  label: string,
  value: string | null,
  from: string,
  to: string,
  formula: string,
  sources: string[],
  extra: Partial<Figure> = {},
): Figure => ({
  key,
  label,
  value,
  unit: "EUR",
  status: value === null ? "missing" : "real_unvalidated",
  reliability: value === null ? "none" : "medium",
  formula,
  sources,
  period: { from, to },
  lastSyncAt: null,
  computedAt: new Date().toISOString(),
  validation: "not_validated",
  evidence: [],
  warnings: [],
  isDemo: false,
  ...extra,
});

/**
 * Tableau des coûts d'une année : par mois, famille, équipement et réparateur, comparé à N-1 ; devis validés en attente de
 * facture (engagés) ; et, avec le droit « finance.view », part du chiffre d'affaires et charges « Nettoyage et maintenance »
 * du résultat (pour voir si des réparations manquent encore dans les charges).
 */
export async function maintenanceCostReport(
  ctx: AccessContext,
  establishmentId: string,
  year: number,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  // L'équipe signale et suit les pannes sans voir les montants : même règle que les devis et les factures.
  if (!seesRepairCosts(ctx)) throw new PermissionDeniedError("maintenance.manage");
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new MaintenanceError("Année invalide.");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = parisDay(now);
  const from = `${year}-01-01`,
    end = `${year}-12-31`,
    to = end < today ? end : today;
  const prevFrom = `${year - 1}-01-01`,
    // Le 29 février n'existe pas l'année d'avant (C06-288).
    prevTo = addMonthsClamped(to, -12);
  const lines = await costLines(ctx, establishmentId, prevFrom, end, dbx);
  const report = buildCostReport(year, lines);
  const prevSame = buildCostReport(
    year - 1,
    lines.filter((l) => l.date <= prevTo),
  );
  const prevFull = buildCostReport(year - 1, lines);
  const committed = await dbx
    .select({
      issueId: Q.issueId,
      repairer: Q.repairer,
      amountHt: Q.amountHt,
      amountTtc: Q.amountTtc,
      equipmentName: schema.equipment.name,
      title: P.title,
    })
    .from(Q)
    .innerJoin(P, eq(P.id, Q.issueId))
    .innerJoin(schema.equipment, eq(schema.equipment.id, P.equipmentId))
    .where(
      and(
        eq(Q.organizationId, ctx.organizationId),
        eq(Q.establishmentId, establishmentId),
        eq(Q.status, "valide"),
        costAwaited,
      ),
    );
  const src = ["Factures de réparation et d'entretien", "Interventions chiffrées"];
  const ttcNote = (b: { ttcOnlyCount: number; ttcOnly: string }) =>
    b.ttcOnlyCount
      ? [`${pluriel(b.ttcOnlyCount, "facture")} sans montant HT connu (${eur(b.ttcOnly)} TTC), hors de ce total HT.`]
      : [];
  const totalFigure = figure(
    "maintenance_cost_year",
    `Réparations et entretien ${year} (HT)`,
    htKnown(report.total) ? report.total.totalHt : null,
    from,
    to,
    "Somme HT des factures de réparation et d'entretien rattachées, plus les interventions chiffrées sans facture (la facture fait foi)",
    src,
    { warnings: ttcNote(report.total) },
  );
  const prevFigure = figure(
    "maintenance_cost_prev",
    `Même période ${year - 1}`,
    htKnown(prevSame.total) ? prevSame.total.totalHt : null,
    prevFrom,
    prevTo,
    "Même calcul, même période un an avant",
    src,
    { warnings: ttcNote(prevSame.total) },
  );
  const prevFullFigure = figure(
    "maintenance_cost_prev_full",
    `Toute l'année ${year - 1} (HT)`,
    htKnown(prevFull.total) ? prevFull.total.totalHt : null,
    prevFrom,
    `${year - 1}-12-31`,
    "Même calcul sur l'année entière",
    src,
    { warnings: ttcNote(prevFull.total) },
  );
  // HT seulement : un devis connu en TTC est signalé, jamais ajouté à un total HT.
  const committedHt = committed.filter((x) => x.amountHt !== null);
  const committedFigure = figure(
    "maintenance_cost_committed",
    "Devis validés, facture attendue (HT)",
    committedHt.length || !committed.length
      ? committedHt.reduce((sum, x) => sum.plus(toDecimal(x.amountHt!, "Devis")), toDecimal("0")).toFixed(2)
      : null,
    from,
    to,
    "Somme HT des devis validés sans facture ni visite chiffrée après la réparation",
    ["Devis des réparateurs"],
    {
      warnings:
        committed.length > committedHt.length
          ? [`${pluriel(committed.length - committedHt.length, "devis", "devis")} sans montant HT, hors de ce total.`]
          : [],
    },
  );
  const month = Number(to.slice(5, 7)) - 1;
  const monthFigure = figure(
    "maintenance_cost_month",
    "Mois en cours (HT)",
    htKnown(report.months[month]!) ? report.months[month]!.totalHt : null,
    `${to.slice(0, 7)}-01`,
    to,
    "Même calcul sur le mois",
    src,
    { warnings: ttcNote(report.months[month]!) },
  );

  let finance: {
    revenueHt: string | null;
    sharePct: string | null;
    chargesMaintenanceHt: string | null;
    gapHt: string | null;
  } | null = null;
  if (canReadResult(ctx) && to >= from) {
    try {
      const res = await getOperatingResult(ctx, [establishmentId], { from, to }, dbx, { sansSalaires: true });
      const charge = res.chargesByCategory.find((c) => c.category === "cleaning_maintenance");
      const chargesMaintenanceHt = charge ? toDecimal(charge.amountHt, "Charges").toFixed(2) : null;
      const gap =
        chargesMaintenanceHt !== null
          ? toDecimal(report.total.totalHt).minus(toDecimal(chargesMaintenanceHt))
          : toDecimal(report.total.totalHt);
      finance = {
        revenueHt: res.revenueHt.value,
        sharePct: shareOfRevenue(report.total.totalHt, res.revenueHt.value),
        chargesMaintenanceHt,
        gapHt: gap.gt(0) ? gap.toFixed(2) : null,
      };
    } catch (e) {
      console.error("[maintenance] résultat", e);
      finance = { revenueHt: null, sharePct: null, chargesMaintenanceHt: null, gapHt: null };
    }
  }
  const shareFigure =
    finance &&
    figure(
      "maintenance_cost_share",
      "Part du chiffre d'affaires HT",
      htKnown(report.total) ? finance.sharePct : null,
      from,
      to,
      "Réparations et entretien HT ÷ chiffre d'affaires HT de la même période",
      [...src, "Chiffre d'affaires importé"],
      { unit: "percent", warnings: ttcNote(report.total) },
    );
  return {
    year,
    from,
    to,
    report,
    prevSame,
    prevFull,
    totalFigure,
    prevFigure,
    prevFullFigure,
    monthFigure,
    committed,
    committedFigure,
    finance,
    shareFigure,
  };
}
