/**
 * Photos de produits en lot (v0.353, demande du porteur) : un ZIP d'images (une par produit, nommée par produit, rangée
 * par catégorie) est déposé sur la page Mercuriales ; chaque image est posée sur le produit du restaurant qui porte ce nom.
 * Le rapprochement se fait sur le nom du fichier (sans accents, casse, pluriels ni mots vides) : « carotte-jaune.webp »
 * va sur « Carottes jaunes » ou « Carotte jaune bio 5 kg », jamais sur « Carotte violette ».
 * Une photo que le restaurant a mise lui-même (« Mettre ma photo ») n'est jamais remplacée, sauf s'il le demande.
 * Une photo posée par un lot précédent peut être remplacée par un nouveau lot.
 * Chaque fonction : permission, filtrage organization_id, audit pour toute écriture.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { MediaError, addMediaUnchecked } from "@/lib/services/marketing/media";
import {
  PHOTO_LOT_MAX_FILES,
  PHOTO_LOT_TAG,
  isLotImage,
  matchPhotoLot,
  type LotItem,
} from "@/lib/services/purchasing/product-photo-lot-rules";

export * from "@/lib/services/purchasing/product-photo-lot-rules";

const M = schema.mediaAssets;
const I = schema.purchaseItems;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function assertCanSetPhotos(ctx: AccessContext) {
  if (!hasPermission(ctx, "stock.manage")) assertPermission(ctx, "purchases.manage");
}

/** Produits actifs du restaurant et l'origine de leur photo actuelle (aucune, posée par un lot, mise par le restaurant). */
export async function photoLotItems(ctx: AccessContext, dbx: DB = defaultDb): Promise<LotItem[]> {
  assertCanSetPhotos(ctx);
  const items = await dbx
    .select({ id: I.id, name: I.name })
    .from(I)
    .where(and(eq(I.organizationId, ctx.organizationId), isNull(I.archivedAt)));
  const photos = await dbx
    .select({ itemId: M.itemId, tags: M.tags, sha: M.sha256 })
    .from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), isNotNull(M.itemId), isNull(M.archivedAt)))
    .orderBy(desc(M.createdAt));
  const current = new Map<string, { kind: "lot" | "restaurant"; sha: string }>();
  for (const p of photos)
    if (p.itemId && !current.has(p.itemId))
      current.set(p.itemId, { kind: p.tags.includes(PHOTO_LOT_TAG) ? "lot" : "restaurant", sha: p.sha });
  return items.map((it) => ({
    ...it,
    photo: current.get(it.id)?.kind ?? "aucune",
    photoSha: current.get(it.id)?.sha ?? null,
  }));
}

/** Aperçu : ce que le lot ferait, sans rien écrire (seuls les noms des fichiers sont envoyés). */
export async function planPhotoLot(
  ctx: AccessContext,
  files: readonly string[],
  replaceOwn: boolean,
  dbx: DB = defaultDb,
  hashes: Readonly<Record<string, string>> = {},
) {
  const list = files.filter(isLotImage).slice(0, PHOTO_LOT_MAX_FILES);
  const clean = Object.fromEntries(Object.entries(hashes).filter(([, h]) => /^[0-9a-f]{64}$/.test(h)));
  return matchPhotoLot(list, await photoLotItems(ctx, dbx), replaceOwn, clean);
}

/**
 * Pose les images d'une partie du lot. Le rapprochement est refait ici sur tout le lot (noms de fichiers) et une photo du
 * restaurant reste protégée côté serveur. Seule exception : un produit choisi à la main dans l'aperçu (`overrides`,
 * « Changer » ou « Déposer quand même », v0.358), vérifié ici (même organisation, produit actif).
 */
export async function applyPhotoLot(
  ctx: AccessContext,
  input: {
    allFiles: readonly string[];
    images: { file: string; bytes: Uint8Array }[];
    replaceOwn: boolean;
    overrides?: Readonly<Record<string, string>>;
    hashes?: Readonly<Record<string, string>>;
  },
  dbx: DB = defaultDb,
) {
  assertCanSetPhotos(ctx);
  const items = await photoLotItems(ctx, dbx);
  const shaOf = new Map(items.map((it) => [it.id, it.photoSha]));
  const imageSha = new Map(input.images.map((i) => [i.file, createHash("sha256").update(i.bytes).digest("hex")]));
  const plan = new Map(
    (await planPhotoLot(ctx, input.allFiles, input.replaceOwn, dbx, input.hashes ?? {})).map((m) => [m.file, m]),
  );
  // Cible de chaque image du lot entier : d'abord les choix faits à la main, puis le rapprochement ; « skip » = ne pas poser.
  // Un produit ne reçoit qu'une image (jamais de doublon), la première dans cet ordre.
  const owner = new Set<string>();
  const targetOf = new Map<string, { itemId: string; replaces: string }>();
  for (const manual of [true, false]) {
    for (const file of input.allFiles) {
      const chosen = input.overrides?.[file];
      if (chosen === "skip" || targetOf.has(file)) continue;
      const planned = plan.get(file);
      const t = manual
        ? chosen && isUuid(chosen)
          ? { itemId: chosen, replaces: "choix manuel" }
          : null
        : !chosen && planned?.status === "place"
          ? { itemId: planned.itemId, replaces: planned.replaces }
          : null;
      if (!t || owner.has(t.itemId)) continue;
      owner.add(t.itemId);
      targetOf.set(file, t);
    }
  }
  const placed: { file: string; itemName: string }[] = [];
  const failed: { file: string; reason: string }[] = [];
  const skipped: string[] = [];
  for (const img of input.images) {
    const target = targetOf.get(img.file);
    if (!target || !isUuid(target.itemId)) continue;
    // Même image déjà sur ce produit : rien à reposer (doublon).
    if (shaOf.get(target.itemId) && shaOf.get(target.itemId) === imageSha.get(img.file)) {
      skipped.push(img.file);
      continue;
    }
    let itemName = "";
    try {
      await dbx.transaction(async (tx) => {
        const [it] = await tx
          .select({ id: I.id, name: I.name })
          .from(I)
          .where(and(eq(I.id, target.itemId), eq(I.organizationId, ctx.organizationId), isNull(I.archivedAt)));
        if (!it) throw new MediaError("Produit introuvable.", { code: "introuvable" });
        // Même image déjà photo d'un autre produit : on ne la déplace pas (une image = un produit, jamais de doublon).
        const [other] = await tx
          .select({ itemId: M.itemId, name: I.name })
          .from(M)
          .innerJoin(I, eq(I.id, M.itemId))
          .where(
            and(eq(M.organizationId, ctx.organizationId), eq(M.sha256, imageSha.get(img.file)!), isNull(M.archivedAt)),
          );
        if (other && other.itemId !== it.id)
          throw new MediaError(`Cette image est déjà la photo de « ${other.name} ».`);
        // La photo précédente du produit reste dans la médiathèque, détachée du produit.
        await tx
          .update(M)
          .set({ itemId: null })
          .where(and(eq(M.organizationId, ctx.organizationId), eq(M.itemId, it.id)));
        itemName = it.name;
        const res = await addMediaUnchecked(tx, ctx, {
          bytes: img.bytes,
          title: it.name,
          tags: ["produit", PHOTO_LOT_TAG],
          source: "produit",
        });
        await tx
          .update(M)
          .set({ itemId: it.id, archivedAt: null, createdAt: new Date() })
          .where(and(eq(M.id, res.id), eq(M.organizationId, ctx.organizationId)));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "product.photo_lot",
          entityType: "purchase_item",
          entityId: it.id,
          after: { mediaId: res.id, file: img.file.slice(0, 200), replaced: target.replaces },
        });
      });
      placed.push({ file: img.file, itemName });
    } catch (e) {
      if (!(e instanceof MediaError)) console.error("[photos-en-lot]", e);
      failed.push({ file: img.file, reason: e instanceof MediaError ? e.message : "Erreur technique" });
    }
  }
  return { placed, failed, skipped };
}
