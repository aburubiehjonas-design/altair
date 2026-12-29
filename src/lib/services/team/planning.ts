/**
 * Planning (lot 4, étape 2) : shifts, repos et absences, duplication et publication de semaine, contrôles HCR, compteurs.
 * Lecture : team.view. Écriture : team.manage. Toute écriture est auditée et marque la semaine « modifiée depuis publication ».
 */
import { and, eq } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { shiftEncoreVu } from "@/lib/team/planning";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { PlanningError, todayParis } from "@/lib/services/team/planning-commun";
import {
  type ShiftInput,
  resolveShift,
  markChanged,
  loadShift,
  assertEncoreVu,
  ShiftChangedError,
  sameVersion,
} from "@/lib/services/team/planning-shifts-commun";

export async function createShift(ctx: AccessContext, input: ShiftInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const data = await resolveShift(ctx, input, dbx);
  return dbx.transaction(async (tx) => {
    const saisie = { ...data, organizationId: ctx.organizationId, createdBy: ctx.userId };
    // Shift à pourvoir : deux postes identiques sont normaux (deux serveurs à trouver), jamais écartés.
    const deja = data.employeeId
      ? await dejaSaisi(tx, schema.shifts, `shift:${data.employeeId}:${data.date}`, saisie)
      : null;
    if (deja) return deja;
    const [row] = await tx.insert(schema.shifts).values(saisie).returning();
    await markChanged(tx, ctx, data.establishmentId, data.date);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift.create",
      entityType: "shift",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

/**
 * Un shift validé porte des heures réelles qui alimentent la paie et le coût du personnel (FIN-005). Depuis la v0.242
 * (choix du porteur), il se modifie, se déplace et se supprime directement comme les autres : ses heures réelles sont
 * remplacées par les nouveaux horaires, il reste validé, et le journal garde l'avant/après avec l'action
 * `shift.update_validated` / `shift.delete_validated`. Seul un mois clos reste bloqué (openPeriod).
 */

/** Motif d'annulation ou de correction d'une validation : écrit, 5 à 500 caractères. */
export function validationReason(raw: string | null | undefined) {
  const r = (raw ?? "").trim();
  if (r.length < 5) throw new PlanningError("Motif obligatoire (5 caractères au moins) : il reste dans le journal.");
  if (r.length > 500) throw new PlanningError("Motif : 500 caractères au plus.");
  return r;
}

/** `vu` (`shiftVu`) : ce que la fenêtre affichait. Un déplacement à la souris ne l'envoie pas, il ne change qu'une chose. */
export async function updateShift(
  ctx: AccessContext,
  id: string,
  input: ShiftInput,
  dbx: DB = defaultDb,
  vu?: string | null,
) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  // Couleur et note non transmises (fenêtre rapide du planning) : on garde celles du shift (repas ajouté ≠ couleur perdue).
  const data = await resolveShift(
    ctx,
    {
      ...input,
      color: input.color === undefined ? before.color : input.color,
      note: input.note === undefined ? before.note : input.note,
    },
    dbx,
  );
  if (!shiftEncoreVu(vu, { ...before, validated: !!before.validatedAt })) {
    // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
    const memes = (Object.keys(data) as (keyof typeof data)[]).every(
      (k) => (data[k] || null) === ((before as Record<string, unknown>)[k] || null),
    );
    if (memes) return before;
    throw new ShiftChangedError(before);
  }
  const validated = !!before.validatedAt;
  // Shift validé : les nouveaux horaires deviennent ses heures réelles (absence « NV » gardée telle quelle). Mêmes jour,
  // salarié et horaires (note, couleur, repas ou tag changés seuls) : les heures réelles déjà validées restent (C02-084).
  const sameHours =
    data.employeeId === before.employeeId &&
    data.date === before.date &&
    data.startTime === before.startTime &&
    data.endTime === before.endTime &&
    data.breakMinutes === before.breakMinutes;
  const actual =
    validated && !before.noShow && data.employeeId && !sameHours
      ? { actualStart: data.startTime, actualEnd: data.endTime, actualBreakMinutes: data.breakMinutes }
      : {};
  // Plus de salarié, jour pas encore arrivé, ou « Pas venu » donné à quelqu'un d'autre : ce service n'est pas encore fait.
  const notDone =
    !data.employeeId || data.date > todayParis() || (before.noShow && data.employeeId !== before.employeeId);
  const unvalidate =
    validated && notDone
      ? {
          actualStart: null,
          actualEnd: null,
          actualBreakMinutes: null,
          ...(data.employeeId ? {} : { meals: 0 }),
          noShow: false,
          validatedAt: null,
          validatedBy: null,
        }
      : {};
  // Donné à une autre personne, à un autre jour ou plus tard : l'oubli de pointage déjà signalé ne vaut plus pour lui (C16-172).
  const newDuty =
    data.employeeId !== before.employeeId || data.date !== before.date || data.startTime > before.startTime;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.shifts)
      .set({
        ...data,
        ...actual,
        ...unvalidate,
        ...(newDuty ? { missedClockAlertAt: null } : {}),
        updatedAt: new Date(),
      })
      // Validé ou changé depuis la lecture : les heures réelles calculées plus haut ne seraient plus les bonnes.
      .where(and(eq(schema.shifts.id, id), sameVersion(before)))
      .returning();
    if (!row) throw new ShiftChangedError(await loadShift(ctx, id, tx as unknown as DB));
    await markChanged(tx, ctx, before.establishmentId, before.date);
    await markChanged(tx, ctx, data.establishmentId, data.date);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: validated ? "shift.update_validated" : "shift.update",
      entityType: "shift",
      entityId: id,
      before,
      after: row,
    });
    return row!;
  });
}

/** `vu` : le shift tel que l'écran le montrait. Changé ou validé depuis par un collègue, il n'est pas supprimé (tour 171). */
export async function deleteShift(ctx: AccessContext, id: string, dbx: DB = defaultDb, vu?: string | null) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  assertEncoreVu(vu, before);
  await dbx.transaction(async (tx) => {
    const gone = await tx
      .delete(schema.shifts)
      .where(and(eq(schema.shifts.id, id), sameVersion(before)))
      .returning({ id: schema.shifts.id });
    if (!gone.length) throw new ShiftChangedError(await loadShift(ctx, id, tx as unknown as DB));
    await markChanged(tx, ctx, before.establishmentId, before.date);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: before.validatedAt ? "shift.delete_validated" : "shift.delete",
      entityType: "shift",
      entityId: id,
      before,
    });
  });
}
