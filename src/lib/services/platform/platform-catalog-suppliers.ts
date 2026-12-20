/**
 * Base Achats commune, fournisseurs et prix (v0.227, « Partage tout » du porteur le 06/12/2026) : en plus des produits (v0.226),
 * la base partage les fiches fournisseurs (famille, e-mails de commande, franco, heure limite, délai, jours de livraison, frais,
 * cas particulier) et leurs prix par produit (référence, prix HT, conditionnement).
 *
 * Règles (ADR-227) :
 * - Inscription avec Achats (ou Achats ajouté) : fournisseurs visibles copiés (suppliers.platform_supplier_id), puis leurs prix
 *   sur les produits copiés (supplier_offers.platform_offer_id, historique de prix). Un fournisseur de même nom déjà présent
 *   est relié sans être modifié ; un prix déjà présent (même produit, fournisseur, référence) aussi.
 * - Modification d'une fiche : reportée CHAMP PAR CHAMP chez chaque abonné relié, seulement là où il a encore l'ancienne valeur.
 *   Le numéro client, le contact et les notes ne sont jamais partagés (propres au restaurant).
 * - Modification d'un prix : reportée tant que le restaurant n'a pas changé ce prix (prix négocié) ; un point d'historique est
 *   ajouté, et le prix catalogue du produit suit si ce fournisseur est son fournisseur habituel.
 * - Suppression d'un prix : retiré chez les abonnés qui ne l'ont pas changé. Suppression d'un fournisseur : ses prix d'abord,
 *   puis la fiche est archivée chez les abonnés qui n'ont ni commande ni facture ni autre prix chez lui.
 * - Masquer : plus proposé aux nouveaux abonnés.
 */
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { D } from "@/lib/finance";
import { offerUnitPrice } from "@/lib/finance/supplier-offers";
import { assertFeeTiers } from "@/lib/finance";
import type { SupplierCandidate } from "@/lib/imports/supplier-file";
import { PlatformActionError } from "@/lib/services/platform/platform";
import {
  CATALOG_CATEGORIES,
  assertCatalogManager,
  subscriberIds,
  todayParis,
  uniqueViolation,
  type Meta,
  type Tx,
} from "@/lib/services/platform/platform-catalog-common";
import { writeAudit } from "@/lib/services/core/audit";
import { resolveFamily } from "@/lib/purchasing/families";
import { isCalendarDay } from "@/lib/format/date-heure";

const S = () => schema.platformCatalogSuppliers;
const O = () => schema.platformCatalogOffers;
export type PSupplier = typeof schema.platformCatalogSuppliers.$inferSelect;
export type POffer = typeof schema.platformCatalogOffers.$inferSelect;

/** Champs d'une fiche fournisseur partagés avec les restaurants. */
export const SHARED_SUPPLIER_FIELDS = [
  "name",
  "family",
  "defaultCategory",
  "email",
  "orderEmail",
  "phone",
  "siret",
  "addressLine",
  "postalCode",
  "city",
  "minOrderHt",
  "orderCutoff",
  "leadTimeDays",
  "deliveryDays",
  "deliveryFeeMode",
  "deliveryFeeFixed",
  "deliveryFeeTiers",
  "orderNote",
] as const;
type SField = (typeof SHARED_SUPPLIER_FIELDS)[number];
export type SupplierValues = Pick<PSupplier, SField>;
type Tiers = { from: string; fee: string }[] | null;

const money = (v: unknown) => (v === null || v === undefined || v === "" ? null : new D(String(v)).toFixed(2));
const tiersKey = (t: Tiers | undefined) => (t ?? []).map((x) => `${money(x.from)}:${money(x.fee)}`).join("|");
const daysKey = (d: number[] | null | undefined) => [...(d ?? [])].sort((a, b) => a - b).join(",");
export function sameField(f: SField, a: unknown, b: unknown): boolean {
  if (f === "minOrderHt" || f === "deliveryFeeFixed") return money(a) === money(b);
  if (f === "deliveryDays") return daysKey(a as number[]) === daysKey(b as number[]);
  if (f === "deliveryFeeTiers") return tiersKey(a as Tiers) === tiersKey(b as Tiers);
  return ((a as string | number | null | undefined) ?? null) === ((b as string | number | null | undefined) ?? null);
}

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const amount = (label: string) =>
  z
    .union([z.string(), z.number()])
    .optional()
    .nullable()
    .transform((v) =>
      v === undefined || v === null || v === ""
        ? null
        : String(v)
            .replace(/[\s €]/g, "")
            .replace(",", "."),
    )
    .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), `${label} invalide (ex. 150)`);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const catalogSupplierSchema = z
  .object({
    name: z.string().trim().min(2, "Nom du fournisseur obligatoire").max(120),
    family: optText(60),
    defaultCategory: z.enum(CATALOG_CATEGORIES).default("food"),
    email: optText(200).refine((v) => v === null || EMAIL.test(v), "E-mail invalide"),
    orderEmail: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) =>
        v
          ? [
              ...new Set(
                v
                  .split(/[\s,;]+/)
                  .map((x) => x.toLowerCase())
                  .filter(Boolean),
              ),
            ].join(", ")
          : null,
      )
      .refine(
        (v) => v === null || (v.split(", ").length <= 5 && v.split(", ").every((x) => EMAIL.test(x))),
        "E-mails des commandes invalides (5 au plus, séparés par une virgule)",
      ),
    phone: optText(30),
    siret: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? v.replace(/\s/g, "") : null))
      .refine((v) => v === null || /^\d{14}$/.test(v), "Le SIRET compte 14 chiffres"),
    addressLine: optText(200),
    postalCode: optText(10),
    city: optText(80),
    minOrderHt: amount("Franco"),
    orderCutoff: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), "Heure limite au format HH:MM"),
    leadTimeDays: z
      .union([z.string(), z.number()])
      .optional()
      .nullable()
      .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
      .refine(
        (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 60),
        "Délai de livraison : jours entre 0 et 60",
      ),
    deliveryDays: z
      .array(z.union([z.string(), z.number()]))
      .optional()
      .nullable()
      .transform((v) => [...new Set((v ?? []).map(Number))].sort((a, b) => a - b))
      .refine((v) => v.every((d) => Number.isInteger(d) && d >= 1 && d <= 7), "Jours de livraison invalides"),
    deliveryFeeMode: z.enum(["none", "fixed", "tiers"]).default("none"),
    deliveryFeeFixed: amount("Frais de livraison"),
    deliveryFeeTiers: z
      .array(z.object({ from: z.string(), fee: z.string() }))
      .optional()
      .nullable()
      .transform((ts) =>
        (ts ?? [])
          .map((t) => ({
            from: t.from.replace(/[\s €]/g, "").replace(",", "."),
            fee: t.fee.replace(/[\s €]/g, "").replace(",", "."),
          }))
          .filter((t) => t.from !== "" || t.fee !== ""),
      )
      .refine(
        (ts) => ts.every((t) => /^\d{1,9}(\.\d{1,2})?$/.test(t.from) && /^\d{1,9}(\.\d{1,2})?$/.test(t.fee)),
        "Paliers : montants invalides",
      )
      .refine((ts) => {
        try {
          assertFeeTiers(ts);
          return true;
        } catch {
          return false;
        }
      }, "Paliers : chaque seuil doit être supérieur au précédent"),
    orderNote: optText(300),
  })
  .refine((v) => v.deliveryFeeMode !== "fixed" || v.deliveryFeeFixed !== null, {
    message: "Indiquez le montant des frais de livraison",
    path: ["deliveryFeeFixed"],
  })
  .refine((v) => v.deliveryFeeMode !== "tiers" || v.deliveryFeeTiers.length > 0, {
    message: "Ajoutez au moins un palier de frais",
    path: ["deliveryFeeTiers"],
  })
  .transform((v): SupplierValues => ({
    ...v,
    deliveryFeeFixed: v.deliveryFeeMode === "fixed" ? v.deliveryFeeFixed : null,
    deliveryFeeTiers: v.deliveryFeeMode === "tiers" ? v.deliveryFeeTiers : null,
  }));
export type CatalogSupplierInput = z.input<typeof catalogSupplierSchema>;

const decimal = (label: string, places: number) =>
  z
    .union([z.string(), z.number()])
    .transform((v) =>
      String(v)
        .replace(/[\s €]/g, "")
        .replace(",", "."),
    )
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${places}})?$`).test(v), `${label} invalide (ex. 12,50)`);
export const catalogOfferSchema = z
  .object({
    supplierId: z.string().uuid("Fournisseur obligatoire"),
    itemId: z.string().uuid("Produit obligatoire"),
    supplierRef: optText(60),
    label: optText(160),
    priceHt: decimal("Prix HT", 6),
    contentQuantity: z
      .union([z.string(), z.number()])
      .optional()
      .nullable()
      .transform((v) =>
        v === undefined || v === null || v === "" ? "1" : String(v).replace(/\s/g, "").replace(",", "."),
      )
      .refine((v) => /^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0), "Contenu invalide (ex. 5)"),
    packLabel: optText(40),
    netQuantity: z
      .union([z.string(), z.number()])
      .optional()
      .nullable()
      .transform((v) =>
        v === undefined || v === null || String(v).trim() === ""
          ? null
          : String(v).replace(/\s/g, "").replace(",", "."),
      )
      .refine(
        (v) => v === null || (/^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)),
        "Poids ou volume invalide (ex. 0,75)",
      ),
    netUnit: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v.trim() : null))
      .refine((v) => v === null || (NET_UNITS as readonly string[]).includes(v), "Unité invalide (L, cl, kg ou g)"),
    priceDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(isCalendarDay, "Date invalide")
      .optional()
      .nullable()
      .transform((v) => v || null),
  })
  .superRefine((v, ctx) => {
    if ((v.netQuantity === null) !== (v.netUnit === null))
      ctx.addIssue({
        code: "custom",
        path: ["netUnit"],
        message: "Indiquez le poids ou volume avec son unité (L, cl, kg ou g).",
      });
  })
  .transform((v) => {
    // « Pack de 6 » sans contenu saisi : 6 unités (v0.259).
    const fromPack = v.packLabel?.match(/pack de (\d{1,3})/i)?.[1];
    const qty = new D(v.contentQuantity === "1" && fromPack ? fromPack : v.contentQuantity);
    return {
      ...v,
      priceHt: new D(v.priceHt).toFixed(6),
      contentQuantity: qty.toFixed(4),
      packLabel: qty.eq(1) && !v.packLabel ? null : (v.packLabel ?? "Colis"),
      netQuantity: v.netQuantity === null ? null : new D(v.netQuantity).toFixed(4),
    };
  });
/** Conditionnements proposés pour un prix de la base (demande du porteur, 07/12/2026). */
export const PACK_CHOICES = [
  "Colis",
  "Carton",
  "Pack de 6",
  "Pack de 12",
  "Pack de 24",
  "Pièce",
  "Kg",
  "Bouteille",
  "Litre",
  "Fût",
  "Botte",
  "Paquet",
] as const;
/** Unités du poids ou volume d'une unité vendue. */
export const NET_UNITS = ["L", "cl", "kg", "g"] as const;
export type CatalogOfferInput = z.input<typeof catalogOfferSchema>;
type OfferValues = Pick<
  POffer,
  "supplierRef" | "label" | "priceHt" | "contentQuantity" | "contentUnit" | "packLabel" | "priceDate"
> &
  Partial<Pick<POffer, "netQuantity" | "netUnit">>;
const refKey = (r: string | null | undefined) => (r ?? "").trim().toLowerCase();
const sameOffer = (
  a: Pick<OfferValues, "priceHt" | "contentQuantity" | "packLabel" | "supplierRef">,
  b: Pick<OfferValues, "priceHt" | "contentQuantity" | "packLabel" | "supplierRef">,
) =>
  new D(a.priceHt).eq(b.priceHt) &&
  new D(a.contentQuantity).eq(b.contentQuantity) &&
  (a.packLabel ?? null) === (b.packLabel ?? null) &&
  refKey(a.supplierRef) === refKey(b.supplierRef);

/* ───────────── Copie chez un restaurant ───────────── */

type CatalogItemRow = typeof schema.platformCatalogItems.$inferSelect;

/** Fournisseurs de la base autorisés pour un compte (v0.230) : null = tous (par défaut), sinon ceux attribués depuis l'Admin. */
export async function allowedSuppliers(tx: Tx | DB, organizationId: string): Promise<Set<string> | null> {
  const [o] = await tx
    .select({ r: schema.organizations.platformSuppliersRestricted })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (!o?.r) return null;
  const rows = await tx
    .select({ id: schema.platformSupplierAssignments.supplierId })
    .from(schema.platformSupplierAssignments)
    .where(eq(schema.platformSupplierAssignments.organizationId, organizationId));
  return new Set(rows.map((r) => r.id));
}

/** Fournisseurs de la base masqués pour un restaurant (v0.288, Admin ALTAIR › Fournisseurs › Masquer…). */
export async function hiddenSuppliers(tx: Tx | DB, organizationId: string): Promise<Set<string>> {
  const H = schema.platformSupplierHidden;
  return new Set(
    (await tx.select({ id: H.supplierId }).from(H).where(eq(H.organizationId, organizationId))).map((r) => r.id),
  );
}

const AP = () => schema.platformOfferAccountPrices;
/** Prix propres à un compte (v0.302) : prix de la base → prix HT de ce compte. Absent = prix de la base. */
export async function accountPrices(
  tx: Tx | DB,
  organizationId: string,
  offerIds?: string[],
): Promise<Map<string, string>> {
  if (offerIds && !offerIds.length) return new Map();
  const rows = await tx
    .select({ id: AP().offerId, p: AP().priceHt })
    .from(AP())
    .where(and(eq(AP().organizationId, organizationId), offerIds ? inArray(AP().offerId, offerIds) : undefined));
  return new Map(rows.map((r) => [r.id, r.p]));
}
/** Comptes qui ont leur propre prix pour un prix de la base : compte → prix HT. */
async function pricesOfOffer(tx: Tx | DB, offerId: string): Promise<Map<string, string>> {
  const rows = await tx
    .select({ org: AP().organizationId, p: AP().priceHt })
    .from(AP())
    .where(eq(AP().offerId, offerId));
  return new Map(rows.map((r) => [r.org, r.p]));
}
const withPrice = <T extends { priceHt: string }>(o: T, p: string | undefined): T => (p ? { ...o, priceHt: p } : o);

/**
 * Ajoute des produits de la base dans une organisation (sans doublon nom + unité ; un produit identique non relié est relié).
 * Compte limité à certains fournisseurs (v0.230) : seulement les produits qu'un de ses fournisseurs vend dans la base.
 */
export async function addItemsToOrganization(
  tx: Tx,
  organizationId: string,
  items: CatalogItemRow[],
  userId: string | null,
): Promise<number> {
  const allowed = await allowedSuppliers(tx, organizationId);
  let list = items;
  if (allowed) {
    if (!allowed.size || !items.length) return 0;
    const sold = await tx
      .selectDistinct({ id: O().itemId })
      .from(O())
      .where(
        and(
          isNull(O().archivedAt),
          inArray(
            O().itemId,
            items.map((i) => i.id),
          ),
          inArray(O().supplierId, [...allowed]),
        ),
      );
    const ok = new Set(sold.map((r) => r.id));
    list = items.filter((i) => ok.has(i.id));
  }
  let added = 0;
  const I = schema.purchaseItems;
  for (const c of list) {
    const [same] = await tx
      .select({ id: I.id, link: I.platformItemId, vat: I.vatRate })
      .from(I)
      .where(
        and(eq(I.organizationId, organizationId), eq(I.unit, c.unit), sql`lower(${I.name}) = ${c.name.toLowerCase()}`),
      )
      .limit(1);
    if (same) {
      if (!same.link)
        await tx
          .update(I)
          .set({ platformItemId: c.id, ...(same.vat === null && c.vatRate !== null ? { vatRate: c.vatRate } : {}) })
          .where(eq(I.id, same.id));
      continue;
    }
    await tx.insert(I).values({
      organizationId,
      name: c.name,
      unit: c.unit,
      category: c.category,
      family: c.family,
      packLabel: c.packLabel,
      packSize: c.packSize,
      vatRate: c.vatRate,
      platformItemId: c.id,
    });
    added++;
  }
  if (added)
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "product.platform_add",
      entityType: "organization",
      entityId: organizationId,
      after: { added, source: "base_achats_altair" },
    });
  return added;
}

/** Auteur des lignes créées chez un restaurant : l'utilisateur de l'action, sinon le propriétaire du restaurant. */
async function authorFor(tx: Tx, organizationId: string, userId: string | null): Promise<string | null> {
  if (userId) return userId;
  const [m] = await tx
    .select({ u: schema.memberships.userId })
    .from(schema.memberships)
    .where(eq(schema.memberships.organizationId, organizationId))
    .orderBy(asc(schema.memberships.createdAt))
    .limit(1);
  return m?.u ?? null;
}

/**
 * Ajoute des fournisseurs et des prix de la base chez un restaurant, en une passe : fournisseur de même nom relié (jamais
 * modifié), prix seulement sur un produit relié de même unité, prix déjà présent relié. Les produits sans fournisseur habituel
 * reçoivent le moins cher comme fournisseur habituel et prix catalogue.
 */
export async function addSuppliersAndOffers(
  tx: Tx,
  organizationId: string,
  suppliersIn: PSupplier[],
  offersIn: POffer[],
  userId: string | null,
) {
  const allowed = await allowedSuppliers(tx, organizationId);
  // Fournisseurs masqués pour ce restaurant (v0.288) : ni fiche ni prix tant qu'ils restent cochés.
  const masked = await hiddenSuppliers(tx, organizationId);
  const ok = (id: string) => (!allowed || allowed.has(id)) && !masked.has(id);
  const suppliers = suppliersIn.filter((s) => ok(s.id));
  let offers = offersIn.filter((o) => ok(o.supplierId));
  // Prix réservés à certains restaurants (v0.259) : seulement si ce compte est coché.
  const reserved = offers.filter((o) => o.restricted);
  if (reserved.length) {
    const A = schema.platformOfferAssignments;
    const ok = new Set(
      (
        await tx
          .select({ id: A.offerId })
          .from(A)
          .where(
            and(
              eq(A.organizationId, organizationId),
              inArray(
                A.offerId,
                reserved.map((o) => o.id),
              ),
            ),
          )
      ).map((r) => r.id),
    );
    offers = offers.filter((o) => !o.restricted || ok.has(o.id));
  }
  if (!suppliers.length && !offers.length) return { suppliers: 0, offers: 0 };
  // Compte limité : les produits de ses fournisseurs arrivent avec eux.
  if (allowed && offers.length) {
    const its = await tx
      .select()
      .from(schema.platformCatalogItems)
      .where(
        and(
          isNull(schema.platformCatalogItems.archivedAt),
          isNull(schema.platformCatalogItems.hiddenAt),
          inArray(schema.platformCatalogItems.id, [...new Set(offers.map((o) => o.itemId))]),
        ),
      );
    await addItemsToOrganization(tx, organizationId, its, userId);
  }
  const author = await authorFor(tx, organizationId, userId);
  if (!author) return { suppliers: 0, offers: 0 };
  const RS = schema.suppliers,
    RI = schema.purchaseItems,
    RO = schema.supplierOffers;
  const own = await tx
    .select({ id: RS.id, name: RS.name, link: RS.platformSupplierId, archivedAt: RS.archivedAt })
    .from(RS)
    .where(eq(RS.organizationId, organizationId));
  const byLink = new Map(own.filter((r) => r.link && !r.archivedAt).map((r) => [r.link!, r.id]));
  const byName = new Map(own.map((r) => [r.name.toLowerCase(), r]));
  let addedSuppliers = 0;
  for (const s of suppliers) {
    if (byLink.has(s.id)) continue;
    const same = byName.get(s.name.toLowerCase());
    if (same) {
      if (!same.link && !same.archivedAt) {
        await tx.update(RS).set({ platformSupplierId: s.id }).where(eq(RS.id, same.id));
        byLink.set(s.id, same.id);
      }
      continue;
    }
    const values = Object.fromEntries(SHARED_SUPPLIER_FIELDS.map((f) => [f, s[f]])) as SupplierValues;
    const [row] = await tx
      .insert(RS)
      .values({ ...values, organizationId, platformSupplierId: s.id, createdBy: author })
      .returning({ id: RS.id });
    byLink.set(s.id, row!.id);
    byName.set(s.name.toLowerCase(), { id: row!.id, name: s.name, link: s.id, archivedAt: null });
    addedSuppliers++;
  }
  let addedOffers = 0;
  if (offers.length) {
    const items = await tx
      .select({
        id: RI.id,
        link: RI.platformItemId,
        unit: RI.unit,
        defaultSupplierId: RI.defaultSupplierId,
        catalogPriceHt: RI.catalogPriceHt,
      })
      .from(RI)
      .where(
        and(
          eq(RI.organizationId, organizationId),
          isNull(RI.archivedAt),
          inArray(RI.platformItemId, [...new Set(offers.map((o) => o.itemId))]),
        ),
      );
    const itemByLink = new Map(items.map((i) => [i.link!, i]));
    const current = items.length
      ? await tx
          .select({
            id: RO.id,
            itemId: RO.itemId,
            supplierId: RO.supplierId,
            ref: RO.supplierRef,
            link: RO.platformOfferId,
          })
          .from(RO)
          .where(
            and(
              eq(RO.organizationId, organizationId),
              isNull(RO.archivedAt),
              inArray(
                RO.itemId,
                items.map((i) => i.id),
              ),
            ),
          )
      : [];
    const key = (itemId: string, supplierId: string, ref: string | null) => `${itemId}|${supplierId}|${refKey(ref)}`;
    const byKey = new Map(current.map((o) => [key(o.itemId, o.supplierId, o.ref), o]));
    const linkedOffers = new Set(current.map((o) => o.link).filter(Boolean));
    // Prix masqués pour ce restaurant (v0.262) : il les reçoit déjà masqués dans Commander.
    const H = schema.platformOfferHidden;
    const masked = new Set(
      (
        await tx
          .select({ id: H.offerId })
          .from(H)
          .where(
            and(
              eq(H.organizationId, organizationId),
              inArray(
                H.offerId,
                offers.map((o) => o.id),
              ),
            ),
          )
      ).map((r) => r.id),
    );
    // Prix propre à ce compte (v0.302), sinon celui de la base.
    const ownPrice = await accountPrices(
      tx,
      organizationId,
      offers.map((o) => o.id),
    );
    const fresh: (typeof RO.$inferInsert)[] = [];
    for (const o of offers) {
      if (linkedOffers.has(o.id)) continue;
      const supplierId = byLink.get(o.supplierId),
        it = itemByLink.get(o.itemId);
      if (!supplierId || !it || it.unit !== o.contentUnit) continue;
      const k = key(it.id, supplierId, o.supplierRef);
      const same = byKey.get(k);
      if (same) {
        if (!same.link) await tx.update(RO).set({ platformOfferId: o.id }).where(eq(RO.id, same.id));
        continue;
      }
      byKey.set(k, { id: "", itemId: it.id, supplierId, ref: o.supplierRef, link: o.id });
      fresh.push({
        organizationId,
        itemId: it.id,
        supplierId,
        supplierRef: o.supplierRef,
        label: o.label,
        priceHt: ownPrice.get(o.id) ?? o.priceHt,
        contentQuantity: o.contentQuantity,
        contentUnit: o.contentUnit,
        packLabel: o.packLabel,
        priceDate: o.priceDate ?? todayParis(),
        source: "import",
        platformOfferId: o.id,
        createdBy: author,
        hiddenAt: masked.has(o.id) ? new Date() : null,
      });
    }
    for (let i = 0; i < fresh.length; i += 500) {
      const rows = await tx
        .insert(RO)
        .values(fresh.slice(i, i + 500))
        .returning();
      await tx.insert(schema.supplierOfferPrices).values(
        rows.map((r) => ({
          organizationId,
          offerId: r.id,
          priceHt: r.priceHt,
          contentQuantity: r.contentQuantity,
          contentUnit: r.contentUnit,
          effectiveDate: r.priceDate ?? todayParis(),
          source: "import",
          createdBy: author,
        })),
      );
      // Produit sans fournisseur habituel : le prix le moins cher (ramené à son unité) devient son prix catalogue.
      const best = new Map<string, { supplierId: string; unit: D; date: string; ref: string | null }>();
      for (const r of rows) {
        const it = items.find((x) => x.id === r.itemId)!;
        if (it.defaultSupplierId || it.catalogPriceHt) continue;
        const u = offerUnitPrice(
          { priceHt: r.priceHt, contentQuantity: r.contentQuantity, contentUnit: r.contentUnit },
          it.unit,
        );
        if (!u) continue;
        const cur = best.get(it.id);
        if (!cur || u.lt(cur.unit))
          best.set(it.id, { supplierId: r.supplierId, unit: u, date: r.priceDate ?? todayParis(), ref: r.supplierRef });
      }
      for (const [itemId, b] of best) {
        await tx
          .update(RI)
          .set({
            defaultSupplierId: b.supplierId,
            supplierRef: b.ref,
            catalogPriceHt: b.unit.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(6),
            catalogPriceDate: b.date,
            updatedAt: new Date(),
          })
          .where(eq(RI.id, itemId));
        const it = items.find((x) => x.id === itemId)!;
        it.defaultSupplierId = b.supplierId;
        it.catalogPriceHt = b.unit.toFixed(6);
      }
      addedOffers += rows.length;
    }
  }
  if (addedSuppliers || addedOffers)
    await writeAudit(tx, {
      organizationId,
      userId: author,
      action: "supplier.platform_add",
      entityType: "organization",
      entityId: organizationId,
      after: { suppliers: addedSuppliers, offers: addedOffers, source: "base_achats_altair" },
    });
  return { suppliers: addedSuppliers, offers: addedOffers };
}

/* ───────────── Report des modifications ───────────── */

/** Reporte une fiche modifiée, champ par champ, chez les restaurants qui ont encore l'ancienne valeur de ce champ. */
export async function propagateSupplierUpdate(
  tx: Tx,
  before: SupplierValues & { id: string },
  after: SupplierValues,
  userId: string,
): Promise<number> {
  const RS = schema.suppliers;
  const changed = SHARED_SUPPLIER_FIELDS.filter((f) => !sameField(f, before[f], after[f]));
  if (!changed.length) return 0;
  const linked = await tx
    .select()
    .from(RS)
    .where(and(eq(RS.platformSupplierId, before.id), isNull(RS.archivedAt)));
  let n = 0;
  for (const r of linked) {
    const patch: Partial<typeof RS.$inferInsert> = {};
    for (const f of changed) if (sameField(f, r[f], before[f])) (patch as Record<string, unknown>)[f] = after[f];
    if (patch.name) {
      const [clash] = await tx
        .select({ id: RS.id })
        .from(RS)
        .where(
          and(
            eq(RS.organizationId, r.organizationId),
            ne(RS.id, r.id),
            sql`lower(${RS.name}) = ${patch.name.toLowerCase()}`,
          ),
        )
        .limit(1);
      if (clash) delete patch.name;
    }
    if (!Object.keys(patch).length) continue;
    await tx.update(RS).set(patch).where(eq(RS.id, r.id));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId,
      action: "supplier.update",
      entityType: "supplier",
      entityId: r.id,
      before: Object.fromEntries(Object.keys(patch).map((k) => [k, r[k as SField]])),
      after: { ...patch, source: "base_achats_altair" },
    });
    n++;
  }
  return n;
}

/** Écrit un prix de la base chez un restaurant (prix, historique, prix catalogue du fournisseur habituel, journal). */
async function applyRestaurantOffer(
  tx: Tx,
  r: typeof schema.supplierOffers.$inferSelect,
  after: OfferValues,
  userId: string,
) {
  const RO = schema.supplierOffers,
    RI = schema.purchaseItems;
  const date = after.priceDate ?? todayParis();
  await tx
    .update(RO)
    .set({
      supplierRef: after.supplierRef,
      label: after.label,
      priceHt: after.priceHt,
      contentQuantity: after.contentQuantity,
      packLabel: after.packLabel,
      priceDate: date,
      source: "import",
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .where(eq(RO.id, r.id));
  const priceMoved = !new D(r.priceHt).eq(after.priceHt) || !new D(r.contentQuantity).eq(after.contentQuantity);
  if (priceMoved) {
    await tx.insert(schema.supplierOfferPrices).values({
      organizationId: r.organizationId,
      offerId: r.id,
      priceHt: after.priceHt,
      contentQuantity: after.contentQuantity,
      contentUnit: r.contentUnit,
      effectiveDate: date,
      source: "import",
      createdBy: userId,
    });
    const [it] = await tx.select().from(RI).where(eq(RI.id, r.itemId));
    const unit =
      it && it.defaultSupplierId === r.supplierId
        ? offerUnitPrice(
            { priceHt: after.priceHt, contentQuantity: after.contentQuantity, contentUnit: r.contentUnit },
            it.unit,
          )
        : null;
    if (it && unit && !(it.catalogPriceHt && new D(it.catalogPriceHt).eq(unit.toDecimalPlaces(6, D.ROUND_HALF_UP)))) {
      const price = unit.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(6);
      await tx
        .update(RI)
        .set({ catalogPriceHt: price, catalogPriceDate: date, updatedAt: new Date() })
        .where(eq(RI.id, it.id));
      await tx.insert(schema.catalogPriceChanges).values({
        organizationId: r.organizationId,
        itemId: it.id,
        supplierId: r.supplierId,
        oldPriceHt: it.catalogPriceHt,
        newPriceHt: price,
        effectiveDate: date,
        source: "import",
        fileName: "Base Achats ALTAIR",
        createdBy: userId,
      });
    }
  }
  await writeAudit(tx, {
    organizationId: r.organizationId,
    userId,
    action: "supplier_offer.update",
    entityType: "supplier_offer",
    entityId: r.id,
    before: { priceHt: r.priceHt, contentQuantity: r.contentQuantity, supplierRef: r.supplierRef },
    after: {
      priceHt: after.priceHt,
      contentQuantity: after.contentQuantity,
      supplierRef: after.supplierRef,
      source: "base_achats_altair",
    },
  });
}

/**
 * Reporte un prix modifié chez les restaurants qui ne l'ont pas changé ; historique et prix catalogue suivent. Un compte qui a
 * son propre prix (v0.302) le garde : seuls la référence, le libellé et le conditionnement le suivent.
 */
export async function propagateOfferUpdate(
  tx: Tx,
  before: POffer,
  after: OfferValues,
  userId: string,
): Promise<number> {
  const RO = schema.supplierOffers;
  if (sameOffer(before, after) && (before.label ?? null) === (after.label ?? null)) return 0;
  const linked = await tx
    .select()
    .from(RO)
    .where(and(eq(RO.platformOfferId, before.id), isNull(RO.archivedAt)));
  const own = linked.length ? await pricesOfOffer(tx, before.id) : new Map<string, string>();
  let n = 0;
  for (const r of linked) {
    const p = own.get(r.organizationId);
    const b = withPrice(before, p),
      a = withPrice(after, p);
    if (!sameOffer(r, b) || r.contentUnit !== a.contentUnit) continue;
    if (sameOffer(r, a) && (r.label ?? null) === (a.label ?? null)) continue;
    if (refKey(a.supplierRef) !== refKey(r.supplierRef)) {
      const [clash] = await tx
        .select({ id: RO.id })
        .from(RO)
        .where(
          and(
            eq(RO.itemId, r.itemId),
            eq(RO.supplierId, r.supplierId),
            ne(RO.id, r.id),
            isNull(RO.archivedAt),
            sql`lower(coalesce(${RO.supplierRef}, '')) = ${refKey(a.supplierRef)}`,
          ),
        )
        .limit(1);
      if (clash) continue;
    }
    await applyRestaurantOffer(tx, r, a, userId);
    n++;
  }
  return n;
}

/** Retire un prix supprimé de la base chez les restaurants qui ne l'ont pas changé. */
export async function propagateOfferDelete(tx: Tx, offer: POffer, userId: string): Promise<number> {
  const RO = schema.supplierOffers;
  const linked = await tx
    .select()
    .from(RO)
    .where(and(eq(RO.platformOfferId, offer.id), isNull(RO.archivedAt)));
  const own = linked.length ? await pricesOfOffer(tx, offer.id) : new Map<string, string>();
  let n = 0;
  for (const r of linked) {
    if (!sameOffer(r, withPrice(offer, own.get(r.organizationId)))) continue;
    await tx
      .update(RO)
      .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
      .where(eq(RO.id, r.id));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId,
      action: "supplier_offer.archive",
      entityType: "supplier_offer",
      entityId: r.id,
      after: { source: "base_achats_altair" },
    });
    n++;
  }
  return n;
}

/** Archive les prix d'un produit de la base (produit supprimé) et les retire chez les restaurants. */
export async function archiveOffersOfItem(tx: Tx, itemId: string, userId: string): Promise<number> {
  const rows = await tx
    .update(O())
    .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
    .where(and(eq(O().itemId, itemId), isNull(O().archivedAt)))
    .returning();
  let n = 0;
  for (const o of rows) n += await propagateOfferDelete(tx, o, userId);
  return n;
}

/* ───────────── Gestion depuis l'administration ───────────── */

export async function listCatalogSuppliersUnscoped(userId: string, dbx: DB = defaultDb, account: string | null = null) {
  await assertCatalogManager(userId, dbx);
  const suppliers = await dbx
    .select()
    .from(S())
    .where(isNull(S().archivedAt))
    .orderBy(asc(sql`lower(coalesce(${S().family}, 'zzz'))`), asc(sql`lower(${S().name})`));
  const offers = await dbx
    .select({ o: O(), item: schema.platformCatalogItems.name, unit: schema.platformCatalogItems.unit })
    .from(O())
    .innerJoin(schema.platformCatalogItems, eq(schema.platformCatalogItems.id, O().itemId))
    .where(and(isNull(O().archivedAt), isNull(schema.platformCatalogItems.archivedAt)))
    .orderBy(asc(sql`lower(${schema.platformCatalogItems.name})`));
  const linked = await dbx
    .select({ id: schema.suppliers.platformSupplierId, n: sql<number>`count(*)::int` })
    .from(schema.suppliers)
    .where(and(isNull(schema.suppliers.archivedAt), sql`${schema.suppliers.platformSupplierId} IS NOT NULL`))
    .groupBy(schema.suppliers.platformSupplierId);
  const assignments = await dbx
    .select({ offerId: schema.platformOfferAssignments.offerId, orgId: schema.platformOfferAssignments.organizationId })
    .from(schema.platformOfferAssignments);
  const byOffer = new Map<string, string[]>();
  for (const a of assignments) byOffer.set(a.offerId, [...(byOffer.get(a.offerId) ?? []), a.orgId]);
  const clients = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        sql`${schema.organizations.modulePacks} ? 'achats'`,
      ),
    )
    .orderBy(asc(sql`lower(${schema.organizations.name})`));
  // Par compte (v0.302) : fournisseurs utilisés par chaque compte et prix propres au compte choisi.
  const usedBy = await accountsBySupplier(
    dbx,
    suppliers.map((x) => x.id),
    clients.map((c) => c.id),
  );
  const own =
    account && clients.some((c) => c.id === account) ? await accountPrices(dbx, account) : new Map<string, string>();
  return {
    suppliers,
    offers: offers.map((r) => ({
      ...r.o,
      itemName: r.item,
      itemUnit: r.unit,
      restaurantIds: byOffer.get(r.o.id) ?? [],
      accountPriceHt: own.get(r.o.id) ?? null,
    })),
    restaurantsPerSupplier: new Map(linked.map((r) => [r.id!, r.n])),
    clients,
    usedBy,
  };
}

async function loadSupplier(tx: Tx | DB, id: string) {
  if (!z.string().uuid().safeParse(id).success)
    throw new PlatformActionError("Fournisseur introuvable.", { code: "introuvable" });
  const [row] = await tx
    .select()
    .from(S())
    .where(and(eq(S().id, id), isNull(S().archivedAt)));
  if (!row) throw new PlatformActionError("Fournisseur introuvable ou supprimé.", { code: "introuvable" });
  return row;
}
async function loadOffer(tx: Tx | DB, id: string) {
  if (!z.string().uuid().safeParse(id).success)
    throw new PlatformActionError("Prix introuvable.", { code: "introuvable" });
  const [row] = await tx
    .select()
    .from(O())
    .where(and(eq(O().id, id), isNull(O().archivedAt)));
  if (!row) throw new PlatformActionError("Prix introuvable ou supprimé.", { code: "introuvable" });
  return row;
}

export async function createCatalogSupplierUnscoped(
  userId: string,
  input: CatalogSupplierInput,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const parsed = catalogSupplierSchema.parse(input);
  const v = {
    ...parsed,
    family: parsed.family
      ? resolveFamily(
          parsed.family,
          (await dbx.selectDistinct({ f: S().family }).from(S()).where(isNull(S().archivedAt))).map((r) => r.f),
        )
      : null,
  };
  try {
    return await dbx.transaction(async (tx) => {
      const [row] = await tx
        .insert(S())
        .values({ ...v, updatedBy: userId })
        .returning();
      let restaurants = 0;
      for (const org of await subscriberIds(tx))
        restaurants += (await addSuppliersAndOffers(tx, org, [row!], [], userId)).suppliers;
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "platform.catalog_supplier_create",
        entityType: "platform_catalog_supplier",
        entityId: row!.id,
        ip: meta.ip,
        after: { ...v, restaurants },
      });
      return { supplier: row!, restaurants };
    });
  } catch (e) {
    if (uniqueViolation(e)) throw new PlatformActionError("Un fournisseur de la base porte déjà ce nom.");
    throw e;
  }
}

export async function updateCatalogSupplierUnscoped(
  userId: string,
  id: string,
  input: CatalogSupplierInput,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const parsed = catalogSupplierSchema.parse(input);
  const v = {
    ...parsed,
    family: parsed.family
      ? resolveFamily(
          parsed.family,
          (await dbx.selectDistinct({ f: S().family }).from(S()).where(isNull(S().archivedAt))).map((r) => r.f),
        )
      : null,
  };
  try {
    return await dbx.transaction(async (tx) => {
      const before = await loadSupplier(tx, id);
      const [row] = await tx
        .update(S())
        .set({ ...v, updatedBy: userId, updatedAt: new Date() })
        .where(eq(S().id, id))
        .returning();
      const restaurants = await propagateSupplierUpdate(tx, before, v, userId);
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "platform.catalog_supplier_update",
        entityType: "platform_catalog_supplier",
        entityId: id,
        ip: meta.ip,
        before,
        after: { ...v, restaurants },
      });
      return { supplier: row!, restaurants };
    });
  } catch (e) {
    if (uniqueViolation(e)) throw new PlatformActionError("Un autre fournisseur de la base porte déjà ce nom.");
    throw e;
  }
}

export async function setCatalogSupplierHiddenUnscoped(
  userId: string,
  id: string,
  hidden: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  await dbx.transaction(async (tx) => {
    await loadSupplier(tx, id);
    await tx
      .update(S())
      .set({ hiddenAt: hidden ? new Date() : null, updatedBy: userId, updatedAt: new Date() })
      .where(eq(S().id, id));
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: hidden ? "platform.catalog_supplier_hide" : "platform.catalog_supplier_show",
      entityType: "platform_catalog_supplier",
      entityId: id,
      ip: meta.ip,
    });
  });
}

/** Supprime un fournisseur de la base : ses prix d'abord, puis sa fiche chez les restaurants qui n'ont rien fait avec lui. */
export async function deleteCatalogSupplierInTx(tx: Tx, supplier: PSupplier, userId: string) {
  const RS = schema.suppliers,
    RO = schema.supplierOffers;
  await tx
    .update(S())
    .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
    .where(eq(S().id, supplier.id));
  const offers = await tx
    .update(O())
    .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
    .where(and(eq(O().supplierId, supplier.id), isNull(O().archivedAt)))
    .returning();
  let prices = 0,
    restaurants = 0;
  for (const o of offers) prices += await propagateOfferDelete(tx, o, userId);
  const linked = await tx
    .select()
    .from(RS)
    .where(and(eq(RS.platformSupplierId, supplier.id), isNull(RS.archivedAt)));
  for (const r of linked) {
    const used = await tx.execute(
      sql`SELECT EXISTS (SELECT 1 FROM purchase_orders WHERE supplier_id = ${r.id}) OR EXISTS (SELECT 1 FROM purchase_invoices WHERE supplier_id = ${r.id}) AS used`,
    );
    if ((used.rows[0] as { used?: boolean } | undefined)?.used) continue;
    const [offer] = await tx
      .select({ id: RO.id })
      .from(RO)
      .where(and(eq(RO.supplierId, r.id), isNull(RO.archivedAt)))
      .limit(1);
    if (offer) continue;
    await tx.update(RS).set({ archivedAt: new Date() }).where(eq(RS.id, r.id));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId,
      action: "supplier.archive",
      entityType: "supplier",
      entityId: r.id,
      after: { source: "base_achats_altair" },
    });
    restaurants++;
  }
  return { prices, restaurants };
}

export async function deleteCatalogSupplierUnscoped(
  userId: string,
  id: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const s = await loadSupplier(tx, id);
    const r = await deleteCatalogSupplierInTx(tx, s, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_supplier_delete",
      entityType: "platform_catalog_supplier",
      entityId: id,
      ip: meta.ip,
      before: s,
      after: r,
    });
    return r;
  });
}

export async function saveCatalogOfferUnscoped(
  userId: string,
  id: string | null,
  input: CatalogOfferInput,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const v = catalogOfferSchema.parse(input);
  try {
    return await dbx.transaction(async (tx) => {
      await loadSupplier(tx, v.supplierId);
      const [item] = await tx
        .select()
        .from(schema.platformCatalogItems)
        .where(and(eq(schema.platformCatalogItems.id, v.itemId), isNull(schema.platformCatalogItems.archivedAt)));
      if (!item) throw new PlatformActionError("Produit introuvable dans la base.", { code: "introuvable" });
      const values = {
        supplierRef: v.supplierRef,
        label: v.label,
        priceHt: v.priceHt,
        contentQuantity: v.contentQuantity,
        contentUnit: item.unit,
        packLabel: v.packLabel,
        netQuantity: v.netQuantity,
        netUnit: v.netUnit,
        priceDate: v.priceDate ?? todayParis(),
      };
      let restaurants = 0,
        row: POffer;
      if (id) {
        const before = await loadOffer(tx, id);
        if (before.supplierId !== v.supplierId || before.itemId !== v.itemId)
          throw new PlatformActionError("Prix introuvable.", { code: "introuvable" });
        [row] = (await tx
          .update(O())
          .set({ ...values, updatedBy: userId, updatedAt: new Date() })
          .where(eq(O().id, id))
          .returning()) as [POffer];
        restaurants = await propagateOfferUpdate(tx, before, values, userId);
      } else {
        [row] = (await tx
          .insert(O())
          .values({ ...values, supplierId: v.supplierId, itemId: v.itemId, updatedBy: userId })
          .returning()) as [POffer];
        for (const org of await subscriberIds(tx))
          restaurants += (await addSuppliersAndOffers(tx, org, [], [row], userId)).offers;
      }
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: id ? "platform.catalog_offer_update" : "platform.catalog_offer_create",
        entityType: "platform_catalog_offer",
        entityId: row.id,
        ip: meta.ip,
        after: { ...values, item: item.name, restaurants },
      });
      return { offer: row, restaurants };
    });
  } catch (e) {
    if (uniqueViolation(e))
      throw new PlatformActionError("Ce fournisseur a déjà un prix pour ce produit avec cette référence.");
    throw e;
  }
}

export async function deleteCatalogOfferUnscoped(
  userId: string,
  id: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const o = await loadOffer(tx, id);
    await tx
      .update(O())
      .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
      .where(eq(O().id, id));
    const restaurants = await propagateOfferDelete(tx, o, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_offer_delete",
      entityType: "platform_catalog_offer",
      entityId: id,
      ip: meta.ip,
      before: o,
      after: { restaurants },
    });
    return { restaurants };
  });
}

/**
 * Restaurants qui peuvent utiliser un prix de la base (v0.259, demande du porteur du 07/12/2026) : « tous » (par défaut) ou
 * « seulement ceux cochés ». Un restaurant coché reçoit aussitôt le prix (et le fournisseur, le produit s'il ne les a pas) ;
 * un restaurant décoché le perd (prix relié archivé, même s'il l'avait modifié : c'est le choix de l'administration).
 */
export async function setCatalogOfferRestaurantsUnscoped(
  userId: string,
  offerId: string,
  input: { restricted: boolean; organizationIds: string[] },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const ids = [...new Set(input.organizationIds.filter((x) => z.string().uuid().safeParse(x).success))];
  return dbx.transaction(async (tx) => {
    const offer = await loadOffer(tx, offerId);
    const subscribers = new Set(await subscriberIds(tx));
    const chosen = ids.filter((x) => subscribers.has(x));
    if (input.restricted && !chosen.length)
      throw new PlatformActionError("Cochez au moins un restaurant, ou choisissez « Tous les restaurants ».");
    const A = schema.platformOfferAssignments,
      RO = schema.supplierOffers;
    const before = offer.restricted
      ? new Set((await tx.select({ id: A.organizationId }).from(A).where(eq(A.offerId, offerId))).map((r) => r.id))
      : subscribers;
    await tx
      .update(O())
      .set({ restricted: input.restricted, updatedBy: userId, updatedAt: new Date() })
      .where(eq(O().id, offerId));
    await tx.delete(A).where(eq(A.offerId, offerId));
    if (input.restricted)
      await tx.insert(A).values(chosen.map((organizationId) => ({ offerId, organizationId, createdBy: userId })));
    const after = input.restricted ? new Set(chosen) : subscribers;
    // Retraits : le prix relié est archivé chez les restaurants décochés.
    let removed = 0;
    const linked = await tx
      .select()
      .from(RO)
      .where(and(eq(RO.platformOfferId, offerId), isNull(RO.archivedAt)));
    for (const r of linked) {
      if (after.has(r.organizationId)) continue;
      await tx
        .update(RO)
        .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
        .where(eq(RO.id, r.id));
      await writeAudit(tx, {
        organizationId: r.organizationId,
        userId,
        action: "supplier_offer.archive",
        entityType: "supplier_offer",
        entityId: r.id,
        after: { source: "base_achats_altair", reason: "restaurant_non_autorise" },
      });
      removed++;
    }
    // Ajouts : restaurants nouvellement autorisés.
    let added = 0;
    const [supplier] = await tx.select().from(S()).where(eq(S().id, offer.supplierId));
    const fresh = { ...offer, restricted: input.restricted };
    for (const org of after)
      if (!before.has(org) || !linked.some((r) => r.organizationId === org))
        added += (await addSuppliersAndOffers(tx, org, supplier ? [supplier] : [], [fresh], userId)).offers;
    const out = {
      restricted: input.restricted,
      restaurants: input.restricted ? chosen.length : subscribers.size,
      added,
      removed,
    };
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_offer_restaurants",
      entityType: "platform_catalog_offer",
      entityId: offerId,
      ip: meta.ip,
      after: { ...out, organizationIds: chosen },
    });
    return out;
  });
}

/**
 * Restaurants pour lesquels un prix de la base est masqué dans Commander (v0.262, demande du porteur du 08/12/2026 :
 * « quand je masque […] sélectionner ceux à qui c'est masqué et ceux à qui c'est pas masqué »).
 */
export async function offerHiddenRestaurantsUnscoped(userId: string, offerIds: string[], dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const ids = [...new Set(offerIds.filter((x) => z.string().uuid().safeParse(x).success))];
  const H = schema.platformOfferHidden;
  const rows = ids.length
    ? await dbx.select({ offerId: H.offerId, orgId: H.organizationId }).from(H).where(inArray(H.offerId, ids))
    : [];
  const hiddenByOffer = new Map<string, string[]>();
  for (const r of rows) hiddenByOffer.set(r.offerId, [...(hiddenByOffer.get(r.offerId) ?? []), r.orgId]);
  const clients = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        sql`${schema.organizations.modulePacks} ? 'achats'`,
      ),
    )
    .orderBy(asc(sql`lower(${schema.organizations.name})`));
  return { clients, hiddenByOffer };
}

/**
 * Masque un prix de la base dans Commander pour les restaurants cochés, et le montre aux autres (v0.262). Le prix reste dans
 * leur mercuriale (« Masqué dans Commandes ») ; un restaurant qui le reçoit plus tard le reçoit masqué s'il est coché.
 */
export async function setOfferHiddenRestaurantsUnscoped(
  userId: string,
  offerId: string,
  organizationIds: string[],
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const ids = [...new Set(organizationIds.filter((x) => z.string().uuid().safeParse(x).success))];
  return dbx.transaction(async (tx) => {
    await loadOffer(tx, offerId);
    const subscribers = new Set(await subscriberIds(tx));
    const chosen = new Set(ids.filter((x) => subscribers.has(x)));
    const H = schema.platformOfferHidden,
      RO = schema.supplierOffers;
    await tx.delete(H).where(eq(H.offerId, offerId));
    if (chosen.size)
      await tx.insert(H).values([...chosen].map((organizationId) => ({ offerId, organizationId, createdBy: userId })));
    let changed = 0;
    const linked = await tx
      .select()
      .from(RO)
      .where(and(eq(RO.platformOfferId, offerId), isNull(RO.archivedAt)));
    for (const r of linked) {
      const want = chosen.has(r.organizationId);
      if (!!r.hiddenAt === want) continue;
      await tx
        .update(RO)
        .set({ hiddenAt: want ? new Date() : null, updatedBy: userId, updatedAt: new Date() })
        .where(eq(RO.id, r.id));
      await writeAudit(tx, {
        organizationId: r.organizationId,
        userId,
        action: want ? "supplier_offer.hide" : "supplier_offer.show",
        entityType: "supplier_offer",
        entityId: r.id,
        after: { source: "base_achats_altair", hidden: want },
      });
      changed++;
    }
    const out = { hidden: chosen.size, total: subscribers.size, changed };
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_offer_hidden",
      entityType: "platform_catalog_offer",
      entityId: offerId,
      ip: meta.ip,
      after: { ...out, organizationIds: [...chosen] },
    });
    return out;
  });
}

/** Fiche reliée archivée chez ce restaurant (masquée) : historique gardé, plus proposée dans Commander. */
async function hideSupplierForOrg(tx: Tx, supplierId: string, organizationId: string, userId: string): Promise<number> {
  const RS = schema.suppliers;
  let n = 0;
  for (const r of await tx
    .select()
    .from(RS)
    .where(and(eq(RS.organizationId, organizationId), eq(RS.platformSupplierId, supplierId), isNull(RS.archivedAt)))) {
    await tx.update(RS).set({ archivedAt: new Date() }).where(eq(RS.id, r.id));
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "supplier.platform_hide",
      entityType: "supplier",
      entityId: r.id,
      after: { source: "base_achats_altair", hidden: true },
    });
    n++;
  }
  return n;
}

/** Fiche revenue chez ce restaurant (désarchivée ou ajoutée avec ses prix), sauf compte limité qui ne l'a pas cochée. */
async function showSupplierForOrg(tx: Tx, base: PSupplier, organizationId: string, userId: string): Promise<number> {
  const RS = schema.suppliers;
  const allowed = await allowedSuppliers(tx, organizationId);
  if (allowed && !allowed.has(base.id)) return 0;
  let changed = 0;
  const linked = await tx
    .select()
    .from(RS)
    .where(and(eq(RS.organizationId, organizationId), eq(RS.platformSupplierId, base.id)));
  const archived = linked.filter((x) => x.archivedAt);
  if (archived.length && !linked.some((x) => !x.archivedAt)) {
    const r = archived.sort((a, b) => b.archivedAt!.getTime() - a.archivedAt!.getTime())[0]!;
    await tx.update(RS).set({ archivedAt: null }).where(eq(RS.id, r.id));
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "supplier.platform_show",
      entityType: "supplier",
      entityId: r.id,
      after: { source: "base_achats_altair", hidden: false },
    });
    changed++;
  }
  const offers = await tx
    .select({ o: O() })
    .from(O())
    .innerJoin(schema.platformCatalogItems, eq(schema.platformCatalogItems.id, O().itemId))
    .where(and(isNull(O().archivedAt), isNull(schema.platformCatalogItems.archivedAt), eq(O().supplierId, base.id)));
  const added = await addSuppliersAndOffers(
    tx,
    organizationId,
    [base],
    offers.map((r) => r.o),
    userId,
  );
  return changed + (added.suppliers ? 1 : 0);
}

/**
 * Restaurants pour lesquels un fournisseur de la base est masqué (v0.288, demande du porteur du 08/12/2026 : « sur chaque
 * fournisseur, masqué pour un restaurant ou non, ou plusieurs »).
 */
export async function supplierHiddenRestaurantsUnscoped(userId: string, supplierIds: string[], dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const ids = [...new Set(supplierIds.filter((x) => z.string().uuid().safeParse(x).success))];
  const H = schema.platformSupplierHidden;
  const rows = ids.length
    ? await dbx.select({ supplierId: H.supplierId, orgId: H.organizationId }).from(H).where(inArray(H.supplierId, ids))
    : [];
  const hiddenBySupplier = new Map<string, string[]>();
  for (const r of rows) hiddenBySupplier.set(r.supplierId, [...(hiddenBySupplier.get(r.supplierId) ?? []), r.orgId]);
  const clients = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        sql`${schema.organizations.modulePacks} ? 'achats'`,
      ),
    )
    .orderBy(asc(sql`lower(${schema.organizations.name})`));
  return { clients, hiddenBySupplier };
}

/**
 * Masque un fournisseur de la base pour les restaurants cochés et le montre aux autres (v0.288). Masqué : sa fiche est
 * archivée chez eux (commandes et factures gardées, plus proposé dans Commander) et ne leur revient pas. Démasqué : sa fiche
 * revient (désarchivée ou ajoutée avec ses prix), sauf pour un compte limité à des fournisseurs qui ne l'a pas coché.
 */
export async function setSupplierHiddenRestaurantsUnscoped(
  userId: string,
  supplierId: string,
  organizationIds: string[],
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  if (!z.string().uuid().safeParse(supplierId).success)
    throw new PlatformActionError("Fournisseur introuvable.", { code: "introuvable" });
  const ids = [...new Set(organizationIds.filter((x) => z.string().uuid().safeParse(x).success))];
  return dbx.transaction(async (tx) => {
    const [base] = await tx
      .select()
      .from(S())
      .where(and(eq(S().id, supplierId), isNull(S().archivedAt)));
    if (!base) throw new PlatformActionError("Fournisseur introuvable.", { code: "introuvable" });
    const subscribers = await subscriberIds(tx);
    const chosen = new Set(ids.filter((x) => subscribers.includes(x)));
    const H = schema.platformSupplierHidden;
    const before = new Set(
      (await tx.select({ id: H.organizationId }).from(H).where(eq(H.supplierId, supplierId))).map((r) => r.id),
    );
    await tx.delete(H).where(eq(H.supplierId, supplierId));
    if (chosen.size)
      await tx
        .insert(H)
        .values([...chosen].map((organizationId) => ({ supplierId, organizationId, createdBy: userId })));
    let changed = 0;
    for (const organizationId of subscribers) {
      const want = chosen.has(organizationId);
      if (want === before.has(organizationId)) continue;
      changed += want
        ? await hideSupplierForOrg(tx, supplierId, organizationId, userId)
        : await showSupplierForOrg(tx, base, organizationId, userId);
    }
    const out = { hidden: chosen.size, total: subscribers.length, changed };
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_supplier_hidden",
      entityType: "platform_catalog_supplier",
      entityId: supplierId,
      ip: meta.ip,
      after: { ...out, organizationIds: [...chosen] },
    });
    return out;
  });
}

/* ───────────── Fournisseurs et prix par compte (v0.302) ───────────── */

/** Compte abonné à Achats, sinon erreur. */
async function loadAccount(tx: Tx | DB, organizationId: string) {
  if (!z.string().uuid().safeParse(organizationId).success || !(await subscriberIds(tx)).includes(organizationId))
    throw new PlatformActionError("Établissement introuvable.", { code: "introuvable" });
}

/** Comptes qui utilisent chaque fournisseur de la base : autorisé (tous, ou coché pour un compte limité) et non masqué. */
export async function accountsBySupplier(
  tx: Tx | DB,
  supplierIds: string[],
  organizationIds: string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(supplierIds.map((id) => [id, new Set<string>()]));
  if (!supplierIds.length || !organizationIds.length) return out;
  const orgs = await tx
    .select({ id: schema.organizations.id, r: schema.organizations.platformSuppliersRestricted })
    .from(schema.organizations)
    .where(inArray(schema.organizations.id, organizationIds));
  const A = schema.platformSupplierAssignments,
    H = schema.platformSupplierHidden;
  const assigned = new Set(
    (
      await tx
        .select({ s: A.supplierId, o: A.organizationId })
        .from(A)
        .where(inArray(A.organizationId, organizationIds))
    ).map((r) => `${r.s}|${r.o}`),
  );
  const hidden = new Set(
    (
      await tx
        .select({ s: H.supplierId, o: H.organizationId })
        .from(H)
        .where(inArray(H.organizationId, organizationIds))
    ).map((r) => `${r.s}|${r.o}`),
  );
  for (const sid of supplierIds)
    for (const o of orgs)
      if ((!o.r || assigned.has(`${sid}|${o.id}`)) && !hidden.has(`${sid}|${o.id}`)) out.get(sid)!.add(o.id);
  return out;
}

/** Établissements abonnés et ceux qui utilisent un fournisseur de la base (cases de la mercuriale, v0.302). */
export async function supplierAccountsUnscoped(userId: string, supplierId: string, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  if (!z.string().uuid().safeParse(supplierId).success) return { accounts: [], usedBy: [] };
  const accounts = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        sql`${schema.organizations.modulePacks} ? 'achats'`,
      ),
    )
    .orderBy(asc(sql`lower(${schema.organizations.name})`));
  const used = await accountsBySupplier(
    dbx,
    [supplierId],
    accounts.map((a) => a.id),
  );
  return { accounts, usedBy: [...(used.get(supplierId) ?? [])] };
}

/** Le compte utilise ce fournisseur (coché si compte limité, plus masqué) : fiche et prix arrivent aussitôt. */
export async function linkSupplierToAccount(
  tx: Tx,
  base: PSupplier,
  organizationId: string,
  userId: string,
): Promise<number> {
  const [o] = await tx
    .select({ r: schema.organizations.platformSuppliersRestricted })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (o?.r)
    await tx
      .insert(schema.platformSupplierAssignments)
      .values({ organizationId, supplierId: base.id, createdBy: userId })
      .onConflictDoNothing();
  const H = schema.platformSupplierHidden;
  await tx.delete(H).where(and(eq(H.supplierId, base.id), eq(H.organizationId, organizationId)));
  return showSupplierForOrg(tx, base, organizationId, userId);
}

/**
 * Ajoute ou retire un fournisseur de la base pour un compte (v0.302, Base Achats › Fournisseurs et prix, pastilles par
 * établissement). Retiré = masqué pour ce compte (fiche archivée, historique gardé), comme « Masquer pour… » (v0.288).
 */
export async function setSupplierForAccountUnscoped(
  userId: string,
  supplierId: string,
  organizationId: string,
  use: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const base = await loadSupplier(tx, supplierId);
    await loadAccount(tx, organizationId);
    let changed: number;
    if (use) changed = await linkSupplierToAccount(tx, base, organizationId, userId);
    else {
      await tx
        .insert(schema.platformSupplierHidden)
        .values({ supplierId, organizationId, createdBy: userId })
        .onConflictDoNothing();
      changed = await hideSupplierForOrg(tx, supplierId, organizationId, userId);
    }
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: use ? "platform.catalog_supplier_account_on" : "platform.catalog_supplier_account_off",
      entityType: "platform_catalog_supplier",
      entityId: supplierId,
      ip: meta.ip,
      after: { organizationId, changed },
    });
    return { changed };
  });
}

/**
 * Prix d'un compte pour un prix de la base (v0.302) : enregistré, puis écrit chez ce restaurant (historique, prix catalogue).
 * `priceHt` null ou égal au prix de la base = le compte suit de nouveau le prix de la base. Le restaurant reçoit le prix (et le
 * fournisseur) s'il ne l'avait pas encore : un prix réservé lui est alors réservé aussi.
 */
export async function setAccountOfferPriceInTx(
  tx: Tx,
  offer: POffer,
  organizationId: string,
  priceHt: string | null,
  priceDate: string | null,
  userId: string,
) {
  const own = priceHt !== null && !new D(priceHt).eq(offer.priceHt) ? new D(priceHt).toFixed(6) : null;
  if (own)
    await tx
      .insert(AP())
      .values({ offerId: offer.id, organizationId, priceHt: own, priceDate, updatedBy: userId })
      .onConflictDoUpdate({
        target: [AP().offerId, AP().organizationId],
        set: { priceHt: own, priceDate, updatedBy: userId, updatedAt: new Date() },
      });
  else await tx.delete(AP()).where(and(eq(AP().offerId, offer.id), eq(AP().organizationId, organizationId)));
  const RO = schema.supplierOffers;
  const linked = await tx
    .select()
    .from(RO)
    .where(and(eq(RO.organizationId, organizationId), eq(RO.platformOfferId, offer.id), isNull(RO.archivedAt)));
  const after = { ...offer, priceHt: own ?? offer.priceHt, priceDate: priceDate ?? offer.priceDate };
  for (const r of linked)
    if (!new D(r.priceHt).eq(after.priceHt) || !new D(r.contentQuantity).eq(after.contentQuantity))
      await applyRestaurantOffer(tx, r, after, userId);
  if (linked.length) return { added: 0 };
  if (offer.restricted)
    await tx
      .insert(schema.platformOfferAssignments)
      .values({ offerId: offer.id, organizationId, createdBy: userId })
      .onConflictDoNothing();
  const base = await loadSupplier(tx, offer.supplierId);
  await linkSupplierToAccount(tx, base, organizationId, userId);
  const r = await addSuppliersAndOffers(tx, organizationId, [base], [offer], userId);
  return { added: r.offers };
}

const accountPriceSchema = z.object({
  priceHt: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s €]/g, "").replace(",", "."))
    .refine((v) => v === "" || /^\d{1,13}(\.\d{1,6})?$/.test(v), "Prix invalide")
    .transform((v) => v || null),
});
export async function setAccountOfferPriceUnscoped(
  userId: string,
  offerId: string,
  organizationId: string,
  input: { priceHt: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const { priceHt } = accountPriceSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const offer = await loadOffer(tx, offerId);
    await loadAccount(tx, organizationId);
    const r = await setAccountOfferPriceInTx(tx, offer, organizationId, priceHt, todayParis(), userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_offer_account_price",
      entityType: "platform_catalog_offer",
      entityId: offerId,
      ip: meta.ip,
      after: { organizationId, priceHt, basePriceHt: offer.priceHt },
    });
    return r;
  });
}

/* ───────────── Import de fichiers dans la base ───────────── */

/** Fiche de la base d'après un fournisseur lu dans les fichiers (numéro client et contact jamais partagés). */
export function supplierValuesOf(s: SupplierCandidate): CatalogSupplierInput {
  const fee =
    !s.deliveryFeeHt || !new D(s.deliveryFeeHt).gt(0)
      ? { deliveryFeeMode: "none" as const }
      : s.feeWaivedAtMinimum && s.minOrderHt && new D(s.minOrderHt).gt(0)
        ? {
            deliveryFeeMode: "tiers" as const,
            deliveryFeeTiers: [
              { from: "0", fee: s.deliveryFeeHt },
              { from: s.minOrderHt, fee: "0" },
            ],
          }
        : { deliveryFeeMode: "fixed" as const, deliveryFeeFixed: s.deliveryFeeHt };
  return {
    name: s.name.slice(0, 120),
    family: s.family?.slice(0, 60) ?? null,
    defaultCategory: s.defaultCategory,
    email: s.email,
    orderEmail: s.orderEmails.slice(0, 5).join(", ") || null,
    phone: s.phone?.slice(0, 30) ?? null,
    siret: s.siret,
    addressLine: s.addressLine?.slice(0, 200) ?? null,
    postalCode: s.postalCode?.slice(0, 10) ?? null,
    city: s.city?.slice(0, 80) ?? null,
    minOrderHt: s.minOrderHt && new D(s.minOrderHt).gt(0) ? new D(s.minOrderHt).toFixed(2) : null,
    ...fee,
    ...(s.planning
      ? {
          orderCutoff: s.planning.orderCutoff,
          leadTimeDays: s.planning.leadTimeDays,
          deliveryDays: s.planning.deliveryDays,
          orderNote: s.planning.orderNote?.slice(0, 300) ?? null,
        }
      : {}),
  };
}

/** Fusion à l'import : le fichier l'emporte sur ce qu'il donne ; le planning remplace aussi franco et cas particulier vides. */
export function mergeSupplier(cur: SupplierValues, next: SupplierValues, fromPlanning: boolean): SupplierValues {
  const out = { ...cur } as Record<SField, unknown>;
  for (const f of SHARED_SUPPLIER_FIELDS) {
    if (f === "name") continue;
    const v = next[f];
    const empty =
      v === null || v === undefined || (Array.isArray(v) && !v.length) || (f === "deliveryFeeMode" && v === "none");
    if (!empty || (fromPlanning && (f === "minOrderHt" || f === "orderNote"))) out[f] = v;
  }
  if (out.deliveryFeeMode !== "fixed") out.deliveryFeeFixed = null;
  if (out.deliveryFeeMode !== "tiers") out.deliveryFeeTiers = null;
  return out as SupplierValues;
}

/* ───────────── Fournisseurs attribués à un compte (v0.230) ───────────── */

/** Retire d'un compte un fournisseur de la base qui ne lui est plus attribué : prix non modifiés, puis fiche et produits inutilisés. */
async function removeSupplierFromOrganization(
  tx: Tx,
  organizationId: string,
  platformSupplierId: string,
  userId: string,
) {
  const RS = schema.suppliers,
    RO = schema.supplierOffers,
    RI = schema.purchaseItems;
  const [r] = await tx
    .select()
    .from(RS)
    .where(
      and(eq(RS.organizationId, organizationId), eq(RS.platformSupplierId, platformSupplierId), isNull(RS.archivedAt)),
    );
  if (!r) return { prices: 0, supplier: 0, items: 0 };
  const linked = await tx
    .select({ o: RO, base: O() })
    .from(RO)
    .innerJoin(O(), eq(O().id, RO.platformOfferId))
    .where(and(eq(RO.supplierId, r.id), isNull(RO.archivedAt)));
  let prices = 0;
  const itemIds = new Set<string>();
  const own = await accountPrices(
    tx,
    organizationId,
    linked.map((l) => l.base.id),
  );
  for (const { o, base } of linked) {
    if (!sameOffer(o, withPrice(base, own.get(base.id)))) continue;
    await tx
      .update(RO)
      .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
      .where(eq(RO.id, o.id));
    itemIds.add(o.itemId);
    prices++;
  }
  let supplier = 0;
  const used = await tx.execute(
    sql`SELECT EXISTS (SELECT 1 FROM purchase_orders WHERE supplier_id = ${r.id}) OR EXISTS (SELECT 1 FROM purchase_invoices WHERE supplier_id = ${r.id}) AS used`,
  );
  const [left] = await tx
    .select({ id: RO.id })
    .from(RO)
    .where(and(eq(RO.supplierId, r.id), isNull(RO.archivedAt)))
    .limit(1);
  if (!(used.rows[0] as { used?: boolean } | undefined)?.used && !left) {
    await tx.update(RS).set({ archivedAt: new Date() }).where(eq(RS.id, r.id));
    supplier = 1;
  }
  // Produits de la base devenus sans aucun prix, jamais utilisés : retirés aussi.
  let items = 0;
  for (const itemId of itemIds) {
    const [it] = await tx
      .select()
      .from(RI)
      .where(and(eq(RI.id, itemId), isNull(RI.archivedAt)));
    if (!it?.platformItemId) continue;
    const [other] = await tx
      .select({ id: RO.id })
      .from(RO)
      .where(and(eq(RO.itemId, itemId), isNull(RO.archivedAt)))
      .limit(1);
    if (other) continue;
    const used =
      await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM purchase_invoice_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM purchase_order_lines WHERE item_id = ${itemId})
      OR EXISTS (SELECT 1 FROM inventory_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM recipe_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM stock_losses WHERE item_id = ${itemId}) AS used`);
    if ((used.rows[0] as { used?: boolean } | undefined)?.used) continue;
    await tx.update(RI).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(RI.id, itemId));
    items++;
  }
  await writeAudit(tx, {
    organizationId,
    userId,
    action: "supplier.platform_remove",
    entityType: "supplier",
    entityId: r.id,
    after: { prices, supplierArchived: !!supplier, items, source: "base_achats_altair" },
  });
  return { prices, supplier, items };
}

async function assertAdmin(userId: string, dbx: DB) {
  if ((await assertCatalogManager(userId, dbx)) !== "admin")
    throw new PlatformActionError("Réservé au super-administrateur.");
}

/** Fournisseurs de la base et ceux attribués à un compte (fiche client de l'Admin). */
export async function listOrganizationSuppliersUnscoped(
  adminUserId: string,
  organizationId: string,
  dbx: DB = defaultDb,
) {
  await assertAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(organizationId).success)
    throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  const [o] = await dbx
    .select({ r: schema.organizations.platformSuppliersRestricted })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (!o) throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  const suppliers = await dbx
    .select({ id: S().id, name: S().name, family: S().family, hiddenAt: S().hiddenAt })
    .from(S())
    .where(isNull(S().archivedAt))
    .orderBy(asc(sql`lower(coalesce(${S().family}, 'zzz'))`), asc(sql`lower(${S().name})`));
  const assigned = await dbx
    .select({ id: schema.platformSupplierAssignments.supplierId })
    .from(schema.platformSupplierAssignments)
    .where(eq(schema.platformSupplierAssignments.organizationId, organizationId));
  return { restricted: o.r, assigned: new Set(assigned.map((a) => a.id)), suppliers };
}

/**
 * Choisit les fournisseurs de la base d'un compte : « tous » (par défaut) ou « seulement ceux cochés ». Les fournisseurs
 * nouvellement autorisés arrivent aussitôt (fiche, prix, produits) ; ceux retirés partent (prix non modifiés, puis fiche et
 * produits jamais utilisés), sans toucher ce que le restaurant a changé ou déjà utilisé.
 */
export async function setOrganizationSuppliersUnscoped(
  adminUserId: string,
  organizationId: string,
  input: { restricted: boolean; supplierIds: string[] },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(organizationId).success)
    throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  const ids = [...new Set(input.supplierIds.filter((x) => z.string().uuid().safeParse(x).success))];
  return dbx.transaction(async (tx) => {
    const [org] = await tx
      .select({
        id: schema.organizations.id,
        deletedAt: schema.organizations.deletedAt,
        isDemo: schema.organizations.isDemo,
      })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId));
    if (!org || org.deletedAt || org.isDemo)
      throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
    const before = await allowedSuppliers(tx, organizationId);
    const base = await tx.select().from(S()).where(isNull(S().archivedAt));
    const valid = new Set(base.map((b) => b.id));
    const chosen = ids.filter((x) => valid.has(x));
    await tx
      .update(schema.organizations)
      .set({ platformSuppliersRestricted: input.restricted })
      .where(eq(schema.organizations.id, organizationId));
    await tx
      .delete(schema.platformSupplierAssignments)
      .where(eq(schema.platformSupplierAssignments.organizationId, organizationId));
    if (input.restricted && chosen.length)
      await tx
        .insert(schema.platformSupplierAssignments)
        .values(chosen.map((supplierId) => ({ organizationId, supplierId, createdBy: adminUserId })));
    // Retraits : fournisseurs reliés qui ne sont plus autorisés.
    let removed = 0;
    if (input.restricted) {
      const keep = new Set(chosen);
      const linked = await tx
        .select({ link: schema.suppliers.platformSupplierId })
        .from(schema.suppliers)
        .where(
          and(
            eq(schema.suppliers.organizationId, organizationId),
            isNull(schema.suppliers.archivedAt),
            sql`${schema.suppliers.platformSupplierId} IS NOT NULL`,
          ),
        );
      for (const l of linked)
        if (!keep.has(l.link!)) {
          await removeSupplierFromOrganization(tx, organizationId, l.link!, adminUserId);
          removed++;
        }
    }
    // Ajouts : « tous » = fournisseurs et produits visibles ; « cochés » = ceux-là, même masqués.
    const toAdd = input.restricted ? base.filter((b) => chosen.includes(b.id)) : base.filter((b) => !b.hiddenAt);
    if (!input.restricted && before) {
      const items = await tx
        .select()
        .from(schema.platformCatalogItems)
        .where(and(isNull(schema.platformCatalogItems.archivedAt), isNull(schema.platformCatalogItems.hiddenAt)));
      await addItemsToOrganization(tx, organizationId, items, adminUserId);
    }
    const offers = toAdd.length
      ? await tx
          .select({ o: O() })
          .from(O())
          .innerJoin(schema.platformCatalogItems, eq(schema.platformCatalogItems.id, O().itemId))
          .where(
            and(
              isNull(O().archivedAt),
              isNull(schema.platformCatalogItems.archivedAt),
              inArray(
                O().supplierId,
                toAdd.map((s) => s.id),
              ),
            ),
          )
      : [];
    const added = await addSuppliersAndOffers(
      tx,
      organizationId,
      toAdd,
      offers.map((r) => r.o),
      adminUserId,
    );
    const out = {
      restricted: input.restricted,
      assigned: chosen.length,
      suppliersAdded: added.suppliers,
      pricesAdded: added.offers,
      suppliersRemoved: removed,
    };
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.catalog_assign",
      entityType: "organization",
      entityId: organizationId,
      ip: meta.ip,
      after: { ...out, supplierIds: chosen },
    });
    return out;
  });
}
