/**
 * Administratif › Objectif et analyses (v0.805) : les trois PDF (semaine, bilan, plan) et leur envoi automatique par e-mail.
 * Rien ne part tant que personne ne l'a activé. Le lundi à 9 h : la semaine finie ; le 1er du mois à 9 h : le bilan du mois fini et
 * le plan du mois qui commence. L'envoi attend les ventes du dernier jour jusqu'au lendemain, et ne part jamais sans vente.
 * Chaque membre reçoit ce que ses droits du moment lui montrent (sans « finance.view » : la version équipe, sans salaires).
 */
import { deLieu } from "@/lib/format/lieu";
import { allFor } from "@/lib/db/concurrency";
import { chacun } from "@/lib/ops/chacun";
import { and, asc, between, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import {
  HISTORY_DAYS,
  WEEKDAYS,
  isoWeekday,
  ofMonth,
  shiftMonth,
  weekLabel,
  weekdayProfile,
} from "@/lib/administratif/objectives";
import { planPdf, reviewPdf, weekPdf } from "@/lib/administratif/objective-pdf";
import { mondayOf } from "@/lib/team/planning";
import { loadGuide } from "@/lib/services/administratif/administratif-ventes";
import {
  ObjectiveError,
  monthReview,
  objectiveMonth,
  weekReview,
} from "@/lib/services/administratif/administratif-objectifs";
import { loadAccessContext, loadAccessContexts } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { textForMember } from "@/lib/services/core/company-mail";
import { activeMailConfig, enqueueMail, type MailConfig } from "@/lib/services/core/mail";
import { requireEstablishment } from "@/lib/services/core/scope";

const T = schema.objectiveSendings;
const SEND_AT = "09:00",
  SEND_UNTIL = "20:00";
export type ObjectivePdf = "semaine" | "bilan" | "plan";

/** Sans accès aux chiffres de Finance, un compte ne reçoit que la version sans salaires. */
const teamOnly = (ctx: AccessContext) => !hasPermission(ctx, "finance.view");

/** « lundi et jeudi » quand le QCM est activé, sinon null. */
export async function quizDaysOf(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  const g = await loadGuide(ctx.organizationId, establishmentId, dbx);
  const days = g.days.map((d) => WEEKDAYS[d - 1]!.toLowerCase());
  return {
    steps: g.steps,
    quizDays:
      !g.enabled || !days.length
        ? null
        : days.length === 7
          ? "tous les jours"
          : [days.slice(0, -1).join(", "), days.at(-1)].filter(Boolean).join(" et "),
  };
}

/** Un des trois PDF. `at` : un jour de la semaine (AAAA-MM-JJ) ou un mois (AAAA-MM). */
export async function objectivePdf(
  ctx: AccessContext,
  establishmentId: string,
  kind: ObjectivePdf,
  at: string,
  today: string,
  team = false,
  dbx: DB = defaultDb,
): Promise<Uint8Array> {
  const light = team || teamOnly(ctx);
  if (kind === "semaine") return weekPdf(await weekReview(ctx, establishmentId, at, today, dbx), light);
  if (kind === "bilan") {
    const [review, next] = await allFor(dbx, [
      () => monthReview(ctx, establishmentId, at, today, dbx),
      () => objectiveMonth(ctx, establishmentId, shiftMonth(at, 1), today, dbx),
    ]);
    return reviewPdf(review, next, light);
  }
  const month = await objectiveMonth(ctx, establishmentId, at, today, dbx);
  return planPdf(month, await quizDaysOf(ctx, establishmentId, dbx), light);
}

/** Membres qui peuvent recevoir les envois : un compte actif, qui voit les ventes de cet établissement. */
async function candidates(organizationId: string, establishmentId: string, dbx: DB) {
  const M = schema.memberships,
    U = schema.users;
  const rows = await dbx
    .select({ id: U.id, name: U.displayName, email: U.email })
    .from(M)
    .innerJoin(U, eq(U.id, M.userId))
    .where(and(eq(M.organizationId, organizationId), isNull(U.disabledAt)))
    .orderBy(sql`${M.role} <> 'owner'`, U.displayName);
  const access = await loadAccessContexts(
    rows.map((r) => r.id),
    organizationId,
    dbx,
  );
  return rows.flatMap((r) => {
    const c = access.get(r.id);
    const sees =
      !!c && hasPermission(c, "sales.view") && (c.establishmentIds?.includes(establishmentId) ?? true) && !!r.email;
    return sees ? [{ ...r, light: teamOnly(c) }] : [];
  });
}

export async function objectiveSendingSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const manage = hasPermission(ctx, "budget.manage");
  const [[row], people, mail] = await Promise.all([
    dbx
      .select()
      .from(T)
      .where(and(eq(T.establishmentId, est.id), eq(T.organizationId, ctx.organizationId))),
    manage ? candidates(ctx.organizationId, est.id, dbx) : [],
    activeMailConfig(ctx.organizationId, dbx),
  ]);
  return {
    week: row?.weekOn ?? false,
    review: row?.reviewOn ?? false,
    plan: row?.planOn ?? false,
    recipients: row?.recipients ?? [],
    people,
    manage,
    mailReady: !!mail,
  };
}
export type SendingSettings = Awaited<ReturnType<typeof objectiveSendingSettings>>;

const settingsSchema = z.object({
  week: z.boolean(),
  review: z.boolean(),
  plan: z.boolean(),
  recipients: z.array(z.string().uuid()).max(30),
});
export async function saveObjectiveSendings(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof settingsSchema>,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  assertPermission(ctx, "sales.view");
  const v = settingsSchema.parse(input);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const allowed = new Set((await candidates(ctx.organizationId, est.id, dbx)).map((p) => p.id));
  const recipients = [...new Set(v.recipients)].filter((id) => allowed.has(id));
  const on = v.week || v.review || v.plan;
  if (on && !recipients.length) throw new ObjectiveError("Choisissez au moins une personne qui reçoit les envois.");
  // Activer en milieu de semaine ou de mois n'envoie rien en retard : le premier envoi est le prochain lundi, le prochain 1er.
  const monday = mondayOf(today),
    first = `${today.slice(0, 7)}-01`;
  const values = { weekOn: v.week, reviewOn: v.review, planOn: v.plan, recipients, updatedBy: ctx.userId };
  await dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(T).where(eq(T.establishmentId, est.id)).for("update");
    const wasMonthly = before && (before.reviewOn || before.planOn);
    const marks = {
      ...(v.week && !before?.weekOn ? { lastWeek: monday } : {}),
      ...((v.review || v.plan) && !wasMonthly ? { lastMonth: first } : {}),
    };
    await tx
      .insert(T)
      .values({ establishmentId: est.id, organizationId: ctx.organizationId, ...values, ...marks })
      .onConflictDoUpdate({
        target: T.establishmentId,
        set: { ...values, ...marks, updatedAt: new Date() },
        where: eq(T.organizationId, ctx.organizationId),
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "objective_sending.settings",
      entityType: "establishment",
      entityId: est.id,
      before: before
        ? { week: before.weekOn, review: before.reviewOn, plan: before.planOn, recipients: before.recipients }
        : null,
      after: { ...v, recipients },
    });
  });
}

const FILE: Record<ObjectivePdf, string> = { semaine: "point-semaine", bilan: "bilan", plan: "objectif" };
const isoMonth = (at: string) => at.slice(0, 7);
function mailFor(kind: ObjectivePdf, at: string, establishment: string, link: string) {
  const what =
    kind === "semaine"
      ? `Point de la semaine ${weekLabel(at, addDays(at, 6))}`
      : kind === "bilan"
        ? `Bilan ${ofMonth(at)} ${at.slice(0, 4)}`
        : `Objectif ${ofMonth(at)} ${at.slice(0, 4)}`;
  return {
    subject: `${what} · ${establishment}`,
    text: [
      "Bonjour,",
      "",
      `${what} ${deLieu(establishment)}, en pièce jointe.`,
      "Les chiffres viennent des ventes importées de la caisse et du planning. Ce sont des chiffres de gestion, pas la comptabilité.",
      "",
      `Voir le détail : ${link}`,
    ].join("\n"),
  };
}

/** Prépare un PDF avec les droits du destinataire et le met dans la file d'envoi. */
async function queuePdf(
  ctx: AccessContext,
  est: { id: string; name: string },
  o: { kind: ObjectivePdf; at: string; to: string; today: string; cfg: MailConfig },
  dbx: DB,
): Promise<boolean> {
  const pdf = await objectivePdf(ctx, est.id, o.kind, o.at, o.today, false, dbx);
  const page = o.kind === "plan" ? "" : `/${o.kind}`;
  const link = `${o.cfg.appUrl}/administratif/objectif${page}?e=${est.id}&${o.kind === "semaine" ? "jour" : "mois"}=${o.at}`;
  const mail = mailFor(o.kind, o.at, est.name, link);
  return dbx.transaction(async (tx) => {
    const [att] = await tx
      .insert(schema.emailAttachments)
      .values({
        organizationId: ctx.organizationId,
        fileName: `${FILE[o.kind]}-${o.at}.pdf`,
        content: Buffer.from(pdf),
        size: pdf.length,
      })
      .returning({ id: schema.emailAttachments.id });
    return enqueueMail(
      tx,
      ctx.organizationId,
      {
        kind: "objectif_analyses",
        to: o.to,
        subject: mail.subject,
        text: await textForMember(tx, ctx.organizationId, {
          to: o.to,
          text: `${mail.text}\n\n${o.cfg.senderName}`,
          appUrl: o.cfg.appUrl,
        }),
        attachmentId: att!.id,
      },
      o.cfg,
    );
  });
}

/** « Recevoir par e-mail » : le PDF affiché part à la personne connectée, et à elle seule. */
export async function mailObjectivePdf(
  ctx: AccessContext,
  establishmentId: string,
  kind: ObjectivePdf,
  at: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "sales.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const cfg = await activeMailConfig(ctx.organizationId, dbx);
  if (!cfg) throw new ObjectiveError("Activez d'abord l'envoi d'e-mails dans Réglages › Connexions.");
  const [user] = await dbx
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.userId));
  if (!user?.email) throw new ObjectiveError("Votre compte n'a pas d'adresse e-mail.");
  if (!(await queuePdf(ctx, est, { kind, at, to: user.email, today, cfg }, dbx)))
    throw new ObjectiveError("L'e-mail n'a pas pu partir : la limite d'envoi est atteinte, réessayez plus tard.");
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "objective_sending.self",
    entityType: "establishment",
    entityId: est.id,
    after: { kind, at },
  });
  return user.email;
}

/** Jours pendant lesquels un envoi attend une boîte d'envoi coupée ; ensuite la période est passée. */
const MAIL_WAIT_DAYS = 3;

/** Planificateur : envois du lundi et du 1er du mois, une seule fois par période. */
export async function runObjectiveSendings(
  today: string,
  hhmm: string,
  dbx: DB = defaultDb,
): Promise<{ sent: number; skipped: number }> {
  const monday = mondayOf(today),
    first = `${today.slice(0, 7)}-01`;
  // Ni avant 9 h ni le soir, le lendemain non plus : le rattrapage partait à minuit (C16-175).
  if (hhmm < SEND_AT || hhmm >= SEND_UNTIL) return { sent: 0, skipped: 0 };
  const O = schema.organizations,
    S = schema.salesEntries;
  const rows = await dbx
    .select({ t: T, est: schema.establishments.name, isDemo: O.isDemo })
    .from(T)
    .innerJoin(O, eq(O.id, T.organizationId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, T.establishmentId))
    .where(
      and(
        isNull(O.deletedAt),
        or(
          and(eq(T.weekOn, true), sql`(${T.lastWeek} IS NULL OR ${T.lastWeek} < ${monday})`),
          and(or(eq(T.reviewOn, true), eq(T.planOn, true)), sql`(${T.lastMonth} IS NULL OR ${T.lastMonth} < ${first})`),
        ),
      ),
    );
  let sent = 0,
    skipped = 0;
  const suite = chacun("objectif et analyses");
  for (const { t, est, isDemo } of rows)
    await suite.essayer(`établissement ${t.establishmentId}`, async () => {
      const week = t.weekOn && (t.lastWeek ?? "") < monday;
      const month = (t.reviewOn || t.planOn) && (t.lastMonth ?? "") < first;
      for (const p of [
        ...(week
          ? [{ from: addDays(monday, -7), start: monday, mark: { lastWeek: monday }, kinds: ["semaine"] as const }]
          : []),
        ...(month
          ? [
              {
                from: `${shiftMonth(isoMonth(first), -1)}-01`,
                start: first,
                mark: { lastMonth: first },
                kinds: [...(t.reviewOn ? (["bilan"] as const) : []), ...(t.planOn ? (["plan"] as const) : [])],
              },
            ]
          : []),
      ]) {
        const last = addDays(p.start, -1);
        const recent = await dbx
          .select({ date: S.businessDate, ttc: sql<string>`sum(${S.amountTtc})::text` })
          .from(S)
          .where(
            and(
              eq(S.organizationId, t.organizationId),
              eq(S.establishmentId, t.establishmentId),
              between(S.businessDate, addDays(last, 1 - HISTORY_DAYS), last),
            ),
          )
          .groupBy(S.businessDate)
          .orderBy(asc(S.businessDate));
        const sold = recent.filter((r) => r.date >= p.from).at(-1)?.date;
        // Fermé d'habitude le dernier jour (le dimanche) : ses ventes n'arriveront jamais, on n'attend que le dernier jour ouvert.
        const usual = weekdayProfile(recent).average;
        let expected = last;
        while (expected > p.from && usual[isoWeekday(expected) - 1] === null) expected = addDays(expected, -1);
        // Les ventes du dernier jour manquent encore : on attend le lendemain matin, puis on envoie avec la date des ventes.
        const nextDay = addDays(p.start, 1);
        const late = today >= nextDay;
        if ((!sold || sold < expected) && !late) continue;
        // Boîte d'envoi coupée (mot de passe changé, compte suspendu) : on réessaie pendant trois jours au lieu de perdre l'envoi.
        const cfg = isDemo ? null : await activeMailConfig(t.organizationId, dbx);
        if (!cfg && !isDemo && today <= addDays(p.start, MAIL_WAIT_DAYS)) continue;
        // La période est réservée avant l'envoi : deux passages du planificateur n'envoient jamais deux fois. Réservation et
        // e-mails vont ensemble (C12-027) : une coupure entre les deux perdait l'envoi de la semaine ou du mois.
        const r = await dbx.transaction(async (tx) => {
          let queued = 0,
            ignored = 0,
            failed: unknown;
          const claimed = await tx
            .update(T)
            .set(p.mark)
            .where(
              and(
                eq(T.establishmentId, t.establishmentId),
                "lastWeek" in p.mark
                  ? sql`(${T.lastWeek} IS NULL OR ${T.lastWeek} < ${monday})`
                  : sql`(${T.lastMonth} IS NULL OR ${T.lastMonth} < ${first})`,
              ),
            )
            .returning({ id: T.establishmentId });
          if (!claimed.length) return { queued, ignored };
          const kinds = sold ? p.kinds : p.kinds.filter((k) => k === "plan");
          if (!cfg || !kinds.length) {
            ignored++;
            return { queued, ignored };
          }
          const people = (await candidates(t.organizationId, t.establishmentId, tx)).filter((x) =>
            t.recipients.includes(x.id),
          );
          for (const person of people) {
            const ctx = await loadAccessContext(person.id, t.organizationId, tx);
            if (!ctx) continue;
            for (const kind of kinds) {
              const at = kind === "semaine" ? p.from : kind === "bilan" ? isoMonth(p.from) : isoMonth(first);
              try {
                // Point de reprise par e-mail : un PDF en échec n'annule pas ceux des autres personnes.
                const ok = await tx.transaction((sp) =>
                  queuePdf(ctx, { id: t.establishmentId, name: est }, { kind, at, to: person.email, today, cfg }, sp),
                );
                if (ok) queued++;
                else ignored++;
              } catch (e) {
                console.error("[objectif et analyses]", e);
                failed ??= e;
                ignored++;
              }
            }
          }
          // Aucun PDF n'a pu être préparé (C16-221) : la période n'est pas notée comme envoyée, elle est refaite à la passe suivante,
          // pendant trois jours au plus.
          if (failed && !queued && today <= addDays(p.start, MAIL_WAIT_DAYS)) throw failed;
          await writeAudit(tx, {
            organizationId: t.organizationId,
            userId: null,
            action: "objective_sending.sent",
            entityType: "establishment",
            entityId: t.establishmentId,
            after: { kinds, period: p.from, recipients: people.map((x) => x.id), queued },
          });
          return { queued, ignored };
        });
        sent += r.queued;
        skipped += r.ignored;
      }
    });
  suite.conclure();
  return { sent, skipped };
}
