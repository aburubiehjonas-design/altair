/**
 * Départ oublié (tour 125) : le salarié dit son heure de départ depuis « Mes heures ». Le rappel lui demandait de la dire à son
 * responsable, sans moyen de le faire. Aucun pointage n'est créé : le responsable l'ajoute, ou non, sur la page Pointeuse.
 */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { requireEstablishment, requireOwnEstablishment } from "@/lib/services/core/scope";
import { ClockError, isoDate, parisInstant } from "@/lib/services/team/clock-commun";
import { frDay } from "@/lib/services/team/employee-commun";
import { myEmployee } from "@/lib/services/team/my-employee";
import { buildSessions, NIGHT_SERVICE_MAX_MS, parisHHMM, type ClockKind } from "@/lib/team/clock";

const ACTION = "clock.missing_out_told";
const L = schema.auditLog,
  CE = schema.clockEvents;

const inputSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  day: isoDate,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Indiquez votre heure de départ."),
});

/** Heures déjà dites, par jour et restaurant (« 2026-12-03|<id> ») : la dernière l'emporte. */
export async function toldOuts(
  organizationId: string,
  employeeId: string,
  days: readonly string[],
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  if (!days.length) return new Map();
  const rows = await dbx
    .select({ after: L.after })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.entityType, "employee"),
        eq(L.entityId, employeeId),
        eq(L.action, ACTION),
        inArray(sql`${L.after}->>'day'`, [...days]),
      ),
    )
    .orderBy(asc(L.createdAt));
  return new Map(
    rows.map((r) => {
      const a = r.after as { day: string; establishmentId: string; time: string };
      return [`${a.day}|${a.establishmentId}`, a.time];
    }),
  );
}

/** Pour le responsable : heures dites par ces salariés (départ encore manquant) pour cette journée, par salarié. */
export async function toldOutsOfDay(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  employeeIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!employeeIds.length) return new Map();
  const rows = await dbx
    .select({ employeeId: L.entityId, after: L.after })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.entityType, "employee"),
        inArray(L.entityId, [...employeeIds]),
        eq(L.action, ACTION),
        sql`${L.after}->>'day' = ${day}`,
        sql`${L.after}->>'establishmentId' = ${establishmentId}`,
      ),
    )
    .orderBy(asc(L.createdAt));
  return new Map(rows.map((r) => [r.employeeId!, (r.after as { time: string }).time]));
}

export async function tellMissingOut(
  ctx: AccessContext,
  input: z.input<typeof inputSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ day: string; time: string }> {
  assertNotAssistance((m) => new ClockError(m));
  assertPermission(ctx, "self.view");
  const v = inputSchema.parse(input);
  const me = await myEmployee(ctx, dbx);
  if (!me || me.archivedAt) throw new ClockError("Votre compte n'est relié à aucune fiche salarié.");
  await requireOwnEstablishment(ctx, me, dbx);
  const events = await dbx
    .select({ kind: CE.kind, at: CE.at })
    .from(CE)
    .where(
      and(
        eq(CE.organizationId, ctx.organizationId),
        eq(CE.employeeId, me.id),
        // Salarié prêté : le restaurant où il a pointé, prouvé par ses propres pointages.
        eq(CE.establishmentId, v.establishmentId),
        eq(CE.day, v.day),
        ne(CE.status, "annule"),
      ),
    )
    .orderBy(asc(CE.at));
  const open = buildSessions(events.map((e) => ({ kind: e.kind as ClockKind, at: e.at }))).sessions.filter(
    (s) => !s.end,
  );
  if (!open.length) throw new ClockError("Aucun départ ne manque ce jour-là : la page vient d'être mise à jour.");
  if (open.length > 1)
    throw new ClockError("Plusieurs départs manquent ce jour-là : voyez-les avec votre responsable.");
  const start = open[0]!.start;
  // Heure d'hiver, 2 h a lieu deux fois : la première suffit, le responsable précise en la saisissant.
  const at = parisInstant(v.day, v.time, "ete");
  if (at <= start || at.getTime() - start.getTime() > NIGHT_SERVICE_MAX_MS)
    throw new ClockError(`Votre départ doit être après votre arrivée, à ${parisHHMM(start).replace(":", " h ")}.`);
  if (at > now) throw new ClockError("Cette heure n'est pas encore passée.");
  await dbx.transaction(async (tx) => {
    const managers = await membersWith(tx, ctx.organizationId, "clock.manage", v.establishmentId, ctx.userId);
    if (!managers.length)
      throw new ClockError("Aucun responsable ne peut le recevoir dans ALTAIR : dites-lui votre heure de vive voix.");
    // `s` : le salarié, pour régler l'alerte dès que son départ est ajouté (notification-settle).
    const href = `/pointeuse?e=${v.establishmentId}&d=${v.day}&s=${me.id}`;
    // Heure corrigée par le salarié : seule la dernière reste à traiter.
    await settleNotifications(tx, ctx.organizationId, { kinds: ["depart_indique"], href });
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "planning",
      kind: "depart_indique",
      title: `${me.firstName} ${(me.lastName || me.birthName).toUpperCase()} indique son départ du ${frDay(v.day)} : ${v.time.replace(":", " h ")}`,
      body: `Arrivée pointée à ${parisHHMM(start).replace(":", " h ")}, départ oublié. Si l'heure est juste, touchez « Ajouter ce départ ».`,
      href,
      establishmentId: v.establishmentId,
      emailSansTelephone: true,
    });
    await settleNotifications(tx, ctx.organizationId, {
      kinds: ["depart_oublie"],
      href: `/mon-planning/heures?mois=${v.day.slice(0, 7)}`,
      userIds: [ctx.userId],
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ACTION,
      entityType: "employee",
      entityId: me.id,
      establishmentId: v.establishmentId,
      after: { day: v.day, establishmentId: v.establishmentId, time: v.time },
    });
  });
  return { day: v.day, time: v.time };
}
