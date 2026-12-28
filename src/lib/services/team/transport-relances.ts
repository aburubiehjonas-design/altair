/** Titres de transport : demandes, seconde relance et rappels automatiques. */
import { chacun } from "@/lib/ops/chacun";
import { eq, and, inArray, isNull, lte } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { monthName } from "@/lib/team/transport";
import { todayParis } from "@/lib/web/scope";
import { transportBoard } from "@/lib/services/team/transport";
import { R, P } from "@/lib/services/team/transport-commun";

/* ------------------------------------------------------------------ Demandes ciblées */

/**
 * Envoie une demande de justificatif aux salariés qui en ont besoin pour `month` (manquant, expiré, expire bientôt), une
 * seule fois par salarié et par mois, jamais si un titre valable existe. `employeeIds` limite l'envoi (bouton « Relancer »).
 * `opts.auto` : relance automatique du planificateur (personne n'est noté comme expéditeur).
 */
export async function sendTransportRequests(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  employeeIds?: string[],
  dbx: DB = defaultDb,
  opts: { auto?: boolean; reasons?: readonly ("manquant" | "expire" | "expire_bientot")[]; now?: Date } = {},
) {
  assertPermission(ctx, "team.manage");
  const board = await transportBoard(ctx, establishmentId, month, today, dbx);
  const reasons = opts.reasons ?? (["manquant", "expire", "expire_bientot"] as const);
  const actor = opts.auto ? null : ctx.userId;
  const targets = board.rows.filter(
    (r) =>
      r.needsUpload &&
      (reasons as readonly string[]).includes(r.status) &&
      (!employeeIds || employeeIds.includes(r.employeeId)),
  );
  let sent = 0,
    skipped = 0,
    noAccess = 0;
  const reachable = await employeesWithAccess(
    ctx.organizationId,
    targets.map((t) => t.employeeId),
    dbx,
  );
  for (const t of targets) {
    if (!reachable.has(t.employeeId)) {
      noAccess++;
      continue;
    }
    const done = await dbx.transaction(async (tx) => {
      const inserted = await tx
        .insert(R)
        .values({
          organizationId: ctx.organizationId,
          employeeId: t.employeeId,
          month,
          reason: t.status as "manquant" | "expire" | "expire_bientot",
          sentBy: actor,
          // Passe automatique : l'heure du planificateur, base du délai de la seconde relance.
          ...(opts.now ? { sentAt: opts.now } : {}),
        })
        .onConflictDoNothing()
        .returning({ id: R.id });
      if (!inserted.length) return false;
      const [e] = await tx
        .select({ userId: schema.employees.userId })
        .from(schema.employees)
        .where(eq(schema.employees.id, t.employeeId));
      if (e?.userId)
        await dispatchNotification(tx, ctx.organizationId, [e.userId], {
          category: "documents_rh",
          kind: "justificatif_transport",
          title:
            t.status === "expire_bientot"
              ? "Votre abonnement de transport arrive à échéance"
              : `Justificatif de transport pour ${monthName(month)}`,
          // « Votre abonnement arrive à échéance. Déposez-le » : on ne savait pas s'il fallait renvoyer l'ancien ou le suivant.
          body: `${t.status === "expire_bientot" ? "Déposez le nouveau" : "Déposez-le"} en photo ou en PDF pour être remboursé sur votre paie.`,
          href: "/mon-planning/transport",
        });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: actor,
        action: "transport.request",
        entityType: "employee",
        entityId: t.employeeId,
        after: { month, reason: t.status, auto: Boolean(opts.auto) },
      });
      return true;
    });
    if (done) sent++;
    else skipped++;
  }
  return { sent, skipped, noAccess };
}

/** Délai avant la seconde relance automatique d'une demande restée sans réponse (audit RH du 21/12, RH-15). */
export const SECOND_REMINDER_AFTER_DAYS = 7;

/**
 * Seconde relance (audit RH du 21/12, RH-15) : une demande du mois envoyée il y a au moins 7 jours, sans réponse du
 * salarié, alors qu'aucun titre valable n'est arrivé depuis, est rappelée une seule fois. Pas de nouvelle demande (une
 * seule par salarié et par mois) : un rappel dans son espace, noté au journal (`transport.request_again`), qui empêche
 * un troisième envoi.
 */
export async function sendTransportSecondReminders(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  now: Date,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const board = await transportBoard(ctx, establishmentId, month, today, dbx);
  const missing = board.rows.filter((r) => r.needsUpload).map((r) => r.employeeId);
  if (!missing.length) return { sent: 0 };
  const limit = new Date(now.getTime() - SECOND_REMINDER_AFTER_DAYS * 86_400_000);
  const old = await dbx
    .select({ employeeId: R.employeeId })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.month, month),
        inArray(R.employeeId, missing),
        isNull(R.answer),
        lte(R.sentAt, limit),
      ),
    );
  if (!old.length) return { sent: 0 };
  const A = schema.auditLog;
  const already = new Set(
    (
      await dbx
        .select({ entityId: A.entityId, after: A.after })
        .from(A)
        .where(
          and(
            eq(A.organizationId, ctx.organizationId),
            eq(A.action, "transport.request_again"),
            inArray(
              A.entityId,
              old.map((o) => o.employeeId),
            ),
          ),
        )
    )
      .filter((a) => (a.after as { month?: string } | null)?.month === month)
      .map((a) => a.entityId),
  );
  let sent = 0;
  const reachable = await employeesWithAccess(
    ctx.organizationId,
    old.map((o) => o.employeeId),
    dbx,
  );
  for (const o of old) {
    if (already.has(o.employeeId) || !reachable.has(o.employeeId)) continue;
    await dbx.transaction(async (tx) => {
      const [e] = await tx
        .select({ userId: schema.employees.userId })
        .from(schema.employees)
        .where(eq(schema.employees.id, o.employeeId));
      if (e?.userId)
        await dispatchNotification(tx, ctx.organizationId, [e.userId], {
          category: "documents_rh",
          kind: "justificatif_transport",
          title: `Rappel : justificatif de transport pour ${monthName(month)}`,
          body: "Il manque toujours. Déposez-le en photo ou en PDF pour être remboursé sur votre paie.",
          href: "/mon-planning/transport",
        });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: null,
        action: "transport.request_again",
        entityType: "employee",
        entityId: o.employeeId,
        after: { month, auto: true },
      });
    });
    sent++;
  }
  return { sent };
}

/** Jour du mois à partir duquel un justificatif mensuel manquant est demandé seul (le Navigo du mois s'achète au début du mois). */
export const AUTO_REQUEST_FROM_DAY = 5;

/**
 * Relance automatique (v0.656) : une fois par jour entre 9 h et 20 h (heure de Paris), chaque établissement dont au moins
 * un salarié a déjà eu un titre validé reçoit la même demande ciblée que le bouton « Relancer » : justificatif du mois
 * manquant (à partir du 5), abonnement annuel terminé (à partir du 5) ou qui finit dans 30 jours (tous les jours). Une
 * seule demande par salarié et par mois (clé unique), jamais si un titre valable existe ou si le salarié a répondu « Je
 * n'ai plus d'abonnement ». Organisations de démonstration exclues. Audit RH du 21/12 : une demande restée sans réponse
 * 7 jours est rappelée une seule fois (`sendTransportSecondReminders`).
 */
let lastRunDay: string | null = null;
/** Après un échec : pas de nouvelle passe avant cette heure (C12-035). */
let retryAt = 0;
const RETRY_AFTER_MS = 3_600_000;
export async function runTransportReminders(
  now: Date,
  parisHourNow: number,
  dbx: DB = defaultDb,
  opts: { force?: boolean } = {},
) {
  if (parisHourNow < 9 || parisHourNow >= 20) return { sent: 0, establishments: 0 };
  const today = todayParis(now);
  // Une passe par jour suffit (le planificateur tourne toutes les minutes) ; un redémarrage relance sans doublon (clé unique).
  if (lastRunDay === today && !opts.force) return { sent: 0, establishments: 0 };
  if (now.getTime() < retryAt && !opts.force) return { sent: 0, establishments: 0 };
  lastRunDay = today;
  const month = today.slice(0, 7);
  const reasons =
    Number(today.slice(8, 10)) >= AUTO_REQUEST_FROM_DAY
      ? (["manquant", "expire", "expire_bientot"] as const)
      : (["expire_bientot"] as const);
  const E = schema.employees,
    O = schema.organizations,
    M = schema.memberships;
  const places = await dbx
    .selectDistinct({ organizationId: E.organizationId, establishmentId: E.establishmentId })
    .from(P)
    .innerJoin(E, eq(E.id, P.employeeId))
    .innerJoin(O, eq(O.id, P.organizationId))
    .where(
      and(
        eq(P.review, "valide"),
        eq(O.isDemo, false),
        // Accès arrêté ou société suspendue : personne ne serait prévenu, et ce serait pourtant noté comme fait (C16-161).
        organisationOuverte(P.organizationId),
        isNull(E.archivedAt),
      ),
    );
  let sent = 0,
    establishments = 0;
  const suite = chacun("relances transport");
  for (const p of places) {
    // Contexte du propriétaire pour lire le tableau (droits complets) ; la demande, elle, est notée « automatique ».
    const [owner] = await dbx
      .select({ userId: M.userId })
      .from(M)
      .where(and(eq(M.organizationId, p.organizationId), eq(M.role, "owner")))
      .limit(1);
    if (!owner) continue;
    const ctx: AccessContext = {
      userId: owner.userId,
      organizationId: p.organizationId,
      role: "owner",
      establishmentIds: null,
    };
    try {
      const r = await sendTransportRequests(ctx, p.establishmentId, month, today, undefined, dbx, {
        auto: true,
        reasons,
        now,
      });
      const again = await sendTransportSecondReminders(ctx, p.establishmentId, month, today, now, dbx);
      sent += r.sent + again.sent;
      establishments++;
    } catch (e) {
      suite.rater(`établissement ${p.establishmentId}`, e);
    }
  }
  // En échec : reprise une heure plus tard plutôt que demain, ni à chaque minute (les demandes déjà parties ne repartent pas, clé unique).
  if (suite.rates()) {
    lastRunDay = null;
    retryAt = now.getTime() + RETRY_AFTER_MS;
  }
  suite.conclure();
  return { sent, establishments };
}
