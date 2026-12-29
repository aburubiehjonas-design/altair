/**
 * Pré-bilan de l'exercice (FIN-PREBILAN-001, v0.142.0) : compte de résultat estimé de l'exercice (mois de clôture de la société,
 * à date pour l'exercice en cours), présenté selon les grandes rubriques du plan comptable (ventes, achats consommés, charges
 * externes, impôts et taxes, personnel, résultat d'exploitation, impôt sur les sociétés, résultat net), mois par mois,
 * avec l'année précédente, et la liste de ce qui reste à faire avec l'expert-comptable.
 * Ce n'est ni le bilan ni la liasse fiscale : Pennylane et l'expert-comptable font foi.
 */
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  EXPENSE_CATEGORIES,
  Money,
  addDays,
  addMonthsClamped,
  toDecimal,
  valuationLabel,
  type ExpenseCategory,
  type Figure,
  type Period,
} from "@/lib/finance";
import { purchasesGap } from "@/lib/finance/purchases-check";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { getProfitBreakdown } from "@/lib/services/finance/profit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { getValuationMethod } from "@/lib/services/purchasing/valuation";
import { lateSalesNotice, salesHolesNotice, silentRestaurantsNotice } from "@/lib/home/late-sales";
import { salesArrivals, salesStarts } from "@/lib/services/finance/forecast";
import { DomainError } from "@/lib/errors";

export class PreBilanError extends DomainError {}

/** Rubriques du compte de résultat (numéros de comptes indicatifs du plan comptable général). */
export const PREBILAN_SECTIONS: {
  key: string;
  label: string;
  accounts: string;
  categories: readonly ExpenseCategory[];
}[] = [
  {
    key: "external",
    label: "Charges externes (loyer, énergie, assurances, honoraires, entretien, télécoms, publicité, banque…)",
    accounts: "61-62",
    categories: [
      "rent",
      "energy",
      "insurance",
      "telecom_software",
      "cleaning_maintenance",
      "fees",
      "bank_fees",
      "platform_commissions",
      "franchise_royalties",
      "marketing",
      "other",
    ],
  },
  { key: "taxes", label: "Impôts et taxes d'exploitation", accounts: "63", categories: ["taxes"] },
];

export type PreBilanLine = {
  key: string;
  label: string;
  accounts: string;
  current: string | null;
  previous: string | null;
  detail?: { label: string; current: string | null; previous: string | null }[];
};

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;

/** Année de clôture de l'exercice en cours : exercice clos en juin, le 1er juillet 2026 appartient à l'exercice 2027. */
export const currentFiscalYear = (today: string, endMonth: number) =>
  Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) > endMonth ? 1 : 0);

/** Exercice clos l'année `year` à la fin du mois `endMonth`, arrêté à aujourd'hui s'il est en cours. */
export function fiscalPeriod(year: number, endMonth: number, today: string): Period & { end: string } {
  const from = endMonth === 12 ? `${year}-01-01` : `${year - 1}-${pad(endMonth + 1)}-01`;
  const end = lastDay(year, endMonth);
  return { from, to: today >= from && today < end ? today : end, end };
}

/**
 * Mois de clôture des sociétés affichées (Calendrier administratif). Mois inconnu : décembre, signalé. Sociétés aux
 * clôtures différentes : aucun exercice commun, l'année civile est gardée et signalée (C19-018).
 */
export async function fiscalYearEnd(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  const rows = establishmentIds.length
    ? await dbx
        .select({ calendar: schema.companies.calendarSettings })
        .from(schema.establishments)
        .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
        .where(
          and(
            eq(schema.establishments.organizationId, ctx.organizationId),
            inArray(schema.establishments.id, establishmentIds),
          ),
        )
    : [];
  const months = new Set(rows.map((r) => r.calendar?.fiscalYearEndMonth ?? 12));
  const known = rows.length > 0 && rows.every((r) => r.calendar?.fiscalYearEndMonth);
  return { month: months.size === 1 ? [...months][0]! : 12, known, mixed: months.size > 1 };
}

export async function getPreBilan(
  ctx: AccessContext,
  establishmentIds: string[],
  year: number,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const fiscalEnd = await fiscalYearEnd(ctx, establishmentIds, dbx);
  if (!Number.isInteger(year) || year < 2000 || year > currentFiscalYear(today, fiscalEnd.month))
    throw new PreBilanError("Année invalide.");
  const { end, ...period } = fiscalPeriod(year, fiscalEnd.month, today);
  const prevPeriod: Period = {
    from: addMonthsClamped(period.from, -12),
    // Exercice complet : jusqu'au dernier jour du mois, même un 29 février.
    to: period.to === end ? lastDay(year - 1, fiscalEnd.month) : addMonthsClamped(period.to, -12),
  };
  const [cur, prev, months, method, arrivals, starts] = await Promise.all([
    getOperatingResult(ctx, establishmentIds, period, dbx),
    getOperatingResult(ctx, establishmentIds, prevPeriod, dbx),
    getProfitBreakdown(ctx, establishmentIds, period, { granularity: "month", compare: "same_date" }, dbx),
    getValuationMethod(ctx, dbx),
    salesArrivals(ctx, establishmentIds, period, today, dbx),
    salesStarts(ctx, establishmentIds, prevPeriod, dbx),
  ]);
  const catOf = (r: typeof cur, c: ExpenseCategory) =>
    r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
  const sumCats = (r: typeof cur, cats: readonly ExpenseCategory[]) => {
    const vals = cats.map((c) => catOf(r, c)).filter((v): v is string => v !== null);
    return vals.length ? vals.reduce((a, v) => a.plus(toDecimal(v)), new D(0)).toFixed(2) : null;
  };
  const total = months.total.line,
    totalPrev = months.total.compare?.line ?? null;
  const v = (f: Figure | undefined | null) => f?.value ?? null;
  const label = (c: ExpenseCategory) => EXPENSE_CATEGORIES.find((x) => x.code === c)!.label;

  const lines: PreBilanLine[] = [
    {
      key: "revenue",
      label: "Chiffre d'affaires HT (ventes de la caisse)",
      accounts: "70",
      current: v(total.revenueHt),
      previous: v(totalPrev?.revenueHt),
    },
    {
      key: "cogs",
      label: "Achats consommés de marchandises (nourriture et boissons, variation de stock comprise)",
      accounts: "60-603",
      current: v(total.costOfGoods),
      previous: v(totalPrev?.costOfGoods),
    },
    ...PREBILAN_SECTIONS.map((s) => ({
      key: s.key,
      label: s.label,
      accounts: s.accounts,
      current: sumCats(cur, s.categories),
      previous: sumCats(prev, s.categories),
      detail:
        s.categories.length > 1
          ? s.categories
              .map((c) => ({ label: label(c), current: catOf(cur, c), previous: catOf(prev, c) }))
              .filter((d) => d.current !== null || d.previous !== null)
          : undefined,
    })),
    {
      key: "payroll",
      label: "Charges de personnel (salaires et cotisations)",
      accounts: "64",
      current: v(total.payroll),
      previous: v(totalPrev?.payroll),
    },
    {
      key: "operating",
      label: "Résultat d'exploitation estimé",
      accounts: "",
      current: v(total.profitBeforeTax),
      previous: v(totalPrev?.profitBeforeTax),
    },
    {
      key: "tax",
      label: "Impôt sur les sociétés estimé",
      accounts: "695",
      current: v(total.tax),
      previous: v(totalPrev?.tax),
    },
    // FIN-009 : pas le compte 12 : ni intérêts d'emprunt, ni charges et produits exceptionnels (dotations estimées incluses).
    {
      key: "net",
      label: "Résultat estimé après impôt (hors intérêts d'emprunt et exceptionnel)",
      accounts: "",
      current: v(total.profitAfterTax),
      previous: v(totalPrev?.profitAfterTax),
    },
  ];

  // Contrôles avant d'aller voir l'expert-comptable.
  const E = schema.establishments;
  const names = establishmentIds.length
    ? await dbx
        .select({ id: E.id, name: E.name })
        .from(E)
        .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, establishmentIds)))
    : [];
  const inv = schema.inventories;
  const closing = establishmentIds.length
    ? await dbx
        .select({ establishmentId: inv.establishmentId, countDate: inv.countDate })
        .from(inv)
        .where(
          and(
            eq(inv.organizationId, ctx.organizationId),
            inArray(inv.establishmentId, establishmentIds),
            eq(inv.status, "validated"),
            gte(inv.countDate, addDays(end, -7)),
            lte(inv.countDate, addDays(end, 7)),
          ),
        )
    : [];
  // Par établissement : deux inventaires du même restaurant ne remplacent pas celui qui manque dans l'autre.
  const allCounted = new Set(closing.map((c) => c.establishmentId)).size >= establishmentIds.length;
  const monthsWithoutSales = months.rows
    .filter((r) => r.line.revenueHt.value === null || Money.of(r.line.revenueHt.value).isZero())
    .map((r) => r.label);
  // Un mois sans ses factures d'achat gonfle le résultat de l'exercice : même repère que Mon argent et Budget, avec la part des
  // achats de tout l'exercice comme habitude (C19-108).
  const goods = (l: typeof total) => ({
    purchasesHt: l.costOfGoods.value?.replace(/^-/, "") ?? null,
    revenueHt: l.revenueHt.value,
  });
  const monthsShortOfPurchases = months.rows
    .filter((r) => {
      const m = goods(r.line);
      return purchasesGap({ ...m, purchasesHt: m.purchasesHt ?? "0" }, goods(total)) !== null;
    })
    .map((r) => r.label);
  // Un mois entamé puis vide avait « des ventes » : la fin manquante passait pour une bonne nouvelle (C19-138).
  const sites = new Map(names.map((n) => [n.id, n.name]));
  const holes = cur.revenueFromBooks === "all" ? null : salesHolesNotice(arrivals.holes, sites);
  const salesGaps =
    cur.revenueFromBooks === "all"
      ? []
      : [
          lateSalesNotice(arrivals.late, sites),
          holes && `Aucune vente ${holes}`,
          silentRestaurantsNotice(arrivals.silent, sites),
        ].filter((x) => !!x);
  const finished = period.to === end;
  const checks: { ok: boolean | null; text: string }[] = [
    {
      ok: monthsWithoutSales.length === 0,
      text: monthsWithoutSales.length
        ? `Mois sans vente importée : ${monthsWithoutSales.join(", ")}.`
        : "Ventes présentes chaque mois.",
    },
    ...(salesGaps.length
      ? [
          {
            ok: false,
            text: `Ventes à vérifier. ${salesGaps.join(" ")} Restaurant fermé ces jours-là : rien ne manque.`,
          },
        ]
      : []),
    ...(monthsShortOfPurchases.length
      ? [
          {
            ok: false,
            text: `Achats bien plus bas que d'habitude, factures sans doute pas toutes arrivées : ${monthsShortOfPurchases.join(", ")}. Le résultat réel sera plus bas.`,
          },
        ]
      : []),
    {
      ok: cur.missingCategories.length === 0,
      text: cur.missingCategories.length
        ? `Postes sans aucune charge sur l'année : ${cur.missingCategories.map(label).join(", ")} (Donnée manquante, à relier via Pennylane ou à saisir).`
        : "Tous les postes essentiels ont des charges.",
    },
    {
      ok: finished ? allCounted : null,
      text:
        allCounted && establishmentIds.length
          ? "Inventaire de fin d'exercice validé."
          : `Inventaire de clôture à faire et à valider autour du ${end.split("-").reverse().join("/")} (stock final du bilan).`,
    },
    // FIN-018 : le pré-bilan dit sur quelle méthode repose le stock final, et signale le dernier prix d'achat.
    method === "dernier_prix"
      ? {
          ok: false,
          text: "Stock valorisé au dernier prix d'achat : pour les comptes annuels, les marchandises interchangeables s'évaluent en principe au coût moyen pondéré (CUMP) ou au premier entré, premier sorti. Les achats consommés peuvent donc différer de la comptabilité : choisissez la méthode avec l'expert-comptable (Stocks › Inventaires, « Méthode de valorisation du stock »).",
        }
      : {
          ok: true,
          text: `Stock valorisé au ${valuationLabel(method).toLowerCase()} (méthode à confirmer avec l'expert-comptable).`,
        },
    {
      ok: null,
      text: "Intérêts d'emprunt, charges et produits exceptionnels : absents d'ALTAIR, ils sont dans la comptabilité (Pennylane). Le résultat comptable (compte 12) est celui de l'expert-comptable.",
    },
    {
      ok: months.taxes.every((t) => !t.current.settings.isDefault || t.current.notSubject),
      text: months.taxes.some((t) => t.current.settings.isDefault)
        ? "Paramètres de l'impôt sur les sociétés par défaut : à confirmer avec l'expert-comptable."
        : "Paramètres de l'impôt confirmés.",
    },
  ];
  return {
    year,
    period,
    prevPeriod,
    fiscalEnd,
    lines,
    months,
    checks,
    finished,
    warnings: cur.chargesHt.warnings,
    /** Restaurants ouverts en cours d'exercice précédent (C19-297) ; ventes reprises au comptable : exercice complet. */
    prevStarts: prev.revenueFromBooks ? [] : starts,
  };
}

export type PreBilan = Awaited<ReturnType<typeof getPreBilan>>;
