/**
 * Fiche fournisseur suggérée à la saisie (v0.196) : recherche par nom ou SIRET dans l'annuaire public des entreprises
 * (recherche-entreprises.api.gouv.fr, sans clé, voir INTEGRATION_REGISTRY « sirene_public »), et logo déposé par le restaurant.
 * Rien n'est enregistré par la recherche : la personne choisit une suggestion, relit la fiche et l'enregistre.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  searchDirectory,
  DirectoryError,
  type DirectoryFetcher,
  type DirectorySuggestion,
} from "@/lib/structure/company-directory";
import { frenchVatFromSiren } from "@/lib/structure/identifiers";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export { DirectoryError };
export class SupplierLogoError extends DomainError {}

export type SupplierSuggestion = DirectorySuggestion & { vatNumber: string | null };

export async function suggestSuppliers(
  ctx: AccessContext,
  q: string,
  fetcher?: DirectoryFetcher,
): Promise<SupplierSuggestion[]> {
  assertPermission(ctx, "purchases.manage");
  const rows = await searchDirectory(q, fetcher);
  return rows.map((r) => ({ ...r, vatNumber: frenchVatFromSiren(r.siren) }));
}

export const LOGO_MAX_BYTES = 300 * 1024;
type LogoType = "image/png" | "image/jpeg" | "image/webp";

/** Reconnaît le format par sa signature (le type annoncé par le navigateur n'est pas cru). */
export function sniffImage(bytes: Uint8Array): LogoType | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length > 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
  return null;
}

async function mustSupplier(ctx: AccessContext, supplierId: string, dbx: DB) {
  if (!/^[0-9a-f-]{36}$/i.test(supplierId))
    throw new SupplierLogoError("Fournisseur introuvable.", { code: "introuvable" });
  const [s] = await dbx
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.id, supplierId),
        eq(schema.suppliers.organizationId, ctx.organizationId),
        isNull(schema.suppliers.deletedAt),
      ),
    );
  if (!s) throw new SupplierLogoError("Fournisseur introuvable.", { code: "introuvable" });
}

export async function saveSupplierLogo(
  ctx: AccessContext,
  supplierId: string,
  bytes: Uint8Array | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  await mustSupplier(ctx, supplierId, dbx);
  const L = schema.supplierLogos;
  if (!bytes || !bytes.length) {
    await dbx.transaction(async (tx) => {
      await tx.delete(L).where(and(eq(L.supplierId, supplierId), eq(L.organizationId, ctx.organizationId)));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "supplier.logo_remove",
        entityType: "supplier",
        entityId: supplierId,
      });
    });
    return;
  }
  if (bytes.length > LOGO_MAX_BYTES) throw new SupplierLogoError("Logo trop lourd : 300 Ko au plus.");
  const mime = sniffImage(bytes);
  if (!mime) throw new SupplierLogoError("Format non reconnu : PNG, JPEG ou WebP.");
  const data = Buffer.from(bytes);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(L)
      .values({ supplierId, organizationId: ctx.organizationId, mime, data, updatedAt: new Date() })
      .onConflictDoUpdate({ target: L.supplierId, set: { mime, data, updatedAt: new Date() } });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier.logo",
      entityType: "supplier",
      entityId: supplierId,
      after: { mime, bytes: data.length },
    });
  });
}

export async function supplierLogo(ctx: AccessContext, supplierId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!/^[0-9a-f-]{36}$/i.test(supplierId)) return null;
  const L = schema.supplierLogos;
  const [r] = await dbx
    .select({ mime: L.mime, data: L.data, updatedAt: L.updatedAt })
    .from(L)
    .where(and(eq(L.supplierId, supplierId), eq(L.organizationId, ctx.organizationId)));
  return r ?? null;
}

/** Fournisseurs de l'organisation qui ont un logo (pour afficher l'image plutôt que les initiales). */
export async function suppliersWithLogo(ctx: AccessContext, dbx: DB = defaultDb): Promise<Map<string, number>> {
  assertPermission(ctx, "purchases.view");
  const L = schema.supplierLogos;
  const rows = await dbx
    .select({ id: L.supplierId, at: L.updatedAt })
    .from(L)
    .where(eq(L.organizationId, ctx.organizationId));
  return new Map(rows.map((r) => [r.id, r.at.getTime()]));
}

/** Références actives (mercuriale ou offres saisies) par fournisseur, et date de la dernière mise à jour de prix. */
export async function supplierReferenceCounts(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<Map<string, { refs: number; lastPrice: string | null }>> {
  assertPermission(ctx, "purchases.view");
  const O = schema.supplierOffers;
  const rows = await dbx
    .select({
      id: O.supplierId,
      n: sql<number>`count(*)::int`,
      last: sql<string | null>`max(coalesce(${O.priceDate}, (${O.updatedAt} at time zone 'Europe/Paris')::date))::text`,
    })
    .from(O)
    .where(and(eq(O.organizationId, ctx.organizationId), isNull(O.archivedAt)))
    .groupBy(O.supplierId);
  return new Map(rows.map((r) => [r.id, { refs: r.n, lastPrice: r.last }]));
}
