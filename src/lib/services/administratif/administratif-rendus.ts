/**
 * Administratif › Registre de sécurité (audit 360°, chantier 06, tour 78) : un équipement remis à un salarié puis rendu (C06-213).
 * Avant, « à récupérer » restait écrit pour toujours après un départ. Le registre lui-même ne change pas : le retour s'écrit
 * dans le journal, et la dernière écriture compte.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { isCalendarDay } from "@/lib/format/date-heure";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { RegisterError } from "@/lib/services/compliance/registers-commun";
import { correctRegisterEntry } from "@/lib/services/compliance/registers-corrections";

const G = schema.auditLog,
  R = schema.registerEntries,
  E = schema.employees;
const ACTION = "register.returned";

/** Jour de retour des équipements rendus. L'appelant a vérifié les droits. */
export async function returnedGear(
  organizationId: string,
  ids: readonly string[],
  dbx: Pick<DB, "select">,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const rows = await dbx
    .select({ id: G.entityId, on: sql<string | null>`${G.after}->>'returnedOn'` })
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.entityType, "register_entry"),
        inArray(G.entityId, [...ids]),
        eq(G.action, ACTION),
      ),
    )
    .orderBy(asc(G.createdAt), asc(G.id));
  for (const r of rows) {
    if (r.on) out.set(r.id!, r.on);
    else out.delete(r.id!);
  }
  return out;
}

/** Équipement rendu ce jour-là, ou retour noté par erreur (`null`). */
export async function markGearReturned(
  ctx: AccessContext,
  id: string,
  day: string | null,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `equipement-rendu:${id}`);
    const t = tx as unknown as DB;
    const [row] = await t
      .select({
        establishmentId: R.establishmentId,
        worksAt: E.establishmentId,
        performedOn: R.performedOn,
        cancelledAt: R.cancelledAt,
      })
      .from(R)
      .leftJoin(E, eq(E.id, R.employeeId))
      .where(and(sql`${R.id}::text = ${id}`, eq(R.organizationId, ctx.organizationId), eq(R.kind, "epi")));
    if (!row) throw new RegisterError("Équipement introuvable.", { code: "introuvable" });
    // Le salarié a changé de restaurant : celui où il travaille reçoit l'équipement, sans accès à l'ancien (C06-379).
    const here = row.worksAt && canAccessEstablishment(ctx, row.worksAt) ? row.worksAt : row.establishmentId;
    await requireEstablishment(ctx, here, t);
    if (row.cancelledAt) throw new RegisterError("Cette ligne est annulée.");
    if (day !== null) {
      if (!isCalendarDay(day)) throw new RegisterError("Date incomplète : choisissez le jour, le mois et l'année.");
      if (day > today) throw new RegisterError("La date de retour ne peut pas être dans le futur.");
      if (day < row.performedOn) throw new RegisterError("La date de retour est avant la remise.");
    }
    const before = (await returnedGear(ctx.organizationId, [id], t)).get(id) ?? null;
    if (before === day) return;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ACTION,
      entityType: "register_entry",
      entityId: id,
      before: { returnedOn: before },
      after: { returnedOn: day },
    });
  });
}

/**
 * Corrige une remise. Une ligne corrigée est remplacée par une autre : si l'équipement a été noté comme rendu pendant que la
 * page était ouverte, son retour resterait sur l'ancienne et il redeviendrait « à récupérer » (C06-286).
 */
export async function correctGear(
  ctx: AccessContext,
  id: string,
  input: Parameters<typeof correctRegisterEntry>[2],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `equipement-rendu:${id}`);
    const t = tx as unknown as DB;
    if ((await returnedGear(ctx.organizationId, [id], t)).has(id))
      throw new RegisterError("Cet équipement est noté comme rendu : annulez d'abord son retour, puis corrigez-le.");
    return correctRegisterEntry(ctx, id, input, today, t);
  });
}

/**
 * Équipements qu'un salarié n'a pas encore rendus, pour les lui demander à son départ (C06-215). Rien n'est lu sans le droit de
 * gérer le registre : la fiche du salarié s'ouvre aussi à des comptes qui ne l'ont pas.
 */
export async function gearToReturn(
  ctx: AccessContext,
  employeeId: string,
  dbx: DB = defaultDb,
): Promise<{ titles: string[]; establishmentId: string } | null> {
  if (!hasPermission(ctx, "compliance.manage")) return null;
  const rows = await dbx
    .select({ id: R.id, establishmentId: E.establishmentId, notedAt: R.establishmentId, title: R.title })
    .from(R)
    .innerJoin(E, eq(E.id, R.employeeId))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        sql`${R.employeeId}::text = ${employeeId}`,
        eq(R.kind, "epi"),
        isNull(R.cancelledAt),
      ),
    )
    .orderBy(asc(R.performedOn), asc(R.createdAt));
  // Il les rend là où il travaille ; qui n'a accès qu'à l'ancien restaurant garde le lien vers son registre (C06-379).
  const mine = rows.flatMap((r) => {
    const at = [r.establishmentId, r.notedAt].find((id) => canAccessEstablishment(ctx, id));
    return at ? [{ id: r.id, title: r.title, establishmentId: at }] : [];
  });
  const back = await returnedGear(
    ctx.organizationId,
    mine.map((r) => r.id),
    dbx,
  );
  const held = mine.filter((r) => !back.has(r.id));
  // Remis dans deux restaurants : le lien mène au dernier.
  const last = held.at(-1);
  return last ? { titles: [...new Set(held.map((r) => r.title))], establishmentId: last.establishmentId } : null;
}
