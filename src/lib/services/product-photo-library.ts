/**
 * Photothèque ALTAIR des produits (v0.366, demande du porteur du 12/12/2026 : « fait pareille pour les images des produits ») :
 * l'administration ALTAIR dépose une fois ses lots de photos (ZIP, une image par produit, nommée par produit) ; chaque
 * produit de chaque compte dont le nom contient tous les mots d'une photo l'affiche, sans rien copier chez le restaurant.
 * Ordre d'affichage : photo mise par le restaurant (ou par « Photos en lot ») > photothèque ALTAIR > photo trouvée
 * automatiquement (Wikipédia) > illustration.
 * Doublons jamais ajoutés : même image (empreinte) ou même nom (mots triés) qu'une photo déjà dans la photothèque.
 * Écritures : administrateur ALTAIR seulement, journal d'audit. Lecture : tout utilisateur connecté (photos de produits génériques).
 */
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "./audit";
import { sniffMime } from "./employee-space";
import { assertPlatformAdmin } from "./platform";
import { fileProductName, isLotImage, nameWords } from "./product-photo-lot-rules";

const L = schema.productPhotoLibrary;
const M = schema.mediaAssets;
const I = schema.purchaseItems;
const MAX_BYTES = 2 * 1024 * 1024;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Préfixe des photos de la photothèque dans les cartes « produit → photo » (voir `productImage`). */
export const LIBRARY_PREFIX = "lib:";

export const libraryKey = (name: string) => nameWords(name).sort().join(" ");

/** Dossier de catégorie d'une image du ZIP : l'avant-dernier segment (« ALTAIR/fruits-et-legumes/x.webp » → « fruits-et-legumes »). */
export function libraryFolder(path: string) {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2]!.slice(0, 60) : "";
}

export type LibraryEntry = { id: string; words: string[] };

/**
 * Photo de la photothèque pour un produit : celle dont tous les mots sont dans le nom du produit, la plus précise d'abord
 * (moins de mots en plus dans le nom du produit, puis le plus de mots). Deux photos aussi proches : aucune (jamais au hasard).
 */
export function libraryMatch(productName: string, entries: readonly LibraryEntry[]): string | null {
  const words = new Set(nameWords(productName));
  if (!words.size) return null;
  let best: { id: string; extra: number; size: number } | null = null;
  let tie = false;
  for (const e of entries) {
    if (!e.words.length || !e.words.every((w) => words.has(w))) continue;
    const c = { id: e.id, extra: words.size - e.words.length, size: e.words.length };
    if (!best || c.extra < best.extra || (c.extra === best.extra && c.size > best.size)) { best = c; tie = false; }
    else if (c.extra === best.extra && c.size === best.size) tie = true;
  }
  return best && !tie ? best.id : null;
}

/** Index en mémoire (mots de chaque photo), relu après chaque ajout ou retrait et au plus toutes les 5 minutes. */
let index: { at: number; entries: LibraryEntry[] } | null = null;
const INDEX_TTL = 5 * 60_000;
export function forgetLibraryIndex() { index = null; }
async function libraryIndex(dbx: DB): Promise<LibraryEntry[]> {
  if (index && Date.now() - index.at < INDEX_TTL) return index.entries;
  const rows = await dbx.select({ id: L.id, key: L.nameKey }).from(L);
  index = { at: Date.now(), entries: rows.map((r) => ({ id: r.id, words: r.key.split(" ").filter(Boolean) })) };
  return index.entries;
}

/**
 * Photo affichée pour chaque produit (v0.366) : celle du restaurant (identifiant de la médiathèque), sinon celle de la
 * photothèque ALTAIR (`lib:<id>`). Sans `itemIds`, tous les produits de l'organisation. Filtré par organization_id.
 */
export async function itemDisplayPhotos(ctx: AccessContext, itemIds?: readonly string[], dbx: DB = defaultDb): Promise<Map<string, string>> {
  if (!["purchases.view", "stock.view", "recipes.view", "marketing.view"].some((p) => hasPermission(ctx, p as Parameters<typeof hasPermission>[1]))) return new Map();
  const ids = itemIds?.filter(isUuid);
  if (ids && !ids.length) return new Map();
  const [own, items, entries] = await Promise.all([
    dbx.select({ id: M.id, itemId: M.itemId, at: M.createdAt }).from(M)
      .where(and(eq(M.organizationId, ctx.organizationId), ids ? inArray(M.itemId, ids) : isNotNull(M.itemId), isNull(M.archivedAt))),
    dbx.select({ id: I.id, name: I.name }).from(I).where(and(eq(I.organizationId, ctx.organizationId), ids ? inArray(I.id, ids) : isNull(I.archivedAt))),
    libraryIndex(dbx),
  ]);
  const out = new Map<string, string>();
  const latest = new Map<string, Date>();
  for (const r of own) if (r.itemId && (!latest.has(r.itemId) || r.at > latest.get(r.itemId)!)) { latest.set(r.itemId, r.at); out.set(r.itemId, r.id); }
  if (entries.length) for (const it of items) {
    if (out.has(it.id)) continue;
    const lib = libraryMatch(it.name, entries);
    if (lib) out.set(it.id, `${LIBRARY_PREFIX}${lib}`);
  }
  return out;
}

/** Image de la photothèque (route `/produits/phototheque/<id>`). */
export async function readLibraryPhoto(id: string, dbx: DB = defaultDb) {
  if (!isUuid(id)) return null;
  const [r] = await dbx.select({ mime: L.mime, data: L.data }).from(L).where(eq(L.id, id));
  return r ?? null;
}

export type LibraryAddResult = { added: string[]; duplicates: { file: string; reason: string }[]; failed: { file: string; reason: string }[] };

/** Ajoute des images à la photothèque (administrateur ALTAIR). Doublon (même image ou même nom) : pas ajouté. */
export async function addLibraryPhotos(adminUserId: string, images: { file: string; bytes: Uint8Array }[], dbx: DB = defaultDb): Promise<LibraryAddResult> {
  await assertPlatformAdmin(adminUserId, dbx);
  const res: LibraryAddResult = { added: [], duplicates: [], failed: [] };
  for (const img of images) {
    const file = img.file.slice(0, 300);
    if (!isLotImage(file)) { res.failed.push({ file, reason: "Ce n'est pas une image WebP, JPEG ou PNG." }); continue; }
    const name = fileProductName(file).slice(0, 120);
    const key = libraryKey(name);
    const mime = sniffMime(img.bytes);
    if (!key) { res.failed.push({ file, reason: "Nom de fichier sans nom de produit." }); continue; }
    if (!mime || !["image/jpeg", "image/png", "image/webp"].includes(mime)) { res.failed.push({ file, reason: "Image illisible (WebP, JPEG ou PNG)." }); continue; }
    if (img.bytes.length > MAX_BYTES) { res.failed.push({ file, reason: "Image trop lourde : 2 Mo au maximum." }); continue; }
    const sha = createHash("sha256").update(img.bytes).digest("hex");
    const [same] = await dbx.select({ name: L.name, sha: L.sha256 }).from(L).where(eq(L.nameKey, key));
    const [twin] = same ? [] : await dbx.select({ name: L.name }).from(L).where(eq(L.sha256, sha));
    if (same || twin) { res.duplicates.push({ file, reason: same ? `déjà dans la photothèque (« ${same.name} »)` : `même image que « ${twin!.name} »` }); continue; }
    await dbx.transaction(async (tx) => {
      const [r] = await tx.insert(L).values({ name, nameKey: key, folder: libraryFolder(file), mime, data: Buffer.from(img.bytes), size: img.bytes.length, sha256: sha, createdBy: adminUserId })
        .onConflictDoNothing().returning({ id: L.id });
      if (!r) { res.duplicates.push({ file, reason: "déjà dans la photothèque" }); return; }
      await writeAudit(tx, { organizationId: null, userId: adminUserId, action: "platform.product_photo_add", entityType: "product_photo_library", entityId: r.id, after: { name, folder: libraryFolder(file) } });
      res.added.push(file);
    });
  }
  if (res.added.length) forgetLibraryIndex();
  return res;
}

/** Photos de la photothèque, rangées par dossier puis par nom (administrateur ALTAIR). */
export async function listLibrary(adminUserId: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx.select({ id: L.id, name: L.name, folder: L.folder, size: L.size, createdAt: L.createdAt }).from(L).orderBy(asc(L.folder), asc(L.name));
}

/** Retire une photo de la photothèque (elle disparaît des produits qui l'affichaient ; la photo du restaurant n'est pas touchée). */
export async function deleteLibraryPhoto(adminUserId: string, id: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!isUuid(id)) return false;
  const done = await dbx.transaction(async (tx) => {
    const [r] = await tx.delete(L).where(eq(L.id, id)).returning({ name: L.name });
    if (r) await writeAudit(tx, { organizationId: null, userId: adminUserId, action: "platform.product_photo_delete", entityType: "product_photo_library", entityId: id, before: { name: r.name } });
    return !!r;
  });
  if (done) forgetLibraryIndex();
  return done;
}
