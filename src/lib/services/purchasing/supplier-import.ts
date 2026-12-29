/**
 * Import d'un catalogue fournisseurs + articles (v0.216) : aperçu, puis création des fournisseurs absents (fiche, e-mails de
 * commande, minimum, frais, numéro client), des produits absents (unité, conditionnement, famille devinée) et des offres de
 * chaque fournisseur avec son prix. Un fournisseur ou un produit déjà présent (même nom) est repris, jamais dupliqué ; sur une
 * fiche existante, seuls les champs vides sont complétés. Les logos sont cherchés ensuite (`fetchSupplierLogos`).
 */
import { pushTo } from "@/lib/cache/memo";
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { coversAllEstablishments, requireAllEstablishments } from "@/lib/services/core/scope";
import { D } from "@/lib/finance";
import {
  readCatalogueFiles,
  type ArticleCandidate,
  type CatalogueFile,
  type SupplierCandidate,
  francoInText,
} from "@/lib/imports/supplier-file";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { createSupplier, orderMailboxes, setSupplierArchived } from "@/lib/services/purchasing/purchases-fournisseurs";
import { applyPriceList, createItemsFromPriceList } from "@/lib/services/purchasing/price-import";
import { replaceSupplierOffers } from "@/lib/services/purchasing/supplier-offers";
import { LOGO_MAX_BYTES, saveSupplierLogo, sniffImage } from "@/lib/services/purchasing/supplier-directory";
import { fetchSiteLogo, siteDomainFromEmails, type Fetcher } from "@/lib/purchasing/supplier-logo-fetch";
import { writeAudit } from "@/lib/services/core/audit";
import { cleNom } from "@/lib/format/sans-accent";
import { logged } from "@/lib/fallback";
import { DomainError } from "@/lib/errors";

export class SupplierImportError extends DomainError {}

const key = cleNom;

export interface CataloguePreviewRow {
  key: string;
  name: string;
  family: string | null;
  existingId: string | null;
  /** Fiche archivée : l'import la réactive, sinon ses prix seraient enregistrés sans apparaître nulle part. */
  archived: boolean;
  orderEmails: string[];
  minOrderHt: string | null;
  minimumText: string | null;
  deliveryFeeHt: string | null;
  articles: number;
  customerRef: string | null;
  planning: SupplierCandidate["planning"] | null;
}
export interface CataloguePreview {
  suppliers: CataloguePreviewRow[];
  articles: number;
  newSuppliers: number;
}

export function readCatalogue(files: { name: string; bytes: Uint8Array }[]): CatalogueFile {
  if (!files.length)
    throw new SupplierImportError("Déposez le fichier des fournisseurs et, si vous l'avez, celui des articles.");
  const out = readCatalogueFiles(files);
  if (!out.suppliers.length && !out.articles.length)
    throw new SupplierImportError("Aucun fournisseur ni article reconnu dans ce fichier.");
  return out;
}

/** Réactiver un fournisseur vaut pour tous les établissements : sans cet accès, il est laissé de côté et nommé. */
export const ARCHIVED_SKIP = "archivé, à restaurer par un responsable de tous les établissements";

async function existingByName(ctx: AccessContext, dbx: DB) {
  const rows = await dbx
    .select({ id: schema.suppliers.id, name: schema.suppliers.name, archivedAt: schema.suppliers.archivedAt })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.deletedAt)));
  // Une fiche active et une archivée du même nom : l'active l'emporte.
  const found = new Map<string, { id: string; archived: boolean }>();
  for (const r of rows) {
    const k = key(r.name);
    if (!found.has(k) || !r.archivedAt) found.set(k, { id: r.id, archived: r.archivedAt !== null });
  }
  return found;
}

export async function previewCatalogue(
  ctx: AccessContext,
  file: CatalogueFile,
  dbx: DB = defaultDb,
): Promise<CataloguePreview> {
  assertPermission(ctx, "purchases.manage");
  // Dit dès la lecture : l'aperçu se vérifiait ligne par ligne, puis l'import entier était refusé (CMD-383).
  if (file.articles.length && !hasPermission(ctx, "stock.manage"))
    throw new SupplierImportError(
      "Ce fichier contient des articles et votre accès ne permet pas d'en créer. Déposez seulement la liste des fournisseurs, ou demandez à la personne qui gère les stocks.",
    );
  const known = await existingByName(ctx, dbx);
  const perSupplier = new Map<string, number>();
  for (const a of file.articles) perSupplier.set(a.supplierKey, (perSupplier.get(a.supplierKey) ?? 0) + 1);
  const suppliers = file.suppliers
    .map((s) => ({
      key: s.key,
      name: s.name,
      family: s.family,
      existingId: known.get(key(s.name))?.id ?? null,
      archived: known.get(key(s.name))?.archived ?? false,
      orderEmails: s.orderEmails,
      minOrderHt: s.minOrderHt,
      minimumText: s.minimumText ?? null,
      deliveryFeeHt: s.deliveryFeeHt,
      articles: perSupplier.get(s.key) ?? 0,
      customerRef: s.customerRef,
      planning:
        s.planning ??
        (s.delivery
          ? {
              leadTimeDays: s.delivery.leadTimeDays,
              orderCutoff: s.delivery.orderCutoff,
              deliveryDays: s.delivery.deliveryDays,
              minOrderHt: s.minOrderHt,
              orderNote: s.delivery.note,
            }
          : null),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return { suppliers, articles: file.articles.length, newSuppliers: suppliers.filter((s) => !s.existingId).length };
}

/** Frais de livraison du fichier → règle ALTAIR : fixe, ou offerts dès le minimum (paliers 0 → frais, minimum → 0). */
export function feeRuleOf(s: Pick<SupplierCandidate, "deliveryFeeHt" | "feeWaivedAtMinimum" | "minOrderHt">) {
  if (!s.deliveryFeeHt || !new D(s.deliveryFeeHt).gt(0)) return { deliveryFeeMode: "none" as const };
  if (s.feeWaivedAtMinimum && s.minOrderHt && new D(s.minOrderHt).gt(0))
    return {
      deliveryFeeMode: "tiers" as const,
      deliveryFeeTiers: [
        { from: "0", fee: s.deliveryFeeHt },
        { from: s.minOrderHt, fee: "0" },
      ],
    };
  return { deliveryFeeMode: "fixed" as const, deliveryFeeFixed: s.deliveryFeeHt };
}

/** Minimum qu'ALTAIR ne sait pas suivre (« 6 cartons ») : noté sur la fiche, au lieu de disparaître (C03-366). */
const minimumNote = (s: SupplierCandidate) =>
  [
    s.minimumText && !francoInText(s.minimumText)
      ? /^franco/i.test(s.minimumText)
        ? s.minimumText
        : `Franco : ${s.minimumText}`
      : null,
    s.delivery?.note,
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 300) || undefined;

function supplierInput(s: SupplierCandidate) {
  const counted = s.minOrderHt ? null : francoInText(s.minimumText);
  return {
    name: s.name.slice(0, 120),
    defaultCategory: s.defaultCategory,
    contactName: s.contactName?.slice(0, 120) ?? undefined,
    email: s.email ?? undefined,
    orderEmail: s.orderEmails.join(", ") || undefined,
    customerRef: s.customerRef?.slice(0, 60) ?? undefined,
    phone: s.phone ?? undefined,
    siret: s.siret ?? undefined,
    addressLine: s.addressLine?.slice(0, 200) ?? undefined,
    postalCode: s.postalCode?.slice(0, 10) ?? undefined,
    city: s.city?.slice(0, 80) ?? undefined,
    minOrderHt: counted?.quantity ?? (s.minOrderHt && new D(s.minOrderHt).gt(0) ? s.minOrderHt : null),
    ...(counted ? { minOrderUnit: counted.unit } : {}),
    orderNote: minimumNote(s),
    ...feeRuleOf(s),
    family: s.family?.slice(0, 60) ?? undefined,
    ...(s.delivery && !s.planning
      ? {
          orderCutoff: s.delivery.orderCutoff,
          leadTimeDays: s.delivery.leadTimeDays,
          deliveryDays: s.delivery.deliveryDays,
        }
      : {}),
    ...(s.planning
      ? {
          orderCutoff: s.planning.orderCutoff,
          leadTimeDays: s.planning.leadTimeDays,
          deliveryDays: s.planning.deliveryDays,
          orderNote: s.planning.orderNote ?? undefined,
        }
      : {}),
  };
}

export interface CatalogueImportResult {
  suppliersCreated: number;
  suppliersCompleted: number;
  suppliersRestored: number;
  productsCreated: number;
  productsRepaired: number;
  offers: number;
  offersRemoved: number;
  supplierIds: string[];
  skipped: string[];
}

export async function importCatalogue(
  ctx: AccessContext,
  file: CatalogueFile,
  opts: { effectiveDate: string; fileName: string; only?: string[]; replace?: boolean },
  dbx: DB = defaultDb,
): Promise<CatalogueImportResult> {
  assertPermission(ctx, "purchases.manage");
  if (file.articles.length) assertPermission(ctx, "stock.manage");
  // Remplacer retire les anciens prix de tous les établissements : refusé avant la première écriture (C13-018).
  if (opts.replace) await requireAllEstablishments(ctx, dbx);
  const keep = opts.only ? new Set(opts.only) : null;
  const known = await existingByName(ctx, dbx);
  const ids = new Map<string, string>();
  const out: CatalogueImportResult = {
    suppliersCreated: 0,
    suppliersCompleted: 0,
    suppliersRestored: 0,
    productsCreated: 0,
    productsRepaired: 0,
    offers: 0,
    offersRemoved: 0,
    supplierIds: [],
    skipped: [],
  };
  const canRestore = await coversAllEstablishments(ctx, dbx);
  for (const s of file.suppliers) {
    if (keep && !keep.has(s.key)) continue;
    const existing = known.get(key(s.name));
    if (existing) {
      if (existing.archived) {
        if (!canRestore) {
          out.skipped.push(`${s.name} (${ARCHIVED_SKIP})`);
          continue;
        }
        await setSupplierArchived(ctx, existing.id, false, dbx);
        existing.archived = false;
        out.suppliersRestored++;
      }
      ids.set(s.key, existing.id);
      if (await completeSupplier(ctx, existing.id, s, dbx)) out.suppliersCompleted++;
      continue;
    }
    try {
      const row = await createSupplier(ctx, supplierInput(s), dbx);
      ids.set(s.key, row.id);
      known.set(key(s.name), { id: row.id, archived: false });
      out.suppliersCreated++;
    } catch (e) {
      console.error("[import fournisseurs]", s.name, e);
      out.skipped.push(s.name);
    }
  }
  const touched = new Set<string>();
  const bySupplier = new Map<string, ArticleCandidate[]>();
  for (const a of file.articles) {
    if (ids.has(a.supplierKey)) pushTo(bySupplier, a.supplierKey, a);
  }
  for (const [k, list] of bySupplier) {
    const supplierId = ids.get(k)!;
    const cat = file.suppliers.find((s) => s.key === k)?.defaultCategory ?? null;
    const rows = list
      .filter((a) => (PURCHASE_UNITS as readonly string[]).includes(a.unit))
      .map((a) => ({
        name: a.name,
        unit: a.unit,
        ref: a.ref,
        priceHt: a.unitPriceHt,
        packSize: a.packSize,
        packLabel: a.packLabel,
        category: cat === "other" ? null : cat,
        family: a.family ?? null,
        ...(a.vat ? { vatRate: a.vat } : {}),
      }));
    if (!rows.length) continue;
    const created = await createItemsFromPriceList(ctx, supplierId, rows, dbx, touched);
    out.productsCreated += created.created;
    out.productsRepaired += created.repaired;
    // Prix du conditionnement : article du fichier de même référence et même prix unitaire.
    // Produit à 0,00 dans le fichier : la fiche est créée, son prix reste inconnu et un prix déjà connu n'est pas effacé (C03-288).
    const priced = created.lines.filter((l) => new D(l.priceHt).gt(0));
    const lines = priced.map((l) => {
      const src = list.find((a) => (a.ref ?? null) === l.ref && new D(a.unitPriceHt).eq(l.priceHt));
      return {
        itemId: l.itemId,
        priceHt: l.priceHt,
        ref: l.ref,
        vatRate: l.vatRate,
        offerPriceHt: src?.packPriceHt ?? null,
        offerPackSize: src?.packSize ?? null,
        offerPackLabel: src?.packLabel ?? null,
      };
    });
    if (!lines.length) continue;
    const applied = await applyPriceList(
      ctx,
      supplierId,
      { fileName: opts.fileName.slice(0, 200), effectiveDate: opts.effectiveDate, basis: "pack", lines },
      dbx,
    );
    out.offers += lines.length;
    // La nouvelle mercuriale remplace l'ancienne : ses lignes absentes du fichier sont retirées (v0.225).
    if (opts.replace) out.offersRemoved += await replaceSupplierOffers(ctx, supplierId, applied.offerIds, dbx);
  }
  out.supplierIds = [...new Set(ids.values())];
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "supplier.catalogue_import",
    entityType: "organization",
    entityId: ctx.organizationId,
    after: {
      fileName: opts.fileName,
      suppliersCreated: out.suppliersCreated,
      suppliersCompleted: out.suppliersCompleted,
      suppliersRestored: out.suppliersRestored,
      productsCreated: out.productsCreated,
      productsRepaired: out.productsRepaired,
      offers: out.offers,
      offersRemoved: out.offersRemoved,
      replace: !!opts.replace,
      skipped: out.skipped.length,
    },
  });
  return out;
}

type SupplierRow = typeof schema.suppliers.$inferSelect;
type SupplierPatch = Partial<typeof schema.suppliers.$inferInsert>;

/** Champs vides de la fiche que le fichier sait remplir. */
function emptyFields(cur: SupplierRow, s: SupplierCandidate): SupplierPatch {
  const patch: SupplierPatch = {};
  if (!cur.orderEmail && s.orderEmails.length) patch.orderEmail = s.orderEmails.join(", ");
  if (!cur.email && s.email) patch.email = s.email;
  if (!cur.customerRef && s.customerRef) patch.customerRef = s.customerRef.slice(0, 60);
  // Franco déjà réglé en bouteilles ou en litres : le minimum en euros du fichier ne s'y ajoute pas.
  if (!cur.minOrderHt && !cur.minOrderQuantity && s.minOrderHt && new D(s.minOrderHt).gt(0))
    patch.minOrderHt = s.minOrderHt;
  else if (!cur.minOrderHt && !cur.minOrderQuantity && s.minimumText) {
    const counted = francoInText(s.minimumText);
    if (counted) Object.assign(patch, { minOrderQuantity: counted.quantity, minOrderUnit: counted.unit });
  }
  if (!cur.orderNote && minimumNote(s)) patch.orderNote = minimumNote(s);
  if (!cur.contactName && s.contactName) patch.contactName = s.contactName.slice(0, 120);
  if (!cur.phone && s.phone) patch.phone = s.phone;
  if (!cur.family && s.family) patch.family = s.family.slice(0, 60);
  if (s.delivery && !s.planning) {
    const d = s.delivery;
    if (cur.leadTimeDays === null && d.leadTimeDays !== null) patch.leadTimeDays = d.leadTimeDays;
    if (!cur.orderCutoff && d.orderCutoff) patch.orderCutoff = d.orderCutoff;
    if (!cur.deliveryDays.length && d.deliveryDays.length) patch.deliveryDays = d.deliveryDays;
  }
  return patch;
}

/** Planning fournisseurs : ce qu'il dit remplace la fiche. */
function planningFields(cur: SupplierRow, p: NonNullable<SupplierCandidate["planning"]>): SupplierPatch {
  const patch: SupplierPatch = {};
  if (p.leadTimeDays !== null && p.leadTimeDays !== cur.leadTimeDays) patch.leadTimeDays = p.leadTimeDays;
  if (p.orderCutoff !== null && p.orderCutoff !== cur.orderCutoff) patch.orderCutoff = p.orderCutoff;
  if (p.deliveryDays.length && p.deliveryDays.join() !== [...cur.deliveryDays].sort((a, b) => a - b).join())
    patch.deliveryDays = p.deliveryDays;
  if ((p.orderNote ?? null) !== (cur.orderNote ?? null)) patch.orderNote = p.orderNote;
  if (p.minOrderHt && !(cur.minOrderHt && new D(cur.minOrderHt).eq(p.minOrderHt))) {
    patch.minOrderHt = p.minOrderHt;
    // Le planning remplace le franco : l'ancien, en bouteilles ou en litres, l'emporterait sinon sur celui-ci.
    patch.minOrderQuantity = null;
    patch.minOrderUnit = null;
  } else if (!p.minOrderHt && cur.minOrderHt && !/^franco/i.test(p.orderNote ?? "")) patch.minOrderHt = null;
  return patch;
}

/**
 * Complète une fiche existante avec les champs vides seulement (e-mails de commande, numéro client, minimum, contact, téléphone, famille).
 * Le planning fournisseurs (v0.225), lui, remplace la règle de commande, le franco, le cas particulier et les jours de livraison.
 */
async function completeSupplier(ctx: AccessContext, id: string, s: SupplierCandidate, dbx: DB): Promise<boolean> {
  const T = schema.suppliers;
  const [cur] = await dbx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!cur) return false;
  const patch = { ...emptyFields(cur, s), ...(s.planning ? planningFields(cur, s.planning) : {}) };
  if (!Object.keys(patch).length) return false;
  await dbx.transaction(async (tx) => {
    await tx
      .update(T)
      .set(patch)
      .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier.update",
      entityType: "supplier",
      entityId: id,
      before: cur,
      after: { ...patch, source: "import" },
    });
  });
  return true;
}

/**
 * Logos trouvés sur le site de chaque fournisseur sans logo (domaine de ses e-mails de commande). Au plus `limit` fournisseurs,
 * 4 à la fois, arrêt à l'échéance : les autres restent en initiales et peuvent être relancés.
 */
export async function fetchSupplierLogos(
  ctx: AccessContext,
  supplierIds: string[] | null,
  opts: { fetcher?: Fetcher; hostOk?: (h: string) => Promise<boolean>; deadlineMs?: number; limit?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const T = schema.suppliers,
    L = schema.supplierLogos;
  const rows = await dbx
    .select({ id: T.id, email: T.email, orderEmail: T.orderEmail, logo: L.supplierId })
    .from(T)
    .leftJoin(L, eq(L.supplierId, T.id))
    .where(and(eq(T.organizationId, ctx.organizationId), isNull(T.archivedAt)));
  const missing = rows
    .filter((r) => !r.logo && (!supplierIds || supplierIds.includes(r.id)))
    .map((r) => ({ id: r.id, domain: siteDomainFromEmails([...orderMailboxes(r), ...(r.email ? [r.email] : [])]) }));
  const todo = missing.filter((r): r is { id: string; domain: string } => !!r.domain).slice(0, opts.limit ?? 80);
  const end = Date.now() + (opts.deadlineMs ?? 25_000);
  let found = 0,
    tried = 0;
  const queue = [...todo];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        if (Date.now() > end) return;
        tried++;
        const bytes = await fetchSiteLogo(r.domain, {
          fetcher: opts.fetcher,
          hostOk: opts.hostOk,
          maxBytes: LOGO_MAX_BYTES,
          accept: (b) => !!sniffImage(b),
        }).catch(logged("supplier-import", null));
        if (!bytes) continue;
        await saveSupplierLogo(ctx, r.id, bytes, dbx)
          .then(() => {
            found++;
          })
          .catch(logged("supplier-import", undefined));
      }
    }),
  );
  return {
    candidates: todo.length,
    tried,
    found,
    missing: missing.length,
    withoutSite: missing.length - missing.filter((r) => r.domain).length,
    left: todo.length - tried,
  };
}
