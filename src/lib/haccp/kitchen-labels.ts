/**
 * Étiquettes cuisine (v0.170) : règles pures, sans base de données.
 * - Préparation maison : DLC = jour de fabrication + durée de conservation de la fiche (choisie par l'équipe, jamais inventée),
 *   composition dans l'ordre décroissant des quantités, allergènes mis en évidence (règlement (UE) n° 1169/2011, art. 9 et 21).
 * - Produit entamé : DLC secondaire = jour d'ouverture + durée choisie, plafonnée à la DLC d'origine du fabricant.
 * - Plat témoin : échantillon gardé 5 jours au froid (usage de la restauration collective, arrêté du 21 décembre 2009).
 * - N° de lot interne : L-AAMMJJ-NN, séquence par établissement et par jour.
 */
import { D } from "@/lib/finance";
import { ALLERGENS, allergenLabel, normalizeAllergens } from "@/lib/recipes/allergens";
import type { KitchenLabelIngredient } from "@/lib/db/schema";

export type { KitchenLabelIngredient };

export const KITCHEN_LABEL_KINDS = [
  { code: "production", label: "Préparation maison", short: "Préparation", hint: "DLC après fabrication, composition et allergènes (INCO)" },
  { code: "ouverture", label: "Produit entamé", short: "Entamé", hint: "DLC secondaire après ouverture du conditionnement" },
  { code: "temoin", label: "Plat témoin", short: "Plat témoin", hint: "Échantillon du service gardé 5 jours entre 0 et 3 °C" },
] as const;
export type KitchenLabelKind = (typeof KITCHEN_LABEL_KINDS)[number]["code"];
export const kitchenLabelKindLabel = (k: string) => KITCHEN_LABEL_KINDS.find((x) => x.code === k)?.label ?? k;

/** Rouleaux Brother QL : 62 mm (QL-800/810/820) et 102 mm (QL-1100/1110). Dimensions en millimètres. */
export const LABEL_FORMATS = [
  { code: "62x29", widthMm: 62, heightMm: 29, label: "62 × 29 mm · petite (DLC + lot)", roll: "DK-11209" },
  { code: "62x100", widthMm: 62, heightMm: 100, label: "62 × 100 mm · complète", roll: "DK-11202 ou rouleau continu 62 mm" },
  { code: "102x152", widthMm: 102, heightMm: 152, label: "102 × 152 mm · grande (composition INCO)", roll: "DK-11241 ou rouleau continu 102 mm" },
] as const;
export type LabelFormat = (typeof LABEL_FORMATS)[number]["code"];
export const isLabelFormat = (v: string): v is LabelFormat => LABEL_FORMATS.some((f) => f.code === v);
export const labelFormat = (code: string) => LABEL_FORMATS.find((f) => f.code === code) ?? LABEL_FORMATS[1];

/** Durée de conservation d'un plat témoin (jours). */
export const WITNESS_KEEP_DAYS = 5;
export const WITNESS_STORAGE = "Plat témoin : conserver entre 0 et 3 °C, 5 jours après le service";

export const SERVICES = [{ code: "midi", label: "Midi" }, { code: "soir", label: "Soir" }] as const;

export function addDaysIso(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * DLC imprimée. Entame : jamais au-delà de la DLC d'origine (`capped` = la DLC d'origine l'emporte).
 * Plat témoin : toujours 5 jours. Retourne null si la durée manque (rien n'est inventé).
 */
export function labelDlc(input: { kind: KitchenLabelKind; day: string; days: number | null; originalDlc?: string | null }): { dlc: string; days: number; capped: boolean } | null {
  if (input.kind === "temoin") return { dlc: addDaysIso(input.day, WITNESS_KEEP_DAYS), days: WITNESS_KEEP_DAYS, capped: false };
  if (input.days === null || !Number.isInteger(input.days) || input.days < 0 || input.days > 90) return null;
  const dlc = addDaysIso(input.day, input.days);
  if (input.kind === "ouverture" && input.originalDlc && input.originalDlc < dlc) return { dlc: input.originalDlc, days: input.days, capped: true };
  return { dlc, days: input.days, capped: false };
}

/** N° de lot interne : L + AAMMJJ + « - » + séquence du jour sur 2 chiffres (3 au-delà de 99). */
export function formatLotNumber(day: string, seq: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isInteger(seq) || seq < 1) throw new Error("Lot : jour ou séquence invalide");
  return `L${day.slice(2, 4)}${day.slice(5, 7)}${day.slice(8, 10)}-${String(seq).padStart(2, "0")}`;
}
export const lotPrefix = (day: string) => formatLotNumber(day, 1).slice(0, -2);

/* ──────────────── Composition (INCO) ──────────────── */

/** Équivalent en grammes pour l'ordre décroissant (liquides à densité 1) ; null = unité non pondérable (pièce, portion). */
const GRAMS: Record<string, string> = { kg: "1000", g: "1", L: "1000", cl: "10", ml: "1" };
export function gramsOf(quantity: string, unit: string): D | null {
  const f = GRAMS[unit];
  return f ? new D(quantity).times(f) : null;
}

export interface CompositionRecipe { id: string; name: string; allergens: readonly string[]; lines: readonly { itemId: string | null; subRecipeId: string | null; quantity: string; unit: string; position?: number }[] }
export interface CompositionItem { name: string; allergens: readonly string[] }

/**
 * Liste des ingrédients d'une fiche, sous-recettes détaillées entre parenthèses, dans l'ordre décroissant des quantités
 * (les ingrédients non pondérables gardent l'ordre de la fiche, après les autres). Les allergènes ajoutés à la main sur une
 * fiche sont rattachés à la préparation. Profondeur limitée (boucle impossible).
 */
export function buildComposition(recipeId: string, recipes: ReadonlyMap<string, CompositionRecipe>, items: ReadonlyMap<string, CompositionItem>, depth = 0): KitchenLabelIngredient[] {
  const r = recipes.get(recipeId);
  if (!r || depth > 5) return [];
  const rows = r.lines.map((l, i) => {
    const g = gramsOf(l.quantity, l.unit);
    if (l.itemId) {
      const it = items.get(l.itemId);
      return { i, g, node: { name: it?.name ?? "Ingrédient", allergens: normalizeAllergens(it?.allergens ?? []) } as KitchenLabelIngredient };
    }
    const sub = recipes.get(l.subRecipeId!);
    const parts = buildComposition(l.subRecipeId!, recipes, items, depth + 1);
    return { i, g, node: { name: sub?.name ?? "Préparation", allergens: normalizeAllergens(sub?.allergens ?? []), ...(parts.length ? { parts } : {}) } as KitchenLabelIngredient };
  });
  rows.sort((a, b) => {
    if (a.g && b.g) return b.g.cmp(a.g) || a.i - b.i;
    if (a.g) return -1;
    if (b.g) return 1;
    return a.i - b.i;
  });
  return rows.map((x) => x.node);
}

/** Tous les allergènes « contient » d'une composition (récursif). */
export function compositionAllergens(list: readonly KitchenLabelIngredient[]): string[] {
  const out: string[] = [];
  const walk = (xs: readonly KitchenLabelIngredient[]) => { for (const x of xs) { out.push(...x.allergens); if (x.parts) walk(x.parts); } };
  walk(list);
  return normalizeAllergens(out);
}

export type Segment = { text: string; bold: boolean };
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Texte INCO en segments : un ingrédient allergène est en gras ; si son nom ne cite pas l'allergène, celui-ci est ajouté en gras
 * entre parenthèses (ex. « Crème fraîche (**lait**) »). Les sous-ingrédients suivent entre parenthèses.
 */
export function compositionSegments(list: readonly KitchenLabelIngredient[]): Segment[] {
  const out: Segment[] = [];
  const push = (text: string, bold: boolean) => {
    const last = out[out.length - 1];
    if (last && last.bold === bold) last.text += text; else out.push({ text, bold });
  };
  list.forEach((x, i) => {
    if (i > 0) push(", ", false);
    const missing = x.allergens.filter((a) => !fold(x.name).includes(fold(allergenLabel(a)).split(" ")[0]!));
    push(x.name, x.allergens.length > 0);
    if (missing.length) { push(" (", false); push(missing.map((a) => allergenLabel(a).toLowerCase()).join(", "), true); push(")", false); }
    if (x.parts?.length) { push(" [", false); for (const s of compositionSegments(x.parts)) push(s.text, s.bold); push("]", false); }
  });
  return out;
}

/** Texte brut de la composition (recherche, aperçu). */
export const compositionText = (list: readonly KitchenLabelIngredient[]) => compositionSegments(list).map((s) => s.text).join("");

/** Libellés en majuscules pour la ligne « Allergènes » (lisibles de loin en cuisine). */
export const allergenLine = (codes: readonly string[]) => normalizeAllergens(codes).map((c) => allergenLabel(c).toUpperCase()).join(", ");

export const ALLERGEN_COUNT = ALLERGENS.length;
