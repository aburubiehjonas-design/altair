/**
 * File d'actions préparées par ALTAIR Intelligence (v0.100, §16 niveau 2 : préparation avec validation humaine).
 * Première action : e-mail de négociation à un fournisseur, préparé depuis une recommandation (hausse de prix ou offre
 * moins chère). Le texte vient d'un modèle et des chiffres d'ALTAIR (aucun service d'IA) ; une personne avec
 * « purchases.manage » le relit, le corrige et le valide. La validation met l'e-mail dans la file Gmail de
 * l'organisation (ou le marque traité hors ALTAIR) ; rien n'est envoyé sans elle. Chaque étape est tracée à l'audit.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  PermissionDeniedError,
  assertPermission,
  hasPermission,
  type AccessContext,
  type Permission,
} from "@/lib/auth/permissions";
import { D, Money, toDecimal } from "@/lib/finance";
import { addDays } from "@/lib/finance/recurrence";
import {
  discardActionSchema,
  negotiationEmail,
  priceChangeSchema,
  proposedPriceTtc,
  validateActionSchema,
  type AiActionKind,
  type AiActionStatus,
  type NegotiationReason,
} from "@/lib/intelligence/actions";
import { priceToGroupMargin } from "@/lib/intelligence/rules";
import { RECO_DECIDE, dismissRecoSchema, recoDomain } from "@/lib/intelligence/follow-up";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { MENU_WINDOW_DAYS } from "@/lib/services/steering/recommendations";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock";
import { listEstablishments } from "@/lib/services/account/structure";
import { enqueueMail } from "@/lib/services/core/mail";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export class AiActionError extends DomainError {}

const A = schema.aiActions;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Prix unitaire : sans zéros inutiles, au moins 2 décimales, virgule française. */
const price = (v: D | string) => {
  const d = toDecimal(v).toDecimalPlaces(4);
  return (d.decimalPlaces() < 2 ? d.toFixed(2) : d.toString()).replace(".", ",");
};
const qty = (d: D) => d.toDecimalPlaces(1).toString().replace(".", ",");

export const prepareSchema = z.object({
  itemId: z.string().uuid("Produit inconnu"),
  reason: z.enum(["hausse", "offre"]),
});

/** Prépare (ou retrouve, s'il attend déjà) l'e-mail de négociation d'un produit. Renvoie l'identifiant de l'action. */
export async function prepareNegotiation(
  ctx: AccessContext,
  input: z.input<typeof prepareSchema>,
  today: string,
  dbx: DB = defaultDb,
): Promise<{ id: string; created: boolean }> {
  assertPermission(ctx, "ai.use");
  assertPermission(ctx, "purchases.manage");
  const v = prepareSchema.parse(input);
  const reason: NegotiationReason = v.reason;
  const sourceKey = `achats.${reason}.${v.itemId}`;
  const [existing] = await dbx
    .select({ id: A.id })
    .from(A)
    .where(and(eq(A.organizationId, ctx.organizationId), eq(A.sourceKey, sourceKey), eq(A.status, "pending")));
  if (existing) return { id: existing.id, created: false };

  const [item] = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, v.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) throw new AiActionError("Produit introuvable.", { code: "introuvable" });
  const ests = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const last = (await lastPricesUnchecked(ctx, ests, today, [item.id], dbx, { excludeTransfers: true })).get(item.id);
  if (!last || !last.supplierId || last.source === "catalogue")
    throw new AiActionError("Aucun achat facturé ou reçu pour ce produit : fournisseur inconnu.");
  const [supplier] = await dbx
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, last.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (!supplier) throw new AiActionError("Fournisseur introuvable.", { code: "introuvable" });
  const [org] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const [me] = await dbx
    .select({ name: schema.users.displayName })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.userId));

  const base = {
    supplierName: supplier.name,
    contactName: supplier.contactName,
    itemName: item.name,
    unit: item.unit,
    currentPrice: price(last.price),
    currentDate: last.date,
    restaurant: org?.name ?? "",
    signature: me?.name ?? "",
  };
  let mail: { subject: string; text: string };
  let figures: Record<string, string | null>;
  if (reason === "hausse") {
    const r = (await organizationPriceRises(ctx, today, { itemIds: [item.id] }, dbx)).byItem.get(item.id);
    if (!r || !r.alert || !r.measure.pct || !r.measure.reference || !r.measure.current)
      throw new AiActionError("Aucune hausse au-delà du seuil réglé pour ce produit.");
    const m = r.measure;
    mail = negotiationEmail({
      ...base,
      reason,
      previousPrice: price(m.reference!.price),
      previousDate: m.reference!.date,
      currentPrice: price(m.current!.price),
      currentDate: m.current!.date,
      risePct: m.pct!.toString().replace(".", ","),
      yearlyQuantity: r.quantity12m.gt(0) ? `${qty(r.quantity12m)} ${item.unit}` : null,
    });
    figures = {
      prix_avant: m.reference!.price,
      prix_actuel: m.current!.price,
      hausse_pct: m.pct!.toString(),
      impact_annuel: r.impact.value,
    };
  } else {
    const c = await offerComparison(ctx, item.id, dbx);
    if (!c || !c.best || !c.saving.value || !toDecimal(c.saving.value).gt(0))
      throw new AiActionError("Aucune offre moins chère que le dernier prix payé pour ce produit.");
    mail = negotiationEmail({
      ...base,
      reason,
      bestOffer: price(c.best),
      baseLabel: c.base.label,
      yearlyQuantity: c.quantity12m.gt(0) ? `${qty(c.quantity12m)} ${item.unit}` : null,
    });
    figures = {
      prix_actuel: last.price,
      meilleure_offre: c.best.toString(),
      base: c.base.label,
      economie_12_mois: c.saving.value,
    };
  }
  const payload = {
    to: supplier.email ?? "",
    supplierId: supplier.id,
    supplierName: supplier.name,
    itemId: item.id,
    reason,
    subject: mail.subject,
    text: mail.text,
    figures,
  };
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(A)
      .values({
        organizationId: ctx.organizationId,
        kind: "negotiation_email",
        sourceKey,
        payload,
        createdBy: ctx.userId,
        title: `${reason === "hausse" ? "Négocier la hausse" : "Demander un alignement"} : ${item.name} (${supplier.name})`,
        sourceHref: reason === "hausse" ? `/achats/prix/${item.id}` : "/achats/comparatif",
      })
      .onConflictDoNothing()
      .returning({ id: A.id });
    if (!row) {
      const [again] = await tx
        .select({ id: A.id })
        .from(A)
        .where(and(eq(A.organizationId, ctx.organizationId), eq(A.sourceKey, sourceKey), eq(A.status, "pending")));
      return { id: again!.id, created: false };
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.action_prepare",
      entityType: "ai_action",
      entityId: row.id,
      after: { kind: "negotiation_email", sourceKey, supplierId: supplier.id },
    });
    return { id: row.id, created: true };
  });
}

export type AiActionRow = typeof schema.aiActions.$inferSelect;
export interface NegotiationPayload {
  to: string;
  supplierId: string;
  supplierName: string;
  itemId: string;
  reason: NegotiationReason;
  subject: string;
  text: string;
  figures: Record<string, string | null>;
}

/** Droits de lecture et de décision par type d'action (les mêmes que les écrans concernés). */
const KIND_ACCESS: Record<AiActionKind, { view: Permission[]; decide: Permission[] }> = {
  negotiation_email: { view: ["purchases.view"], decide: ["purchases.manage"] },
  price_change: { view: ["recipes.view", "sales.view"], decide: ["recipes.manage", "sales.view"] },
};
const visibleKinds = (ctx: AccessContext) =>
  (Object.keys(KIND_ACCESS) as AiActionKind[]).filter((k) => KIND_ACCESS[k].view.every((p) => hasPermission(ctx, p)));
export const canDecideKind = (ctx: AccessContext, kind: string) =>
  kind in KIND_ACCESS && KIND_ACCESS[kind as AiActionKind].decide.every((p) => hasPermission(ctx, p));

export async function listAiActions(
  ctx: AccessContext,
  opts: { status?: AiActionStatus | "all" } = {},
  dbx: DB = defaultDb,
): Promise<AiActionRow[]> {
  assertPermission(ctx, "ai.use");
  const kinds = visibleKinds(ctx);
  if (!kinds.length) return [];
  const base = and(eq(A.organizationId, ctx.organizationId), inArray(A.kind, kinds));
  const where = opts.status && opts.status !== "all" ? and(base, eq(A.status, opts.status)) : base;
  return dbx.select().from(A).where(where).orderBy(desc(A.createdAt)).limit(100);
}

export async function getAiAction(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<AiActionRow> {
  assertPermission(ctx, "ai.use");
  if (!isUuid(id)) throw new AiActionError("Action introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select()
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!row) throw new AiActionError("Action introuvable.", { code: "introuvable" });
  if (!visibleKinds(ctx).includes(row.kind as AiActionKind))
    throw new PermissionDeniedError(KIND_ACCESS[row.kind as AiActionKind]?.view[0] ?? "ai.use");
  return row;
}

async function pending(ctx: AccessContext, id: string, dbx: DB, kind?: AiActionKind) {
  assertPermission(ctx, "ai.use");
  const row = await getAiAction(ctx, id, dbx);
  if (kind && row.kind !== kind) throw new AiActionError("Action introuvable.", { code: "introuvable" });
  for (const p of KIND_ACCESS[row.kind as AiActionKind].decide) assertPermission(ctx, p);
  if (row.status !== "pending") throw new AiActionError("Cette action a déjà été traitée.");
  return row;
}

/** Valide l'e-mail (texte éventuellement corrigé) et le met dans la file Gmail de l'organisation. */
export async function validateNegotiation(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof validateActionSchema>,
  dbx: DB = defaultDb,
) {
  const row = await pending(ctx, id, dbx, "negotiation_email");
  const v = validateActionSchema.parse(input);
  await dbx.transaction(async (tx) => {
    const queued = await enqueueMail(tx, ctx.organizationId, {
      kind: "negociation_fournisseur",
      to: v.to,
      subject: v.subject,
      text: v.text,
    });
    if (!queued)
      throw new AiActionError(
        "Aucune boîte Gmail connectée : connectez-la dans Connect, ou envoyez l'e-mail vous-même puis marquez l'action « traitée hors ALTAIR ».",
      );
    const done = await tx
      .update(A)
      .set({
        status: "sent",
        decidedBy: ctx.userId,
        decidedAt: new Date(),
        payload: { ...row.payload, to: v.to, subject: v.subject, text: v.text },
      })
      .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId), eq(A.status, "pending")))
      .returning({ id: A.id });
    if (!done.length) throw new AiActionError("Cette action a déjà été traitée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.action_validate",
      entityType: "ai_action",
      entityId: id,
      after: { to: v.to, subject: v.subject, edited: v.text !== row.payload.text },
    });
  });
}

/** L'e-mail a été envoyé hors ALTAIR (messagerie personnelle, téléphone…). */
export async function markActionDone(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  await pending(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(A)
      .set({ status: "done_manual", decidedBy: ctx.userId, decidedAt: new Date() })
      .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId), eq(A.status, "pending")));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.action_done_manual",
      entityType: "ai_action",
      entityId: id,
    });
  });
}

export async function discardAiAction(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof discardActionSchema>,
  dbx: DB = defaultDb,
) {
  await pending(ctx, id, dbx);
  const v = discardActionSchema.parse(input);
  await dbx.transaction(async (tx) => {
    await tx
      .update(A)
      .set({ status: "discarded", decidedBy: ctx.userId, decidedAt: new Date(), discardReason: v.reason })
      .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId), eq(A.status, "pending")));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.action_discard",
      entityType: "ai_action",
      entityId: id,
      after: { reason: v.reason },
    });
  });
}

/* ───────── Nouveau prix de vente d'un plat (v0.101) ───────── */

export interface PriceChangePayload {
  recipeId: string;
  recipeName: string;
  matchLabel: string;
  vatRate: string;
  currentPriceTtc: string | null;
  averagePriceHt: string;
  unitCost: string;
  groupMargin: string;
  targetPriceHt: string;
  proposedPriceTtc: string;
  quantity: string;
  periodFrom: string;
  periodTo: string;
}

/**
 * Prépare un nouveau prix pour un plat « cheval de labour » (très vendu, marge sous la moyenne de son groupe),
 * recalculé côté serveur sur les 90 derniers jours (aucun chiffre repris du navigateur).
 * Seulement quand la vente correspond à une portion de fiche (sinon le prix de la fiche n'est pas celui de la vente).
 */
export async function preparePriceChange(
  ctx: AccessContext,
  input: { matchKey: string },
  today: string,
  dbx: DB = defaultDb,
): Promise<{ id: string; created: boolean }> {
  assertPermission(ctx, "ai.use");
  for (const p of KIND_ACCESS.price_change.decide) assertPermission(ctx, p);
  assertPermission(ctx, "recipes.view");
  const matchKey = String(input.matchKey ?? "").slice(0, 300);
  if (!matchKey) throw new AiActionError("Plat inconnu.");
  const sourceKey = `carte.prix.${matchKey}`;
  const [existing] = await dbx
    .select({ id: A.id })
    .from(A)
    .where(and(eq(A.organizationId, ctx.organizationId), eq(A.sourceKey, sourceKey), eq(A.status, "pending")));
  if (existing) return { id: existing.id, created: false };

  const M = schema.salesProductRecipes;
  const [map] = await dbx
    .select()
    .from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), eq(M.matchKey, matchKey)));
  if (!map?.recipeId) throw new AiActionError("Ce produit vendu n'est relié à aucune fiche technique.");
  if (!toDecimal(map.portionsPerSale ?? "1").eq(1))
    throw new AiActionError(
      "Une vente correspond à plusieurs portions de la fiche : changez le prix directement sur la fiche.",
    );
  const [recipe] = await dbx
    .select()
    .from(schema.recipes)
    .where(and(eq(schema.recipes.id, map.recipeId), eq(schema.recipes.organizationId, ctx.organizationId)));
  if (!recipe || recipe.archivedAt)
    throw new AiActionError("Fiche technique introuvable ou archivée.", { code: "introuvable" });

  const ests = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const period = { from: addDays(today, -MENU_WINDOW_DAYS), to: addDays(today, -1) };
  const me = await menuEngineering(ctx, ests, period, dbx);
  const group = me.groups.find((g) => g.items.some((i) => i.key === matchKey));
  const item = group?.items.find((i) => i.key === matchKey);
  if (!group?.marginThreshold || !item || item.quadrant !== "plowhorse" || !item.unitCost)
    throw new AiActionError("Ce plat n'est plus signalé comme très vendu et peu rentable sur les 90 derniers jours.");
  const p = priceToGroupMargin({
    unitPriceHt: item.unitPrice,
    unitCost: item.unitCost,
    groupMargin: group.marginThreshold,
  });
  if (!p) throw new AiActionError("Le prix moyen actuel atteint déjà la marge moyenne du groupe.");
  const ttc = proposedPriceTtc(p.priceHt.amount, recipe.vatRate);
  const payload: PriceChangePayload = {
    recipeId: recipe.id,
    recipeName: recipe.name,
    matchLabel: map.matchLabel,
    vatRate: recipe.vatRate,
    currentPriceTtc: recipe.sellingPriceTtc === null ? null : Money.of(recipe.sellingPriceTtc).toFixed(),
    averagePriceHt: item.unitPrice.round().toFixed(),
    unitCost: item.unitCost.round().toFixed(),
    groupMargin: group.marginThreshold.round().toFixed(),
    targetPriceHt: p.priceHt.toFixed(),
    proposedPriceTtc: ttc.toFixed(),
    quantity: item.quantity.toDecimalPlaces(0).toFixed(0),
    periodFrom: period.from,
    periodTo: period.to,
  };
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(A)
      .values({
        organizationId: ctx.organizationId,
        kind: "price_change",
        sourceKey,
        payload: payload as unknown as Record<string, unknown>,
        createdBy: ctx.userId,
        title: `Nouveau prix : ${recipe.name} (${ttc.toFixed().replace(".", ",")} € TTC proposé)`,
        sourceHref: `/menus/${recipe.id}`,
      })
      .onConflictDoNothing()
      .returning({ id: A.id });
    if (!row) {
      const [again] = await tx
        .select({ id: A.id })
        .from(A)
        .where(and(eq(A.organizationId, ctx.organizationId), eq(A.sourceKey, sourceKey), eq(A.status, "pending")));
      return { id: again!.id, created: false };
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.action_prepare",
      entityType: "ai_action",
      entityId: row.id,
      after: { kind: "price_change", sourceKey, recipeId: recipe.id, proposedPriceTtc: payload.proposedPriceTtc },
    });
    return { id: row.id, created: true };
  });
}

/** Applique le prix (éventuellement corrigé) à la fiche technique. La caisse n'est jamais modifiée : à changer dans Cashpad. */
export async function applyPriceChange(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof priceChangeSchema>,
  dbx: DB = defaultDb,
) {
  const row = await pending(ctx, id, dbx, "price_change");
  const v = priceChangeSchema.parse(input);
  const p = row.payload as unknown as PriceChangePayload;
  const price = Money.of(v.priceTtc).toFixed();
  await dbx.transaction(async (tx) => {
    const R = schema.recipes;
    const [before] = await tx
      .select({ price: R.sellingPriceTtc })
      .from(R)
      .where(and(eq(R.id, p.recipeId), eq(R.organizationId, ctx.organizationId)));
    if (!before) throw new AiActionError("Fiche technique introuvable.", { code: "introuvable" });
    await tx
      .update(R)
      .set({ sellingPriceTtc: price, updatedAt: new Date() })
      .where(and(eq(R.id, p.recipeId), eq(R.organizationId, ctx.organizationId)));
    const done = await tx
      .update(A)
      .set({
        status: "applied",
        decidedBy: ctx.userId,
        decidedAt: new Date(),
        payload: { ...row.payload, appliedPriceTtc: price },
      })
      .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId), eq(A.status, "pending")))
      .returning({ id: A.id });
    if (!done.length) throw new AiActionError("Cette action a déjà été traitée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "recipe.price_update",
      entityType: "recipe",
      entityId: p.recipeId,
      before: { sellingPriceTtc: before.price },
      after: { sellingPriceTtc: price, aiActionId: id },
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.action_apply",
      entityType: "ai_action",
      entityId: id,
      after: { priceTtc: price, proposed: p.proposedPriceTtc },
    });
  });
}

/* ───────── Recommandations ignorées (v0.117) ───────── */

function assertRecoDecide(ctx: AccessContext, recoId: string) {
  assertPermission(ctx, "ai.use");
  const dom = recoDomain(recoId);
  if (!dom) throw new AiActionError("Recommandation inconnue.");
  for (const p of RECO_DECIDE[dom]) assertPermission(ctx, p);
}

/**
 * Ignore une recommandation pendant 7, 30 ou 90 jours, avec une raison. Ignorer de nouveau remplace la raison et la durée.
 * Rien d'autre n'est modifié ; la recommandation revient à l'échéance si les chiffres la justifient toujours.
 */
export async function dismissRecommendation(
  ctx: AccessContext,
  input: z.input<typeof dismissRecoSchema>,
  today: string,
  dbx: DB = defaultDb,
) {
  const v = dismissRecoSchema.parse(input);
  assertRecoDecide(ctx, v.recoId);
  const until = addDays(today, v.days);
  const R = schema.aiRecoDismissals;
  await dbx.transaction(async (tx) => {
    await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        recoId: v.recoId,
        title: v.title,
        reason: v.reason,
        until,
        dismissedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [R.organizationId, R.recoId],
        set: { title: v.title, reason: v.reason, until, dismissedBy: ctx.userId, createdAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.reco_dismiss",
      entityType: "ai_recommendation",
      entityId: null,
      after: { recoId: v.recoId, reason: v.reason, until },
    });
  });
  return { until };
}

/** Rétablit une recommandation ignorée (elle réapparaît au prochain calcul si elle est toujours justifiée). */
export async function restoreRecommendation(ctx: AccessContext, recoId: string, dbx: DB = defaultDb) {
  assertRecoDecide(ctx, recoId);
  const R = schema.aiRecoDismissals;
  await dbx.transaction(async (tx) => {
    const gone = await tx
      .delete(R)
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.recoId, recoId)))
      .returning({ reason: R.reason, until: R.until });
    if (!gone.length) throw new AiActionError("Cette recommandation n'est pas ignorée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.reco_restore",
      entityType: "ai_recommendation",
      entityId: null,
      before: gone[0],
      after: { recoId },
    });
  });
}
