/**
 * Étiquettes cuisine (v0.170) : règles pures, sans base de données.
 * - Préparation maison : DLC = jour de fabrication + durée de conservation de la fiche (choisie par l'équipe, jamais inventée),
 *   composition dans l'ordre décroissant des quantités, allergènes mis en évidence (règlement (UE) n° 1169/2011, art. 9 et 21).
 * - Produit entamé : DLC secondaire = jour d'ouverture + durée choisie, plafonnée à la DLC d'origine du fabricant.
 * - Plat témoin : échantillon gardé 5 jours au froid (usage de la restauration collective, arrêté du 21 décembre 2009).
 * - Décongélation (v0.399) : produit surgelé mis à décongeler au froid (0 à +4 °C), date limite = jour de mise en
 *   décongélation + durée choisie par l'équipe, plafonnée à la date d'origine ; ne jamais recongeler.
 * - Date d'origine (v0.399) : DLC (« à consommer jusqu'au », sécurité) ou DDM (« à consommer de préférence avant »,
 *   qualité). Une DLC d'origine dépassée interdit l'étiquette ; une DDM dépassée ne l'interdit pas (produit encore
 *   consommable) et ne plafonne plus la date imprimée.
 * - N° de lot interne : L-AAMMJJ-NN, séquence par établissement et par jour.
 */
import { jourParis } from "@/lib/format/date-heure";
import { sansAccent } from "@/lib/format/sans-accent";
import { chiffresLatins } from "@/lib/format/nombre-saisi";
import { D } from "@/lib/finance/decimal";
import { allergenLabel, normalizeAllergens } from "@/lib/recipes/allergens";
import type { KitchenLabelIngredient } from "@/lib/db/schema";

export type { KitchenLabelIngredient };

export const KITCHEN_LABEL_KINDS = [
  {
    code: "production",
    label: "Préparation maison",
    short: "Préparation",
    hint: "DLC après fabrication, composition et allergènes (INCO)",
  },
  {
    code: "ouverture",
    label: "Produit entamé",
    short: "Entamé",
    hint: "DLC secondaire après ouverture du conditionnement",
  },
  {
    code: "temoin",
    label: "Plat témoin",
    short: "Plat témoin",
    hint: "Échantillon du service gardé 5 jours entre 0 et 3 °C",
  },
  {
    code: "decongelation",
    label: "Décongélation",
    short: "Décongélation",
    hint: "Produit surgelé mis à décongeler au froid, date limite J+n",
  },
] as const;
export type KitchenLabelKind = (typeof KITCHEN_LABEL_KINDS)[number]["code"];
export const kitchenLabelKindLabel = (k: string) => KITCHEN_LABEL_KINDS.find((x) => x.code === k)?.label ?? k;

/** Rouleaux Brother QL : 62 mm (QL-800/810/820) et 102 mm (QL-1100/1110). Dimensions en millimètres. */
export const LABEL_FORMATS = [
  { code: "62x29", widthMm: 62, heightMm: 29, label: "62 × 29 mm · petite (DLC + lot)", roll: "DK-11209" },
  {
    code: "62x100",
    widthMm: 62,
    heightMm: 100,
    label: "62 × 100 mm · complète",
    roll: "DK-11202 ou rouleau continu 62 mm",
  },
  {
    code: "102x152",
    widthMm: 102,
    heightMm: 152,
    label: "102 × 152 mm · grande (composition INCO)",
    roll: "DK-11241 ou rouleau continu 102 mm",
  },
] as const;
export type LabelFormat = (typeof LABEL_FORMATS)[number]["code"];
export const isLabelFormat = (v: string): v is LabelFormat => LABEL_FORMATS.some((f) => f.code === v);
export const labelFormat = (code: string) => LABEL_FORMATS.find((f) => f.code === code) ?? LABEL_FORMATS[1];

/** Nature de la date d'origine du fabricant : DLC (sécurité) ou DDM (qualité). */
export const ORIGINAL_DATE_KINDS = [
  { code: "dlc", label: "DLC", long: "DLC d'origine (à consommer jusqu'au)" },
  { code: "ddm", label: "DDM", long: "DDM d'origine (à consommer de préférence avant)" },
] as const;
export type OriginalDateKind = (typeof ORIGINAL_DATE_KINDS)[number]["code"];

/** Mention imprimée au-dessus de la date d'une étiquette (différente pour un entamé à DDM et à DLC). */
export function labelDateTitle(kind: string, originalDateKind?: string | null): string {
  if (kind === "temoin") return "À garder jusqu'au";
  if (kind === "decongelation") return "Décongelé · à consommer jusqu'au";
  if (kind === "ouverture")
    return originalDateKind === "ddm"
      ? "Après ouverture · à consommer de préférence avant"
      : "DLC secondaire · à consommer jusqu'au";
  return "À consommer jusqu'au";
}
/** Mention courte (petite étiquette 62 × 29 mm, listes). */
export function labelDateShort(kind: string, originalDateKind?: string | null): string {
  if (kind === "temoin") return "Garder";
  if (kind === "ouverture") return originalDateKind === "ddm" ? "DDM sec." : "DLC sec.";
  return "DLC";
}
/** Libellé de la date de départ (ouverture, fabrication, mise en décongélation). */
export function labelStartTitle(kind: string): string {
  return kind === "temoin"
    ? "Service du"
    : kind === "ouverture"
      ? "Ouvert le"
      : kind === "decongelation"
        ? "Mis à décongeler le"
        : "Fabriqué le";
}
/** Mention de conservation imprimée sur une étiquette de décongélation. */
export const THAW_STORAGE = "Décongélation au froid (0 à +4 °C). Ne jamais recongeler.";

/** Durée de conservation d'un plat témoin (jours). */
export const WITNESS_KEEP_DAYS = 5;

export const SERVICES = [
  { code: "midi", label: "Midi" },
  { code: "soir", label: "Soir" },
] as const;

export function addDaysIso(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Durée de conservation la plus longue d'une étiquette. */
export const MAX_LABEL_DAYS = 90;

/** Durées les plus longues gardées sur une fiche : la base refuse au-delà, l'étiquette s'imprime quand même. */
export const OPENED_MAX_DAYS = 60;
export const THAWED_MAX_DAYS = 30;
export const joursMemorisables = (kind: KitchenLabelKind): number =>
  kind === "decongelation" ? THAWED_MAX_DAYS : kind === "ouverture" ? OPENED_MAX_DAYS : MAX_LABEL_DAYS;

/** Au-delà, une préparation maison se justifie par des analyses : même règle que le plan de maîtrise (pms-produits.ts). */
export const PREPARATION_JOURS_COURANTS = 3;

/**
 * Tour 158 : « 30 » tapé pour « 3 » donnait une DLC à un mois sans un mot. Avis seulement, jamais un refus : une sauce tenue
 * 7 jours sur analyse est un choix de l'équipe. Muet quand la durée est celle déjà décidée pour la fiche.
 */
export function avisConservationLongue(jours: number | null, dejaDecides: number | null): string | null {
  if (jours === null || !Number.isInteger(jours) || jours <= PREPARATION_JOURS_COURANTS || jours > MAX_LABEL_DAYS)
    return null;
  if (jours === dejaDecides) return null;
  return `Attention, ${jours} jours : au-delà de ${PREPARATION_JOURS_COURANTS} jours pour une préparation, gardez une analyse de laboratoire qui le justifie.`;
}

/** Frappe du champ « jours » : la virgule reste visible et se fait refuser. Retirée, « 3,5 » devenait 35 jours (C01-287). */
export const joursSaisis = (brut: string) =>
  chiffresLatins(brut)
    .replace(/[^\d.,]/g, "")
    .slice(0, 4);

/**
 * DLC imprimée. Entame : jamais au-delà de la DLC d'origine (`capped` = la DLC d'origine l'emporte).
 * Plat témoin : toujours 5 jours. Retourne null si la durée manque (rien n'est inventé).
 */
export function labelDlc(input: {
  kind: KitchenLabelKind;
  day: string;
  days: number | null;
  originalDlc?: string | null;
  originalDateKind?: OriginalDateKind | null;
}): { dlc: string; days: number; capped: boolean } | null {
  if (input.kind === "temoin")
    return { dlc: addDaysIso(input.day, WITNESS_KEEP_DAYS), days: WITNESS_KEEP_DAYS, capped: false };
  if (input.days === null || !Number.isInteger(input.days) || input.days < 0 || input.days > MAX_LABEL_DAYS)
    return null;
  const dlc = addDaysIso(input.day, input.days);
  // Plafond : date d'origine (entamé, décongélation). Une DDM déjà dépassée ne plafonne plus (le produit reste consommable).
  const cap =
    (input.kind === "ouverture" || input.kind === "decongelation") &&
    input.originalDlc &&
    !(input.originalDateKind === "ddm" && input.originalDlc < input.day);
  if (cap && input.originalDlc! < dlc) return { dlc: input.originalDlc!, days: input.days, capped: true };
  return { dlc, days: input.days, capped: false };
}

/**
 * Durée écrite à côté de la date : « J+5 », ou « date d'origine » quand celle du fabricant, plus courte, l'a emporté
 * (C01-176). « 26/12 (J+5) » sous une ouverture du 24 disait deux choses contraires au contrôleur.
 */
export function shelfText(l: {
  dlc: string;
  originalDlc: string | null;
  producedAt: Date;
  shelfLifeDays: number;
}): string {
  const day = jourParis(l.producedAt);
  return l.dlc === l.originalDlc && l.dlc < addDaysIso(day, l.shelfLifeDays)
    ? "date d'origine"
    : `J+${l.shelfLifeDays}`;
}

/** N° de lot interne : L + AAMMJJ + « - » + séquence du jour sur 2 chiffres (3 au-delà de 99). */
export function formatLotNumber(day: string, seq: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isInteger(seq) || seq < 1)
    throw new Error("Lot : jour ou séquence invalide");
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

export interface CompositionRecipe {
  id: string;
  name: string;
  allergens: readonly string[];
  lines: readonly {
    itemId: string | null;
    subRecipeId: string | null;
    quantity: string;
    unit: string;
    position?: number;
  }[];
}
export interface CompositionItem {
  name: string;
  allergens: readonly string[];
  /** Allergènes vérifiés sur l'emballage ou la fiche du fournisseur. */
  verified: boolean;
}

/**
 * Liste des ingrédients d'une fiche, sous-recettes détaillées entre parenthèses, dans l'ordre décroissant des quantités
 * (les ingrédients non pondérables gardent l'ordre de la fiche, après les autres). Les allergènes ajoutés à la main sur une
 * fiche sont rattachés à la préparation. Profondeur limitée (boucle impossible).
 */
export function buildComposition(
  recipeId: string,
  recipes: ReadonlyMap<string, CompositionRecipe>,
  items: ReadonlyMap<string, CompositionItem>,
  depth = 0,
): KitchenLabelIngredient[] {
  const r = recipes.get(recipeId);
  if (!r || depth > 5) return [];
  const rows = r.lines.map((l, i) => {
    const g = gramsOf(l.quantity, l.unit);
    if (l.itemId) {
      const it = items.get(l.itemId);
      return {
        i,
        g,
        node: {
          name: it?.name ?? "Ingrédient",
          allergens: normalizeAllergens(it?.allergens ?? []),
          ...(it?.verified ? {} : { toCheck: true }),
        } as KitchenLabelIngredient,
      };
    }
    const sub = recipes.get(l.subRecipeId!);
    const parts = buildComposition(l.subRecipeId!, recipes, items, depth + 1);
    return {
      i,
      g,
      node: {
        name: sub?.name ?? "Préparation",
        allergens: normalizeAllergens(sub?.allergens ?? []),
        // Sous-recette sans ingrédient : rien ne dit ce qu'elle contient.
        ...(parts.length ? { parts } : { toCheck: true }),
      } as KitchenLabelIngredient,
    };
  });
  rows.sort((a, b) => {
    if (a.g && b.g) return b.g.cmp(a.g) || a.i - b.i;
    if (a.g) return -1;
    if (b.g) return 1;
    return a.i - b.i;
  });
  return rows.map((x) => x.node);
}

/**
 * C01-096 : la liste des allergènes est-elle peut-être incomplète ? Même règle que la page Allergènes : un produit non
 * vérifié, ou une fiche sans ingrédient. L'étiquette affichait « Allergènes : LAIT » comme une liste sûre.
 */
export const allergensToCheck = (list: readonly KitchenLabelIngredient[]): boolean =>
  !list.length || list.some((x) => !!x.toCheck || (!!x.parts?.length && allergensToCheck(x.parts)));

export type Segment = { text: string; bold: boolean };
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Mots entiers qui citent l'allergène. Le début du nom suffisait : « Sauce laitue » passait pour citer le lait, et
 * « Salade de fruits » les fruits à coque, sans que l'allergène soit écrit (C01-149).
 */
const NAMED: Record<string, RegExp> = {
  gluten: /\bgluten\b/,
  crustaces: /\bcrustaces?\b/,
  oeufs: /\boeufs?\b/,
  poissons: /\bpoissons?\b/,
  arachides: /\barachides?\b/,
  soja: /\bsoja\b/,
  lait: /\blait\b/,
  fruits_coque: /\bfruits? a coques?\b/,
  celeri: /\bceleris?\b/,
  moutarde: /\bmoutardes?\b/,
  sesame: /\bsesames?\b/,
  sulfites: /\bsulfites?\b/,
  lupin: /\blupins?\b/,
  mollusques: /\bmollusques?\b/,
};
/**
 * Mots qui nomment l'allergène sans dire qu'il est là (C01-175) : « lait de coco » et « lait d'amande » ne citent pas le lait,
 * « pain sans gluten » ne cite pas le gluten. Dans le doute (« lait de montagne »), l'allergène est écrit une fois de trop.
 */
const LISTED = Object.values(NAMED)
  .map((r) => r.source.replaceAll("\\b", ""))
  .join("|")
  // « sans blé ni gluten » : la céréale fait partie de la liste, sans citer l'allergène à elle seule (C01-194).
  .concat("|ble|froment|seigle|orge|avoine|epeautre");
const FALSE_NAMES: readonly [RegExp, string][] = [
  [
    new RegExp(
      `(?:\\bsans (?:aucune? )?|\\b0 ?% (?:de )?)(?:traces? d(?:e |'))?(?:${LISTED})\\b(?:(?: ni | et | ou |, )(?:sans )?(?:aucune? )?(?:${LISTED})\\b)*`,
      "g",
    ),
    " ",
  ],
  [/\blait (?:d'|de |du |des )(?!(?:la )?(?:vache|brebis|chevre|bufflonne|jument)s?\b)/g, " "],
  [/\blait vegetal\b/g, " "],
];
const names = (ingredient: string, allergen: string) => {
  const text = fold(ingredient).replace(/œ/g, "oe").replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  return !!NAMED[allergen]?.test(FALSE_NAMES.reduce((t, [r, by]) => t.replace(r, by), text));
};

/**
 * Texte INCO en segments : un ingrédient allergène est en gras ; si son nom ne cite pas l'allergène, celui-ci est ajouté en gras
 * entre parenthèses (ex. « Crème fraîche (**lait**) »). Les sous-ingrédients suivent entre parenthèses.
 */
export function compositionSegments(list: readonly KitchenLabelIngredient[]): Segment[] {
  const out: Segment[] = [];
  const push = (text: string, bold: boolean) => {
    const last = out[out.length - 1];
    if (last && last.bold === bold) last.text += text;
    else out.push({ text, bold });
  };
  list.forEach((x, i) => {
    if (i > 0) push(", ", false);
    const missing = x.allergens.filter((a) => !names(x.name, a));
    push(x.name, x.allergens.length > 0);
    if (missing.length) {
      push(" (", false);
      push(missing.map((a) => allergenLabel(a).toLowerCase()).join(", "), true);
      push(")", false);
    }
    if (x.parts?.length) {
      push(" [", false);
      for (const s of compositionSegments(x.parts)) push(s.text, s.bold);
      push("]", false);
    }
  });
  return out;
}

/** Texte brut de la composition (recherche, aperçu). */
export const compositionText = (list: readonly KitchenLabelIngredient[]) =>
  compositionSegments(list)
    .map((s) => s.text)
    .join("");

/** Libellés en majuscules pour la ligne « Allergènes » (lisibles de loin en cuisine). */
export const allergenLine = (codes: readonly string[]) =>
  normalizeAllergens(codes)
    .map((c) => allergenLabel(c).toUpperCase())
    .join(", ");

/**
 * Proposer l'étiquette au nom tapé, sauf s'il est déjà dans la liste. C01-317 : « Sauce » trouvait « Sauce tomate », et
 * plus rien ne permettait de faire l'étiquette « Sauce ».
 */
export const nomLibrePossible = (noms: readonly string[], tape: string): boolean =>
  !noms.some((n) => sansAccent(n.trim()) === sansAccent(tape.trim()));
