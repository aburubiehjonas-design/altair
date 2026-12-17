/**
 * Tableau de bord groupe (v0.119) : tous les établissements et toutes les sociétés du compte côte à côte.
 * Chaque valeur vient du moteur de son module, jamais recalculée ici :
 *  - ventes, marges, food cost, masse salariale / CA : résultat estimé (`getOperatingResult`), par établissement, par société
 *    (sous-total recalculé par le même moteur sur les établissements de la société) et pour l'ensemble ;
 *  - avis : comparatif du module Réputation (`reputationComparison`) ;
 *  - conformité : score de préparation du module Conformité (`complianceOverview`) ;
 *  - alertes : centre d'alertes (`listAlerts`).
 * Droits : « dashboard.view » pour la page, puis chaque bloc selon le droit de son module (finance, avis, conformité).
 * Lecture seule : aucune écriture, donc aucun journal d'audit.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { Figure, OperatingResult, Period } from "@/lib/finance";
import {
  FINANCE_KPIS,
  budgetAttainmentFigure,
  buildWeeklySummary,
  groupSmsText,
  lowestReadiness,
  sumBalances,
  rankFlags,
  type CompareMode,
  type FinanceKpi,
  type Rank,
  type SummaryEstablishment,
} from "@/lib/group/consolidation";
import { lastWeek, monthOf, previousPeriod, sameLastYear } from "@/lib/reports/period";
import { countFigure } from "@/lib/reports/closing";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { reputationComparison } from "@/lib/services/marketing/reputation";
import { complianceOverview } from "@/lib/services/compliance/compliance";
import { listAlerts, type AlertItem } from "@/lib/services/core/alerts";
import { listEstablishments } from "@/lib/services/account/structure";
import { treasury } from "@/lib/services/finance/bank";
import { budgetVsActual } from "@/lib/services/finance/budget";

type FinanceBlock = Record<FinanceKpi, { current: Figure; previous: Figure }>;
export interface GroupLine {
  /** Établissement (id) ou société (`company:<id>`) ou ensemble (`total`). */
  key: string;
  establishmentId: string | null;
  name: string;
  finance: FinanceBlock | null;
  reviews: { average: Figure; count: Figure; responseRate: Figure } | null;
  readiness: Figure | null;
  /** Solde bancaire (module Banque), à aujourd'hui. */
  treasury: Figure | null;
  /** Objectif de CA du mois en cours atteint (module Budget). */
  budget: Figure | null;
  alerts: { danger: Figure; warning: Figure; top: AlertItem[] } | null;
}
export interface GroupCompany {
  id: string;
  name: string;
  establishments: (GroupLine & { city: string | null })[];
  subtotal: GroupLine | null;
}

const pickFinance = (cur: OperatingResult, prev: OperatingResult): FinanceBlock =>
  Object.fromEntries(FINANCE_KPIS.map((k) => [k.key, { current: cur[k.key], previous: prev[k.key] }])) as FinanceBlock;

export const comparePeriod = (period: Period, mode: CompareMode): Period =>
  mode === "n1" ? sameLastYear(period) : previousPeriod(period);

export async function groupDashboard(
  ctx: AccessContext,
  period: Period,
  mode: CompareMode,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "dashboard.view");
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const previous = comparePeriod(period, mode);
  // Établissements visibles : filtrés par organisation ET par périmètre de l'utilisateur.
  const ests = (await listEstablishments(ctx, dbx)).map((r) => ({
    id: r.e.id,
    name: r.e.name,
    city: r.e.city,
    companyId: r.e.companyId,
    companyName: r.companyName,
  }));
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const isDemo = !!org?.isDemo;
  const companies = [...new Map(ests.map((e) => [e.companyId, { id: e.companyId, name: e.companyName }])).values()]
    .map((c) => ({ ...c, ids: ests.filter((e) => e.companyId === c.id).map((e) => e.id) }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const allIds = ests.map((e) => e.id);
  const multiCompany = companies.filter((c) => c.ids.length > 1);

  // Ventes et marges : un appel du moteur par périmètre (établissement, société de plusieurs établissements, ensemble).
  const finance = new Map<string, FinanceBlock>();
  if (can("finance.view") && allIds.length) {
    const scopes: [string, string[]][] = [
      ...allIds.map((id) => [id, [id]] as [string, string[]]),
      ...multiCompany.map((c) => [`company:${c.id}`, c.ids] as [string, string[]]),
    ];
    if (allIds.length > 1) scopes.push(["total", allIds]);
    const results = await Promise.all(
      scopes.map(async ([key, ids]) => {
        const [cur, prev] = await Promise.all([
          getOperatingResult(ctx, ids, period, dbx),
          getOperatingResult(ctx, ids, previous, dbx),
        ]);
        return [key, pickFinance(cur, prev)] as const;
      }),
    );
    for (const [k, v] of results) finance.set(k, v);
  }

  // Avis de la période (même moteur que la page Réputation › Analyse).
  const reviews = new Map<string, GroupLine["reviews"]>();
  if (can("reviews.view") && allIds.length) {
    const c = await reputationComparison(
      ctx,
      {
        selection: "all",
        from: period.from,
        to: period.to,
        groups: multiCompany.map((x) => ({ key: `company:${x.id}`, name: x.name, establishmentIds: x.ids })),
      },
      today,
      dbx,
    );
    const pick = (l: (typeof c.rows)[number]) => ({ average: l.average, count: l.count, responseRate: l.responseRate });
    for (const r of c.rows) reviews.set(r.establishmentId!, pick(r));
    for (const g of c.groups) reviews.set(g.key, pick(g));
    if (c.total) reviews.set("total", pick(c.total));
  }

  // Score de préparation administrative (module Conformité) ; sous-total = le plus bas, jamais une moyenne.
  const readiness = new Map<string, Figure>();
  if (can("compliance.view") && allIds.length) {
    for (const o of await complianceOverview(ctx, allIds, today, dbx))
      readiness.set(o.establishment.id, o.readinessFigure);
    for (const c of multiCompany)
      readiness.set(
        `company:${c.id}`,
        lowestReadiness(c.ids.map((id) => readiness.get(id)!).filter(Boolean), today, isDemo),
      );
    if (allIds.length > 1)
      readiness.set("total", lowestReadiness(allIds.map((id) => readiness.get(id)!).filter(Boolean), today, isDemo));
  }

  // Trésorerie à aujourd'hui (module Banque) : solde de chaque établissement ; un total additionne les soldes connus.
  const bank = new Map<string, Figure>();
  if (can("bank.view") && allIds.length) {
    // Sans compte bancaire : « Donnée manquante », jamais 0.
    const missing = (): Figure => ({ ...sumBalances([], today, isDemo), key: "bank.balance", label: "Solde bancaire" });
    for (const id of allIds) {
      const t = await treasury(ctx, id, today, 30, { includeSales: false }, dbx);
      bank.set(id, t.hasData ? t.figures.balance : missing());
    }
    for (const c of multiCompany)
      bank.set(
        `company:${c.id}`,
        sumBalances(
          c.ids.map((id) => bank.get(id)!),
          today,
          isDemo,
        ),
      );
    if (allIds.length > 1)
      bank.set(
        "total",
        sumBalances(
          allIds.map((id) => bank.get(id)!),
          today,
          isDemo,
        ),
      );
  }

  // Objectif de CA du mois en cours (module Budget), par le même moteur sur chaque périmètre.
  const budget = new Map<string, Figure>();
  if (can("finance.view") && allIds.length) {
    const month = monthOf(today);
    const scopes: [string, string[]][] = [
      ...allIds.map((id) => [id, [id]] as [string, string[]]),
      ...multiCompany.map((c) => [`company:${c.id}`, c.ids] as [string, string[]]),
    ];
    if (allIds.length > 1) scopes.push(["total", allIds]);
    for (const [key, ids] of scopes) {
      const b = await budgetVsActual(ctx, ids, today.slice(0, 7), today, dbx);
      const rev = b.lines.find((l) => l.key === "revenueHt")!;
      budget.set(
        key,
        budgetAttainmentFigure(rev.attainment, rev.actual, b.budgeted, b.establishments, month, today, isDemo),
      );
    }
  }

  // Alertes du jour, établissement par établissement (le centre d'alertes applique lui-même les droits de chaque module).
  const alertItems = new Map<string, AlertItem[]>();
  for (const id of allIds) alertItems.set(id, await listAlerts(ctx, [id], today, dbx));
  const alertBlock = (items: AlertItem[]): GroupLine["alerts"] => {
    const o = {
      period: { from: today, to: today },
      sources: ["Centre d'alertes ALTAIR (HACCP, stocks, achats, équipe, documents, avis…)"],
      formula: "",
      isDemo,
      reliability: "medium" as const,
    };
    const danger = items.filter((a) => a.severity === "danger");
    return {
      danger: countFigure("group.alerts.danger", "Alertes urgentes", danger.length, {
        ...o,
        formula: "nombre d'alertes « urgentes » du jour",
      }),
      warning: countFigure("group.alerts.warning", "Alertes à surveiller", items.length - danger.length, {
        ...o,
        formula: "nombre d'alertes « à surveiller » du jour",
      }),
      top: [...danger, ...items.filter((a) => a.severity !== "danger")].slice(0, 3),
    };
  };
  const line = (key: string, establishmentId: string | null, name: string, alertIds: string[]): GroupLine => ({
    key,
    establishmentId,
    name,
    finance: finance.get(key) ?? null,
    reviews: reviews.get(key) ?? null,
    readiness: readiness.get(key) ?? null,
    treasury: bank.get(key) ?? null,
    budget: budget.get(key) ?? null,
    alerts: alertBlock(alertIds.flatMap((id) => alertItems.get(id) ?? [])),
  });

  const out: GroupCompany[] = companies.map((c) => ({
    id: c.id,
    name: c.name,
    establishments: ests
      .filter((e) => e.companyId === c.id)
      .map((e) => ({ ...line(e.id, e.id, e.name, [e.id]), city: e.city })),
    subtotal: c.ids.length > 1 ? line(`company:${c.id}`, null, `Total ${c.name}`, c.ids) : null,
  }));
  const total = allIds.length > 1 ? line("total", null, "Ensemble du groupe", allIds) : null;

  // Meilleur et moins bon établissement par indicateur (seulement s'il y en a au moins deux avec une valeur).
  const flat = out.flatMap((c) => c.establishments);
  const ranks: Record<string, Map<string, Rank>> = {};
  for (const k of FINANCE_KPIS)
    ranks[k.key] = rankFlags(
      flat.map((l) => ({ id: l.key, figure: l.finance?.[k.key].current })),
      k.lowerIsBetter,
    );
  ranks.reviews = rankFlags(
    flat.map((l) => ({ id: l.key, figure: l.reviews?.average })),
    false,
  );
  ranks.budget = rankFlags(
    flat.map((l) => ({ id: l.key, figure: l.budget })),
    false,
  );
  ranks.readiness = rankFlags(
    flat.map((l) => ({ id: l.key, figure: l.readiness })),
    false,
  );

  return {
    period,
    previous,
    mode,
    companies: out,
    total,
    ranks,
    establishmentCount: allIds.length,
    isDemo,
    access: {
      finance: can("finance.view"),
      reviews: can("reviews.view"),
      compliance: can("compliance.view"),
      bank: can("bank.view"),
    },
  };
}

const toSummary = (l: GroupLine, companyName: string): SummaryEstablishment => ({
  name: l.name,
  companyName,
  finance: l.finance,
  reviewAverage: l.reviews?.average ?? null,
  reviewCount: l.reviews?.count ?? null,
  readiness: l.readiness,
  treasury: l.treasury,
  budget: l.budget,
  alerts: l.alerts
    ? {
        danger: Number(l.alerts.danger.value ?? 0),
        warning: Number(l.alerts.warning.value ?? 0),
        top: l.alerts.top.map((a) => a.title),
      }
    : null,
});

/**
 * Résumé du groupe pour une période, comparée à la période précédente. Les chiffres sont ceux du tableau de bord groupe,
 * donc des mêmes moteurs. Envoyé par e-mail par les envois programmés de Rapports (type « groupe », jour et heure choisis).
 */
export async function groupSummary(
  ctx: AccessContext,
  organizationName: string,
  period: Period,
  today: string,
  appUrl: string,
  dbx: DB = defaultDb,
) {
  const g = await groupDashboard(ctx, period, "precedente", today, dbx);
  const establishments = g.companies.flatMap((c) => c.establishments.map((e) => toSummary(e, c.name)));
  const total = g.total ? toSummary(g.total, "") : establishments.length === 1 ? establishments[0]! : null;
  return {
    dashboard: g,
    sms: groupSmsText(organizationName, g.period, total),
    summary: buildWeeklySummary({
      organizationName,
      period: g.period,
      previous: g.previous,
      total: g.total ? toSummary(g.total, "") : null,
      establishments,
      appUrl,
    }),
  };
}

/** Résumé de la semaine écoulée (lundi → dimanche), comparée à la précédente : aperçu affiché dans /groupe/resume. */
export const weeklyGroupSummary = (
  ctx: AccessContext,
  organizationName: string,
  today: string,
  appUrl: string,
  dbx: DB = defaultDb,
) => groupSummary(ctx, organizationName, lastWeek(today), today, appUrl, dbx);

/** Rôles proposés comme destinataires du résumé du groupe (personnes qui pilotent les chiffres). */
export const SUMMARY_RECIPIENT_ROLES = ["owner", "admin", "director", "manager", "accountant"] as const;

/**
 * Membres actifs de l'organisation à cocher comme destinataires du résumé (sans retaper les adresses). Réservé à qui peut
 * programmer le résumé ; filtré par organisation ; comptes désactivés exclus.
 */
export async function summaryRecipientCandidates(ctx: AccessContext, dbx: DB = defaultDb) {
  const { canScheduleGroupSummary } = await import("@/lib/services/steering/reports");
  if (!canScheduleGroupSummary(ctx)) return [];
  const m = schema.memberships,
    u = schema.users;
  return dbx
    .select({ name: u.displayName, email: u.email, role: m.role })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(
      and(
        eq(m.organizationId, ctx.organizationId),
        isNull(u.disabledAt),
        inArray(m.role, [...SUMMARY_RECIPIENT_ROLES]),
      ),
    )
    .orderBy(asc(u.displayName));
}
