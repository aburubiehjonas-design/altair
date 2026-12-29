/**
 * Repas du personnel (v0.170) : saisis depuis la fiche technique du plat, pour un ou plusieurs salariés (ou un bénéficiaire
 * hors équipe), offerts, au coût de revient ou à prix libre. Coût matière (dernier prix d'achat) et valeur forfaitaire du
 * repas (paramètres de masse salariale) figés à la saisie. Récapitulatif mensuel par bénéficiaire avec l'avantage en nature
 * estimé : valeur du repas moins la participation payée, jamais négatif (estimation à valider par le gestionnaire de paie).
 * Droits : stock.manage pour saisir et annuler (la nourriture sort du stock), team.view pour le récapitulatif.
 */
import { ordreNom } from "@/lib/db/contient";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { mealValueFor } from "@/lib/team/meal-value";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, toDecimal } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { DomainError, type DomainErrorOptions } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

export class StaffMealError extends DomainError {
  constructor(message: string, options?: DomainErrorOptions) {
    super(message, options);
    this.name = "StaffMealError";
  }
}

export const MEAL_PRICINGS = [
  { code: "offert", label: "Offert", hint: "Rien à payer : avantage en nature au forfait" },
  { code: "cout", label: "Au coût de revient", hint: "Le salarié paie le coût matière de la fiche" },
  { code: "prix_libre", label: "Prix libre", hint: "Montant choisi" },
] as const;
export type MealPricing = (typeof MEAL_PRICINGS)[number]["code"];
export const mealPricingLabel = (c: string) => MEAL_PRICINGS.find((p) => p.code === c)?.label ?? c;

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const amountText = (v: string) => typedNumber(v);

/**
 * Avantage en nature d'un repas : valeur forfaitaire moins la participation du salarié, jamais négatif.
 * Null si la valeur du repas n'est pas renseignée (rien n'est inventé).
 */
export function mealBenefit(mealValue: string | null, paid: string): Money | null {
  if (mealValue === null) return null;
  const v = Money.of(mealValue).sub(Money.of(paid));
  return v.isNegative() ? Money.zero() : v;
}

export const staffMealSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    mealDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
      .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
    service: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || v === "midi" || v === "soir", "Service : midi ou soir"),
    employeeIds: z
      .array(z.string())
      .max(60, "60 bénéficiaires au plus")
      .default([])
      .refine((xs) => xs.every(isUuid), "Salarié invalide"),
    beneficiaryName: z
      .string()
      .trim()
      .max(80)
      .optional()
      .nullable()
      .transform((v) => v || null),
    recipeId: z.string().uuid("Choisissez le plat (fiche technique)"),
    portions: z
      .string()
      .optional()
      .nullable()
      .transform((v) => amountText(v || "1"))
      .refine(
        (v) => /^\d{1,2}(\.\d{1,2})?$/.test(v) && new D(v).gt(0) && new D(v).lte(20),
        "Portions : entre 0,5 et 20",
      ),
    pricing: z.enum(MEAL_PRICINGS.map((p) => p.code) as [MealPricing, ...MealPricing[]], {
      message: "Mode de prix invalide",
    }),
    amountPaid: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? amountText(v) : null))
      .refine((v) => v === null || /^\d{1,5}(\.\d{1,2})?$/.test(v), "Montant payé : en euros (ex. 4,50)"),
    comment: z
      .string()
      .trim()
      .max(300)
      .optional()
      .nullable()
      .transform((v) => v || null),
  })
  .refine((v) => v.employeeIds.length > 0 || v.beneficiaryName !== null, {
    message: "Choisissez au moins un salarié ou indiquez le nom du bénéficiaire.",
    path: ["employeeIds"],
  })
  .refine((v) => v.pricing !== "prix_libre" || v.amountPaid !== null, {
    message: "Prix libre : indiquez le montant payé.",
    path: ["amountPaid"],
  });
export type StaffMealInput = z.input<typeof staffMealSchema>;

/** Valeur du repas en vigueur ce jour-là pour l'établissement (dernière version à date avec une valeur). */
async function mealValueOn(ctx: AccessContext, establishmentId: string, day: string, dbx: DB) {
  const P = schema.payrollParameters;
  const [p] = await dbx
    .select({ v: P.mealValue })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, establishmentId),
        lte(P.effectiveFrom, day),
        isNotNull(P.mealValue),
      ),
    )
    .orderBy(desc(P.effectiveFrom))
    .limit(1);
  // Audit RH 20/12 (lot 4) : au moins 1 minimum garanti par repas (HCR).
  return mealValueFor(day, p?.v ?? null);
}

/** Salarié au planning de cet établissement ce jour-là, même s'il dépend d'un autre restaurant de la société. */
const plannedHere = (organizationId: string, establishmentId: string, day: string) =>
  sql`EXISTS (SELECT 1 FROM shifts s WHERE s.employee_id = "employees"."id" AND s.organization_id = ${organizationId} AND s.establishment_id = ${establishmentId} AND s.date = ${day}::date)`;

/** Enregistre un repas par bénéficiaire (un salarié = une ligne). */
export async function recordStaffMeals(
  ctx: AccessContext,
  input: StaffMealInput,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const d = staffMealSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const today = parisDay(now);
  if (d.mealDate > today) throw new StaffMealError("La date du repas ne peut pas être dans le futur.");
  if (d.mealDate < `${String(Number(today.slice(0, 4)) - 1)}${today.slice(4)}`)
    throw new StaffMealError("Date trop ancienne : un an au plus.");
  const recipe = await getRecipe(ctx, d.recipeId, dbx);
  if (!recipe) throw new StaffMealError("Fiche technique introuvable.", { code: "introuvable" });
  const employeeIds = [...new Set(d.employeeIds)];
  if (employeeIds.length) {
    const E = schema.employees;
    const found = await dbx
      .select({ id: E.id })
      .from(E)
      .where(
        and(
          eq(E.organizationId, ctx.organizationId),
          inArray(E.id, employeeIds),
          // Un responsable limité à ses établissements n'ajoute pas un avantage en nature à un salarié d'un autre.
          // Exception (C01-203) : un salarié prêté, au planning ici ce jour-là, est proposé à la saisie et donc accepté.
          ctx.establishmentIds === null
            ? undefined
            : or(
                inArray(E.establishmentId, [...ctx.establishmentIds]),
                plannedHere(ctx.organizationId, d.establishmentId, d.mealDate),
              ),
        ),
      );
    if (found.length !== employeeIds.length) throw new StaffMealError("Salarié introuvable.", { code: "introuvable" });
  }
  const unitCost = recipe.cost.costPerPortion;
  const totalCost = unitCost ? unitCost.mul(d.portions).round() : null;
  let paid: Money;
  if (d.pricing === "offert") paid = Money.zero();
  else if (d.pricing === "cout") {
    if (!totalCost)
      throw new StaffMealError(
        "Coût de revient inconnu (prix ou unité d'un ingrédient à compléter sur la fiche) : choisissez « Offert » ou « Prix libre ».",
      );
    paid = totalCost;
  } else paid = Money.of(toDecimal(d.amountPaid!, "montant payé")).round();
  const mealValue = employeeIds.length ? await mealValueOn(ctx, d.establishmentId, d.mealDate, dbx) : null;
  const beneficiaries: { employeeId: string | null; beneficiaryName: string | null }[] = [
    ...employeeIds.map((id) => ({ employeeId: id, beneficiaryName: null })),
    ...(d.beneficiaryName ? [{ employeeId: null, beneficiaryName: d.beneficiaryName }] : []),
  ];
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .insert(schema.staffMeals)
      .values(
        beneficiaries.map((b) => ({
          organizationId: ctx.organizationId,
          establishmentId: d.establishmentId,
          mealDate: d.mealDate,
          service: d.service,
          ...b,
          recipeId: recipe.recipe.id,
          dishLabel: recipe.recipe.name,
          portions: d.portions,
          pricing: d.pricing,
          unitCost: unitCost ? unitCost.amount.toFixed(6) : null,
          totalCost: totalCost ? totalCost.toStorage() : null,
          amountPaid: paid.toStorage(),
          mealValue: b.employeeId ? mealValue : null,
          comment: d.comment,
          createdBy: ctx.userId,
        })),
      )
      .returning({ id: schema.staffMeals.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "staff_meal.record",
      entityType: "staff_meal",
      entityId: rows[0]!.id,
      after: {
        count: rows.length,
        date: d.mealDate,
        dish: recipe.recipe.name,
        pricing: d.pricing,
        paid: paid.toFixed(),
        totalCost: totalCost?.toFixed() ?? null,
      },
    });
    return { count: rows.length, paid, totalCost, mealValue };
  });
}

export async function cancelStaffMeal(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new StaffMealError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new StaffMealError("Repas introuvable.", { code: "introuvable" });
  const M = schema.staffMeals;
  const [row] = await dbx
    .select()
    .from(M)
    .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
  if (!row) throw new StaffMealError("Repas introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx);
  if (row.cancelledAt) throw new StaffMealError("Repas déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(M)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(M.id, id), isNull(M.cancelledAt)))
      .returning({ id: M.id });
    if (!done) throw new StaffMealError("Repas déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "staff_meal.cancel",
      entityType: "staff_meal",
      entityId: id,
      after: { reason: why },
    });
  });
}

const monthRange = (month: string) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new StaffMealError("Mois invalide (AAAA-MM).");
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
};

/** Repas saisis d'un mois (lignes, annulées comprises pour la trace). */
export async function listStaffMeals(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const { from, to } = monthRange(month);
  const M = schema.staffMeals,
    E = schema.employees;
  return dbx
    .select({
      id: M.id,
      mealDate: M.mealDate,
      service: M.service,
      employeeId: M.employeeId,
      beneficiaryName: M.beneficiaryName,
      firstName: E.firstName,
      lastName: E.lastName,
      dishLabel: M.dishLabel,
      recipeId: M.recipeId,
      portions: M.portions,
      pricing: M.pricing,
      totalCost: M.totalCost,
      amountPaid: M.amountPaid,
      mealValue: M.mealValue,
      comment: M.comment,
      cancelledAt: M.cancelledAt,
      cancelReason: M.cancelReason,
      by: schema.users.displayName,
    })
    .from(M)
    .leftJoin(E, eq(E.id, M.employeeId))
    .innerJoin(schema.users, eq(schema.users.id, M.createdBy))
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        eq(M.establishmentId, establishmentId),
        gte(M.mealDate, from),
        lte(M.mealDate, to),
      ),
    )
    .orderBy(desc(M.mealDate), desc(M.createdAt));
}

export interface MealRecapRow {
  key: string;
  name: string;
  employeeId: string | null;
  meals: number;
  offered: number;
  cost: Money;
  costUnknown: number;
  paid: Money;
  benefit: Money;
  unvalued: number;
  /** Repas cochés sur les shifts validés du mois (base actuelle de la paie), pour comparaison. */
  shiftMeals: number | null;
}

/**
 * Récapitulatif mensuel par bénéficiaire : nombre de repas, coût matière, payé, avantage en nature estimé.
 * Les repas cochés sur les shifts validés sont rappelés à côté : ils restent la base de l'export de paie (pas de double compte).
 */
export async function staffMealRecap(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  const rows = (await listStaffMeals(ctx, establishmentId, month, dbx)).filter((r) => !r.cancelledAt);
  const { from, to } = monthRange(month);
  const S = schema.shifts,
    E = schema.employees;
  const shifts = await dbx
    .select({
      employeeId: E.id,
      firstName: E.firstName,
      lastName: E.lastName,
      meals: sql<number>`sum(${S.meals})::int`,
    })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        gte(S.date, from),
        lte(S.date, to),
        isNotNull(S.validatedAt),
        eq(S.noShow, false),
      ),
    )
    .groupBy(E.id);
  const shiftMeals = new Map(shifts.map((s) => [s.employeeId, Number(s.meals)]));
  const by = new Map<string, MealRecapRow>();
  for (const r of rows) {
    const key = r.employeeId ?? `autre:${r.beneficiaryName!.toLowerCase()}`;
    const cur = by.get(key) ?? {
      key,
      name: r.employeeId ? `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() : `${r.beneficiaryName} (hors équipe)`,
      employeeId: r.employeeId,
      meals: 0,
      offered: 0,
      cost: Money.zero(),
      costUnknown: 0,
      paid: Money.zero(),
      benefit: Money.zero(),
      unvalued: 0,
      shiftMeals: r.employeeId ? (shiftMeals.get(r.employeeId) ?? 0) : null,
    };
    cur.meals += 1;
    if (r.pricing === "offert") cur.offered += 1;
    if (r.totalCost === null) cur.costUnknown += 1;
    else cur.cost = cur.cost.add(Money.of(r.totalCost));
    cur.paid = cur.paid.add(Money.of(r.amountPaid));
    if (r.employeeId) {
      const b = mealBenefit(r.mealValue, r.amountPaid);
      if (b) cur.benefit = cur.benefit.add(b);
      else cur.unvalued += 1;
    }
    by.set(key, cur);
  }
  // Repas cochés sur les shifts, aucun saisi ici : le plus grand écart n'apparaissait pas (C12-230). Un restaurant qui ne
  // saisit aucun repas d'équipe ce mois-ci n'est pas concerné.
  if (rows.some((r) => r.employeeId))
    for (const s of shifts)
      if (s.meals > 0 && !by.has(s.employeeId))
        by.set(s.employeeId, {
          key: s.employeeId,
          name: `${s.firstName} ${s.lastName}`.trim(),
          employeeId: s.employeeId,
          meals: 0,
          offered: 0,
          cost: Money.zero(),
          costUnknown: 0,
          paid: Money.zero(),
          benefit: Money.zero(),
          unvalued: 0,
          shiftMeals: s.meals,
        });
  const people = [...by.values()].sort(
    (a, b) => (a.employeeId ? 0 : 1) - (b.employeeId ? 0 : 1) || a.name.localeCompare(b.name, "fr"),
  );
  const totals = {
    meals: people.reduce((n, p) => n + p.meals, 0),
    /** Repas des salariés : les seuls qui ont un avantage en nature. */
    staffMeals: people.reduce((n, p) => n + (p.employeeId ? p.meals : 0), 0),
    offered: people.reduce((n, p) => n + p.offered, 0),
    cost: Money.sum(people.map((p) => p.cost)),
    costUnknown: people.reduce((n, p) => n + p.costUnknown, 0),
    paid: Money.sum(people.map((p) => p.paid)),
    benefit: Money.sum(people.map((p) => p.benefit)),
    unvalued: people.reduce((n, p) => n + p.unvalued, 0),
  };
  // Plats les plus servis au personnel (pour ajuster la mise en place du repas d'équipe).
  const dishes = new Map<string, number>();
  for (const r of rows) dishes.set(r.dishLabel, (dishes.get(r.dishLabel) ?? 0) + 1);
  const topDishes = [...dishes.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"))
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));
  return { month, period: { from, to }, people, totals, topDishes };
}

/** Choix prêts à afficher dans le formulaire. */
export async function mealPeople(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  return (await mealBeneficiaryChoices(ctx, establishmentId, day, dbx)).map((p) => ({
    id: p.id,
    name: `${p.firstName} ${p.lastName}`,
    team: p.team,
    working: p.working,
  }));
}

/**
 * Salariés proposés à la saisie : actifs de l'établissement, plus ceux d'un autre restaurant de la société au planning ici
 * ce jour-là (C01-165). Ceux qui ont un shift en premier.
 */
export async function mealBeneficiaryChoices(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.employees,
    S = schema.shifts;
  const isDay = isCalendarDay(day);
  const [people, working] = await Promise.all([
    dbx
      .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, team: E.team })
      .from(E)
      .where(
        and(
          eq(E.organizationId, ctx.organizationId),
          or(
            eq(E.establishmentId, establishmentId),
            isDay ? plannedHere(ctx.organizationId, establishmentId, day) : undefined,
          ),
          isNull(E.archivedAt),
        ),
      )
      .orderBy(asc(ordreNom(E.firstName)), asc(ordreNom(E.lastName))),
    isDay
      ? dbx
          .selectDistinct({ id: S.employeeId })
          .from(S)
          .where(
            and(
              eq(S.organizationId, ctx.organizationId),
              eq(S.establishmentId, establishmentId),
              eq(S.date, day),
              isNotNull(S.employeeId),
            ),
          )
      : Promise.resolve([]),
  ]);
  const on = new Set(working.map((w) => w.id));
  return people.map((p) => ({ ...p, working: on.has(p.id) })).sort((a, b) => Number(b.working) - Number(a.working));
}
