/** Briques communes de la base Achats commune (v0.226-0.227) : droits, abonnés, types de transaction. */
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Meta = { ip: string | null };
export const CATALOG_CATEGORIES = ["food", "beverage", "cleaning_maintenance", "other"] as const;

/**
 * Qui peut gérer la base : le super-administrateur seulement, compte actif, relu en base. Le « responsable des achats de la
 * plateforme » (users.platform_purchasing) est retiré en v0.603 (audit admin AA-09) : plus aucun droit d'administration en dehors
 * du super-administrateur.
 */
export async function platformPurchasingRole(
  userId: string | null | undefined,
  dbx: DB = defaultDb,
): Promise<"admin" | null> {
  if (!userId || !z.string().uuid().safeParse(userId).success) return null;
  const [u] = await dbx
    .select({ admin: schema.users.platformAdmin, off: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!u || u.off) return null;
  return u.admin ? "admin" : null;
}
export async function assertCatalogManager(userId: string, dbx: DB) {
  const r = await platformPurchasingRole(userId, dbx);
  if (!r) throw new PlatformAccessError();
  return r;
}

/** Organisations abonnées à Achats (hors démonstration et supprimées). */
export async function subscriberIds(tx: Tx | DB): Promise<string[]> {
  const r = await tx
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        sql`${schema.organizations.modulePacks} ? 'achats'`,
      ),
    );
  return r.map((x) => x.id);
}

export const uniqueViolation = (e: unknown) =>
  /duplicate key|unique constraint|23505/i.test(
    e instanceof Error ? e.message + String((e as { cause?: unknown }).cause ?? "") : String(e),
  );
export const todayParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
