import { typedNumber } from "@/lib/format/nombre-saisi";
import { productVatField } from "@/lib/purchasing/product-vat-field";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { normalizeAllergens } from "@/lib/recipes/allergens";
import { normalizeBarcode } from "@/lib/stock/barcode";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { EXPENSE_CATEGORIES, D, CONTENT_UNITS, isMeasureUnit } from "@/lib/finance";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class ProductError extends DomainError {}

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const decimalStr = (label: string, scale: number) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v) : null))
    .refine((v) => v === null || new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide`);

export const LOSS_REASONS = [
  { code: "peremption", label: "Péremption" },
  { code: "casse", label: "Casse" },
  { code: "erreur_production", label: "Erreur de production" },
  { code: "retour_client", label: "Retour client" },
  { code: "repas_personnel", label: "Repas du personnel" },
  { code: "offert", label: "Offert" },
  { code: "vol", label: "Vol" },
  { code: "retour_fournisseur", label: "Retour fournisseur" },
  { code: "autre", label: "Autre" },
] as const;

export const productSchema = z
  .object({
    name: z.string().trim().min(2, "Nom obligatoire").max(120),
    unit: z.enum(PURCHASE_UNITS, { message: "Unité de stock obligatoire" }),
    category: z.enum(EXPENSE_CATEGORIES.map((c) => c.code) as [string, ...string[]], {
      message: "Catégorie obligatoire",
    }),
    family: optText(60),
    storageZone: optText(60),
    packLabel: optText(40),
    packSize: decimalStr("Contenance du conditionnement", 4).refine(
      // Format déjà refusé plus haut (Zod 4 passe quand même ici) : pas de nombre à comparer.
      (v) => v === null || !/^\d{1,13}(\.\d{1,4})?$/.test(v) || new D(v).gt(0),
      "Contenance du conditionnement invalide",
    ),
    /** Contenance d'une unité achetée au compte (v0.327, ex. 1 bouteille = 75 cl). Absent = inchangé ; vide = retirée. */
    netQuantity: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : v ? typedNumber(v, "") : null))
      .refine(
        (v) => v == null || (/^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)),
        "Volume ou poids d'une unité invalide (ex. 75)",
      ),
    netUnit: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : v || null))
      .refine(
        (v) => v == null || (CONTENT_UNITS as readonly string[]).includes(v),
        "Unité de contenance invalide (L, cl, ml, kg ou g)",
      ),
    defaultSupplierId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isUuid(v), "Fournisseur invalide"),
    supplierRef: optText(60),
    /** Absent = inchangé ; vide = retiré. */
    barcode: z
      .string()
      .max(40)
      .optional()
      .nullable()
      .superRefine((v, c) => {
        try {
          normalizeBarcode(v);
        } catch (e) {
          c.addIssue({ code: "custom", message: (e as Error).message });
        }
      })
      .transform((v) => (v === undefined ? undefined : normalizeBarcode(v))),
    /** « 0 » = pas de prix connu, comme un champ vide (C03-288). */
    catalogPriceHt: decimalStr("Prix catalogue", 6).transform((v) => (v && /^0+(\.0+)?$/.test(v) ? null : v)),
    /** Taux de TVA (v0.290) : absent = inchangé, vide = à choisir. */
    vatRate: productVatField,
    allergens: z
      .array(z.string())
      .max(14)
      .optional()
      .default([])
      .transform((v) => normalizeAllergens(v)),
    allergenTraces: z
      .array(z.string())
      .max(14)
      .optional()
      .default([])
      .transform((v) => normalizeAllergens(v)),
    /** Allergènes vérifiés sur l'étiquette ou la fiche du fournisseur. Absent = inchangé (remis à zéro si les allergènes changent). */
    allergensVerified: z.boolean().optional(),
  })
  .transform((d) => {
    // Un produit suivi en kg ou en L n'a pas de contenance : 1 kg vaut déjà 1 kg.
    const net =
      d.netQuantity === undefined
        ? {}
        : isMeasureUnit(d.unit) || !d.netQuantity || !d.netUnit
          ? { netQuantity: null, netUnit: null }
          : { netQuantity: d.netQuantity, netUnit: d.netUnit };
    return { ...d, ...net, allergenTraces: d.allergenTraces.filter((c) => !d.allergens.includes(c)) };
  });
export type ProductInput = z.input<typeof productSchema>;

export async function checkSupplier(ctx: AccessContext, id: string | null, dbx: DB) {
  if (!id) return;
  const [s] = await dbx
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.id, id),
        eq(schema.suppliers.organizationId, ctx.organizationId),
        isNull(schema.suppliers.deletedAt),
      ),
    );
  if (!s) throw new ProductError("Fournisseur introuvable.", { code: "introuvable" });
}

const errText = (e: unknown) =>
  String(e) +
  String((e as { cause?: unknown }).cause ?? "") +
  String((e as { cause?: { constraint?: string } }).cause?.constraint ?? "");
export const dupBarcode = (e: unknown) => /purchase_items_org_barcode_uq/.test(errText(e));
export const dup = (e: unknown) => /purchase_items_org_name_unit_uq|duplicate key/.test(errText(e));
export const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
export const today = () => parisDay(new Date());

/* ───────────── Seuils de stock ───────────── */

export const qty = (label: string) => decimalStr(label, 4);
