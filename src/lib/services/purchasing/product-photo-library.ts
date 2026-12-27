/**
 * Photothèque ALTAIR des produits (v0.366, demande du porteur du 12/12/2026 : « fait pareille pour les images des produits ») :
 * l'administration ALTAIR dépose une fois ses lots de photos (ZIP, une image par produit, nommée par produit) ; chaque
 * produit de chaque compte dont le nom contient tous les mots d'une photo l'affiche, sans rien copier chez le restaurant.
 * Ordre d'affichage : photo mise par le restaurant (ou par « Photos en lot ») > photothèque ALTAIR > photo trouvée
 * automatiquement (Wikipédia) > illustration.
 * Doublons jamais ajoutés : même image (empreinte) ou même nom (mots triés) qu'une photo déjà dans la photothèque.
 * Écritures : administrateur ALTAIR seulement, journal d'audit. Lecture : tout utilisateur connecté (photos de produits génériques).
 */
import { uneLigne } from "@/lib/platform/texte";
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import {
  LIBRARY_PHOTO_MAX_BYTES,
  LIBRARY_PHOTO_TOO_HEAVY,
  fileProductName,
  isLotImage,
  nameWords,
} from "@/lib/services/purchasing/product-photo-lot-rules";
import { DomainError } from "@/lib/errors";

const L = schema.productPhotoLibrary;
const F = schema.productPhotoFolders;
const M = schema.mediaAssets;
const I = schema.purchaseItems;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Bibliothèque commune à tous les restaurants : écrite par l'administration ALTAIR seule, hors isolation (scripts/db-roles.ts). */
const ecrire = <T>(dbx: DB, geste: (tx: Tx) => Promise<T>) => withoutTenant(() => dbx.transaction(geste));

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
 * Photo de la photothèque pour un produit : celle dont tous les mots (du nom ou d'un autre nom, v0.440) sont dans le nom du produit, la plus précise d'abord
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
    if (!best || c.extra < best.extra || (c.extra === best.extra && c.size > best.size)) {
      best = c;
      tie = false;
    } else if (c.extra === best.extra && c.size === best.size && c.id !== best.id) tie = true;
  }
  return best && !tie ? best.id : null;
}

/** Entrées de rapprochement d'une photo : son nom, puis chacun de ses autres noms (v0.440). */
export function libraryEntries(
  rows: readonly { id: string; key: string; aliases?: readonly string[] | null }[],
): LibraryEntry[] {
  const out: LibraryEntry[] = [];
  for (const r of rows) {
    out.push({ id: r.id, words: r.key.split(" ").filter(Boolean) });
    for (const a of r.aliases ?? []) {
      const w = nameWords(a);
      if (w.length) out.push({ id: r.id, words: w });
    }
  }
  return out;
}

/**
 * Index en mémoire (mots de chaque photo). Le serveur tourne en plusieurs processus : une photo supprimée, renommée ou déplacée
 * dans l'un ne l'était pas dans les autres pendant 5 minutes, d'où des photos cassées (bug porteur 14/12). Chaque lecture compare
 * maintenant une empreinte légère de la photothèque (sans lire les images) et relit l'index dès qu'elle change.
 */
let index: { key: string; entries: LibraryEntry[] } | null = null;
export function forgetLibraryIndex() {
  index = null;
}
async function libraryIndex(dbx: DB): Promise<LibraryEntry[]> {
  const [fp] = await dbx
    .select({
      n: sql<number>`count(*)::int`,
      h: sql<string>`coalesce(sum(hashtext(${L.id}::text || ${L.nameKey} || array_to_string(${L.aliases}, '|'))), 0)::text`,
    })
    .from(L);
  const key = `${fp?.n ?? 0}:${fp?.h ?? "0"}`;
  if (index && index.key === key) return index.entries;
  const rows = await dbx.select({ id: L.id, key: L.nameKey, aliases: L.aliases }).from(L);
  index = { key, entries: libraryEntries(rows) };
  return index.entries;
}

/**
 * Photo affichée pour chaque produit (v0.366) : celle du restaurant (identifiant de la médiathèque), sinon celle de la
 * photothèque ALTAIR (`lib:<id>`). Sans `itemIds`, tous les produits de l'organisation. Filtré par organization_id.
 */
export async function itemDisplayPhotos(
  ctx: AccessContext,
  itemIds?: readonly string[],
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  if (
    !["purchases.view", "stock.view", "recipes.view", "marketing.view"].some((p) =>
      hasPermission(ctx, p as Parameters<typeof hasPermission>[1]),
    )
  )
    return new Map();
  const ids = itemIds?.filter(isUuid);
  if (ids && !ids.length) return new Map();
  const [own, items, entries] = await Promise.all([
    dbx
      .select({ id: M.id, itemId: M.itemId, at: M.createdAt })
      .from(M)
      .where(
        and(
          eq(M.organizationId, ctx.organizationId),
          ids ? inArray(M.itemId, ids) : isNotNull(M.itemId),
          isNull(M.archivedAt),
        ),
      ),
    dbx
      .select({ id: I.id, name: I.name })
      .from(I)
      .where(and(eq(I.organizationId, ctx.organizationId), ids ? inArray(I.id, ids) : isNull(I.archivedAt))),
    libraryIndex(dbx),
  ]);
  const out = new Map<string, string>();
  const latest = new Map<string, Date>();
  for (const r of own)
    if (r.itemId && (!latest.has(r.itemId) || r.at > latest.get(r.itemId)!)) {
      latest.set(r.itemId, r.at);
      out.set(r.itemId, r.id);
    }
  if (entries.length)
    for (const it of items) {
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

export type LibraryAddResult = {
  added: string[];
  duplicates: { file: string; reason: string }[];
  failed: { file: string; reason: string }[];
};

/** Ajoute des images à la photothèque (administrateur ALTAIR). Doublon (même image ou même nom) : pas ajouté. */
export async function addLibraryPhotos(
  adminUserId: string,
  images: { file: string; bytes: Uint8Array }[],
  dbx: DB = defaultDb,
): Promise<LibraryAddResult> {
  await assertPlatformAdmin(adminUserId, dbx);
  const res: LibraryAddResult = { added: [], duplicates: [], failed: [] };
  const connus = images.length ? await listLibraryFolders(adminUserId, dbx) : [];
  // Un dossier du ZIP rejoint la catégorie du même nom, quels que soient ses accents, ses espaces ou ses majuscules : « Fruits
  // et légumes » ouvrait une deuxième catégorie à côté de celle créée à l'écran (C14-122).
  const rangement = (brut: string): { folder: string; label?: string } => {
    const label = cleanLabel(brut);
    const cle = folderKey(label);
    if (!cle) return { folder: "" };
    const connu =
      connus.find((c) => c.folder === brut) ??
      connus.find((c) => c.folder && (folderKey(c.folder) === cle || folderKey(c.label) === cle));
    if (connu) return { folder: connu.folder };
    return label === cle ? { folder: cle } : { folder: cle, label };
  };
  for (const img of images) {
    const file = img.file.slice(-300); // la fin : c'est là que sont le nom et l'extension
    if (!isLotImage(file)) {
      res.failed.push({ file, reason: "Ce n'est pas une image WebP, JPEG ou PNG." });
      continue;
    }
    const name = uneLigne(fileProductName(file)).slice(0, 120);
    const key = libraryKey(name);
    const mime = sniffMime(img.bytes);
    if (!key) {
      res.failed.push({ file, reason: "Nom de fichier sans nom de produit." });
      continue;
    }
    if (!mime || !["image/jpeg", "image/png", "image/webp"].includes(mime)) {
      res.failed.push({ file, reason: "Image illisible (WebP, JPEG ou PNG)." });
      continue;
    }
    if (img.bytes.length > LIBRARY_PHOTO_MAX_BYTES) {
      res.failed.push({ file, reason: LIBRARY_PHOTO_TOO_HEAVY });
      continue;
    }
    const sha = createHash("sha256").update(img.bytes).digest("hex");
    const [same] = await dbx.select({ name: L.name, sha: L.sha256 }).from(L).where(eq(L.nameKey, key));
    // Déjà un autre nom d'une photo : les deux conviendraient au même produit, et aucune ne s'afficherait plus (C14-077).
    const alias = same
      ? undefined
      : (
          await dbx
            .select({ name: L.name, aliases: L.aliases })
            .from(L)
            .where(sql`cardinality(${L.aliases}) > 0`)
        ).find((o) => o.aliases.some((a) => libraryKey(a) === key));
    if (alias) {
      res.duplicates.push({ file, reason: `déjà un autre nom de la photo « ${alias.name} »` });
      continue;
    }
    const [twin] = same ? [] : await dbx.select({ name: L.name }).from(L).where(eq(L.sha256, sha));
    if (same || twin) {
      res.duplicates.push({
        file,
        reason: same ? `déjà dans la photothèque (« ${same.name} »)` : `même image que « ${twin!.name} »`,
      });
      continue;
    }
    const dossier = rangement(libraryFolder(file));
    await ecrire(dbx, async (tx) => {
      const [r] = await tx
        .insert(L)
        .values({
          name,
          nameKey: key,
          folder: dossier.folder,
          mime,
          data: Buffer.from(img.bytes),
          size: img.bytes.length,
          sha256: sha,
          createdBy: adminUserId,
        })
        .onConflictDoNothing()
        .returning({ id: L.id });
      if (!r) {
        res.duplicates.push({ file, reason: "déjà dans la photothèque" });
        return;
      }
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.product_photo_add",
        entityType: "product_photo_library",
        entityId: r.id,
        after: { name, folder: dossier.folder },
      });
      // Nouvelle catégorie : son nom garde les accents du dossier (« Crèmes glacées », pas « Cremes glacees »).
      if (dossier.label)
        await tx
          .insert(F)
          .values(dossier as { folder: string; label: string })
          .onConflictDoNothing();
      res.added.push(file);
    });
  }
  if (res.added.length) forgetLibraryIndex();
  return res;
}

/** Photos de la photothèque, rangées par dossier puis par nom (administrateur ALTAIR). */
export async function listLibrary(adminUserId: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx
    .select({ id: L.id, name: L.name, folder: L.folder, aliases: L.aliases, size: L.size, createdAt: L.createdAt })
    .from(L)
    .orderBy(asc(L.folder), asc(L.name));
}

/** Retire une photo de la photothèque (elle disparaît des produits qui l'affichaient ; la photo du restaurant n'est pas touchée). */
export async function deleteLibraryPhoto(adminUserId: string, id: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!isUuid(id)) return false;
  const done = await ecrire(dbx, async (tx) => {
    const [r] = await tx.delete(L).where(eq(L.id, id)).returning({ name: L.name });
    if (r)
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.product_photo_delete",
        entityType: "product_photo_library",
        entityId: id,
        before: { name: r.name },
      });
    return !!r;
  });
  if (done) forgetLibraryIndex();
  return done;
}

// ——— Gestion de la photothèque (v0.440, demande du porteur du 14/12/2026) ———
// Déplacer une ou plusieurs photos vers une autre catégorie, créer, renommer ou supprimer produits et catégories, ajouter
// d'autres noms à une photo. Administrateur ALTAIR seulement, journal d'audit à chaque écriture. Rien n'est copié chez les
// restaurants : le rapprochement par le nom reste fait à l'affichage, la photo mise par un restaurant passe toujours avant.

export class LibraryError extends DomainError {}

const MAX_ALIASES = 20;
const cleanLabel = (v: string) => uneLigne(v).slice(0, 60);
/** Clé d'une catégorie tirée de son nom : « Fruits et légumes » → « fruits-et-legumes » (comme les dossiers du ZIP). */
export function folderKey(label: string) {
  return label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}
/** Nom affiché d'un dossier sans nom enregistré : « fruits-et-legumes » → « Fruits et legumes ». */
export const defaultFolderLabel = (f: string) =>
  f ? f.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Sans catégorie";

/** Autres noms saisis (séparés par des virgules ou des retours à la ligne), sans doublon ni nom vide. */
export function parseAliases(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of raw.split(/[,;\n]+/)) {
    const v = uneLigne(a).slice(0, 120);
    const k = libraryKey(v);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out.slice(0, MAX_ALIASES);
}

export type LibraryFolder = { folder: string; label: string; count: number };

/** Catégories de la photothèque : celles créées ici (même vides) et celles des photos, « Sans catégorie » en dernier. */
export async function listLibraryFolders(adminUserId: string, dbx: DB = defaultDb): Promise<LibraryFolder[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const [named, counts] = await Promise.all([
    dbx.select({ folder: F.folder, label: F.label }).from(F),
    dbx
      .select({ folder: L.folder, n: sql<number>`count(*)::int` })
      .from(L)
      .groupBy(L.folder),
  ]);
  const map = new Map<string, LibraryFolder>();
  for (const r of named) map.set(r.folder, { folder: r.folder, label: r.label, count: 0 });
  for (const r of counts) {
    const e = map.get(r.folder) ?? { folder: r.folder, label: defaultFolderLabel(r.folder), count: 0 };
    e.count = r.n;
    map.set(r.folder, e);
  }
  return [...map.values()].sort((a, b) =>
    a.folder === "" ? 1 : b.folder === "" ? -1 : a.label.localeCompare(b.label, "fr"),
  );
}

/**
 * La catégorie d'arrivée existe encore (créée ici, ou portée par une photo). Une page restée ouverte pouvait ranger des photos
 * dans une catégorie supprimée entre-temps, qui réapparaissait alors toute seule (C14-080). « Sans catégorie » (vide) convient.
 */
async function requireFolder(dbx: Pick<DB, "select">, folder: string) {
  if (!folder) return;
  const [named] = await dbx.select({ f: F.folder }).from(F).where(eq(F.folder, folder)).limit(1);
  if (named) return;
  const [used] = await dbx.select({ f: L.folder }).from(L).where(eq(L.folder, folder)).limit(1);
  if (!used)
    throw new LibraryError("Cette catégorie n'existe plus : choisissez-en une autre. Rien n'a été modifié.", {
      code: "introuvable",
    });
}

/** Une catégorie venue d'un ZIP reste dans la liste, vide, quand sa dernière photo part ailleurs : on peut y revenir (C14-080). */
async function keepFolders(tx: Pick<DB, "select" | "selectDistinct" | "insert">, ids: readonly string[]) {
  const from = await tx
    .selectDistinct({ folder: L.folder })
    .from(L)
    .where(inArray(L.id, [...ids]));
  const rows = from.filter((r) => r.folder).map((r) => ({ folder: r.folder, label: defaultFolderLabel(r.folder) }));
  if (rows.length) await tx.insert(F).values(rows).onConflictDoNothing();
}

/** Crée une catégorie vide. Nom déjà pris (même clé) : refusé. */
export async function createLibraryFolder(adminUserId: string, rawLabel: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const label = cleanLabel(rawLabel);
  const folder = folderKey(label);
  if (!folder) throw new LibraryError("Donnez un nom à la catégorie.");
  const [inUse] = await dbx.select({ id: L.id }).from(L).where(eq(L.folder, folder)).limit(1);
  return ecrire(dbx, async (tx) => {
    const [r] = await tx.insert(F).values({ folder, label }).onConflictDoNothing().returning({ folder: F.folder });
    if (!r || inUse) throw new LibraryError(`La catégorie « ${label} » existe déjà.`);
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.product_photo_folder_create",
      entityType: "product_photo_folders",
      entityId: null,
      after: { folder, label },
    });
    return folder;
  });
}

/** Renomme une catégorie (son nom affiché ; les photos restent rangées dedans). */
export async function renameLibraryFolder(adminUserId: string, folder: string, rawLabel: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const label = cleanLabel(rawLabel);
  if (!label) throw new LibraryError("Donnez un nom à la catégorie.");
  if (!folder) throw new LibraryError("« Sans catégorie » ne se renomme pas.");
  const others = await listLibraryFolders(adminUserId, dbx);
  if (!others.some((o) => o.folder === folder))
    throw new LibraryError("Catégorie introuvable.", { code: "introuvable" });
  if (others.some((o) => o.folder !== folder && folderKey(o.label) === folderKey(label)))
    throw new LibraryError(`La catégorie « ${label} » existe déjà.`);
  await ecrire(dbx, async (tx) => {
    const [before] = await tx.select({ label: F.label }).from(F).where(eq(F.folder, folder));
    await tx.insert(F).values({ folder, label }).onConflictDoUpdate({ target: F.folder, set: { label } });
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.product_photo_folder_rename",
      entityType: "product_photo_folders",
      entityId: null,
      before: { folder, label: before?.label ?? defaultFolderLabel(folder) },
      after: { folder, label },
    });
  });
}

/** Supprime une catégorie : ses photos vont dans `moveTo` (une autre catégorie, ou « Sans catégorie »), jamais perdues. */
export async function deleteLibraryFolder(adminUserId: string, folder: string, moveTo: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!folder) throw new LibraryError("« Sans catégorie » ne se supprime pas.");
  if (moveTo === folder) throw new LibraryError("Choisissez une autre catégorie pour ses photos.");
  return ecrire(dbx, async (tx) => {
    await requireFolder(tx, moveTo);
    const [old] = await tx.select({ label: F.label }).from(F).where(eq(F.folder, folder));
    const moved = await tx.update(L).set({ folder: moveTo }).where(eq(L.folder, folder)).returning({ id: L.id });
    await tx.delete(F).where(eq(F.folder, folder));
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.product_photo_folder_delete",
      entityType: "product_photo_folders",
      entityId: null,
      before: { folder, label: old?.label ?? defaultFolderLabel(folder) },
      after: { moveTo, moved: moved.length },
    });
    return moved.length;
  });
}

/** Range une ou plusieurs photos dans une catégorie existante. */
export async function moveLibraryPhotos(
  adminUserId: string,
  ids: readonly string[],
  folder: string,
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  const list = [...new Set(ids.filter(isUuid))];
  if (!list.length) throw new LibraryError("Cochez au moins une photo.");
  const target = folder.slice(0, 60);
  return ecrire(dbx, async (tx) => {
    await requireFolder(tx, target);
    await keepFolders(tx, list);
    const moved = await tx.update(L).set({ folder: target }).where(inArray(L.id, list)).returning({ id: L.id });
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.product_photo_move",
      entityType: "product_photo_library",
      entityId: null,
      after: { folder: target, ids: moved.map((m) => m.id) },
    });
    return moved.length;
  });
}

/** Retire une ou plusieurs photos (les produits qui les affichaient reviennent à la photo automatique). */
export async function deleteLibraryPhotos(adminUserId: string, ids: readonly string[], dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const list = [...new Set(ids.filter(isUuid))];
  if (!list.length) throw new LibraryError("Cochez au moins une photo.");
  const n = await ecrire(dbx, async (tx) => {
    const gone = await tx.delete(L).where(inArray(L.id, list)).returning({ id: L.id, name: L.name });
    for (const r of gone)
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.product_photo_delete",
        entityType: "product_photo_library",
        entityId: r.id,
        before: { name: r.name },
      });
    return gone.length;
  });
  if (n) forgetLibraryIndex();
  return n;
}

/**
 * Modifie une photo : nom, autres noms, catégorie. Un nom (ou autre nom) déjà porté par une autre photo est refusé :
 * deux photos pour le même produit ne s'afficheraient jamais (règle « jamais au hasard »).
 */
export async function updateLibraryPhoto(
  adminUserId: string,
  id: string,
  input: { name: string; aliases: string; folder: string },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!isUuid(id)) throw new LibraryError("Photo introuvable.", { code: "introuvable" });
  const name = uneLigne(input.name).slice(0, 120);
  const key = libraryKey(name);
  if (!key) throw new LibraryError("Donnez le nom du produit.");
  if (input.aliases.split(/[,;\n]+/).filter((a) => libraryKey(a)).length > MAX_ALIASES)
    throw new LibraryError(`${MAX_ALIASES} autres noms au plus par photo : retirez-en, rien n'a été enregistré.`);
  await requireFolder(dbx, input.folder.slice(0, 60));
  const aliases = parseAliases(input.aliases).filter((a) => libraryKey(a) !== key);
  const others = await dbx.select({ id: L.id, name: L.name, key: L.nameKey, aliases: L.aliases }).from(L);
  const me = others.find((o) => o.id === id);
  if (!me) throw new LibraryError("Photo introuvable.", { code: "introuvable" });
  const taken = new Map<string, string>();
  for (const o of others)
    if (o.id !== id) {
      taken.set(o.key, o.name);
      for (const a of o.aliases) taken.set(libraryKey(a), o.name);
    }
  for (const n of [name, ...aliases]) {
    const owner = taken.get(libraryKey(n));
    if (owner) throw new LibraryError(`« ${n} » est déjà le nom de la photo « ${owner} ».`);
  }
  await ecrire(dbx, async (tx) => {
    await keepFolders(tx, [id]);
    await tx
      .update(L)
      .set({ name, nameKey: key, aliases, folder: input.folder.slice(0, 60) })
      .where(eq(L.id, id));
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.product_photo_update",
      entityType: "product_photo_library",
      entityId: id,
      before: { name: me.name, aliases: me.aliases },
      after: { name, aliases, folder: input.folder },
    });
  });
  forgetLibraryIndex();
}

/** Ajoute une photo de produit à la main : nom et catégorie choisis (même contrôle de doublon que le ZIP). */
export async function addLibraryProduct(
  adminUserId: string,
  input: { name: string; folder: string; bytes: Uint8Array },
  dbx: DB = defaultDb,
) {
  const name = uneLigne(input.name).replace(/[\\/]/g, " ").slice(0, 120);
  if (!libraryKey(name)) throw new LibraryError("Donnez le nom du produit.");
  await assertPlatformAdmin(adminUserId, dbx);
  await requireFolder(dbx, input.folder);
  const mime = sniffMime(input.bytes);
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  const path = `${input.folder ? `${input.folder}/` : ""}${name}.${ext}`;
  const r = await addLibraryPhotos(adminUserId, [{ file: path, bytes: input.bytes }], dbx);
  if (r.added.length) return;
  throw new LibraryError(
    r.duplicates[0] ? `Pas ajoutée : ${r.duplicates[0].reason}.` : (r.failed[0]?.reason ?? "Photo non ajoutée."),
  );
}

export type MissingPhoto = { name: string; restaurants: number; products: number };

/**
 * Produits des restaurants encore sans photo (ni la leur, ni la photothèque), regroupés par nom, les plus fréquents
 * d'abord : la liste des photos à ajouter en priorité. Traverse volontairement tous les comptes (hors démonstration),
 * d'où `withoutTenant` ; seuls des noms de produits génériques et des nombres sortent, jamais un nom de restaurant.
 */
export async function missingLibraryPhotos(
  adminUserId: string,
  limit = 30,
  dbx: DB = defaultDb,
): Promise<{ total: number; covered: number; top: MissingPhoto[] }> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const O = schema.organizations;
    const [items, own, entries] = await Promise.all([
      dbx
        .select({ id: I.id, org: I.organizationId, name: I.name })
        .from(I)
        .innerJoin(O, eq(O.id, I.organizationId))
        .where(and(isNull(I.archivedAt), eq(O.isDemo, false))),
      dbx
        .selectDistinct({ itemId: M.itemId })
        .from(M)
        .where(and(isNotNull(M.itemId), isNull(M.archivedAt))),
      libraryIndex(dbx),
    ]);
    const withOwn = new Set(own.map((r) => r.itemId));
    const groups = new Map<string, { name: string; orgs: Set<string>; products: number }>();
    let covered = 0;
    for (const it of items) {
      if (withOwn.has(it.id) || libraryMatch(it.name, entries)) {
        covered++;
        continue;
      }
      const k = libraryKey(it.name);
      if (!k) continue;
      const g = groups.get(k) ?? { name: cleanLabel(it.name), orgs: new Set<string>(), products: 0 };
      g.orgs.add(it.org);
      g.products++;
      groups.set(k, g);
    }
    const top = [...groups.values()]
      .map((g) => ({ name: g.name, restaurants: g.orgs.size, products: g.products }))
      .sort((a, b) => b.restaurants - a.restaurants || b.products - a.products || a.name.localeCompare(b.name, "fr"))
      .slice(0, limit);
    return { total: items.length, covered, top };
  });
}
