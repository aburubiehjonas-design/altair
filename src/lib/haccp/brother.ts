/**
 * Lien d'impression directe Brother Smooth Print (v0.319), sans dépendance serveur (utilisable dans le navigateur).
 * Doc Brother vérifiée le 2026-12-11 : https://support.brother.com/g/s/es/htmldoc/smoothprint/reference/pdf_printing/
 * et paramètres facultatifs : https://support.brother.com/g/s/es/htmldoc/smoothprint/reference/optional_parameters/
 */
import type { LabelFormat } from "./kitchen-labels";

/** Type de rouleau chargé dans l'imprimante (réglé une fois par tablette). */
export type RollKind = "prdecoupe" | "continu";

/**
 * Identifiant de papier Smooth Print pour la série QL (mêmes noms que le SDK Brother : DieCutW62H29, RollW62…).
 * Rouleau continu : la longueur vient du PDF (une page = une étiquette).
 */
export function brotherPaperId(format: LabelFormat, roll: RollKind): string {
  if (format === "62x29") return "DieCutW62H29";
  if (format === "102x152") return roll === "continu" ? "RollW102" : "DieCutW102H152";
  return roll === "continu" ? "RollW62" : "DieCutW62H100";
}

/** Lien qui ouvre Smooth Print et imprime le PDF (les exemplaires sont déjà des pages du PDF : copies=1). */
export function smoothPrintUrl(pdfUrl: string, format: LabelFormat, roll: RollKind): string {
  const q = new URLSearchParams({
    filename: pdfUrl,
    size: brotherPaperId(format, roll),
    copies: "1",
    printMode: "fit_to_page",
  });
  return `brotherwebprint://print?${q.toString()}`;
}
