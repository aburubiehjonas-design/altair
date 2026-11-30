/**
 * File d'actions préparées par ALTAIR Intelligence (v0.100, §16 niveau 2 : préparation avec validation humaine).
 * Première action : e-mail de négociation à un fournisseur, préparé depuis une recommandation (hausse de prix ou offre
 * moins chère). Le texte vient d'un modèle et des chiffres d'ALTAIR (aucun service d'IA) ; une personne avec
 * « purchases.manage » le relit, le corrige et le valide. La validation met l'e-mail dans la file Gmail de
 * l'organisation (ou le marque traité hors ALTAIR) ; rien n'est envoyé sans elle. Chaque étape est tracée à l'audit.
 */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, toDecimal } from "@/lib/finance";
import { discardActionSchema, negotiationEmail, validateActionSchema, type AiActionStatus, type NegotiationReason } from "@/lib/intelligence/actions";
import { organizationPriceRises } from "./price-rises";
import { offerComparison } from "./supplier-offers";
import { lastPrices } from "./stock";
import { listEstablishments } from "./structure";
import { enqueueMail } from "./mail";
import { writeAudit } from "./audit";

export class AiActionError extends Error {}

const A = schema.aiActions;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Prix unitaire : sans zéros inutiles, au moins 2 décimales, virgule française. */
const price = (v: D | string) => { const d = toDecimal(v).toDecimalPlaces(4); return (d.decimalPlaces() < 2 ? d.toFixed(2) : d.toString()).replace(".", ","); };
const qty = (d: D) => d.toDecimalPlaces(1).toString().replace(".", ",");

export const prepareSchema = z.object({ itemId: z.string().uuid("Produit inconnu"), reason: z.enum(["hausse", "offre"]) });

/** Prépare (ou retrouve, s'il attend déjà) l'e-mail de négociation d'un produit. Renvoie l'identifiant de l'action. */
export async function prepareNegotiation(ctx: AccessContext, input: z.input<typeof prepareSchema>, today: string, dbx: DB = defaultDb): Promise<{ id: string; created: boolean }> {
  assertPermission(ctx, "ai.use");
  assertPermission(ctx, "purchases.manage");
  const v = prepareSchema.parse(input);
  const reason: NegotiationReason = v.reason;
  const sourceKey = `achats.${reason}.${v.itemId}`;
  const [existing] = await dbx.select({ id: A.id }).from(A).where(and(eq(A.organizationId, ctx.organizationId), eq(A.sourceKey, sourceKey), eq(A.status, "pending")));
  if (existing) return { id: existing.id, created: false };

  const [item] = await dbx.select().from(schema.purchaseItems).where(and(eq(schema.purchaseItems.id, v.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) throw new AiActionError("Produit introuvable.");
  const ests = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const last = (await lastPrices(ctx, ests, today, [item.id], dbx, { excludeTransfers: true })).get(item.id);
  if (!last || !last.supplierId || last.source === "catalogue") throw new AiActionError("Aucun achat facturé ou reçu pour ce produit : fournisseur inconnu.");
  const [supplier] = await dbx.select().from(schema.suppliers).where(and(eq(schema.suppliers.id, last.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (!supplier) throw new AiActionError("Fournisseur introuvable.");
  const [org] = await dbx.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
  const [me] = await dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, ctx.userId));

  const base = { supplierName: supplier.name, contactName: supplier.contactName, itemName: item.name, unit: item.unit, currentPrice: price(last.price), currentDate: last.date, restaurant: org?.name ?? "", signature: me?.name ?? "" };
  let mail: { subject: string; text: string };
  let figures: Record<string, string | null>;
  if (reason === "hausse") {
    const r = (await organizationPriceRises(ctx, today, { itemIds: [item.id] }, dbx)).byItem.get(item.id);
    if (!r || !r.alert || !r.measure.pct || !r.measure.reference || !r.measure.current) throw new AiActionError("Aucune hausse au-delà du seuil réglé pour ce produit.");
    const m = r.measure;
    mail = negotiationEmail({ ...base, reason, previousPrice: price(m.reference!.price), previousDate: m.reference!.date, currentPrice: price(m.current!.price), currentDate: m.current!.date,
      risePct: m.pct!.toString().replace(".", ","), yearlyQuantity: r.quantity12m.gt(0) ? `${qty(r.quantity12m)} ${item.unit}` : null });
    figures = { prix_avant: m.reference!.price, prix_actuel: m.current!.price, hausse_pct: m.pct!.toString(), impact_annuel: r.impact.value };
  } else {
    const c = await offerComparison(ctx, item.id, dbx);
    if (!c || !c.best || !c.saving.value || !toDecimal(c.saving.value).gt(0)) throw new AiActionError("Aucune offre moins chère que le dernier prix payé pour ce produit.");
    mail = negotiationEmail({ ...base, reason, bestOffer: price(c.best), baseLabel: c.base.label, yearlyQuantity: c.quantity12m.gt(0) ? `${qty(c.quantity12m)} ${item.unit}` : null });
    figures = { prix_actuel: last.price, meilleure_offre: c.best.toString(), base: c.base.label, economie_12_mois: c.saving.value };
  }
  const payload = { to: supplier.email ?? "", supplierId: supplier.id, supplierName: supplier.name, itemId: item.id, reason, subject: mail.subject, text: mail.text, figures };
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(A).values({
      organizationId: ctx.organizationId, kind: "negotiation_email", sourceKey, payload, createdBy: ctx.userId,
      title: `${reason === "hausse" ? "Négocier la hausse" : "Demander un alignement"} : ${item.name} (${supplier.name})`,
      sourceHref: reason === "hausse" ? `/achats/prix/${item.id}` : "/achats/comparatif",
    }).onConflictDoNothing().returning({ id: A.id });
    if (!row) {
      const [again] = await tx.select({ id: A.id }).from(A).where(and(eq(A.organizationId, ctx.organizationId), eq(A.sourceKey, sourceKey), eq(A.status, "pending")));
      return { id: again!.id, created: false };
    }
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "ai.action_prepare", entityType: "ai_action", entityId: row.id, after: { kind: "negotiation_email", sourceKey, supplierId: supplier.id } });
    return { id: row.id, created: true };
  });
}

export type AiActionRow = typeof schema.aiActions.$inferSelect;
export interface NegotiationPayload { to: string; supplierId: string; supplierName: string; itemId: string; reason: NegotiationReason; subject: string; text: string; figures: Record<string, string | null> }

export async function listAiActions(ctx: AccessContext, opts: { status?: AiActionStatus | "all" } = {}, dbx: DB = defaultDb): Promise<AiActionRow[]> {
  assertPermission(ctx, "ai.use");
  assertPermission(ctx, "purchases.view");
  const where = opts.status && opts.status !== "all" ? and(eq(A.organizationId, ctx.organizationId), eq(A.status, opts.status)) : eq(A.organizationId, ctx.organizationId);
  return dbx.select().from(A).where(where).orderBy(desc(A.createdAt)).limit(100);
}

export async function getAiAction(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<AiActionRow> {
  assertPermission(ctx, "ai.use");
  assertPermission(ctx, "purchases.view");
  if (!isUuid(id)) throw new AiActionError("Action introuvable.");
  const [row] = await dbx.select().from(A).where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!row) throw new AiActionError("Action introuvable.");
  return row;
}

async function pending(ctx: AccessContext, id: string, dbx: DB) {
  assertPermission(ctx, "ai.use");
  assertPermission(ctx, "purchases.manage");
  const row = await getAiAction(ctx, id, dbx);
  if (row.status !== "pending") throw new AiActionError("Cette action a déjà été traitée.");
  return row;
}

/** Valide l'e-mail (texte éventuellement corrigé) et le met dans la file Gmail de l'organisation. */
export async function validateNegotiation(ctx: AccessContext, id: string, input: z.input<typeof validateActionSchema>, dbx: DB = defaultDb) {
  const row = await pending(ctx, id, dbx);
  const v = validateActionSchema.parse(input);
  await dbx.transaction(async (tx) => {
    const queued = await enqueueMail(tx, ctx.organizationId, { kind: "negociation_fournisseur", to: v.to, subject: v.subject, text: v.text });
    if (!queued) throw new AiActionError("Aucune boîte Gmail connectée : connectez-la dans Connect, ou envoyez l'e-mail vous-même puis marquez l'action « traitée hors ALTAIR ».");
    const done = await tx.update(A).set({ status: "sent", decidedBy: ctx.userId, decidedAt: new Date(), payload: { ...row.payload, to: v.to, subject: v.subject, text: v.text } })
      .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId), eq(A.status, "pending"))).returning({ id: A.id });
    if (!done.length) throw new AiActionError("Cette action a déjà été traitée.");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "ai.action_validate", entityType: "ai_action", entityId: id, after: { to: v.to, subject: v.subject, edited: v.text !== row.payload.text } });
  });
}

/** L'e-mail a été envoyé hors ALTAIR (messagerie personnelle, téléphone…). */
export async function markActionDone(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  await pending(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(A).set({ status: "done_manual", decidedBy: ctx.userId, decidedAt: new Date() }).where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId), eq(A.status, "pending")));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "ai.action_done_manual", entityType: "ai_action", entityId: id });
  });
}

export async function discardAiAction(ctx: AccessContext, id: string, input: z.input<typeof discardActionSchema>, dbx: DB = defaultDb) {
  await pending(ctx, id, dbx);
  const v = discardActionSchema.parse(input);
  await dbx.transaction(async (tx) => {
    await tx.update(A).set({ status: "discarded", decidedBy: ctx.userId, decidedAt: new Date(), discardReason: v.reason }).where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId), eq(A.status, "pending")));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "ai.action_discard", entityType: "ai_action", entityId: id, after: { reason: v.reason } });
  });
}
