/**
 * Espace salarié (lot 4, étape 5) : accès du salarié, son planning publié, l'annuaire de l'équipe,
 * son profil, ses fichiers (bulletins, documents) et ses demandes d'absence.
 * Côté salarié, l'accès repose sur le lien fiche ↔ compte (`employees.user_id`) : on ne voit que soi.
 * Côté direction : team.view / team.manage, filtrage organisation et établissement, audit de chaque écriture.
 */
import { withVisibleKinds } from "@/lib/team/absence-privacy";
import { closeInvites } from "@/lib/services/account/close-invites";
import { trouveMots } from "@/lib/format/sans-accent";
import { openFileData, sealFileData } from "@/lib/team/file-crypt";
import type { ABSENCE_KIND_CODES } from "@/lib/db/value-lists";
type AbsenceKindCode = (typeof ABSENCE_KIND_CODES)[number];
import { changedDays, weekLines } from "@/lib/team/planning-notices";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import { awayDuring, type AwaySpan } from "@/lib/team/absence-overlap";
import { changedContact, type ContactValues } from "@/lib/team/contact-shown";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { userColumns } from "@/lib/db/user-columns";
import {
  PermissionDeniedError,
  assertPermission,
  canAccessEstablishment,
  effectivePermissions,
  hasPermission,
  type AccessContext,
  type Permission,
} from "@/lib/auth/permissions";
import { fileSensitivity, managerCanReadFile } from "@/lib/team/file-rules";
import { contractChains, endAfterAmendments, isActiveOn, mask } from "@/lib/team/hr";
import {
  ABSENCE_KINDS,
  addDays,
  blocksLeave,
  mondayOf,
  overlapsPart,
  postedAbsencesText,
  weekDates,
  workedMinutes,
  realWorkedMinutes,
} from "@/lib/team/planning";
import { open } from "@/lib/auth/secret-box";
import { isErasedEmail } from "@/lib/services/account/account-erasure";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { assertNotAssistance, lecteurReel } from "@/lib/services/core/assistance-guard";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  hashPassword,
  hashToken,
  insertUser,
  validatePasswordPolicy,
  createVerifiedSession,
} from "@/lib/services/core/auth";
import { setAbsence, type PostedAbsence } from "@/lib/services/team/planning";
import { myEmployee } from "@/lib/services/team/my-employee";
import { hasActiveAccount } from "@/lib/services/team/planning-notices";
import { assertAttachable, hasMembershipOutside } from "@/lib/services/account/password-reset";
import { activeMailConfig, teamMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { forgetPushAfterPassword } from "@/lib/services/core/notification-appareils";
import { membersWith } from "@/lib/services/core/notification-commun";
import { absenceDecisionMail, absenceRequestMail, appInstallMail, invitationMail } from "@/lib/mail/messages";
import { addedParts, appsForPart, partLabel } from "@/lib/team/app-install";
import {
  accessForParts,
  describeParts,
  normalizeParts,
  partsOfKind,
  partsFingerprint,
  partsOfMembership,
  type AccessPart,
} from "@/lib/team/access-parts";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { DomainError } from "@/lib/errors";
import { contactInputError } from "@/lib/contact";
import { renewedTrialEnds } from "@/lib/services/team/trial-renewals";
import { isCalendarDay, jourParis } from "@/lib/format/date-heure";
import { departmentOf, publicHolidayOn } from "@/lib/forecast/calendar";
import { MAX_REQUEST_DAYS, holidaysInLeave } from "@/lib/team/leave-holidays";
import { type LeaveUnit } from "@/lib/team/leave";
import { sansFichiers } from "@/lib/db/sans-fichiers";

const frDay = (d: string) => d.split("-").reverse().join("/");
/** « Congé payé du 02/12 au 05/12 », « Repos hebdomadaire le 03/12 (matin) ». */
export const describeRequest = (r: { kind: string; startDate: string; endDate: string; part: string }) =>
  `${ABSENCE_KINDS.find((k) => k.code === r.kind)?.label ?? r.kind} ${r.startDate === r.endDate ? `le ${frDay(r.startDate)}` : `du ${frDay(r.startDate)} au ${frDay(r.endDate)}`}${r.part === "matin" ? " (matin)" : r.part === "apres_midi" ? " (après-midi)" : ""}`;

export class SpaceError extends DomainError {}

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const todayParis = () => jourParis();
export const INVITE_DAYS = 7;

/* ── Fiche du salarié connecté ─────────────────────────────────────────── */

/** Fiche salarié reliée au compte connecté dans l'organisation active (la plus récente si plusieurs). */
export { myEmployee };

async function requireMe(ctx: AccessContext, dbx: DB) {
  const me = await myEmployee(ctx, dbx);
  if (!me) throw new SpaceError("Votre compte n'est relié à aucune fiche salarié.");
  return me;
}

/** Absence d'un collègue vue par un salarié : jamais le motif. */
const COLLEAGUE_ABSENT = "absent";

/* ── Planning publié ───────────────────────────────────────────────────── */

/**
 * Planning publié de l'établissement du salarié pour la semaine de `anyDate` : tous les shifts et absences, noms et équipes,
 * sans taux ni coût. Rien n'est montré tant que la semaine n'est pas publiée.
 */
export async function publishedWeek(ctx: AccessContext, anyDate: string, dbx: DB = defaultDb) {
  const me = await requireMe(ctx, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6),
    days = weekDates(monday);
  const [week] = await dbx
    .select(sansFichiers(schema.planningWeeks))
    .from(schema.planningWeeks)
    .where(
      and(
        eq(schema.planningWeeks.organizationId, ctx.organizationId),
        eq(schema.planningWeeks.establishmentId, me.establishmentId),
        eq(schema.planningWeeks.weekStart, monday),
      ),
    );
  // Publication par équipe : seules les équipes publiées sont visibles ; la sienne non publiée = rien à voir encore.
  const teams = week?.publishedAt ? (week.publishedTeams ?? null) : null;
  const visible = !!week?.publishedAt && (!teams || teams.includes(me.team));
  const base = {
    me,
    monday,
    days,
    published: visible,
    changedAt: week?.changedAt ?? null,
    publishedAt: visible ? week!.publishedAt : null,
    notes: {} as Record<string, string>,
  };
  if (!visible) return { ...base, people: [], unassigned: [] };
  const noteRows = await dbx
    .select()
    .from(schema.planningDayNotes)
    .where(
      and(
        eq(schema.planningDayNotes.organizationId, ctx.organizationId),
        eq(schema.planningDayNotes.establishmentId, me.establishmentId),
        gte(schema.planningDayNotes.date, monday),
        lte(schema.planningDayNotes.date, sunday),
      ),
    );
  base.notes = Object.fromEntries(noteRows.map((n) => [n.date, n.text]));
  const inTeams = (t: string) => !teams || teams.includes(t);
  const [emps, shiftRows] = await Promise.all([
    dbx
      .select({
        id: schema.employees.id,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
        team: schema.employees.team,
        userId: schema.employees.userId,
        establishmentId: schema.employees.establishmentId,
      })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          // Un collègue prêté par un autre restaurant travaille ici cette semaine : il est au planning de l'équipe.
          or(
            eq(schema.employees.establishmentId, me.establishmentId),
            inArray(
              schema.employees.id,
              dbx
                .select({ id: schema.shifts.employeeId })
                .from(schema.shifts)
                .where(
                  and(
                    eq(schema.shifts.organizationId, ctx.organizationId),
                    eq(schema.shifts.establishmentId, me.establishmentId),
                    isNotNull(schema.shifts.employeeId),
                    gte(schema.shifts.date, monday),
                    lte(schema.shifts.date, sunday),
                  ),
                ),
            ),
          ),
        ),
      )
      .orderBy(asc(schema.employees.team), asc(sql`lower(${schema.employees.firstName})`)),
    dbx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, me.establishmentId),
          // Un congé accepté : le service resté au planning du responsable n'est plus à faire (C02-050).
          expectedShift(),
          gte(schema.shifts.date, monday),
          lte(schema.shifts.date, sunday),
        ),
      )
      .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
  ]);
  // Absences d'un collègue prêté : elles relèvent du planning de son restaurant, peut-être pas encore publié.
  const ids = emps.filter((e) => e.establishmentId === me.establishmentId).map((e) => e.id);
  const absences = ids.length
    ? await dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            inArray(schema.planningAbsences.employeeId, ids),
            gte(schema.planningAbsences.date, monday),
            lte(schema.planningAbsences.date, sunday),
          ),
        )
    : [];
  const people = emps
    .map((e) => {
      const shifts = shiftRows
        .filter((s) => s.employeeId === e.id)
        .map((s) => ({
          id: s.id,
          date: s.date,
          startTime: s.startTime.slice(0, 5),
          endTime: s.endTime.slice(0, 5),
          breakMinutes: s.breakMinutes,
          team: s.team,
          tag: s.tag,
          note: s.note,
          minutes: workedMinutes(s),
          validated: !!s.validatedAt,
          noShow: s.noShow,
          // Heures réelles (pointées, validées) : seulement pour soi ; les collègues ne voient que le planning publié.
          actualStart: e.id === me.id ? (s.actualStart?.slice(0, 5) ?? null) : null,
          actualEnd: e.id === me.id ? (s.actualEnd?.slice(0, 5) ?? null) : null,
          realMinutes: e.id === me.id && s.validatedAt ? realWorkedMinutes(s) : null,
        }));
      return {
        id: e.id,
        name: `${e.firstName} ${e.lastName}`.trim(),
        firstName: e.firstName,
        team: e.team,
        isMe: e.id === me.id,
        shifts,
        absences: absences
          .filter((a) => a.employeeId === e.id)
          .map((a) => ({
            date: a.date,
            // Le motif d'absence d'un collègue (maladie, accident, mise à pied…) ne regarde que lui et la direction :
            // l'équipe voit seulement « Absent ». Le repos hebdomadaire reste écrit, comme sur tout planning affiché.
            kind: e.id === me.id || a.kind === "repos_hebdo" ? a.kind : COLLEAGUE_ABSENT,
            part: a.part,
          })),
        minutes: shifts.reduce((n, s) => n + s.minutes, 0),
      };
    })
    .filter((p) => (p.shifts.length || p.absences.length) && inTeams(p.team));
  const unassigned = shiftRows
    .filter((s) => !s.employeeId && inTeams(s.team))
    .map((s) => ({
      id: s.id,
      date: s.date,
      startTime: s.startTime.slice(0, 5),
      endTime: s.endTime.slice(0, 5),
      team: s.team,
      tag: s.tag,
    }));
  return { ...base, people, unassigned };
}

/** Ses shifts de la semaine dans les autres établissements (prêt), seulement là où la semaine est publiée pour son équipe. */
async function myAwayShifts(ctx: AccessContext, me: { id: string; establishmentId: string }, monday: string, dbx: DB) {
  const rows = await dbx
    .select({ s: schema.shifts, place: schema.establishments.name })
    .from(schema.shifts)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.shifts.establishmentId))
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.employeeId, me.id),
        sql`${schema.shifts.establishmentId} <> ${me.establishmentId}`,
        expectedShift(),
        gte(schema.shifts.date, monday),
        lte(schema.shifts.date, addDays(monday, 6)),
      ),
    );
  if (!rows.length) return [];
  const weeks = await dbx
    .select(sansFichiers(schema.planningWeeks))
    .from(schema.planningWeeks)
    .where(
      and(
        eq(schema.planningWeeks.organizationId, ctx.organizationId),
        inArray(schema.planningWeeks.establishmentId, [...new Set(rows.map((r) => r.s.establishmentId))]),
        eq(schema.planningWeeks.weekStart, monday),
      ),
    );
  const open = (estId: string, team: string) => {
    const w = weeks.find((x) => x.establishmentId === estId);
    return !!w?.publishedAt && (!w.publishedTeams || w.publishedTeams.includes(team));
  };
  return rows
    .filter((r) => open(r.s.establishmentId, r.s.team))
    .map(({ s, place }) => ({
      id: s.id,
      date: s.date,
      startTime: s.startTime.slice(0, 5),
      endTime: s.endTime.slice(0, 5),
      breakMinutes: s.breakMinutes,
      team: s.team,
      tag: s.tag,
      note: s.note,
      minutes: workedMinutes(s),
      validated: !!s.validatedAt,
      noShow: s.noShow,
      actualStart: s.actualStart?.slice(0, 5) ?? null,
      actualEnd: s.actualEnd?.slice(0, 5) ?? null,
      realMinutes: s.validatedAt ? realWorkedMinutes(s) : null,
      place: place as string | null,
    }));
}

/**
 * Semaine d'avant une mutation : le restaurant actuel ne l'a pas publiée pour lui, l'ancien oui. Ses absences y restent
 * visibles (C02-097). `complete` : tous les jours de la semaine relèvent d'un restaurant qui l'a publiée.
 */
async function myWeekBeforeTransfer(
  ctx: AccessContext,
  me: { id: string; establishmentId: string; team: string },
  monday: string,
  dbx: DB,
) {
  const transfers = await employeeTransfers(ctx.organizationId, dbx, me.id);
  if (!transfers.length) return null;
  const homes = new Map(weekDates(monday).map((d) => [d, homeOn(transfers, me, d)]));
  const W = schema.planningWeeks;
  const weeks = await dbx
    .select({ est: W.establishmentId, publishedAt: W.publishedAt, teams: W.publishedTeams })
    .from(W)
    .where(
      and(
        eq(W.organizationId, ctx.organizationId),
        inArray(W.establishmentId, [...new Set(homes.values())]),
        eq(W.weekStart, monday),
      ),
    );
  const open = new Set(weeks.filter((x) => x.publishedAt && (!x.teams || x.teams.includes(me.team))).map((x) => x.est));
  const days = [...homes].filter(([, est]) => open.has(est)).map(([d]) => d);
  if (!days.length) return null;
  const P = schema.planningAbsences;
  const absences = await dbx
    .select({ date: P.date, kind: P.kind, part: P.part })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.employeeId, me.id), inArray(P.date, days)))
    .orderBy(asc(P.date));
  return { absences, complete: days.length === homes.size };
}

/** Jours fériés de la semaine dans le restaurant du salarié (Vendredi saint et 26 décembre en Alsace-Moselle seulement). */
async function weekHolidays(establishmentId: string, days: string[], dbx: DB): Promise<Record<string, string>> {
  // Le code postal n'est lu que si la semaine peut contenir un jour férié (Alsace-Moselle : la liste la plus large).
  if (!days.some((d) => publicHolidayOn(d, "67"))) return {};
  const [est] = await dbx
    .select({ postalCode: schema.establishments.postalCode })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const department = departmentOf(est?.postalCode);
  return Object.fromEntries(
    days.flatMap((d) => {
      const label = publicHolidayOn(d, department);
      return label ? [[d, label]] : [];
    }),
  );
}

/**
 * Application « Mon planning » (v0.235) : seulement les shifts, absences et notes du jour du salarié lui-même,
 * pour la semaine publiée de `anyDate`. Aucun nom de collègue n'en sort.
 */
export async function myPlanningWeek(ctx: AccessContext, anyDate: string, dbx: DB = defaultDb) {
  const w = await publishedWeek(ctx, anyDate, dbx);
  const mine = w.people.find((p) => p.isMe);
  // Audit RH v0.632 : shifts « en prêt » dans un autre restaurant de la même société, montrés dès que ce restaurant a
  // publié la semaine (sans eux, le salarié prêté ne voyait pas où il travaillait).
  const away = await myAwayShifts(ctx, w.me, w.monday, dbx);
  const shifts = [...(mine?.shifts ?? []).map((s) => ({ ...s, place: null as string | null })), ...away].sort(
      (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime),
    ),
    absences = mine?.absences ?? [];
  const before = w.published ? null : await myWeekBeforeTransfer(ctx, w.me, w.monday, dbx);
  if (before) absences.push(...before.absences);
  // v0.395 : SES jours changés (dernière alerte reçue, et changements pas encore signalés : l'alerte part 10 min après).
  let myChange: { at: Date; days: string[] } | null = null;
  if (w.published) {
    const [n] = await dbx
      .select()
      .from(schema.planningNotices)
      .where(
        and(
          eq(schema.planningNotices.organizationId, ctx.organizationId),
          eq(schema.planningNotices.employeeId, w.me.id),
          eq(schema.planningNotices.establishmentId, w.me.establishmentId),
          eq(schema.planningNotices.weekStart, w.monday),
        ),
      );
    const live = n ? changedDays(n.lines, weekLines(w.monday, mine?.shifts ?? [], absences)) : [];
    const days = [...new Set([...(n?.changedDays ?? []), ...live])].sort();
    if (days.length) myChange = { at: live.length && w.changedAt ? w.changedAt : n!.notifiedAt, days };
  }
  return {
    firstName: w.me.firstName,
    monday: w.monday,
    days: w.days,
    holidays: await weekHolidays(w.me.establishmentId, w.days, dbx),
    published: w.published || !!before || away.length > 0,
    // Prêté ailleurs, mais son propre restaurant n'a rien publié : ses autres jours ne sont pas libres, ils sont inconnus.
    ownPublished: w.published || !!before?.complete,
    changedAt: w.changedAt,
    myChange,
    notes: w.notes,
    shifts,
    absences,
    minutes: shifts.reduce((n, s) => n + s.minutes, 0),
  };
}

/* ── Annuaire ──────────────────────────────────────────────────────────── */

/** Collègues en poste (contrat en cours) des établissements accessibles : nom, équipe, poste, compte pour écrire. Pas de coordonnées personnelles. */
export async function directory(ctx: AccessContext, q = "", dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const rows = await dbx
    .select({ e: schema.employees, user: { id: schema.users.id, disabledAt: schema.users.disabledAt } })
    .from(schema.employees)
    .leftJoin(schema.users, eq(schema.users.id, schema.employees.userId))
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), isNull(schema.employees.archivedAt)))
    .orderBy(asc(schema.employees.team), asc(sql`lower(${schema.employees.firstName})`));
  const visible = rows.filter((r) => canAccessEstablishment(ctx, r.e.establishmentId));
  const ids = visible.map((r) => r.e.id);
  const contracts = ids.length
    ? await dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids))
    : [];
  const t = todayParis(),
    needle = q.trim().toLowerCase();
  return visible
    .map((r) => {
      const current = contracts.find((c) => c.employeeId === r.e.id && isActiveOn(c, t));
      return {
        id: r.e.id,
        firstName: r.e.firstName,
        lastName: r.e.lastName,
        team: r.e.team,
        position: current?.position ?? null,
        active: !!current,
        userId: r.user && !r.user.disabledAt ? r.user.id : null,
        isMe: r.e.userId === ctx.userId,
      };
    })
    .filter(
      (p) => p.active && (!needle || trouveMots(`${p.firstName} ${p.lastName} ${p.team} ${p.position ?? ""}`, needle)),
    );
}

/* ── Profil ────────────────────────────────────────────────────────────── */

export async function myProfile(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, me.id))
    .orderBy(desc(schema.employeeContracts.startDate));
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, me.establishmentId));
  const masked = (v: string | null) => {
    if (!v) return null;
    try {
      return mask(open(v));
    } catch {
      return "Illisible";
    }
  };
  const { socialSecurityEnc, ibanEnc, notes: _notes, ...rest } = me;
  const t = todayParis();
  const current = contracts.find((c) => isActiveOn(c, t)) ?? null;
  // L'essai est écrit au contrat d'embauche : un avenant signé pendant l'essai ne le porte pas (C02-191).
  const hire = current
    ? (contractChains(contracts).find((ch) => ch.versions.some((v) => v.id === current.id))?.root ?? current)
    : null;
  const end = current ? endAfterAmendments(contracts, current) : null;
  return {
    employee: rest,
    establishmentName: est?.name ?? "",
    current,
    /** Fin réelle du contrat, avenants à venir compris (C02-189). */
    currentEnd: end?.endDate ?? null,
    nextAmendment: end?.next ?? null,
    /** Fin d'essai, renouvellement signé compris (C02-155). */
    trialEndDate: hire
      ? ((await renewedTrialEnds(ctx.organizationId, [hire], dbx)).get(hire.id) ?? hire.trialEndDate)
      : null,
    contracts,
    socialSecurity: masked(socialSecurityEnc),
    iban: masked(ibanEnc),
  };
}

export const selfContactSchema = z.object({
  phone: z
    .string()
    .trim()
    .max(30)
    .optional()
    .transform((v) => v || null),
  addressLine: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((v) => v || null),
  postalCode: z
    .string()
    .trim()
    .max(10)
    .optional()
    .transform((v) => v || null),
  city: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => v || null),
  emergencyContact: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((v) => v || null),
  emergencyPhone: z
    .string()
    .trim()
    .max(30)
    .optional()
    .transform((v) => v || null),
});

/** Le salarié met à jour ses coordonnées (téléphone, adresse, contact d'urgence). Le reste se modifie par la direction. */
export async function updateMyContact(
  ctx: AccessContext,
  input: z.input<typeof selfContactSchema>,
  dbx: DB = defaultDb,
  shown: ContactValues | null = null,
) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  const v = changedContact(selfContactSchema.parse(input), shown);
  if (!Object.keys(v).length) return;
  const wrong = contactInputError({ ...me, ...v }, me);
  if (wrong) throw new SpaceError(wrong);
  const before = {
    phone: me.phone,
    addressLine: me.addressLine,
    postalCode: me.postalCode,
    city: me.city,
    emergencyContact: me.emergencyContact,
    emergencyPhone: me.emergencyPhone,
  };
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.employees)
      .set({ ...v, updatedAt: new Date() })
      .where(and(eq(schema.employees.id, me.id), eq(schema.employees.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.self_update",
      entityType: "employee",
      entityId: me.id,
      before,
      after: v,
    });
  });
}

/* ── Fichiers du salarié ───────────────────────────────────────────────── */

export const FILE_CATEGORIES = [
  { code: "bulletin", label: "Bulletin de paie" },
  { code: "contrat", label: "Contrat et avenant signés" },
  { code: "attestation", label: "Attestation" },
  { code: "identite", label: "Pièce d'identité, titre de séjour" },
  { code: "sante", label: "Santé, visite médicale" },
  { code: "dpae", label: "Déclaration préalable à l'embauche (DPAE)" },
  { code: "dpae_preparee", label: "DPAE préparée par ALTAIR (à déposer)" },
  { code: "fin_contrat", label: "Documents de fin de contrat" },
  { code: "releve_heures", label: "Relevé d'heures signé" },
  { code: "formation", label: "Attestation de formation" },
  { code: "entretien", label: "Compte rendu d'entretien" },
  { code: "transport", label: "Justificatif de transport (Navigo…)" },
  { code: "autre", label: "Autre document" },
] as const;
export const fileCategoryLabel = (c: string) => FILE_CATEGORIES.find((x) => x.code === c)?.label ?? c;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Type réel du fichier d'après ses premiers octets (le type annoncé par le navigateur n'est pas fiable). */
export function sniffMime(b: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((x, i) => b[i] === x);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return "image/webp";
  return null;
}

async function loadEmployeeFor(ctx: AccessContext, employeeId: string, dbx: DB, lock = false) {
  if (!isUuid(employeeId)) throw new SpaceError("Salarié introuvable.", { code: "introuvable" });
  const query = dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  const [e] = await (lock ? query.for("no key update") : query);
  if (!e) throw new SpaceError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/** Doublon exact d'un fichier salarié (même SHA-256, même organisation) : nommé si l'appelant voit ce salarié, sinon masqué. */
export type FileDuplicate = { id: string; title: string; employeeId: string } | { hidden: true } | null;

export async function uploadEmployeeFileDetailed(
  ctx: AccessContext,
  employeeId: string,
  input: {
    category: string;
    title?: string | null;
    period?: string | null;
    fileName: string;
    bytes: Uint8Array;
    visibleToEmployee?: boolean;
  },
  dbx: DB = defaultDb,
): Promise<{ id: string; duplicate: FileDuplicate }> {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  if (!FILE_CATEGORIES.some((c) => c.code === input.category)) throw new SpaceError("Catégorie obligatoire.");
  if (!input.bytes.length) throw new SpaceError("Fichier vide.");
  if (input.bytes.length > MAX_FILE_BYTES) throw new SpaceError("Fichier trop lourd : 5 Mo au maximum.");
  const mime = sniffMime(input.bytes);
  if (!mime) throw new SpaceError("Format accepté : PDF, JPEG, PNG ou WebP.");
  const period = input.period?.trim() || null;
  if (period && !/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(period)) throw new SpaceError("Mois invalide.");
  if (input.category === "bulletin" && !period) throw new SpaceError("Indiquez le mois du bulletin.");
  // Un fichier de santé ne se dépose que si on peut le relire (team.sensitive, ADR-095/096). Les autres pièces restreintes
  // (contrat, DPAE, identité…) se déposent sans pouvoir être relues : le manager qui embauche range, la direction consulte.
  if (input.category === "sante" && !managerCanReadFile(ctx, input.category))
    throw new SpaceError("Documents de santé : réservés aux rôles qui voient les données sensibles.");
  const title = (
    input.title?.trim() ||
    (input.category === "bulletin" && period
      ? `Bulletin de paie ${period.split("-").reverse().join("/")}`
      : fileCategoryLabel(input.category))
  ).slice(0, 120);
  const fileName = input.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "document";
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  return dbx.transaction(async (tx) => {
    const F = schema.employeeFiles;
    const [d] = await tx
      .select({
        id: F.id,
        title: F.title,
        employeeId: F.employeeId,
        category: F.category,
        est: schema.employees.establishmentId,
      })
      .from(F)
      .innerJoin(schema.employees, eq(schema.employees.id, F.employeeId))
      .where(and(eq(F.organizationId, ctx.organizationId), eq(F.sha256, sha256)))
      .orderBy(asc(F.createdAt))
      .limit(1);
    const duplicate: FileDuplicate = !d
      ? null
      : canAccessEstablishment(ctx, d.est) && managerCanReadFile(ctx, d.category)
        ? { id: d.id, title: d.title, employeeId: d.employeeId }
        : { hidden: true };
    const [row] = await tx
      .insert(F)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        category: input.category,
        title,
        period,
        fileName,
        mime,
        size: input.bytes.length,
        data: sealFileData(input.bytes),
        sha256,
        duplicateOfId: d?.id ?? null,
        visibleToEmployee: input.visibleToEmployee ?? true,
        uploadedBy: ctx.userId,
      })
      .returning({ id: F.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.upload",
      entityType: "employee",
      entityId: e.id,
      after: {
        fileId: row!.id,
        category: input.category,
        title,
        size: input.bytes.length,
        sha256,
        duplicateOf: d?.id ?? null,
      },
    });
    return { id: row!.id, duplicate };
  });
}

export async function uploadEmployeeFile(
  ctx: AccessContext,
  employeeId: string,
  input: {
    category: string;
    title?: string | null;
    period?: string | null;
    fileName: string;
    bytes: Uint8Array;
    visibleToEmployee?: boolean;
  },
  dbx: DB = defaultDb,
): Promise<string> {
  return (await uploadEmployeeFileDetailed(ctx, employeeId, input, dbx)).id;
}

const fileColumns = {
  id: schema.employeeFiles.id,
  employeeId: schema.employeeFiles.employeeId,
  category: schema.employeeFiles.category,
  title: schema.employeeFiles.title,
  period: schema.employeeFiles.period,
  fileName: schema.employeeFiles.fileName,
  mime: schema.employeeFiles.mime,
  size: schema.employeeFiles.size,
  visibleToEmployee: schema.employeeFiles.visibleToEmployee,
  duplicateOfId: schema.employeeFiles.duplicateOfId,
  createdAt: schema.employeeFiles.createdAt,
};

/** Fichiers d'un salarié vus par la direction ; les documents de santé sont masqués sans team.sensitive (on dit combien). */
export async function listEmployeeFilesDetailed(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  const rows = await dbx
    .select(fileColumns)
    .from(schema.employeeFiles)
    .where(and(eq(schema.employeeFiles.organizationId, ctx.organizationId), eq(schema.employeeFiles.employeeId, e.id)))
    .orderBy(desc(schema.employeeFiles.period), desc(schema.employeeFiles.createdAt));
  const files = rows
    .filter((f) => managerCanReadFile(ctx, f.category))
    .map((f) => ({ ...f, sensitivity: fileSensitivity(f.category) }));
  return { files, hiddenCount: rows.length - files.length };
}

export async function listEmployeeFiles(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  return (await listEmployeeFilesDetailed(ctx, employeeId, dbx)).files;
}

export async function myFiles(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me) return [];
  const rows = await dbx
    .select(fileColumns)
    .from(schema.employeeFiles)
    .where(
      and(
        eq(schema.employeeFiles.organizationId, ctx.organizationId),
        eq(schema.employeeFiles.employeeId, me.id),
        eq(schema.employeeFiles.visibleToEmployee, true),
      ),
    )
    .orderBy(desc(schema.employeeFiles.period), desc(schema.employeeFiles.createdAt));
  const since = selfWithdrawSince();
  const sent = rows.some((f) => f.createdAt >= since) ? await selfSentFileIds(ctx, me.id, dbx) : [];
  return rows.map((f) => ({ ...f, canWithdraw: f.createdAt >= since && sent.includes(f.id) }));
}

/** Documents que le salarié peut déposer lui-même depuis « Mon planning » (v0.236). */
export const SELF_UPLOAD_CATEGORIES = [
  { code: "sante", label: "Arrêt maladie, justificatif médical" },
  { code: "identite", label: "Pièce d'identité, titre de séjour" },
  { code: "autre", label: "Autre justificatif" },
] as const;
/** Un document envoyé par erreur se retire soi-même pendant 24 heures ; ensuite, il fait partie du dossier. */
const SELF_WITHDRAW_MS = 24 * 3_600_000;
const selfWithdrawSince = () => new Date(Date.now() - SELF_WITHDRAW_MS);
/**
 * Documents envoyés par le salarié lui-même depuis Mon espace, d'après le journal. « Déposé par » ne suffit pas : un
 * responsable qui signe sa propre demande est aussi l'auteur de l'exemplaire signé, et une preuve ne se retire pas.
 */
async function selfSentFileIds(ctx: AccessContext, employeeId: string, dbx: Pick<DB, "select">): Promise<string[]> {
  const L = schema.auditLog;
  const rows = await dbx
    .select({ id: sql<string | null>`${L.after}->>'fileId'` })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.userId, ctx.userId),
        eq(L.action, "file.self_upload"),
        eq(L.entityId, employeeId),
        gte(L.createdAt, selfWithdrawSince()),
      ),
    );
  return rows.flatMap((r) => (r.id ? [r.id] : []));
}
/** Même titre et même lien à l'envoi et quand le document est retiré. */
const uploadNotice = (me: { id: string; firstName: string; lastName: string }) => ({
  title: `Document déposé par ${me.firstName} ${me.lastName}`,
  href: `/equipe/${me.id}?onglet=documents`,
});

/**
 * Le salarié dépose un document sur sa propre fiche (arrêt maladie, pièce d'identité…). Visible de lui et de la direction
 * (les documents de santé seulement des rôles qui voient les données sensibles). La direction est prévenue sans le motif.
 */
export async function uploadMyFile(
  ctx: AccessContext,
  input: { category: string; title?: string | null; fileName: string; bytes: Uint8Array },
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  if (me.archivedAt) throw new SpaceError("Votre fiche n'est plus active : remettez le document à votre responsable.");
  const cat = SELF_UPLOAD_CATEGORIES.find((c) => c.code === input.category);
  if (!cat) throw new SpaceError("Choisissez le type de document.");
  if (!input.bytes.length) throw new SpaceError("Fichier vide.");
  if (input.bytes.length > MAX_FILE_BYTES) throw new SpaceError("Fichier trop lourd : 5 Mo au maximum.");
  const mime = sniffMime(input.bytes);
  if (!mime) throw new SpaceError("Format accepté : PDF ou photo (JPEG, PNG, WebP).");
  const title = (input.title?.trim() || cat.label).slice(0, 120);
  const fileName = input.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "document";
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `depot_document:${me.id}`);
    // Renvoyé parce que la réponse s'est perdue en route : le responsable recevait deux fois le même papier (tour 59).
    const F = schema.employeeFiles;
    const [same] = await tx
      .select({ title: F.title, createdAt: F.createdAt })
      .from(F)
      .where(
        and(
          eq(F.organizationId, ctx.organizationId),
          eq(F.employeeId, me.id),
          eq(F.category, cat.code),
          eq(F.sha256, sha256),
          eq(F.visibleToEmployee, true),
        ),
      )
      .limit(1);
    if (same)
      throw new SpaceError(
        `Ce document est déjà dans vos documents depuis le ${frDay(jourParis(same.createdAt))} (« ${same.title} ») : pas besoin de le renvoyer.`,
      );
    const [row] = await tx
      .insert(schema.employeeFiles)
      .values({
        organizationId: ctx.organizationId,
        employeeId: me.id,
        category: cat.code,
        title,
        period: null,
        fileName,
        mime,
        size: input.bytes.length,
        data: sealFileData(input.bytes),
        sha256,
        visibleToEmployee: true,
        uploadedBy: ctx.userId,
      })
      .returning({ id: schema.employeeFiles.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.self_upload",
      entityType: "employee",
      entityId: me.id,
      after: { fileId: row!.id, category: cat.code, size: input.bytes.length, sha256 },
    });
    // Santé : seuls les rôles qui peuvent le lire sont prévenus, et le motif n'apparaît jamais dans la notification.
    const managers = await membersWith(
      tx,
      ctx.organizationId,
      cat.code === "sante" ? "team.sensitive" : "team.manage",
      me.establishmentId,
      ctx.userId,
    );
    if (managers.length)
      await dispatchNotification(tx, ctx.organizationId, managers, {
        category: "absences",
        kind: "document_salarie",
        body: "À consulter sur sa fiche, onglet Documents.",
        ...uploadNotice(me),
        email: false,
      });
    return row!.id;
  });
}

/** Le salarié retire un document qu'il vient d'envoyer (mauvaise photo, mauvais fichier), dans les 24 heures. */
export async function withdrawMyFile(ctx: AccessContext, fileId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  if (!isUuid(fileId)) throw new SpaceError("Document introuvable.", { code: "introuvable" });
  const F = schema.employeeFiles;
  const mine = and(
    eq(F.organizationId, ctx.organizationId),
    eq(F.employeeId, me.id),
    inArray(F.id, await selfSentFileIds(ctx, me.id, dbx)),
    gte(F.createdAt, selfWithdrawSince()),
  );
  await dbx.transaction(async (tx) => {
    const [f] = await tx
      .delete(F)
      .where(and(eq(F.id, fileId), mine))
      .returning({ category: F.category, sha256: F.sha256 });
    if (!f)
      throw new SpaceError(
        "Ce document ne peut plus être retiré ici : demandez à votre responsable de le supprimer de votre fiche.",
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.self_withdraw",
      entityType: "employee",
      entityId: me.id,
      before: { fileId, category: f.category, sha256: f.sha256 },
    });
    // L'alerte du responsable ne mène plus à rien, sauf si un autre document récent l'attend sur la fiche.
    const [other] = await tx.select({ id: F.id }).from(F).where(mine).limit(1);
    if (!other) await settleNotifications(tx, ctx.organizationId, { kinds: ["document_salarie"], ...uploadNotice(me) });
  });
}

/**
 * Téléchargement : la direction (team.view, établissement accessible ; team.sensitive en plus pour la santé) ou le salarié lui-même
 * si le fichier lui est visible. Les niveaux « confidentiel » et « restreint » sont inscrits dans file_downloads (ADR-096).
 */
export async function readEmployeeFile(
  ctx: AccessContext,
  fileId: string,
  opts: { disposition?: "inline" | "attachment"; ip?: string | null } = {},
  dbx: DB = defaultDb,
) {
  if (!isUuid(fileId)) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const [f] = await dbx
    .select({ f: schema.employeeFiles, est: schema.employees.establishmentId, userId: schema.employees.userId })
    .from(schema.employeeFiles)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.employeeFiles.employeeId))
    .where(and(eq(schema.employeeFiles.id, fileId), eq(schema.employeeFiles.organizationId, ctx.organizationId)));
  if (!f) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const manager =
    hasPermission(ctx, "team.view") && canAccessEstablishment(ctx, f.est) && managerCanReadFile(ctx, f.f.category);
  const self = f.userId === ctx.userId && f.f.visibleToEmployee;
  if (!manager && !self) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const sensitivity = fileSensitivity(f.f.category);
  if (sensitivity !== "normal") {
    await dbx.transaction(async (tx) => {
      await tx.insert(schema.fileDownloads).values({
        organizationId: ctx.organizationId,
        userId: lecteurReel(ctx),
        source: "employee_file",
        entityId: f.f.id,
        fileName: f.f.fileName,
        sha256: f.f.sha256,
        sensitivity,
        disposition: opts.disposition ?? "inline",
        ip: opts.ip ?? null,
      });
      // « restreint » (santé) : aussi au journal d'audit, comme les documents d'entreprise restreints (ADR-096). Sans le titre ni le nom du fichier.
      if (sensitivity === "restreint")
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "file.download",
          entityType: "employee",
          entityId: f.f.employeeId,
          after: { fileId: f.f.id, category: f.f.category, disposition: opts.disposition ?? "inline", self: !manager },
          ip: opts.ip ?? null,
        });
    });
  }
  return { fileName: f.f.fileName, mime: f.f.mime, data: openFileData(f.f.data) };
}

/** Suppression physique (garde-fous : team.manage, organisation, établissement, team.sensitive pour la santé, audit). Pas d'historique de versions (K-134). */
export async function deleteEmployeeFile(ctx: AccessContext, fileId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(fileId)) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const [f] = await dbx
    .select({ ...fileColumns, est: schema.employees.establishmentId })
    .from(schema.employeeFiles)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.employeeFiles.employeeId))
    .where(and(eq(schema.employeeFiles.id, fileId), eq(schema.employeeFiles.organizationId, ctx.organizationId)));
  if (!f) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, f.est, dbx);
  // Même règle que la lecture : un fichier de santé sans team.sensitive n'existe pas pour l'appelant.
  if (!managerCanReadFile(ctx, f.category)) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.employeeFiles).where(eq(schema.employeeFiles.id, fileId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.delete",
      entityType: "employee",
      entityId: f.employeeId,
      before: { fileId, category: f.category, title: f.title },
    });
  });
}

/* ── Demandes d'absence ────────────────────────────────────────────────── */

/** Ce qu'un salarié peut demander lui-même (la maladie se déclare par l'arrêt de travail transmis à la direction). */
export const REQUESTABLE_KINDS = ABSENCE_KINDS.filter((k) =>
  ["conge_paye", "repos_hebdo", "recuperation", "evenement_familial", "sans_solde", "indisponibilite"].includes(k.code),
);
export const REQUEST_STATUS_LABEL: Record<string, string> = {
  en_attente: "En attente",
  acceptee: "Acceptée",
  refusee: "Refusée",
  annulee: "Annulée",
};

export const absenceRequestSchema = z.object({
  kind: z.string().refine((k) => REQUESTABLE_KINDS.some((x) => x.code === k), "Type d'absence obligatoire"),
  part: z.enum(["journee", "matin", "apres_midi"]).default("journee"),
  startDate: isoDate,
  endDate: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null),
  comment: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => v || null),
});

export async function requestAbsence(
  ctx: AccessContext,
  input: z.input<typeof absenceRequestSchema>,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  if (me.archivedAt) throw new SpaceError("Votre fiche n'est plus active : adressez-vous à votre responsable.");
  const v = absenceRequestSchema.parse(input);
  const end = v.endDate ? isoDate.parse(v.endDate) : v.startDate;
  if (end < v.startDate) throw new SpaceError("La fin précède le début.");
  if (v.startDate < todayParis()) throw new SpaceError("La date de début est passée.");
  const days = Math.round((Date.parse(end) - Date.parse(v.startDate)) / 86_400_000) + 1;
  if (days > MAX_REQUEST_DAYS) throw new SpaceError(`${MAX_REQUEST_DAYS} jours au maximum par demande.`);
  if (v.part !== "journee" && end !== v.startDate) throw new SpaceError("Une demi-journée porte sur un seul jour.");
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `demande_absence:${me.id}`);
    // Même demande déjà envoyée (double appui, réseau lent) : une seule suffit au responsable.
    const A = schema.absenceRequests;
    const waiting = await tx
      .select({ kind: A.kind, part: A.part, startDate: A.startDate, endDate: A.endDate })
      .from(A)
      .where(
        and(
          eq(A.organizationId, ctx.organizationId),
          eq(A.employeeId, me.id),
          eq(A.status, "en_attente"),
          lte(A.startDate, end),
          gte(A.endDate, v.startDate),
        ),
      )
      .orderBy(asc(A.startDate));
    if (waiting.some((w) => w.kind === v.kind && w.part === v.part && w.startDate === v.startDate && w.endDate === end))
      throw new SpaceError("Vous avez déjà envoyé cette demande : elle attend la réponse de votre responsable.");
    // Dates corrigées sans annuler la première : acceptées toutes les deux, elles posaient aussi les jours abandonnés.
    // Matin et après-midi du même jour restent deux demandes possibles.
    const clash = waiting.find((w) => w.part === "journee" || v.part === "journee" || w.part === v.part);
    if (clash)
      throw new SpaceError(
        `Une demande en attente couvre déjà ces jours (${describeRequest(clash)}). Pour changer, annulez-la d'abord dans « Mes demandes ».`,
      );
    const [row] = await tx
      .insert(schema.absenceRequests)
      .values({
        organizationId: ctx.organizationId,
        employeeId: me.id,
        kind: v.kind as AbsenceKindCode,
        part: v.part,
        startDate: v.startDate,
        endDate: end,
        comment: v.comment,
        createdBy: ctx.userId,
      })
      .returning({ id: schema.absenceRequests.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence_request.create",
      entityType: "employee",
      entityId: me.id,
      after: { id: row!.id, kind: v.kind, from: v.startDate, until: end, part: v.part },
    });
    // Responsables (droit équipe, même établissement) : cloche et push selon leurs préférences ; l'e-mail part toujours à la boîte de l'organisation.
    const what = describeRequest({ kind: v.kind, startDate: v.startDate, endDate: end, part: v.part });
    const managers = await membersWith(tx, ctx.organizationId, "team.manage", me.establishmentId, ctx.userId);
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "absences",
      kind: "absence_demande",
      title: absenceTitle(me),
      body: what,
      href: "/equipe/demandes",
      establishmentId: me.establishmentId,
      email: false,
    });
    const cfg = await activeMailConfig(ctx.organizationId, tx);
    if (cfg)
      await enqueueMail(
        tx,
        ctx.organizationId,
        {
          kind: "absence_demande",
          to: cfg.address,
          ...absenceRequestMail({
            employee: `${me.firstName} ${me.lastName}`,
            what,
            comment: v.comment,
            link: `${cfg.appUrl}/equipe/demandes`,
            sender: cfg.senderName,
          }),
        },
        cfg,
      );
    return row!.id;
  });
}

/** Champs d'identité dont le salarié peut demander la correction (audit ChatGPT PEO-14, v0.564). */
export const CORRECTION_FIELDS = [
  { code: "nom", label: "Nom ou prénom" },
  { code: "civilite", label: "Civilité" },
  { code: "naissance", label: "Date ou lieu de naissance" },
  { code: "nationalite", label: "Nationalité" },
  { code: "securite_sociale", label: "Numéro de sécurité sociale" },
  { code: "iban", label: "IBAN" },
  { code: "contrat", label: "Contrat (poste, durée, dates)" },
] as const;
const correctionSchema = z.object({
  field: z.enum(CORRECTION_FIELDS.map((f) => f.code) as [string, ...string[]], {
    message: "Choisissez l'information à corriger.",
  }),
  message: z
    .string()
    .trim()
    .max(300, "300 caractères au plus.")
    .optional()
    .transform((v) => v || null),
});

/**
 * Le salarié demande la correction d'une information de sa fiche qu'il ne peut pas modifier lui-même. Les responsables
 * (droit équipe, même établissement) sont prévenus dans ALTAIR ; rien n'est changé avant leur correction. Le journal garde
 * le champ concerné, jamais le message (qui peut contenir une donnée personnelle).
 */
export async function requestProfileCorrection(
  ctx: AccessContext,
  input: z.input<typeof correctionSchema>,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  const v = correctionSchema.parse(input);
  const label = CORRECTION_FIELDS.find((f) => f.code === v.field)!.label;
  await dbx.transaction(async (tx) => {
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.correction_request",
      entityType: "employee",
      entityId: me.id,
      after: { field: v.field },
    });
    const managers = await membersWith(tx, ctx.organizationId, "team.manage", me.establishmentId, ctx.userId);
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "absences",
      kind: "fiche_correction",
      title: `${me.firstName} ${me.lastName} demande une correction : ${label}`,
      body: v.message ?? "Contactez le salarié pour connaître la bonne information.",
      href: `/equipe/${me.id}`,
      email: false,
    });
  });
  return label;
}

export async function myAbsenceRequests(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me) return [];
  return (
    dbx
      .select()
      .from(schema.absenceRequests)
      .where(
        and(
          eq(schema.absenceRequests.organizationId, ctx.organizationId),
          eq(schema.absenceRequests.employeeId, me.id),
        ),
      )
      // En attente d'abord : une demande faite tôt reste visible, et annulable, même après beaucoup d'autres.
      .orderBy(sql`${schema.absenceRequests.status} = 'en_attente' DESC`, desc(schema.absenceRequests.createdAt))
      .limit(100)
  );
}

export async function cancelAbsenceRequest(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  if (!isUuid(id)) throw new SpaceError("Demande introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const [r] = await tx
      .update(schema.absenceRequests)
      .set({ status: "annulee" })
      .where(
        and(
          eq(schema.absenceRequests.id, id),
          eq(schema.absenceRequests.organizationId, ctx.organizationId),
          eq(schema.absenceRequests.employeeId, me.id),
          eq(schema.absenceRequests.status, "en_attente"),
        ),
      )
      .returning();
    if (!r) throw new SpaceError("Seule une demande en attente peut être annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence_request.cancel",
      entityType: "employee",
      entityId: me.id,
      after: { id },
    });
    await settleAbsence(tx, ctx.organizationId, me, r);
  });
}

/** Demande traitée ou annulée : elle n'est plus « non lue » chez les responsables. */
const settleAbsence = (
  tx: Parameters<typeof settleNotifications>[0],
  organizationId: string,
  e: { firstName: string; lastName: string },
  r: Parameters<typeof describeRequest>[0],
) =>
  settleNotifications(tx, organizationId, {
    kinds: ["absence_demande"],
    title: absenceTitle(e),
    body: describeRequest(r),
  });
export const absenceTitle = (e: { firstName: string; lastName: string }) =>
  `Demande d'absence : ${e.firstName} ${e.lastName}`;

/**
 * Jours fériés compris dans une demande de congés payés et décomptés comme un congé (v0.889). Un férié chômé n'est pas un
 * jour de congé ; un férié travaillé par le restaurant en est un : c'est au responsable de le dire en acceptant.
 */
export function holidaysInRequest(
  r: { kind: string; part: string; startDate: string; endDate: string },
  unit: LeaveUnit,
  postalCode: string | null,
): { date: string; label: string }[] {
  return holidaysInLeave(r, unit, departmentOf(postalCode));
}

/** Demandes des établissements accessibles : en attente d'abord, puis les 20 dernières décisions. */
export async function listAbsenceRequests(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const allowed = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!allowed.length) return { pending: [], decided: [] };
  const found = await dbx
    .select({
      r: schema.absenceRequests,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      team: schema.employees.team,
      establishmentId: schema.employees.establishmentId,
      postalCode: schema.establishments.postalCode,
    })
    .from(schema.absenceRequests)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.absenceRequests.employeeId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.employees.establishmentId))
    .where(
      and(
        eq(schema.absenceRequests.organizationId, ctx.organizationId),
        inArray(schema.employees.establishmentId, allowed),
      ),
    )
    .orderBy(asc(schema.absenceRequests.startDate));
  const rows = found.map((x) => ({ ...x, r: withVisibleKinds(ctx, [x.r])[0]! }));
  const waiting = found.filter((x) => x.r.status === "en_attente");
  // Absences déjà posées sur les jours demandés : accepter les garde (C02-074), le responsable le sait avant de répondre.
  const P = schema.planningAbsences,
    E = schema.employees;
  const during = and(
    eq(P.organizationId, ctx.organizationId),
    gte(
      P.date,
      waiting.reduce((m, x) => (x.r.startDate < m ? x.r.startDate : m), "9999-12-31"),
    ),
    lte(
      P.date,
      waiting.reduce((m, x) => (x.r.endDate > m ? x.r.endDate : m), "0001-01-01"),
    ),
  );
  // Collègues de la même équipe déjà absents : le responsable les voit avant d'accepter (C02-169).
  const teamKey = (x: { establishmentId: string | null; team: string }) => `${x.establishmentId}/${x.team}`;
  const away = waiting.length
    ? await dbx
        .select({
          employeeId: P.employeeId,
          firstName: E.firstName,
          lastName: E.lastName,
          team: E.team,
          establishmentId: E.establishmentId,
          date: P.date,
          part: P.part,
        })
        .from(P)
        .innerJoin(E, eq(E.id, P.employeeId))
        .where(
          and(
            during,
            isNull(E.archivedAt),
            notInArray(P.kind, ["repos_hebdo", "ferie"]),
            inArray(E.establishmentId, [...new Set(waiting.map((x) => x.establishmentId))]),
          ),
        )
    : [];
  const spans = new Map<string, AwaySpan[]>();
  const addSpan = (key: string, s: AwaySpan) => spans.set(key, [...(spans.get(key) ?? []), s]);
  for (const a of away)
    addSpan(teamKey(a), {
      employeeId: a.employeeId,
      name: `${a.firstName} ${a.lastName}`.trim(),
      from: a.date,
      to: a.date,
      part: a.part,
      waiting: false,
    });
  for (const w of waiting)
    addSpan(teamKey(w), {
      employeeId: w.r.employeeId,
      name: `${w.firstName} ${w.lastName}`.trim(),
      from: w.r.startDate,
      to: w.r.endDate,
      part: w.r.part,
      waiting: true,
    });
  const posted = waiting.length
    ? await dbx
        .select({ employeeId: P.employeeId, date: P.date, kind: P.kind, part: P.part })
        .from(P)
        .where(and(during, inArray(P.employeeId, [...new Set(waiting.map((x) => x.r.employeeId))])))
    : [];
  const keptFor = (r: typeof schema.absenceRequests.$inferSelect): PostedAbsence[] =>
    withVisibleKinds(
      ctx,
      posted.filter(
        (p) =>
          p.employeeId === r.employeeId &&
          p.date >= r.startDate &&
          p.date <= r.endDate &&
          overlapsPart(p.part, r.part) &&
          blocksLeave(p.kind, r.kind),
      ),
    ).map(({ date, kind, part }) => ({ date, kind, part }));
  return {
    pending: rows
      .filter((x) => x.r.status === "en_attente")
      .map((x) => ({
        ...x,
        kept: keptFor(waiting.find((w) => w.r.id === x.r.id)!.r),
        away: awayDuring(x.r, spans.get(teamKey(x)) ?? []),
      })),
    decided: rows
      .filter((x) => x.r.status !== "en_attente")
      .sort((a, b) => (b.r.decidedAt ?? b.r.createdAt).getTime() - (a.r.decidedAt ?? a.r.createdAt).getTime())
      .slice(0, 20),
  };
}

/** Demandes d'absence à décider, pour l'accueil : le nom et les dates, jamais le motif. */
export async function pendingAbsenceRequests(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const allowed = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!allowed.length) return [];
  const R = schema.absenceRequests,
    E = schema.employees;
  return dbx
    .select({
      id: R.id,
      establishmentId: E.establishmentId,
      firstName: E.firstName,
      lastName: E.lastName,
      startDate: R.startDate,
      endDate: R.endDate,
    })
    .from(R)
    .innerJoin(E, eq(E.id, R.employeeId))
    .where(
      and(eq(R.organizationId, ctx.organizationId), eq(R.status, "en_attente"), inArray(E.establishmentId, allowed)),
    )
    .orderBy(asc(R.startDate), asc(R.createdAt));
}

export async function pendingRequestCount(ctx: AccessContext, dbx: DB = defaultDb) {
  try {
    assertPermission(ctx, "team.view");
  } catch {
    return 0;
  }
  const rows = await dbx
    .select({ est: schema.employees.establishmentId })
    .from(schema.absenceRequests)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.absenceRequests.employeeId))
    .where(
      and(
        eq(schema.absenceRequests.organizationId, ctx.organizationId),
        eq(schema.absenceRequests.status, "en_attente"),
      ),
    );
  return rows.filter((r) => canAccessEstablishment(ctx, r.est)).length;
}

/**
 * Accepter pose l'absence au planning (même règle que la saisie directe) ; refuser garde une trace avec le motif.
 * Une absence déjà posée (arrêt maladie, férié…) reste : la demande ne prend que les jours libres, et `kept` dit ce qui a
 * été gardé (C02-074). `holidaysOff` : le restaurant est fermé les jours fériés de la période, posés « Jour férié chômé » et non en congés payés.
 */
export async function decideAbsenceRequest(
  ctx: AccessContext,
  id: string,
  accept: boolean,
  note?: string | null,
  dbx: DB = defaultDb,
  opts: { holidaysOff?: boolean } = {},
): Promise<{ kept: PostedAbsence[] }> {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new SpaceError("Demande introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({
      r: schema.absenceRequests,
      est: schema.employees.establishmentId,
      postalCode: schema.establishments.postalCode,
    })
    .from(schema.absenceRequests)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.absenceRequests.employeeId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.employees.establishmentId))
    .where(and(eq(schema.absenceRequests.id, id), eq(schema.absenceRequests.organizationId, ctx.organizationId)));
  if (!r) throw new SpaceError("Demande introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.est, dbx);
  if (r.r.status !== "en_attente") throw new SpaceError("Cette demande a déjà été traitée.");
  const decisionNote = note?.trim().slice(0, 500) || null;
  let kept: PostedAbsence[] = [];
  await dbx.transaction(async (tx) => {
    // Garde sur le statut : une annulation ou une autre décision arrivée entre-temps l'emporte, rien n'est posté au planning.
    const [done] = await tx
      .update(schema.absenceRequests)
      .set({ status: accept ? "acceptee" : "refusee", decidedBy: ctx.userId, decidedAt: new Date(), decisionNote })
      .where(
        and(
          eq(schema.absenceRequests.id, id),
          eq(schema.absenceRequests.organizationId, ctx.organizationId),
          eq(schema.absenceRequests.status, "en_attente"),
        ),
      )
      .returning({ id: schema.absenceRequests.id });
    if (!done) throw new SpaceError("Cette demande a déjà été traitée.");
    // Dans la même transaction : si la suite échoue, l'absence n'est pas posée et la demande reste en attente.
    if (accept) {
      const set = await setAbsence(
        ctx,
        {
          employeeId: r.r.employeeId,
          date: r.r.startDate,
          until: r.r.endDate,
          kind: r.r.kind,
          part: r.r.part,
          note: r.r.comment,
        },
        tx,
        { keepExisting: r.r.kind },
      );
      if (!set.posted)
        throw new SpaceError(
          `Ces jours ont déjà une absence : ${postedAbsencesText(set.kept)}. Refusez la demande, ou retirez d'abord cette absence au planning.`,
        );
      kept = set.kept;
    }
    // Tous les fériés de la période, quel que soit le décompte (« ouvrables » : le plus large).
    if (accept && opts.holidaysOff)
      for (const h of holidaysInRequest(r.r, "ouvrables", r.postalCode))
        await setAbsence(ctx, { employeeId: r.r.employeeId, date: h.date, kind: "ferie" }, tx, {
          keepExisting: r.r.kind,
        });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: accept ? "absence_request.accept" : "absence_request.refuse",
      entityType: "employee",
      entityId: r.r.employeeId,
      after: { id, note: decisionNote, ...(accept && opts.holidaysOff ? { holidaysOff: true } : {}) },
    });
    const cfg = await teamMailConfig(ctx.organizationId, tx);
    const [e] = await tx
      .select({
        email: schema.employees.email,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
        userId: schema.employees.userId,
      })
      .from(schema.employees)
      .where(eq(schema.employees.id, r.r.employeeId));
    if (e) await settleAbsence(tx, ctx.organizationId, e, r.r);
    if (e?.userId) {
      // Salarié avec un accès : centre de notifications (ses préférences décident de l'e-mail).
      const d = await dispatchNotification(tx, ctx.organizationId, [e.userId], {
        category: "absences",
        kind: "absence_reponse",
        title: `Demande d'absence ${accept ? "acceptée" : "refusée"}`,
        body: `${describeRequest(r.r)}${decisionNote ? ` · ${decisionNote}` : ""}`,
        // Absences de Mon espace : « /moi/profil » renvoyait un compte « Mon planning » à son planning, sans la réponse.
        href: "/mon-planning/absences",
        email: ({ cfg: c }) =>
          absenceDecisionMail({
            firstName: e.firstName,
            what: describeRequest(r.r),
            accepted: accept,
            note: decisionNote,
            link: `${c.appUrl}/mon-planning/absences`,
            sender: c.senderName,
          }),
      });
      if (d.inApp || d.email || d.push || d.sms) return;
      // Alertes d'absence coupées par le salarié lui-même : pas d'e-mail à l'adresse de sa fiche malgré son choix.
      if (await hasActiveAccount(tx, ctx.organizationId, e.userId)) return;
    }
    if (cfg && e?.email)
      await enqueueMail(
        tx,
        ctx.organizationId,
        {
          kind: "absence_reponse",
          to: e.email,
          ...absenceDecisionMail({
            firstName: e.firstName,
            what: describeRequest(r.r),
            accepted: accept,
            note: decisionNote,
            link: `${cfg.appUrl}/mon-planning/absences`,
            sender: cfg.senderName,
          }),
        },
        cfg,
      );
  });
  return { kept };
}

/* ── Accès salarié (compte et invitation) ──────────────────────────────── */

export async function employeeAccess(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  if (!e.userId) return { linked: false as const, email: e.email };
  const [u0] = await dbx
    .select({
      email: schema.users.email,
      lastLoginAt: schema.users.lastLoginAt,
      disabledAt: schema.users.disabledAt,
      createdBy: schema.users.createdByOrganizationId,
    })
    .from(schema.users)
    .where(eq(schema.users.id, e.userId));
  // Compte supprimé par le salarié lui-même (ADR-418) : un nouvel accès peut être ouvert.
  if (u0 && isErasedEmail(u0.email)) return { linked: false as const, email: e.email };
  // Compte partagé créé par une autre organisation : sa dernière connexion et son état ne regardent pas cette organisation.
  const shared =
    !!u0 && u0.createdBy !== ctx.organizationId && (await hasMembershipOutside(dbx, e.userId, ctx.organizationId));
  const u = u0 && shared ? { ...u0, lastLoginAt: null, disabledAt: null } : u0;
  const [m] = await dbx
    .select({
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
    })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, e.userId), eq(schema.memberships.organizationId, ctx.organizationId)));
  const [inv] = await dbx
    .select({ expiresAt: schema.accountInvites.expiresAt })
    .from(schema.accountInvites)
    .where(
      and(
        eq(schema.accountInvites.userId, e.userId),
        eq(schema.accountInvites.organizationId, ctx.organizationId),
        isNull(schema.accountInvites.usedAt),
      ),
    )
    .orderBy(desc(schema.accountInvites.createdAt))
    .limit(1);
  return {
    linked: true as const,
    email: u?.email ?? e.email,
    lastLoginAt: u?.lastLoginAt ?? null,
    role: m?.role ?? null,
    parts: m ? partsOfMembership(m) : null,
    active: !!m && !u?.disabledAt,
    /** Fin de la dernière invitation jamais ouverte, dépassée ou non : l'écran dit quand il faut la renvoyer (C07-069). */
    inviteUntil: inv?.expiresAt ?? null,
    shared,
  };
}

/**
 * Ouvre l'accès du salarié : compte (créé si besoin, rôle « Employé » limité à son établissement), lien avec la fiche,
 * et lien d'invitation valable 7 jours pour choisir son mot de passe. Un compte existant qui s'est déjà connecté
 * n'obtient jamais de lien (il garde son mot de passe) : impossible de prendre la main sur le compte d'un autre.
 * Un compte d'une autre organisation n'est jamais rattaché (refus) : la personne n'a rien accepté.
 */
export const EMPLOYEE_ACCESS_KINDS = ["staff", "cuisine", "rh"] as const;
export type EmployeeAccessKind = (typeof EMPLOYEE_ACCESS_KINDS)[number];
const isAccessKind = (k: string): k is EmployeeAccessKind => (EMPLOYEE_ACCESS_KINDS as readonly string[]).includes(k);

/** On ne donne pas plus de droits qu'on en a : un responsable sans données sensibles n'ouvre pas un accès RH. */
function assertCanGive(ctx: AccessContext, perms: Iterable<Permission>) {
  for (const p of perms)
    if (!hasPermission(ctx, p))
      throw new SpaceError(
        "Cet accès donne des droits que vous n'avez pas vous-même : demandez au propriétaire ou à la direction.",
      );
}

/** Cases d'accès demandées : liste de cases, ou ancien type unique (staff / cuisine / rh). */
function resolveParts(input: EmployeeAccessKind | readonly string[]): AccessPart[] {
  const parts = typeof input === "string" ? (isAccessKind(input) ? partsOfKind(input) : []) : normalizeParts(input);
  if (!parts.length)
    throw new SpaceError(
      typeof input === "string"
        ? "Type d'accès invalide."
        : "Cochez au moins un module : HACCP, Mon planning, Pointeuse, Commande, Marketing ou RH et planning.",
    );
  return parts;
}

/**
 * Un e-mail par accès ajouté (v0.256) : lien de l'application du module à installer sur le téléphone. Rien sans boîte
 * d'envoi active. Renvoie le nombre d'e-mails mis en file.
 */
async function queueAppInstallMails(
  tx: DB,
  ctx: AccessContext,
  to: { email: string; firstName: string },
  parts: readonly AccessPart[],
  password: "invitation" | "fixed" | "existing",
): Promise<number> {
  if (!parts.length) return 0;
  const cfg = await teamMailConfig(ctx.organizationId, tx);
  if (!cfg) return 0;
  const [org] = await tx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  let n = 0;
  for (const p of parts) {
    const apps = appsForPart(p).map((a) => ({ name: a.name, link: `${cfg.appUrl}${a.path}` }));
    if (
      await enqueueMail(
        tx,
        ctx.organizationId,
        {
          kind: "app_install",
          to: to.email,
          ...appInstallMail({
            firstName: to.firstName,
            organization: org?.name ?? "",
            access: partLabel(p),
            apps,
            password,
            sender: cfg.senderName,
          }),
        },
        cfg,
      )
    )
      n++;
  }
  return n;
}

export async function grantEmployeeAccess(
  ctx: AccessContext,
  employeeId: string,
  dbx: DB = defaultDb,
  access: EmployeeAccessKind | readonly string[] = "staff",
  password?: string | null,
  shown?: string,
): Promise<
  | { token: string; expiresAt: Date; emailed: boolean; reason: null; passwordSet?: false }
  | {
      token: null;
      expiresAt: null;
      emailed: false;
      reason: "existing" | "shared_pending" | "password";
      passwordSet?: boolean;
    }
> {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  const parts = resolveParts(access);
  // Mot de passe choisi par le responsable (v0.235) : le salarié se connecte tout de suite, sans lien d'invitation.
  const pw = password?.trim() ? password : null;
  if (pw) {
    const policy = validatePasswordPolicy(pw);
    if (policy) throw new SpaceError(policy);
  }
  const want = accessForParts(parts);
  const kind = want.role;
  assertCanGive(ctx, want.permissions);
  return dbx.transaction(async (tx) => {
    // Fiche verrouillée : accès donné et retiré, ou départ enregistré, au même instant (C13-130).
    const e = await loadEmployeeFor(ctx, employeeId, tx, true);
    if (e.archivedAt) throw new SpaceError("Ce salarié a quitté l'entreprise.");
    if (!e.email) throw new SpaceError("Renseignez d'abord l'e-mail du salarié sur sa fiche.");
    const email = e.email.trim().toLowerCase();
    // Verrou sur le compte : deux organisations ne le reprennent pas en même temps.
    let [u] = await tx
      .select(userColumns)
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${email}`)
      .limit(1)
      .for("no key update");
    if (e.userId && u && e.userId !== u.id) {
      const [old] = await tx
        .select({ email: schema.users.email })
        .from(schema.users)
        .where(eq(schema.users.id, e.userId));
      if (old && !isErasedEmail(old.email)) throw new SpaceError("La fiche est déjà reliée à un autre compte.");
    }
    const created = !u;
    if (!u) {
      u = await insertUser(tx, {
        email,
        displayName: `${e.firstName} ${e.lastName}`,
        createdByOrganizationId: ctx.organizationId,
      });
    }
    const user = u!;
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, user.id), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("update");
    assertPartsShown(m, shown);
    // Accès ajoutés (un e-mail d'installation chacun, v0.256) : tous pour un nouveau membre, les nouveaux pour un salarié déjà relié.
    const newParts = !m ? parts : isAccessKind(m.role) ? addedParts(partsOfMembership(m) ?? [], parts) : [];
    // Pas encore membre : compte d'une autre organisation refusé ; compte jamais utilisé repris par cette organisation.
    if (!m && !created && (await assertAttachable(tx, user, ctx.organizationId, (msg) => new SpaceError(msg)))) {
      await tx
        .update(schema.users)
        .set({ createdByOrganizationId: ctx.organizationId })
        .where(eq(schema.users.id, user.id));
    }
    if (!m) {
      const [nm] = await tx
        .insert(schema.memberships)
        .values({
          userId: user.id,
          organizationId: ctx.organizationId,
          role: kind,
          allEstablishments: false,
          permissionsAdded: want.added,
          permissionsRemoved: want.removed,
        })
        .returning({ id: schema.memberships.id });
      await tx
        .insert(schema.membershipEstablishments)
        .values({ membershipId: nm!.id, establishmentId: e.establishmentId });
    } else if (isAccessKind(m.role)) {
      // Les droits actuels doivent aussi être à la portée de celui qui les change.
      assertCanGive(ctx, effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved));
      await tx
        .update(schema.memberships)
        .set({ role: kind, permissionsAdded: want.added, permissionsRemoved: want.removed })
        .where(eq(schema.memberships.id, m.id));
    }
    await tx
      .update(schema.employees)
      .set({ userId: user.id, updatedAt: new Date() })
      .where(eq(schema.employees.id, e.id));
    // Nouveau lien seulement pour un compte créé ici, ou pour un compte déjà invité (par n'importe quelle organisation) jamais connecté
    // et sans accès à une autre organisation. Un compte jamais invité (ex. le propriétaire créé à l'installation) n'en reçoit pas.
    const [prior] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.accountInvites)
      .where(eq(schema.accountInvites.userId, user.id));
    const foreign = !created && (await hasMembershipOutside(tx, user.id, ctx.organizationId));
    const canInvite = created || (!user.lastLoginAt && (prior?.n ?? 0) > 0 && !foreign);
    let token: string | null = null,
      expiresAt: Date | null = null;
    if (pw) {
      // Jamais sur le compte d'un autre : seulement un compte créé ici (ou repris ici) qui n'a d'accès nulle part ailleurs.
      if (!created && !canSetPassword(user, ctx.organizationId, foreign))
        throw new SpaceError(
          "Ce compte existe déjà et se connecte avec son propre mot de passe : laissez le champ « Mot de passe » vide.",
        );
      if (user.id === ctx.userId) throw new SpaceError("Changez votre propre mot de passe depuis votre profil.");
      if (m && !isAccessKind(m.role))
        throw new SpaceError("Ce compte a un rôle de responsable : il change son mot de passe lui-même.");
      await tx
        .update(schema.users)
        .set({
          passwordHash: await hashPassword(pw),
          passwordChangedAt: new Date(),
          passwordMustChange: true,
          failedLoginCount: 0,
          lockedUntil: null,
        })
        .where(eq(schema.users.id, user.id));
      await closeInvites(tx, user.id);
      const appMails = await queueAppInstallMails(tx, ctx, { email, firstName: e.firstName }, newParts, "fixed");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "employee.access_grant",
        entityType: "employee",
        entityId: e.id,
        after: { userId: user.id, created, invite: false, passwordSet: true, kind, parts, appMails },
      });
      return { token: null, expiresAt: null, emailed: false as const, reason: "password" as const, passwordSet: true };
    }
    if (canInvite) {
      await tx
        .update(schema.accountInvites)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(schema.accountInvites.userId, user.id),
            eq(schema.accountInvites.organizationId, ctx.organizationId),
            isNull(schema.accountInvites.usedAt),
          ),
        );
      token = randomBytes(32).toString("base64url");
      expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
      await tx.insert(schema.accountInvites).values({
        organizationId: ctx.organizationId,
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
        createdBy: ctx.userId,
      });
    }
    let emailed = false;
    if (token && expiresAt) {
      const cfg = await teamMailConfig(ctx.organizationId, tx);
      const [org] = await tx
        .select({ name: schema.organizations.name })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, ctx.organizationId));
      if (cfg)
        emailed = await enqueueMail(
          tx,
          ctx.organizationId,
          {
            kind: "invitation",
            to: email,
            ...invitationMail({
              firstName: e.firstName,
              organization: org?.name ?? "",
              link: `${cfg.appUrl}/bienvenue#jeton=${token}`,
              expiresAt,
              sender: cfg.senderName,
            }),
          },
          cfg,
        );
    }
    // Sans lien : compte existant (il garde son mot de passe) ou compte partagé jamais activé (« mot de passe oublié »).
    const reason = token ? null : !user.lastLoginAt && foreign ? ("shared_pending" as const) : ("existing" as const);
    const appMails = await queueAppInstallMails(
      tx,
      ctx,
      { email, firstName: e.firstName },
      newParts,
      token ? "invitation" : "existing",
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.access_grant",
      entityType: "employee",
      entityId: e.id,
      after: { userId: user.id, created, invite: canInvite, emailed, kind, parts, reason, appMails },
    });
    return token && expiresAt
      ? { token, expiresAt, emailed, reason: null }
      : { token: null, expiresAt: null, emailed: false, reason: reason ?? "existing" };
  });
}

/** Le responsable peut-il fixer le mot de passe de ce compte ? Compte créé par son organisation, sans accès ailleurs, ni administrateur ALTAIR. */
function canSetPassword(
  user: { createdByOrganizationId: string | null; platformAdmin: boolean; platformPurchasing: boolean },
  organizationId: string,
  foreign: boolean,
) {
  return user.createdByOrganizationId === organizationId && !foreign && !user.platformAdmin && !user.platformPurchasing;
}

/**
 * Nouveau mot de passe choisi par le responsable pour un salarié (oubli, première connexion) : seulement pour un accès
 * salarié créé par cette organisation et sans accès ailleurs. Les sessions ouvertes du salarié sont fermées.
 */
export async function setEmployeePassword(
  ctx: AccessContext,
  employeeId: string,
  password: string,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  const policy = validatePasswordPolicy(password);
  if (policy) throw new SpaceError(policy);
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  if (!e.userId) throw new SpaceError("Ce salarié n'a pas encore d'accès.");
  if (e.userId === ctx.userId) throw new SpaceError("Changez votre propre mot de passe depuis votre profil.");
  await dbx.transaction(async (tx) => {
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId!), eq(schema.memberships.organizationId, ctx.organizationId)));
    if (!m) throw new SpaceError("Ce salarié n'a pas encore d'accès.");
    if (!isAccessKind(m.role))
      throw new SpaceError("Ce compte a un rôle de responsable : il change son mot de passe lui-même.");
    assertCanGive(ctx, effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved));
    const [u] = await tx
      .select(userColumns)
      .from(schema.users)
      .where(eq(schema.users.id, e.userId!))
      .for("no key update");
    const foreign = await hasMembershipOutside(tx, e.userId!, ctx.organizationId);
    if (!u || !canSetPassword(u, ctx.organizationId, foreign))
      throw new SpaceError(
        "Ce compte a aussi un accès ailleurs : la personne change son mot de passe elle-même (« mot de passe oublié »).",
      );
    await tx
      .update(schema.users)
      .set({
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        // RHP-05 (v0.597) : le responsable connaît ce mot de passe ; le salarié en choisit un à lui avant de signer.
        passwordMustChange: true,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(schema.users.id, u.id));
    await closeInvites(tx, u.id);
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, u.id));
    await tx.delete(schema.mfaChallenges).where(eq(schema.mfaChallenges.userId, u.id));
    await forgetPushAfterPassword(u.id, null, tx as unknown as DB);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.password_set",
      entityType: "employee",
      entityId: e.id,
      after: { userId: u.id },
    });
  });
}

/** Page restée ouverte : l'enregistrer rendrait un module, ou l'accès entier, qu'un autre responsable vient de retirer. */
function assertPartsShown(m: Parameters<typeof partsOfMembership>[0] | undefined, shown?: string) {
  if (shown && shown !== partsFingerprint(m ? partsOfMembership(m) : null))
    throw new SpaceError(
      "L'accès de ce salarié vient de changer : rechargez la page avant de l'enregistrer. Rien n'a été modifié.",
    );
}

/** Change les modules d'un salarié déjà relié (HACCP, Mon planning, Pointeuse, Commande, Marketing, RH et planning), seuls ou cumulés. */
export async function setEmployeeAccessParts(
  ctx: AccessContext,
  employeeId: string,
  access: EmployeeAccessKind | readonly string[],
  dbx: DB = defaultDb,
  shown?: string,
) {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  const parts = resolveParts(access);
  const want = accessForParts(parts);
  assertCanGive(ctx, want.permissions);
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  if (!e.userId) throw new SpaceError("Ce salarié n'a pas encore d'accès.");
  return dbx.transaction(async (tx) => {
    // Verrou : la personne devenue responsable au même instant n'est pas ramenée à « Employé » (C07-072).
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId!), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("update");
    if (!m) throw new SpaceError("Ce salarié n'a pas encore d'accès.");
    if (!isAccessKind(m.role))
      throw new SpaceError("Ce compte a un rôle de responsable : modifiez-le depuis l'administration.");
    assertPartsShown(m, shown);
    // Retirer un accès RH demande aussi d'avoir ces droits.
    assertCanGive(ctx, effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved));
    const before = partsOfMembership(m) ?? [];
    if (m.role === want.role && same(m.permissionsAdded, want.added) && same(m.permissionsRemoved, want.removed))
      return parts;
    await tx
      .update(schema.memberships)
      .set({ role: want.role, permissionsAdded: want.added, permissionsRemoved: want.removed })
      .where(eq(schema.memberships.id, m.id));
    const [u] = await tx.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, e.userId!));
    const appMails = u
      ? await queueAppInstallMails(
          tx,
          ctx,
          { email: u.email, firstName: e.firstName },
          addedParts(before, parts),
          "existing",
        )
      : 0;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.access_kind",
      entityType: "employee",
      entityId: e.id,
      before: { role: m.role, parts: before },
      after: { role: want.role, parts, added: want.added, removed: want.removed, appMails },
    });
    return parts;
  });
}
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/** Ancien nom (un seul type d'accès). */
export const setEmployeeAccessKind = (
  ctx: AccessContext,
  employeeId: string,
  kind: EmployeeAccessKind,
  dbx: DB = defaultDb,
) => setEmployeeAccessParts(ctx, employeeId, kind, dbx);

/**
 * Ouvre l'accès de plusieurs salariés d'un coup, avec les mêmes cases. Chaque salarié est traité séparément :
 * un refus (pas d'e-mail, déjà parti, compte d'une autre organisation) n'empêche pas les autres.
 */
export async function grantEmployeeAccessBulk(
  ctx: AccessContext,
  employeeIds: readonly string[],
  access: readonly string[],
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  const parts = resolveParts(access);
  assertCanGive(ctx, accessForParts(parts).permissions);
  const ids = [...new Set(employeeIds)].filter(isUuid).slice(0, 200);
  if (!ids.length) throw new SpaceError("Cochez au moins un salarié dans la liste.");
  const results: {
    employeeId: string;
    name: string;
    ok: boolean;
    token: string | null;
    emailed: boolean;
    reason: string | null;
    error: string | null;
  }[] = [];
  for (const id of ids) {
    let name = "";
    try {
      const e = await loadEmployeeFor(ctx, id, dbx);
      name = `${e.firstName} ${e.lastName}`.trim();
      const r = await grantEmployeeAccess(ctx, id, dbx, parts);
      results.push({
        employeeId: id,
        name,
        ok: true,
        token: r.token,
        emailed: r.emailed,
        reason: r.reason,
        error: null,
      });
    } catch (err) {
      if (!(err instanceof SpaceError) && !(err instanceof PermissionDeniedError)) throw err;
      results.push({
        employeeId: id,
        name: name || "Salarié",
        ok: false,
        token: null,
        emailed: false,
        reason: null,
        error: err.message,
      });
    }
  }
  return { parts, label: describeParts(parts), results };
}

/** Retire l'accès : membre « Employé » supprimé de l'organisation, sessions fermées. Un responsable garde son rôle (à gérer dans l'administration). */
export async function revokeEmployeeAccess(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  await dbx.transaction(async (tx) => {
    // Fiche verrouillée : un accès donné au même instant est vu, donc bien retiré (C13-130).
    const e = await loadEmployeeFor(ctx, employeeId, tx, true);
    if (!e.userId) throw new SpaceError("Ce salarié n'a pas d'accès.");
    if (e.userId === ctx.userId) throw new SpaceError("Vous ne pouvez pas retirer votre propre accès.");
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId!), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("update");
    if (m && !isAccessKind(m.role))
      throw new SpaceError("Ce compte a un rôle de responsable : modifiez-le depuis l'administration.");
    if (m && isAccessKind(m.role))
      assertCanGive(ctx, effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved));
    if (m) await tx.delete(schema.memberships).where(eq(schema.memberships.id, m.id));
    await closeInvites(tx, e.userId!, ctx.organizationId);
    await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.userId, e.userId!), eq(schema.sessions.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.access_revoke",
      entityType: "employee",
      entityId: e.id,
      after: { userId: e.userId },
    });
  });
}

type InviteRow = typeof schema.accountInvites.$inferSelect;

/**
 * Accès propre à une autre organisation. Les accès ouverts par un groupe d'établissements d'Admin ALTAIR (`viaGroup`)
 * ne comptent pas : le gérant d'un groupe a un accès dans chaque compte client du groupe, et son lien d'invitation
 * doit lui permettre de choisir son mot de passe (v0.530).
 */
async function hasOwnMembershipOutside(dbx: DB, userId: string, organizationId: string) {
  const [r] = await dbx
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.userId, userId),
        sql`${schema.memberships.organizationId} <> ${organizationId}`,
        eq(schema.memberships.viaGroup, false),
      ),
    )
    .limit(1);
  return !!r;
}

/**
 * Lien d'invitation encore utilisable (v0.530) : non expiré, et soit jamais utilisé, soit seulement remplacé par un lien
 * plus récent encore ouvert pour le même compte et la même organisation (accès renvoyé ou modules changés avant le premier
 * clic). Le salarié qui ouvre le premier e-mail reçu n'arrive plus sur une impasse. Un lien annulé par un retrait d'accès,
 * un mot de passe fixé par le responsable ou une première connexion reste refusé : aucun lien ouvert ne subsiste alors.
 */
async function inviteUsable(dbx: DB, inv: InviteRow) {
  if (inv.purpose !== "invite" || inv.expiresAt < new Date()) return false;
  if (!inv.usedAt) return true;
  const [open] = await dbx
    .select({ id: schema.accountInvites.id })
    .from(schema.accountInvites)
    .where(
      and(
        eq(schema.accountInvites.userId, inv.userId),
        eq(schema.accountInvites.organizationId, inv.organizationId),
        eq(schema.accountInvites.purpose, "invite"),
        isNull(schema.accountInvites.usedAt),
        sql`${schema.accountInvites.expiresAt} > now()`,
      ),
    )
    .limit(1);
  return !!open;
}

/** Page publique /bienvenue : le jeton reçu permet de choisir son mot de passe une seule fois, puis ouvre une session. */
export async function acceptInvite(
  token: string,
  password: string,
  meta: { ip: string | null; userAgent: string | null },
  dbx: DB = defaultDb,
) {
  const policy = validatePasswordPolicy(password);
  if (policy) throw new SpaceError(policy);
  const [inv] = await dbx
    .select()
    .from(schema.accountInvites)
    .where(eq(schema.accountInvites.tokenHash, hashToken(token)))
    .limit(1);
  if (!inv || !(await inviteUsable(dbx, inv)))
    throw new SpaceError("Ce lien n'est plus valable. Demandez-en un nouveau à votre responsable.");
  const [u] = await dbx.select(userColumns).from(schema.users).where(eq(schema.users.id, inv.userId));
  if (!u || u.disabledAt || u.lastLoginAt)
    throw new SpaceError("Ce lien n'est plus valable. Demandez-en un nouveau à votre responsable.");
  const adresse = validatePasswordPolicy(password, u.email);
  if (adresse) throw new SpaceError(adresse);
  // Le compte a rejoint une autre organisation depuis l'invitation : ce lien ne peut plus fixer son mot de passe.
  if (await hasOwnMembershipOutside(dbx, u.id, inv.organizationId))
    throw new SpaceError("Ce lien n'est plus valable : utilisez « mot de passe oublié » sur la page de connexion.");
  const passwordHash = await hashPassword(password);
  await dbx.transaction(async (tx) => {
    // Verrou sur le compte : deux liens du même salarié ouverts en même temps ne fixent pas deux mots de passe.
    const [locked] = await tx
      .select({ lastLoginAt: schema.users.lastLoginAt })
      .from(schema.users)
      .where(eq(schema.users.id, u.id))
      .for("no key update");
    if (!locked || locked.lastLoginAt) throw new SpaceError("Ce lien a déjà été utilisé.");
    // Tous les liens d'invitation de ce compte dans cette organisation sont utilisés d'un coup (le cliqué et ses remplaçants).
    const used = await tx
      .update(schema.accountInvites)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(schema.accountInvites.userId, u.id),
          eq(schema.accountInvites.organizationId, inv.organizationId),
          eq(schema.accountInvites.purpose, "invite"),
          isNull(schema.accountInvites.usedAt),
        ),
      )
      .returning({ id: schema.accountInvites.id });
    if (!used.length) throw new SpaceError("Ce lien a déjà été utilisé.");
    await tx
      .update(schema.users)
      .set({ passwordHash, passwordChangedAt: new Date(), passwordMustChange: false })
      .where(eq(schema.users.id, u.id));
    await writeAudit(tx, {
      organizationId: inv.organizationId,
      userId: u.id,
      action: "auth.invite_accept",
      entityType: "user",
      entityId: u.id,
      ip: meta.ip,
    });
  });
  const session = await createVerifiedSession({ id: u.id, passwordHash }, meta, dbx);
  if (!session)
    throw new SpaceError("Votre mot de passe vient d'être changé ailleurs. Connectez-vous avec le nouveau.");
  return session;
}

export async function inviteInfo(token: string, dbx: DB = defaultDb) {
  const r = await inviteLinkStatus(token, dbx);
  return r.status === "ok" ? r.info : null;
}

/**
 * État d'un lien /bienvenue, pour ne jamais laisser une impasse (v0.530) : `ok` (choisir son mot de passe), `active`
 * (le compte est déjà créé : direction la page de connexion), `expired` (lien périmé ou annulé), `invalid` (lien inconnu).
 */
export async function inviteLinkStatus(
  token: string,
  dbx: DB = defaultDb,
): Promise<
  | { status: "ok"; info: { name: string; email: string; organization: string } }
  | { status: "active" | "expired" | "invalid" }
> {
  const [inv] = await dbx
    .select({
      inv: schema.accountInvites,
      name: schema.users.displayName,
      email: schema.users.email,
      lastLoginAt: schema.users.lastLoginAt,
      disabledAt: schema.users.disabledAt,
      org: schema.organizations.name,
    })
    .from(schema.accountInvites)
    .innerJoin(schema.users, eq(schema.users.id, schema.accountInvites.userId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.accountInvites.organizationId))
    .where(eq(schema.accountInvites.tokenHash, hashToken(token)))
    .limit(1);
  if (!inv || inv.inv.purpose !== "invite" || inv.disabledAt) return { status: "invalid" };
  // Compte déjà utilisé (premier mot de passe choisi, ou accès ailleurs) : il se connecte normalement.
  if (inv.lastLoginAt || (await hasOwnMembershipOutside(dbx, inv.inv.userId, inv.inv.organizationId)))
    return { status: "active" };
  if (!(await inviteUsable(dbx, inv.inv))) return { status: "expired" };
  return { status: "ok", info: { name: inv.name, email: inv.email, organization: inv.org } };
}

/* ── Mon planning dans l'agenda du téléphone (v0.632) ─────────────────── */

/** Semaines exportées : la semaine en cours et les 4 suivantes (seules les semaines publiées ont des shifts). */
export const MY_CALENDAR_WEEKS = 5;

/** Shifts publiés du salarié, de la semaine de `today` aux 4 suivantes, prêts pour le fichier .ics. */
export async function myCalendarShifts(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const me = await requireMe(ctx, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, me.establishmentId));
  const monday = mondayOf(isoDate.parse(today));
  const weeks = await Promise.all(
    Array.from({ length: MY_CALENDAR_WEEKS }, (_, i) => myPlanningWeek(ctx, addDays(monday, 7 * i), dbx)),
  );
  return {
    home: est?.name ?? "",
    shifts: weeks.flatMap((w) =>
      w.published
        ? w.shifts.map((s) => ({
            id: s.id,
            date: s.date,
            startTime: s.startTime,
            endTime: s.endTime,
            team: s.team,
            tag: s.tag,
            place: s.place,
          }))
        : [],
    ),
  };
}
