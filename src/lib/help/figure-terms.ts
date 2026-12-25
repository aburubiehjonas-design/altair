import { textForFigure } from "./figure-texts";
import { GLOSSARY } from "./glossary";
import type { GlossaryTerm } from "./types";

/** Chiffre affiché → mot du lexique. Règles étroites : mieux vaut aucune explication qu'une explication à côté. */
const RULES: readonly [RegExp, string][] = [
  [/^chiffre d'affaires ht\b|^ca ht\b/i, "ca-ht"],
  [/^masse salariale chargée/i, "masse-salariale-chargee"],
  [/^bénéfice avant impôt/i, "benefice-avant-impot"],
  [/^bénéfice après impôt/i, "benefice-apres-impot"],
  [/^seuil de rentabilité/i, "seuil-de-rentabilite"],
  [/^prime cost/i, "prime-cost"],
  [/^ratio matière/i, "ratio-matiere"],
  [/^(food cost|coût nourriture)/i, "food-cost"],
  [/^excédent brut d'exploitation|^ebe\b/i, "ebe"],
  [/^(productivité|ca ht par heure)/i, "productivite"],
];

/** Explication en clair d'un chiffre (« D'où vient ce chiffre ? »), ou null si aucun mot du lexique ne lui correspond. */
export function termForFigure(label: string): GlossaryTerm | null {
  const slug = RULES.find(([re]) => re.test(label.trim()))?.[1];
  return slug ? (GLOSSARY.find((t) => t.slug === slug) ?? null) : null;
}

/** « En clair » d'un chiffre : la phrase écrite pour lui, sinon celle du lexique. */
export const plainFigure = (label: string): string | null => textForFigure(label) ?? termForFigure(label)?.text ?? null;
