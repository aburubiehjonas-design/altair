/**
 * Une blessure dite avec ce que la personne faisait, ou avec le liquide en premier. « Je me suis coupé en nettoyant la
 * trancheuse » donnait les contrôles du jour ; « l'huile bouillante s'est renversée sur le commis » n'était pas comprise.
 * Règles pures : elles disent quelle blessure lire, les consignes restent dans `urgences.ts`.
 */
import { UNE_PERSONNE } from "./personnes-dites";
import { mots } from "./regles-dites";

const QUI = `${UNE_PERSONNE}|je|j|il|elle|on|ils|elles`;
/** Ce que la personne faisait : tout ce qui suit la blessure. */
const GESTE = /^(.+?) (?:en (?:train de )?\w+ant|pendant|lors|alors|quand|au moment)(?: .*)?$/;
/** Où la personne est tombée : « dans la réserve » donnait le stock, jamais les secours. */
const LIEU =
  /^(.+?) (?:dans|a|au fond de|devant|derriere|pres de) (?:le |la |les |l |ma |mon |notre )?(?:reserve|caves?|cellier|chambre (?:froide|positive|negative)|frigo|congelateur|stock|economat)(?: .*)?$/;
const BLESSE = mots(
  `(?:me suis|s est|se sont|vient de se|viens de me) (?:\\w+ )?(?:coup|brul|ebouillant|entaill|bless|coinc|pinc|ecras|plant|piqu|tord|cass|cogn|electrocut)\\w*|(?:me suis|s est) (?:\\w+ )?(?:fait mal|ouverte?)`,
);
const CHUTE = `(?:${QUI})(?: qui)? (?:est |suis |sont |a |ai |vient de |viens de )(?:\\w+ )?(?:tombee?s?|tomber|glissee?s?|glisser|chutee?|chuter)`;
const TOMBE = mots(CHUTE);
/** Rien entre la chute et le lieu : « tombée sur une bouteille dans la réserve » parle peut-être d'une trouvaille. */
const TOMBE_ICI = new RegExp(`(?<= |^)${CHUTE}$`);
const UNE_CHOSE = mots(
  "cheveux|ongles?|barbe|la parole|(?:le|du) courant|tombee?s? (?:en (?:panne|rade|rupture)|enceintes?|malades?|amoureu\\w+|a (?:court|pic|zero|l eau)|d accord|sur (?:un|une|des|le|la|les|l) (?!tete|dos|bras|mains?|genoux?|sol|carrelage|coude|cote|poignet|hanche|epaule|visage|marche|escaliers?|trottoir|flaque|plaque)\\w+)|glissee?s? (?:un|une|des|le|la|les|l|du|que|quelque) \\w+|cassee? la tete|combien",
);

/** « Je me suis coupé en nettoyant la trancheuse » : « je me suis coupé », ou rien si la phrase dit autre chose. */
export function avantLeGeste(texte: string): string | null {
  if (UNE_CHOSE.test(texte)) return null;
  const chute = LIEU.exec(texte)?.[1];
  if (chute && TOMBE_ICI.test(chute)) return chute;
  const tete = GESTE.exec(texte)?.[1];
  if (!tete) return null;
  if (TOMBE.test(tete)) return tete;
  return BLESSE.test(tete) && mots(QUI).test(tete) ? tete : null;
}

const CHAUD = "(?:tres |trop |toute? |encore )?(?:brulante?s?|bouillante?s?|chaude?s?)";
/** Chaud sans qu'on le dise. Une sauce, de l'eau ou du lait ne comptent que dits « chauds ». */
const TOUJOURS_CHAUD =
  "(?:huile|friture|friteuse|soupe|bouillon|cafe|the|tisane|marmite|casserole|bouilloire|cafetiere|sauteuse|poele)";
const LIQUIDE = `(?:${TOUJOURS_CHAUD}(?: (?:\\w+ ){0,3}?${CHAUD})?|(?:eau|sauce|lait|creme|caramel|chocolat|jus|graisse|vapeur|plat|bac|seau) (?:\\w+ ){0,3}?${CHAUD})`;
const VERSE =
  "(?:s est |est |a ete |vient de |a )(?:\\w+ )?(?:renversee?|se renverser|tombee?|tomber|deversee?|verse|coule|gicle|eclabousse|saute|deborde)";
const SUR_QUELQU_UN = `(?:sur|dans) (?:\\w+ )?(?:(?:lui|elle|moi|nous|eux|${UNE_PERSONNE})(?= |$)|(?:sa|son|ses|ma|mon|mes|la|le|les) (?:mains?|bras|jambes?|pieds?|visage|cou|dos|ventre|cuisses?))`;
const LIQUIDE_SUR_QUELQU_UN = mots(
  [
    `${LIQUIDE} (?:\\w+ ){0,2}?${VERSE} (?:dessus )?${SUR_QUELQU_UN}`,
    `${LIQUIDE} (?:\\w+ ){0,2}?(?:lui|leur|m|me|nous) (?:est|a|sont) (?:\\w+ )?(?:tombee?|coulee?|giclee?|renversee?|eclaboussee?|sautee?|verse)(?: dessus)?`,
    `(?:${UNE_PERSONNE}|il|elle|j) (?:\\w+ )?(?:a |ai )?(?:recue?|pris) (?:\\w+ ){0,3}?${LIQUIDE} (?:\\w+ ){0,2}?(?:${SUR_QUELQU_UN}|dessus)`,
    `(?:${UNE_PERSONNE}|il|elle|j) (?:a |ai )(?:recue?|pris) (?:de l |de la |du |des )(?:huile|eau|friture|graisse|vapeur|caramel|bouillon) ${CHAUD}`,
  ].join("|"),
);
const PAS_UNE_BRULURE = mots("combien|froide?s?|glacee?s?|tiede|avis|rembours\\w*|pressing|livraisons?|livree?s?");

/** « L'huile bouillante s'est renversée sur le commis », « l'eau bouillante lui est tombée dessus ». */
export const liquideChaudSur = (texte: string) => LIQUIDE_SUR_QUELQU_UN.test(texte) && !PAS_UNE_BRULURE.test(texte);
