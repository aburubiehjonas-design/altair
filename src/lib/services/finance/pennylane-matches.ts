/**
 * Quasi-jumelles Pennylane / achats ALTAIR (NEW-002) : liste des factures Pennylane « à confirmer » et décision gardée par
 * pièce (« même pièce » : non comptée, la facture d'achat ALTAIR fait foi ; « pièce distincte » : comptée). Rien n'est écrit
 * dans Pennylane. Lecture : « finance.view » ; décision : « budget.manage » (comme les catégories), journalisée.
 */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, addDays } from "@/lib/finance";
import { categoryKey, isUncategorized, pennylaneChargeLines, suggestTarget } from "@/lib/pennylane/categories";
import { COGS_CATEGORIES } from "@/lib/finance";
import { pennylaneChargeInputs } from "@/lib/services/steering/reporting-entrees";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";

/**
 * La pièce Pennylane entre-t-elle dans le coût des marchandises ? Ses catégories passent par les correspondances de
 * l'organisation (comme le calcul). Sans catégorie, ou avec une catégorie non rangée : prudence, on la traite comme
 * des marchandises (contrôle sur l'intervalle d'inventaires).
 */
async function pieceIsGoods(ctx: AccessContext, recordId: string, dbx: DB): Promise<boolean> {
  const [r] = await dbx
    .select({ categories: schema.pennylaneRecords.categories })
    .from(schema.pennylaneRecords)
    .where(eq(schema.pennylaneRecords.id, recordId));
  const links = r?.categories ?? [];
  if (!links.length) return true;
  const M = schema.pennylaneCategoryMappings;
  const maps = await dbx
    .select({ key: M.categoryKey, target: M.target })
    .from(M)
    .where(eq(M.organizationId, ctx.organizationId));
  const mapping = new Map(maps.map((m) => [m.key, m.target]));
  return links.some((l) => {
    if (isUncategorized(l.label)) return true;
    const key = categoryKey(l.label);
    const target = mapping.has(key) ? mapping.get(key) : suggestTarget(l.label);
    return !target || (COGS_CATEGORIES as readonly string[]).includes(target);
  });
}

export class PennylaneMatchError extends DomainError {}

export interface ToConfirmItem {
  recordId: string;
  establishmentId: string;
  date: string;
  number: string | null;
  supplier: string | null;
  amountHt: string;
  altair: { invoiceId: string; number: string | null; supplier: string | null; date: string; totalHt: string | null };
  /** Relevé mensuel (NEW-006) : livraisons ALTAIR qu'il semble récapituler, leur total et l'écart avec la pièce (pièce − total). */
  statement: {
    deliveries: { invoiceId: string; number: string | null; date: string; totalHt: string | null }[];
    totalHt: string;
    gapHt: string;
  } | null;
  /** Une décision « même pièce » existait mais une livraison couverte a disparu : elle ne s'applique plus. */
  staleDecision: boolean;
}
export interface DecidedItem {
  recordId: string;
  date: string | null;
  number: string | null;
  supplier: string | null;
  decision: "same" | "distinct";
  altairNumber: string | null;
  decidedAt: Date;
  decidedBy: string | null;
  /** Nombre de livraisons couvertes quand la décision porte sur un relevé (sinon 1). */
  coveredCount: number;
  /** Décision caduque (livraison couverte disparue) : la pièce est de nouveau « à confirmer ». */
  stale: boolean;
}

/** Factures Pennylane des 12 derniers mois à trancher, et les 30 dernières décisions (pour les annuler). */
export async function pennylaneMatchReview(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<{ toConfirm: ToConfirmItem[]; decided: DecidedItem[]; decidedCount: number }> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return { toConfirm: [], decided: [], decidedCount: 0 };
  const from = addDays(today, -365);
  const inp = await pennylaneChargeInputs(ctx, establishmentIds, { from, to: today }, dbx);
  const r = pennylaneChargeLines({
    invoices: inp.invoices,
    mapping: inp.mapping,
    altairPurchases: inp.altairDocs,
    spreads: inp.spreads,
    decisions: inp.decisions,
  });
  const applied = new Set(r.skipped.filter((x) => x.reason === "altair_purchases").map((x) => x.recordId));
  const docs = new Map(inp.altairDocs.map((d) => [d.invoiceId, d]));
  const seen = new Set<string>();
  const toConfirm: ToConfirmItem[] = [];
  for (const x of r.skipped) {
    if (x.reason !== "to_confirm" || seen.has(x.recordId) || !x.matchedInvoiceId) continue;
    seen.add(x.recordId);
    const inv = inp.invoices.find((i) => i.id === x.recordId);
    const d = docs.get(x.matchedInvoiceId);
    if (!inv || !d) continue;
    const covered = (x.statementOf ?? []).map((id) => docs.get(id)).filter((v): v is NonNullable<typeof v> => !!v);
    const total = covered.reduce((acc, c) => acc.plus(new D(c.totalHt ?? "0")), new D(0));
    toConfirm.push({
      recordId: x.recordId,
      establishmentId: x.establishmentId,
      date: x.date,
      number: inv.number,
      supplier: inv.thirdParty,
      amountHt: x.amountHt,
      altair: { invoiceId: d.invoiceId, number: d.number, supplier: d.supplier, date: d.date, totalHt: d.totalHt },
      statement:
        covered.length > 1
          ? {
              deliveries: covered.map((c) => ({
                invoiceId: c.invoiceId,
                number: c.number,
                date: c.date,
                totalHt: c.totalHt,
              })),
              totalHt: total.toFixed(2),
              gapHt: new D(x.amountHt).minus(total).toFixed(2),
            }
          : null,
      staleDecision: !!x.staleDecision,
    });
  }
  toConfirm.sort((a, b) => b.date.localeCompare(a.date));
  const X = schema.pennylaneMatchDecisions,
    R = schema.pennylaneRecords,
    P = schema.purchaseInvoices;
  const decided = await dbx
    .select({
      recordId: X.pennylaneRecordId,
      date: R.date,
      number: R.number,
      supplier: R.thirdParty,
      decision: X.decision,
      coveredInvoiceIds: X.coveredInvoiceIds,
      altairNumber: P.invoiceNumber,
      decidedAt: X.decidedAt,
      decidedBy: schema.users.displayName,
      total: sql<number>`count(*) over()`.mapWith(Number),
    })
    .from(X)
    .innerJoin(R, eq(R.id, X.pennylaneRecordId))
    .innerJoin(P, eq(P.id, X.purchaseInvoiceId))
    .leftJoin(schema.users, eq(schema.users.id, X.decidedBy))
    .where(and(eq(X.organizationId, ctx.organizationId), inArray(X.establishmentId, establishmentIds)))
    .orderBy(desc(X.decidedAt))
    .limit(30);
  return {
    toConfirm,
    decidedCount: decided[0]?.total ?? 0,
    decided: decided.map(({ coveredInvoiceIds, total: _total, ...d }) => ({
      ...d,
      decision: d.decision === "same" ? ("same" as const) : ("distinct" as const),
      coveredCount: Array.isArray(coveredInvoiceIds) && coveredInvoiceIds.length ? coveredInvoiceIds.length : 1,
      // Caduque : « même pièce » qui ne s'applique plus au calcul (livraison disparue), lu seulement dans la fenêtre chargée.
      stale: d.decision === "same" && !!d.date && d.date >= from && !applied.has(d.recordId),
    })),
  };
}

/**
 * Tranche une quasi-jumelle : « same » (même pièce) ou « distinct » (pièce distincte). Remplace une décision précédente.
 * Relevé mensuel (NEW-006) : « same » enregistre toutes les livraisons couvertes (coveredInvoiceIds), chacune vérifiée.
 */
export async function decidePennylaneMatch(
  ctx: AccessContext,
  input: {
    recordId: string;
    purchaseInvoiceId: string;
    decision: string;
    coveredInvoiceIds?: readonly string[] | null;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  if (input.decision !== "same" && input.decision !== "distinct") throw new PennylaneMatchError("Décision invalide.");
  // Identifiants ramenés en minuscules : ils sont comparés tels quels au calcul (jamais une décision enregistrée mais inopérante).
  input = {
    ...input,
    recordId: input.recordId.trim().toLowerCase(),
    purchaseInvoiceId: input.purchaseInvoiceId.trim().toLowerCase(),
  };
  if (!isUuid(input.recordId)) throw new PennylaneMatchError("Facture Pennylane introuvable.", { code: "introuvable" });
  if (!isUuid(input.purchaseInvoiceId))
    throw new PennylaneMatchError("Facture d'achat ALTAIR introuvable.", { code: "introuvable" });
  const covered =
    input.decision === "same" && input.coveredInvoiceIds?.length
      ? [...new Set(input.coveredInvoiceIds.map((id) => id.trim().toLowerCase()))]
      : null;
  if (
    covered &&
    (covered.length > 200 || !covered.every((id) => isUuid(id)) || !covered.includes(input.purchaseInvoiceId))
  )
    throw new PennylaneMatchError("Livraisons couvertes invalides.");
  const R = schema.pennylaneRecords,
    P = schema.purchaseInvoices,
    X = schema.pennylaneMatchDecisions;
  const [rec] = await dbx
    .select({ id: R.id, establishmentId: R.establishmentId, kind: R.kind, number: R.number, date: R.date })
    .from(R)
    .where(and(eq(R.id, input.recordId), eq(R.organizationId, ctx.organizationId)));
  if (!rec || rec.kind !== "supplier_invoice" || !rec.establishmentId)
    throw new PennylaneMatchError("Facture Pennylane introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, rec.establishmentId, dbx);
  // Pièce de marchandises : elle entre dans le coût entre deux inventaires, comme une facture ALTAIR (même garde).
  if (rec.date)
    await assertStockPeriodOpen(
      dbx,
      ctx.organizationId,
      rec.establishmentId,
      rec.date,
      (m) => new PennylaneMatchError(m),
      { cogs: await pieceIsGoods(ctx, rec.id, dbx) },
    );
  const [inv] = await dbx
    .select({ id: P.id, establishmentId: P.establishmentId, number: P.invoiceNumber })
    .from(P)
    .where(and(eq(P.id, input.purchaseInvoiceId), eq(P.organizationId, ctx.organizationId), isNull(P.cancelledAt)));
  if (!inv || inv.establishmentId !== rec.establishmentId)
    throw new PennylaneMatchError("Facture d'achat ALTAIR introuvable dans le même établissement.", {
      code: "introuvable",
    });
  if (covered) {
    const found = await dbx
      .select({ id: P.id })
      .from(P)
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          eq(P.establishmentId, rec.establishmentId),
          inArray(P.id, covered),
          isNull(P.cancelledAt),
        ),
      );
    if (found.length !== covered.length)
      throw new PennylaneMatchError("Une livraison couverte est introuvable dans le même établissement.", {
        code: "introuvable",
      });
  }
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(X)
      .where(and(eq(X.organizationId, ctx.organizationId), eq(X.pennylaneRecordId, rec.id)));
    await tx
      .insert(X)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: rec.establishmentId!,
        pennylaneRecordId: rec.id,
        purchaseInvoiceId: inv.id,
        decision: input.decision,
        coveredInvoiceIds: covered,
        decidedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [X.organizationId, X.pennylaneRecordId],
        set: {
          purchaseInvoiceId: inv.id,
          decision: input.decision,
          coveredInvoiceIds: covered,
          decidedBy: ctx.userId,
          decidedAt: new Date(),
        },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.match.decide",
      entityType: "pennylane_match_decisions",
      entityId: rec.id,
      establishmentId: rec.establishmentId,
      before: before
        ? {
            decision: before.decision,
            purchaseInvoiceId: before.purchaseInvoiceId,
            coveredInvoiceIds: before.coveredInvoiceIds,
          }
        : null,
      after: {
        decision: input.decision,
        purchaseInvoiceId: inv.id,
        coveredInvoiceIds: covered,
        pennylaneNumber: rec.number,
        altairNumber: inv.number,
      },
    });
  });
}

/** Annule une décision : la facture Pennylane redevient « à confirmer » (ou jumelle exacte) au prochain calcul. */
export async function undoPennylaneMatch(ctx: AccessContext, recordId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "budget.manage");
  if (!isUuid(recordId)) throw new PennylaneMatchError("Aucune décision à annuler.");
  const X = schema.pennylaneMatchDecisions;
  const [d] = await dbx
    .select()
    .from(X)
    .where(and(eq(X.organizationId, ctx.organizationId), eq(X.pennylaneRecordId, recordId)));
  if (!d) throw new PennylaneMatchError("Aucune décision à annuler.");
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const [rec] = await dbx
    .select({ date: schema.pennylaneRecords.date })
    .from(schema.pennylaneRecords)
    .where(eq(schema.pennylaneRecords.id, d.pennylaneRecordId));
  if (rec?.date)
    await assertStockPeriodOpen(
      dbx,
      ctx.organizationId,
      d.establishmentId,
      rec.date,
      (m) => new PennylaneMatchError(m),
      { cogs: await pieceIsGoods(ctx, d.pennylaneRecordId, dbx) },
    );
  await dbx.transaction(async (tx) => {
    await tx.delete(X).where(eq(X.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.match.undo",
      entityType: "pennylane_match_decisions",
      entityId: recordId,
      establishmentId: d.establishmentId,
      before: { decision: d.decision, purchaseInvoiceId: d.purchaseInvoiceId, coveredInvoiceIds: d.coveredInvoiceIds },
      after: null,
    });
  });
}
