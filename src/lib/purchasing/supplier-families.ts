/**
 * Familles de fournisseurs (v0.362, demande du porteur du 12/12/2026 : « avoir les familles prédéfinies et la possibilité
 * d'en créer une aussi »). Liste proposée = familles prédéfinies + familles déjà utilisées par le compte (fournisseurs et
 * produits de la mercuriale), sans doublon : une famille qui ressemble à une autre (casse, accents, pluriel, faute d'une
 * lettre) est ramenée à celle-ci, comme pour les familles de produits (v0.259).
 */
import { pushTo } from "@/lib/cache/memo";
import { resolveFamily, similarFamily } from "./families";

export const SUPPLIER_FAMILY_PRESETS = [
  "Boucherie",
  "Volaille",
  "Charcuterie",
  "Poissons",
  "Marée",
  "Fruits et légumes",
  "Crèmerie",
  "Fromagerie",
  "Boulangerie",
  "Épicerie",
  "Surgelés",
  "Boissons",
  "Vins et champagnes",
  "Spiritueux",
  "Bières",
  "Café et thé",
  "Hygiène et entretien",
  "Emballages",
  "Matériel",
  "Divers",
] as const;

/** Libellé d'un fournisseur sans famille, rangé en dernier. */
export const NO_FAMILY = "Sans famille";

/** Familles proposées : prédéfinies puis celles du compte qui ne leur ressemblent pas, par ordre alphabétique. */
export function supplierFamilyOptions(used: Iterable<string | null | undefined>): string[] {
  const out: string[] = [...SUPPLIER_FAMILY_PRESETS];
  for (const f of used) {
    const v = (f ?? "").replace(/\s+/g, " ").trim();
    if (!v || v === NO_FAMILY || similarFamily(v, out)) continue;
    out.push(v);
  }
  return out.sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));
}

/** Famille à enregistrer : celle de la liste qui ressemble à la saisie, sinon la saisie nettoyée (nouvelle famille). */
export function resolveSupplierFamily(input: string | null | undefined, options: Iterable<string>): string | null {
  return resolveFamily(input, options);
}

/** Regroupe des fournisseurs par famille : familles par ordre alphabétique, « Sans famille » en dernier. */
export function groupByFamily<T extends { family: string | null }>(rows: T[]): { family: string; rows: T[] }[] {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const f = r.family?.trim() || NO_FAMILY;
    pushTo(m, f, r);
  }
  return [...m]
    .sort(([a], [b]) =>
      a === NO_FAMILY ? 1 : b === NO_FAMILY ? -1 : a.localeCompare(b, "fr", { sensitivity: "base" }),
    )
    .map(([family, r]) => ({ family, rows: r }));
}
