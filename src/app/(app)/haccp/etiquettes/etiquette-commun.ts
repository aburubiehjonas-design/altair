/** Étiqueteuse : produits et fiches à toucher (voir `label-form.tsx`). */
import { THAW_STORAGE, type KitchenLabelKind } from "@/lib/haccp/kitchen-labels";
import { type LabelPrintState } from "./actions";

export const idle: LabelPrintState = { status: "idle", message: null };
const WEEKDAY = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
export const frDayLong = (iso: string) =>
  `${WEEKDAY[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
export interface LabelRecipe {
  id: string;
  name: string;
  course: string;
  shelfLifeDays: number | null;
  storageNote: string | null;
  allergens: string[];
  traces: string[];
  /** Un produit au moins n'a pas ses allergènes vérifiés sur l'emballage. */
  toCheck: boolean;
}
export interface LabelItem {
  id: string;
  name: string;
  openedShelfLifeDays: number | null;
  thawedShelfLifeDays: number | null;
  allergens: string[];
  traces: string[];
  /** Un produit au moins n'a pas ses allergènes vérifiés sur l'emballage. */
  toCheck: boolean;
}
/** Préparation déjà étiquetée sans fiche technique : durée et allergènes de la dernière fois. */
export interface LabelFree {
  name: string;
  days: number;
  allergens: string[];
}
export interface LabelPreparer {
  id: string;
  name: string;
  today: boolean;
}

export type Choice = {
  key: string;
  id: string;
  name: string;
  days: number | null;
  allergens: string[];
  traces: string[];
  toCheck: boolean;
  storageNote: string | null;
  group: string;
};

/** Types d'étiquette faits à partir d'un produit de la base (et non d'une fiche technique). */
export const fromItems = (k: KitchenLabelKind) => k === "ouverture" || k === "decongelation";

/** Ce qu'on peut étiqueter pour ce type : produits de la base, fiches techniques, préparations déjà nommées. */
export function labelChoices(
  kind: KitchenLabelKind,
  recipes: LabelRecipe[],
  items: LabelItem[],
  free: LabelFree[],
): Choice[] {
  if (kind === "ouverture")
    return items.map((i) => ({
      key: `i:${i.id}`,
      id: i.id,
      name: i.name,
      days: i.openedShelfLifeDays,
      allergens: i.allergens,
      traces: i.traces,
      toCheck: i.toCheck,
      storageNote: null,
      group: "Produits",
    }));
  if (kind === "decongelation")
    return items.map((i) => ({
      key: `i:${i.id}`,
      id: i.id,
      name: i.name,
      days: i.thawedShelfLifeDays,
      allergens: i.allergens,
      traces: i.traces,
      toCheck: i.toCheck,
      storageNote: THAW_STORAGE,
      group: "Produits",
    }));
  const list =
    kind === "production"
      ? recipes
      : [...recipes.filter((r) => r.course !== "preparation"), ...recipes.filter((r) => r.course === "preparation")];
  const typed =
    kind === "production"
      ? free.map((f) => ({
          key: `n:${f.name.toLowerCase()}`,
          id: "",
          name: f.name,
          days: f.days,
          allergens: f.allergens,
          traces: [],
          toCheck: true,
          storageNote: null,
          group: "Sans fiche",
        }))
      : [];
  const known = list.map((r) => ({
    key: `r:${r.id}`,
    id: r.id,
    name: r.name,
    days: kind === "temoin" ? 5 : r.shelfLifeDays,
    allergens: r.allergens,
    traces: r.traces,
    toCheck: r.toCheck,
    storageNote: r.storageNote,
    group: r.course === "preparation" ? "Préparations" : r.course.charAt(0).toUpperCase() + r.course.slice(1),
  }));
  return [...known, ...typed];
}
