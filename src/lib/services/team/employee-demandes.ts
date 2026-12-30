import { withVisibleKinds } from "@/lib/team/absence-privacy";
import { and, eq, lte, gte, asc, sql, desc, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import { type AwaySpan, type PlannedShift, awayDuring, shiftsDuring } from "@/lib/team/absence-overlap";
import { expectedShift, publishedToEmployee } from "@/lib/services/team/expected-shifts";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import {
  ABSENCE_KINDS,
  addDays,
  freeParts,
  overlapsPart,
  blocksLeave,
  maxAbsenceDays,
  postedAbsencesText,
} from "@/lib/team/planning";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type PostedAbsence, setAbsence } from "@/lib/services/team/planning-absences";
import { contractDates, myEmployee } from "@/lib/services/team/my-employee";
import { removedLeaveDays } from "@/lib/services/team/alertes-salarie";
import {
  absenceAskedMail,
  absenceTitle,
  type NotTold,
  settleAbsence,
  tellAbsenceAnswer,
} from "@/lib/services/team/absence-reponse";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { absenceRequestMail, pointerMail } from "@/lib/mail/messages";
import { departmentOf } from "@/lib/forecast/calendar";
import { contractEndedBefore } from "@/lib/team/hr";
import { holidaysInLeave } from "@/lib/team/leave-holidays";
import { type LeaveUnit } from "@/lib/team/leave";
import { SICK_NOTE_KINDS } from "@/lib/team/arrets";
import {
  isoDate,
  SpaceError,
  requireMe,
  todayParis,
  describeRequest,
  frDay,
  type AbsenceKindCode,
  isUuid,
} from "@/lib/services/team/employee-commun";

/* ── Demandes d'absence ────────────────────────────────────────────────── */

/** Ce qu'un salarié peut demander lui-même (la maladie se déclare par l'arrêt de travail transmis à la direction). */
export const REQUESTABLE_KINDS = ABSENCE_KINDS.filter((k) =>
  [
    "conge_paye",
    "repos_hebdo",
    "recuperation",
    // Proposés seulement à qui a travaillé un férié ou de nuit (tour 169, `requestableFor`).
    "recup_ferie",
    "repos_comp_nuit",
    "evenement_familial",
    "sans_solde",
    "indisponibilite",
  ].includes(k.code),
);
/** Types montrés dans la liste : récupération de férié et repos de nuit seulement à qui en a gagné. */
export const requestableFor = (rights: { holidays: unknown[]; night: unknown; nightBefore?: unknown } | null) =>
  REQUESTABLE_KINDS.filter(
    (k) =>
      (k.code !== "recup_ferie" || !!rights?.holidays.length) &&
      (k.code !== "repos_comp_nuit" || !!rights?.night || !!rights?.nightBefore),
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

/**
 * Demande déjà acceptée et toujours au planning pour tous les jours demandés. Le planning fait foi : une absence retirée par
 * le responsable après son accord peut être redemandée. Repos et fériés au milieu ne comptent pas.
 */
async function alreadyGranted(
  tx: Pick<DB, "select">,
  ctx: AccessContext,
  employeeId: string,
  r: { kind: string; part: string; startDate: string; endDate: string },
) {
  const A = schema.absenceRequests,
    P = schema.planningAbsences;
  const [ok] = await tx
    .select({ kind: A.kind, part: A.part, startDate: A.startDate, endDate: A.endDate })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.employeeId, employeeId),
        eq(A.status, "acceptee"),
        eq(A.kind, r.kind as AbsenceKindCode),
        lte(A.startDate, r.endDate),
        gte(A.endDate, r.startDate),
      ),
    )
    .orderBy(asc(A.startDate));
  if (!ok) return null;
  const posted = await tx
    .select({ date: P.date, kind: P.kind, part: P.part })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.employeeId, employeeId),
        gte(P.date, r.startDate),
        lte(P.date, r.endDate),
      ),
    );
  let same = 0;
  for (let d = r.startDate; d <= r.endDate; d = addDays(d, 1)) {
    const day = posted.filter((p) => p.date === d);
    if (day.some((p) => p.kind === "repos_hebdo" || p.kind === "ferie")) continue;
    const parts = day.filter((p) => p.kind === r.kind).map((p) => p.part);
    if (!parts.length || freeParts(r.part as "journee", parts).length) return null;
    same++;
  }
  return same ? ok : null;
}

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
  if (end < v.startDate) throw new SpaceError("Le dernier jour est avant le premier : changez les dates.");
  const today = todayParis();
  if (v.startDate < today)
    throw new SpaceError("La date de début est passée. Pour des jours déjà pris, voyez avec votre responsable.");
  // « 2072 » tapé pour « 2027 » : la demande partait, et restait en attente sans que personne ne la voie au planning.
  if (v.startDate > `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`)
    throw new SpaceError(`Le ${frDay(v.startDate)} est dans plus de deux ans : vérifiez l'année.`);
  const days = Math.round((Date.parse(end) - Date.parse(v.startDate)) / 86_400_000) + 1;
  // Même durée que la pose par le responsable : un congé sans solde peut durer plus de deux mois (C02-279).
  const max = maxAbsenceDays(v.kind);
  if (days > max)
    throw new SpaceError(
      max > 62 ? "C'est trop long : demandez un an au maximum." : `C'est trop long : demandez ${max} jours au maximum.`,
    );
  if (v.part !== "journee" && end !== v.startDate)
    throw new SpaceError(
      "Une demi-journée, c'est un seul jour : mettez la même date deux fois, ou choisissez « Toute la journée ».",
    );
  // Après la fin du contrat, le planning refuse déjà les shifts : la demande n'avait plus de sens et restait à trier.
  const ended = contractEndedBefore(await contractDates(ctx.organizationId, me.id, dbx), end);
  if (ended)
    throw new SpaceError(
      ended < todayParis()
        ? `Votre contrat s'est terminé le ${frDay(ended)} : ces jours ne peuvent plus être demandés ici. Pour toute question, parlez-en à votre responsable.`
        : `Votre contrat se termine le ${frDay(ended)} : demandez des jours jusqu'à cette date. S'il est prolongé, parlez-en à votre responsable.`,
    );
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
    const granted = await alreadyGranted(tx, ctx, me.id, { ...v, endDate: end });
    if (granted)
      throw new SpaceError(
        `Ces jours sont déjà acceptés (${describeRequest(granted)}). Pour les changer, parlez-en à votre responsable.`,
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
    // Responsables (droit équipe, même établissement) : cloche et push selon leurs préférences. L'e-mail part à la boîte de
    // l'organisation ; sans cette boîte, à chaque responsable qui n'a relié aucun téléphone (C16-342).
    const cfg = await activeMailConfig(ctx.organizationId, tx);
    const what = describeRequest({ kind: v.kind, startDate: v.startDate, endDate: end, part: v.part });
    const managers = await membersWith(tx, ctx.organizationId, "team.manage", me.establishmentId, ctx.userId);
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "absences",
      kind: "absence_demande",
      title: absenceTitle(me),
      body: what,
      href: "/equipe/demandes",
      establishmentId: me.establishmentId,
      ...(cfg ? { email: false as const } : { emailSansTelephone: true, email: absenceAskedMail(me) }),
    });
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
      emailSansTelephone: true,
      // Le message du salarié peut contenir son IBAN ou son numéro de sécurité sociale : il reste dans ALTAIR.
      email: pointerMail(
        `${me.firstName} ${me.lastName} demande une correction`,
        `${me.firstName} ${me.lastName} demande une correction de sa fiche : ${label}.`,
      ),
    });
  });
  return label;
}

type LeaveDay = { date: string; part: string };
/**
 * Congés payés réellement posés par une demande acceptée : un férié chômé ou un arrêt déjà au planning n'est pas décompté.
 * La liste du salarié annonçait toujours la période entière, « 6 j » pour 5 retirés de son solde (tour 152). `sick` : jours de
 * la demande passés en arrêt, gardés ou rendus au solde (tour 214).
 */
async function paidLeavePosted(
  dbx: DB,
  organizationId: string,
  employeeId: string,
  requests: readonly (typeof schema.absenceRequests.$inferSelect)[],
): Promise<Map<string, { paid: LeaveDay[]; sick: LeaveDay[] }>> {
  const granted = requests.filter((r) => r.status === "acceptee" && r.kind === "conge_paye");
  if (!granted.length) return new Map();
  const P = schema.planningAbsences;
  const days = await dbx
    .select({ date: P.date, part: P.part, kind: P.kind })
    .from(P)
    .where(
      and(
        eq(P.organizationId, organizationId),
        eq(P.employeeId, employeeId),
        inArray(P.kind, ["conge_paye", ...SICK_NOTE_KINDS]),
        gte(P.date, granted.map((r) => r.startDate).sort()[0]!),
        lte(
          P.date,
          granted
            .map((r) => r.endDate)
            .sort()
            .at(-1)!,
        ),
      ),
    );
  const during = (r: (typeof granted)[number]) =>
    days.filter((d) => d.date >= r.startDate && d.date <= r.endDate && (r.part === "journee" || d.part === r.part));
  return new Map(
    granted.map((r) => [
      r.id,
      {
        paid: during(r).filter((d) => d.kind === "conge_paye"),
        sick: during(r).filter((d) => d.kind !== "conge_paye"),
      },
    ]),
  );
}

/** Services déjà publiés du salarié, à partir d'aujourd'hui : montrés s'il demande une absence ces jours-là (tour 197). */
export async function myPlannedShifts(
  ctx: AccessContext,
  me: { id: string; establishmentId: string },
  dbx: DB = defaultDb,
): Promise<PlannedShift[]> {
  assertPermission(ctx, "self.view");
  const S = schema.shifts,
    W = schema.planningWeeks,
    E = schema.establishments;
  const rows = await dbx
    .select({ date: S.date, startTime: S.startTime, endTime: S.endTime, est: S.establishmentId, place: E.name })
    .from(S)
    .innerJoin(E, eq(E.id, S.establishmentId))
    .innerJoin(
      W,
      and(eq(W.establishmentId, S.establishmentId), sql`${W.weekStart} = date_trunc('week', ${S.date})::date`),
    )
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.employeeId, me.id),
        gte(S.date, todayParis()),
        expectedShift(),
        publishedToEmployee(),
      ),
    )
    .orderBy(asc(S.date), asc(S.startTime))
    .limit(200);
  return rows.map(({ est, place, ...s }) => ({ ...s, place: est === me.establishmentId ? null : place }));
}

export async function myAbsenceRequests(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me) return [];
  const rows = await dbx
    .select()
    .from(schema.absenceRequests)
    .where(
      and(eq(schema.absenceRequests.organizationId, ctx.organizationId), eq(schema.absenceRequests.employeeId, me.id)),
    )
    // En attente d'abord : une demande faite tôt reste visible, et annulable, même après beaucoup d'autres. Puis les absences
    // acceptées à venir, que la limite ne doit pas couper (tour 106).
    .orderBy(
      sql`${schema.absenceRequests.status} = 'en_attente' DESC`,
      sql`(${schema.absenceRequests.status} = 'acceptee' and ${schema.absenceRequests.endDate} >= ${todayParis()}) DESC`,
      desc(schema.absenceRequests.createdAt),
    )
    .limit(100);
  // Acceptée, puis retirée du planning par le responsable : la liste affichait encore « Acceptée » (C16-252).
  const [removed, posted] = await Promise.all([
    removedLeaveDays(dbx, ctx.organizationId, me.id, rows),
    paidLeavePosted(dbx, ctx.organizationId, me.id, rows),
  ]);
  // Jours retirés : en haut avec les demandes en attente. Une demande ancienne était repliée sous « Plus anciens », et l'alerte
  // menait à une page où rien ne se voyait.
  const first = (r: (typeof rows)[number]) => (r.status === "en_attente" ? 0 : removed.has(r.id) ? 1 : 2);
  return rows
    .map((r) => ({
      ...r,
      removedDays: removed.get(r.id) ?? [],
      postedDays: posted.get(r.id)?.paid ?? null,
      sickDays: posted.get(r.id)?.sick ?? [],
    }))
    .sort((a, b) => first(a) - first(b) || b.createdAt.getTime() - a.createdAt.getTime());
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
    if (!r) {
      const A = schema.absenceRequests;
      const [now] = await tx
        .select({ status: A.status })
        .from(A)
        .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId), eq(A.employeeId, me.id)));
      // Réseau coupé après l'envoi (tour 172) : l'annulation était passée, la deuxième demande le confirme au lieu de refuser.
      if (now?.status === "annulee") return;
      if (!now) throw new SpaceError("Demande introuvable.", { code: "introuvable" });
      throw new SpaceError(
        now.status === "acceptee"
          ? "Votre responsable a déjà accepté cette demande. Pour ne plus prendre ces jours, parlez-en avec votre responsable."
          : "Votre responsable a déjà refusé cette demande : il n'y a rien à annuler.",
        { code: "conflit" },
      );
    }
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
        // Même liste que le compteur de l'accueil : sans objet après le départ (C02-286).
        or(ne(schema.absenceRequests.status, "en_attente"), stillUseful()),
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
        .orderBy(asc(P.date), desc(P.part))
    : [];
  // Ses propres services ces jours-là : acceptée, la demande les laisse au planning, à confier à quelqu'un (tour 197).
  const S = schema.shifts;
  const planned = waiting.length
    ? await dbx
        .select({
          employeeId: S.employeeId,
          est: S.establishmentId,
          date: S.date,
          startTime: S.startTime,
          endTime: S.endTime,
          place: schema.establishments.name,
        })
        .from(S)
        .innerJoin(schema.establishments, eq(schema.establishments.id, S.establishmentId))
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            inArray(S.employeeId, [...new Set(waiting.map((x) => x.r.employeeId))]),
            gte(
              S.date,
              waiting.reduce((m, x) => (x.r.startDate < m ? x.r.startDate : m), "9999-12-31"),
            ),
            lte(
              S.date,
              waiting.reduce((m, x) => (x.r.endDate > m ? x.r.endDate : m), "0001-01-01"),
            ),
            expectedShift(),
          ),
        )
        .orderBy(asc(S.date), asc(S.startTime))
    : [];
  const plannedFor = (r: typeof schema.absenceRequests.$inferSelect, home: string): PlannedShift[] =>
    shiftsDuring(
      r,
      planned.filter((s) => s.employeeId === r.employeeId),
    ).map(({ date, startTime, endTime, est, place }) => ({
      date,
      startTime,
      endTime,
      place: est === home ? null : place,
    }));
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
        planned: plannedFor(x.r, x.establishmentId),
        away: awayDuring(x.r, spans.get(teamKey(x)) ?? []),
      })),
    decided: rows
      .filter((x) => x.r.status !== "en_attente")
      .sort((a, b) => (b.r.decidedAt ?? b.r.createdAt).getTime() - (a.r.decidedAt ?? a.r.createdAt).getTime())
      .slice(0, 20),
  };
}

/**
 * Une demande faite pour des jours après le départ n'attend plus de réponse : l'accueil la réclamait encore, et l'accepter
 * posait un congé à quelqu'un qui n'est plus là. Pour des jours d'avant le départ, elle compte dans la dernière paie (C08-196).
 */
export const stillUseful = () => {
  const R = schema.absenceRequests,
    E = schema.employees,
    C = schema.employeeContracts;
  return sql`(${E.archivedAt} is null or ${R.startDate} <= coalesce(
    (select max(${C.endDate}) from ${C} where ${C.employeeId} = ${E.id}),
    (${E.archivedAt} at time zone 'Europe/Paris')::date))`;
};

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
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.status, "en_attente"),
        inArray(E.establishmentId, allowed),
        stillUseful(),
      ),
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
        stillUseful(),
      ),
    );
  return rows.filter((r) => canAccessEstablishment(ctx, r.est)).length;
}

/** Demande refusée que le responsable peut encore accorder : l'absence n'est pas finie. */
export const canStillAccept = (r: { status: string; endDate: string }) =>
  r.status === "refusee" && r.endDate >= todayParis();

/** Même réponse renvoyée par la même personne après une coupure : au-delà, c'est un nouveau geste. */
const RESEND_MS = 10 * 60_000;
type Answered = Pick<typeof schema.absenceRequests.$inferSelect, "status" | "decidedBy" | "decidedAt">;

/**
 * Demande déjà traitée. Vrai si c'est cette même réponse qui repart après une coupure de réseau (tour 172) ; sinon une
 * erreur dit ce qui s'est passé : annulée par le salarié, ou réponse d'un collègue.
 */
function sameAnswerAgain(ctx: AccessContext, r: Answered, accept: boolean): true {
  if (
    r.status === (accept ? "acceptee" : "refusee") &&
    r.decidedBy === ctx.userId &&
    r.decidedAt &&
    Date.now() - r.decidedAt.getTime() < RESEND_MS
  )
    return true;
  const what = { annulee: "annulée par le salarié", acceptee: "acceptée", refusee: "refusée" }[r.status as string];
  throw new SpaceError(what ? `Cette demande a déjà été ${what}.` : "Cette demande a déjà été traitée.", {
    code: "conflit",
  });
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
): Promise<{ kept: PostedAbsence[]; notTold: NotTold }> {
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
  // Refusée puis accordée (tour 163) : le responsable change d'avis tant que l'absence n'est pas finie.
  const from = r.r.status;
  if (from !== "en_attente" && !(accept && canStillAccept(r.r)) && sameAnswerAgain(ctx, r.r, accept))
    return { kept: [], notTold: null };
  const decisionNote = note?.trim().slice(0, 500) || null;
  let kept: PostedAbsence[] = [];
  const notTold = await dbx.transaction(async (tx) => {
    // Même ordre que la saisie au planning, qui répond aussi aux demandes : absences du salarié, puis sa demande (C12-365).
    await unSeulGeste(tx, `absences:${r.r.employeeId}`);
    // Garde sur le statut : une annulation ou une autre décision arrivée entre-temps l'emporte, rien n'est posté au planning.
    const [done] = await tx
      .update(schema.absenceRequests)
      .set({ status: accept ? "acceptee" : "refusee", decidedBy: ctx.userId, decidedAt: new Date(), decisionNote })
      .where(
        and(
          eq(schema.absenceRequests.id, id),
          eq(schema.absenceRequests.organizationId, ctx.organizationId),
          eq(schema.absenceRequests.status, from),
        ),
      )
      .returning({ id: schema.absenceRequests.id });
    if (!done) {
      const [now] = await tx.select().from(schema.absenceRequests).where(eq(schema.absenceRequests.id, id));
      if (now && sameAnswerAgain(ctx, now, accept)) return null;
      throw new SpaceError("Demande introuvable.", { code: "introuvable" });
    }
    if (from === "refusee") {
      const R = schema.absenceRequests;
      const [newer] = await tx
        .select()
        .from(R)
        .where(
          and(
            eq(R.organizationId, ctx.organizationId),
            eq(R.employeeId, r.r.employeeId),
            ne(R.id, id),
            inArray(R.status, ["en_attente", "acceptee"]),
            lte(R.startDate, r.r.endDate),
            gte(R.endDate, r.r.startDate),
            r.r.part === "journee" ? undefined : inArray(R.part, ["journee", r.r.part]),
          ),
        )
        .limit(1);
      if (newer)
        throw new SpaceError(
          newer.status === "en_attente"
            ? `Le salarié a refait une demande pour ces jours (${describeRequest(newer)}) : répondez à celle-là.`
            : `Une autre demande est déjà acceptée sur ces jours (${describeRequest(newer)}).`,
        );
    }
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
    const keptDays = new Set(kept.map((k) => k.date)).size;
    return tellAbsenceAnswer(tx, ctx, r.r, { accept, note: decisionNote, keptDays });
  });
  return { kept, notTold };
}
