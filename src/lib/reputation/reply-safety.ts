/**
 * Sécurité des réponses publiées sans relecture (v0.611.4, audit Marketing du 19/12/2026, MKX-01 à 04).
 * Fonctions pures : utilisables côté serveur (publication automatique, enregistrement des modèles)
 * comme côté client.
 *
 * - Marqueur non remplacé (« @[Prénom] », « [Nom] », « {{prenom}} », « {prenom} ») : jamais publié.
 * - Réponse qui cite une autre note que celle de l'avis (« 3 étoiles » sur un avis 2 ★) : jamais publiée.
 * - Avis 1 à 3 ★ sensible (facturation, hygiène, intoxication, allergie, malaise, blessure, discrimination, gestes déplacés,
 *   menace juridique) : à relire.
 * - Avis 1 à 3 ★ dont un mot sort des reproches ordinaires (attente, prix, bruit, goût) : à relire (tours 29 et 31).
 * - Avis 4 et 5 ★ : à relire s'il raconte un sujet grave, s'il contient un mot inhabituel dans une réserve (« mais… »), ou s'il
 *   ne contient aucun compliment (tour 36, CA21-06).
 * - Avis dans une autre langue : réponse écrite dans cette langue et envoyée sans relecture, sauf fait grave (25/12/2026).
 */

import { memoize } from "@/lib/cache/memo";
import { praisedAbroad } from "./grave-abroad";
import { graveAnywhere, readings, troubleApart, withoutDeniedReaction } from "./grave-anywhere";
import { graveReproche } from "./grave-reproche";
import { alarmingEmoji, unusualWords } from "./ordinary-words";
import { foreignGrave, otherGrave } from "./replies-foreign";
import { detectReviewLanguage, isOtherLanguage, type ReplyLanguage } from "./review-language";

/** Marqueurs restés tels quels : @[…], […] avec des lettres, {{…}}, {…}. */
const MARKER_RE = /@\[[^\]\n]{0,40}\]|\[[^\]\n]*[A-Za-zÀ-ÿ][^\]\n]{0,38}\]|\{\{[^}\n]{0,40}\}\}|\{[^{}\n]{0,40}\}/g;

export function leftoverMarkers(text: string | null | undefined): string[] {
  if (!text) return [];
  return [...new Set(text.match(MARKER_RE) ?? [])];
}
export const hasLeftoverMarker = (text: string | null | undefined) => leftoverMarkers(text).length > 0;

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[\u2018\u2019\u02BC]/g, "'");

const NUM: Record<string, number> = {
  un: 1,
  une: 1,
  one: 1,
  deux: 2,
  two: 2,
  trois: 3,
  three: 3,
  quatre: 4,
  four: 4,
  cinq: 5,
  five: 5,
};

/** Notes citées dans un texte (« 3 étoiles », « cinq étoiles », « 5 stars », « 4★ », « 4/5 »). */
export function citedRatings(text: string | null | undefined): number[] {
  if (!text) return [];
  const t = norm(text);
  const out = new Set<number>();
  const re =
    /(?:^|[^a-z0-9])([1-5]|un|une|one|deux|two|trois|three|quatre|four|cinq|five)\s*(?:-\s*)?(?:etoiles?|stars?|★|\/\s*5)(?![a-z])/g;
  for (const m of t.matchAll(re)) {
    const v = /^\d$/.test(m[1]!) ? Number(m[1]) : NUM[m[1]!];
    if (v) out.add(v);
  }
  return [...out].sort();
}

/**
 * Notes citées qui ne sont pas celle de l'avis. Le nom du restaurant n'en est pas une : « Les Trois Étoiles » signait toutes
 * ses réponses, et aucune ne partait (C21-220).
 */
export function ratingMismatch(text: string | null | undefined, rating: number, establishment?: string): number[] {
  // Sans l'article : la réponse écrit « aux Trois Étoiles » ou « du 5 Étoiles ».
  const name = norm(establishment ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:les? |la |l')/, "");
  const read = name && text ? norm(text).split(name).join(" ") : text;
  return citedRatings(read).filter((n) => n !== Math.round(rating));
}

/**
 * Sujets qui demandent toujours une personne (jamais de réponse automatique). `words` : débuts de mot, sans accents ;
 * `patterns` : tournures où le début du mot ne suffit pas (« volé » mais pas « volaille »). Dans le doute, l'avis est retenu.
 */
export const SENSITIVE_TOPICS: { code: string; label: string; words: string[]; patterns?: RegExp[] }[] = [
  {
    code: "facturation",
    label: "facturation",
    words: [
      "surfactur",
      "factur",
      "facture deux fois",
      "debite deux fois",
      "trop paye",
      "arnaque",
      "escroc",
      "rembourse",
      "overcharg",
      "charged twice",
      "charged us",
      "double charg",
      "refund",
      "scam",
      "rip off",
      "ripoff",
      "rip-off",
      "the bill",
      "our bill",
      "trop percu",
      "double debit",
      "double paiement",
      "double prelevement",
      "charged me twice",
      "charged extra",
    ],
    // « débité 2 fois », sans retenir « payer deux fois plus cher ».
    patterns: [
      /\b(?:debit|prelev|pay|encaiss|compt|charged)\w* (?:\w+ ){0,3}(?:2|3|deux|trois|two|three|plusieurs) (?:fois|times)\b(?! (?:plus|moins|trop|more|the))/,
      /\bcharged (?:\w+ ){1,4}twice\b/,
    ],
  },
  {
    code: "hygiene",
    label: "hygiène ou santé",
    words: [
      "intoxi",
      "malade",
      "vomi",
      "diarrh",
      "gastro",
      "cafard",
      "blatte",
      "souris",
      "insecte",
      "cheveu dans",
      "poil dans",
      "hygien",
      "food poisoning",
      "poisoning",
      "sick",
      "vomit",
      "cockroach",
      "roach",
      "mouse",
      "mice",
      "rat ",
      "hair in",
      "insect",
      "hygiene",
      "unhygien",
      "filthy",
      "asticot",
      "moucheron",
      "punaise",
      "moisi",
      "perime",
      "avarie",
      "mouldy",
      "moldy",
      "maggot",
      "pregnant",
      "listeri",
      "salmonel",
      "toxoplasm",
    ],
    patterns: [
      /\brats?\b/,
      /(?<!bateau[x]?[ -])\bmouches?\b/,
      /\b(?:cheveux?|poils?|hairs?)\b[^.]{0,20}\b(?:dans|sur|in|on)\b/,
      /\b(?:trouve|decouvert|avait|avec|found)\b[^.]{0,20}\b(?:cheveux?|poils?|hairs?)\b/,
      /\b(?:fly|flies|bugs?|worms?) in\b/,
      // « des vers dans le poisson », « un ver vivant », sans retenir « vers 20 h » ni « vers la gare ».
      /\b(?:un|petit|gros) ver\b/,
      /\bvers (?:dans (?:le|la|les|l'|mon|ma|mes|notre|nos|son|sa)|blancs?|vivants?)\b/,
      /\b(?:des|petits|gros|trouve) vers\b(?! \d)/,
      // Femme enceinte mal servie, sans retenir « dans l'enceinte du musée » ni « les enceintes trop fortes ».
      /(?<!l'|\b(?:une|les|des|ces|cette|leurs?|deux|grosses?|petites?) )\benceintes?\b/,
      /\b(?:bouts?|morceaux?|eclats?) d[e'] ?(?:verre|plastique|metal|ferraille)\b/,
      // Tour 29 (CA21-04) : corps étranger, volaille ou porc mal cuits, sans retenir « un verre dans la main ».
      /\b(?:verre|vis|clous?|agrafe|plastique|metal|caillou|pansement|ongle) dans (?:l[ea] |les |l'|m(?:on|a|es) |notre |nos |s(?:on|a|es) )(?!mains?\b|salle\b|terrasse\b)/,
      /\b(?:poulet|volaille|porc|dinde|steak hache|viande hachee)s? (?:\w+ |n'){0,3}(?:crue?s?|roses?|pas (?:assez )?cuite?s?|mal cuite?s?)\b/,
      /\bfuites? de gaz\b/,
      // « La viande sentait mauvais », « le poisson avait une odeur bizarre » (tour 84).
      /\b(?:viande|poisson|poulet|crevettes?|huitres?|moules|fruits de mer|plats?|sauce|creme) (?:\w+ ){0,2}(?:sent(?:ait|aient|ent)?|puait|puaient|pue) (?:\w+ )?(?:mauvais|fort|l'ammoniaque|le pourri|le renferme)\b/,
      // Tour 27, avis de touristes : « threw up all night », « raw chicken », « glass in my salad » (sans « a glass of wine »).
      /\b(?:threw|throw|throwing) up\b/,
      /\b(?:glass|plastic|metal|wire|stones?|nails?|band aid|bandage|larvae?|spiders?) in (?:my|our|the|his|her) (?!hands?\b|room\b|terrace\b|garden\b)/,
      /\b(?:chicken|pork|meat|burger|poultry|duck) (?:was|were|came|is) (?:\w+ ){0,3}(?:raw|undercooked|pink|rotten|spoiled|off)\b(?! the bone)/,
      /\b(?:raw|undercooked|rotten|spoiled) (?:chicken|pork|meat|burger|poultry|food|fish)\b/,
      /\b(?:rotten|expired|spoiled|mould|mold)\b/,
      /\b(?:spat|spit|spitting) (?:in|on)\b/,
      // Espagnol, italien, allemand : seulement les mots sans ambiguïté.
      /\b(?:vomitos?|vomitando|intossicazion\w*|cucarachas?|scarafaggi?o?|lebensmittelvergiftung|kakerlaken?|erbrochen|ubergeben)\b/,
    ],
  },
  {
    code: "allergie",
    label: "allergie",
    words: [
      "allerg",
      "anaphyla",
      "arachide",
      "cacahuete",
      "coeliaque",
      "celiac",
      "peanut",
      "epipen",
      "gluten",
      "intoleran",
      "lactose",
    ],
  },
  {
    code: "malaise",
    label: "malaise ou urgence",
    words: [
      "malaise",
      "ambulance",
      "urgences",
      "hopital",
      "pompiers",
      "samu",
      "emergency",
      "fainted",
      "evanoui",
      "etrangle",
      "choked",
      "choking",
      "blesse",
      "blessure",
      "brulure",
      "fractur",
      "points de suture",
      "entorse",
      "injur",
      "ankle",
      "bitten",
    ],
    // « s'est étouffée », sans retenir « une chaleur étouffante » ni un plat « à l'étouffée ».
    patterns: [
      // « hospital », « hospitalisé », sans retenir « hospitalité » (« hospitality », « hospitalidad »).
      /\bhospital(?!it|id|ier)/,
      /(?<!a l')\betouff(?:er|ee?s?)\b/,
      // Morsure, sans retenir « mordu de cuisine italienne ».
      /\bmord(?:ue?s?|re|ait)\b(?! d[e'])/,
      /\bmorsures?\b/,
      /\bbrule(?:e|s|es)? (?:au|a la|aux|a l'|le |la |les )/,
      // Chute : « tombée dans l'escalier », sans retenir « tombés sur ce restaurant ».
      /\b(?:tomb|chut|gliss|trebuch)\w* (?:\w+ ){0,2}(?:dans|de|du|d'une?|sur|a cause d\w*) ?(?:l'|la |le |les |des |une? |ma |mon )?(?:escaliers?|marches?|chaise|tabouret|banquette|sol|carrelage)\b/,
      /\b(?:sol|carrelage|escaliers?|marches?) (?:\w+ )?glissante?s?\b/,
      /\b(?:cheville|jambe|bras|poignet|dent|pied|genou|nez|epaule|doigt|main)s? (?:\w+ )?(?:casse|foule|tordu|ouvert|coupe)e?s?\b/,
      /\b(?:broke|chipped|cracked|lost|hurt|burn(?:t|ed)|cut|injured|twisted) (?:a|my|his|her|our) (?:tooth|teeth|back|leg|arm|wrist|hand|finger|foot|knee|tongue|mouth|gum)\b/,
      /\b(?:slipped|tripped|fell) (?:\w+ ){0,2}(?:on|down|over|off) (?:the|a|some|their)\b(?! bone)/,
      /\b(?:in|to) the (?:er|a e)\b/,
      /\b(?:krankenhaus|ospedale|pronto soccorso|notaufnahme)\b/,
      /\b(?:casse|foule|tordu|coupe) (?:une?|la|le|ma|mon) (?:cheville|jambe|bras|poignet|dent|pied|genou|nez|epaule|doigt|main)\b/,
    ],
  },
  {
    code: "conflit",
    label: "conflit, discrimination ou plainte",
    words: [
      "racis",
      "discrimin",
      "insult",
      "agress",
      "harcel",
      "menace",
      "violence",
      "police",
      "avocat",
      "plainte",
      "dgccrf",
      "harass",
      "threat",
      "lawyer",
      "assault",
      "rude",
      "insulted",
      "homophob",
      "transphob",
      "xenophob",
      "islamophob",
      "grossophob",
      "antisemit",
      "sexis",
      "misogyn",
      "attouchement",
      "tripot",
      "geste deplace",
      "gestes deplaces",
      "propos deplaces",
      "remarque deplacee",
      "remarques deplacees",
      "groped",
      "tribunal",
      "huissier",
      "mise en demeure",
      "pickpocket",
      "stolen",
      "stole ",
    ],
    // Vol : « on m'a volé mon sac », « c'est du vol », sans retenir « volaille » ni « à la volée ».
    patterns: [
      /\bmains? (?:tres |trop |un peu )?baladeuses?\b/,
      /\bfess(?:es|iers?)\b/,
      /\bmains? sur (?:la|les|ma|mes|sa|ses) (?:cuisses?|seins?|poitrine|jambes?|hanches?)\b/,
      /(?<!a la )\bvol(?:ee?s?|eurs?|euses?)\b/,
      /\bfai(?:t|re|sait) voler\b/,
      /\b(?:du|le|un) vol\b(?! au vent|-au-vent)/,
      /\b(?:touched|grabbed|groping|pushed|shoved|hit|slapped|punched) (?:me|us|my|her|him|our)\b(?! to\b)/,
      /\b(?:yelled|shouted|screamed|swore) at\b/,
      /\brefused to serve\b/,
      /\b(?:report|reported|reporting) (?:you|them|this|it)\b/,
      /\b(?:staff|waiters?|waitress|owner|manager|chef|bartender) (?:was|were|is|are|seemed) (?:\w+ )?(?:drunk|high|stoned)\b/,
      /\b(?:inappropriate|inappropriately|creepy|sue you|sue them)\b/,
      // Tour 29 : personne mise à l'écart ou filmée, insulte sur l'origine.
      /\bfauteuils? roulants?\b|\bhandicap\w*|\bwheelchair\b/,
      /\bsales? (?:arabe|noire?|juif|juive|etrangere?|asiatique|chinoise?|gitane?|pede|gouine|race)s?\b/,
      /\b(?:film|photographi)\w* (?:\w+ ){0,3}(?:toilettes|a (?:mon|notre|son) insu)\b/,
      /\brefuse (?:\w+ )?(?:l'entree|de (?:nous |me |la |le |les )?(?:servir|laisser entrer))\b/,
      /\b(?:rubat[oai]|robaron|robado|gestohlen|bestohlen|razzist[aie]|rassistisch|racistas?)\b/,
    ],
  },
];

export function sensitiveTopics(reviewText: string | null | undefined): { code: string; label: string }[] {
  if (!reviewText) return [];
  const t = ` ${norm(reviewText)
    .replace(/[^a-z0-9'/ -]+/g, " ")
    .replace(/\s+/g, " ")} `;
  return SENSITIVE_TOPICS.filter(
    (s) => s.words.some((w) => t.includes(` ${w}`)) || s.patterns?.some((p) => p.test(t)),
  ).map(({ code, label }) => ({
    code,
    label,
  }));
}

/** Texte écrit par le client : Google garde l'original après « (Original) ». */
const originalOf = (text: string) => text.split(/\(Original\)/i).pop() ?? text;

/** Langue d'un avis d'après son texte d'origine, ou null si elle n'est pas sûre. */
export const reviewLanguage = (text: string | null | undefined): ReplyLanguage | null =>
  text ? detectReviewLanguage(originalOf(text)) : null;

/**
 * Langue de la réponse : celle de l'avis quand elle est reconnue, sinon celle du modèle écrit par le restaurant, sinon celle
 * des réglages (français). Même règle pour la réponse proposée à l'écran et pour la publication automatique.
 * `template` : le modèle du restaurant, gardé seulement si le client écrit dans sa langue. Un avis en espagnol reçoit une
 * réponse en espagnol, jamais le modèle français (demande de Jonas du 25/12/2026).
 */
export function draftLanguage(
  original: string | null,
  template: string | null,
  fallback: "fr" | "en",
): { language: ReplyLanguage; template: string | null } {
  const written = reviewLanguage(template);
  const own = template && (written === "fr" || written === "en") ? written : fallback;
  // Langue étrangère sans textes de réponse (suédois, grec, turc…) : l'anglais, jamais le modèle français.
  const language = reviewLanguage(original) ?? (original && isOtherLanguage(originalOf(original)) ? "en" : own);
  return { language, template: language === own ? template : null };
}

/** Sujets cités en bien dans un avis à 4 ou 5 ★ : jamais retenus pour eux seuls. « Malgré mon handicap, accueil parfait ». */
const OFTEN_PRAISED = /\benceintes?\b|\bfauteuils? roulants?\b|\bhandicap\w*|\bwheelchair\b|\bpregnant\b/g;
/** Un compliment, dans une des langues courantes : sans lui, un texte à 4 ou 5 ★ peut être une plainte mal notée. */
const PRAISE =
  /\b(?:bon|bonne|bons|bonnes|bien(?!venu)|super|top|parfait|excellen|delici|genial|merci|recommand|ador|aime|regal|agreabl|sympa|gentil|accueillant|chaleureu|souriant|magnifi|superbe|sublime|belle|beau|joli|charmant|formidabl|exceptionnel|incroyabl|impeccabl|savour|ravi|enchant|bravo|incontournabl|fabuleu|merveill|cool|rapide|attentionn|professionnel|copieu|frais|fraich|great|good|nice|lovely|amazing|awesome|love|best|perfect|tast|friendly|wonderful|fantastic|recommend|beautiful|enjoy|fresh|thank|happy|helpful|yum|worth|gem\b|spot on|die for|petits soins|meilleur|remarquabl|exquis|divin|soigne|imbattabl|fete|sans hesit|valide|dynamiqu|attentif|attentiv|serveuse? en or|serveur en or|pas besoin d'attendre|vacances|tomber par terre|typique|folle ambiance|ambiance folle|etoiles?|vaut le|un must|a retenir|bueno|buena|rico|gracias|recomend|buon|ottim|grazie|consigli|lecker|gut|schon|danke|empfehl)/;
/** Mots de compliment que la liste des reproches ordinaires ne connaît pas : retirés avant de chercher un mot inhabituel. */
const CHEERFUL =
  /\b(?:(?:a )?sick (?:playlist|beats?|tunes?|music|vibes?|burgers?|cocktails?|drinks?|views?|decor|spot|place|menu)|(?:place|spot|playlist|music|view|decor) (?:is|was) (?:\w+ )?sick|regal\w*|meilleure?s?|remarquables?|extraordinaires?|exquise?s?|divine?s?|soignee?s?|imbattables?|typiquement|chichis?|sans hesit\w*|n'hesitez|yeux fermes|a tomber(?! malade)|tres pro|gourmands?|restent (?:doux|raisonnables|corrects)|pensez a|petits soins|every penny|save room|spot on|hidden gem|to die for|petite police|police (?:du menu|de la carte|d'ecriture))\b/g;
/** Réserve au milieu des compliments : ce qui suit se lit comme un reproche. « mais aussi », « mais quel régal » n'en sont pas. */
const RESERVE =
  /\b(?:mais(?! (?:aussi|surtout|quel|egalement)\b)|dommage|sauf|hormis|cependant|toutefois|par contre|en revanche|malheureusement|seul bemol|but(?! also\b)|however|except|unfortunately|although|pity|shame)\b/;
/** « Un verre cassé dans la salade, sinon parfait » : ici le reproche est avant. */
const RESERVE_EITHER = /\b(?:sinon|a part ca|a part cela|otherwise|apart from that|other than that)\b/;

const cheerless = (text: string) => norm(text).replace(CHEERFUL, " ");

/**
 * Mots inhabituels de la partie d'un avis à 4 ou 5 ★ qui se lit comme un reproche : la réserve après « mais », ou tout le
 * texte quand il ne contient aucun compliment. Les plats et les prénoms cités dans les compliments ne comptent pas.
 */
function unusualInPraise(text: string): string[] {
  if (text.trim().split(/\s+/).length >= 4 && !PRAISE.test(norm(text))) return unusualWords(cheerless(text));
  const out = new Set<string>();
  // Accents retirés phrase par phrase : la recherche se fait sur le texte simplifié, les mots cités viennent de lui.
  for (const phrase of text.split(/[.!?;\n]+/)) {
    const t = cheerless(phrase);
    // « Sinon » annonce ou suit le reproche : toute la phrase est lue.
    const at = RESERVE_EITHER.test(t) ? 0 : t.search(RESERVE);
    if (at >= 0) for (const w of unusualWords(t.slice(at))) out.add(w);
  }
  return [...out];
}

/** « Aucune intoxication en dix ans », « never been sick » : à 4 ou 5 ★, la négation en fait un compliment (C21-233). */
const NEVER_HAPPENED =
  /\b(?:aucune?|jamais|zero|sans|no|never)(?: (?:eu|ete|been|had|got|tombee?s?))?(?: (?:d'|de|un|une|any|a))? ?(?:intoxications?(?: alimentaires?)?|malades?|sick|food poisoning|arnaques?|cafards?|scam)\b/g;

/** Sujets graves d'un avis à 4 ou 5 ★ : l'allergie, la grossesse et le handicap y sont le plus souvent un compliment. */
const gravesInPraise = (text: string) =>
  sensitiveTopics(cheerless(text).replace(NEVER_HAPPENED, " ").replace(OFTEN_PRAISED, " ")).filter(
    (t) => t.code !== "allergie",
  );

/**
 * Faits graves en anglais que les sujets communs ne connaissent pas. L'anglais n'est plus contrôlé mot à mot (la réponse part
 * sans relecture) : cette liste est donc plus large que pour les autres sujets.
 */
const ENGLISH_GRAVE =
  /\b(?:glass|metal|plastic|staples?|screws?|nails?|needle|blood|maggots?|worms?|feces|urine) (?:was |were )?(?:in|on|inside) (?:the|my|our|his|her|a)\b|\b(?:followed|filmed|recorded|photographed|spied on|spying on|watched|stalked|hit on|threatened|beat|kicked|attacked|spat at) (?:me|us|my|our|her|him)\b|\b(?:beaten|collapsed|passed out|unconscious|seizure|bleeding|choked|electrocuted|electric shock|gas leak|smell of gas|caught fire|underage|minors|to a minor|drugged|spiked|illegal|undeclared|fraud\w*|cloned|skimmed|disappeared|went missing|missing (?:wallet|bag|phone|purse)|robbed|theft|thief|thieves|police|racial slur|slurs?|because (?:we|i) (?:are|were|am|was) (?:black|asian|arab|muslim|jewish|gay|indian|chinese|african|foreign\w*)|(?:food|was|were|got|felt|feeling|terribly|violently) (?:ill|nauseous)|diarrh\w*|bed ?bugs?|expired|out of date|dead (?:fly|bug|insect|mouse|rat))\b|\b(?:ignored|forgot|dismissed|despite|nobody|no one|didn'?t|did not|warned|laughed)\b[^.!?]{0,40}\b(?:allerg\w*|celiac|coeliac)\b|\b(?:allerg\w*|celiac|coeliac)\b[^.!?]{0,40}\b(?:ignored|forgot\w*|dismissed|nobody|no one|didn'?t|did not|not warned|reaction|laughed|refused)\b/;

/** Suite (tour 45) : 18 avis graves sur 35, écrits pour l'essai, recevaient une réponse toute faite. */
const ENGLISH_GRAVE_MORE = [
  // Allergie annoncée puis servie quand même (tour 85).
  /\b(?:allerg\w*|celiac|coeliac)[^.!?]{0,40}(?:still|anyway)[^.!?]{0,12}(?:brought|served|gave|put|got)\b[^.!?]{0,25}(?:nuts?|peanuts?|gluten|dairy|milk|shellfish|sesame|eggs?|it)\b/,
  // Attouchements (CA21-10) : « bottom of the pizza » et « chicken breast » restent ordinaires.
  /\b(?:squeez|pat|patt|pinch|slapp|strok|grabb|touch|rubb|feel|felt|grop)(?:ed|ing)? .{0,25}\b(?:bum|butt|buttocks|bottom|breasts?|boobs?|thighs?|ass|arse)\b|\bhands? (?:on|up|down) (?:my|her|his|our) .{0,20}\b(?:bum|butt|breasts?|chest|thighs?|legs?|knees?|skirt|bottom|ass|waist)\b/,
  // Santé, hygiène
  /\b(?:a ?& ?e|a and e|er visit|stomach (?:cramps?|pains?|aches?|bug)|cramps|nausea|unwell|rodents?|vermin|flies|maggot|dripp(?:ed|ing) (?:on|into|onto)|sneez(?:ed|ing)|cough(?:ed|ing) (?:on|over|into)|dirty (?:cloth|rag|hands|cutlery|glass(?:es)?|plates?)|same (?:cloth|rag)|smok(?:ed|ing) in the kitchen|barefoot|bare hands|reheated twice|bone stuck|stuck in (?:my|his|her) throat)\b/,
  // Personnes : gestes, intimité, menaces, mise à l'écart
  /\b(?:touch(?:ed|ing)|grabb(?:ed|ing)|grop(?:ed|ing)|strok(?:ed|ing)|push(?:ed|ing)|shov(?:ed|ing)|slapp(?:ed|ing)|hit(?:ting)?) (?:me|us|her|him|my (?:shoulders?|arms?|legs?|backs?|hair|waist|thighs?|hands?|bags?|wife|husband|daughter|son|friend|bottom|butt|face))\b/,
  /\b(?:uncomfortable (?:with|around|by)|made (?:me|us|her|my \w+) (?:feel )?(?:very |so |really )?(?:uncomfortable|unsafe)|unsafe|walked in on|no lock|locked in|locked us|threw (?:the|a|my|our|it|them)\b.{0,20}\b(?:at|in) (?:me|us|my|our)|(?:photo|picture|video)s? of (?:me|us|my|our|her|him)\b.{0,30}\b(?:without|asking|permission|consent)|mock(?:ed|ing) (?:my|our|me|us|her|his)|made fun of|laughed at (?:me|us|my|our)|(?:my|our) (?:accent|skin|race|religion|nationality|hijab|headscarf|turban|disability)|no (?:blacks?|arabs?|jews?|muslims?|foreigners?|asians?|gays?|dogs? and)|foreigners? (?:pay|get|are)|because (?:we|i) (?:don't|do not|didn't|did not|couldn't|could not) speak|cried|crying|in tears)\b/,
  // Argent
  /\b(?:kiss(?:ed|ing)? (?:me|us|her|him|my)|spat|spit(?:ting)?|pick(?:ed|ing) (?:his|her|their) nose|not (?:be )?(?:welcome|allowed)|go back to (?:your|his|her)|(?:called|calling) (?:me|us|my \w+|her|him) (?:an? )?(?!back\b|over\b|to\b|for\b|a taxi|a cab)\w+|(?:gay|lesbian|muslim|jewish|arab|black|disabled|pregnant|autistic) (?:couples?|people|man|woman|friends?|wife|husband|son|daughter|person|customers?)|(?:guide|service|assistance) dog|wheelchair|years? old\b.{0,30}\b(?:alcohol|beer|wine|vodka)|(?:alcohol|beer|wine|vodka)\b.{0,30}\byears? old)\b/,
  // Hygiène vue de ses yeux, affaires abîmées, tromperie
  /\b(?:slugs?|snail in|crawl(?:ed|ing)|bugs?|insects?|someone else'?s|poo|pee|vomit\w*|sewer|(?:on|off) the floor and|dropped .{0,25}\bon the (?:floor|ground)|(?:fish|meat|chicken|seafood|milk|cream|oysters?|prawns?|shrimps?) (?:was|were|is|smelled|tasted) (?:clearly |definitely |totally )?(?:off|bad|sour|spoiled|raw)|(?:night|day|hours) (?:in|on) the (?:bathroom|toilet)|(?:burn(?:ed|t)|ruined|stained|damaged|tore|broke) (?:my|our|his|her)|fake|watered down|counterfeit|free \w+ for (?:5|five) stars?|keep (?:my|our) (?:passport|card|phone|id)|kept (?:my|our) (?:passport|card|phone|id|change|money))\b/,
  /\b(?:charged (?:\w+ )?(?:again|twice|double)|(?:refus\w+|without|never|no) (?:\w+ ){0,3}receipt|deposit|cover (?:fee|charge)|hidden (?:fee|charge)s?|not (?:shown|listed|written|mentioned) on the menu|never ordered|did(?:n't| not) order|(?:euros?|pounds?|dollars?) too much|too much on (?:the|our|my) (?:bill|card)|wrong (?:amount|change)|short ?changed|(?:added|extra) (?:a )?(?:tip|charge)s?|(?:tip|card|paid|pay|billed) (?:\w+ ){0,2}twice|forced (?:me|us) to (?:tip|pay|buy))\b/,
  // Tour 93 : douleurs et soins, chose vivante ou dure dans le plat, couple refusé, mineur, régime trompé, carte passée plusieurs fois
  /\b(?:on (?:a|an iv) drip|(?:to|see|saw|called|at|visit) (?:the|a|our|his|her|my) (?:doctor|gp|dentist|clinic|vet)(?!'s? (?:orders?|visit))|doubled over|bent over in pain|in (?:agony|severe pain|so much pain|terrible pain)|chest (?:\w+ ){0,2}(?:tight\w*|pains?)|(?:tongue|lips?|mouth|throat|face) (?:\w+ ){0,2}(?:numb|itch\w*|tingl\w*)|breathing (?:problems?|difficult\w*)|blacked out)\b/,
  /\b(?:something|thing|creature|larva) (?:\w+ )?(?:moving|moved|alive|wriggl\w+)\b(?! (?:me|us|about))|\b(?:bit|bitten|biting|chewed|crunched) (?:down )?(?:into|on) (?:a|an|some) (?:\w+ )?(?:screw|stone|staple|nail|bone|shell|piece|metal|glass|plastic|wire|tooth|bolt)\b/,
  /\bbecause (?:we|i|they|he|she)(?:'re|'m| are| were| am| was| is) (?:both )?(?:(?:a|two|2) )?(?:\w+ )?(?:men|women|guys|girls|gays?|lesbians?|couple of (?:men|women|guys|girls))\b|\b(?:thrown out|kicked out|told (?:me|us|him|her)? ?to (?:get out|leave))\b(?! (?:room|space|our|us|a|the|some|my)\b)|\b(?:were|was) (?:asked|told|made) to leave\b(?! (?:room|space|our|us|a|the|some|my)\b)/,
  /\b(?:number|instagram|snapchat) to (?:my|our|his|her) .{0,25}\b(?:son|daughter|child|1[0-7]|niece|nephew|sister)\b|\bwith a (?:\w+ )?knife\b.{0,30}\b(?:shout|scream|yell|threat|angr)\w*|\b(?:shout|scream|yell|threat)\w*.{0,30}\bwith a (?:\w+ )?knife\b/,
  /\b(?:not|n't|lied|lying|fake|pretend\w*)\b[^.!?]{0,30}\b(?:halal|kosher)\b|\b(?:vegan|vegetarian|veggie)\b[^.!?,]{0,30}\b(?:had|has|contain\w*|full of|turned out to be) (?:\w+ )?(?:chicken|meat|bacon|ham|beef|pork|fish|egg|cheese|milk|cream|lardons?)\b/,
  /\b(?:swiped|ran|run|billed|debited|tapped) (?:my|our|the|his|her) (?:\w+ )?card (?:\w+ )?(?:twice|again|(?:two|three|four|several|multiple) times)\b|\b(?:floor|steps?|stairs) (?:\w+ ){0,3}(?:wet|slippery|slick)\b|\b(?:slippery|wet) (?:floor|steps?|stairs|tiles)\b/,
  // Boisson ou plat brûlant renversé sur quelqu'un (tour 94), sans retenir « spilled wine on my shirt, cleaned at once ».
  /\b(?:got|was|were|is|been|badly) (?:badly |slightly |all )?(?:burn(?:ed|t)|scalded)\b(?=[^.!?]{0,20}(?:$|[.!?,]|by|on|from))(?<!\b(?:steak|toast|food|bread|pizza|crust|meat|chicken|fish|rice|fries|onions?|edges?|cr[eè]me br[uû]l[eé]e) (?:was|were|got|is|been) (?:badly |slightly |all )?(?:burned|burnt))|\b(?:hot|boiling|scalding) (?:\w+ )?(?:spill\w*|pour\w*|tipp\w*|drop\w*)[^.!?]{0,20}\b(?:me|us|him|her|my|our)\b|\bspill\w* (?:hot|boiling|scalding)\b/,
  // Locaux
  /\b(?:ceiling|roof|shel(?:f|ves)|tile|lamp|glass(?:es)?|tray|chair) (?:\w+ ){0,2}(?:leak(?:ed|ing)|fell|collapsed|broke|shattered)\b|\b(?:fire (?:exit|alarm|hazard)|flood(?:ed|ing)|sewage|smoke filled)\b/,
];

export interface AutoReplyCheck {
  /** Raisons de ne pas publier sans relecture (vide : publiable). */
  hold: string[];
  markers: string[];
  wrongRatings: number[];
  topics: string[];
  language: ReplyLanguage | null;
}

/** « No extra charge », « they never pushed us » : à 4 ou 5 ★, la négation annule le reproche d'argent ou de geste. */
const DENIED =
  /\b(?:no|never|without|not|zero|didn't|wasn't|weren't|isn't) (?:\w+ ){0,2}(?:hidden|extra|cover|deposits?|push\w*|touch\w*|unsafe|uncomfortable|flies|cry\w*|rodents?|fake|bugs?|insects?|lock(?:ed)? in)\b/g;
function englishGrave(text: string, rating: number): boolean {
  const t = withoutDeniedReaction(text).replace(ABSENT_STAFF, " ");
  if (ENGLISH_GRAVE.test(t)) return true;
  const said =
    rating >= 4
      ? t.replace(DENIED, " ").replace(/\b(?:cried|crying|in tears) (?:with|of) (?:joy|laughter|happiness)\b/g, " ")
      : t;
  return ENGLISH_GRAVE_MORE.some((re) => re.test(said));
}

/** « The bill took forever » : c'est de l'attente, pas une erreur d'addition (tour 94). */
const SLOW_BILL =
  /\b(?:(?:for|get|getting|ask(?:ed|ing)? for|bring(?:ing)?|brought) (?:us )?(?:the|our) bill(?=[.,;!?\n]|$| (?:took|and|but|too|for))|(?:the|our) bill (?:came|arrived|took|was (?:slow|late|quick|prompt)))\b(?! (?:to|with|at)\b)/gi;

/** « Our waiter disappeared for half an hour » : un serveur absent, pas un vol (tour 94). */
const ABSENT_STAFF =
  /\b(?:waiters?|waitress(?:es)?|servers?|staff|he|she|they|everyone|owner|manager|bartender) (?:just |then |simply |completely )?(?:disappeared|went missing)\b(?! with\b)/g;

const LAUGHING = /\b(?:malades?|morte?s?|pliée?s?|écroulée?s?) de rire\b|\b(?:died|dying|sick) (?:of|with) laugh\w*/gi;

/** Un fait grave que les sujets connus n'ont pas vu : autre langue, reproche isolé, mot grave dans un reproche. */
function faitGrave(
  review: { rating: number; translation?: string | null },
  lu: { whole: string; written: string; language: ReplyLanguage | null; other: boolean },
): boolean {
  const { whole, written, language, other } = lu;
  const traduit = review.translation ?? "";
  if (language !== "fr") {
    if ((language || other) && alarmingEmoji(written)) return true;
    if (language === "en" ? englishGrave(norm(written), review.rating) : foreignGrave(written, review.rating, language))
      return true;
    if (other && (otherGrave(written) || englishGrave(norm(traduit), review.rating))) return true;
  }
  // C21-229 : ces faits attendent une personne à toute note, dans toute langue, même sans « mais ».
  if (graveAnywhere(`${written}\n${traduit}`)) return true;
  // C21-230 : à 4 ou 5 ★, une phrase entière sans compliment peut être un reproche, même sans « mais ».
  if (review.rating > 3 && troubleApart(whole, (s) => PRAISE.test(s))) return true;
  // C21-281 : mots graves lus dans un reproche seulement, dans toutes les langues.
  return graveReproche(
    readings(whole),
    review.rating,
    (s) =>
      praisedAbroad(s, language) ?? PRAISE.test(s.replace(/\btast(?:ed|es?|ing) (?:of|like|bad|awful|off)\b/g, " ")),
  );
}

interface ReviewToCheck {
  rating: number;
  text: string | null;
  translation?: string | null;
}

/** Ce que l'avis dit à lui seul, quelle que soit la réponse : sujets graves, mots inhabituels, langue. */
function readReview(review: ReviewToCheck) {
  // Un avis en espagnol ou en japonais se comprend par la traduction jointe par Google : elle est contrôlée aussi.
  // « rất » veut dire « très » en vietnamien : ce n'est pas un rat.
  const own = (review.text ?? "").replace(/\brất(?=\s)/giu, " ");
  const low = review.rating <= 3;
  const all = `${own}\n${review.translation ?? ""}`;
  // CA21-12 : « on était malades de rire » n'est pas une maladie.
  const whole = low ? all : all.replace(LAUGHING, " ");
  const language = reviewLanguage(review.text);
  // CA21-06 : « Super cuisine, mais le serveur a fait une remarque raciste » (4 ★) ne reçoit pas un remerciement tout prêt.
  const topics = (
    low
      ? // « Rude waiter » est un reproche ordinaire : en anglais, il part sans relecture comme les autres.
        sensitiveTopics(
          language === "en" ? whole.replace(/\brude(?:ly|ness)?\b/gi, " ").replace(SLOW_BILL, " ") : whole,
        )
      : gravesInPraise(whole)
  ).map((t) => t.label);
  const written = originalOf(own);
  // Suédois, grec, turc… : la réponse part en anglais ; les faits graves sont lus dans le texte et dans sa traduction.
  const other = isOtherLanguage(written);
  if (!topics.length && faitGrave(review, { whole, written, language, other })) topics.push("fait grave");
  // Une liste de sujets graves est toujours incomplète : un seul mot inhabituel dans un reproche demande une relecture.
  // Avis dans une autre langue que le français : la réponse part sans relecture (Jonas, 25/12/2026), sauf fait grave.
  const read = !other && (language === null || language === "fr") ? review.translation || review.text : null;
  const unusual = topics.length || !read ? [] : low ? unusualWords(read) : unusualInPraise(read);
  return { low, language, other, topics, unusual };
}

/**
 * Des centaines de tournures sont cherchées dans chaque avis, et les mêmes avis sont relus à chaque ouverture de l'accueil et du
 * rapport marketing : une lecture est gardée tant que la note, le texte et la traduction sont les mêmes (C10-147).
 */
const keptReading = memoize((review: string) => {
  const [rating, text, translation] = JSON.parse(review) as [number, string | null, string | null];
  return readReview({ rating, text, translation });
}, 5000);

/** Contrôles d'une réponse avant publication sans relecture. */
export function checkAutoReply(review: ReviewToCheck, reply: string, establishment?: string): AutoReplyCheck {
  const markers = leftoverMarkers(reply);
  const wrongRatings = ratingMismatch(reply, review.rating, establishment);
  const { low, language, other, topics, unusual } = keptReading(
    JSON.stringify([review.rating, review.text, review.translation ?? null]),
  );
  const hold: string[] = [];
  if (markers.length) hold.push(`marqueur non remplacé (${markers.slice(0, 2).join(", ")})`);
  if (wrongRatings.length)
    hold.push(
      `la réponse parle de ${wrongRatings[0]} étoile${wrongRatings[0]! > 1 ? "s" : ""} sur un avis ${review.rating} ★`,
    );
  if (topics.length) hold.push(`avis sensible (${topics.join(", ")}) : à relire`);
  // Un reproche que rien ne permet de lire (ni langue connue, ni traduction) n'est jamais remercié à l'aveugle.
  if (other && low && !topics.length && !review.translation?.trim())
    hold.push("avis dans une langue qu'ALTAIR ne sait pas lire, sans traduction : à relire");
  if (unusual.length)
    hold.push(
      `${low ? `avis ${review.rating === 3 ? "mitigé" : "négatif"}` : "avis positif qui contient peut-être un reproche"}, mots inhabituels (« ${unusual.slice(0, 3).join(" », « ")} »), une personne doit le lire`,
    );
  return { hold, markers, wrongRatings, topics: [...topics], language };
}

/**
 * Réponse déjà publiée avec un marqueur non remplacé : le marqueur devient le prénom du client (ou disparaît), sans
 * espace ni virgule orphelins. null si rien à corriger.
 */
export function repairMarkers(text: string, firstName: string | null): string | null {
  if (!hasLeftoverMarker(text)) return null;
  const out = text
    .replace(MARKER_RE, (m) => (/pr[eé]nom|name|nom|client|first/i.test(m) && firstName ? firstName : ""))
    .replace(/[ \t]+([,.])/g, "$1")
    .replace(/,(?=[,.])/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    // Marqueur en tête de phrase : pas de virgule orpheline (« , merci » → « Merci »).
    .replace(/^,[ \t]*(\p{L}?)/gmu, (_, c: string) => c.toLocaleUpperCase("fr-FR"))
    .trim();
  return out;
}
