/**
 * Quasi-jumelles Pennylane / achats ALTAIR (NEW-002) : liste des factures Pennylane « à confirmer » et décision gardée par
 * pièce (« même pièce » : non comptée, la facture d'achat ALTAIR fait foi ; « pièce distincte » : comptée). Rien n'est écrit
 * dans Pennylane. Lecture : « finance.view » ; décision : « budget.manage » (comme les catégories), journalisée.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { pennylaneChargeLines } from "@/lib/pennylane/categories";
import { pennylaneChargeInputs } from "./reporting";
import { requireEstablishment } from "./scope";
import { writeAudit } from "./audit";

export class PennylaneMatchError extends Error {}

export interface ToConfirmItem {
  recordId: string; establishmentId: string; date: string; number: string | null; supplier: string | null; amountHt: string;
  altair: { invoiceId: string; number: string | null; supplier: string | null; date: string; totalHt: string | null };
}
export interface DecidedItem {
  recordId: string; date: string | null; number: string | null; supplier: string | null; decision: "same" | "distinct";
  altairNumber: string | null; decidedAt: Date; decidedBy: string | null;
}

/** Factures Pennylane des 12 derniers mois à trancher, et les 30 dernières décisions (pour les annuler). */
export async function pennylaneMatchReview(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB = defaultDb): Promise<{ toConfirm: ToConfirmItem[]; decided: DecidedItem[] }> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return { toConfirm: [], decided: [] };
  const inp = await pennylaneChargeInputs(ctx, establishmentIds, { from: addDays(today, -365), to: today }, dbx);
  const r = pennylaneChargeLines({ invoices: inp.invoices, mapping: inp.mapping, altairPurchases: inp.altairDocs, spreads: inp.spreads, decisions: inp.decisions });
  const docs = new Map(inp.altairDocs.map((d) => [d.invoiceId, d]));
  const seen = new Set<string>();
  const toConfirm: ToConfirmItem[] = [];
  for (const x of r.skipped) {
    if (x.reason !== "to_confirm" || seen.has(x.recordId) || !x.matchedInvoiceId) continue;
    seen.add(x.recordId);
    const inv = inp.invoices.find((i) => i.id === x.recordId);
    const d = docs.get(x.matchedInvoiceId);
    if (!inv || !d) continue;
    toConfirm.push({ recordId: x.recordId, establishmentId: x.establishmentId, date: x.date, number: inv.number, supplier: inv.thirdParty, amountHt: x.amountHt,
      altair: { invoiceId: d.invoiceId, number: d.number, supplier: d.supplier, date: d.date, totalHt: d.totalHt } });
  }
  toConfirm.sort((a, b) => b.date.localeCompare(a.date));
  const X = schema.pennylaneMatchDecisions, R = schema.pennylaneRecords, P = schema.purchaseInvoices;
  const decided = await dbx.select({ recordId: X.pennylaneRecordId, date: R.date, number: R.number, supplier: R.thirdParty, decision: X.decision, altairNumber: P.invoiceNumber, decidedAt: X.decidedAt, decidedBy: schema.users.displayName })
    .from(X).innerJoin(R, eq(R.id, X.pennylaneRecordId)).innerJoin(P, eq(P.id, X.purchaseInvoiceId)).leftJoin(schema.users, eq(schema.users.id, X.decidedBy))
    .where(and(eq(X.organizationId, ctx.organizationId), inArray(X.establishmentId, establishmentIds))).orderBy(desc(X.decidedAt)).limit(30);
  return { toConfirm, decided: decided.map((d) => ({ ...d, decision: d.decision === "same" ? "same" as const : "distinct" as const })) };
}

/** Tranche une quasi-jumelle : « same » (même pièce) ou « distinct » (pièce distincte). Remplace une décision précédente. */
export async function decidePennylaneMatch(ctx: AccessContext, input: { recordId: string; purchaseInvoiceId: string; decision: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "budget.manage");
  if (input.decision !== "same" && input.decision !== "distinct") throw new PennylaneMatchError("Décision invalide.");
  const R = schema.pennylaneRecords, P = schema.purchaseInvoices, X = schema.pennylaneMatchDecisions;
  const [rec] = await dbx.select({ id: R.id, establishmentId: R.establishmentId, kind: R.kind, number: R.number }).from(R).where(and(eq(R.id, input.recordId), eq(R.organizationId, ctx.organizationId)));
  if (!rec || rec.kind !== "supplier_invoice" || !rec.establishmentId) throw new PennylaneMatchError("Facture Pennylane introuvable.");
  await requireEstablishment(ctx, rec.establishmentId, dbx);
  const [inv] = await dbx.select({ id: P.id, establishmentId: P.establishmentId, number: P.invoiceNumber }).from(P).where(and(eq(P.id, input.purchaseInvoiceId), eq(P.organizationId, ctx.organizationId)));
  if (!inv || inv.establishmentId !== rec.establishmentId) throw new PennylaneMatchError("Facture d'achat ALTAIR introuvable dans le même établissement.");
  await dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(X).where(and(eq(X.organizationId, ctx.organizationId), eq(X.pennylaneRecordId, rec.id)));
    await tx.insert(X).values({ organizationId: ctx.organizationId, establishmentId: rec.establishmentId!, pennylaneRecordId: rec.id, purchaseInvoiceId: inv.id, decision: input.decision, decidedBy: ctx.userId })
      .onConflictDoUpdate({ target: [X.organizationId, X.pennylaneRecordId], set: { purchaseInvoiceId: inv.id, decision: input.decision, decidedBy: ctx.userId, decidedAt: new Date() } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "pennylane.match.decide", entityType: "pennylane_match_decisions", entityId: rec.id,
      establishmentId: rec.establishmentId, before: before ? { decision: before.decision, purchaseInvoiceId: before.purchaseInvoiceId } : null,
      after: { decision: input.decision, purchaseInvoiceId: inv.id, pennylaneNumber: rec.number, altairNumber: inv.number } });
  });
}

/** Annule une décision : la facture Pennylane redevient « à confirmer » (ou jumelle exacte) au prochain calcul. */
export async function undoPennylaneMatch(ctx: AccessContext, recordId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "budget.manage");
  const X = schema.pennylaneMatchDecisions;
  const [d] = await dbx.select().from(X).where(and(eq(X.organizationId, ctx.organizationId), eq(X.pennylaneRecordId, recordId)));
  if (!d) throw new PennylaneMatchError("Aucune décision à annuler.");
  await requireEstablishment(ctx, d.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(X).where(eq(X.id, d.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "pennylane.match.undo", entityType: "pennylane_match_decisions", entityId: recordId,
      establishmentId: d.establishmentId, before: { decision: d.decision, purchaseInvoiceId: d.purchaseInvoiceId }, after: null });
  });
}
