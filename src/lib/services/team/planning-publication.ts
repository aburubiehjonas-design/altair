import { refuserSiCollegue } from "@/lib/services/team/planning-collegue";
import { logged } from "@/lib/fallback";
import { allFor } from "@/lib/db/concurrency";
import { and, eq, gte, lte, isNull, inArray, asc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { mondayOf, addDays, span, absenceCoversShift } from "@/lib/team/planning";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import {
  loadWeek,
  guestWeek,
  clearNotices,
  dejaAlertes,
  type NoticeMail,
  employeeWeek,
  replaceWeekNotice,
  sendWithdrawnNotice,
  saveNotice,
  sendWeekNotice,
  vientDeSonner,
  stillToTell,
} from "@/lib/services/team/planning-notices";
import type { Ignore } from "@/lib/team/copie-semaine";
import { beforeTexts, changedDays, versionLines } from "@/lib/team/planning-notices";
import { mailLimitReached, teamMailConfig } from "@/lib/services/core/mail";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isoDate, PlanningError, type Tx } from "@/lib/services/team/planning-commun";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { servicesAilleurs } from "@/lib/services/team/planning-semaine-lectures";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { weekPlanningPdf } from "@/lib/services/team/planning-impression";
import { openPeriod, markChanged } from "@/lib/services/team/planning-shifts-commun";

/**
 * Copie les shifts de la semaine de `fromDate` vers celle de `toDate`, sauf conflits (chevauchement, absence, salarié sorti).
 * Rend les shifts créés (« Annuler la copie ») et, pour chaque shift laissé, de qui et pourquoi (tour 237).
 */
export async function duplicateWeek(
  ctx: AccessContext,
  establishmentId: string,
  fromDate: string,
  toDate: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const from = mondayOf(isoDate.parse(fromDate)),
    to = mondayOf(isoDate.parse(toDate));
  if (from === to) throw new PlanningError("Choisissez une autre semaine.");
  await openPeriod(dbx, ctx, establishmentId, { from: to, to: addDays(to, 6) });
  const offset = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  const src = await dbx
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        gte(schema.shifts.date, from),
        lte(schema.shifts.date, addDays(from, 6)),
      ),
    );
  if (!src.length) throw new PlanningError("La semaine choisie ne contient aucun shift. Choisissez-en une autre.");
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `copie_semaine:${establishmentId}:${to}`);
    const target = await getWeek(ctx, establishmentId, to, tx as unknown as DB);
    // Shifts à pourvoir déjà là : une copie refaite (double appui, nouvel essai) n'ajoute que ceux qui manquent.
    const poste = (x: { date: string; team: string; startTime: string; endTime: string }) =>
      [x.date, x.team, x.startTime.slice(0, 5), x.endTime.slice(0, 5)].join("|");
    const dejaLa = new Map<string, number>();
    const ouverts = await tx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, establishmentId),
          isNull(schema.shifts.employeeId),
          gte(schema.shifts.date, to),
          lte(schema.shifts.date, addDays(to, 6)),
        ),
      );
    for (const o of ouverts) dejaLa.set(poste(o), (dejaLa.get(poste(o)) ?? 0) + 1);
    const active = new Map(
      target.rows
        .filter((r) => !r.employee.archivedAt && r.employee.establishmentId === establishmentId)
        .map((r) => [r.employee.id, r]),
    );
    // Prévu ce jour-là dans un autre restaurant : la copie l'y laissait et le planifiait ici aux mêmes heures (tour 244).
    const ailleurs = await servicesAilleurs(ctx, establishmentId, to, [...active.keys()], tx as unknown as DB);
    const existing = [...target.rows.flatMap((r) => r.shifts), ...ailleurs];
    const toInsert: (typeof schema.shifts.$inferInsert)[] = [];
    const ignores: Ignore[] = [];
    const absents = [...new Set(src.flatMap((s) => (s.employeeId && !active.has(s.employeeId) ? [s.employeeId] : [])))];
    const E = schema.employees;
    const autres = new Map(
      absents.length
        ? (
            await tx
              .select({
                id: E.id,
                firstName: E.firstName,
                lastName: E.lastName,
                archivedAt: E.archivedAt,
                planningHidden: E.planningHidden,
                establishmentId: E.establishmentId,
              })
              .from(E)
              .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, absents)))
          ).map((e) => [e.id, e])
        : [],
    );
    /** Minutes depuis le lundi : un service de nuit chevauche celui du lendemain matin. */
    const plage = (x: { date: string; startTime: string; endTime: string }) => {
      const jour = Date.parse(`${x.date}T00:00:00Z`) / 60_000,
        { start, end } = span(x);
      return { start: jour + start, end: jour + end };
    };
    const refus = (s: (typeof src)[number], date: string): Ignore["raison"] | null => {
      const r = active.get(s.employeeId!);
      if (!r) {
        const e = autres.get(s.employeeId!);
        if (e?.archivedAt) return "parti";
        if (e && e.establishmentId !== establishmentId) return "prete";
        return e?.planningHidden ? "masque" : "contrat";
      }
      if (!r.contractByDay[date]) return "contrat";
      if (r.absences.some((a) => a.date === date && absenceCoversShift(a.part, s))) return "absence";
      const sp = plage({ ...s, date });
      const gene = [...existing, ...toInsert.map((x) => x as typeof s)].filter((x) => {
        if (x.employeeId !== s.employeeId) return false;
        const p = plage(x);
        return p.start < sp.end && sp.start < p.end;
      });
      if (!gene.length) return null;
      if (gene.every((x) => x.establishmentId !== establishmentId)) return "ailleurs";
      return gene.some((x) => poste(x) === poste({ ...s, date })) ? "deja" : "occupe";
    };
    for (const s of src) {
      const date = addDays(s.date, offset);
      if (s.employeeId) {
        const raison = refus(s, date);
        if (raison) {
          const e = active.get(s.employeeId)?.employee ?? autres.get(s.employeeId);
          ignores.push({ nom: e ? `${e.firstName} ${e.lastName}` : "Salarié supprimé", date, raison });
          continue;
        }
      } else {
        const reste = dejaLa.get(poste({ ...s, date })) ?? 0;
        if (reste > 0) {
          dejaLa.set(poste({ ...s, date }), reste - 1);
          ignores.push({ nom: "Shift à pourvoir", date, raison: "deja" });
          continue;
        }
      }
      toInsert.push({
        organizationId: ctx.organizationId,
        establishmentId,
        employeeId: s.employeeId,
        team: s.team,
        date,
        startTime: s.startTime,
        endTime: s.endTime,
        breakMinutes: s.breakMinutes,
        // Repas prévus : recopiés comme les horaires (sinon l'avantage en nature de la semaine copiée tombait à 0).
        meals: s.meals,
        tag: s.tag,
        note: s.note,
        color: s.color,
        createdBy: ctx.userId,
      });
    }
    const skipped = ignores.length;
    const ids = toInsert.length
      ? (await tx.insert(schema.shifts).values(toInsert).returning({ id: schema.shifts.id })).map((x) => x.id)
      : [];
    // Rien de copié : une semaine déjà publiée n'a pas changé, elle ne demande pas à être republiée.
    if (ids.length) await markChanged(tx, ctx, establishmentId, to);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.duplicate",
      entityType: "establishment",
      entityId: establishmentId,
      after: { from, to, copied: toInsert.length, skipped },
    });
    return { copied: ids.length, skipped, ids, ignores };
  });
}

/**
 * Publie (ou retire) la semaine, pour tout l'établissement ou pour une seule équipe (ex. la cuisine avant la salle).
 * À la publication, chaque salarié concerné ayant un e-mail reçoit ses horaires (« modifié » si c'était déjà publié) ;
 * au retrait, ceux qui l'avaient reçu sont prévenus. Le PDF de la version publiée est archivé.
 */
export async function setWeekPublished(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  published: boolean,
  opts: {
    team?: string | null;
    /** Heure de l'écran : un collègue passé depuis arrête la publication une fois. */ vuA?: string;
  } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  if (published) await refuserSiCollegue(dbx, ctx, { establishmentId, monday }, opts.vuA);
  // La publication décide si les heures prévues comptent dans la masse salariale : semaine d'un mois clos figée.
  // Republier une semaine déjà publiée pour la même équipe (après un changement d'un jour ouvert) ne change rien aux jours
  // du mois clos : autorisé. Publier une nouvelle équipe ou retirer la publication change ces jours : refusé.
  const [already] = await dbx
    .select({ publishedAt: schema.planningWeeks.publishedAt, publishedTeams: schema.planningWeeks.publishedTeams })
    .from(schema.planningWeeks)
    .where(
      and(
        eq(schema.planningWeeks.organizationId, ctx.organizationId),
        eq(schema.planningWeeks.establishmentId, establishmentId),
        eq(schema.planningWeeks.weekStart, monday),
      ),
    );
  const teamArg = opts.team?.trim() || null;
  const keepsPublished =
    published &&
    !!already?.publishedAt &&
    (!already.publishedTeams || (!!teamArg && already.publishedTeams.includes(teamArg)));
  if (!keepsPublished) await openPeriod(dbx, ctx, establishmentId, { from: monday, to: addDays(monday, 6) });
  const team = opts.team?.trim() || null;
  let emailed = 0,
    missed: string[] = [];
  let nowPublished = false;
  const at = new Date();
  await dbx.transaction(async (tx) => {
    // Deux appuis sur « Publier » : le second attend, puis ne trouve rien de nouveau à annoncer à l'équipe.
    await unSeulGeste(tx, `publication:${establishmentId}:${monday}`);
    const [prior] = await tx
      .select({
        publishedAt: schema.planningWeeks.publishedAt,
        publishedTeams: schema.planningWeeks.publishedTeams,
        changedAt: schema.planningWeeks.changedAt,
      })
      .from(schema.planningWeeks)
      .where(
        and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)),
      );
    const wasAll = !!prior?.publishedAt && !prior.publishedTeams;
    const wasTeams = prior?.publishedAt ? (prior.publishedTeams ?? []) : [];
    let teams: string[] | null;
    if (!team) teams = null;
    else if (published) teams = wasAll ? null : [...new Set([...wasTeams, team])].sort();
    else {
      const all = wasAll ? await weekTeams(tx, ctx.organizationId, establishmentId, monday) : wasTeams;
      teams = all.filter((t) => t !== team);
    }
    nowPublished = team ? published || (teams !== null && teams.length > 0) : published;
    const set = {
      publishedAt: nowPublished ? at : null,
      publishedBy: nowPublished ? ctx.userId : null,
      publishedTeams: nowPublished ? teams : null,
      changedAt: null,
      // Refait juste après : un ancien PDF ne passe jamais pour celui de cette publication (C13-227).
      publishedPdf: null,
    };
    await tx
      .insert(schema.planningWeeks)
      .values({ organizationId: ctx.organizationId, establishmentId, weekStart: monday, ...set })
      .onConflictDoUpdate({ target: [schema.planningWeeks.establishmentId, schema.planningWeeks.weekStart], set });
    const wasPublishedForTeam = !!prior?.publishedAt && (wasAll || (team ? wasTeams.includes(team) : true));
    const had = (t: string) => wasAll || wasTeams.includes(t);
    if (published) ({ emailed, missed } = await notifyWeek(tx, ctx, establishmentId, monday, had, team, teams));
    else if (wasPublishedForTeam) {
      ({ emailed, missed } = await notifyWithdrawn(tx, ctx, establishmentId, monday, had, team, teams));
      const week = team ? await loadWeek(tx, ctx.organizationId, establishmentId, monday) : null;
      const out = week
        ? [
            ...week.emps.filter((e) => e.team === team || orphaned(week, e, teams)),
            // Salarié prêté : sa version part avec l'équipe retirée s'il ne lui reste aucun shift publié ici.
            ...week.guests.filter((e) => guestWeek(monday, e, week, teams).empty),
          ].map((e) => e.id)
        : undefined;
      await clearNotices(tx, ctx.organizationId, establishmentId, monday, out);
    }
    // Une seule équipe publiée ou retirée : un changement pas encore dit aux autres équipes garde son alerte (tour 180).
    if (
      team &&
      nowPublished &&
      prior?.publishedAt &&
      prior.changedAt &&
      (await stillToTell(tx, ctx.organizationId, establishmentId, monday, teams))
    )
      await tx
        .update(schema.planningWeeks)
        .set({ changedAt: prior.changedAt })
        .where(
          and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)),
        );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: published ? "planning.publish" : "planning.unpublish",
      entityType: "establishment",
      entityId: establishmentId,
      after: { weekStart: monday, team, emailed, ...(missed.length ? { missed: missed.length } : {}) },
    });
  });
  // Archive : PDF de ce qui est publié (toutes équipes ou équipes publiées), régénéré à chaque publication.
  // Un échec ici ne dit pas « non publié » à tort, l'équipe est déjà prévenue : le PDF se refait à l'ouverture.
  if (nowPublished)
    await weekPlanningPdf(ctx, establishmentId, monday, { publishedOnly: true }, dbx)
      .then(({ bytes }) =>
        dbx
          .update(schema.planningWeeks)
          .set({ publishedPdf: Buffer.from(bytes) })
          .where(
            and(
              eq(schema.planningWeeks.establishmentId, establishmentId),
              eq(schema.planningWeeks.weekStart, monday),
              // Publiée de nouveau entre-temps : c'est l'autre PDF qui compte.
              eq(schema.planningWeeks.publishedAt, at),
            ),
          ),
      )
      .catch(logged("planning-pdf-publie", null));
  // Salariés sans accès à ALTAIR dont l'e-mail n'est pas parti (C16-195) : la publication le dit, avec la raison.
  return { emailed, missed, limit: missed.length > 0 && (await mailLimitReached(ctx.organizationId, dbx)) };
}

/** Équipes présentes la semaine : salariés actifs et shifts posés. */
async function weekTeams(tx: Tx, organizationId: string, establishmentId: string, monday: string) {
  const sunday = addDays(monday, 6);
  const [emps, ss] = await allFor(tx, [
    () =>
      tx
        .select({ t: schema.employees.team })
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, organizationId),
            eq(schema.employees.establishmentId, establishmentId),
            isNull(schema.employees.archivedAt),
          ),
        ),
    () =>
      tx
        .select({ t: schema.shifts.team })
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.establishmentId, establishmentId),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        ),
  ]);
  return [...new Set([...emps.map((x) => x.t), ...ss.map((x) => x.t)])].sort();
}

/** Note du jour (texte vide = effacée). Visible au planning, dans le PDF et, une fois publiée, dans l'espace salarié. */
export async function saveDayNote(
  ctx: AccessContext,
  establishmentId: string,
  date: string,
  text: string,
  dbx: DB = defaultDb,
  /** Note affichée à l'ouverture : changée depuis par un collègue, elle n'est pas remplacée sans le dire (C02-141). */
  seen?: string | null,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(date);
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length > 500) throw new PlanningError("Note trop longue (500 caractères au plus).");
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.planningDayNotes)
      .where(and(eq(schema.planningDayNotes.establishmentId, establishmentId), eq(schema.planningDayNotes.date, d)));
    const now = before?.text ?? "";
    if (seen != null && now !== seen && now !== t)
      throw new PlanningError(
        now
          ? `Un collègue vient de changer cette note : « ${now} ». Enregistrez à nouveau pour garder la vôtre.`
          : "Un collègue vient d'effacer cette note. Enregistrez à nouveau pour garder la vôtre.",
      );
    if (!t) {
      if (before) await tx.delete(schema.planningDayNotes).where(eq(schema.planningDayNotes.id, before.id));
    } else
      await tx
        .insert(schema.planningDayNotes)
        .values({ organizationId: ctx.organizationId, establishmentId, date: d, text: t, updatedBy: ctx.userId })
        .onConflictDoUpdate({
          target: [schema.planningDayNotes.establishmentId, schema.planningDayNotes.date],
          set: { text: t, updatedBy: ctx.userId, updatedAt: new Date() },
        });
    if (before || t)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: t ? "planning.note" : "planning.note_delete",
        entityType: "establishment",
        entityId: establishmentId,
        before: before ? { date: d, text: before.text } : null,
        after: t ? { date: d, text: t } : null,
      });
  });
}

/** Prévient chaque salarié, l'un après l'autre : combien d'e-mails partis, et qui n'a pas pu en recevoir. */
async function countMails<T extends { e: { firstName: string; lastName: string } }>(
  people: readonly T[],
  send: (p: T) => Promise<NoticeMail>,
) {
  let emailed = 0;
  const missed: string[] = [];
  for (const p of people) {
    const r = await send(p);
    if (r === "parti") emailed++;
    if (r === "manque") missed.push(`${p.e.firstName} ${p.e.lastName}`.trim());
  }
  return { emailed, missed };
}

/** Semaine reçue avant de changer d'équipe, et plus aucune équipe publiée ne la porte après ce retrait (tour 157). */
const orphaned = (week: Awaited<ReturnType<typeof loadWeek>>, e: { id: string; team: string }, left: string[] | null) =>
  !left?.includes(e.team) &&
  week.notices.some((n) => n.employeeId === e.id) &&
  !week.shifts.some((s) => s.employeeId === e.id && left?.includes(s.team));

/** Planning dépublié : chaque salarié qui l'avait reçu est prévenu qu'il n'est plus valable (une nouvelle version suivra). */
async function notifyWithdrawn(
  tx: Tx,
  { organizationId, userId: author }: AccessContext,
  establishmentId: string,
  monday: string,
  had: (team: string) => boolean,
  team: string | null = null,
  left: string[] | null = null,
) {
  const cfg = await teamMailConfig(organizationId, tx);
  const week = await loadWeek(tx, organizationId, establishmentId, monday);
  const { shifts, absences, emps, guests, place, notices } = week;
  // Reçue : sa version est gardée, avec des horaires. Une équipe jamais publiée n'a rien reçu (tour 180) ; un salarié dont les
  // services viennent d'être retirés garde, lui, les anciens. Semaine d'avant la v0.395 : aucune version, le planning du moment.
  const received = (id: string, now: { empty: boolean }) =>
    notices.length ? notices.some((n) => n.employeeId === id && n.lines.length > 0) : !now.empty;
  const concerned = [
    ...emps
      .filter(
        (e) =>
          !e.archivedAt &&
          (!team || e.team === team || orphaned(week, e, left)) &&
          (notices.length > 0 || had(e.team)) &&
          received(e.id, employeeWeek(monday, e, shifts, absences)),
      )
      .map((e) => ({ e, place: null })),
    // Salariés prêtés : seulement ceux qui avaient un shift dans ce qui est retiré.
    ...guests
      .filter((e) => {
        const here = guestWeek(monday, e, week, team ? [team] : null);
        return received(e.id, here) && (!team || !here.empty);
      })
      .map((e) => ({ e, place })),
  ];
  return countMails(concerned, async ({ e, place: at }) => {
    // Celui qui retire son planning le sait déjà (C16-312) : « publié » non lu se règle, rien d'autre ne part.
    if (e.userId === author) {
      await replaceWeekNotice(tx, organizationId, e, { monday, place: at, days: [] });
      return null;
    }
    return sendWithdrawnNotice(tx, organizationId, e, { monday, cfg, place: at });
  });
}

async function notifyWeek(
  tx: Tx,
  { organizationId, userId: author }: AccessContext,
  establishmentId: string,
  monday: string,
  /** L'équipe avait déjà cette semaine. « Tout publier » après la cuisine seule est une première pour la salle (tour 180). */
  had: (team: string) => boolean,
  team: string | null = null,
  publishedTeams: string[] | null = null,
) {
  const cfg = await teamMailConfig(organizationId, tx);
  const week = await loadWeek(tx, organizationId, establishmentId, monday);
  const { shifts, absences, notices } = week;
  const versionOf = (id: string) => notices.find((x) => x.employeeId === id);
  const people = [
    ...week.emps
      .filter((e) => !e.archivedAt && (!team || e.team === team))
      // Déjà reçue avec son ancienne équipe : prévenu seulement si ses horaires ont changé (tour 157).
      .map((e) => ({
        e,
        place: null,
        changed: had(e.team) || !!versionOf(e.id),
        cur: employeeWeek(monday, e, shifts, absences),
      })),
    // Salariés prêtés par un autre restaurant : leurs shifts ici, dans les équipes publiées ; déjà prévenus = « modifié ».
    ...week.guests.map((e) => ({
      e,
      place: week.place,
      changed: !!versionOf(e.id),
      cur: guestWeek(monday, e, week, publishedTeams),
    })),
  ];
  const alertes = await dejaAlertes(
    tx,
    organizationId,
    monday,
    people.map((p) => p.e),
  );
  const sansSon = await vientDeSonner(
    tx,
    organizationId,
    monday,
    people.filter((p) => !p.changed).map((p) => p.e),
  );
  const ouvrent = await employeesWithAccess(
    organizationId,
    people.flatMap((p) => (p.e.userId ? [p.e.id] : [])),
    tx as unknown as DB,
  );
  return countMails(people, async ({ e, place, changed, cur }) => {
    const prev = versionOf(e.id);
    // v0.395 : la version envoyée est gardée ; à une republication, seuls les salariés dont les horaires ont changé sont prévenus.
    if (cur.empty && !prev?.lines.length) return null;
    const days = changed && prev ? changedDays(prev.lines, cur.lines) : [];
    if (changed && prev && !days.length) return null;
    const { days: news, unread } = await replaceWeekNotice(
      tx,
      organizationId,
      e,
      { monday, place, days, before: prev?.changedDays },
      alertes,
    );
    const avant = changed && prev ? beforeTexts(news, prev.lines, cur.lines, unread) : {};
    await saveNotice(tx, {
      organizationId,
      establishmentId,
      employeeId: e.id,
      monday,
      lines: versionLines(cur.lines, avant),
      changedDays: news,
    });
    // Responsable qui publie aussi ses propres horaires (C16-312) : il vient de le faire, ni sonnerie ni e-mail.
    if (e.userId === author) return null;
    return sendWeekNotice(tx, organizationId, e, {
      monday,
      lines: cur.lines,
      minutes: cur.minutes,
      changed,
      changedDays: news,
      avant,
      cfg,
      place,
      away: cur.away,
      sansSon: changed ? undefined : sansSon,
      ouvrent,
    });
  });
}

/** Qui travaille un jour donné : shifts du jour triés par heure, tous établissements accessibles. */
export async function whoWorks(ctx: AccessContext, establishmentIds: string[], date: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      s: schema.shifts,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      establishmentName: schema.establishments.name,
    })
    .from(schema.shifts)
    .leftJoin(schema.employees, eq(schema.employees.id, schema.shifts.employeeId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.shifts.establishmentId))
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        inArray(schema.shifts.establishmentId, establishmentIds),
        eq(schema.shifts.date, isoDate.parse(date)),
        // Un salarié absent garde son horaire au planning le temps du remplacement : il ne travaille pas (C19-118).
        expectedShift(),
      ),
    )
    .orderBy(asc(schema.shifts.team), asc(schema.shifts.startTime));
}
