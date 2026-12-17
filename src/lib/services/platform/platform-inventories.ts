/**
 * Inventaires de tous les comptes, vus depuis l'administration ALTAIR (v0.234, demande du porteur 06/12/2026 :
 * « Dans ADMIN avoir les inventaires de tous les comptes »). LECTURE SEULE : aucune écriture, aucun calcul refait
 * (valeurs telles qu'enregistrées à la validation par le restaurant).
 *
 * Accès relu en base à chaque appel : super-administrateur (tous les comptes) ou pôle Achats (clients ayant le module
 * Achats, hors comptes de test et de démonstration). Un client supprimé n'apparaît plus.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import {
  PlatformAccessError,
  assertPlatformAccess,
  clientInScope,
  type PlatformAccess,
} from "@/lib/services/platform/platform";

export type PlatformInventoryRow = {
  id: string;
  organizationId: string;
  organizationName: string;
  establishmentName: string;
  countDate: string;
  label: string | null;
  status: "draft" | "validated";
  totalValue: string | null;
  lines: number;
  validatedAt: Date | null;
};

export type PlatformInventoryDetail = PlatformInventoryRow & {
  items: {
    name: string;
    unit: string;
    category: string;
    family: string | null;
    quantity: string;
    unitCost: string | null;
    value: string | null;
  }[];
};

/** Les inventaires sont du module Achats : super-administrateur ou pôle Achats. */
function canSeeInventories(a: PlatformAccess) {
  return a.admin || a.poles.includes("achats");
}
const inventoryScope = (a: PlatformAccess): PlatformAccess =>
  a.admin ? a : { admin: false, poles: ["achats"], clients: a.clients ?? null };

async function visibleOrganizations(access: PlatformAccess, dbx: DB) {
  const o = schema.organizations;
  const rows = await dbx
    .select({ id: o.id, name: o.name, packs: o.modulePacks, isTest: o.isTest, isDemo: o.isDemo })
    .from(o)
    .where(isNull(o.deletedAt));
  const scope = inventoryScope(access);
  return rows.filter((r) => access.admin || (!r.isTest && !r.isDemo && clientInScope(scope, r.packs, r.id)));
}

async function listAllInventoriesUnscoped(
  adminId: string,
  filters: { organizationId?: string; establishmentId?: string; status?: string } = {},
  dbx: DB = defaultDb,
): Promise<PlatformInventoryRow[]> {
  const access = await assertPlatformAccess(adminId, dbx);
  if (!canSeeInventories(access)) throw new PlatformAccessError();
  const orgs = await visibleOrganizations(access, dbx);
  let ids = orgs.map((x) => x.id);
  if (filters.organizationId) ids = ids.filter((id) => id === filters.organizationId);
  if (!ids.length) return [];
  const names = new Map(orgs.map((x) => [x.id, x.name]));
  const i = schema.inventories;
  const e = schema.establishments;
  const conds = [inArray(i.organizationId, ids)];
  if (filters.status === "draft" || filters.status === "validated") conds.push(eq(i.status, filters.status));
  // Filtre par établissement (v0.242) ; un identifiant invalide ne renvoie rien.
  if (filters.establishmentId)
    conds.push(
      z.string().uuid().safeParse(filters.establishmentId).success
        ? eq(i.establishmentId, filters.establishmentId)
        : sql`false`,
    );
  const rows = await dbx
    .select({
      id: i.id,
      organizationId: i.organizationId,
      establishmentName: e.name,
      countDate: i.countDate,
      label: i.label,
      status: i.status,
      totalValue: i.totalValue,
      validatedAt: i.validatedAt,
      lines: sql<number>`(select count(*)::int from ${schema.inventoryLines} l where l.inventory_id = ${i.id})`,
    })
    .from(i)
    .innerJoin(e, eq(e.id, i.establishmentId))
    .where(and(...conds))
    .orderBy(desc(i.countDate), desc(i.createdAt))
    .limit(500);
  return rows.map((r) => ({
    ...r,
    status: r.status as PlatformInventoryRow["status"],
    organizationName: names.get(r.organizationId) ?? "—",
  }));
}

async function getInventoryDetailUnscoped(
  adminId: string,
  inventoryId: string,
  dbx: DB = defaultDb,
): Promise<PlatformInventoryDetail | null> {
  const access = await assertPlatformAccess(adminId, dbx);
  if (!canSeeInventories(access)) throw new PlatformAccessError();
  if (!z.string().uuid().safeParse(inventoryId).success) return null;
  const i = schema.inventories;
  const [inv] = await dbx.select({ organizationId: i.organizationId }).from(i).where(eq(i.id, inventoryId)).limit(1);
  if (!inv) return null;
  const [row] = await listAllInventoriesUnscoped(adminId, { organizationId: inv.organizationId }, dbx).then((all) =>
    all.filter((x) => x.id === inventoryId),
  );
  if (!row) return null;
  const l = schema.inventoryLines;
  const p = schema.purchaseItems;
  const items = await dbx
    .select({
      name: p.name,
      unit: p.unit,
      category: p.category,
      family: p.family,
      quantity: l.quantity,
      unitCost: l.unitCost,
      value: l.value,
    })
    .from(l)
    .innerJoin(p, eq(p.id, l.itemId))
    .where(eq(l.inventoryId, inventoryId))
    .orderBy(asc(p.category), asc(p.name));
  return { ...row, items };
}

/** Sans isolation (ADR-180) : lecture des inventaires de toutes les organisations par la plateforme. */
export const listAllInventories = (...a: Parameters<typeof listAllInventoriesUnscoped>) =>
  withoutTenant(() => listAllInventoriesUnscoped(...a));
/** Sans isolation (ADR-180) : lecture d'un inventaire d'une autre organisation par la plateforme. */
export const getPlatformInventory = (...a: Parameters<typeof getInventoryDetailUnscoped>) =>
  withoutTenant(() => getInventoryDetailUnscoped(...a));
