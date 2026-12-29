/**
 * Travail fait dans ALTAIR sur les pièces Pennylane (C07-280) : une déconnexion efface les pièces, et avec elles le poste choisi
 * de chaque catégorie, les étalements, les « ne pas payer », les quasi-jumelles tranchées et les factures de réparation
 * rattachées. Pennylane ne connaît rien de tout cela : relier la même société ne pouvait pas le rendre.
 *
 * La déconnexion en laisse donc la liste au journal d'audit (comme les biens du registre, C07-213), et la première lecture qui
 * suit la même société la remet, une seule fois. Une autre société n'en reçoit rien. Ce qui a été refait entre-temps gagne.
 */
import { and, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { hasPgCode } from "@/lib/errors";
import { writeAudit } from "@/lib/services/core/audit";
import type { Connection, KindSync, PennylaneConfig } from "@/lib/services/finance/pennylane-commun";
import { deconnexions } from "@/lib/services/finance/pennylane-societe";

const [R, X, I, M, S] = [
  schema.pennylaneRecords,
  schema.pennylaneMatchDecisions,
  schema.maintenanceInvoices,
  schema.pennylaneCategoryMappings,
  schema.pennylaneCategorySpreads,
];

type Poste = Pick<typeof M.$inferSelect, "categoryKey" | "label" | "target" | "updatedBy">;
type Etalement = Pick<typeof S.$inferSelect, "categoryKey" | "label" | "months" | "updatedBy">;
interface Paiement {
  externalId: string;
  decision: string | null;
  reason: string | null;
  by: string | null;
  at: string | null;
}
interface Jumelle {
  externalId: string;
  purchaseInvoiceId: string;
  decision: string;
  coveredInvoiceIds: string[] | null;
  decidedBy: string;
}
type Reparation = Omit<
  typeof I.$inferSelect,
  | "id"
  | "organizationId"
  | "establishmentId"
  | "source"
  | "pennylaneRecordId"
  | "document"
  | "documentMime"
  | "documentName"
  | "extracted"
  | "createdAt"
  | "cancelledAt"
> & { externalId: string; cancelledAt: string | null };

/** Ce que la déconnexion garde au journal ; les listes vides ne sont pas écrites. */
export interface TravailPennylane {
  postes?: Poste[];
  etalements?: Etalement[];
  paiements?: Paiement[];
  jumelles?: Jumelle[];
  reparations?: Reparation[];
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

/** À lire avant d'effacer les pièces : décisions et rattachements de ce restaurant, par identifiant chez Pennylane. */
export async function travailSurPieces(
  tx: Pick<DB, "select">,
  organizationId: string,
  establishmentId: string,
): Promise<TravailPennylane> {
  const ici = and(eq(R.organizationId, organizationId), eq(R.establishmentId, establishmentId));
  const paiements = await tx
    .select({
      externalId: R.externalId,
      decision: R.payDecision,
      reason: R.payDecisionReason,
      by: R.payDecisionBy,
      at: R.payDecisionAt,
    })
    .from(R)
    .where(and(ici, eq(R.kind, "supplier_invoice"), isNotNull(R.payDecision)));
  const jumelles = await tx
    .select({
      externalId: R.externalId,
      purchaseInvoiceId: X.purchaseInvoiceId,
      decision: X.decision,
      coveredInvoiceIds: X.coveredInvoiceIds,
      decidedBy: X.decidedBy,
    })
    .from(X)
    .innerJoin(R, eq(R.id, X.pennylaneRecordId))
    .where(ici);
  const reparations = await tx
    .select({
      externalId: R.externalId,
      equipmentId: I.equipmentId,
      issueId: I.issueId,
      quoteId: I.quoteId,
      kind: I.kind,
      repairer: I.repairer,
      invoiceNumber: I.invoiceNumber,
      invoiceDate: I.invoiceDate,
      amountHt: I.amountHt,
      amountTtc: I.amountTtc,
      auto: I.auto,
      matchReason: I.matchReason,
      linkedBy: I.linkedBy,
      cancelledAt: I.cancelledAt,
      cancelledBy: I.cancelledBy,
      cancelReason: I.cancelReason,
    })
    .from(I)
    .innerJoin(R, eq(R.id, I.pennylaneRecordId))
    .where(ici)
    .orderBy(I.createdAt);
  return {
    ...(paiements.length ? { paiements: paiements.map((p) => ({ ...p, at: iso(p.at) })) } : {}),
    ...(jumelles.length ? { jumelles } : {}),
    ...(reparations.length ? { reparations: reparations.map((r) => ({ ...r, cancelledAt: iso(r.cancelledAt) })) } : {}),
  };
}

/** Déconnexions de la même société pas encore rendues, la plus récente d'abord. */
async function aRendre(tx: Pick<DB, "select">, organizationId: string, establishmentId: string, companyId: string) {
  const A = schema.auditLog;
  const [rendu] = await tx
    .select({ at: A.createdAt })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.action, "pennylane.work_restored"),
        eq(A.entityId, establishmentId),
        sql`${A.after}->>'companyId' = ${companyId}`,
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  return tx
    .select({ at: A.createdAt, after: A.after })
    .from(A)
    .where(
      and(
        deconnexions(organizationId, establishmentId),
        sql`${A.after}->>'companyId' = ${companyId}`,
        sql`${A.after}->'travail' is not null`,
        ...(rendu ? [gt(A.createdAt, rendu.at)] : []),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(20);
}

/** Une ligne dont la fiche a disparu entre-temps (panne, achat, personne) est laissée de côté, sans bloquer les autres. */
async function siPossible(
  tx: Pick<DB, "transaction">,
  ecrire: (t: Pick<DB, "insert" | "update">) => Promise<unknown[]>,
) {
  try {
    return (await tx.transaction((t) => ecrire(t))).length;
  } catch (e) {
    if (!hasPgCode(e, ["23503"])) throw e;
    return 0;
  }
}

/** Pièces relues, par identifiant chez Pennylane. */
async function pieces(tx: Pick<DB, "select">, organizationId: string, establishmentId: string, ids: string[]) {
  const vues = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 1000)
    for (const r of await tx
      .select({ id: R.id, externalId: R.externalId })
      .from(R)
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.establishmentId, establishmentId),
          eq(R.kind, "supplier_invoice"),
          inArray(R.externalId, ids.slice(i, i + 1000)),
        ),
      ))
      vues.set(r.externalId, r.id);
  return vues;
}

/**
 * Après une lecture réussie des factures fournisseurs (`lue`) : remet ce que la dernière déconnexion de cette société avait effacé.
 * Doit passer avant le rattachement automatique des réparations, qui reprendrait une facture détachée à la main.
 */
export async function rendreTravail(
  c: Connection,
  lue: KindSync | undefined,
  userId: string | null,
  dbx: DB,
): Promise<number> {
  const { organizationId, establishmentId } = c;
  const companyId = (c.publicConfig as Partial<PennylaneConfig> | null)?.companyId;
  if (!companyId || !establishmentId || !lue || lue.error) return 0;
  if (!(await aRendre(dbx, organizationId, establishmentId, companyId)).length) return 0;
  return dbx.transaction(async (tx) => {
    const traces = await aRendre(tx, organizationId, establishmentId, companyId);
    const travaux = traces.map((t) => (t.after as { travail?: TravailPennylane }).travail ?? {});
    const liste = <K extends keyof TravailPennylane>(k: K) =>
      travaux.flatMap((t) => (t[k] ?? []) as NonNullable<TravailPennylane[K]>[number][]);
    const [paiements, jumelles, reparations] = [liste("paiements"), liste("jumelles"), liste("reparations")];
    const vues = await pieces(tx, organizationId, establishmentId, [
      ...new Set([...paiements, ...jumelles, ...reparations].map((x) => x.externalId)),
    ]);
    const rendus = { postes: 0, etalements: 0, paiements: 0, jumelles: 0, reparations: 0 };
    const org = { organizationId };
    for (const p of liste("postes"))
      rendus.postes += await siPossible(tx, (t) =>
        t
          .insert(M)
          .values({ ...org, ...p })
          .onConflictDoNothing()
          .returning({ id: M.id }),
      );
    for (const e of liste("etalements"))
      rendus.etalements += await siPossible(tx, (t) =>
        t
          .insert(S)
          .values({ ...org, ...e })
          .onConflictDoNothing()
          .returning({ id: S.id }),
      );
    for (const p of paiements) {
      const id = vues.get(p.externalId);
      if (!id) continue;
      rendus.paiements += await siPossible(tx, (t) =>
        t
          .update(R)
          .set({
            payDecision: p.decision,
            payDecisionReason: p.reason,
            payDecisionBy: p.by,
            payDecisionAt: p.at ? new Date(p.at) : null,
          })
          .where(and(eq(R.id, id), sql`${R.payDecision} is null`))
          .returning({ id: R.id }),
      );
    }
    for (const j of jumelles) {
      const id = vues.get(j.externalId);
      const [achat] = id
        ? await tx
            .select({ id: schema.purchaseInvoices.id })
            .from(schema.purchaseInvoices)
            .where(
              and(
                eq(schema.purchaseInvoices.id, j.purchaseInvoiceId),
                eq(schema.purchaseInvoices.organizationId, organizationId),
              ),
            )
        : [];
      if (!id || !achat) continue;
      const { externalId: _e, ...v } = j;
      rendus.jumelles += await siPossible(tx, (t) =>
        t
          .insert(X)
          .values({ ...org, establishmentId, pennylaneRecordId: id, ...v })
          .onConflictDoNothing()
          .returning({ id: X.id }),
      );
    }
    rendus.reparations = await rendreReparations(tx, { organizationId, establishmentId }, reparations, vues);
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "pennylane.work_restored",
      entityType: "establishment",
      entityId: establishmentId,
      after: { establishmentId, companyId, ...rendus },
    });
    return Object.values(rendus).reduce((a, b) => a + b, 0);
  });
}

/** Factures de réparation : rattachées ou détachées, comme avant ; une panne qui a reçu sa facture depuis garde la nouvelle. */
async function rendreReparations(
  tx: Pick<DB, "select" | "transaction">,
  ou: { organizationId: string; establishmentId: string },
  lignes: Reparation[],
  vues: Map<string, string>,
) {
  const E = schema.equipment;
  let n = 0;
  for (const { externalId, cancelledAt, ...l } of lignes) {
    const id = vues.get(externalId);
    if (!id) continue;
    const [materiel] = await tx
      .select({ id: E.id })
      .from(E)
      .where(
        and(
          eq(E.id, l.equipmentId),
          eq(E.organizationId, ou.organizationId),
          eq(E.establishmentId, ou.establishmentId),
        ),
      );
    if (!materiel) continue;
    if (!cancelledAt && l.issueId) {
      const [prise] = await tx
        .select({ id: I.id })
        .from(I)
        .where(
          and(
            eq(I.organizationId, ou.organizationId),
            eq(I.issueId, l.issueId),
            sql`${I.cancelledAt} is null`,
            sql`${I.source} <> 'pennylane'`,
            l.invoiceNumber ? eq(I.invoiceNumber, l.invoiceNumber) : sql`true`,
          ),
        )
        .limit(1);
      if (prise) continue;
    }
    n += await siPossible(tx, (t) =>
      t
        .insert(I)
        .values({
          ...ou,
          ...l,
          source: "pennylane",
          pennylaneRecordId: id,
          cancelledAt: cancelledAt ? new Date(cancelledAt) : null,
        })
        .onConflictDoNothing()
        .returning({ id: I.id }),
    );
  }
  return n;
}
