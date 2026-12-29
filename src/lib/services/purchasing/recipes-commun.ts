import { typedNumber } from "@/lib/format/nombre-saisi";
import { YIELD_UNIT_CODES } from "@/lib/db/value-lists";
import { z } from "zod";
import { D } from "@/lib/finance";
import { normalizeAllergens } from "@/lib/recipes/allergens";
import { isCalendarDay } from "@/lib/format/date-heure";
import { qtyStr } from "@/lib/services/purchasing/stock-commun";

/* ───────────── Fiches techniques ───────────── */

export const COURSES = [
  { code: "entree", label: "Entrée" },
  { code: "plat", label: "Plat" },
  { code: "dessert", label: "Dessert" },
  { code: "boisson", label: "Boisson" },
  { code: "accompagnement", label: "Accompagnement" },
  { code: "preparation", label: "Préparation de base" },
] as const;

const allergenList = z
  .array(z.string())
  .max(14)
  .optional()
  .default([])
  .transform((v) => normalizeAllergens(v));

export const recipeSchema = z
  .object({
    name: z.string().trim().min(2, "Nom obligatoire").max(120),
    course: z.enum(COURSES.map((c) => c.code) as [string, ...string[]]),
    /** Catégorie de la carte (v0.221) ; vide = rangée automatiquement d'après le nom. Absente = inchangée. */
    categoryId: z.string().uuid().nullable().optional(),
    portions: z
      .string()
      .trim()
      .transform((v) => typedNumber(v, ""))
      .refine((v) => /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number.parseFloat(v) > 0, "Nombre de portions invalide"),
    sellingPriceTtc: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Prix de vente invalide (ex. 18,50)"),
    vatRate: z.string().trim().default("0.10"),
    method: z
      .string()
      .trim()
      .max(5000)
      .optional()
      .nullable()
      .transform((v) => v || null),
    yieldQuantity: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v, "") : null))
      .refine((v) => v === null || (/^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)), "Rendement invalide (ex. 2,5)"),
    yieldUnit: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .pipe(z.enum(YIELD_UNIT_CODES, { message: "Unité de rendement invalide" }).nullable()),
    steps: z
      .array(z.string().trim().max(1000))
      .max(50, "50 étapes au maximum")
      .optional()
      .default([])
      .transform((v) => v.filter(Boolean)),
    targetMarginPct: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v, "%") : null))
      .refine((v) => v === null || /^\d{1,2}(\.\d{1,2})?$/.test(v), "Marge minimum invalide (entre 0 et 99 %)"),
    allergens: allergenList,
    allergenTraces: allergenList,
    /** Date d'effet d'une nouvelle composition (K-115) ; vide = aujourd'hui. Ignorée si la composition ne change pas. */
    effectiveFrom: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine(
        (v) => v === null || isCalendarDay(v),
        "Date d'effet incomplète : choisissez le jour, le mois et l'année.",
      ),
    lines: z
      .array(
        z
          .object({
            itemId: z
              .string()
              .uuid()
              .nullable()
              .optional()
              .transform((v) => v ?? null),
            subRecipeId: z
              .string()
              .uuid()
              .nullable()
              .optional()
              .transform((v) => v ?? null),
            quantity: qtyStr,
            unit: z.string().min(1),
            /** Perte de préparation en % (vide = aucune) : la quantité saisie est alors nette. */
            wastePct: z
              .string()
              .optional()
              .nullable()
              .transform((v) => (v ? typedNumber(v, "%") : null))
              .refine(
                (v) => v === null || /^\d{1,2}(\.\d{1,2})?$/.test(v),
                "Perte de préparation invalide (de 0 à 99 %)",
              )
              .transform((v) => (v === null || Number(v) === 0 ? null : v)),
          })
          .refine((l) => (l.itemId === null) !== (l.subRecipeId === null), "Ingrédient obligatoire"),
      )
      .max(100, "100 ingrédients au maximum"),
  })
  .refine((r) => (r.yieldQuantity === null) === (r.yieldUnit === null), {
    message: "Rendement : indiquez la quantité et l'unité",
    path: ["yieldQuantity"],
  })
  .refine((r) => r.yieldUnit === null || ["kg", "g", "L", "cl", "pièce"].includes(r.yieldUnit), {
    message: "Unité de rendement invalide",
    path: ["yieldUnit"],
  });
export type RecipeInput = z.input<typeof recipeSchema>;
export type RecipeLineData = z.output<typeof recipeSchema>["lines"][number];
