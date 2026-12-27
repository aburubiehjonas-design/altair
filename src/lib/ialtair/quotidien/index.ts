import { lecture1 } from "./lecture-1";
import { lecture2 } from "./lecture-2";
import { lecture3 } from "./lecture-3";
import { lecture4 } from "./lecture-4";
import { lecture5 } from "./lecture-5";
import { lecture6 } from "./lecture-6";
import { lecture7 } from "./lecture-7";
import { lecture8 } from "./lecture-8";
import { lecture9 } from "./lecture-9";

/** L'ordre compte : la première lecture qui reconnaît la question donne la tournure retenue. */
const LECTURES = [lecture1, lecture2, lecture3, lecture4, lecture5, lecture6, lecture7, lecture8, lecture9];

/** « Combien j'ai jeté », « commande en attente », « combien coûte la plonge », « le loyer est payé ? » : CA15-42 à CA15-45. */
export function relireQuotidien(texte: string): string | null {
  // « Un mineur peut faire 35 heures ? » : la règle des adultes serait fausse, le mot doit rester dans la question.
  if (
    /(?<= |^)(?:mineure?s?|1[4-7] ans|moins de 18 ans)(?= |$)/.test(texte) &&
    /(?<= |^)(?:heures?|\d+ ?h|repos|pauses?)(?= |$)/.test(texte)
  )
    return null;
  for (const lire of LECTURES) {
    const lu = lire(texte);
    if (lu !== null) return lu;
  }
  return null;
}
