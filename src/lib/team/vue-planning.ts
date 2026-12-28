/** Suite d'adresse qui garde la vue affichée du planning, et son jour (C11-193 : choisir une équipe ramenait au lundi). */
export function suiteVue(vue: "jour" | "semaine" | "heures", jour: string): string {
  if (vue === "semaine") return "";
  return vue === "jour" ? `&vue=jour&jour=${jour}` : `&vue=${vue}`;
}
