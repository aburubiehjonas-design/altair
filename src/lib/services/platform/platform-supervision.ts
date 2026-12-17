/**
 * Supervision Achats de tous les établissements, depuis l'administration ALTAIR (v0.242, demande du porteur 06/12/2026 :
 * « pour ADMIN rien ne sert d'avoir commandes […] avoir dans le module toutes les commandes sur altair de tous les
 * établissements, avoirs, fiches techniques, inventaires »). LECTURE SEULE : aucune écriture, valeurs telles qu'enregistrées
 * par le restaurant.
 *
 * Accès relu en base à chaque appel : super-administrateur (tous les comptes) ou pôle Achats (clients ayant le module
 * Achats, hors comptes de test et de démonstration), comme les inventaires (v0.234). Un client supprimé n'apparaît plus.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { DEFAULT_RECIPE_CATEGORIES, guessRecipeCategoryKey } from "@/lib/recipes/categories";
import {
  PlatformAccessError,
  assertPlatformAccess,
  clientInScope,
  type PlatformAccess,
} from "@/lib/services/platform/platform";

export type SupervisionFilters = { organizationId?: string; establishmentId?: string; status?: string };
export type SupervisionPlace = {
  organizationId: string;
  organizationName: string;
  establishments: { id: string; name: string }[];
};

const uuid = z.string().uuid();
const scopeOf = (a: PlatformAccess): PlatformAccess =>
  a.admin ? a : { admin: false, poles: ["achats"], clients: a.clients ?? null };

async function accessFor(adminId: string, dbx: DB) {
  const access = await assertPlatformAccess(adminId, dbx);
  if (!(access.admin || access.poles.includes("achats"))) throw new PlatformAccessError();
  return access;
}

/** Clients visibles et leurs établissements (filtre « Établissement » des pages de supervision). */
async function placesUnscoped(adminId: string, dbx: DB = defaultDb): Promise<SupervisionPlace[]> {
  const access = await accessFor(adminId, dbx);
  const o = schema.organizations;
  const orgs = (
    await dbx
      .select({ id: o.id, name: o.name, packs: o.modulePacks, isTest: o.isTest, isDemo: o.isDemo })
      .from(o)
      .where(isNull(o.deletedAt))
  ).filter((r) => access.admin || (!r.isTest && !r.isDemo && clientInScope(scopeOf(access), r.packs, r.id)));
  if (!orgs.length) return [];
  const e = schema.establishments;
  const ests = await dbx
    .select({ id: e.id, name: e.name, organizationId: e.organizationId })
    .from(e)
    .where(
      inArray(
        e.organizationId,
        orgs.map((x) => x.id),
      ),
    )
    .orderBy(asc(e.name));
  return orgs
    .map((x) => ({
      organizationId: x.id,
      organizationName: x.name,
      establishments: ests.filter((y) => y.organizationId === x.id).map(({ id, name }) => ({ id, name })),
    }))
    .sort((a, b) => a.organizationName.localeCompare(b.organizationName, "fr"));
}

/** Organisations retenues après filtre (client ou établissement choisi). */
function pick(places: SupervisionPlace[], f: SupervisionFilters) {
  let ps = places;
  if (f.establishmentId) ps = ps.filter((p) => p.establishments.some((e) => e.id === f.establishmentId));
  else if (f.organizationId) ps = ps.filter((p) => p.organizationId === f.organizationId);
  return {
    ids: ps.map((p) => p.organizationId),
    names: new Map(places.map((p) => [p.organizationId, p.organizationName])),
  };
}

export type SupervisionOrder = {
  id: string;
  organizationId: string;
  organizationName: string;
  establishmentName: string;
  supplierName: string;
  number: string | null;
  status: "draft" | "sent" | "confirmed" | "received" | "cancelled";
  expectedDate: string;
  orderedAt: Date | null;
  totalHt: string;
  receivedHt: string | null;
  lines: number;
};

async function listOrdersUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<SupervisionOrder[]> {
  const { ids, names } = pick(await placesUnscoped(adminId, dbx), f);
  if (!ids.length) return [];
  const po = schema.purchaseOrders,
    e = schema.establishments,
    s = schema.suppliers;
  const conds = [inArray(po.organizationId, ids)];
  if (f.establishmentId && uuid.safeParse(f.establishmentId).success)
    conds.push(eq(po.establishmentId, f.establishmentId));
  if (f.status && ["draft", "sent", "confirmed", "received", "cancelled"].includes(f.status))
    conds.push(eq(po.status, f.status));
  const rows = await dbx
    .select({
      id: po.id,
      organizationId: po.organizationId,
      establishmentName: e.name,
      supplierName: s.name,
      number: po.number,
      status: po.status,
      expectedDate: po.expectedDate,
      orderedAt: po.orderedAt,
      totalHt: po.totalHt,
      receivedHt: po.receivedHt,
      lines: sql<number>`(select count(*)::int from ${schema.purchaseOrderLines} l where l.order_id = ${po.id})`,
    })
    .from(po)
    .innerJoin(e, eq(e.id, po.establishmentId))
    .innerJoin(s, eq(s.id, po.supplierId))
    .where(and(...conds))
    .orderBy(desc(po.expectedDate), desc(po.createdAt))
    .limit(500);
  return rows.map((r) => ({
    ...r,
    status: r.status as SupervisionOrder["status"],
    organizationName: names.get(r.organizationId) ?? "—",
  }));
}

export type SupervisionOrderDetail = SupervisionOrder & {
  comment: string | null;
  receptionComment: string | null;
  receivedDate: string | null;
  deliveryNoteNumber: string | null;
  emailedTo: string | null;
  items: {
    name: string;
    unit: string;
    quantity: string;
    unitPriceHt: string;
    lineHt: string;
    receivedQuantity: string | null;
    receivedLineHt: string | null;
    note: string | null;
  }[];
};

async function getOrderUnscoped(
  adminId: string,
  orderId: string,
  dbx: DB = defaultDb,
): Promise<SupervisionOrderDetail | null> {
  if (!uuid.safeParse(orderId).success) return null;
  const po = schema.purchaseOrders;
  const [head] = await dbx
    .select({
      organizationId: po.organizationId,
      comment: po.comment,
      receptionComment: po.receptionComment,
      receivedDate: po.receivedDate,
      deliveryNoteNumber: po.deliveryNoteNumber,
      emailedTo: po.emailedTo,
    })
    .from(po)
    .where(eq(po.id, orderId))
    .limit(1);
  if (!head) return null;
  const row = (await listOrdersUnscoped(adminId, { organizationId: head.organizationId }, dbx)).find(
    (x) => x.id === orderId,
  );
  if (!row) return null;
  const l = schema.purchaseOrderLines,
    p = schema.purchaseItems;
  const items = await dbx
    .select({
      name: p.name,
      unit: p.unit,
      quantity: l.quantity,
      unitPriceHt: l.unitPriceHt,
      lineHt: l.lineHt,
      receivedQuantity: l.receivedQuantity,
      receivedLineHt: l.receivedLineHt,
      note: l.receptionNote,
    })
    .from(l)
    .innerJoin(p, eq(p.id, l.itemId))
    .where(eq(l.orderId, orderId))
    .orderBy(asc(l.position));
  const { organizationId: _o, ...rest } = head;
  return { ...row, ...rest, items };
}

export type SupervisionCredit = {
  id: string;
  organizationId: string;
  organizationName: string;
  establishmentName: string;
  supplierName: string;
  number: string;
  status: "open" | "sent" | "accepted" | "refused" | "cancelled";
  requestDate: string;
  totalHt: string;
  creditedHt: string | null;
  orderId: string | null;
  orderNumber: string | null;
};

async function listCreditsUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<SupervisionCredit[]> {
  const { ids, names } = pick(await placesUnscoped(adminId, dbx), f);
  if (!ids.length) return [];
  const c = schema.creditRequests,
    e = schema.establishments,
    s = schema.suppliers,
    po = schema.purchaseOrders;
  const conds = [inArray(c.organizationId, ids)];
  if (f.establishmentId && uuid.safeParse(f.establishmentId).success)
    conds.push(eq(c.establishmentId, f.establishmentId));
  if (f.status && ["open", "sent", "accepted", "refused", "cancelled"].includes(f.status))
    conds.push(eq(c.status, f.status));
  const rows = await dbx
    .select({
      id: c.id,
      organizationId: c.organizationId,
      establishmentName: e.name,
      supplierName: s.name,
      number: c.number,
      status: c.status,
      requestDate: c.requestDate,
      totalHt: c.totalHt,
      creditedHt: c.creditedHt,
      orderId: c.purchaseOrderId,
      orderNumber: po.number,
    })
    .from(c)
    .innerJoin(e, eq(e.id, c.establishmentId))
    .innerJoin(s, eq(s.id, c.supplierId))
    .leftJoin(po, eq(po.id, c.purchaseOrderId))
    .where(and(...conds))
    .orderBy(desc(c.requestDate), desc(c.createdAt))
    .limit(500);
  return rows.map((r) => ({
    ...r,
    status: r.status as SupervisionCredit["status"],
    organizationName: names.get(r.organizationId) ?? "—",
  }));
}

export type SupervisionRecipe = {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  category: string;
  portions: string;
  sellingPriceTtc: string | null;
  ingredients: number;
  updatedAt: Date;
};
const DEFAULT_CATEGORY_NAME = new Map(DEFAULT_RECIPE_CATEGORIES.map((c) => [c.key, c.name]));

/** Fiches techniques : elles appartiennent au compte (pas à un établissement) ; le filtre par établissement garde son client. */
async function listRecipesUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<SupervisionRecipe[]> {
  const { ids, names } = pick(await placesUnscoped(adminId, dbx), f);
  if (!ids.length) return [];
  const r = schema.recipes,
    rc = schema.recipeCategories;
  const rows = await dbx
    .select({
      id: r.id,
      organizationId: r.organizationId,
      name: r.name,
      course: r.course,
      categoryName: rc.name,
      portions: r.portions,
      sellingPriceTtc: r.sellingPriceTtc,
      updatedAt: r.updatedAt,
      ingredients: sql<number>`(select count(*)::int from ${schema.recipeLines} l where l.recipe_id = ${r.id})`,
    })
    .from(r)
    .leftJoin(rc, eq(rc.id, r.categoryId))
    .where(and(inArray(r.organizationId, ids), isNull(r.archivedAt)))
    .orderBy(asc(sql`lower(${r.name})`))
    .limit(1000);
  return rows.map(({ course, categoryName, ...x }) => ({
    ...x,
    organizationName: names.get(x.organizationId) ?? "—",
    category: categoryName ?? DEFAULT_CATEGORY_NAME.get(guessRecipeCategoryKey(x.name, course)) ?? "—",
  }));
}

export type SupervisionRecipeDetail = SupervisionRecipe & {
  method: string | null;
  steps: string[];
  lines: { name: string; quantity: string; unit: string; wastePct: string | null; subRecipe: boolean }[];
};

async function getRecipeUnscoped(
  adminId: string,
  recipeId: string,
  dbx: DB = defaultDb,
): Promise<SupervisionRecipeDetail | null> {
  if (!uuid.safeParse(recipeId).success) return null;
  const r = schema.recipes;
  const [head] = await dbx
    .select({ organizationId: r.organizationId, method: r.method, steps: r.steps })
    .from(r)
    .where(and(eq(r.id, recipeId), isNull(r.archivedAt)))
    .limit(1);
  if (!head) return null;
  const row = (await listRecipesUnscoped(adminId, { organizationId: head.organizationId }, dbx)).find(
    (x) => x.id === recipeId,
  );
  if (!row) return null;
  const l = schema.recipeLines,
    p = schema.purchaseItems;
  const sub = sql<string | null>`(select s.name from ${schema.recipes} s where s.id = ${l.subRecipeId})`;
  const lines = await dbx
    .select({ item: p.name, sub, quantity: l.quantity, unit: l.unit, wastePct: l.wastePct })
    .from(l)
    .leftJoin(p, eq(p.id, l.itemId))
    .where(eq(l.recipeId, recipeId))
    .orderBy(asc(l.position));
  return {
    ...row,
    method: head.method,
    steps: head.steps ?? [],
    lines: lines.map((x) => ({
      name: x.item ?? x.sub ?? "—",
      quantity: x.quantity,
      unit: x.unit,
      wastePct: x.wastePct,
      subRecipe: !x.item,
    })),
  };
}

/** Sans isolation (ADR-180) : lecture de toutes les organisations par la plateforme. */
export const listSupervisionPlaces = (...a: Parameters<typeof placesUnscoped>) =>
  withoutTenant(() => placesUnscoped(...a));
export const listAllOrders = (...a: Parameters<typeof listOrdersUnscoped>) =>
  withoutTenant(() => listOrdersUnscoped(...a));
export const getPlatformOrder = (...a: Parameters<typeof getOrderUnscoped>) =>
  withoutTenant(() => getOrderUnscoped(...a));
export const listAllCredits = (...a: Parameters<typeof listCreditsUnscoped>) =>
  withoutTenant(() => listCreditsUnscoped(...a));
export const listAllRecipes = (...a: Parameters<typeof listRecipesUnscoped>) =>
  withoutTenant(() => listRecipesUnscoped(...a));
export const getPlatformRecipe = (...a: Parameters<typeof getRecipeUnscoped>) =>
  withoutTenant(() => getRecipeUnscoped(...a));
