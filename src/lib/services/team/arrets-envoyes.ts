/**
 * Arrêts de travail envoyés depuis Mon espace (tours 201 et 202). Le salarié en dit les dates avec la photo ; le responsable les
 * pose au planning d'un geste, et le salarié voit ce que son papier est devenu. Les dates sont gardées au journal de l'envoi.
 * Le motif n'est écrit dans aucune alerte.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, ne, or, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { nightDays } from "@/lib/notify/priority";
import { jourParis } from "@/lib/format/date-heure";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { isUuid, loadEmployeeFor, SpaceError } from "@/lib/services/team/employee-commun";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { leaveUnit } from "@/lib/services/team/rh-suivi-lectures";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { absenceAlreadyTold, opensMySpace } from "@/lib/services/team/planning-notices";
import { SICK_NOTE_KINDS, coveredBy, leftToPost, sickDatesText, type SickDates } from "@/lib/team/arrets";
import type { PlannedShift } from "@/lib/team/absence-overlap";
import { cpCounted } from "@/lib/team/leave";
import { addDays } from "@/lib/team/planning";

type Reader = Pick<DB, "select">;
const L = schema.auditLog,
  F = schema.employeeFiles,
  A = schema.planningAbsences;
/** Un arrêt envoyé reste suivi trois mois, ou deux semaines après sa fin. */
const FOLLOWED_DAYS = 90;
const AFTER_END_DAYS = 14;

export type SentSickNote = {
  fileId: string;
  title: string;
  sentAt: Date;
  dates: SickDates | null;
  posted: boolean;
  left: SickDates | null;
};

type PaidDay = { date: string; part: string };
/** Congés payés encore posés pendant un arrêt pas encore au planning : la loi les garde au salarié (tour 214). */
async function paidLeaveDuring(
  organizationId: string,
  employeeId: string,
  d: SickDates | null,
  dbx: Reader,
): Promise<PaidDay[]> {
  if (!d) return [];
  return dbx
    .select({ date: A.date, part: A.part })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.employeeId, employeeId),
        eq(A.kind, "conge_paye"),
        gte(A.date, d.from),
        lte(A.date, d.to),
      ),
    );
}

const within = (date: string, d: SickDates) => date >= d.from && date <= d.to;

/** Un service l'attend-il encore pendant ces dates ? Un jour pointé ou validé est un jour où il est venu, pas un oubli. */
async function stillExpected(organizationId: string, employeeId: string, d: SickDates, dbx: Reader): Promise<boolean> {
  const S = schema.shifts,
    C = schema.clockEvents;
  const [one] = await dbx
    .select({ id: S.id })
    .from(S)
    .where(
      and(
        eq(S.organizationId, organizationId),
        eq(S.employeeId, employeeId),
        gte(S.date, d.from),
        lte(S.date, d.to),
        isNull(S.validatedAt),
        expectedShift(),
        sql`not exists (select 1 from ${C} c where c.employee_id = ${S.employeeId} and c.day = ${S.date} and c.status <> 'annule')`,
      ),
    )
    .limit(1);
  return !!one;
}

/** Arrêts envoyés par le salarié et toujours sur sa fiche, le plus récent d'abord. */
async function sentSickNotes(organizationId: string, employeeId: string, dbx: Reader): Promise<SentSickNote[]> {
  const today = jourParis();
  const rows = await dbx
    .select({ fileId: F.id, title: F.title, sentAt: F.createdAt, dates: sql<SickDates | null>`${L.after}->'arret'` })
    .from(L)
    .innerJoin(F, sql`${F.id}::text = ${L.after}->>'fileId'`)
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.entityType, "employee"),
        eq(L.entityId, employeeId),
        eq(L.action, "file.self_upload"),
        eq(F.organizationId, organizationId),
        eq(F.employeeId, employeeId),
        eq(F.category, "sante"),
        gte(L.createdAt, new Date(Date.now() - FOLLOWED_DAYS * 86_400_000)),
      ),
    )
    .orderBy(desc(F.createdAt));
  const live = rows.filter((r) => (r.dates?.to ?? jourParis(r.sentAt)) >= addDays(today, -AFTER_END_DAYS));
  const dated = live.flatMap((r) => (r.dates ? [r.dates] : []));
  if (!dated.length) return live.map((r) => ({ ...r, posted: false, left: null }));
  const off = await dbx
    .select({ date: A.date, createdAt: A.createdAt })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.employeeId, employeeId),
        eq(A.part, "journee"),
        inArray(A.kind, SICK_NOTE_KINDS),
        gte(A.date, dated.map((d) => d.from).sort()[0]!),
        lte(
          A.date,
          dated
            .map((d) => d.to)
            .sort()
            .at(-1)!,
        ),
      ),
    );
  const days = new Set(off.map((x) => x.date));
  // Dates corrigées par le responsable d'après le papier : posé depuis l'envoi, même pour d'autres jours de fin. Un jour qui est
  // aussi celui d'un autre arrêt envoyé (à d'autres dates) ne prouve rien : poser le premier faisait disparaître sa prolongation.
  const since = (r: (typeof live)[number], d: SickDates) =>
    off.some(
      (x) =>
        x.createdAt >= r.sentAt &&
        within(x.date, d) &&
        !live.some((o) => o.dates && (o.dates.from !== d.from || o.dates.to !== d.to) && within(x.date, o.dates)),
    );
  const out: SentSickNote[] = [];
  for (const r of live) {
    const d = r.dates;
    // Et plus aucun service ne l'attend : le premier jour seul posé laissait les suivants sans personne.
    const posted =
      !!d && (coveredBy(d, days) || (since(r, d) && !(await stillExpected(organizationId, employeeId, d, dbx))));
    out.push({ ...r, posted, left: d && !posted ? leftToPost(d, days) : null });
  }
  return out;
}

/** Pour le salarié : ses arrêts envoyés, ouverts ou non par un responsable, posés ou non au planning. */
export async function mySickNotes(ctx: AccessContext, me: { id: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const notes = await sentSickNotes(ctx.organizationId, me.id, dbx);
  if (!notes.length) return [];
  const D = schema.fileDownloads;
  const opened = await dbx
    .select({ id: D.entityId })
    .from(D)
    .where(
      and(
        eq(D.organizationId, ctx.organizationId),
        eq(D.source, "employee_file"),
        inArray(
          D.entityId,
          notes.map((n) => n.fileId),
        ),
        // Compte supprimé depuis : quelqu'un d'autre l'avait bien ouvert.
        or(isNull(D.userId), ne(D.userId, ctx.userId)),
      ),
    );
  const seen = new Set(opened.map((x) => x.id));
  return Promise.all(
    notes.map(async (n) => ({
      ...n,
      seen: seen.has(n.fileId),
      paidDays: n.posted ? [] : await paidLeaveDuring(ctx.organizationId, me.id, n.dates, dbx),
    })),
  );
}

/** Services prévus pendant ces dates, publiés ou non. */
export async function shiftsToCover(
  organizationId: string,
  e: { id: string; establishmentId: string },
  d: SickDates,
  dbx: Reader,
): Promise<PlannedShift[]> {
  const S = schema.shifts,
    P = schema.establishments;
  return dbx
    .select({
      date: S.date,
      startTime: S.startTime,
      endTime: S.endTime,
      // Prêté : le responsable sait lequel des deux restaurants doit trouver quelqu'un (tour 209).
      place: sql<string | null>`case when ${S.establishmentId} <> ${e.establishmentId} then ${P.name} end`,
    })
    .from(S)
    .innerJoin(P, eq(P.id, S.establishmentId))
    .where(
      and(
        eq(S.organizationId, organizationId),
        isNotNull(S.employeeId),
        eq(S.employeeId, e.id),
        gte(S.date, d.from),
        lte(S.date, d.to),
        expectedShift(),
      ),
    )
    .orderBy(asc(S.date), asc(S.startTime));
}

/** Pour le responsable qui lit les documents de santé : arrêts datés, pas encore au planning. */
export async function sickNotesToPost(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "team.manage") || !hasPermission(ctx, "team.sensitive")) return [];
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  const notes = await sentSickNotes(ctx.organizationId, e.id, dbx);
  return Promise.all(
    notes
      .flatMap((n) =>
        n.dates && !n.posted ? [{ fileId: n.fileId, title: n.title, dates: n.dates, left: n.left }] : [],
      )
      .map(async (n) => {
        const paid = await paidLeaveDuring(ctx.organizationId, e.id, n.dates, dbx);
        return {
          ...n,
          shifts: await shiftsToCover(ctx.organizationId, e, n.dates, dbx),
          leaveBack: paid.length ? cpCounted(paid, await leaveUnit(ctx, e.establishmentId, dbx)).toString() : "0",
        };
      }),
  );
}

/** Pose au planning l'arrêt envoyé par le salarié, et le lui dit une seule fois. */
export async function postSickNote(
  ctx: AccessContext,
  input: { employeeId: string; fileId: string; kind: string },
  dbx: DB = defaultDb,
): Promise<{ dates: SickDates; shifts: PlannedShift[] }> {
  assertPermission(ctx, "team.manage");
  assertPermission(ctx, "team.sensitive");
  if (!isUuid(input.fileId)) throw new SpaceError("Document introuvable.", { code: "introuvable" });
  if (!SICK_NOTE_KINDS.some((k) => k === input.kind)) throw new SpaceError("Choisissez le type d'arrêt.");
  const e = await loadEmployeeFor(ctx, input.employeeId, dbx);
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `arret:${input.fileId}`);
    const note = (await sentSickNotes(ctx.organizationId, e.id, tx)).find((n) => n.fileId === input.fileId);
    if (!note?.dates)
      throw new SpaceError("Ce document n'est plus sur la fiche : le salarié l'a peut-être retiré.", {
        code: "introuvable",
      });
    const dates = note.dates;
    // Deuxième toucher, ou posé entre-temps depuis le planning : rien à refaire, rien à redire.
    if (note.posted) return { dates, shifts: [] };
    const shifts = await shiftsToCover(ctx.organizationId, e, dates, tx);
    await setAbsence(
      ctx,
      { employeeId: e.id, date: dates.from, until: dates.to, kind: input.kind },
      tx as unknown as DB,
    );
    if (e.userId && e.userId !== ctx.userId && (await opensMySpace(tx, ctx.organizationId, e.id))) {
      const sent = await dispatchNotification(tx, ctx.organizationId, [e.userId], {
        category: "absences",
        kind: "absence_reponse",
        title: "Votre absence est au planning",
        body: `${sickDatesText(dates)}. Votre document est bien arrivé.`,
        href: "/mon-planning/absences",
        nightOk: nightDays(new Date()).some((d) => d >= dates.from && d <= dates.to),
      });
      if (sent.inApp || sent.push || sent.email)
        await absenceAlreadyTold(tx, ctx.organizationId, e, dates.from, dates.to);
    }
    return { dates, shifts };
  });
}
