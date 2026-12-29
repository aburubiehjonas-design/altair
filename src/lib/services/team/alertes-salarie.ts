/**
 * Ce qu'un responsable change dans les heures ou les congés d'un salarié, et que le salarié n'apprenait pas (audit 360°,
 * chantier 16, tours 106 à 108) : un pointage ajouté ou annulé à la main, un compteur corrigé, un congé accepté retiré d'une
 * semaine pas encore publiée.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { jourParis } from "@/lib/format/date-heure";
import { MOIS } from "@/lib/format/mois-saisi";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { employeesWithAccess, frDay } from "@/lib/services/team/employee-commun";
import { buildSessions, workedMinutes, type ClockKind } from "@/lib/team/clock";
import { addDays, mondayOf, realWorkedMinutes } from "@/lib/team/planning";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Compte du salarié s'il ouvre Mon planning et n'est pas la personne qui fait le changement. */
export async function accountToTell(tx: Tx, ctx: AccessContext, employeeId: string): Promise<string | null> {
  const [e] = await tx
    .select({ userId: schema.employees.userId, archivedAt: schema.employees.archivedAt })
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e?.userId || e.archivedAt || e.userId === ctx.userId) return null;
  return (await employeesWithAccess(ctx.organizationId, [employeeId], tx)).has(employeeId) ? e.userId : null;
}

/**
 * Pointage ajouté ou annulé par un responsable : il change les heures payées. Dans la cloche seulement. Tant que l'alerte du mois
 * n'est pas lue, un autre jour corrigé s'y ajoute (C16-301) : une semaine reprise à la main faisait sept lignes de suite.
 */
export async function tellPunchCorrected(tx: Tx, ctx: AccessContext, punch: { employeeId: string; day: string }) {
  const userId = await accountToTell(tx, ctx, punch.employeeId);
  if (!userId) return;
  const kind = "pointage_corrige",
    href = `/mon-planning/heures?mois=${punch.day.slice(0, 7)}`,
    day = frDay(punch.day);
  const N = schema.notifications;
  const unread = await tx
    .select({ body: N.body })
    .from(N)
    .where(
      and(
        eq(N.organizationId, ctx.organizationId),
        eq(N.userId, userId),
        eq(N.kind, kind),
        eq(N.href, href),
        isNull(N.readAt),
      ),
    );
  const said = unread.flatMap((n) =>
    (n.body?.startsWith(DAYS) ? n.body.slice(DAYS.length).split(". ")[0]! : "").split(", "),
  );
  // Arrivée et départ du même jour repris à la suite : c'est déjà dit.
  if (said.includes(day)) return;
  const days = [...new Set([...said.filter(Boolean), day])].sort();
  await settleNotifications(tx, ctx.organizationId, { kinds: [kind], href, userIds: [userId] });
  await dispatchNotification(tx, ctx.organizationId, [userId], {
    category: "planning",
    kind,
    title:
      days.length > 1
        ? `Pointages de ${days.length} jours corrigés par votre responsable`
        : `Pointage du ${day} corrigé par votre responsable`,
    body: `${DAYS}${days.join(", ")}. Vérifiez vos heures, et parlez-en à votre responsable si elles sont fausses.`,
    href,
    email: false,
    bellOnly: [userId],
  });
}
/**
 * Absence ajoutée, changée ou retirée sur une semaine déjà finie (tour 162) : la surveillance du planning ne regarde que la
 * semaine en cours et les suivantes, et les heures du salarié changeaient sans un mot. Seulement si la semaine lui avait été
 * publiée. Cloche seulement, une alerte non lue par mois, sans le motif.
 */
export async function tellPastAbsence(tx: Tx, ctx: AccessContext, employeeId: string, dates: readonly string[]) {
  const thisWeek = mondayOf(jourParis());
  const days = [...new Set(dates)].filter((d) => d < thisWeek).sort();
  if (!days.length) return;
  const userId = await accountToTell(tx, ctx, employeeId);
  if (!userId) return;
  const NT = schema.planningNotices;
  const told = new Set(
    (
      await tx
        .select({ monday: NT.weekStart })
        .from(NT)
        .where(
          and(
            eq(NT.organizationId, ctx.organizationId),
            eq(NT.employeeId, employeeId),
            inArray(NT.weekStart, [...new Set(days.map(mondayOf))]),
          ),
        )
    ).map((x) => x.monday),
  );
  const kind = "absence_corrigee";
  for (const month of new Set(days.filter((d) => told.has(mondayOf(d))).map((d) => d.slice(0, 7)))) {
    const href = `/mon-planning/heures?mois=${month}`;
    await settleNotifications(tx, ctx.organizationId, { kinds: [kind], href, userIds: [userId] });
    await dispatchNotification(tx, ctx.organizationId, [userId], {
      category: "absences",
      kind,
      title: `Absences corrigées par votre responsable : ${MOIS[Number(month.slice(5)) - 1]!.toLowerCase()} ${month.slice(0, 4)}`,
      body: "Votre responsable a ajouté, changé ou retiré une absence sur un jour passé. Vérifiez vos heures, et parlez-en ensemble si elles vous paraissent fausses.",
      href,
      email: false,
      bellOnly: [userId],
    });
  }
}

/** En dessous, c'est un arrondi du responsable. */
const HOURS_LOST_MINUTES = 15;
const HOURS_DAYS = "Jours concernés : ";
/**
 * Heures validées sous les heures pointées, ou « pas venu » (tour 179) : la paie suit la validation, et le salarié ne le voyait
 * qu'en rouvrant la journée. La pause prévue retirée d'un service sans pause pointée est normale. Cloche seulement, une
 * alerte non lue par mois, sans le motif.
 */
export async function tellHoursCut(tx: Tx, ctx: AccessContext, shift: typeof schema.shifts.$inferSelect) {
  if (!shift.employeeId) return;
  const userId = await accountToTell(tx, ctx, shift.employeeId);
  if (!userId) return;
  const S = schema.shifts,
    CE = schema.clockEvents,
    N = schema.notifications;
  const mine = await tx
    .select()
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, shift.establishmentId),
        eq(S.employeeId, shift.employeeId),
        eq(S.date, shift.date),
      ),
    );
  // Coupure validée à moitié : la journée n'est pas encore fixée.
  if (!mine.every((s) => s.validatedAt)) return;
  if (!shift.noShow) {
    const events = await tx
      .select({ kind: CE.kind, at: CE.at })
      .from(CE)
      .where(
        and(
          eq(CE.organizationId, ctx.organizationId),
          eq(CE.establishmentId, shift.establishmentId),
          eq(CE.employeeId, shift.employeeId),
          eq(CE.day, shift.date),
          eq(CE.status, "ok"),
        ),
      )
      .orderBy(asc(CE.at));
    const { sessions } = buildSessions(events.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
    const clocked = workedMinutes(sessions);
    if (clocked === null) return;
    const kept = mine.reduce((n, s) => n + (realWorkedMinutes(s) ?? 0), 0);
    const unclockedBreak = sessions.some((x) => x.breakMinutes) ? 0 : mine.reduce((n, s) => n + s.breakMinutes, 0);
    if (clocked - kept - unclockedBreak < HOURS_LOST_MINUTES) return;
  }
  const kind = "heures_reduites",
    href = `/mon-planning/heures?mois=${shift.date.slice(0, 7)}`;
  const unread = await tx
    .select({ body: N.body })
    .from(N)
    .where(
      and(
        eq(N.organizationId, ctx.organizationId),
        eq(N.userId, userId),
        eq(N.kind, kind),
        eq(N.href, href),
        isNull(N.readAt),
      ),
    );
  const said = unread.flatMap((n) =>
    (n.body?.startsWith(HOURS_DAYS) ? n.body.slice(HOURS_DAYS.length).split(". ")[0]! : "").split(", "),
  );
  const day = frDay(shift.date);
  if (said.includes(day)) return;
  const days = [...new Set([...said.filter(Boolean), day])].sort();
  await settleNotifications(tx, ctx.organizationId, { kinds: [kind], href, userIds: [userId] });
  await dispatchNotification(tx, ctx.organizationId, [userId], {
    category: "planning",
    kind,
    title:
      days.length > 1
        ? `Heures validées sous vos pointages, ou absence constatée : ${days.length} jours`
        : shift.noShow
          ? `Absence constatée par votre responsable le ${day}`
          : `Heures du ${day} validées sous vos pointages`,
    body: `${HOURS_DAYS}${days.join(", ")}. Vérifiez vos heures, et parlez-en à votre responsable si elles sont fausses.`,
    href,
    email: false,
    bellOnly: [userId],
  });
}

/** Début du texte, suivi des jours : relu pour y ajouter le suivant. */
const DAYS = "Pointage ajouté ou annulé : ";

const COUNTERS = {
  conges: { category: "absences", kind: "conges_corriges", title: "Votre solde de congés a été corrigé" },
  heures: { category: "planning", kind: "heures_corrigees", title: "Votre bande d'heures a été corrigée" },
} as const;

/**
 * Solde de congés ou bande d'heures corrigé à la main : le chiffre changeait dans « Mes heures » sans un mot. Cloche
 * seulement, et le motif écrit par le responsable n'est pas repris (il peut nommer quelqu'un).
 */
export async function tellCounterCorrected(
  tx: Tx,
  ctx: AccessContext,
  employeeId: string,
  counter: keyof typeof COUNTERS,
) {
  const userId = await accountToTell(tx, ctx, employeeId);
  if (!userId) return;
  // Plusieurs lignes saisies ou retirées à la suite : une seule alerte non lue par compteur (C16-309).
  await settleNotifications(tx, ctx.organizationId, { kinds: [COUNTERS[counter].kind], userIds: [userId] });
  await dispatchNotification(tx, ctx.organizationId, [userId], {
    ...COUNTERS[counter],
    body: "Votre responsable a changé ce compteur à la main. Vérifiez-le dans Mes heures, et parlez-en ensemble s'il vous paraît faux.",
    href: "/mon-planning/heures",
    email: false,
    bellOnly: [userId],
  });
}

/** Au-delà, supprimer un document est du rangement de dossier, pas une réponse à l'envoi. */
const SENT_RECENTLY_MS = 31 * 86_400_000;

/**
 * Document envoyé depuis Mon espace ce mois-ci, puis supprimé par le responsable : le salarié croyait son arrêt maladie ou sa
 * pièce d'identité entre ses mains. Rien si le même fichier reste au dossier (envoyé deux fois). Cloche seulement ; ni le nom
 * ni le type du document ne sont écrits.
 */
export async function tellSentFileRemoved(
  tx: Tx,
  ctx: AccessContext,
  file: { id: string; employeeId: string; sha256: string | null; createdAt: Date },
) {
  if (Date.now() - file.createdAt.getTime() > SENT_RECENTLY_MS) return;
  const L = schema.auditLog,
    F = schema.employeeFiles;
  const [sent] = await tx
    .select({ id: L.id })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.action, "file.self_upload"),
        eq(L.entityId, file.employeeId),
        sql`${L.after}->>'fileId' = ${file.id}`,
      ),
    )
    .limit(1);
  if (!sent) return;
  const userId = await accountToTell(tx, ctx, file.employeeId);
  if (!userId) return;
  if (file.sha256) {
    const [copy] = await tx
      .select({ id: F.id })
      .from(F)
      .where(
        and(
          eq(F.organizationId, ctx.organizationId),
          eq(F.employeeId, file.employeeId),
          eq(F.sha256, file.sha256),
          ne(F.id, file.id),
        ),
      )
      .limit(1);
    if (copy) return;
  }
  await dispatchNotification(tx, ctx.organizationId, [userId], {
    category: "documents_rh",
    kind: "document_supprime",
    title: "Un document que vous aviez envoyé a été supprimé",
    body: "Votre responsable l'a retiré de votre dossier. Demandez-lui s'il faut l'envoyer à nouveau.",
    href: "/mon-planning/documents",
    email: false,
    bellOnly: [userId],
  });
}

/** Jours à venir d'une demande acceptée où plus aucune absence n'est posée au planning. */
export async function removedLeaveDays(
  dbx: DB | Tx,
  organizationId: string,
  employeeId: string,
  requests: readonly { id: string; status: string; startDate: string; endDate: string }[],
  today = jourParis(),
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const live = requests.filter((r) => r.status === "acceptee" && r.endDate >= today);
  if (!live.length) return out;
  const P = schema.planningAbsences;
  const last = live.reduce((m, r) => (r.endDate > m ? r.endDate : m), today);
  const posted = new Set(
    (
      await dbx
        .select({ date: P.date })
        .from(P)
        .where(
          and(
            eq(P.organizationId, organizationId),
            eq(P.employeeId, employeeId),
            gte(P.date, today),
            lte(P.date, last),
          ),
        )
    ).map((x) => x.date),
  );
  for (const r of live) {
    const gone: string[] = [];
    for (let d = r.startDate > today ? r.startDate : today; d <= r.endDate; d = addDays(d, 1))
      if (!posted.has(d)) gone.push(d);
    if (gone.length) out.set(r.id, gone);
  }
  return out;
}

/** Demandes acceptées qui touchent ces jours, déjà triés. */
const acceptedOn = (tx: Tx, ctx: AccessContext, employeeId: string, days: readonly string[]) => {
  const A = schema.absenceRequests;
  return tx
    .select({ id: A.id, status: A.status, startDate: A.startDate, endDate: A.endDate })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.employeeId, employeeId),
        eq(A.status, "acceptee"),
        lte(A.startDate, days[days.length - 1]!),
        gte(A.endDate, days[0]!),
      ),
    );
};

const leaveTitles = (r: { startDate: string; endDate: string }) => {
  const when =
    r.startDate === r.endDate ? `du ${frDay(r.startDate)}` : `du ${frDay(r.startDate)} au ${frDay(r.endDate)}`;
  return { removed: `Votre absence ${when} a changé`, back: `Votre absence ${when} est de nouveau au planning` };
};

/**
 * Congé reposé en entier après un retrait que le salarié avait lu (C16-311) : il s'était peut-être déjà réorganisé. Retrait
 * encore non lu : il se règle tout seul (`conge_retire`, notification-settle.ts), rien de plus à dire.
 */
export async function tellLeaveRestored(tx: Tx, ctx: AccessContext, employeeId: string, dates: readonly string[]) {
  const today = jourParis();
  const days = [...new Set(dates)].filter((d) => d >= today).sort();
  if (!days.length) return;
  const requests = await acceptedOn(tx, ctx, employeeId, days);
  if (!requests.length) return;
  const userId = await accountToTell(tx, ctx, employeeId);
  if (!userId) return;
  const missing = await removedLeaveDays(tx, ctx.organizationId, employeeId, requests, today);
  const D = schema.notificationDeliveries,
    N = schema.notifications;
  for (const r of requests) {
    if (missing.has(r.id)) continue;
    const titles = leaveTitles(r);
    const [last] = await tx
      .select({ title: D.title, unread: sql<boolean>`${N.readAt} is null or ${N.readAt} = ${N.createdAt}`, bell: N.id })
      .from(D)
      .leftJoin(N, eq(N.id, D.notificationId))
      .where(
        and(
          eq(D.organizationId, ctx.organizationId),
          eq(D.userId, userId),
          inArray(D.title, [titles.removed, titles.back]),
        ),
      )
      .orderBy(desc(D.createdAt), sql`${N.id} is null`)
      .limit(1);
    if (last?.title !== titles.removed || (last.bell && last.unread)) continue;
    await dispatchNotification(tx, ctx.organizationId, [userId], {
      category: "absences",
      kind: "conge_remis",
      title: titles.back,
      body: "Votre responsable a remis tous les jours acceptés.",
      href: "/mon-planning/absences",
    });
  }
}

/**
 * Congé accepté puis retiré ou déplacé par le responsable. Une semaine déjà publiée a sa propre alerte (« Planning modifié ») ;
 * dans les autres, le salarié gardait « acceptée » et pouvait réserver son voyage. Le motif n'est jamais écrit.
 */
export async function tellLeaveRemoved(tx: Tx, ctx: AccessContext, employeeId: string, dates: readonly string[]) {
  const today = jourParis();
  const days = [...new Set(dates)].filter((d) => d >= today).sort();
  if (!days.length) return;
  const userId = await accountToTell(tx, ctx, employeeId);
  if (!userId) return;
  const NT = schema.planningNotices;
  const requests = await acceptedOn(tx, ctx, employeeId, days);
  if (!requests.length) return;
  const removed = await removedLeaveDays(tx, ctx.organizationId, employeeId, requests, today);
  const published = new Set(
    (
      await tx
        .select({ monday: NT.weekStart })
        .from(NT)
        .where(
          and(
            eq(NT.organizationId, ctx.organizationId),
            eq(NT.employeeId, employeeId),
            inArray(NT.weekStart, [...new Set(days.map(mondayOf))]),
          ),
        )
    ).map((x) => x.monday),
  );
  for (const r of requests) {
    const gone = removed.get(r.id) ?? [];
    if (!days.some((d) => gone.includes(d) && !published.has(mondayOf(d)))) continue;
    await dispatchNotification(tx, ctx.organizationId, [userId], {
      category: "absences",
      kind: "conge_retire",
      title: leaveTitles(r).removed,
      // Texte toujours pareil : cinq jours retirés un par un ne font qu'une alerte.
      body: "Elle était acceptée, et votre responsable en a retiré au moins un jour du planning. Voyez avec votre responsable avant de vous organiser.",
      href: "/mon-planning/absences",
    });
  }
}
