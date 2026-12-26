/**
 * Contrôle des réglages de la carte d'avis. À part de `review-card.ts`, que l'éditeur de la carte lit : la bibliothèque zod
 * ne part pas dans le navigateur avec lui (C10-071).
 */
import { z } from "zod";
import {
  CARD_MAX_MM,
  CARD_MIN_MM,
  QR_MIN_MM,
  defaultCard,
  type CardDefaults,
  type ReviewCard,
} from "@/lib/reputation/review-card";
import { isPosterFont } from "@/lib/typo/rules";

const hex = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, "Couleur invalide (ex. #0c3974)");
const line = (max: number) => z.string().trim().max(max, `${max} caractères au plus`).default("");
export const reviewCardSchema: z.ZodType<ReviewCard> = z.object({
  format: z.enum(["carte", "chevalet", "autocollant", "libre"]).default("carte"),
  custom: z
    .object({
      w: z.coerce.number().min(CARD_MIN_MM).max(CARD_MAX_MM),
      h: z.coerce.number().min(CARD_MIN_MM).max(CARD_MAX_MM),
    })
    .nullable()
    .default(null),
  colors: z.object({ fond: hex, texte: hex, accent: hex, verso: hex }),
  font: z.string().refine(isPosterFont, "Police invalide").default("elegante"),
  titre: line(60),
  phrase: line(140),
  stars: z.boolean().default(true),
  logo: z.boolean().default(true),
  qrMm: z.coerce.number().min(QR_MIN_MM).max(80).default(26),
  verso: z.boolean().default(true),
  infos: z.object({ adresse: line(120), telephone: line(40), horaires: line(120), site: line(80), reseau: line(60) }),
});

/** Réglages enregistrés relus (champ manquant ou abîmé : valeur de départ). */
export function parseCard(raw: unknown, d: CardDefaults): ReviewCard {
  const base = defaultCard(d);
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const merged = {
    ...base,
    ...r,
    colors: { ...base.colors, ...(r.colors as object | undefined) },
    infos: { ...base.infos, ...(r.infos as object | undefined) },
  };
  const p = reviewCardSchema.safeParse(merged);
  return p.success ? p.data : base;
}
