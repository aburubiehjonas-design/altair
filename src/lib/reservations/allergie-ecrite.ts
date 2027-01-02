import { sansAccent } from "@/lib/format/sans-accent";

const NONE = /\b(?:aucune?s?|pas d['’e ]*|ni|no|sin|keine)\s*(?:all?erg|intoleran)\p{L}*/gu;
/** Aliments qu'on ne refuse guère que par allergie ou intolérance : les 14 allergènes, dans les mots des clients. */
const FOOD =
  "(?:gluten|lactose|laitage|produits? laitier|lait|oeuf|arachide|cacahu|noix|noisette|amande|pistache|fruits? (?:a|de) (?:coque|mer)|crustace|crevette|coquillage|mollusque|poisson|soja|moutarde|celeri|sesame|sulfite|lupin)";
const SAID = new RegExp(
  [
    "all?erg|intoleran|c(?:oe|e)lia[qc]|anaphyla|epi-?pen|quincke",
    // « Sans gluten », « pas de noix », « ne mange pas d'œufs », « éviter les crustacés ».
    `\\b(?:sans |pas (?:mettre |manger )?(?:de |d['’ ]|du |des )|jamais de |evite[rz]? (?:le |la |les |l['’])?|reactions? (?:a la |a l['’]|aux? ))${FOOD}`,
    "(?:gluten|nut|dairy|lactose|soy|egg)[ -]?free|glutenfrei|laktosefrei|\\bno (?:gluten|(?:pea)?nuts?|dairy|shellfish|seafood|eggs?|milk|soy|sesame)\\b",
    "过敏|過敏|不耐|アレルギー|알레르기",
  ].join("|"),
  "u",
);

/**
 * Le message laissé par le client parle-t-il d'une allergie ou d'une intolérance ? Il s'affichait en gris clair, comme « une
 * table près de la fenêtre » (C04-314). Mots repérés seulement : l'équipe lit la phrase entière. Dans le doute, on alerte :
 * « pas d'allergie, sauf aux noix » en est une (C12-413). Module pur.
 */
export function saysAllergy(request: string | null | undefined): boolean {
  if (!request) return false;
  const text = sansAccent(request).normalize("NFC");
  const rest = text.replace(NONE, " ");
  return SAID.test(rest) || (rest !== text && /\b(?:sauf|excepte|hormis|a part|except|apart from)\b/.test(rest));
}
