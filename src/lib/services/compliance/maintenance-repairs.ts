/**
 * Cycle complet d'une panne (v0.158) : devis du réparateur (PDF lu automatiquement ou montant saisi) validé ou refusé par
 * la direction, facture rattachée automatiquement (Pennylane : même réparateur et montant proche du devis validé),
 * déposée en PDF ou saisie, et tableau des coûts de réparation et d'entretien par mois, par équipement et par réparateur.
 * Montants en Decimal ; rien n'est jamais renvoyé vers Pennylane (comptabilité officielle).
 */
import { sql, eq, desc, and, isNull, isNotNull, inArray, ne } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, hasPermission, assertPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { scoreCandidates, issueStage } from "@/lib/maintenance/rules";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { MaintenanceError } from "@/lib/services/compliance/maintenance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { Q, I, V, parisDay, isUuid, P, costAwaited } from "@/lib/services/compliance/maintenance-repairs-commun";
import { pennylaneCandidates, usedRecordIds } from "@/lib/services/compliance/maintenance-factures";

/* ──────────────── Lecture ──────────────── */

const quoteCols = {
  id: Q.id,
  repairer: Q.repairer,
  quoteRef: Q.quoteRef,
  receivedOn: Q.receivedOn,
  amountHt: Q.amountHt,
  amountTtc: Q.amountTtc,
  note: Q.note,
  status: Q.status,
  decidedAt: Q.decidedAt,
  decisionNote: Q.decisionNote,
  extracted: Q.extracted,
  documentName: Q.documentName,
  hasDocument: sql<boolean>`${Q.document} IS NOT NULL`,
  createdAt: Q.createdAt,
};
const invoiceCols = {
  id: I.id,
  issueId: I.issueId,
  equipmentId: I.equipmentId,
  source: I.source,
  kind: I.kind,
  repairer: I.repairer,
  invoiceNumber: I.invoiceNumber,
  invoiceDate: I.invoiceDate,
  amountHt: I.amountHt,
  amountTtc: I.amountTtc,
  auto: I.auto,
  matchReason: I.matchReason,
  extracted: I.extracted,
  documentName: I.documentName,
  hasDocument: sql<boolean>`${I.document} IS NOT NULL`,
  cancelledAt: I.cancelledAt,
  cancelReason: I.cancelReason,
  createdAt: I.createdAt,
};

/** Devis, factures et coûts : direction, responsables et lecture administrative, jamais un simple signalement d'équipe. */
export const seesRepairCosts = (ctx: AccessContext) =>
  hasPermission(ctx, "maintenance.manage") ||
  hasPermission(ctx, "maintenance.approve") ||
  hasPermission(ctx, "compliance.view");

/** Les factures de cet établissement arrivent-elles de Pennylane ? Sans cela, rien ne se rattache tout seul (C06-287). */
export async function invoicesArrive(organizationId: string, establishmentId: string, dbx: DB = defaultDb) {
  const C = schema.integrationConnections;
  const [linked] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(
      and(
        eq(C.organizationId, organizationId),
        eq(C.establishmentId, establishmentId),
        eq(C.provider, "pennylane"),
        isNotNull(C.secretEnc),
        ne(C.status, "disabled"),
      ),
    )
    .limit(1);
  return !!linked;
}

/** Devis, factures, propositions de factures Pennylane et étape d'une panne. */
export async function issueRepairs(ctx: AccessContext, issueId: string, dbx: DB = defaultDb) {
  const issue = await getIssue(ctx, issueId, dbx);
  const [quotes, invoices] = await Promise.all([
    dbx
      .select({ ...quoteCols, decidedBy: schema.users.displayName })
      .from(Q)
      .leftJoin(schema.users, eq(schema.users.id, Q.decidedBy))
      .where(eq(Q.issueId, issue.id))
      .orderBy(desc(Q.createdAt)),
    dbx.select(invoiceCols).from(I).where(eq(I.issueId, issue.id)).orderBy(desc(I.createdAt)),
  ]);
  const active = invoices.filter((i) => !i.cancelledAt);
  const validated = quotes.find((q) => q.status === "valide") ?? null;
  // Propositions : factures Pennylane du réparateur (devis validé ou à valider, visite notée, devis écarté, sinon dépanneur de l'équipement).
  let suggestions: {
    id: string;
    thirdParty: string | null;
    number: string | null;
    date: string | null;
    amountHt: string | null;
    amountTtc: string | null;
    amountOk: boolean;
    reason: string;
  }[] = [];
  if (!active.length && hasPermission(ctx, "maintenance.manage")) {
    const [eqp] = await dbx
      .select({ partner: schema.equipment.servicePartner })
      .from(schema.equipment)
      .where(eq(schema.equipment.id, issue.equipmentId));
    const kept = validated ?? quotes.find((q) => q.status === "a_valider") ?? null;
    // Sans devis qui tienne, la société de la visite notée sur cette panne est la meilleure piste (C06-132).
    const [visit] = kept
      ? []
      : await dbx
          .select({ provider: V.provider })
          .from(V)
          .where(
            and(
              eq(V.organizationId, ctx.organizationId),
              eq(V.issueId, issue.id),
              isNull(V.cancelledAt),
              isNotNull(V.provider),
            ),
          )
          .orderBy(desc(V.performedOn), desc(V.createdAt))
          .limit(1);
    // Un devis refusé ou retiré ne passe plus avant la société qui est venue réparer (C06-272).
    const ref = kept ?? (visit ? null : (quotes[0] ?? null));
    const repairer = ref?.repairer ?? visit?.provider ?? eqp?.partner ?? null;
    if (repairer) {
      const pool = await pennylaneCandidates(
        dbx,
        ctx.organizationId,
        issue.establishmentId,
        await usedRecordIds(dbx, ctx.organizationId, true),
      );
      const from = ref?.receivedOn ?? parisDay(issue.reportedAt);
      suggestions = scoreCandidates(
        { repairer, amountHt: ref?.amountHt ?? null, amountTtc: ref?.amountTtc ?? null, from },
        pool,
      )
        .slice(0, 5)
        .map((s) => ({
          id: s.candidate.id,
          thirdParty: s.candidate.thirdParty,
          number: s.candidate.number,
          date: s.candidate.date,
          amountHt: s.candidate.amountHt,
          amountTtc: s.candidate.amountTtc,
          amountOk: s.amountOk,
          reason: s.reason,
        }));
    }
  }
  const costs = seesRepairCosts(ctx);
  const { waitingInvoice, ...stage } = issueStage({ status: issue.status, quotes, invoices: active.length });
  // Réparée avec une visite chiffrée depuis l'accord : le coût est connu, rien n'est plus attendu (C06-253).
  const paid =
    waitingInvoice &&
    !(
      await dbx
        .select({ id: Q.id })
        .from(Q)
        .where(and(eq(Q.issueId, issue.id), eq(Q.status, "valide"), costAwaited))
    ).length;
  return {
    issue,
    costs,
    /** La facture peut arriver toute seule de Pennylane. */
    invoicesArrive: costs && (await invoicesArrive(ctx.organizationId, issue.establishmentId, dbx)),
    quotes: costs ? quotes : [],
    invoices: costs ? invoices : [],
    validated: costs ? validated : null,
    suggestions,
    ...stage,
    waitingInvoice: waitingInvoice && !paid,
    closed: stage.closed || paid,
    /** Clôturée par le coût noté avec la visite, sans facture. */
    pricedVisit: paid,
  };
}

/** Factures d'un équipement (pannes et entretiens), les plus récentes d'abord. */
export async function equipmentInvoices(ctx: AccessContext, equipmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(equipmentId)) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select({ establishmentId: schema.equipment.establishmentId })
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, equipmentId), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return dbx
    .select(invoiceCols)
    .from(I)
    .where(and(eq(I.equipmentId, equipmentId), eq(I.organizationId, ctx.organizationId)))
    .orderBy(desc(I.invoiceDate), desc(I.createdAt))
    .limit(500);
}

/** Devis à valider, hors pannes déjà réparées, où il n'y a plus rien à décider (page Maintenance et Alertes de la direction). */
export async function pendingQuotes(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  return dbx
    .select({
      id: Q.id,
      issueId: Q.issueId,
      establishmentId: Q.establishmentId,
      repairer: Q.repairer,
      amountHt: Q.amountHt,
      amountTtc: Q.amountTtc,
      receivedOn: Q.receivedOn,
      equipmentName: schema.equipment.name,
      title: P.title,
    })
    .from(Q)
    .innerJoin(P, eq(P.id, Q.issueId))
    .innerJoin(schema.equipment, eq(schema.equipment.id, P.equipmentId))
    .where(
      and(
        eq(Q.organizationId, ctx.organizationId),
        inArray(Q.establishmentId, scope),
        eq(Q.status, "a_valider"),
        ne(P.status, "resolu"),
        // Équipement retiré : même règle que les rappels de l'accueil.
        isNull(schema.equipment.archivedAt),
      ),
    )
    .orderBy(Q.receivedOn)
    .limit(200);
}

/** Fichier d'un devis ou d'une facture, servi seulement aux personnes qui ont accès à l'établissement. */
export async function readRepairFile(ctx: AccessContext, what: "devis" | "facture", id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!seesRepairCosts(ctx)) throw new PermissionDeniedError("maintenance.manage");
  if (!isUuid(id)) throw new MaintenanceError("Document introuvable.", { code: "introuvable" });
  const T = what === "devis" ? Q : I;
  const [r] = await dbx
    .select({ establishmentId: T.establishmentId, document: T.document, mime: T.documentMime, name: T.documentName })
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!r || !r.document || !r.mime) throw new MaintenanceError("Document introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.document, mime: r.mime, name: r.name };
}
