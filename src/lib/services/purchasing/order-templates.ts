/**
 * Commandes récurrentes (V2 §6) : la liste habituelle d'un fournisseur (ex. « Crèmerie du lundi »), enregistrée une fois,
 * préparée en brouillon les jours choisis au prix du jour (offre, dernier prix, catalogue). Jamais envoyée toute seule :
 * le brouillon attend la relecture de la personne qui commande (rien ne part chez le fournisseur sans elle).
 */
import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { ordreNom } from "@/lib/db/contient";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, packsFor } from "@/lib/finance";
import { earliestDelivery, isoWeekdayOf, normalizeDays } from "@/lib/purchasing/order-day";
import { writeAudit } from "@/lib/services/core/audit";
import { tenirFournisseurUnchecked } from "@/lib/services/purchasing/produits-tenus";
import { requireEstablishment } from "@/lib/services/core/scope";
import { agreedDeliveryDate } from "@/lib/services/purchasing/orders-commun";
import { createOrder, holdItemsUnchecked, orderPacksUnchecked, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { supplierCatalogUnchecked, otherOrderableItems } from "@/lib/services/purchasing/orders-lecture";
import { packKey } from "@/lib/purchasing/cart-packs";
import { orderPack } from "@/lib/purchasing/pack-count";
import { loadAccessContext, moduleOuvert } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { onLeave } from "@/lib/services/core/notification-reglages";
import { membersWith } from "@/lib/services/core/notification-commun";
import { logged } from "@/lib/fallback";
import { DomainError } from "@/lib/errors";
import { parisHHMM } from "@/lib/team/clock";
import { templateNote } from "@/lib/purchasing/order-note";
import { archivedNote, isUnpriced, shownNames, unpricedNote } from "@/lib/purchasing/unpriced-note";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { addDays } from "@/lib/finance/recurrence";

export class OrderTemplateError extends DomainError {}

const todayParis = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
const qty = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, ""))
  .refine(pasTropGrand, tropGrand("Quantité"))
  .refine((v) => /^\d{1,9}(\.\d{1,4})?$/.test(v), "Quantité illisible (ex. 2,5).");

export const orderTemplateSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  supplierId: z.string().uuid("Fournisseur obligatoire"),
  name: z.string().trim().min(2, "Nom trop court").max(80),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).max(7).default([]),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid("Produit invalide"),
        amount: qty,
        /** Unité et colis affichés (`packKey`) : une page restée ouverte pendant leur changement est refusée. */
        pack: z.string().max(80).optional(),
      }),
    )
    .max(300, "300 produits au maximum"),
});
export type OrderTemplateInput = z.input<typeof orderTemplateSchema>;

async function loadTemplate(ctx: AccessContext, id: string, dbx: DB) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [t] = await dbx
    .select()
    .from(schema.orderTemplates)
    .where(and(eq(schema.orderTemplates.id, id), eq(schema.orderTemplates.organizationId, ctx.organizationId)));
  if (!t) return null;
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

/** Accès de la personne au nom de qui les brouillons sont préparés ; null si elle ne peut plus commander pour ce restaurant. */
async function canPrepare(
  t: Pick<typeof schema.orderTemplates.$inferSelect, "createdBy" | "organizationId" | "establishmentId">,
  dbx: DB,
): Promise<AccessContext | null> {
  const ctx = await loadAccessContext(t.createdBy, t.organizationId, dbx);
  if (!ctx || !hasPermission(ctx, "purchases.manage")) return null;
  return ctx.establishmentIds === null || ctx.establishmentIds.includes(t.establishmentId) ? ctx : null;
}

/** `already` : modèle modifié. Ses produits archivés depuis y restent (la préparation les saute) ; en ajouter un reste refusé. */
async function checkedLines(
  ctx: AccessContext,
  lines: { itemId: string; amount: string; pack?: string }[],
  already: string | null,
  dbx: DB,
) {
  const kept = lines.filter((l) => new D(l.amount).gt(0));
  if (!kept.length) throw new OrderTemplateError("Ajoutez au moins un produit avec une quantité.");
  if (new Set(kept.map((l) => l.itemId)).size !== kept.length)
    throw new OrderTemplateError("Un produit apparaît deux fois.");
  const found = await dbx
    .select({
      id: schema.purchaseItems.id,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      packSize: schema.purchaseItems.packSize,
      packLabel: schema.purchaseItems.packLabel,
    })
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        or(
          isNull(schema.purchaseItems.archivedAt),
          already
            ? inArray(
                schema.purchaseItems.id,
                dbx
                  .select({ id: schema.orderTemplateLines.itemId })
                  .from(schema.orderTemplateLines)
                  .where(eq(schema.orderTemplateLines.templateId, already)),
              )
            : undefined,
        ),
        inArray(
          schema.purchaseItems.id,
          kept.map((l) => l.itemId),
        ),
      ),
    );
  if (found.length !== kept.length) throw new OrderTemplateError("Un produit est inconnu ou archivé.");
  const seen = new Map(kept.map((l) => [l.itemId, l.pack]));
  const moved = found.find((i) => seen.get(i.id) && seen.get(i.id) !== packKey(i.unit, orderPack(i).size));
  if (moved)
    throw new OrderTemplateError(
      `Le colis de « ${moved.name} » a changé pendant votre saisie : rechargez la page, puis vérifiez sa quantité.`,
    );
  return kept;
}

/** Crée (id null) ou remplace une commande récurrente. */
export async function saveOrderTemplate(
  ctx: AccessContext,
  id: string | null,
  input: OrderTemplateInput,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const data = orderTemplateSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const [sup] = await dbx
    .select({ name: schema.suppliers.name, archivedAt: schema.suppliers.archivedAt })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, data.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (!sup) throw new OrderTemplateError("Fournisseur introuvable.", { code: "introuvable" });
  if (sup.archivedAt)
    throw new OrderTemplateError(
      `${sup.name} est archivé : choisissez un autre fournisseur, ou réactivez-le sur sa fiche.`,
    );
  const before = id ? await loadTemplate(ctx, id, dbx) : null;
  if (id && !before) throw new OrderTemplateError("Commande récurrente introuvable.", { code: "introuvable" });
  const lines = await checkedLines(ctx, data.lines, before?.id ?? null, dbx);
  const weekdays = normalizeDays(data.weekdays);
  // La personne qui l'avait créée ne commande plus ici : celle qui l'enregistre reprend la préparation à son nom.
  const orphan = !!before && !(await canPrepare(before, dbx));
  return dbx.transaction(async (tx) => {
    if (!(await tenirFournisseurUnchecked(tx, ctx.organizationId, data.supplierId)))
      throw new OrderTemplateError("Fournisseur introuvable.", { code: "introuvable" });
    let tid = id;
    if (before) {
      await tx
        .update(schema.orderTemplates)
        .set({
          establishmentId: data.establishmentId,
          supplierId: data.supplierId,
          name: data.name,
          weekdays,
          ...(orphan ? { createdBy: ctx.userId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.orderTemplates.id, before.id));
      await tx.delete(schema.orderTemplateLines).where(eq(schema.orderTemplateLines.templateId, before.id));
    } else {
      const [row] = await tx
        .insert(schema.orderTemplates)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          supplierId: data.supplierId,
          name: data.name,
          weekdays,
          createdBy: ctx.userId,
        })
        .returning({ id: schema.orderTemplates.id });
      tid = row!.id;
    }
    await tx.insert(schema.orderTemplateLines).values(
      lines.map((l, i) => ({
        organizationId: ctx.organizationId,
        templateId: tid!,
        position: i + 1,
        itemId: l.itemId,
        amount: new D(l.amount).toFixed(4),
      })),
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: before ? "order_template.update" : "order_template.create",
      entityType: "order_template",
      entityId: tid!,
      before: before ?? undefined,
      after: { name: data.name, weekdays, lines: lines.length },
    });
    return { id: tid! };
  });
}

/** Met en pause ou réactive (une commande récurrente n'est jamais effacée : les brouillons qu'elle a préparés y restent rattachés). */
export async function setOrderTemplateActive(ctx: AccessContext, id: string, active: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const t = await loadTemplate(ctx, id, dbx);
  if (!t) throw new OrderTemplateError("Commande récurrente introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.orderTemplates)
      .set({ active, updatedAt: new Date() })
      .where(eq(schema.orderTemplates.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: active ? "order_template.resume" : "order_template.pause",
      entityType: "order_template",
      entityId: id,
    });
  });
}

export async function listOrderTemplates(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  const T = schema.orderTemplates;
  const rows = await dbx
    .select({
      t: T,
      supplier: schema.suppliers.name,
      supplierArchived: sql<boolean>`${schema.suppliers.archivedAt} is not null`,
      lines: sql<number>`(select count(*)::int from ${schema.orderTemplateLines} l where l.template_id = ${T.id})`,
      archived: sql<number>`(select count(*)::int from ${schema.orderTemplateLines} l join ${schema.purchaseItems} pi on pi.id = l.item_id where l.template_id = ${T.id} and pi.archived_at is not null)`,
    })
    .from(T)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, T.supplierId))
    .where(and(eq(T.organizationId, ctx.organizationId), inArray(T.establishmentId, establishmentIds)))
    .orderBy(asc(ordreNom(T.name)));
  return rows.map((r) => ({
    ...r.t,
    supplierName: r.supplier,
    supplierArchived: r.supplierArchived,
    lineCount: r.lines,
    archivedCount: r.archived,
  }));
}

export async function getOrderTemplate(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const t = await loadTemplate(ctx, id, dbx);
  if (!t) return null;
  const lines = await dbx
    .select({
      itemId: schema.orderTemplateLines.itemId,
      amount: schema.orderTemplateLines.amount,
      name: schema.purchaseItems.name,
      archived: sql<boolean>`${schema.purchaseItems.archivedAt} is not null`,
    })
    .from(schema.orderTemplateLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.orderTemplateLines.itemId))
    .where(eq(schema.orderTemplateLines.templateId, id))
    .orderBy(asc(schema.orderTemplateLines.position));
  return { ...t, lines };
}

/** Produits proposables dans une commande récurrente (tous les produits actifs, avec conditionnement). */
export async function templateItemOptions(ctx: AccessContext, dbx: DB = defaultDb) {
  return (await otherOrderableItems(ctx, [], dbx)).map((r) => ({
    id: r.id,
    name: r.name,
    unit: r.unit,
    packSize: r.packSize,
    packLabel: r.packLabel,
    supplierId: r.defaultSupplierId,
  }));
}

/** Heure limite passée : la livraison suivante, sinon le bon ne pourrait plus partir à cette date. */
const nextDelivery = (
  sup: Pick<typeof schema.suppliers.$inferSelect, "deliveryDays" | "orderCutoff" | "leadTimeDays">,
  now: Date,
) => {
  const day = todayParis(now);
  return (
    earliestDelivery(day, parisHHMM(now), {
      deliveryDays: sup.deliveryDays,
      cutoff: sup.orderCutoff,
      leadTimeDays: sup.leadTimeDays,
    }) ?? day
  );
};

/** Plus longue fermeture qu'on puisse noter d'un coup dans HACCP. */
const CLOSURE_MAX_DAYS = 92;
/** Livrée aussi près de la réouverture, la commande sert à la préparer : le brouillon est fait comme d'habitude. */
const REOPENING_DAYS = 2;

/**
 * Restaurant noté fermé aujourd'hui, le jour de la livraison et les deux jours suivants (C16-272) : premier et dernier jour de cette
 * fermeture. Trois semaines de congés préparaient autant de brouillons à supprimer, chacun avec son alerte. Null : on commande.
 */
async function pausedByClosure(
  ctx: AccessContext,
  t: { establishmentId: string; supplierId: string },
  now: Date,
  dbx: DB,
): Promise<{ from: string; to: string } | null> {
  const S = schema.suppliers;
  const [sup] = await dbx
    .select()
    .from(S)
    .where(and(eq(S.id, t.supplierId), eq(S.organizationId, ctx.organizationId)));
  if (!sup) return null;
  const day = todayParis(now),
    delivery = nextDelivery(sup, now);
  const period = { from: addDays(day, -CLOSURE_MAX_DAYS), to: addDays(day, CLOSURE_MAX_DAYS) };
  const closed = new Set((await enteredClosuresUnchecked(ctx, [t.establishmentId], period, dbx)).map((c) => c.date));
  if (!closed.has(day)) return null;
  let from = day,
    to = day;
  while (closed.has(addDays(from, -1))) from = addDays(from, -1);
  while (closed.has(addDays(to, 1))) to = addDays(to, 1);
  return addDays(delivery, REOPENING_DAYS) <= to ? { from, to } : null;
}

/**
 * Prépare le brouillon d'une commande récurrente (bouton « Préparer maintenant » ou planificateur) : livraison = prochain jour
 * de livraison du fournisseur, prix du jour. Produits archivés depuis : ignorés. Retourne le brouillon existant s'il y en a déjà
 * un pour ce modèle et cette livraison. Le planificateur (`auto`) ne prépare rien si ce modèle est déjà commandé pour cette
 * livraison : deux jours cochés avant la même livraison, ou bouton utilisé la veille, faisaient commander deux fois (C03-183).
 */
export async function prepareFromTemplate(
  ctx: AccessContext,
  id: string,
  now = new Date(),
  dbx: DB = defaultDb,
  auto = false,
) {
  assertPermission(ctx, "purchases.manage");
  const t = await getOrderTemplate(ctx, id, dbx);
  if (!t) throw new OrderTemplateError("Commande récurrente introuvable.", { code: "introuvable" });
  const [sup] = await dbx
    .select()
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.id, t.supplierId),
        eq(schema.suppliers.organizationId, ctx.organizationId),
        isNull(schema.suppliers.archivedAt),
      ),
    );
  if (!sup) throw new OrderTemplateError("Fournisseur archivé : commande récurrente impossible.");
  const day = todayParis(now);
  const expectedDate = nextDelivery(sup, now);
  const O = schema.purchaseOrders;
  const existingDraft = async (x: Pick<DB, "select">) =>
    (
      await x
        .select({ id: O.id })
        .from(O)
        .where(
          and(
            eq(O.organizationId, ctx.organizationId),
            eq(O.templateId, t.id),
            inArray(O.status, auto ? ["draft", "sent", "confirmed", "received"] : ["draft"]),
            // Jour changé depuis (brouillon modifié, ou livraison repoussée par le fournisseur) : celle du modèle est déjà
            // commandée, la préparer encore ferait livrer deux fois. Repoussée d'une semaine, elle ne remplace pas la
            // commande de la semaine suivante (CMD-327).
            auto
              ? or(
                  sql`${agreedDeliveryDate} = ${expectedDate}`,
                  sql`exists (select 1 from audit_log l where l.organization_id = purchase_orders.organization_id
                    and l.entity_type = 'purchase_order' and l.entity_id = purchase_orders.id::text
                    and l.action = 'purchase_order.from_template' and l.after ->> 'expectedDate' = ${expectedDate})`,
                )
              : eq(O.expectedDate, expectedDate),
          ),
        )
        .limit(1)
    )[0];
  const existing = await existingDraft(dbx);
  if (existing) return { id: existing.id, created: false, skipped: 0, left: [], expectedDate };
  return dbx.transaction(async (tx) => {
    const x = tx;
    // Double tap, ou bouton pendant le passage du planificateur : le deuxième attend puis rouvre le même brouillon.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`order-template:${t.id}`}))`);
    const meanwhile = await existingDraft(tx);
    if (meanwhile) return { id: meanwhile.id, created: false, skipped: 0, left: [], expectedDate };
    // Produits tenus dans leur unité et prix lus avant la première ligne de journal (C12-097).
    const held = await holdItemsUnchecked(
      tx,
      ctx.organizationId,
      t.lines.map((l) => l.itemId),
    );
    const activeRows = held.filter((i) => !i.archivedAt);
    const active = new Set(activeRows.map((r) => r.id));
    const names = new Map(activeRows.map((r) => [r.id, r.name]));
    const kept = t.lines.filter((l) => active.has(l.itemId));
    const left = t.lines.filter((l) => !active.has(l.itemId)).map((l) => l.name);
    if (!kept.length) throw new OrderTemplateError("Aucun produit de cette commande récurrente n'est encore actif.");
    const known = new Map(
      [
        ...(
          await supplierCatalogUnchecked(ctx, { supplierId: t.supplierId, establishmentId: t.establishmentId }, x)
        ).map((c) => [c.itemId, c.price?.price ?? null] as const),
        ...(await otherOrderableItems(ctx, [], x, t.supplierId)).map((r) => [r.id, r.price] as const),
      ].reverse(),
    );
    const o = await createOrder(
      ctx,
      {
        establishmentId: t.establishmentId,
        supplierId: t.supplierId,
        expectedDate,
        comment: templateNote(t.name),
      },
      x,
    );
    await tx.update(O).set({ templateId: t.id }).where(eq(O.id, o.id));
    // La quantité du modèle est comptée dans le colis montré à l'écran du modèle (fiche ou nom) ; ce fournisseur peut avoir le
    // sien (C03-001) : même quantité en unités de stock, arrondie au colis supérieur.
    const supplierPacks = await orderPacksUnchecked(ctx, t.supplierId, activeRows, x);
    const itemOf = new Map(activeRows.map((r) => [r.id, r]));
    const amountFor = (l: { itemId: string; amount: string }) => {
      const shown = orderPack(itemOf.get(l.itemId)!).size,
        pack = supplierPacks.get(l.itemId) ?? null;
      if ((shown ? new D(shown) : new D(1)).eq(pack ?? 1)) return new D(l.amount);
      return packsFor(new D(l.amount).times(shown ?? 1), pack);
    };
    const unpriced = kept
      .filter((l) => isUnpriced(known.get(l.itemId) ?? "0"))
      .map((l) => names.get(l.itemId) ?? "produit");
    await saveOrderDraft(
      ctx,
      o.id,
      {
        expectedDate,
        comment: `${o.comment ?? ""}${archivedNote(left)}${unpricedNote(unpriced)}`,
        lines: kept.map((l) => ({
          itemId: l.itemId,
          amount: amountFor(l).toFixed(4),
          unitPriceHt: new D(known.get(l.itemId) ?? "0").toFixed(6),
        })),
      },
      x,
    );
    await tx.update(schema.orderTemplates).set({ lastPreparedOn: day }).where(eq(schema.orderTemplates.id, t.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.from_template",
      entityType: "purchase_order",
      entityId: o.id,
      after: { templateId: t.id, lines: kept.length, skipped: left.length, expectedDate },
    });
    return { id: o.id, created: true, skipped: left.length, left, expectedDate };
  });
}

/** Ce que la personne doit savoir avant de relire : produits absents du brouillon, livraison un jour de fermeture (C03-310). */
async function preparedWarnings(
  ctx: AccessContext,
  t: { establishmentId: string },
  r: { left: readonly string[]; expectedDate: string },
  dbx: DB,
): Promise<string> {
  const period = { from: r.expectedDate, to: r.expectedDate };
  const closed = await enteredClosuresUnchecked(ctx, [t.establishmentId], period, dbx, true);
  return [
    r.left.length ? `Attention, non repris car archivé : ${shownNames(r.left)}. ` : "",
    closed.length
      ? `Attention, le restaurant est noté fermé le jour de la livraison (${r.expectedDate.split("-").reverse().join("/")}) : changez la date. `
      : "",
  ].join("");
}

/**
 * Passe du planificateur : prépare les brouillons des commandes récurrentes actives dont c'est le jour, une fois par jour,
 * au nom de la personne qui a créé le modèle (si elle a encore le droit de commander), et la prévient dans la cloche.
 * Organisations de démonstration exclues. Aucun envoi au fournisseur.
 */
export async function runOrderTemplates(now = new Date(), dbx: DB = defaultDb): Promise<{ prepared: number }> {
  const day = todayParis(now);
  const T = schema.orderTemplates;
  const due = await dbx
    .select({
      id: T.id,
      organizationId: T.organizationId,
      createdBy: T.createdBy,
      name: T.name,
      establishmentId: T.establishmentId,
      supplierId: T.supplierId,
      lastPreparedOn: T.lastPreparedOn,
    })
    .from(T)
    .innerJoin(schema.organizations, eq(schema.organizations.id, T.organizationId))
    .where(
      and(
        eq(T.active, true),
        eq(schema.organizations.isDemo, false),
        // Accès arrêté ou société suspendue : personne ne serait prévenu, et ce serait pourtant noté comme fait (C16-161).
        moduleOuvert(T.organizationId, "achats"),
        sql`${isoWeekdayOf(day)} = ANY(${T.weekdays})`,
        sql`(${T.lastPreparedOn} IS NULL OR ${T.lastPreparedOn} < ${day})`,
      ),
    );
  // Seule la personne qui a créé la commande était prévenue : partie en congé, personne ne validait le brouillon et la
  // livraison ne venait pas. Les autres responsables des achats du restaurant le sont alors aussi.
  const recipients = async (t: (typeof due)[number]) =>
    (await onLeave(dbx, t.organizationId, [{ id: t.createdBy }], now)).size
      ? [t.createdBy, ...(await membersWith(dbx, t.organizationId, "purchases.manage", t.establishmentId, t.createdBy))]
      : [t.createdBy];
  let prepared = 0;
  for (const t of due) {
    try {
      const ctx = await canPrepare(t, dbx);
      if (!ctx) {
        // Avant, elle s'arrêtait sans que personne ne le sache.
        const users = await membersWith(dbx, t.organizationId, "purchases.manage", t.establishmentId, t.createdBy);
        // Le jour et l'alerte ensemble (C16-230) : une alerte impossible repart au passage suivant.
        await dbx
          .transaction(async (tx) => {
            await tx.update(T).set({ lastPreparedOn: day }).where(eq(T.id, t.id));
            if (users.length)
              await dispatchNotification(tx, t.organizationId, users, {
                category: "commandes",
                kind: "commande_recurrente",
                title: `Commande récurrente non préparée : ${t.name}`,
                body: "La personne qui l'avait créée ne commande plus pour ce restaurant. Ouvrez-la et enregistrez-la pour la reprendre à votre nom.",
                href: "/achats/commandes/recurrentes",
              });
          })
          .catch(logged("order-templates", undefined));
        continue;
      }
      const pause = await pausedByClosure(ctx, t, now, dbx);
      if (pause) {
        // Dit une fois par fermeture, le premier jour sauté ; le jour et l'alerte ensemble, comme plus haut.
        const to = !t.lastPreparedOn || t.lastPreparedOn < pause.from ? await recipients(t) : [];
        await dbx.transaction(async (tx) => {
          await tx.update(T).set({ lastPreparedOn: day }).where(eq(T.id, t.id));
          await dispatchNotification(tx, t.organizationId, to, {
            category: "commandes",
            establishmentId: t.establishmentId,
            kind: "commande_recurrente",
            title: `Commande récurrente en pause : ${t.name}`,
            body: `Le restaurant est noté fermé jusqu'au ${pause.to.split("-").reverse().join("/")}. Les brouillons reprendront pour la réouverture. Pour commander avant, ouvrez-la et touchez « Préparer maintenant ».`,
            href: "/achats/commandes/recurrentes",
          });
        });
        continue;
      }
      const r = await prepareFromTemplate(ctx, t.id, now, dbx, true);
      // Déjà préparée ou commandée : c'est fait pour aujourd'hui. Sinon, l'heure limite passée, la livraison suivante était
      // préparée en plus le même jour (C03-184).
      if (!r.created) await dbx.update(T).set({ lastPreparedOn: day }).where(eq(T.id, t.id));
      if (r.created) {
        prepared++;
        // Le brouillon existe déjà : une alerte impossible n'annonce pas « non préparée » (C12-087). Il reste dans « À faire ».
        await (async () => {
          const to = await recipients(t);
          const warnings = await preparedWarnings(ctx, t, r, dbx);
          await dbx.transaction(async (tx) =>
            dispatchNotification(tx, t.organizationId, to, {
              category: "commandes",
              establishmentId: t.establishmentId,
              kind: "commande_recurrente",
              title: `Commande récurrente prête à relire : ${t.name}`,
              body: `${warnings}ALTAIR a préparé le brouillon au prix du jour. Relisez les quantités puis validez-la : rien n'est envoyé au fournisseur sans vous.`,
              href: `/achats/commandes/${r.id}`,
            }),
          );
        })().catch(logged("order-templates", undefined));
      }
    } catch (err) {
      console.error("[commandes récurrentes]", t.id, err);
      // Fournisseur archivé, plus aucun produit actif… : la personne l'apprend le matin même, pas au moment de la livraison.
      const to = await recipients(t).catch(() => [t.createdBy]);
      await dbx
        .transaction(async (tx) => {
          // Le jour et l'alerte ensemble (C16-230) : notée sans alerte, la commande manquait sans que personne ne le sache.
          await tx.update(T).set({ lastPreparedOn: day }).where(eq(T.id, t.id));
          await dispatchNotification(tx, t.organizationId, to, {
            category: "commandes",
            establishmentId: t.establishmentId,
            kind: "commande_recurrente",
            title: `Commande récurrente non préparée : ${t.name}`,
            body: `${err instanceof DomainError ? err.message : "Une erreur technique a empêché la préparation du brouillon."} Passez la commande à la main si vous en avez besoin.`,
            href: "/achats/commandes/recurrentes",
          });
        })
        .catch(logged("order-templates", undefined));
    }
  }
  return { prepared };
}

/** Brouillons préparés par une commande récurrente et jamais envoyés, livraison encore à venir (accueil « À faire »). */
export async function recurringDrafts(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const O = schema.purchaseOrders;
  return dbx
    .select({
      id: O.id,
      establishmentId: O.establishmentId,
      supplier: schema.suppliers.name,
      expectedDate: O.expectedDate,
    })
    .from(O)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, ids),
        isNotNull(O.templateId),
        eq(O.status, "draft"),
        isNull(O.cancelledAt),
        // Déjà soumise à un responsable : elle a sa propre ligne « à valider ».
        isNull(O.approvalRequestedAt),
        // Fournisseur archivé : on ne lui commande plus (C08-198).
        isNull(schema.suppliers.archivedAt),
        gte(O.expectedDate, today),
      ),
    )
    .orderBy(O.expectedDate, O.id)
    .limit(50);
}
