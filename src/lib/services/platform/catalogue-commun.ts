import { estAdresseMail } from "@/lib/format/adresse-mail";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { eq, and, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { D, assertFeeTiers } from "@/lib/finance";
import { type SupplierCandidate } from "@/lib/imports/supplier-file";
import { PlatformActionError } from "@/lib/services/platform/platform";
import { CATALOG_CATEGORIES, type Tx } from "@/lib/services/platform/platform-catalog-common";
import { codePostalSerre } from "@/lib/contact";
import { isCalendarDay } from "@/lib/format/date-heure";

export const S = () => schema.platformCatalogSuppliers;
export const O = () => schema.platformCatalogOffers;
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
export type SField = (typeof SHARED_SUPPLIER_FIELDS)[number];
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
    .transform((v) => (v === undefined || v === null || v === "" ? null : typedNumber(String(v))))
    .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), `${label} invalide (ex. 150)`);
export const catalogSupplierSchema = z
  .object({
    name: z.string().trim().min(2, "Nom du fournisseur obligatoire").max(120),
    family: optText(60),
    defaultCategory: z.enum(CATALOG_CATEGORIES).default("food"),
    email: optText(200).refine((v) => v === null || estAdresseMail(v), "E-mail invalide"),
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
        (v) => v === null || (v.split(", ").length <= 5 && v.split(", ").every((x) => estAdresseMail(x))),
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
    postalCode: optText(10).transform(codePostalSerre),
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
            from: typedNumber(t.from),
            fee: typedNumber(t.fee),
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
    .transform((v) => typedNumber(String(v)))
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
      .transform((v) => (v === undefined || v === null || v === "" ? "1" : typedNumber(String(v), "")))
      .refine((v) => /^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0), "Contenu invalide (ex. 5)"),
    packLabel: optText(40),
    netQuantity: z
      .union([z.string(), z.number()])
      .optional()
      .nullable()
      .transform((v) => (v === undefined || v === null || String(v).trim() === "" ? null : typedNumber(String(v), "")))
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
export type OfferValues = Pick<
  POffer,
  "supplierRef" | "label" | "priceHt" | "contentQuantity" | "contentUnit" | "packLabel" | "priceDate"
> &
  Partial<Pick<POffer, "netQuantity" | "netUnit">>;
export const refKey = (r: string | null | undefined) => (r ?? "").trim().toLowerCase();
export const sameOffer = (
  a: Pick<OfferValues, "priceHt" | "contentQuantity" | "packLabel" | "supplierRef">,
  b: Pick<OfferValues, "priceHt" | "contentQuantity" | "packLabel" | "supplierRef">,
) =>
  new D(a.priceHt).eq(b.priceHt) &&
  new D(a.contentQuantity).eq(b.contentQuantity) &&
  (a.packLabel ?? null) === (b.packLabel ?? null) &&
  refKey(a.supplierRef) === refKey(b.supplierRef);

/* ───────────── Copie chez un restaurant ───────────── */

export type CatalogItemRow = typeof schema.platformCatalogItems.$inferSelect;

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

export async function loadSupplier(tx: Tx | DB, id: string) {
  if (!z.string().uuid().safeParse(id).success)
    throw new PlatformActionError("Fournisseur introuvable.", { code: "introuvable" });
  const [row] = await tx
    .select()
    .from(S())
    .where(and(eq(S().id, id), isNull(S().archivedAt)));
  if (!row) throw new PlatformActionError("Fournisseur introuvable ou supprimé.", { code: "introuvable" });
  return row;
}
export async function loadOffer(tx: Tx | DB, id: string) {
  if (!z.string().uuid().safeParse(id).success)
    throw new PlatformActionError("Prix introuvable.", { code: "introuvable" });
  const [row] = await tx
    .select()
    .from(O())
    .where(and(eq(O().id, id), isNull(O().archivedAt)));
  if (!row) throw new PlatformActionError("Prix introuvable ou supprimé.", { code: "introuvable" });
  return row;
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
