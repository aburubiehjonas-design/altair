/**
 * « À faire maintenant » (v0.383, lot A) : les tâches HACCP du jour dans l'ordre où l'équipe doit les faire, les heures
 * des tournées de relevés de l'établissement, et le rappel le jour même au responsable quand une tâche a dépassé son heure.
 * Avant ce lot, un oubli n'était signalé que le lendemain (action corrective de la passe HACCP).
 */
import { reglagesJour } from "@/lib/services/haccp/reglages-jour";
import { organisationOuverte } from "@/lib/services/core/access";
import { aLieu } from "@/lib/format/lieu";
import { serviceDayIs, serviceDayOf, serviceTimeOf } from "@/lib/db/service-day";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { cleaningDueNow, eveningPassDue } from "@/lib/haccp/rules";
import { buildNowList, isHHMM, normalizeTimes, tasksToAlert, type NowTask } from "@/lib/haccp/now";
import { addClosure, addOpenDay, type Closure } from "@/lib/haccp/opening";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { writeAudit } from "@/lib/services/core/audit";
import { openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { dispatchNotification, settleNotifications, unreadReminders } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { eveningServiceOn } from "@/lib/services/haccp/evening-service";

const S = schema.haccpDaySettings;

/** Rappel par défaut : 30 minutes après l'heure limite. */
export const DEFAULT_ALERT_AFTER = 30;
export const ALERT_CHOICES = [15, 30, 60, 120] as const;

export type DaySettings = {
  readingTimes: string[];
  alertAfterMinutes: number | null;
  closedWeekdays: number[] | null;
  /** Fermetures exceptionnelles (HACCP-01), triées. */
  closures: Closure[];
  defaultDueBy: string | null;
  witnessSamples: boolean;
  saved: boolean;
};

async function readSettings(dbx: DB, establishmentId: string): Promise<DaySettings> {
  const r = await reglagesJour(dbx, establishmentId);
  return r
    ? {
        readingTimes: normalizeTimes(r.readingTimes ?? []),
        alertAfterMinutes: r.alertAfterMinutes,
        closedWeekdays: Array.isArray(r.closedWeekdays) ? r.closedWeekdays : null,
        closures: Array.isArray(r.closures) ? r.closures : [],
        defaultDueBy: r.defaultDueBy && isHHMM(r.defaultDueBy) ? r.defaultDueBy : null,
        witnessSamples: r.witnessSamples,
        saved: true,
      }
    : {
        readingTimes: [],
        alertAfterMinutes: DEFAULT_ALERT_AFTER,
        closedWeekdays: null,
        closures: [],
        defaultDueBy: null,
        witnessSamples: false,
        saved: false,
      };
}

export async function getHaccpDaySettings(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<DaySettings> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return readSettings(dbx, establishmentId);
}

const settingsSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  readingTimes: z.array(z.string().trim()).max(4, "Quatre heures de relevé au plus."),
  alertAfterMinutes: z.number().int().min(0).max(240).nullable(),
  /** H-20 : heure limite des tâches sans heure ; absente = inchangée, "" = 15:00 par défaut. */
  defaultDueBy: z.string().trim().optional(),
});

export async function saveHaccpDaySettings(
  ctx: AccessContext,
  input: z.input<typeof settingsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const data = settingsSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const typed = data.readingTimes.filter((t) => t !== "");
  if (typed.some((t) => !isHHMM(t))) throw new HaccpError("Heure invalide : écrivez-la au format 11:00.");
  const readingTimes = normalizeTimes(typed);
  if (data.defaultDueBy && !isHHMM(data.defaultDueBy))
    throw new HaccpError("Heure invalide : écrivez-la au format 15:00.");
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(S).where(eq(S.establishmentId, data.establishmentId));
    const values = {
      readingTimes,
      alertAfterMinutes: data.alertAfterMinutes,
      ...(data.defaultDueBy === undefined ? {} : { defaultDueBy: data.defaultDueBy || null }),
      updatedBy: ctx.userId,
      updatedAt: new Date(),
    };
    const [row] = await tx
      .insert(S)
      .values({ establishmentId: data.establishmentId, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({ target: S.establishmentId, set: values })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp_day_settings.save",
      entityType: "haccp_day_settings",
      entityId: data.establishmentId,
      before: before ?? null,
      after: row,
    });
    return row!;
  });
}

/** Jours de fermeture habituels (H-06) : null rend la décision au planning. */
export async function saveClosedWeekdays(
  ctx: AccessContext,
  establishmentId: string,
  closed: number[] | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const days =
    closed === null ? null : [...new Set(closed)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (days && days.length === 7) throw new HaccpError("Au moins un jour d'ouverture par semaine.");
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(S).where(eq(S.establishmentId, establishmentId));
    const [row] = await tx
      .insert(S)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        closedWeekdays: days,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: { closedWeekdays: days, updatedBy: ctx.userId, updatedAt: new Date() },
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp_day_settings.closed_days",
      entityType: "haccp_day_settings",
      entityId: establishmentId,
      before: before ?? null,
      after: row,
    });
    return row!;
  });
}

/** Fermetures exceptionnelles (HACCP-01) : congés, travaux, jour férié ; rien n'est attendu ni rappelé ces jours-là. */
export async function saveClosure(
  ctx: AccessContext,
  establishmentId: string,
  input: { from: string; to: string; label?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return changeClosures(ctx, establishmentId, "haccp_day_settings.closure_add", dbx, (list) => {
    try {
      return addClosure(list, { from: input.from, to: input.to, label: input.label ?? null });
    } catch (e) {
      throw new HaccpError(e instanceof Error ? e.message : "Fermeture invalide.");
    }
  });
}

export async function removeClosure(ctx: AccessContext, establishmentId: string, from: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return changeClosures(ctx, establishmentId, "haccp_day_settings.closure_remove", dbx, (list) =>
    list.filter((c) => c.from !== from),
  );
}

async function changeClosures(
  ctx: AccessContext,
  establishmentId: string,
  action: string,
  dbx: DB,
  change: (list: Closure[]) => Closure[],
) {
  return dbx.transaction(async (tx) => {
    // Ligne créée puis tenue avant la lecture (C12-053) : deux fermetures ajoutées en même temps restent toutes les deux.
    await tx
      .insert(S)
      .values({ establishmentId, organizationId: ctx.organizationId, updatedBy: ctx.userId })
      .onConflictDoNothing();
    const [before] = await tx.select().from(S).where(eq(S.establishmentId, establishmentId)).for("update");
    const closures = change(Array.isArray(before?.closures) ? before.closures : []);
    const [row] = await tx
      .insert(S)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        closures,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: { closures, updatedBy: ctx.userId, updatedAt: new Date() },
        where: eq(S.organizationId, ctx.organizationId),
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action,
      entityType: "haccp_day_settings",
      entityId: establishmentId,
      before: { closures: before?.closures ?? [] },
      after: { closures },
    });
    return row!;
  });
}

/** Plats témoins (H-17) : option de l'établissement (traiteur, banquets), cachée par défaut. */
export async function saveWitnessSamples(
  ctx: AccessContext,
  establishmentId: string,
  on: boolean,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(S).where(eq(S.establishmentId, establishmentId));
    const [row] = await tx
      .insert(S)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        witnessSamples: on,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: { witnessSamples: on, updatedBy: ctx.userId, updatedAt: new Date() },
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp_day_settings.witness_samples",
      entityType: "haccp_day_settings",
      entityId: establishmentId,
      before: before ?? null,
      after: row,
    });
    return row!;
  });
}

/**
 * « On est ouvert aujourd'hui » (H-06) : n'importe quel membre de l'équipe qui enregistre l'HACCP (tablette comprise) rouvre
 * la journée quand le planning ou les jours de fermeture la disent fermée. Vaut pour ce jour seulement.
 */
export async function markOpenToday(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = serviceDay(now);
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(S).where(eq(S.establishmentId, establishmentId)).for("update");
    // HACCP-02 : chaque jour rouvert est gardé (l'ancienne date unique était écrasée, l'historique changeait après coup).
    const openDays = addOpenDay(before?.openDays, today);
    const [row] = await tx
      .insert(S)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        openOn: today,
        openDays,
        updatedBy: ctx.userId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: { openOn: today, openDays, updatedBy: ctx.userId, updatedAt: now },
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp_day_settings.open_today",
      entityType: "haccp_day_settings",
      entityId: establishmentId,
      before: before ?? null,
      after: row,
    });
    return row!;
  });
}

/** Lecture sans contexte d'accès : appelée après les contrôles (page) ou par le planificateur (toutes organisations). */
async function computeNow(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  now: Date,
  query: string,
): Promise<{ open: boolean; settings: DaySettings; tasks: NowTask[]; nowHHMM: string; doneToday: number }> {
  // Journée de service (4 h à 4 h) : à 0 h 30, l'écran montre encore la fermeture de la veille.
  const today = serviceDay(now),
    nowHHMM = serviceHHMM(now);
  const E = schema.equipment,
    R = schema.temperatureReadings,
    T = schema.cleaningTasks,
    Z = schema.cleaningZones,
    C = schema.cleaningRecords;
  const CT = schema.checklistTemplates,
    CR = schema.checklistRuns,
    RC = schema.receptionControls,
    PO = schema.purchaseOrders;
  const [settings, open, equip, readings, tasks, templates, [deliv], [ctrl], hasEvening] = await Promise.all([
    readSettings(dbx, establishmentId),
    openOnDay(dbx, establishmentId, today),
    dbx
      .select({
        id: E.id,
        name: E.name,
        kind: E.kind,
        perDay: E.readingsPerDay,
        since: sql<
          string | null
        >`case when ${serviceDayOf(E.createdAt)} = ${today}::date then ${serviceTimeOf(E.createdAt)} end`,
      })
      .from(E)
      .where(
        and(
          eq(E.organizationId, organizationId),
          eq(E.establishmentId, establishmentId),
          eq(E.tempTracked, true),
          isNull(E.archivedAt),
        ),
      )
      .orderBy(E.position, E.name),
    dbx
      .select({
        id: R.equipmentId,
        n: sql<number>`count(*)::int`,
        times: sql<string[]>`array_agg(${serviceTimeOf(R.readAt)}::text)`,
      })
      .from(R)
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.establishmentId, establishmentId),
          isNull(R.cancelledAt),
          serviceDayIs(R.readAt, today),
          countsAsRound(R),
        ),
      )
      .groupBy(R.equipmentId),
    dbx
      .select({
        id: T.id,
        name: T.name,
        zone: Z.name,
        freq: T.frequency,
        dueBy: T.dueBy,
        method: T.method,
        since: sql<
          string | null
        >`case when ${serviceDayOf(T.createdAt)} = ${today}::date then ${serviceTimeOf(T.createdAt)} end`,
        lastAt: sql<
          string | null
        >`(select ${serviceDayOf(sql`max(c.done_at)`)}::text || ' ' || ${serviceTimeOf(sql`max(c.done_at)`)} from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null)`,
      })
      .from(T)
      .innerJoin(Z, eq(Z.id, T.zoneId))
      .where(
        and(
          eq(T.organizationId, organizationId),
          eq(Z.establishmentId, establishmentId),
          isNull(T.archivedAt),
          isNull(Z.archivedAt),
        ),
      )
      .orderBy(Z.position, T.position, T.name),
    // « checklist_templates"."id » écrit en entier : même raison que ci-dessous.
    dbx
      .select({
        id: CT.id,
        name: CT.name,
        dueBy: CT.dueBy,
        since: sql<
          string | null
        >`case when ${serviceDayOf(CT.createdAt)} = ${today}::date then ${serviceTimeOf(CT.createdAt)} end`,
        done: sql<number>`(select count(*)::int from ${CR} r where r.template_id = "checklist_templates"."id" and r.cancelled_at is null and ${serviceDayIs(sql`r.done_at`, today)})`,
      })
      .from(CT)
      .where(and(eq(CT.organizationId, organizationId), eq(CT.establishmentId, establishmentId), isNull(CT.archivedAt)))
      .orderBy(CT.position, CT.name),
    // Mêmes livraisons attendues que l'accueil HACCP (v0.263) : bons envoyés ou confirmés au jour prévu, reçus au jour de réception.
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(PO)
      .where(
        and(
          eq(PO.organizationId, organizationId),
          eq(PO.establishmentId, establishmentId),
          isNull(PO.cancelledAt),
          sql`${PO.status} IN ('sent', 'confirmed', 'received')`,
          sql`(CASE WHEN ${PO.status} = 'received' THEN ${PO.receivedDate} ELSE ${PO.expectedDate} END) = ${today}::date`,
        ),
      ),
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(RC)
      .where(
        and(
          eq(RC.organizationId, organizationId),
          eq(RC.establishmentId, establishmentId),
          isNull(RC.cancelledAt),
          serviceDayIs(RC.receivedAt, today),
        ),
      ),
    eveningServiceOn(dbx, organizationId, establishmentId, today),
  ]);
  const count = new Map(readings.map((r) => [r.id, Number(r.n)]));
  const times = new Map(readings.map((r) => [r.id, r.times]));
  const list = buildNowList({
    nowHHMM,
    query,
    readingTimes: settings.readingTimes,
    defaultDueBy: settings.defaultDueBy,
    equipment: equip.map((e) => ({ ...e, todayCount: count.get(e.id) ?? 0, readTimes: times.get(e.id) ?? [] })),
    cleaning: tasks
      .filter((t) => cleaningDueNow(t.freq, t.lastAt, today, nowHHMM, hasEvening))
      .map((t) => ({
        id: t.id,
        name: t.name,
        zone: t.zone,
        dueBy: t.dueBy,
        method: t.method,
        since: t.since,
        evening: eveningPassDue(t.freq, t.lastAt, today, nowHHMM, hasEvening),
      })),
    checklists: templates.map((t) => ({
      id: t.id,
      name: t.name,
      dueBy: t.dueBy,
      doneToday: Number(t.done) > 0,
      since: t.since,
    })),
    deliveries: { expected: Number(deliv?.n ?? 0), controlled: Number(ctrl?.n ?? 0) },
  });
  // H-23 : ce qui est déjà fait aujourd'hui (écran « Tout est fait »).
  const doneToday =
    readings.reduce((n, r) => n + Number(r.n), 0) +
    tasks.filter((t) => t.lastAt?.slice(0, 10) === today).length +
    templates.filter((t) => Number(t.done) > 0).length +
    Number(ctrl?.n ?? 0);
  return { open, settings, tasks: list, nowHHMM, doneToday };
}

export type HaccpNow = {
  open: boolean;
  nowHHMM: string;
  tasks: NowTask[];
  late: number;
  settings: DaySettings;
  doneToday: number;
};

export async function haccpNow(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<HaccpNow> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await computeNow(dbx, ctx.organizationId, establishmentId, now, `?e=${establishmentId}`);
  return { ...r, late: r.open ? r.tasks.filter((t) => t.state === "en_retard").length : 0 };
}

/**
 * Passe du planificateur (toutes les 15 minutes) : pour chaque établissement ouvert aujourd'hui, les tâches HACCP dont
 * l'heure limite est dépassée du délai choisi sont rappelées une seule fois aux responsables HACCP de l'établissement
 * (cloche, et téléphone ou e-mail selon leurs préférences). Rien n'est enregistré à la place de l'équipe.
 */
export async function runHaccpLateAlerts(
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ sent: number; establishments: number }> {
  const today = serviceDay(now);
  const E = schema.establishments,
    A = schema.haccpLateAlerts;
  // Colonnes écrites en entier : sur une seule table, Drizzle ne préfixe pas les colonnes (la sous-requête les confondrait).
  // Société ouverte (C16-167). Établissements qui ont au moins un équipement suivi, un poste de nettoyage ou une liste de contrôle.
  const ests = await dbx.select({ id: E.id, org: E.organizationId, name: E.name }).from(E)
    .where(sql`${organisationOuverte(E.organizationId)} and (
    exists (select 1 from ${schema.equipment} q where q.establishment_id = "establishments"."id" and q.temp_tracked and q.archived_at is null)
    or exists (select 1 from ${schema.cleaningZones} z where z.establishment_id = "establishments"."id" and z.archived_at is null)
    or exists (select 1 from ${schema.checklistTemplates} t where t.establishment_id = "establishments"."id" and t.archived_at is null))`);
  const suite = chacun("HACCP en retard");
  // C07-225 : dernier frigo, dernière zone ou dernière liste retiré. Plus rien n'est à faire ici, et cette passe n'y revenait
  // pas : le rappel du jour restait « non lu ».
  const suivis = new Set(ests.map((e) => e.id));
  for (const w of await unreadReminders(dbx, "haccp_en_retard", now))
    if (w.est && w.href && !suivis.has(w.est))
      await suite.essayer(`établissement ${w.est}`, () =>
        settleNotifications(dbx, w.org, { kinds: ["haccp_en_retard"], href: w.href!, serviceDay: today }),
      );
  let sent = 0,
    touched = 0;
  for (const e of ests) {
    await suite.essayer(`établissement ${e.id}`, async () => {
      const r = await computeNow(dbx, e.org, e.id, now, `?e=${e.id}`);
      const href = `/haccp?e=${e.id}`;
      const settleToday = () =>
        settleNotifications(dbx, e.org, { kinds: ["haccp_en_retard"], href, serviceDay: today });
      // Fermeture notée après le rappel (C16-280) : plus rien n'est attendu aujourd'hui, il ne reste pas « non lu ».
      if (!r.open) {
        await settleToday();
        return;
      }
      const lateKeys = new Set(r.tasks.filter((t) => t.state === "en_retard").map((t) => t.key));
      const marks = await dbx
        .select({ id: A.id, k: A.taskKey })
        .from(A)
        .where(
          and(
            eq(A.establishmentId, e.id),
            eq(A.day, today),
            sql`${A.taskKey} ~ '^(releve|nettoyage|liste|reception)(:|$)'`,
          ),
        );
      // Tâche faite depuis son rappel (C16-281) : la marque tombe. Si l'enregistrement est annulé plus tard, elle est de nouveau
      // en retard et se rappelle ; avant, son rappel était classé « lu » et plus personne ne l'apprenait de la journée.
      const done = marks.filter((m) => !lateKeys.has(m.k));
      if (done.length)
        await dbx.delete(A).where(
          inArray(
            A.id,
            done.map((m) => m.id),
          ),
        );
      const due = tasksToAlert(r.tasks, r.nowHHMM, r.settings.alertAfterMinutes);
      if (!due.length) {
        // Tâches rattrapées : le rappel du jour n'est plus « non lu ». Celui d'un jour passé reste, rien ne l'a rattrapé.
        if (!lateKeys.size) await settleToday();
        return;
      }
      const already = new Set(marks.map((m) => m.k));
      const fresh = due.filter((t) => !already.has(t.key));
      if (!fresh.length) return;
      let told = 0;
      // Marque et alerte ensemble (C12-027), et rien si personne ne la reçoit (C16-207) : elle repart à la passe suivante.
      const reached = await ifSomeoneTold(dbx, async (tx) => {
        const inserted = await tx
          .insert(A)
          .values(
            fresh.map((t) => ({
              organizationId: e.org,
              establishmentId: e.id,
              day: today,
              taskKey: t.key,
              title: t.title,
            })),
          )
          .onConflictDoNothing()
          .returning({ k: A.taskKey });
        const keys = new Set(inserted.map((x) => x.k));
        const items = fresh.filter((t) => keys.has(t.key));
        if (!items.length) return false;
        const users = await membersWith(tx, e.org, "haccp.manage", e.id);
        // Le rappel dit tout ce qui reste en retard, la nouveauté d'abord, et remplace celui d'avant : un restaurant qui ne
        // remplit rien gardait six rappels « non lus » par jour, un par heure limite.
        const isNew = new Set(items.map((t) => t.key));
        const all = [...items, ...due.filter((t) => !isNew.has(t.key))];
        const others = all.length - 1;
        const title =
          items.length === 1
            ? `HACCP en retard ${aLieu(e.name)} : ${items[0]!.title}${others ? ` et ${others} autre${others > 1 ? "s" : ""}` : ""}`
            : `HACCP en retard ${aLieu(e.name)} : ${all.length} tâches`;
        const by = (t: (typeof all)[number]) => (t.kind === "releve" ? undefined : t.dueBy?.replace(":", " h "));
        // Une seule tâche : le titre la nomme déjà, le texte répétait la même chose (C16-136).
        const only = by(all[0]!);
        const body = others
          ? all.map((t) => (by(t) ? `${t.title} (${by(t)})` : t.title)).join(" · ")
          : `${only ? `À faire avant ${only}, pas` : "Pas"} encore noté. Touchez pour ouvrir la page HACCP.`;
        await settleNotifications(tx, e.org, { kinds: ["haccp_en_retard"], href, serviceDay: today, userIds: users });
        const r = await dispatchNotification(tx, e.org, users, {
          category: "hygiene",
          kind: "haccp_en_retard",
          title,
          body,
          href,
        });
        mustReach(r);
        told = items.length;
        return true;
      });
      if (!reached) return;
      touched++;
      sent += told;
    });
  }
  suite.conclure();
  return { sent, establishments: touched };
}
