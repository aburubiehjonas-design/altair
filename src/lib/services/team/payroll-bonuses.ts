/**
 * Primes (v0.135, FIN-PAYROLL-014) : saisie de secours d'un montant brut versé à un salarié, tant que la paie n'est pas
 * importée (K-108). Elles s'ajoutent à la masse salariale prévue et réelle (`getPayrollTracking`), chargées avec le
 * coefficient du jour. Montants individuels : droit « team.sensitive » (direction, comptable) en lecture comme en
 * écriture ; audit `payroll.bonus.create` et `payroll.bonus.delete`.
 */
import { anneePlausible } from "@/lib/team/date-plausible";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { assertPeriod, type Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

export class PayrollBonusError extends DomainError {}

/** Mois verrouillé (C02-053) : une prime datée dans un mois déjà envoyé à la comptable ne change plus. */
const assertDayOpen = (dbx: DB, ctx: AccessContext, establishmentId: string, date: string) =>
  assertPeriodOpen(dbx, ctx.organizationId, establishmentId, date, (m) => new PayrollBonusError(m));

export const payrollBonusSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  employeeId: z.string().uuid("Salarié obligatoire"),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.")
    .superRefine(anneePlausible({ avant: 3, apres: 1 })),
  label: z
    .string()
    .trim()
    .min(2, "Libellé obligatoire (ex. prime de fin d'année)")
    .max(120, "Libellé : 120 caractères au plus"),
  amountGross: z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine(
      (v) => /^\d{1,7}(\.\d{1,2})?$/.test(v) && Number(v.replace(".", "")) > 0,
      "Montant brut : nombre positif en € (ex. 150 ou 150,50)",
    ),
});

export async function listPayrollBonuses(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, establishmentId, dbx);
  assertPeriod(period);
  const b = schema.payrollBonuses,
    e = schema.employees;
  return dbx
    .select({
      id: b.id,
      date: b.date,
      label: b.label,
      amountGross: b.amountGross,
      employeeId: b.employeeId,
      firstName: e.firstName,
      lastName: e.lastName,
    })
    .from(b)
    .innerJoin(e, eq(e.id, b.employeeId))
    .where(
      and(
        eq(b.organizationId, ctx.organizationId),
        eq(b.establishmentId, establishmentId),
        gte(b.date, period.from),
        lte(b.date, period.to),
      ),
    )
    .orderBy(desc(b.date));
}

async function workedAt(ctx: AccessContext, employeeId: string, establishmentId: string, dbx: DB) {
  const S = schema.shifts;
  const [one] = await dbx
    .select({ id: S.id })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.employeeId, employeeId),
        eq(S.establishmentId, establishmentId),
      ),
    )
    .limit(1);
  return !!one;
}

export async function createPayrollBonus(
  ctx: AccessContext,
  input: z.input<typeof payrollBonusSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  const data = payrollBonusSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const [emp] = await dbx
    .select({ id: schema.employees.id, home: schema.employees.establishmentId })
    .from(schema.employees)
    .where(and(eq(schema.employees.id, data.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  // Personne d'un restaurant auquel ce compte n'a pas accès : seulement si elle a travaillé ici (prêt, mutation) (C13-048).
  if (!emp || !(canAccessEstablishment(ctx, emp.home) || (await workedAt(ctx, emp.id, data.establishmentId, dbx))))
    throw new PayrollBonusError("Salarié introuvable.", { code: "introuvable" });
  await assertDayOpen(dbx, ctx, data.establishmentId, data.date);
  return dbx.transaction(async (tx) => {
    const saisie = { ...data, organizationId: ctx.organizationId, createdBy: ctx.userId };
    const deja = await dejaSaisi(tx, schema.payrollBonuses, `prime:${data.employeeId}`, saisie);
    if (deja) return deja;
    const [row] = await tx.insert(schema.payrollBonuses).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.bonus.create",
      entityType: "payroll_bonus",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function deletePayrollBonus(
  ctx: AccessContext,
  input: { id: string; reason: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  const reason = motifSaisi(input.reason);
  if (reason.length < 3) throw new PayrollBonusError("Un motif est obligatoire.");
  if (!z.string().uuid().safeParse(input.id).success)
    throw new PayrollBonusError("Prime introuvable.", { code: "introuvable" });
  const b = schema.payrollBonuses;
  const [before] = await dbx
    .select()
    .from(b)
    .where(and(eq(b.id, input.id), eq(b.organizationId, ctx.organizationId)));
  if (!before) throw new PayrollBonusError("Prime introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, before.establishmentId, dbx);
  await assertDayOpen(dbx, ctx, before.establishmentId, before.date);
  await dbx.transaction(async (tx) => {
    await tx.delete(b).where(and(eq(b.id, input.id), eq(b.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.bonus.delete",
      entityType: "payroll_bonus",
      entityId: input.id,
      before,
      after: { reason: reason.slice(0, 300) },
    });
  });
}
