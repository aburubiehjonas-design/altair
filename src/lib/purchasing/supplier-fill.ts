/**
 * Remplissage de la fiche fournisseur depuis l'annuaire public des entreprises (v0.355).
 * Règle : un champ vide est rempli directement ; un champ déjà saisi n'est JAMAIS écrasé sans le proposer
 * (« Remplacer » champ par champ, ou « Tout remplacer »). Une valeur identique (casse, espaces, ponctuation du SIRET
 * ignorées) n'est ni remplie ni proposée.
 */

export type SupplierFillKey = "name" | "siret" | "vatNumber" | "addressLine" | "postalCode" | "city";

export const SUPPLIER_FILL_FIELDS: { key: SupplierFillKey; id: string; label: string }[] = [
  { key: "name", id: "s-name", label: "Nom" },
  { key: "siret", id: "s-siret", label: "SIRET" },
  { key: "vatNumber", id: "s-vatNumber", label: "TVA" },
  { key: "addressLine", id: "s-addressLine", label: "Adresse" },
  { key: "postalCode", id: "s-postalCode", label: "Code postal" },
  { key: "city", id: "s-city", label: "Ville" },
];

export interface SupplierFillChange {
  key: SupplierFillKey;
  id: string;
  label: string;
  current: string;
  proposed: string;
}
export interface SupplierFillPlan {
  fill: SupplierFillChange[];
  conflicts: SupplierFillChange[];
}

const norm = (key: SupplierFillKey, v: string) => {
  const s = v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  return key === "siret" || key === "vatNumber" || key === "postalCode"
    ? s.replace(/[^a-z0-9]/g, "")
    : s
        .replace(/[.,'’-]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
};

/** Compare la saisie actuelle à la fiche trouvée : ce qui peut être rempli, et ce qui doit être proposé. */
export function planSupplierFill(
  current: Partial<Record<SupplierFillKey, string | null>>,
  found: Partial<Record<SupplierFillKey, string | null>>,
): SupplierFillPlan {
  const plan: SupplierFillPlan = { fill: [], conflicts: [] };
  for (const f of SUPPLIER_FILL_FIELDS) {
    const proposed = (found[f.key] ?? "").trim();
    if (!proposed) continue;
    const cur = (current[f.key] ?? "").trim();
    const change = { ...f, current: cur, proposed };
    if (!cur) plan.fill.push(change);
    else if (norm(f.key, cur) !== norm(f.key, proposed)) plan.conflicts.push(change);
  }
  return plan;
}
