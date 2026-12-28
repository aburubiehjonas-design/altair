/**
 * Exporter ses fournisseurs vers un autre établissement, puis les importer là-bas (v0.517, demande du porteur du 16/12/2026).
 * Le paquet (format dans `src/lib/purchasing/supplier-package.ts`) reprend les fiches, le planning fournisseurs (jours de
 * livraison, délai, heure limite, franco, cas particulier), les frais de livraison, les logos, les catégories de produits avec
 * leurs images, les produits et les prix. Jamais les numéros client : le nouvel établissement saisit les siens à l'import.
 *
 * Règles de l'import : un fournisseur déjà présent (même nom) n'est jamais dupliqué ni écrasé (seuls ses champs vides sont
 * complétés, son logo ajouté s'il n'en a pas) ; un produit déjà présent (même nom et même unité) est repris ; un prix n'est
 * ajouté que si le fournisseur n'a pas déjà une offre active pour ce produit et cette référence ; une catégorie déjà réglée
 * garde son réglage. Chaque fonction : permission, filtrage organization_id, établissement vérifié, journal pour toute écriture.
 */
import { pluriel } from "@/lib/format/pluriel";
import { deNom } from "@/lib/format/lieu";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { familyKey } from "@/lib/purchasing/product-images";
import { FAMILY_IMAGE_MAX_BYTES } from "@/lib/purchasing/family-settings";
import { isFamilyIconChoice } from "@/lib/purchasing/family-icons";
import {
  PACKAGE_FORMAT,
  PACKAGE_VERSION,
  SupplierPackageError,
  buildSupplierPackage,
  imageExt,
  slugName,
  type PackageFamily,
  type PackageItem,
  type PackageOffer,
  type PackageSupplier,
  type SupplierPackage,
} from "@/lib/purchasing/supplier-package";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { createSupplier, setSupplierArchived, supplierSchema } from "@/lib/services/purchasing/purchases-fournisseurs";
import { LOGO_MAX_BYTES, sniffImage } from "@/lib/services/purchasing/supplier-directory";
import { recordOfferPriceUnchecked } from "@/lib/services/purchasing/supplier-offers-prix";
import { setSupplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { coversAllEstablishments, requireEstablishment } from "@/lib/services/core/scope";
import { ARCHIVED_SKIP } from "@/lib/services/purchasing/supplier-import";
import { raisonLisible } from "@/lib/errors";
import { writeAudit } from "@/lib/services/core/audit";

export { SupplierPackageError };

const T = () => schema.suppliers;
const nameKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const iconOk = (icon: string | null) => (icon && isFamilyIconChoice(icon) ? icon : null);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

/* ───────────── Export ───────────── */

/**
 * Paquet .zip des fournisseurs actifs du compte (ni archivés ni supprimés), avec leur mercuriale active, leurs logos et les
 * catégories de produits utilisées. Renvoie aussi le nombre de fournisseurs pour le nom du fichier et le journal.
 */
export async function exportSupplierPackage(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<{ bytes: Uint8Array; suppliers: number; offers: number }> {
  assertPermission(ctx, "purchases.manage");
  const org = ctx.organizationId;
  const sups = await dbx
    .select()
    .from(T())
    .where(and(eq(T().organizationId, org), isNull(T().archivedAt), isNull(T().deletedAt)))
    .orderBy(T().name);
  const supIds = sups.map((s) => s.id);
  const O = schema.supplierOffers,
    I = schema.purchaseItems,
    L = schema.supplierLogos,
    F = schema.purchaseFamilies;
  const [offers, logos] = supIds.length
    ? await Promise.all([
        dbx
          .select()
          .from(O)
          .where(and(eq(O.organizationId, org), inArray(O.supplierId, supIds), isNull(O.archivedAt))),
        dbx
          .select()
          .from(L)
          .where(and(eq(L.organizationId, org), inArray(L.supplierId, supIds))),
      ])
    : [[], []];
  const itemIds = [...new Set(offers.map((o) => o.itemId))];
  const items = itemIds.length
    ? await dbx
        .select()
        .from(I)
        .where(and(eq(I.organizationId, org), inArray(I.id, itemIds), isNull(I.archivedAt)))
    : [];
  const families = await dbx.select().from(F).where(eq(F.organizationId, org));

  const images = new Map<string, Uint8Array>();
  const supKey = new Map(sups.map((s, i) => [s.id, `s${i + 1}`]));
  const logoOf = new Map(logos.map((l) => [l.supplierId, l]));
  const used = new Set<string>();
  const uniquePath = (dir: string, base: string, ext: string) => {
    let p = `${dir}/${base}.${ext}`,
      n = 2;
    while (used.has(p)) p = `${dir}/${base}-${n++}.${ext}`;
    used.add(p);
    return p;
  };
  const suppliers: PackageSupplier[] = sups.map((s) => {
    const l = logoOf.get(s.id);
    const ext = l ? imageExt(l.mime) : null;
    let logo: string | null = null;
    if (l && ext) {
      logo = uniquePath("logos", slugName(s.name), ext);
      images.set(logo, new Uint8Array(l.data));
    }
    return {
      key: supKey.get(s.id)!,
      name: s.name,
      siret: s.siret,
      vatNumber: s.vatNumber,
      contactName: s.contactName,
      email: s.email,
      orderEmail: s.orderEmail,
      family: s.family,
      orderNote: s.orderNote,
      phone: s.phone,
      addressLine: s.addressLine,
      postalCode: s.postalCode,
      city: s.city,
      notes: s.notes,
      paymentTermsDays: s.paymentTermsDays,
      defaultCategory: s.defaultCategory,
      minOrderHt: s.minOrderHt,
      minOrderQuantity: s.minOrderQuantity,
      minOrderUnit: s.minOrderUnit === "bouteille" || s.minOrderUnit === "L" ? s.minOrderUnit : null,
      orderCutoff: s.orderCutoff,
      leadTimeDays: s.leadTimeDays,
      deliveryDays: [...new Set(s.deliveryDays)].sort((a, b) => a - b),
      deliveryFeeMode: s.deliveryFeeMode as PackageSupplier["deliveryFeeMode"],
      deliveryFeeFixed: s.deliveryFeeFixed,
      deliveryFeePercent: s.deliveryFeePercent,
      deliveryFeeTiers: s.deliveryFeeTiers ?? null,
      paymentNoticeEnabled: s.paymentNoticeEnabled,
      logo,
    };
  });
  const itemKey = new Map(items.map((it, i) => [it.id, `p${i + 1}`]));
  const pkgItems: PackageItem[] = items.map((it) => ({
    key: itemKey.get(it.id)!,
    name: it.name,
    unit: it.unit,
    category: it.category,
    family: it.family,
    storageZone: it.storageZone,
    packLabel: it.packLabel,
    packSize: it.packSize,
    netQuantity: it.netQuantity,
    netUnit: (it.netUnit as PackageItem["netUnit"]) ?? null,
    vatRate: it.vatRate === null ? null : new D(it.vatRate).toFixed(4),
    barcode: it.barcode,
    allergens: it.allergens,
    allergenTraces: it.allergenTraces,
    openedShelfLifeDays: it.openedShelfLifeDays,
    thawedShelfLifeDays: it.thawedShelfLifeDays,
    defaultSupplierKey: it.defaultSupplierId ? (supKey.get(it.defaultSupplierId) ?? null) : null,
    supplierRef: it.supplierRef,
  }));
  const pkgOffers: PackageOffer[] = offers
    .filter((o) => itemKey.has(o.itemId))
    .map((o) => ({
      supplierKey: supKey.get(o.supplierId)!,
      itemKey: itemKey.get(o.itemId)!,
      supplierRef: o.supplierRef,
      label: o.label,
      priceHt: o.priceHt,
      contentQuantity: o.contentQuantity,
      contentUnit: o.contentUnit,
      priceDate: o.priceDate,
      hidden: !!o.hiddenAt,
      packLabel: o.packLabel,
      orderPackSize: o.orderPackSize,
    }));
  // Catégories : celles des produits exportés et celles que le restaurant a réglées (ordre, icône, image).
  const usedFamilies = new Set(
    pkgItems
      .map((i) => i.family)
      .filter((f): f is string => !!f)
      .map(familyKey),
  );
  const pkgFamilies: PackageFamily[] = families
    .filter((f) => usedFamilies.has(f.familyKey) || f.position !== null || f.icon || f.imageMime)
    .map((f) => {
      const ext = f.image && f.imageMime ? imageExt(f.imageMime) : null;
      let image: string | null = null;
      if (f.image && ext) {
        image = uniquePath("categories", slugName(f.family), ext);
        images.set(image, new Uint8Array(f.image));
      }
      return { family: f.family, position: f.position, icon: f.icon, image };
    });
  const bytes = await buildSupplierPackage(
    {
      format: PACKAGE_FORMAT,
      version: PACKAGE_VERSION,
      exportedAt: new Date().toISOString(),
      suppliers,
      items: pkgItems,
      offers: pkgOffers,
      families: pkgFamilies,
    },
    images,
  );
  await writeAudit(dbx, {
    organizationId: org,
    userId: ctx.userId,
    action: "supplier.package_export",
    entityType: "organization",
    entityId: org,
    after: {
      suppliers: suppliers.length,
      products: pkgItems.length,
      offers: pkgOffers.length,
      logos: suppliers.filter((s) => s.logo).length,
      categories: pkgFamilies.length,
    },
  });
  return { bytes, suppliers: suppliers.length, offers: pkgOffers.length };
}

/* ───────────── Import ───────────── */

export interface PackagePreviewRow {
  key: string;
  name: string;
  family: string | null;
  existingId: string | null;
  /** Fiche archivée : l'import la réactive, sinon ses prix seraient enregistrés sans apparaître nulle part. */
  archived: boolean;
  logo: boolean;
  offers: number;
  deliveryDays: number[];
  leadTimeDays: number | null;
  orderCutoff: string | null;
  orderNote: string | null;
}
export interface PackagePreview {
  suppliers: PackagePreviewRow[];
  newSuppliers: number;
  products: number;
  offers: number;
  logos: number;
  categoryImages: number;
  /** Établissements où saisir les numéros client (ceux de l'utilisateur dans ce compte). */
  establishments: { id: string; name: string }[];
}

/**
 * Fournisseurs déjà présents : reconnus d'abord par leur SIRET (identifiant stable),
 * puis par leur nom exact sans tenir compte de la casse.
 */
async function existingSuppliers(ctx: AccessContext, dbx: DB) {
  const rows = await dbx
    .select({ id: T().id, name: T().name, siret: T().siret, archivedAt: T().archivedAt })
    .from(T())
    .where(and(eq(T().organizationId, ctx.organizationId), isNull(T().deletedAt)));
  // Une fiche active et une archivée du même nom ou du même SIRET : l'active l'emporte.
  const live = [...rows.filter((r) => r.archivedAt), ...rows.filter((r) => !r.archivedAt)];
  const archived = new Set(rows.filter((r) => r.archivedAt).map((r) => r.id));
  const byName = new Map(live.map((r) => [nameKey(r.name), r.id]));
  const bySiret = new Map(live.filter((r) => r.siret).map((r) => [r.siret as string, r.id]));
  const siretKey = (v?: string | null) => (v ? v.replace(/\s+/g, "") : "");
  return {
    archived,
    get: (s: { name: string; siret?: string | null }) => bySiret.get(siretKey(s.siret)) ?? byName.get(nameKey(s.name)),
    set: (s: { name: string; siret?: string | null }, id: string) => {
      byName.set(nameKey(s.name), id);
      if (siretKey(s.siret)) bySiret.set(siretKey(s.siret), id);
    },
  };
}

/** Ce que l'import fera, sans rien écrire. */
export async function previewSupplierPackage(
  ctx: AccessContext,
  pkg: SupplierPackage,
  establishments: { id: string; name: string }[],
  dbx: DB = defaultDb,
): Promise<PackagePreview> {
  assertPermission(ctx, "purchases.manage");
  const known = await existingSuppliers(ctx, dbx);
  const count = new Map<string, number>();
  for (const o of pkg.data.offers) count.set(o.supplierKey, (count.get(o.supplierKey) ?? 0) + 1);
  const suppliers = pkg.data.suppliers.map((s) => ({
    key: s.key,
    name: s.name,
    family: s.family,
    existingId: known.get(s) ?? null,
    archived: known.archived.has(known.get(s) ?? ""),
    logo: !!(s.logo && pkg.images.has(s.logo)),
    offers: count.get(s.key) ?? 0,
    deliveryDays: s.deliveryDays,
    leadTimeDays: s.leadTimeDays,
    orderCutoff: s.orderCutoff,
    orderNote: s.orderNote,
  }));
  return {
    suppliers,
    newSuppliers: suppliers.filter((s) => !s.existingId).length,
    products: pkg.data.items.length,
    offers: pkg.data.offers.length,
    logos: suppliers.filter((s) => s.logo).length,
    categoryImages: pkg.data.families.filter((f) => f.image && pkg.images.has(f.image)).length,
    establishments,
  };
}

export interface PackageImportOptions {
  /** Clés des fournisseurs à importer (toutes si absent). */
  only?: string[];
  /** Reprendre aussi les produits et les prix (mercuriale). */
  withMercuriale: boolean;
  /** Établissement dont on saisit les numéros client, et numéro par clé de fournisseur (vide = à saisir plus tard). */
  establishmentId: string | null;
  customerRefs: Record<string, string>;
  fileName: string;
}
export interface PackageImportResult {
  suppliersCreated: number;
  suppliersCompleted: number;
  suppliersRestored: number;
  logos: number;
  productsCreated: number;
  offers: number;
  categories: number;
  customerRefs: number;
  skipped: string[];
}

function supplierInput(s: PackageSupplier) {
  const fixed = (v: string | null) => (v === null ? null : new D(v).toDecimalPlaces(2).toFixed(2));
  const franco =
    s.minOrderQuantity && s.minOrderUnit
      ? { minOrderHt: new D(s.minOrderQuantity).toDecimalPlaces(2).toFixed(2), minOrderUnit: s.minOrderUnit }
      : { minOrderHt: fixed(s.minOrderHt), minOrderUnit: null };
  return {
    name: s.name,
    siret: s.siret ?? undefined,
    vatNumber: s.vatNumber ?? undefined,
    contactName: s.contactName ?? undefined,
    email: s.email ?? undefined,
    orderEmail: s.orderEmail ?? undefined,
    family: s.family ?? undefined,
    orderNote: s.orderNote ?? undefined,
    phone: s.phone ?? undefined,
    addressLine: s.addressLine ?? undefined,
    postalCode: s.postalCode ?? undefined,
    city: s.city ?? undefined,
    notes: s.notes ?? undefined,
    paymentTermsDays: s.paymentTermsDays ?? undefined,
    defaultCategory: s.defaultCategory as never,
    ...franco,
    orderCutoff: s.orderCutoff,
    leadTimeDays: s.leadTimeDays,
    deliveryDays: s.deliveryDays,
    deliveryFeeMode: s.deliveryFeeMode,
    deliveryFeeFixed: fixed(s.deliveryFeeFixed),
    // Stocké en fraction (0.035) ; le formulaire attend un pourcentage (3,5).
    deliveryFeePercent:
      s.deliveryFeePercent === null ? null : new D(s.deliveryFeePercent).mul(100).toDecimalPlaces(2).toString(),
    deliveryFeeTiers: s.deliveryFeeTiers,
  };
}

/** Fiche existante : seuls les champs vides sont complétés (jamais un planning ou un franco déjà réglé). */
async function completeExisting(ctx: AccessContext, id: string, s: PackageSupplier, dbx: DB): Promise<boolean> {
  const [cur] = await dbx
    .select()
    .from(T())
    .where(and(eq(T().id, id), eq(T().organizationId, ctx.organizationId)));
  if (!cur || cur.deletedAt) return false;
  const patch: Partial<typeof schema.suppliers.$inferInsert> = {};
  const fill = <
    K extends
      | "siret"
      | "vatNumber"
      | "contactName"
      | "email"
      | "orderEmail"
      | "family"
      | "orderNote"
      | "phone"
      | "addressLine"
      | "postalCode"
      | "city",
  >(
    k: K,
  ) => {
    if (!cur[k] && s[k]) patch[k] = s[k];
  };
  for (const k of [
    "siret",
    "vatNumber",
    "contactName",
    "email",
    "orderEmail",
    "family",
    "orderNote",
    "phone",
    "addressLine",
    "postalCode",
    "city",
  ] as const)
    fill(k);
  if (cur.leadTimeDays === null && s.leadTimeDays !== null) patch.leadTimeDays = s.leadTimeDays;
  if (!cur.orderCutoff && s.orderCutoff) patch.orderCutoff = s.orderCutoff;
  if (!cur.deliveryDays.length && s.deliveryDays.length) patch.deliveryDays = s.deliveryDays;
  if (!cur.minOrderHt && !cur.minOrderQuantity) {
    if (s.minOrderQuantity && s.minOrderUnit) {
      patch.minOrderQuantity = s.minOrderQuantity;
      patch.minOrderUnit = s.minOrderUnit;
    } else if (s.minOrderHt) patch.minOrderHt = s.minOrderHt;
  }
  if (!Object.keys(patch).length) return false;
  await dbx.transaction(async (tx) => {
    await tx
      .update(T())
      .set(patch)
      .where(and(eq(T().id, id), eq(T().organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier.update",
      entityType: "supplier",
      entityId: id,
      before: cur,
      after: { ...patch, source: "package_import" },
    });
  });
  return true;
}

/** Image d'un paquet acceptée si son contenu est bien une image du type permis et sous la taille maximale. */
function acceptImage(
  bytes: Uint8Array | undefined,
  max: number,
): { bytes: Uint8Array; mime: "image/png" | "image/jpeg" | "image/webp" } | null {
  if (!bytes?.length || bytes.length > max) return null;
  const mime = sniffImage(bytes);
  return mime ? { bytes, mime } : null;
}

export async function importSupplierPackage(
  ctx: AccessContext,
  pkg: SupplierPackage,
  opts: PackageImportOptions,
  dbx: DB = defaultDb,
): Promise<PackageImportResult> {
  assertPermission(ctx, "purchases.manage");
  const withMercuriale = opts.withMercuriale && hasPermission(ctx, "stock.manage");
  const refs = Object.entries(opts.customerRefs)
    .map(([k, v]) => [k, v.replace(/\s+/g, " ").trim()] as const)
    .filter(([, v]) => v);
  if (refs.length) {
    if (!opts.establishmentId) throw new SupplierPackageError("Choisissez l'établissement de ces numéros client.");
    await requireEstablishment(ctx, opts.establishmentId, dbx);
    const long = refs.find(([, v]) => v.length > 60);
    if (long)
      throw new SupplierPackageError(`Numéro client trop long (60 caractères au plus) : « ${long[1].slice(0, 20)}… ».`);
  }
  const keep = opts.only ? new Set(opts.only) : null;
  const chosen = pkg.data.suppliers.filter((s) => !keep || keep.has(s.key));
  const known = await existingSuppliers(ctx, dbx);
  const out: PackageImportResult = {
    suppliersCreated: 0,
    suppliersCompleted: 0,
    suppliersRestored: 0,
    logos: 0,
    productsCreated: 0,
    offers: 0,
    categories: 0,
    customerRefs: 0,
    skipped: [],
  };
  const ids = new Map<string, string>();
  const L = schema.supplierLogos;

  const canRestore = await coversAllEstablishments(ctx, dbx);
  for (const s of chosen) {
    const existing = known.get(s);
    let id: string;
    if (existing) {
      id = existing;
      if (known.archived.has(id)) {
        if (!canRestore) {
          out.skipped.push(`${s.name} (${ARCHIVED_SKIP})`);
          continue;
        }
        known.archived.delete(id);
        await setSupplierArchived(ctx, id, false, dbx);
        out.suppliersRestored++;
      }
      if (await completeExisting(ctx, id, s, dbx)) out.suppliersCompleted++;
    } else {
      try {
        const parsed = supplierSchema.safeParse(supplierInput(s));
        if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "fiche invalide");
        const row = await createSupplier(ctx, supplierInput(s), dbx);
        id = row.id;
        if (row.paymentNoticeEnabled !== s.paymentNoticeEnabled)
          await dbx
            .update(T())
            .set({ paymentNoticeEnabled: s.paymentNoticeEnabled })
            .where(and(eq(T().id, id), eq(T().organizationId, ctx.organizationId)));
        known.set(s, id);
        out.suppliersCreated++;
      } catch (e) {
        console.error("[import paquet fournisseurs]", s.name, e);
        out.skipped.push(`${s.name} (${raisonLisible(e, "erreur technique")})`);
        continue;
      }
    }
    ids.set(s.key, id);
    // Logo : ajouté seulement si le fournisseur n'en a pas encore.
    const img = s.logo ? acceptImage(pkg.images.get(s.logo), LOGO_MAX_BYTES) : null;
    if (img) {
      const added = await dbx.transaction(async (tx) => {
        const r = await tx
          .insert(L)
          .values({ supplierId: id, organizationId: ctx.organizationId, mime: img.mime, data: Buffer.from(img.bytes) })
          .onConflictDoNothing()
          .returning({ id: L.supplierId });
        if (r.length)
          await writeAudit(tx, {
            organizationId: ctx.organizationId,
            userId: ctx.userId,
            action: "supplier.logo",
            entityType: "supplier",
            entityId: id,
            after: { bytes: img.bytes.length, source: "package_import" },
          });
        return r.length > 0;
      });
      if (added) out.logos++;
    }
  }

  if (withMercuriale) await importMercuriale(ctx, pkg, ids, out, dbx);
  else if (opts.withMercuriale)
    out.skipped.push("produits et prix (votre accès ne permet pas de modifier les produits)");

  // Numéros client de l'établissement choisi, fournisseur par fournisseur (un même numéro pour deux établissements reste refusé).
  if (opts.establishmentId) {
    for (const [k, ref] of refs) {
      const sid = ids.get(k);
      if (!sid) continue;
      try {
        const r = await setSupplierCustomerRefs(
          ctx,
          sid,
          [{ establishmentId: opts.establishmentId, customerRef: ref }],
          { ip: null },
          dbx,
        );
        out.customerRefs += r.changed;
      } catch (e) {
        const name = chosen.find((s) => s.key === k)?.name ?? "?";
        out.skipped.push(`numéro client ${deNom(name)} (${raisonLisible(e, "refusé")})`);
      }
    }
  }

  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "supplier.package_import",
    entityType: "organization",
    entityId: ctx.organizationId,
    after: {
      fileName: opts.fileName.slice(0, 200),
      ...out,
      skipped: out.skipped.length,
      withMercuriale,
      establishmentId: opts.establishmentId,
    },
  });
  return out;
}

/** Produits (repris par nom et unité, sinon créés), prix (offre ajoutée si absente) et catégories (réglage ajouté si absent). */
async function importMercuriale(
  ctx: AccessContext,
  pkg: SupplierPackage,
  supplierIds: Map<string, string>,
  out: PackageImportResult,
  dbx: DB,
) {
  const org = ctx.organizationId;
  const I = schema.purchaseItems,
    O = schema.supplierOffers,
    F = schema.purchaseFamilies;
  const offers = pkg.data.offers.filter(
    (o) => supplierIds.has(o.supplierKey) && (PURCHASE_UNITS as readonly string[]).includes(o.contentUnit),
  );
  const neededItems = new Set(offers.map((o) => o.itemKey));
  const items = pkg.data.items.filter(
    (i) => neededItems.has(i.key) && (PURCHASE_UNITS as readonly string[]).includes(i.unit),
  );
  const existing = await dbx
    .select({ id: I.id, name: I.name, unit: I.unit, archivedAt: I.archivedAt })
    .from(I)
    .where(eq(I.organizationId, org));
  const byName = new Map(existing.filter((r) => !r.archivedAt).map((r) => [`${nameKey(r.name)}|${r.unit}`, r.id]));
  const archived = new Set(existing.filter((r) => r.archivedAt).map((r) => `${nameKey(r.name)}|${r.unit}`));
  /** Produits et prix refusés : dits à la fin, 20 noms au plus (C03-080). */
  const refused: string[] = [];
  const barcodes = new Set(
    (await dbx.select({ b: I.barcode }).from(I).where(eq(I.organizationId, org))).map((r) => r.b).filter(Boolean),
  );
  const itemIds = new Map<string, string>();
  const vatOk = (v: string | null) =>
    v !== null && ["0", "0.055", "0.1", "0.2"].includes(new D(v).toString()) ? v : null;

  for (const it of items) {
    const found = byName.get(`${nameKey(it.name)}|${it.unit}`);
    if (found) {
      itemIds.set(it.key, found);
      continue;
    }
    // Un nom reste pris par un produit archivé : c'est à la personne de décider de le réactiver.
    if (archived.has(`${nameKey(it.name)}|${it.unit}`)) {
      refused.push(`${it.name} (produit archivé, à réactiver)`);
      continue;
    }
    const habituel = it.defaultSupplierKey ? (supplierIds.get(it.defaultSupplierKey) ?? null) : null;
    try {
      const row = await dbx.transaction(async (tx) => {
        const [r] = await tx
          .insert(I)
          .values({
            organizationId: org,
            name: it.name.trim(),
            unit: it.unit as (typeof PURCHASE_UNITS)[number],
            category: it.category,
            family: it.family,
            storageZone: it.storageZone,
            packLabel: it.packLabel,
            packSize: it.packSize,
            netQuantity: it.netUnit ? it.netQuantity : null,
            netUnit: it.netQuantity ? it.netUnit : null,
            vatRate: vatOk(it.vatRate),
            barcode: it.barcode && !barcodes.has(it.barcode) ? it.barcode : null,
            allergens: it.allergens,
            allergenTraces: it.allergenTraces,
            openedShelfLifeDays: it.openedShelfLifeDays,
            thawedShelfLifeDays: it.thawedShelfLifeDays,
            defaultSupplierId: habituel,
            // Référence de l'ancien fournisseur habituel, non repris : le prochain choisi préparerait un autre article (CMD-356).
            supplierRef: habituel ? it.supplierRef : null,
          })
          .returning();
        await writeAudit(tx, {
          organizationId: org,
          userId: ctx.userId,
          action: "purchase_item.create",
          entityType: "purchase_item",
          entityId: r!.id,
          after: { ...r, source: "package_import" },
        });
        return r!;
      });
      if (row.barcode) barcodes.add(row.barcode);
      itemIds.set(it.key, row.id);
      byName.set(`${nameKey(it.name)}|${it.unit}`, row.id);
      out.productsCreated++;
    } catch (e) {
      console.error("[import paquet fournisseurs] produit", it.name, e);
      refused.push(it.name);
    }
  }

  if (!supplierIds.size) return;
  const active = await dbx
    .select({ itemId: O.itemId, supplierId: O.supplierId, ref: O.supplierRef })
    .from(O)
    .where(
      and(eq(O.organizationId, org), isNull(O.archivedAt), inArray(O.supplierId, [...new Set(supplierIds.values())])),
    );
  const has = new Set(active.map((a) => `${a.itemId}|${a.supplierId}|${(a.ref ?? "").toLowerCase()}`));
  for (const o of offers) {
    const itemId = itemIds.get(o.itemKey),
      supplierId = supplierIds.get(o.supplierKey)!;
    if (!itemId) continue;
    const k = `${itemId}|${supplierId}|${(o.supplierRef ?? "").toLowerCase()}`;
    if (has.has(k)) continue;
    try {
      await dbx.transaction(async (tx) => {
        const [row] = await tx
          .insert(O)
          .values({
            organizationId: org,
            itemId,
            supplierId,
            supplierRef: o.supplierRef,
            label: o.label,
            priceHt: o.priceHt,
            contentQuantity: o.contentQuantity,
            contentUnit: o.contentUnit as (typeof PURCHASE_UNITS)[number],
            priceDate: o.priceDate ?? today(),
            source: "import",
            hiddenAt: o.hidden ? new Date() : null,
            packLabel: o.packLabel,
            orderPackSize: o.orderPackSize,
            createdBy: ctx.userId,
          })
          .returning();
        await recordOfferPriceUnchecked(tx, ctx, row!, "import");
        await writeAudit(tx, {
          organizationId: org,
          userId: ctx.userId,
          action: "supplier_offer.create",
          entityType: "supplier_offer",
          entityId: row!.id,
          after: { ...row, source: "package_import" },
        });
      });
      has.add(k);
      out.offers++;
    } catch (e) {
      console.error("[import paquet fournisseurs] prix", o.itemKey, e);
      refused.push(`prix ${deNom(pkg.data.items.find((i) => i.key === o.itemKey)?.name ?? "?")}`);
    }
  }
  out.skipped.push(...refused.slice(0, 20));
  if (refused.length > 20) out.skipped.push(`et ${pluriel(refused.length - 20, "autre")}`);

  // Catégories : ordre, icône et image repris seulement si le restaurant n'a pas déjà réglé cette catégorie.
  const own = new Set((await dbx.select({ k: F.familyKey }).from(F).where(eq(F.organizationId, org))).map((r) => r.k));
  for (const f of pkg.data.families) {
    const key = familyKey(f.family);
    if (!key || own.has(key)) continue;
    const img = f.image ? acceptImage(pkg.images.get(f.image), FAMILY_IMAGE_MAX_BYTES) : null;
    await dbx.transaction(async (tx) => {
      const r = await tx
        .insert(F)
        .values({
          organizationId: org,
          familyKey: key,
          family: f.family,
          position: f.position,
          icon: img ? null : iconOk(f.icon),
          image: img ? Buffer.from(img.bytes) : null,
          imageMime: img?.mime ?? null,
          updatedBy: ctx.userId,
          updatedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning({ id: F.id });
      if (r.length)
        await writeAudit(tx, {
          organizationId: org,
          userId: ctx.userId,
          action: "purchase_family.import",
          entityType: "purchase_family",
          entityId: r[0]!.id,
          after: {
            family: f.family,
            position: f.position,
            icon: img ? null : iconOk(f.icon),
            image: !!img,
            source: "package_import",
          },
        });
      if (r.length) out.categories++;
    });
    own.add(key);
  }
}
