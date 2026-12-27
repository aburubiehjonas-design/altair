/**
 * Réponses d'IA.LTAIR sur les ventes, les coûts, le résultat, la banque et les prévisions (v0.907). Lecture seule.
 * Point d'entrée des sujets de finance : chaque réponse est écrite dans son fichier (C12-009).
 */
export { QUEL_JOUR_SERA, ca, prevision } from "@/lib/services/steering/ialtair-ventes";
export { couverts } from "@/lib/services/steering/ialtair-couverts";
export { meilleuresVentes, ventesDetail } from "@/lib/services/steering/ialtair-ventes-detail";
export { paiements, tva } from "@/lib/services/steering/ialtair-tva";
export { marge, matiere, personnel, primeCost, resultat } from "@/lib/services/steering/ialtair-resultat";
export { charges } from "@/lib/services/steering/ialtair-charges";
export { chargeDite, posteRetire, resultatSansPoste } from "@/lib/services/steering/ialtair-postes";
export { RENTREES_PREVUES, SORTIES_PREVUES, aPayer, tresorerie } from "@/lib/services/steering/ialtair-tresorerie";
export { objectif, resultatAVenir, seuil } from "@/lib/services/steering/ialtair-previsions";
