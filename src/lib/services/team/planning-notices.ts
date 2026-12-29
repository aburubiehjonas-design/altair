/**
 * Alerte « mon planning a changé » (v0.395, lot RH E, regard du salarié).
 *
 * À chaque publication, la version envoyée à chaque salarié est gardée (`planning_notices`). Quand le responsable modifie
 * ensuite une semaine déjà publiée sans la republier, le planificateur compare, au plus tôt 10 minutes après la dernière
 * modification, le planning du moment à cette version : chaque salarié dont LES horaires ont changé (jour ajouté, retiré ou
 * modifié) reçoit une seule alerte (cloche, push, e-mail selon ses préférences ; e-mail de la fiche s'il n'a pas de compte et
 * que la boîte de l'organisation est reliée). Pas de SMS, pas de messagerie entre membres. Seules les semaines publiées pour
 * son équipe et pas encore terminées sont suivies.
 */
import { aLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, inArray, isNotNull, isNull, like, lte, ne, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { allFor } from "@/lib/db/concurrency";
import { planningMail, planningWithdrawnMail } from "@/lib/mail/messages";
import { parisHHMM } from "@/lib/team/clock";
import { addDays, fmtHours, mondayOf, workedMinutes } from "@/lib/team/planning";
import {
  NOTICE_QUIET_MINUTES,
  changedDays,
  changesLabel,
  firstShiftLabel,
  weekLines,
  type NoticeLine,
} from "@/lib/team/planning-notices";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { authorOrTeam } from "@/lib/services/core/notification-reglages";
import { enqueueMail, teamMailConfig, type MailConfig } from "@/lib/services/core/mail";
import { writeAudit } from "@/lib/services/core/audit";
import { nightDays, untilMorning } from "@/lib/notify/priority";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Employee = typeof schema.employees.$inferSelect;
type Shift = typeof schema.shifts.$inferSelect;
type Absence = typeof schema.planningAbsences.$inferSelect;
const NT = schema.planningNotices;

/** Version envoyée (ou de référence) du planning d'un salarié pour une semaine. */
export async function saveNotice(
  dbx: DB | Tx,
  o: {
    organizationId: string;
    establishmentId: string;
    employeeId: string;
    monday: string;
    lines: NoticeLine[];
    changedDays: string[];
  },
) {
  const set = {
    lines: o.lines,
    changedDays: o.changedDays,
    notifiedAt: new Date(),
  };
  await dbx
    .insert(NT)
    .values({
      organizationId: o.organizationId,
      establishmentId: o.establishmentId,
      employeeId: o.employeeId,
      weekStart: o.monday,
      ...set,
    })
    .onConflictDoUpdate({ target: [NT.employeeId, NT.weekStart, NT.establishmentId], set });
}

/** Semaine retirée : plus de version de référence pour ces salariés (la prochaine publication repart de zéro). */
export async function clearNotices(
  dbx: DB | Tx,
  organizationId: string,
  establishmentId: string,
  monday: string,
  employeeIds?: string[],
) {
  if (employeeIds && !employeeIds.length) return;
  await dbx
    .delete(NT)
    .where(
      and(
        eq(NT.organizationId, organizationId),
        eq(NT.establishmentId, establishmentId),
        eq(NT.weekStart, monday),
        ...(employeeIds ? [inArray(NT.employeeId, employeeIds)] : []),
      ),
    );
}

/** Notices d'une semaine (tous les salariés de l'établissement). */
export async function weekNotices(dbx: DB | Tx, organizationId: string, establishmentId: string, monday: string) {
  return dbx
    .select()
    .from(NT)
    .where(
      and(eq(NT.organizationId, organizationId), eq(NT.establishmentId, establishmentId), eq(NT.weekStart, monday)),
    );
}

const weekDays = (monday: string) => [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(monday, i));
/** Horaires de la nuit en cours ou de la journée qui la suit : à savoir avant de dormir. */
const touchesTonight = (days: readonly string[]) => nightDays(new Date()).some((d) => days.includes(d));

/** « parti » : e-mail mis en file. « manque » : il fallait un e-mail et il n'est pas entré en file. Null : rien à envoyer par e-mail. */
export type NoticeMail = "parti" | "manque" | null;

/**
 * E-mail à l'adresse de la fiche, pour un salarié qui n'a pas d'accès à ALTAIR : il n'a aucun autre moyen de savoir. La nuit, il
 * attend 7 h comme les alertes des autres (C07-203), sauf si les horaires d'aujourd'hui ou du lendemain sont concernés.
 */
async function mailToFile(
  dbx: DB | Tx,
  organizationId: string,
  e: Employee,
  cfg: MailConfig | null,
  nightOk: boolean,
  mail: (cfg: MailConfig) => { subject: string; text: string },
): Promise<NoticeMail> {
  if (!e.email) return null;
  const notBefore = nightOk ? null : untilMorning("planning", new Date());
  const queued =
    !!cfg && (await enqueueMail(dbx, organizationId, { kind: "planning", to: e.email, notBefore, ...mail(cfg) }, cfg));
  return queued ? "parti" : "manque";
}

/** « Léa Martin, Tom Bernard et 2 autres » */
export const missedNames = (names: readonly string[]) =>
  names.slice(0, 3).join(", ") + (names.length > 3 ? ` et ${pluriel(names.length - 3, "autre")}` : "");

/**
 * Le salarié ouvre Mon planning : ses préférences décident, on n'écrit pas à l'adresse de la fiche à sa place. Un accès « HACCP »
 * seul ne l'ouvre pas : il recevait « Planning publié » avec un lien refusé, et l'e-mail avec les horaires ne partait pas (C16-249).
 */
export const opensMySpace = async (dbx: DB | Tx, organizationId: string, employeeId: string): Promise<boolean> =>
  (await employeesWithAccess(organizationId, [employeeId], dbx)).has(employeeId);

const weekHref = (monday: string) => `/mon-planning?date=${monday}`;
const weekTitle = (state: "publié" | "modifié" | "retiré", monday: string, place?: string | null) =>
  `Planning ${state}${place ? ` ${aLieu(place)}` : ""} : semaine du ${monday.slice(8, 10)}/${monday.slice(5, 7)}`;

/**
 * Alertes déjà envoyées pour cette semaine et pas encore lues : la nouvelle les remplace. Renvoie les jours à annoncer, avec
 * ceux que le salarié n'avait pas encore vus. Avant, trois modifications laissaient trois alertes « non lues ».
 */
export async function replaceWeekNotice(
  dbx: DB | Tx,
  organizationId: string,
  e: Employee,
  o: { monday: string; place?: string | null; days: string[]; before?: string[] | null },
): Promise<string[]> {
  if (!e.userId) return o.days;
  let unread = 0;
  for (const state of ["publié", "modifié", "retiré"] as const)
    unread += await settleNotifications(dbx, organizationId, {
      kinds: ["planning"],
      title: weekTitle(state, o.monday, o.place),
      href: weekHref(o.monday),
      userIds: [e.userId],
    });
  return unread && o.days.length ? [...new Set([...(o.before ?? []), ...o.days])].sort() : o.days;
}

/**
 * Planning d'une semaine retiré. Salarié avec un accès : cloche, téléphone et e-mail selon ses préférences ; sinon e-mail de la
 * fiche. Avant, seul un e-mail partait : sans adresse sur sa fiche, le salarié gardait « Planning publié » et n'en savait rien.
 */
export async function sendWithdrawnNotice(
  dbx: DB | Tx,
  organizationId: string,
  e: Employee,
  o: { monday: string; cfg: MailConfig | null; place?: string | null },
): Promise<NoticeMail> {
  const mail = (sender: string) =>
    planningWithdrawnMail({
      firstName: e.firstName,
      monday: o.monday,
      sunday: addDays(o.monday, 6),
      sender,
      place: o.place,
    });
  const nightOk = touchesTonight(weekDays(o.monday));
  if (e.userId && (await opensMySpace(dbx, organizationId, e.id))) {
    await replaceWeekNotice(dbx, organizationId, e, { monday: o.monday, place: o.place, days: [] });
    const r = await dispatchNotification(dbx, organizationId, [e.userId], {
      category: "planning",
      title: weekTitle("retiré", o.monday, o.place),
      body: "Les horaires reçus ne sont plus valables. La nouvelle version arrivera dès sa publication.",
      href: weekHref(o.monday),
      nightOk,
      email: ({ cfg }) => mail(cfg.senderName),
    });
    return r.email ? "parti" : null;
  }
  return mailToFile(dbx, organizationId, e, o.cfg, nightOk, (cfg) => mail(cfg.senderName));
}

/**
 * Prévient un salarié de son planning de la semaine (publié ou modifié). Salarié avec un accès : centre de notifications
 * (ses préférences) ; sinon e-mail à l'adresse de la fiche si la boîte de l'organisation est reliée. Dit si un
 * e-mail est parti, ou s'il a manqué (affiché au responsable).
 */
export async function sendWeekNotice(
  dbx: DB | Tx,
  organizationId: string,
  e: Employee,
  o: {
    monday: string;
    lines: NoticeLine[];
    minutes: number;
    changed: boolean;
    changedDays: string[];
    cfg: MailConfig | null;
    /** Restaurant qui accueille le salarié en prêt : écrit dans l'alerte, pour ne pas la confondre avec son planning habituel. */
    place?: string | null;
  },
): Promise<NoticeMail> {
  if (!e.email && !e.userId) return null;
  const sunday = addDays(o.monday, 6),
    total = fmtHours(o.minutes),
    planned = !o.minutes ? "Aucune heure prévue." : `${total} ${o.minutes < 120 ? "prévue" : "prévues"}.`,
    href = weekHref(o.monday);
  const mail = (link: string | null, sender: string) =>
    planningMail({
      firstName: e.firstName,
      monday: o.monday,
      sunday,
      changed: o.changed,
      lines: o.lines,
      total,
      link,
      sender,
      changedDays: o.changedDays,
      place: o.place,
    });
  // Seuls des jours déjà passés ont changé (heures corrigées après coup) : dit dans la cloche, sans sonnerie ni e-mail
  // (l'e-mail reste pour un salarié sans accès, qui ne le saurait pas autrement).
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const past = o.changed && o.changedDays.length > 0 && o.changedDays.every((d) => d < today);
  const nightOk = touchesTonight(o.changedDays.length ? o.changedDays : weekDays(o.monday));
  if (e.userId && (await opensMySpace(dbx, organizationId, e.id))) {
    const r = await dispatchNotification(dbx, organizationId, [e.userId], {
      category: "planning",
      bellOnly: past ? [e.userId] : [],
      title: weekTitle(o.changed ? "modifié" : "publié", o.monday, o.place),
      body: o.changedDays.length
        ? `${o.changedDays.length > 1 ? "Jours changés" : "Jour changé"} : ${changesLabel(o.changedDays, o.lines)}. ${planned}`
        : [planned, firstShiftLabel(o.lines, today, parisHHMM(new Date()))].filter(Boolean).join(" "),
      href,
      nightOk,
      email: ({ cfg: c }) => mail(`${c.appUrl}${href}`, c.senderName),
    });
    // E-mail coupé par la personne : on n'écrit pas à l'adresse de la fiche à sa place.
    return r.email ? "parti" : null;
  }
  return mailToFile(dbx, organizationId, e, o.cfg, nightOk, (cfg) => mail(null, cfg.senderName));
}

/** Ce que le planning d'une semaine contient pour chaque salarié (minutes prévues et lignes). */
export function employeeWeek(monday: string, e: Employee, shifts: Shift[], absences: Absence[]) {
  const mine = shifts.filter((x) => x.employeeId === e.id),
    off = absences.filter((a) => a.employeeId === e.id);
  return {
    lines: weekLines(monday, mine, off),
    minutes: mine.reduce((t, x) => t + workedMinutes(x), 0),
    empty: !mine.length && !off.length,
  };
}

/**
 * Semaine d'un salarié prêté dans le restaurant qui l'accueille : seulement ses shifts là-bas, dans les équipes publiées. Ses
 * absences relèvent de son propre restaurant.
 */
export function guestWeek(monday: string, e: Employee, shifts: Shift[], teams: string[] | null) {
  return employeeWeek(
    monday,
    e,
    shifts.filter((s) => !teams || teams.includes(s.team)),
    [],
  );
}

/** Salariés d'un autre restaurant qui travaillent ici cette semaine, ou qui en avaient reçu le planning. */
async function loadGuests(
  dbx: DB | Tx,
  organizationId: string,
  establishmentId: string,
  ids: (string | null)[],
): Promise<Employee[]> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return [];
  return dbx
    .select()
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, organizationId),
        ne(schema.employees.establishmentId, establishmentId),
        inArray(schema.employees.id, wanted),
        isNull(schema.employees.archivedAt),
      ),
    );
}

/** Données d'une semaine d'un établissement (shifts, absences, salariés, versions envoyées). */
export async function loadWeek(dbx: DB | Tx, organizationId: string, establishmentId: string, monday: string) {
  const sunday = addDays(monday, 6);
  const [shifts, absences, emps, notices] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, organizationId),
            eq(schema.shifts.establishmentId, establishmentId),
            // Même lecture que Mon espace : sans les services d'un salarié absent toute la journée (C02-050).
            expectedShift(),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, organizationId),
            gte(schema.planningAbsences.date, monday),
            lte(schema.planningAbsences.date, sunday),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, organizationId),
            eq(schema.employees.establishmentId, establishmentId),
          ),
        ),
    () => weekNotices(dbx, organizationId, establishmentId, monday),
  ]);
  const home = new Set(emps.map((e) => e.id));
  const guests = await loadGuests(
    dbx,
    organizationId,
    establishmentId,
    [...shifts.map((s) => s.employeeId), ...notices.map((n) => n.employeeId)].filter((id) => id && !home.has(id)),
  );
  const [place] = guests.length
    ? await dbx
        .select({ name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.id, establishmentId))
    : [];
  return { shifts, absences, emps, notices, guests, place: place?.name ?? null };
}

/**
 * Adresse ajoutée ou corrigée sur la fiche (C16-351) : le salarié sans accès n'avait pas reçu ses horaires, et rien ne repartait
 * avant la prochaine modification. Les semaines publiées et pas terminées partent à la nouvelle adresse. Rend leur nombre.
 * Une semaine modifiée depuis attend sa propre alerte, qui part déjà à la nouvelle adresse.
 */
export async function sendWeeksToNewAddress(e: Employee, now = new Date(), dbx: DB = defaultDb): Promise<number> {
  if (!e.email || e.archivedAt) return 0;
  if (e.userId && (await opensMySpace(dbx, e.organizationId, e.id))) return 0;
  const W = schema.planningWeeks;
  const today = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const weeks = await dbx
    .select({ est: NT.establishmentId, monday: NT.weekStart, lines: NT.lines, teams: W.publishedTeams })
    .from(NT)
    .innerJoin(W, and(eq(W.establishmentId, NT.establishmentId), eq(W.weekStart, NT.weekStart)))
    .where(
      and(
        eq(NT.organizationId, e.organizationId),
        eq(NT.employeeId, e.id),
        gte(NT.weekStart, mondayOf(today)),
        isNotNull(W.publishedAt),
      ),
    )
    .orderBy(NT.weekStart);
  if (!weeks.length) return 0;
  return dbx.transaction(async (tx) => {
    const cfg = await teamMailConfig(e.organizationId, tx);
    let n = 0;
    for (const w of weeks) {
      const { shifts, absences, place } = await loadWeek(tx, e.organizationId, w.est, w.monday);
      const home = w.est === e.establishmentId;
      const cur = home ? employeeWeek(w.monday, e, shifts, absences) : guestWeek(w.monday, e, shifts, w.teams);
      if (cur.empty || changedDays(w.lines, cur.lines).length) continue;
      const sent = await sendWeekNotice(tx, e.organizationId, e, {
        monday: w.monday,
        lines: cur.lines,
        minutes: cur.minutes,
        changed: false,
        changedDays: [],
        cfg,
        place: home ? null : place,
      });
      if (sent === "parti") n++;
    }
    return n;
  });
}

/**
 * Horaires changés après la publication et e-mail impossible (limite d'envoi atteinte, C16-195) : le salarié sans accès à
 * ALTAIR n'en savait rien et la version était pourtant notée comme envoyée. Une seule alerte pour toute la semaine.
 */
async function tellMissed(
  tx: Tx,
  w: { organizationId: string; establishmentId: string; weekStart: string; publishedBy: string | null },
  names: string[],
) {
  const managers = await membersWith(tx, w.organizationId, "team.manage", w.establishmentId);
  const to = await authorOrTeam(tx, w.organizationId, w.publishedBy, managers);
  await dispatchNotification(tx, w.organizationId, to, {
    category: "planning",
    kind: "planning_non_prevenu",
    establishmentId: w.establishmentId,
    title: `Planning modifié : ${pluriel(names.length, "salarié pas prévenu", "salariés pas prévenus")}`,
    body: `${missedNames(names)}. L'e-mail n'a pas pu partir. ${names.length > 1 ? "Donnez-leur leurs" : "Donnez-lui ses"} nouveaux horaires vous-même.`,
    href: `/planning?e=${w.establishmentId}&semaine=${w.weekStart}`,
    email: false,
  });
}

/**
 * Le responsable a changé lui-même ses horaires (C16-312) : depuis sa dernière version, personne d'autre n'a touché au planning
 * dans la société. Au moindre doute (un collègue y est passé aussi), l'alerte part.
 */
async function changedAlone(tx: Tx, organizationId: string, userId: string | null, since: Date | null) {
  if (!userId || !since) return false;
  const L = schema.auditLog;
  const by = await tx
    .selectDistinct({ userId: L.userId })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        // Une minute de marge : un geste de collègue en cours pendant la publication compte.
        gte(L.createdAt, new Date(since.getTime() - 60_000)),
        or(
          like(L.action, "shift.%"),
          like(L.action, "absence.%"),
          inArray(L.action, ["planning.duplicate", "planning.auto_apply", "absence_request.accept"]),
        ),
      ),
    );
  return by.length === 1 && by[0]!.userId === userId;
}

/**
 * Passe du planificateur : semaines publiées, pas terminées, modifiées depuis la publication et sans nouvelle modification
 * depuis 10 minutes. Une semaine publiée avant la v0.395 (aucune version gardée) sert d'abord de référence, sans alerte.
 */
export async function runPlanningNotices(
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ notified: number; weeks: number }> {
  const today = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const quiet = new Date(now.getTime() - NOTICE_QUIET_MINUTES * 60_000);
  const W = schema.planningWeeks;
  const weeks = await dbx
    .select({
      organizationId: W.organizationId,
      establishmentId: W.establishmentId,
      weekStart: W.weekStart,
      publishedAt: W.publishedAt,
      publishedBy: W.publishedBy,
      teams: W.publishedTeams,
      changedAt: W.changedAt,
    })
    .from(W)
    .innerJoin(schema.organizations, eq(schema.organizations.id, W.organizationId))
    .where(
      and(
        eq(schema.organizations.isDemo, false),
        // Accès arrêté ou société suspendue : personne ne serait prévenu, et ce serait pourtant noté comme fait (C16-161).
        organisationOuverte(W.organizationId),
        isNotNull(W.publishedAt),
        isNotNull(W.changedAt),
        lte(W.changedAt, quiet),
        gte(W.weekStart, mondayOf(today)),
      ),
    );
  let notified = 0,
    seen = 0;
  const failures: unknown[] = [];
  for (const w of weeks) {
    // Une semaine en échec ne prive pas les autres restaurants de leurs avis ; l'échec est signalé à la fin de la passe.
    try {
      notified += await dbx.transaction(async (tx) => {
        const week = await loadWeek(tx, w.organizationId, w.establishmentId, w.weekStart);
        const { shifts, absences, notices } = week;
        const baseline = notices.length === 0;
        const cfg = baseline ? null : await teamMailConfig(w.organizationId, tx);
        let n = 0;
        const told: string[] = [],
          missed: string[] = [];
        const people = [
          ...week.emps
            // Changé d'équipe depuis la publication : il a reçu cette semaine, ses changements lui sont dits (tour 157).
            .filter(
              (e) =>
                !e.archivedAt && (!w.teams || w.teams.includes(e.team) || notices.some((x) => x.employeeId === e.id)),
            )
            .map((e) => ({ e, place: null, cur: employeeWeek(w.weekStart, e, shifts, absences) })),
          ...week.guests.map((e) => ({ e, place: week.place, cur: guestWeek(w.weekStart, e, shifts, w.teams) })),
        ];
        for (const { e, place, cur } of people) {
          const prev = notices.find((x) => x.employeeId === e.id);
          if (!prev && cur.empty) continue;
          const days = changedDays(prev?.lines ?? [], cur.lines);
          if (!days.length && prev) continue;
          if (baseline) {
            await saveNotice(tx, {
              organizationId: w.organizationId,
              establishmentId: w.establishmentId,
              employeeId: e.id,
              monday: w.weekStart,
              lines: cur.lines,
              changedDays: [],
            });
            continue;
          }
          const news = await replaceWeekNotice(tx, w.organizationId, e, {
            monday: w.weekStart,
            place,
            days,
            before: prev?.changedDays,
          });
          await saveNotice(tx, {
            organizationId: w.organizationId,
            establishmentId: w.establishmentId,
            employeeId: e.id,
            monday: w.weekStart,
            lines: cur.lines,
            changedDays: news,
          });
          if (await changedAlone(tx, w.organizationId, e.userId, prev?.notifiedAt ?? w.publishedAt)) continue;
          // Un salarié qui n'avait rien cette semaine et reçoit un shift est prévenu comme d'une modification.
          const mailed = await sendWeekNotice(tx, w.organizationId, e, {
            monday: w.weekStart,
            lines: cur.lines,
            minutes: cur.minutes,
            changed: true,
            changedDays: news,
            cfg,
            place,
          });
          if (mailed === "manque") missed.push(`${e.firstName} ${e.lastName}`.trim());
          told.push(e.id);
          n++;
        }
        if (missed.length) await tellMissed(tx, w, missed);
        if (n)
          await writeAudit(tx, {
            organizationId: w.organizationId,
            userId: null,
            action: "planning.change_notice",
            entityType: "establishment",
            entityId: w.establishmentId,
            after: { weekStart: w.weekStart, employees: told },
          });
        return n;
      });
      seen++;
    } catch (e) {
      failures.push(e);
    }
  }
  if (failures.length) throw failures[0];
  return { notified, weeks: seen };
}
