/**
 * Catégories (familles) de produits propres à chaque restaurant (v0.356, demande du porteur du 12/12/2026) : ordre des pastilles,
 * nom, icône choisie ou image importée. Depuis la v0.336 chaque restaurant gère lui-même ses achats : ces réglages appartiennent
 * à son compte (organisation), comme ses produits, et s'appliquent partout où les familles s'affichent (Commander, Mercuriales).
 * Renommer une catégorie renomme la famille de tous ses produits.
 * v0.366 (demande du porteur du 12/12/2026) : ajouter une catégorie (vide, elle existe par sa seule ligne de réglage) et en supprimer
 * une en déplaçant ses produits vers la catégorie choisie (aucun produit perdu).
 * Droits : voir = `purchases.view` ou `stock.view` ; modifier = `stock.manage` ou `purchases.manage` (comme la photo d'un produit).
 * Chaque fonction : permission, filtrage organization_id, audit pour toute écriture.
 */
import { and, eq, inArray, isNotNull, isNull, max } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { familyKey } from "@/lib/purchasing/product-images";
import { isFamilyIconChoice } from "@/lib/purchasing/family-icons";
import {
  FAMILY_IMAGE_MAX_BYTES,
  NO_FAMILY,
  cleanFamilyName,
  type FamilySettings,
} from "@/lib/purchasing/family-settings";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export class FamilySettingsError extends DomainError {}
const F = () => schema.purchaseFamilies;
const I = () => schema.purchaseItems;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Une image de catégorie ne dépasse pas ce côté (le navigateur la ramène à 128 px avant l'envoi). */
const MAX_SIDE = 256;

const canView = (ctx: AccessContext) => hasPermission(ctx, "purchases.view") || hasPermission(ctx, "stock.view");
function assertManage(ctx: AccessContext) {
  if (!hasPermission(ctx, "stock.manage")) assertPermission(ctx, "purchases.manage");
}

/** Réglages des catégories du restaurant (sans les images). Vide pour qui ne voit pas les achats. */
export async function listFamilySettings(ctx: AccessContext, dbx: DB = defaultDb): Promise<FamilySettings> {
  if (!canView(ctx)) return {};
  const rows = await dbx
    .select({
      id: F().id,
      key: F().familyKey,
      family: F().family,
      position: F().position,
      icon: F().icon,
      mime: F().imageMime,
      updatedAt: F().updatedAt,
    })
    .from(F())
    .where(eq(F().organizationId, ctx.organizationId));
  return Object.fromEntries(
    rows.map((r) => [
      r.key,
      {
        id: r.id,
        family: r.family,
        position: r.position,
        icon: r.icon && isFamilyIconChoice(r.icon) ? r.icon : null,
        imageVersion: r.mime ? String(r.updatedAt.getTime()) : null,
      },
    ]),
  );
}

/** Catégories portées par les produits du restaurant (non archivés), avec leur nombre de produits. */
export async function listProductFamilies(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<{ family: string; count: number }[]> {
  if (!canView(ctx)) throw new PermissionDeniedError("purchases.view");
  const rows = await dbx
    .select({ family: I().family })
    .from(I())
    .where(and(eq(I().organizationId, ctx.organizationId), isNull(I().archivedAt), isNotNull(I().family)));
  const count = new Map<string, number>();
  for (const r of rows) if (r.family) count.set(r.family, (count.get(r.family) ?? 0) + 1);
  // Catégories ajoutées sans produit (v0.366) : elles existent par leur seule ligne de réglage.
  const keys = new Set([...count.keys()].map(familyKey));
  const own = await dbx
    .select({ family: F().family, key: F().familyKey })
    .from(F())
    .where(eq(F().organizationId, ctx.organizationId));
  for (const r of own)
    if (!keys.has(r.key)) {
      keys.add(r.key);
      count.set(r.family, 0);
    }
  return [...count].map(([family, n]) => ({ family, count: n }));
}

/** Image importée d'une catégorie, pour la route qui la sert. */
export async function readFamilyImage(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  if (!canView(ctx)) throw new PermissionDeniedError("purchases.view");
  if (!isUuid(id)) throw new FamilySettingsError("Image introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({ image: F().image, mime: F().imageMime })
    .from(F())
    .where(and(eq(F().id, id), eq(F().organizationId, ctx.organizationId)));
  if (!r?.image || !r.mime) throw new FamilySettingsError("Image introuvable.", { code: "introuvable" });
  return { data: r.image, mime: r.mime };
}

/** Familles du restaurant dont la clé est `key` (« Crèmerie » et « cremerie » ne font qu'une catégorie). */
async function familiesWithKey(tx: Tx | DB, ctx: AccessContext, key: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ family: I().family })
    .from(I())
    .where(and(eq(I().organizationId, ctx.organizationId), isNotNull(I().family)));
  return rows.map((r) => r.family!).filter((f) => familyKey(f) === key);
}

/** Catégorie ajoutée sans produit (v0.366) : son nom, sinon null. */
async function emptyFamily(tx: Tx | DB, ctx: AccessContext, key: string): Promise<string | null> {
  const [r] = await tx
    .select({ family: F().family })
    .from(F())
    .where(and(eq(F().organizationId, ctx.organizationId), eq(F().familyKey, key)));
  return r?.family ?? null;
}

async function requireFamily(
  tx: Tx | DB,
  ctx: AccessContext,
  family: string,
): Promise<{ key: string; names: string[] }> {
  const key = familyKey(family ?? "");
  if (!key || family === NO_FAMILY) throw new FamilySettingsError("Catégorie inconnue.");
  const names = await familiesWithKey(tx, ctx, key);
  if (!names.length) {
    const own = await emptyFamily(tx, ctx, key);
    if (!own) throw new FamilySettingsError("Catégorie inconnue.");
    return { key, names: [own] };
  }
  return { key, names };
}

async function upsert(
  tx: Tx,
  ctx: AccessContext,
  key: string,
  family: string,
  set: Partial<typeof schema.purchaseFamilies.$inferInsert>,
) {
  const [before] = await tx
    .select({ id: F().id, family: F().family, position: F().position, icon: F().icon, mime: F().imageMime })
    .from(F())
    .where(and(eq(F().organizationId, ctx.organizationId), eq(F().familyKey, key)));
  const now = new Date();
  if (before)
    await tx
      .update(F())
      .set({ ...set, updatedBy: ctx.userId, updatedAt: now })
      .where(and(eq(F().id, before.id), eq(F().organizationId, ctx.organizationId)));
  else
    await tx.insert(F()).values({
      organizationId: ctx.organizationId,
      familyKey: key,
      family,
      ...set,
      updatedBy: ctx.userId,
      updatedAt: now,
    });
  return before ?? null;
}

/** Range les catégories dans l'ordre donné (pastilles de gauche à droite). Les noms inconnus sont ignorés. */
export async function saveFamilyOrder(ctx: AccessContext, order: readonly string[], dbx: DB = defaultDb) {
  assertManage(ctx);
  const list = order.filter((f) => typeof f === "string" && f !== NO_FAMILY).slice(0, 200);
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .selectDistinct({ family: I().family })
      .from(I())
      .where(and(eq(I().organizationId, ctx.organizationId), isNotNull(I().family)));
    const own = await tx.select({ key: F().familyKey }).from(F()).where(eq(F().organizationId, ctx.organizationId));
    const known = new Set([...rows.map((r) => familyKey(r.family!)), ...own.map((r) => r.key)]);
    const seen = new Set<string>();
    const kept: string[] = [];
    for (const f of list) {
      const key = familyKey(f);
      if (!key || !known.has(key) || seen.has(key)) continue;
      seen.add(key);
      await upsert(tx, ctx, key, f, { position: kept.length });
      kept.push(f);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_family.order",
      entityType: "purchase_family",
      entityId: null,
      after: { order: kept },
    });
    return kept;
  });
}

/**
 * Renomme une catégorie : la famille de tous ses produits change. Si le nouveau nom est celui d'une autre catégorie,
 * les produits y sont regroupés (ses réglages à elle sont gardés).
 */
export async function renameFamily(ctx: AccessContext, input: { from: string; to: string }, dbx: DB = defaultDb) {
  assertManage(ctx);
  const to = cleanFamilyName(input.to);
  if (!to) throw new FamilySettingsError("Nom obligatoire.");
  if (familyKey(to) === familyKey(NO_FAMILY) || !familyKey(to))
    throw new FamilySettingsError("Ce nom est réservé : choisissez-en un autre.");
  return dbx.transaction(async (tx) => {
    const { key, names } = await requireFamily(tx, ctx, input.from);
    const toKey = familyKey(to);
    const merged =
      toKey !== key && ((await familiesWithKey(tx, ctx, toKey)).length > 0 || !!(await emptyFamily(tx, ctx, toKey)));
    // Regrouper fait disparaître une catégorie, sans retour possible : même règle que la suppression (C03-238).
    if (merged) await requireAllEstablishments(ctx, tx as unknown as DB);
    const updated = await tx
      .update(I())
      .set({ family: to, updatedAt: new Date() })
      .where(and(eq(I().organizationId, ctx.organizationId), inArray(I().family, names)))
      .returning({ id: I().id });
    // Les autres produits qui portaient déjà le nouveau nom sous une autre écriture (« boissons ») prennent la même.
    if (merged)
      await tx
        .update(I())
        .set({ family: to })
        .where(
          and(
            eq(I().organizationId, ctx.organizationId),
            inArray(
              I().family,
              (await familiesWithKey(tx, ctx, toKey)).filter((f) => f !== to),
            ),
          ),
        );
    const [own] = await tx
      .select({ id: F().id })
      .from(F())
      .where(and(eq(F().organizationId, ctx.organizationId), eq(F().familyKey, key)));
    const [target] =
      toKey === key
        ? []
        : await tx
            .select({ id: F().id })
            .from(F())
            .where(and(eq(F().organizationId, ctx.organizationId), eq(F().familyKey, toKey)));
    if (own && target) await tx.delete(F()).where(and(eq(F().id, own.id), eq(F().organizationId, ctx.organizationId)));
    else if (own)
      await tx
        .update(F())
        .set({ familyKey: toKey, family: to, updatedBy: ctx.userId, updatedAt: new Date() })
        .where(and(eq(F().id, own.id), eq(F().organizationId, ctx.organizationId)));
    else if (target)
      await tx
        .update(F())
        .set({ family: to })
        .where(and(eq(F().id, target.id), eq(F().organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_family.rename",
      entityType: "purchase_family",
      entityId: own?.id ?? null,
      before: { family: names },
      after: { family: to, products: updated.length, merged },
    });
    return { family: to, products: updated.length, merged };
  });
}

/** Ajoute une catégorie vide (v0.366), rangée après les autres (avant « Autres »). Refusée si elle existe déjà. */
export async function createFamily(ctx: AccessContext, input: { name: string }, dbx: DB = defaultDb) {
  assertManage(ctx);
  const family = cleanFamilyName(input.name);
  if (!family) throw new FamilySettingsError("Nom obligatoire.");
  const key = familyKey(family);
  if (!key || key === familyKey(NO_FAMILY))
    throw new FamilySettingsError("Ce nom est réservé : choisissez-en un autre.");
  return dbx.transaction(async (tx) => {
    const existing = (await familiesWithKey(tx, ctx, key))[0] ?? (await emptyFamily(tx, ctx, key));
    if (existing) throw new FamilySettingsError(`La catégorie « ${existing} » existe déjà.`);
    const [last] = await tx
      .select({ n: max(F().position) })
      .from(F())
      .where(eq(F().organizationId, ctx.organizationId));
    const position = last?.n === null || last?.n === undefined ? null : last.n + 1;
    const [row] = await tx
      .insert(F())
      .values({
        organizationId: ctx.organizationId,
        familyKey: key,
        family,
        position,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .returning({ id: F().id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_family.create",
      entityType: "purchase_family",
      entityId: row!.id,
      after: { family, position },
    });
    return { id: row!.id, family };
  });
}

/**
 * Supprime une catégorie (v0.366) : tous ses produits (archivés compris) passent dans la catégorie choisie `to`
 * (une autre catégorie du restaurant, ou « Autres » = sans catégorie). Aucun produit n'est supprimé.
 */
export async function deleteFamily(ctx: AccessContext, input: { family: string; to: string }, dbx: DB = defaultDb) {
  assertManage(ctx);
  await requireAllEstablishments(ctx, dbx);
  return dbx.transaction(async (tx) => {
    const { key, names } = await requireFamily(tx, ctx, input.family);
    const toRaw = (input.to ?? "").trim();
    if (!toRaw) throw new FamilySettingsError("Choisissez la catégorie qui recevra ses produits.");
    let to: string | null = null;
    if (toRaw !== NO_FAMILY) {
      const toKey = familyKey(toRaw);
      if (toKey === key) throw new FamilySettingsError("Choisissez une autre catégorie que celle supprimée.");
      to = (await requireFamily(tx, ctx, toRaw)).names[0]!;
    }
    const moved = await tx
      .update(I())
      .set({ family: to, updatedAt: new Date() })
      .where(and(eq(I().organizationId, ctx.organizationId), inArray(I().family, names)))
      .returning({ id: I().id });
    const [own] = await tx
      .delete(F())
      .where(and(eq(F().organizationId, ctx.organizationId), eq(F().familyKey, key)))
      .returning({ id: F().id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_family.delete",
      entityType: "purchase_family",
      entityId: own?.id ?? null,
      before: { family: names },
      after: { movedTo: to, products: moved.length },
    });
    return { family: names[0]!, to: to ?? NO_FAMILY, products: moved.length };
  });
}

/** Choisit l'icône d'une catégorie (elle remplace l'image importée) ; icône vide = revenir à l'icône automatique. */
export async function setFamilyIcon(ctx: AccessContext, input: { family: string; icon: string }, dbx: DB = defaultDb) {
  assertManage(ctx);
  const icon = (input.icon ?? "").trim();
  if (icon && !isFamilyIconChoice(icon)) throw new FamilySettingsError("Icône inconnue.");
  return dbx.transaction(async (tx) => {
    const { key, names } = await requireFamily(tx, ctx, input.family);
    const before = await upsert(tx, ctx, key, names[0]!, { icon: icon || null, image: null, imageMime: null });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_family.icon",
      entityType: "purchase_family",
      entityId: before?.id ?? null,
      before: before ? { icon: before.icon, image: !!before.mime } : null,
      after: { family: names[0], icon: icon || null },
    });
  });
}

/** Largeur et hauteur d'une image PNG, WebP ou JPEG (lues dans son en-tête), sinon null. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const u16be = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const u32be = (i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
  const mime = sniffMime(b);
  if (mime === "image/png" && b.length >= 24) return { width: u32be(16), height: u32be(20) };
  if (mime === "image/webp" && b.length >= 30) {
    const chunk = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
    if (chunk === "VP8X")
      return {
        width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)),
        height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)),
      };
    if (chunk === "VP8L") {
      const v = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
      return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8 ")
      return { width: (b[26]! | (b[27]! << 8)) & 0x3fff, height: (b[28]! | (b[29]! << 8)) & 0x3fff };
    return null;
  }
  if (mime === "image/jpeg") {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { width: u16be(i + 7), height: u16be(i + 5) };
      i += 2 + u16be(i + 2);
    }
  }
  return null;
}

/** Importe l'image d'une catégorie, déjà ramenée à la taille d'une icône par le navigateur (128 × 128). */
export async function setFamilyImage(
  ctx: AccessContext,
  input: { family: string; bytes: Uint8Array },
  dbx: DB = defaultDb,
) {
  assertManage(ctx);
  const mime = sniffMime(input.bytes);
  if (!input.bytes.length || !mime || !["image/png", "image/jpeg", "image/webp"].includes(mime))
    throw new FamilySettingsError("L'image doit être un fichier PNG, JPEG ou WebP.");
  if (input.bytes.length > FAMILY_IMAGE_MAX_BYTES) throw new FamilySettingsError("Image trop lourde.");
  const size = imageSize(input.bytes);
  if (!size || size.width > MAX_SIDE || size.height > MAX_SIDE || !size.width || !size.height)
    throw new FamilySettingsError("Image trop grande : elle doit être réduite à la taille d'une icône.");
  return dbx.transaction(async (tx) => {
    const { key, names } = await requireFamily(tx, ctx, input.family);
    const before = await upsert(tx, ctx, key, names[0]!, {
      image: Buffer.from(input.bytes),
      imageMime: mime,
      icon: null,
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_family.image",
      entityType: "purchase_family",
      entityId: before?.id ?? null,
      before: before ? { icon: before.icon, image: !!before.mime } : null,
      after: { family: names[0], image: true, bytes: input.bytes.length, ...size },
    });
  });
}
