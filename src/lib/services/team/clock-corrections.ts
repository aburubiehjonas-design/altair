import { and, eq, isNotNull, ne } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { tellPunchCorrected } from "@/lib/services/team/alertes-salarie";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { forgottenDate, opensEarly, type ClockEventLite, type ClockKind } from "@/lib/team/clock";
import { motifSaisi } from "@/lib/format/motif";
import {
  kindSchema,
  isoDate,
  ClockError,
  loadEmployee,
  parisInstant,
  loadEvent,
  dayEvents,
  isOpener,
} from "@/lib/services/team/clock-commun";

const manualSchema = z.object({
  employeeId: z.string().uuid("Salarié obligatoire"),
  /** Établissement où le salarié a travaillé (salarié prêté) ; par défaut, le sien. */
  establishmentId: z.string().uuid("Établissement invalide").optional(),
  kind: kindSchema,
  day: isoDate,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM"),
  reason: z.string().trim().min(3, "Motif obligatoire (3 caractères au moins)").max(300),
  /** Nuit du passage à l'heure d'hiver : la 1re (été, avant) ou la 2e (hiver, après) fois. */
  dst: z.enum(["ete", "hiver"]).optional(),
});

/**
 * Où enregistrer un pointage saisi à la main. Salarié prêté : dans l'établissement demandé, s'il y a un shift ce jour-là
 * (sinon ses heures partiraient dans son restaurant habituel et sa journée resterait « sans pointage » là où il a travaillé).
 */
async function manualTarget(
  ctx: AccessContext,
  v: { employeeId: string; establishmentId?: string; day: string },
  dbx: DB,
) {
  if (v.establishmentId) {
    await requireEstablishment(ctx, v.establishmentId, dbx);
    const [e] = await dbx
      .select()
      .from(schema.employees)
      .where(and(eq(schema.employees.id, v.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
    if (!e) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
    if (e.establishmentId === v.establishmentId) return { e, establishmentId: v.establishmentId };
    const [loan] = await dbx
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.employeeId, e.id),
          eq(schema.shifts.establishmentId, v.establishmentId),
          eq(schema.shifts.date, v.day),
        ),
      )
      .limit(1);
    if (!loan) throw new ClockError("Ce salarié n'a pas de shift dans cet établissement ce jour-là.");
    return { e, establishmentId: v.establishmentId };
  }
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  return { e, establishmentId: e.establishmentId };
}

/**
 * Pointage changé après la validation des heures (AP-104) : elles ne bougent pas toutes seules, le responsable doit le savoir.
 * Avant, un pointage hors ligne accepté le lendemain du report automatique ne changeait rien, sans un mot.
 */
export async function validatedHoursNotice(
  ctx: AccessContext,
  e: { employeeId: string; establishmentId: string; day: string },
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "clock.manage");
  const [s] = await dbx
    .select({ id: schema.shifts.id })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, e.establishmentId),
        eq(schema.shifts.employeeId, e.employeeId),
        eq(schema.shifts.date, e.day),
        isNotNull(schema.shifts.validatedAt),
      ),
    )
    .limit(1);
  return s
    ? " Les heures de cette journée sont déjà validées et n'ont pas changé : rouvrez le shift dans Émargement pour les reprendre."
    : "";
}

/** Pointage oublié, saisi par un responsable avec un motif. */
export async function addManualEvent(
  ctx: AccessContext,
  input: z.input<typeof manualSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  const v = manualSchema.parse(input);
  const { e, establishmentId } = await manualTarget(ctx, v, dbx);
  const kind = v.kind as ClockKind;
  const events = await dayEvents(ctx, establishmentId, [v.day], dbx, e.id);
  const opener =
    kind === "in" && opensEarly(v.time) && (await isOpener(ctx, establishmentId, e.id, v.day, dbx, v.time));
  const at = parisInstant(
    forgottenDate(v.day, v.time, kind, events as ClockEventLite[], { opener, now }),
    v.time,
    v.dst,
  );
  if (at > now) throw new ClockError("Un pointage ne se saisit pas à l'avance.");
  // Mois clos (FIN-004) : les pointages d'un mois clôturé ne bougent plus (ils comptent dans sa masse salariale).
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, v.day, (m) => new ClockError(m));
  return dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      establishmentId,
      employeeId: e.id,
      kind: v.kind,
      at,
      day: v.day,
      source: "manuel",
      status: "ok",
      reason: v.reason,
      createdBy: ctx.userId,
    };
    const deja = await dejaSaisi(tx, schema.clockEvents, `clock:${e.id}`, saisie);
    if (deja) return deja;
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        ...saisie,
        reviewedBy: ctx.userId,
        reviewedAt: now,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.manual",
      entityType: "clock_event",
      entityId: row!.id,
      after: row,
    });
    await tellPunchCorrected(tx, ctx, { employeeId: e.id, day: v.day });
    return row!;
  });
}

export async function cancelEvent(
  ctx: AccessContext,
  id: string,
  reason: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  const before = await loadEvent(ctx, id, dbx);
  if (before.status === "annule") throw new ClockError("Pointage déjà annulé.");
  await assertPeriodOpen(dbx, ctx.organizationId, before.establishmentId, before.day, (m) => new ClockError(m));
  const r = motifSaisi(reason);
  if (r.length < 3) throw new ClockError("Motif obligatoire (3 caractères au moins).");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.clockEvents)
      .set({ status: "annule", cancelReason: r.slice(0, 300), reviewedBy: ctx.userId, reviewedAt: now })
      .where(and(eq(schema.clockEvents.id, id), ne(schema.clockEvents.status, "annule")))
      .returning();
    if (!row) throw new ClockError("Pointage déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.cancel",
      entityType: "clock_event",
      entityId: id,
      before,
      after: row,
    });
    await tellPunchCorrected(tx, ctx, before);
  });
  return before;
}

/** Valide un pointage fait hors ligne : il compte alors dans les heures. */
export async function approveEvent(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  const before = await loadEvent(ctx, id, dbx);
  if (before.status !== "a_valider") throw new ClockError("Ce pointage n'attend pas de validation.");
  await assertPeriodOpen(dbx, ctx.organizationId, before.establishmentId, before.day, (m) => new ClockError(m));
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.clockEvents)
      .set({ status: "ok", reviewedBy: ctx.userId, reviewedAt: now })
      .where(and(eq(schema.clockEvents.id, id), eq(schema.clockEvents.status, "a_valider")))
      .returning();
    if (!row) throw new ClockError("Ce pointage n'attend pas de validation.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.approve",
      entityType: "clock_event",
      entityId: id,
      before,
      after: row,
    });
  });
  return before;
}
