/**
 * Photos de produits en lot (v0.353, demande du porteur) : un ZIP d'images (une par produit, nommée par produit, rangée
 * par catégorie) est déposé sur la page Mercuriales ; chaque image est posée sur le produit du restaurant qui porte ce nom.
 * Le rapprochement se fait sur le nom du fichier (sans accents, casse, pluriels ni mots vides) : « carotte-jaune.webp »
 * va sur « Carottes jaunes » ou « Carotte jaune bio 5 kg », jamais sur « Carotte violette ».
 * Une photo que le restaurant a mise lui-même (« Mettre ma photo ») n'est jamais remplacée, sauf s'il le demande.
 * Une photo posée par un lot précédent peut être remplacée par un nouveau lot.
 * Chaque fonction : permission, filtrage organization_id, audit pour toute écriture.
 */
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "./audit";
import { MediaError, addMediaUnchecked } from "./media";
import { PHOTO_LOT_MAX_FILES, PHOTO_LOT_TAG, isLotImage, matchPhotoLot, type LotItem } from "./product-photo-lot-rules";

export * from "./product-photo-lot-rules";

const M = schema.mediaAssets;
const I = schema.purchaseItems;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function assertCanSetPhotos(ctx: AccessContext) {
  if (!hasPermission(ctx, "stock.manage")) assertPermission(ctx, "purchases.manage");
}

/** Produits actifs du restaurant et l'origine de leur photo actuelle (aucune, posée par un lot, mise par le restaurant). */
export async function photoLotItems(ctx: AccessContext, dbx: DB = defaultDb): Promise<LotItem[]> {
  assertCanSetPhotos(ctx);
  const items = await dbx.select({ id: I.id, name: I.name }).from(I).where(and(eq(I.organizationId, ctx.organizationId), isNull(I.archivedAt)));
  const photos = await dbx.select({ itemId: M.itemId, tags: M.tags }).from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), isNotNull(M.itemId), isNull(M.archivedAt))).orderBy(desc(M.createdAt));
  const current = new Map<string, "lot" | "restaurant">();
  for (const p of photos) if (p.itemId && !current.has(p.itemId)) current.set(p.itemId, p.tags.includes(PHOTO_LOT_TAG) ? "lot" : "restaurant");
  return items.map((it) => ({ ...it, photo: current.get(it.id) ?? "aucune" }));
}

/** Aperçu : ce que le lot ferait, sans rien écrire (seuls les noms des fichiers sont envoyés). */
export async function planPhotoLot(ctx: AccessContext, files: readonly string[], replaceOwn: boolean, dbx: DB = defaultDb) {
  const list = files.filter(isLotImage).slice(0, PHOTO_LOT_MAX_FILES);
  return matchPhotoLot(list, await photoLotItems(ctx, dbx), replaceOwn);
}

/**
 * Pose les images d'une partie du lot. Le rapprochement est refait ici sur tout le lot (noms de fichiers) : le navigateur
 * n'envoie que des images, jamais l'identifiant du produit, et une photo du restaurant reste protégée côté serveur.
 */
export async function applyPhotoLot(ctx: AccessContext, input: { allFiles: readonly string[]; images: { file: string; bytes: Uint8Array }[]; replaceOwn: boolean }, dbx: DB = defaultDb) {
  assertCanSetPhotos(ctx);
  const plan = new Map((await planPhotoLot(ctx, input.allFiles, input.replaceOwn, dbx)).map((m) => [m.file, m]));
  const placed: { file: string; itemName: string }[] = [];
  const failed: { file: string; reason: string }[] = [];
  for (const img of input.images) {
    const m = plan.get(img.file);
    if (!m || m.status !== "place" || !isUuid(m.itemId)) continue;
    try {
      await dbx.transaction(async (tx) => {
        const [it] = await tx.select({ id: I.id }).from(I).where(and(eq(I.id, m.itemId), eq(I.organizationId, ctx.organizationId), isNull(I.archivedAt)));
        if (!it) throw new MediaError("Produit introuvable.");
        // La photo précédente du produit reste dans la médiathèque, détachée du produit.
        await tx.update(M).set({ itemId: null }).where(and(eq(M.organizationId, ctx.organizationId), eq(M.itemId, it.id)));
        const res = await addMediaUnchecked(tx, ctx, { bytes: img.bytes, title: m.itemName, tags: ["produit", PHOTO_LOT_TAG], source: "produit" });
        await tx.update(M).set({ itemId: it.id, archivedAt: null, createdAt: new Date() }).where(and(eq(M.id, res.id), eq(M.organizationId, ctx.organizationId)));
        await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "product.photo_lot", entityType: "purchase_item", entityId: it.id, after: { mediaId: res.id, file: img.file.slice(0, 200), replaced: m.replaces } });
      });
      placed.push({ file: img.file, itemName: m.itemName });
    } catch (e) {
      if (!(e instanceof MediaError)) console.error("[photos-en-lot]", e);
      failed.push({ file: img.file, reason: e instanceof MediaError ? e.message : "Erreur technique" });
    }
  }
  return { placed, failed };
}
