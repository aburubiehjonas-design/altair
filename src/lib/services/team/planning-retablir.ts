import { and, eq, gte, lte, or, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { MAX_REAL_BREAK_MINUTES } from "@/lib/team/emargement";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { isShiftColor } from "@/lib/team/planning";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isoDate, time, PlanningError, isUuid, todayParis } from "@/lib/services/team/planning-commun";
import { resolveShift, openPeriod, markChanged } from "@/lib/services/team/planning-shifts-commun";

/* ── Annuler / Rétablir sur la grille (audit RH du 20/12, lot 2, maquette validée par Jonas) ── */

/**
 * État complet d'un shift tel que la grille le garde pour « Annuler » : remettre cet état remet le shift exactement
 * comme avant (horaires, salarié, note, couleur, repas, et validation avec ses heures réelles).
 */
export type ShiftState = {
  id: string;
  establishmentId: string;
  employeeId: string | null;
  team: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
  note: string | null;
  color: string | null;
  meals: number;
  noShow: boolean;
  actualStart: string | null;
  actualEnd: string | null;
  actualBreakMinutes: number | null;
  validatedAt: string | null;
  validatedBy: string | null;
};

const stateCols = {
  id: schema.shifts.id,
  establishmentId: schema.shifts.establishmentId,
  employeeId: schema.shifts.employeeId,
  team: schema.shifts.team,
  date: schema.shifts.date,
  startTime: schema.shifts.startTime,
  endTime: schema.shifts.endTime,
  breakMinutes: schema.shifts.breakMinutes,
  tag: schema.shifts.tag,
  note: schema.shifts.note,
  color: schema.shifts.color,
  meals: schema.shifts.meals,
  noShow: schema.shifts.noShow,
  actualStart: schema.shifts.actualStart,
  actualEnd: schema.shifts.actualEnd,
  actualBreakMinutes: schema.shifts.actualBreakMinutes,
  validatedAt: schema.shifts.validatedAt,
  validatedBy: schema.shifts.validatedBy,
};
const toState = (r: Omit<ShiftState, "validatedAt"> & { validatedAt: Date | null }): ShiftState => ({
  ...r,
  validatedAt: r.validatedAt ? r.validatedAt.toISOString() : null,
});

/** Shifts d'un établissement sur une période (la semaine affichée), pour la mémoire « Annuler » de la grille. */
export async function shiftStates(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<ShiftState[]> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const S = schema.shifts;
  const rows = await dbx
    .select(stateCols)
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        gte(S.date, from),
        lte(S.date, to),
      ),
    );
  return rows.map(toState);
}

const stateSchema = z.object({
  id: z.string().uuid(),
  establishmentId: z.string().uuid(),
  employeeId: z.string().uuid().nullable(),
  team: z.string().trim().min(1).max(40),
  date: isoDate,
  startTime: time,
  endTime: time,
  breakMinutes: z.number().int().min(0).max(240),
  tag: z.string().max(40).nullable(),
  note: z.string().max(300).nullable(),
  color: z.string().nullable(),
  meals: z.number().int().min(0).max(3),
  noShow: z.boolean(),
  actualStart: time.nullable(),
  actualEnd: time.nullable(),
  actualBreakMinutes: z.number().int().min(0).max(MAX_REAL_BREAK_MINUTES).nullable(),
  validatedAt: z.string().datetime({ offset: true }).nullable(),
  validatedBy: z.string().uuid().nullable(),
});

type StateRow = z.output<typeof stateSchema>;
/** Même shift, champ par champ. La personne qui a validé n'est pas comparée : le serveur peut l'avoir corrigée. */
function sameState(row: typeof schema.shifts.$inferSelect | undefined, s: StateRow | undefined): boolean {
  if (!row || !s) return !row && !s;
  const { validatedAt, validatedBy: _by, ...plain } = s;
  return (
    (row.validatedAt?.getTime() ?? null) === (validatedAt ? new Date(validatedAt).getTime() : null) &&
    (Object.keys(plain) as (keyof typeof plain)[]).every((k) => row[k] === plain[k])
  );
}

/** Ce que dit une validation : qui, quand, et les heures réelles retenues. */
const validationOf = (v: unknown): string => {
  const r = v as Partial<Record<keyof StateRow, unknown>>;
  const at = r.validatedAt ? new Date(r.validatedAt as string).getTime() : null;
  return JSON.stringify([at, r.validatedBy, r.noShow, r.actualStart, r.actualEnd, r.actualBreakMinutes]);
};

/**
 * Shifts de `put` dont la validation a vraiment existé : elle est encore sur le shift, ou au journal. L'état vient du navigateur :
 * sans cette preuve, on pourrait valider des heures au nom d'un collègue ou à une autre date (C02-104, C13-120).
 */
async function provenValidations(
  ctx: AccessContext,
  put: StateRow[],
  current: { id: string }[],
  dbx: DB,
): Promise<Set<string>> {
  const asked = new Map(put.filter((p) => p.validatedAt).map((p) => [p.id, validationOf(p)]));
  const proven = new Set<string>();
  const look = (rows: unknown) => {
    for (const r of [rows].flat() as ({ id?: string } | null)[])
      if (r?.id && asked.get(r.id) === validationOf(r)) proven.add(r.id);
  };
  look(current);
  const left = [...asked.keys()].filter((id) => !proven.has(id));
  if (!left.length) return proven;
  const J = schema.auditLog;
  const told = await dbx
    .select({ before: J.before, after: J.after })
    .from(J)
    .where(
      and(
        eq(J.organizationId, ctx.organizationId),
        or(
          and(eq(J.entityType, "shift"), inArray(J.entityId, left)),
          // Suppression groupée : une seule ligne pour tous les shifts. « Annuler » suit de près.
          and(eq(J.action, "shift.bulk_delete"), gte(J.createdAt, new Date(Date.now() - 2 * 86_400_000))),
        ),
      ),
    );
  for (const t of told) {
    look(t.before);
    look(t.after);
  }
  return proven;
}

/**
 * Remet la grille dans un état mémorisé : `put` = shifts à remettre tels quels (recréés avec le même identifiant s'ils
 * ont été supprimés), `remove` = shifts créés depuis, à retirer. Mêmes gardes qu'une saisie (droits, établissement,
 * mois clos, salarié de l'établissement, fin de contrat) ; tout ou rien ; chaque shift touché est noté au journal.
 * `expect` = ce que la personne pense défaire. Un shift modifié ou validé par un collègue depuis n'est pas effacé (C12-076).
 */
export async function restoreShifts(
  ctx: AccessContext,
  establishmentId: string,
  input: { put: unknown[]; remove: string[]; expect?: unknown[] | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (input.put.length + input.remove.length > 400) throw new PlanningError("Trop de changements à annuler d'un coup.");
  const put = input.put.map((p) => stateSchema.parse(p));
  const remove = input.remove.filter(isUuid);
  if (put.some((p) => p.establishmentId !== establishmentId))
    throw new PlanningError("Ce changement concerne un autre établissement.");
  if (put.some((p) => p.color !== null && !isShiftColor(p.color))) throw new PlanningError("Couleur inconnue.");
  // Mêmes contrôles qu'un shift saisi (mois clos, salarié présent dans l'établissement, contrat terminé).
  for (const p of put) await resolveShift(ctx, { ...p, meals: p.meals }, dbx);
  const S = schema.shifts;
  const ids = [...put.map((p) => p.id), ...remove];
  const expected = input.expect ? new Map(input.expect.map((p) => stateSchema.parse(p)).map((p) => [p.id, p])) : null;
  const current = ids.length ? await dbx.select().from(S).where(inArray(S.id, ids)) : [];
  if (current.some((c) => c.organizationId !== ctx.organizationId || c.establishmentId !== establishmentId))
    throw new PlanningError("Shift introuvable.", { code: "introuvable" });
  const byId = new Map(current.map((c) => [c.id, c]));
  // Date d'origine comprise : remettre un shift ailleurs ne le retire pas d'un mois déjà clos.
  for (const id of ids) {
    const c = byId.get(id);
    if (c) await openPeriod(dbx, ctx, c.establishmentId, c.date);
  }
  const proven = await provenValidations(ctx, put, current, dbx);
  for (const p of put)
    if (p.validatedAt && !proven.has(p.id) && (!p.employeeId || p.date > todayParis()))
      throw new PlanningError("Un shift ne se valide qu'une fois le jour arrivé, avec un salarié.");
  return dbx.transaction(async (tx) => {
    let changed = 0;
    if (expected && ids.length) {
      const now = new Map(
        (await tx.select().from(S).where(inArray(S.id, ids)).orderBy(S.id).for("update")).map((r) => [r.id, r]),
      );
      const goal = new Map(put.map((p) => [p.id, p]));
      // Réponse perdue en route, puis « Annuler » touché de nouveau : tout est déjà en place.
      if (ids.every((id) => sameState(now.get(id), goal.get(id)))) return { changed };
      if (!ids.every((id) => sameState(now.get(id), expected.get(id))))
        throw new PlanningError(
          "Ces shifts ont été modifiés ou validés depuis par quelqu'un d'autre : rien n'est annulé, sa version est gardée.",
          { code: "conflit" },
        );
    }
    for (const id of remove) {
      const before = byId.get(id);
      if (!before) continue;
      await tx.delete(S).where(and(eq(S.id, id), eq(S.organizationId, ctx.organizationId)));
      await markChanged(tx, ctx, before.establishmentId, before.date);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "shift.undo",
        entityType: "shift",
        entityId: id,
        before,
      });
      changed++;
    }
    for (const p of put) {
      const before = byId.get(p.id) ?? null;
      const values = {
        ...p,
        validatedAt: !p.validatedAt ? null : proven.has(p.id) ? new Date(p.validatedAt) : new Date(),
        validatedBy: !p.validatedAt ? null : proven.has(p.id) ? p.validatedBy : ctx.userId,
      };
      const [row] = before
        ? await tx
            .update(S)
            .set({ ...values, updatedAt: new Date() })
            .where(and(eq(S.id, p.id), eq(S.organizationId, ctx.organizationId)))
            .returning()
        : await tx
            .insert(S)
            .values({ ...values, organizationId: ctx.organizationId, createdBy: ctx.userId })
            .returning();
      if (before) await markChanged(tx, ctx, before.establishmentId, before.date);
      await markChanged(tx, ctx, p.establishmentId, p.date);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "shift.undo",
        entityType: "shift",
        entityId: p.id,
        before,
        after: row,
      });
      changed++;
    }
    return { changed };
  });
}
