/**
 * Arbre de décision CCP (HX-06) : sans dépendance, utilisable côté navigateur (classement affiché pendant la saisie).
 * Q1 non → BPH ; Q2 oui → CCP ; Q3 non → BPH ; Q4 oui → PRPo ; Q4 non → CCP.
 */
export const CCP_QUESTIONS = [
  "Une mesure de maîtrise existe-t-elle à cette étape ?",
  "L'étape est-elle faite pour éliminer ou réduire le danger ?",
  "Le danger peut-il dépasser un niveau acceptable ici ?",
  "Une étape suivante l'éliminera-t-elle ou le réduira-t-elle ?",
] as const;
export const CCP_QUESTIONS_SHORT = ["Mesure ?", "Faite pour ?", "Danger ?", "Réduit après ?"] as const;

export type CcpClass = "CCP" | "PRPo" | "BPH";
/** Arbre de décision : classe l'étape et donne la justification en une phrase. */
export function decideCcp(a: readonly boolean[]): { cls: CcpClass; why: string } {
  if (!a[0]) return { cls: "BPH", why: "Pas de mesure propre à l'étape : bonnes pratiques d'hygiène (Q1 non)." };
  if (a[1]) return { cls: "CCP", why: "Étape conçue pour éliminer ou réduire le danger (Q2 oui)." };
  if (!a[2]) return { cls: "BPH", why: "Danger maîtrisé par les bonnes pratiques à cette étape (Q3 non)." };
  if (a[3])
    return { cls: "PRPo", why: "Danger possible ici mais réduit à une étape suivante (Q4 oui) : mesure à surveiller." };
  return { cls: "CCP", why: "Danger possible ici et aucune étape suivante ne le réduit (Q4 non)." };
}
