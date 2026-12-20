/**
 * Flux entre sociétés liées (v0.161) : saisis, ou repris d'une facture d'achat ou d'une opération bancaire dont le tiers
 * est une autre société du groupe (repérage automatique, accepté ou ignoré d'un clic). Annulés avec motif, jamais effacés.
 *
 * Droits : lecture « finance.view », écriture « bank.manage » ; données de groupe, donc réservées aux membres qui voient tous
 * les établissements (une vue limitée à un établissement ne montre pas les flux entre sociétés). Filtrage organization_id partout,
 * audit pour toute écriture. Règles de calcul : src/lib/group/intercompany.ts.
 */
import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import type { Period } from "@/lib/finance";
import {
  ELIMINATION_NOTE,
  eliminations,
  internalBalances,
  isFlowKind,
  matchCompany,
  totalOf,
  type CompanyRef,
  type FlowKind,
} from "@/lib/group/intercompany";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class IntercompanyError extends DomainError {}
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const amount = (label: string) =>
  z
    .string()
    .transform((v) => v.replace(/[\s€]/g, "").replace(",", "."))
    .refine((v) => /^\d{1,13}(\.\d{1,2})?$/.test(v) && Number(v) > 0, `${label} invalide`);

/** Groupe entier : permission + accès à tous les établissements. */
function assertGroup(ctx: AccessContext, perm: Permission) {
  assertPermission(ctx, perm);
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("establishment");
}

async function companies(ctx: AccessContext, dbx: DB): Promise<CompanyRef[]> {
  return dbx
    .select({
      id: schema.companies.id,
      legalName: schema.companies.legalName,
      siren: schema.companies.siren,
      vatNumber: schema.companies.vatNumber,
    })
    .from(schema.companies)
    .where(eq(schema.companies.organizationId, ctx.organizationId));
}

export const flowSchema = z
  .object({
    payerCompanyId: z.string().uuid("Société qui paie obligatoire"),
    payeeCompanyId: z.string().uuid("Société bénéficiaire obligatoire"),
    kind: z.string().refine(isFlowKind, "Nature du flux obligatoire"),
    label: z.string().trim().min(2, "Libellé obligatoire").max(200),
    flowDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide")
      .refine(isCalendarDay, "Date invalide"),
    amountHt: amount("Montant"),
    vatAmount: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v.replace(/[\s€]/g, "").replace(",", ".") : null))
      .refine((v) => v === null || /^\d{1,13}(\.\d{1,2})?$/.test(v), "TVA invalide"),
    agreementRef: z
      .string()
      .trim()
      .max(200)
      .optional()
      .nullable()
      .transform((v) => v || null),
  })
  .refine((v) => v.payerCompanyId !== v.payeeCompanyId, {
    message: "Les deux sociétés doivent être différentes",
    path: ["payeeCompanyId"],
  });

async function checkPair(ctx: AccessContext, a: string, b: string, dbx: DB) {
  const found = await dbx
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .where(and(eq(schema.companies.organizationId, ctx.organizationId), inArray(schema.companies.id, [a, b])));
  if (found.length !== 2)
    throw new IntercompanyError("Sociétés introuvables dans cette organisation.", { code: "introuvable" });
}

export async function addFlow(ctx: AccessContext, input: z.input<typeof flowSchema>, dbx: DB = defaultDb) {
  assertGroup(ctx, "bank.manage");
  const d = flowSchema.parse(input);
  await checkPair(ctx, d.payerCompanyId, d.payeeCompanyId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.intercompanyFlows)
      .values({ ...d, organizationId: ctx.organizationId, source: "saisie", createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "intercompany.create",
      entityType: "intercompany_flow",
      entityId: row!.id,
      after: d,
    });
    return row!;
  });
}

export async function cancelFlow(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertGroup(ctx, "bank.manage");
  const why = reason.trim();
  if (why.length < 2) throw new IntercompanyError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new IntercompanyError("Flux introuvable.", { code: "introuvable" });
  const f = schema.intercompanyFlows;
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(f)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancellationReason: why.slice(0, 300) })
      .where(and(eq(f.id, id), eq(f.organizationId, ctx.organizationId), isNull(f.cancelledAt)))
      .returning();
    if (!row) throw new IntercompanyError("Flux introuvable ou déjà annulé.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "intercompany.cancel",
      entityType: "intercompany_flow",
      entityId: id,
      after: { reason: why },
    });
  });
}

/** Flux de la période, totaux par nature, montants à éliminer et encours (prêts, comptes courants) à la fin de la période. */
export async function intercompanyOverview(ctx: AccessContext, period: Period, dbx: DB = defaultDb) {
  assertGroup(ctx, "finance.view");
  const f = schema.intercompanyFlows;
  const [cos, all] = await Promise.all([
    companies(ctx, dbx),
    dbx
      .select()
      .from(f)
      .where(and(eq(f.organizationId, ctx.organizationId), isNull(f.cancelledAt), lte(f.flowDate, period.to)))
      .orderBy(desc(f.flowDate), desc(f.createdAt)),
  ]);
  const name = new Map(cos.map((c) => [c.id, c.legalName]));
  const inPeriod = all.filter((x) => x.flowDate >= period.from);
  const holdings = await dbx
    .select()
    .from(schema.companyHoldings)
    .where(eq(schema.companyHoldings.organizationId, ctx.organizationId));
  return {
    companies: cos,
    flows: inPeriod.map((x) => ({
      ...x,
      payerName: name.get(x.payerCompanyId) ?? "?",
      payeeName: name.get(x.payeeCompanyId) ?? "?",
    })),
    total: inPeriod.length ? totalOf(inPeriod) : null,
    eliminations: eliminations(inPeriod),
    balances: internalBalances(all, period.to).map((b) => ({
      ...b,
      creditorName: name.get(b.creditorId) ?? "?",
      debtorName: name.get(b.debtorId) ?? "?",
    })),
    /** Paires de sociétés reliées par une participation, pour rappeler les conventions à documenter. */
    linkedPairs: holdings.length,
    note: ELIMINATION_NOTE,
  };
}

export type IntercompanySuggestion = {
  source: "facture" | "banque";
  id: string;
  date: string;
  label: string;
  amountHt: string;
  vatAmount: string | null;
  payerCompanyId: string;
  payeeCompanyId: string;
  payerName: string;
  payeeName: string;
  suggestedKind: FlowKind;
};

/** Nature proposée d'après le libellé (mots repères), « autre » sinon : la personne choisit avant d'accepter. */
function guessKind(label: string): FlowKind {
  const l = label.toLowerCase();
  if (/loyer|bail/.test(l)) return "loyer";
  if (/management|direction|honoraires|prestation/.test(l)) return "management_fees";
  if (/dividende/.test(l)) return "dividendes";
  if (/compte courant|c\/c|cca/.test(l)) return "apport_compte_courant";
  if (/pr[eê]t|emprunt/.test(l)) return "pret";
  if (/refactur|personnel|salaire/.test(l)) return "refacturation";
  return "autre";
}

/**
 * Repérage automatique (12 derniers mois) : factures d'achat dont le fournisseur est une société du groupe (SIREN, TVA ou nom),
 * opérations bancaires dont le libellé nomme une société du groupe. Déjà acceptées ou ignorées : exclues.
 */
export async function intercompanySuggestions(
  ctx: AccessContext,
  today: string,
  dbx: DB = defaultDb,
): Promise<IntercompanySuggestion[]> {
  assertGroup(ctx, "finance.view");
  const cos = await companies(ctx, dbx);
  if (cos.length < 2) return [];
  const name = new Map(cos.map((c) => [c.id, c.legalName]));
  const since = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const pi = schema.purchaseInvoices,
    su = schema.suppliers,
    est = schema.establishments,
    f = schema.intercompanyFlows,
    bt = schema.bankTransactions;
  const [invoices, txs] = await Promise.all([
    dbx
      .select({
        id: pi.id,
        date: pi.invoiceDate,
        number: pi.invoiceNumber,
        ht: pi.totalHt,
        vat: pi.totalVat,
        companyId: est.companyId,
        supplier: su.name,
        siret: su.siret,
        vatNumber: su.vatNumber,
      })
      .from(pi)
      .innerJoin(su, eq(su.id, pi.supplierId))
      .innerJoin(est, eq(est.id, pi.establishmentId))
      .where(
        and(
          eq(pi.organizationId, ctx.organizationId),
          isNull(pi.cancelledAt),
          eq(pi.kind, "invoice"),
          gte(pi.invoiceDate, since),
          sql`NOT EXISTS (SELECT 1 FROM ${f} WHERE ${f.purchaseInvoiceId} = ${pi.id})`,
        ),
      )
      .orderBy(desc(pi.invoiceDate))
      .limit(500),
    dbx
      .select({ id: bt.id, date: bt.bookingDate, label: bt.label, amount: bt.amount, companyId: est.companyId })
      .from(bt)
      .innerJoin(est, eq(est.id, bt.establishmentId))
      .where(
        and(
          eq(bt.organizationId, ctx.organizationId),
          gte(bt.bookingDate, since),
          isNull(bt.purchaseInvoiceId),
          sql`NOT EXISTS (SELECT 1 FROM ${f} WHERE ${f.bankTransactionId} = ${bt.id})`,
        ),
      )
      .orderBy(desc(bt.bookingDate))
      .limit(2000),
  ]);
  const out: IntercompanySuggestion[] = [];
  for (const i of invoices) {
    const c = matchCompany({ name: i.supplier, siret: i.siret, vatNumber: i.vatNumber }, cos, i.companyId);
    if (!c) continue;
    out.push({
      source: "facture",
      id: i.id,
      date: i.date,
      label: `Facture ${i.number} de ${i.supplier}`,
      amountHt: i.ht,
      vatAmount: i.vat,
      payerCompanyId: i.companyId,
      payeeCompanyId: c.id,
      payerName: name.get(i.companyId)!,
      payeeName: c.legalName,
      suggestedKind: guessKind(i.supplier + " " + i.number),
    });
  }
  for (const t of txs) {
    const c = matchCompany({ name: t.label }, cos, t.companyId);
    if (!c) continue;
    const out_ = t.amount.startsWith("-");
    const [payer, payee] = out_ ? [t.companyId, c.id] : [c.id, t.companyId];
    out.push({
      source: "banque",
      id: t.id,
      date: t.date,
      label: t.label,
      amountHt: t.amount.replace(/^-/, ""),
      vatAmount: null,
      payerCompanyId: payer,
      payeeCompanyId: payee,
      payerName: name.get(payer)!,
      payeeName: name.get(payee)!,
      suggestedKind: guessKind(t.label),
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Accepte (nature choisie) ou ignore une suggestion. Ignorer laisse une ligne annulée « pas une opération interne » :
 * la pièce n'est plus proposée, et la décision reste tracée.
 */
export async function resolveSuggestion(
  ctx: AccessContext,
  input: { source: "facture" | "banque"; id: string; kind?: string; ignore?: boolean },
  today: string,
  dbx: DB = defaultDb,
) {
  assertGroup(ctx, "bank.manage");
  const s = (await intercompanySuggestions(ctx, today, dbx)).find(
    (x) => x.source === input.source && x.id === input.id,
  );
  if (!s) throw new IntercompanyError("Cette pièce n'est plus à classer.");
  const kind = input.ignore ? s.suggestedKind : input.kind;
  if (!isFlowKind(kind)) throw new IntercompanyError("Choisissez la nature du flux.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.intercompanyFlows)
      .values({
        organizationId: ctx.organizationId,
        payerCompanyId: s.payerCompanyId,
        payeeCompanyId: s.payeeCompanyId,
        kind,
        label: s.label.slice(0, 200),
        flowDate: s.date,
        amountHt: s.amountHt,
        vatAmount: s.vatAmount,
        source: s.source,
        purchaseInvoiceId: s.source === "facture" ? s.id : null,
        bankTransactionId: s.source === "banque" ? s.id : null,
        createdBy: ctx.userId,
        ...(input.ignore
          ? {
              cancelledAt: new Date(),
              cancelledBy: ctx.userId,
              cancellationReason: "Pas une opération interne (ignoré)",
            }
          : {}),
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: input.ignore ? "intercompany.ignore" : "intercompany.accept",
      entityType: "intercompany_flow",
      entityId: row!.id,
      after: { source: s.source, ref: s.id, kind, amountHt: s.amountHt },
    });
    return row!;
  });
}
