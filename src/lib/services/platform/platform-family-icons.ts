/**
 * Icônes des familles de produits (v0.308, demande du porteur du 10/12/2026 : « Administration ALTAIR, possibilité de changer
 * les icônes des catégories ») : choisies dans la Base Achats par le super-administrateur ou le responsable des achats de la
 * plateforme, communes à tous les restaurants (pastilles de Commander, mercuriales, Base Achats). Sans choix, l'icône reste
 * celle déduite du nom de la famille. Lecture ouverte à toute page (donnée d'affichage de la plateforme, aucune donnée de
 * restaurant) ; écriture relue en base et inscrite au journal d'audit de la plateforme.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { familyKey, familyIconName, type FamilyIconMap } from "@/lib/purchasing/product-images";
import { isFamilyIconChoice } from "@/lib/purchasing/family-icons";
import { PlatformActionError } from "@/lib/services/platform/platform";
import { assertCatalogManager, type Meta } from "@/lib/services/platform/platform-catalog-common";
import { writeAudit } from "@/lib/services/core/audit";

const T = () => schema.platformFamilyIcons;

export async function listFamilyIconsUnscoped(dbx: DB = defaultDb): Promise<FamilyIconMap> {
  const rows = await dbx.select({ k: T().familyKey, icon: T().icon }).from(T());
  return Object.fromEntries(rows.filter((r) => isFamilyIconChoice(r.icon)).map((r) => [r.k, r.icon]));
}

const input = z.object({
  family: z.string().trim().min(1, "Famille obligatoire").max(60),
  icon: z.string().trim().max(60),
});

/** Choisit l'icône d'une famille ; icône vide = revenir à l'icône automatique. */
export async function setFamilyIconUnscoped(
  userId: string,
  raw: { family: string; icon: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const v = input.parse(raw);
  const key = familyKey(v.family);
  if (!key) throw new PlatformActionError("Famille inconnue.");
  if (v.icon && !isFamilyIconChoice(v.icon)) throw new PlatformActionError("Icône inconnue.");
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(T()).where(eq(T().familyKey, key)).limit(1);
    if (!v.icon) {
      await tx.delete(T()).where(eq(T().familyKey, key));
    } else {
      await tx
        .insert(T())
        .values({ familyKey: key, family: v.family, icon: v.icon, updatedBy: userId })
        .onConflictDoUpdate({
          target: T().familyKey,
          set: { family: v.family, icon: v.icon, updatedBy: userId, updatedAt: new Date() },
        });
    }
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.family_icon",
      entityType: "platform_family_icon",
      entityId: null,
      ip: meta.ip,
      before: before ? { family: before.family, icon: before.icon } : null,
      after: { family: v.family, icon: v.icon || null },
    });
    return { icon: v.icon ? v.icon : familyIconName(v.family) };
  });
}

export const listFamilyIcons = () => withoutTenant(() => listFamilyIconsUnscoped());
export const setFamilyIcon = (...a: Parameters<typeof setFamilyIconUnscoped>) =>
  withoutTenant(() => setFamilyIconUnscoped(...a));
