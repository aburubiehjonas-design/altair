/**
 * Réponse à une demande d'absence, dite au salarié : acceptée ou refusée depuis les demandes, ou donnée par le planning quand le
 * responsable y pose lui-même les jours demandés (appli Planning, tour 163).
 */
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { jourParis } from "@/lib/format/date-heure";
import { deNom } from "@/lib/format/lieu";
import { nightDays } from "@/lib/notify/priority";
import { absenceDecisionMail, keptDaysText, pointerMail } from "@/lib/mail/messages";
import { writeAudit } from "@/lib/services/core/audit";
import { enqueueMail, mailLimitReached, teamMailConfig } from "@/lib/services/core/mail";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { describeRequest } from "@/lib/services/team/employee-commun";
import { absenceAlreadyTold, opensMySpace } from "@/lib/services/team/planning-notices";
import { addDays, freeParts } from "@/lib/team/planning";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Request = typeof schema.absenceRequests.$inferSelect;
type Named = { firstName: string; lastName: string };
const R = schema.absenceRequests;

export const absenceTitle = (e: Named) => `Demande d'absence : ${e.firstName} ${e.lastName}`;
export const absenceAskedMail = (e: Named) =>
  pointerMail(
    `Demande d'absence ${deNom(`${e.firstName} ${e.lastName}`)}`,
    `${e.firstName} ${e.lastName} attend votre réponse à sa demande d'absence.`,
  );

/** Demande traitée ou annulée : elle n'est plus « non lue » chez les responsables. */
export const settleAbsence = (
  tx: Parameters<typeof settleNotifications>[0],
  organizationId: string,
  e: Named,
  r: Parameters<typeof describeRequest>[0],
) =>
  settleNotifications(tx, organizationId, {
    kinds: ["absence_demande"],
    title: absenceTitle(e),
    body: describeRequest(r),
  });

const ANSWER = { yes: "Demande d'absence acceptée", no: "Demande d'absence refusée" };
const answerBody = (r: Request, keptDays: number, note: string | null) =>
  `${describeRequest(r)}${keptDays ? ` · ${keptDaysText(keptDays)}` : ""}${note ? ` · ${note}` : ""}`;

/** Réponse que le salarié n'a reçue nulle part (C16-198) : la personne qui décide l'apprend et le lui dit elle-même. */
export type NotTold = "limite" | "sans_email" | "envoi" | null;

/** Prévient le salarié. `r` : la demande telle qu'elle était avant la réponse. */
export async function tellAbsenceAnswer(
  tx: Tx,
  ctx: AccessContext,
  r: Request,
  o: { accept: boolean; note: string | null; keptDays: number },
): Promise<NotTold> {
  const cfg = await teamMailConfig(ctx.organizationId, tx);
  const [e] = await tx.select().from(schema.employees).where(eq(schema.employees.id, r.employeeId));
  if (e) await settleAbsence(tx, ctx.organizationId, e, r);
  // Refus pas encore lu, puis accordé : seule la dernière réponse reste à lire (tour 163).
  if (e?.userId && r.status === "refusee")
    await settleNotifications(tx, ctx.organizationId, {
      kinds: ["absence_reponse"],
      title: ANSWER.no,
      body: answerBody(r, 0, r.decisionNote),
      userIds: [e.userId],
    });
  // Sa propre demande : la réponse vient de lui (C16-313).
  if (e?.userId === ctx.userId) return null;
  const mail = (link: string | null, sender: string) =>
    absenceDecisionMail({
      firstName: e!.firstName,
      what: describeRequest(r),
      accepted: o.accept,
      note: o.note,
      keptDays: o.keptDays,
      link,
      sender,
    });
  if (e?.userId && (await opensMySpace(tx, ctx.organizationId, r.employeeId))) {
    // Salarié avec un accès : centre de notifications (ses préférences décident de l'e-mail).
    const sent = await dispatchNotification(tx, ctx.organizationId, [e.userId], {
      category: "absences",
      kind: "absence_reponse",
      title: o.accept ? ANSWER.yes : ANSWER.no,
      body: answerBody(r, o.keptDays, o.note),
      // Absences de Mon espace : « /moi/profil » renvoyait un compte « Mon planning » à son planning, sans la réponse.
      href: "/mon-planning/absences",
      // Absence de cette nuit ou du lendemain : la réponse sonne tout de suite, elle change la journée qui vient (tour 196).
      nightOk: nightDays(new Date()).some((d) => d >= r.startDate && d <= r.endDate),
      email: ({ cfg: c }) => mail(`${c.appUrl}/mon-planning/absences`, c.senderName),
    });
    if (o.accept && (sent.inApp || sent.push || sent.email))
      await absenceAlreadyTold(tx, ctx.organizationId, e, r.startDate, r.endDate);
    // Rien de parti : alertes d'absence coupées par le salarié lui-même, pas d'e-mail à l'adresse de sa fiche malgré son choix.
    return null;
  }
  if (!e?.email) return "sans_email";
  const queued =
    !!cfg &&
    (await enqueueMail(
      tx,
      ctx.organizationId,
      { kind: "absence_reponse", to: e.email, ...mail(null, cfg.senderName) },
      cfg,
    ));
  if (queued) {
    if (o.accept) await absenceAlreadyTold(tx, ctx.organizationId, e, r.startDate, r.endDate);
    return null;
  }
  return (await mailLimitReached(ctx.organizationId, tx)) ? "limite" : "envoi";
}

/**
 * Le responsable vient de poser lui-même, au planning, tous les jours d'une demande en attente ou refusée : elle est accordée.
 * Avant, une demande refusée restait « Refusée » chez le salarié alors que son congé était posé, et une demande en attente
 * réclamait toujours une réponse. Repos et fériés au milieu ne comptent pas. Une demande refusée puis refaite garde son refus.
 */
export async function answerByPlanning(
  tx: Tx,
  ctx: AccessContext,
  employeeId: string,
  posted: { kind: string; days: readonly string[] },
) {
  assertPermission(ctx, "team.manage");
  const today = jourParis(),
    days = [...posted.days].sort();
  if (!days.length) return;
  const requests = await tx
    .select()
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.employeeId, employeeId),
        eq(R.kind, posted.kind as Request["kind"]),
        inArray(R.status, ["en_attente", "refusee", "acceptee"]),
        gte(R.endDate, today),
        lte(R.startDate, days.at(-1)!),
        gte(R.endDate, days[0]!),
      ),
    )
    .orderBy(desc(R.createdAt));
  const open = [
    ...requests.filter((r) => r.status === "en_attente"),
    ...requests.filter((r) => r.status === "refusee"),
  ];
  if (!open.length) return;
  const P = schema.planningAbsences;
  const planned = await tx
    .select({ date: P.date, kind: P.kind, part: P.part })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.employeeId, employeeId),
        gte(P.date, open.map((r) => r.startDate).sort()[0]!),
        lte(
          P.date,
          open
            .map((r) => r.endDate)
            .sort()
            .at(-1)!,
        ),
      ),
    );
  const granted = (r: Request) => {
    let same = 0;
    for (let d = r.startDate; d <= r.endDate; d = addDays(d, 1)) {
      const on = planned.filter((p) => p.date === d);
      const parts = on.filter((p) => p.kind === r.kind).map((p) => p.part);
      if (parts.length && !freeParts(r.part as "journee", parts).length) same++;
      else if (!on.some((p) => p.kind === "repos_hebdo" || p.kind === "ferie")) return false;
    }
    return same > 0;
  };
  const live = requests.filter((r) => r.status !== "refusee");
  for (const r of open) {
    const again = live.some((x) => x.id !== r.id && x.startDate <= r.endDate && x.endDate >= r.startDate);
    if ((r.status === "refusee" && again) || !granted(r)) continue;
    const [done] = await tx
      .update(R)
      .set({ status: "acceptee", decidedBy: ctx.userId, decidedAt: new Date(), decisionNote: null })
      .where(and(eq(R.id, r.id), eq(R.status, r.status)))
      .returning({ id: R.id });
    if (!done) continue;
    live.push(r);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence_request.accept",
      entityType: "employee",
      entityId: employeeId,
      before: { status: r.status, note: r.decisionNote },
      after: { id: r.id, note: null, byPlanning: true },
    });
    await tellAbsenceAnswer(tx, ctx, r, { accept: true, note: null, keptDays: 0 });
  }
}
