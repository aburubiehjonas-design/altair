import { pluriel } from "@/lib/format/pluriel";

export type PriceImportCounts = {
  applied: number;
  outdated: number;
  strongIncreases: number;
  vatSet: number;
  created: number;
  restored: number;
};

/**
 * Bilan d'une mercuriale importée (audit 360°, C03-332). Un prix plus ancien que le prix en cours est gardé dans l'historique sans le
 * remplacer : il était pourtant compté « mis à jour ».
 */
export function priceImportMessage(r: PriceImportCounts, threshold: string): string {
  const updated = r.applied - r.outdated;
  const parts = [
    r.restored ? pluriel(r.restored, "produit archivé réactivé", "produits archivés réactivés") : null,
    r.created ? pluriel(r.created, "produit créé", "produits créés") : null,
    `${pluriel(updated, "prix mis à jour", "prix mis à jour")}${r.strongIncreases ? `, dont ${pluriel(r.strongIncreases, "hausse")} de plus de ${threshold} %` : ""}${r.vatSet + r.created ? ", TVA mise à jour" : ""}`,
  ].filter(Boolean);
  const old = r.outdated
    ? ` ${pluriel(r.outdated, "prix plus ancien que le prix en cours : gardé", "prix plus anciens que le prix en cours : gardés")} dans l'historique, sans le remplacer.`
    : "";
  return `${parts.join(" · ")}.${old} Les fiches techniques suivent le prix du fournisseur habituel de chaque produit.`;
}
