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
import { weekAway } from "@/lib/team/long-leave";
import { aLieu } from "@/lib/format/lieu";
import { jourParis } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, inArray, isNotNull, isNull, like, lte, ne, or, sql } from "drizzle-orm";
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
  URGENT_QUIET_MINUTES,
  changedDays,
  beforeTexts,
  changesLabel,
  versionLines,
  correctedHours,
  firstShiftLabel,
  keptAbsences,
  urgentDays,
  weekLines,
  type NoticeLine,
} from "@/lib/team/planning-notices";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { membersWith } from "@/lib/services/core/notification-commun";
import { authorOrTeam } from "@/lib/services/core/notification-reglages";
import { enqueueMail, teamMailConfig, type MailConfig } from "@/lib/services/core/mail";
import { writeAudit } from "@/lib/services/core/audit";
import { nightDays, untilMorning } from "@/lib/notify/priority";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { periodContent } from "@/lib/services/team/planning-signatures-commun";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Employee = typeof schema.employees.$inferSelect;
type Shift = typeof schema.shifts.$inferSelect;
type Absence = typeof schema.planningAbsences.$inferSelect;
const NT = schema.planningNotices;
const W = schema.planningWeeks;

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

/** Semaine finie : plus rien à organiser, la cloche suffit (tour 180). */
const weekOver = (monday: string) => addDays(monday, 6) < jourParis();

const weekHref = (monday: string) => `/mon-planning?date=${monday}`;
const weekTitle = (state: "publié" | "modifié" | "retiré", monday: string, place?: string | null) =>
  `Planning ${state}${place ? ` ${aLieu(place)}` : ""} : semaine du ${monday.slice(8, 10)}/${monday.slice(5, 7)}`;

/**
 * Comptes qui ont déjà une alerte ou un envoi pour cette semaine, tous restaurants. Publier pour 100 personnes cherchait
 * trois anciennes alertes pour chacune, presque toujours en vain (C10-177).
 */
export async function dejaAlertes(
  dbx: DB | Tx,
  organizationId: string,
  monday: string,
  people: readonly { userId: string | null }[],
): Promise<Set<string>> {
  const ids = [...new Set(people.flatMap((e) => (e.userId ? [e.userId] : [])))];
  if (!ids.length) return new Set();
  const N = schema.notifications,
    D = schema.notificationDeliveries,
    href = weekHref(monday);
  const [recues, envois] = await allFor(dbx, [
    () =>
      dbx
        .selectDistinct({ id: N.userId })
        .from(N)
        .where(and(eq(N.organizationId, organizationId), inArray(N.userId, ids), eq(N.href, href))),
    () =>
      dbx
        .selectDistinct({ id: D.userId })
        .from(D)
        .where(
          and(eq(D.organizationId, organizationId), inArray(D.userId, ids), sql`${D.payload} ->> 'href' = ${href}`),
        ),
  ]);
  return new Set([...recues, ...envois].flatMap((x) => (x.id ? [x.id] : [])));
}

/** Le temps de publier tout un mois, semaine après semaine. */
const SERIES_MS = 15 * 60_000;
/**
 * Mois publié d'un trait (tour 259) : quatre semaines faisaient quatre sonneries. Comptes dont le téléphone vient de sonner pour une
 * autre semaine publiée : la suite s'affiche sans bruit. Jamais pour la semaine en cours ou celle qui commence demain.
 */
export async function vientDeSonner(
  dbx: DB | Tx,
  organizationId: string,
  monday: string,
  people: readonly { userId: string | null }[],
): Promise<Set<string>> {
  const ids = [...new Set(people.flatMap((e) => (e.userId ? [e.userId] : [])))];
  if (!ids.length || monday <= addDays(jourParis(), 1)) return new Set();
  const D = schema.notificationDeliveries;
  const rows = await dbx
    .selectDistinct({ id: D.userId })
    .from(D)
    .where(
      and(
        eq(D.organizationId, organizationId),
        inArray(D.userId, ids),
        eq(D.channel, "push"),
        inArray(D.status, ["en_attente", "envoye"]),
        eq(D.category, "planning"),
        like(D.title, "Planning publié%"),
        gte(D.createdAt, new Date(Date.now() - SERIES_MS)),
      ),
    );
  return new Set(rows.flatMap((x) => (x.id ? [x.id] : [])));
}

/**
 * Alertes déjà envoyées pour cette semaine et pas encore lues : la nouvelle les remplace. Renvoie les jours à annoncer, avec
 * ceux que le salarié n'avait pas encore vus. Avant, trois modifications laissaient trois alertes « non lues ».
 */
export async function replaceWeekNotice(
  dbx: DB | Tx,
  organizationId: string,
  e: Employee,
  o: { monday: string; place?: string | null; days: string[]; before?: string[] | null },
  /** Comptes déjà alertés pour cette semaine (`dejaAlertes`) : pour les autres, rien à chercher. */
  alertes?: ReadonlySet<string>,
): Promise<{ days: string[]; /** Jours annoncés mais jamais lus. */ unread: string[] }> {
  if (!e.userId || (alertes && !alertes.has(e.userId))) return { days: o.days, unread: [] };
  let unread = 0;
  for (const state of ["publié", "modifié", "retiré"] as const)
    unread += await settleNotifications(dbx, organizationId, {
      kinds: ["planning"],
      title: weekTitle(state, o.monday, o.place),
      href: weekHref(o.monday),
      userIds: [e.userId],
    });
  const missed = unread ? (o.before ?? []) : [];
  return { days: o.days.length ? [...new Set([...missed, ...o.days])].sort() : o.days, unread: missed };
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
      bellOnly: weekOver(o.monday) ? [e.userId] : [],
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
    /** Ce qu'il avait lu pour ces jours (`beforeTexts`). */
    avant?: Record<string, string>;
    cfg: MailConfig | null;
    /** Restaurant qui accueille le salarié en prêt : écrit dans l'alerte, pour ne pas la confondre avec son planning habituel. */
    place?: string | null;
    /** Il avait signé ces horaires : sa signature ne vaut plus (tour 182). */
    unsigned?: boolean;
    /** Arrêt, maternité… toute la semaine : la cloche suffit (tour 188). */
    away?: boolean;
    /** Comptes prévenus d'une autre semaine il y a quelques minutes (`vientDeSonner`). */
    sansSon?: ReadonlySet<string>;
    /** Salariés qui ouvrent Mon planning, lus ensemble par l'appelant ; sinon lu ici. */
    ouvrent?: ReadonlySet<string>;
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
      avant: o.avant,
      place: o.place,
    });
  // Seuls des jours déjà passés ont changé (heures corrigées après coup) : dit dans la cloche, sans sonnerie ni e-mail
  // (l'e-mail reste pour un salarié sans accès, qui ne le saurait pas autrement).
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const told = o.changed ? o.changedDays : o.lines.map((l) => l.date);
  const past = weekOver(o.monday) || (told.length > 0 && told.every((d) => d < today));
  // Publiée à 23 h 30 : le téléphone de toute l'équipe sonnait dès que la semaine contenait le lendemain, même pour qui n'y
  // travaille pas (tour 216). Un jour changé, lui, se dit toujours : il a pu devenir un repos.
  const nightOk = touchesTonight(
    o.changedDays.length ? o.changedDays : o.lines.filter((l) => hasHours(o.lines, l.date)).map((l) => l.date),
  );
  if (e.userId && (o.ouvrent ? o.ouvrent.has(e.id) : await opensMySpace(dbx, organizationId, e.id))) {
    const r = await dispatchNotification(dbx, organizationId, [e.userId], {
      category: "planning",
      bellOnly: past || o.away ? [e.userId] : [],
      title: weekTitle(o.changed ? "modifié" : "publié", o.monday, o.place),
      body: o.changedDays.length
        ? `${o.changedDays.length > 1 ? "Jours changés" : "Jour changé"} : ${changesLabel(o.changedDays, o.lines, o.avant)}. ${planned}${o.unsigned ? " Vous aviez signé ces horaires : relisez-les et signez à nouveau." : ""}`
        : [planned, firstShiftLabel(o.lines, today, parisHHMM(new Date()))].filter(Boolean).join(" "),
      href,
      nightOk,
      sansSon: o.sansSon,
      email: ({ cfg: c }) => mail(`${c.appUrl}${href}`, c.senderName),
    });
    // E-mail coupé par la personne : on n'écrit pas à l'adresse de la fiche à sa place.
    return r.email ? "parti" : null;
  }
  // Sans accès, l'e-mail ne part que si ses horaires ont changé : pas un par semaine d'arrêt pour « aucune heure prévue ».
  if (o.away && !o.changed) return null;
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
    away: weekAway(monday, mine, off),
  };
}

/**
 * Semaine d'un salarié prêté dans le restaurant qui l'accueille : seulement ses shifts là-bas, dans les équipes publiées. Ses
 * absences relèvent de son propre restaurant, sauf celles d'avant sa mutation (`guestAbsences`).
 */
export function guestWeek(
  monday: string,
  e: Employee,
  week: Pick<Awaited<ReturnType<typeof loadWeek>>, "shifts" | "guestAbsences">,
  teams: string[] | null,
) {
  return employeeWeek(
    monday,
    e,
    week.shifts.filter((s) => !teams || teams.includes(s.team)),
    week.guestAbsences,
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
  // Muté depuis : ses congés et ses repos d'ici restent dans la version reçue d'ici.
  const transfers = guests.length ? await employeeTransfers(organizationId, dbx) : [];
  const guestAbsences = guests.flatMap((e) =>
    transfers.some((t) => t.employeeId === e.id && t.from === establishmentId)
      ? keptAbsences(
          absences.filter((a) => a.employeeId === e.id),
          notices.find((n) => n.employeeId === e.id)?.lines ?? [],
          (d) => homeOn(transfers, e, d) === establishmentId,
        )
      : [],
  );
  return { shifts, absences, emps, notices, guests, guestAbsences, place: place?.name ?? null };
}

/**
 * Adresse ajoutée ou corrigée sur la fiche (C16-351) : le salarié sans accès n'avait pas reçu ses horaires, et rien ne repartait
 * avant la prochaine modification. Les semaines publiées et pas terminées partent à la nouvelle adresse. Rend leur nombre.
 * Une semaine modifiée depuis attend sa propre alerte, qui part déjà à la nouvelle adresse.
 */
export async function sendWeeksToNewAddress(e: Employee, now = new Date(), dbx: DB = defaultDb): Promise<number> {
  if (!e.email || e.archivedAt) return 0;
  if (e.userId && (await opensMySpace(dbx, e.organizationId, e.id))) return 0;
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
      const week = await loadWeek(tx, e.organizationId, w.est, w.monday);
      const { shifts, absences, place } = week;
      const home = w.est === e.establishmentId;
      const cur = home ? employeeWeek(w.monday, e, shifts, absences) : guestWeek(w.monday, e, week, w.teams);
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

/** Semaine finie puis corrigée : suivie deux jours, le temps que la passe la voie. */
const CORRECTED_FOLLOWED_MS = 48 * 3600_000;
/** La passe pressée ne reprend que les changements récents : la passe habituelle a déjà vu les autres. */
const URGENT_FOLLOWED_MS = 30 * 60_000;

/** Qui suit cette semaine : les équipes publiées, les salariés qui l'ont reçue avec une autre équipe (tour 157) et les prêts. */
function followers(week: Awaited<ReturnType<typeof loadWeek>>, monday: string, teams: string[] | null) {
  const { shifts, absences, notices } = week;
  return [
    ...week.emps
      .filter((e) => !e.archivedAt && (!teams || teams.includes(e.team) || notices.some((x) => x.employeeId === e.id)))
      .map((e) => ({ e, place: null, cur: employeeWeek(monday, e, shifts, absences) })),
    ...week.guests.map((e) => ({ e, place: week.place, cur: guestWeek(monday, e, week, teams) })),
  ].map((p) => {
    const prev = notices.find((x) => x.employeeId === p.e.id);
    return { ...p, prev, days: changedDays(prev?.lines ?? [], p.cur.lines) };
  });
}

/** Un changement attend encore d'être dit à quelqu'un, dans les équipes restées publiées (tour 180). */
export async function stillToTell(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  monday: string,
  teams: string[] | null,
) {
  const week = await loadWeek(tx, organizationId, establishmentId, monday);
  return week.notices.length > 0 && followers(week, monday, teams).some((p) => p.days.length > 0);
}

/**
 * Semaine modifiée après sa publication : l'équipe l'a-t-elle appris (tour 243) ? L'alerte part seule dix minutes après le
 * dernier geste, et le responsable republiait pour être sûr. Null : semaine finie, ou publiée sans version gardée.
 */
export async function changeTold(
  organizationId: string,
  establishmentId: string,
  monday: string,
  dbx: DB = defaultDb,
): Promise<{ state: "attend" | "dit" | "rien"; at: Date | null } | null> {
  if (weekOver(monday)) return null;
  const [w] = await dbx
    .select({ teams: W.publishedTeams, publishedAt: W.publishedAt })
    .from(W)
    .where(and(eq(W.organizationId, organizationId), eq(W.establishmentId, establishmentId), eq(W.weekStart, monday)));
  if (!w?.publishedAt) return null;
  const week = await loadWeek(dbx, organizationId, establishmentId, monday);
  if (!week.notices.length) return null;
  if (followers(week, monday, w.teams).some((p) => p.days.length > 0)) return { state: "attend", at: null };
  const last = week.notices
    .map((n) => n.notifiedAt)
    .sort((a, b) => a.getTime() - b.getTime())
    .at(-1)!;
  // À la publication, les versions sont gardées dans la même opération : à une minute près, ce n'est pas une alerte de plus.
  return last.getTime() - w.publishedAt.getTime() > 60_000 ? { state: "dit", at: last } : { state: "rien", at: null };
}

/**
 * Absence que le salarié vient d'apprendre par la réponse à sa demande (tour 195) : dix minutes plus tard, « Planning modifié »
 * lui répétait les mêmes jours. Ils passent dans les versions reçues ; tout autre changement garde son alerte. Un jour où il
 * reste un service (demi-journée) n'est pas rangé : ses horaires sont à relire.
 */
export async function absenceAlreadyTold(tx: Tx, organizationId: string, e: Employee, from: string, to: string) {
  const P = schema.planningAbsences;
  const received = await tx
    .select({ id: NT.id, est: NT.establishmentId, monday: NT.weekStart, lines: NT.lines, teams: W.publishedTeams })
    .from(NT)
    .innerJoin(W, and(eq(W.establishmentId, NT.establishmentId), eq(W.weekStart, NT.weekStart)))
    .where(
      and(
        eq(NT.organizationId, organizationId),
        eq(NT.employeeId, e.id),
        gte(NT.weekStart, mondayOf(from)),
        lte(NT.weekStart, to),
        isNotNull(W.publishedAt),
      ),
    );
  if (!received.length) return;
  const off = new Set(
    (
      await tx
        .select({ date: P.date })
        .from(P)
        .where(
          and(
            eq(P.organizationId, organizationId),
            eq(P.employeeId, e.id),
            eq(P.part, "journee"),
            gte(P.date, from),
            lte(P.date, to),
          ),
        )
    ).map((x) => x.date),
  );
  for (const r of received) {
    const week = await loadWeek(tx, organizationId, r.est, r.monday);
    const cur =
      r.est === e.establishmentId
        ? employeeWeek(r.monday, e, week.shifts, week.absences)
        : guestWeek(r.monday, e, week, r.teams);
    const known = new Set(changedDays(r.lines, cur.lines).filter((d) => off.has(d) && !hasHours(cur.lines, d)));
    if (!known.size) continue;
    const lines = [...r.lines.filter((l) => !known.has(l.date)), ...cur.lines.filter((l) => known.has(l.date))];
    await tx
      .update(NT)
      .set({ lines: lines.sort((a, b) => a.date.localeCompare(b.date)) })
      .where(eq(NT.id, r.id));
  }
}
const hasHours = (lines: readonly NoticeLine[], day: string) =>
  lines.some((l) => l.date === day && /\d{2}:\d{2}/.test(l.text));

/** Il avait signé une période qui contient ces jours, et ses horaires n'y sont plus les mêmes. */
async function signatureLost(tx: Tx, organizationId: string, employeeId: string, days: readonly string[]) {
  const P = schema.planningSignatures;
  const signed = await tx
    .select({ start: P.weekStart, end: P.periodEnd, hash: P.contentHash })
    .from(P)
    .where(
      and(
        eq(P.organizationId, organizationId),
        eq(P.employeeId, employeeId),
        lte(P.weekStart, days.at(-1)!),
        gte(P.weekStart, addDays(days[0]!, -31)),
      ),
    );
  for (const s of signed) {
    const end = s.end ?? addDays(s.start, 6);
    if (!days.some((d) => d >= s.start && d <= end)) continue;
    if ((await periodContent(tx as unknown as DB, organizationId, employeeId, s.start, end)).hash !== s.hash)
      return true;
  }
  return false;
}

/**
 * Passe du planificateur : semaines publiées, modifiées depuis la publication et sans nouvelle modification depuis 10 minutes.
 * Une semaine publiée avant la v0.395 (aucune version gardée) sert d'abord de référence, sans alerte. Une semaine finie n'est
 * suivie que deux jours après une correction, pour les seuls horaires (tour 182).
 *
 * `urgent` (chaque minute, tour 181) : seulement les salariés dont les horaires d'aujourd'hui ont changé, ou ceux de demain à
 * partir de 18 h, trois minutes après la dernière modification. Avant, jusqu'à 25 minutes, le temps d'être déjà en route.
 */
export async function runPlanningNotices(
  now = new Date(),
  dbx: DB = defaultDb,
  opts: { urgent?: boolean } = {},
): Promise<{ notified: number; weeks: number }> {
  const today = jourParis(now);
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const soon = urgentDays(today, parisHHMM(now));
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
        lte(W.changedAt, ago((opts.urgent ? URGENT_QUIET_MINUTES : NOTICE_QUIET_MINUTES) * 60_000)),
        opts.urgent
          ? and(inArray(W.weekStart, [...new Set(soon.map(mondayOf))]), gte(W.changedAt, ago(URGENT_FOLLOWED_MS)))
          : or(gte(W.weekStart, mondayOf(today)), gte(W.changedAt, ago(CORRECTED_FOLLOWED_MS))),
      ),
    );
  let notified = 0,
    seen = 0;
  const failures: unknown[] = [];
  for (const w of weeks) {
    // Une semaine en échec ne prive pas les autres restaurants de leurs avis ; l'échec est signalé à la fin de la passe.
    try {
      notified += await dbx.transaction((tx) => tellWeek(tx, w, { today, soon: opts.urgent ? soon : null }));
      seen++;
    } catch (e) {
      failures.push(e);
    }
  }
  if (failures.length) throw failures[0];
  return { notified, weeks: seen };
}

type FollowedWeek = {
  organizationId: string;
  establishmentId: string;
  weekStart: string;
  publishedAt: Date | null;
  publishedBy: string | null;
  teams: string[] | null;
};
async function tellWeek(tx: Tx, w: FollowedWeek, o: { today: string; soon: string[] | null }) {
  // Les deux passes, ou une publication au même moment : la seconde relit les versions et ne redit rien.
  await unSeulGeste(tx, `publication:${w.establishmentId}:${w.weekStart}`);
  const week = await loadWeek(tx, w.organizationId, w.establishmentId, w.weekStart);
  const over = addDays(w.weekStart, 6) < o.today;
  const baseline = week.notices.length === 0;
  if (baseline && (over || o.soon)) return 0;
  const cfg = baseline ? null : await teamMailConfig(w.organizationId, tx);
  const told: string[] = [],
    missed: string[] = [];
  for (const { e, place, cur, prev, days: all } of followers(week, w.weekStart, w.teams)) {
    if (!prev && cur.empty) continue;
    if (!all.length && prev) continue;
    const version = {
      organizationId: w.organizationId,
      establishmentId: w.establishmentId,
      employeeId: e.id,
      monday: w.weekStart,
      lines: cur.lines,
    };
    if (baseline) {
      await saveNotice(tx, { ...version, changedDays: [] });
      continue;
    }
    if (o.soon && !all.some((d) => o.soon!.includes(d))) continue;
    const days = over ? correctedHours(all, prev?.lines ?? [], cur.lines) : all;
    if (!days.length) continue;
    const { days: news, unread } = await replaceWeekNotice(tx, w.organizationId, e, {
      monday: w.weekStart,
      place,
      days,
      before: prev?.changedDays,
    });
    const avant = prev ? beforeTexts(news, prev.lines, cur.lines, unread) : {};
    await saveNotice(tx, { ...version, lines: versionLines(cur.lines, avant), changedDays: prev ? news : [] });
    if (await changedAlone(tx, w.organizationId, e.userId, prev?.notifiedAt ?? w.publishedAt)) continue;
    // Première fois qu'il reçoit cette semaine (embauché ou ajouté après la publication) : « publié », avec son premier service ;
    // « modifié » laissait croire à une version précédente (tour 184).
    const mailed = await sendWeekNotice(tx, w.organizationId, e, {
      monday: w.weekStart,
      lines: cur.lines,
      minutes: cur.minutes,
      changed: !!prev,
      changedDays: prev ? news : [],
      avant,
      cfg,
      place,
      away: cur.away,
      unsigned: await signatureLost(tx, w.organizationId, e.id, days),
    });
    if (mailed === "manque") missed.push(`${e.firstName} ${e.lastName}`.trim());
    told.push(e.id);
  }
  if (missed.length) await tellMissed(tx, w, missed);
  if (told.length)
    await writeAudit(tx, {
      organizationId: w.organizationId,
      userId: null,
      action: "planning.change_notice",
      entityType: "establishment",
      entityId: w.establishmentId,
      after: { weekStart: w.weekStart, employees: told },
    });
  return told.length;
}
