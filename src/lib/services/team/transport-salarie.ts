/** Titres de transport dans l'espace du salarié : dépôt, retrait, « je n'en ai pas ». */
import { myEmployee } from "@/lib/services/team/my-employee";
import { and, eq, desc, asc, lte, ne, gte, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import {
  monthLast,
  employeeMonthState,
  monthFirst,
  monthAmount,
  monthTouched,
  TRANSPORT_STATUSES,
  passKindLabel,
  type PassReview,
  holderMatches,
} from "@/lib/team/transport";
import { addDays } from "@/lib/team/planning";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import {
  TransportError,
  passFileHashes,
  P,
  R,
  weekMinutes,
  type PassInput,
  parsePass,
  frRange,
  storeFile,
  UUID,
  reopenRequests,
  MONTH,
} from "@/lib/services/team/transport-commun";

/* ------------------------------------------------------------------ Côté salarié */

async function me(ctx: AccessContext, dbx: DB) {
  // La même fiche que partout dans Mon espace.
  const e = await myEmployee(ctx, dbx);
  if (!e) throw new TransportError("ALTAIR ne trouve pas votre fiche salarié. Demandez à votre responsable.");
  return e;
}

/** « Mon transport » : titres, état du mois en cours et demande ouverte. Sans montant d'autres salariés, évidemment. */
export async function myTransport(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  const e = await me(ctx, dbx);
  const month = today.slice(0, 7);
  const [asPass, passes, requests, contracts] = await Promise.all([
    passFileHashes(ctx.organizationId, [e.id], dbx),
    dbx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.employeeId, e.id)))
      .orderBy(desc(P.coverStart), asc(P.createdAt)),
    dbx
      .select()
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.employeeId, e.id)))
      .orderBy(desc(R.sentAt)),
    dbx
      .select({
        weeklyHours: schema.employeeContracts.weeklyHours,
        startDate: schema.employeeContracts.startDate,
        endDate: schema.employeeContracts.endDate,
      })
      .from(schema.employeeContracts)
      .where(
        and(
          eq(schema.employeeContracts.organizationId, ctx.organizationId),
          eq(schema.employeeContracts.employeeId, e.id),
          lte(schema.employeeContracts.startDate, monthLast(month)),
        ),
      )
      .orderBy(asc(schema.employeeContracts.startDate)),
  ]);
  const tp = passes.map(asPass);
  const optOut = requests.find(
    (r) => r.answer === "sans_abonnement" && !passes.some((p) => p.createdAt > (r.answeredAt ?? r.sentAt)),
  );
  const state = employeeMonthState({
    passes: tp,
    month,
    today,
    active: true,
    optedOutFrom: optOut ? monthFirst(optOut.month) : null,
  });
  // Même contrat que le tableau de la direction et la paie : le dernier du mois, pas celui du jour (C02-197).
  const current = contracts.filter((c) => !c.endDate || c.endDate >= monthFirst(month)).at(-1) ?? contracts.at(-1);
  const perMonth = monthAmount(tp, month, weekMinutes(current?.weeklyHours ?? null)).employer.toFixed();
  // Demande encore utile (C02-121) : pas celle d'un mois déjà couvert (justificatif ajouté par la direction), ni celle d'un
  // abonnement bientôt fini, que l'état du mois suit seul.
  const open =
    requests.find(
      (r) =>
        !r.answer &&
        r.reason !== "expire_bientot" &&
        !tp.some((p) => p.review !== "refuse" && monthTouched(p, r.month)),
    ) ?? null;
  return {
    state,
    statusLabel: TRANSPORT_STATUSES[state.status].label,
    perMonth,
    openRequest: open ? { month: open.month, reason: open.reason, sentAt: open.sentAt } : null,
    /**
     * Mois demandé au salarié, proposé dans le formulaire (C02-121) : celui de la demande ouverte, ou celui qui suit la fin de
     * l'abonnement. Une demande de décembre remplie le 2 janvier partait avec les dates de janvier et restait ouverte.
     */
    askedMonth:
      state.status === "expire_bientot" && state.coveredUntil
        ? addDays(state.coveredUntil, 1).slice(0, 7)
        : (open?.month ?? month),
    passes: passes.map((p) => ({
      id: p.id,
      label: passKindLabel(p.kind),
      amount: p.amount,
      coverStart: p.coverStart,
      coverEnd: p.coverEnd,
      review: p.review as PassReview,
      refusalReason: p.refusalReason,
      reviewedAt: p.reviewedAt,
      /** Son propre envoi, pas encore vérifié : il peut le retirer. */
      canWithdraw: p.review === "a_verifier" && p.source === "salarie",
    })),
  };
}

/**
 * Le salarié dépose son justificatif (R3261-5 : remise du titre). Le titre reste « à vérifier » jusqu'à la vérification par
 * la direction ; le nom lu sur un PDF texte est comparé au sien pour aider, jamais pour valider.
 */
export async function submitMyPass(
  ctx: AccessContext,
  input: PassInput,
  file: { fileName: string; bytes: Uint8Array },
  extractedHolder?: string | null,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new TransportError(m));
  const e = await me(ctx, dbx);
  if (e.archivedAt)
    throw new TransportError("Votre fiche n'est plus active : remettez le justificatif à votre responsable.");
  const d = parsePass({ ...input, employerRatePct: "50" });
  const holderOk = holderMatches(extractedHolder ?? undefined, e.firstName, e.lastName || e.birthName || "");
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `transport:${e.id}`);
    // Renvoyé après une coupure, ou justificatif du mois suivant envoyé avec les dates de l'ancien : deux titres identiques
    // attendaient le responsable (tour 61). Un prix corrigé reste un nouvel envoi.
    const [same] = await tx
      .select({ review: P.review })
      .from(P)
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          eq(P.employeeId, e.id),
          eq(P.kind, d.kind),
          eq(P.amount, d.amount),
          eq(P.coverStart, d.coverStart),
          eq(P.coverEnd, d.coverEnd),
          eq(P.source, "salarie"),
          ne(P.review, "refuse"),
        ),
      )
      .limit(1);
    if (same)
      throw new TransportError(
        `Vous avez déjà envoyé ce justificatif, du ${frRange(d.coverStart, d.coverEnd)}. Pour un autre mois, changez les dates${same.review === "a_verifier" ? " ; pour changer la photo, retirez d'abord le premier" : ""}.`,
      );
    const f = await storeFile(
      tx as unknown as DB,
      ctx,
      e.id,
      file,
      `${passKindLabel(d.kind)} ${frRange(d.coverStart, d.coverEnd)}`,
    );
    // Le taux d'entreprise s'il y en a un : celui du dernier titre validé de ce salarié (jamais moins de 50 %).
    const [prev] = await tx
      .select({ rate: P.employerRatePct })
      .from(P)
      .where(and(eq(P.employeeId, e.id), eq(P.review, "valide")))
      .orderBy(desc(P.coverStart))
      .limit(1);
    const [row] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        kind: d.kind,
        operator: d.operator || null,
        amount: d.amount,
        coverStart: d.coverStart,
        coverEnd: d.coverEnd,
        employerRatePct: prev?.rate ?? "50",
        fileId: f.id,
        review: "a_verifier",
        source: "salarie",
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await tx
      .update(R)
      .set({ answer: "depose", answeredAt: new Date() })
      .where(and(eq(R.employeeId, e.id), gte(R.month, d.coverStart.slice(0, 7)), lte(R.month, d.coverEnd.slice(0, 7))));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.self_submit",
      entityType: "employee",
      entityId: e.id,
      after: { passId: row!.id, ...d, fileId: f.id, duplicateOf: f.duplicateOf, holderOk },
    });
    const managers = await membersWith(tx, ctx.organizationId, "team.manage", e.establishmentId, ctx.userId);
    if (managers.length)
      await dispatchNotification(tx, ctx.organizationId, managers, {
        category: "documents_rh",
        kind: "transport_depose",
        ...passNotice(e, d),
        body: `${passKindLabel(d.kind)} à vérifier${f.duplicateOf ? " (même fichier déjà déposé)" : ""}.`,
      });
    return { id: row!.id, duplicateFile: Boolean(f.duplicateOf), holderOk, amount: d.amount };
  });
}

/**
 * Le salarié retire son propre envoi tant qu'il n'est pas vérifié (prix, dates ou photo erronés). Même règle que
 * `deletePass` : le fichier reste au dossier. La demande de justificatif à laquelle il répondait redevient ouverte.
 */
export async function withdrawMyPass(ctx: AccessContext, passId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new TransportError(m));
  if (!UUID.test(passId)) throw new TransportError("Justificatif introuvable.");
  const e = await me(ctx, dbx);
  await dbx.transaction(async (tx) => {
    const [p] = await tx
      .delete(P)
      .where(
        and(
          eq(P.id, passId),
          eq(P.organizationId, ctx.organizationId),
          eq(P.employeeId, e.id),
          eq(P.review, "a_verifier"),
          eq(P.source, "salarie"),
        ),
      )
      .returning();
    if (!p) {
      // Déjà retiré, réponse perdue par une coupure de réseau (tour 199) : c'est ce qui est demandé.
      const [there] = await tx
        .select({ id: P.id })
        .from(P)
        .where(and(eq(P.id, passId), eq(P.organizationId, ctx.organizationId), eq(P.employeeId, e.id)));
      if (!there) return;
      throw new TransportError("Votre responsable a déjà vérifié ce justificatif : il ne peut plus être retiré.");
    }
    const others = await reopenRequests(tx, p);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.self_withdraw",
      entityType: "employee",
      entityId: e.id,
      before: { passId: p.id, kind: p.kind, amount: p.amount, coverStart: p.coverStart, coverEnd: p.coverEnd },
    });
    if (!others.some((o) => o.review === "a_verifier"))
      await settleNotifications(tx, ctx.organizationId, { kinds: ["transport_depose"], ...passNotice(e, p) });
  });
}

/** Alerte d'un justificatif déposé : même titre et même lien à l'envoi et quand il est retiré. */
const passNotice = (
  e: { firstName: string; lastName: string; establishmentId: string },
  p: { coverStart: string },
) => ({
  title: `Justificatif de transport déposé par ${e.firstName} ${e.lastName}`.trim(),
  href: `/rh/transports?e=${e.establishmentId}&mois=${p.coverStart.slice(0, 7)}`,
});

/** « Je n'ai plus d'abonnement » : plus de demande pour ce mois et les suivants, jusqu'au prochain dépôt. */
export async function declareNoPass(ctx: AccessContext, month: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new TransportError(m));
  if (!MONTH.test(month)) throw new TransportError("Mois invalide.");
  const e = await me(ctx, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        month,
        reason: "manquant",
        sentBy: null,
        answer: "sans_abonnement",
        answeredAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [R.employeeId, R.month],
        set: { answer: "sans_abonnement", answeredAt: new Date() },
      });
    // « Plus aucun justificatif ne vous sera demandé » : les autres demandes restées ouvertes s'arrêtent aussi (C02-121).
    await tx
      .update(R)
      .set({ answer: "sans_abonnement", answeredAt: new Date() })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.employeeId, e.id), isNull(R.answer)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.no_pass",
      entityType: "employee",
      entityId: e.id,
      after: { month },
    });
  });
}
