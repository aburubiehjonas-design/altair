/**
 * Contrôle du contenu d'un visuel du Studio (menu du jour, plat, événement, avis). À part de `rules.ts`, que des écrans
 * lisent : la bibliothèque zod ne part pas dans le navigateur avec eux (C10-071).
 */
import { z } from "zod";
import { typedNumber } from "@/lib/format/nombre-saisi";
import type {
  EventContent,
  MenuContent,
  PlatContent,
  ReviewContent,
  StudioContent,
  StudioTemplate,
} from "@/lib/studio/rules";

const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Texte trop long (${max} caractères au plus)`)
    .optional()
    .nullable()
    .transform((v) => v || null);
/** Prix saisi « 12,50 » ou « 12.50 » : chaîne décimale positive, jamais de flottant. */
const priceField = z
  .string()
  .trim()
  .max(12)
  .optional()
  .nullable()
  .transform((v) => (v ? typedNumber(v) : null))
  .refine((v) => v === null || /^\d{1,6}(\.\d{1,2})?$/.test(v), "Prix invalide (ex. 14,50)");

const menuSchema: z.ZodType<MenuContent> = z.object({
  heading: line(40),
  date: line(60),
  items: z
    .array(z.object({ label: line(30), name: line(80), description: line(140), price: priceField }))
    .max(8, "8 lignes au plus")
    .default([]),
  offers: z
    .array(z.object({ label: line(50), price: priceField }))
    .max(3, "3 formules au plus")
    .default([]),
  note: line(140),
});
const platSchema: z.ZodType<PlatContent> = z.object({
  name: line(80),
  description: line(240),
  price: priceField,
  badge: line(30),
});
const eventSchema: z.ZodType<EventContent> = z.object({
  title: line(80),
  when: line(80),
  description: line(300),
  cta: line(80),
});
const reviewSchema: z.ZodType<ReviewContent> = z.object({
  text: line(600),
  author: line(60),
  rating: z
    .union([z.number(), z.string()])
    .transform(Number)
    .refine((n) => Number.isInteger(n) && n >= 1 && n <= 5, "Note invalide")
    .default(5),
  source: line(40),
});

const SCHEMAS = { menu_du_jour: menuSchema, plat: platSchema, evenement: eventSchema, avis: reviewSchema } as const;

/** Contenu validé ; les lignes de menu entièrement vides sont retirées. */
export function parseContent(template: StudioTemplate, raw: unknown): StudioContent {
  const data = SCHEMAS[template].parse(raw ?? {});
  if (template === "menu_du_jour") {
    const m = data as MenuContent;
    return {
      template,
      data: {
        ...m,
        items: m.items.filter((i) => i.name || i.label || i.price),
        offers: m.offers.filter((o) => o.label || o.price),
      },
    };
  }
  return { template, data } as StudioContent;
}
