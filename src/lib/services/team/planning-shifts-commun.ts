import { anneePlausible } from "@/lib/team/date-plausible";
import { type ABSENCE_KIND_CODES } from "@/lib/db/value-lists";
import { and, eq, sql, ne, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { contractEndedBefore } from "@/lib/team/hr";
import { isShiftColor, span, mondayOf, shiftEncoreVu, type ShiftVu, shiftVu } from "@/lib/team/planning";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen, assertEmployeePeriodOpen } from "@/lib/services/finance/period-guard";
import { isUuid, isoDate, time, type Tx, PlanningError } from "@/lib/services/team/planning-commun";

export type AbsenceKindCode = (typeof ABSENCE_KIND_CODES)[number];

export const shiftSchema = z
  .object({
    establishmentId: z.string().uuid(),
    employeeId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isUuid(v), "Salarié invalide"),
    team: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    date: isoDate.superRefine(anneePlausible({ avant: 5, apres: 2 })),
    startTime: time,
    endTime: time,
    breakMinutes: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? 0 : Number(v)))
      .refine((v) => Number.isInteger(v) && v >= 0 && v <= 240, "Pause entre 0 et 240 minutes"),
    // Aussi long que le nom d'un horaire type, qui sert d'étiquette quand il n'en a pas (C12-252).
    tag: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    note: z
      .string()
      .trim()
      .max(300)
      .optional()
      .nullable()
      .transform((v) => v || null),
    color: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || isShiftColor(v), "Couleur inconnue"),
    /** Repas prévus (avantage en nature) ; absent = inchangé. La validation des heures réelles peut le corriger. */
    meals: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? undefined : Number(v)))
      .refine((v) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= 3), "Repas : de 0 à 3"),
  })
  .superRefine((s, ctx) => {
    if (s.startTime === s.endTime)
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "La fin doit différer du début" });
    else if (s.breakMinutes >= span(s).end - span(s).start)
      ctx.addIssue({ code: "custom", path: ["breakMinutes"], message: "La pause dépasse la durée du shift" });
  });
export type ShiftInput = z.input<typeof shiftSchema>;

export async function markChanged(tx: Tx, ctx: AccessContext, establishmentId: string, date: string) {
  await tx
    .update(schema.planningWeeks)
    .set({ changedAt: new Date() })
    .where(
      and(
        eq(schema.planningWeeks.establishmentId, establishmentId),
        eq(schema.planningWeeks.weekStart, mondayOf(date)),
        sql`${schema.planningWeeks.publishedAt} is not null`,
      ),
    );
  void ctx;
}

/**
 * Absence posée, déplacée ou retirée : la semaine publiée est « modifiée » dans l'établissement du salarié et dans ceux où
 * il est prêté ces jours-là (C02-058) ; sans cela, le restaurant qui l'attendait gardait un planning « publié » inchangé.
 */
export async function markAbsenceChanged(
  tx: Tx,
  ctx: AccessContext,
  employeeId: string,
  home: string,
  dates: string[],
) {
  const S = schema.shifts;
  const away = await tx
    .selectDistinct({ e: S.establishmentId, date: S.date })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.employeeId, employeeId),
        ne(S.establishmentId, home),
        inArray(S.date, dates),
      ),
    );
  const weeks = new Set([
    ...dates.map((d) => `${home}|${mondayOf(d)}`),
    ...away.map((x) => `${x.e}|${mondayOf(x.date)}`),
  ]);
  for (const k of weeks) {
    const [e, m] = k.split("|") as [string, string];
    await markChanged(tx, ctx, e, m);
  }
}

export async function loadEmployeeIn(ctx: AccessContext, employeeId: string, establishmentId: string, dbx: DB) {
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  // Audit RH v0.631 (P1-3) : prêt d'un salarié à un autre établissement de la même société (même employeur, même
  // contrat). Entre deux sociétés différentes, c'est un prêt de main-d'œuvre (convention écrite, L8241-2) : refusé.
  if (e.establishmentId !== establishmentId) {
    const E = schema.establishments;
    const rows = await dbx
      .select({ id: E.id, companyId: E.companyId })
      .from(E)
      .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, [e.establishmentId, establishmentId])));
    const home = rows.find((r) => r.id === e.establishmentId),
      host = rows.find((r) => r.id === establishmentId);
    if (!home || !host || home.companyId !== host.companyId)
      throw new PlanningError(
        "Ce salarié dépend d'une autre société : un prêt entre sociétés demande une convention écrite (C. trav. L8241-2).",
      );
  }
  if (e.archivedAt) throw new PlanningError("Ce salarié est sorti des effectifs.");
  return e;
}

/** Mois clos (FIN-004) : le planning et les heures d'un mois clôturé ne bougent plus (erreur affichée par l'écran du planning). */
export const openPeriod = (
  dbx: DB,
  ctx: AccessContext,
  establishmentId: string,
  range: string | { from: string; to: string },
) => assertPeriodOpen(dbx, ctx.organizationId, establishmentId, range, (m) => new PlanningError(m));

/** Une absence retire des heures partout où le salarié est prévu : le mois doit être ouvert dans tous ces restaurants. */
export const openAbsencePeriod = (
  dbx: DB,
  ctx: AccessContext,
  employeeId: string,
  home: string,
  range: { from: string; to: string },
) => assertEmployeePeriodOpen(dbx, ctx.organizationId, employeeId, range, [home], (m) => new PlanningError(m));

export async function resolveShift(ctx: AccessContext, input: ShiftInput, dbx: DB) {
  const data = shiftSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  await openPeriod(dbx, ctx, data.establishmentId, data.date);
  let team = data.team;
  if (data.employeeId) {
    team = (await loadEmployeeIn(ctx, data.employeeId, data.establishmentId, dbx)).team;
    // v0.283 (demande du porteur du 08/12) : après la fin d'un contrat, plus de shift tant qu'aucun nouveau contrat ne commence.
    const own = await dbx
      .select()
      .from(schema.employeeContracts)
      .where(
        and(
          eq(schema.employeeContracts.organizationId, ctx.organizationId),
          eq(schema.employeeContracts.employeeId, data.employeeId),
        ),
      );
    const ended = contractEndedBefore(own, data.date);
    if (ended) {
      throw new PlanningError(
        `Contrat terminé le ${ended.split("-").reverse().join("/")} : pas de shift après cette date. Saisissez d'abord un nouveau contrat sur la fiche.`,
      );
    }
  }
  if (!team) throw new PlanningError("Équipe obligatoire pour un shift à pourvoir.");
  return { ...data, team };
}

export async function loadShift(ctx: AccessContext, id: string, dbx: DB, opts: { write?: boolean } = { write: true }) {
  if (!isUuid(id)) throw new PlanningError("Shift introuvable.", { code: "introuvable" });
  const [s] = await dbx
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.id, id), eq(schema.shifts.organizationId, ctx.organizationId)));
  if (!s) throw new PlanningError("Shift introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, s.establishmentId, dbx);
  if (opts.write !== false) await openPeriod(dbx, ctx, s.establishmentId, s.date);
  return s;
}

/**
 * Shift changé pendant que la fenêtre était ouverte : rien n'est écrit. `vu` = le shift tel qu'il est maintenant ; la fenêtre
 * le renvoie au deuxième enregistrement, qui passe alors en connaissance de cause (C12-061).
 */
export class ShiftChangedError extends PlanningError {
  readonly vu: string;
  constructor(
    s: Required<Omit<ShiftVu, "validated">> & {
      date: string;
      startTime: string;
      endTime: string;
      validatedAt: Date | null;
    },
  ) {
    super(
      `Ce shift vient d'être modifié (maintenant le ${s.date.slice(8, 10)}/${s.date.slice(5, 7)}, de ${s.startTime} à ${s.endTime}${s.validatedAt ? ", validé" : ""}). Rien n'est enregistré : vérifiez, puis recommencez pour garder votre version.`,
      { code: "conflit" },
    );
    this.vu = shiftVu({ ...s, validated: !!s.validatedAt });
  }
}

/** Refuse le geste si le shift n'est plus celui que la personne avait sous les yeux, validation comprise (tour 171). */
export function assertEncoreVu(vu: string | null | undefined, s: typeof schema.shifts.$inferSelect) {
  if (!shiftEncoreVu(vu, { ...s, validated: !!s.validatedAt })) throw new ShiftChangedError(s);
}

/** Le shift n'a pas changé depuis sa lecture. Jamais modifié depuis sa création : la date est vide. */
export const sameVersion = (s: { updatedAt: Date | null }) =>
  sql`date_trunc('milliseconds', ${schema.shifts.updatedAt}) is not distinct from ${s.updatedAt}::timestamptz`;
