/**
 * RH › Masse salariale (v0.386, lot C du 13/12/2026) : le suivi prévu / réel de la Finance (`getPayrollTracking`, réutilisé
 * tel quel) + la même période un an plus tôt + la paie déclarée (charges « salaires et cotisations » : bulletins, journal
 * de paie). Lecture seule : aucune écriture, donc aucun audit.
 *
 * Droits : ceux du suivi (« finance.view » ou « team.sensitive ») ; la paie déclarée exige en plus « expenses.view »
 * (sinon « Non visible avec votre rôle », jamais 0).
 */
import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  bookedGap,
  bookedPayroll,
  compareYears,
  comparisonPeriod,
  type BookedPayrollCharge,
  type DataStatus,
  type Figure,
  type Period,
} from "@/lib/finance";
import { addDays } from "@/lib/team/planning";
import { yearCompareMode } from "@/lib/services/team/my-money";
import { getPayrollTracking, getPayrollTrackingUntil } from "@/lib/services/team/payroll-tracking";
import { expenseInputs } from "@/lib/services/finance/expenses";

/**
 * Même période un an plus tôt, avec la règle des pages Finance (C19-196) : mois entiers face aux mêmes mois, sinon les mêmes
 * jours de semaine. Aux mêmes dates, un lundi et un mardi étaient comparés à un dimanche et un lundi de l'an dernier.
 */
const oneYearBefore = (p: Period) => comparisonPeriod(p, yearCompareMode(p))!;

type Tracking = Awaited<ReturnType<typeof getPayrollTracking>>;

/** Charges « salaires et cotisations » (catégorie payroll) qui touchent la période, récurrentes déroulées. */
async function payrollCharges(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  dbx: DB,
): Promise<BookedPayrollCharge[]> {
  const rows = await expenseInputs(ctx, [establishmentId], period, dbx);
  return rows
    .filter((e) => e.category === "payroll" && (e.source === undefined || e.source === "expense"))
    .map((e) => ({
      periodStart: e.periodStart,
      periodEnd: e.periodEnd,
      amountHt: e.amountHt,
      status: e.status as DataStatus,
    }));
}

export async function getRhPayroll(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  today: string,
  dbx: DB = defaultDb,
) {
  const previousPeriod = oneYearBefore(period);
  // Période en cours : journées terminées des deux côtés. Quatre jours de janvier contre le mois entier de l'an dernier
  // annonçaient −85 % (C02-115). `null` : aucune journée terminée, la comparaison démarre demain.
  const running = period.from <= today && today <= period.to;
  const yesterday = addDays(today, -1);
  const compared: Period | null = !running
    ? period
    : yesterday < period.from
      ? null
      : { from: period.from, to: yesterday };
  const comparedPrevious = compared && oneYearBefore(compared);
  // Le suivi vérifie la permission, l'établissement et la longueur de la période. Les journées terminées sortent de la
  // même lecture que la période entière ; l'an dernier est lu en même temps.
  const [{ whole: current, part: done }, previous]: [{ whole: Tracking; part: Tracking }, Tracking] = await Promise.all(
    [
      running && compared
        ? getPayrollTrackingUntil(ctx, establishmentId, period, compared.to, today, dbx)
        : getPayrollTracking(ctx, establishmentId, period, today, dbx).then((t) => ({ whole: t, part: t })),
      getPayrollTracking(ctx, establishmentId, comparedPrevious ?? previousPeriod, today, dbx),
    ],
  );
  const canBooked = hasPermission(ctx, "expenses.view");
  const org = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const meta = { computedAt: new Date().toISOString(), isDemo: org[0]?.isDemo ?? false };
  const [bookedN, bookedN1]: [Figure | null, Figure | null] = canBooked
    ? [
        bookedPayroll(await payrollCharges(ctx, establishmentId, period, dbx), period, meta),
        bookedPayroll(await payrollCharges(ctx, establishmentId, previousPeriod, dbx), previousPeriod, meta),
      ]
    : [null, null];
  const side = (t: Tracking, booked: Figure | null) => ({
    actualLoaded: t.actualLoaded.value,
    actualGross: t.actualGross.value,
    actualMinutes: t.actualMinutes,
    salesHt: t.salesHt.value,
    ratioActual: t.ratioActual.value,
    booked: booked?.value ?? null,
    productivityBase: t.productivityBase,
  });
  return {
    period,
    previousPeriod,
    /** Journées comparées cette année et l'an dernier (la paie déclarée, elle, reste sur la période entière). */
    compared,
    comparedPrevious,
    running,
    current,
    previous,
    canBooked,
    bookedN,
    bookedN1,
    comparison: compared ? compareYears(side(done, bookedN), side(previous, bookedN1)) : [],
    // Écart paie déclarée − estimation : sur une période terminée seulement (sinon le réel à date est incomplet).
    gap: period.to < today ? bookedGap(bookedN?.value ?? null, current.actualLoaded.value) : null,
  };
}
