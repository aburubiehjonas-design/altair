/**
 * Vue Bénéfice (v0.138, docs/regles/FINANCIAL_RULES.md §7 sexies, FIN-PROFIT-001 à 004) : bénéfice avant et après impôt estimé par
 * heure, jour, semaine ou mois, avec comparaison au choix (même jour l'an dernier, même date, période précédente).
 * Tout est calculé à partir des données déjà reliées (ventes de caisse importées, achats et inventaires, planning,
 * pointages et contrats, charges) : aucune saisie dans cette vue, sauf les paramètres de l'impôt (repli à valider par
 * l'expert-comptable). Ce n'est ni le résultat comptable (Pennylane) ni l'impôt déclaré.
 */
import { CalculsGardes } from "@/lib/cache/memes-entrees";
import { setImmediate as auTourSuivant } from "node:timers/promises";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq, inArray, lt, max } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, canSeePayByPerson, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  DEFAULT_CORPORATE_TAX,
  Money,
  notSubjectTaxRate,
  comparisonPeriod,
  computeHourlyProfit,
  daysInPeriod,
  effectiveTaxRate,
  fiscalYearToDate,
  missingTaxRate,
  profitBuckets,
  profitLineFromResult,
  dishProfits,
  staffMinutesByHour,
  sumProfitLines,
  alignOnWhole,
  type DishInput,
  type CorporateTaxSettings,
  type EffectiveTaxRate,
  type HourlyProfit,
  type Period,
  type ProfitBucket,
  type ProfitCompareMode,
  type ProfitGranularity,
  type ProfitLine,
  type ProfitRow,
} from "@/lib/finance";
import { addDays, addMonthsClamped } from "@/lib/finance/recurrence";
import { listSales } from "@/lib/services/finance/sales";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { loadOperatingInputs, type OperatingInputs } from "@/lib/services/steering/reporting-entrees";
import {
  booksSales,
  operatingResultFromInputs,
  operatingResultKept,
  readyInputs,
} from "@/lib/services/steering/reporting-resultat";
import { coversCompany, requireEstablishment, requireWholeCompany } from "@/lib/services/core/scope";
import { souffleur } from "@/lib/web/souffleur";
import { TtlCache } from "@/lib/cache/ttl";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { garder } from "@/lib/web/saisie-fusion";
import { DomainError, seulementRefus } from "@/lib/errors";

export class ProfitError extends DomainError {}

/** Nombre maximal de tranches affichées (au-delà : choisir une maille plus large). */
export const MAX_PROFIT_BUCKETS = 120;

/* ───────────── Paramètres de l'impôt (par société) ───────────── */

export async function corporateTaxSettings(
  ctx: AccessContext,
  companyIds: string[],
  dbx: DB = defaultDb,
): Promise<Map<string, CorporateTaxSettings>> {
  assertPermission(ctx, "finance.view");
  const out = new Map<string, CorporateTaxSettings>();
  if (!companyIds.length) return out;
  const rows = await dbx
    .select({ id: schema.companies.id, tax: schema.companies.taxSettings })
    .from(schema.companies)
    .where(and(eq(schema.companies.organizationId, ctx.organizationId), inArray(schema.companies.id, companyIds)));
  for (const r of rows) {
    out.set(
      r.id,
      r.tax
        ? {
            reducedRateEligible: r.tax.reducedRateEligible,
            reducedRatePct: r.tax.reducedRatePct,
            reducedThreshold: r.tax.reducedThreshold,
            normalRatePct: r.tax.normalRatePct,
            sourceNote: r.tax.sourceNote,
            isDefault: false,
          }
        : DEFAULT_CORPORATE_TAX,
    );
  }
  return out;
}

const decimal = (label: string, max: string) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v, "€%"))
    .refine(
      (v) => /^\d{1,9}(\.\d{1,2})?$/.test(v) && new D(v).lte(max),
      `${label} : nombre positif (au plus ${Number(max).toLocaleString("fr-FR")})`,
    );

export const corporateTaxSchema = z.object({
  companyId: z.string().uuid("Société obligatoire"),
  reducedRateEligible: z.boolean(),
  reducedRatePct: decimal("Taux réduit", "100"),
  reducedThreshold: decimal("Plafond du taux réduit", "100000000"),
  normalRatePct: decimal("Taux normal", "100"),
  sourceNote: z
    .string()
    .trim()
    .max(300, "Note : 300 caractères au plus")
    .optional()
    .nullable()
    .transform((v) => v || null),
});

/**
 * Enregistre les paramètres de l'impôt d'une société (droit « budget.manage », comme le coefficient de charges
 * patronales). Audit `company.tax_settings.save`. Les taux restent à valider par l'expert-comptable.
 */
export async function saveCorporateTaxSettings(
  ctx: AccessContext,
  input: z.input<typeof corporateTaxSchema>,
  dbx: DB = defaultDb,
  /** Champs non touchés à l'écran : ils gardent la valeur enregistrée entre-temps par quelqu'un d'autre (C07-057). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "budget.manage");
  const data = corporateTaxSchema.parse(input);
  const c = schema.companies;
  const [before] = await dbx
    .select({ id: c.id, tax: c.taxSettings })
    .from(c)
    .where(and(eq(c.id, data.companyId), eq(c.organizationId, ctx.organizationId)));
  if (!before) throw new ProfitError("Société introuvable.", { code: "introuvable" });
  // Périmètre : il faut au moins un établissement de la société dans son périmètre.
  const ests = await dbx
    .select({ id: schema.establishments.id })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.organizationId, ctx.organizationId),
        eq(schema.establishments.companyId, data.companyId),
      ),
    );
  let allowed = false;
  for (const e of ests) {
    try {
      await requireEstablishment(ctx, e.id, dbx);
      allowed = true;
      break;
    } catch (e) {
      seulementRefus(e); // hors périmètre
    }
  }
  if (!allowed) throw new ProfitError("Société hors de votre périmètre.");
  await requireWholeCompany(ctx, data.companyId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ tax: c.taxSettings })
      .from(c)
      .where(and(eq(c.id, data.companyId), eq(c.organizationId, ctx.organizationId)))
      .for("no key update");
    const { companyId: _c, ...saisie } = data;
    const tax = { ...garder(saisie, row?.tax, untouched), updatedAt: new Date().toISOString() };
    await tx
      .update(c)
      .set({ taxSettings: tax })
      .where(and(eq(c.id, data.companyId), eq(c.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "company.tax_settings.save",
      entityType: "companies",
      entityId: data.companyId,
      before: before.tax ?? null,
      after: tax,
    });
    return tax;
  });
}

/** Revient aux valeurs par défaut (audit `company.tax_settings.reset`). */
export async function resetCorporateTaxSettings(ctx: AccessContext, companyId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "budget.manage");
  if (!z.string().uuid().safeParse(companyId).success)
    throw new ProfitError("Société introuvable.", { code: "introuvable" });
  const c = schema.companies;
  const [before] = await dbx
    .select({ id: c.id, tax: c.taxSettings })
    .from(c)
    .where(and(eq(c.id, companyId), eq(c.organizationId, ctx.organizationId)));
  if (!before) throw new ProfitError("Société introuvable.", { code: "introuvable" });
  const ests = await dbx
    .select({ id: schema.establishments.id })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.organizationId, ctx.organizationId), eq(schema.establishments.companyId, companyId)),
    );
  let allowed = false;
  for (const e of ests) {
    try {
      await requireEstablishment(ctx, e.id, dbx);
      allowed = true;
      break;
    } catch (e) {
      seulementRefus(e); // hors périmètre
    }
  }
  if (!allowed) throw new ProfitError("Société hors de votre périmètre.");
  await requireWholeCompany(ctx, companyId, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(c)
      .set({ taxSettings: null })
      .where(and(eq(c.id, companyId), eq(c.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "company.tax_settings.reset",
      entityType: "companies",
      entityId: companyId,
      before: before.tax ?? null,
      after: null,
    });
  });
}

/* ───────────── Vue Bénéfice ───────────── */

export interface CompanyTax {
  companyId: string;
  companyName: string;
  establishmentIds: string[];
  /** Droit de changer les paramètres : la personne voit tous les établissements de la société (C13-022). */
  canEdit: boolean;
  current: EffectiveTaxRate;
  previous: EffectiveTaxRate | null;
}

export interface HourlyView {
  date: string;
  current: HourlyProfit;
  compareDate: string | null;
  previous: HourlyProfit | null;
}

export interface ProfitBreakdown {
  period: Period;
  granularity: ProfitGranularity;
  compare: ProfitCompareMode;
  comparePeriod: Period | null;
  rows: ProfitRow[];
  total: ProfitRow;
  taxes: CompanyTax[];
  hourly: HourlyView | null;
  /** Tout le chiffre d'affaires vient du comptable : aucune vente de caisse n'est attendue (C19-138). */
  revenueFromBooks: boolean;
}

/** Jours après lesquels le taux d'un exercice arrêté peut être gardé. */
const TAUX_FIGE_APRES = 62;
/** Taux d'impôt des exercices déjà passés (comparaison N-1), 10 minutes (v0.572). */
const PAST_TAX_RATES = new TtlCache<EffectiveTaxRate[]>(10 * 60 * 1000, 300);

interface Group {
  companyId: string;
  companyName: string;
  establishmentIds: string[];
  settings: CorporateTaxSettings;
  fiscalYearEndMonth: number | null;
  corporateTax: boolean | null;
}

async function companyGroups(ctx: AccessContext, establishmentIds: string[], dbx: DB): Promise<Group[]> {
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      id: schema.establishments.id,
      companyId: schema.establishments.companyId,
      companyName: schema.companies.legalName,
      calendar: schema.companies.calendarSettings,
    })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(
      and(
        eq(schema.establishments.organizationId, ctx.organizationId),
        inArray(schema.establishments.id, establishmentIds),
      ),
    );
  const settings = await corporateTaxSettings(ctx, [...new Set(rows.map((r) => r.companyId))], dbx);
  const groups = new Map<string, Group>();
  // Ordre demandé, pas celui de la base : une seule société donne alors la même liste que l'appelant (calcul partagé).
  rows.sort((a, b) => establishmentIds.indexOf(a.id) - establishmentIds.indexOf(b.id));
  for (const r of rows) {
    const g = groups.get(r.companyId) ?? {
      companyId: r.companyId,
      companyName: r.companyName,
      establishmentIds: [],
      settings: settings.get(r.companyId) ?? DEFAULT_CORPORATE_TAX,
      fiscalYearEndMonth: r.calendar?.fiscalYearEndMonth ?? null,
      corporateTax: r.calendar?.corporateTax ?? null,
    };
    g.establishmentIds.push(r.id);
    groups.set(r.companyId, g);
  }
  return [...groups.values()].sort((a, b) => a.companyName.localeCompare(b.companyName, "fr"));
}

/** Jours entre deux dates AAAA-MM-JJ (b − a). */
const dayDiff = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const envelope = (ps: Period[]): Period => ({
  from: ps.map((p) => p.from).sort()[0]!,
  to: ps
    .map((p) => p.to)
    .sort()
    .pop()!,
});

/**
 * Lignes et résultats d'exercice déjà calculés sur les mêmes données (C10-098) : une ligne tient en quelques chiffres, contrairement au
 * résultat complet de chaque tranche. Deux ans de jours au plus par lecture.
 */
const LINES = new CalculsGardes<ProfitLine>(800);
const AMOUNTS = new CalculsGardes<string | null>(50);

/**
 * Bénéfice avant et après impôt estimé par tranche. Droits « finance.view » et « sales.view » (comme le résultat estimé),
 * chaque établissement vérifié. Les données sont lues une fois pour la fenêtre (et une fois pour la fenêtre de
 * comparaison), puis chaque tranche est calculée par le moteur pur du résultat estimé.
 */
export async function getProfitBreakdown(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { granularity: ProfitGranularity; compare: ProfitCompareMode; hourDate?: string | null },
  dbx: DB = defaultDb,
): Promise<ProfitBreakdown> {
  assertPermission(ctx, "finance.view");
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const { granularity, compare } = opts;
  const hourDate =
    granularity === "hour"
      ? opts.hourDate && opts.hourDate >= period.from && opts.hourDate <= period.to
        ? opts.hourDate
        : period.to
      : null;
  const buckets: ProfitBucket[] =
    granularity === "hour"
      ? profitBuckets({ from: hourDate!, to: hourDate! }, "day")
      : profitBuckets(period, granularity);
  if (buckets.length > MAX_PROFIT_BUCKETS)
    throw new ProfitError(
      `Trop de tranches (${buckets.length}) : choisissez une maille plus large ou une période plus courte (${MAX_PROFIT_BUCKETS} au plus).`,
    );
  const viewPeriod = granularity === "hour" ? buckets[0]!.period : period;
  const comparePeriod = comparisonPeriod(viewPeriod, compare);
  const bucketComps = buckets.map((b) => comparisonPeriod(b.period, compare));
  const compWindow = comparePeriod ? envelope([comparePeriod, ...bucketComps.filter((p): p is Period => !!p)]) : null;

  const groups = await companyGroups(ctx, establishmentIds, dbx);
  const withDetail = canSeePayByPerson(ctx);

  // Taux effectif par société sur l'exercice en cours jusqu'à la fin de la période affichée (FIN-010) : le même jour
  // donne le même taux qu'on regarde le jour, la semaine ou le mois. Les entrées de l'exercice sont lues une fois.
  const taxWindows = async (to: string) => {
    const basis = groups.map((g) => fiscalYearToDate(to, g.fiscalYearEndMonth));
    return {
      basis,
      inputs: basis.length ? await loadOperatingInputs(ctx, establishmentIds, envelope(basis), dbx) : null,
    };
  };
  const S = schema.salesEntries;
  /** Dernière vente des établissements avant une date (null : aucune). */
  const lastSaleBefore = async (ids: string[], before: string) =>
    ids.length
      ? ((
          await dbx
            .select({ d: max(S.businessDate) })
            .from(S)
            .where(
              and(
                eq(S.organizationId, ctx.organizationId),
                inArray(S.establishmentId, ids),
                lt(S.businessDate, before),
              ),
            )
        )[0]?.d ?? null)
      : null;
  const rateOf = async (w: Awaited<ReturnType<typeof taxWindows>>, i: number, g: Group) => {
    const p = w.basis[i]!;
    // FIN-009 : société à l'impôt sur le revenu (déclarée dans Conformité › Calendrier) : pas d'IS.
    if (g.corporateTax === false) return notSubjectTaxRate(g.settings, p);
    // FIN-010 : seuls les jours couverts par ALTAIR (depuis la première vente de l'exercice) sont annualisés ; avant, ALTAIR
    // ne sait rien et compter ces jours comme nuls ferait baisser le taux. Aucune vente sur l'exercice : taux manquant.
    const ests = new Set(g.establishmentIds);
    const till = w.inputs!.sales.filter((s) => ests.has(s.establishmentId));
    // C19-084 : sans caisse, l'exercice est couvert par les mois entiers du comptable (sinon le bénéfice avant impôt
    // s'affiche mais l'impôt reste manquant). Les jours après son dernier mois n'ont pas de chiffre d'affaires : non comptés.
    const books = booksSales(w.inputs!.books, ests, p, todayParis(), till).sales.map((s) => s.businessDate);
    const tillDays = till.map((s) => s.businessDate).filter((d) => d >= p.from && d <= p.to);
    const first = [...tillDays, ...books].sort()[0];
    const to = tillDays.length || !books.length ? p.to : addDays(addMonthsClamped(books.sort().at(-1)!, 1), -1);
    if (!first) return missingTaxRate(g.settings, p);
    // NEW-004 : un début d'exercice sans ventes est une FERMETURE (jours comptés, exercice complet) quand ALTAIR avait des
    // ventes dans les 60 jours précédant l'exercice et que le trou dure au plus 92 jours. Sinon (données arrivées en cours
    // d'exercice, ou trou trop long pour une fermeture), seuls les jours couverts sont annualisés et l'exercice est « partiel ».
    let from = first;
    if (first > p.from && dayDiff(p.from, first) <= 92) {
      const before = await lastSaleBefore(g.establishmentIds, p.from);
      if (before && dayDiff(before, p.from) <= 60) from = p.from;
    }
    const covered: Period = { from, to };
    await auTourSuivant();
    await readyInputs(w.inputs!, g.establishmentIds);
    const amount = AMOUNTS.lire(
      w.inputs!,
      [covered.from, covered.to, withDetail, ...g.establishmentIds].join("|"),
      () =>
        operatingResultFromInputs(w.inputs!, covered, g.establishmentIds, withDetail, { amountOnly: true })
          .operatingResult.value,
    );
    if (amount === null) return missingTaxRate(g.settings, p);
    return effectiveTaxRate(Money.of(amount), daysInPeriod(covered), g.settings, p, covered);
  };
  /**
   * Taux de chaque société pour un exercice arrêté au jour `to`. Un exercice arrêté depuis deux mois (comparaison avec l'an
   * passé) ne bouge presque plus : son taux est gardé 10 minutes (v0.572), comme les années passées de Mon argent, au lieu de
   * relire et chiffrer toute une année de ventes, d'achats et d'heures à chaque ouverture. Jamais plus près d'aujourd'hui :
   * Mon argent s'arrête souvent à hier, et une facture saisie laissait l'ancien impôt affiché dix minutes (C11-132).
   */
  const ratesFor = async (to: string) => {
    const past = to < addDays(todayParis(), -TAUX_FIGE_APRES);
    const key = `${ctx.organizationId}|${[...establishmentIds].sort().join(",")}|${to}|${withDetail ? 1 : 0}|${JSON.stringify(groups)}`;
    const hit = past ? PAST_TAX_RATES.get(key) : undefined;
    if (hit) return hit;
    const w = await taxWindows(to);
    const rates = await Promise.all(groups.map((g, i) => rateOf(w, i, g)));
    if (past) PAST_TAX_RATES.set(key, rates);
    return rates;
  };
  // v0.572 : période affichée, comparaison et taux d'impôt lus ensemble (avant : en trois vagues).
  const [cur, prev, curRates, prevRates] = await Promise.all([
    loadOperatingInputs(ctx, establishmentIds, viewPeriod, dbx),
    compWindow ? loadOperatingInputs(ctx, establishmentIds, compWindow, dbx) : null,
    ratesFor(viewPeriod.to),
    compWindow && comparePeriod ? ratesFor(comparePeriod.to) : null,
  ]);
  const mayTax = hasPermission(ctx, "budget.manage");
  const editable = await Promise.all(groups.map(async (g) => mayTax && (await coversCompany(ctx, g.companyId, dbx))));
  const taxes: CompanyTax[] = groups.map((g, i) => ({
    companyId: g.companyId,
    companyName: g.companyName,
    establishmentIds: g.establishmentIds,
    canEdit: editable[i]!,
    current: curRates[i]!,
    previous: prevRates ? prevRates[i]! : null,
  }));

  // La période entière sert plusieurs fois (cartes de Mon argent, total, tranche unique) : calculée une seule fois.
  const resultOf = (inp: OperatingInputs, p: Period, ids: string[], detail: boolean) => {
    const whole = inp === cur ? viewPeriod : comparePeriod;
    const calc = p.from === whole?.from && p.to === whole.to ? operatingResultKept : operatingResultFromInputs;
    return calc(inp, p, ids, detail);
  };
  /** Tout ce dont une ligne dépend, hors données lues et période. */
  const lineKey = (which: "current" | "previous") =>
    JSON.stringify([establishmentIds, withDetail, taxes.map((t) => [t.establishmentIds, t[which] ?? t.current])]);
  const lineKeys = { current: lineKey("current"), previous: lineKey("previous") };
  const lineFor = (inp: OperatingInputs, p: Period, which: "current" | "previous"): ProfitLine =>
    LINES.lire(inp, `${p.from}|${p.to}|${lineKeys[which]}`, () => computeLine(inp, p, which));
  const computeLine = (inp: OperatingInputs, p: Period, which: "current" | "previous"): ProfitLine => {
    const sum = sumProfitLines(
      groups.map((g, i) =>
        profitLineFromResult(resultOf(inp, p, g.establishmentIds, withDetail), taxes[i]![which] ?? taxes[i]!.current),
      ),
    );
    if (groups.length < 2) return sum;
    return alignOnWhole(
      sum,
      profitLineFromResult(resultOf(inp, p, establishmentIds, false), taxes[0]![which] ?? taxes[0]!.current),
    );
  };

  // Une année de tranches se calcule d'un trait : entre deux, le serveur répond aux autres personnes (C12-115).
  const souffle = souffleur();
  const rows: ProfitRow[] = [];
  for (const [i, b] of buckets.entries()) {
    await souffle();
    const line = lineFor(cur, b.period, "current");
    await souffle();
    rows.push({
      ...b,
      line,
      compare:
        prev && bucketComps[i] ? { period: bucketComps[i]!, line: lineFor(prev, bucketComps[i]!, "previous") } : null,
    });
  }
  await souffle();
  const total: ProfitRow =
    granularity === "hour"
      ? rows[0]!
      : {
          key: "total",
          label: "Total de la période",
          period,
          line: lineFor(cur, period, "current"),
          compare:
            prev && comparePeriod ? { period: comparePeriod, line: lineFor(prev, comparePeriod, "previous") } : null,
        };

  let hourly: HourlyView | null = null;
  if (granularity === "hour") {
    const day = hourDate!;
    const compDay = bucketComps[0]?.from ?? null;
    const blended = (which: "current" | "previous") => {
      // Plusieurs sociétés : taux moyen pondéré = impôt total ÷ bénéfice total de la journée (0 si négatif).
      const line = which === "current" ? rows[0]!.line : rows[0]!.compare?.line;
      if (!line || line.profitBeforeTax.value === null) return "0";
      const before = Money.of(line.profitBeforeTax.value);
      if (before.isNegative() || before.isZero()) return "0";
      // Taux d'impôt manquant (FIN-010) : l'impôt à l'heure reste « Donnée manquante », jamais 0.
      return line.tax.value === null ? null : Money.of(line.tax.value).amount.div(before.amount).times(100).toString();
    };
    const [current, previous] = await Promise.all([
      hourlyFor(ctx, establishmentIds, day, rows[0]!.line, blended("current"), dbx),
      compDay && rows[0]!.compare
        ? hourlyFor(ctx, establishmentIds, compDay, rows[0]!.compare.line, blended("previous"), dbx)
        : null,
    ]);
    hourly = { date: day, current, compareDate: compDay, previous };
  }

  return {
    period: viewPeriod,
    granularity,
    compare,
    comparePeriod,
    rows,
    total,
    taxes,
    hourly,
    revenueFromBooks:
      resultOf(cur, viewPeriod, establishmentIds, groups.length < 2 && withDetail).revenueFromBooks === "all",
  };
}

/** Détail à l'heure d'un jour : ventes horodatées (caisse) et présence de l'équipe (shifts, heures réelles si validés). */
async function hourlyFor(
  ctx: AccessContext,
  establishmentIds: string[],
  date: string,
  day: ProfitLine,
  taxRatePct: string | null,
  dbx: DB,
): Promise<HourlyProfit> {
  const s = schema.shifts;
  const [sales, shifts] = await Promise.all([
    listSales(ctx, establishmentIds, { from: date, to: date }, dbx),
    dbx
      .select({
        startTime: s.startTime,
        endTime: s.endTime,
        actualStart: s.actualStart,
        actualEnd: s.actualEnd,
        validatedAt: s.validatedAt,
        noShow: s.noShow,
        employeeId: s.employeeId,
      })
      .from(s)
      .where(
        and(
          eq(s.organizationId, ctx.organizationId),
          inArray(s.establishmentId, establishmentIds),
          eq(s.date, date),
          // Salarié absent : son service reste au planning, mais sa paie n'est pas dans la journée (C19-105).
          expectedShift(),
        ),
      ),
  ]);
  const byHour: Money[] = Array.from({ length: 24 }, () => Money.zero());
  let untimed = Money.zero();
  for (const x of sales) {
    const h = x.soldTime ? Number(x.soldTime.slice(0, 2)) : NaN;
    if (Number.isInteger(h) && h >= 0 && h < 24) byHour[h] = byHour[h]!.add(Money.of(x.amountHt));
    else untimed = untimed.add(Money.of(x.amountHt));
  }
  const intervals = shifts
    .filter((x) => x.employeeId && !x.noShow)
    .map((x) =>
      x.validatedAt && x.actualStart && x.actualEnd
        ? { start: x.actualStart, end: x.actualEnd }
        : { start: x.startTime, end: x.endTime },
    );
  return computeHourlyProfit({
    date,
    day,
    taxRatePct,
    salesHtByHour: byHour.map((m) => m.toFixed()),
    untimedHt: untimed.toFixed(),
    staffMinutes: staffMinutesByHour(intervals),
  });
}

/**
 * Bénéfice par plat vendu (FIN-PROFIT-005) : marges du menu engineering (fiches techniques au prix d'achat connu,
 * versions en vigueur le jour de la vente) + charges et impôt de la période au prorata du CA HT de chaque plat.
 * Droits : « finance.view », « sales.view » et « recipes.view ». null si l'utilisateur ne voit pas les fiches.
 */
export async function getDishProfits(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  line: ProfitLine,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  if (!hasPermission(ctx, "recipes.view") || !hasPermission(ctx, "sales.view")) return null;
  const me = await menuEngineering(ctx, establishmentIds, period, dbx);
  const dishes: DishInput[] = me.groups.flatMap((g) =>
    g.items.map((i) => ({
      key: i.key,
      label: i.label,
      group: g.label,
      quantity: i.quantity,
      revenueHt: i.revenueHt,
      unitCost: i.unitCost,
    })),
  );
  return { ...dishProfits(dishes, line), notAnalysed: me.notAnalysed, coverage: me.coverage, hasSales: me.hasSales };
}
