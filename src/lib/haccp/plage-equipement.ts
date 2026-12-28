import type { EquipmentKind } from "./rules";

/**
 * Plage impossible pour ce type d'appareil (tour 156). Un congélateur réglé à « 18 » au lieu de « −18 » était accepté : tous
 * ses relevés restaient ensuite conformes, même décongelé. Limites très larges exprès (un frigo à vin monte à 18 °C) : seule
 * une faute de frappe est arrêtée, jamais un choix de l'équipe. Comparaison d'aide, aucune conformité n'est calculée ici.
 */
const FROID_NEGATIF: readonly EquipmentKind[] = ["congelateur", "chambre_negative"];
const FROID_POSITIF: readonly EquipmentKind[] = [
  "refrigerateur",
  "chambre_positive",
  "vitrine",
  "saladette",
  "cellule",
];

export function plageImpossible(kind: string, min: string | null, max: string | null): string | null {
  const est = (l: readonly string[]) => l.includes(kind);
  const froid = est(FROID_NEGATIF) || est(FROID_POSITIF);
  if (froid && max === null)
    return "Indiquez la température maximale : sans elle, un appareil trop chaud ne serait jamais signalé.";
  if (est(FROID_NEGATIF) && Number(max) > 0)
    return `Maximum de ${fr(max!)} °C pour un froid négatif : il manque sans doute le « − » (−18 °C en général).`;
  if (est(FROID_POSITIF) && Number(max) > 20)
    return `Maximum de ${fr(max!)} °C pour un appareil froid : vérifiez la virgule (4 °C en général).`;
  if (kind === "maintien_chaud") {
    if (min === null)
      return "Indiquez la température minimale : sans elle, un plat trop froid ne serait jamais signalé.";
    if (Number(min) < 30)
      return `Minimum de ${fr(min)} °C pour un maintien au chaud : vérifiez la valeur (63 °C en général).`;
  }
  return null;
}

const fr = (n: string) =>
  n
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "")
    .replace(".", ",")
    .replace("-", "−");
