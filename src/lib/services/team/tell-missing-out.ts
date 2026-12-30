/**
 * Départ oublié (tour 125) ou reprise après la pause (tour 135) : le salarié dit son heure depuis « Mes heures ». Le rappel lui demandait de la dire à son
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
import {
  buildSessions,
  forgottenDate,
  missesBreakEnd,
  NIGHT_SERVICE_MAX_MS,
  parisHHMM,
  type ClockEventLite,
  type ClockKind,
} from "@/lib/team/clock";

/** Pointage oublié que le salarié peut dire. */
export type ToldKind = "out" | "break_end";
const ACTION: Record<ToldKind, string> = {
  out: "clock.missing_out_told",
  break_end: "clock.missing_break_end_told",
};
const L = schema.auditLog,
  CE = schema.clockEvents;

const inputSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  day: isoDate,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Indiquez l'heure."),
});

/** Heures déjà dites, par jour et restaurant (« 2026-12-03|<id> ») : la dernière l'emporte. */
export async function toldOuts(
  organizationId: string,
  employeeId: string,
  days: readonly string[],
  kind: ToldKind = "out",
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
        eq(L.action, ACTION[kind]),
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

/** Pour le responsable : heures dites par ces salariés (pointage encore manquant) pour cette journée, par salarié. */
export async function toldOutsOfDay(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  employeeIds: readonly string[],
  kind: ToldKind = "out",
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
        eq(L.action, ACTION[kind]),
        sql`${L.after}->>'day' = ${day}`,
        sql`${L.after}->>'establishmentId' = ${establishmentId}`,
      ),
    )
    .orderBy(asc(L.createdAt));
  return new Map(rows.map((r) => [r.employeeId!, (r.after as { time: string }).time]));
}

type Input = z.input<typeof inputSchema>;
/** Départ oublié. */
export const tellMissingOut = (ctx: AccessContext, input: Input, now: Date = new Date(), dbx: DB = defaultDb) =>
  tell(ctx, input, "out", now, dbx);
/** Fin de pause oubliée : sans elle, tout le reste du service est compté en pause. */
export const tellMissingBreakEnd = (ctx: AccessContext, input: Input, now: Date = new Date(), dbx: DB = defaultDb) =>
  tell(ctx, input, "break_end", now, dbx);

const hm = (t: string) => t.replace(":", " h ");

async function tell(
  ctx: AccessContext,
  input: Input,
  kind: ToldKind,
  now: Date,
  dbx: DB,
): Promise<{ day: string; time: string }> {
  assertNotAssistance((m) => new ClockError(m));
  assertPermission(ctx, "self.view");
  const v = inputSchema.parse(input);
  const me = await myEmployee(ctx, dbx);
  if (!me || me.archivedAt)
    throw new ClockError("ALTAIR ne trouve pas votre fiche salarié. Demandez à votre responsable.");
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
  const { sessions } = buildSessions(events.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
  const out = kind === "out";
  const open = sessions.filter((s) => (out ? !s.end : missesBreakEnd(s)));
  // Coupure (tour 177) : le service du soir est en cours, c'est le départ du midi qui manque.
  const last = sessions.at(-1);
  const missing =
    out && open.length === 2 && last && !last.end && now.getTime() - last.start.getTime() < NIGHT_SERVICE_MAX_MS
      ? open.slice(0, 1)
      : open;
  if (!missing.length)
    throw new ClockError(
      `Aucun${out ? " départ" : "e reprise"} ne manque ce jour-là : la page vient d'être mise à jour.`,
    );
  if (missing.length > 1)
    throw new ClockError(
      `Plusieurs ${out ? "départs" : "reprises"} manquent ce jour-là : voyez-les avec votre responsable.`,
    );
  const start = missing[0]!.start;
  // Heure d'hiver, 2 h a lieu deux fois : la première suffit, le responsable précise en la saisissant.
  const date = forgottenDate(v.day, v.time, kind, events as ClockEventLite[]);
  const at = parisInstant(date, v.time, "ete");
  if (out) {
    if (at <= start || at.getTime() - start.getTime() > NIGHT_SERVICE_MAX_MS)
      throw new ClockError(`Votre départ doit être après votre arrivée, à ${hm(parisHHMM(start))}.`);
    const after = events.filter((e) => e.at > start);
    // Une pause pointée après cette heure, ou l'arrivée du service suivant : l'ordre des pointages ne tiendrait plus.
    const comeback = after.find((e) => e.kind === "in");
    if (comeback && at >= comeback.at)
      throw new ClockError(`Votre départ doit être avant votre arrivée suivante, à ${hm(parisHHMM(comeback.at))}.`);
    const pause = after.findLast((e) => e.kind !== "in" && (!comeback || e.at < comeback.at));
    if (pause && at <= pause.at)
      throw new ClockError(`Votre départ doit être après votre dernier pointage, à ${hm(parisHHMM(pause.at))}.`);
  } else {
    const pause = missing[0]!.breaks.at(-1)!;
    if (at <= pause.start || at >= pause.end)
      throw new ClockError(
        `Votre reprise doit être entre ${hm(parisHHMM(pause.start))} (début de pause) et ${hm(parisHHMM(pause.end))} (départ).`,
      );
  }
  if (at > now) throw new ClockError("Cette heure n'est pas encore passée.");
  await dbx.transaction(async (tx) => {
    const managers = await membersWith(tx, ctx.organizationId, "clock.manage", v.establishmentId, ctx.userId);
    if (!managers.length)
      throw new ClockError("Aucun responsable ne peut le recevoir dans ALTAIR : dites-lui l'heure de vive voix.");
    // `s` : le salarié, pour régler l'alerte dès que son départ est ajouté (notification-settle).
    const href = `/pointeuse?e=${v.establishmentId}&d=${v.day}&s=${me.id}`;
    // Heure corrigée par le salarié : seule la dernière reste à traiter.
    const alert = out ? "depart_indique" : "reprise_indiquee";
    await settleNotifications(tx, ctx.organizationId, { kinds: [alert], href });
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "planning",
      kind: alert,
      title: `${me.firstName} ${(me.lastName || me.birthName).toUpperCase()} indique ${out ? "son départ" : "sa reprise après la pause"} du ${frDay(v.day)} : ${hm(v.time)}`,
      body: out
        ? `Arrivée pointée à ${hm(parisHHMM(start))}, départ oublié. Si l'heure est juste, touchez « Ajouter ce départ ».`
        : `Pause commencée à ${hm(parisHHMM(missing[0]!.breaks.at(-1)!.start))}, fin oubliée. Si l'heure est juste, touchez « Ajouter cette reprise ».`,
      href,
      establishmentId: v.establishmentId,
      emailSansTelephone: true,
    });
    if (out)
      await settleNotifications(tx, ctx.organizationId, {
        kinds: ["depart_oublie"],
        href: `/mon-planning/heures?mois=${v.day.slice(0, 7)}`,
        userIds: [ctx.userId],
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ACTION[kind],
      entityType: "employee",
      entityId: me.id,
      establishmentId: v.establishmentId,
      after: { day: v.day, establishmentId: v.establishmentId, time: v.time },
    });
  });
  return { day: v.day, time: v.time };
}
