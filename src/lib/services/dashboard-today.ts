/**
 * Widgets « du jour » du tableau de bord (cahier des charges V2, § 2) : CA TTC et HT du jour, objectif du jour et écart,
 * même jour de semaine N-1 (J-364), couverts, ticket moyen et couvert moyen ; masse salariale réelle, prévue et objectif ;
 * groupes attendus, commandes en attente, HACCP du jour, maintenance urgente, acomptes de devis non reçus, météo.
 *
 * Lecture seule (aucune écriture, donc aucun audit). Chaque bloc n'est calculé que si le rôle a le droit du module
 * (sinon null : widget non affiché) et seulement sur les établissements du périmètre (filtrés par organisation).
 * Les montants viennent des moteurs existants (résultat estimé, suivi de masse salariale, budget) : jamais un résultat
 * comptable. Une donnée absente reste null et s'affiche « Donnée manquante », jamais 0.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { Money, type Figure } from "@/lib/finance";
import { monthOf } from "@/lib/reports/period";
import { closingDays, dailyTarget, dayPeriod, eurFigure, rekey } from "@/lib/reports/closing";
import { OPEN_STAGES } from "@/lib/commercial/rules";
import { getOperatingResult, getTicketMetrics } from "./reporting";
import { getPayrollTracking } from "./payroll-tracking";
import { haccpDailyGrid, taskCounters } from "./haccp-daily";

export interface SalesToday {
  ttc: Figure; ht: Figure; targetHt: Figure; gapHt: Figure; n1Ttc: Figure; n1Ht: Figure; n1Day: string;
  covers: Figure; averageTicket: Figure; averageCover: Figure;
}
/** `ratio` et `threshold` (objectif labor cost : paramètre ou budget) : un seul établissement, sinon null (pas de moyenne trompeuse). */
export interface PayrollToday { actual: Figure; planned: Figure; ratio: Figure | null; threshold: Figure | null }
export interface DashboardToday {
  sales: SalesToday | null;
  payroll: PayrollToday | null;
  groups: { count: number; guests: number; names: string[] } | null;
  orders: { drafts: number; awaiting: number } | null;
  haccp: { done: number; expected: number } | null;
  maintenance: { blocking: number; open: number } | null;
  deposits: { count: number; amountTtc: string | null } | null;
  weather: { day: string; tMin: string | null; tMax: string | null; rainMm: string | null } | null;
}

/** Écart entre deux montants (réalisé − objectif) : manquant si l'un manque. */
function gapFigure(actual: Figure, target: Figure, day: string, isDemo: boolean): Figure {
  const opts = { period: dayPeriod(day), status: "estimated" as const, reliability: "low" as const, formula: "CA HT du jour − objectif du jour",
    sources: [...actual.sources, ...target.sources], warnings: target.warnings, isDemo,
    missingReason: actual.value === null ? "Ventes du jour non importées." : "Aucun objectif saisi pour ce mois (Finance › Budget)." };
  return eurFigure("today.gap_ht", "Écart à l'objectif", actual.value === null || target.value === null ? null : Money.of(actual.value).sub(Money.of(target.value)), opts);
}

export async function dashboardToday(ctx: AccessContext, establishmentIds: string[], today: string, now: Date = new Date(), dbx: DB = defaultDb): Promise<DashboardToday> {
  const can = (p: Permission) => hasPermission(ctx, p);
  const org = ctx.organizationId;
  const ids = establishmentIds;
  const none = !ids.length;
  const [orgRow] = await dbx.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, org));
  const isDemo = orgRow?.isDemo ?? false;

  const sales = async (): Promise<SalesToday | null> => {
    if (none || !can("finance.view") || !can("sales.view")) return null;
    const n1Day = closingDays(today).weekdayN1;
    const b = schema.monthlyBudgets;
    const [r, r1, m, budgets] = await Promise.all([
      getOperatingResult(ctx, ids, dayPeriod(today), dbx), getOperatingResult(ctx, ids, dayPeriod(n1Day), dbx), getTicketMetrics(ctx, ids, dayPeriod(today), dbx),
      dbx.select({ revenueHt: b.revenueHt }).from(b).where(and(eq(b.organizationId, org), inArray(b.establishmentId, ids), eq(b.month, monthOf(today).from))),
    ]);
    // Un objectif manquant sur un établissement rend la somme incomparable : pas d'objectif.
    const complete = budgets.length === ids.length && budgets.every((x) => x.revenueHt !== null);
    const monthHt = complete ? Money.sum(budgets.map((x) => Money.of(String(x.revenueHt)))).toFixed() : null;
    const targetHt = dailyTarget("today.target_ht", "Objectif du jour (CA HT)", monthHt, today, "EUR", isDemo);
    return {
      ttc: rekey(r.revenueTtc, "today.revenue_ttc", "CA TTC du jour"), ht: rekey(r.revenueHt, "today.revenue_ht", "CA HT du jour"),
      targetHt, gapHt: gapFigure(r.revenueHt, targetHt, today, isDemo),
      n1Ttc: rekey(r1.revenueTtc, "today.n1_ttc", "CA TTC N-1"), n1Ht: rekey(r1.revenueHt, "today.n1_ht", "CA HT N-1"), n1Day,
      covers: rekey(r.covers, "today.covers", "Couverts"), averageTicket: rekey(m.averageTicketTtc, "today.avg_ticket", "Ticket moyen TTC"),
      averageCover: rekey(r.averageTicketTtc, "today.avg_cover", "Couvert moyen TTC"),
    };
  };

  const payroll = async (): Promise<PayrollToday | null> => {
    if (none || !can("finance.view")) return null;
    const tracks = await Promise.all(ids.map((id) => getPayrollTracking(ctx, id, monthOf(today), today, dbx)));
    const sum = (k: "actualLoaded" | "plannedLoaded", key: string, label: string): Figure => {
      const vals = tracks.map((t) => t[k]);
      const value = vals.some((v) => v.value === null) ? null : Money.sum(vals.map((v) => Money.of(v.value!))).round().toFixed();
      return { ...vals[0]!, key, label, value, status: value === null ? "missing" : vals[0]!.status };
    };
    const one = tracks.length === 1 ? tracks[0]! : null;
    return {
      actual: sum("actualLoaded", "today.payroll_actual", "Réelle (mois en cours, chargée)"),
      planned: sum("plannedLoaded", "today.payroll_planned", "Prévue (mois entier, chargée)"),
      ratio: one ? rekey(one.ratioActual, "today.payroll_ratio", "Masse salariale / CA HT") : null,
      threshold: one ? rekey(one.threshold, "today.payroll_threshold", "Objectif") : null,
    };
  };

  const groups = async () => {
    if (none || !can("quotes.view")) return null;
    const l = schema.leads;
    const rows = await dbx.select({ name: l.contactName, guests: l.guests }).from(l)
      .where(and(eq(l.organizationId, org), inArray(l.establishmentId, ids), eq(l.eventDate, today), inArray(l.stage, [...OPEN_STAGES, "gagne"])));
    return { count: rows.length, guests: rows.reduce((a, r) => a + (r.guests ?? 0), 0), names: rows.map((r) => r.name).filter((x): x is string => !!x).slice(0, 3) };
  };

  const orders = async () => {
    if (none || !can("purchases.view")) return null;
    const o = schema.purchaseOrders;
    const rows = await dbx.select({ status: o.status }).from(o).where(and(eq(o.organizationId, org), inArray(o.establishmentId, ids), inArray(o.status, ["draft", "sent"])));
    return { drafts: rows.filter((r) => r.status === "draft").length, awaiting: rows.filter((r) => r.status === "sent").length };
  };

  const haccp = async () => {
    if (none || !can("haccp.view")) return null;
    const grids = await Promise.all(ids.map((id) => haccpDailyGrid(ctx, id, { days: 1, endDay: today, now }, dbx)));
    const c = grids.map((g) => taskCounters(g, today).today);
    return { done: c.reduce((a, x) => a + x.done, 0), expected: c.reduce((a, x) => a + x.expected, 0) };
  };

  const maintenance = async () => {
    if (none || !can("maintenance.view")) return null;
    const i = schema.maintenanceIssues;
    const rows = await dbx.select({ severity: i.severity }).from(i).where(and(eq(i.organizationId, org), inArray(i.establishmentId, ids), ne(i.status, "resolu")));
    return { blocking: rows.filter((r) => r.severity === "bloquant").length, open: rows.length };
  };

  const deposits = async () => {
    if (none || !can("quotes.view")) return null;
    const q = schema.quotes;
    const rows = await dbx.select({ amount: q.depositAmount }).from(q)
      .where(and(eq(q.organizationId, org), inArray(q.establishmentId, ids), eq(q.status, "accepte"), isNotNull(q.depositAmount), isNull(q.depositReceivedOn)));
    return { count: rows.length, amountTtc: rows.length ? Money.sum(rows.map((r) => Money.of(String(r.amount)))).toFixed() : null };
  };

  const weather = async () => {
    if (none) return null;
    const c = schema.contextObservations;
    const [row] = await dbx.select({ period: c.period, extra: c.extra }).from(c)
      .where(and(eq(c.source, "meteo_france"), eq(c.series, "paris"), lte(c.period, today), gte(c.period, closingDays(today).j1)))
      .orderBy(desc(c.period)).limit(1);
    if (!row) return null;
    const x = (row.extra ?? {}) as Record<string, string | null>;
    return { day: row.period, tMin: x.tMin ?? null, tMax: x.tMax ?? null, rainMm: x.rainMm ?? null };
  };

  const [s, p, g, o, h, mt, d, w] = await Promise.all([sales(), payroll(), groups(), orders(), haccp(), maintenance(), deposits(), weather()]);
  return { sales: s, payroll: p, groups: g, orders: o, haccp: h, maintenance: mt, deposits: d, weather: w };
}
