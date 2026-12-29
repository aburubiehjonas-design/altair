import { rangerParNom } from "@/lib/format/ordre";
/**
 * ALTAIR Stocks : inventaires physiques datés, valorisés au dernier prix d'achat connu à la date d'inventaire,
 * et consommation réelle entre deux inventaires validés. ALTAIR Menus : fiches techniques et coût matière.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { unitWhenSaved } from "@/lib/services/purchasing/purchases-commun";
import { and, eq, or, isNull, inArray, asc, sql, desc, ne, lt, gt } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, Money, valueStock, toDecimal, inventoryLineValue } from "@/lib/finance";
import { getValuationMethod, stockLotsUnchecked } from "@/lib/services/purchasing/valuation";
import { writeAudit } from "@/lib/services/core/audit";
import { closeConsumedLotsUnchecked } from "@/lib/services/haccp/stock-expiry-auto";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { isDuplicate } from "@/lib/errors";
import {
  isoDate,
  parisToday,
  StockError,
  isUuid,
  type Tx,
  qtyStr,
  frDate,
  uniteChangeeUnchecked,
} from "@/lib/services/purchasing/stock-commun";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";

export async function accessibleEstablishmentIds(ctx: AccessContext, dbx: DB) {
  return (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
}

/**
 * Articles actifs de l'organisation (base des inventaires et des fiches techniques). `keep` : articles à montrer même
 * archivés, par exemple ceux déjà comptés dans un inventaire en cours, dont la valeur sera validée avec le reste.
 */
export async function listItems(ctx: AccessContext, dbx: DB = defaultDb, keep: readonly string[] = []) {
  assertPermission(ctx, "stock.view");
  return dbx
    .select()
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        or(
          isNull(schema.purchaseItems.archivedAt),
          keep.length ? inArray(schema.purchaseItems.id, [...keep]) : undefined,
        ),
      ),
    )
    .orderBy(asc(schema.purchaseItems.category), asc(schema.purchaseItems.name))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.category,
        (x) => x.name,
      ),
    );
}

/** Nombre d'articles actifs : la liste des inventaires les lisait tous pour ce seul chiffre (C10-180). */
export async function countItems(ctx: AccessContext, dbx: DB = defaultDb): Promise<number> {
  assertPermission(ctx, "stock.view");
  return dbx.$count(
    schema.purchaseItems,
    and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)),
  );
}

/* ───────────── Inventaires ───────────── */

export async function listInventories(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  if (!establishmentIds.length) return [];
  const I = schema.inventories,
    L = schema.inventoryLines,
    P = schema.purchaseItems;
  const shown = and(eq(I.organizationId, ctx.organizationId), inArray(I.establishmentId, establishmentIds));
  // Lignes de tous les inventaires lues une fois, groupées : avant, chaque inventaire les relisait quatre fois (C10-067).
  const totals = dbx
    .select({
      inventoryId: L.inventoryId,
      lines: sql<number>`count(*)::int`.as("lignes"),
      // Chiffrage par groupe (v0.255) : liquide = boissons, solide alimentaire = denrées, le reste = non alimentaire.
      liquide: sql<string | null>`(sum(${L.value}) filter (where ${P.category} = 'beverage'))::text`.as("liquide"),
      solide: sql<string | null>`(sum(${L.value}) filter (where ${P.category} = 'food'))::text`.as("solide"),
      autre: sql<string | null>`(sum(${L.value}) filter (where ${P.category} not in ('beverage', 'food')))::text`.as(
        "autre",
      ),
    })
    .from(L)
    .innerJoin(I, eq(I.id, L.inventoryId))
    .leftJoin(P, eq(P.id, L.itemId))
    .where(shown)
    .groupBy(L.inventoryId)
    .as("chiffrage");
  return dbx
    .select({
      inv: I,
      establishmentName: schema.establishments.name,
      lines: sql<number>`coalesce(${totals.lines}, 0)`,
      liquide: totals.liquide,
      solideAlimentaire: totals.solide,
      solideNonAlimentaire: totals.autre,
    })
    .from(I)
    .innerJoin(schema.establishments, eq(schema.establishments.id, I.establishmentId))
    .leftJoin(totals, eq(totals.inventoryId, I.id))
    .where(shown)
    .orderBy(desc(I.countDate), desc(I.createdAt));
}

/** Nombre d'inventaires commencés et pas encore validés (accueil Achats) : un compte, sans relire leurs lignes. */
export async function countOpenInventories(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  if (!establishmentIds.length) return 0;
  const I = schema.inventories;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(I)
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        inArray(I.establishmentId, establishmentIds),
        ne(I.status, "validated"),
      ),
    );
  return r!.n;
}

export async function createInventory(
  ctx: AccessContext,
  input: { establishmentId: string; countDate: string; label?: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const data = z
    .object({
      establishmentId: z.string().uuid("Établissement obligatoire"),
      countDate: isoDate,
      label: z
        .string()
        .trim()
        .max(80)
        .optional()
        .transform((v) => v || null),
    })
    .parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  // Un inventaire validé ne s'annule pas : daté de l'an prochain par erreur, il resterait « le dernier » jusque-là.
  if (data.countDate > parisToday()) throw new StockError("La date de l'inventaire ne peut pas être dans le futur.");
  await assertStockPeriodOpen(dbx, ctx.organizationId, data.establishmentId, data.countDate, (m) => new StockError(m), {
    inventory: true,
  });
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.inventories)
      .values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "inventory.create",
      entityType: "inventory",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

async function loadInventory(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [inv] = await dbx
    .select()
    .from(schema.inventories)
    .where(and(eq(schema.inventories.id, id), eq(schema.inventories.organizationId, ctx.organizationId)));
  if (!inv) return null;
  await requireEstablishment(ctx, inv.establishmentId, dbx);
  return inv;
}

/** Verrouille l'inventaire dans la transaction et revérifie qu'il est toujours en brouillon (validation concurrente). */
async function lockDraftInventory(ctx: AccessContext, tx: Tx, id: string, message: string) {
  const [cur] = await tx
    .select({ status: schema.inventories.status })
    .from(schema.inventories)
    .where(and(eq(schema.inventories.id, id), eq(schema.inventories.organizationId, ctx.organizationId)))
    .for("update");
  if (!cur) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (cur.status !== "draft") throw new StockError(message);
}

export async function getInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) return null;
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, inv.establishmentId));
  const lines = await dbx
    .select({
      line: schema.inventoryLines,
      name: schema.purchaseItems.name,
      // Validé en fûts avant le passage au litre : « 4 fûts » s'affichait « 4 L » (CMD-328).
      unit: inv.validatedAt
        ? unitWhenSaved(sql`${inv.validatedAt.toISOString()}::timestamptz`)
        : sql<string>`${schema.purchaseItems.unit}`,
      category: schema.purchaseItems.category,
      zone: schema.purchaseItems.storageZone,
    })
    .from(schema.inventoryLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.inventoryLines.itemId))
    .where(and(eq(schema.inventoryLines.inventoryId, id), eq(schema.inventoryLines.organizationId, ctx.organizationId)))
    .orderBy(asc(schema.purchaseItems.category), asc(schema.purchaseItems.name));
  return { inv, establishmentName: est?.name ?? "", lines };
}

/** Refus d'une quantité comptée : le produit est nommé, « Ligne 12 » ne se retrouvait pas dans une feuille de 300 produits. */
async function quantiteRefusee(ctx: AccessContext, itemId: string, ligne: number, motif: string | undefined, dbx: DB) {
  const [it] = isUuid(itemId)
    ? await dbx
        .select({ name: schema.purchaseItems.name })
        .from(schema.purchaseItems)
        .where(and(eq(schema.purchaseItems.id, itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)))
    : [];
  const texte = motif ?? "quantité invalide (ex. 2,5)";
  return new StockError(
    `${it ? `« ${it.name} »` : `Ligne ${ligne}`} : ${texte.charAt(0).toLowerCase()}${texte.slice(1)}`,
  );
}

/**
 * Enregistre les quantités comptées d'un brouillon (quantité vide = article non compté). Par défaut, remplace toutes les
 * lignes. `merge` (v0.393, comptage zone par zone à plusieurs) : seuls les articles envoyés changent, les comptages des
 * autres appareils (autre zone) sont gardés.
 */
export async function saveInventoryCounts(
  ctx: AccessContext,
  id: string,
  /** `unit` : unité affichée au moment du comptage ; une page restée ouverte pendant une conversion est refusée. */
  counts: { itemId: string; quantity: string; unit?: string }[],
  dbx: DB = defaultDb,
  opts: { merge?: boolean } = {},
) {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (inv.status !== "draft") throw new StockError("Inventaire déjà validé : il ne peut plus être modifié.");
  if (opts.merge && counts.some((c) => !isUuid(c.itemId))) throw new StockError("Article inconnu dans cet inventaire.");
  const filled = counts.filter((c) => c.quantity.trim() !== "");
  const parsed: { itemId: string; quantity: string; unit?: string }[] = [];
  for (const [i, c] of filled.entries()) {
    const q = qtyStr.safeParse(c.quantity);
    if (!q.success || !isUuid(c.itemId))
      throw await quantiteRefusee(ctx, c.itemId, i + 1, q.error?.issues[0]?.message, dbx);
    parsed.push({ itemId: c.itemId, quantity: q.data, unit: c.unit });
  }
  if (new Set(parsed.map((p) => p.itemId)).size !== parsed.length)
    throw new StockError("Un article apparaît deux fois.");
  const items = parsed.length
    ? await dbx
        .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit })
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.organizationId, ctx.organizationId),
            inArray(
              schema.purchaseItems.id,
              parsed.map((p) => p.itemId),
            ),
          ),
        )
    : [];
  if (items.length !== parsed.length) throw new StockError("Article inconnu dans cet inventaire.");
  const shownIn = new Map(parsed.map((p) => [p.itemId, p.unit]));
  return dbx.transaction(async (tx) => {
    const moved = await uniteChangeeUnchecked(
      tx,
      ctx.organizationId,
      new Map(items.map((i) => [i.id, shownIn.get(i.id) || i.unit])),
    );
    if (moved)
      throw new StockError(
        `« ${moved.name} » se compte maintenant en ${moved.unit}, plus en ${shownIn.get(moved.id) || items.find((i) => i.id === moved.id)!.unit} : rechargez la page et recomptez ce produit.`,
      );
    await lockDraftInventory(ctx, tx, id, "Inventaire déjà validé : il ne peut plus être modifié.");
    if (opts.merge) {
      const touched = [...new Set(counts.map((c) => c.itemId))];
      if (touched.length)
        await tx
          .delete(schema.inventoryLines)
          .where(and(eq(schema.inventoryLines.inventoryId, id), inArray(schema.inventoryLines.itemId, touched)));
    } else await tx.delete(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, id));
    if (parsed.length)
      await tx.insert(schema.inventoryLines).values(
        parsed.map((p) => ({
          organizationId: ctx.organizationId,
          inventoryId: id,
          itemId: p.itemId,
          quantity: p.quantity,
        })),
      );
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.inventoryLines)
      .where(eq(schema.inventoryLines.inventoryId, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "inventory.counts_saved",
      entityType: "inventory",
      entityId: id,
      after: { lines: n, changed: parsed.length, merge: !!opts.merge },
    });
    return n;
  });
}

/** Quantités déjà enregistrées d'un inventaire : l'écran de comptage suit ce que les collègues enregistrent (tour 100). */
export async function inventoryCounts(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) return null;
  const lines = await dbx
    .select({ itemId: schema.inventoryLines.itemId, quantity: schema.inventoryLines.quantity })
    .from(schema.inventoryLines)
    .where(
      and(eq(schema.inventoryLines.inventoryId, id), eq(schema.inventoryLines.organizationId, ctx.organizationId)),
    );
  return { status: inv.status, lines };
}

/**
 * Comptage renvoyé alors que cette personne vient de valider cet inventaire avec les mêmes quantités (la réponse s'était
 * perdue, chantier appli Commande) : rend le nombre d'articles comptés, ou `null` si la saisie est vraiment différente.
 */
export async function countsAlreadyValidated(
  ctx: AccessContext,
  id: string,
  counts: { itemId: string; quantity: string }[],
  dbx: DB = defaultDb,
): Promise<number | null> {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv || inv.status !== "validated" || inv.validatedBy !== ctx.userId) return null;
  const lines = await dbx
    .select({ itemId: schema.inventoryLines.itemId, quantity: schema.inventoryLines.quantity })
    .from(schema.inventoryLines)
    .where(
      and(eq(schema.inventoryLines.inventoryId, id), eq(schema.inventoryLines.organizationId, ctx.organizationId)),
    );
  const saved = new Map(lines.map((l) => [l.itemId, l.quantity]));
  const same = counts.every((c) => {
    const kept = saved.get(c.itemId);
    if (c.quantity.trim() === "") return kept === undefined;
    const q = qtyStr.safeParse(c.quantity);
    return kept !== undefined && q.success && new D(kept).eq(q.data);
  });
  return same ? lines.length : null;
}

/** Valide : chaque ligne est valorisée selon la méthode de l'organisation (dernier prix, CUMP ou FIFO) à la date d'inventaire, puis l'inventaire est figé. */
export async function validateInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = await getInventory(ctx, id, dbx);
  if (!data) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (data.inv.status !== "draft") throw new StockError("Inventaire déjà validé.");
  if (data.inv.countDate > parisToday())
    throw new StockError(
      `Cet inventaire est daté du ${frDate(data.inv.countDate)} : il se valide à partir de ce jour. Si la date est fausse, supprimez ce brouillon et recommencez avec la bonne date.`,
    );
  await assertStockPeriodOpen(
    dbx,
    ctx.organizationId,
    data.inv.establishmentId,
    data.inv.countDate,
    (m) => new StockError(m),
    { inventory: true },
  );
  if (!data.lines.length) throw new StockError("Aucune quantité saisie.");
  const prices = await lastPricesUnchecked(
    ctx,
    [data.inv.establishmentId],
    data.inv.countDate,
    data.lines.map((l) => l.line.itemId),
    dbx,
    { currentUnit: true },
  );
  // Compté à 0 : rien en stock vaut 0 € quel que soit le prix. Le vider, comme demandé avant, le disait « non compté » (C03-297).
  const missing = data.lines
    .filter((l) => !prices.has(l.line.itemId) && new D(l.line.quantity).gt(0))
    .map((l) => l.name);
  if (missing.length)
    throw new StockError(
      `Prix d'achat inconnu à cette date pour : ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` et ${missing.length - 5} autre${missing.length - 5 > 1 ? "s" : ""}` : ""}. Leur prix vient de la première commande réceptionnée (ou de la fiche du produit) : videz leur quantité (bouton « Vider ces produits » sous le chiffrage) pour valider cet inventaire aujourd'hui, ils seront comptés au prochain.`, // AC-07 : la saisie de facture est réservée à l'administration
    );
  const method = await getValuationMethod(ctx, dbx);
  // Stock de départ du CUMP / FIFO : inventaire validé précédent du même établissement.
  const [prev] =
    method === "dernier_prix"
      ? []
      : await dbx
          .select()
          .from(schema.inventories)
          .where(
            and(
              eq(schema.inventories.organizationId, ctx.organizationId),
              eq(schema.inventories.establishmentId, data.inv.establishmentId),
              eq(schema.inventories.status, "validated"),
              lt(schema.inventories.countDate, data.inv.countDate),
            ),
          )
          .orderBy(desc(schema.inventories.countDate))
          .limit(1);
  const prevLines = new Map(
    prev
      ? (await dbx.select().from(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, prev.id))).map(
          (l) => [l.itemId, l],
        )
      : [],
  );
  const lots =
    method === "dernier_prix"
      ? new Map()
      : await stockLotsUnchecked(
          ctx,
          data.inv.establishmentId,
          prev?.countDate ?? null,
          data.inv.countDate,
          data.lines.map((l) => l.line.itemId),
          dbx,
          true,
        );
  // Compté en fûts la fois d'avant, en litres aujourd'hui : l'ancien comptage ne sert pas de stock de départ (CMD-324).
  if (prev)
    for (const c of await dbx
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(
        and(
          eq(schema.purchaseItems.organizationId, ctx.organizationId),
          gt(schema.purchaseItems.unitConvertedAt, prev.validatedAt ?? prev.createdAt),
        ),
      ))
      prevLines.delete(c.id);
  let total = Money.zero();
  try {
    await dbx.transaction(async (tx) => {
      await lockDraftInventory(ctx, tx, id, "Inventaire déjà validé.");
      // Les quantités ont pu être réenregistrées depuis leur lecture : on ne valorise que des lignes inchangées.
      const now = await tx
        .select({ id: schema.inventoryLines.id, quantity: schema.inventoryLines.quantity })
        .from(schema.inventoryLines)
        .where(eq(schema.inventoryLines.inventoryId, id));
      const read = new Map(data.lines.map((l) => [l.line.id, l.line.quantity]));
      if (now.length !== read.size || now.some((l) => read.get(l.id) !== l.quantity))
        throw new StockError(
          "Les quantités de cet inventaire viennent d'être modifiées : rechargez la page puis validez à nouveau.",
        );
      const valued: { id: string; cost: string | null; value: string }[] = [];
      for (const l of data.lines) {
        const last = prices.get(l.line.itemId)?.price ?? null;
        const pl = prevLines.get(l.line.itemId);
        const v = valueStock(method, l.line.quantity, {
          baseline: pl ? { quantity: pl.quantity, unitCost: pl.unitCost } : null,
          lots: lots.get(l.line.itemId) ?? [],
          lastPrice: last,
        });
        const known = v.unitCost ?? (last === null ? null : toDecimal(last));
        const cost = known?.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed() ?? null;
        const value = v.value ?? inventoryLineValue(l.line.quantity, last!)!;
        total = total.add(value);
        valued.push({ id: l.line.id, cost, value: value.toFixed() });
      }
      // Une seule requête par paquet de 500 lignes : ligne par ligne, 1 000 produits faisaient 1 000 allers-retours.
      for (let i = 0; i < valued.length; i += 500)
        await tx.execute(sql`UPDATE inventory_lines l SET unit_cost = v.cost::numeric, value = v.value::numeric
          FROM (VALUES ${sql.join(
            valued.slice(i, i + 500).map((v) => sql`(${v.id}, ${v.cost}, ${v.value})`),
            sql`, `,
          )}) AS v(id, cost, value)
          WHERE l.id = v.id::uuid AND l.inventory_id = ${id} AND l.organization_id = ${ctx.organizationId}`);
      await tx
        .update(schema.inventories)
        .set({ status: "validated", totalValue: total.toFixed(), validatedBy: ctx.userId, validatedAt: new Date() })
        .where(and(eq(schema.inventories.id, id), eq(schema.inventories.status, "draft")));
      // Lots à date limite que le stock compté ne couvre plus : clos « écoulé » d'eux-mêmes.
      const closedLots = await closeConsumedLotsUnchecked(
        tx,
        ctx,
        { id, establishmentId: data.inv.establishmentId, countDate: data.inv.countDate },
        new Map(data.lines.map((l) => [l.line.itemId, l.line.quantity])),
      );
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "inventory.validate",
        entityType: "inventory",
        entityId: id,
        after: { totalValue: total.toFixed(), lines: data.lines.length, method, closedLots },
      });
    });
  } catch (e) {
    if (isDuplicate(e, "inventories_validated_day_uq"))
      throw new StockError("Un inventaire est déjà validé pour cet établissement à cette date.");
    throw e;
  }
  return total;
}

export async function deleteDraftInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (inv.status !== "draft") throw new StockError("Un inventaire validé ne peut pas être supprimé.");
  await dbx.transaction(async (tx) => {
    await lockDraftInventory(ctx, tx, id, "Un inventaire validé ne peut pas être supprimé.");
    await tx
      .delete(schema.inventories)
      .where(and(eq(schema.inventories.id, id), eq(schema.inventories.status, "draft")));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "inventory.delete_draft",
      entityType: "inventory",
      entityId: id,
      before: inv,
    });
  });
}
